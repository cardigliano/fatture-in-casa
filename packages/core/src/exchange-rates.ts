// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { addDays, localDate } from './dates'

/** Cambio: unità di valuta per 1 EUR, e il giorno di quotazione usato. */
export interface Rate {
  rate: string
  date: string
}

export interface ExchangeRateProvider {
  /** Cambio del giorno indicato o del giorno quotato precedente più vicino (SPECS §6, §9). null se non disponibile. */
  rate(currency: string, date: string): Promise<Rate | null>
}

const ENDPOINT = 'https://tassidicambio.bancaditalia.it/terzevalute-wf-web/rest/v1.0/dailyRates'
const MAX_DAYS_BACK = 10

interface DailyRates {
  rates?: { isoCode: string; avgRate: string; referenceDate: string }[]
}

/** Tassi ufficiali della Banca d'Italia (servizio pubblico, nessuna chiave). I giorni festivi non hanno quotazioni. */
export class BancaDItaliaRates implements ExchangeRateProvider {
  constructor(private readonly fetchImpl: typeof fetch = fetch) {}

  async rate(currency: string, date: string): Promise<Rate | null> {
    if (currency === 'EUR') return { rate: '1', date }
    for (let back = 0; back <= MAX_DAYS_BACK; back++) {
      const day = addDays(date, -back)
      const rates = await this.day(day)
      const hit = rates.find((r) => r.isoCode === currency)
      if (hit) return { rate: hit.avgRate, date: hit.referenceDate }
      if (rates.length > 0) return null // giorno quotato, ma la valuta non c'è
    }
    return null
  }

  private readonly dayCache = new Map<string, NonNullable<DailyRates['rates']>>()

  private async day(date: string): Promise<NonNullable<DailyRates['rates']>> {
    const cached = this.dayCache.get(date)
    if (cached) return cached
    const url = `${ENDPOINT}?referenceDate=${date}&currencyIsoCode=EUR&lang=it`
    const res = await this.fetchImpl(url, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(10_000),
    })
    if (!res.ok) throw new Error(`Banca d'Italia: risposta ${res.status}`)
    const body = (await res.json()) as DailyRates
    const rates = body.rates ?? []
    // Si memorizzano solo i giorni passati: quello di oggi può non essere ancora pubblicato.
    if (date < localDate()) this.dayCache.set(date, rates)
    return rates
  }
}
