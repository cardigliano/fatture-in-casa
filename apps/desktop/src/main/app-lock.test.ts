// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const sys = vi.hoisted(() => ({ touchId: true, idle: 0 }))
vi.mock('electron', () => ({
  // Un "portachiavi" riconoscibile: basta per vedere cosa finisce nel file.
  safeStorage: {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => 'gnome_libsecret',
    encryptString: (s: string) => Buffer.from(`os:${Buffer.from(s).toString('base64')}`),
    decryptString: (b: Buffer) => Buffer.from(b.toString().slice(3), 'base64').toString(),
  },
  systemPreferences: { canPromptTouchID: () => sys.touchId },
  powerMonitor: { getSystemIdleTime: () => sys.idle },
}))

import { AUTO_LOCK_DEFAULT, IdleLock, readAutoLock, shouldLock, writeAutoLock } from './app-lock'
import { DbKeyStore } from './db-key'

let dir: string
const platform = process.platform
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'fic-lock-'))
  Object.assign(sys, { touchId: true, idle: 0 })
  Object.defineProperty(process, 'platform', { value: 'darwin' })
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
  Object.defineProperty(process, 'platform', { value: platform })
  vi.useRealTimers()
})

describe('blocco con password e Touch ID', () => {
  const setup = () => {
    const store = new DbKeyStore(dir, () => {})
    const loaded = store.load()
    if (!('key' in loaded)) throw new Error('chiave attesa')
    store.setPassword(null, 'una password lunga')
    return { store, key: loaded.key }
  }
  const file = () => JSON.parse(readFileSync(join(dir, 'db.key'), 'utf8')) as Record<string, unknown>

  it('attivare il blocco conserva la chiave e la chiede a ogni avvio', () => {
    const { store, key } = setup()
    expect(new DbKeyStore(dir, () => {}).load()).toEqual({ need: 'unlock' })
    expect(store.unlock('una password lunga')).toBe(key)
    expect(() => store.unlock('sbagliata!')).toThrow('Password sbagliata.')
    // Senza Touch ID nel portachiavi non resta nessuna copia.
    expect(file()).not.toHaveProperty('touchId')
    expect(() => store.unlockAfterTouchId()).toThrow('Touch ID non è attivo.')
  })

  it('Touch ID si attiva solo con la password giusta e resta dopo il cambio di password', () => {
    const { store, key } = setup()
    expect(() => store.setTouchId(true, 'sbagliata!')).toThrow('Password sbagliata.')
    expect(store.status().touchId.enabled).toBe(false)
    store.setTouchId(true, 'una password lunga')
    expect(store.unlockAfterTouchId()).toBe(key)
    store.setPassword('una password lunga', 'un’altra password')
    expect(store.unlockAfterTouchId()).toBe(key)
    expect(store.unlock('un’altra password')).toBe(key)
  })

  it('spegnere Touch ID toglie la copia della chiave', () => {
    const { store } = setup()
    store.setTouchId(true, 'una password lunga')
    store.setTouchId(false, '')
    expect(file()).not.toHaveProperty('touchId')
    expect(store.load()).toEqual({ need: 'unlock' })
  })

  it('senza sensore Touch ID non si attiva', () => {
    const { store } = setup()
    sys.touchId = false
    expect(() => store.setTouchId(true, 'una password lunga')).toThrow('non è disponibile')
  })

  it('disattivare il blocco riporta la stessa chiave nel portachiavi', () => {
    const { store, key } = setup()
    expect(() => store.useOs('sbagliata!')).toThrow('Password sbagliata.')
    store.useOs('una password lunga')
    expect(store.load()).toEqual({ key })
  })
})

describe('inattività', () => {
  it('legge e scrive i minuti; un file rovinato vale il valore predefinito', () => {
    expect(readAutoLock(dir)).toBeNull()
    writeAutoLock(dir, 5)
    expect(readAutoLock(dir)).toBe(5)
    writeAutoLock(dir, null)
    expect(readAutoLock(dir)).toBeNull()
    expect(() => writeAutoLock(dir, 7)).toThrow('Durata non valida.')
    writeFileSync(join(dir, 'blocco.json'), '{')
    expect(readAutoLock(dir)).toBe(AUTO_LOCK_DEFAULT)
  })

  it('blocca al limite, e dopo una sospensione anche se il sistema riparte da zero', () => {
    expect(shouldLock(null, { at: 0, idle: 299 }, 5)).toBe(false)
    expect(shouldLock(null, { at: 0, idle: 300 }, 5)).toBe(true)
    expect(shouldLock({ at: 0, idle: 0 }, { at: 600_000, idle: 0 }, 5)).toBe(true)
    expect(shouldLock({ at: 0, idle: 0 }, { at: 60_000, idle: 0 }, 5)).toBe(false)
    // Controlli regolari: l'attività azzera il conto.
    expect(shouldLock({ at: 0, idle: 298 }, { at: 5_000, idle: 0 }, 5)).toBe(false)
  })

  it('dopo lo sblocco non si riblocca subito, anche se il sistema risulta ancora inattivo', () => {
    vi.useFakeTimers()
    let locked = false
    let locks = 0
    const idle = new IdleLock(
      () => (locked ? null : 1),
      () => {
        locked = true
        locks++
      },
    )
    idle.start()
    sys.idle = 1000
    vi.advanceTimersByTime(60_000)
    expect(locks).toBe(1)
    vi.advanceTimersByTime(300_000)
    locked = false
    vi.advanceTimersByTime(30_000)
    expect(locks).toBe(1)
    vi.advanceTimersByTime(60_000)
    expect(locks).toBe(2)
  })

  it('Linux senza inattività di sistema: conta l’uso dell’app', () => {
    Object.defineProperty(process, 'platform', { value: 'linux' })
    vi.useFakeTimers()
    const lock = vi.fn()
    const idle = new IdleLock(() => 1, lock)
    idle.start()
    vi.advanceTimersByTime(50_000)
    idle.appActivity()
    vi.advanceTimersByTime(50_000)
    expect(lock).not.toHaveBeenCalled()
    vi.advanceTimersByTime(15_000)
    expect(lock).toHaveBeenCalled()
  })
})
