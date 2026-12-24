<!--
SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
import { Table, TableBody, TableCell, TableRow } from '@/components/ui/table'
import { formatEuro, type Arrival } from '@fic/shared'
import StatusBadge from './StatusBadge.vue'
import TodoColumns from './TodoColumns.vue'

defineProps<{ arrivals: Arrival[] }>()

const when = new Intl.DateTimeFormat('it-IT', {
  day: 'numeric',
  month: 'long',
  hour: '2-digit',
  minute: '2-digit',
})
</script>

<template>
  <Table class="table-fixed">
    <TodoColumns />
    <TableBody>
      <TableRow v-for="a in arrivals" :key="`${a.kind}-${a.documentId}`" class="hover:bg-transparent">
        <TableCell class="align-top"><StatusBadge :kind="a.kind" /></TableCell>
        <TableCell class="whitespace-normal">
          <RouterLink v-if="a.link" :to="a.link" class="font-medium hover:underline">{{
            a.title
          }}</RouterLink>
          <div v-else class="font-medium">{{ a.title }}</div>
          <div class="text-[13px] text-muted-foreground tabular">{{ when.format(new Date(a.at)) }}</div>
        </TableCell>
        <TableCell class="tabular align-top text-right">{{ a.amount ? formatEuro(a.amount) : '' }}</TableCell>
        <TableCell />
      </TableRow>
    </TableBody>
  </Table>
</template>
