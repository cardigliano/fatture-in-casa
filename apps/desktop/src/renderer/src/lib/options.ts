// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { CONTACT_TYPES, TAX_REGIMES, WELFARE_FUNDS, WITHHOLDING_REASONS, type TaxRegime } from '@fic/shared'

// I regimi più usati in cima, poi gli altri in ordine di codice.
const COMMON_REGIMES: TaxRegime[] = ['RF01', 'RF19', 'RF02']
export const REGIME_OPTIONS = [
  ...COMMON_REGIMES,
  ...(Object.keys(TAX_REGIMES) as TaxRegime[]).filter((r) => !COMMON_REGIMES.includes(r)),
].map((r) => ({ value: r, label: `${TAX_REGIMES[r]} (${r})` }))

export const WELFARE_FUND_OPTIONS = Object.entries(WELFARE_FUNDS).map(([value, f]) => ({
  value,
  label: `${f.label} (${value})`,
}))

export const WITHHOLDING_REASON_OPTIONS = WITHHOLDING_REASONS.map((r) => ({
  value: r,
  label: r === 'A' ? 'A: lavoro autonomo abituale' : r,
}))

export const CONTACT_TYPE_OPTIONS = Object.entries(CONTACT_TYPES).map(([value, label]) => ({ value, label }))

export const LIQUIDATION_OPTIONS = [
  { value: 'LN', label: 'Non in liquidazione' },
  { value: 'LS', label: 'In liquidazione' },
]
export const SHAREHOLDER_OPTIONS = [
  { value: '', label: 'Non indicato' },
  { value: 'SU', label: 'Socio unico' },
  { value: 'SM', label: 'Più soci' },
]
