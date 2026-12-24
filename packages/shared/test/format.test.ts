// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it } from 'vitest'
import { formatDecimal, formatEuro } from '../src/format'

describe('formatEuro', () => {
  it.each([
    ['0.00', '€ 0,00'],
    ['8915.60', '€ 8.915,60'],
    ['1234567.5', '€ 1.234.567,50'],
    ['-12.00', '−€ 12,00'],
    ['007.10', '€ 7,10'],
  ])('%s → %s', (input, out) => expect(formatEuro(input)).toBe(out))

  it('rifiuta valori non numerici', () => expect(() => formatEuro('1,5')).toThrow())
})

describe('formatDecimal', () => {
  it.each([
    ['0.335', 2, '0,335'],
    ['1234.5', 2, '1.234,50'],
    ['2.50000000', 0, '2,5'],
    ['3', 0, '3'],
  ] as const)('%s (min %i) → %s', (v, min, out) => expect(formatDecimal(v, min)).toBe(out))
})
