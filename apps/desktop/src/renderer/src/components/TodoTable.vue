<!--
SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { formatEuro, type TodoItem } from '@fic/shared'
import { ArrowRightIcon } from '@lucide/vue'
import StatusBadge from './StatusBadge.vue'
import TodoColumns from './TodoColumns.vue'

defineProps<{ items: TodoItem[] }>()

// Azione per tipo; la destinazione è il documento, o l'elenco se il documento non c'è.
const ACTIONS: Record<TodoItem['kind'], { label: string; to: string }> = {
  sdi_discarded: { label: 'Correggi', to: '/documenti/fatture' },
  sdi_to_send: { label: 'Invia', to: '/documenti/fatture' },
  overdue: { label: 'Vedi incassi', to: '/documenti/fatture' },
  self_invoice_due: { label: 'Crea autofattura', to: '/documenti/autofatture' },
  ts_to_send: { label: 'Trasmetti', to: '/documenti/fatture' },
  ts_problem: { label: 'Vedi esito', to: '/documenti/fatture' },
  ts_certificate: { label: 'Apri Sistema', to: '/impostazioni/sistema' },
  backup: { label: 'Apri Backup', to: '/impostazioni/backup' },
  pos_reconcile: { label: 'Vedi incassi', to: '/documenti/fatture' },
  email_failed: { label: 'Vedi email', to: '/documenti/fatture' },
}
</script>

<template>
  <Table class="table-fixed">
    <TodoColumns />
    <TableHeader>
      <TableRow class="hover:bg-transparent">
        <TableHead class="text-xs text-muted-foreground">Stato</TableHead>
        <TableHead class="text-xs text-muted-foreground">Documento</TableHead>
        <TableHead class="text-right text-xs text-muted-foreground">Importo</TableHead>
        <TableHead><span class="sr-only">Azione</span></TableHead>
      </TableRow>
    </TableHeader>
    <TableBody>
      <TableRow
        v-for="(item, i) in items"
        :key="`${item.kind}-${item.documentId}-${i}`"
        class="hover:bg-transparent"
      >
        <TableCell class="align-top"><StatusBadge :kind="item.kind" /></TableCell>
        <TableCell class="whitespace-normal">
          <div class="font-medium">{{ item.title }}</div>
          <div class="text-[13px] text-muted-foreground">{{ item.detail }}</div>
        </TableCell>
        <TableCell class="tabular align-top text-right">
          {{ item.amount ? formatEuro(item.amount) : '' }}
        </TableCell>
        <TableCell class="align-top text-right">
          <Button as-child variant="link" size="sm" class="h-auto px-0">
            <RouterLink :to="item.link ?? ACTIONS[item.kind].to">
              {{ ACTIONS[item.kind].label }}
              <ArrowRightIcon data-icon="inline-end" />
            </RouterLink>
          </Button>
        </TableCell>
      </TableRow>
    </TableBody>
  </Table>
</template>
