<!--
SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { Input } from '@/components/ui/input'
import ListPagination from '@/components/ListPagination.vue'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useDebounced } from '@/composables/useDebounced'
import { callCore, errorMessage } from '@/lib/core'
import {
  ACTIVITY_ACTIONS,
  ACTIVITY_CATEGORIES,
  type ActivityCategory,
  type ActivityListResult,
} from '@fic/shared'
import { ScrollTextIcon, SearchIcon, TriangleAlertIcon } from '@lucide/vue'
import { computed, shallowRef, watch } from 'vue'

/**
 * Registro attività (SPECS §23, senza colonna utente): emissioni, invii, impostazioni, backup. Delle
 * impostazioni si vedono i campi cambiati, mai i valori.
 */
const PAGE_SIZE = 50
type Category = 'all' | ActivityCategory

const searchInput = shallowRef('')
const search = useDebounced('')
watch(searchInput, (v) => (search.value = v))
const category = shallowRef<Category>('all')
const page = shallowRef(1)
const result = shallowRef<ActivityListResult>()
const loading = shallowRef(true)
const error = shallowRef<string | null>(null)

watch([search, category], () => (page.value = 1))
watch(
  () => ({ search: search.value, category: category.value, page: page.value, pageSize: PAGE_SIZE }),
  async (q, _o, onCleanup) => {
    let stale = false
    onCleanup(() => (stale = true))
    loading.value = true
    try {
      const r = await callCore('activity.list', q)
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

const label = (action: string) => ACTIVITY_ACTIONS[action as keyof typeof ACTIVITY_ACTIONS]?.label ?? action
const when = (iso: string) =>
  new Intl.DateTimeFormat('it-IT', { dateStyle: 'short', timeStyle: 'medium' }).format(new Date(iso))
const total = computed(() => result.value?.total ?? 0)
const filtered = computed(() => Boolean(search.value) || category.value !== 'all')
</script>

<template>
  <div class="mx-auto flex max-w-6xl flex-col gap-5 px-8 py-7">
    <header class="flex flex-col gap-1">
      <h1 class="text-2xl font-semibold tracking-tight">Registro attività</h1>
      <p class="text-[13px] text-muted-foreground">
        Le operazioni fiscali e amministrative fatte nell'app: emissioni, invii, modifiche alle impostazioni,
        backup. Delle impostazioni si registrano i campi cambiati, mai i valori.
      </p>
    </header>

    <div class="flex flex-wrap items-center gap-3">
      <div class="relative w-80">
        <SearchIcon
          class="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden="true"
        />
        <Input
          v-model="searchInput"
          type="search"
          class="pl-8"
          placeholder="Documento, cliente, azione…"
          aria-label="Cerca nel registro"
        />
      </div>
      <Tabs v-model="category">
        <TabsList>
          <TabsTrigger value="all">Tutto</TabsTrigger>
          <TabsTrigger v-for="(l, key) in ACTIVITY_CATEGORIES" :key="key" :value="key">{{ l }}</TabsTrigger>
        </TabsList>
      </Tabs>
      <span class="ml-auto text-[13px] text-muted-foreground tabular" aria-live="polite">
        {{ total ? `${total.toLocaleString('it-IT')} ${total === 1 ? 'voce' : 'voci'}` : '' }}
      </span>
    </div>

    <Alert v-if="error" variant="destructive">
      <TriangleAlertIcon />
      <AlertTitle>Non riesco a leggere il registro</AlertTitle>
      <AlertDescription>{{ error }}</AlertDescription>
    </Alert>
    <Skeleton v-else-if="loading && !result" class="h-64 w-full" />
    <Empty v-else-if="!result?.items.length" class="gap-3 border p-8 md:p-8">
      <EmptyHeader>
        <EmptyMedia variant="icon"><ScrollTextIcon /></EmptyMedia>
        <EmptyTitle>{{ filtered ? 'Nessuna voce trovata' : 'Il registro è vuoto' }}</EmptyTitle>
        <EmptyDescription>
          {{
            filtered
              ? 'Prova con altre parole o un’altra categoria.'
              : 'Qui compaiono le emissioni, gli invii e le modifiche alle impostazioni.'
          }}
        </EmptyDescription>
      </EmptyHeader>
    </Empty>

    <template v-else>
      <Table :class="['table-fixed', loading ? 'opacity-60' : '']">
        <colgroup>
          <col class="w-40" />
          <col class="w-64" />
          <col />
        </colgroup>
        <TableHeader>
          <TableRow class="hover:bg-transparent">
            <TableHead class="text-xs text-muted-foreground">Quando</TableHead>
            <TableHead class="text-xs text-muted-foreground">Azione</TableHead>
            <TableHead class="text-xs text-muted-foreground">Oggetto e dettagli</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow v-for="e in result.items" :key="e.id" class="hover:bg-transparent">
            <TableCell class="align-top text-[13px] tabular">{{ when(e.at) }}</TableCell>
            <TableCell class="align-top font-medium whitespace-normal">{{ label(e.action) }}</TableCell>
            <TableCell class="whitespace-normal">
              <RouterLink v-if="e.link && e.subject" :to="e.link" class="text-primary hover:underline">{{
                e.subject
              }}</RouterLink>
              <span v-else-if="e.subject">{{ e.subject }}</span>
              <div v-if="e.details" class="text-[13px] text-muted-foreground selectable">{{ e.details }}</div>
            </TableCell>
          </TableRow>
        </TableBody>
      </Table>

      <ListPagination
        :page="page"
        :total="total"
        :page-size="PAGE_SIZE"
        noun="voci"
        @update:page="(p) => (page = p)"
      />
    </template>
  </div>
</template>
