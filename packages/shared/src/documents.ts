// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { z } from 'zod'
import { calculate, type CalcInput, type CalcIssue, type CalcResult, type DocumentKind } from './calculator'
import {
  DOCUMENT_TYPES,
  VAT_NATURE_CODES,
  WELFARE_FUND_CODES,
  WITHHOLDING_REASONS,
  type DocumentType,
} from './codes'
import { missingForInvoicing, type CompanyInput } from './company'
import type { ContactInput } from './contact'
import { isHealthActivity, type FeatureSet } from './features'
import { HealthData, tsExpenseTypesFor } from './health'
import { cents, dec, toAmount } from './money'
import { selfInvoiceSupplierIssue } from './self-invoices'
import { isValidPaOfficeCode, isValidPersonTaxCode } from './validators'

/** Tipi di documento (SPECS §7.1). */
export const KINDS: Record<
  DocumentKind,
  {
    slug: string
    label: string
    plural: string
    fiscal: boolean
    defaultType: DocumentType | null
    allowedTypes: DocumentType[]
    /** Prefisso della serie di numerazione ("AF" per le autofatture). */
    prefix: string
    /** Genere grammaticale, per "nuova fattura" / "nuovo preventivo". */
    feminine: boolean
  }
> = {
  invoice: {
    slug: 'fatture',
    label: 'Fattura',
    plural: 'Fatture',
    fiscal: true,
    defaultType: 'TD01',
    allowedTypes: ['TD01', 'TD06', 'TD24', 'TD05'],
    prefix: '',
    feminine: true,
  },
  credit_note: {
    slug: 'note-di-credito',
    label: 'Nota di credito',
    plural: 'Note di credito',
    fiscal: true,
    defaultType: 'TD04',
    allowedTypes: ['TD04'],
    prefix: '',
    feminine: true,
  },
  quote: {
    slug: 'preventivi',
    label: 'Preventivo',
    plural: 'Preventivi',
    fiscal: false,
    defaultType: null,
    allowedTypes: [],
    prefix: '',
    feminine: false,
  },
  proforma: {
    slug: 'pro-forma',
    label: 'Pro forma',
    plural: 'Pro forma',
    fiscal: false,
    defaultType: null,
    allowedTypes: [],
    prefix: '',
    feminine: false,
  },
  purchase: {
    slug: 'acquisti',
    label: 'Fattura di acquisto',
    plural: 'Acquisti',
    fiscal: false,
    defaultType: null,
    allowedTypes: [],
    prefix: '',
    feminine: true,
  },
  self_invoice: {
    slug: 'autofatture',
    label: 'Autofattura',
    plural: 'Autofatture',
    fiscal: true,
    defaultType: 'TD17',
    allowedTypes: ['TD16', 'TD17', 'TD18', 'TD19'],
    prefix: 'AF',
    feminine: true,
  },
}

/** Tipi che si creano con il modulo: vendite, acquisti registrati a mano e autofatture. */
export const EDITABLE_KINDS = [
  'invoice',
  'credit_note',
  'quote',
  'proforma',
  'purchase',
  'self_invoice',
] as const
export type EditableKind = (typeof EDITABLE_KINDS)[number]
/** Tipi con una numerazione propria dell'app (Impostazioni › Numerazione). */
export const NUMBERED_KINDS = ['invoice', 'credit_note', 'quote', 'proforma', 'self_invoice'] as const

export function kindFromSlug(slug: string): DocumentKind | null {
  return (Object.entries(KINDS).find(([, k]) => k.slug === slug)?.[0] as DocumentKind | undefined) ?? null
}

/** Tipi documento ammessi tenendo conto del profilo funzioni (la parcella solo per i professionisti). */
export function allowedTypes(kind: DocumentKind, features: FeatureSet | null): DocumentType[] {
  return KINDS[kind].allowedTypes.filter((t) => t !== 'TD06' || !features || features.parcella)
}

/**
 * Come si scrive il numero di un documento: "12/2026" oppure "2026-012" (almeno tre cifre). Si sceglie in
 * Impostazioni › Numerazione e ogni documento conserva quello con cui è stato emesso: il numero nell'XML inviato
 * allo SdI non cambia più.
 */
export const NUMBER_FORMATS = ['number_year', 'year_number'] as const
export type NumberFormat = (typeof NUMBER_FORMATS)[number]

/** "12/2026", "AF 3/2026"; oppure "2026-012", "AF 2026-003". */
export function displayNumber(
  kind: DocumentKind,
  number: number | null,
  year: number | null,
  format: NumberFormat,
): string | null {
  if (number === null || year === null) return null
  const prefix = KINDS[kind].prefix
  const n = format === 'year_number' ? `${year}-${String(number).padStart(3, '0')}` : `${number}/${year}`
  return `${prefix ? `${prefix} ` : ''}${n}`
}

export const CURRENCIES = [
  'EUR',
  'USD',
  'GBP',
  'CHF',
  'JPY',
  'CAD',
  'AUD',
  'CNY',
  'SEK',
  'NOK',
  'DKK',
  'PLN',
  'CZK',
  'HUF',
  'RON',
] as const

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { error: 'Data non valida.' })
const decimalText = z.string().max(40)

export const LineInput = z.object({
  description: z.string().max(1000, { error: 'Descrizione: al massimo 1000 caratteri.' }),
  quantity: decimalText,
  unit: z.string().max(10, { error: 'Unità di misura: al massimo 10 caratteri.' }),
  unitPrice: decimalText,
  vatRate: decimalText,
  vatNature: z.enum(VAT_NATURE_CODES).nullable(),
  subjectToWithholding: z.boolean(),
  subjectToWelfareFund: z.boolean(),
})
export type LineInput = z.infer<typeof LineInput>

/** Bozza di un documento: la forma si controlla al salvataggio, le regole fiscali all'emissione. */
export const DocumentDraft = z.object({
  kind: z.enum(EDITABLE_KINDS),
  documentType: z.enum(Object.keys(DOCUMENT_TYPES) as [DocumentType, ...DocumentType[]]).nullable(),
  contactId: z.number().int().nullable(),
  date: isoDate,
  dueDate: isoDate.nullable(),
  reason: z.string().max(2000, { error: 'Causale: al massimo 2000 caratteri.' }),
  notes: z.string().max(5000, { error: 'Note: al massimo 5000 caratteri.' }),
  currency: z.string().regex(/^[A-Z]{3}$/, { error: 'Valuta: codice di tre lettere (EUR, USD…).' }),
  exchangeRate: z
    .string()
    .regex(/^\d+(\.\d{1,8})?$/, { error: 'Cambio: un numero con al massimo 8 decimali.' })
    .nullable(),
  exchangeRateDate: isoDate.nullable(),
  exchangeRateSource: z.enum(['bancaditalia', 'manual']).nullable(),
  welfareFund: z
    .object({ type: z.enum(WELFARE_FUND_CODES), rate: decimalText, subjectToWithholding: z.boolean() })
    .nullable(),
  withholding: z.object({ rate: decimalText, reason: z.enum(WITHHOLDING_REASONS) }).nullable(),
  stampDuty: z.boolean(),
  relatedDocumentId: z.number().int().nullable(),
  /** Numero della fattura del fornitore, per gli acquisti registrati a mano (al massimo 20 caratteri). */
  externalNumber: z
    .string()
    .max(20, { error: 'Numero della fattura: al massimo 20 caratteri.' })
    .nullable()
    .optional(),
  lines: z.array(LineInput).max(500, { error: 'Al massimo 500 righe per documento.' }),
  /** Fattura sanitaria cartacea (SPECS §18): presente se il documento è una spesa sanitaria per il Sistema TS. */
  health: HealthData.nullable().optional(),
})
export type DocumentDraft = z.infer<typeof DocumentDraft>

export const EMPTY_LINE: LineInput = {
  description: '',
  quantity: '1',
  unit: '',
  unitPrice: '',
  vatRate: '22',
  vatNature: null,
  subjectToWithholding: true,
  subjectToWelfareFund: true,
}

/** Dati dell'azienda e del cliente congelati all'emissione (SPECS §7.2). */
export type CompanySnapshot = Omit<CompanyInput, 'featureOverrides'>
export type ContactSnapshot = ContactInput & { id: number }

export interface IssueContext {
  draft: DocumentDraft
  company: CompanySnapshot
  contact: ContactSnapshot | null
  /** Data di oggi in formato ISO (YYYY-MM-DD), passata da fuori per i test. */
  today: string
}

/** Input del calcolatore a partire da una bozza. */
export function calcInputOf(
  draft: DocumentDraft,
  company: CompanySnapshot,
  contact: ContactSnapshot | null,
): CalcInput {
  return {
    kind: draft.kind,
    lines: draft.lines.map(({ description: _d, unit: _u, ...l }) => l),
    welfareFund: draft.welfareFund,
    withholding: draft.withholding,
    stampDuty: draft.stampDuty,
    exchangeRate: draft.currency === 'EUR' ? null : draft.exchangeRate,
    company: { taxCode: company.taxCode, taxRegime: company.taxRegime },
    customer: contact
      ? { type: contact.type, country: contact.country, vatNumber: contact.vatNumber || null }
      : null,
  }
}

/**
 * Controlli che bloccano l'emissione (SPECS §7.4, §10 per la parte che non dipende dall'XML).
 * Restituisce anche gli avvisi del calcolatore, che non bloccano.
 */
export function issueChecks(ctx: IssueContext): { result: CalcResult; issues: CalcIssue[] } {
  const { draft, company, contact, today } = ctx
  const result = calculate(calcInputOf(draft, company, contact))
  const issues: CalcIssue[] = [...result.issues]
  const error = (code: string, path: string, message: string) =>
    issues.push({ severity: 'error', code, path, message })
  const fiscal = KINDS[draft.kind].fiscal
  // Negli acquisti e nelle autofatture la controparte è il fornitore.
  const supplierSide = draft.kind === 'purchase' || draft.kind === 'self_invoice'
  const who = supplierSide ? 'fornitore' : 'cliente'

  if (!contact) error('no_contact', 'contactId', `Scegli il ${who}.`)
  if (draft.kind === 'purchase') {
    if (!draft.externalNumber?.trim())
      error('no_external_number', 'externalNumber', 'Indica il numero della fattura del fornitore.')
    if (draft.date > today) error('future_date', 'date', 'La data della fattura non può essere nel futuro.')
  }
  if (draft.kind === 'self_invoice' && contact) {
    const issue = selfInvoiceSupplierIssue(draft.documentType, contact)
    if (issue) error('self_invoice_supplier', 'documentType', issue)
  }
  if (draft.dueDate && draft.dueDate < draft.date)
    error('due_before_date', 'dueDate', 'La scadenza non può precedere la data del documento.')
  draft.lines.forEach((l, i) => {
    if (!l.description.trim())
      error('no_description', `lines.${i}.description`, 'Scrivi la descrizione della riga.')
  })
  if (draft.currency !== 'EUR' && !draft.exchangeRate)
    error(
      'no_exchange_rate',
      'exchangeRate',
      "Manca il cambio: inseriscilo a mano o riprova più tardi con la Banca d'Italia.",
    )

  const health = draft.health ?? null
  if (health) {
    if (draft.kind !== 'invoice' && draft.kind !== 'credit_note')
      error('health_kind', 'health', 'Solo fatture e note di credito possono essere spese sanitarie.')
    if (!isHealthActivity(company.activityType))
      error(
        'health_activity',
        'health',
        'La fattura sanitaria è per medici, odontoiatri, professioni sanitarie e veterinari.',
      )
    else if (!tsExpenseTypesFor(company.activityType).includes(health.expenseType))
      error('health_expense_type', 'health.expenseType', 'Tipo di spesa non ammesso per la tua attività.')
    if (draft.currency !== 'EUR')
      error('health_currency', 'currency', 'La fattura sanitaria si emette solo in euro.')
    if (contact && contact.type !== 'person')
      error('health_person', 'contactId', 'La fattura sanitaria va intestata a una persona: il paziente.')
    if (contact && contact.type === 'person' && !isValidPersonTaxCode(contact.taxCode))
      error(
        'health_tax_code',
        'contactId',
        "Nell'anagrafica del paziente serve un codice fiscale valido (16 caratteri).",
      )
    if (health.paymentDate && health.paymentDate > today)
      error('health_payment_future', 'health.paymentDate', 'La data del pagamento non può essere nel futuro.')
  }

  if (fiscal) {
    if (draft.date > today) error('future_date', 'date', 'La data di una fattura non può essere nel futuro.')
    if (!draft.documentType || !KINDS[draft.kind].allowedTypes.includes(draft.documentType))
      error('bad_document_type', 'documentType', 'Tipo di documento non ammesso.')
    const missing = missingForInvoicing({ ...company, featureOverrides: {} })
    if (missing.length)
      error('company_address', 'company', `Nei dati dell'azienda mancano: ${missing.join(', ')}.`)
    if (draft.kind === 'credit_note' && !draft.relatedDocumentId)
      issues.push({
        severity: 'warning',
        code: 'credit_note_unlinked',
        path: 'relatedDocumentId',
        message: 'La nota di credito non è collegata a una fattura.',
      })

    if (contact) {
      const missingContact = [
        !contact.address && 'indirizzo',
        !contact.city && 'comune',
        contact.country === 'IT' && !contact.postalCode && 'CAP',
        contact.country === 'IT' && !contact.province && 'provincia',
      ].filter(Boolean)
      if (missingContact.length)
        error(
          'contact_address',
          'contactId',
          `Nell'anagrafica del ${who} mancano: ${missingContact.join(', ')}.`,
        )
      if (contact.country === 'IT' && !contact.vatNumber && !contact.taxCode)
        error('contact_ids', 'contactId', `Il ${who} deve avere partita IVA o codice fiscale.`)
      // Un fornitore estero senza identificativo fiscale va bene: nell'XML si usa 99999999999 (SPECS §10).
      if (!supplierSide && contact.country !== 'IT' && !contact.vatNumber && contact.type !== 'person')
        error(
          'contact_foreign_vat',
          'contactId',
          'Un cliente estero deve avere la partita IVA (identificativo fiscale).',
        )
      if (!health && contact.type === 'public_administration' && !isValidPaOfficeCode(contact.recipientCode))
        error(
          'contact_pa_code',
          'contactId',
          "Per la PA serve il codice univoco dell'ufficio di 6 caratteri.",
        )
    }
  }
  return { result, issues }
}

/**
 * Equivalenti in euro (SPECS §9): imponibile e IVA divisi per il cambio e arrotondati, totale = somma.
 * null se manca il cambio di un documento in valuta.
 */
export function eurEquivalents(
  r: Pick<CalcResult, 'taxable' | 'tax' | 'withholding'>,
  currency: string,
  rate: string | null,
): { taxable: string; tax: string; total: string; withholding: string; net: string } | null {
  const fx = currency === 'EUR' ? dec(1) : rate && /^\d+(\.\d+)?$/.test(rate) ? dec(rate) : null
  if (!fx || fx.lte(0)) return null
  const eur = (amount: string) => cents(dec(amount).dividedBy(fx))
  const taxable = eur(r.taxable)
  const tax = eur(r.tax)
  const total = taxable.plus(tax)
  const withholding = r.withholding ? eur(r.withholding.amount) : dec(0)
  return {
    taxable: toAmount(taxable),
    tax: toAmount(tax),
    total: toAmount(total),
    withholding: toAmount(withholding),
    net: toAmount(total.minus(withholding)),
  }
}
