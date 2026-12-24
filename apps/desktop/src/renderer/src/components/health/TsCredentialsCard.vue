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
import type { TsSettings } from '@fic/shared'
import { CircleCheckIcon } from '@lucide/vue'
import { reactive, shallowRef, useId } from 'vue'
import { toast } from 'vue-sonner'

/**
 * Credenziali del Sistema TS (SPECS §4): nome utente, password e pincode, nel database cifrato. Password e
 * pincode non si rileggono: un campo vuoto lascia quello salvato. Si salva a parte rispetto ai Dati azienda.
 */
const settings = shallowRef<TsSettings>()
const form = reactive({ username: '', password: '', pincode: '' })
const errors = shallowRef<Record<string, string>>({})
const saving = shallowRef(false)
const ids = { user: useId(), pass: useId(), pin: useId() }

async function load() {
  settings.value = await callCore('ts.settings')
  form.username = settings.value.username
}
void load()

async function save() {
  saving.value = true
  errors.value = {}
  try {
    settings.value = await callCore('ts.saveCredentials', {
      username: form.username,
      password: form.password || null,
      pincode: form.pincode || null,
    })
    Object.assign(form, { username: settings.value.username, password: '', pincode: '' })
    toast.success('Credenziali del Sistema TS salvate.')
  } catch (err) {
    if (err instanceof CoreError && err.issues.length)
      errors.value = Object.fromEntries(err.issues.map((i) => [i.path, i.message]))
    else toast.error(errorMessage(err))
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <div v-if="settings" class="flex flex-col gap-4">
    <p
      v-if="settings.username && settings.hasPassword && settings.hasPincode"
      class="flex items-center gap-1.5 text-[13px] text-status-success"
    >
      <CircleCheckIcon class="size-4" aria-hidden="true" />Credenziali inserite: le fatture sanitarie si
      trasmettono dalla loro scheda.
    </p>
    <Field :data-invalid="Boolean(errors.username) || undefined" class="max-w-xs gap-1.5">
      <FieldLabel :for="ids.user">Nome utente</FieldLabel>
      <Input
        :id="ids.user"
        v-model="form.username"
        maxlength="16"
        autocomplete="off"
        spellcheck="false"
        class="uppercase"
        :aria-invalid="Boolean(errors.username) || undefined"
      />
      <FieldDescription v-if="!errors.username">Di solito il tuo codice fiscale.</FieldDescription>
      <FieldError :errors="errors.username ? [errors.username] : []" />
    </Field>
    <div class="grid max-w-xl grid-cols-1 gap-4 sm:grid-cols-2">
      <Field :data-invalid="Boolean(errors.password) || undefined" class="gap-1.5">
        <FieldLabel :for="ids.pass">Password</FieldLabel>
        <Input
          :id="ids.pass"
          v-model="form.password"
          type="password"
          autocomplete="new-password"
          :placeholder="settings.hasPassword ? 'Salvata' : ''"
          :aria-invalid="Boolean(errors.password) || undefined"
        />
        <FieldError :errors="errors.password ? [errors.password] : []" />
      </Field>
      <Field :data-invalid="Boolean(errors.pincode) || undefined" class="gap-1.5">
        <FieldLabel :for="ids.pin">Pincode</FieldLabel>
        <Input
          :id="ids.pin"
          v-model="form.pincode"
          type="password"
          inputmode="numeric"
          autocomplete="off"
          :placeholder="settings.hasPincode ? 'Salvato' : ''"
          :aria-invalid="Boolean(errors.pincode) || undefined"
        />
        <FieldError :errors="errors.pincode ? [errors.pincode] : []" />
      </Field>
    </div>
    <p class="text-[13px] text-muted-foreground">
      Le trovi nel portale del Sistema TS, alla voce "Gestione credenziali". Restano nel database cifrato e
      non si rileggono: lascia vuoti password e pincode per tenere quelli salvati.
    </p>
    <Button type="button" variant="outline" class="self-start" :disabled="saving" @click="save">
      <Spinner v-if="saving" data-icon="inline-start" />Salva le credenziali
    </Button>
  </div>
</template>
