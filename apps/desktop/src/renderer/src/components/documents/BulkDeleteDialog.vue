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
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Spinner } from '@/components/ui/spinner'
import { callCore, errorMessage } from '@/lib/core'
import type { Output } from '@fic/shared'
import { CircleAlertIcon, CircleCheckIcon, Trash2Icon } from '@lucide/vue'
import { shallowRef, watch } from 'vue'
import { toast } from 'vue-sonner'

/**
 * "Elimina" su più acquisti (azione di gruppo dell'elenco). Se si eliminano tutti, si chiude con un avviso;
 * se qualcuno si salta (per esempio un acquisto con l'autofattura emessa), mostra l'esito con il motivo.
 */
const props = defineProps<{ open: boolean; count: number; ids: () => Promise<number[]> }>()
const emit = defineEmits<{ 'update:open': [boolean]; done: [] }>()

type Result = Output<'documents.deleteBulk'>
const busy = shallowRef(false)
const error = shallowRef<string | null>(null)
const result = shallowRef<Result | null>(null)

const plural = (n: number) => (n === 1 ? '1 acquisto' : `${n} acquisti`)

watch(
  () => props.open,
  (o) => {
    if (!o) return
    error.value = null
    result.value = null
  },
)

async function submit() {
  busy.value = true
  error.value = null
  try {
    const ids = await props.ids()
    const r = await callCore('documents.deleteBulk', { ids })
    if (!r.skipped.length) {
      toast.success(
        r.deleted.length === 1 ? 'Acquisto eliminato.' : `${r.deleted.length} acquisti eliminati.`,
      )
      emit('update:open', false)
      emit('done')
    } else result.value = r
  } catch (err) {
    error.value = errorMessage(err)
  } finally {
    busy.value = false
  }
}

function close() {
  const deleted = (result.value?.deleted.length ?? 0) > 0
  emit('update:open', false)
  if (deleted) emit('done')
}
</script>

<template>
  <Dialog :open="open" @update:open="(v) => (v ? emit('update:open', true) : close())">
    <DialogContent class="sm:max-w-lg">
      <DialogHeader>
        <DialogTitle>
          {{ count === 1 ? "Eliminare l'acquisto?" : `Eliminare ${count} acquisti?` }}
        </DialogTitle>
        <DialogDescription v-if="!result">
          Spariscono dai registri dell'app; quelli importati si possono importare di nuovo dal file. Le
          anagrafiche restano. Gli acquisti con un'autofattura emessa si saltano.
        </DialogDescription>
      </DialogHeader>

      <template v-if="!result">
        <Alert v-if="error" variant="destructive">
          <CircleAlertIcon />
          <AlertTitle>Acquisti non eliminati</AlertTitle>
          <AlertDescription>{{ error }}</AlertDescription>
        </Alert>
        <DialogFooter>
          <Button type="button" variant="outline" @click="emit('update:open', false)">Annulla</Button>
          <Button type="button" variant="destructive" :disabled="busy" @click="submit">
            <Spinner v-if="busy" data-icon="inline-start" />
            <Trash2Icon v-else data-icon="inline-start" />Elimina
          </Button>
        </DialogFooter>
      </template>

      <template v-else>
        <p v-if="result.deleted.length" class="flex items-center gap-1.5 text-sm">
          <CircleCheckIcon class="size-4 text-status-success" aria-hidden="true" />
          {{
            result.deleted.length === 1
              ? '1 acquisto eliminato'
              : `${result.deleted.length} acquisti eliminati`
          }}
        </p>
        <Alert>
          <CircleAlertIcon class="text-status-warning" />
          <AlertTitle
            >{{ plural(result.skipped.length) }} non
            {{ result.skipped.length === 1 ? 'eliminato' : 'eliminati' }}</AlertTitle
          >
          <AlertDescription>
            <ul class="flex max-h-48 flex-col gap-0.5 overflow-y-auto">
              <li v-for="s in result.skipped" :key="s.id">{{ s.subject }}: {{ s.reason }}</li>
            </ul>
          </AlertDescription>
        </Alert>
        <DialogFooter>
          <Button type="button" @click="close">Chiudi</Button>
        </DialogFooter>
      </template>
    </DialogContent>
  </Dialog>
</template>
