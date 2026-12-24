<!--
SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
import FormSection from '@/components/FormSection.vue'
import StatusBadge, { type StatusKind } from '@/components/StatusBadge.vue'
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
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Spinner } from '@/components/ui/spinner'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { callCore, errorMessage } from '@/lib/core'
import {
  CONTACT_IMPORT_FIELDS,
  type ContactImportField,
  type ContactsImportPreview,
  type ContactsImportResult,
} from '@fic/shared'
import {
  ArrowLeftIcon,
  CircleAlertIcon,
  FolderOpenIcon,
  ListChecksIcon,
  SheetIcon,
  UploadIcon,
} from '@lucide/vue'
import { computed, ref, shallowRef } from 'vue'
import { toast } from 'vue-sonner'

/**
 * Importa anagrafiche da CSV o Excel (SPECS §16): colonne riconosciute dai nomi e correggibili, "Controlla" per
 * vedere l'esito riga per riga senza salvare, poi "Importa" per le righe valide. Il file non viene conservato.
 */
const FIELD_LABELS: Record<ContactImportField, string> = {
  name: 'Ragione sociale o nome completo',
  firstName: 'Nome',
  lastName: 'Cognome',
  type: 'Tipo',
  vatNumber: 'Partita IVA',
  taxCode: 'Codice fiscale',
  address: 'Indirizzo',
  streetNumber: 'Civico',
  postalCode: 'CAP',
  city: 'Comune',
  province: 'Provincia',
  country: 'Paese',
  recipientCode: 'Codice destinatario',
  pec: 'PEC',
  email: 'Email',
  phone: 'Telefono',
  notes: 'Note',
}
const NONE = 'none'

const path = shallowRef<string | null>(null)
const preview = shallowRef<ContactsImportPreview | null>(null)
/** Campo scelto per ogni colonna (indice → campo o "none"). */
const columnField = ref<Record<number, string>>({})
const role = shallowRef<'customers' | 'suppliers' | 'both'>('customers')
const existing = shallowRef<'keep' | 'update'>('keep')
const result = shallowRef<ContactsImportResult | null>(null)
const resultIsDry = shallowRef(true)
const busy = shallowRef<'analyze' | 'check' | 'import' | null>(null)
const error = shallowRef<string | null>(null)
const dragging = shallowRef(false)

async function open(p: string | undefined) {
  if (!p) return
  busy.value = 'analyze'
  error.value = null
  result.value = null
  try {
    const pv = await callCore('imports.contactsAnalyze', { path: p })
    path.value = p
    preview.value = pv
    columnField.value = Object.fromEntries(pv.columns.map((c) => [c.index, NONE]))
    for (const [field, col] of Object.entries(pv.mapping))
      if (col !== null && col !== undefined) columnField.value[col] = field
  } catch (err) {
    error.value = errorMessage(err)
  } finally {
    busy.value = null
  }
}

const pick = async () => open((await window.fic.pickFiles('contacts'))[0])
function onDrop(e: DragEvent) {
  dragging.value = false
  const f = e.dataTransfer?.files[0]
  if (f) void open(window.fic.pathForFile(f))
}

function setField(column: number, field: unknown) {
  const v = String(field)
  // Ogni campo prende una sola colonna.
  if (v !== NONE)
    for (const [c, f] of Object.entries(columnField.value)) if (f === v) columnField.value[Number(c)] = NONE
  columnField.value[column] = v
  result.value = null
}

const mapping = computed(() => {
  const m: Partial<Record<ContactImportField, number | null>> = {}
  for (const f of CONTACT_IMPORT_FIELDS) m[f] = null
  for (const [c, f] of Object.entries(columnField.value))
    if (f !== NONE) m[f as ContactImportField] = Number(c)
  return m
})
const hasName = computed(
  () => mapping.value.name !== null || (mapping.value.firstName !== null && mapping.value.lastName !== null),
)

async function run(dryRun: boolean) {
  if (!path.value) return
  busy.value = dryRun ? 'check' : 'import'
  try {
    result.value = await callCore('imports.contactsRun', {
      path: path.value,
      mapping: mapping.value,
      role: role.value,
      existing: existing.value,
      dryRun,
    })
    resultIsDry.value = dryRun
    if (!dryRun) {
      const s = result.value.summary
      toast.success(`Anagrafiche importate: ${s.new} nuove, ${s.update} aggiornate.`)
    }
  } catch (err) {
    toast.error(errorMessage(err))
  } finally {
    busy.value = null
  }
}

const BADGE: Record<ContactsImportResult['rows'][number]['status'], StatusKind> = {
  new: 'new',
  update: 'updated',
  unchanged: 'unchanged',
  error: 'error',
  skipped: 'skipped',
}
const sortedRows = computed(() =>
  [...(result.value?.rows ?? [])].sort(
    (a, b) => (a.status === 'error' ? 0 : 1) - (b.status === 'error' ? 0 : 1) || a.row - b.row,
  ),
)
const valid = computed(() => (result.value ? result.value.summary.new + result.value.summary.update : 0))
</script>

<template>
  <div
    class="mx-auto flex max-w-6xl flex-col px-8 pt-7 pb-10"
    @dragover.prevent="dragging = true"
    @dragleave.self="dragging = false"
    @drop.prevent="onDrop"
  >
    <RouterLink
      to="/anagrafiche"
      class="mb-3 inline-flex w-fit items-center gap-1 text-[13px] text-muted-foreground hover:text-foreground"
    >
      <ArrowLeftIcon class="size-3.5" aria-hidden="true" />
      Clienti e fornitori
    </RouterLink>
    <header class="flex flex-wrap items-end gap-3 pb-6">
      <div class="flex min-w-0 flex-1 flex-col gap-1">
        <h1 class="text-2xl font-semibold tracking-tight">Importa anagrafiche</h1>
        <p class="text-muted-foreground">
          Da un file CSV o Excel (.xlsx), con una riga di intestazione. Il file non viene conservato.
        </p>
      </div>
      <Button v-if="preview" variant="outline" size="sm" :disabled="busy !== null" @click="pick">
        <FolderOpenIcon data-icon="inline-start" />Scegli un altro file
      </Button>
    </header>

    <Alert v-if="error" variant="destructive" class="mb-6">
      <CircleAlertIcon />
      <AlertTitle>Non riesco a leggere il file</AlertTitle>
      <AlertDescription>{{ error }}</AlertDescription>
    </Alert>

    <Empty
      v-if="!preview"
      :class="['gap-3 border border-dashed p-10 md:p-10', dragging ? 'border-primary bg-accent' : '']"
    >
      <EmptyHeader>
        <EmptyMedia variant="icon"><SheetIcon /></EmptyMedia>
        <EmptyTitle>Scegli o trascina qui il file</EmptyTitle>
        <EmptyDescription>
          CSV (separato da punto e virgola, virgola o tabulazione) o Excel .xlsx, fino a 5.000 righe. Le
          colonne si riconoscono dai nomi; potrai correggerle prima di importare.
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button size="sm" :disabled="busy !== null" @click="pick">
          <Spinner v-if="busy === 'analyze'" data-icon="inline-start" />
          <FolderOpenIcon v-else data-icon="inline-start" />Scegli il file
        </Button>
      </EmptyContent>
    </Empty>

    <template v-else>
      <FormSection
        title="Colonne"
        :description="`${preview.fileName}: ${preview.rows === 1 ? '1 riga' : `${preview.rows} righe`}. Indica a quale dato corrisponde ogni colonna.`"
      >
        <Table class="table-fixed">
          <colgroup>
            <col class="w-[30%]" />
            <col />
            <col class="w-64" />
          </colgroup>
          <TableHeader>
            <TableRow class="hover:bg-transparent">
              <TableHead class="text-xs text-muted-foreground">Colonna del file</TableHead>
              <TableHead class="text-xs text-muted-foreground">Esempi</TableHead>
              <TableHead class="text-xs text-muted-foreground">Dato</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow v-for="c in preview.columns" :key="c.index" class="hover:bg-transparent">
              <TableCell class="truncate font-medium">{{ c.header || `Colonna ${c.index + 1}` }}</TableCell>
              <TableCell class="truncate text-muted-foreground">{{ c.samples.join(' · ') || '—' }}</TableCell>
              <TableCell>
                <Select :model-value="columnField[c.index]" @update:model-value="(v) => setField(c.index, v)">
                  <SelectTrigger class="w-full" :aria-label="`Dato della colonna ${c.header || c.index + 1}`">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem :value="NONE">Non importare</SelectItem>
                      <SelectItem v-for="f in CONTACT_IMPORT_FIELDS" :key="f" :value="f">{{
                        FIELD_LABELS[f]
                      }}</SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </TableCell>
            </TableRow>
          </TableBody>
        </Table>
        <p v-if="!hasName" class="text-[13px] text-status-warning">
          Indica la colonna con la ragione sociale (o nome e cognome): senza, nessuna riga è valida.
        </p>
      </FormSection>

      <FormSection title="Opzioni">
        <div class="flex flex-col gap-1.5">
          <span id="role-label" class="text-sm font-medium">Importa come</span>
          <ToggleGroup
            v-model="role"
            type="single"
            variant="outline"
            class="w-full max-w-md"
            aria-labelledby="role-label"
            @update:model-value="result = null"
          >
            <ToggleGroupItem value="customers" class="flex-1">Clienti</ToggleGroupItem>
            <ToggleGroupItem value="suppliers" class="flex-1">Fornitori</ToggleGroupItem>
            <ToggleGroupItem value="both" class="flex-1">Entrambi</ToggleGroupItem>
          </ToggleGroup>
        </div>
        <div class="flex flex-col gap-1.5">
          <span id="existing-label" class="text-sm font-medium">Anagrafiche già presenti</span>
          <ToggleGroup
            v-model="existing"
            type="single"
            variant="outline"
            class="w-full max-w-md"
            aria-labelledby="existing-label"
            @update:model-value="result = null"
          >
            <ToggleGroupItem value="keep" class="flex-1">Lasciale come sono</ToggleGroupItem>
            <ToggleGroupItem value="update" class="flex-1">Aggiornale</ToggleGroupItem>
          </ToggleGroup>
          <p class="text-[13px] text-muted-foreground">
            {{
              existing === 'keep'
                ? 'Si aggiunge solo il ruolo mancante (cliente o fornitore).'
                : 'Si copiano i valori non vuoti del file; quelli vuoti non cancellano i tuoi.'
            }}
          </p>
        </div>
        <div class="flex flex-wrap gap-2 pt-1">
          <Button variant="outline" :disabled="busy !== null || !hasName" @click="run(true)">
            <Spinner v-if="busy === 'check'" data-icon="inline-start" />
            <ListChecksIcon v-else data-icon="inline-start" />Controlla
          </Button>
          <Button
            :disabled="busy !== null || !hasName || !result || !resultIsDry || !valid"
            @click="run(false)"
          >
            <Spinner v-if="busy === 'import'" data-icon="inline-start" />
            <UploadIcon v-else data-icon="inline-start" />{{
              result && resultIsDry ? `Importa ${valid === 1 ? '1 riga' : `${valid} righe`}` : 'Importa'
            }}
          </Button>
        </div>
        <p v-if="!result" class="text-[13px] text-muted-foreground">Prima controlla: non si salva nulla.</p>
      </FormSection>

      <FormSection
        v-if="result"
        :title="resultIsDry ? 'Esito del controllo' : 'Importate'"
        :description="
          resultIsDry ? 'Niente è stato salvato. Le righe con errori verranno saltate.' : undefined
        "
      >
        <p class="text-[13px]" aria-live="polite">
          {{ result.summary.new }} nuove · {{ result.summary.update }} da aggiornare ·
          {{ result.summary.unchanged }} invariate · {{ result.summary.skipped }} ripetute ·
          <span :class="result.summary.error ? 'text-status-danger' : ''"
            >{{ result.summary.error }} con errori</span
          >
        </p>
        <Table class="table-fixed">
          <colgroup>
            <col class="w-16" />
            <col class="w-32" />
            <col class="w-[30%]" />
            <col />
          </colgroup>
          <TableHeader>
            <TableRow class="hover:bg-transparent">
              <TableHead class="text-right text-xs text-muted-foreground">Riga</TableHead>
              <TableHead class="text-xs text-muted-foreground">Esito</TableHead>
              <TableHead class="text-xs text-muted-foreground">Anagrafica</TableHead>
              <TableHead class="text-xs text-muted-foreground">Dettaglio</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow v-for="r in sortedRows" :key="r.row" class="hover:bg-transparent">
              <TableCell class="text-right align-top tabular">{{ r.row }}</TableCell>
              <TableCell class="align-top"><StatusBadge :kind="BADGE[r.status]" /></TableCell>
              <TableCell class="align-top break-words whitespace-normal">{{ r.name || '—' }}</TableCell>
              <TableCell class="align-top whitespace-normal">
                <p v-for="e in r.errors" :key="e" class="text-status-danger">{{ e }}</p>
                <p v-for="n in r.notes" :key="n" class="text-xs text-muted-foreground">{{ n }}</p>
              </TableCell>
            </TableRow>
          </TableBody>
        </Table>
        <Button v-if="!resultIsDry" as-child variant="outline" class="self-start">
          <RouterLink to="/anagrafiche">Vai a Clienti e fornitori</RouterLink>
        </Button>
      </FormSection>
    </template>
  </div>
</template>
