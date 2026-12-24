// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { z } from 'zod'

/** Pagamenti con il POS (SPECS §19). Un tentativo è aperto finché non se ne conosce l'esito finale. */
export const POS_OPEN_STATUSES = ['starting', 'pending', 'cancelling'] as const
export const POS_ATTEMPT_STATUSES = [
  ...POS_OPEN_STATUSES,
  'successful',
  'failed',
  'cancelled',
  /** Pagato, ma l'incasso non si è potuto registrare: lo sistema l'utente. */
  'to_reconcile',
  /** Chiuso a mano dall'utente. */
  'resolved',
] as const
export type PosAttemptStatus = (typeof POS_ATTEMPT_STATUSES)[number]
export const isPosOpen = (s: PosAttemptStatus) => (POS_OPEN_STATUSES as readonly string[]).includes(s)

/** Dopo questo tempo un tentativo senza esito si può chiudere a mano. */
export const POS_UNCERTAIN_AFTER_MS = 5 * 60_000

export const PosReader = z.object({
  id: z.string(),
  name: z.string(),
  model: z.string(),
  /** paired: pronto; processing: manca la conferma sul lettore. */
  status: z.enum(['processing', 'paired', 'expired', 'unknown']),
  /** Lettore di prova: nessun addebito reale. */
  virtual: z.boolean(),
})
export type PosReader = z.infer<typeof PosReader>

/** sumup: lettore comandato via Internet; ecr17: POS sulla rete locale con il Protocollo 17. */
export const POS_KINDS = ['sumup', 'ecr17'] as const
export type PosKind = (typeof POS_KINDS)[number]

export const PosTerminalInput = z.object({
  host: z.string().max(50),
  port: z.string().max(10),
  /** Codice terminale (TML), solo se il POS lo controlla. */
  terminalId: z.string().max(20),
})
export type PosTerminalInput = z.infer<typeof PosTerminalInput>

export const PosSettings = z.object({
  /** POS configurato; null: nessuno. */
  kind: z.enum(POS_KINDS).nullable(),
  terminal: PosTerminalInput.nullable(),
  merchantCode: z.string(),
  appId: z.string(),
  hasApiKey: z.boolean(),
  hasAffiliateKey: z.boolean(),
  /** L'app include la sua Affiliate Key: all'utente non si chiede. */
  builtInAffiliate: z.boolean(),
  verifiedAt: z.string().nullable(),
  reader: PosReader.nullable(),
})
export type PosSettings = z.infer<typeof PosSettings>

export const PosCredentialsInput = z.object({
  merchantCode: z.string().max(50),
  /** Con la Affiliate Key inclusa nell'app, appId e affiliateKey si ignorano. */
  appId: z.string().max(200),
  /** null: lascia quella salvata. */
  apiKey: z.string().max(500).nullable(),
  affiliateKey: z.string().max(500).nullable(),
})
export type PosCredentialsInput = z.infer<typeof PosCredentialsInput>

export const PosAttempt = z.object({
  id: z.number().int(),
  documentId: z.number().int(),
  status: z.enum(POS_ATTEMPT_STATUSES),
  amount: z.string(),
  createdAt: z.string(),
  /** Riferimento della transazione, da cercare nell'app o nel sito di SumUp. */
  transactionCode: z.string().nullable(),
  /** Motivo del rifiuto o del mancato incasso. */
  reason: z.string().nullable(),
  /** Ultimo problema di collegamento: l'esito si continua a chiedere. */
  error: z.string().nullable(),
  /** È stato chiesto l'annullamento (il cliente potrebbe aver pagato lo stesso). */
  cancelRequested: z.boolean(),
  /** Si può chiudere a mano. */
  resolvable: z.boolean(),
  kind: z.enum(POS_KINDS),
  /** Ultimo esito riletto dal POS dopo una caduta del collegamento: l'utente dice se è di questo pagamento. */
  found: z
    .object({
      paid: z.boolean(),
      reason: z.string().nullable(),
      code: z.string().nullable(),
      paidAt: z.string().nullable(),
      amount: z.string().nullable(),
    })
    .nullable(),
})
export type PosAttempt = z.infer<typeof PosAttempt>

export const PosDocumentState = z.object({
  /** Credenziali e lettore pronti. */
  ready: z.boolean(),
  virtual: z.boolean(),
  /** Tentativi di questa fattura ancora aperti o da sistemare. */
  attempts: z.array(PosAttempt),
  /** Un'altra fattura sta usando il lettore. */
  busyWith: z.string().nullable(),
})
export type PosDocumentState = z.infer<typeof PosDocumentState>
