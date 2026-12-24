// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { callCore } from '@/lib/core'
import { resolveFeatures, type Company, type FeatureSet } from '@fic/shared'
import { computed, shallowRef } from 'vue'

// Stato condiviso da tutta l'app: un'installazione serve una sola azienda (SPECS §2).
const company = shallowRef<Company | null>(null)
const loaded = shallowRef(false)
let loading: Promise<Company | null> | null = null

async function load(): Promise<Company | null> {
  loading ??= callCore('company.get').then((c) => {
    company.value = c
    loaded.value = true
    loading = null
    return c
  })
  return loading
}

const features = computed<FeatureSet | null>(() =>
  company.value
    ? resolveFeatures({
        activityType: company.value.activityType,
        taxRegime: company.value.taxRegime,
        overrides: company.value.featureOverrides,
      })
    : null,
)

export function useCompany() {
  return {
    company,
    loaded,
    features,
    /** Carica i dati se non sono già in memoria. */
    ensure: () => (loaded.value ? Promise.resolve(company.value) : load()),
    reload: load,
    set: (c: Company) => {
      company.value = c
      loaded.value = true
    },
  }
}
