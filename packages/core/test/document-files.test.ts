// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import {
  EMPTY_COMPANY,
  EMPTY_CONTACT,
  EMPTY_LINE,
  type DocumentDetail,
  type DocumentDraft,
  type ActivityListResult,
  type DocumentListResult,
  type PdfPage,
  type XmlFile,
  type XmlPreview,
} from '@fic/shared'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createCore, type Core } from '../src/core'
import { localDate } from '../src/dates'
import { numberFormatOf } from '../src/imports/fatturapa-reader'
import { footerNotes } from '../src/pdf/document-html'

const YEAR = Number(localDate().slice(0, 4)) - 1
const day = (n: number) => `${YEAR}-02-${String(n).padStart(2, '0')}`

let dir: string
let core: Core
let customerId: number
const call = <T>(m: string, p?: unknown) => core.call(m, p) as Promise<T>

const draft = (over: Partial<DocumentDraft> = {}): DocumentDraft => ({
  kind: 'invoice',
  documentType: 'TD01',
  contactId: customerId,
  date: day(3),
  dueDate: day(28),
  reason: '',
  notes: 'Grazie per la fiducia.',
  currency: 'EUR',
  exchangeRate: null,
  exchangeRateDate: null,
  exchangeRateSource: null,
  welfareFund: null,
  withholding: null,
  stampDuty: false,
  relatedDocumentId: null,
  lines: [{ ...EMPTY_LINE, description: 'Consulenza', quantity: '2.5', unit: 'ore', unitPrice: '80' }],
  ...over,
})

const PNG_1PX =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'fic-files-'))
  core = createCore({ dbPath: join(dir, 'd.db'), dataDir: dir, appVersion: 'test' })
  await call('company.save', {
    ...EMPTY_COMPANY,
    name: 'Studio Esempio srl',
    vatNumber: '01234567897',
    address: 'Via Roma 1',
    postalCode: '20121',
    city: 'Milano',
    province: 'MI',
    iban: 'IT60X0542811101000000123456',
  })
  customerId = (
    await call<{ id: number }>('contacts.create', {
      ...EMPTY_CONTACT,
      name: 'Rossi Impianti srl',
      vatNumber: '09876543217',
      address: 'Corso Francia 200',
      postalCode: '10143',
      city: 'Torino',
      province: 'TO',
      recipientCode: 'M5UXCR1',
    })
  ).id
})

afterEach(() => {
  core.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('formato del numero', () => {
  it('"2026-001" vale per i documenti emessi da allora (XML, PDF, ricerca); quelli già emessi non cambiano', async () => {
    const first = await call<DocumentDetail>('documents.create', draft())
    await call('documents.issue', { id: first.id })
    expect(await call('company.numberFormat')).toBe('number_year')
    await call('company.setNumberFormat', { format: 'year_number' })

    const second = await call<DocumentDetail>('documents.create', draft({ date: day(5) }))
    const preview = await call<XmlPreview>('documents.xmlPreview', { id: second.id })
    expect(preview.xml).toContain(`<Numero>${YEAR}-002</Numero>`)
    const issued = await call<DocumentDetail>('documents.issue', { id: second.id })
    expect(issued.displayNumber).toBe(`${YEAR}-002`)
    const xml = await call<XmlFile>('documents.xml', { id: second.id })
    expect(xml.xml).toContain(`<Numero>${YEAR}-002</Numero>`)
    const pdf = await call<PdfPage>('documents.pdf', { id: second.id })
    expect(pdf.fileName).toBe(`Fattura ${YEAR}-002 - Rossi Impianti srl.pdf`)
    expect(pdf.html).toContain(`n. ${YEAR}-002`)

    // La fattura emessa prima resta com'era, anche nell'XML: è il numero inviato allo SdI.
    expect((await call<DocumentDetail>('documents.get', { id: first.id })).displayNumber).toBe(`1/${YEAR}`)
    expect((await call<XmlFile>('documents.xml', { id: first.id })).xml).toContain(
      `<Numero>1/${YEAR}</Numero>`,
    )

    // La ricerca trova un documento in entrambi i formati.
    const search = async (text: string) =>
      (await call<DocumentListResult>('documents.list', { kind: 'invoice', search: text })).items.map(
        (i) => i.id,
      )
    expect(await search(`${YEAR}-002`)).toEqual([second.id])
    expect(await search(`2/${YEAR}`)).toEqual([second.id])
    expect(await search(`${YEAR}-001`)).toEqual([first.id])

    // La nota di credito cita la fattura con il suo numero.
    const credit = await call<DocumentDetail>('documents.derive', { id: second.id, kind: 'credit_note' })
    expect(credit.reason).toContain(`Storno della fattura ${YEAR}-002`)
    expect(credit.related?.displayNumber).toBe(`${YEAR}-002`)

    // Tornare a "1/2026" vale di nuovo solo per i prossimi.
    await call('company.setNumberFormat', { format: 'number_year' })
    expect((await call<DocumentDetail>('documents.get', { id: second.id })).displayNumber).toBe(`${YEAR}-002`)
    const log = await call<ActivityListResult>('activity.list', { category: 'settings' })
    expect(log.items[0]).toMatchObject({
      action: 'settings.number_format',
      details: 'Prossimi documenti numerati come 1/2026',
    })
  })

  it('un documento importato si mostra nel formato del numero originale', () => {
    expect(numberFormatOf('2026-045')).toBe('year_number')
    expect(numberFormatOf('2026/45')).toBe('year_number')
    expect(numberFormatOf('45/2026')).toBe('number_year')
    expect(numberFormatOf('45')).toBe('number_year')
    expect(numberFormatOf('FT-45')).toBe('number_year')
  })
})

describe('XML dei documenti', () => {
  it("un carattere non ammesso compare fra i problemi della bozza e blocca l'emissione", async () => {
    const d = await call<DocumentDetail>('documents.create', {
      ...draft(),
      lines: [{ ...EMPTY_LINE, description: 'Servizio Ω', unitPrice: '10' }],
    })
    const detail = await call<DocumentDetail>('documents.get', { id: d.id })
    expect(detail.issues).toContainEqual(
      expect.objectContaining({ severity: 'error', code: 'xml', path: 'lines.0.description' }),
    )
    await expect(call('documents.issue', { id: d.id })).rejects.toMatchObject({
      issues: [expect.objectContaining({ path: 'lines.0.description' })],
    })
    const after = await call<DocumentDetail>('documents.get', { id: d.id })
    expect(after.status).toBe('draft')
    expect(after.number).toBeNull()
  })

  it("anteprima della bozza con il numero che riceverà, poi XML dell'emesso", async () => {
    const d = await call<DocumentDetail>('documents.create', draft())
    const preview = await call<XmlPreview>('documents.xmlPreview', { id: d.id })
    expect(preview.valid).toBe(true)
    expect(preview.errors).toEqual([])
    expect(preview.xml).toContain(`<Numero>1/${YEAR}</Numero>`)
    await expect(call('documents.xml', { id: d.id })).rejects.toThrow(/Emetti il documento/)

    await call('documents.issue', { id: d.id })
    const file = await call<{ fileName: string; xml: string }>('documents.xml', { id: d.id })
    expect(file.fileName).toBe(`IT01234567897_${d.id.toString(36).toUpperCase().padStart(5, '0')}.xml`)
    expect(file.xml).toContain(`<Numero>1/${YEAR}</Numero>`)
    expect(file.xml).toContain('<ImportoPagamento>244.00</ImportoPagamento>')
    expect(file.xml).toContain(`<DataScadenzaPagamento>${day(28)}</DataScadenzaPagamento>`)
  })

  it("l'XML di un emesso usa i dati congelati, anche se l'anagrafica cambia", async () => {
    const d = await call<DocumentDetail>('documents.create', draft())
    await call('documents.issue', { id: d.id })
    const contact = await call<Record<string, unknown>>('contacts.get', { id: customerId })
    await call('contacts.update', { id: customerId, data: { ...contact, name: 'Rossi Nuova Ragione srl' } })
    const { xml } = await call<{ xml: string }>('documents.xml', { id: d.id })
    expect(xml).toContain('<Denominazione>Rossi Impianti srl</Denominazione>')
  })

  it('preventivi e pro forma non hanno XML', async () => {
    const q = await call<DocumentDetail>('documents.create', draft({ kind: 'quote', documentType: null }))
    await expect(call('documents.xmlPreview', { id: q.id })).rejects.toThrow(/non sono documenti fiscali/)
  })
})

describe('PDF', () => {
  it('pagina autonoma con intestazione, righe, totali, pagamento e note', async () => {
    await call('company.setLogo', { dataUrl: PNG_1PX })
    const d = await call<DocumentDetail>('documents.create', draft())
    await call('documents.issue', { id: d.id })
    const page = await call<PdfPage>('documents.pdf', { id: d.id })
    expect(page.fileName).toBe(`Fattura 1-${YEAR} - Rossi Impianti srl.pdf`)
    const text = page.html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
    expect(text).toContain('Copia di cortesia')
    expect(text).toContain(`n. 1/${YEAR}`)
    expect(text).toContain('2,5 ore')
    expect(text).toContain('€ 200,00')
    expect(text).toContain('Totale documento € 244,00')
    expect(text).toContain('IBAN IT60 X054 2811 1010 0000 0123 456')
    expect(text).toContain('Grazie per la fiducia.')
    expect(page.html).toContain(`src="${PNG_1PX}"`)
    // Nessuna risorsa esterna: solo data URL.
    expect(page.html).not.toMatch(/(src|href)="https?:/)
    expect(page.html).not.toMatch(/url\((?!data:)/)
  })

  it('«Generato con Fatture in Casa» nel piè di pagina, finché non lo si toglie (anche dai già emessi)', async () => {
    const d = await call<DocumentDetail>('documents.create', draft())
    await call('documents.issue', { id: d.id })
    const meta = '<meta name="fic-pdf-footer" content="Generato con Fatture in Casa">'
    expect(await call('company.pdfCredit')).toBe(true)
    expect((await call<PdfPage>('documents.pdf', { id: d.id })).html).toContain(meta)
    expect(await call('company.setPdfCredit', { enabled: false })).toBe(false)
    expect((await call<PdfPage>('documents.pdf', { id: d.id })).html).not.toContain('fic-pdf-footer')
    expect(await call('company.pdfCredit')).toBe(false)
  })

  it('la bozza lo dice in cima', async () => {
    const d = await call<DocumentDetail>('documents.create', draft())
    const page = await call<PdfPage>('documents.pdf', { id: d.id })
    expect(page.html).toContain('Bozza: documento non ancora emesso')
    expect(page.fileName).toBe('Fattura bozza - Rossi Impianti srl.pdf')
  })

  it('note automatiche: forfettario, ritenuta, bollo, nature', async () => {
    const detail = {
      withholding: { rate: '20', reason: 'A' },
      stampDuty: true,
      totals: {
        withholdingAmount: '40.00',
        vatSummary: [
          { rate: '0.00', nature: 'N2.2', taxable: '100.00', tax: '0.00', legalReference: null },
          { rate: '0.00', nature: 'N4', taxable: '50.00', tax: '0.00', legalReference: null },
        ],
      },
    } as unknown as DocumentDetail
    const notes = footerNotes(detail, { ...EMPTY_COMPANY, taxRegime: 'RF19' })
    expect(notes[0]).toMatch(/^Operazione effettuata ai sensi dell'art\. 1, commi da 54 a 89/)
    expect(notes).toContain(
      "Ritenuta d'acconto del 20% da versare a cura del committente in qualità di sostituto d'imposta.",
    )
    expect(notes).toContain(
      "Imposta di bollo assolta in modo virtuale ai sensi dell'art. 6 del DM 17 giugno 2014.",
    )
    expect(notes).toContain('N2.2: Non soggette, altri casi.')
    expect(notes).toContain('N4: Esenti.')
  })
})

describe('logo', () => {
  it('si salva, si legge e si toglie; rifiuta formati e pesi non ammessi', async () => {
    expect(await call('company.logo')).toBeNull()
    await call('company.setLogo', { dataUrl: PNG_1PX })
    expect(await call('company.logo')).toBe(PNG_1PX)
    await expect(call('company.setLogo', { dataUrl: 'data:text/html;base64,PGgxPg==' })).rejects.toThrow(
      /PNG, JPEG o SVG/,
    )
    const big = `data:image/png;base64,${'A'.repeat(800 * 1024)}`
    await expect(call('company.setLogo', { dataUrl: big })).rejects.toThrow(/512 KB/)
    await call('company.setLogo', { dataUrl: null })
    expect(await call('company.logo')).toBeNull()
  })
})
