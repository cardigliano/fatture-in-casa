// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import {
  EMPTY_COMPANY,
  EMPTY_CONTACT,
  EMPTY_LINE,
  procedures,
  type ActivityListResult,
  type DocumentDetail,
  type PaymentInfo,
  type PosAttempt,
  type PosDocumentState,
  type PosSettings,
  type TodoOverview,
} from '@fic/shared'
import Database from 'better-sqlite3'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createCore, type Core } from '../src/core'
import { localDate } from '../src/dates'
import { migrate } from '../src/db/connection'
import { migrations } from '../src/db/migrations'
import { Ecr17Simulator, type Ecr17Behaviour } from '../../../scripts/ecr17-simulator.mjs'
import { Ecr17Driver, parseResult } from '../src/pos/ecr17'
import { FakePosProvider } from '../src/pos/fake'
import { PosError, type PosCredentials } from '../src/pos/provider'
import { SumUpProvider } from '../src/pos/sumup'

const YEAR = new Date().getFullYear()
const CREDENTIALS = {
  merchantCode: 'mprova1',
  appId: 'it.prova.app',
  apiKey: 'sup_sk_segretissima',
  affiliateKey: 'affiliata-segreta',
}

describe('servizio POS', () => {
  let dir: string
  let core: Core
  let pos: FakePosProvider
  let later: number
  let notified: string[]
  let invoice: number
  let affiliate: { appId: string; key: string } | null
  const call = <T>(m: string, p?: unknown) => core.call(m, p) as Promise<T>

  const open = () => {
    core = createCore({
      dbPath: join(dir, 'd.db'),
      dataDir: dir,
      appVersion: 'test',
      posProvider: pos,
      posPollMs: 10,
      posAffiliate: affiliate,
      posTerminalTimings: { ackMs: 150, answerMs: 300, recoverEveryMs: 30 },
      posClock: () => new Date(Date.now() + later),
      notify: (title) => notified.push(title),
    })
  }
  const issue = async (over: Record<string, unknown> = {}) => {
    const contact = await call<{ id: number }>('contacts.create', {
      ...EMPTY_CONTACT,
      name: `Cliente ${Math.random()}`,
      vatNumber: '12345678903',
      address: 'Via Po 2',
      postalCode: '10100',
      city: 'Torino',
      province: 'TO',
    })
    const d = await call<DocumentDetail>('documents.create', {
      kind: 'invoice',
      documentType: 'TD01',
      contactId: contact.id,
      date: localDate(),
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
      lines: [{ ...EMPTY_LINE, description: 'Visita riservata', unitPrice: '100', vatRate: '22' }],
      ...over,
    })
    await call('documents.issue', { id: d.id })
    return d.id
  }
  const info = async (id = invoice) => (await call<DocumentDetail>('documents.get', { id })).payment!
  const attempt = async (id: number) =>
    procedures['pos.attempt'].output.parse(await call('pos.attempt', { attemptId: id }))
  const until = (id: number, status: PosAttempt['status']) =>
    vi.waitFor(async () => expect((await attempt(id)).status).toBe(status), { timeout: 3000, interval: 10 })
  const start = (amount = '50.00', id = invoice) => call<PosAttempt>('pos.start', { id, amount })
  /** Qualche giro di lettura dell'esito. */
  const rounds = () => new Promise((ok) => setTimeout(ok, 80))

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'fic-pos-'))
    pos = new FakePosProvider(null)
    later = 0
    affiliate = null
    notified = []
    open()
    await call('company.save', {
      ...EMPTY_COMPANY,
      name: 'Studio Esempio srl',
      vatNumber: '01234567897',
      address: 'Via Roma 1',
      postalCode: '20121',
      city: 'Milano',
      province: 'MI',
    })
    await call('pos.saveCredentials', CREDENTIALS)
    await call('pos.pair', { code: '4u20-0pvkq', name: '' })
    await call('pos.refreshReader')
    invoice = await issue()
  })
  afterEach(() => {
    core.close()
    rmSync(dir, { recursive: true, force: true })
  })

  it('credenziali: verificate prima di salvarle, mai rilette né scritte nel registro', async () => {
    const s = procedures['pos.settings'].output.parse(await call('pos.settings'))
    expect(s).toMatchObject({ merchantCode: 'MPROVA1', hasApiKey: true, reader: { status: 'paired' } })
    expect(JSON.stringify(s)).not.toContain('segret')
    await expect(call('pos.saveCredentials', { ...CREDENTIALS, apiKey: 'sbagliata' })).rejects.toThrow(
      /non accetta/,
    )
    await expect(call('pos.saveCredentials', { ...CREDENTIALS, apiKey: 'sup_pk_x' })).rejects.toThrow(
      /pubblica/,
    )
    // Le chiavi vuote restano quelle salvate; con lo stesso esercente resta anche il lettore.
    const again = await call<PosSettings>('pos.saveCredentials', {
      ...CREDENTIALS,
      apiKey: null,
      affiliateKey: null,
    })
    expect(again.reader).not.toBeNull()
    const other = await call<PosSettings>('pos.saveCredentials', { ...CREDENTIALS, merchantCode: 'ALTRO' })
    expect(other.reader).toBeNull()
    expect(JSON.stringify(await call('activity.list', {}))).not.toContain('segret')
  })

  it("identificativo app: com'è su SumUp, anche con spazi e accenti", async () => {
    const save = (appId: string) => call<PosSettings>('pos.saveCredentials', { ...CREDENTIALS, appId })
    expect((await save(' Fatture in Casa è mia ')).appId).toBe('Fatture in Casa è mia')
    await expect(save('  ')).rejects.toThrow(/identificativo/)
  })

  it("Affiliate Key inclusa nell'app: all'utente non si chiede, e vale al posto della sua", async () => {
    core.close()
    affiliate = { appId: 'it.app.inclusa', key: 'chiave-inclusa' }
    open()
    const seen = vi.spyOn(pos, 'start')
    const s = await call<PosSettings>('pos.saveCredentials', {
      merchantCode: 'MPROVA1',
      appId: '',
      apiKey: null,
      affiliateKey: null,
    })
    expect(s).toMatchObject({ builtInAffiliate: true, reader: { status: 'paired' } })
    expect(JSON.stringify(s)).not.toContain('chiave-inclusa')
    await start()
    expect(seen.mock.calls[0]![0]).toMatchObject({
      appId: 'it.app.inclusa',
      affiliateKey: 'chiave-inclusa',
      apiKey: CREDENTIALS.apiKey,
    })
    pos.settle('failed')
    await vi.waitFor(async () =>
      expect((await call<PosDocumentState>('pos.document', { id: invoice })).attempts).toEqual([]),
    )
    // La stessa cartella dati con una build senza chiave: lo si dice prima di avviare il pagamento.
    core.close()
    affiliate = null
    open()
    await expect(start()).rejects.toThrow(/Manca la Affiliate Key/)
    expect(pos.checkouts).toHaveLength(1)
  })

  it('pagato: registra un solo incasso, con carta e codice della transazione', async () => {
    const a = await start('50.00')
    expect(a.status).toBe('pending')
    await rounds()
    expect((await info()).payments).toHaveLength(0)
    pos.settle('successful')
    await until(a.id, 'successful')
    await rounds()
    const p = await info()
    expect(p).toMatchObject({ collected: '50.00', residual: '72.00' })
    expect(p.payments).toEqual([
      expect.objectContaining({ method: 'card', date: localDate(), notes: 'POS SumUp TPROVA1', pos: true }),
    ])
    const log = await call<ActivityListResult>('activity.list', {})
    expect(log.items.filter((i) => i.action === 'payment.add')).toHaveLength(1)
    // L'incasso eliminato non torna, e gli incassi a mano non sono del POS.
    await call('payments.delete', { paymentId: p.payments[0]!.id })
    await rounds()
    const manual = await call<PaymentInfo>('payments.add', {
      id: invoice,
      data: { amount: '10.00', date: localDate(), method: 'cash', notes: '' },
    })
    expect(manual.payments).toEqual([expect.objectContaining({ pos: false })])
  })

  it('rifiutato: nessun incasso, con il motivo; si può riprovare', async () => {
    const a = await start()
    pos.settle('failed')
    await until(a.id, 'failed')
    expect((await attempt(a.id)).reason).toBe('Insufficient funds')
    expect((await info()).payments).toHaveLength(0)
    expect((await start()).status).toBe('pending')
  })

  it('annullato in tempo, e annullato tardi con il cliente che aveva già pagato', async () => {
    const a = await start()
    await call('pos.cancel', { attemptId: a.id })
    await until(a.id, 'cancelled')
    expect((await info()).payments).toHaveLength(0)

    pos.paidBeforeCancel = true
    const b = await start()
    await call('pos.cancel', { attemptId: b.id })
    await until(b.id, 'successful')
    expect(await attempt(b.id)).toMatchObject({ cancelRequested: true })
    expect((await info()).collected).toBe('50.00')
  })

  it("risposta persa: niente secondo addebito, l'esito si ritrova", async () => {
    pos.loseResponse = true
    const a = await start()
    expect(a).toMatchObject({ status: 'starting', resolvable: false })
    expect(a.error).toMatch(/non ha risposto/)
    await expect(start()).rejects.toThrow(/in corso/)
    await rounds()
    expect((await attempt(a.id)).status).toBe('starting')
    expect(pos.checkouts).toHaveLength(1)
    pos.settle('successful')
    await until(a.id, 'successful')
    expect((await info()).collected).toBe('50.00')
  })

  it("app chiusa a metà pagamento: al riavvio l'incasso si registra", async () => {
    const a = await start()
    core.close()
    pos.settle('successful')
    open()
    core.startBackground()
    await until(a.id, 'successful')
    expect((await info()).payments).toHaveLength(1)
  })

  it('rete assente: il tentativo resta aperto e riprende', async () => {
    const a = await start()
    pos.offline = true
    await vi.waitFor(async () => expect((await attempt(a.id)).error).toMatch(/non è raggiungibile/))
    expect((await attempt(a.id)).status).toBe('pending')
    pos.settle('successful')
    pos.offline = false
    await until(a.id, 'successful')
    expect((await attempt(a.id)).error).toBeNull()
  })

  it('avvio rifiutato di sicuro (rete assente): tentativo chiuso subito', async () => {
    pos.offline = true
    expect(await start()).toMatchObject({ status: 'failed' })
    pos.offline = false
    expect((await start()).status).toBe('pending')
  })

  it('nessuna traccia del pagamento: si chiude solo dopo il margine di sicurezza', async () => {
    pos.loseResponse = true
    const a = await start()
    pos.checkouts.length = 0
    await rounds()
    expect((await attempt(a.id)).status).toBe('starting')
    later = 6 * 60_000
    await until(a.id, 'failed')
    expect((await info()).payments).toHaveLength(0)
  })

  it('residuo cambiato nel frattempo: da sistemare, in Cose da fare, e la fattura non si perde', async () => {
    const a = await start('122.00')
    await call('payments.add', {
      id: invoice,
      data: { amount: '100.00', date: localDate(), method: 'cash', notes: '' },
    })
    pos.settle('successful')
    await until(a.id, 'to_reconcile')
    expect((await info()).collected).toBe('100.00')
    expect(notified).toEqual(['Pagamento POS da sistemare'])
    const todo = procedures['todo.overview'].output.parse(
      await call<TodoOverview>('todo.overview', { year: YEAR }),
    )
    expect(todo.items.filter((i) => i.kind === 'pos_reconcile')).toEqual([
      expect.objectContaining({ documentId: invoice, amount: '122.00' }),
    ])
    const state = procedures['pos.document'].output.parse(
      await call<PosDocumentState>('pos.document', { id: invoice }),
    )
    expect(state.attempts).toEqual([
      expect.objectContaining({ status: 'to_reconcile', transactionCode: 'TPROVA1', resolvable: true }),
    ])
    await call('pos.resolve', { attemptId: a.id })
    expect((await call<PosDocumentState>('pos.document', { id: invoice })).attempts).toEqual([])
  })

  it('importo incassato diverso da quello chiesto: non si registra da solo', async () => {
    const a = await start('50.00')
    pos.checkouts[0]!.amount = 4000
    pos.settle('successful')
    await until(a.id, 'to_reconcile')
    expect((await attempt(a.id)).reason).toMatch(/importo diverso/)
    expect((await info()).payments).toHaveLength(0)
  })

  it('un solo pagamento aperto per volta, anche da altre fatture', async () => {
    const other = await issue()
    const a = await start()
    await expect(start('10.00', other)).rejects.toThrow(/in corso/)
    expect((await call<PosDocumentState>('pos.document', { id: other })).busyWith).toMatch(/Fattura 1/)
    await expect(call('pos.unpair')).rejects.toThrow(/in corso/)
    await expect(call('pos.saveCredentials', { ...CREDENTIALS, merchantCode: 'ALTRO' })).rejects.toThrow(
      /in corso/,
    )
    await expect(call('pos.resolve', { attemptId: a.id })).rejects.toThrow(/può ancora arrivare/)
    // Rimasto senza esito a lungo: si chiude a mano.
    later = 6 * 60_000
    expect(await call<PosAttempt>('pos.resolve', { attemptId: a.id })).toMatchObject({ status: 'resolved' })
    pos.settle('successful')
    expect((await start('10.00', other)).status).toBe('pending')
    expect((await info()).payments).toHaveLength(0)
  })

  it('controlli: importo, bozze, valuta e lettore', async () => {
    await expect(start('0.00')).rejects.toThrow(/maggiore di zero/)
    await expect(start('122.01')).rejects.toThrow(/supera il residuo/)
    const usd = await issue({
      currency: 'USD',
      exchangeRate: '1.1',
      exchangeRateDate: localDate(),
      exchangeRateSource: 'manual',
    })
    await expect(start('1.00', usd)).rejects.toThrow(/euro/)
    await call('pos.unpair')
    await expect(start()).rejects.toThrow(/Nessun lettore/)
    await expect(call('pos.pair', { code: 'corto', name: '' })).rejects.toThrow(/8 o 9/)
    expect(pos.checkouts).toHaveLength(0)
  })

  describe('rete locale (Protocollo 17)', () => {
    let terminal: Ecr17Simulator
    let port: number
    const connect = (over: Record<string, string> = {}) =>
      call<PosSettings>('pos.saveTerminal', {
        host: '127.0.0.1',
        port: String(port),
        terminalId: '',
        ...over,
      })
    const payments = () => terminal.received.filter((m) => m[9] === 'P')
    const outcomes = (behaviour: Ecr17Behaviour) => (terminal.behaviour = behaviour)
    const found = (id: number) =>
      vi.waitFor(async () => expect((await attempt(id)).found).not.toBeNull(), {
        timeout: 3000,
        interval: 10,
      })

    beforeEach(async () => {
      terminal = new Ecr17Simulator({ lrc: 'etx' })
      terminal.payAfterMs = 20
      port = await terminal.listen()
      await call('pos.unpair')
      await call('pos.remove')
      await connect()
    })
    afterEach(() => terminal.close())

    it('collegamento: un POS per volta, solo indirizzi locali, verificato prima di salvarlo', async () => {
      expect(procedures['pos.settings'].output.parse(await call('pos.settings'))).toMatchObject({
        kind: 'ecr17',
        terminal: { host: '127.0.0.1', port: String(port), terminalId: '' },
        reader: { status: 'paired', virtual: true },
      })
      await expect(connect({ host: '8.8.8.8' })).rejects.toThrow(/rete locale/)
      await expect(connect({ host: '192.168.1.999' })).rejects.toThrow(/rete locale/)
      await expect(connect({ port: '0' })).rejects.toThrow(/porta/)
      await expect(connect({ terminalId: '99999999' })).rejects.toThrow(/non con il Protocollo 17/)
      expect((await connect({ terminalId: '12345678' })).terminal?.terminalId).toBe('12345678')
      await expect(call('pos.saveCredentials', CREDENTIALS)).rejects.toThrow(/scollega il POS/)
      expect(await call('pos.remove')).toMatchObject({ kind: null, terminal: null, reader: null })
      await call('pos.saveCredentials', CREDENTIALS)
      await expect(connect()).rejects.toThrow(/togli l'account SumUp/)
      // Le verifiche non hanno mai chiesto denaro.
      expect(payments()).toEqual([])
    })

    it('pagato: importo in centesimi, un solo incasso con autorizzazione e STAN', async () => {
      const a = await start('50.00')
      expect(a).toMatchObject({ kind: 'ecr17', status: 'pending' })
      await until(a.id, 'successful')
      await rounds()
      expect(terminal.paid).toEqual([5000])
      expect(payments()[0]).toHaveLength(167)
      expect(payments()[0]!.slice(23, 31)).toBe('00005000')
      expect((await info()).payments).toEqual([
        expect.objectContaining({
          amount: '50.00',
          date: localDate(),
          method: 'card',
          notes: 'POS aut. A10001, STAN 000001',
          pos: true,
        }),
      ])
    })

    it('rifiutato, e annullabile solo sul POS', async () => {
      outcomes('refused')
      const a = await start()
      await until(a.id, 'failed')
      expect((await attempt(a.id)).reason).toBe('FONDI INSUFFICIENTI')
      outcomes('hold')
      const b = await start()
      await expect(call('pos.cancel', { attemptId: b.id })).rejects.toThrow(/sul POS/)
      expect((await info()).payments).toHaveLength(0)
    })

    it('esito con errore di trasmissione: si fa ripetere', async () => {
      terminal.corruptFirstResult = true
      await until((await start()).id, 'successful')
      expect(terminal.paid).toHaveLength(1)
    })

    it('collegamento caduto e cliente pagante: non si registra finché non conferma l’utente', async () => {
      await until((await start('10.00')).id, 'successful')
      outcomes('cut-paid')
      const a = await start('50.00')
      await found(a.id)
      expect(await attempt(a.id)).toMatchObject({
        status: 'pending',
        resolvable: true,
        found: { paid: true, code: 'aut. A10002, STAN 000002' },
      })
      expect((await info()).collected).toBe('10.00')
      const todo = await call<TodoOverview>('todo.overview', { year: YEAR })
      expect(todo.items.filter((i) => i.kind === 'pos_reconcile')).toHaveLength(1)
      await expect(start()).rejects.toThrow(/in corso/)
      expect(await call('pos.resolve', { attemptId: a.id, paid: true })).toMatchObject({
        status: 'successful',
      })
      const p = await info()
      expect(p.collected).toBe('60.00')
      expect(p.payments[1]).toMatchObject({ notes: 'POS aut. A10002, STAN 000002', date: localDate() })
      await expect(call('pos.resolve', { attemptId: a.id, paid: true })).rejects.toThrow()
      expect(payments()).toHaveLength(2)
    })

    it('collegamento caduto e cliente non pagante: l’esito vecchio non si scambia per nuovo', async () => {
      await until((await start('10.00')).id, 'successful')
      outcomes('cut-unpaid')
      const a = await start('50.00')
      await vi.waitFor(async () => expect((await attempt(a.id)).error).toMatch(/interrotto/))
      await rounds()
      expect(await attempt(a.id)).toMatchObject({ status: 'pending', found: null, resolvable: false })
      later = 6 * 60_000
      await call('pos.resolve', { attemptId: a.id })
      expect((await info()).collected).toBe('10.00')
    })

    it('app chiusa a metà: al riavvio si ritrova l’esito e lo conferma l’utente', async () => {
      terminal.payAfterMs = 150
      const a = await start()
      core.close()
      await vi.waitFor(() => expect(terminal.paid).toHaveLength(1))
      open()
      core.startBackground()
      await found(a.id)
      expect((await info()).payments).toHaveLength(0)
      await call('pos.resolve', { attemptId: a.id, paid: true })
      expect((await info()).collected).toBe('50.00')
    })

    it('richiesta senza conferma: mai ripetuta', async () => {
      const real = new Ecr17Driver({ ackMs: 50, answerMs: 50 })
      terminal.silent = true
      const err = await real
        .start(
          { host: '127.0.0.1', port, terminalId: '00000000', lrc: 'etx' },
          { reference: 'x', amount: 100, baseline: null },
        )
        .catch((e: unknown) => e)
      expect(err).toMatchObject({ kind: 'unknown' })
      expect(payments()).toHaveLength(1)
    })

    it('richiesta rifiutata o POS spento: niente in sospeso, si può riprovare', async () => {
      terminal.refuseRequests = true
      expect(await start()).toMatchObject({ status: 'failed' })
      await terminal.close()
      await expect(start()).rejects.toThrow(/non accetta il collegamento/)
      expect((await call<PosDocumentState>('pos.document', { id: invoice })).attempts).toEqual([])
      expect((await info()).payments).toHaveLength(0)
    })

    it('esito ripetuto dal pagamento precedente: non vale come incasso', async () => {
      await until((await start('10.00')).id, 'successful')
      terminal.replayLast = true
      const a = await start('50.00')
      await found(a.id)
      expect((await info()).collected).toBe('10.00')
    })

    it('numero della carta: non si salva da nessuna parte', async () => {
      const a = await start()
      await until(a.id, 'successful')
      outcomes('cut-paid')
      const b = await start('10.00')
      await found(b.id)
      const all = JSON.stringify([
        await attempt(a.id),
        await attempt(b.id),
        await info(),
        await call('activity.list', {}),
      ])
      expect(all).not.toMatch(/541333|0011CLI/)
    })
  })
})

describe('Protocollo 17', () => {
  it('migrazione: account e tentativi SumUp già presenti restano validi', () => {
    const sqlite = new Database(':memory:')
    migrate(
      sqlite,
      migrations.filter((m) => m.version <= 14),
    )
    sqlite.pragma('foreign_keys = OFF')
    sqlite.exec(`
      INSERT INTO pos_account (id, api_key, merchant_code, affiliate_key, app_id, updated_at)
        VALUES (1, 'k', 'M1', '', '', 'x');
      INSERT INTO pos_attempts (document_id, reference, reader_id, amount, status, created_at, updated_at)
        VALUES (1, 'r', 'rdr', 100, 'pending', 'x', 'x');
    `)
    migrate(sqlite, migrations)
    expect(sqlite.prepare('SELECT kind, merchant_code FROM pos_account').get()).toEqual({
      kind: 'sumup',
      merchant_code: 'M1',
    })
    expect(sqlite.prepare('SELECT kind, status, found FROM pos_attempts').get()).toEqual({
      kind: 'sumup',
      status: 'pending',
      found: null,
    })
    sqlite.close()
  })

  it.each(['std', 'stx', 'etx', 'stx_etx'])('codice di controllo %s: riconosciuto', async (lrc) => {
    const terminal = new Ecr17Simulator({ lrc })
    const port = await terminal.listen()
    await expect(
      new Ecr17Driver({ ackMs: 100 }).verify({ host: '127.0.0.1', port, terminalId: '00000000' }),
    ).resolves.toBe(lrc)
    await terminal.close()
  })

  it("esiti: importo se c'è, e incomprensibile se manca l'ora", () => {
    // Esempio della specifica: 29 luglio, 15:20.
    const ok = `1234567800E00${'0'.repeat(19)}ICC1234562111520100000000001000042000042`
    const text = ok.replace('00E', '0E')
    expect(parseResult(text)).toMatchObject({
      paid: true,
      dayOfYear: 211,
      hour: 15,
      minute: 20,
      amount: null,
    })
    expect(parseResult(`${text}00000004251`)).toMatchObject({ amount: 4251 })
    expect(parseResult(text.slice(0, 38))).toBeNull()
    expect(parseResult('123456780E77')).toBeNull()
  })
})

describe('client SumUp', () => {
  const c: PosCredentials = { ...CREDENTIALS, merchantCode: 'M1' }
  const checkout = {
    readerId: 'rdr_1',
    checkoutId: 'chk',
    reference: 'nostro-id',
    createdAt: '2026-12-23T16:40:00.000Z',
    baseline: null,
  }
  type Reply = [number, unknown] | Error
  let requests: { method: string; url: string; body: unknown; auth: string }[]
  const provider = (...replies: Reply[]) => {
    requests = []
    return new SumUpProvider(
      (async (url: string, init: RequestInit) => {
        requests.push({
          method: init.method!,
          url: url.replace('https://api.sumup.com', ''),
          body: init.body ? JSON.parse(init.body as string) : null,
          auth: (init.headers as Record<string, string>)['Authorization']!,
        })
        const r = replies.shift()
        if (!r) throw new Error('richiesta inattesa')
        if (r instanceof Error) throw r
        return new Response(r[1] === null ? null : JSON.stringify(r[1]), { status: r[0] })
      }) as unknown as typeof fetch,
      0,
    )
  }
  const lost = (code?: string) => Object.assign(new TypeError('fetch failed'), { cause: { code } })
  // Risposte dell'ambiente di prova di SumUp.
  const tx = (status: string) => ({
    id: '9af7a3f8',
    transaction_code: 'TAAA9APZP9M',
    foreign_transaction_id: 'nostro-id',
    status,
    amount: 42.51,
    currency: 'EUR',
    timestamp: '2026-12-23T16:40:18.269Z',
  })
  const chk = (status: string, reason: string | null = null) => ({
    data: {
      status,
      payment_failure_reason: reason,
      total_amount: { currency: 'EUR', minor_unit: 2, value: 4251 },
      updated_at: '2026-12-23T16:41:33.244676Z',
    },
  })
  const missing = { message: 'Resource not found', error_code: 'NOT_FOUND' }

  it('avvio: importo in centesimi e identificativo nostro', async () => {
    const p = provider([201, { data: { checkout_id: 'chk', client_transaction_id: 'x' } }])
    await expect(
      p.start(c, {
        readerId: 'rdr_1',
        reference: 'nostro-id',
        amount: 1000,
        description: 'Fattura 1/2026',
      }),
    ).resolves.toEqual({ checkoutId: 'chk' })
    expect(requests).toEqual([
      {
        method: 'POST',
        url: '/v0.1/merchants/M1/readers/rdr_1/checkout',
        auth: `Bearer ${CREDENTIALS.apiKey}`,
        body: {
          total_amount: { currency: 'EUR', minor_unit: 2, value: 1000 },
          description: 'Fattura 1/2026',
          affiliate: {
            app_id: 'it.prova.app',
            key: CREDENTIALS.affiliateKey,
            foreign_transaction_id: 'nostro-id',
          },
        },
      },
    ])
  })

  it.each<[string, Reply, 'rejected' | 'unknown', RegExp]>([
    ['lettore occupato', [422, { errors: { type: 'READER_BUSY' } }], 'rejected', /pagamento in corso/],
    ['lettore spento', [422, { errors: { type: 'READER_OFFLINE' } }], 'rejected', /non è collegato/],
    ['chiave errata', [401, { title: 'Unauthorized' }], 'rejected', /chiave API/],
    ['nome non risolto', lost('ENOTFOUND'), 'rejected', /connessione/],
    ['errore del servizio', [502, {}], 'unknown', /HTTP 502/],
    ['connessione caduta', lost('ECONNRESET'), 'unknown', /in tempo/],
    ['risposta senza identificativo', [201, {}], 'unknown', /leggibile/],
  ])('avvio, %s', async (_n, reply, kind, message) => {
    const err = await provider(reply)
      .start(c, { readerId: 'r', reference: 'x', amount: 1, description: '' })
      .catch((e: unknown) => e)
    expect(err).toBeInstanceOf(PosError)
    expect(err).toMatchObject({ kind })
    expect((err as Error).message).toMatch(message)
    expect((err as Error).message).not.toContain(CREDENTIALS.apiKey)
  })

  it.each<[string, Reply[], object]>([
    ['in attesa', [[200, chk('pending')]], { status: 'pending' }],
    [
      'pagato',
      [
        [200, chk('successful')],
        [200, tx('SUCCESSFUL')],
      ],
      { status: 'successful', transactionId: '9af7a3f8', transactionCode: 'TAAA9APZP9M', amount: 4251 },
    ],
    [
      'pagato, transazione che compare dopo',
      [
        [200, chk('successful')],
        [404, missing],
        [200, tx('SUCCESSFUL')],
      ],
      { status: 'successful', transactionId: '9af7a3f8' },
    ],
    [
      'pagato, transazione introvabile',
      [
        [200, chk('successful')],
        [404, missing],
        [404, missing],
      ],
      { status: 'successful', transactionId: null, amount: 4251, currency: 'EUR' },
    ],
    [
      'rifiutato',
      [
        [200, chk('failed', 'Insufficient funds')],
        [200, tx('FAILED')],
      ],
      { status: 'failed', reason: 'Insufficient funds' },
    ],
    [
      'annullato',
      [
        [200, chk('cancelled')],
        [404, missing],
      ],
      { status: 'cancelled' },
    ],
    [
      'annullato ma pagato',
      [
        [200, chk('cancelled')],
        [200, tx('SUCCESSFUL')],
      ],
      { status: 'successful' },
    ],
  ])('esito: %s', async (_n, replies, expected) => {
    await expect(provider(...replies).outcome(c, checkout)).resolves.toMatchObject(expected)
  })

  it('esito senza checkout: solo con il nostro identificativo', async () => {
    const p = provider([404, missing], [200, tx('SUCCESSFUL')])
    await expect(p.outcome(c, { ...checkout, checkoutId: null })).resolves.toEqual({ status: 'not_found' })
    await expect(p.outcome(c, { ...checkout, checkoutId: null })).resolves.toMatchObject({
      status: 'successful',
    })
    expect(requests[0]!.url).toBe('/v2.1/merchants/M1/transactions?foreign_transaction_id=nostro-id')
  })

  it('annullato, ma la transazione non si legge: esito ancora incerto', async () => {
    await expect(provider([200, chk('cancelled')], [503, {}]).outcome(c, checkout)).rejects.toMatchObject({
      kind: 'unknown',
    })
  })
})
