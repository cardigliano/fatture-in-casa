<!--
SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
import SortableHead from '@/components/SortableHead.vue'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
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
import ListPagination from '@/components/ListPagination.vue'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useDebounced } from '@/composables/useDebounced'
import { callCore, errorMessage } from '@/lib/core'
import { CONTACT_TYPES, type ContactListResult } from '@fic/shared'
import { PlusIcon, SearchIcon, SheetIcon, TriangleAlertIcon, UsersIcon } from '@lucide/vue'
import { computed, shallowRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'

type Role = 'all' | 'customers' | 'suppliers'
type Sort = 'name' | 'city' | 'vatNumber' | 'createdAt'
const PAGE_SIZE = 25

const route = useRoute()
const router = useRouter()

// Lo stato dell'elenco sta nell'URL: tornando indietro da una scheda si ritrova la stessa pagina.
const q = route.query
const searchInput = shallowRef(String(q['cerca'] ?? ''))
const search = useDebounced(searchInput.value)
watch(searchInput, (v) => (search.value = v))
const role = shallowRef<Role>(
  (['all', 'customers', 'suppliers'] as const).find((r) => r === q['ruolo']) ?? 'all',
)
const sort = shallowRef<Sort>(
  (['name', 'city', 'vatNumber', 'createdAt'] as const).find((s) => s === q['ordina']) ?? 'name',
)
const dir = shallowRef<'asc' | 'desc'>(q['verso'] === 'desc' ? 'desc' : 'asc')
const page = shallowRef(Math.max(1, Number(q['pagina']) || 1))

const result = shallowRef<ContactListResult>()
const loading = shallowRef(true)
const error = shallowRef<string | null>(null)

const query = computed(() => ({
  search: search.value,
  role: role.value,
  sort: sort.value,
  dir: dir.value,
  page: page.value,
  pageSize: PAGE_SIZE,
}))

watch([search, role], () => (page.value = 1))

watch(
  query,
  async (qv, _old, onCleanup) => {
    let stale = false
    onCleanup(() => (stale = true))
    void router.replace({
      query: {
        ...(qv.search ? { cerca: qv.search } : {}),
        ...(qv.role !== 'all' ? { ruolo: qv.role } : {}),
        ...(qv.sort !== 'name' ? { ordina: qv.sort } : {}),
        ...(qv.dir !== 'asc' ? { verso: qv.dir } : {}),
        ...(qv.page > 1 ? { pagina: String(qv.page) } : {}),
      },
    })
    loading.value = true
    try {
      const r = await callCore('contacts.list', qv)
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

const filtered = computed(() => Boolean(search.value) || role.value !== 'all')
const items = computed(() => result.value?.items ?? [])
const total = computed(() => result.value?.total ?? 0)
const rangeLabel = computed(() => {
  if (!total.value) return ''
  const from = (page.value - 1) * PAGE_SIZE + 1
  const to = Math.min(page.value * PAGE_SIZE, total.value)
  return `${from}–${to} di ${total.value}`
})

function open(id: number) {
  void router.push(`/anagrafiche/${id}`)
}
</script>

<template>
  <div class="mx-auto flex max-w-6xl flex-col gap-5 px-8 py-7">
    <header class="flex items-end gap-3">
      <div class="flex flex-col gap-1">
        <h1 class="text-2xl font-semibold tracking-tight">Clienti e fornitori</h1>
        <p class="text-muted-foreground">Le anagrafiche che usi nelle fatture e negli acquisti.</p>
      </div>
      <Button as-child variant="outline" class="ml-auto">
        <RouterLink to="/anagrafiche/importa">
          <SheetIcon data-icon="inline-start" />
          Importa da Excel o CSV
        </RouterLink>
      </Button>
      <Button as-child>
        <RouterLink to="/anagrafiche/nuova">
          <PlusIcon data-icon="inline-start" />
          Nuova anagrafica
        </RouterLink>
      </Button>
    </header>

    <div class="flex flex-wrap items-center gap-3">
      <div class="relative w-full max-w-sm">
        <SearchIcon
          class="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden="true"
        />
        <Input
          v-model="searchInput"
          type="search"
          class="pl-8"
          placeholder="Nome, partita IVA, codice fiscale, comune…"
          aria-label="Cerca anagrafiche"
        />
      </div>
      <Tabs v-model="role">
        <TabsList>
          <TabsTrigger value="all">Tutti</TabsTrigger>
          <TabsTrigger value="customers">Clienti</TabsTrigger>
          <TabsTrigger value="suppliers">Fornitori</TabsTrigger>
        </TabsList>
      </Tabs>
      <span class="ml-auto text-[13px] text-muted-foreground tabular" aria-live="polite">{{
        rangeLabel
      }}</span>
    </div>

    <Alert v-if="error" variant="destructive">
      <TriangleAlertIcon />
      <AlertTitle>Non riesco a leggere le anagrafiche</AlertTitle>
      <AlertDescription>{{ error }}</AlertDescription>
    </Alert>

    <Skeleton v-else-if="loading && !result" class="h-64 w-full" />

    <Empty v-else-if="!items.length" class="gap-3 border p-8 md:p-8">
      <EmptyHeader>
        <EmptyMedia variant="icon"><UsersIcon /></EmptyMedia>
        <EmptyTitle>{{ filtered ? 'Nessuna anagrafica trovata' : 'Ancora nessuna anagrafica' }}</EmptyTitle>
        <EmptyDescription>
          {{
            filtered
              ? 'Prova a cercare con altre parole o a togliere il filtro.'
              : 'Aggiungi i tuoi clienti e fornitori: li ritrovi quando crei una fattura.'
          }}
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent v-if="!filtered">
        <Button as-child size="sm">
          <RouterLink to="/anagrafiche/nuova">Nuova anagrafica</RouterLink>
        </Button>
      </EmptyContent>
    </Empty>

    <template v-else>
      <Table :class="['table-fixed', loading ? 'opacity-60' : '']">
        <colgroup>
          <col />
          <col class="w-48" />
          <col class="w-52" />
          <col class="w-44" />
        </colgroup>
        <TableHeader>
          <TableRow class="hover:bg-transparent">
            <SortableHead label="Nome" column="name" :sort="sort" :dir="dir" @sort="toggleSort" />
            <SortableHead
              label="Partita IVA / CF"
              column="vatNumber"
              :sort="sort"
              :dir="dir"
              @sort="toggleSort"
            />
            <SortableHead label="Comune" column="city" :sort="sort" :dir="dir" @sort="toggleSort" />
            <TableHead class="text-xs text-muted-foreground">Ruolo</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow
            v-for="c in items"
            :key="c.id"
            class="cursor-pointer"
            tabindex="0"
            @click="open(c.id)"
            @keydown.enter="open(c.id)"
          >
            <TableCell class="whitespace-normal">
              <RouterLink
                :to="`/anagrafiche/${c.id}`"
                class="font-medium hover:underline"
                tabindex="-1"
                @click.stop
              >
                {{ c.displayName }}
              </RouterLink>
              <div class="text-[13px] text-muted-foreground">{{ CONTACT_TYPES[c.type] }}</div>
            </TableCell>
            <TableCell class="tabular truncate">{{ c.vatNumber || c.taxCode || '—' }}</TableCell>
            <TableCell class="truncate">
              {{ c.city || '—'
              }}<span v-if="c.province" class="text-muted-foreground"> ({{ c.province }})</span>
            </TableCell>
            <TableCell>
              <div class="flex gap-1">
                <Badge v-if="c.isCustomer" variant="secondary">Cliente</Badge>
                <Badge v-if="c.isSupplier" variant="outline">Fornitore</Badge>
              </div>
            </TableCell>
          </TableRow>
        </TableBody>
      </Table>

      <ListPagination
        :page="page"
        :total="total"
        :page-size="PAGE_SIZE"
        noun="anagrafiche"
        @update:page="(p) => (page = p)"
      />
    </template>
  </div>
</template>
