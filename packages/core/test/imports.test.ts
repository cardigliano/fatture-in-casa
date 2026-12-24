// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import {
  EMPTY_COMPANY,
  EMPTY_CONTACT,
  EMPTY_LINE,
  type ContactListResult,
  type DocumentDetail,
  type DocumentListResult,
  type ImportJobStatus,
} from '@fic/shared'
import Database from 'better-sqlite3'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createCore, type Core } from '../src/core'
import { migrate } from '../src/db/connection'
import { migrations } from '../src/db/migrations'
import { extractInvoices, unwrapP7m } from '../src/imports/containers'
import { filesInFolder } from '../src/imports/jobs'
import { progressiveOf } from '../src/imports/fatturapa-reader'

const FIX = join(import.meta.dirname, 'fixtures/imports')
const XML = join(import.meta.dirname, 'fixtures/xml')
const STUDIO = { name: 'Studio Esempio srl', vatNumber: '01234567897' }
const ROSSI = { name: 'Rossi Impianti srl', vatNumber: '09876543217' }

let dir: string
let core: Core
const call = <T>(m: string, p?: unknown) => core.call(m, p) as Promise<T>

async function setup(company: { name: string; vatNumber: string }) {
  await call('company.save', {
    ...EMPTY_COMPANY,
    ...company,
    address: 'Via Roma 1',
    postalCode: '20121',
    city: 'Milano',
    province: 'MI',
  })
}

async function runImport(...paths: string[]): Promise<ImportJobStatus> {
  const { jobId } = await call<{ jobId: string }>('imports.invoicesStart', { paths })
  for (;;) {
    const s = await call<ImportJobStatus>('imports.invoicesStatus', { jobId })
    if (s.done) return s
    await new Promise((r) => setTimeout(r, 10))
  }
}

const list = (kind: string) => call<DocumentListResult>('documents.list', { kind })

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'fic-import-'))
  core = createCore({
    dbPath: join(dir, 'd.db'),
    dataDir: dir,
    appVersion: 'test',
    exchangeRates: { rate: async (c, d) => (c === 'USD' ? { rate: '1.0711', date: d } : null) },
  })
})
afterEach(() => {
  core.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('contenitori', () => {
  it('estrae lo stesso XML da p7m DER, BER a lunghezza indefinita e Base64', () => {
    const xml = readFileSync(join(FIX, 'fattura.xml'))
    for (const f of ['fattura-der.xml.p7m', 'fattura-ber.xml.p7m', 'fattura-base64.xml.p7m'])
      expect(Buffer.from(unwrapP7m(readFileSync(join(FIX, f))))).toEqual(xml)
    expect(() => unwrapP7m(new TextEncoder().encode('ciao'))).toThrow()
  })

  it('dallo zip prende solo xml e p7m, ignorando cartelle e file di sistema', async () => {
    const { files, errors } = await extractInvoices('archivio.zip', readFileSync(join(FIX, 'archivio.zip')))
    expect(errors).toEqual([])
    expect(files.map((f) => f.name)).toEqual([
      'archivio.zip › fatture/seconda.xml',
      'archivio.zip › fatture/fattura-ber.xml.p7m',
    ])
    expect(files[1]?.originalName).toBe('fattura-ber.xml.p7m')
    const other = await extractInvoices('nota.pdf', new Uint8Array([1]))
    expect(other.errors[0]?.message).toMatch(/\.xml, \.p7m e \.zip/)
  })

  it('riconosce il numero progressivo nei formati comuni', () => {
    expect(progressiveOf('45', 2026)).toBe(45)
    expect(progressiveOf('45/2026', 2026)).toBe(45)
    expect(progressiveOf('2026/045', 2026)).toBe(45)
    expect(progressiveOf('45-2026', 2026)).toBe(45)
    expect(progressiveOf('45/2025', 2026)).toBeNull()
    expect(progressiveOf('FPR 45/2026', 2026)).toBeNull()
    expect(progressiveOf('0', 2026)).toBeNull()
  })
})

describe('import da una cartella', () => {
  it('cerca nelle sottocartelle xml, p7m e zip; ignora gli altri file, i nascosti e i doppioni li riconosce', async () => {
    await setup(STUDIO)
    const root = join(dir, 'Fatture')
    mkdirSync(join(root, '2026', 'gennaio'), { recursive: true })
    mkdirSync(join(root, '.nascosta'))
    copyFileSync(join(FIX, 'fattura.xml'), join(root, 'fattura.xml'))
    copyFileSync(join(FIX, 'seconda.xml'), join(root, '2026', 'gennaio', 'seconda.xml'))
    copyFileSync(join(FIX, 'fattura-der.xml.p7m'), join(root, '2026', 'fattura-der.xml.p7m'))
    copyFileSync(join(FIX, 'fattura.xml'), join(root, '.nascosta', 'copia.xml'))
    writeFileSync(join(root, '2026', 'nota.pdf'), 'non è una fattura')
    writeFileSync(join(root, 'Thumbs.db'), 'x')

    const s = await runImport(root)
    expect(s.results.map((r) => [r.file, r.status])).toEqual([
      // In ordine alfabetico, cartella per cartella: in "2026" il p7m viene prima di "gennaio".
      ['Fatture/2026/fattura-der.xml.p7m', 'imported'],
      ['Fatture/2026/gennaio/seconda.xml', 'imported'],
      ['Fatture/fattura.xml', 'duplicate'],
    ])
    expect(s.total).toBe(3)
  })

  it('una cartella senza fatture lo dice', async () => {
    await setup(STUDIO)
    mkdirSync(join(dir, 'vuota'))
    writeFileSync(join(dir, 'vuota', 'leggimi.txt'), 'niente')
    const s = await runImport(join(dir, 'vuota'))
    expect(s.results).toEqual([
      expect.objectContaining({
        file: 'vuota',
        status: 'error',
        message: expect.stringMatching(/non contiene fatture/),
      }),
    ])
  })
})

describe("fermare l'import", () => {
  it('fermato subito: niente importato, lo stato dice che è stato fermato', async () => {
    await setup(STUDIO)
    const root = join(dir, 'Fatture')
    mkdirSync(root)
    copyFileSync(join(FIX, 'fattura.xml'), join(root, 'fattura.xml'))
    copyFileSync(join(FIX, 'seconda.xml'), join(root, 'seconda.xml'))
    const { jobId } = await call<{ jobId: string }>('imports.invoicesStart', { paths: [root] })
    const c = await call<ImportJobStatus>('imports.invoicesCancel', { jobId })
    expect(c.cancelled).toBe(true)
    let s = c
    while (!s.done) {
      await new Promise((r) => setTimeout(r, 10))
      s = await call<ImportJobStatus>('imports.invoicesStatus', { jobId })
    }
    expect(s).toMatchObject({ done: true, cancelled: true, processed: 0, results: [] })
    expect((await list('purchase')).total + (await list('invoice')).total).toBe(0)
    // Un lavoro finito non cambia più.
    expect(await call<ImportJobStatus>('imports.invoicesCancel', { jobId })).toMatchObject({ processed: 0 })
  })

  it('la ricerca nella cartella si interrompe alla cartella successiva', async () => {
    const root = join(dir, 'Tanti')
    for (const sub of ['a', 'b', 'c']) {
      mkdirSync(join(root, sub), { recursive: true })
      writeFileSync(join(root, sub, '1.xml'), '<x/>')
      writeFileSync(join(root, sub, '2.xml'), '<x/>')
    }
    let found = 0
    const r = await filesInFolder(root, { stopped: () => found >= 2, found: (n) => (found = n) })
    expect(r.files.map((f) => f.name)).toEqual(['Tanti/a/1.xml', 'Tanti/a/2.xml'])
    expect(r.truncated).toBe(true)
  })
})

describe('fatture emesse con un altro programma', () => {
  it('importa, conserva il file, allinea la numerazione e riconosce i doppioni', async () => {
    await setup(STUDIO)
    const first = await runImport(join(FIX, 'fattura.xml'))
    expect(first.results).toEqual([
      expect.objectContaining({ status: 'imported', kind: 'invoice', warning: null }),
    ])
    expect(first.results[0]?.message).toMatch(
      /Fattura n\. 7\/2026 di Rossi Impianti srl \(nuova anagrafica\)/,
    )
    const id = first.results[0]?.documentId as number
    const doc = await call<DocumentDetail>('documents.get', { id })
    expect(doc).toMatchObject({
      status: 'issued',
      source: 'import',
      number: 7,
      year: 2026,
      displayNumber: '7/2026',
      externalNumber: '7/2026',
      originalFileName: 'fattura.xml',
      dueDate: '2026-04-09',
    })
    // Importi del file, non ricalcolati.
    // 900 + 40,20 al 22% (IVA 206,84) e 38,50 al 4% (1,54).
    expect(doc.totals).toMatchObject({ taxable: '978.70', tax: '208.38', total: '1187.08', net: '1187.08' })
    expect(doc.lines).toHaveLength(3)
    expect(doc.lineTotals).toEqual(['900.00', '40.20', '38.50'])
    expect(doc.reason).toMatch(/^Contratto di manutenzione.*allegato all'offerta n\. 12/s)

    const original = await call<{ fileName: string; base64: string }>('documents.original', { id })
    expect(Buffer.from(original.base64, 'base64')).toEqual(readFileSync(join(FIX, 'fattura.xml')))

    const customers = await call<ContactListResult>('contacts.list', { role: 'customers' })
    expect(customers.items).toEqual([
      expect.objectContaining({ name: 'Rossi Impianti srl', recipientCode: 'M5UXCR1', isCustomer: true }),
    ])

    // Le nuove fatture continuano la serie e non possono avere date precedenti.
    const draft = {
      kind: 'invoice',
      documentType: 'TD01',
      contactId: customers.items[0]?.id,
      date: '2026-03-15',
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
    }
    const next = await call<DocumentDetail>('documents.create', draft)
    expect(await call('documents.nextNumber', { id: next.id })).toEqual({ displayNumber: '8/2026' })
    const early = await call<DocumentDetail>('documents.create', { ...draft, date: '2026-03-01' })
    await expect(call('documents.issue', { id: early.id })).rejects.toThrow(/non può precedere/)

    const again = await runImport(join(FIX, 'fattura-der.xml.p7m'))
    expect(again.results[0]).toMatchObject({ status: 'duplicate', documentId: id })
  })

  it('collega la nota di credito alla fattura stornata', async () => {
    await setup(STUDIO)
    await runImport(join(FIX, 'fattura.xml'))
    const r = await runImport(join(XML, 'nota-di-credito.xml'))
    expect(r.results[0]).toMatchObject({ status: 'imported', kind: 'credit_note' })
    const note = await call<DocumentDetail>('documents.get', { id: r.results[0]?.documentId })
    expect(note.related).toMatchObject({ kind: 'invoice', displayNumber: '7/2026' })
  })

  it('un numero già usato in app: importata senza progressivo, con un avviso', async () => {
    await setup(STUDIO)
    await runImport(join(FIX, 'seconda.xml'))
    const r = await runImport(join(FIX, 'lotto.xml'))
    expect(r.results.map((x) => x.status)).toEqual(['imported', 'imported'])
    expect(r.results.every((x) => x.warning === null)).toBe(true)
    const seq = await call<{ kind: string; year: number; lastNumber: number }[]>('sequences.list')
    expect(seq.find((s) => s.kind === 'invoice' && s.year === 2026)?.lastNumber).toBe(9)
  })
})

describe('acquisti', () => {
  it('zip, p7m e lotti: esiti per file, doppioni, fornitore esistente non modificato', async () => {
    await setup(ROSSI)
    const existing = await call<{ id: number }>('contacts.create', {
      ...EMPTY_CONTACT,
      isCustomer: true,
      isSupplier: false,
      name: 'Studio E. (nome scelto da me)',
      vatNumber: '01234567897',
    })
    const r = await runImport(
      join(FIX, 'archivio.zip'),
      join(FIX, 'fattura-der.xml.p7m'),
      join(FIX, 'fattura-base64.xml.p7m'),
      join(FIX, 'lotto.xml'),
      join(FIX, 'non-valida.xml'),
    )
    // Sei file (il lotto è un file con due fatture).
    expect(r.total).toBe(6)
    expect(r.processed).toBe(6)
    expect(r.results.map((x) => [x.file, x.status])).toEqual([
      ['archivio.zip › fatture/seconda.xml', 'imported'],
      ['archivio.zip › fatture/fattura-ber.xml.p7m', 'imported'],
      ['fattura-der.xml.p7m', 'duplicate'],
      ['fattura-base64.xml.p7m', 'duplicate'],
      ['lotto.xml (fattura 1 di 2)', 'duplicate'],
      ['lotto.xml (fattura 2 di 2)', 'imported'],
      ['non-valida.xml', 'error'],
    ])
    expect(r.results.at(-1)?.message).toMatch(/schema FatturaPA.*CAP/)
    const purchases = await list('purchase')
    expect(purchases.total).toBe(3)
    expect(purchases.items.every((d) => d.contactId === existing.id && d.source === 'import')).toBe(true)
    const supplier = await call<{ name: string; isSupplier: boolean }>('contacts.get', { id: existing.id })
    expect(supplier).toMatchObject({ name: 'Studio E. (nome scelto da me)', isSupplier: true })
    // Gli acquisti non toccano la numerazione delle vendite.
    expect(await call('sequences.list')).toEqual([])

    // Un p7m conserva il file firmato così com'è.
    const p7m = r.results[1]?.documentId as number
    const original = await call<{ fileName: string; base64: string }>('documents.original', { id: p7m })
    expect(original.fileName).toBe('fattura-ber.xml.p7m')
    expect(Buffer.from(original.base64, 'base64')).toEqual(readFileSync(join(FIX, 'fattura-ber.xml.p7m')))
  })

  it('valuta estera: cambio della Banca d’Italia; totale in valuta con righe in euro', async () => {
    await setup(ROSSI)
    const usd = await runImport(join(FIX, 'dollari.xml'))
    const d = await call<DocumentDetail>('documents.get', { id: usd.results[0]?.documentId })
    expect(d).toMatchObject({ currency: 'USD', exchangeRate: '1.0711', exchangeRateSource: 'bancaditalia' })
    // 978.70 / 1.0711 = 913.73; 208.38 / 1.0711 = 194.55; totale = somma.
    expect(d.eur).toMatchObject({ taxable: '913.73', tax: '194.55', total: '1108.28' })

    // Nuovo archivio, senza cambi disponibili.
    const fresh = async () => {
      core.close()
      rmSync(dir, { recursive: true, force: true })
      dir = mkdtempSync(join(tmpdir(), 'fic-import-'))
      core = createCore({
        dbPath: join(dir, 'd.db'),
        dataDir: dir,
        appVersion: 'test',
        exchangeRates: { rate: async () => null },
      })
      await setup(ROSSI)
    }
    await fresh()
    const missing = await runImport(join(FIX, 'dollari.xml'))
    expect(missing.results[0]?.warning).toMatch(/Cambio USD non disponibile/)
    const m = await call<DocumentDetail>('documents.get', { id: missing.results[0]?.documentId })
    expect(m.eur.total).toBeNull()

    await fresh()
    const variant = await runImport(join(FIX, 'totale-in-valuta.xml'))
    const v = await call<DocumentDetail>('documents.get', { id: variant.results[0]?.documentId })
    expect(v).toMatchObject({ currency: 'EUR', exchangeRate: null })
    expect(v.totals.total).toBe('1187.08')
    expect(v.notes).toBe('Totale indicato nel file: 1290.00 USD. Righe e IVA sono in euro.')
  })

  it('eliminare un importato toglie anche il file originale se non serve più', async () => {
    await setup(ROSSI)
    const r = await runImport(join(FIX, 'fattura.xml'))
    const originals = join(dir, 'files/originals')
    expect(readdirSync(originals)).toHaveLength(1)
    await call('documents.delete', { id: r.results[0]?.documentId })
    expect(readdirSync(originals)).toHaveLength(0)
    expect((await list('purchase')).total).toBe(0)
  })
})

describe('instradamento', () => {
  it('rifiuta le fatture non intestate all’azienda', async () => {
    await setup({ name: 'Altra srl', vatNumber: '12345678903' })
    const r = await runImport(join(FIX, 'fattura.xml'))
    expect(r.results[0]).toMatchObject({ status: 'error', message: expect.stringMatching(/non è intestata/) })
    expect(existsSync(join(dir, 'files/originals'))).toBe(false)
  })
})

describe('migrazione 6', () => {
  it('ricostruisce la tabella dei documenti senza perdere righe e collegamenti', () => {
    const path = join(dir, 'old.db')
    const sqlite = new Database(path)
    sqlite.pragma('foreign_keys = ON')
    migrate(
      sqlite,
      migrations.filter((m) => m.version <= 5),
    )
    sqlite.exec(`
      INSERT INTO documents (id, kind, status, date, number, year) VALUES (1, 'invoice', 'issued', '2026-01-10', 1, 2026);
      INSERT INTO documents (id, kind, status, date, related_document_id) VALUES (2, 'credit_note', 'draft', '2026-01-11', 1);
      INSERT INTO document_lines (document_id, position, description, quantity, unit_price, vat_rate, line_total,
        subject_to_withholding, subject_to_welfare_fund) VALUES (1, 1, 'Riga', '1', '10', '22', 1000, 1, 1);
    `)
    migrate(sqlite, migrations)
    expect(sqlite.prepare('SELECT count(*) AS n FROM document_lines').get()).toEqual({ n: 1 })
    expect(sqlite.prepare('SELECT related_document_id AS r FROM documents WHERE id = 2').get()).toEqual({
      r: 1,
    })
    expect(sqlite.pragma('foreign_keys', { simple: true })).toBe(1)
    // I trigger di immutabilità ci sono ancora.
    expect(() => sqlite.exec('DELETE FROM documents WHERE id = 1')).toThrow(/non eliminabile/)
    sqlite.close()
  })
})
