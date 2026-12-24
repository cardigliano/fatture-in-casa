// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { customRef, type Ref } from 'vue'

/** Un ref che aggiorna i suoi osservatori solo dopo una pausa nella digitazione. */
export function useDebounced<T>(initial: T, delay = 250): Ref<T> {
  let value = initial
  let timer: ReturnType<typeof setTimeout> | undefined
  return customRef((track, trigger) => ({
    get() {
      track()
      return value
    },
    set(v) {
      clearTimeout(timer)
      timer = setTimeout(() => {
        value = v
        trigger()
      }, delay)
    },
  }))
}
