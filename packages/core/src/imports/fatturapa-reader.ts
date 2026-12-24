// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { dec, VAT_NATURE_CODES, type DocumentType, type NumberFormat, type VatNature } from '@fic/shared'
import { XMLParser } from 'fast-xml-parser'

/**
 * Lettura di una FatturaPA già validata con lo schema (SPECS §15). Gli importi restano quelli del file, solo
 * normalizzati a due decimali: chi emette può arrotondare diversamente e il documento deve restare uguale.
 */

export interface ParsedParty {
  country: string
  vatNumber: string
  taxCode: string
  name: string
  firstName: string
  lastName: string
  address: string
  streetNumber: string
  postalCode: string
  city: string
  province: string
  email: string
  phone: string
  taxRegime: string
}

export interface ParsedLine {
  description: string
  /** Vuota se il file non indica la quantità. */
  quantity: string
  unit: string
  unitPrice: string
  total: string
  vatRate: string
  /** Solo le nature in vigore; quelle generiche di una volta (N2, N3, N6) restano vuote. */
  nature: VatNature | null
  withholding: boolean
}

export interface ParsedBody {
  documentType: DocumentType | string
  currency: string
  date: string
  number: string
  /** ImportoTotaleDocumento, se presente. */
  total: string | null
  reasons: string[]
  stampDuty: boolean
  withholdings: { type: string; amount: string; rate: string; reason: string }[]
  welfare: {
    type: string
    rate: string
    amount: string
    base: string
    vatRate: string
    nature: string | null
    withholding: boolean
  }[]
  related: { number: string; date: string | null }[]
  lines: ParsedLine[]
  summary: {
    rate: string
    nature: VatNature | null
    taxable: string
    tax: string
    legalReference: string | null
  }[]
  payment: { dueDate: string | null; iban: string; amount: string | null } | null
}

export interface ParsedInvoice {
  format: string
  recipientCode: string
  pec: string
  supplier: ParsedParty
  customer: ParsedParty
  bodies: ParsedBody[]
}

const ARRAYS = new Set([
  'FatturaElettronicaBody',
  'DettaglioLinee',
  'DatiRiepilogo',
  'DatiRitenuta',
  'DatiCassaPrevidenziale',
  'Causale',
  'DatiPagamento',
  'DettaglioPagamento',
  'DatiFattureCollegate',
  'AltriDatiGestionali',
  'CodiceArticolo',
  'ScontoMaggiorazione',
])

type Node = Record<string, unknown>
const node = (v: unknown): Node => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Node) : {})
const list = (v: unknown): Node[] => (Array.isArray(v) ? v.map(node) : v ? [node(v)] : [])
const text = (v: unknown): string =>
  typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : ''
const amount = (v: unknown): string => {
  const s = text(v)
  return /^-?\d+(\.\d+)?$/.test(s) ? dec(s).toFixed(2) : '0.00'
}
const decimal = (v: unknown): string => {
  const s = text(v)
  return /^-?\d+(\.\d+)?$/.test(s) ? dec(s).toFixed() : ''
}
const nature = (v: unknown): VatNature | null => {
  const s = text(v)
  return (VAT_NATURE_CODES as readonly string[]).includes(s) ? (s as VatNature) : null
}

function party(n: Node): ParsedParty {
  const anagrafici = node(n['DatiAnagrafici'])
  const idIva = node(anagrafici['IdFiscaleIVA'])
  const anagrafica = node(anagrafici['Anagrafica'])
  const sede = node(n['Sede'])
  const contatti = node(n['Contatti'])
  return {
    country: text(idIva['IdPaese']) || text(sede['Nazione']) || 'IT',
    vatNumber: text(idIva['IdCodice']).toUpperCase(),
    taxCode: text(anagrafici['CodiceFiscale']).toUpperCase(),
    name: text(anagrafica['Denominazione']),
    firstName: text(anagrafica['Nome']),
    lastName: text(anagrafica['Cognome']),
    address: text(sede['Indirizzo']),
    streetNumber: text(sede['NumeroCivico']),
    postalCode: text(sede['CAP']),
    city: text(sede['Comune']),
    province: text(sede['Provincia']).toUpperCase(),
    email: text(contatti['Email']).toLowerCase(),
    phone: text(contatti['Telefono']),
    taxRegime: text(anagrafici['RegimeFiscale']),
  }
}

function body(b: Node): ParsedBody {
  const generali = node(b['DatiGenerali'])
  const doc = node(generali['DatiGeneraliDocumento'])
  const bollo = node(doc['DatiBollo'])
  const beni = node(b['DatiBeniServizi'])
  const pagamento = list(b['DatiPagamento'])[0]
  const dettaglio = pagamento ? list(pagamento['DettaglioPagamento'])[0] : undefined
  return {
    documentType: text(doc['TipoDocumento']),
    currency: text(doc['Divisa']) || 'EUR',
    date: text(doc['Data']),
    number: text(doc['Numero']),
    total: text(doc['ImportoTotaleDocumento']) ? amount(doc['ImportoTotaleDocumento']) : null,
    reasons: Array.isArray(doc['Causale']) ? (doc['Causale'] as unknown[]).map(text).filter(Boolean) : [],
    stampDuty: text(bollo['BolloVirtuale']) === 'SI',
    withholdings: list(doc['DatiRitenuta']).map((r) => ({
      type: text(r['TipoRitenuta']),
      amount: amount(r['ImportoRitenuta']),
      rate: decimal(r['AliquotaRitenuta']),
      reason: text(r['CausalePagamento']),
    })),
    welfare: list(doc['DatiCassaPrevidenziale']).map((c) => ({
      type: text(c['TipoCassa']),
      rate: decimal(c['AlCassa']),
      amount: amount(c['ImportoContributoCassa']),
      base: text(c['ImponibileCassa']) ? amount(c['ImponibileCassa']) : '',
      vatRate: decimal(c['AliquotaIVA']),
      nature: nature(c['Natura']),
      withholding: text(c['Ritenuta']) === 'SI',
    })),
    related: list(generali['DatiFattureCollegate']).map((r) => ({
      number: text(r['IdDocumento']),
      date: text(r['Data']) || null,
    })),
    lines: list(beni['DettaglioLinee']).map((l) => ({
      description: text(l['Descrizione']),
      quantity: decimal(l['Quantita']),
      unit: text(l['UnitaMisura']),
      unitPrice: decimal(l['PrezzoUnitario']) || '0',
      total: amount(l['PrezzoTotale']),
      vatRate: decimal(l['AliquotaIVA']) || '0',
      nature: nature(l['Natura']),
      withholding: text(l['Ritenuta']) === 'SI',
    })),
    summary: list(beni['DatiRiepilogo']).map((r) => ({
      rate: dec(decimal(r['AliquotaIVA']) || '0').toFixed(2),
      nature: nature(r['Natura']),
      taxable: amount(r['ImponibileImporto']),
      tax: amount(r['Imposta']),
      legalReference: text(r['RiferimentoNormativo']) || null,
    })),
    payment: dettaglio
      ? {
          dueDate: text(dettaglio['DataScadenzaPagamento']) || null,
          iban: text(dettaglio['IBAN']),
          amount: text(dettaglio['ImportoPagamento']) ? amount(dettaglio['ImportoPagamento']) : null,
        }
      : null,
  }
}

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  removeNSPrefix: true,
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: true,
  // Solo le entità standard di XML: un DOCTYPE viene rifiutato prima di arrivare qui.
  processEntities: true,
  htmlEntities: false,
  isArray: (name) => ARRAYS.has(name),
})

/** xml: testo già decodificato e validato con lo schema. */
export function readFatturaPA(xml: string): ParsedInvoice {
  const root = node(node(parser.parse(xml))['FatturaElettronica'])
  const header = node(root['FatturaElettronicaHeader'])
  const trasmissione = node(header['DatiTrasmissione'])
  return {
    format: text(root['@_versione']),
    recipientCode: text(trasmissione['CodiceDestinatario']).toUpperCase(),
    pec: text(trasmissione['PECDestinatario']).toLowerCase(),
    supplier: party(node(header['CedentePrestatore'])),
    customer: party(node(header['CessionarioCommittente'])),
    bodies: list(root['FatturaElettronicaBody']).map(body),
  }
}

/** Numero progressivo da "45", "45/2026", "2026/45" o "45-2026"; null se non si riconosce o l'anno non torna. */
export function progressiveOf(number: string, year: number): number | null {
  const s = number.trim()
  let m: RegExpExecArray | null
  let n: number | null = null
  if ((m = /^0*(\d{1,9})$/.exec(s))) n = Number(m[1])
  else if ((m = /^0*(\d{1,9})\s*[/-]\s*(\d{4})$/.exec(s))) n = Number(m[2]) === year ? Number(m[1]) : null
  else if ((m = /^(\d{4})\s*[/-]\s*0*(\d{1,9})$/.exec(s))) n = Number(m[1]) === year ? Number(m[2]) : null
  return n && n > 0 ? n : null
}

/** Formato del numero originale: "2026-045" o "2026/45" mettono l'anno davanti; tutti gli altri come "45/2026". */
export function numberFormatOf(number: string): NumberFormat {
  return /^\d{4}\s*[/-]\s*\d{1,9}$/.test(number.trim()) ? 'year_number' : 'number_year'
}
