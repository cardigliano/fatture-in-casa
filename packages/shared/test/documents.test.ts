// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it } from 'vitest'
import { displayNumber } from '../src/documents'

describe('displayNumber', () => {
  it.each([
    ['invoice', 1, 'number_year', '1/2026'],
    ['invoice', 1, 'year_number', '2026-001'],
    ['invoice', 45, 'year_number', '2026-045'],
    ['invoice', 1234, 'year_number', '2026-1234'],
    ['self_invoice', 3, 'number_year', 'AF 3/2026'],
    ['self_invoice', 3, 'year_number', 'AF 2026-003'],
  ] as const)('%s n. %d, formato %s: %s', (kind, number, format, expected) =>
    expect(displayNumber(kind, number, 2026, format)).toBe(expected),
  )

  it('senza numero (bozza) nessun numero da mostrare', () => {
    expect(displayNumber('invoice', null, 2026, 'year_number')).toBeNull()
  })
})
