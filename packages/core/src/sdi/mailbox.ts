// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { simpleParser, type ParsedMail } from 'mailparser'
import { and, eq } from 'drizzle-orm'
import { pecAccounts, sdiReceptions, sdiSubmissions } from '../db/schema'
import { now } from '../errors'
import { importInvoiceFile, type ImportContext } from '../imports/invoices'
import { unwrapP7m } from '../imports/containers'
import { receiptTypeOf } from './receipts'
import { recordReceipt, setStatus } from './submissions'

/**
 * Un messaggio letto dalla casella PEC (SPECS §13, §14). Tre casi:
 * - ricevuta del gestore PEC (X-Ricevuta): un invio non accettato o non consegnato diventa "non riuscito";
 * - busta di posta certificata con dentro postacert.eml dallo SdI: ricevute degli invii o fatture ricevute;
 * - tutto il resto: ignorato (la casella è anche quella di tutti i giorni).
 */

export type MailboxEvent =
  | { kind: 'status'; documentId: number; status: string }
  | { kind: 'received'; documentId: number | null; fileName: string; ok: boolean; message: string }

const FAILING_RECEIPTS = new Set(['non-accettazione', 'errore-consegna', 'rilevazione-virus'])
const SDI_ADDRESS = /^sdi\d+@pec\.fatturapa\.it$/i

const header = (m: ParsedMail, name: string) => {
  const v = m.headers.get(name)
  return typeof v === 'string' ? v.trim() : v ? String(v).trim() : ''
}
const bareId = (id: string) => id.trim().replace(/^<|>$/g, '')

const isInvoiceFile = (name: string) => /\.(xml|xml\.p7m|p7m)$/i.test(name) && receiptTypeOf(name) === null

/**
 * Il messaggio originale (postacert.eml) dentro la busta di posta certificata. mailparser fonde i messaggi
 * incorporati nel messaggio esterno e ne perde il mittente: si ritaglia la parte message/rfc822 dal sorgente
 * (che per regola non è codificata in base64) e la si legge come messaggio a sé.
 */
export function innerMessageSource(source: Buffer): Buffer | null {
  const text = source.toString('latin1')
  const typeAt = text.search(/^Content-Type:\s*message\/rfc822/im)
  if (typeAt < 0) return null
  // Separatore della parte: l'ultima riga "--boundary" prima delle intestazioni della parte.
  const before = text.slice(0, typeAt)
  const sep = /(?:^|\n)(--[^\r\n]+)\r?\n(?:(?!\n--)[\s\S])*$/.exec(before)
  const boundary = sep?.[1]?.trim()
  const headersEnd = /\r?\n\r?\n/.exec(text.slice(typeAt))
  if (!boundary || !headersEnd) return null
  const start = typeAt + headersEnd.index + headersEnd[0].length
  const end = text.indexOf(`\n${boundary}`, start)
  const body = text.slice(start, end < 0 ? undefined : end).replace(/\r?$/, '')
  return Buffer.from(body, 'latin1')
}

export async function processMessage(
  ctx: ImportContext,
  source: Buffer,
  uid: number,
): Promise<MailboxEvent[]> {
  const { database } = ctx
  const outer = await simpleParser(source, { skipHtmlToText: true, skipTextToHtml: true })
  const events: MailboxEvent[] = []

  // 1. Ricevute del gestore PEC: dicono se il messaggio è arrivato allo SdI.
  const ricevuta = header(outer, 'x-ricevuta').toLowerCase()
  if (ricevuta) {
    const ref = bareId(header(outer, 'x-riferimento-message-id'))
    if (!ref || !FAILING_RECEIPTS.has(ricevuta)) return events
    const sub = database.db
      .select()
      .from(sdiSubmissions)
      .all()
      .find((s) => s.pecMessageId && bareId(s.pecMessageId) === ref)
    if (!sub) return events
    const reason =
      ricevuta === 'non-accettazione'
        ? 'Il gestore PEC non ha accettato il messaggio.'
        : ricevuta === 'rilevazione-virus'
          ? 'Il gestore PEC ha segnalato un virus nel messaggio.'
          : 'Il gestore PEC non è riuscito a consegnare il messaggio allo SdI.'
    if (setStatus(database, sub.id, { status: 'failed', message: `${reason} ${outer.subject ?? ''}`.trim() }))
      events.push({ kind: 'status', documentId: sub.documentId, status: 'failed' })
    return events
  }

  // 2. Posta certificata: il messaggio originale è in postacert.eml.
  const innerSource = innerMessageSource(source)
  if (!innerSource) return events
  const inner = await simpleParser(innerSource, { skipHtmlToText: true, skipTextToHtml: true })
  const from = inner.from?.value[0]?.address ?? ''
  if (!SDI_ADDRESS.test(from)) return events
  // Si risponde sempre all'indirizzo sdiNN indicato dallo SdI.
  database.db.update(pecAccounts).set({ sdiAddress: from.toLowerCase() }).where(eq(pecAccounts.id, 1)).run()

  const files = inner.attachments.filter((a) => a.filename)
  for (const a of files) {
    const name = a.filename as string
    const type = receiptTypeOf(name)
    if (type && type !== 'MT') {
      try {
        const r = recordReceipt(database, new Uint8Array(a.content), name)
        if (r?.changed)
          events.push({ kind: 'status', documentId: r.submission.documentId, status: r.submission.status })
      } catch {
        // Ricevuta illeggibile o di un altro invio: non blocca il resto della casella.
      }
    }
  }

  // Fatture ricevute dai fornitori (accompagnate dai metadati MT).
  const key = bareId(outer.messageId ?? `uid-${uid}`)
  for (const a of files.filter((f) => isInvoiceFile(f.filename as string))) {
    const name = a.filename as string
    const existing = database.db
      .select()
      .from(sdiReceptions)
      .where(and(eq(sdiReceptions.messageKey, key), eq(sdiReceptions.fileName, name)))
      .get()
    if (existing && existing.status !== 'pending') continue
    events.push(await receive(ctx, key, name, Buffer.from(a.content), existing?.id ?? null))
  }
  return events
}

/** Importa una fattura ricevuta e aggiorna il registro. Un errore temporaneo resta "in attesa" e si riprova. */
export async function receive(
  ctx: ImportContext,
  key: string,
  fileName: string,
  content: Buffer,
  existingId: number | null,
): Promise<MailboxEvent> {
  const { db } = ctx.database
  const ts = now()
  const id =
    existingId ??
    db
      .insert(sdiReceptions)
      .values({ messageKey: key, fileName, status: 'pending', content, createdAt: ts, updatedAt: ts })
      .returning({ id: sdiReceptions.id })
      .get().id
  let status: 'pending' | 'imported' | 'duplicate' | 'error'
  let message: string
  let documentId: number | null = null
  try {
    const xml = fileName.toLowerCase().endsWith('.p7m') ? unwrapP7m(content) : new Uint8Array(content)
    const outcomes = await importInvoiceFile(
      { ...ctx, source: 'sdi' },
      { name: fileName, xml, original: new Uint8Array(content), originalName: fileName },
    )
    const first = outcomes[0]
    status = outcomes.every((o) => o.status === 'duplicate')
      ? 'duplicate'
      : outcomes.some((o) => o.status === 'imported')
        ? 'imported'
        : 'error'
    message = outcomes.map((o) => o.message).join(' ')
    documentId = outcomes.find((o) => o.documentId)?.documentId ?? null
    if (!first) status = 'error'
  } catch (err) {
    status = 'pending'
    message = `Errore temporaneo, si riprova alla prossima lettura: ${err instanceof Error ? err.message : String(err)}`
  }
  const row = db.select().from(sdiReceptions).where(eq(sdiReceptions.id, id)).get()
  db.update(sdiReceptions)
    .set({
      status,
      message,
      documentId,
      attempts: (row?.attempts ?? 0) + 1,
      // Il contenuto serve solo finché si deve riprovare.
      content: status === 'pending' ? content : null,
      updatedAt: now(),
    })
    .where(eq(sdiReceptions.id, id))
    .run()
  return {
    kind: 'received',
    documentId,
    fileName,
    ok: status === 'imported' || status === 'duplicate',
    message,
  }
}

/** Riprova le fatture rimaste in attesa (errore temporaneo all'ultima lettura). */
export async function retryPending(ctx: ImportContext): Promise<MailboxEvent[]> {
  const pending = ctx.database.db
    .select()
    .from(sdiReceptions)
    .where(eq(sdiReceptions.status, 'pending'))
    .all()
  const out: MailboxEvent[] = []
  for (const p of pending)
    if (p.content) out.push(await receive(ctx, p.messageKey, p.fileName, Buffer.from(p.content), p.id))
  return out
}
