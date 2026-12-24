// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { shallowRef, type ShallowRef } from 'vue'

export interface CoreQuery<T> {
  data: ShallowRef<T | undefined>
  loading: ShallowRef<boolean>
  error: ShallowRef<string | null>
  reload: () => Promise<void>
}

/** Carica un dato dal core con stato di caricamento ed errore; le risposte superate vengono scartate. */
export function useCoreQuery<T>(load: () => Promise<T>): CoreQuery<T> {
  const data = shallowRef<T>()
  const loading = shallowRef(true)
  const error = shallowRef<string | null>(null)
  let generation = 0

  async function reload(): Promise<void> {
    const current = ++generation
    loading.value = true
    error.value = null
    try {
      const value = await load()
      if (current === generation) data.value = value
    } catch (err) {
      if (current === generation) error.value = err instanceof Error ? err.message : String(err)
    } finally {
      if (current === generation) loading.value = false
    }
  }

  void reload()
  return { data, loading, error, reload }
}
