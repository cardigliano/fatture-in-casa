// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import {
  calcInputOf,
  calculate,
  contactDisplayName,
  dec,
  displayNumber,
  eurEquivalents,
  issueChecks,
  KINDS,
  paymentStatus,
  selfInvoiceTypesFor,
  type CompanySnapshot,
  type ContactSnapshot,
  type DocumentDetail,
  type DocumentDraft,
  type DocumentKind,
  type DocumentListQuery,
  type DocumentListItem,
  type DocumentListResult,
  type HealthData,
  type NumberFormat,
  type SequenceRow,
} from '@fic/shared'
import { and, asc, desc, eq, inArray, isNotNull, max, sql, type SQL } from 'drizzle-orm'
import { getCompany, getNumberFormat } from './company'
import { buildFatturaPA, downloadProgressivo, type FatturaPAInput } from './einvoice/fatturapa'
import { validateFatturaPA } from './einvoice/xsd'
import { releaseOriginal } from './imports/invoices'
import { creditedSql, dueSql, paidSql, paymentFilter, paymentInfo, residualSql } from './payments'
import { purchaseSelfInvoice } from './self-invoices'
import { documentSubject } from './activity'
import { localDate } from './dates'
import type { AppDatabase } from './db/connection'
import { contacts, documentLines, documents, documentSequences, posAttempts } from './db/schema'
import { BadRequestError, NotFoundError, now, ValidationError } from './errors'

type DocRow = typeof documents.$inferSelect
type LineRow = typeof documentLines.$inferSelect

// --- Importi: centesimi interi nel database, stringhe con due decimali fuori ---

const toCents = (amount: string) => dec(amount).times(100).toNumber()
const fromCents = (n: number) => dec(n).dividedBy(100).toFixed(2)
const fromCentsOrNull = (n: number | null) => (n === null ? null : fromCents(n))

// --- Dati di contorno ---

function companySnapshot(database: AppDatabase): CompanySnapshot {
  const c = getCompany(database)
  if (!c) throw new BadRequestError("Prima inserisci i dati dell'azienda.")
  const { featureOverrides: _f, updatedAt: _u, ...snapshot } = c
  return snapshot
}

function contactSnapshot({ db }: AppDatabase, id: number | null): ContactSnapshot | null {
  if (id === null) return null
  const r = db.select().from(contacts).where(eq(contacts.id, id)).get()
  if (!r) return null
  const { displayName: _d, createdAt: _c, updatedAt: _u, deletedAt: _x, ...rest } = r
  return { ...rest, type: rest.type as ContactSnapshot['type'] }
}

function readLines({ db }: AppDatabase, documentId: number): LineRow[] {
  return db
    .select()
    .from(documentLines)
    .where(eq(documentLines.documentId, documentId))
    .orderBy(asc(documentLines.position))
    .all()
}

/** Dati per il Sistema TS di una fattura sanitaria; null per gli altri documenti. */
export function healthOf(r: DocRow): HealthData | null {
  if (!r.healthExpense) return null
  return {
    expenseType: (r.tsExpenseType ?? 'AA') as HealthData['expenseType'],
    traceable: r.tsTraceable ?? true,
    opposition: r.tsOpposition,
    paymentDate: r.tsPaymentDate,
  }
}

/** Colonne dei dati TS. */
export function healthColumns(h: HealthData | null | undefined) {
  return {
    healthExpense: Boolean(h),
    tsExpenseType: h?.expenseType ?? null,
    tsTraceable: h ? h.traceable : null,
    tsOpposition: h?.opposition ?? false,
    tsPaymentDate: h?.paymentDate ?? null,
  }
}

function toDraft(r: DocRow, lines: LineRow[]): DocumentDraft & { kind: DocumentKind } {
  return {
    kind: r.kind as DocumentDraft['kind'],
    documentType: r.documentType as DocumentDraft['documentType'],
    contactId: r.contactId,
    date: r.date,
    dueDate: r.dueDate,
    reason: r.reason,
    notes: r.notes,
    currency: r.currency,
    exchangeRate: r.exchangeRate,
    exchangeRateDate: r.exchangeRateDate,
    exchangeRateSource: r.exchangeRateSource as DocumentDraft['exchangeRateSource'],
    welfareFund: r.welfareType
      ? {
          type: r.welfareType as NonNullable<DocumentDraft['welfareFund']>['type'],
          rate: r.welfareRate ?? '0',
          subjectToWithholding: Boolean(r.welfareSubjectToWithholding),
        }
      : null,
    withholding: r.withholdingRate
      ? {
          rate: r.withholdingRate,
          reason: (r.withholdingReason ?? 'A') as NonNullable<DocumentDraft['withholding']>['reason'],
        }
      : null,
    stampDuty: r.stampDuty,
    relatedDocumentId: r.relatedDocumentId,
    externalNumber: r.kind === 'purchase' ? r.externalNumber : null,
    health: healthOf(r),
    lines: lines.map((l) => ({
      description: l.description,
      quantity: l.quantity,
      unit: l.unit,
      unitPrice: l.unitPrice,
      vatRate: l.vatRate,
      vatNature: l.vatNature as DocumentDraft['lines'][number]['vatNature'],
      subjectToWithholding: l.subjectToWithholding,
      subjectToWelfareFund: l.subjectToWelfareFund,
    })),
  }
}

/** Totali da salvare: importi nella valuta del documento ed equivalenti in euro (SPECS §9). */
function totalsColumns(draft: DocumentDraft, company: CompanySnapshot, contact: ContactSnapshot | null) {
  const r = calculate(calcInputOf(draft, company, contact))
  const eur = eurEquivalents(r, draft.currency, draft.exchangeRate)
  const c = (v: string | undefined) => (v === undefined ? null : toCents(v))
  return {
    columns: {
      taxable: toCents(r.taxable),
      tax: toCents(r.tax),
      total: toCents(r.total),
      netAmount: toCents(r.net),
      welfareAmount: r.welfareFund ? toCents(r.welfareFund.amount) : null,
      withholdingAmount: r.withholding ? toCents(r.withholding.amount) : null,
      taxableEur: c(eur?.taxable),
      taxEur: c(eur?.tax),
      totalEur: c(eur?.total),
      withholdingEur: c(eur?.withholding),
      netEur: c(eur?.net),
      vatSummary: JSON.stringify(r.vatSummary),
    },
    lineTotals: r.lines.map((l) => toCents(l.total)),
  }
}

function draftColumns(d: DocumentDraft) {
  return {
    kind: d.kind,
    documentType: KINDS[d.kind].fiscal ? d.documentType : null,
    contactId: d.contactId,
    date: d.date,
    dueDate: d.dueDate,
    reason: d.reason.trim(),
    notes: d.notes.trim(),
    stampDuty: d.stampDuty,
    relatedDocumentId: d.relatedDocumentId,
    currency: d.currency,
    exchangeRate: d.currency === 'EUR' ? null : d.exchangeRate,
    exchangeRateDate: d.currency === 'EUR' ? null : d.exchangeRateDate,
    exchangeRateSource: d.currency === 'EUR' ? null : d.exchangeRateSource,
    welfareType: d.welfareFund?.type ?? null,
    welfareRate: d.welfareFund?.rate ?? null,
    welfareSubjectToWithholding: d.welfareFund ? d.welfareFund.subjectToWithholding : null,
    withholdingRate: d.withholding?.rate ?? null,
    withholdingReason: d.withholding?.reason ?? null,
    ...healthColumns(d.kind === 'invoice' || d.kind === 'credit_note' ? d.health : null),
    ...(d.kind === 'purchase' ? { externalNumber: d.externalNumber?.trim() || null } : {}),
  }
}

function writeLines(
  { db }: AppDatabase,
  documentId: number,
  draft: DocumentDraft,
  lineTotals: number[],
): void {
  db.delete(documentLines).where(eq(documentLines.documentId, documentId)).run()
  draft.lines.forEach((l, i) =>
    db
      .insert(documentLines)
      .values({
        documentId,
        position: i + 1,
        description: l.description.trim(),
        quantity: l.quantity.trim(),
        unit: l.unit.trim(),
        unitPrice: l.unitPrice.trim(),
        vatRate: l.vatRate.trim(),
        vatNature: Number(l.vatRate) === 0 ? l.vatNature : null,
        lineTotal: lineTotals[i] ?? 0,
        subjectToWithholding: l.subjectToWithholding,
        subjectToWelfareFund: l.subjectToWelfareFund,
      })
      .run(),
  )
}

function requireRow({ db }: AppDatabase, id: number): DocRow {
  const r = db.select().from(documents).where(eq(documents.id, id)).get()
  if (!r) throw new NotFoundError('Documento non trovato.')
  return r
}

/** Documento con i dati di contorno: congelati se emesso, attuali se bozza. */
export interface LoadedDocument {
  row: DocRow
  lines: LineRow[]
  draft: DocumentDraft & { kind: DocumentKind }
  company: CompanySnapshot
  contact: ContactSnapshot | null
  related: { number: string; date: string } | null
}

export function loadDocument(database: AppDatabase, id: number): LoadedDocument {
  const row = requireRow(database, id)
  const lines = readLines(database, id)
  const issued = row.status === 'issued'
  const company =
    issued && row.companySnapshot
      ? (JSON.parse(row.companySnapshot) as CompanySnapshot)
      : companySnapshot(database)
  const contact =
    issued && row.contactSnapshot
      ? (JSON.parse(row.contactSnapshot) as ContactSnapshot)
      : contactSnapshot(database, row.contactId)
  const rel = row.relatedDocumentId ? requireRow(database, row.relatedDocumentId) : null
  const relNumber = rel
    ? (displayNumber(rel.kind as DocumentKind, rel.number, rel.year, rel.numberFormat) ?? rel.externalNumber)
    : null
  return {
    row,
    lines,
    draft: toDraft(row, lines),
    company,
    contact,
    related: rel && relNumber ? { number: relNumber, date: rel.date } : null,
  }
}

/** Dati per il generatore FatturaPA. Il cliente deve esserci: lo garantiscono i controlli di emissione. */
export function fatturaInput(doc: LoadedDocument, number: string): FatturaPAInput {
  if (!doc.contact) throw new BadRequestError('Scegli il cliente.')
  return {
    draft: doc.draft,
    number,
    company: doc.company,
    contact: doc.contact,
    related: doc.related,
    progressivo: downloadProgressivo(doc.row.id),
  }
}

/** Controlli sui riferimenti di una bozza: cliente esistente, documento collegato coerente. */
function checkReferences(database: AppDatabase, draft: DocumentDraft, previous: DocRow | null): void {
  if (draft.contactId !== null) {
    const c = database.db.select().from(contacts).where(eq(contacts.id, draft.contactId)).get()
    if (!c) throw new ValidationError([{ path: 'contactId', message: 'Cliente non trovato.' }])
    if (c.deletedAt && previous?.contactId !== draft.contactId)
      throw new ValidationError([{ path: 'contactId', message: "L'anagrafica scelta è stata eliminata." }])
  }
  if (draft.relatedDocumentId !== null) {
    const rel = database.db.select().from(documents).where(eq(documents.id, draft.relatedDocumentId)).get()
    if (draft.kind === 'self_invoice') {
      // L'autofattura integra un acquisto dello stesso fornitore (SPECS §17).
      if (!rel || rel.kind !== 'purchase')
        throw new ValidationError([
          { path: 'relatedDocumentId', message: "L'autofattura si collega a un acquisto." },
        ])
      if (rel.contactId !== draft.contactId)
        throw new ValidationError([
          { path: 'contactId', message: "Il fornitore dell'autofattura deve essere quello dell'acquisto." },
        ])
    } else if (!rel || draft.kind !== 'credit_note' || rel.kind !== 'invoice' || rel.status !== 'issued')
      throw new ValidationError([
        { path: 'relatedDocumentId', message: 'Una nota di credito si collega solo a una fattura emessa.' },
      ])
  }
}

// --- Lettura ---

export function getDocument(database: AppDatabase, id: number): DocumentDetail {
  const { row: r, lines, draft, company, contact } = loadDocument(database, id)
  const issued = r.status === 'issued'

  // Bozze: totali e problemi ricalcolati con i dati attuali. Emessi: valori salvati, mai ricalcolati.
  const { result, issues } = issueChecks({ draft, company, contact, today: localDate() })
  const related = r.relatedDocumentId ? requireRow(database, r.relatedDocumentId) : null
  const derived = database.db
    .select({
      id: documents.id,
      kind: documents.kind,
      number: documents.number,
      year: documents.year,
      status: documents.status,
      externalNumber: documents.externalNumber,
      numberFormat: documents.numberFormat,
    })
    .from(documents)
    .where(eq(documents.relatedDocumentId, id))
    .orderBy(asc(documents.id))
    .all()

  return {
    ...draft,
    id: r.id,
    status: r.status,
    number: r.number,
    year: r.year,
    displayNumber: displayNumber(draft.kind, r.number, r.year, r.numberFormat) ?? r.externalNumber,
    source: r.source as DocumentDetail['source'],
    externalNumber: r.externalNumber,
    originalFileName: r.originalFileName,
    sdiStatus: r.sdiStatus as DocumentDetail['sdiStatus'],
    selfInvoice: r.kind === 'purchase' ? purchaseSelfInvoice(database, r) : null,
    payment: paymentInfo(database, r.id),
    issuedAt: r.issuedAt,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    contact: contact as Record<string, unknown> | null,
    contactName: contact ? contactDisplayName(contact) : null,
    related: related
      ? {
          id: related.id,
          kind: related.kind as DocumentKind,
          displayNumber:
            displayNumber(related.kind as DocumentKind, related.number, related.year, related.numberFormat) ??
            related.externalNumber,
          date: related.date,
        }
      : null,
    derived: derived.map((d) => ({
      id: d.id,
      kind: d.kind as DocumentKind,
      displayNumber:
        displayNumber(d.kind as DocumentKind, d.number, d.year, d.numberFormat) ?? d.externalNumber,
      status: d.status,
    })),
    lineTotals: issued ? lines.map((l) => fromCents(l.lineTotal)) : result.lines.map((l) => l.total),
    totals: issued
      ? {
          taxable: fromCents(r.taxable),
          tax: fromCents(r.tax),
          total: fromCents(r.total),
          net: fromCents(r.netAmount),
          welfareAmount: fromCentsOrNull(r.welfareAmount),
          withholdingAmount: fromCentsOrNull(r.withholdingAmount),
          withholdingType: r.withholdingType ?? result.withholding?.type ?? null,
          vatSummary: JSON.parse(r.vatSummary) as DocumentDetail['totals']['vatSummary'],
          stampDutySuggested: false,
        }
      : {
          taxable: result.taxable,
          tax: result.tax,
          total: result.total,
          net: result.net,
          welfareAmount: result.welfareFund?.amount ?? null,
          withholdingAmount: result.withholding?.amount ?? null,
          withholdingType: result.withholding?.type ?? null,
          vatSummary: result.vatSummary,
          stampDutySuggested: result.stampDuty.suggested,
        },
    eur: {
      taxable: fromCentsOrNull(r.taxableEur),
      tax: fromCentsOrNull(r.taxEur),
      total: fromCentsOrNull(r.totalEur),
      net: fromCentsOrNull(r.netEur),
    },
    issues: issued ? [] : issues,
  }
}

/** Nome del cliente: dai dati congelati se emesso, dall'anagrafica attuale se bozza. */
const contactNameSql = sql<string | null>`CASE WHEN ${documents.contactSnapshot} IS NOT NULL THEN
  COALESCE(NULLIF(json_extract(${documents.contactSnapshot}, '$.name'), ''),
           trim(json_extract(${documents.contactSnapshot}, '$.firstName') || ' ' || json_extract(${documents.contactSnapshot}, '$.lastName')))
  ELSE ${contacts.displayName} END`

/** Filtri dell'elenco documenti, condivisi da elenco e selezione di tutti i risultati. */
function listWhere(q: Required<DocumentListQuery>): SQL | undefined {
  const conditions: (SQL | undefined)[] = [eq(documents.kind, q.kind)]
  if (q.status !== 'all') conditions.push(eq(documents.status, q.status))
  if (q.year !== null) conditions.push(sql`substr(${documents.date}, 1, 4) = ${String(q.year)}`)
  if (q.contactId !== null) conditions.push(eq(documents.contactId, q.contactId))
  if (q.sdi === 'to_send')
    conditions.push(
      sql`(${documents.status} = 'issued' AND ${documents.source} = 'manual' AND (${documents.sdiStatus} IS NULL OR ${documents.sdiStatus} IN ('failed', 'discarded', 'awaiting_upload')))`,
    )
  else if (q.sdi !== 'all') conditions.push(eq(documents.sdiStatus, q.sdi))
  if (q.payment !== 'all') conditions.push(paymentFilter(q.payment))
  const s = q.search.trim()
  if (s) {
    const pattern = `%${s.replace(/[\\%_]/g, (c) => `\\${c}`)}%`
    conditions.push(
      // Il numero si cerca in entrambi i formati ("1/2026" e "2026-001"), qualunque sia quello del documento.
      sql`(${contactNameSql} LIKE ${pattern} ESCAPE '\\' OR (${documents.number} || '/' || ${documents.year}) LIKE ${pattern} ESCAPE '\\' OR printf('%d-%03d', ${documents.year}, ${documents.number}) LIKE ${pattern} ESCAPE '\\' OR ${documents.externalNumber} LIKE ${pattern} ESCAPE '\\')`,
    )
  }
  return and(...conditions)
}

/** Tutti gli id che corrispondono ai filtri, su tutte le pagine ("seleziona tutte"); al massimo limit. */
export function listDocumentIds(
  database: AppDatabase,
  q: Required<DocumentListQuery>,
  limit = 5000,
): { ids: number[]; truncated: boolean } {
  const rows = database.db
    .select({ id: documents.id })
    .from(documents)
    .leftJoin(contacts, eq(contacts.id, documents.contactId))
    .where(listWhere(q))
    .orderBy(desc(documents.date), desc(documents.id))
    .limit(limit + 1)
    .all()
  return { ids: rows.slice(0, limit).map((r) => r.id), truncated: rows.length > limit }
}

export function listDocuments(database: AppDatabase, q: Required<DocumentListQuery>): DocumentListResult {
  const { db } = database
  const where = listWhere(q)
  const dir = q.dir === 'asc' ? asc : desc
  const isDraft = sql`(${documents.status} = 'draft')`
  // Predefinito: bozze in cima, poi le più recenti; l'id risolve i pari merito (SPECS §7.5).
  const order: SQL[] = {
    default: [desc(isDraft), desc(documents.date), desc(documents.id)],
    number: [desc(isDraft), dir(documents.year), dir(documents.number), dir(documents.id)],
    date: [dir(documents.date), dir(documents.id)],
    contact: [dir(sql`${contactNameSql} COLLATE NOCASE`), desc(documents.id)],
    status: [dir(documents.status), desc(documents.id)],
    total: [dir(sql`COALESCE(${documents.totalEur}, ${documents.total})`), desc(documents.id)],
  }[q.sort]

  const rows = db
    .select({
      id: documents.id,
      kind: documents.kind,
      status: documents.status,
      documentType: documents.documentType,
      number: documents.number,
      year: documents.year,
      date: documents.date,
      dueDate: documents.dueDate,
      contactId: documents.contactId,
      contactName: contactNameSql,
      currency: documents.currency,
      total: documents.total,
      totalEur: documents.totalEur,
      source: documents.source,
      externalNumber: documents.externalNumber,
      numberFormat: documents.numberFormat,
      sdiStatus: documents.sdiStatus,
      health: documents.healthExpense,
      tsStatus: documents.tsStatus,
      paid: sql<number>`${paidSql('documents')}`,
      credited: sql<number>`${creditedSql('documents')}`,
      residual: sql<number>`${residualSql('documents')}`,
      due: sql<string>`${dueSql('documents')}`,
    })
    .from(documents)
    .leftJoin(contacts, eq(contacts.id, documents.contactId))
    .where(where)
    .orderBy(...order)
    .limit(q.pageSize)
    .offset((q.page - 1) * q.pageSize)
    .all()
  const total =
    db
      .select({ n: sql<number>`count(*)` })
      .from(documents)
      .leftJoin(contacts, eq(contacts.id, documents.contactId))
      .where(where)
      .get()?.n ?? 0
  const years = db
    .selectDistinct({ y: sql<string>`substr(${documents.date}, 1, 4)` })
    .from(documents)
    .where(eq(documents.kind, q.kind))
    .all()
    .map((r) => Number(r.y))
    .sort((a, b) => b - a)

  return {
    total,
    years,
    items: rows.map((r) => ({
      id: r.id,
      kind: r.kind as DocumentKind,
      status: r.status,
      documentType: r.documentType,
      displayNumber:
        displayNumber(r.kind as DocumentKind, r.number, r.year, r.numberFormat) ?? r.externalNumber,
      source: r.source as DocumentListItem['source'],
      sdiStatus: r.sdiStatus as DocumentListItem['sdiStatus'],
      health: r.health,
      tsStatus: r.tsStatus as DocumentListItem['tsStatus'],
      payment:
        r.kind === 'invoice' && r.status === 'issued'
          ? {
              status: paymentStatus({ ...r, today: localDate() }),
              residual: fromCents(Math.max(r.residual, 0)),
            }
          : null,
      date: r.date,
      dueDate: r.dueDate,
      contactId: r.contactId,
      contactName: r.contactName,
      currency: r.currency,
      total: fromCents(r.total),
      totalEur: fromCentsOrNull(r.totalEur),
    })),
  }
}

// --- Bozze ---

/** Un acquisto registrato a mano deve essere completo: si registra subito, senza bozza (SPECS §17). */
function checkPurchase(database: AppDatabase, draft: DocumentDraft): void {
  if (draft.kind !== 'purchase') return
  const company = companySnapshot(database)
  const contact = contactSnapshot(database, draft.contactId)
  const errors = issueChecks({ draft, company, contact, today: localDate() }).issues.filter(
    (i) => i.severity === 'error',
  )
  if (errors.length) throw new ValidationError(errors.map(({ path, message }) => ({ path, message })))
}

export function createDocument(database: AppDatabase, draft: DocumentDraft): DocumentDetail {
  checkReferences(database, draft, null)
  checkPurchase(database, draft)
  const company = companySnapshot(database)
  const contact = contactSnapshot(database, draft.contactId)
  const { columns, lineTotals } = totalsColumns(draft, company, contact)
  const ts = now()
  const purchase = draft.kind === 'purchase'
  const id = database.sqlite
    .transaction(() => {
      const row = database.db
        .insert(documents)
        .values({
          ...draftColumns(draft),
          ...columns,
          status: purchase ? 'issued' : 'draft',
          source: 'manual',
          issuedAt: purchase ? ts : null,
          createdAt: ts,
          updatedAt: ts,
        })
        .returning({ id: documents.id })
        .get()
      writeLines(database, row.id, draft, lineTotals)
      return row.id
    })
    .immediate()
  return getDocument(database, id)
}

export function updateDocument(database: AppDatabase, id: number, draft: DocumentDraft): DocumentDetail {
  const previous = requireRow(database, id)
  // Gli acquisti registrati a mano restano modificabili; quelli importati o ricevuti no (SPECS §17).
  const manualPurchase = previous.kind === 'purchase' && previous.source === 'manual'
  if (previous.status !== 'draft' && !manualPurchase)
    throw new BadRequestError(
      previous.kind === 'purchase'
        ? 'Un acquisto importato o ricevuto dallo SdI non si modifica.'
        : 'Un documento emesso non si può modificare.',
    )
  if (previous.kind !== draft.kind) throw new BadRequestError('Il tipo di documento non si può cambiare.')
  checkReferences(database, draft, previous)
  checkPurchase(database, draft)
  const company = companySnapshot(database)
  const contact = contactSnapshot(database, draft.contactId)
  const { columns, lineTotals } = totalsColumns(draft, company, contact)
  database.sqlite
    .transaction(() => {
      database.db
        .update(documents)
        .set({ ...draftColumns(draft), ...columns, updatedAt: now() })
        .where(
          and(
            eq(documents.id, id),
            manualPurchase ? eq(documents.kind, 'purchase') : eq(documents.status, 'draft'),
          ),
        )
        .run()
      writeLines(database, id, draft, lineTotals)
    })
    .immediate()
  return getDocument(database, id)
}

/** Bozze e documenti importati (per esempio importati per sbaglio) si eliminano; gli emessi in app no. */
export function deleteDocument(database: AppDatabase, id: number, dataDir: string | null = null): null {
  const r = requireRow(database, id)
  if (r.status !== 'draft' && r.source === 'manual' && r.kind !== 'purchase')
    throw new BadRequestError(
      'Un documento emesso non si può eliminare: va stornato con una nota di credito.',
    )
  const posAttempt = database.db
    .select({ id: posAttempts.id })
    .from(posAttempts)
    .where(
      and(
        eq(posAttempts.documentId, id),
        inArray(posAttempts.status, ['starting', 'pending', 'cancelling', 'to_reconcile']),
      ),
    )
    .get()
  if (posAttempt)
    throw new BadRequestError('La fattura ha un pagamento POS in corso o da sistemare: non si può eliminare.')
  if (r.kind === 'purchase') {
    const integrated = database.db
      .select({ id: documents.id })
      .from(documents)
      .where(
        and(
          eq(documents.relatedDocumentId, id),
          eq(documents.kind, 'self_invoice'),
          eq(documents.status, 'issued'),
        ),
      )
      .get()
    if (integrated) throw new BadRequestError("L'acquisto ha un'autofattura emessa: non si può eliminare.")
  }
  database.sqlite
    .transaction(() => {
      // Le note di credito che lo stornano restano, senza il collegamento.
      database.db
        .update(documents)
        .set({ relatedDocumentId: null })
        .where(eq(documents.relatedDocumentId, id))
        .run()
      database.db.delete(documents).where(eq(documents.id, id)).run()
    })
    .immediate()
  if (dataDir) releaseOriginal(database, dataDir, r.originalFile)
  return null
}

export interface BulkDeleteResult {
  deleted: { id: number; subject: string; draft: boolean }[]
  skipped: { id: number; subject: string; reason: string }[]
}

/**
 * Elimina più documenti insieme (azione di gruppo dell'elenco), con le stesse regole di deleteDocument: quelli
 * che non si possono eliminare si saltano, con il motivo. Ognuno si elimina per conto suo.
 */
export function deleteDocuments(
  database: AppDatabase,
  ids: number[],
  dataDir: string | null = null,
): BulkDeleteResult {
  const result: BulkDeleteResult = { deleted: [], skipped: [] }
  for (const id of [...new Set(ids)]) {
    const row = database.db
      .select({ status: documents.status })
      .from(documents)
      .where(eq(documents.id, id))
      .get()
    if (!row) continue
    const subject = documentSubject(database, id)
    try {
      deleteDocument(database, id, dataDir)
      result.deleted.push({ id, subject, draft: row.status === 'draft' })
    } catch (err) {
      if (!(err instanceof BadRequestError)) throw err
      result.skipped.push({ id, subject, reason: err.message })
    }
  }
  return result
}

// --- Emissione (SPECS §7.4, §12) ---

const yearOf = (date: string) => Number(date.slice(0, 4))

export async function issueDocument(
  database: AppDatabase,
  id: number,
  today = localDate(),
): Promise<DocumentDetail> {
  const { db, sqlite } = database
  const errorsOf = (doc: LoadedDocument) =>
    issueChecks({ draft: doc.draft, company: doc.company, contact: doc.contact, today }).issues.filter(
      (i) => i.severity === 'error',
    )
  const fail = (issues: { path: string; message: string }[]) => {
    throw new ValidationError(issues.map((e) => ({ path: e.path, message: e.message })))
  }

  // 1. Fuori dalla transazione (la validazione XSD è asincrona): controlli, XML e schema, con il numero
  //    che il documento riceverà salvo emissioni concorrenti. Il numero non cambia la validità dell'XML.
  const pre = loadDocument(database, id)
  if (pre.row.status !== 'draft') throw new BadRequestError('Il documento è già stato emesso.')
  const fiscal = KINDS[pre.draft.kind].fiscal
  // La fattura sanitaria è cartacea: niente XML né schema, i controlli propri sono in issueChecks.
  const paper = Boolean(pre.draft.health)
  let checked: { number: string; xml: string } | null = null
  // Il formato si legge una volta: lo stesso per l'XML controllato e per il documento emesso.
  const format = getNumberFormat(database)
  if (fiscal) {
    const errors = errorsOf(pre)
    if (errors.length) fail(errors)
  }
  if (fiscal && !paper) {
    const number = nextNumber(database, id, format).displayNumber
    const built = buildFatturaPA(fatturaInput(pre, number))
    if (built.issues.length) fail(built.issues)
    const schema = await validateFatturaPA(built.xml)
    if (!schema.valid) fail(schema.errors)
    checked = { number, xml: built.xml }
  }

  // 2. BEGIN IMMEDIATE: un solo scrittore alla volta. Numerazione senza buchi e senza doppioni,
  //    anche con più processi sullo stesso file.
  sqlite
    .transaction(() => {
      const doc = loadDocument(database, id)
      const r = doc.row
      if (r.status !== 'draft') throw new BadRequestError('Il documento è già stato emesso.')
      const { draft, company, contact } = doc
      const errors = errorsOf(doc)
      if (errors.length) fail(errors)
      // Se nel frattempo bozza, azienda o cliente sono cambiati, l'XML validato non vale più.
      if (checked && buildFatturaPA(fatturaInput(doc, checked.number)).xml !== checked.xml)
        throw new BadRequestError('Il documento è cambiato mentre veniva controllato: riprova.')

      const kind = r.kind as DocumentKind
      const year = yearOf(r.date)
      const seq =
        db
          .select()
          .from(documentSequences)
          .where(and(eq(documentSequences.kind, kind), eq(documentSequences.year, year)))
          .get() ??
        db.insert(documentSequences).values({ kind, year, lastNumber: 0, lastDate: null }).returning().get()

      // Documenti fiscali in ordine cronologico nell'anno.
      if (KINDS[kind].fiscal && seq.lastDate && r.date < seq.lastDate) {
        const [y, m, d] = seq.lastDate.split('-')
        fail([
          {
            path: 'date',
            message: `La data non può precedere l'ultimo documento emesso quest'anno (${d}/${m}/${y}): la numerazione segue l'ordine delle date.`,
          },
        ])
      }

      const number = seq.lastNumber + 1
      const lastDate = !seq.lastDate || r.date > seq.lastDate ? r.date : seq.lastDate
      db.update(documentSequences)
        .set({ lastNumber: number, lastDate })
        .where(and(eq(documentSequences.kind, kind), eq(documentSequences.year, year)))
        .run()

      const { columns, lineTotals } = totalsColumns(draft, company, contact)
      writeLines(database, id, draft, lineTotals)
      db.update(documents)
        .set({
          ...columns,
          status: 'issued',
          year,
          number,
          numberFormat: format,
          issuedAt: now(),
          updatedAt: now(),
          companySnapshot: JSON.stringify(company),
          contactSnapshot: contact ? JSON.stringify(contact) : null,
        })
        .where(eq(documents.id, id))
        .run()
    })
    .immediate()
  return getDocument(database, id)
}

/**
 * Correzione di una fattura scartata dallo SdI (SPECS §7.4): si modifica mantenendo numero e data, si rifanno i
 * controlli di emissione (XML compreso), si aggiornano i dati congelati e lo stato torna "da inviare".
 * Il nuovo invio avrà un nuovo nome di file: lo SdI rifiuta i nomi già usati.
 */
export async function correctDocument(
  database: AppDatabase,
  id: number,
  draft: DocumentDraft,
  today = localDate(),
): Promise<DocumentDetail> {
  const pre = loadDocument(database, id)
  const r = pre.row
  if (r.status !== 'issued' || r.source !== 'manual' || r.sdiStatus !== 'discarded')
    throw new BadRequestError('Si correggono solo le fatture scartate dallo SdI.')
  if (draft.kind !== r.kind) throw new BadRequestError('Il tipo di documento non si può cambiare.')
  if (draft.date !== r.date)
    throw new ValidationError([
      { path: 'date', message: 'Una fattura scartata si corregge mantenendo la stessa data.' },
    ])
  checkReferences(database, draft, r)
  const company = companySnapshot(database)
  const contact = contactSnapshot(database, draft.contactId)
  const checks = issueChecks({ draft, company, contact, today: r.date > today ? r.date : today })
  const errors = checks.issues.filter((i) => i.severity === 'error')
  if (errors.length) throw new ValidationError(errors.map(({ path, message }) => ({ path, message })))
  const number = displayNumber(draft.kind, r.number, r.year, r.numberFormat) as string
  const next = { ...pre, draft: { ...draft, kind: draft.kind }, company, contact }
  const built = buildFatturaPA(fatturaInput(next, number))
  if (built.issues.length) throw new ValidationError(built.issues)
  const schema = await validateFatturaPA(built.xml)
  if (!schema.valid) throw new ValidationError(schema.errors.map(({ path, message }) => ({ path, message })))

  const { columns, lineTotals } = totalsColumns(draft, company, contact)
  database.sqlite
    .transaction(() => {
      const { date: _d, kind: _k, ...fields } = draftColumns(draft)
      database.db
        .update(documents)
        .set({
          ...fields,
          ...columns,
          companySnapshot: JSON.stringify(company),
          contactSnapshot: contact ? JSON.stringify(contact) : null,
          sdiStatus: null,
          updatedAt: now(),
        })
        .where(eq(documents.id, id))
        .run()
      writeLines(database, id, draft, lineTotals)
    })
    .immediate()
  return getDocument(database, id)
}

/** Numero che riceverà il documento all'emissione, nel formato scelto in Impostazioni › Numerazione. */
export function nextNumber(
  database: AppDatabase,
  id: number,
  format: NumberFormat = getNumberFormat(database),
): { displayNumber: string } {
  const r = requireRow(database, id)
  const kind = r.kind as DocumentKind
  const year = yearOf(r.date)
  const seq = database.db
    .select()
    .from(documentSequences)
    .where(and(eq(documentSequences.kind, kind), eq(documentSequences.year, year)))
    .get()
  return { displayNumber: displayNumber(kind, (seq?.lastNumber ?? 0) + 1, year, format) as string }
}

// --- Documenti derivati (SPECS §7.4) ---

export function deriveDocument(
  database: AppDatabase,
  id: number,
  kind: 'invoice' | 'credit_note' | 'self_invoice',
  today = localDate(),
  documentType: DocumentDraft['documentType'] = null,
): DocumentDetail {
  const src = requireRow(database, id)
  const draft = toDraft(src, readLines(database, id))
  if (kind === 'credit_note') {
    if (src.kind !== 'invoice' || src.status !== 'issued')
      throw new BadRequestError('La nota di credito si crea da una fattura emessa.')
    // Copia righe, cliente, valuta e cambio, cassa e ritenuta; collega la fattura.
    return createDocument(database, {
      ...draft,
      kind: 'credit_note',
      documentType: 'TD04',
      date: today,
      dueDate: null,
      relatedDocumentId: src.id,
      health: draft.health ? { ...draft.health, paymentDate: today } : null,
      reason: `Storno della fattura ${displayNumber('invoice', src.number, src.year, src.numberFormat)} del ${src.date.split('-').reverse().join('/')}`,
    })
  }
  if (kind === 'self_invoice') {
    if (src.kind !== 'purchase') throw new BadRequestError("L'autofattura si crea da un acquisto.")
    const contact = contactSnapshot(database, src.contactId)
    const types = selfInvoiceTypesFor(
      contact,
      draft.lines.map((l) => l.vatNature),
    )
    const type = documentType ?? types[0] ?? 'TD17'
    // Righe dell'acquisto con IVA al 22% (modificabile); valuta e cambio dell'acquisto.
    return createDocument(database, {
      ...draft,
      kind: 'self_invoice',
      documentType: type,
      date: today,
      dueDate: null,
      reason: '',
      notes: '',
      welfareFund: null,
      withholding: null,
      stampDuty: false,
      relatedDocumentId: src.id,
      externalNumber: null,
      health: null,
      lines: draft.lines.map((l) => ({
        ...l,
        quantity: l.quantity || '1',
        vatRate: '22',
        vatNature: null,
        subjectToWithholding: false,
        subjectToWelfareFund: false,
      })),
    })
  }
  if (src.kind !== 'quote' && src.kind !== 'proforma')
    throw new BadRequestError('La fattura si crea da un preventivo o da una pro forma.')
  return createDocument(database, {
    ...draft,
    kind: 'invoice',
    documentType: 'TD01',
    date: today,
    dueDate: null,
    relatedDocumentId: null,
    // Il cambio va ripreso alla data della fattura.
    exchangeRate: draft.currency === 'EUR' ? null : draft.exchangeRate,
  })
}

// --- Numerazione (SPECS §12) ---

export function listSequences({ db }: AppDatabase): SequenceRow[] {
  const maxima = db
    .select({ kind: documents.kind, year: documents.year, n: max(documents.number) })
    .from(documents)
    .where(and(eq(documents.status, 'issued'), eq(documents.source, 'manual'), isNotNull(documents.year)))
    .groupBy(documents.kind, documents.year)
    .all()
  const maxOf = new Map(maxima.map((m) => [`${m.kind}|${m.year}`, m.n ?? 0]))
  return db
    .select()
    .from(documentSequences)
    .orderBy(desc(documentSequences.year), asc(documentSequences.kind))
    .all()
    .map((s) => ({
      kind: s.kind as DocumentKind,
      year: s.year,
      lastNumber: s.lastNumber,
      lastDate: s.lastDate,
      maxIssued: maxOf.get(`${s.kind}|${s.year}`) ?? 0,
    }))
}

/** Imposta il prossimo numero (per esempio dopo una migrazione). Non può scendere sotto l'ultimo emesso in app. */
export function setNextNumber(
  database: AppDatabase,
  kind: DocumentKind,
  year: number,
  next: number,
): SequenceRow {
  const { db, sqlite } = database
  sqlite
    .transaction(() => {
      const maxIssued =
        db
          .select({ n: max(documents.number) })
          .from(documents)
          .where(
            and(
              eq(documents.kind, kind),
              eq(documents.year, year),
              eq(documents.status, 'issued'),
              eq(documents.source, 'manual'),
            ),
          )
          .get()?.n ?? 0
      if (next <= maxIssued)
        throw new ValidationError([
          {
            path: 'next',
            message: `Il prossimo numero deve essere almeno ${maxIssued + 1}: il ${maxIssued} è già stato emesso.`,
          },
        ])
      db.insert(documentSequences)
        .values({ kind, year, lastNumber: next - 1, lastDate: null })
        .onConflictDoUpdate({
          target: [documentSequences.kind, documentSequences.year],
          set: { lastNumber: next - 1 },
        })
        .run()
    })
    .immediate()
  return listSequences(database).find((s) => s.kind === kind && s.year === year) as SequenceRow
}
