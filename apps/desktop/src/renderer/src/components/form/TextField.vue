<!--
SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { useField } from 'vee-validate'
import { computed, useId } from 'vue'

const props = defineProps<{
  name: string
  label: string
  description?: string
  placeholder?: string
  type?: string
  inputmode?: 'text' | 'numeric' | 'decimal' | 'email' | 'tel'
  autocomplete?: string
  multiline?: boolean
  /** Maiuscolo mentre si scrive: codici fiscali, sigle, codici destinatario. */
  uppercase?: boolean
  disabled?: boolean
}>()

const id = useId()
const { value, errorMessage, handleBlur, handleChange } = useField<string>(() => props.name, undefined, {
  validateOnValueUpdate: false,
})
const invalid = computed(() => Boolean(errorMessage.value))

function onInput(v: string | number) {
  const s = String(v)
  // Dopo il primo errore il campo si ricontrolla mentre si corregge.
  handleChange(props.uppercase ? s.toUpperCase() : s, invalid.value)
}
</script>

<template>
  <Field :data-invalid="invalid || undefined" :data-disabled="disabled || undefined" class="gap-1.5">
    <FieldLabel :for="id">{{ label }}</FieldLabel>
    <Textarea
      v-if="multiline"
      :id="id"
      :model-value="value"
      :placeholder="placeholder"
      :aria-invalid="invalid || undefined"
      :disabled="disabled"
      class="min-h-20"
      @update:model-value="onInput"
      @blur="handleBlur($event, true)"
    />
    <Input
      v-else
      :id="id"
      :model-value="value"
      :type="type ?? 'text'"
      :inputmode="inputmode"
      :autocomplete="autocomplete ?? 'off'"
      :placeholder="placeholder"
      :aria-invalid="invalid || undefined"
      :disabled="disabled"
      spellcheck="false"
      @update:model-value="onInput"
      @blur="handleBlur($event, true)"
    />
    <FieldDescription v-if="description && !invalid">{{ description }}</FieldDescription>
    <FieldError :errors="errorMessage ? [errorMessage] : []" />
  </Field>
</template>
