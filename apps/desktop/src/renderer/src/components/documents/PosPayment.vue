<!--
SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
import DecimalInput from '@/components/form/DecimalInput.vue'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Field, FieldError, FieldLabel } from '@/components/ui/field'
import { Spinner } from '@/components/ui/spinner'
import { callCore, CoreError, errorMessage } from '@/lib/core'
import { formatEuro, isPosOpen, type PosAttempt, type PosDocumentState } from '@fic/shared'
import { CreditCardIcon, TriangleAlertIcon } from '@lucide/vue'
import { computed, onBeforeUnmount, shallowRef, useId, watch } from 'vue'
import { toast } from 'vue-sonner'

/**
 * "Incassa con POS" (SPECS §19). L'esito lo segue il core, anche con la finestra chiusa: qui si mostra soltanto.
 * L'incasso si registra da solo; un tentativo senza esito non si ripete finché non si è chiuso.
 */
const props = defineProps<{ documentId: number; residual: string; canPay: boolean }>()
const emit = defineEmits<{ changed: [] }>()

const amountId = useId()
const state = shallowRef<PosDocumentState>()
const attempt = shallowRef<PosAttempt | null>(null)
const open = shallowRef(false)
const amount = shallowRef('')
const amountError = shallowRef('')
const starting = shallowRef(false)
const cancelling = shallowRef(false)
const clock = shallowRef(Date.now())

const formatTime = (iso: string) =>
  new Date(iso).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' })

const running = computed(() => attempt.value !== null && isPosOpen(attempt.value.status))
const toReconcile = computed(() => state.value?.attempts.filter((a) => a.status === 'to_reconcile') ?? [])
const elapsed = computed(() => {
  if (!attempt.value) return ''
  const s = Math.max(0, Math.floor((clock.value - Date.parse(attempt.value.createdAt)) / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
})

let timer: number | undefined
let unmounted = false

async function load() {
  try {
    const s = await callCore('pos.document', { id: props.documentId })
    if (unmounted) return
    state.value = s
    if (!running.value) attempt.value = s.attempts.find((a) => isPosOpen(a.status)) ?? attempt.value
    follow()
  } catch (err) {
    toast.error(errorMessage(err))
  }
}
watch(() => props.documentId, load, { immediate: true })

function follow() {
  window.clearTimeout(timer)
  if (running.value && !unmounted) timer = window.setTimeout(refresh, 1000)
}
onBeforeUnmount(() => {
  unmounted = true
  window.clearTimeout(timer)
})

async function refresh() {
  const id = attempt.value?.id
  if (id === undefined) return
  clock.value = Date.now()
  try {
    const next = await callCore('pos.attempt', { attemptId: id })
    if (!unmounted) show(next)
  } catch {
    // Il core risponderà al prossimo giro.
    follow()
  }
}

function show(next: PosAttempt) {
  attempt.value = next
  if (isPosOpen(next.status)) return follow()
  if (next.status === 'successful') {
    open.value = false
    toast.success(
      next.cancelRequested
        ? 'Il cliente aveva già pagato: incasso registrato.'
        : 'Pagamento riuscito: incasso registrato.',
    )
    emit('changed')
  } else if (next.status === 'to_reconcile') open.value = false
  else if (!open.value)
    toast.error(next.status === 'cancelled' ? 'Pagamento POS annullato.' : 'Pagamento POS non riuscito.')
  void load()
}

function prepare() {
  attempt.value = null
  amount.value = props.residual
  amountError.value = ''
  open.value = true
}

async function start() {
  starting.value = true
  amountError.value = ''
  try {
    const next = await callCore('pos.start', { id: props.documentId, amount: amount.value })
    clock.value = Date.now()
    if (!unmounted) show(next)
  } catch (err) {
    if (err instanceof CoreError && err.issues.length) amountError.value = err.issues[0]!.message
    else amountError.value = errorMessage(err)
  } finally {
    starting.value = false
  }
}

async function cancel() {
  if (!attempt.value) return
  cancelling.value = true
  try {
    show(await callCore('pos.cancel', { attemptId: attempt.value.id }))
  } catch (err) {
    toast.error(errorMessage(err))
  } finally {
    cancelling.value = false
  }
}

const resolving = shallowRef(false)

/** paid: l'utente ha visto il pagamento sul POS, quindi l'incasso si registra. */
async function resolve(a: PosAttempt, paid = false) {
  resolving.value = true
  try {
    const next = await callCore('pos.resolve', { attemptId: a.id, paid })
    if (paid) return show(next)
    if (attempt.value?.id === a.id) attempt.value = null
    open.value = false
    await load()
  } catch (err) {
    toast.error(errorMessage(err))
  } finally {
    resolving.value = false
  }
}
</script>

<template>
  <div v-if="state" class="contents">
    <Alert v-for="a in toReconcile" :key="a.id" variant="destructive">
      <TriangleAlertIcon />
      <AlertTitle>Pagamento POS di {{ formatEuro(a.amount) }} non registrato</AlertTitle>
      <AlertDescription>
        <p>
          Il cliente ha pagato<template v-if="a.transactionCode"> ({{ a.transactionCode }})</template>.
          {{ a.reason }} Correggi gli incassi o rimborsa il cliente.
        </p>
        <Button size="sm" variant="outline" class="mt-2" @click="resolve(a)">Segna come sistemato</Button>
      </AlertDescription>
    </Alert>

    <Button v-if="running" size="sm" variant="outline" class="self-start" @click="open = true">
      <Spinner data-icon="inline-start" />Pagamento POS in corso
    </Button>
    <template v-else-if="canPay && state.ready">
      <Button size="sm" class="self-start" :disabled="state.busyWith !== null" @click="prepare">
        <CreditCardIcon data-icon="inline-start" />Incassa con POS
      </Button>
      <p v-if="state.busyWith" class="text-[13px] text-muted-foreground">
        Il lettore è occupato: {{ state.busyWith }}.
      </p>
    </template>

    <Dialog v-model:open="open">
      <DialogContent class="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Incassa con POS</DialogTitle>
          <DialogDescription v-if="attempt">Importo: {{ formatEuro(attempt.amount) }}</DialogDescription>
          <DialogDescription v-else>
            Residuo da incassare: {{ formatEuro(residual) }}. Si può incassare anche una parte.
          </DialogDescription>
        </DialogHeader>

        <p v-if="state.virtual" class="text-[13px] text-status-warning">
          Lettore di prova: nessun addebito reale, ma l'incasso si registra sulla fattura.
        </p>

        <form v-if="!attempt" class="flex flex-col gap-4" @submit.prevent="start">
          <Field :data-invalid="Boolean(amountError) || undefined" class="gap-1.5">
            <FieldLabel :for="amountId">Importo (EUR)</FieldLabel>
            <DecimalInput :id="amountId" v-model="amount" :invalid="Boolean(amountError)" />
            <FieldError :errors="amountError ? [amountError] : []" />
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" @click="open = false">Chiudi</Button>
            <Button type="submit" :disabled="starting">
              <Spinner v-if="starting" data-icon="inline-start" />Avvia sul lettore
            </Button>
          </DialogFooter>
        </form>

        <template v-else-if="running">
          <Alert v-if="attempt.found">
            <TriangleAlertIcon />
            <AlertTitle>Il cliente ha pagato?</AlertTitle>
            <AlertDescription>
              Il collegamento con il POS si è interrotto. L'ultimo esito sul POS è
              <template v-if="attempt.found.paid">
                <strong>pagato</strong> ({{
                  [
                    attempt.found.amount && formatEuro(attempt.found.amount),
                    attempt.found.paidAt && `ore ${formatTime(attempt.found.paidAt)}`,
                    attempt.found.code,
                  ]
                    .filter(Boolean)
                    .join(', ')
                }}).
              </template>
              <template v-else>
                <strong>non pagato</strong
                ><template v-if="attempt.found.reason"> ({{ attempt.found.reason }})</template>.
              </template>
              Confronta importo e ora con lo scontrino prima di rispondere.
            </AlertDescription>
          </Alert>
          <div v-else class="flex items-center gap-3" role="status">
            <Spinner class="size-5" />
            <div>
              <p class="font-medium">
                {{
                  attempt.status === 'cancelling'
                    ? 'Annullamento in corso'
                    : attempt.status === 'starting'
                      ? 'Verifico se il pagamento è partito'
                      : 'Completa il pagamento sul lettore'
                }}
              </p>
              <p class="text-[13px] text-muted-foreground tabular" aria-hidden="true">{{ elapsed }}</p>
            </div>
          </div>
          <p v-if="attempt.error" class="text-[13px] text-status-warning">
            {{ attempt.error }} Continuo a chiedere l'esito: non ripetere il pagamento.
          </p>
          <p v-if="attempt.resolvable && !attempt.found && attempt.kind === 'ecr17'" class="text-[13px]">
            L'esito non è ancora arrivato. Controlla lo scontrino o le operazioni sul POS, poi indica com'è
            andata.
          </p>
          <p v-else-if="attempt.resolvable && !attempt.found" class="text-[13px]">
            L'esito non è ancora arrivato. Controlla nell'app o nel sito di SumUp: se non c'è nessun
            pagamento, o l'hai già registrato a mano, puoi chiudere il tentativo.
          </p>
          <p v-if="attempt.kind === 'ecr17' && !attempt.resolvable" class="text-[13px] text-muted-foreground">
            Per annullare usa il tasto rosso del POS.
          </p>
          <DialogFooter v-if="attempt.kind === 'ecr17'">
            <template v-if="attempt.resolvable">
              <Button variant="outline" :disabled="resolving" @click="resolve(attempt)">
                Non ha pagato, chiudi
              </Button>
              <Button :disabled="resolving" @click="resolve(attempt, true)">
                Ha pagato, registra l'incasso
              </Button>
            </template>
            <Button v-else variant="outline" @click="open = false">Chiudi la finestra</Button>
          </DialogFooter>
          <DialogFooter v-else>
            <Button v-if="attempt.resolvable" variant="outline" @click="resolve(attempt)">
              Ho controllato, chiudi il tentativo
            </Button>
            <Button
              variant="outline"
              :disabled="cancelling || attempt.status === 'cancelling'"
              @click="cancel"
            >
              Annulla il pagamento
            </Button>
          </DialogFooter>
        </template>

        <template v-else>
          <Alert :variant="attempt.status === 'failed' ? 'destructive' : 'default'">
            <TriangleAlertIcon />
            <AlertTitle>{{
              attempt.status === 'cancelled' ? 'Pagamento annullato' : 'Pagamento non riuscito'
            }}</AlertTitle>
            <AlertDescription>
              Nessun incasso registrato.
              <template v-if="attempt.reason">Dettaglio: {{ attempt.reason }}</template>
            </AlertDescription>
          </Alert>
          <DialogFooter>
            <Button variant="outline" @click="open = false">Chiudi</Button>
            <Button @click="prepare">Riprova</Button>
          </DialogFooter>
        </template>
      </DialogContent>
    </Dialog>
  </div>
</template>
