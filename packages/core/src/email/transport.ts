// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import nodemailer from 'nodemailer'

/**
 * Trasporto delle email ai clienti (SPECS §20): l'account SMTP dell'azienda. Dietro
 * un'interfaccia, con un'implementazione finta per sviluppo e test.
 */

export interface SmtpAccount {
  address: string
  username: string
  password: string
  smtpHost: string
  smtpPort: number
  smtpSecurity: 'ssl' | 'starttls'
}

export interface OutgoingMail {
  from: { name: string; address: string }
  replyTo: string | null
  to: string[]
  cc: string[]
  subject: string
  text: string
  html: string
  attachments: { filename: string; content: Buffer; contentType: string; cid?: string }[]
}

export interface MailTransport {
  /** Spedisce un messaggio; lancia un errore leggibile in italiano se non riesce. */
  send(account: SmtpAccount, mail: OutgoingMail): Promise<{ messageId: string }>
}

/** Messaggi d'errore in italiano per i problemi più comuni con un server SMTP. */
export function smtpError(err: unknown): Error {
  const e = err as { code?: string; responseCode?: number; message?: string; response?: string }
  const msg = e?.message ?? String(err)
  if (e?.responseCode === 535 || e?.responseCode === 534 || e?.code === 'EAUTH')
    return new Error(
      'Nome utente o password non accettati dal server di posta. Con Gmail e Outlook serve una "password per le app".',
    )
  if (e?.code === 'ENOTFOUND' || e?.code === 'EAI_AGAIN')
    return new Error('Server di posta non trovato: controlla il nome del server e la connessione a Internet.')
  if (
    e?.code === 'ECONNREFUSED' ||
    e?.code === 'ETIMEDOUT' ||
    e?.code === 'ESOCKET' ||
    e?.code === 'ECONNECTION'
  )
    return new Error(
      'Il server di posta non risponde su questa porta: controlla porta e sicurezza (SSL o STARTTLS).',
    )
  if (e?.code === 'EENVELOPE' || (e?.responseCode && e.responseCode >= 550 && e.responseCode < 560))
    return new Error(`Indirizzo rifiutato dal server di posta: ${e.response ?? msg}`)
  if (/certificate|self.signed|TLS/i.test(msg))
    return new Error(`Problema con il certificato TLS del server (${msg}).`)
  return new Error(`Invio non riuscito: ${e.response ?? msg}`)
}

/** In sviluppo, contro un server di prova locale, si accettano certificati autofirmati. */
const tls = () => (process.env['FIC_PEC_INSECURE_TLS'] === '1' ? { rejectUnauthorized: false } : {})

export class NodeMailTransport implements MailTransport {
  async send(a: SmtpAccount, mail: OutgoingMail): Promise<{ messageId: string }> {
    const t = nodemailer.createTransport({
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
    try {
      const info = await t.sendMail({
        from: mail.from,
        to: mail.to,
        cc: mail.cc.length ? mail.cc : undefined,
        replyTo: mail.replyTo ?? undefined,
        subject: mail.subject,
        text: mail.text,
        html: mail.html,
        attachments: mail.attachments,
      })
      return { messageId: info.messageId }
    } catch (err) {
      throw smtpError(err)
    } finally {
      t.close()
    }
  }
}

/**
 * Trasporto finto (FIC_FAKE_SERVICES=1 e test): conserva i messaggi in memoria. Un destinatario che contiene
 * "rifiuta" produce un errore, per provare tentativi e storico.
 */
export class FakeMailTransport implements MailTransport {
  readonly sent: { account: SmtpAccount; mail: OutgoingMail }[] = []
  async send(account: SmtpAccount, mail: OutgoingMail): Promise<{ messageId: string }> {
    if ([...mail.to, ...mail.cc].some((t) => t.includes('rifiuta')))
      throw new Error('Indirizzo rifiutato dal server di posta: 550 mailbox unavailable')
    if (account.password === 'sbagliata')
      throw new Error('Nome utente o password non accettati dal server di posta.')
    this.sent.push({ account, mail })
    return { messageId: `<finto-${this.sent.length}@fatture-in-casa.test>` }
  }
}
