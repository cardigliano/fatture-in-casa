// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { z } from 'zod'
import type { VatSummaryRow } from './calculator'
import { TS_EXPENSE_TYPES, type ActivityType } from './codes'
import { dec, toAmount } from './money'

/**
 * Fattura sanitaria cartacea e Sistema Tessera Sanitaria (SPECS §18).
 * Una fattura o nota di credito a una persona, in euro, segnata come spesa sanitaria: niente XML e niente SdI,
 * i dati di spesa vanno al Sistema TS (servizio DocumentoSpesa730p).
 */

export const TS_EXPENSE_CODES = Object.keys(TS_EXPENSE_TYPES) as [
  keyof typeof TS_EXPENSE_TYPES,
  ...(keyof typeof TS_EXPENSE_TYPES)[],
]
export type TsExpenseType = (typeof TS_EXPENSE_CODES)[number]

/** Tipi di spesa ammessi per ogni tipo di inviante (tabella delle specifiche del Sistema TS). */
export const TS_SENDER_EXPENSE_TYPES: Partial<Record<ActivityType, TsExpenseType[]>> = {
  doctor: ['SR', 'IC', 'AA'],
  health_professional: ['SP'],
  veterinarian: ['SV', 'AA'],
}

export function tsExpenseTypesFor(activity: ActivityType): TsExpenseType[] {
  return TS_SENDER_EXPENSE_TYPES[activity] ?? []
}

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { error: 'Data non valida.' })

/** Dati per il Sistema TS di un documento; modificabili anche dopo l'emissione ("Modifica dati TS"). */
export const HealthData = z.object({
  expenseType: z.enum(TS_EXPENSE_CODES),
  /** Pagamento tracciabile (bonifico, carta…); false: contanti. */
  traceable: z.boolean(),
  /** Il paziente si oppone alla trasmissione: il codice fiscale non viene inviato. */
  opposition: z.boolean(),
  /** Data del pagamento; null finché la fattura non è pagata (senza non si trasmette). */
  paymentDate: isoDate.nullable(),
})
export type HealthData = z.infer<typeof HealthData>

export function defaultHealthData(activity: ActivityType, date: string): HealthData {
  return {
    expenseType: tsExpenseTypesFor(activity)[0] ?? 'AA',
    traceable: true,
    opposition: false,
    paymentDate: date,
  }
}

export const TS_OPERATIONS = ['insert', 'update', 'refund', 'cancel'] as const
export type TsOperation = (typeof TS_OPERATIONS)[number]
export const TS_OPERATION_LABELS: Record<TsOperation, string> = {
  insert: 'Invio',
  update: 'Variazione',
  refund: 'Rimborso',
  cancel: 'Cancellazione',
}

export const TS_STATUSES = ['queued', 'accepted', 'accepted_with_warnings', 'rejected', 'failed'] as const
export type TsStatus = (typeof TS_STATUSES)[number]
export const TS_STATUS_LABELS: Record<TsStatus, string> = {
  queued: 'In coda',
  accepted: 'Accolto',
  accepted_with_warnings: 'Accolto con segnalazioni',
  rejected: 'Scartato',
  failed: 'Non riuscito',
}
export const TS_ACCEPTED: readonly TsStatus[] = ['accepted', 'accepted_with_warnings']

export const TS_ENVIRONMENTS = ['production', 'test'] as const
export type TsEnvironment = (typeof TS_ENVIRONMENTS)[number]
export const TS_ENDPOINTS: Record<TsEnvironment, string> = {
  production: 'https://invioSS730p.sanita.finanze.it/DocumentoSpesa730pWeb/DocumentoSpesa730pPort',
  test: 'https://invioSS730pTest.sanita.finanze.it/DocumentoSpesa730pWeb/DocumentoSpesa730pPort',
}

/** Numero del documento come lo vuole il Sistema TS: lettere, cifre e _ . / \ -, al massimo 20 caratteri. */
export function isValidTsDocumentNumber(n: string): boolean {
  return /^[A-Za-z0-9_./\\-]{1,20}$/.test(n)
}

export interface TsExpenseItem {
  expenseType: TsExpenseType
  /** IVA compresa, due decimali, sempre positivo. */
  amount: string
  /** Aliquota "22.00" oppure natura "N4": una delle due. */
  vatRate: string | null
  vatNature: string | null
}

/**
 * Voci di spesa: una per aliquota o natura, IVA compresa (SPECS §18). Le righe N1 (bolli, rimborsi spese)
 * restano fuori; il contributo della cassa (per esempio ENPAP) è già nel riepilogo IVA, quindi entra.
 */
export function tsExpenseItems(
  vatSummary: Pick<VatSummaryRow, 'rate' | 'nature' | 'taxable' | 'tax'>[],
  expenseType: TsExpenseType,
): TsExpenseItem[] {
  return vatSummary
    .filter((r) => r.nature !== 'N1')
    .map((r) => {
      const amount = dec(r.taxable).plus(dec(r.tax)).abs()
      const rate = dec(r.rate)
      return {
        expenseType,
        amount: toAmount(amount),
        vatRate: rate.gt(0) ? rate.toFixed(2) : null,
        vatNature: rate.gt(0) ? null : r.nature,
      }
    })
    .filter((v) => dec(v.amount).gt(0))
}
