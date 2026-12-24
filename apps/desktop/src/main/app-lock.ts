// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { powerMonitor } from 'electron'
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Blocco dell'app dopo un periodo di inattività. Vale solo quando i dati sono protetti dalla password dell'app
 * (db-key.ts). I minuti stanno in blocco.json accanto al database: li usa il processo principale, non il core.
 */

export const AUTO_LOCK_CHOICES = [1, 5, 10, 15, 30, 60] as const
export const AUTO_LOCK_DEFAULT = 10
const CHECK_SECONDS = 5

const settingsFile = (dataDir: string) => join(dataDir, 'blocco.json')
const isChoice = (v: unknown): v is number => (AUTO_LOCK_CHOICES as readonly unknown[]).includes(v)

/** null = mai: anche quando il file non c'è, per chi usa la password solo perché manca il portachiavi. */
export function readAutoLock(dataDir: string): number | null {
  let text: string
  try {
    text = readFileSync(settingsFile(dataDir), 'utf8')
  } catch {
    return null
  }
  try {
    const minutes = (JSON.parse(text) as { autoLockMinutes?: unknown }).autoLockMinutes
    return minutes === null || isChoice(minutes) ? minutes : AUTO_LOCK_DEFAULT
  } catch {
    // File rovinato: meglio bloccare che restare aperti.
    return AUTO_LOCK_DEFAULT
  }
}

export function writeAutoLock(dataDir: string, minutes: unknown): void {
  if (minutes !== null && !isChoice(minutes)) throw new Error('Durata non valida.')
  const file = settingsFile(dataDir)
  writeFileSync(`${file}.nuovo`, JSON.stringify({ autoLockMinutes: minutes }), { mode: 0o600 })
  renameSync(`${file}.nuovo`, file)
}

/** Un controllo: quando è avvenuto (ms) e da quanti secondi il computer era inattivo. */
export interface IdleCheck {
  at: number
  idle: number
}

/**
 * Vero se è ora di bloccare. Durante la sospensione i timer si fermano e al risveglio il sistema può contare
 * l'inattività da capo: un salto fra due controlli vale come inattività.
 */
export function shouldLock(prev: IdleCheck | null, now: IdleCheck, minutes: number): boolean {
  const limit = minutes * 60
  if (now.idle >= limit) return true
  if (!prev) return false
  const gap = (now.at - prev.at) / 1000
  return gap > CHECK_SECONDS * 3 && prev.idle + gap >= limit
}

export class IdleLock {
  private prev: IdleCheck | null = null
  private lastAppActivity = Date.now()
  private activeSince = Date.now()
  private systemIdleWorks = process.platform !== 'linux'

  constructor(
    /** Minuti di inattività ammessi; null se ora non c'è niente da bloccare. */
    private readonly minutes: () => number | null,
    private readonly lock: () => void,
  ) {}

  start(): void {
    setInterval(() => this.check(), CHECK_SECONDS * 1000)
  }

  appActivity(): void {
    this.lastAppActivity = Date.now()
  }

  check(): void {
    const minutes = this.minutes()
    const at = Date.now()
    if (minutes === null) {
      this.prev = null
      this.activeSince = at
      return
    }
    const system = powerMonitor.getSystemIdleTime()
    if (system > 0) this.systemIdleWorks = true
    // Alcuni desktop Linux (Wayland) non dicono l'inattività e rispondono sempre 0: si guarda l'uso dell'app.
    const idle = this.systemIdleWorks ? system : (at - this.lastAppActivity) / 1000
    // Lo sblocco con l'impronta non conta come uso di tastiera o mouse: si riparte da lì.
    const now = { at, idle: Math.min(idle, (at - this.activeSince) / 1000) }
    const due = shouldLock(this.prev, now, minutes)
    this.prev = due ? null : now
    if (due) this.lock()
  }
}
