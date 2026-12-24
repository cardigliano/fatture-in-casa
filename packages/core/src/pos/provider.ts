// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import type { PosReader } from '@fic/shared'
import type { LrcMode } from './ecr17'

/** Identifica l'app presso SumUp (non dà accesso a nessun account): la fornisce chi compila l'app. */
export interface PosAffiliate {
  appId: string
  key: string
}

export interface PosCredentials {
  apiKey: string
  merchantCode: string
  affiliateKey: string
  appId: string
}

/** POS sulla rete locale (Protocollo 17). */
export interface PosTerminal {
  host: string
  port: number
  /** 8 cifre; tutte zero: il POS non lo controlla. */
  terminalId: string
  /** Variante del codice di controllo, riconosciuta al collegamento. */
  lrc: LrcMode
}

/**
 * - rejected: la richiesta di sicuro non ha avuto effetto, si può riprovare;
 * - unknown: può averlo avuto (risposta persa, errore del servizio): mai ripetere un pagamento, chiedere l'esito.
 */
export class PosError extends Error {
  constructor(
    message: string,
    readonly kind: 'rejected' | 'unknown',
    readonly httpStatus: number | null = null,
  ) {
    super(message)
  }
}

export interface PosCheckout {
  readerId: string
  /** null: la risposta all'avvio è andata persa. */
  checkoutId: string | null
  /** Identificativo nostro, salvato prima di chiamare il fornitore. */
  reference: string
  createdAt: string
  /** Impronta dell'ultimo esito del POS prima del tentativo, da prepare(). */
  baseline: string | null
}

export type PosOutcome =
  | { status: 'pending' }
  /** Nessuna traccia del pagamento: non vuol dire "non pagato" finché può ancora arrivare. */
  | { status: 'not_found' }
  | { status: 'failed' | 'cancelled'; reason: string | null }
  | {
      status: 'successful'
      transactionId: string | null
      transactionCode: string | null
      /** Centesimi; null: il POS non lo ripete, vale quello chiesto. */
      amount: number | null
      currency: string
      paidAt: string
    }
  /** Esito riletto dopo una caduta, che non si può attribuire con certezza al tentativo: decide l'utente. */
  | ({ status: 'found' } & PosFound)

export interface PosFound {
  paid: boolean
  reason: string | null
  transactionId: string | null
  transactionCode: string | null
  amount: number | null
  paidAt: string | null
}

/** Pagamenti su un POS già collegato, uguali per tutti i tipi; C è ciò che serve per raggiungerlo. */
export interface PosDriver<C> {
  /** Prima di creare il tentativo; lancia un PosError se il POS non è raggiungibile. */
  prepare?(c: C): Promise<string | null>
  start(
    c: C,
    p: { readerId: string; reference: string; amount: number; description: string; baseline: string | null },
  ): Promise<{ checkoutId: string }>
  outcome(c: C, checkout: PosCheckout): Promise<PosOutcome>
  /** Chiede l'annullamento: l'esito si legge comunque con outcome(). Assente: si annulla solo sul POS. */
  cancel?(c: C, readerId: string): Promise<void>
  /** App in chiusura. */
  close?(): void
}

/** Fornitore di lettori comandati via Internet, con un account e un lettore da abbinare. */
export interface PosProvider extends PosDriver<PosCredentials> {
  /** Lancia un PosError se le credenziali non funzionano. */
  verify(c: PosCredentials): Promise<void>
  pair(c: PosCredentials, code: string, name: string): Promise<PosReader>
  reader(c: PosCredentials, id: string): Promise<PosReader>
  unpair(c: PosCredentials, id: string): Promise<void>
  cancel(c: PosCredentials, readerId: string): Promise<void>
}
