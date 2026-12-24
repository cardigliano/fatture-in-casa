// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import type { TsClient, TsConnection, TsOutcome } from './client'
import type { TsDocumentId, TsRequest } from './request'

/**
 * Sistema TS finto per sviluppo e test end-to-end (FIC_FAKE_SERVICES): ricorda i documenti inseriti e risponde
 * come il servizio vero (S017 documento già presente, S022 documento non trovato). Nessuna rete.
 */
export class FakeTsClient implements TsClient {
  private readonly stored = new Set<string>()
  private protocol = 99_000_000_000_000_000n
  calls: TsRequest[] = []

  constructor(private readonly delayMs = 50) {}

  private key = (id: TsDocumentId) => `${id.vatNumber}|${id.date}|${id.device}|${id.number}`

  async send(_c: TsConnection, r: TsRequest): Promise<TsOutcome> {
    this.calls.push(r)
    await new Promise((ok) => setTimeout(ok, this.delayMs))
    const reject = (code: string, description: string): TsOutcome => ({
      status: 'rejected',
      protocol: null,
      messages: [{ code, description, type: 'E' }],
      error: null,
    })
    const id = r.operation === 'cancel' ? r.target : r.expense?.id
    if (!id) return reject('S000', 'RICHIESTA INCOMPLETA')
    const key = this.key(id)
    if (r.operation === 'insert' || r.operation === 'refund') {
      if (this.stored.has(key)) return reject('S017', "DOCUMENTO GIA' PRESENTE")
      if (r.operation === 'refund' && r.target && !this.stored.has(this.key(r.target)))
        return reject('S022', 'DOCUMENTO DA RIMBORSARE NON PRESENTE')
      this.stored.add(key)
    } else if (!this.stored.has(key)) return reject('S022', 'DOCUMENTO NON PRESENTE')
    else if (r.operation === 'cancel') this.stored.delete(key)
    this.protocol += 1n
    return { status: 'accepted', protocol: String(this.protocol), messages: [], error: null }
  }
}
