// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import Decimal from 'decimal.js'

/**
 * Aritmetica decimale esatta per importi, quantità e aliquote. Mai number negli importi.
 * Arrotondamento commerciale (half-up), come richiesto per il riepilogo IVA FatturaPA.
 */
export const Dec = Decimal.clone({
  precision: 40,
  rounding: Decimal.ROUND_HALF_UP,
  toExpNeg: -30,
  toExpPos: 40,
})
export type Dec = InstanceType<typeof Dec>

export type DecimalInput = string | number | Dec

export const ZERO = new Dec(0)
export const HUNDRED = new Dec(100)

export function dec(v: DecimalInput): Dec {
  if (typeof v === 'string') {
    const s = v.trim()
    if (!/^-?\d+(\.\d+)?$/.test(s)) throw new Error(`Numero non valido: "${v}"`)
    return new Dec(s)
  }
  return new Dec(v)
}

/** Arrotonda ai centesimi, half-up. */
export function cents(v: Dec): Dec {
  return v.toDecimalPlaces(2, Dec.ROUND_HALF_UP)
}

/** Stringa con esattamente due decimali, per il confine RPC e per l'XML. */
export function toAmount(v: Dec): string {
  return cents(v).toFixed(2)
}

/** percentuale di base, arrotondata ai centesimi: pct("22", "100.00") = 22.00 */
export function percentOf(rate: DecimalInput, base: Dec): Dec {
  return cents(dec(rate).times(base).dividedBy(HUNDRED))
}

export function sum(values: Iterable<Dec>): Dec {
  let total = ZERO
  for (const v of values) total = total.plus(v)
  return total
}

/** Accetta un numero scritto all'italiana ("1.234,5") o all'inglese ("1234.5"); restituisce la forma canonica o null. */
export function parseItalianNumber(input: string): string | null {
  const s = input.trim().replace(/\s/g, '')
  if (s === '') return null
  let normalized: string
  if (s.includes(',')) normalized = s.replace(/\./g, '').replace(',', '.')
  else if (/^-?\d{1,3}(\.\d{3})+$/.test(s)) normalized = s.replace(/\./g, '')
  else normalized = s
  return /^-?\d+(\.\d+)?$/.test(normalized) ? new Dec(normalized).toFixed() : null
}
