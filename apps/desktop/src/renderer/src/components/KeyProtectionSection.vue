<!--
SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
import { Button } from '@/components/ui/button'
import { Field, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import type { KeyProtectionStatus } from '../../../preload/api'
import { CircleAlertIcon, CircleCheckIcon, KeyRoundIcon } from '@lucide/vue'
import { computed, reactive, shallowRef, useId } from 'vue'
import { toast } from 'vue-sonner'

/**
 * Protezione della chiave dei dati: portachiavi del sistema o password dell'app. Si cambia la
 * password, si passa al portachiavi quando c'è, o si protegge con una password una chiave che non lo è.
 */
const id = useId()
const status = shallowRef<KeyProtectionStatus>()
const load = async () => (status.value = await window.fic.keyProtection.status())
void load()

const MIN = 8
const form = reactive({ current: '', next: '', repeat: '' })
const errors = shallowRef<Record<string, string>>({})
const busy = shallowRef(false)
const open = shallowRef<'password' | 'os' | null>(null)
const linux = window.fic.platform === 'linux'

const BACKENDS: Record<string, string> = {
  gnome_libsecret: 'GNOME Keyring (Secret Service)',
  kwallet: 'KWallet',
  kwallet5: 'KWallet 5',
  kwallet6: 'KWallet 6',
}
const description = computed(() => {
  const s = status.value
  if (!s) return ''
  if (s.mode === 'os')
    return linux && s.backend
      ? `Chiave protetta dal portachiavi del sistema: ${BACKENDS[s.backend] ?? s.backend}.`
      : 'Chiave protetta dal portachiavi del sistema.'
  if (s.mode === 'password') return "Chiave protetta dalla password dell'app, chiesta a ogni avvio."
  return 'Chiave non protetta (solo per i test automatici).'
})

function start(kind: 'password' | 'os') {
  Object.assign(form, { current: '', next: '', repeat: '' })
  errors.value = {}
  open.value = kind
}

async function submit() {
  errors.value = {}
  const needsCurrent = status.value?.mode === 'password'
  if (open.value === 'password') {
    if (form.next.length < MIN) return (errors.value = { next: `Almeno ${MIN} caratteri.` })
    if (form.next !== form.repeat) return (errors.value = { repeat: 'Le due password non coincidono.' })
  }
  busy.value = true
  const r =
    open.value === 'os'
      ? await window.fic.keyProtection.useOs(form.current)
      : await window.fic.keyProtection.setPassword(needsCurrent ? form.current : null, form.next)
  busy.value = false
  if ('error' in r) {
    errors.value = { current: r.error === 'Password sbagliata.' ? 'Password attuale sbagliata.' : r.error }
    return
  }
  toast.success(open.value === 'os' ? 'Ora la chiave è nel portachiavi del sistema.' : 'Password salvata.')
  open.value = null
  await load()
}
</script>

<template>
  <div v-if="status" class="flex flex-col gap-3">
    <p
      :class="[
        'flex items-center gap-1.5 text-[13px]',
        status.mode === 'none' ? 'text-status-danger' : 'text-status-success',
      ]"
    >
      <CircleAlertIcon v-if="status.mode === 'none'" class="size-4" aria-hidden="true" />
      <CircleCheckIcon v-else class="size-4" aria-hidden="true" />{{ description }}
    </p>
    <p
      v-if="status.mode === 'password' && !status.osAvailable"
      class="max-w-2xl text-[13px] text-muted-foreground"
    >
      Su questo computer non c'è un portachiavi del sistema. Se installi GNOME Keyring o KWallet, potrai
      passare a quello e non scrivere più la password.
    </p>

    <div v-if="!open" class="flex flex-wrap gap-2">
      <Button v-if="status.mode === 'password'" variant="outline" size="sm" @click="start('password')">
        <KeyRoundIcon data-icon="inline-start" />Cambia password
      </Button>
      <Button
        v-if="status.mode === 'password' && status.osAvailable"
        variant="outline"
        size="sm"
        @click="start('os')"
      >
        Usa il portachiavi del sistema
      </Button>
      <Button
        v-if="status.mode === 'none' || (status.mode === 'os' && linux)"
        variant="ghost"
        size="sm"
        @click="start('password')"
      >
        Proteggi con una password
      </Button>
    </div>

    <form v-else class="flex max-w-md flex-col gap-3" @submit.prevent="submit">
      <Field
        v-if="status.mode === 'password'"
        :data-invalid="Boolean(errors.current) || undefined"
        class="gap-1.5"
      >
        <FieldLabel :for="`${id}-cur`">Password attuale</FieldLabel>
        <Input :id="`${id}-cur`" v-model="form.current" type="password" autocomplete="current-password" />
        <FieldError :errors="errors.current ? [errors.current] : []" />
      </Field>
      <template v-if="open === 'password'">
        <Field :data-invalid="Boolean(errors.next) || undefined" class="gap-1.5">
          <FieldLabel :for="`${id}-new`">Nuova password</FieldLabel>
          <Input :id="`${id}-new`" v-model="form.next" type="password" autocomplete="new-password" />
          <FieldError :errors="errors.next ? [errors.next] : []" />
        </Field>
        <Field :data-invalid="Boolean(errors.repeat) || undefined" class="gap-1.5">
          <FieldLabel :for="`${id}-rep`">Ripeti la nuova password</FieldLabel>
          <Input :id="`${id}-rep`" v-model="form.repeat" type="password" autocomplete="new-password" />
          <FieldError :errors="errors.repeat ? [errors.repeat] : []" />
        </Field>
      </template>
      <div class="flex gap-2">
        <Button type="submit" size="sm" :disabled="busy">Salva</Button>
        <Button type="button" variant="ghost" size="sm" @click="open = null">Annulla</Button>
      </div>
    </form>
  </div>
</template>
