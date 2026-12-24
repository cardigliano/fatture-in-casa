// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import {
  EMPTY_COMPANY,
  EMPTY_CONTACT,
  EMPTY_LINE,
  type DocumentDetail,
  type DocumentEmailState,
  type SdiDocumentState,
  type SdiSettings,
} from '@fic/shared'
import { ImapFlow } from 'imapflow'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import nodemailer from 'nodemailer'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createCore, type Core } from '../src/core'
import { pecEnvelope, sdiMessage, sdiReceiptXml } from '../src/sdi/fake'

/**
 * Integrazione con SMTP e IMAP veri contro GreenMail. Gira solo se FIC_GREENMAIL indica l'host:
 *   docker run -p 3025:3025 -p 3465:3465 -p 3993:3993 \
 *     -e GREENMAIL_OPTS='-Dgreenmail.setup.test.all -Dgreenmail.hostname=0.0.0.0 \
 *       -Dgreenmail.users=studio:segreta@pec.esempio.it -Dgreenmail.users.login=email' greenmail/standalone:2.1.3
 *   FIC_GREENMAIL=127.0.0.1 pnpm --filter @fic/core test
 */
const HOST = process.env['FIC_GREENMAIL']
const ADDRESS = 'studio@pec.esempio.it'
const ACCOUNT = {
  address: ADDRESS,
  username: ADDRESS,
  password: 'segreta',
  smtpHost: HOST ?? '',
  smtpPort: 3465,
  smtpSecurity: 'ssl' as const,
  imapHost: HOST ?? '',
  imapPort: 3993,
  imapSecurity: 'ssl' as const,
  imapFolder: 'INBOX',
}

describe.skipIf(!HOST)('PEC su server veri (GreenMail)', () => {
  let dir: string
  let core: Core
  const call = <T>(m: string, p?: unknown) => core.call(m, p) as Promise<T>
  // Lo SdI "risponde" consegnando un messaggio nella casella con SMTP in chiaro (porta di prova 3025).
  const deliver = (raw: Buffer) =>
    nodemailer
      .createTransport({ host: HOST, port: 3025, secure: false, ignoreTLS: true })
      .sendMail({ envelope: { from: 'posta-certificata@pec.fatturapa.it', to: [ADDRESS] }, raw })

  beforeAll(async () => {
    // GreenMail usa un certificato autofirmato sulle porte TLS.
    process.env['FIC_PEC_INSECURE_TLS'] = '1'
    dir = mkdtempSync(join(tmpdir(), 'fic-gm-'))
    core = createCore({
      dbPath: join(dir, 'd.db'),
      dataDir: dir,
      appVersion: 'test',
      renderPdf: async () => new TextEncoder().encode('%PDF-1.4 finto'),
      emailSpacingMs: 0,
    })
    await call('company.save', {
      ...EMPTY_COMPANY,
      name: 'Studio Esempio srl',
      vatNumber: '01234567897',
      address: 'Via Roma 1',
      postalCode: '20121',
      city: 'Milano',
      province: 'MI',
    })
  })
  afterAll(() => {
    core.close()
    rmSync(dir, { recursive: true, force: true })
  })

  it('verifica, invia, legge la ricevuta senza segnare i messaggi come letti', async () => {
    await call('sdi.savePec', { ...ACCOUNT, password: 'sbagliata' })
    await expect(call('sdi.verifyPec')).rejects.toThrow(/password non accettati/)
    await call('sdi.savePec', ACCOUNT)
    const settings = await call<SdiSettings>('sdi.verifyPec')
    expect(settings.pec?.verifiedAt).not.toBeNull()

    const contact = await call<{ id: number }>('contacts.create', {
      ...EMPTY_CONTACT,
      name: 'Rossi Impianti srl',
      vatNumber: '09876543217',
      address: 'Corso Francia 200',
      postalCode: '10143',
      city: 'Torino',
      province: 'TO',
    })
    const doc = await call<DocumentDetail>('documents.create', {
      kind: 'invoice',
      documentType: 'TD01',
      contactId: contact.id,
      date: `${new Date().getFullYear() - 1}-06-01`,
      dueDate: null,
      reason: '',
      notes: '',
      currency: 'EUR',
      exchangeRate: null,
      exchangeRateDate: null,
      exchangeRateSource: null,
      welfareFund: null,
      withholding: null,
      stampDuty: false,
      relatedDocumentId: null,
      lines: [{ ...EMPTY_LINE, description: 'Consulenza', unitPrice: '100' }],
    })
    await call('documents.issue', { id: doc.id })
    const sent = await call<SdiDocumentState>('sdi.transmit', { id: doc.id })
    expect(sent.submissions[0]).toMatchObject({ status: 'sent', fileName: 'IT01234567897_A0000.xml' })

    const inner = await sdiMessage({
      from: 'sdi05@pec.fatturapa.it',
      to: ADDRESS,
      subject: 'Ricevuta di consegna 900',
      files: [
        {
          name: 'IT01234567897_A0000_RC_001.xml',
          content: sdiReceiptXml('RC', 'IT01234567897_A0000.xml', '900'),
        },
      ],
    })
    await deliver(await pecEnvelope({ inner, subject: 'Consegna 900', to: ADDRESS }))
    await call('sdi.poll')
    const after = await call<SdiDocumentState>('sdi.document', { id: doc.id })
    expect(after.submissions[0]).toMatchObject({ status: 'delivered', sdiId: '900' })
    expect((await call<SdiSettings>('sdi.settings')).pec).toMatchObject({
      sdiAddress: 'sdi05@pec.fatturapa.it',
      lastError: null,
    })

    // La casella resta com'era: nessun messaggio segnato come letto.
    const imap = new ImapFlow({
      host: HOST,
      port: 3993,
      secure: true,
      auth: { user: ADDRESS, pass: 'segreta' },
      logger: false,
      tls: { rejectUnauthorized: false },
    } as ConstructorParameters<typeof ImapFlow>[0])
    await imap.connect()
    await imap.mailboxOpen('INBOX', { readOnly: true })
    const seen = await imap.search({ seen: true }, { uid: true })
    await imap.logout()
    expect(seen).toEqual([])
  }, 60_000)

  // Dopo il test PEC, nella stessa casella: le email ai clienti partono dall'SMTP vero (SPECS §20).
  it("email ai clienti: prova all'indirizzo dell'account e documento con il PDF", async () => {
    await call('email.save', {
      address: ADDRESS,
      username: ADDRESS,
      password: 'segreta',
      smtpHost: HOST,
      smtpPort: 3465,
      smtpSecurity: 'ssl',
    })
    const settings = await call<{ account: { verifiedAt: string | null } }>('email.test')
    expect(settings.account.verifiedAt).not.toBeNull()

    const docs = await call<{ items: { id: number }[] }>('documents.list', { kind: 'invoice' })
    const id = docs.items[0]!.id
    await call('email.send', { id, recipient: 'cliente@esempio.it', cc: '', message: 'Grazie.' })
    let state = await call<DocumentEmailState>('email.document', { id })
    for (let i = 0; i < 100 && state.history[0]?.status === 'queued'; i++) {
      await new Promise((r) => setTimeout(r, 100))
      state = await call<DocumentEmailState>('email.document', { id })
    }
    expect(state.history[0]).toMatchObject({ status: 'sent', attempts: 1, error: null })

    // L'email di prova è arrivata nella casella dell'account, con il mittente a nome dell'azienda.
    const imap = new ImapFlow({
      host: HOST,
      port: 3993,
      secure: true,
      auth: { user: ADDRESS, pass: 'segreta' },
      logger: false,
      tls: { rejectUnauthorized: false },
    } as ConstructorParameters<typeof ImapFlow>[0])
    await imap.connect()
    await imap.mailboxOpen('INBOX', { readOnly: true })
    const found = await imap.search({ subject: 'Email di prova' }, { uid: true })
    expect(Array.isArray(found) && found.length).toBeTruthy()
    const msg = await imap.fetchOne(String((found as number[]).at(-1)), { envelope: true }, { uid: true })
    await imap.logout()
    expect(msg && msg.envelope?.from?.[0]).toMatchObject({ name: 'Studio Esempio srl', address: ADDRESS })
  }, 60_000)
})
