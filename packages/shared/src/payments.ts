// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

/** Stato di pagamento di una fattura emessa (SPECS §19). */
export const PAYMENT_STATUSES = ['unpaid', 'partially_paid', 'overdue', 'paid', 'credited'] as const
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number]

export const PAYMENT_STATUS_LABELS: Record<PaymentStatus, string> = {
  unpaid: 'Da incassare',
  partially_paid: 'Incassata in parte',
  overdue: 'Scaduta',
  paid: 'Incassata',
  credited: 'Stornata',
}

/**
 * Residuo = netto a pagare − incassi − netto delle note di credito collegate (centesimi, valuta della fattura).
 * Scaduta: residuo dopo la scadenza (o la data della fattura, se a vista).
 */
export function paymentStatus(p: {
  residual: number
  paid: number
  credited: number
  due: string
  today: string
}): PaymentStatus {
  if (p.residual <= 0) return p.paid === 0 && p.credited > 0 ? 'credited' : 'paid'
  if (p.due < p.today) return 'overdue'
  return p.paid > 0 ? 'partially_paid' : 'unpaid'
}
