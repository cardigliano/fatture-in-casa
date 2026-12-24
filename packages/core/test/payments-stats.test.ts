// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import {
  procedures,
  EMPTY_COMPANY,
  EMPTY_CONTACT,
  EMPTY_LINE,
  type DocumentDetail,
  type DocumentDraft,
  type DocumentListResult,
  type PaymentInfo,
  type Statistics,
  type TodoOverview,
} from '@fic/shared'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createCore, type Core } from '../src/core'
import type { ImportJobStatus } from '@fic/shared'

const YEAR = new Date().getFullYear() - 1
const FIX = join(import.meta.dirname, 'fixtures/imports')
let dir: string
let core: Core
let rossi: number
let bianchi: number
let rate: { rate: string; date: string } | null
const call = <T>(m: string, p?: unknown) => core.call(m, p) as Promise<T>

const draft = (over: Partial<DocumentDraft> = {}): DocumentDraft => ({
  kind: 'invoice',
  documentType: 'TD01',
  contactId: rossi,
  date: `${YEAR}-02-01`,
  dueDate: `${YEAR}-02-28`,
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

async function issued(over: Partial<DocumentDraft> = {}) {
  const d = await call<DocumentDetail>('documents.create', draft(over))
  return call<DocumentDetail>('documents.issue', { id: d.id })
}
const pay = (id: number, amount: string, date: string) =>
  call<PaymentInfo>('payments.add', { id, data: { amount, date, method: 'bank_transfer', notes: '' } })

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'fic-pay-'))
  rate = { rate: '1.25', date: `${YEAR}-03-01` }
  core = createCore({
    dbPath: join(dir, 'd.db'),
    dataDir: dir,
    appVersion: 'test',
    exchangeRates: { rate: async () => rate },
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
  const contact = (name: string, vatNumber: string) =>
    call<{ id: number }>('contacts.create', {
      ...EMPTY_CONTACT,
      name,
      vatNumber,
      address: 'Via Po 2',
      postalCode: '10100',
      city: 'Torino',
      province: 'TO',
    })
  rossi = (await contact('Rossi Impianti srl', '12345678903')).id
  bianchi = (await contact('Bianchi spa', '09876543217')).id
})
afterEach(() => {
  core.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('incassi', () => {
  it('parziali, residuo, scaduta, incassata; non oltre il residuo; eliminabili', async () => {
    const inv = await issued()
    expect(inv.payment).toMatchObject({
      net: '1220.00',
      residual: '1220.00',
      status: 'overdue',
      dueDate: `${YEAR}-02-28`,
    })
    let p = await pay(inv.id, '500', `${YEAR}-03-10`)
    expect(p).toMatchObject({ collected: '500.00', residual: '720.00', status: 'overdue' })
    await expect(pay(inv.id, '800', `${YEAR}-03-20`)).rejects.toMatchObject({
      issues: [
        expect.objectContaining({
          path: 'amount',
          message: expect.stringMatching(/supera il residuo da incassare \(720,00\)/),
        }),
      ],
    })
    p = await pay(inv.id, '720', `${YEAR}-03-20`)
    expect(p).toMatchObject({ residual: '0.00', status: 'paid' })
    let list = await call<DocumentListResult>('documents.list', { kind: 'invoice', payment: 'paid' })
    expect(list.items.map((i) => [i.id, i.payment?.status])).toEqual([[inv.id, 'paid']])
    p = await call<PaymentInfo>('payments.delete', { paymentId: p.payments[1]?.id })
    expect(p).toMatchObject({ residual: '720.00', status: 'overdue' })
    list = await call<DocumentListResult>('documents.list', { kind: 'invoice', payment: 'overdue' })
    expect(list.items[0]?.payment).toEqual({ status: 'overdue', residual: '720.00' })
  })

  it('nota di credito che azzera il residuo: stornata; ritenuta: si incassa il netto', async () => {
    const inv = await issued()
    const note = await call<DocumentDetail>('documents.derive', { id: inv.id, kind: 'credit_note' })
    await call('documents.issue', { id: note.id })
    const after = await call<DocumentDetail>('documents.get', { id: inv.id })
    expect(after.payment).toMatchObject({ credited: '1220.00', residual: '0.00', status: 'credited' })
    await expect(pay(inv.id, '1', `${YEAR}-03-01`)).rejects.toThrow(/supera il residuo/)

    const withheld = await issued({ withholding: { rate: '20', reason: 'A' }, contactId: bianchi })
    // 1000 + IVA 220 − ritenuta 200 = 1020 da incassare.
    expect(withheld.payment).toMatchObject({ net: '1020.00', residual: '1020.00' })
  })
})

describe('statistiche', () => {
  it('entrate per mese, clienti principali, ritenute, incassato, DSO, anzianità, stati, previsione', async () => {
    const a = await issued() // 1000 + IVA, scadenza 28/02
    await pay(a.id, '1220', `${YEAR}-03-30`) // 57 giorni dopo la fattura, 30 dopo la scadenza
    // Fattura in dollari: 250 USD al cambio 1,25 = 200 € di imponibile.
    const usd = await issued({
      contactId: bianchi,
      date: `${YEAR}-03-02`,
      dueDate: `${YEAR}-03-31`,
      currency: 'USD',
      exchangeRate: '1.25',
      exchangeRateDate: `${YEAR}-03-01`,
      exchangeRateSource: 'manual',
      lines: [{ ...EMPTY_LINE, description: 'Servizio', unitPrice: '250', vatRate: '0', vatNature: 'N2.1' }],
    })
    await pay(usd.id, '250', `${YEAR}-03-31`) // 200 € incassati, 29 giorni, ritardo 0
    const b = await issued({ contactId: bianchi, date: `${YEAR}-03-05`, dueDate: `${YEAR}-04-04` })
    const c = await issued({
      date: `${YEAR}-04-10`,
      dueDate: null,
      lines: [{ ...EMPTY_LINE, description: 'Extra', unitPrice: '500' }],
    })
    const note = await call<DocumentDetail>('documents.derive', { id: c.id, kind: 'credit_note' })
    await call('documents.update', {
      id: note.id,
      data: {
        ...draft({
          kind: 'credit_note',
          documentType: 'TD04',
          relatedDocumentId: c.id,
          date: `${YEAR}-04-20`,
          dueDate: null,
        }),
        lines: [{ ...EMPTY_LINE, description: 'Storno parziale', unitPrice: '100' }],
      },
    })
    await call('documents.issue', { id: note.id })
    // Un acquisto (uscita) e una bozza.
    const sup = await call<{ id: number }>('contacts.create', {
      ...EMPTY_CONTACT,
      isCustomer: false,
      isSupplier: true,
      name: 'Fornitore srl',
      vatNumber: '01234567897',
      address: 'Via 1',
      postalCode: '20100',
      city: 'Milano',
      province: 'MI',
    })
    await call('documents.create', {
      ...draft({
        kind: 'purchase',
        documentType: null,
        contactId: sup.id,
        date: `${YEAR}-03-15`,
        dueDate: null,
      }),
      externalNumber: 'F-9',
      lines: [{ ...EMPTY_LINE, description: 'Carta', unitPrice: '300' }],
    })
    await call('documents.create', draft({ date: `${YEAR}-05-01` }))

    const s = await call<Statistics>('statistics.get', { year: YEAR })
    expect(s.years).toContain(YEAR)
    expect(s.months[1]?.income).toEqual({ taxable: '1000.00', total: '1220.00' })
    expect(s.months[2]?.income).toEqual({ taxable: '1200.00', total: '1420.00' })
    // Aprile: 500 di fattura − 100 di nota di credito.
    expect(s.months[3]?.income.taxable).toBe('400.00')
    expect(s.income.taxable).toBe('2600.00')
    expect(s.expenses).toEqual({ taxable: '300.00', total: '366.00' })
    expect(s.months[2]?.collected).toBe('1420.00')
    expect(s.collected).toBe('1420.00')
    expect(s.topCustomers.map((t) => [t.name, t.taxable])).toEqual([
      ['Rossi Impianti srl', '1400.00'],
      ['Bianchi spa', '1200.00'],
    ])
    expect(s.topSuppliers).toEqual([expect.objectContaining({ name: 'Fornitore srl', taxable: '300.00' })])
    // DSO pesato: (1220 × 57 + 200 × 29) / 1420 = 53; ritardo: (1220 × 30 + 200 × 0) / 1420 = 26.
    expect(s.dso).toBe(53)
    expect(s.averageDelay).toBe(26)
    // Crediti aperti: b (1220) e c (610 − 122 di nota) tutti scaduti da oltre 90 giorni.
    expect(s.receivables).toEqual({ open: '1708.00', overdue: '1708.00' })
    expect(s.aging.find((x) => x.bucket === 'over_90')).toEqual({
      bucket: 'over_90',
      amount: '1708.00',
      count: 2,
    })
    expect(s.statuses.map((x) => [x.status, x.count])).toEqual([
      ['overdue', 2],
      ['paid', 2],
      ['draft', 1],
      ['credit_note', 1],
    ])
    // Lo scaduto cade nella settimana corrente.
    expect(s.forecast[0]?.amount).toBe('1708.00')
    expect(s.forecast).toHaveLength(12)

    const todo = await call<TodoOverview>('todo.overview', { year: YEAR })
    expect(todo.year).toMatchObject({
      toCollect: '1708.00',
      overdue: '1708.00',
      collected: '1420.00',
      receivablesAvailable: true,
      expenses: s.expenses.taxable,
    })
    expect(todo.items.filter((i) => i.kind === 'overdue').map((i) => i.documentId)).toEqual([b.id, c.id])
  })
})

describe('entrate per anno', () => {
  it('dal primo anno con entrate a quello in corso; note di credito sottratte, anni vuoti a zero', async () => {
    await issued({ date: `${YEAR - 2}-06-01`, dueDate: null })
    const inv = await issued({ date: `${YEAR}-03-01`, dueDate: null })
    await issued({
      date: `${YEAR}-04-01`,
      dueDate: null,
      lines: [{ ...EMPTY_LINE, description: 'Altro', unitPrice: '500' }],
    })
    await issued({
      kind: 'credit_note',
      documentType: 'TD04',
      date: `${YEAR}-05-01`,
      dueDate: null,
      relatedDocumentId: inv.id,
      lines: [{ ...EMPTY_LINE, description: 'Storno parziale', unitPrice: '200' }],
    })
    const s = procedures['statistics.get'].output.parse(await call('statistics.get', { year: YEAR }))
    expect(s.yearly).toEqual([
      { year: YEAR - 2, income: { taxable: '1000.00', total: '1220.00' } },
      { year: YEAR - 1, income: { taxable: '0.00', total: '0.00' } },
      { year: YEAR, income: { taxable: '1300.00', total: '1586.00' } },
      { year: YEAR + 1, income: { taxable: '0.00', total: '0.00' } },
    ])
  })
})

describe('cambio dei documenti importati', () => {
  it('cambio mancante: a mano o dalla Banca d’Italia; i documenti dell’app no', async () => {
    rate = null
    await call('company.save', {
      ...EMPTY_COMPANY,
      name: 'Rossi Impianti srl',
      vatNumber: '09876543217',
      address: 'Corso Francia 200',
      postalCode: '10143',
      city: 'Torino',
      province: 'TO',
    })
    const { jobId } = await call<{ jobId: string }>('imports.invoicesStart', {
      paths: [join(FIX, 'dollari.xml')],
    })
    let job: ImportJobStatus
    for (;;) {
      job = await call<ImportJobStatus>('imports.invoicesStatus', { jobId })
      if (job.done) break
      await new Promise((r) => setTimeout(r, 10))
    }
    const id = job.results[0]?.documentId as number
    expect((await call<DocumentDetail>('documents.get', { id })).eur.total).toBeNull()
    let s = await call<Statistics>('statistics.get', { year: 2026 })
    expect(s.excludedWithoutRate).toBe(1)

    let d = await call<DocumentDetail>('documents.setExchangeRate', {
      id,
      manual: { rate: '1.1', date: '2026-03-09' },
    })
    // 978.70 / 1.1 = 889.73; 208.38 / 1.1 = 189.44.
    expect(d).toMatchObject({
      exchangeRate: '1.1',
      exchangeRateSource: 'manual',
      eur: { taxable: '889.73', tax: '189.44', total: '1079.17' },
    })
    await expect(call('documents.setExchangeRate', { id, manual: null })).rejects.toThrow(
      /inseriscilo a mano/,
    )
    rate = { rate: '1.0711', date: '2026-03-09' }
    d = await call<DocumentDetail>('documents.setExchangeRate', { id, manual: null })
    expect(d).toMatchObject({
      exchangeRate: '1.0711',
      exchangeRateSource: 'bancaditalia',
      eur: { total: '1108.28' },
    })
    s = await call<Statistics>('statistics.get', { year: 2026 })
    expect(s.excludedWithoutRate).toBe(0)

    const own = await issued({ contactId: rossi })
    await expect(
      call('documents.setExchangeRate', { id: own.id, manual: { rate: '1', date: '2026-01-01' } }),
    ).rejects.toThrow(/creato in app/)
  })
})
