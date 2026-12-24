// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import {
  EMAIL_MAX_ATTEMPTS,
  type DocumentEmailState,
  type EmailAccountInput,
  type EmailSettings,
} from '@fic/shared'
import { and, asc, desc, eq } from 'drizzle-orm'
import { getCompany, getLogo } from '../company'
import type { AppDatabase } from '../db/connection'
import { documentEmails, emailAccount } from '../db/schema'
import { getDocument } from '../documents'
import { documentPdfHtml } from '../document-files'
import { BadRequestError, NotFoundError, now, ValidationError } from '../errors'
import { pdfFileName } from '../pdf/document-html'
import {
  companyName,
  documentMail,
  documentSubject,
  isCourtesyCopy,
  logoAttachment,
  testMail,
} from './template'
import { ficLogoAttachment } from './fic-logo'
import { sampleInvoice } from './sample'
import type { MailTransport, SmtpAccount } from './transport'

/**
 * Email dei documenti (SPECS §20). Si inviano dall'account SMTP dell'azienda, provato con un'email di prova.
 * Ogni invio va in coda con il PDF allegato e ha al massimo 3 tentativi (subito, dopo 1 e dopo 5 minuti); se non
 * riesce, il documento resta emesso e l'errore resta nello storico. Al massimo 20 email al minuto.
 */

type AccountRow = typeof emailAccount.$inferSelect
type EmailRow = typeof documentEmails.$inferSelect

export type RenderPdf = (html: string) => Promise<Uint8Array>

export interface EmailServiceOptions {
  renderPdf?: RenderPdf
  /** Attese prima del secondo e del terzo tentativo. */
  retryDelaysMs?: number[]
  /** Pausa fra due invii (20 al minuto). */
  spacingMs?: number
  notify?: (title: string, body: string) => void
  log?: (message: string) => void
}

const CONNECTION_FIELDS = ['address', 'username', 'password', 'smtpHost', 'smtpPort', 'smtpSecurity'] as const
const EMAIL = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/
/** Documenti che si mandano al cliente: niente bozze, acquisti e autofatture (SPECS §20). */
const SENDABLE = new Set(['invoice', 'credit_note', 'quote', 'proforma'])

/** "a@b.it; c@d.it" → ["a@b.it", "c@d.it"]; null se un indirizzo non è valido. */
export function parseAddresses(input: string): string[] | null {
  const list = input
    .split(/[,;\s]+/)
    .map((s) => s.trim())
    .filter(Boolean)
  return list.every((a) => EMAIL.test(a)) ? list : null
}

/**
 * Gmail mostra la password per le app in quattro gruppi ("abcd efgh ijkl mnop"): incollata così, gli spazi non
 * fanno parte della password. Solo per Gmail e solo con quella forma; le altre password restano come sono.
 */
export function normalizeAppPassword(host: string, password: string | null): string | null {
  if (password === null) return null
  const p = password.trim()
  if (/(^|\.)(gmail|googlemail)\.com$/i.test(host.trim()) && /^[a-z]{4}( [a-z]{4}){3}$/i.test(p))
    return p.replace(/ /g, '')
  return password
}

export class EmailService {
  private running: Promise<void> | null = null
  private runAgain = false
  private retryTimer: ReturnType<typeof setTimeout> | null = null
  private readonly retryDelays: number[]
  private stopped = false

  constructor(
    private readonly database: AppDatabase,
    private readonly transport: MailTransport,
    private readonly options: EmailServiceOptions = {},
  ) {
    this.retryDelays = options.retryDelaysMs ?? [60_000, 5 * 60_000]
  }

  private get db() {
    return this.database.db
  }

  /** Immagini in linea: il logo dell'azienda (cid:logo) e il simbolo di Fatture in Casa (cid:fic-logo), sempre. */
  private inline(logo: ReturnType<typeof logoAttachment>) {
    return [...(logo ? [logo] : []), ficLogoAttachment()]
  }

  // --- Account ---

  private account(): AccountRow | null {
    return this.db.select().from(emailAccount).where(eq(emailAccount.id, 1)).get() ?? null
  }

  private smtp(row: AccountRow): SmtpAccount {
    return {
      address: row.address,
      username: row.username,
      password: row.password,
      smtpHost: row.smtpHost,
      smtpPort: row.smtpPort,
      smtpSecurity: row.smtpSecurity,
    }
  }

  settings(): EmailSettings {
    const a = this.account()
    const company = getCompany(this.database)
    return {
      account: a
        ? {
            address: a.address,
            username: a.username,
            smtpHost: a.smtpHost,
            smtpPort: a.smtpPort,
            smtpSecurity: a.smtpSecurity,
            hasPassword: a.password !== '',
            verifiedAt: a.verifiedAt,
            lastError: a.lastError,
            lastErrorAt: a.lastErrorAt,
          }
        : null,
      fromName: companyName(company),
      replyTo: this.replyTo(a),
    }
  }

  /** Le risposte vanno all'email dell'azienda (o alla PEC), se diversa dal mittente. */
  private replyTo(a: AccountRow | null): string | null {
    const company = getCompany(this.database)
    const reply = (company?.email || company?.pec || '').trim().toLowerCase()
    return reply && reply !== a?.address ? reply : null
  }

  save(input: EmailAccountInput): EmailSettings {
    const current = this.account()
    const password = normalizeAppPassword(input.smtpHost, input.password) ?? current?.password
    const next = {
      address: input.address.trim().toLowerCase(),
      username: input.username.trim(),
      password: password ?? '',
      smtpHost: input.smtpHost.trim(),
      smtpPort: input.smtpPort,
      smtpSecurity: input.smtpSecurity,
    }
    const issues = []
    if (!EMAIL.test(next.address)) issues.push({ path: 'address', message: 'Indirizzo email non valido.' })
    if (!next.username) issues.push({ path: 'username', message: 'Nome utente: obbligatorio.' })
    if (!next.smtpHost) issues.push({ path: 'smtpHost', message: 'Server SMTP: obbligatorio.' })
    if (!password) issues.push({ path: 'password', message: 'Inserisci la password.' })
    if (issues.length) throw new ValidationError(issues)
    const changed = !current || CONNECTION_FIELDS.some((f) => String(current[f]) !== String(next[f]))
    const values = { ...next, updatedAt: now(), ...(changed ? { verifiedAt: null } : {}) }
    this.db
      .insert(emailAccount)
      .values({ id: 1, ...values })
      .onConflictDoUpdate({ target: emailAccount.id, set: values })
      .run()
    return this.settings()
  }

  /** Email di prova all'indirizzo dell'account: se arriva al server, l'account è pronto. */
  async test(): Promise<EmailSettings> {
    const a = this.account()
    if (!a) throw new BadRequestError("Prima inserisci i dati dell'account email.")
    const company = getCompany(this.database)
    const logo = logoAttachment(getLogo(this.database))
    const content = testMail(company, logo !== null)
    try {
      await this.transport.send(this.smtp(a), {
        from: { name: companyName(company), address: a.address },
        replyTo: null,
        to: [a.address],
        cc: [],
        ...content,
        attachments: this.inline(logo),
      })
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      // Nel log per l'assistenza: server, porta e utente, mai la password.
      this.options.log?.(
        `Email di prova non riuscita (${a.smtpHost}:${a.smtpPort}, ${a.username}): ${message}`,
      )
      this.db
        .update(emailAccount)
        .set({ verifiedAt: null, lastError: message, lastErrorAt: now() })
        .where(eq(emailAccount.id, 1))
        .run()
      throw new BadRequestError(message)
    }
    this.db
      .update(emailAccount)
      .set({ verifiedAt: now(), lastError: null, lastErrorAt: null })
      .where(eq(emailAccount.id, 1))
      .run()
    return this.settings()
  }

  /**
   * Email di esempio all'indirizzo dell'account: la stessa che riceve un cliente, con una fattura inventata in
   * PDF, per vedere com'è fatta prima di mandarne una vera. L'oggetto comincia con "[Esempio]".
   */
  async sample(): Promise<{ to: string }> {
    const a = this.account()
    if (!a?.verifiedAt)
      throw new BadRequestError("L'account email non è pronto: salvalo e invia l'email di prova.")
    if (!this.options.renderPdf) throw new BadRequestError('Generazione del PDF non disponibile.')
    const { detail, pdfHtml } = sampleInvoice(this.database)
    const company = getCompany(this.database)
    const logo = logoAttachment(getLogo(this.database))
    const pdf = await this.options.renderPdf(pdfHtml)
    const content = documentMail(detail, company, '', logo !== null)
    try {
      await this.transport.send(this.smtp(a), {
        from: { name: companyName(company), address: a.address },
        replyTo: this.replyTo(a),
        to: [a.address],
        cc: [],
        subject: `[Esempio] ${content.subject}`,
        text: content.text,
        html: content.html,
        attachments: [
          { filename: pdfFileName(detail), content: Buffer.from(pdf), contentType: 'application/pdf' },
          ...this.inline(logo),
        ],
      })
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      this.options.log?.(
        `Email di esempio non riuscita (${a.smtpHost}:${a.smtpPort}, ${a.username}): ${message}`,
      )
      throw new BadRequestError(message)
    }
    return { to: a.address }
  }

  // --- Documenti ---

  private blocker(id: number): string | null {
    const d = getDocument(this.database, id)
    if (!SENDABLE.has(d.kind)) return 'Acquisti e autofatture non si inviano al cliente.'
    if (d.status !== 'issued') return 'Emetti il documento prima di inviarlo.'
    return null
  }

  documentState(id: number): DocumentEmailState {
    const d = getDocument(this.database, id)
    const contact = (d.contact ?? {}) as { email?: string; pec?: string }
    const a = this.account()
    const history = this.db
      .select()
      .from(documentEmails)
      .where(eq(documentEmails.documentId, id))
      .orderBy(desc(documentEmails.id))
      .all()
    return {
      blocker: this.blocker(id),
      accountReady: Boolean(a?.verifiedAt),
      defaultRecipient: contact.email || '',
      subject: documentSubject(d, getCompany(this.database)),
      courtesyCopy: isCourtesyCopy(d),
      history: history.map((e) => ({
        id: e.id,
        recipient: e.recipient,
        cc: e.cc,
        subject: e.subject,
        status: e.status,
        attempts: e.attempts,
        error: e.error,
        nextAttemptAt: e.status === 'queued' ? e.nextAttemptAt : null,
        createdAt: e.createdAt,
        sentAt: e.sentAt,
      })),
    }
  }

  /** Mette in coda l'email di un documento e la spedisce subito; restituisce l'id dell'invio. */
  queue(input: { id: number; recipient: string; cc: string; message: string }): number {
    const blocker = this.blocker(input.id)
    if (blocker) throw new BadRequestError(blocker)
    if (!this.account()?.verifiedAt)
      throw new BadRequestError(
        "L'account email non è pronto: configuralo in Dati azienda e invia l'email di prova.",
      )
    const to = parseAddresses(input.recipient)
    const cc = parseAddresses(input.cc)
    const issues = []
    if (!to?.length) issues.push({ path: 'recipient', message: 'Inserisci un indirizzo email valido.' })
    if (!cc) issues.push({ path: 'cc', message: 'Uno degli indirizzi in copia non è valido.' })
    if ((to?.length ?? 0) + (cc?.length ?? 0) > 10)
      issues.push({ path: 'recipient', message: 'Al massimo 10 destinatari per email.' })
    if (issues.length) throw new ValidationError(issues)
    const d = getDocument(this.database, input.id)
    const row = this.db
      .insert(documentEmails)
      .values({
        documentId: input.id,
        recipient: to!.join(', '),
        cc: cc!.join(', '),
        subject: documentSubject(d, getCompany(this.database)),
        message: input.message.trim(),
        status: 'queued',
        nextAttemptAt: now(),
        createdAt: now(),
      })
      .returning({ id: documentEmails.id })
      .get()
    void this.run()
    return row.id
  }

  /** Ritenta un'email non riuscita (dalla pagina Sistema o dal riquadro del documento). */
  retry(emailId: number): void {
    const e = this.db.select().from(documentEmails).where(eq(documentEmails.id, emailId)).get()
    if (!e) throw new NotFoundError('Email non trovata.')
    if (e.status !== 'failed') throw new BadRequestError("Si ritenta solo un'email non riuscita.")
    this.db
      .update(documentEmails)
      .set({ status: 'queued', attempts: 0, error: null, nextAttemptAt: now() })
      .where(eq(documentEmails.id, emailId))
      .run()
    void this.run()
  }

  delete(emailId: number): void {
    const e = this.db.select().from(documentEmails).where(eq(documentEmails.id, emailId)).get()
    if (!e) throw new NotFoundError('Email non trovata.')
    if (e.status !== 'failed') throw new BadRequestError("Si elimina solo un'email non riuscita.")
    this.db.delete(documentEmails).where(eq(documentEmails.id, emailId)).run()
  }

  // --- Coda ---

  /** Spedisce le email in coda arrivate al loro momento, una alla volta. */
  run(): Promise<void> {
    this.runAgain = true
    if (this.running) return this.running
    this.running = (async () => {
      while (this.runAgain && !this.stopped) {
        this.runAgain = false
        const due = this.db
          .select()
          .from(documentEmails)
          .where(eq(documentEmails.status, 'queued'))
          .orderBy(asc(documentEmails.id))
          .all()
          .filter((e) => !e.nextAttemptAt || Date.parse(e.nextAttemptAt) <= Date.now())
        for (const [i, e] of due.entries()) {
          if (this.stopped) break
          if (i > 0) await new Promise((r) => setTimeout(r, this.options.spacingMs ?? 3000))
          try {
            await this.attempt(e)
          } catch (err) {
            // Solo se il database non è più raggiungibile (app in chiusura): l'email resta in coda.
            this.options.log?.(`Email ${e.id}: ${String(err)}`)
          }
        }
      }
    })().finally(() => {
      this.running = null
      if (!this.stopped) this.scheduleRetry()
    })
    return this.running
  }

  private async attempt(e: EmailRow): Promise<void> {
    const attempt = e.attempts + 1
    try {
      const a = this.account()
      if (!a?.verifiedAt)
        throw new Error("L'account email non è più verificato: invia di nuovo l'email di prova.")
      if (!this.options.renderPdf) throw new Error('Generazione del PDF non disponibile.')
      const d = getDocument(this.database, e.documentId)
      const company = getCompany(this.database)
      const logo = logoAttachment(getLogo(this.database))
      const pdf = await this.options.renderPdf(documentPdfHtml(this.database, e.documentId).html)
      const content = documentMail(d, company, e.message, logo !== null)
      const { messageId } = await this.transport.send(this.smtp(a), {
        from: { name: companyName(company), address: a.address },
        replyTo: this.replyTo(a),
        to: e.recipient.split(', ').filter(Boolean),
        cc: e.cc.split(', ').filter(Boolean),
        subject: e.subject,
        text: content.text,
        html: content.html,
        attachments: [
          { filename: pdfFileName(d), content: Buffer.from(pdf), contentType: 'application/pdf' },
          ...this.inline(logo),
        ],
      })
      this.db
        .update(documentEmails)
        .set({
          status: 'sent',
          attempts: attempt,
          error: null,
          nextAttemptAt: null,
          messageId,
          sentAt: now(),
        })
        .where(eq(documentEmails.id, e.id))
        .run()
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      const wait = this.retryDelays[attempt - 1]
      const final = attempt >= EMAIL_MAX_ATTEMPTS || wait === undefined
      this.db
        .update(documentEmails)
        .set({
          status: final ? 'failed' : 'queued',
          attempts: attempt,
          error: message,
          nextAttemptAt: final ? null : new Date(Date.now() + wait).toISOString(),
        })
        .where(and(eq(documentEmails.id, e.id), eq(documentEmails.status, 'queued')))
        .run()
      this.options.log?.(`Email ${e.id} (tentativo ${attempt}) non riuscita: ${message}`)
      if (final) this.options.notify?.(`Email non inviata: ${e.subject}`, message)
    }
  }

  private scheduleRetry(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer)
    this.retryTimer = null
    if (this.stopped) return
    const next = this.db
      .select({ at: documentEmails.nextAttemptAt })
      .from(documentEmails)
      .where(eq(documentEmails.status, 'queued'))
      .all()
      .map((r) => (r.at ? Date.parse(r.at) : 0))
      .sort((x, y) => x - y)[0]
    if (next === undefined) return
    this.retryTimer = setTimeout(() => void this.run(), Math.max(0, next - Date.now()))
    this.retryTimer.unref?.()
  }

  start(): void {
    this.stopped = false
    void this.run()
  }

  stop(): void {
    this.stopped = true
    if (this.retryTimer) clearTimeout(this.retryTimer)
    this.retryTimer = null
  }
}
