// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import {
  EMPTY_COMPANY,
  EMPTY_CONTACT,
  EMPTY_LINE,
  type DocumentDetail,
  type DocumentDraft,
  type DocumentListResult,
  type SequenceRow,
} from '@fic/shared'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createCore, type Core } from '../src/core'
import { localDate } from '../src/dates'
import { openDatabase } from '../src/db/connection'
import { BancaDItaliaRates, type ExchangeRateProvider } from '../src/exchange-rates'

const TODAY = localDate()
// Anno precedente: le date di prova sono sempre nel passato, qualunque sia il giorno in cui girano i test.
const YEAR = Number(TODAY.slice(0, 4)) - 1
const day = (n: number) => `${YEAR}-01-${String(n).padStart(2, '0')}`

const fakeRates: ExchangeRateProvider = {
  rate: async (c, d) => (c === 'USD' ? { rate: '1.0711', date: d } : null),
}

let dir: string
let core: Core
let customerId: number
const extra: Core[] = []

const call = <T>(m: string, p?: unknown, c: Core = core) => c.call(m, p) as Promise<T>
const newCore = (opts: Partial<Parameters<typeof createCore>[0]> = {}) =>
  createCore({
    dbPath: join(dir, 'd.db'),
    dataDir: dir,
    appVersion: 'test',
    exchangeRates: fakeRates,
    ...opts,
  })

const draft = (over: Partial<DocumentDraft> = {}): DocumentDraft => ({
  kind: 'invoice',
  documentType: 'TD01',
  contactId: customerId,
  date: day(10),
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
  lines: [{ ...EMPTY_LINE, description: 'Consulenza', unitPrice: '1000' }],
  ...over,
})

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'fic-docs-'))
  core = newCore()
  await call('company.save', {
    ...EMPTY_COMPANY,
    name: 'Studio Esempio srl',
    vatNumber: '01234567897',
    address: 'Via Roma 1',
    postalCode: '20100',
    city: 'Milano',
    province: 'MI',
  })
  const c = await call<{ id: number }>('contacts.create', {
    ...EMPTY_CONTACT,
    name: 'Rossi Impianti srl',
    vatNumber: '12345678903',
    address: 'Via Po 2',
    postalCode: '10100',
    city: 'Torino',
    province: 'TO',
  })
  customerId = c.id
})
afterEach(() => {
  ;[core, ...extra.splice(0)].forEach((c) => c.close())
  rmSync(dir, { recursive: true, force: true })
})

describe('bozze', () => {
  it('salva, calcola i totali e segnala cosa manca per emettere', async () => {
    const d = await call<DocumentDetail>(
      'documents.create',
      draft({ lines: [{ ...EMPTY_LINE, unitPrice: '100' }] }),
    )
    expect(d).toMatchObject({
      status: 'draft',
      displayNumber: null,
      totals: { taxable: '100.00', tax: '22.00', total: '122.00' },
    })
    expect(d.eur.total).toBe('122.00')
    expect(d.issues.map((i) => i.code)).toEqual(['no_description'])

    const u = await call<DocumentDetail>('documents.update', { id: d.id, data: draft() })
    expect(u.issues).toEqual([])
    expect(u.lines[0]?.description).toBe('Consulenza')
  })

  it('si elimina solo una bozza', async () => {
    const d = await call<DocumentDetail>('documents.create', draft())
    await call('documents.issue', { id: d.id })
    await expect(call('documents.delete', { id: d.id })).rejects.toThrow('nota di credito')
    const e = await call<DocumentDetail>('documents.create', draft())
    await call('documents.delete', { id: e.id })
    await expect(call('documents.get', { id: e.id })).rejects.toThrow('non trovato')
  })
})

describe('emissione e numerazione', () => {
  it('numeri progressivi per tipo e anno, dati congelati', async () => {
    const a = await call<DocumentDetail>('documents.create', draft({ date: day(5) }))
    const b = await call<DocumentDetail>('documents.create', draft({ date: day(6) }))
    const q = await call<DocumentDetail>(
      'documents.create',
      draft({ kind: 'quote', documentType: null, date: day(1) }),
    )
    expect((await call<{ displayNumber: string }>('documents.nextNumber', { id: a.id })).displayNumber).toBe(
      `1/${YEAR}`,
    )
    const ia = await call<DocumentDetail>('documents.issue', { id: a.id })
    const ib = await call<DocumentDetail>('documents.issue', { id: b.id })
    const iq = await call<DocumentDetail>('documents.issue', { id: q.id })
    expect([ia.displayNumber, ib.displayNumber, iq.displayNumber]).toEqual([
      `1/${YEAR}`,
      `2/${YEAR}`,
      `1/${YEAR}`,
    ])

    // Dopo l'emissione il cliente cambia, la fattura no.
    await call('contacts.update', {
      id: customerId,
      data: { ...EMPTY_CONTACT, name: 'Nuovo Nome srl', vatNumber: '12345678903', city: 'Asti' },
    })
    const again = await call<DocumentDetail>('documents.get', { id: ia.id })
    expect(again.contactName).toBe('Rossi Impianti srl')
    await expect(call('documents.update', { id: ia.id, data: draft() })).rejects.toThrow('emesso')
    await expect(call('documents.issue', { id: ia.id })).rejects.toThrow('già stato emesso')
  })

  it("rifiuta date future e date precedenti all'ultima fattura emessa", async () => {
    const future = await call<DocumentDetail>('documents.create', draft({ date: `${YEAR + 2}-01-01` }))
    await expect(call('documents.issue', { id: future.id })).rejects.toThrow('futuro')

    const late = await call<DocumentDetail>('documents.create', draft({ date: day(20) }))
    await call('documents.issue', { id: late.id })
    const early = await call<DocumentDetail>('documents.create', draft({ date: day(10) }))
    await expect(call('documents.issue', { id: early.id })).rejects.toThrow('20/01/')
    // I preventivi non hanno vincolo cronologico.
    const q1 = await call<DocumentDetail>(
      'documents.create',
      draft({ kind: 'quote', documentType: null, date: day(20) }),
    )
    const q2 = await call<DocumentDetail>(
      'documents.create',
      draft({ kind: 'quote', documentType: null, date: day(2) }),
    )
    await call('documents.issue', { id: q1.id })
    await expect(call('documents.issue', { id: q2.id })).resolves.toBeTruthy()
  })

  it("blocca l'emissione con i dati mancanti, senza consumare numeri", async () => {
    const d = await call<DocumentDetail>('documents.create', draft({ contactId: null }))
    await expect(call('documents.issue', { id: d.id })).rejects.toThrow('cliente')
    const ok = await call<DocumentDetail>('documents.create', draft())
    expect((await call<DocumentDetail>('documents.issue', { id: ok.id })).number).toBe(1)
  })

  it('il database rifiuta modifiche ai documenti emessi anche fuori dal core', async () => {
    const d = await call<DocumentDetail>('documents.issue', {
      id: (await call<DocumentDetail>('documents.create', draft())).id,
    })
    const raw = openDatabase({ path: join(dir, 'd.db') })
    expect(() => raw.sqlite.prepare('UPDATE documents SET number = 99 WHERE id = ?').run(d.id)).toThrow(
      'non modificabile',
    )
    expect(() => raw.sqlite.prepare('DELETE FROM documents WHERE id = ?').run(d.id)).toThrow(
      'non eliminabile',
    )
    raw.sqlite.close()
  })

  it('più connessioni sullo stesso database: numeri unici e senza buchi', async () => {
    const other = newCore()
    extra.push(other)
    const ids: number[] = []
    for (let i = 0; i < 20; i++) ids.push((await call<DocumentDetail>('documents.create', draft())).id)
    await Promise.all(ids.map((id, i) => call('documents.issue', { id }, i % 2 ? core : other)))
    const list = await call<DocumentListResult>('documents.list', {
      kind: 'invoice',
      sort: 'number',
      dir: 'asc',
      pageSize: 100,
    })
    expect(list.items.map((d) => d.displayNumber)).toEqual(ids.map((_, i) => `${i + 1}/${YEAR}`))
  })

  it("con un'altra scrittura in corso l'emissione aspetta e non assegna numeri a metà", async () => {
    const d = await call<DocumentDetail>('documents.create', draft())
    const blocked = newCore({ busyTimeoutMs: 50 })
    extra.push(blocked)
    const raw = openDatabase({ path: join(dir, 'd.db') })
    raw.sqlite.exec('BEGIN IMMEDIATE')
    await expect(call('documents.issue', { id: d.id }, blocked)).rejects.toThrow(/locked|busy/i)
    raw.sqlite.exec('ROLLBACK')
    raw.sqlite.close()
    expect((await call<DocumentDetail>('documents.issue', { id: d.id })).number).toBe(1)
  })
})

describe('numerazione manuale', () => {
  it("il prossimo numero non scende sotto l'ultimo emesso", async () => {
    await call<SequenceRow>('sequences.setNext', { kind: 'invoice', year: YEAR, next: 45 })
    const d = await call<DocumentDetail>('documents.create', draft())
    expect((await call<DocumentDetail>('documents.issue', { id: d.id })).number).toBe(45)
    await expect(call('sequences.setNext', { kind: 'invoice', year: YEAR, next: 45 })).rejects.toThrow(
      'almeno 46',
    )
    const rows = await call<SequenceRow[]>('sequences.list')
    expect(rows).toContainEqual(
      expect.objectContaining({ kind: 'invoice', year: YEAR, lastNumber: 45, maxIssued: 45 }),
    )
  })
})

describe('documenti derivati', () => {
  it('nota di credito da fattura: copia e collega', async () => {
    const inv = await call<DocumentDetail>('documents.issue', {
      id: (
        await call<DocumentDetail>('documents.create', draft({ withholding: { rate: '20', reason: 'A' } }))
      ).id,
    })
    const nc = await call<DocumentDetail>('documents.derive', { id: inv.id, kind: 'credit_note' })
    expect(nc).toMatchObject({
      kind: 'credit_note',
      documentType: 'TD04',
      status: 'draft',
      relatedDocumentId: inv.id,
    })
    expect(nc.withholding).toEqual({ rate: '20', reason: 'A' })
    expect(nc.lines).toEqual(inv.lines)
    expect(nc.related?.displayNumber).toBe(`1/${YEAR}`)
    expect((await call<DocumentDetail>('documents.get', { id: inv.id })).derived).toHaveLength(1)
  })

  it('fattura da preventivo; niente nota di credito da una bozza', async () => {
    const q = await call<DocumentDetail>('documents.create', draft({ kind: 'quote', documentType: null }))
    const inv = await call<DocumentDetail>('documents.derive', { id: q.id, kind: 'invoice' })
    expect(inv).toMatchObject({ kind: 'invoice', documentType: 'TD01', relatedDocumentId: null })
    await expect(call('documents.derive', { id: inv.id, kind: 'credit_note' })).rejects.toThrow(
      'fattura emessa',
    )
  })
})

describe('valuta estera', () => {
  it('equivalenti in euro al cambio del documento; senza cambio non si emette', async () => {
    const d = await call<DocumentDetail>(
      'documents.create',
      draft({
        currency: 'USD',
        exchangeRate: '1.0711',
        exchangeRateDate: day(9),
        exchangeRateSource: 'bancaditalia',
      }),
    )
    expect(d.totals.total).toBe('1220.00')
    // 1000 / 1,0711 = 933,62; 220 / 1,0711 = 205,40; totale = somma dei due.
    expect(d.eur).toMatchObject({ taxable: '933.62', tax: '205.40', total: '1139.02' })

    const noRate = await call<DocumentDetail>('documents.create', draft({ currency: 'USD' }))
    expect(noRate.eur.total).toBeNull()
    await expect(call('documents.issue', { id: noRate.id })).rejects.toThrow('cambio')
  })

  it("Banca d'Italia: giorno quotato precedente più vicino", async () => {
    const calls: string[] = []
    const fetchFake = (async (url: string) => {
      calls.push(url)
      const date = /referenceDate=([\d-]+)/.exec(url)?.[1]
      const rates =
        date === '2026-12-11' ? [{ isoCode: 'USD', avgRate: '1.05', referenceDate: '2026-12-11' }] : []
      return new Response(JSON.stringify({ rates }), { status: 200 })
    }) as typeof fetch
    const provider = new BancaDItaliaRates(fetchFake)
    expect(await provider.rate('USD', '2026-12-13')).toEqual({ rate: '1.05', date: '2026-12-11' })
    expect(calls).toHaveLength(3)
    expect(await provider.rate('EUR', '2026-12-13')).toEqual({ rate: '1', date: '2026-12-13' })
  })
})

describe('elenco', () => {
  it('bozze in cima, filtri, ricerca per numero e cliente, fatturato in Cose da fare', async () => {
    const a = await call<DocumentDetail>('documents.create', draft({ date: day(3) }))
    await call('documents.issue', { id: a.id })
    await call('documents.create', draft({ date: day(4) }))
    const list = await call<DocumentListResult>('documents.list', { kind: 'invoice' })
    expect(list.items.map((d) => d.status)).toEqual(['draft', 'issued'])
    expect(list.years).toEqual([YEAR])
    expect(
      (await call<DocumentListResult>('documents.list', { kind: 'invoice', status: 'issued' })).total,
    ).toBe(1)
    expect(
      (await call<DocumentListResult>('documents.list', { kind: 'invoice', search: `1/${YEAR}` })).total,
    ).toBe(1)
    expect(
      (await call<DocumentListResult>('documents.list', { kind: 'invoice', search: 'rossi' })).total,
    ).toBe(2)
    expect((await call<DocumentListResult>('documents.list', { kind: 'quote' })).total).toBe(0)

    const overview = await call<{ year: { revenue: string } }>('todo.overview', { year: YEAR })
    expect(overview.year.revenue).toBe('1000.00')
  })
})
