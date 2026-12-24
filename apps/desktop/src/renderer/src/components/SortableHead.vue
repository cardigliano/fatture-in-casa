<!--
SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
import { TableHead } from '@/components/ui/table'
import { ArrowDownIcon, ArrowUpIcon, ChevronsUpDownIcon } from '@lucide/vue'
import { computed } from 'vue'

const props = defineProps<{
  label: string
  column: string
  sort: string
  dir: 'asc' | 'desc'
  align?: 'right'
}>()
const emit = defineEmits<{ sort: [column: string] }>()

const active = computed(() => props.sort === props.column)
const ariaSort = computed(() => (active.value ? (props.dir === 'asc' ? 'ascending' : 'descending') : 'none'))
</script>

<template>
  <TableHead :aria-sort="ariaSort" :class="align === 'right' ? 'text-right' : ''">
    <button
      type="button"
      :class="[
        'inline-flex items-center gap-1 rounded text-xs font-medium hover:text-foreground',
        active ? 'text-foreground' : 'text-muted-foreground',
      ]"
      @click="emit('sort', column)"
    >
      {{ label }}
      <ArrowUpIcon v-if="active && dir === 'asc'" class="size-3.5" aria-hidden="true" />
      <ArrowDownIcon v-else-if="active" class="size-3.5" aria-hidden="true" />
      <ChevronsUpDownIcon v-else class="size-3.5 opacity-50" aria-hidden="true" />
    </button>
  </TableHead>
</template>
