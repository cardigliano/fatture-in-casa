// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import type { TypedSchema } from 'vee-validate'
import { nextTick } from 'vue'
import { toast } from 'vue-sonner'
import type { z } from 'zod'
import { CoreError } from './core'

/**
 * Adattatore zod 4 → vee-validate (l'adattatore ufficiale supporta solo zod 3).
 * Lo schema è lo stesso che usa il core: la UI mostra subito gli stessi messaggi.
 */
export function zodForm<TOut>(schema: z.ZodType<TOut>): TypedSchema<unknown, TOut> {
  return {
    __type: 'VVTypedSchema',
    async parse(values) {
      const r = await schema.safeParseAsync(values)
      if (r.success) return { value: r.data, errors: [] }
      const byPath = new Map<string, string[]>()
      for (const issue of r.error.issues) {
        const path = issue.path.join('.')
        byPath.set(path, [...(byPath.get(path) ?? []), issue.message])
      }
      return { errors: [...byPath].map(([path, errors]) => ({ path, errors })) }
    },
  }
}

/** Porta nel form gli errori per campo restituiti dal core. Restituisce false se l'errore non era di validazione. */
export function applyServerIssues(
  err: unknown,
  setErrors: (errors: Record<string, string>) => void,
): boolean {
  if (!(err instanceof CoreError) || err.code !== 'validation') return false
  setErrors(Object.fromEntries(err.issues.map((i) => [i.path, i.message])))
  return true
}

const FORM_TOAST = 'form-status'

/** Messaggi di esito dei moduli: uno alla volta, ognuno sostituisce il precedente. */
export const formToast = {
  invalid: async () => {
    toast.error('Alcuni campi vanno corretti.', { id: FORM_TOAST })
    await focusFirstError()
  },
  saved: (message: string) => toast.success(message, { id: FORM_TOAST }),
  failed: (message: string) => toast.error(message, { id: FORM_TOAST }),
}

/** Porta il cursore sul primo campo con un errore, che può essere fuori dalla vista in un modulo lungo. */
export async function focusFirstError(): Promise<void> {
  await nextTick()
  const el = document.querySelector<HTMLElement>('[aria-invalid="true"]')
  el?.scrollIntoView({ block: 'center' })
  el?.focus({ preventScroll: true })
}
