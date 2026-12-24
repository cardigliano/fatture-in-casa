<!--
SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
import DecimalInput from '@/components/form/DecimalInput.vue'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { formatDate } from '@/composables/useDocumentKind'
import { callCore, CoreError, errorMessage } from '@/lib/core'
import {
  displayNumber,
  KINDS,
  NUMBER_FORMATS,
  NUMBERED_KINDS,
  type DocumentKind,
  type NumberFormat,
  type SequenceRow,
} from '@fic/shared'
import { computed, ref, shallowRef } from 'vue'
import { toast } from 'vue-sonner'

const year = new Date().getFullYear()
const rows = shallowRef<SequenceRow[]>()
const error = shallowRef<string | null>(null)
/** Prossimo numero scritto dall'utente, per riga. */
const edits = ref<Record<string, string>>({})
const rowErrors = ref<Record<string, string>>({})

const key = (r: Pick<SequenceRow, 'kind' | 'year'>) => `${r.kind}|${r.year}`

async function load() {
  try {
    rows.value = await callCore('sequences.list')
  } catch (err) {
    error.value = errorMessage(err)
  }
}
void load()

// L'anno in corso mostra sempre tutti i tipi, anche quelli senza documenti emessi.
const table = computed(() => {
  const list = [...(rows.value ?? [])]
  for (const kind of NUMBERED_KINDS)
    if (!list.some((r) => r.kind === kind && r.year === year))
      list.push({ kind, year, lastNumber: 0, lastDate: null, maxIssued: 0 })
  const order = (k: DocumentKind) => Object.keys(KINDS).indexOf(k)
  return list.sort((a, b) => b.year - a.year || order(a.kind) - order(b.kind))
})

// Formato del numero dei prossimi documenti; quelli già emessi tengono il loro (è quello dell'XML inviato).
const format = shallowRef<NumberFormat>()
void callCore('company.numberFormat').then((f) => (format.value = f))
const example = (f: NumberFormat) => displayNumber('invoice', 1, year, f)

async function chooseFormat(v: unknown) {
  if (!NUMBER_FORMATS.includes(v as NumberFormat) || v === format.value) return
  const previous = format.value
  format.value = v as NumberFormat
  try {
    await callCore('company.setNumberFormat', { format: v as NumberFormat })
    toast.success(`I prossimi documenti saranno numerati come ${example(v as NumberFormat)}.`)
  } catch (err) {
    format.value = previous
    toast.error(errorMessage(err))
  }
}

async function save(r: SequenceRow) {
  const k = key(r)
  const next = Number(edits.value[k])
  if (!Number.isInteger(next) || next < 1) {
    rowErrors.value[k] = 'Un numero intero maggiore di zero.'
    return
  }
  try {
    await callCore('sequences.setNext', { kind: r.kind, year: r.year, next })
    delete edits.value[k]
    delete rowErrors.value[k]
    toast.success(`${KINDS[r.kind].plural} ${r.year}: il prossimo numero è ${next}.`)
    await load()
  } catch (err) {
    rowErrors.value[k] = err instanceof CoreError && err.issues[0] ? err.issues[0].message : errorMessage(err)
  }
}
</script>

<template>
  <div class="mx-auto flex max-w-4xl flex-col gap-5 px-8 py-7">
    <header class="flex flex-col gap-1">
      <h1 class="text-2xl font-semibold tracking-tight">Numerazione</h1>
      <p class="text-muted-foreground">
        Una serie per ogni tipo di documento e anno, senza buchi. Cambia il prossimo numero solo se arrivi da
        un altro programma: non può scendere sotto l'ultimo già emesso qui.
      </p>
    </header>

    <section v-if="format" class="flex flex-col gap-2" aria-labelledby="number-format-title">
      <h2 id="number-format-title" class="text-[15px] font-semibold">Formato del numero</h2>
      <ToggleGroup
        type="single"
        variant="outline"
        :model-value="format"
        class="w-fit"
        aria-labelledby="number-format-title"
        @update:model-value="chooseFormat"
      >
        <ToggleGroupItem v-for="f in NUMBER_FORMATS" :key="f" :value="f" class="px-4 tabular">{{
          example(f)
        }}</ToggleGroupItem>
      </ToggleGroup>
      <p class="max-w-2xl text-[13px] text-muted-foreground">
        Come compare il numero nei documenti, nei PDF, nelle email e nella fattura elettronica. Vale per i
        documenti emessi da ora in poi: quelli già emessi mantengono il numero inviato allo SdI. Conviene
        cambiarlo a inizio anno.
      </p>
    </section>

    <Alert v-if="error" variant="destructive">
      <AlertTitle>Non riesco a leggere la numerazione</AlertTitle>
      <AlertDescription>{{ error }}</AlertDescription>
    </Alert>
    <Skeleton v-else-if="!rows" class="h-48 w-full" />

    <Table v-else class="table-fixed">
      <colgroup>
        <col />
        <col class="w-20" />
        <col class="w-28" />
        <col class="w-28" />
        <col class="w-72" />
      </colgroup>
      <TableHeader>
        <TableRow class="hover:bg-transparent">
          <TableHead class="text-xs text-muted-foreground">Documento</TableHead>
          <TableHead class="text-xs text-muted-foreground">Anno</TableHead>
          <TableHead class="text-right text-xs text-muted-foreground">Ultimo numero</TableHead>
          <TableHead class="text-xs text-muted-foreground">Ultima data</TableHead>
          <TableHead class="text-xs text-muted-foreground">Prossimo numero</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        <TableRow v-for="r in table" :key="key(r)" class="hover:bg-transparent">
          <TableCell class="font-medium"
            >{{ KINDS[r.kind].plural
            }}{{ KINDS[r.kind].prefix ? ` (serie ${KINDS[r.kind].prefix})` : '' }}</TableCell
          >
          <TableCell class="tabular">{{ r.year }}</TableCell>
          <TableCell class="text-right tabular">{{ r.lastNumber || '—' }}</TableCell>
          <TableCell class="tabular">{{ formatDate(r.lastDate) }}</TableCell>
          <TableCell>
            <form class="flex items-start gap-2" @submit.prevent="save(r)">
              <div class="flex w-24 flex-col gap-1">
                <DecimalInput
                  :model-value="edits[key(r)] ?? String(r.lastNumber + 1)"
                  :aria-label="`Prossimo numero ${KINDS[r.kind].plural} ${r.year}`"
                  :invalid="Boolean(rowErrors[key(r)])"
                  align="right"
                  @update:model-value="(v) => (edits[key(r)] = v)"
                />
              </div>
              <Button
                v-if="edits[key(r)] !== undefined && edits[key(r)] !== String(r.lastNumber + 1)"
                type="submit"
                size="sm"
                variant="outline"
              >
                Imposta
              </Button>
            </form>
            <p v-if="rowErrors[key(r)]" class="mt-1 text-[13px] text-destructive">{{ rowErrors[key(r)] }}</p>
          </TableCell>
        </TableRow>
      </TableBody>
    </Table>
  </div>
</template>
