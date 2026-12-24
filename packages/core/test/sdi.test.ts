// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import {
  EMPTY_COMPANY,
  EMPTY_CONTACT,
  EMPTY_LINE,
  type DocumentDetail,
  type DocumentDraft,
  type DocumentListResult,
  type SdiDocumentState,
  type SdiSettings,
} from '@fic/shared'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createCore, type Core } from '../src/core'
import { pecEnvelope, providerReceipt, sdiMessage, sdiReceiptXml, FakePecTransport } from '../src/sdi/fake'
import { innerMessageSource } from '../src/sdi/mailbox'
import { parseReceipt, receiptTypeOf } from '../src/sdi/receipts'
import { formatProgressive } from '../src/sdi/submissions'

const FIX = join(import.meta.dirname, 'fixtures')
const YEAR = new Date().getFullYear() - 1
const PEC = {
  address: 'studio@pec.esempio.it',
  username: 'studio@pec.esempio.it',
  password: 'segreta',
  smtpHost: 'smtps.pec.aruba.it',
  smtpPort: 465,
  smtpSecurity: 'ssl' as const,
  imapHost: 'imaps.pec.aruba.it',
  imapPort: 993,
  imapSecurity: 'ssl' as const,
  imapFolder: 'INBOX',
}

let dir: string
let core: Core
let transport: FakePecTransport
let notifications: string[]
let customerId: number
const call = <T>(m: string, p?: unknown) => core.call(m, p) as Promise<T>

const draft = (over: Partial<DocumentDraft> = {}): DocumentDraft => ({
  kind: 'invoice',
  documentType: 'TD01',
  contactId: customerId,
  date: `${YEAR}-05-10`,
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
  lines: [{ ...EMPTY_LINE, description: 'Consulenza', unitPrice: '500' }],
  ...over,
})

async function issued(over: Partial<DocumentDraft> = {}): Promise<number> {
  const d = await call<DocumentDetail>('documents.create', draft(over))
  await call('documents.issue', { id: d.id })
  return d.id
}

async function customer(name: string, over: Record<string, unknown> = {}) {
  return (
    await call<{ id: number }>('contacts.create', {
      ...EMPTY_CONTACT,
      name,
      vatNumber: '09876543217',
      address: 'Corso Francia 200',
      postalCode: '10143',
      city: 'Torino',
      province: 'TO',
      ...over,
    })
  ).id
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'fic-sdi-'))
  transport = new FakePecTransport()
  notifications = []
  core = createCore({
    dbPath: join(dir, 'd.db'),
    dataDir: dir,
    appVersion: 'test',
    pecTransport: transport,
    notify: (t, b) => notifications.push(`${t} | ${b}`),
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
  customerId = await customer('Rossi Impianti srl')
})
afterEach(() => {
  core.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('ricevute dello SdI', () => {
  it('legge gli esempi ufficiali, anche firmati', () => {
    const read = (f: string) => parseReceipt(readFileSync(join(FIX, 'sdi', f)), f)
    expect(read('IT01234567890_11111_RC_001.xml')).toMatchObject({
      type: 'RC',
      sdiId: '111',
      fileName: 'IT01234567890_11111.xml.p7m',
      deliveredAt: '2013-06-06T12:01:00Z',
    })
    expect(read('IT01234567890_11111_NS_001.xml')).toMatchObject({
      type: 'NS',
      errors: [{ code: '00100', description: 'Certificato di firma scaduto', hint: '' }],
    })
    expect(read('IT01234567890_11111_MC_001.xml').type).toBe('MC')
    expect(read('IT01234567890_11111_NE_001.xml')).toMatchObject({ type: 'NE', outcome: 'EC01' })
    expect(read('IT01234567890_11111_DT_001.xml').type).toBe('DT')
    expect(read('IT01234567890_11111_AT_001.xml').type).toBe('AT')
    expect(read('IT01234567890_11111_MT_001.xml').type).toBe('MT')
    expect(read('IT01234567890_11111_RC_002.xml.p7m')).toMatchObject({ type: 'RC', sdiId: '111' })
    expect(receiptTypeOf('IT01234567890_11111_NS_001.xml')).toBe('NS')
    expect(receiptTypeOf('IT01234567890_11111.xml.p7m')).toBeNull()
    expect(() => parseReceipt(readFileSync(join(FIX, 'imports/fattura.xml')))).toThrow(/non è una ricevuta/)
  })

  it('progressivo d’invio: A0000, A0001 … AZZZZ, B0000', () => {
    expect(formatProgressive(0)).toBe('A0000')
    expect(formatProgressive(1)).toBe('A0001')
    expect(formatProgressive(36 ** 4 - 1)).toBe('AZZZZ')
    expect(formatProgressive(36 ** 4)).toBe('B0000')
  })
})

describe('canale manuale', () => {
  it('prepara, annulla, ricevuta di scarto, correzione e nuovo invio con un nuovo nome di file', async () => {
    await call('sdi.setChannel', { channel: 'manual' })
    const id = await issued()
    let s = await call<SdiDocumentState>('sdi.prepare', { id })
    expect(s.submissions[0]).toMatchObject({
      status: 'awaiting_upload',
      provider: 'manual',
      fileName: 'IT01234567897_A0000.xml',
    })
    await expect(call('sdi.prepare', { id })).rejects.toThrow(/già in corso/)
    const xml = await call<{ fileName: string; xml: string }>('sdi.submissionXml', {
      submissionId: s.submissions[0]?.id,
    })
    expect(xml.xml).toContain('<ProgressivoInvio>A0000</ProgressivoInvio>')
    // Annulla prima del caricamento: si può preparare di nuovo (con un altro progressivo).
    s = await call<SdiDocumentState>('sdi.cancel', { submissionId: s.submissions[0]?.id })
    expect(s.submissions).toEqual([])
    s = await call<SdiDocumentState>('sdi.prepare', { id })
    const sub = s.submissions[0]
    expect(sub?.fileName).toBe('IT01234567897_A0001.xml')
    let list = await call<DocumentListResult>('documents.list', { kind: 'invoice', sdi: 'awaiting_upload' })
    expect(list.items.map((d) => d.id)).toEqual([id])

    // Una ricevuta di un altro invio viene rifiutata.
    const other = join(dir, 'IT01234567897_A0099_RC_001.xml')
    writeFileSync(other, sdiReceiptXml('RC', 'IT01234567897_A0099.xml', '55'))
    await expect(call('sdi.uploadReceipt', { submissionId: sub?.id, path: other })).rejects.toThrow(
      /non questo invio/,
    )
    // La notifica di scarto: stato, errori leggibili, fattura correggibile.
    const ns = join(dir, 'IT01234567897_A0001_NS_001.xml')
    writeFileSync(ns, sdiReceiptXml('NS', 'IT01234567897_A0001.xml', '77'))
    s = await call<SdiDocumentState>('sdi.uploadReceipt', { submissionId: sub?.id, path: ns })
    expect(s.submissions[0]).toMatchObject({
      status: 'discarded',
      sdiId: '77',
      message:
        '00305 – 1.4.1.1.2 IdCodice non valido (Verificare la partita IVA del cessionario/committente)',
    })
    expect(s.correctable).toBe(true)
    expect(s.blocker).toBeNull()
    // Una ricevuta di consegna arrivata dopo lo scarto non lo cambia.
    const rc = join(dir, 'IT01234567897_A0001_RC_001.xml')
    writeFileSync(rc, sdiReceiptXml('RC', 'IT01234567897_A0001.xml', '77'))
    s = await call<SdiDocumentState>('sdi.uploadReceipt', { submissionId: sub?.id, path: rc })
    expect(s.submissions[0]?.status).toBe('discarded')

    // Correzione: stesso numero e stessa data; la data non si cambia.
    const doc = await call<DocumentDetail>('documents.get', { id })
    const { id: _i, ...rest } = doc
    const fixed = {
      ...draft(),
      lines: [{ ...EMPTY_LINE, description: 'Consulenza corretta', unitPrice: '500' }],
    }
    await expect(
      call('documents.correct', { id, data: { ...fixed, date: `${YEAR}-05-11` } }),
    ).rejects.toThrow()
    const corrected = await call<DocumentDetail>('documents.correct', { id, data: fixed })
    expect(corrected).toMatchObject({ number: doc.number, date: doc.date, sdiStatus: null })
    expect(corrected.lines[0]?.description).toBe('Consulenza corretta')
    void rest
    list = await call<DocumentListResult>('documents.list', { kind: 'invoice', sdi: 'to_send' })
    expect(list.items.map((d) => d.id)).toEqual([id])

    s = await call<SdiDocumentState>('sdi.prepare', { id })
    expect(s.submissions[0]?.fileName).toBe('IT01234567897_A0002.xml')
    expect(s.submissions).toHaveLength(2)
    // Esito inserito a mano, poi corretto.
    s = await call<SdiDocumentState>('sdi.recordOutcome', {
      submissionId: s.submissions[0]?.id,
      status: 'delivered',
      date: `${YEAR}-05-12`,
      sdiId: '88',
      note: '',
    })
    expect(s.submissions[0]).toMatchObject({ status: 'delivered', manualOutcome: true, sdiId: '88' })
    await expect(
      call('sdi.recordOutcome', {
        submissionId: s.submissions[0]?.id,
        status: 'accepted',
        date: `${YEAR}-05-12`,
        sdiId: '',
        note: '',
      }),
    ).rejects.toThrow(/solo per le fatture alla PA/)
    s = await call<SdiDocumentState>('sdi.recordOutcome', {
      submissionId: s.submissions[0]?.id,
      status: 'not_delivered',
      date: `${YEAR}-05-13`,
      sdiId: '88',
      note: 'Cliente senza codice destinatario',
    })
    expect(s.submissions[0]?.status).toBe('not_delivered')
    expect(s.blocker).toMatch(/già stato consegnato/)
  })

  it('solo fatture e note di credito emesse in app', async () => {
    const q = await call<DocumentDetail>('documents.create', draft({ kind: 'quote', documentType: null }))
    await call('documents.issue', { id: q.id })
    await expect(call('sdi.prepare', { id: q.id })).rejects.toThrow(/non si inviano/)
    const d = await call<DocumentDetail>('documents.create', draft())
    await expect(call('sdi.prepare', { id: d.id })).rejects.toThrow(/emetti/)
  })
})

describe('canale PEC', () => {
  const verify = async () => {
    await call('sdi.savePec', { ...PEC })
    return call<SdiSettings>('sdi.verifyPec')
  }

  it('verifica, invio, ricevuta di consegna, indirizzo sdiNN e lettura senza doppioni', async () => {
    await call('sdi.savePec', { ...PEC, password: 'sbagliata' })
    await expect(call('sdi.verifyPec')).rejects.toThrow(/password non accettati/)
    expect((await call<SdiSettings>('sdi.settings')).pec).toMatchObject({
      verifiedAt: null,
      lastError: expect.any(String),
    })
    const id = await issued()
    await expect(call('sdi.transmit', { id })).rejects.toThrow(/non è verificata/)

    const ok = await verify()
    expect(ok.pec).toMatchObject({ verifiedAt: expect.any(String), lastError: null, hasPassword: true })
    // Salvare senza password tiene quella di prima e non chiede una nuova verifica.
    expect(
      (await call<SdiSettings>('sdi.savePec', { ...PEC, password: null })).pec?.verifiedAt,
    ).not.toBeNull()

    let s = await call<SdiDocumentState>('sdi.transmit', { id })
    expect(s.submissions[0]).toMatchObject({
      status: 'sent',
      provider: 'pec',
      fileName: 'IT01234567897_A0000.xml',
    })
    expect(transport.sent[0]).toMatchObject({
      to: 'sdi01@pec.fatturapa.it',
      fileName: 'IT01234567897_A0000.xml',
    })
    await expect(call('sdi.transmit', { id })).rejects.toThrow(/già in corso/)

    await call('sdi.poll')
    s = await call<SdiDocumentState>('sdi.document', { id })
    expect(s.submissions[0]).toMatchObject({
      status: 'delivered',
      receipts: [expect.objectContaining({ type: 'RC' })],
    })
    expect(notifications.some((n) => n.startsWith(`Fattura 1/${YEAR}: consegnata`))).toBe(true)
    // Rileggere non cambia nulla (solo UID nuovi).
    expect((await call<{ events: number }>('sdi.poll')).events).toBe(0)

    // Il prossimo invio va all'indirizzo sdiNN indicato dallo SdI.
    const second = await issued({ date: `${YEAR}-05-11` })
    await call('sdi.transmit', { id: second })
    expect(transport.sent[1]?.to).toBe('sdi07@pec.fatturapa.it')
  })

  it('scarto, mancata accettazione del gestore, PA bloccata, ordine degli stati', async () => {
    await verify()
    const scarto = await customer('Cliente scarto srl', { vatNumber: '12345678903' })
    const id = await issued({ contactId: scarto })
    await call('sdi.transmit', { id })
    await call('sdi.poll')
    let s = await call<SdiDocumentState>('sdi.document', { id })
    expect(s.submissions[0]?.status).toBe('discarded')
    expect(s.correctable).toBe(true)
    expect(notifications.join('\n')).toMatch(/scartata dallo sdi/)

    // Ricevuta di non accettazione del gestore PEC → invio non riuscito, si può rinviare.
    transport.autoRespond = false
    const other = await issued({ date: `${YEAR}-05-11` })
    await call('sdi.transmit', { id: other })
    await transport.append(
      await providerReceipt({
        type: 'non-accettazione',
        refMessageId: transport.lastMessageId,
        to: PEC.address,
        subject: transport.sent.at(-1)?.fileName ?? '',
      }),
    )
    await call('sdi.poll')
    s = await call<SdiDocumentState>('sdi.document', { id: other })
    expect(s.submissions[0]).toMatchObject({
      status: 'failed',
      message: expect.stringMatching(/^Il gestore PEC non ha accettato il messaggio/),
    })
    expect(s.blocker).toBeNull()

    // PA: dalla PEC no, serve il portale.
    const pa = await customer('Comune di Esempio', {
      type: 'public_administration',
      vatNumber: '',
      taxCode: '02438750586',
      recipientCode: 'UFABCD',
    })
    const paInvoice = await issued({ contactId: pa, date: `${YEAR}-05-12` })
    await expect(call('sdi.transmit', { id: paInvoice })).rejects.toThrow(/firmate digitalmente/)
    s = await call<SdiDocumentState>('sdi.document', { id: paInvoice })
    expect(s.publicAdministration).toBe(true)
  })

  it('errore SMTP: invio non riuscito, poi si rinvia con un nuovo nome di file', async () => {
    await verify()
    const id = await issued()
    transport.failNextSend = 'SMTP: il server non risponde su questa porta.'
    let s = await call<SdiDocumentState>('sdi.transmit', { id })
    expect(s.submissions[0]).toMatchObject({
      status: 'failed',
      message: expect.stringMatching(/non risponde/),
    })
    expect(s.blocker).toBeNull()
    s = await call<SdiDocumentState>('sdi.transmit', { id })
    expect(s.submissions.map((x) => [x.fileName, x.status])).toEqual([
      ['IT01234567897_A0001.xml', 'sent'],
      ['IT01234567897_A0000.xml', 'failed'],
    ])
  })

  it('fatture ricevute dallo SdI: importate come acquisti, una volta sola; le altre email ignorate', async () => {
    // L'azienda è il cessionario della fattura di prova.
    await call('company.save', {
      ...EMPTY_COMPANY,
      name: 'Rossi Impianti srl',
      vatNumber: '09876543217',
      address: 'Corso Francia 200',
      postalCode: '10143',
      city: 'Torino',
      province: 'TO',
    })
    await verify()
    const invoice = readFileSync(join(FIX, 'imports/fattura-der.xml.p7m'))
    const inner = await sdiMessage({
      from: 'sdi12@pec.fatturapa.it',
      to: PEC.address,
      subject: 'Invio File 4242',
      files: [
        { name: 'IT01234567897_00042.xml.p7m', content: invoice },
        {
          name: 'IT01234567897_00042_MT_001.xml',
          content: readFileSync(join(FIX, 'sdi/IT01234567890_11111_MT_001.xml')),
        },
      ],
    })
    const envelope = await pecEnvelope({
      inner,
      subject: 'Invio File 4242',
      to: PEC.address,
      messageId: '<arrivo-1@pec>',
    })
    await transport.append(envelope)
    // Una email qualsiasi nella stessa casella.
    await transport.append(Buffer.from('From: amico@esempio.it\r\nSubject: Ciao\r\n\r\nCiao!\r\n'))
    // Lo stesso messaggio letto due volte (per esempio dopo un cambio di UIDVALIDITY).
    await transport.append(envelope)
    await call('sdi.poll')
    const purchases = await call<DocumentListResult>('documents.list', { kind: 'purchase' })
    expect(purchases.items).toHaveLength(1)
    expect(purchases.items[0]?.source).toBe('sdi')
    expect(notifications.filter((n) => n.startsWith('Fattura ricevuta dallo SdI'))).toHaveLength(1)
    const settings = await call<SdiSettings>('sdi.settings')
    expect(settings.pec).toMatchObject({ sdiAddress: 'sdi12@pec.fatturapa.it', lastError: null })

    // Un'altra copia della stessa fattura, in un altro messaggio: doppione, nessun nuovo acquisto.
    await transport.append(
      await pecEnvelope({ inner, subject: 'Invio File 4242', to: PEC.address, messageId: '<arrivo-2@pec>' }),
    )
    await call('sdi.poll')
    expect((await call<DocumentListResult>('documents.list', { kind: 'purchase' })).items).toHaveLength(1)
  })
})

describe('esiti fuori ordine', () => {
  it('una consegna dopo un esito della PA non lo riporta indietro', async () => {
    await call('sdi.setChannel', { channel: 'manual' })
    const pa = await customer('Comune di Esempio', {
      type: 'public_administration',
      vatNumber: '',
      taxCode: '02438750586',
      recipientCode: 'UFABCD',
    })
    const id = await issued({ contactId: pa })
    let s = await call<SdiDocumentState>('sdi.prepare', { id })
    const sub = s.submissions[0]
    const ne = join(dir, `${sub?.fileName.replace('.xml', '')}_NE_001.xml`)
    writeFileSync(
      ne,
      readFileSync(join(FIX, 'sdi/IT01234567890_11111_NE_001.xml'), 'utf8').replace(
        'IT01234567890_11111.xml.p7m',
        sub?.fileName ?? '',
      ),
    )
    s = await call<SdiDocumentState>('sdi.uploadReceipt', { submissionId: sub?.id, path: ne })
    expect(s.submissions[0]?.status).toBe('accepted')
    const rc = join(dir, `${sub?.fileName.replace('.xml', '')}_RC_001.xml`)
    writeFileSync(rc, sdiReceiptXml('RC', sub?.fileName ?? '', '9'))
    s = await call<SdiDocumentState>('sdi.uploadReceipt', { submissionId: sub?.id, path: rc })
    expect(s.submissions[0]?.status).toBe('accepted')
    expect(s.submissions[0]?.receipts.map((r) => r.type)).toEqual(['NE', 'RC'])
  })
})

describe('busta di posta certificata', () => {
  it('ritaglia postacert.eml anche dentro una busta firmata (multipart/signed)', () => {
    const inner = [
      'From: sdi03@pec.fatturapa.it',
      'Subject: Ricevuta di consegna 123',
      'Content-Type: text/plain',
      '',
      'Contenuto interno',
    ].join('\r\n')
    const raw = [
      'X-Trasporto: posta-certificata',
      'Content-Type: multipart/signed; protocol="application/pkcs7-signature"; boundary="ESTERNO"',
      '',
      '--ESTERNO',
      'Content-Type: multipart/mixed; boundary="MISTO"',
      '',
      '--MISTO',
      'Content-Type: text/plain',
      '',
      'Busta',
      '--MISTO',
      'Content-Type: application/xml; name=daticert.xml',
      '',
      '<postacert/>',
      '--MISTO',
      'Content-Type: message/rfc822; name=postacert.eml',
      'Content-Disposition: inline; filename=postacert.eml',
      '',
      inner,
      '--MISTO--',
      '--ESTERNO',
      'Content-Type: application/pkcs7-signature; name=smime.p7s',
      '',
      'firma',
      '--ESTERNO--',
      '',
    ].join('\r\n')
    expect(innerMessageSource(Buffer.from(raw))?.toString()).toBe(inner)
    expect(innerMessageSource(Buffer.from('Subject: niente\r\n\r\nciao'))).toBeNull()
  })
})
