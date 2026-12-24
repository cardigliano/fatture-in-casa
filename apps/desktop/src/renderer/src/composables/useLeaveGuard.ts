// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { onBeforeUnmount, onMounted, type Ref } from 'vue'
import { onBeforeRouteLeave } from 'vue-router'

/** Chiede conferma prima di lasciare una pagina con modifiche non salvate. */
export function useLeaveGuard(dirty: Ref<boolean>) {
  onBeforeRouteLeave(
    () => !dirty.value || window.confirm('Ci sono modifiche non salvate. Vuoi uscire senza salvare?'),
  )
  const beforeUnload = (e: BeforeUnloadEvent) => {
    if (dirty.value) e.preventDefault()
  }
  onMounted(() => window.addEventListener('beforeunload', beforeUnload))
  onBeforeUnmount(() => window.removeEventListener('beforeunload', beforeUnload))
}
