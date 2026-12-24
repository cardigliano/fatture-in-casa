// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { splitViesAddress, type ViesClient, type ViesResult } from './vies'

/**
 * VIES finto per sviluppo e test end-to-end: nessuna chiamata alla Commissione europea.
 * Partite IVA inventate con la cifra di controllo giusta.
 */
const KNOWN: Record<string, { name: string | null; address: string | null }> = {
  IT12345678903: { name: 'ROSSI IMPIANTI SRL', address: 'VIA PO 2/B \n10124 TORINO TO\n' },
  IT80012345678: { name: 'COMUNE DI ESEMPIO', address: 'PIAZZA DEL MUNICIPIO 1 \n00100 ROMA RM\n' },
  // Alcuni paesi non comunicano nome e indirizzo.
  DE123456789: { name: null, address: null },
}

export class FakeViesClient implements ViesClient {
  check(country: string, vatNumber: string): Promise<ViesResult> {
    if (vatNumber === '00000000000') return Promise.resolve({ status: 'busy' })
    const hit = KNOWN[`${country}${vatNumber}`]
    if (!hit) return Promise.resolve({ status: 'not_found' })
    return Promise.resolve({
      status: 'valid',
      name: hit.name,
      address: hit.address ? splitViesAddress(hit.address, country) : null,
      rawAddress: hit.address,
    })
  }
}
