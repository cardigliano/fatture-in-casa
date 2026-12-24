// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

export type Ecr17Behaviour = 'paid' | 'refused' | 'cut-paid' | 'cut-unpaid' | 'cancelled' | 'hold'

export class Ecr17Simulator {
  constructor(options?: { lrc?: string; terminalId?: string; log?: (message: string) => void })
  readonly received: string[]
  readonly paid: number[]
  last: string | null
  payAfterMs: number
  cancelAfterMs: number
  behaviour: Ecr17Behaviour | null
  silent: boolean
  refuseRequests: boolean
  corruptFirstResult: boolean
  replayLast: boolean
  /** Restituisce la porta. */
  listen(port?: number): Promise<number>
  close(): Promise<void>
}
