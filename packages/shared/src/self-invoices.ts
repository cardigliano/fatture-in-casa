// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { EU_COUNTRIES, type DocumentType, type VatNature } from './codes'

/**
 * Autofatture e integrazioni per reverse charge (SPECS §17): TD16 interno, TD17 servizi dall'estero, TD18 beni UE,
 * TD19 beni dall'estero già in Italia. Ogni tipo ha un requisito sul fornitore.
 */
export const SELF_INVOICE_TYPES = ['TD16', 'TD17', 'TD18', 'TD19'] as const
export type SelfInvoiceType = (typeof SELF_INVOICE_TYPES)[number]

export const SELF_INVOICE_TYPE_LABELS: Record<SelfInvoiceType, string> = {
  TD16: 'Reverse charge interno',
  TD17: "Servizi dall'estero",
  TD18: 'Beni da un paese UE',
  TD19: "Beni dall'estero già in Italia",
}

/** Gli obblighi di integrazione con TD16–TD19 valgono per gli acquisti dal 1° luglio 2022. */
export const SELF_INVOICE_FROM = '2022-07-01'

const isEu = (country: string) => country !== 'IT' && (EU_COUNTRIES as readonly string[]).includes(country)

/** Perché il fornitore non va bene per il tipo indicato; null se va bene. */
export function selfInvoiceSupplierIssue(
  type: SelfInvoiceType | string | null,
  supplier: { country: string; vatNumber: string },
): string | null {
  switch (type) {
    case 'TD16':
      if (supplier.country !== 'IT') return 'TD16 (reverse charge interno) richiede un fornitore italiano.'
      if (!supplier.vatNumber) return 'TD16 richiede un fornitore con partita IVA.'
      return null
    case 'TD17':
    case 'TD19':
      return supplier.country === 'IT' ? `${type} richiede un fornitore estero.` : null
    case 'TD18':
      return isEu(supplier.country)
        ? null
        : 'TD18 (beni da un paese UE) richiede un fornitore di un altro paese UE.'
    default:
      return 'Tipo di autofattura non ammesso: usa TD16, TD17, TD18 o TD19.'
  }
}

/**
 * Tipi possibili per un acquisto, il primo è quello proposto. Beni o servizi non si deducono dalle righe: per un
 * fornitore estero si propone TD17 e si può passare a TD18 o TD19. Vuoto: l'acquisto non va integrato.
 */
export function selfInvoiceTypesFor(
  supplier: { country: string } | null,
  natures: (VatNature | null)[],
): SelfInvoiceType[] {
  if (!supplier) return []
  if (supplier.country === 'IT') return natures.some((n) => n?.startsWith('N6')) ? ['TD16'] : []
  return isEu(supplier.country) ? ['TD17', 'TD18'] : ['TD17', 'TD19']
}

/** Scadenza: il 15 del mese dopo la ricezione (YYYY-MM-DD). */
export function selfInvoiceDeadline(receivedOn: string): string {
  const [y, m] = receivedOn.split('-').map(Number) as [number, number]
  const next = m === 12 ? { y: y + 1, m: 1 } : { y, m: m + 1 }
  return `${next.y}-${String(next.m).padStart(2, '0')}-15`
}

export const isSelfInvoiceType = (t: DocumentType | string | null): t is SelfInvoiceType =>
  (SELF_INVOICE_TYPES as readonly string[]).includes(t ?? '')
