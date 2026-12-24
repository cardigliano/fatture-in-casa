<!--
SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
import StatusBadge from '@/components/StatusBadge.vue'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { formatDate } from '@/composables/useDocumentKind'
import { callCore, errorMessage } from '@/lib/core'
import { formatEuro, type DueSelfInvoice } from '@fic/shared'
import { CircleCheckIcon } from '@lucide/vue'
import { shallowRef } from 'vue'
import { useRouter } from 'vue-router'
import { toast } from 'vue-sonner'

/** Autofatture › Da integrare (SPECS §17): acquisti che chiedono un'autofattura, le scadenze più vicine prima. */
const router = useRouter()
const items = shallowRef<DueSelfInvoice[] | null>(null)
const busy = shallowRef<number | null>(null)

async function load() {
  items.value = await callCore('selfInvoices.due')
}
void load()
defineExpose({ load })

async function create(d: DueSelfInvoice) {
  busy.value = d.purchaseId
  try {
    const af = await callCore('documents.derive', {
      id: d.purchaseId,
      kind: 'self_invoice',
      documentType: d.types[0],
    })
    await router.push(`/documenti/autofatture/${af.id}/modifica`)
  } catch (err) {
    toast.error(errorMessage(err))
  } finally {
    busy.value = null
  }
}
</script>

<template>
  <section class="flex flex-col gap-3" aria-labelledby="due-title">
    <h2 id="due-title" class="text-base font-semibold">Da integrare</h2>
    <p v-if="items && !items.length" class="flex items-center gap-2 text-[13px] text-muted-foreground">
      <CircleCheckIcon class="size-4 text-status-success" aria-hidden="true" />Nessun acquisto da integrare.
    </p>
    <Table v-else-if="items" class="table-fixed">
      <colgroup>
        <col />
        <col class="w-44" />
        <col class="w-28" />
        <col class="w-36" />
        <col class="w-48" />
      </colgroup>
      <TableHeader>
        <TableRow class="hover:bg-transparent">
          <TableHead class="text-xs text-muted-foreground">Fornitore</TableHead>
          <TableHead class="text-xs text-muted-foreground">Fattura</TableHead>
          <TableHead class="text-xs text-muted-foreground">Tipo</TableHead>
          <TableHead class="text-xs text-muted-foreground">Scadenza</TableHead>
          <TableHead><span class="sr-only">Azione</span></TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        <TableRow v-for="d in items" :key="d.purchaseId" class="hover:bg-transparent">
          <TableCell class="truncate font-medium">
            <RouterLink :to="`/documenti/acquisti/${d.purchaseId}`" class="hover:underline">{{
              d.supplier
            }}</RouterLink>
          </TableCell>
          <TableCell class="tabular">
            {{ d.number }} · {{ formatDate(d.date) }}
            <div class="text-xs text-muted-foreground">{{ formatEuro(d.total, d.currency) }}</div>
          </TableCell>
          <TableCell class="tabular">{{ d.types.join(' / ') }}</TableCell>
          <TableCell class="tabular">
            <StatusBadge
              v-if="d.status === 'overdue'"
              kind="overdue"
              :label="`Scaduta il ${formatDate(d.deadline)}`"
            />
            <span v-else>{{ formatDate(d.deadline) }}</span>
          </TableCell>
          <TableCell class="text-right">
            <Button v-if="d.selfInvoiceId" as-child variant="outline" size="sm">
              <RouterLink :to="`/documenti/autofatture/${d.selfInvoiceId}`">Riprendi la bozza</RouterLink>
            </Button>
            <Button v-else size="sm" :disabled="busy !== null" @click="create(d)"
              >Crea {{ d.types[0] }}</Button
            >
          </TableCell>
        </TableRow>
      </TableBody>
    </Table>
  </section>
</template>
