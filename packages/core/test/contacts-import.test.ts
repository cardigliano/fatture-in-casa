// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import {
  EMPTY_COMPANY,
  EMPTY_CONTACT,
  type ContactListResult,
  type ContactsImportPreview,
  type ContactsImportResult,
} from '@fic/shared'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createCore, type Core } from '../src/core'
import { autoMapping, splitFullName } from '../src/imports/contacts'
import { detectDelimiter, excelNumber } from '../src/imports/table'

const FIX = join(import.meta.dirname, 'fixtures/contacts')
const SEED = join(import.meta.dirname, '../resources/lookups')

let dir: string
let core: Core
const call = <T>(m: string, p?: unknown) => core.call(m, p) as Promise<T>

// Un solo archivio con i comuni caricati (servono per la provincia): ogni test lavora su anagrafiche sue.
beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'fic-cimport-'))
  core = createCore({ dbPath: join(dir, 'd.db'), dataDir: dir, appVersion: 'test', lookupsSeedDir: SEED })
  core.startBackground()
  for (let i = 0; i < 300; i++) {
    const s = await call<{ datasets: { rows: number }[] }>('lookups.status')
    if (s.datasets.every((d) => d.rows > 0)) break
    await new Promise((r) => setTimeout(r, 50))
  }
  await call('company.save', { ...EMPTY_COMPANY, name: 'Mia srl', vatNumber: '01234567897' })
}, 60_000)
afterAll(() => {
  core.close()
  rmSync(dir, { recursive: true, force: true })
})

async function clearContacts() {
  const all = await call<ContactListResult>('contacts.list', { pageSize: 100 })
  for (const c of all.items) await call('contacts.delete', { id: c.id })
}
beforeEach(clearContacts)

const run = (file: string, mapping: unknown, over: Record<string, unknown> = {}) =>
  call<ContactsImportResult>('imports.contactsRun', {
    path: join(FIX, file),
    mapping,
    role: 'customers',
    existing: 'keep',
    dryRun: false,
    ...over,
  })

describe('lettura e colonne', () => {
  it('riconosce separatore e colonne, "Nome" accanto a "Cognome" è il nome di battesimo', () => {
    expect(detectDelimiter('a;b;"c,d";e\n1,2,3')).toBe(';')
    expect(detectDelimiter('a,b,"c;d;e"\n')).toBe(',')
    expect(detectDelimiter('a\tb\tc')).toBe('\t')
    expect(autoMapping(['Nome', 'Cognome', 'C.F.'])).toMatchObject({
      firstName: 0,
      lastName: 1,
      taxCode: 2,
      name: null,
    })
    expect(autoMapping(['Nome', 'P. IVA'])).toMatchObject({ name: 0, firstName: null, vatNumber: 1 })
    expect(autoMapping(['Città', 'Cod. destinatario', 'E-mail'])).toMatchObject({
      city: 0,
      recipientCode: 1,
      email: 2,
    })
  })

  it('divide nome e cognome con il codice fiscale, in qualsiasi ordine', () => {
    expect(splitFullName('Mario Rossi', 'RSSMRA85T10A562S')).toEqual({
      firstName: 'Mario',
      lastName: 'Rossi',
    })
    expect(splitFullName('Rossi Mario', 'RSSMRA85T10A562S')).toEqual({
      firstName: 'Mario',
      lastName: 'Rossi',
    })
    expect(splitFullName('Giuseppe Verdi', 'VRDGPP80A01H501U')).toEqual({
      firstName: 'Giuseppe',
      lastName: 'Verdi',
    })
    expect(splitFullName('Mario Bianchi', 'RSSMRA85T10A562S')).toBeNull()
  })

  it('numeri di Excel senza notazione scientifica', () => {
    expect(excelNumber('1.2345678903E10')).toBe('12345678903')
    expect(excelNumber('47121')).toBe('47121')
    expect(excelNumber('testo')).toBe('testo')
  })

  it('anteprima del CSV di Excel: colonne, esempi e proposta di abbinamento', async () => {
    const p = await call<ContactsImportPreview>('imports.contactsAnalyze', {
      path: join(FIX, 'excel-italiano.csv'),
    })
    expect(p.rows).toBe(7)
    expect(p.columns[5]).toEqual({ index: 5, header: 'Città', samples: ['Torino', 'Roma (RM)', 'Berlin'] })
    expect(p.mapping).toMatchObject({
      name: 0,
      vatNumber: 1,
      taxCode: 2,
      city: 5,
      province: 6,
      country: 7,
      type: 10,
    })
    await expect(call('imports.contactsAnalyze', { path: join(FIX, 'vecchio.xls') })).rejects.toThrow(
      /\.xlsx o \.csv/,
    )
  })
})

describe('import', () => {
  it('"Controlla" non salva nulla; "Importa" salva le righe valide con le correzioni', async () => {
    const { mapping } = await call<ContactsImportPreview>('imports.contactsAnalyze', {
      path: join(FIX, 'excel-italiano.csv'),
    })
    const dry = await run('excel-italiano.csv', mapping, { dryRun: true })
    expect((await call<ContactListResult>('contacts.list', {})).total).toBe(0)
    expect(dry.summary).toEqual({ new: 5, update: 0, unchanged: 0, error: 1, skipped: 1 })
    const byRow = Object.fromEntries(dry.rows.map((r) => [r.row, r]))
    expect(byRow[2]?.notes).toEqual(
      expect.arrayContaining([
        'Partita IVA: aggiunti gli zeri iniziali persi da Excel.',
        'Email: più indirizzi, tenuto il primo.',
      ]),
    )
    expect(byRow[3]?.notes).toEqual(
      expect.arrayContaining([
        'CAP: aggiunti gli zeri iniziali persi da Excel.',
        'Codice destinatario 0000000 tolto: è un codice convenzionale.',
      ]),
    )
    expect(byRow[6]).toMatchObject({ status: 'error', errors: [expect.stringMatching(/^Partita IVA:/)] })
    expect(byRow[7]).toMatchObject({
      status: 'skipped',
      notes: ['Ripetuta nel file: già considerata alla riga 2.'],
    })
    expect(byRow[8]?.notes).toEqual(
      expect.arrayContaining(['Provincia «Milano» → MI.', 'Ragione sociale tagliato a 80 caratteri.']),
    )

    const done = await run('excel-italiano.csv', mapping)
    expect(done.summary.new).toBe(5)
    const all = (await call<ContactListResult>('contacts.list', { pageSize: 100 })).items
    const find = (s: string) => all.find((c) => c.displayName.startsWith(s))
    expect(find('Rossi Impianti')).toMatchObject({
      vatNumber: '09876543217',
      recipientCode: 'M5UXCR1',
      email: 'amministrazione@rossi.it',
      type: 'business',
    })
    expect(find('Mario Rossi')).toMatchObject({
      type: 'person',
      firstName: 'Mario',
      lastName: 'Rossi',
      city: 'Roma',
      province: 'RM',
      postalCode: '00100',
      recipientCode: '',
    })
    expect(find('Müller')).toMatchObject({ country: 'DE', vatNumber: '123456789' })
    expect(find('Roma Capitale')).toMatchObject({ type: 'public_administration', recipientCode: 'UFABCD' })
  })

  it('anagrafiche esistenti: lasciate com’erano (solo il ruolo) o aggiornate', async () => {
    const mine = await call<{ id: number }>('contacts.create', {
      ...EMPTY_CONTACT,
      isCustomer: false,
      isSupplier: true,
      name: 'Rossi (nome mio)',
      vatNumber: '09876543217',
      phone: '011 555',
    })
    const { mapping } = await call<ContactsImportPreview>('imports.contactsAnalyze', {
      path: join(FIX, 'excel-italiano.csv'),
    })
    const keep = await run('excel-italiano.csv', mapping)
    expect(keep.rows.find((r) => r.row === 2)).toMatchObject({
      status: 'update',
      notes: expect.arrayContaining(['Già presente: aggiunto il ruolo.']),
    })
    let c = await call<Record<string, unknown>>('contacts.get', { id: mine.id })
    expect(c).toMatchObject({ name: 'Rossi (nome mio)', isCustomer: true, isSupplier: true, city: '' })

    const update = await run('excel-italiano.csv', mapping, { existing: 'update' })
    expect(update.rows.find((r) => r.row === 2)?.status).toBe('update')
    c = await call<Record<string, unknown>>('contacts.get', { id: mine.id })
    // Valori non vuoti del file; quelli vuoti nel file non cancellano i miei.
    expect(c).toMatchObject({
      name: 'Rossi Impianti srl',
      city: 'Torino',
      phone: '011 555',
      isSupplier: true,
    })
  })

  it('CSV UTF-8 con virgole e XLSX', async () => {
    const csv = await call<ContactsImportPreview>('imports.contactsAnalyze', {
      path: join(FIX, 'virgole-utf8.csv'),
    })
    const r = await run('virgole-utf8.csv', csv.mapping)
    expect(r.summary).toMatchObject({ new: 2, error: 0 })
    const anna = (await call<ContactListResult>('contacts.list', { search: 'Bianchi' })).items[0]
    expect(anna).toMatchObject({ type: 'person', notes: 'Cliente dal 2020, paga a 30 giorni; puntuale' })

    const x = await call<ContactsImportPreview>('imports.contactsAnalyze', { path: join(FIX, 'excel.xlsx') })
    expect(x.columns.map((c) => c.header)).toEqual([
      'Denominazione',
      'Partita IVA',
      'CAP',
      'Comune',
      'Telefono',
    ])
    expect(x.rows).toBe(2)
    const xr = await run('excel.xlsx', x.mapping, { role: 'suppliers' })
    expect(xr.summary).toMatchObject({ new: 2, error: 0 })
    const all = (await call<ContactListResult>('contacts.list', { role: 'suppliers' })).items
    expect(all.find((c) => c.name === 'Bianchi & Figli snc')).toMatchObject({
      vatNumber: '01234567897',
      city: 'Forlì',
      province: 'FC',
      phone: '0543 123456',
    })
    expect(all.find((c) => c.name === 'Verdi srl')).toMatchObject({
      vatNumber: '12345678903',
      province: 'RA',
    })
  })
})
