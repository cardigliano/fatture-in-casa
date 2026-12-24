<!--
SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
import {
  ArrowDownToLineIcon,
  ArrowUpFromLineIcon,
  CalendarCheckIcon,
  CalendarClockIcon,
  HourglassIcon,
  InboxIcon,
  SendIcon,
  TriangleAlertIcon,
  UploadIcon,
  CircleCheckIcon,
  CirclePlusIcon,
  ClockAlertIcon,
  CopyIcon,
  CreditCardIcon,
  MinusIcon,
  RefreshCwIcon,
  SkipForwardIcon,
  OctagonXIcon,
  PencilLineIcon,
  StampIcon,
  DatabaseBackupIcon,
  MailCheckIcon,
  MailXIcon,
  type LucideIcon,
} from '@lucide/vue'
import { computed } from 'vue'

export type StatusKind =
  | 'sdi_discarded'
  | 'sdi_to_send'
  | 'overdue'
  | 'self_invoice_due'
  | 'delivered'
  | 'received'
  | 'draft'
  | 'issued'
  | 'imported'
  | 'duplicate'
  | 'error'
  | 'new'
  | 'updated'
  | 'unchanged'
  | 'skipped'
  | 'sdi_queued'
  | 'sdi_awaiting_upload'
  | 'sdi_sent'
  | 'sdi_delivered'
  | 'sdi_not_delivered'
  | 'sdi_accepted'
  | 'sdi_terms_expired'
  | 'sdi_refused'
  | 'sdi_failed'
  | 'ts_to_send'
  | 'ts_problem'
  | 'ts_certificate'
  | 'ts_queued'
  | 'ts_accepted'
  | 'ts_accepted_with_warnings'
  | 'ts_rejected'
  | 'ts_failed'
  | 'backup'
  | 'backup_ok'
  | 'email_failed'
  | 'email_queued'
  | 'email_sent'
  | 'pos_reconcile'
type Tone = 'danger' | 'warning' | 'info' | 'success' | 'neutral'

const props = defineProps<{ kind: StatusKind; label?: string }>()

// Ogni stato porta sempre icona ed etichetta, non solo il colore (SPECS §21, PRODUCT.md).
const STATUS: Record<StatusKind, { label: string; tone: Tone; icon: LucideIcon }> = {
  sdi_discarded: { label: 'Scartata', tone: 'danger', icon: OctagonXIcon },
  sdi_to_send: { label: 'Da inviare', tone: 'info', icon: ArrowUpFromLineIcon },
  overdue: { label: 'Scaduta', tone: 'warning', icon: ClockAlertIcon },
  self_invoice_due: { label: 'Da integrare', tone: 'neutral', icon: CalendarClockIcon },
  delivered: { label: 'Consegnata', tone: 'success', icon: CircleCheckIcon },
  received: { label: 'Ricevuta', tone: 'success', icon: ArrowDownToLineIcon },
  draft: { label: 'Bozza', tone: 'neutral', icon: PencilLineIcon },
  issued: { label: 'Emessa', tone: 'info', icon: StampIcon },
  // Esiti degli import (SPECS §15, §16).
  imported: { label: 'Importata', tone: 'success', icon: CircleCheckIcon },
  duplicate: { label: 'Già presente', tone: 'neutral', icon: CopyIcon },
  error: { label: 'Errore', tone: 'danger', icon: OctagonXIcon },
  new: { label: 'Nuova', tone: 'success', icon: CirclePlusIcon },
  updated: { label: 'Aggiornata', tone: 'info', icon: RefreshCwIcon },
  unchanged: { label: 'Invariata', tone: 'neutral', icon: MinusIcon },
  skipped: { label: 'Saltata', tone: 'neutral', icon: SkipForwardIcon },
  // Stati degli invii allo SdI (SPECS §13).
  sdi_queued: { label: 'In coda', tone: 'neutral', icon: HourglassIcon },
  sdi_awaiting_upload: { label: 'Da caricare', tone: 'info', icon: UploadIcon },
  sdi_sent: { label: 'Inviata', tone: 'info', icon: SendIcon },
  sdi_delivered: { label: 'Consegnata', tone: 'success', icon: CircleCheckIcon },
  sdi_not_delivered: { label: 'Nel cassetto fiscale', tone: 'warning', icon: InboxIcon },
  sdi_accepted: { label: 'Accettata', tone: 'success', icon: CircleCheckIcon },
  sdi_terms_expired: { label: 'Decorrenza termini', tone: 'success', icon: CalendarCheckIcon },
  sdi_refused: { label: 'Rifiutata', tone: 'danger', icon: OctagonXIcon },
  sdi_failed: { label: 'Invio non riuscito', tone: 'danger', icon: TriangleAlertIcon },
  // Sistema Tessera Sanitaria (SPECS §18).
  ts_to_send: { label: 'Da trasmettere', tone: 'info', icon: ArrowUpFromLineIcon },
  ts_problem: { label: 'Sistema TS', tone: 'danger', icon: TriangleAlertIcon },
  ts_certificate: { label: 'Certificato', tone: 'warning', icon: CalendarClockIcon },
  ts_queued: { label: 'In coda', tone: 'neutral', icon: HourglassIcon },
  ts_accepted: { label: 'Accolto', tone: 'success', icon: CircleCheckIcon },
  ts_accepted_with_warnings: { label: 'Accolto con segnalazioni', tone: 'warning', icon: CircleCheckIcon },
  ts_rejected: { label: 'Scartato', tone: 'danger', icon: OctagonXIcon },
  ts_failed: { label: 'Non riuscito', tone: 'danger', icon: TriangleAlertIcon },
  // Backup ed email ai clienti.
  backup: { label: 'Backup', tone: 'warning', icon: DatabaseBackupIcon },
  backup_ok: { label: 'Attivo', tone: 'success', icon: CircleCheckIcon },
  email_failed: { label: 'Email non inviata', tone: 'danger', icon: MailXIcon },
  email_queued: { label: 'In invio', tone: 'neutral', icon: HourglassIcon },
  email_sent: { label: 'Inviata', tone: 'success', icon: MailCheckIcon },
  // Pagamenti con il POS.
  pos_reconcile: { label: 'POS da verificare', tone: 'danger', icon: CreditCardIcon },
}

const TONE_CLASS: Record<Tone, string> = {
  danger: 'bg-status-danger-bg text-status-danger',
  warning: 'bg-status-warning-bg text-status-warning',
  info: 'bg-status-info-bg text-status-info',
  success: 'bg-status-success-bg text-status-success',
  neutral: 'bg-status-neutral-bg text-status-neutral',
}

const status = computed(() => STATUS[props.kind])
const toneClass = computed(() => TONE_CLASS[status.value.tone])
</script>

<template>
  <span
    :class="[
      'inline-flex h-5 items-center gap-1 rounded px-1.5 text-xs font-medium whitespace-nowrap',
      toneClass,
    ]"
  >
    <component :is="status.icon" class="size-3.5" aria-hidden="true" />
    {{ label ?? status.label }}
  </span>
</template>
