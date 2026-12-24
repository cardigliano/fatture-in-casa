// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

/**
 * Formatta un importo decimale in stringa ("8915.6", "-12.00") nel formato italiano
 * ("€ 8.915,60"). Lavora sulle cifre, senza passare da number.
 */
export function formatEuro(amount: string, currency = 'EUR'): string {
  const m = /^(-)?(\d+)(?:\.(\d+))?$/.exec(amount.trim())
  if (!m) throw new Error(`Importo non valido: ${amount}`)
  const [, sign, int = '0', dec = ''] = m
  const cents = (dec + '00').slice(0, 2)
  const grouped = int.replace(/^0+(?=\d)/, '').replace(/\B(?=(\d{3})+(?!\d))/g, '.')
  const symbol = currency === 'EUR' ? '€' : currency
  return `${sign ? '−' : ''}${symbol} ${grouped},${cents}`
}

const dateFmt = new Intl.DateTimeFormat('it-IT', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
})

/** "giovedì 24 dicembre 2026", con l'iniziale maiuscola. */
export function formatLongDate(date: Date): string {
  const s = dateFmt.format(date)
  return s.charAt(0).toUpperCase() + s.slice(1)
}

/**
 * Numero decimale all'italiana senza arrotondare: "0.335" → "0,335", "1234.5" → "1.234,50" con minDecimals 2.
 * Per prezzi unitari e quantità, che possono avere fino a 8 decimali.
 */
export function formatDecimal(value: string, minDecimals = 0): string {
  const m = /^(-)?(\d+)(?:\.(\d+))?$/.exec(value.trim())
  if (!m) return value
  const [, sign, int = '0', rawDec = ''] = m
  const decimals = rawDec.replace(/0+$/, '').padEnd(minDecimals, '0')
  const grouped = int.replace(/^0+(?=\d)/, '').replace(/\B(?=(\d{3})+(?!\d))/g, '.')
  return `${sign ? '−' : ''}${grouped}${decimals ? `,${decimals}` : ''}`
}
