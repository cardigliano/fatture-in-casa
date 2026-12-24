// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import type { TsExpenseItem, TsOperation } from '@fic/shared'

/**
 * Richieste SOAP del servizio sincrono DocumentoSpesa730p (kit730P_ver_20240214). Gli elementi seguono l'ordine
 * dello schema DocumentoSpesa730pSchema.xsd; i campi riservati arrivano già cifrati.
 */

export const TS_NAMESPACE = 'http://documentospesap730.sanita.finanze.it'

export const SOAP_ACTIONS: Record<TsOperation, string> = {
  insert: 'inserimento.documentospesap730.sanita.finanze.it',
  update: 'variazione.documentospesap730.sanita.finanze.it',
  refund: 'rimborso.documentospesap730.sanita.finanze.it',
  cancel: 'cancellazione.documentospesap730.sanita.finanze.it',
}

/**
 * Identificativo di un documento fiscale: partita IVA, data di emissione, dispositivo e numero. Fatture e note di
 * credito hanno numerazioni separate (1/2026 può esistere in entrambe): il dispositivo distingue le serie.
 */
export interface TsDocumentId {
  vatNumber: string
  date: string
  device: number
  number: string
}

export interface TsExpense {
  id: TsDocumentId
  paymentDate: string
  /** Pagamento prima della data del documento. */
  paidInAdvance: boolean
  /** Codice fiscale del paziente già cifrato; null con l'opposizione. */
  citizenTaxCode: string | null
  items: TsExpenseItem[]
  traceable: boolean
  opposition: boolean
}

export interface TsRequest {
  operation: TsOperation
  /** Pincode e codice fiscale del titolare, cifrati. */
  pincode: string
  ownerTaxCode: string
  /** Inserimento, variazione e rimborso. */
  expense?: TsExpense
  /** Rimborso: la fattura rimborsata; cancellazione: il documento da cancellare. */
  target?: TsDocumentId
}

const esc = (v: string) =>
  v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const el = (name: string, content: string) => `<doc:${name}>${content}</doc:${name}>`
const text = (name: string, value: string) => el(name, esc(value))

function documentId(name: string, id: TsDocumentId): string {
  return el(
    name,
    text('pIva', id.vatNumber) +
      text('dataEmissione', id.date) +
      el('numDocumentoFiscale', text('dispositivo', String(id.device)) + text('numDocumento', id.number)),
  )
}

function expense(name: string, e: TsExpense): string {
  const items = e.items
    .map((v) =>
      el(
        'voceSpesa',
        text('tipoSpesa', v.expenseType) +
          text('importo', v.amount) +
          (v.vatRate ? text('aliquotaIVA', v.vatRate) : v.vatNature ? text('naturaIVA', v.vatNature) : ''),
      ),
    )
    .join('')
  return el(
    name,
    documentId('idSpesa', e.id) +
      text('dataPagamento', e.paymentDate) +
      (e.paidInAdvance ? text('flagPagamentoAnticipato', '1') : '') +
      (e.opposition || !e.citizenTaxCode ? '' : text('cfCittadino', e.citizenTaxCode)) +
      items +
      text('pagamentoTracciato', e.traceable ? 'SI' : 'NO') +
      text('tipoDocumento', 'F') +
      text('flagOpposizione', e.opposition ? '1' : '0'),
  )
}

const ROOTS: Record<TsOperation, string> = {
  insert: 'inserimentoDocumentoSpesaRequest',
  update: 'variazioneDocumentoSpesaRequest',
  refund: 'rimborsoDocumentoSpesaRequest',
  cancel: 'cancellazioneDocumentoSpesaRequest',
}

/** Corpo della richiesta (l'elemento dentro soapenv:Body). */
export function requestBody(r: TsRequest): string {
  const need = <T>(v: T | undefined, what: string): T => {
    if (!v) throw new Error(`Richiesta ${r.operation} senza ${what}.`)
    return v
  }
  const head = text('pincode', r.pincode) + el('Proprietario', text('cfProprietario', r.ownerTaxCode))
  let body: string
  switch (r.operation) {
    case 'insert':
      body = expense('idInserimentoDocumentoFiscale', need(r.expense, 'spesa'))
      break
    case 'update':
      body = expense('idVariazioneDocumentoFiscale', need(r.expense, 'spesa'))
      break
    case 'refund':
      body =
        documentId('idRimborsoDocumentoFiscale', need(r.target, 'fattura rimborsata')) +
        expense('DocumentoSpesa', need(r.expense, 'spesa'))
      break
    case 'cancel':
      body = documentId('idCancellazioneDocumentoFiscale', need(r.target, 'documento'))
      break
  }
  return `<doc:${ROOTS[r.operation]} xmlns:doc="${TS_NAMESPACE}">${head}${body}</doc:${ROOTS[r.operation]}>`
}

export function soapEnvelope(r: TsRequest): string {
  return (
    '<?xml version="1.0" encoding="UTF-8"?>' +
    '<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/">' +
    `<soapenv:Header/><soapenv:Body>${requestBody(r)}</soapenv:Body></soapenv:Envelope>`
  )
}
