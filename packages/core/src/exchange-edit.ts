// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { cents, dec } from '@fic/shared'
import { eq } from 'drizzle-orm'
import type { AppDatabase } from './db/connection'
import { documents } from './db/schema'
import { BadRequestError, NotFoundError, now, ValidationError } from './errors'
import type { ExchangeRateProvider } from './exchange-rates'

/**
 * "Modifica cambio" e "Usa il cambio della Banca d'Italia" sui documenti importati in valuta (SPECS §9): gli importi
 * restano nella valuta originale, cambiano solo gli equivalenti in euro (imponibile e IVA arrotondati, totale = somma).
 * I documenti creati in app non si toccano: il cambio di un documento emesso si corregge con una nota di credito.
 */
export async function setImportedExchangeRate(
  database: AppDatabase,
  rates: ExchangeRateProvider,
  id: number,
  manual: { rate: string; date: string } | null,
): Promise<void> {
  const d = database.db.select().from(documents).where(eq(documents.id, id)).get()
  if (!d) throw new NotFoundError('Documento non trovato.')
  if (d.source === 'manual')
    throw new BadRequestError('Il cambio di un documento creato in app si cambia solo nella bozza.')
  if (d.currency === 'EUR') throw new BadRequestError('Il documento è in euro: non serve un cambio.')
  let rate: { rate: string; date: string }
  let source: 'manual' | 'bancaditalia'
  if (manual) {
    if (!/^\d+(\.\d{1,8})?$/.test(manual.rate) || dec(manual.rate).lte(0))
      throw new ValidationError([
        { path: 'rate', message: 'Cambio: un numero maggiore di zero, al massimo 8 decimali.' },
      ])
    if (!/^\d{4}-\d{2}-\d{2}$/.test(manual.date))
      throw new ValidationError([{ path: 'date', message: 'Data del cambio non valida.' }])
    rate = manual
    source = 'manual'
  } else {
    const found = await rates.rate(d.currency, d.date).catch(() => null)
    if (!found)
      throw new BadRequestError("La Banca d'Italia non risponde o non ha il cambio: inseriscilo a mano.")
    rate = found
    source = 'bancaditalia'
  }
  const fx = dec(rate.rate)
  const eur = (c: number) => cents(dec(c).dividedBy(100).dividedBy(fx)).times(100).toNumber()
  const taxableEur = eur(d.taxable)
  const taxEur = eur(d.tax)
  const totalEur = taxableEur + taxEur
  const withholdingEur = d.withholdingAmount !== null ? eur(d.withholdingAmount) : null
  database.db
    .update(documents)
    .set({
      exchangeRate: rate.rate,
      exchangeRateDate: rate.date,
      exchangeRateSource: source,
      taxableEur,
      taxEur,
      totalEur,
      withholdingEur,
      netEur: totalEur - (withholdingEur ?? 0),
      updatedAt: now(),
    })
    .where(eq(documents.id, id))
    .run()
}
