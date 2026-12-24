// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

/** Stati di un invio allo SdI (SPECS §13). */
export const SDI_STATUSES = [
  'queued',
  'awaiting_upload',
  'sent',
  'delivered',
  'not_delivered',
  'accepted',
  'terms_expired',
  'refused',
  'discarded',
  'failed',
] as const
export type SdiStatus = (typeof SDI_STATUSES)[number]

export const SDI_STATUS_LABELS: Record<SdiStatus, string> = {
  queued: 'In coda',
  awaiting_upload: 'Da caricare sul portale',
  sent: 'Inviata, in attesa di esito',
  delivered: 'Consegnata',
  not_delivered: 'Non consegnata: nel cassetto fiscale',
  accepted: 'Accettata dalla PA',
  terms_expired: 'Decorrenza termini',
  refused: 'Rifiutata dalla PA',
  discarded: 'Scartata dallo SdI',
  failed: 'Invio non riuscito',
}

/** In attesa di un esito: la scheda SdI si aggiorna da sola. */
export const SDI_PENDING: readonly SdiStatus[] = ['queued', 'awaiting_upload', 'sent']
/** Si può inviare di nuovo (con un nuovo nome di file). */
export const SDI_RESENDABLE: readonly SdiStatus[] = ['failed', 'discarded']

/**
 * Ordine degli stati: una notifica arrivata fuori ordine non riporta mai indietro uno stato finale.
 * La consegna (2) può diventare esito della PA (3); scarto e invio non riuscito sono finali.
 */
const RANK: Record<SdiStatus, number> = {
  queued: 0,
  awaiting_upload: 0,
  sent: 1,
  delivered: 2,
  not_delivered: 2,
  accepted: 3,
  refused: 3,
  terms_expired: 3,
  discarded: 3,
  failed: 3,
}
export const sdiStatusRank = (s: SdiStatus) => RANK[s]

/** Esiti che si possono inserire a mano (canale manuale); quelli della PA solo per le PA. */
export const MANUAL_OUTCOMES = ['sent', 'delivered', 'not_delivered', 'discarded'] as const
export const MANUAL_PA_OUTCOMES = ['accepted', 'refused', 'terms_expired'] as const

/** Indirizzo a cui si scrive la prima volta; dopo, quello sdiNN indicato dallo SdI. */
export const SDI_FIRST_ADDRESS = 'sdi01@pec.fatturapa.it'

/** Impostazioni note dei gestori PEC (SPECS §13). */
export const PEC_PRESETS = {
  aruba: {
    label: 'Aruba PEC',
    smtpHost: 'smtps.pec.aruba.it',
    smtpPort: 465,
    smtpSecurity: 'ssl',
    imapHost: 'imaps.pec.aruba.it',
    imapPort: 993,
    imapSecurity: 'ssl',
  },
  legalmail: {
    label: 'Legalmail',
    smtpHost: 'sendm.cert.legalmail.it',
    smtpPort: 465,
    smtpSecurity: 'ssl',
    imapHost: 'mbox.cert.legalmail.it',
    imapPort: 993,
    imapSecurity: 'ssl',
  },
} as const
