// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { KINDS, SDI_FIRST_ADDRESS, SDI_STATUS_LABELS, type DocumentKind, type SdiStatus } from '@fic/shared'
import { and, eq } from 'drizzle-orm'
import { addDays, localDate } from '../dates'
import type { AppDatabase } from '../db/connection'
import { documents, pecAccounts, sdiSubmissions } from '../db/schema'
import { BadRequestError, now, ValidationError } from '../errors'
import type { ImportContext } from '../imports/invoices'
import { processMessage, retryPending, type MailboxEvent } from './mailbox'
import { createSubmission, setStatus, type Submission } from './submissions'
import type { PecAccountSettings, PecTransport } from './transport'

/**
 * Canale PEC (SPECS §13): casella dell'azienda verificata con "Salva e verifica", invii in coda spediti uno alla
 * volta, lettura ogni 10 minuti (al massimo 50 messaggi), errori registrati sull'account e mostrati.
 */

export type PecRow = typeof pecAccounts.$inferSelect
export type Notify = (title: string, body: string) => void

const POLL_MS = 10 * 60_000
const POLL_LIMIT = 50

const CONNECTION_FIELDS = [
  'address',
  'username',
  'password',
  'smtpHost',
  'smtpPort',
  'smtpSecurity',
  'imapHost',
  'imapPort',
  'imapSecurity',
  'imapFolder',
] as const

function settings(row: PecRow): PecAccountSettings {
  return {
    address: row.address,
    username: row.username,
    password: row.password,
    smtpHost: row.smtpHost,
    smtpPort: row.smtpPort,
    smtpSecurity: row.smtpSecurity,
    imapHost: row.imapHost,
    imapPort: row.imapPort,
    imapSecurity: row.imapSecurity,
    imapFolder: row.imapFolder,
  }
}

export function getPecRow({ db }: AppDatabase): PecRow | null {
  return db.select().from(pecAccounts).where(eq(pecAccounts.id, 1)).get() ?? null
}

export class PecService {
  private timer: ReturnType<typeof setInterval> | null = null
  private sending: Promise<void> | null = null
  private sendAgain = false
  private polling: Promise<MailboxEvent[]> | null = null

  constructor(
    private readonly ctx: ImportContext,
    private readonly transport: PecTransport,
    private readonly notify: Notify = () => {},
  ) {}

  private get database() {
    return this.ctx.database
  }

  // --- Account ---

  /** Salva i dati della casella. Se cambiano i dati di connessione, serve una nuova verifica. */
  save(input: Omit<PecAccountSettings, 'password'> & { password: string | null }): PecRow {
    const { db } = this.database
    const current = getPecRow(this.database)
    const password = input.password ?? current?.password
    if (!password)
      throw new ValidationError([{ path: 'password', message: 'Inserisci la password della PEC.' }])
    const next = {
      ...input,
      password,
      address: input.address.trim().toLowerCase(),
      username: input.username.trim(),
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(next.address))
      throw new ValidationError([{ path: 'address', message: 'Indirizzo PEC non valido.' }])
    for (const [field, label] of [
      ['smtpHost', 'Server SMTP'],
      ['imapHost', 'Server IMAP'],
      ['username', 'Nome utente'],
    ] as const)
      if (!next[field].trim())
        throw new ValidationError([{ path: field, message: `${label}: obbligatorio.` }])
    const changed = !current || CONNECTION_FIELDS.some((f) => String(current[f]) !== String(next[f]))
    const values = {
      ...next,
      imapFolder: next.imapFolder.trim() || 'INBOX',
      updatedAt: now(),
      ...(changed ? { verifiedAt: null, uidValidity: null, lastUid: null, since: null } : {}),
    }
    db.insert(pecAccounts)
      .values({ id: 1, ...values })
      .onConflictDoUpdate({ target: pecAccounts.id, set: values })
      .run()
    return getPecRow(this.database) as PecRow
  }

  /** Prova SMTP e IMAP. Riuscita: la lettura parte dal giorno prima, senza toccare la storia della casella. */
  async verify(): Promise<PecRow> {
    const row = getPecRow(this.database)
    if (!row) throw new BadRequestError('Prima inserisci i dati della PEC.')
    try {
      await this.transport.verify(settings(row))
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      this.database.db
        .update(pecAccounts)
        .set({ verifiedAt: null, lastError: message, lastErrorAt: now() })
        .where(eq(pecAccounts.id, 1))
        .run()
      throw new BadRequestError(message)
    }
    this.database.db
      .update(pecAccounts)
      .set({
        verifiedAt: now(),
        since: addDays(localDate(), -1),
        uidValidity: null,
        lastUid: null,
        lastError: null,
        lastErrorAt: null,
      })
      .where(eq(pecAccounts.id, 1))
      .run()
    return getPecRow(this.database) as PecRow
  }

  // --- Invio ---

  /** "Invia allo SdI": controlli, invio in coda e spedizione subito. */
  async transmit(documentId: number): Promise<Submission> {
    const row = getPecRow(this.database)
    if (!row?.verifiedAt)
      throw new BadRequestError('La PEC non è verificata: verificala in Dati azienda, oppure usa il portale.')
    const doc = this.database.db.select().from(documents).where(eq(documents.id, documentId)).get()
    const contact = doc?.contactSnapshot ? (JSON.parse(doc.contactSnapshot) as { type?: string }) : null
    if (contact?.type === 'public_administration')
      throw new BadRequestError(
        'Le fatture alla PA vanno firmate digitalmente: dalla PEC non si possono inviare. Usa il portale Fatture e Corrispettivi.',
      )
    const sub = await createSubmission(this.database, documentId, 'pec')
    await this.sendQueued()
    return this.database.db
      .select()
      .from(sdiSubmissions)
      .where(eq(sdiSubmissions.id, sub.id))
      .get() as Submission
  }

  /** Spedisce gli invii in coda, uno alla volta (anche quelli rimasti in coda alla chiusura dell'app). */
  sendQueued(): Promise<void> {
    // Un invio messo in coda mentre un giro è già partito viene raccolto dal giro successivo.
    this.sendAgain = true
    if (this.sending) return this.sending
    this.sending = (async () => {
      const { db } = this.database
      while (this.sendAgain) {
        this.sendAgain = false
        const queued = db
          .select()
          .from(sdiSubmissions)
          .where(and(eq(sdiSubmissions.status, 'queued'), eq(sdiSubmissions.provider, 'pec')))
          .all()
        for (const s of queued) {
          const row = getPecRow(this.database)
          if (!row?.verifiedAt) {
            setStatus(this.database, s.id, { status: 'failed', message: 'La PEC non è più verificata.' })
            continue
          }
          try {
            const { messageId } = await this.transport.send(settings(row), {
              to: row.sdiAddress ?? SDI_FIRST_ADDRESS,
              fileName: s.fileName,
              xml: s.xml,
            })
            setStatus(this.database, s.id, { status: 'sent', pecMessageId: messageId, message: null })
            // Lo SdI risponde di solito in pochi minuti: una lettura in più, oltre a quella ogni 10 minuti.
            const soon = setTimeout(() => void this.poll(), 90_000)
            soon.unref?.()
          } catch (err) {
            setStatus(this.database, s.id, {
              status: 'failed',
              message: `Invio non riuscito: ${err instanceof Error ? err.message : String(err)}`,
            })
            this.notifyStatus(s.documentId, 'failed')
          }
        }
      }
    })().finally(() => (this.sending = null))
    return this.sending
  }

  // --- Lettura ---

  /** Legge i messaggi nuovi della casella. Gli errori restano sull'account e si vedono in Dati azienda e Sistema. */
  poll(): Promise<MailboxEvent[]> {
    if (this.polling) return this.polling
    this.polling = (async (): Promise<MailboxEvent[]> => {
      const row = getPecRow(this.database)
      if (!row?.verifiedAt) return []
      const { db } = this.database
      const events: MailboxEvent[] = []
      try {
        const cursor = {
          uidValidity: row.uidValidity,
          lastUid: row.lastUid,
          since: row.since ?? addDays(localDate(), -1),
        }
        const { uidValidity, messages } = await this.transport.fetchNew(settings(row), cursor, POLL_LIMIT)
        // UIDVALIDITY cambiato: la casella è stata ricreata, si riparte dalla data.
        if (row.uidValidity !== null && row.uidValidity !== uidValidity)
          db.update(pecAccounts).set({ uidValidity, lastUid: null }).where(eq(pecAccounts.id, 1)).run()
        for (const m of messages) {
          try {
            events.push(...(await processMessage(this.ctx, m.source, m.uid)))
          } catch {
            // Un messaggio illeggibile non ferma la lettura degli altri.
          }
          db.update(pecAccounts).set({ uidValidity, lastUid: m.uid }).where(eq(pecAccounts.id, 1)).run()
        }
        if (!messages.length) db.update(pecAccounts).set({ uidValidity }).where(eq(pecAccounts.id, 1)).run()
        events.push(...(await retryPending(this.ctx)))
        db.update(pecAccounts)
          .set({ lastPollAt: now(), lastError: null, lastErrorAt: null })
          .where(eq(pecAccounts.id, 1))
          .run()
      } catch (err) {
        db.update(pecAccounts)
          .set({ lastError: err instanceof Error ? err.message : String(err), lastErrorAt: now() })
          .where(eq(pecAccounts.id, 1))
          .run()
      }
      for (const e of events) {
        if (e.kind === 'status') this.notifyStatus(e.documentId, e.status as SdiStatus)
        else if (e.ok && e.documentId) this.notify('Fattura ricevuta dallo SdI', e.message)
        else if (!e.ok) this.notify('Fattura ricevuta non importata', `${e.fileName}: ${e.message}`)
      }
      return events
    })().finally(() => (this.polling = null))
    return this.polling
  }

  private notifyStatus(documentId: number, status: SdiStatus) {
    const d = this.database.db.select().from(documents).where(eq(documents.id, documentId)).get()
    if (!d) return
    const label = `${KINDS[d.kind as DocumentKind].label} ${d.number}/${d.year}`
    this.notify(
      `${label}: ${SDI_STATUS_LABELS[status].toLowerCase()}`,
      status === 'discarded' ? 'Apri il documento per vedere il motivo e correggerla.' : 'Esito dello SdI.',
    )
  }

  start(): void {
    if (this.timer) return
    void this.sendQueued().then(() => this.poll())
    this.timer = setInterval(() => void this.poll(), POLL_MS)
    this.timer.unref?.()
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }
}
