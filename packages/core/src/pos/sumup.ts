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

/** Cloud API di SumUp: comanda un lettore Solo via Internet, senza webhook (l'esito si chiede). */

const BASE = 'https://api.sumup.com'

/** Errori di rete prima dell'invio: la richiesta non è mai partita. */
const NOT_SENT = new Set([
  'ENOTFOUND',
  'EAI_AGAIN',
  'ECONNREFUSED',
  'ENETUNREACH',
  'EHOSTUNREACH',
  'UND_ERR_CONNECT_TIMEOUT',
])

const MESSAGES: [RegExp, string][] = [
  [/READER_BUSY/i, 'Il lettore ha già un pagamento in corso: aspetta un minuto e riprova.'],
  [/READER_OFFLINE|reader-offline/i, 'Il lettore non è collegato a Internet: accendilo e controlla la rete.'],
  [/INVALID_AFFILIATE_KEY/i, "SumUp non accetta la Affiliate Key o l'identificativo dell'app."],
]

function errorMessage(status: number, body: string): string {
  const known = MESSAGES.find(([re]) => re.test(body))
  if (known) return known[1]
  if (status === 401) return 'SumUp non accetta la chiave API: controllala nei Dati azienda.'
  if (status === 403) return 'La chiave API non ha i permessi per questo account SumUp.'
  if (status === 404) return 'SumUp non trova il lettore o il codice esercente.'
  if (status === 429) return 'Troppe richieste a SumUp: riprova fra poco.'
  if (status >= 500) return `SumUp non risponde correttamente (HTTP ${status}).`
  return `SumUp ha rifiutato la richiesta (HTTP ${status}).`
}

type Json = Record<string, unknown>
const text = (v: unknown) => (typeof v === 'string' && v ? v : null)

export class SumUpProvider implements PosProvider {
  constructor(
    private readonly fetcher: typeof fetch = fetch,
    private readonly retryMs = 1000,
  ) {}

  private async call(c: PosCredentials, method: string, path: string, body?: unknown): Promise<Json> {
    let status: number
    let raw: string
    try {
      const res = await this.fetcher(BASE + path, {
        method,
        headers: {
          Authorization: `Bearer ${c.apiKey}`,
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
        redirect: 'error',
        signal: AbortSignal.timeout(20_000),
      })
      status = res.status
      raw = await res.text()
    } catch (err) {
      const code = (err as { cause?: { code?: string } }).cause?.code
      if (code && NOT_SENT.has(code))
        throw new PosError('SumUp non è raggiungibile: controlla la connessione a Internet.', 'rejected')
      throw new PosError('SumUp non ha risposto in tempo.', 'unknown')
    }
    if (status >= 400)
      throw new PosError(
        errorMessage(status, raw),
        status === 408 || status >= 500 ? 'unknown' : 'rejected',
        status,
      )
    if (!raw) return {}
    try {
      return JSON.parse(raw) as Json
    } catch {
      throw new PosError('Risposta di SumUp non leggibile.', 'unknown', status)
    }
  }

  private readers = (c: PosCredentials, id?: string) =>
    `/v0.1/merchants/${encodeURIComponent(c.merchantCode)}/readers${id ? `/${encodeURIComponent(id)}` : ''}`

  private toReader(r: Json): PosReader {
    const model = text((r['device'] as Json | undefined)?.['model']) ?? ''
    const status = r['status']
    return {
      id: String(r['id']),
      name: text(r['name']) ?? '',
      model,
      status: status === 'paired' || status === 'processing' || status === 'expired' ? status : 'unknown',
      virtual: model === 'virtual-solo',
    }
  }

  async verify(c: PosCredentials): Promise<void> {
    await this.call(c, 'GET', this.readers(c))
  }

  async pair(c: PosCredentials, code: string, name: string): Promise<PosReader> {
    try {
      return this.toReader(await this.call(c, 'POST', this.readers(c), { pairing_code: code, name }))
    } catch (err) {
      if (err instanceof PosError && (err.httpStatus === 404 || err.httpStatus === 409))
        throw new PosError('Codice non valido o scaduto: fanne mostrare uno nuovo al lettore.', 'rejected')
      throw err
    }
  }

  async reader(c: PosCredentials, id: string): Promise<PosReader> {
    return this.toReader(await this.call(c, 'GET', this.readers(c, id)))
  }

  async unpair(c: PosCredentials, id: string): Promise<void> {
    try {
      await this.call(c, 'DELETE', this.readers(c, id))
    } catch (err) {
      if (!(err instanceof PosError && err.httpStatus === 404)) throw err
    }
  }

  async start(
    c: PosCredentials,
    p: { readerId: string; reference: string; amount: number; description: string },
  ): Promise<{ checkoutId: string }> {
    const res = await this.call(c, 'POST', `${this.readers(c, p.readerId)}/checkout`, {
      total_amount: { currency: 'EUR', minor_unit: 2, value: p.amount },
      description: p.description,
      affiliate: { app_id: c.appId, key: c.affiliateKey, foreign_transaction_id: p.reference },
    })
    const id = text((res['data'] as Json | undefined)?.['checkout_id'])
    if (!id) throw new PosError('Risposta di SumUp non leggibile.', 'unknown')
    return { checkoutId: id }
  }

  async cancel(c: PosCredentials, readerId: string): Promise<void> {
    await this.call(c, 'POST', `${this.readers(c, readerId)}/terminate`)
  }

  private async optional(request: Promise<Json>): Promise<Json | null> {
    try {
      return await request
    } catch (err) {
      if (err instanceof PosError && err.httpStatus === 404) return null
      throw err
    }
  }

  private transaction(c: PosCredentials, reference: string): Promise<Json | null> {
    const query = new URLSearchParams({ foreign_transaction_id: reference })
    return this.optional(
      this.call(
        c,
        'GET',
        `/v2.1/merchants/${encodeURIComponent(c.merchantCode)}/transactions?${query.toString()}`,
      ),
    )
  }

  async outcome(c: PosCredentials, p: PosCheckout): Promise<PosOutcome> {
    const checkout = p.checkoutId
      ? ((
          await this.optional(
            this.call(
              c,
              'GET',
              `${this.readers(c, p.readerId)}/checkout/${encodeURIComponent(p.checkoutId)}`,
            ),
          )
        )?.['data'] as Json | undefined)
      : undefined
    const status = checkout?.['status']
    if (status === 'pending') return { status: 'pending' }

    let t = await this.transaction(c, p.reference)
    if (!t && status === 'successful') {
      // La transazione può comparire un attimo dopo l'esito del lettore.
      await new Promise((ok) => setTimeout(ok, this.retryMs))
      t = await this.transaction(c, p.reference)
    }
    if (t?.['status'] === 'SUCCESSFUL')
      return {
        status: 'successful',
        transactionId: text(t['id']),
        transactionCode: text(t['transaction_code']),
        amount: Math.round(Number(t['amount']) * 100),
        currency: String(t['currency']),
        paidAt: String(t['timestamp']),
      }
    if (t?.['status'] === 'REFUNDED')
      return { status: 'failed', reason: 'Pagamento già rimborsato su SumUp.' }
    if (t?.['status'] === 'PENDING') return { status: 'pending' }

    if (checkout && status === 'successful') {
      const total = checkout['total_amount'] as { value: number; currency: string }
      return {
        status: 'successful',
        transactionId: null,
        transactionCode: null,
        amount: total.value,
        currency: total.currency,
        paidAt: String(checkout['updated_at']),
      }
    }
    if (status === 'failed' || status === 'cancelled')
      return { status, reason: text(checkout?.['payment_failure_reason']) }
    // Stato non previsto del lettore: si continua a chiedere.
    if (checkout) return { status: 'pending' }
    if (t?.['status'] === 'FAILED') return { status: 'failed', reason: null }
    if (t?.['status'] === 'CANCELLED') return { status: 'cancelled', reason: null }
    return { status: 'not_found' }
  }
}
