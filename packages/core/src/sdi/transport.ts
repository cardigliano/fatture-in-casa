// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { ImapFlow } from 'imapflow'
import nodemailer from 'nodemailer'

/**
 * Trasporto PEC (SPECS §13): SMTP per inviare, IMAP per leggere. Dietro un'interfaccia, con un'implementazione
 * finta per sviluppo e test. La casella si apre in sola lettura: niente spostamenti, niente "letto".
 */

export interface PecAccountSettings {
  address: string
  username: string
  password: string
  smtpHost: string
  smtpPort: number
  smtpSecurity: 'ssl' | 'starttls'
  imapHost: string
  imapPort: number
  imapSecurity: 'ssl' | 'starttls'
  imapFolder: string
}

export interface OutgoingInvoice {
  to: string
  fileName: string
  xml: string
}

export interface MailboxCursor {
  uidValidity: number | null
  lastUid: number | null
  /** Primo giorno da leggere (YYYY-MM-DD) quando non c'è ancora un UID. */
  since: string
}

export interface FetchedMessage {
  uid: number
  source: Buffer
}

export interface PecTransport {
  /** Prova SMTP e IMAP (e la cartella). Lancia un errore leggibile se qualcosa non va. */
  verify(account: PecAccountSettings): Promise<void>
  send(account: PecAccountSettings, mail: OutgoingInvoice): Promise<{ messageId: string }>
  /** Messaggi nuovi dopo il cursore, in ordine di UID, al massimo limit. */
  fetchNew(
    account: PecAccountSettings,
    cursor: MailboxCursor,
    limit: number,
  ): Promise<{ uidValidity: number; messages: FetchedMessage[] }>
}

/** Messaggi d'errore in italiano per i problemi di connessione più comuni. */
export function connectionError(err: unknown, what: 'SMTP' | 'IMAP'): Error {
  const e = err as { code?: string; responseCode?: number; message?: string; authenticationFailed?: boolean }
  const msg = e?.message ?? String(err)
  if (e?.authenticationFailed || e?.responseCode === 535 || /auth|credentials|login/i.test(msg))
    return new Error(
      `${what}: nome utente o password non accettati dal gestore PEC. Con la verifica in due passaggi serve la password per programmi di posta creata nel pannello del gestore, non quella della webmail; controlla anche che l'accesso da IMAP e SMTP sia abilitato.`,
    )
  if (e?.code === 'ENOTFOUND' || e?.code === 'EAI_AGAIN')
    return new Error(`${what}: server non trovato. Controlla il nome del server e la connessione a Internet.`)
  if (e?.code === 'ECONNREFUSED' || e?.code === 'ETIMEDOUT' || e?.code === 'ESOCKET')
    return new Error(
      `${what}: il server non risponde su questa porta. Controlla porta e sicurezza (SSL o STARTTLS).`,
    )
  if (/certificate|self.signed|TLS/i.test(msg))
    return new Error(`${what}: problema con il certificato TLS del server (${msg}).`)
  return new Error(`${what}: ${msg}`)
}

/** Opzioni TLS: in sviluppo, contro un server di prova locale, si accettano certificati autofirmati. */
const tls = () => (process.env['FIC_PEC_INSECURE_TLS'] === '1' ? { rejectUnauthorized: false } : {})

function smtp(a: PecAccountSettings) {
  return nodemailer.createTransport({
    host: a.smtpHost,
    port: a.smtpPort,
    secure: a.smtpSecurity === 'ssl',
    requireTLS: a.smtpSecurity === 'starttls',
    auth: { user: a.username, pass: a.password },
    connectionTimeout: 30_000,
    greetingTimeout: 30_000,
    socketTimeout: 60_000,
    tls: tls(),
  })
}

function imap(a: PecAccountSettings) {
  return new ImapFlow({
    host: a.imapHost,
    port: a.imapPort,
    secure: a.imapSecurity === 'ssl',
    doSTARTTLS: a.imapSecurity === 'starttls' ? true : undefined,
    auth: { user: a.username, pass: a.password },
    logger: false,
    disableAutoIdle: true,
    tls: tls(),
  } as ConstructorParameters<typeof ImapFlow>[0])
}

export class NodePecTransport implements PecTransport {
  async verify(a: PecAccountSettings): Promise<void> {
    const t = smtp(a)
    try {
      await t.verify()
    } catch (err) {
      throw connectionError(err, 'SMTP')
    } finally {
      t.close()
    }
    const client = imap(a)
    try {
      await client.connect()
      await client.mailboxOpen(a.imapFolder, { readOnly: true })
    } catch (err) {
      const e = err as { responseText?: string; message?: string }
      if (/mailbox|folder|NONEXISTENT/i.test(e?.responseText ?? ''))
        throw new Error(`IMAP: la cartella «${a.imapFolder}» non esiste nella casella.`, { cause: err })
      throw connectionError(err, 'IMAP')
    } finally {
      await client.logout().catch(() => client.close())
    }
  }

  async send(a: PecAccountSettings, mail: OutgoingInvoice): Promise<{ messageId: string }> {
    const t = smtp(a)
    try {
      // Un messaggio per fattura: oggetto = nome del file, XML in allegato (SPECS §13).
      const info = await t.sendMail({
        from: a.address,
        to: mail.to,
        subject: mail.fileName,
        text: `Invio del file ${mail.fileName} al Sistema di Interscambio.`,
        attachments: [{ filename: mail.fileName, content: mail.xml, contentType: 'application/xml' }],
      })
      return { messageId: info.messageId }
    } catch (err) {
      throw connectionError(err, 'SMTP')
    } finally {
      t.close()
    }
  }

  async fetchNew(
    a: PecAccountSettings,
    cursor: MailboxCursor,
    limit: number,
  ): Promise<{ uidValidity: number; messages: FetchedMessage[] }> {
    const client = imap(a)
    try {
      await client.connect()
      // EXAMINE: sola lettura, nessun flag cambia.
      const box = await client.mailboxOpen(a.imapFolder, { readOnly: true })
      const uidValidity = Number(box.uidValidity)
      const sameBox = cursor.uidValidity === uidValidity && cursor.lastUid !== null
      const found = sameBox
        ? await client.search({ uid: `${(cursor.lastUid as number) + 1}:*` }, { uid: true })
        : await client.search({ since: new Date(`${cursor.since}T00:00:00`) }, { uid: true })
      const uids = (Array.isArray(found) ? found : [])
        .filter((u) => !sameBox || u > (cursor.lastUid as number))
        .sort((x, y) => x - y)
        .slice(0, limit)
      const messages: FetchedMessage[] = []
      if (uids.length) {
        for await (const m of client.fetch(uids.join(','), { uid: true, source: true }, { uid: true })) {
          if (m.source) messages.push({ uid: m.uid, source: m.source })
        }
      }
      messages.sort((x, y) => x.uid - y.uid)
      return { uidValidity, messages }
    } catch (err) {
      throw connectionError(err, 'IMAP')
    } finally {
      await client.logout().catch(() => client.close())
    }
  }
}
