// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { KINDS, SDI_STATUS_LABELS, type DocumentKind, type SdiStatus, type TodoOverview } from '@fic/shared'
import { sql } from 'drizzle-orm'
import type { AppDatabase } from './db/connection'
import { localDate } from './dates'
import { dueSql, residualSql } from './payments'
import { dueSelfInvoices } from './self-invoices'
import { statistics } from './statistics'
import { getCompany } from './company'
import { tsAccount } from './db/schema'
import { activeCertificate, certificateInfo } from './ts/certificates'
import { isHealthActivity, POS_UNCERTAIN_AFTER_MS } from '@fic/shared'

/**
 * Panoramica "Cose da fare".
 * Fatturato: fatture meno note di credito emesse nell'anno, imponibile in euro (SPECS §21).
 * Crediti aperti, scaduti, incassato e DSO dalle statistiche; le fatture scadute sono fra le cose da fare.
 * Da fare: fatture scartate dallo SdI e fatture emesse in app non ancora consegnate (mai inviate, da caricare
 * sul portale, invio non riuscito). Arrivi: esiti di consegna e fatture ricevute dallo SdI negli ultimi 30 giorni.
 * Autofatture da emettere (acquisti da integrare), con la scadenza al 15 del mese dopo la ricezione.
 */
export function todoOverview(
  database: AppDatabase,
  year: number,
  /** Voci calcolate fuori (stato del backup): promemoria di sistema, in fondo all'elenco. */
  extra: TodoOverview['items'] = [],
): TodoOverview {
  const { db } = database
  const amount = (c: number | null) =>
    c === null
      ? null
      : `${c < 0 ? '-' : ''}${Math.floor(Math.abs(c) / 100)}.${String(Math.abs(c) % 100).padStart(2, '0')}`
  const date = (iso: string) => iso.split('-').reverse().join('/')
  type Row = {
    id: number
    kind: DocumentKind
    number: number | null
    year: number | null
    external_number: string | null
    date: string
    total_eur: number | null
    sdi_status: SdiStatus | null
    contact: string | null
    message: string | null
    status_at: string | null
  }
  const contactName = sql`COALESCE(NULLIF(json_extract(d.contact_snapshot, '$.name'), ''),
    trim(json_extract(d.contact_snapshot, '$.firstName') || ' ' || json_extract(d.contact_snapshot, '$.lastName')))`
  const lastSubmission = sql`(SELECT s.id FROM sdi_submissions s WHERE s.document_id = d.id ORDER BY s.id DESC LIMIT 1)`
  const open = db.all<Row>(sql`
    SELECT d.id, d.kind, d.number, d.year, d.external_number, d.date, d.total_eur, d.sdi_status,
           ${contactName} AS contact, s.message, s.status_at
    FROM documents d LEFT JOIN sdi_submissions s ON s.id = ${lastSubmission}
    WHERE d.status = 'issued' AND d.source = 'manual' AND d.kind IN ('invoice', 'credit_note')
      AND d.health_expense = 0
      AND (d.sdi_status IS NULL OR d.sdi_status IN ('discarded', 'failed', 'awaiting_upload'))
    ORDER BY CASE WHEN d.sdi_status = 'discarded' THEN 0 ELSE 1 END, d.date, d.id
    LIMIT 50
  `)
  const title = (r: Row) =>
    `${KINDS[r.kind].label} ${r.number !== null ? `${r.number}/${r.year}` : (r.external_number ?? '')}${r.contact ? ` · ${r.contact}` : ''}`
  const link = (r: Pick<Row, 'id' | 'kind'>) => `/documenti/${KINDS[r.kind].slug}/${r.id}`
  const items: TodoOverview['items'] = []
  items.push(
    ...open.map((r): TodoOverview['items'][number] => ({
      kind: r.sdi_status === 'discarded' ? 'sdi_discarded' : 'sdi_to_send',
      documentId: r.id,
      title: title(r),
      detail:
        r.sdi_status === 'discarded'
          ? `Scartata dallo SdI${r.message ? `: ${r.message}` : ''}`
          : r.sdi_status === 'failed'
            ? `Invio non riuscito${r.message ? `: ${r.message}` : ''}`
            : r.sdi_status === 'awaiting_upload'
              ? 'Da caricare sul portale Fatture e Corrispettivi'
              : `Emessa il ${date(r.date)}, non ancora inviata allo SdI`,
      amount: amount(r.total_eur),
      dueDate: null,
      link: link(r),
    })),
  )

  // Email ai clienti non riuscite dopo tre tentativi (SPECS §20): da ritentare o eliminare.
  const failedEmails = db.all<Row & { recipient: string; error: string | null }>(sql`
    SELECT d.id, d.kind, d.number, d.year, d.external_number, d.date, d.total_eur, d.sdi_status,
           ${contactName} AS contact, NULL AS message, NULL AS status_at, e.recipient, e.error
    FROM document_emails e JOIN documents d ON d.id = e.document_id
    WHERE e.status = 'failed'
    ORDER BY e.id DESC LIMIT 20
  `)
  for (const r of failedEmails)
    items.push({
      kind: 'email_failed',
      documentId: r.id,
      title: title(r),
      detail: `Email a ${r.recipient} non inviata${r.error ? `: ${r.error}` : ''}`,
      amount: null,
      dueDate: null,
      link: link(r),
    })

  // Pagamenti POS andati a buon fine ma non registrati, o rimasti a lungo senza esito.
  const uncertain = new Date(Date.now() - POS_UNCERTAIN_AFTER_MS).toISOString()
  const pos = db.all<
    Row & { pos_status: string; pos_amount: number; pos_reason: string | null; pos_found: number }
  >(sql`
    SELECT d.id, d.kind, d.number, d.year, d.external_number, d.date, d.total_eur, d.sdi_status,
           ${contactName} AS contact, NULL AS message, NULL AS status_at,
           p.status AS pos_status, p.amount AS pos_amount, p.reason AS pos_reason,
           p.found IS NOT NULL AS pos_found
    FROM pos_attempts p JOIN documents d ON d.id = p.document_id
    WHERE p.status = 'to_reconcile'
       OR (p.status IN ('starting', 'pending', 'cancelling') 
           AND (p.found IS NOT NULL OR p.created_at < ${uncertain}))
    ORDER BY p.id LIMIT 20
  `)
  for (const r of pos)
    items.push({
      kind: 'pos_reconcile',
      documentId: r.id,
      title: title(r),
      detail:
        r.pos_status === 'to_reconcile'
          ? `Pagamento POS riuscito ma non registrato${r.pos_reason ? `: ${r.pos_reason}` : ''}`
          : r.pos_found
            ? 'Pagamento POS da confermare: il collegamento si è interrotto'
            : 'Pagamento POS senza esito: controlla prima di ripeterlo',
      amount: amount(r.pos_amount),
      dueDate: null,
      link: link(r),
    })

  // Fatture sanitarie: da trasmettere al Sistema TS, oppure scartate o non riuscite (SPECS §18).
  const health = db.all<
    Row & { ts_status: string | null; ts_payment_date: string | null; ts_detail: string | null }
  >(sql`
    SELECT d.id, d.kind, d.number, d.year, d.external_number, d.date, d.total_eur, d.sdi_status,
           ${contactName} AS contact, NULL AS message, NULL AS status_at, d.ts_status, d.ts_payment_date,
           (SELECT COALESCE(t.error, json_extract(t.messages, '$[0].description'))
              FROM ts_submissions t WHERE t.document_id = d.id ORDER BY t.id DESC LIMIT 1) AS ts_detail
    FROM documents d
    WHERE d.status = 'issued' AND d.health_expense = 1 AND d.kind IN ('invoice', 'credit_note')
      AND (d.ts_status IS NULL OR d.ts_status IN ('rejected', 'failed'))
    ORDER BY CASE WHEN d.ts_status IS NULL THEN 1 ELSE 0 END, d.date, d.id
    LIMIT 50
  `)
  for (const r of health)
    items.push({
      kind: r.ts_status ? 'ts_problem' : 'ts_to_send',
      documentId: r.id,
      title: title(r),
      detail: r.ts_status
        ? `${r.ts_status === 'rejected' ? 'Scartata dal Sistema TS' : 'Invio al Sistema TS non riuscito'}${r.ts_detail ? `: ${r.ts_detail}` : ''}`
        : r.ts_payment_date
          ? `Emessa il ${date(r.date)}, da trasmettere al Sistema TS`
          : 'Da trasmettere al Sistema TS quando è pagata',
      amount: amount(r.total_eur),
      dueDate: null,
      link: link(r),
    })

  // Certificato SanitelCF in scadenza o scaduto: senza, le spese sanitarie non partono.
  const company = getCompany(database)
  if (company && isHealthActivity(company.activityType)) {
    const custom = db.select({ c: tsAccount.certificate }).from(tsAccount).get()?.c ?? null
    const { cert, source } = activeCertificate(custom)
    const info = certificateInfo(cert, source)
    if (info.state !== 'ok')
      items.push({
        kind: 'ts_certificate',
        documentId: null,
        title:
          info.state === 'expired'
            ? `Certificato SanitelCF scaduto il ${date(info.validTo.slice(0, 10))}`
            : `Certificato SanitelCF: scade il ${date(info.validTo.slice(0, 10))}`,
        detail:
          info.state === 'expired'
            ? 'Le spese sanitarie non si trasmettono: carica il certificato nuovo da Sistema.'
            : 'Scarica il nuovo dal portale del Sistema TS e caricalo da Sistema.',
        amount: null,
        dueDate: info.validTo.slice(0, 10),
        link: '/impostazioni/sistema',
      })
  }

  for (const d of dueSelfInvoices(database)) {
    items.push({
      kind: 'self_invoice_due',
      documentId: d.purchaseId,
      title: `Autofattura ${d.types[0]} per ${d.supplier || 'un fornitore'} · fattura ${d.number}`,
      detail:
        d.status === 'draft'
          ? `Bozza ${d.selfInvoiceNumber ?? ''} da emettere entro il ${date(d.deadline ?? '')}`.replace(
              '  ',
              ' ',
            )
          : d.status === 'overdue'
            ? `Scaduta il ${date(d.deadline ?? '')}`
            : `Entro il ${date(d.deadline ?? '')}`,
      amount: null,
      dueDate: d.deadline,
      link: d.selfInvoiceId
        ? `/documenti/autofatture/${d.selfInvoiceId}`
        : `/documenti/acquisti/${d.purchaseId}`,
    })
  }

  const since = new Date(Date.now() - 30 * 86400_000).toISOString()
  const delivered = db.all<Row>(sql`
    SELECT d.id, d.kind, d.number, d.year, d.external_number, d.date, d.total_eur, d.sdi_status,
           ${contactName} AS contact, s.message, s.status_at
    FROM documents d JOIN sdi_submissions s ON s.id = ${lastSubmission}
    WHERE s.status IN ('delivered', 'accepted', 'not_delivered', 'terms_expired') AND s.status_at >= ${since}
    ORDER BY s.status_at DESC LIMIT 10
  `)
  const received = db.all<Row & { created_at: string }>(sql`
    SELECT d.id, d.kind, d.number, d.year, d.external_number, d.date, d.total_eur, d.sdi_status,
           ${contactName} AS contact, NULL AS message, d.created_at AS status_at
    FROM documents d
    WHERE d.source = 'sdi' AND d.created_at >= ${since}
    ORDER BY d.created_at DESC LIMIT 10
  `)
  const arrivals: TodoOverview['arrivals'] = [
    ...delivered.map((r) => ({
      kind: 'delivered' as const,
      documentId: r.id,
      title: `${title(r)} · ${SDI_STATUS_LABELS[r.sdi_status ?? 'delivered'].toLowerCase()}`,
      at: r.status_at ?? r.date,
      amount: amount(r.total_eur),
      link: link(r),
    })),
    ...received.map((r) => ({
      kind: 'received' as const,
      documentId: r.id,
      title: `Fattura di ${r.contact ?? 'un fornitore'} n. ${r.external_number ?? ''}`,
      at: r.status_at ?? r.date,
      amount: amount(r.total_eur),
      link: link(r),
    })),
  ].sort((a, b) => b.at.localeCompare(a.at))

  // Crediti e incassi (SPECS §19, §21): fatture scadute fra le cose da fare, cifre dell'anno dalle statistiche.
  const stats = statistics(database, year)
  const overdue = db.all<
    Row & { residual: number; due: string; exchange_rate: string | null; currency: string }
  >(sql`
    SELECT d.id, d.kind, d.number, d.year, d.external_number, d.date, d.total_eur, d.sdi_status, d.currency,
           d.exchange_rate, ${contactName} AS contact, NULL AS message, NULL AS status_at,
           ${residualSql('d')} AS residual, ${dueSql('d')} AS due
    FROM documents d
    WHERE d.kind = 'invoice' AND d.status = 'issued' AND ${residualSql('d')} > 0 AND ${dueSql('d')} < ${localDate()}
    ORDER BY due LIMIT 50
  `)
  for (const r of overdue) {
    const eur =
      r.currency === 'EUR'
        ? r.residual
        : r.exchange_rate
          ? Math.round(r.residual / Number(r.exchange_rate))
          : null
    items.push({
      kind: 'overdue',
      documentId: r.id,
      title: title(r),
      detail: `Scaduta il ${date(r.due)}: da incassare`,
      amount: amount(eur),
      dueDate: r.due,
      link: link(r),
    })
  }

  items.push(...extra)
  return {
    items,
    arrivals,
    year: {
      year,
      toCollect: stats.receivables.open,
      overdue: stats.receivables.overdue,
      revenue: stats.income.taxable,
      collected: stats.collected,
      expenses: stats.expenses.taxable,
      receivablesAvailable: true,
    },
  }
}
