<!--
SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
import AppLogo from '@/components/AppLogo.vue'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import type { FicUnlockApi, UnlockInfo } from '../../../preload/api'
import { FingerprintIcon } from '@lucide/vue'
import { computed, shallowRef } from 'vue'

/**
 * Password dell'app: sceglierla, quando il sistema non ha un portachiavi che protegga la chiave
 * dei dati, o inserirla a ogni avvio e quando l'app si blocca. Su macOS anche con Touch ID, se attivo.
 */
declare global {
  interface Window {
    ficUnlock: FicUnlockApi
  }
}
const MIN = 8

const info = shallowRef<UnlockInfo>()
void window.ficUnlock.info().then((i) => {
  info.value = i
  if (i.touchIdNow) void useTouchId()
})
const password = shallowRef('')
const repeat = shallowRef('')
const error = shallowRef<string | null>(null)
const repeatError = shallowRef<string | null>(null)
const busy = shallowRef(false)
const creating = computed(() => info.value?.need === 'create')
const touchBusy = shallowRef(false)
const touchError = shallowRef<string | null>(null)

async function useTouchId() {
  touchError.value = null
  touchBusy.value = true
  const r = await window.ficUnlock.touchId()
  touchBusy.value = false
  if ('error' in r) touchError.value = r.error
}

async function submit() {
  error.value = null
  repeatError.value = null
  if (creating.value) {
    if (password.value.length < MIN) return (error.value = `Almeno ${MIN} caratteri; meglio una frase.`)
    if (password.value !== repeat.value) return (repeatError.value = 'Le due password non coincidono.')
  }
  busy.value = true
  const r = await window.ficUnlock.submit(password.value)
  busy.value = false
  if ('error' in r) {
    error.value = r.error
    password.value = ''
  }
}
</script>

<template>
  <main v-if="info" class="flex min-h-screen flex-col gap-6 px-8 py-8">
    <div class="flex items-center gap-2 font-semibold text-primary">
      <AppLogo class="size-7" />
      <span class="text-[15px]">Fatture in Casa</span>
    </div>
    <header class="flex flex-col gap-2">
      <h1 class="text-2xl font-semibold tracking-tight">
        {{
          creating
            ? 'Scegli la password dell’app'
            : info.locked
              ? 'Fatture in Casa è bloccata'
              : 'Inserisci la password'
        }}
      </h1>
      <p v-if="creating" class="text-[13px] text-muted-foreground">
        I dati sono cifrati. Di solito la chiave si conserva nel portachiavi del sistema, ma su questo
        computer non c'è (GNOME Keyring o KWallet). Scegli una password: la chiederemo a ogni avvio.
      </p>
      <p v-else class="text-[13px] text-muted-foreground">
        {{
          info.locked
            ? 'Il lavoro in corso è rimasto com’era: lo ritrovi dopo lo sblocco.'
            : 'I dati di Fatture in Casa sono protetti da una password.'
        }}
      </p>
    </header>

    <form class="flex flex-col gap-4" @submit.prevent="submit">
      <Field :data-invalid="Boolean(error) || undefined" class="gap-1.5">
        <FieldLabel for="pw">Password</FieldLabel>
        <Input
          id="pw"
          v-model="password"
          type="password"
          :autocomplete="creating ? 'new-password' : 'current-password'"
          autofocus
        />
        <FieldError v-if="error" :errors="[error]" />
      </Field>
      <Field v-if="creating" :data-invalid="Boolean(repeatError) || undefined" class="gap-1.5">
        <FieldLabel for="pw2">Ripeti la password</FieldLabel>
        <Input id="pw2" v-model="repeat" type="password" autocomplete="new-password" />
        <FieldError v-if="repeatError" :errors="[repeatError]" />
        <FieldDescription v-else>
          Se la dimentichi, i dati si recuperano solo da un backup con la chiave di recupero.
        </FieldDescription>
      </Field>
      <div class="flex flex-wrap gap-2">
        <Button type="submit" :disabled="busy || !password">
          <Spinner v-if="busy" data-icon="inline-start" />{{
            creating ? 'Proteggi e continua' : info.locked ? 'Sblocca' : 'Apri'
          }}
        </Button>
        <Button v-if="info.touchId" type="button" variant="outline" :disabled="touchBusy" @click="useTouchId">
          <FingerprintIcon data-icon="inline-start" />Usa Touch ID
        </Button>
      </div>
      <p v-if="touchError" role="status" class="text-[13px] text-muted-foreground">{{ touchError }}</p>
    </form>

    <p v-if="creating" class="mt-auto text-[13px] text-muted-foreground">
      Se in futuro installi un portachiavi, da Impostazioni › Sistema puoi passare a quello e non scrivere più
      la password.
    </p>
  </main>
</template>
