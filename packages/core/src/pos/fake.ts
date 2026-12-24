// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import type { PosReader } from '@fic/shared'
import {
  PosError,
  type PosCheckout,
  type PosCredentials,
  type PosOutcome,
  type PosProvider,
} from './provider'

interface FakeCheckout {
  id: string
  reference: string
  amount: number
  startedAt: number
  outcome: PosOutcome
}

/**
 * POS finto per sviluppo e test (FIC_FAKE_SERVICES), senza rete. Il pagamento riesce da solo dopo poco, tranne:
 * 42,51 rifiutato (fondi insufficienti), importi che finiscono in ,99 in attesa finché non si annullano.
 * I test possono decidere l'esito con settle() e simulare guasti con loseResponse e offline.
 */
export class FakePosProvider implements PosProvider {
  readonly checkouts: FakeCheckout[] = []
  loseResponse = false
  offline = false
  /** Annullamento arrivato tardi: il cliente aveva già pagato. */
  paidBeforeCancel = false
  private paired: PosReader | null = null

  constructor(private readonly payAfterMs: number | null = 1500) {}

  private online(): void {
    if (this.offline) throw new PosError('SumUp non è raggiungibile: controlla la connessione.', 'rejected')
  }

  settle(status: 'successful' | 'failed' | 'cancelled', checkout = this.checkouts.at(-1)!): void {
    checkout.outcome =
      status === 'successful'
        ? {
            status,
            transactionId: `tx-${checkout.id}`,
            transactionCode: `TPROVA${this.checkouts.indexOf(checkout) + 1}`,
            amount: checkout.amount,
            currency: 'EUR',
            paidAt: new Date().toISOString(),
          }
        : { status, reason: status === 'failed' ? 'Insufficient funds' : null }
  }

  async verify(c: PosCredentials): Promise<void> {
    this.online()
    if (c.apiKey === 'sbagliata') throw new PosError('SumUp non accetta la chiave API.', 'rejected', 401)
  }

  async pair(_c: PosCredentials, code: string, name: string): Promise<PosReader> {
    this.online()
    if (code === 'SCADUTO00') throw new PosError('Codice non valido o scaduto.', 'rejected', 404)
    this.paired = { id: 'rdr_prova', name, model: 'virtual-solo', status: 'processing', virtual: true }
    return this.paired
  }

  async reader(): Promise<PosReader> {
    this.online()
    if (!this.paired) throw new PosError('Lettore non trovato.', 'rejected', 404)
    this.paired = { ...this.paired, status: 'paired' }
    return this.paired
  }

  async unpair(): Promise<void> {
    this.online()
    this.paired = null
  }

  async start(
    _c: PosCredentials,
    p: { readerId: string; reference: string; amount: number; description: string },
  ): Promise<{ checkoutId: string }> {
    this.online()
    if (this.checkouts.some((c) => c.outcome.status === 'pending'))
      throw new PosError('Il lettore ha già un pagamento in corso.', 'rejected', 422)
    const checkout: FakeCheckout = {
      id: `chk-${this.checkouts.length + 1}`,
      reference: p.reference,
      amount: p.amount,
      startedAt: Date.now(),
      outcome: { status: 'pending' },
    }
    this.checkouts.push(checkout)
    if (this.loseResponse) throw new PosError('SumUp non ha risposto in tempo.', 'unknown')
    return { checkoutId: checkout.id }
  }

  async outcome(_c: PosCredentials, p: PosCheckout): Promise<PosOutcome> {
    this.online()
    const c = this.checkouts.find((x) => x.reference === p.reference)
    if (!c) return { status: 'not_found' }
    if (
      c.outcome.status === 'pending' &&
      this.payAfterMs !== null &&
      c.amount % 100 !== 99 &&
      Date.now() - c.startedAt >= this.payAfterMs
    )
      this.settle(c.amount === 4251 ? 'failed' : 'successful', c)
    // Senza identificativo del fornitore si vedono solo le transazioni concluse, come su SumUp.
    if (c.outcome.status === 'pending' && !p.checkoutId) return { status: 'not_found' }
    return c.outcome
  }

  async cancel(): Promise<void> {
    this.online()
    const c = this.checkouts.at(-1)
    if (c?.outcome.status === 'pending') this.settle(this.paidBeforeCancel ? 'successful' : 'cancelled', c)
  }
}
