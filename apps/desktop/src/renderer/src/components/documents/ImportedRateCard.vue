<!--
SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
import DecimalInput from '@/components/form/DecimalInput.vue'
import StatusBadge from '@/components/StatusBadge.vue'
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
import { formatDate } from '@/composables/useDocumentKind'
import { callCore, CoreError, errorMessage } from '@/lib/core'
import { formatDecimal, formatEuro, type DocumentDetail } from '@fic/shared'
import { reactive, shallowRef } from 'vue'
import { toast } from 'vue-sonner'

/**
 * Cambio di un documento importato in valuta (SPECS §9): "Modifica cambio" e "Usa il cambio della Banca d'Italia".
 * Gli importi restano nella valuta del file; cambiano gli equivalenti in euro usati da statistiche e crediti.
 */
const props = defineProps<{ doc: DocumentDetail }>()
const emit = defineEmits<{ changed: [] }>()
const open = shallowRef(false)
const busy = shallowRef(false)
const errors = shallowRef<Record<string, string>>({})
const form = reactive({ rate: '', date: '' })

async function apply(manual: { rate: string; date: string } | null) {
  busy.value = true
  try {
    await callCore('documents.setExchangeRate', { id: props.doc.id, manual })
    open.value = false
    toast.success('Cambio aggiornato.')
    emit('changed')
  } catch (err) {
    if (err instanceof CoreError && err.issues.length)
      errors.value = Object.fromEntries(err.issues.map((i) => [i.path, i.message]))
    else toast.error(errorMessage(err))
  } finally {
    busy.value = false
  }
}

function edit() {
  Object.assign(form, {
    rate: props.doc.exchangeRate ?? '',
    date: props.doc.exchangeRateDate ?? props.doc.date,
  })
  errors.value = {}
  open.value = true
}
</script>

<template>
  <section class="flex flex-col gap-3 rounded-lg border p-4" aria-labelledby="rate-title">
    <div class="flex items-center justify-between gap-2">
      <h2 id="rate-title" class="text-[15px] font-semibold">Cambio</h2>
      <StatusBadge v-if="!doc.exchangeRate" kind="overdue" label="Cambio mancante" />
    </div>
    <p v-if="doc.exchangeRate" class="text-[13px]">
      1 EUR = {{ formatDecimal(doc.exchangeRate) }} {{ doc.currency }}
      <span class="text-muted-foreground"
        >del {{ formatDate(doc.exchangeRateDate) }} ·
        {{ doc.exchangeRateSource === 'bancaditalia' ? "Banca d'Italia" : 'inserito a mano' }}</span
      >
      <span v-if="doc.eur.total" class="block text-muted-foreground"
        >Totale in euro {{ formatEuro(doc.eur.total) }}</span
      >
    </p>
    <p v-else class="text-[13px] text-muted-foreground">
      Senza cambio il documento resta fuori dalle statistiche e dai crediti in euro.
    </p>
    <div class="flex flex-wrap gap-2">
      <Button
        size="sm"
        :variant="doc.exchangeRate ? 'outline' : 'default'"
        :disabled="busy"
        @click="apply(null)"
        >Usa il cambio della Banca d'Italia</Button
      >
      <Button size="sm" variant="outline" :disabled="busy" @click="edit">Modifica cambio</Button>
    </div>

    <Dialog v-model:open="open">
      <DialogContent class="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Modifica cambio</DialogTitle>
          <DialogDescription>Unità di {{ doc.currency }} per 1 euro.</DialogDescription>
        </DialogHeader>
        <form class="flex flex-col gap-4" @submit.prevent="apply({ ...form })">
          <div class="grid grid-cols-2 gap-4">
            <Field :data-invalid="Boolean(errors.rate) || undefined" class="gap-1.5">
              <FieldLabel for="rate-value">Cambio</FieldLabel>
              <DecimalInput id="rate-value" v-model="form.rate" :invalid="Boolean(errors.rate)" />
              <FieldError :errors="errors.rate ? [errors.rate] : []" />
            </Field>
            <Field :data-invalid="Boolean(errors.date) || undefined" class="gap-1.5">
              <FieldLabel for="rate-date">Del giorno</FieldLabel>
              <Input id="rate-date" v-model="form.date" type="date" />
              <FieldError :errors="errors.date ? [errors.date] : []" />
            </Field>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" @click="open = false">Annulla</Button>
            <Button type="submit" :disabled="busy">Salva</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  </section>
</template>
