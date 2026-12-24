// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import {
  EMPTY_COMPANY,
  EMPTY_CONTACT,
  EMPTY_LINE,
  procedures,
  type DocumentDetail,
  type DocumentDraft,
  type PaymentInfo,
} from '@fic/shared'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createCore, type Core } from '../src/core'

const YEAR = new Date().getFullYear() - 1
const TODAY = new Date().toISOString().slice(0, 10)
const COMPANY = {
  ...EMPTY_COMPANY,
  name: 'Studio Esempio srl',
  vatNumber: '01234567897',
  address: 'Via Roma 1',
  postalCode: '20121',
  city: 'Milano',
  province: 'MI',
}

let dir: string
let core: Core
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
  lines: [{ ...EMPTY_LINE, description: 'Consulenza', unitPrice: '100' }],
  ...over,
})
async function issued(over: Partial<DocumentDraft> = {}): Promise<number> {
  const d = await call<DocumentDetail>('documents.create', draft(over))
  await call('documents.issue', { id: d.id })
  return d.id
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'fic-bulk-'))
  core = createCore({ dbPath: join(dir, 'd.db'), dataDir: dir, appVersion: 'test' })
  await call('company.save', COMPANY)
  customerId = (
    await call<{ id: number }>('contacts.create', {
      ...EMPTY_CONTACT,
      name: 'Rossi Impianti srl',
      vatNumber: '09876543217',
      address: 'Corso Francia 200',
      postalCode: '10143',
      city: 'Torino',
      province: 'TO',
    })
  ).id
})
afterEach(() => {
  core.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('incassi su più fatture', () => {
  it('registra il residuo di ognuna; con l’IBAN in fattura, bonifico su quell’IBAN; salta le altre con il motivo', async () => {
    // Fattura emessa senza IBAN nei dati azienda: vale la modalità scelta.
    const noIban = await issued()
    await call('company.save', { ...COMPANY, iban: 'IT60 X054 2811 1010 0000 0123 456' })
    const full = await issued()
    const partial = await issued()
    await call('payments.add', {
      id: partial,
      data: { amount: '50.00', date: TODAY, method: 'cash', notes: '' },
    })
    const paid = await issued()
    await call('payments.add', {
      id: paid,
      data: { amount: '122.00', date: TODAY, method: 'cash', notes: '' },
    })
    const bozza = await call<DocumentDetail>('documents.create', draft())

    const r = procedures['payments.addBulk'].output.parse(
      await call('payments.addBulk', {
        ids: [noIban, full, partial, paid, bozza.id],
        date: TODAY,
        method: 'card',
      }),
    )
    expect(r.recorded.map((x) => [x.id, x.amount, x.iban])).toEqual([
      [noIban, '122.00', null],
      [full, '122.00', 'IT60X0542811101000000123456'],
      [partial, '72.00', 'IT60X0542811101000000123456'],
    ])
    expect(r.skipped).toEqual([
      { id: paid, displayNumber: `4/${YEAR}`, reason: 'Già incassata (o stornata).' },
      { id: bozza.id, displayNumber: 'Bozza', reason: 'Non è una fattura emessa.' },
    ])

    const info = (id: number) =>
      call<DocumentDetail>('documents.get', { id }).then((d) => d.payment as PaymentInfo)
    expect((await info(noIban)).payments[0]).toMatchObject({ method: 'card', notes: '' })
    expect((await info(full)).payments[0]).toMatchObject({
      method: 'bank_transfer',
      notes: 'Bonifico su IBAN IT60X0542811101000000123456',
    })
    expect((await info(partial)).status).toBe('paid')

    const log = await call<{ items: { action: string; subject: string; details: string }[] }>(
      'activity.list',
      {
        search: 'Incasso',
      },
    )
    expect(log.items[0]).toMatchObject({ action: 'payment.add', subject: '3 fatture' })
    expect(log.items[0]!.details).toContain(`2/${YEAR} (€ 122,00)`)
  })

  it('senza una data scelta, ogni incasso prende la data della sua fattura', async () => {
    const a = await issued({ date: `${YEAR}-03-15` })
    const b = await issued({ date: `${YEAR}-06-30` })
    const r = await call<{ recorded: { id: number; date: string }[] }>('payments.addBulk', {
      ids: [a, b],
      date: null,
      method: 'bank_transfer',
    })
    expect(r.recorded.map((x) => [x.id, x.date])).toEqual([
      [a, `${YEAR}-03-15`],
      [b, `${YEAR}-06-30`],
    ])
    const info = (id: number) =>
      call<DocumentDetail>('documents.get', { id }).then((d) => d.payment as PaymentInfo)
    expect((await info(a)).payments[0]!.date).toBe(`${YEAR}-03-15`)
  })

  it('data nel futuro rifiutata, nulla registrato', async () => {
    const id = await issued()
    await expect(call('payments.addBulk', { ids: [id], date: '2999-01-01', method: 'cash' })).rejects.toThrow(
      /futuro/,
    )
    expect(((await call<DocumentDetail>('documents.get', { id })).payment as PaymentInfo).payments).toEqual(
      [],
    )
  })

  it('"seleziona tutte": gli id di tutte le pagine con gli stessi filtri', async () => {
    const a = await issued()
    const b = await issued()
    await call('payments.add', { id: b, data: { amount: '122.00', date: TODAY, method: 'cash', notes: '' } })
    await call('documents.create', draft())
    expect(await call('documents.listIds', { kind: 'invoice', payment: 'open', pageSize: 1 })).toEqual({
      ids: [a],
      truncated: false,
    })
    const all = await call<{ ids: number[] }>('documents.listIds', { kind: 'invoice' })
    expect(all.ids).toHaveLength(3)
  })
})

describe('eliminazione di più documenti', () => {
  it('elimina acquisti e bozze; salta gli emessi con il motivo; registra solo i non bozze', async () => {
    const purchase = (n: string) =>
      call<DocumentDetail>('documents.create', {
        ...draft({ kind: 'purchase', documentType: null }),
        externalNumber: n,
      }).then((d) => d.id)
    const a = await purchase('F-1')
    const b = await purchase('F-2')
    const bozza = (await call<DocumentDetail>('documents.create', draft())).id
    const emessa = await issued()

    const r = procedures['documents.deleteBulk'].output.parse(
      await call('documents.deleteBulk', { ids: [a, b, bozza, emessa, a, 999999] }),
    )
    expect(r.deleted.map((d) => [d.id, d.draft])).toEqual([
      [a, false],
      [b, false],
      [bozza, true],
    ])
    expect(r.skipped).toEqual([
      {
        id: emessa,
        subject: `Fattura 1/${YEAR} · Rossi Impianti srl`,
        reason: 'Un documento emesso non si può eliminare: va stornato con una nota di credito.',
      },
    ])
    await expect(call('documents.get', { id: a })).rejects.toThrow()
    await expect(call('documents.get', { id: emessa })).resolves.toBeTruthy()

    const log = await call<{ items: { action: string; subject: string; details: string }[] }>(
      'activity.list',
      { search: 'Acquisto' },
    )
    expect(log.items.filter((i) => i.action === 'document.delete')).toEqual([
      expect.objectContaining({ subject: '2 documenti', details: expect.stringContaining('F-1') }),
    ])
  })
})
