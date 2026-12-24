<!--
SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { useField } from 'vee-validate'
import { computed, useId } from 'vue'

const props = defineProps<{
  name: string
  label: string
  options: readonly { value: string; label: string }[]
  description?: string
  placeholder?: string
  disabled?: boolean
}>()

const id = useId()
const { value, errorMessage, handleChange } = useField<string>(() => props.name)
const invalid = computed(() => Boolean(errorMessage.value))
</script>

<template>
  <Field :data-invalid="invalid || undefined" class="gap-1.5">
    <FieldLabel :for="id">{{ label }}</FieldLabel>
    <Select :model-value="value" :disabled="disabled" @update:model-value="(v) => handleChange(String(v))">
      <SelectTrigger :id="id" class="w-full" :aria-invalid="invalid || undefined">
        <SelectValue :placeholder="placeholder ?? 'Scegli…'" />
      </SelectTrigger>
      <SelectContent>
        <SelectGroup>
          <SelectItem v-for="o in options" :key="o.value" :value="o.value">{{ o.label }}</SelectItem>
        </SelectGroup>
      </SelectContent>
    </Select>
    <FieldDescription v-if="description && !invalid">{{ description }}</FieldDescription>
    <FieldError :errors="errorMessage ? [errorMessage] : []" />
  </Field>
</template>
