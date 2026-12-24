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
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { Skeleton } from '@/components/ui/skeleton'
import { callCore, errorMessage } from '@/lib/core'
import type { XmlPreview } from '@fic/shared'
import { CircleAlertIcon, CircleCheckIcon, FileCodeIcon } from '@lucide/vue'
import { shallowRef } from 'vue'

/** Anteprima XML (SPECS §10): genera e valida l'XML senza salvare nulla. */
const props = defineProps<{ documentId: number; draft: boolean }>()

const preview = shallowRef<XmlPreview | null>(null)
const error = shallowRef<string | null>(null)

async function load(open: boolean) {
  if (!open) return
  preview.value = null
  error.value = null
  try {
    preview.value = await callCore('documents.xmlPreview', { id: props.documentId })
  } catch (err) {
    error.value = errorMessage(err)
  }
}
</script>

<template>
  <Dialog @update:open="load">
    <DialogTrigger as-child>
      <Button variant="ghost" size="sm"><FileCodeIcon data-icon="inline-start" />Anteprima XML</Button>
    </DialogTrigger>
    <DialogContent class="flex max-h-[85vh] flex-col gap-4 sm:max-w-3xl">
      <DialogHeader>
        <DialogTitle>Anteprima XML</DialogTitle>
        <DialogDescription>
          La fattura elettronica come verrebbe generata adesso, controllata con lo schema FatturaPA.
          <template v-if="draft"> Il numero è quello che riceverà all'emissione.</template>
        </DialogDescription>
      </DialogHeader>

      <Alert v-if="error" variant="destructive">
        <CircleAlertIcon />
        <AlertTitle>Non riesco a generare l'XML</AlertTitle>
        <AlertDescription>{{ error }}</AlertDescription>
      </Alert>
      <template v-else-if="!preview">
        <Skeleton class="h-14 w-full" />
        <Skeleton class="h-72 w-full" />
      </template>
      <template v-else>
        <Alert v-if="preview.valid">
          <CircleCheckIcon class="text-status-success" />
          <AlertTitle>L'XML rispetta lo schema</AlertTitle>
          <AlertDescription
            >Il formato è corretto. Lo SdI controlla anche altro, per esempio che la partita IVA del cliente
            esista.</AlertDescription
          >
        </Alert>
        <Alert v-else variant="destructive">
          <CircleAlertIcon />
          <AlertTitle>{{
            preview.errors.length === 1
              ? 'Un errore da correggere'
              : `${preview.errors.length} errori da correggere`
          }}</AlertTitle>
          <AlertDescription>
            <ul class="list-disc pl-5">
              <li v-for="(e, i) in preview.errors" :key="i">{{ e.message }}</li>
            </ul>
          </AlertDescription>
        </Alert>
        <pre
          class="selectable min-h-0 flex-1 overflow-auto rounded-md border bg-muted/40 p-3 font-mono text-xs leading-relaxed"
          :aria-label="`Contenuto di ${preview.fileName}`"
          tabindex="0"
          >{{ preview.xml }}</pre>
      </template>
    </DialogContent>
  </Dialog>
</template>
