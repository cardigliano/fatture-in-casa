<!--
SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
import { Field, FieldContent, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'
import { Switch } from '@/components/ui/switch'
import { useField } from 'vee-validate'
import { computed, useId } from 'vue'

const props = defineProps<{ name: string; label: string; description?: string; disabled?: boolean }>()

const id = useId()
const { value, errorMessage, handleChange } = useField<boolean>(() => props.name)
const invalid = computed(() => Boolean(errorMessage.value))
</script>

<template>
  <Field orientation="horizontal" :data-invalid="invalid || undefined" :data-disabled="disabled || undefined">
    <FieldContent>
      <FieldLabel :for="id">{{ label }}</FieldLabel>
      <FieldDescription v-if="description">{{ description }}</FieldDescription>
      <FieldError :errors="errorMessage ? [errorMessage] : []" />
    </FieldContent>
    <Switch
      :id="id"
      :model-value="value"
      :disabled="disabled"
      :aria-invalid="invalid || undefined"
      @update:model-value="(v: boolean) => handleChange(v)"
    />
  </Field>
</template>
