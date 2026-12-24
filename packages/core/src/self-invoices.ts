// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import {
  displayNumber,
  SELF_INVOICE_FROM,
  selfInvoiceDeadline,
  selfInvoiceTypesFor,
  type SelfInvoiceType,
  type VatNature,
} from '@fic/shared'
import { and, asc, eq, sql } from 'drizzle-orm'
import { getCompany } from './company'
import { localDate } from './dates'
import type { AppDatabase } from './db/connection'
import { contacts, documentLines, documents } from './db/schema'
import { BadRequestError, NotFoundError, now } from './errors'

/**
 * Autofatture da fare (SPECS §17): per ogni acquisto dal 1° luglio 2022 con un fornitore estero, o italiano con
 * righe in reverse charge (N6.x), serve un'integrazione entro il 15 del mese dopo la ricezione.
 */

export interface PurchaseSelfInvoice {
  /** Tipi possibili, il primo è quello proposto; vuoto se l'acquisto non va integrato. */
  types: SelfInvoiceType[]
  /** Ricevuto: arrivo dallo SdI, altrimenti data della fattura. */
  receivedOn: string
  deadline: string | null
  status: 'not_required' | 'not_needed' | 'done' | 'draft' | 'due' | 'overdue'
  /** Autofattura emessa o bozza in corso. */
  selfInvoiceId: number | null
  selfInvoiceNumber: string | null
}

type DocRow = typeof documents.$inferSelect

function natures({ db }: AppDatabase, id: number): (VatNature | null)[] {
  return db
    .select({ n: documentLines.vatNature })
    .from(documentLines)
    .where(eq(documentLines.documentId, id))
    .all()
    .map((r) => r.n as VatNature | null)
}

export function purchaseSelfInvoice(
  database: AppDatabase,
  p: DocRow,
  today = localDate(),
): PurchaseSelfInvoice {
  const supplier = p.contactId
    ? (database.db
        .select({ country: contacts.country })
        .from(contacts)
        .where(eq(contacts.id, p.contactId))
        .get() ?? null)
    : null
  const country =
    supplier?.country ??
    (p.contactSnapshot ? (JSON.parse(p.contactSnapshot) as { country: string }).country : null)
  const types =
    p.date >= SELF_INVOICE_FROM && country ? selfInvoiceTypesFor({ country }, natures(database, p.id)) : []
  const receivedOn = p.source === 'sdi' ? p.createdAt.slice(0, 10) : p.date
  const existing = database.db
    .select()
    .from(documents)
    .where(and(eq(documents.relatedDocumentId, p.id), eq(documents.kind, 'self_invoice')))
    .orderBy(sql`${documents.status} = 'issued' DESC`, asc(documents.id))
    .get()
  const deadline = types.length ? selfInvoiceDeadline(receivedOn) : null
  const status: PurchaseSelfInvoice['status'] = !types.length
    ? 'not_required'
    : existing?.status === 'issued'
      ? 'done'
      : p.selfInvoiceNotNeededAt
        ? 'not_needed'
        : existing
          ? 'draft'
          : deadline && deadline < today
            ? 'overdue'
            : 'due'
  return {
    types,
    receivedOn,
    deadline,
    status,
    selfInvoiceId: existing?.id ?? null,
    selfInvoiceNumber: existing
      ? displayNumber('self_invoice', existing.number, existing.year, existing.numberFormat)
      : null,
  }
}

export interface DueSelfInvoice extends PurchaseSelfInvoice {
  purchaseId: number
  supplier: string
  number: string
  date: string
  total: string
  currency: string
}

const fromCents = (n: number) =>
  `${n < 0 ? '-' : ''}${Math.floor(Math.abs(n) / 100)}.${String(Math.abs(n) % 100).padStart(2, '0')}`

/** "Autofatture › Da integrare": acquisti ancora da integrare (con bozza o senza), le scadenze più vicine prima. */
export function dueSelfInvoices(database: AppDatabase, today = localDate()): DueSelfInvoice[] {
  const rows = database.db
    .select()
    .from(documents)
    .where(and(eq(documents.kind, 'purchase'), sql`${documents.date} >= ${SELF_INVOICE_FROM}`))
    .all()
  const out: DueSelfInvoice[] = []
  for (const p of rows) {
    const info = purchaseSelfInvoice(database, p, today)
    if (info.status !== 'due' && info.status !== 'overdue' && info.status !== 'draft') continue
    const snap = p.contactSnapshot
      ? (JSON.parse(p.contactSnapshot) as { name?: string; firstName?: string; lastName?: string })
      : null
    const live = p.contactId
      ? database.db
          .select({ name: contacts.displayName })
          .from(contacts)
          .where(eq(contacts.id, p.contactId))
          .get()
      : null
    out.push({
      ...info,
      purchaseId: p.id,
      supplier: live?.name ?? snap?.name ?? `${snap?.firstName ?? ''} ${snap?.lastName ?? ''}`.trim(),
      number: p.externalNumber ?? '',
      date: p.date,
      total: fromCents(p.total),
      currency: p.currency,
    })
  }
  return out.sort((a, b) => (a.deadline ?? '').localeCompare(b.deadline ?? '') || a.purchaseId - b.purchaseId)
}

/** "Non serve" (per esempio gestita dal commercialista) e "Serve l'autofattura" per tornare indietro. */
export function setSelfInvoiceNeeded(database: AppDatabase, id: number, needed: boolean): void {
  const p = database.db.select().from(documents).where(eq(documents.id, id)).get()
  if (!p) throw new NotFoundError('Acquisto non trovato.')
  if (p.kind !== 'purchase') throw new BadRequestError('Solo per gli acquisti.')
  database.db
    .update(documents)
    .set({ selfInvoiceNotNeededAt: needed ? null : now() })
    .where(eq(documents.id, id))
    .run()
}

export interface VatDueMonth {
  /** YYYY-MM */
  month: string
  tax: string
  dueDate: string
  /** Codice tributo F24 per il versamento mensile (6001 gennaio … 6012 dicembre). */
  taxCode: string
  count: number
}

/**
 * Regime forfettario: l'IVA delle autofatture non si detrae, si versa con F24 entro il 16 del mese successivo.
 * Ultimi 6 mesi, compreso quello in corso.
 */
export function selfInvoiceVatDue(database: AppDatabase, today = localDate()): VatDueMonth[] | null {
  if (getCompany(database)?.taxRegime !== 'RF19') return null
  const [y, m] = today.split('-').map(Number) as [number, number]
  const months: string[] = []
  for (let i = 5; i >= 0; i--) {
    const d = new Date(y, m - 1 - i, 1)
    months.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`)
  }
  const rows = database.db.all<{ month: string; cents: number; n: number }>(sql`
    SELECT substr(date, 1, 7) AS month, SUM(COALESCE(tax_eur, tax)) AS cents, COUNT(*) AS n
    FROM documents
    WHERE kind = 'self_invoice' AND status = 'issued' AND substr(date, 1, 7) >= ${months[0]}
    GROUP BY month
  `)
  const byMonth = new Map(rows.map((r) => [r.month, r]))
  return months.map((month) => {
    const [yy, mm] = month.split('-').map(Number) as [number, number]
    const next = mm === 12 ? `${yy + 1}-01` : `${yy}-${String(mm + 1).padStart(2, '0')}`
    const r = byMonth.get(month)
    return {
      month,
      tax: fromCents(r?.cents ?? 0),
      dueDate: `${next}-16`,
      taxCode: String(6000 + mm),
      count: r?.n ?? 0,
    }
  })
}
