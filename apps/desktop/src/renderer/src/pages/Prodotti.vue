<!--
SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
import ListPagination from '@/components/ListPagination.vue'
import SortableHead from '@/components/SortableHead.vue'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useDebounced } from '@/composables/useDebounced'
import { callCore, errorMessage } from '@/lib/core'
import { formatDecimal, type ProductListResult } from '@fic/shared'
import { PackageIcon, PlusIcon, SearchIcon, TriangleAlertIcon } from '@lucide/vue'
import { computed, shallowRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'

type Sort = 'name' | 'unitPrice'
const PAGE_SIZE = 25

const route = useRoute()
const router = useRouter()

// Lo stato dell'elenco sta nell'URL: tornando indietro da una scheda si ritrova la stessa pagina.
const q = route.query
const searchInput = shallowRef(String(q['cerca'] ?? ''))
const search = useDebounced(searchInput.value)
watch(searchInput, (v) => (search.value = v))
const sort = shallowRef<Sort>(q['ordina'] === 'unitPrice' ? 'unitPrice' : 'name')
const dir = shallowRef<'asc' | 'desc'>(q['verso'] === 'desc' ? 'desc' : 'asc')
const page = shallowRef(Math.max(1, Number(q['pagina']) || 1))

const result = shallowRef<ProductListResult>()
const loading = shallowRef(true)
const error = shallowRef<string | null>(null)

const query = computed(() => ({
  search: search.value,
  sort: sort.value,
  dir: dir.value,
  page: page.value,
  pageSize: PAGE_SIZE,
}))

watch(search, () => (page.value = 1))

watch(
  query,
  async (qv, _old, onCleanup) => {
    let stale = false
    onCleanup(() => (stale = true))
    void router.replace({
      query: {
        ...(qv.search ? { cerca: qv.search } : {}),
        ...(qv.sort !== 'name' ? { ordina: qv.sort } : {}),
        ...(qv.dir !== 'asc' ? { verso: qv.dir } : {}),
        ...(qv.page > 1 ? { pagina: String(qv.page) } : {}),
      },
    })
    loading.value = true
    try {
      const r = await callCore('products.list', qv)
      if (!stale) {
        result.value = r
        error.value = null
      }
    } catch (err) {
      if (!stale) error.value = errorMessage(err)
    } finally {
      if (!stale) loading.value = false
    }
  },
  { immediate: true },
)

function toggleSort(column: string) {
  if (sort.value === column) dir.value = dir.value === 'asc' ? 'desc' : 'asc'
  else {
    sort.value = column as Sort
    dir.value = 'asc'
  }
}

const items = computed(() => result.value?.items ?? [])
const total = computed(() => result.value?.total ?? 0)

function open(id: number) {
  void router.push(`/prodotti/${id}`)
}
</script>

<template>
  <div class="mx-auto flex max-w-6xl flex-col gap-5 px-8 py-7">
    <header class="flex items-end gap-3">
      <div class="flex flex-col gap-1">
        <h1 class="text-2xl font-semibold tracking-tight">Prodotti/Servizi</h1>
        <p class="text-muted-foreground">Quello che vendi, pronto da inserire nelle righe delle fatture.</p>
      </div>
      <Button as-child class="ml-auto">
        <RouterLink to="/prodotti/nuovo">
          <PlusIcon data-icon="inline-start" />
          Nuovo prodotto o servizio
        </RouterLink>
      </Button>
    </header>

    <div class="relative w-full max-w-sm">
      <SearchIcon
        class="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
        aria-hidden="true"
      />
      <Input
        v-model="searchInput"
        type="search"
        class="pl-8"
        placeholder="Nome o descrizione…"
        aria-label="Cerca prodotti e servizi"
      />
    </div>

    <Alert v-if="error" variant="destructive">
      <TriangleAlertIcon />
      <AlertTitle>Non riesco a leggere i prodotti e servizi</AlertTitle>
      <AlertDescription>{{ error }}</AlertDescription>
    </Alert>

    <Skeleton v-else-if="loading && !result" class="h-64 w-full" />

    <Empty v-else-if="!items.length" class="gap-3 border p-8 md:p-8">
      <EmptyHeader>
        <EmptyMedia variant="icon"><PackageIcon /></EmptyMedia>
        <EmptyTitle>{{
          search ? 'Nessun prodotto o servizio trovato' : 'Ancora nessun prodotto o servizio'
        }}</EmptyTitle>
        <EmptyDescription>
          {{
            search
              ? 'Prova a cercare con altre parole.'
              : 'Aggiungi quello che vendi più spesso: lo scegli dalle righe della fattura, senza riscriverlo.'
          }}
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent v-if="!search">
        <Button as-child size="sm">
          <RouterLink to="/prodotti/nuovo">Nuovo prodotto o servizio</RouterLink>
        </Button>
      </EmptyContent>
    </Empty>

    <template v-else>
      <Table :class="['table-fixed', loading ? 'opacity-60' : '']">
        <colgroup>
          <col class="w-72" />
          <col />
          <col class="w-40" />
        </colgroup>
        <TableHeader>
          <TableRow class="hover:bg-transparent">
            <SortableHead label="Nome" column="name" :sort="sort" :dir="dir" @sort="toggleSort" />
            <TableHead class="text-xs text-muted-foreground">Descrizione</TableHead>
            <SortableHead
              label="Prezzo"
              column="unitPrice"
              align="right"
              :sort="sort"
              :dir="dir"
              @sort="toggleSort"
            />
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow
            v-for="p in items"
            :key="p.id"
            class="cursor-pointer"
            tabindex="0"
            @click="open(p.id)"
            @keydown.enter="open(p.id)"
          >
            <TableCell class="whitespace-normal">
              <RouterLink
                :to="`/prodotti/${p.id}`"
                class="font-medium break-words hover:underline"
                tabindex="-1"
                @click.stop
              >
                {{ p.name }}
              </RouterLink>
            </TableCell>
            <TableCell class="truncate text-muted-foreground">{{ p.description || '—' }}</TableCell>
            <TableCell class="text-right tabular">€ {{ formatDecimal(p.unitPrice, 2) }}</TableCell>
          </TableRow>
        </TableBody>
      </Table>

      <ListPagination
        :page="page"
        :total="total"
        :page-size="PAGE_SIZE"
        noun="prodotti e servizi"
        @update:page="(p) => (page = p)"
      />
    </template>
  </div>
</template>
