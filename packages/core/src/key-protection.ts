// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto'

/**
 * Protezione della chiave del database con una password dell'app: per chi attiva il blocco dell'app e per i
 * sistemi senza un portachiavi vero (Linux senza GNOME Keyring o KWallet, dove Electron ripiega su una chiave
 * fissa). Chiave
 * derivata con scrypt, cifratura AES-256-GCM: una password sbagliata non decifra e non lascia indizi.
 * Modulo senza Electron, usato dal processo principale e provato con i test del core.
 */

/** Formato di db.key. v1 (prime versioni dell'app): { v: 1, protected, data }. */
export type KeyFile =
  | { v: 1; protected: boolean; data: string }
  | { v: 2; protection: 'os'; data: string }
  | { v: 2; protection: 'none'; data: string }
  | {
      v: 2
      protection: 'password'
      /** Chiave cifrata (base64). */
      data: string
      kdf: { name: 'scrypt'; salt: string; N: number; r: number; p: number }
      iv: string
      tag: string
      /** Solo macOS, con Touch ID attivo: la stessa chiave cifrata con il portachiavi del sistema (base64). */
      touchId?: string
    }

export type PasswordKeyFile = Extract<KeyFile, { protection: 'password' }>

/** Costo di scrypt: circa 64 MB e un decimo di secondo su un portatile; rende lenti i tentativi a caso. */
const N = 2 ** 16
const R = 8
const P = 1
export const APP_PASSWORD_MIN = 8

export class WrongPasswordError extends Error {
  constructor() {
    super('Password sbagliata.')
  }
}

function derive(password: string, salt: Buffer, n = N, r = R, p = P): Buffer {
  return scryptSync(password.normalize('NFC'), salt, 32, { N: n, r, p, maxmem: 256 * 1024 * 1024 })
}

export function wrapWithPassword(key: string, password: string): PasswordKeyFile {
  if (password.length < APP_PASSWORD_MIN)
    throw new Error(`La password deve avere almeno ${APP_PASSWORD_MIN} caratteri.`)
  const salt = randomBytes(16)
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', derive(password, salt), iv)
  const data = Buffer.concat([cipher.update(key, 'utf8'), cipher.final()])
  return {
    v: 2,
    protection: 'password',
    data: data.toString('base64'),
    kdf: { name: 'scrypt', salt: salt.toString('base64'), N, r: R, p: P },
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
  }
}

export function unwrapWithPassword(file: PasswordKeyFile, password: string): string {
  const { salt, N: n, r, p } = file.kdf
  const decipher = createDecipheriv(
    'aes-256-gcm',
    derive(password, Buffer.from(salt, 'base64'), n, r, p),
    Buffer.from(file.iv, 'base64'),
  )
  decipher.setAuthTag(Buffer.from(file.tag, 'base64'))
  try {
    const key = Buffer.concat([decipher.update(Buffer.from(file.data, 'base64')), decipher.final()]).toString(
      'utf8',
    )
    if (!/^[0-9a-f]{64}$/.test(key)) throw new WrongPasswordError()
    return key
  } catch {
    throw new WrongPasswordError()
  }
}

export function parseKeyFile(text: string): KeyFile {
  const f = JSON.parse(text) as KeyFile
  if (f.v === 1 && typeof f.protected === 'boolean' && typeof f.data === 'string') return f
  if (f.v === 2 && ['os', 'none', 'password'].includes(f.protection) && typeof f.data === 'string') return f
  throw new Error('File della chiave del database non riconosciuto.')
}
