<!--
SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { callCore, CoreError, errorMessage } from '@/lib/core'
import type { PosSettings } from '@fic/shared'
import { CircleCheckIcon } from '@lucide/vue'
import { reactive, shallowRef, useId } from 'vue'
import { toast } from 'vue-sonner'

/** POS sulla rete locale con il Protocollo 17 (SPECS §19): indirizzo e porta, senza account. */
const props = defineProps<{ settings: PosSettings }>()
const emit = defineEmits<{ change: [settings: PosSettings] }>()

const id = useId()
const form = reactive({ host: '', port: '', terminalId: '', ...props.settings.terminal })
const errors = shallowRef<Record<string, string>>({})
const failure = shallowRef('')
const busy = shallowRef<'save' | 'remove' | null>(null)

async function run(kind: 'save' | 'remove', action: () => Promise<PosSettings>, done: string) {
  busy.value = kind
  errors.value = {}
  failure.value = ''
  try {
    emit('change', await action())
    toast.success(done)
  } catch (err) {
    if (err instanceof CoreError && err.issues.length)
      errors.value = Object.fromEntries(err.issues.map((i) => [i.path, i.message]))
    else failure.value = errorMessage(err)
  } finally {
    busy.value = null
  }
}
const save = () => run('save', () => callCore('pos.saveTerminal', { ...form }), 'POS collegato.')
const remove = () => run('remove', () => callCore('pos.remove'), 'POS scollegato.')

const FIELDS = [
  { key: 'host', label: 'Indirizzo IP del POS', placeholder: '192.168.1.50', hint: '' },
  { key: 'port', label: 'Porta del POS', placeholder: '8000', hint: '' },
  {
    key: 'terminalId',
    label: 'Codice terminale (facoltativo)',
    placeholder: '',
    hint: 'Il TML sullo scontrino: serve solo se il POS lo controlla.',
  },
] as const
</script>

<template>
  <div class="flex flex-col gap-5">
    <div class="grid max-w-xl grid-cols-1 gap-4 sm:grid-cols-2">
      <Field
        v-for="f in FIELDS"
        :key="f.key"
        :data-invalid="Boolean(errors[f.key]) || undefined"
        class="gap-1.5"
      >
        <FieldLabel :for="`${id}-${f.key}`">{{ f.label }}</FieldLabel>
        <Input
          :id="`${id}-${f.key}`"
          v-model="form[f.key]"
          autocomplete="off"
          spellcheck="false"
          :placeholder="f.placeholder"
          :aria-invalid="Boolean(errors[f.key]) || undefined"
          @keydown.enter.prevent="save"
        />
        <FieldDescription v-if="f.hint && !errors[f.key]">{{ f.hint }}</FieldDescription>
        <FieldError :errors="errors[f.key] ? [errors[f.key]!] : []" />
      </Field>
    </div>
    <p class="max-w-xl text-[13px] text-muted-foreground">
      Sul POS attiva lo scambio importo con il <strong>Protocollo 17</strong>, imposta un indirizzo IP statico
      e la porta. Per aiuto chiama l'assistenza del POS. Computer e POS devono essere sulla stessa rete: i
      messaggi non sono cifrati, quindi non usare una rete aperta agli ospiti.
    </p>
    <ul class="max-w-xl list-disc space-y-1 pl-5 text-[13px] text-muted-foreground">
      <li><strong>Nexi SmartPOS:</strong> sul POS serve l'app PosConnector, detta anche Scambio Importo.</li>
      <li>
        <strong>Nexi tradizionali:</strong> da banco o cordless, collegati alla rete del negozio. I portatili
        con la sola SIM non si possono collegare.
      </li>
      <li>
        <strong>Axerve e Banca Sella, PAX Android:</strong> dall'app PAX Tools del POS, in Configura ECR.
      </li>
    </ul>
    <p class="max-w-xl text-[13px] text-status-warning">
      Funzione sperimentale, non ancora provata su un POS vero: confronta ogni incasso con lo scontrino.
    </p>
    <div class="flex flex-wrap items-center gap-3">
      <Button type="button" variant="outline" :disabled="busy !== null" @click="save">
        <Spinner v-if="busy === 'save'" data-icon="inline-start" />Collega il POS
      </Button>
      <Button
        v-if="settings.terminal"
        type="button"
        variant="ghost"
        :disabled="busy !== null"
        @click="remove"
      >
        <Spinner v-if="busy === 'remove'" data-icon="inline-start" />Scollega il POS
      </Button>
      <p v-if="settings.terminal" class="flex items-center gap-1.5 text-[13px] text-status-success">
        <CircleCheckIcon class="size-4" aria-hidden="true" />POS pronto<template
          v-if="settings.reader?.virtual"
        >
          (di prova, senza addebiti reali)</template
        >
      </p>
    </div>
    <FieldError v-if="failure" :errors="[failure]" />
  </div>
</template>
