// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { EDITABLE_KINDS, KINDS, kindFromSlug, type DocumentKind } from '@fic/shared'
import { computed } from 'vue'
import { useRoute } from 'vue-router'

/** Tipo di documento dalla rotta (/documenti/:kind/...), con le etichette pronte per l'interfaccia. */
export function useDocumentKind() {
  const route = useRoute()
  const kind = computed(() => kindFromSlug(String(route.params['kind'])) ?? ('invoice' as DocumentKind))
  const info = computed(() => KINDS[kind.value])
  const base = computed(() => `/documenti/${info.value.slug}`)
  /** Si crea a mano in app (gli acquisti, per ora, solo importando i file). */
  const creatable = computed(() => (EDITABLE_KINDS as readonly string[]).includes(kind.value))
  /** "Nuova fattura", "Nuovo preventivo". */
  const newLabel = computed(() =>
    kind.value === 'purchase'
      ? 'Nuovo acquisto'
      : `${info.value.feminine ? 'Nuova' : 'Nuovo'} ${info.value.label.toLowerCase()}`,
  )
  const issuedLabel = computed(() =>
    kind.value === 'purchase' ? 'Registrata' : info.value.feminine ? 'Emessa' : 'Emesso',
  )
  /** La controparte: il fornitore negli acquisti, il cliente altrove. */
  const counterpart = computed(() =>
    kind.value === 'purchase' || kind.value === 'self_invoice' ? 'Fornitore' : 'Cliente',
  )
  return { kind, info, base, creatable, newLabel, issuedLabel, counterpart }
}

export const formatDate = (iso: string | null) => (iso ? iso.split('-').reverse().join('/') : '—')
