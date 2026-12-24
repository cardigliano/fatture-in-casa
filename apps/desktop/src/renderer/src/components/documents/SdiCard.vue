<!--
SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
import StatusBadge from '@/components/StatusBadge.vue'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Spinner } from '@/components/ui/spinner'
import { callCore, errorMessage } from '@/lib/core'
import { sdiBadge } from '@/lib/sdi'
import {
  MANUAL_OUTCOMES,
  MANUAL_PA_OUTCOMES,
  SDI_PENDING,
  SDI_STATUS_LABELS,
  type SdiDocumentState,
  type SdiStatus,
  type SubmissionView,
} from '@fic/shared'
import { ExternalLinkIcon, FileCodeIcon, FileUpIcon, PencilIcon, SendIcon, UploadIcon } from '@lucide/vue'
import { computed, onBeforeUnmount, reactive, shallowRef, watch } from 'vue'
import { toast } from 'vue-sonner'

/**
 * Scheda SdI del documento (SPECS §13): stato e storico degli invii; azioni secondo il canale. Si aggiorna da
 * sola mentre un esito è in attesa.
 */
const props = defineProps<{ documentId: number; displayNumber: string; editPath: string }>()
const emit = defineEmits<{ changed: [] }>()

const state = shallowRef<SdiDocumentState>()
const busy = shallowRef<string | null>(null)
const outcomeFor = shallowRef<SubmissionView | null>(null)
const outcome = reactive({ status: 'delivered' as SdiStatus, date: '', sdiId: '', note: '' })
let timer: ReturnType<typeof setTimeout> | undefined
onBeforeUnmount(() => clearTimeout(timer))

const latest = computed(() => state.value?.submissions[0] ?? null)
const status = computed<SdiStatus | null>(() => latest.value?.status ?? null)
const usePec = computed(
  () => state.value?.channel === 'pec' && state.value.pecReady && !state.value.publicAdministration,
)
const fmt = (iso: string) =>
  new Intl.DateTimeFormat('it-IT', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso))

async function load() {
  clearTimeout(timer)
  try {
    state.value = await callCore('sdi.document', { id: props.documentId })
  } catch (err) {
    toast.error(errorMessage(err))
    return
  }
  // Esito in attesa dalla PEC: la casella si legge ogni 10 minuti; la scheda ricontrolla ogni 20 secondi.
  if (latest.value && latest.value.provider === 'pec' && SDI_PENDING.includes(latest.value.status))
    timer = setTimeout(() => void load(), 20_000)
}
watch(() => props.documentId, load, { immediate: true })

async function run(name: string, fn: () => Promise<SdiDocumentState>, done?: string) {
  busy.value = name
  try {
    state.value = await fn()
    if (done) toast.success(done)
    emit('changed')
    void load()
  } catch (err) {
    toast.error(errorMessage(err))
  } finally {
    busy.value = null
  }
}

const transmit = () =>
  run(
    'transmit',
    () => callCore('sdi.transmit', { id: props.documentId }),
    'Inviata allo SdI: l’esito arriva sulla PEC.',
  )
const prepare = () => run('prepare', () => callCore('sdi.prepare', { id: props.documentId }))
const cancel = (s: SubmissionView) => run('cancel', () => callCore('sdi.cancel', { submissionId: s.id }))

async function saveXml(s: SubmissionView) {
  const file = await callCore('sdi.submissionXml', { submissionId: s.id })
  const r = await window.fic.saveFile({ kind: 'xml', fileName: file.fileName, content: file.xml })
  if ('error' in r) toast.error(r.error)
  else if (r.path) {
    const path = r.path
    toast.success(`Salvato «${file.fileName}». Caricalo sul portale senza rinominarlo.`, {
      action: { label: 'Mostra nella cartella', onClick: () => window.fic.showInFolder(path) },
    })
  }
}

async function uploadReceipt(s: SubmissionView) {
  const [path] = await window.fic.pickFiles('receipt')
  if (!path) return
  await run(
    'receipt',
    () => callCore('sdi.uploadReceipt', { submissionId: s.id, path }),
    'Ricevuta registrata.',
  )
}

function openOutcome(s: SubmissionView) {
  outcomeFor.value = s
  Object.assign(outcome, {
    status: s.status === 'awaiting_upload' ? 'sent' : s.status,
    date: new Date().toISOString().slice(0, 10),
    sdiId: s.sdiId ?? '',
    note: s.message ?? '',
  })
}
const outcomeOptions = computed(() => [
  ...MANUAL_OUTCOMES,
  ...(state.value?.publicAdministration ? MANUAL_PA_OUTCOMES : []),
])
async function saveOutcome() {
  const s = outcomeFor.value
  if (!s) return
  outcomeFor.value = null
  await run(
    'outcome',
    () => callCore('sdi.recordOutcome', { submissionId: s.id, ...outcome }),
    'Esito registrato.',
  )
}
</script>

<template>
  <section v-if="state" class="flex flex-col gap-3 rounded-lg border p-4" aria-labelledby="sdi-title">
    <div class="flex items-center justify-between gap-2">
      <h2 id="sdi-title" class="text-[15px] font-semibold">SdI</h2>
      <StatusBadge :kind="sdiBadge(status)" />
    </div>

    <!-- Ultimo esito -->
    <p
      v-if="latest?.message"
      :class="[
        'text-[13px]',
        status === 'discarded' || status === 'failed' ? 'text-status-danger' : 'text-muted-foreground',
      ]"
    >
      {{ latest.message }}
    </p>

    <!-- Da caricare sul portale: i tre passi -->
    <ol v-if="latest?.status === 'awaiting_upload'" class="flex flex-col gap-3 text-[13px]">
      <li class="flex flex-col gap-1.5">
        <span><span class="font-medium">1.</span> Salva l'XML, senza rinominarlo.</span>
        <Button variant="outline" size="sm" class="self-start" @click="saveXml(latest)">
          <FileCodeIcon data-icon="inline-start" />{{ latest.fileName }}
        </Button>
      </li>
      <li class="flex flex-col gap-1.5">
        <span
          ><span class="font-medium">2.</span> Caricalo sul portale Fatture e Corrispettivi, in
          "Trasmissione".</span
        >
        <Button as-child variant="outline" size="sm" class="self-start">
          <a href="https://ivaservizi.agenziaentrate.gov.it/portale/" target="_blank" rel="noopener"
            ><ExternalLinkIcon data-icon="inline-start" />Apri il portale</a
          >
        </Button>
      </li>
      <li class="flex flex-col gap-1.5">
        <span><span class="font-medium">3.</span> Registra l'esito quando arriva.</span>
        <div class="flex flex-wrap gap-2">
          <Button size="sm" :disabled="busy !== null" @click="uploadReceipt(latest)">
            <FileUpIcon data-icon="inline-start" />Carica la ricevuta
          </Button>
          <Button variant="outline" size="sm" :disabled="busy !== null" @click="openOutcome(latest)">
            Inserisci a mano
          </Button>
        </div>
      </li>
      <li>
        <Button variant="ghost" size="sm" class="-ml-2" :disabled="busy !== null" @click="cancel(latest)"
          >Annulla: non l'ho caricata</Button
        >
      </li>
    </ol>

    <!-- Si può inviare (mai inviata, non riuscita o scartata) -->
    <template v-else-if="state.blocker === null">
      <Button v-if="state.correctable" as-child variant="outline" size="sm" class="self-start">
        <RouterLink :to="editPath"><PencilIcon data-icon="inline-start" />Correggi la fattura</RouterLink>
      </Button>
      <AlertDialog v-if="usePec">
        <AlertDialogTrigger as-child>
          <Button size="sm" class="self-start" :disabled="busy !== null">
            <Spinner v-if="busy === 'transmit'" data-icon="inline-start" />
            <SendIcon v-else data-icon="inline-start" />{{ latest ? 'Invia di nuovo' : 'Invia allo SdI' }}
          </Button>
        </AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Inviare {{ displayNumber }} allo SdI?</AlertDialogTitle>
            <AlertDialogDescription>
              Parte dalla PEC dell'azienda. L'esito arriva sulla stessa PEC, di solito entro pochi minuti, al
              massimo in 5 giorni.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Annulla</AlertDialogCancel>
            <AlertDialogAction @click="transmit">Invia</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <template v-else>
        <p class="text-[13px] text-muted-foreground">
          {{
            state.publicAdministration
              ? 'Fattura alla PA: va firmata digitalmente e caricata sul portale Fatture e Corrispettivi.'
              : state.channel === 'pec'
                ? 'La PEC non è verificata: verificala in Dati azienda, oppure prepara il file per il portale.'
                : 'Prepara il file e caricalo sul portale Fatture e Corrispettivi.'
          }}
        </p>
        <Button size="sm" variant="default" class="self-start" :disabled="busy !== null" @click="prepare">
          <Spinner v-if="busy === 'prepare'" data-icon="inline-start" />
          <UploadIcon v-else data-icon="inline-start" />Prepara per il portale
        </Button>
      </template>
      <p v-if="state.correctable" class="text-xs text-muted-foreground">
        Correggi la fattura se il motivo dello scarto lo richiede: numero e data restano gli stessi. Ogni
        nuovo invio ha un nuovo nome di file.
      </p>
    </template>

    <Button
      v-else-if="latest?.manualOutcome"
      variant="ghost"
      size="sm"
      class="-ml-2 self-start"
      @click="openOutcome(latest)"
      >Correggi l'esito</Button
    >

    <!-- Storico degli invii -->
    <details v-if="state.submissions.length" class="text-[13px]" :open="state.submissions.length > 1">
      <summary class="cursor-pointer text-muted-foreground select-none">
        Storico ({{ state.submissions.length === 1 ? '1 invio' : `${state.submissions.length} invii` }})
      </summary>
      <ol class="mt-2 flex flex-col gap-2.5">
        <li
          v-for="s in state.submissions"
          :key="s.id"
          class="flex flex-col gap-0.5 border-t pt-2.5 first:border-t-0 first:pt-0"
        >
          <span class="font-medium tabular selectable">{{ s.fileName }}</span>
          <span class="text-xs text-muted-foreground tabular">
            {{ SDI_STATUS_LABELS[s.status] }} · {{ fmt(s.statusAt) }} ·
            {{ s.provider === 'pec' ? 'PEC' : 'portale'
            }}<template v-if="s.sdiId"> · id SdI {{ s.sdiId }}</template>
          </span>
          <ul v-if="s.errors.length" class="list-disc pl-4 text-xs text-status-danger">
            <li v-for="e in s.errors" :key="e.code">
              {{ e.code }} – {{ e.description }}<template v-if="e.hint"> ({{ e.hint }})</template>
            </li>
          </ul>
          <span v-if="s.receipts.length" class="text-xs text-muted-foreground">
            Ricevute: {{ s.receipts.map((r) => r.type).join(', ') }}
          </span>
        </li>
      </ol>
    </details>

    <Dialog :open="outcomeFor !== null" @update:open="(o) => !o && (outcomeFor = null)">
      <DialogContent class="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Esito dello SdI</DialogTitle>
          <DialogDescription
            >Quello che vedi sul portale per il file {{ outcomeFor?.fileName }}.</DialogDescription
          >
        </DialogHeader>
        <div class="flex flex-col gap-4">
          <Field class="gap-1.5">
            <FieldLabel for="sdi-outcome">Esito</FieldLabel>
            <Select v-model="outcome.status">
              <SelectTrigger id="sdi-outcome" class="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem v-for="o in outcomeOptions" :key="o" :value="o">{{
                    SDI_STATUS_LABELS[o]
                  }}</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          </Field>
          <div class="grid grid-cols-2 gap-4">
            <Field class="gap-1.5">
              <FieldLabel for="sdi-date">Data</FieldLabel>
              <Input id="sdi-date" v-model="outcome.date" type="date" />
            </Field>
            <Field class="gap-1.5">
              <FieldLabel for="sdi-id">Identificativo SdI</FieldLabel>
              <Input id="sdi-id" v-model="outcome.sdiId" inputmode="numeric" />
            </Field>
          </div>
          <Field class="gap-1.5">
            <FieldLabel for="sdi-note">Nota</FieldLabel>
            <Input id="sdi-note" v-model="outcome.note" />
          </Field>
        </div>
        <DialogFooter>
          <Button variant="outline" @click="outcomeFor = null">Annulla</Button>
          <Button :disabled="!outcome.date" @click="saveOutcome">Registra</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </section>
</template>
