// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrations, type Migration } from './migrations'
import * as schema from './schema'

export interface OpenOptions {
  /** Percorso del file, o ':memory:' nei test. */
  path: string
  /** Chiave di cifratura (hex). Senza chiave il database resta in chiaro: solo sviluppo e test. */
  key?: string | undefined
  /** Attesa massima per il blocco di scrittura di un'altra connessione (ms). */
  busyTimeoutMs?: number
}

export type Sqlite = Database.Database

export function openDatabase({ path, key, busyTimeoutMs = 5000 }: OpenOptions) {
  if (key && !/^[0-9a-f]{64}$/.test(key)) throw new Error('Chiave del database non valida')
  const sqlite = new Database(path)
  try {
    if (key) {
      sqlite.pragma(`cipher='sqlcipher'`)
      sqlite.pragma(`legacy=4`)
      sqlite.pragma(`key="x'${key}'"`)
    }
    // Prima lettura: con una chiave sbagliata fallisce qui, non più avanti.
    sqlite.prepare('SELECT count(*) FROM sqlite_master').get()
  } catch (err) {
    // Il file non resta aperto: su Windows un file aperto non si può spostare né cancellare.
    sqlite.close()
    throw err
  }
  sqlite.pragma('journal_mode = WAL')
  sqlite.pragma('foreign_keys = ON')
  sqlite.pragma(`busy_timeout = ${busyTimeoutMs}`)
  migrate(sqlite, migrations)
  return { sqlite, db: drizzle(sqlite, { schema }), encrypted: Boolean(key) }
}

export function schemaVersion(sqlite: Sqlite): number {
  return sqlite.pragma('user_version', { simple: true }) as number
}

export function migrate(sqlite: Sqlite, list: Migration[]): void {
  const current = schemaVersion(sqlite)
  const latest = list.at(-1)?.version ?? 0
  if (current > latest) {
    throw new Error(
      `Il database è stato aperto da una versione più recente dell'app (schema ${current}, questa versione arriva a ${latest}). Aggiorna Fatture in Casa.`,
    )
  }
  for (const m of list) {
    if (m.version <= current) continue
    // Ricostruire una tabella con le chiavi esterne attive cancellerebbe a cascata le righe collegate:
    // si spengono (fuori dalla transazione, come vuole SQLite) e si verifica l'integrità prima del commit.
    if (m.rebuildsTables) sqlite.pragma('foreign_keys = OFF')
    try {
      sqlite
        .transaction(() => {
          sqlite.exec(m.sql)
          if (m.rebuildsTables) {
            const broken = sqlite.pragma('foreign_key_check') as unknown[]
            if (broken.length)
              throw new Error(`Migrazione ${m.version}: riferimenti non validi dopo la ricostruzione.`)
          }
          sqlite.pragma(`user_version = ${m.version}`)
        })
        .immediate()
    } finally {
      if (m.rebuildsTables) sqlite.pragma('foreign_keys = ON')
    }
  }
}

export type AppDatabase = ReturnType<typeof openDatabase>
