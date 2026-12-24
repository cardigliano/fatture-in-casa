<!--
SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Spinner } from '@/components/ui/spinner'
import { errorMessage } from '@/lib/core'
import { shallowRef, watch } from 'vue'

/** Un testo legale lungo (licenza, avvisi di terze parti) in un blocco scorrevole, caricato alla prima apertura. */
const props = defineProps<{ title: string; description: string; load: () => Promise<string> }>()
const open = defineModel<boolean>('open', { default: false })

const text = shallowRef<string | null>(null)
const error = shallowRef<string | null>(null)

watch(open, async (isOpen) => {
  if (!isOpen || text.value !== null) return
  error.value = null
  try {
    text.value = await props.load()
  } catch (err) {
    error.value = errorMessage(err)
  }
})
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent class="flex max-h-[85vh] flex-col gap-3 sm:max-w-3xl">
      <DialogHeader>
        <DialogTitle>{{ title }}</DialogTitle>
        <DialogDescription>{{ description }}</DialogDescription>
      </DialogHeader>
      <p v-if="error" class="text-sm text-destructive">{{ error }}</p>
      <div v-else-if="text === null" class="flex justify-center py-10"><Spinner /></div>
      <pre
        v-else
        class="selectable min-h-0 flex-1 overflow-auto rounded-md border bg-muted/40 p-4 font-mono text-xs leading-relaxed whitespace-pre-wrap"
        tabindex="0"
        >{{ text }}</pre>
    </DialogContent>
  </Dialog>
</template>
