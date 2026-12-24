// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import type { StatusKind } from '@/components/StatusBadge.vue'
import type { DocumentListItem, SdiStatus } from '@fic/shared'

/** Badge di uno stato SdI; null = emessa e non ancora inviata. */
export function sdiBadge(status: SdiStatus | null): StatusKind {
  return status === null ? 'sdi_to_send' : (`sdi_${status}` as StatusKind)
}

/** Badge del Sistema TS per una fattura sanitaria (SPECS §18). */
export function tsBadge(status: DocumentListItem['tsStatus']): { kind: StatusKind; label: string } {
  switch (status) {
    case null:
      return { kind: 'ts_to_send', label: 'TS da trasmettere' }
    case 'queued':
      return { kind: 'ts_queued', label: 'TS in coda' }
    case 'accepted':
    case 'accepted_with_warnings':
      return {
        kind: status === 'accepted' ? 'ts_accepted' : 'ts_accepted_with_warnings',
        label: 'Trasmessa al TS',
      }
    case 'cancelled':
      return { kind: 'unchanged', label: 'Cancellata dal TS' }
    case 'rejected':
      return { kind: 'ts_rejected', label: 'Scartata dal TS' }
    case 'failed':
      return { kind: 'ts_failed', label: 'TS non riuscito' }
  }
}
