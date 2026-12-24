<!--
SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
import {
  Pagination,
  PaginationContent,
  PaginationEllipsis,
  PaginationItem,
  PaginationNext,
  PaginationPrevious,
} from '@/components/ui/pagination'
import { ChevronLeftIcon, ChevronRightIcon } from '@lucide/vue'
import { computed } from 'vue'

/**
 * Paginazione degli elenchi: a sinistra "Pagina 3 di 12 · 51–75 di 287", a destra Precedente, i numeri di pagina
 * (prima e ultima sempre visibili, i puntini in mezzo) e Successiva. Non compare se basta una pagina.
 */
const props = defineProps<{ page: number; total: number; pageSize: number; noun?: string }>()
const emit = defineEmits<{ 'update:page': [number] }>()

const pages = computed(() => Math.max(1, Math.ceil(props.total / props.pageSize)))
const first = computed(() => (props.page - 1) * props.pageSize + 1)
const last = computed(() => Math.min(props.page * props.pageSize, props.total))
const n = (v: number) => v.toLocaleString('it-IT')
</script>

<template>
  <div v-if="total > pageSize" class="flex flex-wrap items-center justify-between gap-3">
    <p class="text-[13px] text-muted-foreground tabular" aria-live="polite">
      Pagina {{ n(page) }} di {{ n(pages) }} · {{ n(first) }}–{{ n(last) }} di {{ n(total)
      }}{{ noun ? ` ${noun}` : '' }}
    </p>
    <Pagination
      :page="page"
      :total="total"
      :items-per-page="pageSize"
      :sibling-count="1"
      show-edges
      class="mx-0 w-auto"
      @update:page="(p: number) => emit('update:page', p)"
    >
      <PaginationContent v-slot="{ items }" class="gap-1">
        <PaginationPrevious aria-label="Pagina precedente">
          <ChevronLeftIcon /><span class="hidden sm:block">Precedente</span>
        </PaginationPrevious>
        <template v-for="(item, index) in items" :key="index">
          <PaginationItem
            v-if="item.type === 'page'"
            :value="item.value"
            :is-active="item.value === page"
            :aria-current="item.value === page ? 'page' : undefined"
            :aria-label="`Pagina ${item.value}`"
            class="tabular"
          >
            {{ item.value }}
          </PaginationItem>
          <PaginationEllipsis v-else :index="index" />
        </template>
        <PaginationNext aria-label="Pagina successiva">
          <span class="hidden sm:block">Successiva</span><ChevronRightIcon />
        </PaginationNext>
      </PaginationContent>
    </Pagination>
  </div>
</template>
