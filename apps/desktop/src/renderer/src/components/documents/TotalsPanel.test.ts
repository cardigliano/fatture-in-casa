// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import TotalsPanel from './TotalsPanel.vue'

const totals = {
  taxable: '859.70',
  tax: '178.46',
  total: '1038.16',
  net: '875.92',
  welfareAmount: '31.20',
  withholdingAmount: '162.24',
  vatSummary: [
    { rate: '22.00', nature: null, taxable: '811.20', tax: '178.46' },
    { rate: '0.00', nature: 'N1', taxable: '48.50', tax: '0.00' },
  ],
}

describe('TotalsPanel', () => {
  it('mostra le percentuali intere senza perdere zeri', () => {
    const text = mount(TotalsPanel, {
      props: { totals, currency: 'EUR', welfare: { type: 'TC22', rate: '4' }, withholdingRate: '20' },
    }).text()
    expect(text).toContain("Ritenuta d'acconto 20%")
    expect(text).toContain('Rivalsa INPS 4%')
    expect(text).toContain('IVA 22% su € 811,20')
    expect(text).toContain('Netto a pagare€ 875,92')
  })

  it('percentuali con decimali', () => {
    const text = mount(TotalsPanel, {
      props: { totals, currency: 'EUR', welfare: { type: 'TC21', rate: '2.50' }, withholdingRate: '11.5' },
    }).text()
    expect(text).toContain('ENPAP 2,5%')
    expect(text).toContain("Ritenuta d'acconto 11,5%")
  })
})
