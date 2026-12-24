<!--
SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
import { Input } from '@/components/ui/input'
import { parseItalianNumber } from '@fic/shared'
import { shallowRef, watch } from 'vue'

/**
 * Numero scritto all'italiana ("1.234,50") con valore canonico ("1234.5").
 * Un testo non valido passa così com'è: il calcolatore lo segnala come errore del campo.
 */
const model = defineModel<string>({ required: true })
defineProps<{ invalid?: boolean; placeholder?: string; ariaLabel?: string; id?: string; align?: 'right' }>()

const toText = (v: string) => v.replace('.', ',')
const text = shallowRef(toText(model.value))
let focused = false

watch(model, (v) => {
  if (!focused) text.value = toText(v)
})

function onInput(v: string | number) {
  text.value = String(v)
  model.value = parseItalianNumber(text.value) ?? text.value.trim()
}
function onBlur() {
  focused = false
  text.value = toText(model.value)
}
</script>

<template>
  <Input
    :id="id"
    :model-value="text"
    inputmode="decimal"
    autocomplete="off"
    :placeholder="placeholder"
    :aria-label="ariaLabel"
    :aria-invalid="invalid || undefined"
    :class="['tabular', align === 'right' ? 'text-right' : '']"
    @update:model-value="onInput"
    @focus="focused = true"
    @blur="onBlur"
  />
</template>
