// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import type { RpcRequest, RpcResponse } from '@fic/shared'
import type { Core } from './core'
import { BadRequestError, NotFoundError, ValidationError } from './errors'

/** Il minimo che serve di una porta: MessagePortMain di Electron o MessagePort standard. */
export interface PortLike {
  postMessage(message: unknown): void
  on?(event: 'message', listener: (e: { data: unknown }) => void): unknown
  addEventListener?(event: 'message', listener: (e: { data: unknown }) => void): unknown
  start?(): void
}

function isRequest(v: unknown): v is RpcRequest {
  return (
    typeof v === 'object' &&
    v !== null &&
    typeof (v as RpcRequest).id === 'number' &&
    typeof (v as RpcRequest).method === 'string'
  )
}

/** Collega una porta al core: ogni richiesta riceve esattamente una risposta, anche in caso di errore. */
export function servePort(
  port: PortLike,
  core: Core,
  log: (msg: string, err?: unknown) => void = () => {},
): void {
  const onMessage = async (e: { data: unknown }) => {
    if (!isRequest(e.data)) return
    const { id, method, params } = e.data
    let response: RpcResponse
    try {
      response = { id, result: await core.call(method, params) }
    } catch (err) {
      if (err instanceof ValidationError) {
        response = { id, error: { code: 'validation', message: err.message, issues: err.issues } }
      } else if (err instanceof NotFoundError) {
        response = { id, error: { code: 'not_found', message: err.message } }
      } else if (err instanceof BadRequestError) {
        response = { id, error: { code: 'bad_request', message: err.message } }
      } else {
        log(`Errore in ${method}`, err)
        response = { id, error: { code: 'internal', message: 'Errore interno. I dettagli sono nel log.' } }
      }
    }
    port.postMessage(response)
  }
  if (port.on) port.on('message', onMessage)
  else port.addEventListener?.('message', onMessage)
  port.start?.()
}
