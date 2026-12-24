// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import type { ScheduledJob } from '@fic/shared'
import type { AppDatabase } from './db/connection'
import { scheduledRuns } from './db/schema'
import { now } from './errors'

/** Esito dell'ultimo giro di un lavoro pianificato, per la pagina Sistema (SPECS §23, §24). */
export function recordRun(
  { db }: AppDatabase,
  name: ScheduledJob,
  outcome: { error?: string | null; nextRunAt?: string | null; at?: string },
): void {
  const at = outcome.at ?? now()
  const values = {
    lastRunAt: at,
    lastError: outcome.error ?? null,
    nextRunAt: outcome.nextRunAt ?? null,
    ...(outcome.error ? {} : { lastOkAt: at }),
  }
  db.insert(scheduledRuns)
    .values({ name, ...values })
    .onConflictDoUpdate({ target: scheduledRuns.name, set: values })
    .run()
}

export function listRuns({ db }: AppDatabase): Map<string, typeof scheduledRuns.$inferSelect> {
  return new Map(
    db
      .select()
      .from(scheduledRuns)
      .all()
      .map((r) => [r.name, r]),
  )
}
