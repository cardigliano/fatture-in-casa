// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import {
  APP_PASSWORD_MIN,
  parseKeyFile,
  unwrapWithPassword,
  wrapWithPassword,
  type KeyFile,
} from '@fic/core/key-protection'
import { safeStorage, systemPreferences } from 'electron'
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Chiave del database (64 cifre esadecimali), in db.key accanto al database.
 *
 * - **os**: cifrata con il portachiavi del sistema (Keychain su macOS, DPAPI su Windows, Secret Service su Linux).
 * - **password**: cifrata con la password dell'app, chiesta a ogni avvio. È il blocco dell'app, facoltativo dove
 *   c'è un portachiavi e obbligatorio dove manca: su Linux senza GNOME Keyring o KWallet Electron ripiega su
 *   `basic_text`, una chiave fissa uguale per tutti, che per l'app vale come nessuna protezione.
 *   Con Touch ID attivo (macOS) il file contiene anche una copia della chiave cifrata con il portachiavi, che l'app
 *   usa solo dopo l'impronta: è comoda quanto il portachiavi e protegge quanto il portachiavi, non di più.
 * - **none**: in chiaro. Solo con FIC_UNPROTECTED_KEY=1 (test automatici su Linux senza portachiavi), sempre
 *   segnalata nel log.
 */

export type KeyMode = 'os' | 'password' | 'none'
export type KeyNeed = 'create' | 'unlock'
export interface KeyStatus {
  mode: KeyMode | null
  /** Il portachiavi del sistema c'è e protegge davvero. */
  osAvailable: boolean
  /** Su Linux: il portachiavi scelto da Electron (gnome_libsecret, kwallet…, basic_text). */
  backend: string | null
  touchId: { available: boolean; enabled: boolean }
}

/** Vero se questo Mac può chiedere l'impronta adesso (sensore presente, impronte registrate). */
export function touchIdAvailable(): boolean {
  return process.platform === 'darwin' && systemPreferences.canPromptTouchID()
}

const unprotectedAllowed = () => process.env['FIC_UNPROTECTED_KEY'] === '1'

/** Vero se safeStorage protegge davvero la chiave (su Linux non con la chiave fissa di ripiego). */
export function osProtectionAvailable(): boolean {
  if (!safeStorage.isEncryptionAvailable()) return false
  if (process.platform !== 'linux') return true
  const backend = safeStorage.getSelectedStorageBackend()
  return backend !== 'basic_text' && backend !== 'unknown'
}

export class DbKeyStore {
  private readonly file: string
  /** Chiave in chiaro di un file da proteggere (v1 non protetto, o "none" senza il permesso): si conserva. */
  private pendingKey: string | null = null

  constructor(
    dataDir: string,
    private readonly log: (msg: string) => void,
  ) {
    this.file = join(dataDir, 'db.key')
  }

  private read(): KeyFile | null {
    return existsSync(this.file) ? parseKeyFile(readFileSync(this.file, 'utf8')) : null
  }

  /** Scrittura atomica: un'interruzione non lascia mai un file a metà (e quindi il database illeggibile). */
  private write(content: KeyFile): void {
    const tmp = `${this.file}.nuovo`
    writeFileSync(tmp, JSON.stringify(content), { mode: 0o600 })
    renameSync(tmp, this.file)
  }

  private writeOs(key: string): void {
    this.write({ v: 2, protection: 'os', data: safeStorage.encryptString(key).toString('base64') })
  }

  status(): KeyStatus {
    const f = this.read()
    const mode: KeyMode | null = !f ? null : f.v === 1 ? (f.protected ? 'os' : 'none') : f.protection
    return {
      mode,
      osAvailable: osProtectionAvailable(),
      backend:
        process.platform === 'linux' && safeStorage.isEncryptionAvailable()
          ? safeStorage.getSelectedStorageBackend()
          : null,
      touchId: {
        available: touchIdAvailable() && safeStorage.isEncryptionAvailable(),
        enabled: Boolean(f?.v === 2 && f.protection === 'password' && f.touchId),
      },
    }
  }

  /** La chiave, se si può avere senza chiedere nulla all'utente; altrimenti cosa chiedere. */
  load(): { key: string } | { need: KeyNeed } {
    const f = this.read()
    const os = osProtectionAvailable()
    if (!f) {
      const key = randomBytes(32).toString('hex')
      if (os) {
        this.writeOs(key)
        return { key }
      }
      if (unprotectedAllowed()) {
        this.log('Attenzione: FIC_UNPROTECTED_KEY=1, la chiave del database non è protetta.')
        this.write({ v: 2, protection: 'none', data: Buffer.from(key).toString('base64') })
        return { key }
      }
      this.pendingKey = key
      return { need: 'create' }
    }
    const osProtected = (f.v === 1 && f.protected) || (f.v === 2 && f.protection === 'os')
    if (osProtected) {
      if (!safeStorage.isEncryptionAvailable())
        throw new Error(
          'La chiave del database è protetta dal portachiavi del sistema, che ora non è disponibile. Sblocca o riattiva il portachiavi e riapri Fatture in Casa.',
        )
      return { key: safeStorage.decryptString(Buffer.from(f.data, 'base64')) }
    }
    if (f.v === 2 && f.protection === 'password') return { need: 'unlock' }
    // Chiave in chiaro (v1 dello sviluppo su Linux, o "none"): la si protegge appena si può, senza cambiarla.
    const key = Buffer.from(f.data, 'base64').toString('utf8')
    if (os) {
      this.writeOs(key)
      this.log('Chiave del database ora protetta dal portachiavi del sistema.')
      return { key }
    }
    if (unprotectedAllowed()) {
      this.log('Attenzione: FIC_UNPROTECTED_KEY=1, la chiave del database non è protetta.')
      return { key }
    }
    this.pendingKey = key
    return { need: 'create' }
  }

  /** Primo avvio senza portachiavi (o chiave in chiaro da proteggere): sceglie la password dell'app. */
  create(password: string): string {
    const key = this.pendingKey
    if (!key) throw new Error('Nessuna chiave da proteggere.')
    this.write(wrapWithPassword(key, password))
    this.pendingKey = null
    return key
  }

  /** Avvio con la password dell'app. Lancia WrongPasswordError se non è quella giusta. */
  unlock(password: string): string {
    const f = this.read()
    if (!f || f.v !== 2 || f.protection !== 'password')
      throw new Error('La chiave non è protetta da password.')
    return unwrapWithPassword(f, password)
  }

  /** La chiave dalla copia per Touch ID: chi chiama deve aver già ottenuto l'impronta. */
  unlockAfterTouchId(): string {
    const f = this.read()
    if (!f || f.v !== 2 || f.protection !== 'password' || !f.touchId)
      throw new Error('Touch ID non è attivo.')
    return safeStorage.decryptString(Buffer.from(f.touchId, 'base64'))
  }

  /** Attiva Touch ID (serve la password: la chiave si ricava da lì) o lo spegne togliendo la copia. */
  setTouchId(enabled: boolean, password: string): void {
    const f = this.read()
    if (!f || f.v !== 2 || f.protection !== 'password') throw new Error("Prima attiva il blocco dell'app.")
    if (!enabled) {
      const { touchId: _removed, ...rest } = f
      this.write(rest)
      return
    }
    const key = unwrapWithPassword(f, password)
    if (!this.status().touchId.available) throw new Error('Touch ID non è disponibile su questo computer.')
    this.write({ ...f, touchId: safeStorage.encryptString(key).toString('base64') })
  }

  /** Cambia la password (serve quella attuale) o passa alla password da un altro modo. */
  setPassword(current: string | null, next: string): void {
    const f = this.read()
    let key: string
    // La chiave non cambia: la copia per Touch ID resta valida.
    let touchId: string | undefined
    if (f?.v === 2 && f.protection === 'password') {
      key = unwrapWithPassword(f, current ?? '')
      touchId = f.touchId
    } else {
      const loaded = this.load()
      if (!('key' in loaded)) throw new Error('Chiave non disponibile.')
      key = loaded.key
    }
    if (next.length < APP_PASSWORD_MIN) throw new Error(`Almeno ${APP_PASSWORD_MIN} caratteri.`)
    this.write({ ...wrapWithPassword(key, next), ...(touchId ? { touchId } : {}) })
  }

  /** Spegne il blocco: dalla password al portachiavi del sistema, quando c'è (serve la password attuale). */
  useOs(current: string): void {
    if (!osProtectionAvailable()) throw new Error('Il portachiavi del sistema non è disponibile.')
    this.writeOs(this.unlock(current))
  }
}
