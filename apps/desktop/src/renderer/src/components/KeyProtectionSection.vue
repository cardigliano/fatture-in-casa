<!--
SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
import { Button } from '@/components/ui/button'
import { Field, FieldContent, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import type { KeyProtectionStatus } from '../../../preload/api'
import { CircleAlertIcon, CircleCheckIcon, KeyRoundIcon, LockIcon } from '@lucide/vue'
import { computed, reactive, shallowRef, useId } from 'vue'
import { toast } from 'vue-sonner'

/**
 * Protezione dei dati: portachiavi del sistema o blocco dell'app con una password. Con il blocco attivo si
 * scelgono l'inattività e Touch ID (macOS), si cambia la password e, se c'è un portachiavi, si torna a quello.
 */
const id = useId()
const status = shallowRef<KeyProtectionStatus>()
const load = async () => (status.value = await window.fic.keyProtection.status())
void load()

const MIN = 8
const form = reactive({ current: '', next: '', repeat: '' })
const errors = shallowRef<Record<string, string>>({})
const busy = shallowRef(false)
const open = shallowRef<'password' | 'os' | 'touchId' | null>(null)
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

const AUTO_LOCK = [
  { value: '1', label: 'Dopo 1 minuto' },
  ...['5', '10', '15', '30'].map((value) => ({ value, label: `Dopo ${value} minuti` })),
  { value: '60', label: 'Dopo un’ora' },
  { value: 'never', label: 'Mai' },
]
async function setAutoLock(value: string) {
  const r = await window.fic.keyProtection.setAutoLock(value === 'never' ? null : Number(value))
  if ('error' in r) toast.error(r.error)
  await load()
}
/** Per attivare Touch ID serve la password; per spegnerlo no. */
async function toggleTouchId(enabled: boolean) {
  if (enabled) return start('touchId')
  const r = await window.fic.keyProtection.setTouchId(false, '')
  if ('error' in r) toast.error(r.error)
  else toast.success('Touch ID spento.')
  await load()
}
const lockNow = () => window.fic.keyProtection.lockNow()

function start(kind: 'password' | 'os' | 'touchId') {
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
      : open.value === 'touchId'
        ? await window.fic.keyProtection.setTouchId(true, form.current)
        : await window.fic.keyProtection.setPassword(needsCurrent ? form.current : null, form.next)
  busy.value = false
  if ('error' in r) {
    const message = r.error === 'Password sbagliata.' ? 'Password attuale sbagliata.' : r.error
    errors.value = needsCurrent ? { current: message } : { next: message }
    return
  }
  toast.success(
    open.value === 'os'
      ? 'Blocco disattivato: la chiave è nel portachiavi del sistema.'
      : open.value === 'touchId'
        ? 'Touch ID attivo.'
        : needsCurrent
          ? 'Password salvata.'
          : 'Blocco attivo.',
  )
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

    <p v-if="status.mode !== 'password'" class="max-w-2xl text-[13px] text-muted-foreground">
      Se altri usano questo computer, puoi bloccare l'app con una password, chiesta all'avvio e dopo un
      periodo di inattività{{ status.touchId.available ? '. Poi puoi usare anche Touch ID' : '' }}.
    </p>

    <div v-if="status.mode === 'password' && !open" class="flex max-w-md flex-col gap-4 py-1">
      <Field class="gap-1.5">
        <FieldLabel :for="`${id}-auto`">Blocca quando non usi il computer</FieldLabel>
        <Select
          :model-value="status.autoLockMinutes === null ? 'never' : String(status.autoLockMinutes)"
          @update:model-value="(v) => setAutoLock(String(v))"
        >
          <SelectTrigger :id="`${id}-auto`" class="w-full"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectItem v-for="o in AUTO_LOCK" :key="o.value" :value="o.value">{{ o.label }}</SelectItem>
            </SelectGroup>
          </SelectContent>
        </Select>
        <FieldDescription>
          Con l'app bloccata PEC e backup continuano. Dopo un riavvio, invece, ripartono solo quando la
          sblocchi.
        </FieldDescription>
      </Field>
      <Field v-if="status.touchId.available || status.touchId.enabled" orientation="horizontal">
        <FieldContent>
          <FieldLabel :for="`${id}-touch`">Sblocca con Touch ID</FieldLabel>
          <FieldDescription>
            La password resta valida. Una copia della chiave si conserva nel Portachiavi di macOS.
          </FieldDescription>
        </FieldContent>
        <Switch
          :id="`${id}-touch`"
          :model-value="status.touchId.enabled"
          @update:model-value="(v: boolean) => toggleTouchId(v)"
        />
      </Field>
    </div>

    <div v-if="!open" class="flex flex-wrap gap-2">
      <Button v-if="status.mode === 'password'" variant="outline" size="sm" @click="lockNow">
        <LockIcon data-icon="inline-start" />Blocca ora
      </Button>
      <Button v-if="status.mode === 'password'" variant="outline" size="sm" @click="start('password')">
        <KeyRoundIcon data-icon="inline-start" />Cambia password
      </Button>
      <Button
        v-if="status.mode === 'password' && status.osAvailable"
        variant="ghost"
        size="sm"
        @click="start('os')"
      >
        Disattiva il blocco
      </Button>
      <Button v-if="status.mode !== 'password'" variant="outline" size="sm" @click="start('password')">
        <LockIcon data-icon="inline-start" />Blocca con una password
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
          <FieldError v-if="errors.repeat" :errors="[errors.repeat]" />
          <FieldDescription v-else>
            Se la dimentichi, i dati si recuperano solo da un
            <RouterLink to="/impostazioni/backup" class="text-primary hover:underline">backup</RouterLink>
            con la chiave di recupero.
          </FieldDescription>
        </Field>
      </template>
      <div class="flex gap-2">
        <Button type="submit" size="sm" :disabled="busy">{{
          open === 'os' ? 'Disattiva' : open === 'touchId' ? 'Attiva Touch ID' : 'Salva'
        }}</Button>
        <Button type="button" variant="ghost" size="sm" @click="open = null">Annulla</Button>
      </div>
    </form>
  </div>
</template>
