// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import {
  NATURE_LEGAL_REFERENCES,
  STAMP_DUTY_AMOUNT,
  STAMP_DUTY_NATURES,
  STAMP_DUTY_THRESHOLD,
  type ContactType,
  type TaxRegime,
  type VatNature,
  type WelfareFund,
  type WithholdingReason,
  type WithholdingType,
} from './codes'
import { cents, dec, percentOf, sum, toAmount, ZERO, type Dec } from './money'

/**
 * Calcolatore unico dei totali (SPECS §8): lo usano form, salvataggio, XML, PDF, conversione in EUR e Sistema TS.
 * Non lancia eccezioni per dati sbagliati: restituisce sempre un risultato e l'elenco dei problemi.
 */

export const DOCUMENT_KINDS = [
  'invoice',
  'credit_note',
  'quote',
  'proforma',
  'purchase',
  'self_invoice',
] as const
export type DocumentKind = (typeof DOCUMENT_KINDS)[number]

/** Tipi di documento su cui si possono applicare cassa e ritenuta. */
const FUND_AND_WITHHOLDING_KINDS: readonly DocumentKind[] = ['invoice', 'credit_note', 'quote', 'proforma']

export const MAX_LINES = 500

export interface CalcLine {
  quantity: string
  unitPrice: string
  vatRate: string
  vatNature: VatNature | null
  subjectToWithholding: boolean
  subjectToWelfareFund: boolean
}

export interface CalcInput {
  kind: DocumentKind
  lines: CalcLine[]
  welfareFund: { type: WelfareFund; rate: string; subjectToWithholding: boolean } | null
  withholding: { rate: string; reason: WithholdingReason } | null
  /** Bollo virtuale applicato al documento. */
  stampDuty: boolean
  /** Unità di valuta per 1 EUR; null o assente per documenti in EUR. */
  exchangeRate?: string | null
  company: { taxCode: string; taxRegime: TaxRegime }
  customer: { type: ContactType; country: string; vatNumber: string | null } | null
}

export interface CalcIssue {
  severity: 'error' | 'warning'
  code: string
  /** Percorso del campo, per esempio "lines.2.vatNature" o "withholding". */
  path: string
  message: string
}

export interface VatSummaryRow {
  rate: string
  nature: VatNature | null
  taxable: string
  tax: string
  legalReference: string | null
}

export interface CalcResult {
  lines: { total: string }[]
  vatSummary: VatSummaryRow[]
  welfareFund: {
    type: WelfareFund
    rate: string
    base: string
    amount: string
    subjectToWithholding: boolean
    vatRate: string
    vatNature: VatNature | null
  } | null
  withholding: {
    type: WithholdingType
    rate: string
    reason: WithholdingReason
    base: string
    amount: string
  } | null
  taxable: string
  tax: string
  total: string
  net: string
  stampDuty: { applied: boolean; amount: string; base: string; suggested: boolean }
  issues: CalcIssue[]
}

const DECIMALS_8 = /^-?\d+(\.\d{1,8})?$/

export function calculate(input: CalcInput): CalcResult {
  const issues: CalcIssue[] = []
  const error = (code: string, path: string, message: string) =>
    issues.push({ severity: 'error', code, path, message })
  const warning = (code: string, path: string, message: string) =>
    issues.push({ severity: 'warning', code, path, message })

  const num = (value: string, path: string, label: string): Dec | null => {
    if (value.trim() === '') {
      error('missing_number', path, `${label}: obbligatorio.`)
      return null
    }
    if (!DECIMALS_8.test(value.trim())) {
      error('invalid_number', path, `${label}: valore non valido (al massimo 8 decimali).`)
      return null
    }
    return dec(value)
  }

  if (input.lines.length === 0) error('no_lines', 'lines', 'Aggiungi almeno una riga.')
  if (input.lines.length > MAX_LINES)
    error('too_many_lines', 'lines', `Al massimo ${MAX_LINES} righe per documento.`)

  // 1. Righe: totale = quantità × prezzo, arrotondato ai centesimi.
  type Line = { total: Dec; rate: Dec; rateKey: string; nature: VatNature | null; src: CalcLine }
  const lines: Line[] = input.lines.map((l, i) => {
    const p = `lines.${i}`
    const qty = num(l.quantity, `${p}.quantity`, 'Quantità')
    if (qty && qty.lte(0))
      error('quantity_not_positive', `${p}.quantity`, 'La quantità deve essere maggiore di zero.')
    const price = num(l.unitPrice, `${p}.unitPrice`, 'Prezzo')
    const rate = num(l.vatRate, `${p}.vatRate`, 'Aliquota IVA') ?? ZERO
    if (rate.lt(0) || rate.gt(100))
      error('rate_out_of_range', `${p}.vatRate`, "L'aliquota IVA va da 0 a 100.")
    if (rate.isZero() && !l.vatNature && input.kind !== 'purchase')
      error('nature_required', `${p}.vatNature`, 'Con IVA allo 0% indica la natura (per esempio N2.2).')
    if (rate.gt(0) && l.vatNature)
      error(
        'nature_forbidden',
        `${p}.vatNature`,
        "La natura si indica solo con IVA allo 0%: toglila o azzera l'aliquota.",
      )
    const total = qty && price ? cents(qty.times(price)) : ZERO
    return { total, rate, rateKey: rate.toFixed(2), nature: rate.isZero() ? l.vatNature : null, src: l }
  })

  // 2. Riepilogo IVA per (aliquota, natura): l'imposta si calcola sul totale del gruppo, non riga per riga.
  const groups = new Map<string, { rate: Dec; nature: VatNature | null; taxable: Dec }>()
  const groupKey = (rateKey: string, nature: VatNature | null) => `${rateKey}|${nature ?? ''}`
  for (const l of lines) {
    const key = groupKey(l.rateKey, l.nature)
    const g = groups.get(key) ?? { rate: l.rate, nature: l.nature, taxable: ZERO }
    g.taxable = g.taxable.plus(l.total)
    groups.set(key, g)
  }

  const fundAllowed = FUND_AND_WITHHOLDING_KINDS.includes(input.kind)

  // 3. Cassa previdenziale: entra nel riepilogo con la stessa aliquota (o natura) delle righe soggette.
  let welfareFund: CalcResult['welfareFund'] = null
  let contribution = ZERO
  if (input.welfareFund) {
    const wf = input.welfareFund
    if (!fundAllowed)
      error('welfare_not_allowed', 'welfareFund', 'La cassa previdenziale non si applica a questo documento.')
    const rate = num(wf.rate, 'welfareFund.rate', 'Aliquota della cassa') ?? ZERO
    const subject = lines.filter((l) => l.src.subjectToWelfareFund)
    const keys = new Set(subject.map((l) => groupKey(l.rateKey, l.nature)))
    if (keys.size > 1) {
      error(
        'welfare_mixed_vat',
        'welfareFund',
        'Le righe soggette alla cassa hanno aliquote IVA diverse: la cassa deve avere una sola aliquota.',
      )
    }
    if (subject.length === 0)
      warning('welfare_no_lines', 'welfareFund', 'Nessuna riga è soggetta alla cassa.')
    const base = sum(subject.map((l) => l.total))
    contribution = percentOf(rate, base)
    const first = subject[0]
    const vatRate = first?.rate ?? lines[0]?.rate ?? ZERO
    const vatNature = first ? first.nature : (lines[0]?.nature ?? null)
    if (keys.size <= 1 && contribution.gt(0)) {
      const key = groupKey(vatRate.toFixed(2), vatNature)
      const g = groups.get(key) ?? { rate: vatRate, nature: vatNature, taxable: ZERO }
      g.taxable = g.taxable.plus(contribution)
      groups.set(key, g)
    }
    welfareFund = {
      type: wf.type,
      rate: rate.toFixed(),
      base: toAmount(base),
      amount: toAmount(contribution),
      subjectToWithholding: wf.subjectToWithholding,
      vatRate: vatRate.toFixed(2),
      vatNature,
    }
  }

  const vatSummary: VatSummaryRow[] = [...groups.values()]
    .sort((a, b) => b.rate.comparedTo(a.rate) || (a.nature ?? '').localeCompare(b.nature ?? ''))
    .map((g) => ({
      rate: g.rate.toFixed(2),
      nature: g.nature,
      taxable: toAmount(g.taxable),
      tax: toAmount(percentOf(g.rate, g.taxable)),
      legalReference: g.nature ? (NATURE_LEGAL_REFERENCES[g.nature] ?? null) : null,
    }))

  const taxable = sum(vatSummary.map((r) => dec(r.taxable)))
  const tax = sum(vatSummary.map((r) => dec(r.tax)))
  const total = taxable.plus(tax)

  // 4. Ritenuta d'acconto: sulle righe soggette, più la cassa se soggetta.
  let withholding: CalcResult['withholding'] = null
  let withheld = ZERO
  if (input.withholding) {
    const w = input.withholding
    if (!fundAllowed)
      error('withholding_not_allowed', 'withholding', 'La ritenuta non si applica a questo documento.')
    if (input.company.taxRegime === 'RF19')
      error('withholding_flat_rate', 'withholding', 'Nel regime forfettario non si applica la ritenuta.')
    const c = input.customer
    if (c && c.country !== 'IT')
      error(
        'withholding_foreign',
        'withholding',
        "Un cliente estero non è sostituto d'imposta: niente ritenuta.",
      )
    else if (c && c.type === 'person' && !c.vatNumber)
      error(
        'withholding_private',
        'withholding',
        "Un privato senza partita IVA non è sostituto d'imposta: niente ritenuta.",
      )
    const rate = num(w.rate, 'withholding.rate', 'Aliquota della ritenuta') ?? ZERO
    const subjectLines = lines.filter((l) => l.src.subjectToWithholding)
    const fundSubject = welfareFund?.subjectToWithholding ? contribution : ZERO
    if (subjectLines.length === 0 && fundSubject.isZero())
      error('withholding_no_lines', 'withholding', 'Con la ritenuta almeno una riga deve esserne soggetta.')
    const base = sum(subjectLines.map((l) => l.total)).plus(fundSubject)
    withheld = percentOf(rate, base)
    withholding = {
      // RT01 per le persone fisiche (codice fiscale di 16 caratteri), RT02 per le persone giuridiche.
      type: input.company.taxCode.length === 16 ? 'RT01' : 'RT02',
      rate: rate.toFixed(),
      reason: w.reason,
      base: toAmount(base),
      amount: toAmount(withheld),
    }
  }

  // 5. Bollo: solo un promemoria. Contano le righe a 0% con le nature soggette, cassa compresa.
  let stampBase = sum(
    vatSummary
      .filter((r) => dec(r.rate).isZero() && r.nature && STAMP_DUTY_NATURES.includes(r.nature))
      .map((r) => dec(r.taxable)),
  )
  if (input.exchangeRate) {
    const fx = dec(input.exchangeRate)
    if (fx.gt(0)) stampBase = cents(stampBase.dividedBy(fx))
  }
  const suggested = !input.stampDuty && stampBase.gt(dec(STAMP_DUTY_THRESHOLD))
  if (suggested)
    warning(
      'stamp_duty_suggested',
      'stampDuty',
      `Le operazioni senza IVA superano € ${STAMP_DUTY_THRESHOLD.replace('.', ',')}: serve il bollo da € 2,00.`,
    )

  return {
    lines: lines.map((l) => ({ total: toAmount(l.total) })),
    vatSummary,
    welfareFund,
    withholding,
    taxable: toAmount(taxable),
    tax: toAmount(tax),
    total: toAmount(total),
    net: toAmount(total.minus(withheld)),
    stampDuty: {
      applied: input.stampDuty,
      amount: input.stampDuty ? STAMP_DUTY_AMOUNT : '0.00',
      base: toAmount(stampBase),
      suggested,
    },
    issues,
  }
}
