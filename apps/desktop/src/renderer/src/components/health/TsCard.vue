<!--
SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
import HealthFields from '@/components/health/HealthFields.vue'
import StatusBadge, { type StatusKind } from '@/components/StatusBadge.vue'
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
import { Spinner } from '@/components/ui/spinner'
import { useCompany } from '@/composables/useCompany'
import { formatDate } from '@/composables/useDocumentKind'
import { callCore, CoreError, errorMessage } from '@/lib/core'
import {
  TS_EXPENSE_TYPES,
  TS_OPERATION_LABELS,
  TS_STATUS_LABELS,
  type HealthData,
  type TsDocumentState,
  type TsOperation,
} from '@fic/shared'
import { PencilIcon, SendIcon, Undo2Icon, XIcon } from '@lucide/vue'
import { computed, onBeforeUnmount, shallowRef, watch } from 'vue'
import { toast } from 'vue-sonner'

/**
 * Scheda Sistema TS di una fattura sanitaria (SPECS §18): stato, operazioni possibili secondo lo stato,
 * "Modifica dati TS" e storico dei tentativi. Si aggiorna da sola mentre un invio è in coda.
 */
const props = defineProps<{ documentId: number; displayNumber: string; kind: 'invoice' | 'credit_note' }>()
const emit = defineEmits<{ changed: [] }>()
const { company } = useCompany()

const state = shallowRef<TsDocumentState>()
const busy = shallowRef<TsOperation | 'data' | null>(null)
const editing = shallowRef<HealthData | null>(null)
const editErrors = shallowRef<Record<string, string>>({})
let timer: ReturnType<typeof setTimeout> | undefined
onBeforeUnmount(() => clearTimeout(timer))

const latest = computed(() => state.value?.submissions[0] ?? null)
const fmt = (iso: string) =>
  new Intl.DateTimeFormat('it-IT', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso))

const badge = computed<{ kind: StatusKind; label?: string }>(() => {
  const s = state.value
  if (!s) return { kind: 'ts_to_send' }
  if (s.pending) return { kind: 'ts_queued' }
  const l = latest.value
  if (l && (l.status === 'rejected' || l.status === 'failed')) return { kind: `ts_${l.status}` }
  if (s.transmitted)
    return l?.status === 'accepted_with_warnings'
      ? { kind: 'ts_accepted_with_warnings', label: 'Trasmessa con segnalazioni' }
      : { kind: 'ts_accepted', label: 'Trasmessa' }
  if (l?.operation === 'cancel' && l.status !== 'queued') return { kind: 'unchanged', label: 'Cancellata' }
  return { kind: 'ts_to_send' }
})

async function load() {
  clearTimeout(timer)
  try {
    state.value = await callCore('ts.document', { id: props.documentId })
  } catch (err) {
    toast.error(errorMessage(err))
    return
  }
  // Nuovi tentativi dopo 1 e 5 minuti: la scheda ricontrolla ogni 10 secondi finché resta qualcosa in coda.
  if (state.value.pending) timer = setTimeout(() => void load(), 10_000)
}
watch(() => props.documentId, load, { immediate: true })

const DONE: Record<TsOperation, string> = {
  insert: 'Spesa trasmessa al Sistema TS.',
  update: 'Variazione trasmessa al Sistema TS.',
  refund: 'Rimborso trasmesso al Sistema TS.',
  cancel: 'Spesa cancellata dal Sistema TS.',
}
async function send(operation: TsOperation) {
  busy.value = operation
  try {
    state.value = await callCore('ts.send', { id: props.documentId, operation })
    const l = latest.value
    if (l?.status === 'accepted' || l?.status === 'accepted_with_warnings') toast.success(DONE[operation])
    else if (state.value.pending) toast.info('Il Sistema TS non ha risposto: riprovo fra un minuto.')
    else toast.error(`${TS_OPERATION_LABELS[operation]} non accolta: vedi il motivo nella scheda.`)
    emit('changed')
    void load()
  } catch (err) {
    toast.error(errorMessage(err))
  } finally {
    busy.value = null
  }
}

function startEdit() {
  if (!state.value?.health) return
  editing.value = { ...state.value.health }
  editErrors.value = {}
}
async function saveEdit() {
  if (!editing.value) return
  busy.value = 'data'
  try {
    state.value = await callCore('ts.updateData', { id: props.documentId, health: editing.value })
    editing.value = null
    toast.success(state.value.needsUpdate ? 'Dati aggiornati: ora invia la variazione.' : 'Dati aggiornati.')
    emit('changed')
  } catch (err) {
    if (err instanceof CoreError && err.issues.length)
      editErrors.value = Object.fromEntries(err.issues.map((i) => [i.path, i.message]))
    else toast.error(errorMessage(err))
  } finally {
    busy.value = null
  }
}

const primary = computed<TsOperation | null>(() => {
  const ops = state.value?.operations ?? []
  return ops.find((o) => o !== 'cancel') ?? null
})
const PRIMARY_LABEL: Record<TsOperation, string> = {
  insert: 'Trasmetti al Sistema TS',
  update: 'Invia la variazione',
  refund: 'Trasmetti il rimborso',
  cancel: 'Cancella dal Sistema TS',
}
const primaryLabel = computed(() => (primary.value ? PRIMARY_LABEL[primary.value] : ''))
</script>

<template>
  <section v-if="state" class="flex flex-col gap-3 rounded-lg border p-4" aria-labelledby="ts-title">
    <div class="flex items-center justify-between gap-2">
      <h2 id="ts-title" class="text-[15px] font-semibold">Sistema TS</h2>
      <StatusBadge :kind="badge.kind" :label="badge.label" />
    </div>

    <dl v-if="state.health" class="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[13px]">
      <dt class="text-muted-foreground">Spesa</dt>
      <dd class="text-right">
        {{ TS_EXPENSE_TYPES[state.health.expenseType] }} ({{ state.health.expenseType }})
      </dd>
      <dt class="text-muted-foreground">Pagamento</dt>
      <dd class="text-right tabular">
        {{ state.health.traceable ? 'Tracciabile' : 'Contanti' }} ·
        {{ state.health.paymentDate ? formatDate(state.health.paymentDate) : 'non ancora pagata' }}
      </dd>
      <dt class="text-muted-foreground">Codice fiscale</dt>
      <dd class="text-right">
        {{ state.health.opposition ? 'Non inviato: il paziente si oppone' : 'Inviato' }}
      </dd>
    </dl>

    <!-- Ultimo esito -->
    <div v-if="latest && !state.pending" class="flex flex-col gap-1 text-[13px]">
      <p v-if="latest.protocol" class="text-muted-foreground">
        {{ TS_OPERATION_LABELS[latest.operation] }} · protocollo
        <span class="selectable tabular">{{ latest.protocol }}</span>
      </p>
      <ul
        v-if="latest.messages.length"
        :class="[
          'flex list-disc flex-col gap-0.5 pl-4',
          latest.status === 'rejected' ? 'text-status-danger' : 'text-muted-foreground',
        ]"
      >
        <li v-for="m in latest.messages" :key="m.code + m.description">{{ m.code }} – {{ m.description }}</li>
      </ul>
      <p v-if="latest.error" class="text-status-danger">{{ latest.error }}</p>
    </div>
    <p v-if="state.pending" class="text-[13px] text-muted-foreground" aria-live="polite">
      {{
        latest?.nextAttemptAt
          ? `Il Sistema TS non ha risposto: nuovo tentativo alle ${new Date(latest.nextAttemptAt).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' })}.`
          : 'Invio in corso…'
      }}
    </p>

    <p v-if="state.needsUpdate" class="text-[13px] text-status-warning">
      I dati TS sono cambiati dopo l'ultimo invio: invia la variazione.
    </p>
    <p v-if="state.blocker && state.operations.length" class="text-[13px] text-muted-foreground">
      {{ state.blocker }}
      <RouterLink
        v-if="/Dati azienda/.test(state.blocker)"
        to="/azienda"
        class="text-foreground underline underline-offset-2"
        >Apri Dati azienda</RouterLink
      >
    </p>

    <div v-if="state.operations.length || state.health" class="flex flex-wrap gap-2">
      <Button
        v-if="primary"
        size="sm"
        :variant="primary === 'update' && !state.needsUpdate ? 'outline' : 'default'"
        :disabled="busy !== null || state.blocker !== null"
        @click="send(primary)"
      >
        <Spinner v-if="busy === primary" data-icon="inline-start" />
        <Undo2Icon v-else-if="primary === 'refund'" data-icon="inline-start" />
        <SendIcon v-else data-icon="inline-start" />{{ primaryLabel }}
      </Button>
      <Button
        v-if="state.health && !state.pending && kind === 'invoice'"
        size="sm"
        variant="outline"
        :disabled="busy !== null"
        @click="startEdit"
      >
        <PencilIcon data-icon="inline-start" />Modifica dati TS
      </Button>
      <AlertDialog v-if="state.operations.includes('cancel')">
        <AlertDialogTrigger as-child>
          <Button size="sm" variant="ghost" :disabled="busy !== null">
            <Spinner v-if="busy === 'cancel'" data-icon="inline-start" />
            <XIcon v-else data-icon="inline-start" />Cancella dal Sistema TS
          </Button>
        </AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Cancellare {{ displayNumber }} dal Sistema TS?</AlertDialogTitle>
            <AlertDialogDescription>
              La spesa sparisce dalla dichiarazione precompilata del paziente. Il documento resta emesso; se
              serve, si può trasmettere di nuovo.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Annulla</AlertDialogCancel>
            <AlertDialogAction @click="send('cancel')">Cancella</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>

    <p v-if="state.environment === 'test'" class="text-xs text-status-warning">
      Ambiente di test: gli invii non valgono per la dichiarazione. Si cambia da Sistema.
    </p>

    <!-- Storico dei tentativi -->
    <details v-if="state.submissions.length" class="text-[13px]">
      <summary class="cursor-pointer text-muted-foreground select-none">
        Storico ({{
          state.submissions.length === 1 ? '1 tentativo' : `${state.submissions.length} tentativi`
        }})
      </summary>
      <ol class="mt-2 flex flex-col gap-2.5">
        <li
          v-for="s in state.submissions"
          :key="s.id"
          class="flex flex-col gap-0.5 border-t pt-2.5 first:border-t-0 first:pt-0"
        >
          <span class="font-medium"
            >{{ TS_OPERATION_LABELS[s.operation] }} · {{ TS_STATUS_LABELS[s.status] }}</span
          >
          <span class="text-xs text-muted-foreground tabular">
            {{ fmt(s.completedAt ?? s.createdAt) }} · tentativo {{ s.attempt
            }}{{ s.environment === 'test' ? ' · test' : ''
            }}<template v-if="s.protocol"> · prot. {{ s.protocol }}</template>
          </span>
          <span v-if="s.error" class="text-xs text-muted-foreground">{{ s.error }}</span>
        </li>
      </ol>
    </details>

    <!-- Guida (SistemaTsGuide) -->
    <details class="text-[13px]">
      <summary class="cursor-pointer text-muted-foreground select-none">Come funziona</summary>
      <div class="mt-2 flex flex-col gap-2 text-muted-foreground">
        <p>
          La fattura sanitaria è cartacea: non va allo SdI. La spesa va trasmessa al Sistema Tessera
          Sanitaria, che la passa all'Agenzia delle Entrate per la dichiarazione precompilata del paziente.
        </p>
        <p>
          Si trasmette dopo il pagamento. Se cambi i dati (tipo di spesa, pagamento, opposizione) invia la
          variazione; una nota di credito si trasmette come rimborso della fattura. Errori di rete o del
          servizio si ritentano da soli dopo 1 e 5 minuti.
        </p>
        <p>
          Nome utente, password e pincode sono quelli del Sistema TS (sistemats1.sanita.finanze.it): si
          inseriscono in Dati azienda.
        </p>
      </div>
    </details>

    <Dialog :open="editing !== null" @update:open="(o) => !o && (editing = null)">
      <DialogContent class="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Modifica dati TS</DialogTitle>
          <DialogDescription>
            {{
              state.transmitted
                ? 'La spesa è già nel Sistema TS: dopo il salvataggio invia la variazione.'
                : 'Il documento resta com’è: cambiano solo i dati per il Sistema TS.'
            }}
          </DialogDescription>
        </DialogHeader>
        <form v-if="editing && company" class="flex flex-col gap-4" @submit.prevent="saveEdit">
          <HealthFields v-model="editing" :activity="company.activityType" :errors="editErrors" />
          <DialogFooter>
            <Button type="button" variant="outline" @click="editing = null">Annulla</Button>
            <Button type="submit" :disabled="busy !== null">Salva</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  </section>
</template>
