<!--
SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
import { Button } from '@/components/ui/button'
import { callCore, errorMessage } from '@/lib/core'
import { prepareLogo } from '@/lib/logo-image'
import { ImageIcon, Trash2Icon, UploadIcon } from '@lucide/vue'
import { shallowRef, useTemplateRef } from 'vue'
import { toast } from 'vue-sonner'

/**
 * Logo dell'azienda per i PDF e le email. Si salva subito, a parte rispetto al resto del modulo. Le immagini
 * grandi si riducono da sole (lib/logo-image.ts) invece di essere rifiutate.
 */

const logo = shallowRef<string | null>(null)
const busy = shallowRef(false)
const input = useTemplateRef<HTMLInputElement>('input')

void callCore('company.logo').then((v) => (logo.value = v))

async function save(dataUrl: string | null, reduced: string | null = null) {
  busy.value = true
  try {
    await callCore('company.setLogo', { dataUrl })
    logo.value = dataUrl
    toast.success(!dataUrl ? 'Logo tolto.' : reduced ? `Logo salvato: ${reduced}.` : 'Logo salvato.')
  } catch (err) {
    toast.error(errorMessage(err))
  } finally {
    busy.value = false
  }
}

async function onPick(e: Event) {
  const el = e.target as HTMLInputElement
  const file = el.files?.[0]
  el.value = ''
  if (!file) return
  busy.value = true
  let prepared
  try {
    prepared = await prepareLogo(file)
  } catch (err) {
    busy.value = false
    return void toast.error(errorMessage(err))
  }
  await save(prepared.dataUrl, prepared.reduced)
}
</script>

<template>
  <div class="flex items-center gap-4">
    <div
      class="flex h-16 w-40 shrink-0 items-center justify-center rounded-md border bg-muted/40 p-2"
      :aria-label="logo ? 'Logo attuale' : 'Nessun logo'"
      role="img"
    >
      <img v-if="logo" :src="logo" alt="" class="max-h-full max-w-full object-contain" />
      <ImageIcon v-else class="size-5 text-muted-foreground" aria-hidden="true" />
    </div>
    <div class="flex flex-wrap gap-2">
      <input
        ref="input"
        type="file"
        accept="image/png,image/jpeg,image/svg+xml"
        class="sr-only"
        tabindex="-1"
        aria-hidden="true"
        @change="onPick"
      />
      <Button variant="outline" size="sm" :disabled="busy" @click="input?.click()">
        <UploadIcon data-icon="inline-start" />{{ logo ? 'Sostituisci' : "Scegli un'immagine" }}
      </Button>
      <Button v-if="logo" variant="ghost" size="sm" :disabled="busy" @click="save(null)">
        <Trash2Icon data-icon="inline-start" />Togli
      </Button>
    </div>
  </div>
</template>
