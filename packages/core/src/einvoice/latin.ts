// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

/**
 * Lo schema FatturaPA ammette nei testi solo i caratteri Basic Latin e Latin-1 Supplement
 * (`[\p{IsBasicLatin}\p{IsLatin-1Supplement}]`); numeri di documento e civici solo Basic Latin.
 * Un "€" o un apostrofo tipografico in una descrizione fanno scartare la fattura: si sostituiscono con
 * l'equivalente ammesso. Quello che non ha un equivalente viene segnalato, mai tolto in silenzio.
 */

const REPLACEMENTS: Record<string, string> = {
  '\u2018': "'", // ‘
  '\u2019': "'", // ’
  '\u201A': "'", // ‚
  '\u201B': "'",
  '\u2032': "'", // ′
  '\u201C': '"', // “
  '\u201D': '"', // ”
  '\u201E': '"', // „
  '\u2033': '"', // ″
  '\u2013': '-', // –
  '\u2014': '-', // —
  '\u2012': '-',
  '\u2212': '-', // −
  '\u2010': '-',
  '\u2011': '-',
  '\u2026': '...', // …
  '\u20AC': 'EUR', // €
  '\u2022': '-', // •
  '\u00A0': ' ', // spazio non separabile: è Latin-1, ma lo SdI lo tratta male nelle ricerche
  '\u202F': ' ',
  '\u2009': ' ',
  '\u2002': ' ',
  '\u2003': ' ',
  '\u200B': '',
  '\uFEFF': '',
  '\u2122': '(TM)', // ™
  '\u0152': 'OE', // Œ
  '\u0153': 'oe', // œ
  '\u0141': 'L', // Ł
  '\u0142': 'l', // ł
  '\u0110': 'D', // Đ
  '\u0111': 'd', // đ
  '\u0131': 'i', // ı
}

const isLatin1 = (c: string) => (c.codePointAt(0) ?? 0) <= 0xff
const isBasicLatin = (c: string) => (c.codePointAt(0) ?? 0) <= 0x7f
// Caratteri di controllo: vietati in XML 1.0 (tranne tab e a capo) e comunque senza senso in fattura.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g

export interface LatinResult {
  text: string
  /** Caratteri senza equivalente ammesso, nell'ordine in cui compaiono, senza ripetizioni. */
  unsupported: string[]
}

function convert(input: string, allowed: (c: string) => boolean): LatinResult {
  const unsupported: string[] = []
  let out = ''
  for (const ch of input.replace(CONTROL, '').replace(/\r\n?/g, '\n')) {
    if (allowed(ch)) {
      out += ch
      continue
    }
    const mapped = REPLACEMENTS[ch]
    if (mapped !== undefined && [...mapped].every(allowed)) {
      out += mapped
      continue
    }
    // Lettere accentate fuori da Latin-1 (ő, č, ș…): si toglie il segno diacritico.
    const stripped = ch.normalize('NFKD').replace(/\p{M}/gu, '')
    if (stripped && [...stripped].every(allowed)) {
      out += stripped
      continue
    }
    if (!unsupported.includes(ch)) unsupported.push(ch)
  }
  return { text: out, unsupported }
}

/** Testi liberi: nomi, indirizzi, descrizioni, causale. */
export const toLatin1 = (s: string) => convert(s, isLatin1)
/** Campi che lo schema limita a Basic Latin: numero del documento, civico, telefono. */
export const toBasicLatin = (s: string) => convert(s, isBasicLatin)
