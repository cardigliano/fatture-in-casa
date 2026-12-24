// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import type { PosSettings } from '@fic/shared'
import { flushPromises, mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import PosSettingsCard from './PosSettingsCard.vue'

const settings: PosSettings = {
  kind: null,
  terminal: null,
  merchantCode: '',
  appId: '',
  hasApiKey: false,
  hasAffiliateKey: false,
  builtInAffiliate: true,
  verifiedAt: null,
  reader: null,
}
const callCore = vi.hoisted(() => vi.fn())
vi.mock('@/lib/core', async (original) => ({ ...(await original<object>()), callCore }))

const labels = async (over: Partial<PosSettings>) => {
  callCore.mockResolvedValue({ ...settings, ...over })
  const w = mount(PosSettingsCard)
  await flushPromises()
  return w.findAll('label').map((l) => l.text())
}

describe('PosSettingsCard', () => {
  it("chiede la Affiliate Key solo se l'app non la include", async () => {
    expect(await labels({})).toEqual([
      'Tipo di POS',
      'Codice esercente',
      'Chiave API segreta',
      'Codice del lettore',
    ])
    expect(await labels({ builtInAffiliate: false })).toEqual([
      'Tipo di POS',
      'Codice esercente',
      'Chiave API segreta',
      'Identificativo app',
      'Affiliate Key',
      'Codice del lettore',
    ])
  })

  it('POS sulla rete locale: indirizzo e porta al posto di SumUp', async () => {
    const terminal = { host: '192.168.1.50', port: '8000', terminalId: '' }
    expect(await labels({ kind: 'ecr17', terminal })).toEqual([
      'Tipo di POS',
      'Indirizzo IP del POS',
      'Porta del POS',
      'Codice terminale (facoltativo)',
    ])
  })
})
