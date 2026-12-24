// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import {
  ACTIVITY_ACTIONS,
  displayNumber,
  KINDS,
  type ActivityAction,
  type ActivityListQuery,
  type ActivityListResult,
  type DocumentKind,
} from '@fic/shared'
import { and, desc, eq, inArray, sql, type SQL } from 'drizzle-orm'
import type { AppDatabase } from './db/connection'
import { activityLog, documents } from './db/schema'
import { now } from './errors'

/**
 * Registro attività (SPECS §23): azioni amministrative e fiscali, senza colonna utente (l'app ha un solo
 * utente). Delle impostazioni si registrano i nomi dei campi cambiati, mai i valori.
 */

export interface ActivityInput {
  action: ActivityAction
  subject?: string
  details?: string
  documentId?: number | null
}

export function logActivity({ db }: AppDatabase, entry: ActivityInput): void {
  db.insert(activityLog)
    .values({
      at: now(),
      action: entry.action,
      subject: entry.subject ?? '',
      details: entry.details ?? '',
      documentId: entry.documentId ?? null,
    })
    .run()
}

/** "Fattura 12/2026 · Rossi Srl", oppure "Bozza di fattura" se non ha ancora un numero. */
export function documentSubject({ db }: AppDatabase, id: number): string {
  const d = db
    .select({
      kind: documents.kind,
      number: documents.number,
      year: documents.year,
      externalNumber: documents.externalNumber,
      numberFormat: documents.numberFormat,
      contact: sql<string | null>`COALESCE(NULLIF(json_extract(${documents.contactSnapshot}, '$.name'), ''),
        NULLIF(trim(COALESCE(json_extract(${documents.contactSnapshot}, '$.firstName'), '') || ' ' ||
        COALESCE(json_extract(${documents.contactSnapshot}, '$.lastName'), '')), ''))`,
    })
    .from(documents)
    .where(eq(documents.id, id))
    .get()
  if (!d) return `Documento ${id}`
  const kind = KINDS[d.kind as DocumentKind]
  const number = displayNumber(d.kind as DocumentKind, d.number, d.year, d.numberFormat) ?? d.externalNumber
  const label = number ? `${kind.label} ${number}` : `Bozza di ${kind.label.toLowerCase()}`
  return d.contact ? `${label} · ${d.contact}` : label
}

/** Nomi leggibili dei campi cambiati fra due oggetti (solo il primo livello e i sotto-oggetti). */
export function changedKeys(before: unknown, after: unknown, prefix = ''): string[] {
  if (typeof before !== 'object' || typeof after !== 'object' || !before || !after)
    return JSON.stringify(before) === JSON.stringify(after) ? [] : [prefix || 'valore']
  const keys = new Set([...Object.keys(before), ...Object.keys(after)])
  const out: string[] = []
  for (const k of keys) {
    if (k === 'updatedAt') continue
    const a = (before as Record<string, unknown>)[k]
    const b = (after as Record<string, unknown>)[k]
    if (JSON.stringify(a) === JSON.stringify(b)) continue
    out.push(prefix ? `${prefix}.${k}` : k)
  }
  return out
}

export function listActivity(database: AppDatabase, q: Required<ActivityListQuery>): ActivityListResult {
  const { db } = database
  const conditions: (SQL | undefined)[] = []
  if (q.category !== 'all') {
    const actions = Object.entries(ACTIVITY_ACTIONS)
      .filter(([, v]) => v.category === q.category)
      .map(([k]) => k)
    conditions.push(inArray(activityLog.action, actions))
  }
  const s = q.search.trim()
  if (s) {
    const pattern = `%${s.replace(/[\\%_]/g, (c) => `\\${c}`)}%`
    // Anche per etichetta dell'azione: "emesso" trova le emissioni.
    const byLabel = Object.entries(ACTIVITY_ACTIONS)
      .filter(([, v]) => v.label.toLowerCase().includes(s.toLowerCase()))
      .map(([k]) => k)
    conditions.push(
      sql`(${activityLog.subject} LIKE ${pattern} ESCAPE '\\' OR ${activityLog.details} LIKE ${pattern} ESCAPE '\\'${
        byLabel.length ? sql` OR ${inArray(activityLog.action, byLabel)}` : sql``
      })`,
    )
  }
  const where = and(...conditions)
  const total =
    db
      .select({ n: sql<number>`count(*)` })
      .from(activityLog)
      .where(where)
      .get()?.n ?? 0
  const rows = db
    .select({
      id: activityLog.id,
      at: activityLog.at,
      action: activityLog.action,
      subject: activityLog.subject,
      details: activityLog.details,
      documentId: activityLog.documentId,
      kind: documents.kind,
    })
    .from(activityLog)
    .leftJoin(documents, eq(documents.id, activityLog.documentId))
    .where(where)
    .orderBy(desc(activityLog.at), desc(activityLog.id))
    .limit(q.pageSize)
    .offset((q.page - 1) * q.pageSize)
    .all()
  return {
    total,
    items: rows.map((r) => ({
      id: r.id,
      at: r.at,
      action: r.action,
      subject: r.subject,
      details: r.details,
      link:
        r.documentId && r.kind ? `/documenti/${KINDS[r.kind as DocumentKind].slug}/${r.documentId}` : null,
    })),
  }
}
