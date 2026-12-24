<!--
SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
import FormSection from '@/components/FormSection.vue'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Field, FieldContent, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { callCore, CoreError, errorMessage } from '@/lib/core'
import type { AccountantJobStatus } from '@fic/shared'
import { CircleAlertIcon, CircleCheckIcon, PackageIcon } from '@lucide/vue'
import { computed, onUnmounted, shallowRef, useId } from 'vue'

/**
 * Pacchetto per il commercialista: per un periodo, uno zip con gli XML emessi e ricevuti, le ricevute
 * dello SdI, i PDF se servono e i riepiloghi CSV (documenti, righe IVA, incassi) pronti per Excel.
 */
type Preset = 'last_month' | 'last_quarter' | 'last_year' | 'this_year' | 'custom'

const id = useId()
const pad = (n: number) => String(n).padStart(2, '0')
const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

function range(p: Exclude<Preset, 'custom'>): [string, string] {
  const t = new Date()
  const y = t.getFullYear()
  const m = t.getMonth()
  if (p === 'last_month') return [iso(new Date(y, m - 1, 1)), iso(new Date(y, m, 0))]
  if (p === 'last_quarter') {
    const q = Math.floor(m / 3)
    return [iso(new Date(y, (q - 1) * 3, 1)), iso(new Date(y, q * 3, 0))]
  }
  if (p === 'last_year') return [`${y - 1}-01-01`, `${y - 1}-12-31`]
  return [`${y}-01-01`, iso(t)]
}

const preset = shallowRef<Preset>('last_quarter')
const [f0, t0] = range('last_quarter')
const from = shallowRef(f0)
const to = shallowRef(t0)
const includePdf = shallowRef(true)
const errors = shallowRef<Record<string, string>>({})
const job = shallowRef<AccountantJobStatus | null>(null)
const starting = shallowRef(false)
let timer: ReturnType<typeof setTimeout> | null = null
onUnmounted(() => timer && clearTimeout(timer))

function choosePreset(v: unknown) {
  if (typeof v !== 'string' || !v) return
  preset.value = v as Preset
  if (v !== 'custom') [from.value, to.value] = range(v as Exclude<Preset, 'custom'>)
}

const reveal = (path: string) => window.fic.showInFolder(path)
const itDate = (d: string) => d.split('-').reverse().join('/')
const running = computed(() => job.value !== null && !job.value.done)

async function poll(jobId: string) {
  job.value = await callCore('accountant.status', { jobId })
  if (job.value && !job.value.done) timer = setTimeout(() => void poll(jobId), 400)
}

async function start() {
  errors.value = {}
  if (!from.value || !to.value) return (errors.value = { to: 'Indica inizio e fine del periodo.' })
  const path = await window.fic.chooseSavePath('accountant', `documenti-${from.value}-${to.value}.zip`)
  if (!path) return
  starting.value = true
  try {
    const { jobId } = await callCore('accountant.start', {
      from: from.value,
      to: to.value,
      path,
      includePdf: includePdf.value,
    })
    await poll(jobId)
  } catch (err) {
    if (err instanceof CoreError && err.issues.length)
      errors.value = Object.fromEntries(err.issues.map((i) => [i.path, i.message]))
    else errors.value = { to: errorMessage(err) }
  } finally {
    starting.value = false
  }
}
</script>

<template>
  <div class="mx-auto flex max-w-6xl flex-col px-8 py-7">
    <header class="flex flex-col gap-1 pb-6">
      <h1 class="text-2xl font-semibold tracking-tight">Per il commercialista</h1>
      <p class="text-muted-foreground">
        Un unico file zip con tutto quello che serve per i registri IVA e le dichiarazioni di un periodo.
      </p>
    </header>

    <FormSection title="Periodo" description="Per data del documento; gli incassi per data d'incasso.">
      <ToggleGroup
        type="single"
        variant="outline"
        :model-value="preset"
        class="w-full max-w-2xl"
        aria-label="Periodo"
        @update:model-value="choosePreset"
      >
        <ToggleGroupItem value="last_month" class="flex-1">Mese scorso</ToggleGroupItem>
        <ToggleGroupItem value="last_quarter" class="flex-1">Trimestre scorso</ToggleGroupItem>
        <ToggleGroupItem value="last_year" class="flex-1">Anno scorso</ToggleGroupItem>
        <ToggleGroupItem value="this_year" class="flex-1">Quest'anno</ToggleGroupItem>
        <ToggleGroupItem value="custom" class="flex-1">Altro</ToggleGroupItem>
      </ToggleGroup>
      <div class="grid max-w-md grid-cols-2 gap-4">
        <Field class="gap-1.5">
          <FieldLabel :for="`${id}-from`">Dal</FieldLabel>
          <Input :id="`${id}-from`" v-model="from" type="date" @input="preset = 'custom'" />
        </Field>
        <Field :data-invalid="Boolean(errors.to) || undefined" class="gap-1.5">
          <FieldLabel :for="`${id}-to`">Al</FieldLabel>
          <Input :id="`${id}-to`" v-model="to" type="date" @input="preset = 'custom'" />
        </Field>
      </div>
      <FieldError v-if="errors.to" :errors="[errors.to]" />
    </FormSection>

    <FormSection title="Contenuto" description="XML e riepiloghi ci sono sempre.">
      <ul class="flex max-w-2xl list-disc flex-col gap-1 pl-5 text-[13px]">
        <li>XML delle fatture emesse: per quelle inviate, il file esatto trasmesso allo SdI.</li>
        <li>File originali delle fatture ricevute dai fornitori, XML o p7m.</li>
        <li>Ricevute e notifiche dello SdI.</li>
        <li>Riepiloghi in CSV per Excel: documenti, righe IVA, incassi.</li>
      </ul>
      <Field orientation="horizontal" class="max-w-2xl">
        <Checkbox :id="`${id}-pdf`" v-model="includePdf" />
        <FieldContent>
          <FieldLabel :for="`${id}-pdf`">Aggiungi i PDF dei documenti emessi</FieldLabel>
          <FieldDescription
            >Comodi da leggere; con molte fatture la preparazione richiede qualche minuto.</FieldDescription
          >
        </FieldContent>
      </Field>

      <div>
        <Button type="button" :disabled="running || starting" @click="start">
          <Spinner v-if="running || starting" data-icon="inline-start" />
          <PackageIcon v-else data-icon="inline-start" />Prepara il pacchetto…
        </Button>
      </div>

      <div v-if="job && !job.done" class="flex max-w-2xl flex-col gap-1.5" aria-live="polite">
        <div class="h-1.5 overflow-hidden rounded-full bg-muted">
          <div
            class="h-full bg-primary transition-[width]"
            :style="{ width: `${job.total ? Math.round((job.processed / job.total) * 100) : 5}%` }"
          />
        </div>
        <p class="text-[13px] text-muted-foreground tabular">
          Documento {{ job.processed }} di {{ job.total || '…' }}
        </p>
      </div>
      <Alert v-else-if="job?.error" variant="destructive" class="max-w-2xl">
        <CircleAlertIcon />
        <AlertTitle>Pacchetto non preparato</AlertTitle>
        <AlertDescription>{{ job.error }}</AlertDescription>
      </Alert>
      <Alert v-else-if="job?.done" class="max-w-2xl">
        <CircleCheckIcon class="text-status-success" />
        <AlertTitle>Pacchetto pronto: {{ itDate(from) }} – {{ itDate(to) }}</AlertTitle>
        <AlertDescription class="flex flex-col items-start gap-2">
          <span class="tabular">
            {{ job.total }} documenti: {{ job.counts.issued }} XML emessi, {{ job.counts.received }} ricevuti,
            {{ job.counts.receipts }} ricevute SdI<template v-if="job.counts.pdf"
              >, {{ job.counts.pdf }} PDF</template
            >.
          </span>
          <Button size="sm" variant="outline" @click="reveal(job.path)">Mostra nella cartella</Button>
        </AlertDescription>
      </Alert>
    </FormSection>
  </div>
</template>
