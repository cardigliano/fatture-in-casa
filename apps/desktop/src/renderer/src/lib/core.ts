// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { procedures, type FieldIssue, type Input, type Method, type Output, type RpcError } from '@fic/shared'

/** Errore restituito dal core, con i problemi per campo quando i dati non superano la validazione. */
export class CoreError extends Error {
  readonly code: RpcError['code']
  readonly issues: FieldIssue[]
  constructor(error: RpcError) {
    super(error.message)
    this.code = error.code
    this.issues = error.issues ?? []
  }
}

/**
 * Chiamata tipizzata al core. In sviluppo l'output viene validato con lo stesso schema zod del core,
 * così una deriva fra contratto e implementazione si vede subito.
 */
export async function callCore<M extends Method>(
  method: M,
  ...args: Input<M> extends undefined ? [] : [Input<M>]
): Promise<Output<M>> {
  // contextBridge copia solo oggetti semplici: un oggetto reattivo di Vue (Proxy) farebbe fallire la chiamata.
  const params = args[0] === undefined ? undefined : (JSON.parse(JSON.stringify(args[0])) as unknown)
  const res = await window.fic.call(method, params)
  if ('error' in res) throw new CoreError(res.error)
  if (import.meta.env.DEV) return procedures[method].output.parse(res.result) as Output<M>
  return res.result as Output<M>
}

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}
