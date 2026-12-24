// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import {
  displayNumber,
  KINDS,
  SDI_PENDING,
  SDI_RESENDABLE,
  sdiStatusRank,
  type DocumentKind,
  type SdiStatus,
} from '@fic/shared'
import { and, desc, eq } from 'drizzle-orm'
import type { AppDatabase } from '../db/connection'
import { counters, documents, sdiReceipts, sdiSubmissions } from '../db/schema'
import { fatturaInput, loadDocument } from '../documents'
import { buildFatturaPA } from '../einvoice/fatturapa'
import { validateFatturaPA } from '../einvoice/xsd'
import { BadRequestError, NotFoundError, now, ValidationError } from '../errors'
import { describeErrors, parseReceipt, receiptTypeOf, type SdiReceipt } from './receipts'

/**
 * Invii allo SdI (SPECS §13). Ogni invio ha un progressivo suo (A0000, A0001…), il nome di file
 * IT<P.IVA>_<progressivo>.xml e l'XML esatto inviato. Il documento riporta lo stato dell'ultimo invio.
 */

export type Submission = typeof sdiSubmissions.$inferSelect

const COUNTER = 'sdi_progressive'

/** A0000, A0001 … AZZZZ, B0000: alfanumerico, cinque caratteri, mai ripetuto. */
export function formatProgressive(n: number): string {
  const block = 36 ** 4
  return `${String.fromCharCode(65 + Math.floor(n / block))}${(n % block).toString(36).toUpperCase().padStart(4, '0')}`
}

function nextProgressive({ db }: AppDatabase): string {
  const row = db.select().from(counters).where(eq(counters.name, COUNTER)).get()
  const n = row?.value ?? 0
  db.insert(counters)
    .values({ name: COUNTER, value: n + 1 })
    .onConflictDoUpdate({ target: counters.name, set: { value: n + 1 } })
    .run()
  return formatProgressive(n)
}

export function lastSubmission({ db }: AppDatabase, documentId: number): Submission | undefined {
  return db
    .select()
    .from(sdiSubmissions)
    .where(eq(sdiSubmissions.documentId, documentId))
    .orderBy(desc(sdiSubmissions.id))
    .get()
}

function mirror({ db }: AppDatabase, documentId: number): void {
  const last = lastSubmission({ db } as AppDatabase, documentId)
  db.update(documents)
    .set({ sdiStatus: last?.status ?? null })
    .where(eq(documents.id, documentId))
    .run()
}

/** Perché un documento non si può inviare adesso; null se si può. */
export function transmitBlocker(database: AppDatabase, documentId: number): string | null {
  const { row } = loadDocument(database, documentId)
  const kind = row.kind as DocumentKind
  if (kind !== 'invoice' && kind !== 'credit_note' && kind !== 'self_invoice')
    return `${KINDS[kind].plural} non si inviano allo SdI.`
  if (row.healthExpense) return 'La fattura sanitaria è cartacea: non va allo SdI.'
  if (row.status !== 'issued') return 'Prima emetti il documento.'
  if (row.source !== 'manual') return 'I documenti importati sono già passati dallo SdI.'
  const last = lastSubmission(database, documentId)
  if (last && !SDI_RESENDABLE.includes(last.status as SdiStatus))
    return SDI_PENDING.includes(last.status as SdiStatus)
      ? 'Un invio è già in corso.'
      : 'Il documento è già stato consegnato allo SdI.'
  return null
}

/**
 * Nuovo invio con l'XML generato adesso dai dati congelati. PEC: "in coda" (lo spedisce il lavoro di invio);
 * manuale: "da caricare sul portale". Protetto dai doppi clic: la transazione ricontrolla lo stato.
 */
export async function createSubmission(
  database: AppDatabase,
  documentId: number,
  provider: 'pec' | 'manual',
): Promise<Submission> {
  const blocker = transmitBlocker(database, documentId)
  if (blocker) throw new BadRequestError(blocker)
  const doc = loadDocument(database, documentId)
  const number = displayNumber(doc.draft.kind, doc.row.number, doc.row.year, doc.row.numberFormat) as string
  // Controllo dello schema prima di assegnare il progressivo, con un segnaposto dello stesso formato.
  const trial = buildFatturaPA({ ...fatturaInput(doc, number), progressivo: 'A0000' })
  if (trial.issues.length) throw new ValidationError(trial.issues)
  const schema = await validateFatturaPA(trial.xml)
  if (!schema.valid) throw new ValidationError(schema.errors.map(({ path, message }) => ({ path, message })))

  return database.sqlite
    .transaction(() => {
      const again = transmitBlocker(database, documentId)
      if (again) throw new BadRequestError(again)
      const progressive = nextProgressive(database)
      const built = buildFatturaPA({
        ...fatturaInput(loadDocument(database, documentId), number),
        progressivo: progressive,
      })
      const ts = now()
      const row = database.db
        .insert(sdiSubmissions)
        .values({
          documentId,
          provider,
          status: provider === 'pec' ? 'queued' : 'awaiting_upload',
          progressive,
          fileName: built.fileName,
          xml: built.xml,
          createdAt: ts,
          statusAt: ts,
        })
        .returning()
        .get()
      mirror(database, documentId)
      return row
    })
    .immediate()
}

export function requireSubmission({ db }: AppDatabase, id: number): Submission {
  const s = db.select().from(sdiSubmissions).where(eq(sdiSubmissions.id, id)).get()
  if (!s) throw new NotFoundError('Invio non trovato.')
  return s
}

export interface StatusChange {
  status: SdiStatus
  message?: string | null
  sdiId?: string | null
  errors?: SdiReceipt['errors']
  pecMessageId?: string | null
  at?: string
  manual?: boolean
}

/**
 * Cambia lo stato di un invio. Una notifica arrivata fuori ordine non riporta indietro uno stato finale
 * (force: correzione a mano di un esito registrato a mano). Restituisce false se il cambio è stato ignorato.
 */
export function setStatus(database: AppDatabase, id: number, change: StatusChange, force = false): boolean {
  const s = requireSubmission(database, id)
  const current = s.status as SdiStatus
  if (!force && sdiStatusRank(change.status) < sdiStatusRank(current)) return false
  if (!force && sdiStatusRank(change.status) === sdiStatusRank(current) && sdiStatusRank(current) === 3)
    return false
  database.db
    .update(sdiSubmissions)
    .set({
      status: change.status,
      statusAt: change.at ?? now(),
      ...(change.message !== undefined ? { message: change.message } : {}),
      ...(change.sdiId ? { sdiId: change.sdiId } : {}),
      ...(change.errors ? { errors: JSON.stringify(change.errors) } : {}),
      ...(change.pecMessageId !== undefined ? { pecMessageId: change.pecMessageId } : {}),
      ...(change.manual !== undefined ? { manualOutcome: change.manual } : {}),
    })
    .where(eq(sdiSubmissions.id, id))
    .run()
  mirror(database, s.documentId)
  return true
}

const RECEIPT_STATUS = (r: SdiReceipt): SdiStatus | null => {
  switch (r.type) {
    case 'RC':
      return 'delivered'
    case 'MC':
      return 'not_delivered'
    case 'NS':
      return 'discarded'
    case 'NE':
      return r.outcome === 'EC02' ? 'refused' : r.outcome === 'EC01' ? 'accepted' : null
    case 'DT':
      return 'terms_expired'
    // Attestazione di avvenuta trasmissione con impossibilità di recapito (fatture PA).
    case 'AT':
      return 'not_delivered'
    default:
      return null
  }
}

const RECEIPT_MESSAGE = (r: SdiReceipt): string | null => {
  if (r.type === 'NS') return describeErrors(r.errors) || 'Scartata dallo SdI.'
  if (r.type === 'NE') return r.description || null
  if (r.type === 'MC' || r.type === 'AT')
    return 'Il destinatario non è raggiungibile: la fattura è nel suo cassetto fiscale. Mandagli una copia di cortesia.'
  return r.description || null
}

/** Nomi con cui lo SdI può citare il file inviato (con o senza .p7m). */
const sameFile = (a: string, b: string) =>
  a.replace(/\.p7m$/i, '').toLowerCase() === b.replace(/\.p7m$/i, '').toLowerCase()

/**
 * Registra una ricevuta dello SdI sull'invio a cui si riferisce (per nome del file). Le ricevute già viste
 * vengono ignorate. Restituisce l'invio, o null se la ricevuta non riguarda nessun invio dell'app.
 */
export function recordReceipt(
  database: AppDatabase,
  bytes: Uint8Array,
  receiptFileName: string,
  expectedSubmissionId?: number,
): { submission: Submission; receipt: SdiReceipt; changed: boolean } | null {
  const receipt = parseReceipt(bytes, receiptFileName)
  const { db } = database
  const candidates = db
    .select()
    .from(sdiSubmissions)
    .all()
    .filter((s) => sameFile(s.fileName, receipt.fileName))
  const submission = candidates.at(-1)
  if (expectedSubmissionId !== undefined && submission?.id !== expectedSubmissionId)
    throw new BadRequestError(
      `La ricevuta riguarda il file ${receipt.fileName || '(senza nome)'}, non questo invio.`,
    )
  if (!submission) return null
  return database.sqlite
    .transaction(() => {
      const exists = db
        .select({ id: sdiReceipts.id })
        .from(sdiReceipts)
        .where(and(eq(sdiReceipts.submissionId, submission.id), eq(sdiReceipts.fileName, receiptFileName)))
        .get()
      if (exists) return { submission, receipt, changed: false }
      db.insert(sdiReceipts)
        .values({
          submissionId: submission.id,
          type: receipt.type,
          fileName: receiptFileName || `${receipt.type}.xml`,
          content: Buffer.from(bytes),
          receivedAt: now(),
        })
        .run()
      const status = RECEIPT_STATUS(receipt)
      const changed = status
        ? setStatus(database, submission.id, {
            status,
            message: RECEIPT_MESSAGE(receipt),
            sdiId: receipt.sdiId || null,
            errors: receipt.type === 'NS' ? receipt.errors : undefined,
            manual: false,
          })
        : false
      return { submission: requireSubmission(database, submission.id), receipt, changed }
    })
    .immediate()
}

// --- Canale manuale ---

/** "Annulla": solo prima del caricamento sul portale; il documento torna inviabile. */
export function cancelSubmission(database: AppDatabase, id: number): void {
  const s = requireSubmission(database, id)
  if (s.status !== 'awaiting_upload')
    throw new BadRequestError('Si può annullare solo un invio non ancora caricato sul portale.')
  database.sqlite
    .transaction(() => {
      database.db.delete(sdiSubmissions).where(eq(sdiSubmissions.id, id)).run()
      mirror(database, s.documentId)
    })
    .immediate()
}

/** Esito inserito a mano (o corretto): stato, data, identificativo SdI e nota. */
export function recordManualOutcome(
  database: AppDatabase,
  id: number,
  outcome: { status: SdiStatus; date: string; sdiId: string; note: string },
): Submission {
  const s = requireSubmission(database, id)
  if (s.provider !== 'manual')
    throw new BadRequestError("L'esito si inserisce a mano solo per gli invii dal portale.")
  const { row } = loadDocument(database, s.documentId)
  const pa = row.contactSnapshot ? JSON.parse(row.contactSnapshot).type === 'public_administration' : false
  if (['accepted', 'refused', 'terms_expired'].includes(outcome.status) && !pa)
    throw new BadRequestError(
      'Accettata, rifiutata e decorrenza termini valgono solo per le fatture alla PA.',
    )
  if (outcome.status === 'queued' || outcome.status === 'awaiting_upload' || outcome.status === 'failed')
    throw new BadRequestError('Esito non ammesso.')
  // Esiti a mano: correggibili, quindi senza il vincolo dell'ordine degli stati.
  setStatus(
    database,
    id,
    {
      status: outcome.status,
      at: `${outcome.date}T12:00:00.000Z`,
      sdiId: outcome.sdiId.trim() || null,
      message: outcome.note.trim() || null,
      manual: true,
    },
    true,
  )
  return requireSubmission(database, id)
}

export interface SubmissionView {
  id: number
  provider: 'pec' | 'manual'
  status: SdiStatus
  progressive: string
  fileName: string
  sdiId: string | null
  message: string | null
  errors: { code: string; description: string; hint: string }[]
  manualOutcome: boolean
  createdAt: string
  statusAt: string
  receipts: { id: number; type: string; fileName: string; receivedAt: string }[]
}

export function listSubmissions({ db }: AppDatabase, documentId: number): SubmissionView[] {
  const rows = db
    .select()
    .from(sdiSubmissions)
    .where(eq(sdiSubmissions.documentId, documentId))
    .orderBy(desc(sdiSubmissions.id))
    .all()
  return rows.map((s) => ({
    id: s.id,
    provider: s.provider,
    status: s.status as SdiStatus,
    progressive: s.progressive,
    fileName: s.fileName,
    sdiId: s.sdiId,
    message: s.message,
    errors: JSON.parse(s.errors) as SubmissionView['errors'],
    manualOutcome: s.manualOutcome,
    createdAt: s.createdAt,
    statusAt: s.statusAt,
    receipts: db
      .select({
        id: sdiReceipts.id,
        type: sdiReceipts.type,
        fileName: sdiReceipts.fileName,
        receivedAt: sdiReceipts.receivedAt,
      })
      .from(sdiReceipts)
      .where(eq(sdiReceipts.submissionId, s.id))
      .orderBy(sdiReceipts.id)
      .all(),
  }))
}

export { receiptTypeOf }
