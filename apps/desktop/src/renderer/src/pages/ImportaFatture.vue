<!--
SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
import StatusBadge from '@/components/StatusBadge.vue'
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
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { callCore, errorMessage } from '@/lib/core'
import { KINDS, type ImportJobStatus, type ImportOutcome } from '@fic/shared'
import { CircleAlertIcon, FileInputIcon, FolderOpenIcon, FolderSearchIcon, SquareIcon } from '@lucide/vue'
import { computed, onBeforeUnmount, shallowRef } from 'vue'

/**
 * Importa fatture (SPECS §15): fatture dei fornitori (acquisti) o emesse con un altro programma, da file XML,
 * p7m o zip. L'import gira nel core in background; qui si mostra l'avanzamento e l'esito di ogni fattura.
 */
const job = shallowRef<ImportJobStatus | null>(null)
const error = shallowRef<string | null>(null)
const dragging = shallowRef(false)
let timer: ReturnType<typeof setTimeout> | undefined
onBeforeUnmount(() => clearTimeout(timer))

const running = computed(() => job.value !== null && !job.value.done)
const counts = computed(() => {
  const r = job.value?.results ?? []
  return {
    imported: r.filter((x) => x.status === 'imported').length,
    duplicate: r.filter((x) => x.status === 'duplicate').length,
    error: r.filter((x) => x.status === 'error').length,
    warnings: r.filter((x) => x.warning).length,
  }
})
// Prima gli errori e gli avvisi: sono le righe che chiedono attenzione.
const rows = computed(() => [...(job.value?.results ?? [])].sort((a, b) => weight(a) - weight(b)))
const weight = (r: ImportOutcome) =>
  r.status === 'error' ? 0 : r.warning ? 1 : r.status === 'imported' ? 2 : 3
const percent = computed(() =>
  job.value && job.value.total ? Math.round((job.value.processed / job.value.total) * 100) : 0,
)

async function poll(id: string) {
  try {
    const s = await callCore('imports.invoicesStatus', { jobId: id })
    job.value = s
    if (s && !s.done) timer = setTimeout(() => void poll(id), 250)
  } catch (err) {
    error.value = errorMessage(err)
  }
}

async function start(paths: string[]) {
  if (!paths.length || running.value) return
  error.value = null
  stopping.value = false
  try {
    const { jobId } = await callCore('imports.invoicesStart', { paths })
    job.value = {
      id: jobId,
      done: false,
      cancelled: false,
      processed: 0,
      total: 0,
      current: null,
      results: [],
    }
    await poll(jobId)
  } catch (err) {
    error.value = errorMessage(err)
  }
}

// Ferma l'import (una cartella scelta per sbaglio): il core si ferma alla prossima cartella o fattura.
const stopping = shallowRef(false)
async function stop() {
  if (!job.value || !running.value) return
  stopping.value = true
  try {
    const s = await callCore('imports.invoicesCancel', { jobId: job.value.id })
    if (s) job.value = s
  } catch (err) {
    error.value = errorMessage(err)
  }
}

const pick = async () => start(await window.fic.pickFiles('invoices'))
// Una cartella: il core cerca le fatture anche in tutte le sottocartelle.
const pickFolder = async () => start(await window.fic.pickFiles('invoice-folder'))

function onDrop(e: DragEvent) {
  dragging.value = false
  const files = [...(e.dataTransfer?.files ?? [])]
  void start(files.map((f) => window.fic.pathForFile(f)).filter(Boolean))
}

const link = (r: ImportOutcome) =>
  r.kind && r.documentId ? `/documenti/${KINDS[r.kind].slug}/${r.documentId}` : null
const badge = (r: ImportOutcome) =>
  r.status === 'imported' ? 'imported' : r.status === 'duplicate' ? 'duplicate' : 'error'
</script>

<template>
  <div
    class="mx-auto flex max-w-6xl flex-col gap-5 px-8 py-7"
    @dragover.prevent="dragging = !running"
    @dragleave.self="dragging = false"
    @drop.prevent="onDrop"
  >
    <header class="flex flex-wrap items-end gap-3">
      <div class="flex min-w-0 flex-1 flex-col gap-1">
        <h1 class="text-2xl font-semibold tracking-tight">Importa fatture</h1>
        <p class="max-w-3xl text-muted-foreground">
          Fatture dei fornitori scaricate dal portale Fatture e Corrispettivi, o fatture emesse con un altro
          programma. File XML, p7m o zip, anche più di uno insieme, oppure una cartella: le fatture si cercano
          anche in tutte le sottocartelle.
        </p>
      </div>
      <template v-if="job?.done">
        <Button variant="outline" size="sm" @click="pickFolder">
          <FolderSearchIcon data-icon="inline-start" />Importa una cartella
        </Button>
        <Button variant="outline" size="sm" @click="pick">
          <FolderOpenIcon data-icon="inline-start" />Importa altri file
        </Button>
      </template>
    </header>

    <Alert v-if="error" variant="destructive">
      <CircleAlertIcon />
      <AlertTitle>Import non riuscito</AlertTitle>
      <AlertDescription>{{ error }}</AlertDescription>
    </Alert>

    <Empty
      v-if="!job"
      :class="['gap-3 border border-dashed p-10 md:p-10', dragging ? 'border-primary bg-accent' : '']"
    >
      <EmptyHeader>
        <EmptyMedia variant="icon"><FileInputIcon /></EmptyMedia>
        <EmptyTitle>Scegli o trascina qui le fatture, o una cartella</EmptyTitle>
        <EmptyDescription>
          Se la tua azienda è il cliente diventano acquisti; se è chi emette, fatture emesse, con la
          numerazione che prosegue. Ogni file viene controllato con lo schema FatturaPA e i doppioni vengono
          riconosciuti.
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <div class="flex flex-wrap justify-center gap-2">
          <Button size="sm" @click="pick"><FolderOpenIcon data-icon="inline-start" />Scegli i file</Button>
          <Button size="sm" variant="outline" @click="pickFolder">
            <FolderSearchIcon data-icon="inline-start" />Scegli una cartella
          </Button>
        </div>
        <p class="text-xs text-muted-foreground">
          Nella cartella si cercano file .xml, .p7m e .zip anche nelle sottocartelle; gli altri file si
          ignorano.
        </p>
      </EmptyContent>
    </Empty>

    <template v-else>
      <section v-if="running" class="flex flex-col gap-2" aria-live="polite">
        <div class="flex items-center text-[13px]">
          <span class="font-medium">{{ stopping ? 'Mi fermo…' : 'Importazione in corso…' }}</span>
          <span class="ml-auto text-muted-foreground tabular"
            >{{ job.processed }} di {{ job.total || '…' }}</span
          >
          <Button variant="outline" size="sm" class="ml-3 self-center" :disabled="stopping" @click="stop">
            <SquareIcon data-icon="inline-start" />Ferma
          </Button>
        </div>
        <div
          class="h-1.5 overflow-hidden rounded-full bg-muted"
          role="progressbar"
          :aria-valuenow="percent"
          aria-valuemin="0"
          aria-valuemax="100"
          aria-label="Avanzamento dell'import"
        >
          <div
            class="h-full rounded-full bg-primary transition-[width] duration-200"
            :style="{ width: `${percent}%` }"
          />
        </div>
        <p v-if="job.current" class="truncate text-xs text-muted-foreground">{{ job.current }}</p>
      </section>

      <p v-else class="text-[13px]" aria-live="polite">
        <span class="font-medium">{{ job.cancelled ? 'Import fermato.' : 'Fatto.' }}</span>
        {{ counts.imported === 1 ? '1 importata' : `${counts.imported} importate` }} ·
        {{ counts.duplicate === 1 ? '1 già presente' : `${counts.duplicate} già presenti` }} ·
        <span :class="counts.error ? 'text-status-danger' : ''">{{
          counts.error === 1 ? '1 errore' : `${counts.error} errori`
        }}</span>
        <template v-if="counts.warnings">
          ·
          <span class="text-status-warning">{{
            counts.warnings === 1 ? '1 avviso' : `${counts.warnings} avvisi`
          }}</span>
        </template>
      </p>
      <p v-if="job.done && job.cancelled" class="-mt-3 text-[13px] text-muted-foreground">
        Le fatture già importate restano; i file che mancavano non sono stati letti.
      </p>

      <Table v-if="rows.length" class="table-fixed">
        <colgroup>
          <col class="w-[34%]" />
          <col class="w-32" />
          <col />
        </colgroup>
        <TableHeader>
          <TableRow class="hover:bg-transparent">
            <TableHead class="text-xs text-muted-foreground">File</TableHead>
            <TableHead class="text-xs text-muted-foreground">Esito</TableHead>
            <TableHead class="text-xs text-muted-foreground">Dettaglio</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow v-for="(r, i) in rows" :key="i" class="hover:bg-transparent">
            <TableCell class="align-top break-words whitespace-normal selectable">{{ r.file }}</TableCell>
            <TableCell class="align-top"><StatusBadge :kind="badge(r)" /></TableCell>
            <TableCell class="align-top whitespace-normal">
              <RouterLink v-if="link(r)" :to="link(r)!" class="hover:underline">{{ r.message }}</RouterLink>
              <span v-else>{{ r.message }}</span>
              <p v-if="r.warning" class="mt-0.5 text-xs text-status-warning">{{ r.warning }}</p>
            </TableCell>
          </TableRow>
        </TableBody>
      </Table>
    </template>
  </div>
</template>
