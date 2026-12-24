// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { shallowRef } from 'vue'

/**
 * File di backup aperto con un doppio clic (o passato all'avvio): la pagina Backup, o la procedura di primo avvio
 * se l'azienda non c'è ancora, lo prende e propone il ripristino.
 */
const requested = shallowRef<string | null>(null)

export function useOpenBackup() {
  return {
    requested,
    /** Restituisce il percorso richiesto (una volta sola). */
    take(): string | null {
      const p = requested.value
      requested.value = null
      return p
    },
  }
}
