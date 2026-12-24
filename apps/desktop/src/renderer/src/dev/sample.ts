// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import type { TodoOverview } from '@fic/shared'

/**
 * Dati di esempio per vedere la schermata piena prima che esistano i documenti
 * (VITE_FIC_SAMPLE=1). Nomi e importi sono inventati; la pagina li segnala come esempio.
 */
export const sampleOverview: TodoOverview = {
  items: [
    {
      kind: 'sdi_discarded',
      documentId: 49,
      title: 'FT 49/2026 · Rossi Impianti srl',
      detail: 'Codice fiscale del cliente non valido (00305)',
      amount: '2196.00',
      dueDate: null,
      link: null,
    },
    {
      kind: 'sdi_discarded',
      documentId: 47,
      title: 'FT 47/2026 · Studio Bianchi',
      detail: 'Codice fiscale del cliente non valido (00305)',
      amount: '732.00',
      dueDate: null,
      link: null,
    },
    {
      kind: 'sdi_to_send',
      documentId: 52,
      title: 'FT 52, 53 e 54/2026',
      detail: 'Emesse oggi, non ancora inviate allo SdI',
      amount: '4392.00',
      dueDate: null,
      link: null,
    },
    {
      kind: 'overdue',
      documentId: 31,
      title: '4 fatture non incassate',
      detail: 'La più vecchia: FT 31/2026 Ferri Arredamenti, 62 giorni',
      amount: '3240.00',
      dueDate: '2026-10-17',
      link: null,
    },
    {
      kind: 'self_invoice_due',
      documentId: 1840,
      title: 'Autofattura TD17 · Hetzner Online GmbH',
      detail: "Acquisto 1840-2026, servizi dall'estero",
      amount: '59.90',
      dueDate: '2027-01-15',
      link: null,
    },
  ],
  arrivals: [
    {
      kind: 'delivered',
      documentId: 51,
      title: 'FT 51/2026 · Ottica Moretti snc',
      at: '2026-12-16T10:42:00',
      amount: '976.00',
      link: null,
    },
    {
      kind: 'received',
      documentId: 900,
      title: 'Acquisto · Enel Energia spa',
      at: '2026-12-16T08:15:00',
      amount: '128.40',
      link: null,
    },
  ],
  year: {
    year: 2026,
    toCollect: '8915.60',
    overdue: '3240.00',
    revenue: '64230.00',
    collected: '55314.40',
    expenses: '18450.00',
    receivablesAvailable: true,
  },
}

export const useSample = import.meta.env['VITE_FIC_SAMPLE'] === '1'
