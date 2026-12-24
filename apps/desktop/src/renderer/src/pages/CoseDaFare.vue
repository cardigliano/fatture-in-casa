<!--
SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { Skeleton } from '@/components/ui/skeleton'
import { useCoreQuery } from '@/composables/useCoreQuery'
import { sampleOverview, useSample } from '@/dev/sample'
import { useCompany } from '@/composables/useCompany'
import { callCore } from '@/lib/core'
import { computed } from 'vue'
import { formatLongDate, missingForInvoicing } from '@fic/shared'
import { Building2Icon, CircleCheckBigIcon, InboxIcon, TriangleAlertIcon } from '@lucide/vue'
import ArrivalsTable from '../components/ArrivalsTable.vue'
import LegalStorageCard from '../components/LegalStorageCard.vue'
import TodoTable from '../components/TodoTable.vue'
import YearFigures from '../components/YearFigures.vue'

const today = new Date()
const year = today.getFullYear()

const overview = useCoreQuery(() =>
  useSample ? Promise.resolve(sampleOverview) : callCore('todo.overview', { year }),
)
const { company } = useCompany()
const missing = computed(() => (useSample || !company.value ? [] : missingForInvoicing(company.value)))
</script>

<template>
  <div class="mx-auto flex max-w-6xl flex-col gap-7 px-8 py-7">
    <header class="flex items-end gap-3">
      <div class="flex flex-col gap-1">
        <h1 class="text-2xl font-semibold tracking-tight">Cose da fare</h1>
        <p class="text-[13px] text-muted-foreground">{{ formatLongDate(today) }}</p>
      </div>
      <Badge v-if="useSample" variant="outline" class="mb-1 ml-auto border-dashed text-muted-foreground">
        Dati di esempio
      </Badge>
    </header>

    <Alert v-if="missing.length">
      <Building2Icon />
      <AlertTitle>Completa i dati dell'azienda per emettere fatture elettroniche</AlertTitle>
      <AlertDescription class="flex flex-wrap items-center gap-x-4 gap-y-2">
        Mancano: {{ missing.join(', ') }}.
        <Button as-child size="sm" variant="outline">
          <RouterLink to="/azienda">Completa i dati</RouterLink>
        </Button>
      </AlertDescription>
    </Alert>

    <Alert v-if="overview.error.value" variant="destructive">
      <TriangleAlertIcon />
      <AlertTitle>Non riesco a leggere i dati</AlertTitle>
      <AlertDescription class="flex flex-wrap items-center gap-x-4 gap-y-2">
        {{ overview.error.value }}
        <Button size="sm" variant="outline" @click="overview.reload()">Riprova</Button>
      </AlertDescription>
    </Alert>

    <template v-else-if="overview.loading.value || !overview.data.value">
      <Skeleton class="h-[92px] w-full" />
      <Skeleton class="h-48 w-full" />
    </template>

    <template v-else>
      <YearFigures :figures="overview.data.value.year" />

      <section class="flex flex-col gap-2" aria-labelledby="todo-title">
        <h2 id="todo-title" class="text-base font-semibold">Richiedono un'azione</h2>
        <TodoTable v-if="overview.data.value.items.length" :items="overview.data.value.items" />
        <Empty v-else class="gap-3 border p-6 md:p-6">
          <EmptyHeader>
            <EmptyMedia variant="icon"><CircleCheckBigIcon /></EmptyMedia>
            <EmptyTitle>Niente da fare</EmptyTitle>
            <EmptyDescription>
              Qui compaiono le fatture scartate dallo SdI, quelle da inviare, gli incassi scaduti e le
              autofatture da integrare.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      </section>

      <LegalStorageCard v-if="!useSample" reminder />

      <section class="flex flex-col gap-2" aria-labelledby="arrivals-title">
        <h2 id="arrivals-title" class="text-base font-semibold">Arrivati dallo SdI</h2>
        <ArrivalsTable v-if="overview.data.value.arrivals.length" :arrivals="overview.data.value.arrivals" />
        <Empty v-else class="gap-3 border p-6 md:p-6">
          <EmptyHeader>
            <EmptyMedia variant="icon"><InboxIcon /></EmptyMedia>
            <EmptyTitle>Ancora nulla</EmptyTitle>
            <EmptyDescription>
              Gli esiti delle fatture inviate e le fatture dei fornitori ricevute via PEC compariranno qui.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      </section>
    </template>
  </div>
</template>
