// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import YearFigures from './YearFigures.vue'

const base = {
  year: 2026,
  toCollect: '0.00',
  overdue: '0.00',
  revenue: '0.00',
  collected: '0.00',
  expenses: '0.00',
  receivablesAvailable: true,
}

describe('YearFigures', () => {
  it("mostra le uscite dell'anno accanto a fatturato e incassato", () => {
    const text = mount(YearFigures, { props: { figures: { ...base, expenses: '1234.50' } } }).text()
    expect(text).toContain('Uscite 2026')
    expect(text).toContain('€ 1.234,50')
    expect(text).toContain('Niente di scaduto')
  })

  it('evidenzia la parte scaduta del credito', () => {
    const w = mount(YearFigures, {
      props: { figures: { ...base, toCollect: '8915.60', overdue: '3240.00' } },
    })
    expect(w.text()).toContain('Da incassare')
    expect(w.text()).toContain('€ 8.915,60')
    expect(w.text()).toContain('di cui € 3.240,00 scaduti')
  })

  it('senza registrazione degli incassi non mostra crediti inventati', () => {
    const text = mount(YearFigures, {
      props: { figures: { ...base, revenue: '1000.00', receivablesAvailable: false } },
    }).text()
    expect(text).toContain('€ 1.000,00')
    expect(text).not.toContain('Niente di scaduto')
    expect(text).toContain('Arriva con la registrazione degli incassi')
  })
})
