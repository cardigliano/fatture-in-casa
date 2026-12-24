// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it } from 'vitest'
import { resolveFeatures } from '../src/features'

describe('resolveFeatures', () => {
  it('professionista ordinario: cassa, ritenuta e parcella, niente TS', () => {
    const f = resolveFeatures({ activityType: 'professional', taxRegime: 'RF01' })
    expect(f).toMatchObject({ welfareFund: true, withholding: true, parcella: true, healthInvoices: false })
  })

  it('forfettario: niente ritenuta, nemmeno se attivata a mano', () => {
    const f = resolveFeatures({
      activityType: 'professional',
      taxRegime: 'RF19',
      overrides: { withholding: true },
    })
    expect(f.withholding).toBe(false)
    expect(f.flatRateVat).toBe(true)
  })

  it('sanitari: fattura sanitaria e Sistema TS', () => {
    for (const activityType of ['doctor', 'health_professional', 'veterinarian'] as const) {
      expect(resolveFeatures({ activityType, taxRegime: 'RF01' }).healthInvoices).toBe(true)
    }
  })

  it('impresa: cassa e ritenuta nascoste ma attivabili', () => {
    const f = resolveFeatures({ activityType: 'business', taxRegime: 'RF01' })
    expect(f.welfareFund).toBe(false)
    expect(
      resolveFeatures({ activityType: 'business', taxRegime: 'RF01', overrides: { welfareFund: true } })
        .welfareFund,
    ).toBe(true)
  })
})
