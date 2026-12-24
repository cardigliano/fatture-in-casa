<!--
SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty'
import { Spinner } from '@/components/ui/spinner'
import { callCore, errorMessage } from '@/lib/core'
import type { XmlFileCheck } from '@fic/shared'
import { CircleAlertIcon, CircleCheckIcon, FileCodeIcon, FolderOpenIcon } from '@lucide/vue'
import { shallowRef, useTemplateRef } from 'vue'

/**
 * Strumento Anteprima XML (SPECS §10): controlla con lo schema FatturaPA un file qualsiasi, anche prodotto da un
 * altro programma. Non salva nulla. Le proprie bozze si controllano dal dettaglio del documento.
 */
const MAX_BYTES = 5 * 1024 * 1024

const input = useTemplateRef<HTMLInputElement>('input')
const fileName = shallowRef<string | null>(null)
const result = shallowRef<XmlFileCheck | null>(null)
const error = shallowRef<string | null>(null)
const checking = shallowRef(false)
const dragging = shallowRef(false)

function toBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}

async function check(file: File) {
  fileName.value = file.name
  result.value = null
  error.value = null
  if (file.size > MAX_BYTES) {
    error.value = 'Il file supera 5 MB: non è una fattura elettronica ordinaria.'
    return
  }
  checking.value = true
  try {
    result.value = await callCore('einvoice.checkFile', { base64: toBase64(await file.arrayBuffer()) })
  } catch (err) {
    error.value = errorMessage(err)
  } finally {
    checking.value = false
  }
}

function onPick(e: Event) {
  const el = e.target as HTMLInputElement
  const file = el.files?.[0]
  el.value = ''
  if (file) void check(file)
}

function onDrop(e: DragEvent) {
  dragging.value = false
  const file = e.dataTransfer?.files[0]
  if (file) void check(file)
}
</script>

<template>
  <div
    class="mx-auto flex max-w-6xl flex-col gap-5 px-8 py-7"
    @dragover.prevent="dragging = true"
    @dragleave.self="dragging = false"
    @drop.prevent="onDrop"
  >
    <header class="flex flex-wrap items-end gap-3">
      <div class="flex min-w-0 flex-1 flex-col gap-1">
        <h1 class="text-2xl font-semibold tracking-tight">Anteprima XML</h1>
        <p class="text-muted-foreground">
          Controlla una fattura elettronica con lo schema FatturaPA, anche se l'ha prodotta un altro
          programma. Non salva nulla.
        </p>
      </div>
      <Button v-if="fileName" variant="outline" size="sm" :disabled="checking" @click="input?.click()">
        <FolderOpenIcon data-icon="inline-start" />Controlla un altro file
      </Button>
    </header>

    <input
      ref="input"
      type="file"
      accept=".xml,application/xml,text/xml"
      class="sr-only"
      tabindex="-1"
      aria-hidden="true"
      @change="onPick"
    />

    <Empty
      v-if="!fileName"
      :class="['gap-3 border border-dashed p-10 md:p-10', dragging ? 'border-primary bg-accent' : '']"
    >
      <EmptyHeader>
        <EmptyMedia variant="icon"><FileCodeIcon /></EmptyMedia>
        <EmptyTitle>Scegli o trascina qui un file XML</EmptyTitle>
        <EmptyDescription>
          Per controllare una tua fattura prima di emetterla, apri la bozza e usa Anteprima XML.
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button size="sm" @click="input?.click()">
          <FolderOpenIcon data-icon="inline-start" />Scegli un file XML
        </Button>
      </EmptyContent>
    </Empty>

    <template v-else>
      <p class="text-[13px] text-muted-foreground" aria-live="polite">
        <span class="font-medium text-foreground selectable">{{ fileName }}</span>
        <template v-if="result?.format"> · formato {{ result.format }}</template>
      </p>

      <div v-if="checking" class="flex items-center gap-2 text-[13px] text-muted-foreground" role="status">
        <Spinner />Controllo in corso…
      </div>
      <Alert v-else-if="error" variant="destructive">
        <CircleAlertIcon />
        <AlertTitle>Non riesco a controllare il file</AlertTitle>
        <AlertDescription>{{ error }}</AlertDescription>
      </Alert>
      <template v-else-if="result">
        <Alert v-if="result.valid">
          <CircleCheckIcon class="text-status-success" />
          <AlertTitle>Il file rispetta lo schema FatturaPA</AlertTitle>
          <AlertDescription
            >Il formato è corretto. Lo SdI controlla anche altro, per esempio che le partite IVA
            esistano.</AlertDescription
          >
        </Alert>
        <Alert v-else variant="destructive">
          <CircleAlertIcon />
          <AlertTitle>{{
            result.errors.length === 1 ? 'Un problema' : `${result.errors.length} problemi`
          }}</AlertTitle>
          <AlertDescription>
            <ul class="list-disc pl-5">
              <li v-for="(e, i) in result.errors" :key="i">{{ e.message }}</li>
            </ul>
          </AlertDescription>
        </Alert>
        <pre
          v-if="result.xml"
          class="selectable max-h-[60vh] overflow-auto rounded-md border bg-muted/40 p-3 font-mono text-xs leading-relaxed"
          :aria-label="`Contenuto di ${fileName}`"
          tabindex="0"
          >{{ result.xml }}</pre>
      </template>
    </template>
  </div>
</template>
