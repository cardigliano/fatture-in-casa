// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { XMLParser } from 'fast-xml-parser'
import { unwrapP7m } from '../imports/containers'

/**
 * Ricevute e notifiche dello SdI (SPECS §13): RC, NS, MC, NE, DT, AT e i metadati MT delle fatture ricevute,
 * firmate o no (la firma non si verifica). Il nome del file segue lo schema dello SdI:
 * IT01234567890_00001_RC_001.xml, eventualmente .p7m.
 */

export const RECEIPT_TYPES = ['RC', 'NS', 'MC', 'NE', 'DT', 'AT', 'MT', 'EC', 'SE'] as const
export type ReceiptType = (typeof RECEIPT_TYPES)[number]

const ROOTS: Record<string, ReceiptType> = {
  RicevutaConsegna: 'RC',
  NotificaScarto: 'NS',
  NotificaMancataConsegna: 'MC',
  NotificaEsito: 'NE',
  NotificaDecorrenzaTermini: 'DT',
  AttestazioneTrasmissioneFattura: 'AT',
  MetadatiInvioFile: 'MT',
  NotificaEsitoCommittente: 'EC',
  ScartoEsitoCommittente: 'SE',
}

export interface SdiReceipt {
  type: ReceiptType
  sdiId: string
  /** Nome del file della fattura a cui si riferisce. */
  fileName: string
  receivedAt: string | null
  deliveredAt: string | null
  errors: { code: string; description: string; hint: string }[]
  /** Esito del committente PA nella NE: EC01 accettata, EC02 rifiutata. */
  outcome: 'EC01' | 'EC02' | null
  description: string
  note: string
}

const PATTERN = /_(RC|NS|MC|NE|DT|AT|MT|EC|SE)_\d{3}\.xml(\.p7m)?$/i

/** Tipo di messaggio dal nome del file; null se il file non è una ricevuta o una notifica dello SdI. */
export function receiptTypeOf(fileName: string): ReceiptType | null {
  return (PATTERN.exec(fileName)?.[1]?.toUpperCase() as ReceiptType | undefined) ?? null
}

const parser = new XMLParser({
  ignoreAttributes: true,
  removeNSPrefix: true,
  parseTagValue: false,
  trimValues: true,
  processEntities: true,
  htmlEntities: false,
  isArray: (name) => name === 'Errore',
})

type Node = Record<string, unknown>
const node = (v: unknown): Node => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Node) : {})
const text = (v: unknown) => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '')

export class ReceiptError extends Error {}

export function parseReceipt(bytes: Uint8Array, fileName = ''): SdiReceipt {
  let content = bytes
  if (fileName.toLowerCase().endsWith('.p7m') || (bytes[0] === 0x30 && (bytes[1] ?? 0) >= 0x80)) {
    try {
      content = unwrapP7m(bytes)
    } catch {
      throw new ReceiptError('Ricevuta firmata non leggibile.')
    }
  }
  const xml = new TextDecoder('utf-8').decode(content)
  if (/<!DOCTYPE/i.test(xml))
    throw new ReceiptError('Il file contiene una DOCTYPE: non è una ricevuta dello SdI.')
  let doc: Node
  try {
    doc = node(parser.parse(xml))
  } catch {
    throw new ReceiptError('Il file non è un XML leggibile.')
  }
  const rootName = Object.keys(doc).find((k) => k in ROOTS)
  if (!rootName) throw new ReceiptError('Il file non è una ricevuta o una notifica dello SdI.')
  const r = node(doc[rootName])
  const esito = node(r['EsitoCommittente'])
  const outcome = text(esito['Esito'])
  const errors = (r['ListaErrori'] ? (node(r['ListaErrori'])['Errore'] as unknown[]) : []).map((e) => {
    const n = node(e)
    return { code: text(n['Codice']), description: text(n['Descrizione']), hint: text(n['Suggerimento']) }
  })
  return {
    type: ROOTS[rootName] as ReceiptType,
    sdiId: text(r['IdentificativoSdI']),
    fileName: text(r['NomeFile']),
    receivedAt: text(r['DataOraRicezione']) || null,
    deliveredAt: text(r['DataOraConsegna']) || null,
    errors,
    outcome: outcome === 'EC01' || outcome === 'EC02' ? outcome : null,
    description: text(r['Descrizione']) || text(esito['Descrizione']),
    note: text(r['Note']),
  }
}

/** "00404 – Fattura duplicata (Controlla il numero)" per ogni errore della notifica di scarto. */
export function describeErrors(errors: SdiReceipt['errors']): string {
  return errors.map((e) => `${e.code} – ${e.description}${e.hint ? ` (${e.hint})` : ''}`).join('; ')
}
