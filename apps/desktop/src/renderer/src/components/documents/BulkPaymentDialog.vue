<!--
SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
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
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'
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
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { callCore, CoreError, errorMessage } from '@/lib/core'
import { formatEuro, PAYMENT_METHODS, type Output } from '@fic/shared'
import { CircleCheckIcon, CircleAlertIcon } from '@lucide/vue'
import { reactive, shallowRef, watch } from 'vue'

/**
 * "Registra incasso" su più fatture (azione di gruppo dell'elenco): per ognuna il residuo da incassare; se la
 * fattura riporta un IBAN, bonifico su quell'IBAN, altrimenti la modalità scelta qui. Alla fine l'esito, con le
 * fatture saltate e il motivo.
 */
const props = defineProps<{ open: boolean; count: number; ids: () => Promise<number[]> }>()
const emit = defineEmits<{ 'update:open': [boolean]; done: [] }>()

type Result = Output<'payments.addBulk'>
const pad = (n: number) => String(n).padStart(2, '0')
const today = () => {
  const d = new Date()
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
/** invoice: la data di ciascuna fattura (predefinita); other: una data uguale per tutte. */
const form = reactive({
  when: 'invoice' as 'invoice' | 'other',
  date: today(),
  method: 'bank_transfer' as keyof typeof PAYMENT_METHODS,
})
const errors = shallowRef<Record<string, string>>({})
const busy = shallowRef(false)
const result = shallowRef<Result | null>(null)

watch(
  () => props.open,
  (o) => {
    if (!o) return
    Object.assign(form, { when: 'invoice', date: today(), method: 'bank_transfer' })
    errors.value = {}
    result.value = null
  },
)

async function submit() {
  busy.value = true
  errors.value = {}
  try {
    const ids = await props.ids()
    result.value = await callCore('payments.addBulk', {
      ids,
      date: form.when === 'invoice' ? null : form.date,
      method: form.method,
    })
  } catch (err) {
    errors.value =
      err instanceof CoreError && err.issues.length
        ? Object.fromEntries(err.issues.map((i) => [i.path, i.message]))
        : { form: errorMessage(err) }
  } finally {
    busy.value = false
  }
}

function close() {
  const recorded = (result.value?.recorded.length ?? 0) > 0
  emit('update:open', false)
  if (recorded) emit('done')
}
</script>

<template>
  <Dialog :open="open" @update:open="(v) => (v ? emit('update:open', true) : close())">
    <DialogContent class="sm:max-w-lg">
      <DialogHeader>
        <DialogTitle>
          {{ count === 1 ? 'Registra incasso' : `Registra incasso per ${count} fatture` }}
        </DialogTitle>
        <DialogDescription v-if="!result">
          Per ogni fattura si registra quanto resta da incassare: il netto a pagare, meno gli incassi già
          registrati. Le fatture già incassate si saltano.
        </DialogDescription>
      </DialogHeader>

      <form v-if="!result" class="flex flex-col gap-4" @submit.prevent="submit">
        <div class="flex flex-col gap-1.5">
          <span id="bulk-when" class="text-sm font-medium">Data dell'incasso</span>
          <ToggleGroup
            type="single"
            variant="outline"
            :model-value="form.when"
            class="w-full"
            aria-labelledby="bulk-when"
            @update:model-value="(v) => v && (form.when = v as 'invoice' | 'other')"
          >
            <ToggleGroupItem value="invoice" class="flex-1">Data della fattura</ToggleGroupItem>
            <ToggleGroupItem value="other" class="flex-1">Un'altra data</ToggleGroupItem>
          </ToggleGroup>
        </div>
        <div class="grid grid-cols-2 gap-4">
          <Field
            v-if="form.when === 'other'"
            :data-invalid="Boolean(errors.date) || undefined"
            class="gap-1.5"
          >
            <FieldLabel for="bulk-date">Data, uguale per tutte</FieldLabel>
            <Input id="bulk-date" v-model="form.date" type="date" />
            <FieldError :errors="errors.date ? [errors.date] : []" />
          </Field>
          <Field class="gap-1.5">
            <FieldLabel for="bulk-method">Modalità</FieldLabel>
            <Select v-model="form.method">
              <SelectTrigger id="bulk-method" class="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem v-for="(label, key) in PAYMENT_METHODS" :key="key" :value="key">{{
                    label
                  }}</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          </Field>
        </div>
        <FieldDescription>
          Le fatture con l'IBAN si registrano come bonifico su quell'IBAN; la modalità scelta vale per quelle
          senza.
        </FieldDescription>
        <Alert v-if="errors.form" variant="destructive">
          <CircleAlertIcon />
          <AlertTitle>Incassi non registrati</AlertTitle>
          <AlertDescription>{{ errors.form }}</AlertDescription>
        </Alert>
        <DialogFooter>
          <Button type="button" variant="outline" @click="emit('update:open', false)">Annulla</Button>
          <Button type="submit" :disabled="busy">
            <Spinner v-if="busy" data-icon="inline-start" />Registra
          </Button>
        </DialogFooter>
      </form>

      <template v-else>
        <p v-if="result.recorded.length" class="flex items-center gap-1.5 text-sm">
          <CircleCheckIcon class="size-4 text-status-success" aria-hidden="true" />
          {{
            result.recorded.length === 1
              ? '1 incasso registrato'
              : `${result.recorded.length} incassi registrati`
          }}
        </p>
        <ul v-if="result.recorded.length" class="flex max-h-48 flex-col gap-1 overflow-y-auto text-[13px]">
          <li v-for="r in result.recorded" :key="r.id" class="flex justify-between gap-3">
            <span class="tabular"
              >Fattura {{ r.displayNumber
              }}<span class="text-muted-foreground">{{ r.iban ? ' · bonifico su IBAN' : '' }}</span></span
            >
            <span class="text-right tabular"
              >{{ formatEuro(r.amount, r.currency) }}
              <span class="text-muted-foreground">· {{ r.date.split('-').reverse().join('/') }}</span></span
            >
          </li>
        </ul>
        <Alert v-if="result.skipped.length">
          <CircleAlertIcon class="text-status-warning" />
          <AlertTitle>
            {{ result.skipped.length === 1 ? '1 saltata' : `${result.skipped.length} saltate` }}
          </AlertTitle>
          <AlertDescription>
            <ul class="flex flex-col gap-0.5">
              <li v-for="s in result.skipped" :key="s.id">
                <span class="tabular">{{ s.displayNumber }}</span>: {{ s.reason }}
              </li>
            </ul>
          </AlertDescription>
        </Alert>
        <DialogFooter>
          <Button type="button" @click="close">Chiudi</Button>
        </DialogFooter>
      </template>
    </DialogContent>
  </Dialog>
</template>
