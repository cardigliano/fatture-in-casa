// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import type { ActivityType, TaxRegime } from './codes'

/**
 * Funzioni dell'interfaccia che dipendono dal tipo di attività e dal regime.
 * Unica fonte: la UI nasconde, il core rifiuta.
 */
export const FEATURES = [
  'welfareFund', // cassa previdenziale
  'withholding', // ritenuta d'acconto
  'parcella', // TD06
  'healthInvoices', // fattura sanitaria cartacea + Sistema TS
  'selfInvoices', // acquisti esteri e autofatture TD16-19
  'flatRateVat', // IVA da versare con F24 (forfettario)
] as const
export type Feature = (typeof FEATURES)[number]
export type FeatureSet = Record<Feature, boolean>

export interface FeatureProfileInput {
  activityType: ActivityType
  taxRegime: TaxRegime
  /** Attivazioni o disattivazioni manuali da Impostazioni (casi misti). */
  overrides?: Partial<FeatureSet>
}

const HEALTH: readonly ActivityType[] = ['doctor', 'health_professional', 'veterinarian']

export function isHealthActivity(type: ActivityType): boolean {
  return HEALTH.includes(type)
}

export function resolveFeatures({ activityType, taxRegime, overrides }: FeatureProfileInput): FeatureSet {
  const flatRate = taxRegime === 'RF19'
  const professional = activityType !== 'business'
  const base: FeatureSet = {
    welfareFund: professional,
    // Il forfettario non applica la ritenuta (SPECS §4, §8).
    withholding: professional && !flatRate,
    parcella: professional,
    healthInvoices: isHealthActivity(activityType),
    selfInvoices: true,
    flatRateVat: flatRate,
  }
  const merged = { ...base, ...overrides }
  // La ritenuta resta vietata nel forfettario anche con un'attivazione manuale.
  if (flatRate) merged.withholding = false
  return merged
}
