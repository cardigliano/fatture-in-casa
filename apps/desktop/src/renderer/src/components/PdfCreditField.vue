<!--
SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
import { Field, FieldContent, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Switch } from '@/components/ui/switch'
import { callCore, errorMessage } from '@/lib/core'
import { shallowRef, useId } from 'vue'
import { toast } from 'vue-sonner'

/**
 * "Generato con Fatture in Casa" nel piè di pagina dei PDF (accanto al numero di pagina). Si salva subito, come il
 * logo, e vale anche per i PDF dei documenti già emessi. Le email hanno sempre la loro riga, che non si toglie.
 */
const id = useId()
const enabled = shallowRef<boolean | null>(null)
void callCore('company.pdfCredit').then((v) => (enabled.value = v))

async function toggle(v: boolean) {
  const previous = enabled.value
  enabled.value = v
  try {
    await callCore('company.setPdfCredit', { enabled: v })
    toast.success(v ? 'I PDF riportano «Generato con Fatture in Casa».' : 'Tolto dai PDF.')
  } catch (err) {
    enabled.value = previous
    toast.error(errorMessage(err))
  }
}
</script>

<template>
  <Field v-if="enabled !== null" orientation="horizontal" class="max-w-xl">
    <FieldContent>
      <FieldLabel :for="id">«Generato con Fatture in Casa» nei PDF</FieldLabel>
      <FieldDescription
        >Una riga piccola in fondo a ogni pagina, accanto al numero di pagina.</FieldDescription
      >
    </FieldContent>
    <Switch :id="id" :model-value="enabled" @update:model-value="toggle" />
  </Field>
</template>
