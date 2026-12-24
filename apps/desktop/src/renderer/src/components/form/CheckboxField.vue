<!--
SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
import { Checkbox } from '@/components/ui/checkbox'
import { Field, FieldLabel } from '@/components/ui/field'
import { useField } from 'vee-validate'
import { useId } from 'vue'

const props = defineProps<{ name: string; label: string }>()

const id = useId()
const { value, handleChange } = useField<boolean>(() => props.name)
</script>

<template>
  <Field orientation="horizontal" class="w-auto gap-2">
    <Checkbox :id="id" :model-value="value" @update:model-value="(v) => handleChange(v === true)" />
    <FieldLabel :for="id" class="font-normal">{{ label }}</FieldLabel>
  </Field>
</template>
