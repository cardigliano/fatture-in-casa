<!--
SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { formatDate } from '@/composables/useDocumentKind'
import { callCore } from '@/lib/core'
import { formatEuro, type VatDueMonth } from '@fic/shared'
import { shallowRef } from 'vue'

/** Forfettario: IVA delle autofatture da versare con F24, per mese (SPECS §17). Assente negli altri regimi. */
const months = shallowRef<VatDueMonth[] | null>(null)
void callCore('selfInvoices.vatDue').then((m) => (months.value = m))
const monthLabel = (m: string) =>
  new Intl.DateTimeFormat('it-IT', { month: 'long', year: 'numeric' }).format(new Date(`${m}-01T12:00:00`))
</script>

<template>
  <section v-if="months" class="flex flex-col gap-3 rounded-lg border p-4" aria-labelledby="f24-title">
    <div class="flex flex-col gap-0.5">
      <h2 id="f24-title" class="text-[15px] font-semibold">IVA da versare con F24</h2>
      <p class="text-[13px] text-muted-foreground">
        Nel forfettario l'IVA delle autofatture non si detrae: si versa entro il 16 del mese successivo.
      </p>
    </div>
    <Table>
      <TableHeader>
        <TableRow class="hover:bg-transparent">
          <TableHead class="text-xs text-muted-foreground">Mese</TableHead>
          <TableHead class="text-right text-xs text-muted-foreground">IVA</TableHead>
          <TableHead class="text-xs text-muted-foreground">Entro il</TableHead>
          <TableHead class="text-xs text-muted-foreground">Codice tributo</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        <TableRow v-for="m in months" :key="m.month" class="hover:bg-transparent">
          <TableCell class="capitalize">{{ monthLabel(m.month) }}</TableCell>
          <TableCell :class="['text-right tabular', m.count ? 'font-medium' : 'text-muted-foreground']">{{
            formatEuro(m.tax)
          }}</TableCell>
          <TableCell class="tabular">{{ m.count ? formatDate(m.dueDate) : '—' }}</TableCell>
          <TableCell class="tabular">{{ m.count ? m.taxCode : '—' }}</TableCell>
        </TableRow>
      </TableBody>
    </Table>
  </section>
</template>
