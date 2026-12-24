// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import {
  dec,
  displayNumber,
  paymentStatus,
  PaymentInput,
  PAYMENT_METHOD_CODES,
  type DocumentKind,
  type NumberFormat,
  type PaymentInfo,
} from '@fic/shared'
import { and, asc, eq, getTableColumns, sql } from 'drizzle-orm'
import { localDate } from './dates'
import type { AppDatabase } from './db/connection'
import { documentPayments, documents, posAttempts } from './db/schema'
import { BadRequestError, NotFoundError, now, ValidationError } from './errors'

/**
 * Incassi delle fatture emesse (SPECS §19). Residuo = netto a pagare − incassi − netto delle note di credito emesse
 * collegate. Importi in centesimi nella valuta della fattura.
 */

const fromCents = (n: number) =>
  `${n < 0 ? '-' : ''}${Math.floor(Math.abs(n) / 100)}.${String(Math.abs(n) % 100).padStart(2, '0')}`

/** Incassato e stornato per fattura, come sottoquery SQL (riusate da elenco, Cose da fare e statistiche). */
export const paidSql = (doc: string) =>
  sql.raw(`COALESCE((SELECT SUM(p.amount) FROM document_payments p WHERE p.document_id = ${doc}.id), 0)`)
export const creditedSql = (doc: string) =>
  sql.raw(
    `COALESCE((SELECT SUM(c.net_amount) FROM documents c WHERE c.related_document_id = ${doc}.id AND c.kind = 'credit_note' AND c.status = 'issued'), 0)`,
  )
export const residualSql = (doc: string) =>
  sql`(${sql.raw(`${doc}.net_amount`)} - ${paidSql(doc)} - ${creditedSql(doc)})`
export const dueSql = (doc: string) => sql.raw(`COALESCE(${doc}.due_date, ${doc}.date)`)

interface Figures {
  net: number
  paid: number
  credited: number
  residual: number
  due: string
}

function figures({ db }: AppDatabase, id: number): Figures & { kind: string; status: string } {
  const r = db.get<Figures & { kind: string; status: string }>(sql`
    SELECT d.kind, d.status, d.net_amount AS net, ${paidSql('d')} AS paid, ${creditedSql('d')} AS credited,
           ${residualSql('d')} AS residual, ${dueSql('d')} AS due
    FROM documents d WHERE d.id = ${id}
  `)
  if (!r) throw new NotFoundError('Documento non trovato.')
  return r
}

export function paymentInfo(database: AppDatabase, id: number, today = localDate()): PaymentInfo | null {
  const f = figures(database, id)
  if (f.kind !== 'invoice' || f.status !== 'issued') return null
  const payments = database.db
    .select({ ...getTableColumns(documentPayments), attemptId: posAttempts.id })
    .from(documentPayments)
    .leftJoin(posAttempts, eq(posAttempts.paymentId, documentPayments.id))
    .where(eq(documentPayments.documentId, id))
    .orderBy(asc(documentPayments.date), asc(documentPayments.id))
    .all()
  return {
    net: fromCents(f.net),
    credited: fromCents(f.credited),
    collected: fromCents(f.paid),
    residual: fromCents(Math.max(f.residual, 0)),
    dueDate: f.due,
    status: paymentStatus({ ...f, today }),
    payments: payments.map((p) => ({
      id: p.id,
      amount: fromCents(p.amount),
      date: p.date,
      method: p.method as PaymentInfo['payments'][number]['method'],
      notes: p.notes,
      pos: p.attemptId !== null,
    })),
  }
}

/** "Registra incasso": importo positivo, al massimo il residuo; incassi parziali ammessi. */
export function addPayment(database: AppDatabase, id: number, input: PaymentInput): PaymentInfo {
  insertPayment(database, id, input)
  return paymentInfo(database, id) as PaymentInfo
}

/** Come addPayment, ma restituisce l'id dell'incasso (usato dal POS, anche dentro un'altra transazione). */
export function insertPayment(database: AppDatabase, id: number, input: PaymentInput): number {
  const parsed = PaymentInput.safeParse(input)
  if (!parsed.success) throw ValidationError.from(parsed.error)
  const p = parsed.data
  return database.sqlite
    .transaction(() => {
      const f = figures(database, id)
      if (f.kind !== 'invoice' || f.status !== 'issued')
        throw new BadRequestError('Gli incassi si registrano sulle fatture emesse.')
      const cents = dec(p.amount).times(100).toNumber()
      if (cents <= 0)
        throw new ValidationError([{ path: 'amount', message: "L'importo deve essere maggiore di zero." }])
      if (cents > f.residual)
        throw new ValidationError([
          {
            path: 'amount',
            message: `L'importo supera il residuo da incassare (${fromCents(Math.max(f.residual, 0)).replace('.', ',')}).`,
          },
        ])
      if (p.date > localDate())
        throw new ValidationError([
          { path: 'date', message: "La data dell'incasso non può essere nel futuro." },
        ])
      return database.db
        .insert(documentPayments)
        .values({
          documentId: id,
          amount: cents,
          date: p.date,
          method: p.method,
          notes: p.notes.trim(),
          createdAt: now(),
        })
        .returning({ id: documentPayments.id })
        .get().id
    })
    .immediate()
}

export interface BulkPaymentResult {
  recorded: {
    id: number
    displayNumber: string
    amount: string
    currency: string
    iban: string | null
    date: string
  }[]
  skipped: { id: number; displayNumber: string; reason: string }[]
}

/**
 * "Registra incasso" su più fatture insieme: per ognuna il residuo da incassare (per una fattura mai incassata,
 * il netto a pagare), con la data della fattura o con una data unica scelta dall'utente. Se la fattura riporta un IBAN, bonifico su quell'IBAN; altrimenti la modalità scelta.
 * Bozze, documenti che non sono fatture e fatture già incassate si saltano, con il motivo. Tutto in una
 * transazione: o si registrano tutti, o nessuno.
 */
export function addBulkPayments(
  database: AppDatabase,
  input: { ids: number[]; date: string | null; method: (typeof PAYMENT_METHOD_CODES)[number] },
): BulkPaymentResult {
  const today = localDate()
  if (input.date !== null && input.date > today)
    throw new ValidationError([{ path: 'date', message: "La data dell'incasso non può essere nel futuro." }])
  return database.sqlite
    .transaction(() => {
      const result: BulkPaymentResult = { recorded: [], skipped: [] }
      for (const id of [...new Set(input.ids)]) {
        const d = database.db.get<{
          kind: DocumentKind
          status: string
          date: string
          number: number | null
          year: number | null
          numberFormat: NumberFormat
          currency: string
          iban: string | null
          residual: number
        }>(sql`
          SELECT d.kind, d.status, d.date, d.number, d.year, d.number_format AS numberFormat, d.currency,
                 NULLIF(trim(json_extract(d.company_snapshot, '$.iban')), '') AS iban, ${residualSql('d')} AS residual
          FROM documents d WHERE d.id = ${id}
        `)
        if (!d) continue
        const label = displayNumber(d.kind, d.number, d.year, d.numberFormat) ?? 'Bozza'
        if (d.kind !== 'invoice' || d.status !== 'issued') {
          result.skipped.push({ id, displayNumber: label, reason: 'Non è una fattura emessa.' })
          continue
        }
        if (d.residual <= 0) {
          result.skipped.push({ id, displayNumber: label, reason: 'Già incassata (o stornata).' })
          continue
        }
        // Data della fattura (mai nel futuro), oppure quella scelta per tutte.
        const paidOn = input.date ?? (d.date > today ? today : d.date)
        const iban = d.iban ? d.iban.replace(/\s+/g, '').toUpperCase() : null
        database.db
          .insert(documentPayments)
          .values({
            documentId: id,
            amount: d.residual,
            date: paidOn,
            method: iban ? 'bank_transfer' : input.method,
            notes: iban ? `Bonifico su IBAN ${iban}` : '',
            createdAt: now(),
          })
          .run()
        result.recorded.push({
          id,
          displayNumber: label,
          amount: fromCents(d.residual),
          currency: d.currency,
          iban,
          date: paidOn,
        })
      }
      return result
    })
    .immediate()
}

export function deletePayment(database: AppDatabase, paymentId: number): PaymentInfo {
  const p = database.db.select().from(documentPayments).where(eq(documentPayments.id, paymentId)).get()
  if (!p) throw new NotFoundError('Incasso non trovato.')
  database.db.delete(documentPayments).where(eq(documentPayments.id, paymentId)).run()
  return paymentInfo(database, p.documentId) as PaymentInfo
}

/** Condizione SQL per il filtro degli incassi nell'elenco delle fatture. */
export function paymentFilter(filter: 'open' | 'overdue' | 'paid', today = localDate()) {
  const issued = and(eq(documents.kind, 'invoice'), eq(documents.status, 'issued'))
  if (filter === 'paid') return and(issued, sql`${residualSql('documents')} <= 0`)
  if (filter === 'overdue')
    return and(issued, sql`${residualSql('documents')} > 0 AND ${dueSql('documents')} < ${today}`)
  return and(issued, sql`${residualSql('documents')} > 0`)
}
