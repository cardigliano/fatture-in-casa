// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { paymentStatus, type PaymentStatus, type Statistics } from '@fic/shared'
import { sql } from 'drizzle-orm'
import { localDate } from './dates'
import type { AppDatabase } from './db/connection'
import { creditedSql, dueSql, paidSql } from './payments'

/**
 * Statistiche (SPECS §21). Tutto in euro (centesimi interi nei calcoli): i documenti in valuta usano gli equivalenti
 * salvati, gli incassi il cambio della fattura. Le autofatture non contano: integrano acquisti già registrati.
 */

const fromCents = (n: number) =>
  `${n < 0 ? '-' : ''}${Math.floor(Math.abs(n) / 100)}.${String(Math.abs(Math.round(n)) % 100).padStart(2, '0')}`
const days = (a: string, b: string) => Math.round((Date.UTC(...ymd(b)) - Date.UTC(...ymd(a))) / 86_400_000)
const ymd = (iso: string): [number, number, number] => {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number]
  return [y, m - 1, d]
}
const isoOf = (t: number) => new Date(t).toISOString().slice(0, 10)

type Doc = {
  id: number
  kind: string
  document_type: string | null
  status: string
  date: string
  contact_id: number | null
  name: string | null
  currency: string
  exchange_rate: string | null
  taxable_eur: number | null
  total_eur: number | null
  withholding_eur: number | null
}

/** Centesimi nella valuta del documento → centesimi in euro, con il cambio del documento. */
const toEur = (c: number, d: { currency: string; exchange_rate: string | null }) =>
  d.currency === 'EUR' ? c : d.exchange_rate ? Math.round(c / Number(d.exchange_rate)) : null

export function statistics(database: AppDatabase, year: number, today = localDate()): Statistics {
  const { db } = database
  const y = String(year)
  const prev = String(year - 1)
  const name = sql.raw(`COALESCE(c.display_name, NULLIF(json_extract(d.contact_snapshot, '$.name'), ''),
    trim(json_extract(d.contact_snapshot, '$.firstName') || ' ' || json_extract(d.contact_snapshot, '$.lastName')))`)

  // Documenti che contano: emessi (vendite) o registrati (acquisti), mai bozze, preventivi, pro forma e autofatture.
  const docs = db.all<Doc>(sql`
    SELECT d.id, d.kind, d.document_type, d.status, d.date, d.contact_id, ${name} AS name, d.currency,
           d.exchange_rate, d.taxable_eur, d.total_eur, d.withholding_eur
    FROM documents d LEFT JOIN contacts c ON c.id = d.contact_id
    WHERE d.status = 'issued' AND d.kind IN ('invoice', 'credit_note', 'purchase')
      AND substr(d.date, 1, 4) IN (${y}, ${prev})
  `)
  const sign = (d: Doc) =>
    d.kind === 'credit_note' || (d.kind === 'purchase' && d.document_type === 'TD04') ? -1 : 1
  const income = (d: Doc) => d.kind === 'invoice' || d.kind === 'credit_note'

  let excluded = 0
  const months = Array.from({ length: 12 }, (_, i) => ({
    month: i + 1,
    income: { taxable: 0, total: 0 },
    expenses: { taxable: 0, total: 0 },
    previousIncome: { taxable: 0, total: 0 },
    collected: 0,
  }))
  const totals = {
    income: { taxable: 0, total: 0 },
    expenses: { taxable: 0, total: 0 },
    previousIncome: { taxable: 0, total: 0 },
    previousExpenses: { taxable: 0, total: 0 },
  }
  const customers = new Map<string, { contactId: number | null; name: string; taxable: number }>()
  const suppliers = new Map<string, { contactId: number | null; name: string; taxable: number }>()
  let suffered = 0
  let onPurchases = 0

  for (const d of docs) {
    if (d.taxable_eur === null || d.total_eur === null) {
      if (d.date.startsWith(y)) excluded++
      continue
    }
    const s = sign(d)
    const taxable = s * d.taxable_eur
    const total = s * d.total_eur
    const current = d.date.startsWith(y)
    const m = months[Number(d.date.slice(5, 7)) - 1] as (typeof months)[number]
    if (income(d)) {
      const t = current ? totals.income : totals.previousIncome
      t.taxable += taxable
      t.total += total
      const mm = current ? m.income : m.previousIncome
      mm.taxable += taxable
      mm.total += total
      if (current) {
        suffered += s * (d.withholding_eur ?? 0)
        const key = String(d.contact_id ?? d.name)
        const c = customers.get(key) ?? { contactId: d.contact_id, name: d.name ?? '—', taxable: 0 }
        c.taxable += taxable
        customers.set(key, c)
      }
    } else {
      const t = current ? totals.expenses : totals.previousExpenses
      t.taxable += taxable
      t.total += total
      if (current) {
        m.expenses.taxable += taxable
        m.expenses.total += total
        onPurchases += s * (d.withholding_eur ?? 0)
        const key = String(d.contact_id ?? d.name)
        const c = suppliers.get(key) ?? { contactId: d.contact_id, name: d.name ?? '—', taxable: 0 }
        c.taxable += taxable
        suppliers.set(key, c)
      }
    }
  }
  const top = (m: Map<string, { contactId: number | null; name: string; taxable: number }>) =>
    [...m.values()]
      .filter((c) => c.taxable !== 0)
      .sort((a, b) => b.taxable - a.taxable)
      .slice(0, 10)
      .map((c) => ({ ...c, taxable: fromCents(c.taxable) }))

  // --- Incassi ---
  const payments = db.all<{
    amount: number
    date: string
    invoice_date: string
    due: string
    contact_id: number | null
    currency: string
    exchange_rate: string | null
  }>(sql`
    SELECT p.amount, p.date, d.date AS invoice_date, ${dueSql('d')} AS due, d.contact_id, d.currency, d.exchange_rate
    FROM document_payments p JOIN documents d ON d.id = p.document_id
  `)
  let collected = 0
  let previousCollected = 0
  let dsoWeighted = 0
  let delayWeighted = 0
  let dsoWeight = 0
  // Ritardo medio per cliente (su tutti gli incassi): serve alla previsione di cassa.
  const delayByContact = new Map<number, { sum: number; weight: number }>()
  for (const p of payments) {
    const eur = toEur(p.amount, p)
    if (eur === null) continue
    if (p.date.startsWith(y)) {
      collected += eur
      months[Number(p.date.slice(5, 7)) - 1]!.collected += eur
      dsoWeighted += eur * days(p.invoice_date, p.date)
      delayWeighted += eur * days(p.due, p.date)
      dsoWeight += eur
    } else if (p.date.startsWith(prev)) previousCollected += eur
    if (p.contact_id !== null) {
      const c = delayByContact.get(p.contact_id) ?? { sum: 0, weight: 0 }
      c.sum += eur * days(p.due, p.date)
      c.weight += eur
      delayByContact.set(p.contact_id, c)
    }
  }

  // --- Crediti aperti oggi, anzianità, previsione ---
  const open = db.all<{
    id: number
    date: string
    due: string
    contact_id: number | null
    currency: string
    exchange_rate: string | null
    net: number
    paid: number
    credited: number
  }>(sql`
    SELECT d.id, d.date, ${dueSql('d')} AS due, d.contact_id, d.currency, d.exchange_rate, d.net_amount AS net,
           ${paidSql('d')} AS paid, ${creditedSql('d')} AS credited
    FROM documents d WHERE d.kind = 'invoice' AND d.status = 'issued'
  `)
  const aging = {
    not_due: [0, 0],
    '1_30': [0, 0],
    '31_60': [0, 0],
    '61_90': [0, 0],
    over_90: [0, 0],
  } as Record<Statistics['aging'][number]['bucket'], [number, number]>
  let openTotal = 0
  let overdueTotal = 0
  const monday = (() => {
    const [yy, mm, dd] = ymd(today)
    const t = Date.UTC(yy, mm, dd)
    const dow = (new Date(t).getUTCDay() + 6) % 7
    return t - dow * 86_400_000
  })()
  const weeks = Array.from({ length: 12 }, (_, i) => ({
    weekStart: isoOf(monday + i * 7 * 86_400_000),
    amount: 0,
    count: 0,
  }))
  for (const o of open) {
    const residual = o.net - o.paid - o.credited
    if (residual <= 0) continue
    const eur = toEur(residual, o)
    if (eur === null) continue
    openTotal += eur
    const late = days(o.due, today)
    const bucket =
      late <= 0 ? 'not_due' : late <= 30 ? '1_30' : late <= 60 ? '31_60' : late <= 90 ? '61_90' : 'over_90'
    aging[bucket][0] += eur
    aging[bucket][1]++
    if (late > 0) overdueTotal += eur
    // Scadenza spostata del ritardo medio del cliente; lo scaduto cade nella settimana corrente.
    const delay = o.contact_id !== null ? delayByContact.get(o.contact_id) : undefined
    const shift = delay && delay.weight ? Math.round(delay.sum / delay.weight) : 0
    const [dy, dm, dd] = ymd(o.due)
    const expected = Math.max(Date.UTC(dy, dm, dd) + shift * 86_400_000, monday)
    const idx = late > 0 ? 0 : Math.floor((expected - monday) / (7 * 86_400_000))
    if (idx >= 0 && idx < 12) {
      weeks[idx]!.amount += eur
      weeks[idx]!.count++
    }
  }

  // --- Stati delle fatture dell'anno, più bozze e note di credito ---
  const statusRows = new Map<PaymentStatus | 'draft' | 'credit_note', { count: number; amount: number }>()
  const add = (k: PaymentStatus | 'draft' | 'credit_note', amount: number) => {
    const r = statusRows.get(k) ?? { count: 0, amount: 0 }
    r.count++
    r.amount += amount
    statusRows.set(k, r)
  }
  for (const o of open)
    if (o.date.startsWith(y))
      add(
        paymentStatus({
          residual: o.net - o.paid - o.credited,
          paid: o.paid,
          credited: o.credited,
          due: o.due,
          today,
        }),
        toEur(o.net, o) ?? 0,
      )
  for (const r of db.all<{ kind: string; status: string; total_eur: number | null }>(sql`
    SELECT kind, status, total_eur FROM documents
    WHERE substr(date, 1, 4) = ${y} AND ((kind = 'invoice' AND status = 'draft') OR (kind = 'credit_note' AND status = 'issued'))
  `))
    add(r.kind === 'credit_note' ? 'credit_note' : 'draft', r.total_eur ?? 0)
  const STATUS_ORDER = [
    'unpaid',
    'partially_paid',
    'overdue',
    'paid',
    'credited',
    'draft',
    'credit_note',
  ] as const

  const years = new Set<number>([year, Number(today.slice(0, 4))])
  for (const r of db.all<{ y: string }>(
    sql`SELECT DISTINCT substr(date, 1, 4) AS y FROM documents WHERE status = 'issued'`,
  ))
    years.add(Number(r.y))
  // Entrate per anno (fatture meno note di credito, per data del documento), dal primo anno con entrate fino
  // all'anno scelto o a quello in corso; gli anni senza documenti valgono zero.
  const byYear = new Map(
    db
      .all<{ y: string; taxable: number; total: number }>(
        sql`
        SELECT substr(date, 1, 4) AS y,
               SUM(CASE WHEN kind = 'credit_note' THEN -taxable_eur ELSE taxable_eur END) AS taxable,
               SUM(CASE WHEN kind = 'credit_note' THEN -total_eur ELSE total_eur END) AS total
        FROM documents
        WHERE status = 'issued' AND kind IN ('invoice', 'credit_note') AND taxable_eur IS NOT NULL
          AND total_eur IS NOT NULL
        GROUP BY y
      `,
      )
      .map((r) => [Number(r.y), { taxable: r.taxable, total: r.total }]),
  )
  const lastYear = Math.max(year, Number(today.slice(0, 4)))
  const firstYear = Math.min(lastYear, ...byYear.keys())
  const yearly = Array.from({ length: lastYear - firstYear + 1 }, (_, i) => firstYear + i).map((yr) => ({
    year: yr,
    income: byYear.get(yr) ?? { taxable: 0, total: 0 },
  }))

  const pair = (p: { taxable: number; total: number }) => ({
    taxable: fromCents(p.taxable),
    total: fromCents(p.total),
  })

  return {
    year,
    years: [...years].sort((a, b) => b - a),
    yearly: yearly.map((r) => ({ year: r.year, income: pair(r.income) })),
    excludedWithoutRate: excluded,
    months: months.map((m) => ({
      month: m.month,
      income: pair(m.income),
      expenses: pair(m.expenses),
      previousIncome: pair(m.previousIncome),
      collected: fromCents(m.collected),
    })),
    income: pair(totals.income),
    expenses: pair(totals.expenses),
    previousIncome: pair(totals.previousIncome),
    previousExpenses: pair(totals.previousExpenses),
    topCustomers: top(customers),
    topSuppliers: top(suppliers),
    withholdings: { suffered: fromCents(suffered), onPurchases: fromCents(onPurchases) },
    collected: fromCents(collected),
    previousCollected: fromCents(previousCollected),
    receivables: { open: fromCents(openTotal), overdue: fromCents(overdueTotal) },
    dso: dsoWeight ? Math.round(dsoWeighted / dsoWeight) : null,
    averageDelay: dsoWeight ? Math.round(delayWeighted / dsoWeight) : null,
    aging: (Object.keys(aging) as (keyof typeof aging)[]).map((bucket) => ({
      bucket,
      amount: fromCents(aging[bucket][0]),
      count: aging[bucket][1],
    })),
    statuses: STATUS_ORDER.filter((k) => statusRows.has(k)).map((status) => ({
      status,
      count: statusRows.get(status)!.count,
      amount: fromCents(statusRows.get(status)!.amount),
    })),
    forecast: weeks.map((w) => ({ ...w, amount: fromCents(w.amount) })),
  }
}
