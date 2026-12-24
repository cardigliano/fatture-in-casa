<!--
SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
import { Field, FieldContent, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { TS_EXPENSE_TYPES, tsExpenseTypesFor, type ActivityType, type HealthData } from '@fic/shared'
import { computed, useId } from 'vue'

/** Dati per il Sistema TS (SPECS §18): nel modulo del documento e in "Modifica dati TS". */
const model = defineModel<HealthData>({ required: true })
const props = defineProps<{ activity: ActivityType; errors?: Record<string, string>; prefix?: string }>()

const types = computed(() => tsExpenseTypesFor(props.activity))
const err = (field: string) => props.errors?.[`${props.prefix ?? ''}${field}`]
const set = <K extends keyof HealthData>(k: K, v: HealthData[K]) => (model.value = { ...model.value, [k]: v })
const ids = { type: useId(), date: useId() }
</script>

<template>
  <div class="grid grid-cols-1 gap-4 sm:grid-cols-[minmax(0,1fr)_11rem]">
    <Field :data-invalid="Boolean(err('expenseType')) || undefined" class="gap-1.5">
      <FieldLabel :for="ids.type">Tipo di spesa</FieldLabel>
      <Select
        :model-value="model.expenseType"
        @update:model-value="(v) => set('expenseType', v as HealthData['expenseType'])"
      >
        <SelectTrigger :id="ids.type" class="w-full"><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectGroup>
            <SelectItem v-for="t in types" :key="t" :value="t"
              >{{ TS_EXPENSE_TYPES[t] }} ({{ t }})</SelectItem
            >
          </SelectGroup>
        </SelectContent>
      </Select>
      <FieldError :errors="err('expenseType') ? [err('expenseType')] : []" />
    </Field>
    <Field :data-invalid="Boolean(err('paymentDate')) || undefined" class="gap-1.5">
      <FieldLabel :for="ids.date">Data del pagamento</FieldLabel>
      <Input
        :id="ids.date"
        :model-value="model.paymentDate ?? ''"
        type="date"
        :aria-invalid="Boolean(err('paymentDate')) || undefined"
        @update:model-value="(v) => set('paymentDate', v ? String(v) : null)"
      />
      <FieldError :errors="err('paymentDate') ? [err('paymentDate')] : []" />
    </Field>
  </div>
  <p v-if="!model.paymentDate" class="-mt-2 text-[13px] text-muted-foreground">
    Senza data del pagamento la spesa non si trasmette: la aggiungi quando il paziente paga.
  </p>
  <Field orientation="horizontal">
    <FieldContent>
      <FieldLabel>Pagamento</FieldLabel>
      <FieldDescription>Le spese in contanti non sono detraibili, tranne alcune eccezioni.</FieldDescription>
    </FieldContent>
    <ToggleGroup
      type="single"
      variant="outline"
      size="sm"
      aria-label="Pagamento"
      :model-value="model.traceable ? 'yes' : 'no'"
      @update:model-value="(v) => v && set('traceable', v === 'yes')"
    >
      <ToggleGroupItem value="yes" class="px-3">Tracciabile</ToggleGroupItem>
      <ToggleGroupItem value="no" class="px-3">Contanti</ToggleGroupItem>
    </ToggleGroup>
  </Field>
  <Field orientation="horizontal">
    <FieldContent>
      <FieldLabel>Il paziente si oppone alla trasmissione</FieldLabel>
      <FieldDescription>La spesa va comunque al Sistema TS, ma senza il suo codice fiscale.</FieldDescription>
    </FieldContent>
    <Switch
      :model-value="model.opposition"
      aria-label="Il paziente si oppone alla trasmissione"
      @update:model-value="(v) => set('opposition', v)"
    />
  </Field>
</template>
