// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import {
  calcInputOf,
  calculate,
  dec,
  toAmount,
  type CalcResult,
  type CompanySnapshot,
  type ContactSnapshot,
  type DocumentDraft,
  type FieldIssue,
} from '@fic/shared'
import { toBasicLatin, toLatin1 } from './latin'
import { el, opt, serialize, type XChild, type XNode } from './xml-writer'

/**
 * Generatore FatturaPA (SPECS §10), schema 1.2.x ordinario. Funzione pura: stessi dati, stesso XML.
 * Gli elementi seguono l'ordine dello schema; i controlli che lo schema non può fare (caratteri senza
 * equivalente, regime non ancora in vigore) tornano come problemi, con il percorso del campo da correggere.
 */

export const FATTURAPA_NAMESPACE = 'http://ivaservizi.agenziaentrate.gov.it/docs/xsd/fatture/v1.2'
/** Dal giorno in cui entrano in vigore le specifiche 1.5 (schema 1.2.4) lo SdI accetta il regime RF21. */
export const RF21_FROM = '2027-01-11'
/** Identificativo convenzionale per i clienti esteri privi di partita IVA. */
const FOREIGN_NO_ID = '99999999999'

export interface FatturaPAInput {
  draft: DocumentDraft
  /** Numero del documento come appare in fattura ("12/2026"). */
  number: string
  company: CompanySnapshot
  contact: ContactSnapshot
  /** Fattura stornata da una nota di credito. */
  related: { number: string; date: string } | null
  /** ProgressivoInvio, alfanumerico, al massimo 10 caratteri. */
  progressivo: string
}

export interface FatturaPAResult {
  xml: string
  format: 'FPR12' | 'FPA12'
  /** Nome del file: IT<partita IVA>_<progressivo>.xml */
  fileName: string
  /** Totali in euro con cui è stato scritto l'XML. */
  eur: CalcResult
  issues: FieldIssue[]
}

/** ProgressivoInvio di un XML scaricato: id del documento in base 36, almeno 5 caratteri (SPECS §10). */
export function downloadProgressivo(documentId: number): string {
  return documentId.toString(36).toUpperCase().padStart(5, '0')
}

/** Decimali tra 2 e 8, come chiedono Quantita, PrezzoUnitario e i riferimenti numerici. */
function fixed2to8(value: string): string {
  const d = dec(value).toDecimalPlaces(8)
  const s = d.toFixed()
  const decimals = s.includes('.') ? (s.split('.')[1] ?? '').length : 0
  return decimals < 2 ? d.toFixed(2) : s
}
const rate2 = (v: string) => dec(v).toFixed(2)

/** Causale in blocchi da 200 caratteri, spezzati possibilmente fra due parole. */
export function splitReason(text: string, size = 200): string[] {
  const chunks: string[] = []
  let rest = text.trim()
  while (rest.length > size) {
    const window = rest.slice(0, size)
    const cut = window.lastIndexOf(' ')
    const at = cut > size / 2 ? cut : size
    chunks.push(rest.slice(0, at).trimEnd())
    rest = rest.slice(at).trimStart()
  }
  if (rest) chunks.push(rest)
  return chunks
}

/** Righe in euro per l'XML: prezzi unitari divisi per il cambio, a 8 decimali (SPECS §9). */
function eurDraft(d: DocumentDraft): DocumentDraft {
  if (d.currency === 'EUR' || !d.exchangeRate) return d
  const fx = dec(d.exchangeRate)
  return {
    ...d,
    currency: 'EUR',
    exchangeRate: null,
    lines: d.lines.map((l) => ({
      ...l,
      unitPrice: dec(l.unitPrice).dividedBy(fx).toDecimalPlaces(8).toFixed(),
    })),
  }
}

export function buildFatturaPA(input: FatturaPAInput): FatturaPAResult {
  const { draft, company, contact, related, progressivo } = input
  const issues: FieldIssue[] = []

  const latin = (value: string, path: string, label: string) => {
    const r = toLatin1(value)
    if (r.unsupported.length)
      issues.push({
        path,
        message: `${label}: ${r.unsupported.map((c) => `«${c}»`).join(' ')} non ${r.unsupported.length > 1 ? 'sono ammessi' : 'è ammesso'} nella fattura elettronica. Sostituiscilo con un carattere senza segni speciali.`,
      })
    return r.text
  }
  const basic = (value: string, path: string, label: string) => {
    const r = toBasicLatin(value)
    if (r.unsupported.length)
      issues.push({
        path,
        message: `${label}: usa solo lettere e cifre senza accenti (${r.unsupported.map((c) => `«${c}»`).join(' ')} non ammesso).`,
      })
    return r.text
  }

  if (company.taxRegime === 'RF21' && draft.date < RF21_FROM)
    issues.push({
      path: 'company.taxRegime',
      message: "Il regime RF21 si può usare nelle fatture datate dall'11 gennaio 2027.",
    })

  const foreignCurrency = draft.currency !== 'EUR' && Boolean(draft.exchangeRate)
  const original = calculate(calcInputOf(draft, company, contact))
  const eur = calculate(calcInputOf(eurDraft(draft), company, contact))

  // Autofattura (TD16–TD19): le parti si invertono. Il fornitore è il cedente, l'azienda il cessionario, e lo
  // SdI la recapita all'azienda stessa (SPECS §10, §17).
  const selfInvoice = draft.kind === 'self_invoice'
  const isPA = !selfInvoice && contact.type === 'public_administration'
  const format = isPA ? 'FPA12' : 'FPR12'
  const foreignCustomer = contact.country !== 'IT'
  const recipientCode = selfInvoice
    ? '0000000'
    : foreignCustomer
      ? 'XXXXXXX'
      : isPA
        ? contact.recipientCode
        : contact.recipientCode || '0000000'
  const contactLabel = selfInvoice ? 'del fornitore' : 'del cliente'

  // --- Intestazione ---

  const datiTrasmissione = el('DatiTrasmissione', [
    el('IdTrasmittente', [
      el('IdPaese', company.country),
      el('IdCodice', company.taxCode || company.vatNumber),
    ]),
    el('ProgressivoInvio', progressivo),
    el('FormatoTrasmissione', format),
    el('CodiceDestinatario', recipientCode),
    !selfInvoice && recipientCode === '0000000' && contact.pec ? el('PECDestinatario', contact.pec) : null,
  ])

  const soleTrader = company.firstName !== '' || company.lastName !== ''
  const companyAnagrafica = soleTrader
    ? [
        el('Nome', latin(company.firstName, 'company.firstName', "Nome nei dati dell'azienda")),
        el('Cognome', latin(company.lastName, 'company.lastName', "Cognome nei dati dell'azienda")),
      ]
    : [el('Denominazione', latin(company.name, 'company.name', 'Ragione sociale'))]

  const sede = (
    who: 'company' | 'contact',
    a: {
      address: string
      streetNumber: string
      postalCode: string
      city: string
      province: string
      country: string
    },
  ) => {
    const label = who === 'company' ? "nei dati dell'azienda" : `nell'anagrafica ${contactLabel}`
    const italian = a.country === 'IT'
    return el('Sede', [
      el('Indirizzo', latin(a.address, `${who}.address`, `Indirizzo ${label}`)),
      opt('NumeroCivico', basic(a.streetNumber, `${who}.streetNumber`, `Numero civico ${label}`)),
      // Lo schema vuole un CAP di 5 cifre anche per l'estero: per convenzione 00000.
      el('CAP', italian ? a.postalCode : '00000'),
      el('Comune', latin(a.city, `${who}.city`, `Comune ${label}`)),
      italian ? opt('Provincia', a.province) : null,
      el('Nazione', a.country),
    ])
  }

  const rea = company.rea
  const companyParty = el(selfInvoice ? 'CessionarioCommittente' : 'CedentePrestatore', [
    el('DatiAnagrafici', [
      el('IdFiscaleIVA', [el('IdPaese', company.country), el('IdCodice', company.vatNumber)]),
      opt('CodiceFiscale', company.taxCode),
      el('Anagrafica', companyAnagrafica),
      selfInvoice ? null : el('RegimeFiscale', company.taxRegime),
    ]),
    sede('company', company),
    !selfInvoice && rea.enabled
      ? el('IscrizioneREA', [
          el('Ufficio', rea.office),
          el('NumeroREA', latin(rea.number, 'company.rea.number', 'Numero REA')),
          rea.shareCapital ? el('CapitaleSociale', toAmount(dec(rea.shareCapital))) : null,
          opt('SocioUnico', rea.soleShareholder),
          el('StatoLiquidazione', rea.liquidation),
        ])
      : null,
    !selfInvoice && (company.phone || company.email)
      ? el('Contatti', [
          opt('Telefono', basic(company.phone, 'company.phone', 'Telefono')),
          opt('Email', company.email),
        ])
      : null,
  ])

  const contactIdCodice = contact.vatNumber || (foreignCustomer ? FOREIGN_NO_ID : '')
  const contactAnagrafica = contact.name
    ? [el('Denominazione', latin(contact.name, 'contact.name', `Ragione sociale ${contactLabel}`))]
    : [
        el('Nome', latin(contact.firstName, 'contact.firstName', `Nome ${contactLabel}`)),
        el('Cognome', latin(contact.lastName, 'contact.lastName', `Cognome ${contactLabel}`)),
      ]
  const contactParty = el(selfInvoice ? 'CedentePrestatore' : 'CessionarioCommittente', [
    el('DatiAnagrafici', [
      contactIdCodice
        ? el('IdFiscaleIVA', [el('IdPaese', contact.country), el('IdCodice', contactIdCodice)])
        : null,
      !foreignCustomer ? opt('CodiceFiscale', contact.taxCode) : null,
      el('Anagrafica', contactAnagrafica),
      // Il regime del fornitore non è noto: "altro" per l'estero (SPECS §10), ordinario per l'Italia.
      selfInvoice ? el('RegimeFiscale', foreignCustomer ? 'RF18' : 'RF01') : null,
    ]),
    sede('contact', contact),
  ])
  const [cedente, cessionario] = selfInvoice ? [contactParty, companyParty] : [companyParty, contactParty]

  // --- Corpo ---

  const wf = eur.welfareFund
  const wh = eur.withholding
  const datiGeneraliDocumento = el('DatiGeneraliDocumento', [
    el('TipoDocumento', draft.documentType ?? 'TD01'),
    // Chi emette in Italia usa sempre EUR (SPECS §9).
    el('Divisa', 'EUR'),
    el('Data', draft.date),
    el('Numero', basic(input.number, 'number', 'Numero del documento')),
    wh
      ? el('DatiRitenuta', [
          el('TipoRitenuta', wh.type),
          el('ImportoRitenuta', wh.amount),
          el('AliquotaRitenuta', rate2(wh.rate)),
          el('CausalePagamento', wh.reason),
        ])
      : null,
    draft.stampDuty
      ? el('DatiBollo', [el('BolloVirtuale', 'SI'), el('ImportoBollo', eur.stampDuty.amount)])
      : null,
    wf
      ? el('DatiCassaPrevidenziale', [
          el('TipoCassa', wf.type),
          el('AlCassa', rate2(wf.rate)),
          el('ImportoContributoCassa', wf.amount),
          el('ImponibileCassa', wf.base),
          el('AliquotaIVA', rate2(wf.vatRate)),
          wf.subjectToWithholding && wh ? el('Ritenuta', 'SI') : null,
          opt('Natura', wf.vatNature),
        ])
      : null,
    el('ImportoTotaleDocumento', eur.total),
    ...splitReason(latin(draft.reason, 'reason', 'Causale')).map((c) => el('Causale', c)),
  ])

  const datiGenerali = el('DatiGenerali', [
    datiGeneraliDocumento,
    related
      ? el('DatiFattureCollegate', [
          el('IdDocumento', basic(related.number, 'relatedDocumentId', 'Numero della fattura collegata')),
          el('Data', related.date),
        ])
      : null,
  ])

  const linee = draft.lines.map((l, i): XNode => {
    const e = eurDraft(draft).lines[i] ?? l
    const gestionali: XChild[] = []
    if (foreignCurrency) {
      gestionali.push(
        el('AltriDatiGestionali', [
          el('TipoDato', 'VALUTA'),
          el('RiferimentoTesto', draft.currency),
          el('RiferimentoNumero', original.lines[i]?.total ?? '0.00'),
        ]),
      )
      if (i === 0)
        gestionali.push(
          el('AltriDatiGestionali', [
            el('TipoDato', 'CAMBIO'),
            el('RiferimentoTesto', `1 EUR = ${draft.exchangeRate} ${draft.currency}`),
            el('RiferimentoNumero', fixed2to8(draft.exchangeRate as string)),
            opt('RiferimentoData', draft.exchangeRateDate),
          ]),
        )
    }
    const zero = dec(l.vatRate).isZero()
    return el('DettaglioLinee', [
      el('NumeroLinea', String(i + 1)),
      el(
        'Descrizione',
        latin(l.description.trim(), `lines.${i}.description`, `Descrizione della riga ${i + 1}`),
      ),
      el('Quantita', fixed2to8(l.quantity)),
      opt('UnitaMisura', latin(l.unit.trim(), `lines.${i}.unit`, `Unità di misura della riga ${i + 1}`)),
      el('PrezzoUnitario', fixed2to8(e.unitPrice)),
      el('PrezzoTotale', eur.lines[i]?.total ?? '0.00'),
      el('AliquotaIVA', rate2(l.vatRate)),
      wh && l.subjectToWithholding ? el('Ritenuta', 'SI') : null,
      zero ? opt('Natura', l.vatNature) : null,
      ...gestionali,
    ])
  })

  const riepilogo = eur.vatSummary.map((r) =>
    el('DatiRiepilogo', [
      el('AliquotaIVA', rate2(r.rate)),
      opt('Natura', r.nature),
      el('ImponibileImporto', r.taxable),
      el('Imposta', r.tax),
      // Esigibilità immediata quando c'è IVA; con una natura l'elemento non si indica (SPECS §10).
      r.nature ? null : el('EsigibilitaIVA', 'I'),
      opt('RiferimentoNormativo', r.legalReference),
    ]),
  )

  const pagamento =
    !selfInvoice && company.iban
      ? el('DatiPagamento', [
          el('CondizioniPagamento', 'TP02'),
          el('DettaglioPagamento', [
            opt(
              'Beneficiario',
              latin(company.paymentBeneficiary, 'company.paymentBeneficiary', 'Beneficiario del pagamento'),
            ),
            el('ModalitaPagamento', 'MP05'),
            opt('DataScadenzaPagamento', draft.dueDate),
            // Si paga il netto: totale meno ritenuta (SPECS §10).
            el('ImportoPagamento', eur.net),
            el('IBAN', company.iban),
          ]),
        ])
      : null

  const body = el('FatturaElettronicaBody', [
    datiGenerali,
    el('DatiBeniServizi', [...linee, ...riepilogo]),
    pagamento,
  ])

  const root = el('p:FatturaElettronica', [
    el('FatturaElettronicaHeader', [datiTrasmissione, cedente, cessionario]),
    body,
  ])
  const xml = serialize(root, {
    versione: format,
    'xmlns:ds': 'http://www.w3.org/2000/09/xmldsig#',
    'xmlns:p': FATTURAPA_NAMESPACE,
    'xmlns:xsi': 'http://www.w3.org/2001/XMLSchema-instance',
  })

  return {
    xml,
    format,
    fileName: `${company.country}${company.vatNumber}_${progressivo}.xml`,
    eur,
    issues,
  }
}
