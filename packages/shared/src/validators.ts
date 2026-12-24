// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

/**
 * Controlli formali sui codici italiani (SPECS §5). Funzioni pure, usate da form, import e core.
 */

/** Partita IVA italiana: 11 cifre con cifra di controllo (anche codice fiscale delle società). */
export function isValidItalianVat(value: string): boolean {
  if (!/^\d{11}$/.test(value) || value === '00000000000') return false
  let sum = 0
  for (let i = 0; i < 10; i++) {
    let d = Number(value[i])
    if (i % 2 === 1) {
      d *= 2
      if (d > 9) d -= 9
    }
    sum += d
  }
  return (10 - (sum % 10)) % 10 === Number(value[10])
}

// Valori dei caratteri in posizione dispari (1ª, 3ª, …) per il carattere di controllo del CF.
const CF_ODD: Record<string, number> = {
  0: 1,
  1: 0,
  2: 5,
  3: 7,
  4: 9,
  5: 13,
  6: 15,
  7: 17,
  8: 19,
  9: 21,
  A: 1,
  B: 0,
  C: 5,
  D: 7,
  E: 9,
  F: 13,
  G: 15,
  H: 17,
  I: 19,
  J: 21,
  K: 2,
  L: 4,
  M: 18,
  N: 20,
  O: 11,
  P: 3,
  Q: 6,
  R: 8,
  S: 12,
  T: 14,
  U: 16,
  V: 10,
  W: 22,
  X: 25,
  Y: 24,
  Z: 23,
}
// Lettere ammesse al posto delle cifre nei codici omocodici.
const OMOCODIA = 'LMNPQRSTUV'
const CF_PERSON = new RegExp(
  `^[A-Z]{6}[0-9${OMOCODIA}]{2}[ABCDEHLMPRST][0-9${OMOCODIA}]{2}[A-Z][0-9${OMOCODIA}]{3}[A-Z]$`,
)

/** Codice fiscale di persona fisica: formato (con omocodia) e carattere di controllo. */
export function isValidPersonTaxCode(value: string): boolean {
  if (!CF_PERSON.test(value)) return false
  let sum = 0
  for (let i = 0; i < 15; i++) {
    const c = value[i] as string
    sum += i % 2 === 0 ? (CF_ODD[c] as number) : /\d/.test(c) ? Number(c) : c.charCodeAt(0) - 65
  }
  return String.fromCharCode(65 + (sum % 26)) === value[15]
}

/** Codice fiscale italiano: 16 caratteri per le persone, 11 cifre per società ed enti. */
export function isValidItalianTaxCode(value: string): boolean {
  return value.length === 11 ? isValidItalianVat(value) : isValidPersonTaxCode(value)
}

/** IBAN: struttura e controllo modulo 97 (ISO 13616). Per l'Italia anche la lunghezza (27). */
export function isValidIban(value: string): boolean {
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(value)) return false
  if (value.startsWith('IT') && value.length !== 27) return false
  const rearranged = value.slice(4) + value.slice(0, 4)
  let remainder = 0
  for (const ch of rearranged) {
    const n = /\d/.test(ch) ? ch : String(ch.charCodeAt(0) - 55)
    for (const digit of n) remainder = (remainder * 10 + Number(digit)) % 97
  }
  return remainder === 1
}

export const isValidItalianPostalCode = (v: string) => /^\d{5}$/.test(v)
export const isValidProvince = (v: string) => /^[A-Z]{2}$/.test(v)
export const isValidRecipientCode = (v: string) => /^[A-Z0-9]{7}$/.test(v)
export const isValidPaOfficeCode = (v: string) => /^[A-Z0-9]{6}$/.test(v)
// Volutamente semplice: un indirizzo con una sola @, un dominio con un punto, niente spazi.
export const isValidEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v) && v.length <= 256

/** Codici destinatario convenzionali che non identificano un destinatario reale (SPECS §15). */
export const CONVENTIONAL_RECIPIENT_CODES = ['0000000', 'XXXXXXX'] as const

/** Toglie spazi e prefisso paese da una partita IVA ("IT 012 345…" → "012345…"). */
export function normalizeVatNumber(value: string, country = 'IT'): string {
  const compact = value.replace(/[\s.-]/g, '').toUpperCase()
  const prefix = country === 'GR' ? 'EL' : country
  return compact.startsWith(prefix) ? compact.slice(prefix.length) : compact
}

/** Maiuscolo e senza spazi: codici fiscali, codici destinatario, IBAN, province. */
export function normalizeCode(value: string): string {
  return value.replace(/\s/g, '').toUpperCase()
}
