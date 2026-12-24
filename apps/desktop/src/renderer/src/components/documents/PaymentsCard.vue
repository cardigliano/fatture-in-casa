<!--
SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import StatusBadge, { type StatusKind } from '@/components/StatusBadge.vue'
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
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import PosPayment from './PosPayment.vue'
import DecimalInput from '@/components/form/DecimalInput.vue'
import { formatDate } from '@/composables/useDocumentKind'
import { callCore, CoreError, errorMessage } from '@/lib/core'
import {
  formatEuro,
  PAYMENT_METHODS,
  PAYMENT_STATUS_LABELS,
  type PaymentInfo,
  type PaymentStatus,
} from '@fic/shared'
import { PlusIcon, Trash2Icon } from '@lucide/vue'
import { computed, reactive, shallowRef } from 'vue'
import { toast } from 'vue-sonner'

/** Incassi di una fattura emessa (SPECS §19): residuo, stato, "Registra incasso", eliminazione. */
const props = defineProps<{ documentId: number; info: PaymentInfo; currency: string }>()
const emit = defineEmits<{ changed: [] }>()

const BADGE: Record<PaymentStatus, StatusKind> = {
  unpaid: 'sdi_to_send',
  partially_paid: 'sdi_sent',
  overdue: 'overdue',
  paid: 'sdi_delivered',
  credited: 'unchanged',
}
const money = (v: string) => formatEuro(v, props.currency)
const open = shallowRef(false)
const saving = shallowRef(false)
const errors = shallowRef<Record<string, string>>({})
const form = reactive({
  amount: '',
  date: '',
  method: 'bank_transfer' as keyof typeof PAYMENT_METHODS,
  notes: '',
})
const canPay = computed(() => Number(props.info.residual) > 0)

function start() {
  Object.assign(form, {
    amount: props.info.residual,
    date: new Date().toISOString().slice(0, 10),
    method: 'bank_transfer',
    notes: '',
  })
  errors.value = {}
  open.value = true
}

async function save() {
  saving.value = true
  try {
    await callCore('payments.add', { id: props.documentId, data: { ...form } })
    open.value = false
    toast.success('Incasso registrato.')
    emit('changed')
  } catch (err) {
    if (err instanceof CoreError && err.issues.length)
      errors.value = Object.fromEntries(err.issues.map((i) => [i.path, i.message]))
    else toast.error(errorMessage(err))
  } finally {
    saving.value = false
  }
}

/** Incasso del POS da eliminare: si chiede conferma, perché il cliente non viene rimborsato. */
const posToRemove = shallowRef<number | null>(null)
// Separato dall'id: la finestra si chiude prima che arrivi il clic su "Elimina".
const confirmingRemove = shallowRef(false)

function askRemove(p: PaymentInfo['payments'][number]) {
  if (p.pos) {
    posToRemove.value = p.id
    confirmingRemove.value = true
  } else void remove(p.id)
}

async function remove(id: number) {
  try {
    await callCore('payments.delete', { paymentId: id })
    toast.success('Incasso eliminato.')
    emit('changed')
  } catch (err) {
    toast.error(errorMessage(err))
  }
}
</script>

<template>
  <section class="flex flex-col gap-3 rounded-lg border p-4" aria-labelledby="pay-title">
    <div class="flex items-center justify-between gap-2">
      <h2 id="pay-title" class="text-[15px] font-semibold">Incassi</h2>
      <StatusBadge :kind="BADGE[info.status]" :label="PAYMENT_STATUS_LABELS[info.status]" />
    </div>
    <dl class="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-[13px]">
      <dt class="text-muted-foreground">Netto a pagare</dt>
      <dd class="text-right tabular">{{ money(info.net) }}</dd>
      <template v-if="Number(info.credited)">
        <dt class="text-muted-foreground">Note di credito</dt>
        <dd class="text-right tabular">−{{ money(info.credited) }}</dd>
      </template>
      <dt class="text-muted-foreground">Incassato</dt>
      <dd class="text-right tabular">{{ money(info.collected) }}</dd>
      <div class="col-span-2 my-0.5 border-t" aria-hidden="true" />
      <dt class="font-medium">Residuo</dt>
      <dd class="text-right font-medium tabular">{{ money(info.residual) }}</dd>
      <dt class="text-muted-foreground">Scadenza</dt>
      <dd class="text-right tabular">{{ formatDate(info.dueDate) }}</dd>
    </dl>
    <ul
      v-if="info.payments.length"
      class="flex flex-col gap-1.5 border-t pt-3 text-[13px]"
      aria-label="Incassi registrati"
    >
      <li v-for="p in info.payments" :key="p.id" class="flex items-center gap-2">
        <span class="tabular">{{ formatDate(p.date) }}</span>
        <span class="min-w-0 flex-1 truncate text-muted-foreground" :title="p.notes || undefined"
          >{{ PAYMENT_METHODS[p.method] }}<template v-if="p.notes"> · {{ p.notes }}</template></span
        >
        <span class="tabular">{{ money(p.amount) }}</span>
        <Button
          variant="ghost"
          size="icon"
          class="size-7"
          :aria-label="`Elimina l'incasso del ${formatDate(p.date)}`"
          @click="askRemove(p)"
        >
          <Trash2Icon />
        </Button>
      </li>
    </ul>
    <PosPayment
      :document-id="documentId"
      :residual="info.residual"
      :can-pay="canPay && currency === 'EUR'"
      @changed="emit('changed')"
    />
    <Button v-if="canPay" size="sm" class="self-start" @click="start">
      <PlusIcon data-icon="inline-start" />Registra incasso
    </Button>

    <AlertDialog v-model:open="confirmingRemove">
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Eliminare l'incasso del POS?</AlertDialogTitle>
          <AlertDialogDescription>
            Si elimina solo la registrazione: il cliente non viene rimborsato. Il rimborso si fa dal POS o dal
            sito del suo gestore.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Annulla</AlertDialogCancel>
          <AlertDialogAction @click="posToRemove !== null && remove(posToRemove)">Elimina</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>

    <Dialog v-model:open="open">
      <DialogContent class="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Registra incasso</DialogTitle>
          <DialogDescription
            >Residuo da incassare: {{ money(info.residual) }}. Si può registrare anche una
            parte.</DialogDescription
          >
        </DialogHeader>
        <form class="flex flex-col gap-4" @submit.prevent="save">
          <div class="grid grid-cols-2 gap-4">
            <Field :data-invalid="Boolean(errors.amount) || undefined" class="gap-1.5">
              <FieldLabel for="pay-amount">Importo ({{ currency }})</FieldLabel>
              <DecimalInput id="pay-amount" v-model="form.amount" :invalid="Boolean(errors.amount)" />
              <FieldError :errors="errors.amount ? [errors.amount] : []" />
            </Field>
            <Field :data-invalid="Boolean(errors.date) || undefined" class="gap-1.5">
              <FieldLabel for="pay-date">Data</FieldLabel>
              <Input id="pay-date" v-model="form.date" type="date" />
              <FieldError :errors="errors.date ? [errors.date] : []" />
            </Field>
          </div>
          <Field class="gap-1.5">
            <FieldLabel for="pay-method">Modalità</FieldLabel>
            <Select v-model="form.method">
              <SelectTrigger id="pay-method" class="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem v-for="(label, key) in PAYMENT_METHODS" :key="key" :value="key">{{
                    label
                  }}</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          </Field>
          <Field class="gap-1.5">
            <FieldLabel for="pay-notes">Note</FieldLabel>
            <Input id="pay-notes" v-model="form.notes" maxlength="500" />
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" @click="open = false">Annulla</Button>
            <Button type="submit" :disabled="saving">Registra</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  </section>
</template>
