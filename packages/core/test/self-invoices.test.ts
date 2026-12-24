// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import {
  EMPTY_COMPANY,
  EMPTY_CONTACT,
  EMPTY_LINE,
  selfInvoiceDeadline,
  selfInvoiceSupplierIssue,
  selfInvoiceTypesFor,
  type DocumentDetail,
  type DocumentDraft,
  type DueSelfInvoice,
  type SdiDocumentState,
  type TodoOverview,
  type VatDueMonth,
  type XmlPreview,
} from '@fic/shared'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createCore, type Core } from '../src/core'
import { localDate } from '../src/dates'

const TODAY = localDate()
const YEAR = Number(TODAY.slice(0, 4)) - 1
let dir: string
let core: Core
const call = <T>(m: string, p?: unknown) => core.call(m, p) as Promise<T>

async function supplier(over: Record<string, unknown>) {
  return (
    await call<{ id: number }>('contacts.create', {
      ...EMPTY_CONTACT,
      isCustomer: false,
      isSupplier: true,
      address: 'Main Street 1',
      city: 'Somewhere',
      ...over,
    })
  ).id
}

const purchase = (contactId: number, over: Partial<DocumentDraft> = {}): DocumentDraft => ({
  kind: 'purchase',
  documentType: null,
  contactId,
  date: `${YEAR}-03-10`,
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
  externalNumber: 'INV-2024-17',
  lines: [
    { ...EMPTY_LINE, description: 'Licenza software', unitPrice: '100', vatRate: '0', vatNature: null },
  ],
  ...over,
})

async function setup(regime: 'RF01' | 'RF19' = 'RF01') {
  await call('company.save', {
    ...EMPTY_COMPANY,
    taxRegime: regime,
    name: 'Studio Esempio srl',
    vatNumber: '01234567897',
    address: 'Via Roma 1',
    postalCode: '20121',
    city: 'Milano',
    province: 'MI',
  })
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'fic-af-'))
  core = createCore({ dbPath: join(dir, 'd.db'), dataDir: dir, appVersion: 'test' })
})
afterEach(() => {
  core.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('regole', () => {
  it('fornitore e tipo, suggerimento, scadenza', () => {
    expect(selfInvoiceSupplierIssue('TD16', { country: 'DE', vatNumber: '1' })).toMatch(/italiano/)
    expect(selfInvoiceSupplierIssue('TD16', { country: 'IT', vatNumber: '' })).toMatch(/partita IVA/)
    expect(selfInvoiceSupplierIssue('TD17', { country: 'IT', vatNumber: '1' })).toMatch(/estero/)
    expect(selfInvoiceSupplierIssue('TD18', { country: 'US', vatNumber: '' })).toMatch(/UE/)
    expect(selfInvoiceSupplierIssue('TD18', { country: 'FR', vatNumber: '' })).toBeNull()
    expect(selfInvoiceTypesFor({ country: 'IT' }, ['N6.7', null])).toEqual(['TD16'])
    expect(selfInvoiceTypesFor({ country: 'IT' }, [null])).toEqual([])
    expect(selfInvoiceTypesFor({ country: 'DE' }, [])).toEqual(['TD17', 'TD18'])
    expect(selfInvoiceTypesFor({ country: 'US' }, [])).toEqual(['TD17', 'TD19'])
    expect(selfInvoiceDeadline('2026-03-10')).toBe('2026-04-15')
    expect(selfInvoiceDeadline('2026-12-31')).toBe('2027-01-15')
  })
})

describe('acquisti registrati a mano', () => {
  it('si registrano subito, senza numero; servono fornitore e numero della fattura; restano modificabili', async () => {
    await setup()
    const acme = await supplier({ name: 'Acme Inc.', country: 'US' })
    await expect(call('documents.create', purchase(acme, { externalNumber: '' }))).rejects.toMatchObject({
      issues: [expect.objectContaining({ path: 'externalNumber' })],
    })
    const p = await call<DocumentDetail>('documents.create', purchase(acme))
    expect(p).toMatchObject({
      status: 'issued',
      source: 'manual',
      number: null,
      displayNumber: 'INV-2024-17',
    })
    expect(p.totals.total).toBe('100.00')
    const edited = await call<DocumentDetail>('documents.update', {
      id: p.id,
      data: {
        ...purchase(acme),
        lines: [{ ...EMPTY_LINE, description: 'Licenza', unitPrice: '120', vatRate: '0' }],
      },
    })
    expect(edited.totals.total).toBe('120.00')
    expect(edited.selfInvoice).toMatchObject({
      types: ['TD17', 'TD19'],
      deadline: `${YEAR}-04-15`,
      status: 'overdue',
    })
    await call('documents.delete', { id: p.id })
  })
})

describe('autofatture', () => {
  it('da integrare, "non serve", creazione TD17, XML con le parti invertite, eliminazione bloccata', async () => {
    await setup()
    const acme = await supplier({ name: 'Acme Inc.', country: 'US' })
    const italian = await supplier({
      name: 'Edilizia Rossi srl',
      country: 'IT',
      vatNumber: '12345678903',
      postalCode: '10100',
      city: 'Torino',
      province: 'TO',
      address: 'Via Po 1',
    })
    const p = await call<DocumentDetail>('documents.create', purchase(acme))
    const rc = await call<DocumentDetail>(
      'documents.create',
      purchase(italian, {
        externalNumber: '55',
        lines: [
          { ...EMPTY_LINE, description: 'Subappalto', unitPrice: '1000', vatRate: '0', vatNature: 'N6.3' },
        ],
      }),
    )
    // Fornitore italiano senza reverse charge: nessuna autofattura.
    const plain = await call<DocumentDetail>(
      'documents.create',
      purchase(italian, {
        externalNumber: '56',
        lines: [{ ...EMPTY_LINE, description: 'Materiale', unitPrice: '10' }],
      }),
    )
    expect(plain.selfInvoice?.status).toBe('not_required')

    let due = await call<DueSelfInvoice[]>('selfInvoices.due')
    expect(due.map((d) => [d.purchaseId, d.types[0], d.status])).toEqual([
      [p.id, 'TD17', 'overdue'],
      [rc.id, 'TD16', 'overdue'],
    ])
    const todo = await call<TodoOverview>('todo.overview', { year: YEAR })
    expect(todo.items.filter((i) => i.kind === 'self_invoice_due')).toHaveLength(2)

    await call('documents.setSelfInvoiceNeeded', { id: rc.id, needed: false })
    due = await call<DueSelfInvoice[]>('selfInvoices.due')
    expect(due.map((d) => d.purchaseId)).toEqual([p.id])
    await call('documents.setSelfInvoiceNeeded', { id: rc.id, needed: true })
    expect((await call<DueSelfInvoice[]>('selfInvoices.due')).map((d) => d.purchaseId)).toEqual([p.id, rc.id])

    // Creazione: bozza AF con le righe dell'acquisto all'IVA 22%.
    const af = await call<DocumentDetail>('documents.derive', { id: p.id, kind: 'self_invoice' })
    expect(af).toMatchObject({
      kind: 'self_invoice',
      documentType: 'TD17',
      relatedDocumentId: p.id,
      status: 'draft',
    })
    expect(af.lines[0]).toMatchObject({ vatRate: '22', vatNature: null, description: 'Licenza software' })
    expect(af.totals).toMatchObject({ taxable: '100.00', tax: '22.00', total: '122.00' })
    expect((await call<DueSelfInvoice[]>('selfInvoices.due'))[0]?.status).toBe('draft')

    // TD16 con un fornitore estero non va.
    const wrong = await call<DocumentDetail>('documents.get', { id: af.id })
    const { id: _id, ...rest } = wrong
    void rest
    await call('documents.update', { id: af.id, data: { ...draftOf(wrong), documentType: 'TD16' } })
    expect((await call<DocumentDetail>('documents.get', { id: af.id })).issues).toContainEqual(
      expect.objectContaining({ code: 'self_invoice_supplier' }),
    )
    await call('documents.update', {
      id: af.id,
      data: { ...draftOf(wrong), documentType: 'TD17', date: `${YEAR}-03-20` },
    })

    const preview = await call<XmlPreview>('documents.xmlPreview', { id: af.id })
    expect(preview.errors).toEqual([])
    expect(preview.valid).toBe(true)
    const xml = preview.xml
    const cedente = xml.split('<CedentePrestatore>')[1]?.split('</CedentePrestatore>')[0] ?? ''
    const cessionario = xml.split('<CessionarioCommittente>')[1]?.split('</CessionarioCommittente>')[0] ?? ''
    expect(cedente).toContain('<Denominazione>Acme Inc.</Denominazione>')
    expect(cedente).toContain('<IdCodice>99999999999</IdCodice>')
    expect(cedente).toContain('<RegimeFiscale>RF18</RegimeFiscale>')
    expect(cedente).toContain('<CAP>00000</CAP>')
    expect(cessionario).toContain('<IdCodice>01234567897</IdCodice>')
    expect(cessionario).not.toContain('RegimeFiscale')
    expect(xml).toContain('<CodiceDestinatario>0000000</CodiceDestinatario>')
    expect(xml).toContain('<TipoDocumento>TD17</TipoDocumento>')
    expect(xml).toContain(`<Numero>AF 1/${YEAR}</Numero>`)
    expect(xml).toContain('<IdDocumento>INV-2024-17</IdDocumento>')
    expect(xml).not.toContain('DatiPagamento')

    const issued = await call<DocumentDetail>('documents.issue', { id: af.id })
    expect(issued.displayNumber).toBe(`AF 1/${YEAR}`)
    expect((await call<DocumentDetail>('documents.get', { id: p.id })).selfInvoice).toMatchObject({
      status: 'done',
      selfInvoiceNumber: `AF 1/${YEAR}`,
    })
    await expect(call('documents.delete', { id: p.id })).rejects.toThrow(/autofattura emessa/)
    // Si invia allo SdI come una fattura.
    const s = await call<SdiDocumentState>('sdi.prepare', { id: af.id })
    expect(s.submissions[0]?.status).toBe('awaiting_upload')
  })

  it('forfettario: IVA delle autofatture da versare con F24, per mese', async () => {
    await setup('RF19')
    const acme = await supplier({ name: 'Acme Inc.', country: 'US' })
    const p = await call<DocumentDetail>('documents.create', purchase(acme, { date: TODAY }))
    const af = await call<DocumentDetail>('documents.derive', { id: p.id, kind: 'self_invoice' })
    await call('documents.issue', { id: af.id })
    const months = await call<VatDueMonth[]>('selfInvoices.vatDue')
    expect(months).toHaveLength(6)
    const current = months.at(-1)
    expect(current).toMatchObject({ month: TODAY.slice(0, 7), tax: '22.00', count: 1 })
    expect(current?.dueDate.endsWith('-16')).toBe(true)
    expect(current?.taxCode).toBe(String(6000 + Number(TODAY.slice(5, 7))))
  })
})

function draftOf(d: DocumentDetail): DocumentDraft {
  return {
    kind: d.kind as DocumentDraft['kind'],
    documentType: d.documentType,
    contactId: d.contactId,
    date: d.date,
    dueDate: d.dueDate,
    reason: d.reason,
    notes: d.notes,
    currency: d.currency,
    exchangeRate: d.exchangeRate,
    exchangeRateDate: d.exchangeRateDate,
    exchangeRateSource: d.exchangeRateSource,
    welfareFund: d.welfareFund,
    withholding: d.withholding,
    stampDuty: d.stampDuty,
    relatedDocumentId: d.relatedDocumentId,
    externalNumber: d.externalNumber,
    lines: d.lines,
  }
}
