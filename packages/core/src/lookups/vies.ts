// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { EU_COUNTRIES } from '@fic/shared'

/**
 * Ricerca della partita IVA nel VIES (SPECS §6): ragione sociale e indirizzo scomposto in via, civico, CAP,
 * comune e provincia. Risultati in memoria per un giorno, al massimo 30 richieste al minuto.
 */

export interface ViesAddress {
  address: string
  streetNumber: string
  postalCode: string
  city: string
  province: string
}

export type ViesResult =
  | { status: 'valid'; name: string | null; address: ViesAddress | null; rawAddress: string | null }
  /** La partita IVA non è nel VIES: o non esiste, o non è abilitata alle operazioni intracomunitarie. */
  | { status: 'not_found' }
  /** Il servizio (del VIES o del paese) è occupato o non risponde: riprovare più tardi. */
  | { status: 'busy' }
  | { status: 'invalid_input' }

export interface ViesClient {
  check(country: string, vatNumber: string): Promise<ViesResult>
}

/** VIES usa EL per la Grecia; le anagrafiche usano il codice ISO del paese. */
const viesCountry = (c: string) => (c === 'GR' ? 'EL' : c)
export const isViesCountry = (c: string) => (EU_COUNTRIES as readonly string[]).includes(c) || c === 'XI'

const BUSY = new Set([
  'MS_UNAVAILABLE',
  'MS_MAX_CONCURRENT_REQ',
  'GLOBAL_MAX_CONCURRENT_REQ',
  'SERVICE_UNAVAILABLE',
  'TIMEOUT',
])

const clean = (s: string | undefined | null) => {
  const v = (s ?? '').trim()
  return v && v !== '---' ? v : null
}

/**
 * Scompone l'indirizzo del VIES. Per l'Italia la forma è "VIA ROMA 10 \n20122 MILANO MI": prima riga via e
 * civico, ultima riga CAP, comune e sigla della provincia. Per gli altri paesi: CAP e città dall'ultima riga.
 * Quello che non si riconosce resta intero nell'indirizzo.
 */
export function splitViesAddress(raw: string, country: string): ViesAddress {
  const lines = raw
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
  const out: ViesAddress = { address: '', streetNumber: '', postalCode: '', city: '', province: '' }
  if (!lines.length) return out
  const last = lines.length > 1 ? (lines.at(-1) as string) : ''
  const streetLines = lines.length > 1 ? lines.slice(0, -1) : lines

  const cityLine =
    country === 'IT'
      ? /^(\d{5})\s+(.+?)(?:\s+([A-Z]{2}))?$/.exec(last)
      : /^((?:[A-Z]{1,2}-?)?\d[\d\s-]{2,8}[A-Z]{0,2})\s+(.+)$/i.exec(last)
  if (cityLine) {
    out.postalCode = (cityLine[1] ?? '').replace(/\s+/g, ' ').trim()
    out.city = (cityLine[2] ?? '').trim()
    out.province = country === 'IT' ? (cityLine[3] ?? '') : ''
  } else if (last) streetLines.push(last)

  const street = streetLines.join(', ')
  // Civico in fondo alla via: "10", "10/A", "10 B", "SNC", "KM 12,5".
  const number = /^(.*?)[\s,]+(\d+[A-Z]?(?:\s?[/-]\s?[A-Z0-9]+)?|SNC|S\.N\.C\.)$/i.exec(street)
  if (country === 'IT' && number && number[1]) {
    out.address = number[1].trim()
    out.streetNumber = (number[2] ?? '').replace(/\s+/g, '')
  } else out.address = street
  return out
}

export class HttpViesClient implements ViesClient {
  async check(country: string, vatNumber: string): Promise<ViesResult> {
    const url = `https://ec.europa.eu/taxation_customs/vies/rest-api/ms/${viesCountry(country)}/vat/${encodeURIComponent(vatNumber)}`
    let res: Response
    try {
      res = await fetch(url, { signal: AbortSignal.timeout(20_000), headers: { Accept: 'application/json' } })
    } catch {
      return { status: 'busy' }
    }
    if (res.status >= 500 || res.status === 429) return { status: 'busy' }
    const body = (await res.json().catch(() => null)) as {
      isValid?: boolean
      userError?: string
      name?: string
      address?: string
    } | null
    if (!body) return { status: 'busy' }
    if (body.isValid) {
      const rawAddress = clean(body.address)
      return {
        status: 'valid',
        name: clean(body.name),
        address: rawAddress ? splitViesAddress(rawAddress, country) : null,
        rawAddress,
      }
    }
    if (body.userError && BUSY.has(body.userError)) return { status: 'busy' }
    if (body.userError === 'INVALID_INPUT') return { status: 'invalid_input' }
    return { status: 'not_found' }
  }
}

export class RateLimitError extends Error {}

/** Cache di un giorno e limite di 30 richieste al minuto davanti a un client VIES. */
export class CachedVies {
  private readonly cache = new Map<string, { at: number; result: ViesResult }>()
  private readonly calls: number[] = []

  constructor(
    private readonly client: ViesClient,
    private readonly now: () => number = Date.now,
  ) {}

  async check(country: string, vatNumber: string): Promise<ViesResult> {
    const key = `${country}${vatNumber}`
    const t = this.now()
    const hit = this.cache.get(key)
    if (hit && t - hit.at < 24 * 3600_000) return hit.result
    while (this.calls.length && t - (this.calls[0] as number) >= 60_000) this.calls.shift()
    if (this.calls.length >= 30) throw new RateLimitError('Troppe ricerche nel VIES: riprova tra un minuto.')
    this.calls.push(t)
    const result = await this.client.check(country, vatNumber)
    // Le risposte "occupato" non si conservano: al prossimo tentativo si richiede.
    if (result.status !== 'busy') this.cache.set(key, { at: t, result })
    return result
  }
}
