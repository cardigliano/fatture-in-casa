// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { KINDS, type DocumentKind, type QueueItem, type ScheduledRun, type SystemStatus } from '@fic/shared'
import { sql } from 'drizzle-orm'
import { existsSync, openSync, readSync, closeSync, statSync } from 'node:fs'
import type { BackupSettings } from '@fic/shared'
import type { AppDatabase } from './db/connection'
import { lastScheduled } from './lookups/updater'
import { datasetRows } from './lookups/store'
import { listRuns } from './scheduled'

/**
 * Pagina Sistema (SPECS §23, §24): lavori pianificati con ultimo giro, esito e prossimo giro; coda degli invii
 * in attesa o non riusciti (SdI, Sistema TS, email). Gli stati vengono dalle tabelle dei servizi stessi, così
 * non c'è un secondo registro da tenere allineato.
 */

export interface StatusInputs {
  pec: {
    active: boolean
    lastPollAt: string | null
    lastError: string | null
    lastErrorAt: string | null
  }
  lookupsActive: boolean
  tsActive: boolean
  backup: BackupSettings
}

const later = (a: string | null, b: string | null) => (!a ? b : !b ? a : a > b ? a : b)

function nextScheduled(name: 'istat' | 'indicepa', at: Date): Date {
  const last = lastScheduled(name, at)
  const next = new Date(last)
  if (name === 'indicepa') next.setDate(next.getDate() + 1)
  else next.setMonth(next.getMonth() + 1)
  return next
}

export function systemStatus(database: AppDatabase, inputs: StatusInputs): SystemStatus {
  const { db } = database
  const runs = listRuns(database)
  const at = new Date()
  const scheduled: ScheduledRun[] = []

  const p = inputs.pec
  const pecLast = later(p.lastPollAt, p.lastErrorAt)
  scheduled.push({
    name: 'pec-poll',
    active: p.active,
    lastRunAt: pecLast,
    lastOkAt: p.lastPollAt,
    lastError: p.lastError,
    nextRunAt: p.active
      ? new Date(Math.max(at.getTime(), Date.parse(pecLast ?? at.toISOString()) + 10 * 60_000)).toISOString()
      : null,
  })

  for (const [job, name] of [
    ['lookups-indicepa', 'indicepa'],
    ['lookups-istat', 'istat'],
  ] as const) {
    const r = datasetRows(database, name)
    const lastOk = r?.origin === 'download' ? r.sourceDate : null
    scheduled.push({
      name: job,
      active: inputs.lookupsActive,
      lastRunAt: later(lastOk, r?.lastAttempt ?? null),
      lastOkAt: lastOk,
      lastError: r?.lastError && (!lastOk || (r.lastAttempt ?? '') > lastOk) ? r.lastError : null,
      nextRunAt: inputs.lookupsActive ? nextScheduled(name, at).toISOString() : null,
    })
  }

  const cert = runs.get('ts-certificate')
  scheduled.push({
    name: 'ts-certificate',
    active: inputs.tsActive,
    lastRunAt: cert?.lastRunAt ?? null,
    lastOkAt: cert?.lastOkAt ?? null,
    lastError: cert?.lastError ?? null,
    nextRunAt: inputs.tsActive ? (cert?.nextRunAt ?? null) : null,
  })

  const b = inputs.backup
  scheduled.push({
    name: 'backup',
    active: b.enabled && b.folder !== null,
    lastRunAt: later(b.lastBackupAt, b.lastErrorAt),
    lastOkAt: b.lastBackupAt,
    lastError: b.state === 'error' ? b.lastError : null,
    nextRunAt: b.nextBackupAt,
  })

  type QRow = {
    queue: 'sdi' | 'ts' | 'email'
    id: number
    status: 'queued' | 'failed'
    error: string | null
    at: string
    document_id: number
    kind: DocumentKind
    number: number | null
    year: number | null
    external_number: string | null
    contact: string | null
  }
  const contact = sql`COALESCE(NULLIF(json_extract(d.contact_snapshot, '$.name'), ''),
    trim(COALESCE(json_extract(d.contact_snapshot, '$.firstName'), '') || ' ' || COALESCE(json_extract(d.contact_snapshot, '$.lastName'), '')))`
  // Solo l'ultimo invio di ogni documento: uno non riuscito e poi rifatto non è più un problema.
  const rows = db.all<QRow>(sql`
    SELECT 'sdi' AS queue, s.id, CASE WHEN s.status = 'queued' THEN 'queued' ELSE 'failed' END AS status,
           s.message AS error, s.status_at AS at, d.id AS document_id, d.kind, d.number, d.year,
           d.external_number, ${contact} AS contact
    FROM sdi_submissions s JOIN documents d ON d.id = s.document_id
    WHERE s.status IN ('queued', 'failed')
      AND s.id = (SELECT max(x.id) FROM sdi_submissions x WHERE x.document_id = s.document_id)
    UNION ALL
    SELECT 'ts', t.id, t.status, COALESCE(t.error, json_extract(t.messages, '$[0].description')),
           COALESCE(t.completed_at, t.created_at), d.id, d.kind, d.number, d.year, d.external_number, ${contact}
    FROM ts_submissions t JOIN documents d ON d.id = t.document_id
    WHERE t.status IN ('queued', 'failed')
      AND t.id = (SELECT max(x.id) FROM ts_submissions x WHERE x.document_id = t.document_id)
    UNION ALL
    SELECT 'email', e.id, e.status, e.error, e.created_at, d.id, d.kind, d.number, d.year, d.external_number,
           ${contact}
    FROM document_emails e JOIN documents d ON d.id = e.document_id
    WHERE e.status IN ('queued', 'failed')
    ORDER BY at DESC
    LIMIT 100
  `)
  const what = { sdi: 'Invio allo SdI', ts: 'Sistema TS', email: 'Email' } as const
  const queue: QueueItem[] = rows.map((r) => {
    const num =
      r.number !== null
        ? `${KINDS[r.kind].prefix ? `${KINDS[r.kind].prefix} ` : ''}${r.number}/${r.year}`
        : (r.external_number ?? '')
    return {
      queue: r.queue,
      id: r.id,
      status: r.status,
      title: `${what[r.queue]} · ${KINDS[r.kind].label} ${num}${r.contact ? ` · ${r.contact}` : ''}`,
      error: r.error,
      at: r.at,
      link: `/documenti/${KINDS[r.kind].slug}/${r.document_id}`,
      actions: r.queue === 'email' && r.status === 'failed',
    }
  })

  const counts = db.get<{ documents: number; contacts: number }>(sql`
    SELECT (SELECT count(*) FROM documents WHERE status = 'issued') AS documents,
           (SELECT count(*) FROM contacts) AS contacts
  `) ?? { documents: 0, contacts: 0 }

  return { scheduled, queue, counts }
}

/** Ultime righe del log (al massimo 256 KB letti dalla fine del file). */
export function tailLog(path: string, maxLines = 300): string[] {
  if (!existsSync(path)) return []
  const size = statSync(path).size
  const length = Math.min(size, 256 * 1024)
  const buf = Buffer.alloc(length)
  const fd = openSync(path, 'r')
  try {
    readSync(fd, buf, 0, length, size - length)
  } finally {
    closeSync(fd)
  }
  const lines = buf.toString('utf8').split(/\r?\n/).filter(Boolean)
  if (length < size) lines.shift() // la prima riga è tagliata a metà
  return lines.slice(-maxLines)
}
