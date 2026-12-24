// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import {
  EMPTY_COMPANY,
  EMPTY_CONTACT,
  EMPTY_LINE,
  tsExpenseItems,
  type DocumentDetail,
  type DocumentDraft,
  type TodoOverview,
  type TsDocumentState,
  type TsSettings,
} from '@fic/shared'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { validateXML } from 'xmllint-wasm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createCore, type Core } from '../src/core'
import { activeCertificate, certificateInfo, encryptField, validateReplacement } from '../src/ts/certificates'
import { SOGEI_TEST_CA_PEM } from '../src/ts/certificates-data'
import { HttpTsClient, parseResponse, type TsClient, type TsOutcome } from '../src/ts/client'
import { FakeTsClient } from '../src/ts/fake'
import { requestBody, type TsRequest } from '../src/ts/request'

const SCHEMA = readFileSync(join(import.meta.dirname, 'fixtures/ts/DocumentoSpesa730pSchema.xsd'), 'utf8')
const YEAR = new Date().getFullYear()
const TODAY = new Date().toISOString().slice(0, 10)
const PATIENT_CF = 'RSSMRA80A01H501U'

async function schemaErrors(xml: string): Promise<string[]> {
  const r = await validateXML({
    xml: [{ fileName: 'request.xml', contents: xml }],
    schema: [{ fileName: 'DocumentoSpesa730pSchema.xsd', contents: SCHEMA }],
  })
  return r.errors.map((e) => e.message)
}

const sampleExpense = {
  id: { vatNumber: '65498732105', date: '2026-12-10', device: 1, number: '7/2026' },
  paymentDate: '2026-12-10',
  paidInAdvance: false,
  citizenTaxCode: 'Q0lUVEFESU5P',
  items: [
    { expenseType: 'SP' as const, amount: '102.00', vatRate: null, vatNature: 'N4' },
    { expenseType: 'SP' as const, amount: '12.20', vatRate: '22.00', vatNature: null },
  ],
  traceable: true,
  opposition: false,
}

describe('richieste DocumentoSpesa730p', () => {
  const base = { pincode: 'UElOQ09ERQ==', ownerTaxCode: 'T1dORVI=' }
  const requests: TsRequest[] = [
    { ...base, operation: 'insert', expense: sampleExpense },
    { ...base, operation: 'update', expense: { ...sampleExpense, opposition: true, citizenTaxCode: null } },
    {
      ...base,
      operation: 'refund',
      expense: { ...sampleExpense, id: { ...sampleExpense.id, device: 2 }, paidInAdvance: true },
      target: sampleExpense.id,
    },
    { ...base, operation: 'cancel', target: sampleExpense.id },
  ]

  it.each(requests.map((r) => [r.operation, r] as const))(
    '%s: valida contro lo schema del kit',
    async (_op, r) => {
      const xml = `<?xml version="1.0" encoding="UTF-8"?>${requestBody(r)}`
      expect(await schemaErrors(xml)).toEqual([])
    },
  )

  it('opposizione: niente codice fiscale del paziente, flag a 1', () => {
    const body = requestBody(requests[1] as TsRequest)
    expect(body).not.toContain('cfCittadino')
    expect(body).toContain('<doc:flagOpposizione>1</doc:flagOpposizione>')
  })

  it('voci di spesa: una per aliquota o natura, IVA compresa, senza N1, con il contributo della cassa', () => {
    const items = tsExpenseItems(
      [
        { rate: '22.00', nature: null, taxable: '10.00', tax: '2.20' },
        { rate: '0.00', nature: 'N4', taxable: '102.00', tax: '0.00' },
        { rate: '0.00', nature: 'N1', taxable: '2.00', tax: '0.00' },
      ],
      'SP',
    )
    expect(items).toEqual([
      { expenseType: 'SP', amount: '12.20', vatRate: '22.00', vatNature: null },
      { expenseType: 'SP', amount: '102.00', vatRate: null, vatNature: 'N4' },
    ])
  })
})

describe('risposte del servizio', () => {
  const wrap = (inner: string) =>
    `<?xml version="1.0" encoding="UTF-8"?><soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/"><soapenv:Body><inserimentoDocumentoSpesaResponse xmlns="http://documentospesap730.sanita.finanze.it">${inner}</inserimentoDocumentoSpesaResponse></soapenv:Body></soapenv:Envelope>`
  const msg = (code: string, description: string, tipo: string) =>
    `<messaggio><codice>${code}</codice><descrizione>${description}</descrizione><tipo>${tipo}</tipo></messaggio>`

  it('accolto (risposta reale dell’ambiente di test)', () => {
    const r = parseResponse(
      'insert',
      200,
      wrap(
        `<esitoChiamata>0</esitoChiamata><protocollo>99261218001931756</protocollo><listaMessaggi><messaggio><codice>0</codice><descrizione>Operazione eseguita correttamente</descrizione><tipo/></messaggio></listaMessaggi>`,
      ),
    )
    expect(r).toEqual({ status: 'accepted', protocol: '99261218001931756', messages: [], error: null })
  })

  it('accolto con segnalazioni, scartato, WS99 da ritentare', () => {
    expect(
      parseResponse(
        'insert',
        200,
        wrap(
          `<esitoChiamata>2</esitoChiamata><protocollo>1</protocollo><listaMessaggi>${msg('W01', 'ATTENZIONE', 'W')}</listaMessaggi>`,
        ),
      ).status,
    ).toBe('accepted_with_warnings')
    const rejected = parseResponse(
      'insert',
      200,
      wrap(
        `<esitoChiamata>1</esitoChiamata><listaMessaggi>${msg('S017', "DOCUMENTO GIA' PRESENTE", 'E')}</listaMessaggi>`,
      ),
    )
    expect(rejected.status).toBe('rejected')
    expect(rejected.messages[0]?.code).toBe('S017')
    const transient = parseResponse(
      'insert',
      200,
      wrap(
        `<esitoChiamata>1</esitoChiamata><listaMessaggi>${msg('WS99', 'OPERAZIONE NON COMPLETATA', 'E')}</listaMessaggi>`,
      ),
    )
    expect(transient.status).toBe('failed')
  })

  it('credenziali rifiutate, SOAP Fault, risposta illeggibile', () => {
    expect(parseResponse('insert', 401, '').status).toBe('rejected')
    expect(
      parseResponse(
        'cancel',
        500,
        '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><s:Fault><faultstring>boom</faultstring></s:Fault></s:Body></s:Envelope>',
      ),
    ).toMatchObject({ status: 'failed', error: 'Errore del Sistema TS: boom.' })
    expect(parseResponse('insert', 502, '<html>Bad gateway</html>').status).toBe('failed')
  })

  it('il client non lancia: indirizzo non raggiungibile → esito "failed"', async () => {
    const r = await new HttpTsClient(2000).send(
      { endpoint: 'https://127.0.0.1:9/x', environment: 'production', username: 'U', password: 'P' },
      { operation: 'cancel', pincode: 'x', ownerTaxCode: 'y', target: sampleExpense.id },
    )
    expect(r.status).toBe('failed')
    expect(r.error).toMatch(/Sistema TS/)
  })
})

describe('certificato SanitelCF', () => {
  it('quello incluso: RSA 1024, avviso nei 60 giorni prima della scadenza, poi scaduto', () => {
    const { cert, source } = activeCertificate(null)
    expect(source).toBe('bundled')
    expect(cert.publicKey.asymmetricKeyDetails?.modulusLength).toBe(1024)
    expect(certificateInfo(cert, source, new Date('2026-06-01')).state).toBe('ok')
    const soon = certificateInfo(cert, source, new Date('2026-12-18T12:00:00Z'))
    expect(soon).toMatchObject({
      state: 'expiring',
      subject: 'SanitelCF',
      issuer: 'CA Agenzia delle Entrate',
    })
    expect(soon.daysLeft).toBe(36)
    expect(certificateInfo(cert, source, new Date('2027-02-01')).state).toBe('expired')
  })

  it('cifratura: RSA PKCS#1 v1.5 in Base64, 128 byte, ogni volta diversa', () => {
    const { cert } = activeCertificate(null)
    const a = encryptField(cert, '3489543096')
    expect(Buffer.from(a, 'base64')).toHaveLength(128)
    expect(encryptField(cert, '3489543096')).not.toBe(a)
  })

  it('sostituzione: solo SanitelCF dell’Agenzia delle Entrate, valido oggi', () => {
    expect(() => validateReplacement(Buffer.from('ciao'))).toThrow(/non è un certificato/)
    expect(() => validateReplacement(Buffer.from(SOGEI_TEST_CA_PEM))).toThrow(/non a SanitelCF/)
    const pem = activeCertificate(null).cert.toString()
    expect(validateReplacement(Buffer.from(pem), new Date('2026-06-01'))).toContain('BEGIN CERTIFICATE')
    expect(() => validateReplacement(Buffer.from(pem), new Date('2027-02-01'))).toThrow(/scaduto/)
  })
})

/** Client finto pilotato dal test: esiti in sequenza, poi quelli del finto "vero". */
class ScriptedClient implements TsClient {
  readonly fake = new FakeTsClient(0)
  constructor(public script: TsOutcome['status'][] = []) {}
  async send(c: Parameters<TsClient['send']>[0], r: TsRequest): Promise<TsOutcome> {
    const next = this.script.shift()
    if (next === 'failed')
      return {
        status: 'failed',
        protocol: null,
        messages: [],
        error: 'Il Sistema TS non risponde (HTTP 503).',
      }
    if (next === 'rejected')
      return {
        status: 'rejected',
        protocol: null,
        messages: [{ code: 'S056', description: 'CAMPO ASSENTE', type: 'E' }],
        error: null,
      }
    return this.fake.send(c, r)
  }
}

describe('fattura sanitaria e Sistema TS', () => {
  let dir: string
  let core: Core
  let client: ScriptedClient
  let patient: number
  const notes: string[] = []
  const call = <T>(m: string, p?: unknown) => core.call(m, p) as Promise<T>
  const draft = (over: Partial<DocumentDraft> = {}): DocumentDraft => ({
    kind: 'invoice',
    documentType: 'TD01',
    contactId: patient,
    date: TODAY,
    dueDate: null,
    reason: '',
    notes: '',
    currency: 'EUR',
    exchangeRate: null,
    exchangeRateDate: null,
    exchangeRateSource: null,
    welfareFund: { type: 'TC21', rate: '2', subjectToWithholding: false },
    withholding: null,
    stampDuty: true,
    relatedDocumentId: null,
    health: { expenseType: 'SP', traceable: true, opposition: false, paymentDate: TODAY },
    lines: [
      {
        ...EMPTY_LINE,
        description: 'Seduta di psicoterapia',
        unitPrice: '100',
        vatRate: '0',
        vatNature: 'N4',
      },
      {
        ...EMPTY_LINE,
        description: 'Rimborso marca da bollo',
        unitPrice: '2',
        vatRate: '0',
        vatNature: 'N1',
        subjectToWelfareFund: false,
      },
    ],
    ...over,
  })
  const issue = async (over: Partial<DocumentDraft> = {}) => {
    const d = await call<DocumentDetail>('documents.create', draft(over))
    return call<DocumentDetail>('documents.issue', { id: d.id })
  }
  const credentials = () =>
    call<TsSettings>('ts.saveCredentials', {
      username: 'mtomra66a41g224m',
      password: 'Salve123',
      pincode: '3489543096',
    })

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'fic-ts-'))
    client = new ScriptedClient()
    notes.length = 0
    core = createCore({
      dbPath: join(dir, 'd.db'),
      dataDir: dir,
      appVersion: 'test',
      tsClient: client,
      tsRetryDelaysMs: [20, 40],
      notify: (title) => notes.push(title),
    })
    await call('company.save', {
      ...EMPTY_COMPANY,
      activityType: 'health_professional',
      firstName: 'Maria',
      lastName: 'Tomasi',
      taxCode: 'MTOMRA66A41G224M',
      vatNumber: '01234567897',
      address: 'Via Roma 1',
      postalCode: '20121',
      city: 'Milano',
      province: 'MI',
    })
    patient = (
      await call<{ id: number }>('contacts.create', {
        ...EMPTY_CONTACT,
        type: 'person',
        firstName: 'Mario',
        lastName: 'Rossi',
        taxCode: PATIENT_CF,
        address: 'Via Po 2',
        postalCode: '10100',
        city: 'Torino',
        province: 'TO',
      })
    ).id
  })
  afterEach(() => {
    core.close()
    rmSync(dir, { recursive: true, force: true })
  })

  it('controlli propri: persona con codice fiscale, euro, tipo di spesa della propria attività', async () => {
    const business = await call<{ id: number }>('contacts.create', {
      ...EMPTY_CONTACT,
      name: 'Clinica srl',
      vatNumber: '01234567897',
      address: 'Via Po 2',
      postalCode: '10100',
      city: 'Torino',
      province: 'TO',
    })
    const d = await call<DocumentDetail>(
      'documents.create',
      draft({
        contactId: business.id,
        health: { expenseType: 'SR', traceable: true, opposition: false, paymentDate: TODAY },
      }),
    )
    const codes = d.issues.map((i) => i.code)
    expect(codes).toContain('health_person')
    expect(codes).toContain('health_expense_type')
    await expect(call('documents.issue', { id: d.id })).rejects.toThrow()
  })

  it('emissione senza XML, PDF cartaceo, niente SdI, in "Cose da fare" finché non è trasmessa', async () => {
    const inv = await issue()
    expect(inv.status).toBe('issued')
    expect(inv.health).toMatchObject({ expenseType: 'SP', paymentDate: TODAY })
    await expect(call('documents.xml', { id: inv.id })).rejects.toThrow(/cartacea/)
    const sdi = await call<{ blocker: string }>('sdi.document', { id: inv.id })
    expect(sdi.blocker).toMatch(/non va allo SdI/)
    const pdf = await call<{ html: string }>('documents.pdf', { id: inv.id })
    expect(pdf.html).not.toContain('Copia di cortesia')
    expect(pdf.html).toContain('assolta sull&#39;originale')
    expect(pdf.html).toContain('Sistema Tessera Sanitaria')
    const todo = await call<TodoOverview>('todo.overview', { year: YEAR })
    // Il certificato del kit scade il 23/01/2027: da dicembre 2026 c'è anche il promemoria; in fondo, quello
    // del backup da impostare.
    expect(todo.items.map((i) => i.kind).filter((k) => k !== 'ts_certificate' && k !== 'backup')).toEqual([
      'ts_to_send',
    ])
  })

  it('invio, variazione, rimborso e cancellazione secondo lo stato', async () => {
    const inv = await issue()
    let st = await call<TsDocumentState>('ts.document', { id: inv.id })
    expect(st.operations).toEqual(['insert'])
    expect(st.blocker).toMatch(/credenziali|nome utente/i)
    await expect(call('ts.send', { id: inv.id, operation: 'insert' })).rejects.toThrow(/nome utente/)
    expect((await call<TsDocumentState>('ts.document', { id: inv.id })).submissions).toHaveLength(0)

    await credentials()
    st = await call<TsDocumentState>('ts.send', { id: inv.id, operation: 'insert' })
    expect(st).toMatchObject({
      transmitted: true,
      pending: false,
      operations: ['update', 'cancel'],
      needsUpdate: false,
    })
    expect(st.submissions[0]).toMatchObject({ operation: 'insert', status: 'accepted', attempt: 1 })
    const sent = client.fake.calls.at(-1) as TsRequest
    // Voce di spesa: 100 + 2% ENPAP = 102 (N4); il bollo N1 resta fuori.
    expect(sent.expense?.items).toEqual([
      { expenseType: 'SP', amount: '102.00', vatRate: null, vatNature: 'N4' },
    ])
    expect(sent.expense?.id).toEqual({
      vatNumber: '01234567897',
      date: TODAY,
      device: 1,
      number: `1/${YEAR}`,
    })
    expect(sent.expense?.citizenTaxCode).toMatch(/^[A-Za-z0-9+/]+=*$/)

    // Dati TS cambiati dopo l'invio: serve la variazione.
    st = await call<TsDocumentState>('ts.updateData', {
      id: inv.id,
      health: { expenseType: 'SP', traceable: false, opposition: true, paymentDate: TODAY },
    })
    expect(st.needsUpdate).toBe(true)
    st = await call<TsDocumentState>('ts.send', { id: inv.id, operation: 'update' })
    expect(st.needsUpdate).toBe(false)
    expect(client.fake.calls.at(-1)?.expense).toMatchObject({
      opposition: true,
      citizenTaxCode: null,
      traceable: false,
    })

    // Nota di credito: rimborso della fattura trasmessa, poi solo cancellazione.
    const cn = await call<DocumentDetail>('documents.derive', { id: inv.id, kind: 'credit_note' })
    expect(cn.health?.expenseType).toBe('SP')
    await call('documents.issue', { id: cn.id })
    st = await call<TsDocumentState>('ts.document', { id: cn.id })
    expect(st.operations).toEqual(['refund'])
    st = await call<TsDocumentState>('ts.send', { id: cn.id, operation: 'refund' })
    expect(st.operations).toEqual(['cancel'])
    expect(client.fake.calls.at(-1)?.target).toEqual({
      vatNumber: '01234567897',
      date: TODAY,
      device: 1,
      number: `1/${YEAR}`,
    })
    expect(client.fake.calls.at(-1)?.expense?.id).toMatchObject({ device: 2, number: `1/${YEAR}` })
    await call('ts.send', { id: cn.id, operation: 'cancel' })
    st = await call<TsDocumentState>('ts.send', { id: inv.id, operation: 'cancel' })
    expect(st).toMatchObject({ transmitted: false, operations: ['insert'] })
    await expect(call('ts.send', { id: inv.id, operation: 'update' })).rejects.toThrow(/non possibile/)
  })

  it('rimborso bloccato finché la fattura originale non è trasmessa', async () => {
    await credentials()
    const inv = await issue()
    const cn = await call<DocumentDetail>('documents.derive', { id: inv.id, kind: 'credit_note' })
    await call('documents.issue', { id: cn.id })
    const st = await call<TsDocumentState>('ts.document', { id: cn.id })
    expect(st.blocker).toMatch(/Prima trasmetti/)
  })

  it('errori momentanei: nuovi tentativi, ognuno nello storico', async () => {
    await credentials()
    const inv = await issue()
    client.script = ['failed', 'failed']
    let st = await call<TsDocumentState>('ts.send', { id: inv.id, operation: 'insert' })
    expect(st.pending).toBe(true)
    expect(st.submissions[1]?.error).toMatch(/Nuovo tentativo/)
    for (let i = 0; i < 50 && st.pending; i++) {
      await sleep(20)
      st = await call<TsDocumentState>('ts.document', { id: inv.id })
    }
    expect(st.submissions.map((s) => [s.attempt, s.status])).toEqual([
      [3, 'accepted'],
      [2, 'failed'],
      [1, 'failed'],
    ])
    expect(st.transmitted).toBe(true)
  })

  it('tre errori: non riuscito, con la notifica; uno scarto non si ritenta', async () => {
    await credentials()
    const inv = await issue()
    client.script = ['failed', 'failed', 'failed']
    let st = await call<TsDocumentState>('ts.send', { id: inv.id, operation: 'insert' })
    for (let i = 0; i < 50 && st.pending; i++) {
      await sleep(20)
      st = await call<TsDocumentState>('ts.document', { id: inv.id })
    }
    expect(st.submissions.map((s) => s.status)).toEqual(['failed', 'failed', 'failed'])
    expect(notes.at(-1)).toMatch(/invio non riuscito dal Sistema TS/)
    const todo = await call<TodoOverview>('todo.overview', { year: YEAR })
    expect(todo.items[0]).toMatchObject({ kind: 'ts_problem' })

    client.script = ['rejected']
    st = await call<TsDocumentState>('ts.send', { id: inv.id, operation: 'insert' })
    expect(st.submissions[0]).toMatchObject({ status: 'rejected', attempt: 1 })
    expect(st.pending).toBe(false)
  })

  it('doppio clic: un solo invio in coda', async () => {
    await credentials()
    const inv = await issue()
    const results = await Promise.allSettled([
      call('ts.send', { id: inv.id, operation: 'insert' }),
      call('ts.send', { id: inv.id, operation: 'insert' }),
    ])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    expect(client.fake.calls).toHaveLength(1)
  })

  it('senza data di pagamento non si trasmette; il certificato si sostituisce e si ripristina', async () => {
    await credentials()
    const inv = await issue({
      health: { expenseType: 'SP', traceable: true, opposition: false, paymentDate: null },
    })
    const st = await call<TsDocumentState>('ts.document', { id: inv.id })
    expect(st.blocker).toMatch(/data del pagamento/)
    await expect(call('ts.setCertificate', { path: join(dir, 'd.db') })).rejects.toThrow(/certificato/)
    const settings = await call<TsSettings>('ts.setCertificate', { path: null })
    expect(settings.certificate.source).toBe('bundled')
  })
})

/** Prova contro l'ambiente di test del Sistema TS, con le utenze pubbliche del kit (FIC_TS_TEST=1). */
describe.skipIf(process.env['FIC_TS_TEST'] !== '1')('ambiente di test del Sistema TS', () => {
  it('inserimento, variazione e cancellazione', { timeout: 60_000 }, async () => {
    const client = new HttpTsClient()
    const { cert } = activeCertificate(null)
    const connection = {
      endpoint: 'https://invioSS730pTest.sanita.finanze.it/DocumentoSpesa730pWeb/DocumentoSpesa730pPort',
      environment: 'test' as const,
      username: 'MTOMRA66A41G224M',
      password: 'Salve123',
    }
    const base = {
      pincode: encryptField(cert, '3489543096'),
      ownerTaxCode: encryptField(cert, 'MTOMRA66A41G224M'),
    }
    const id = { vatNumber: '65498732105', date: TODAY, device: 1, number: `FIC${Date.now() % 1e9}` }
    const expense = {
      ...sampleExpense,
      id,
      paymentDate: TODAY,
      citizenTaxCode: encryptField(cert, PATIENT_CF),
    }
    // WS99 è un errore momentaneo dell'ambiente di test: si ritenta come fa l'app.
    const send = async (r: TsRequest) => {
      let out = await client.send(connection, r)
      for (let i = 0; i < 4 && out.status === 'failed'; i++) {
        await sleep(2000)
        out = await client.send(connection, r)
      }
      return out
    }
    expect(await send({ ...base, operation: 'insert', expense })).toMatchObject({ status: 'accepted' })
    expect(await send({ ...base, operation: 'insert', expense })).toMatchObject({
      status: 'rejected',
      messages: [expect.objectContaining({ code: 'S017' })],
    })
    expect(
      await send({ ...base, operation: 'update', expense: { ...expense, traceable: false } }),
    ).toMatchObject({
      status: 'accepted',
    })
    // Rimborso con una nota di credito numerata come la fattura, su un altro dispositivo.
    const refund = { ...expense, id: { ...id, device: 2 } }
    expect(await send({ ...base, operation: 'refund', expense: refund, target: id })).toMatchObject({
      status: 'accepted',
    })
    expect(await send({ ...base, operation: 'cancel', target: refund.id })).toMatchObject({
      status: 'accepted',
    })
    expect(await send({ ...base, operation: 'cancel', target: id })).toMatchObject({ status: 'accepted' })
  })
})
