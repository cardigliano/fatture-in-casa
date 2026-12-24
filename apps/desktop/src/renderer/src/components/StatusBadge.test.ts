// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import StatusBadge from './StatusBadge.vue'

describe('StatusBadge', () => {
  it('porta sempre etichetta e icona, non solo il colore', () => {
    const w = mount(StatusBadge, { props: { kind: 'sdi_discarded' } })
    expect(w.text()).toBe('Scartata')
    expect(w.find('svg').exists()).toBe(true)
  })
})
