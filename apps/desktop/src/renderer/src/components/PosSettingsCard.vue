<!--
SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
import PosTerminalCard from '@/components/PosTerminalCard.vue'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Spinner } from '@/components/ui/spinner'
import { callCore, CoreError, errorMessage } from '@/lib/core'
import type { PosKind, PosSettings } from '@fic/shared'
import { CircleCheckIcon } from '@lucide/vue'
import { computed, onBeforeUnmount, reactive, shallowRef, useId } from 'vue'
import { toast } from 'vue-sonner'

/**
 * Pagamenti con il POS (SPECS §19): un solo POS per volta, SumUp o sulla rete locale (PosTerminalCard).
 * SumUp: credenziali nel database cifrato e lettore abbinato. Le chiavi non si rileggono: un
 * campo vuoto lascia quella salvata. Si salva a parte rispetto ai Dati azienda.
 */
const settings = shallowRef<PosSettings>()
/** Tipo scelto: con un POS configurato è il suo, e per cambiarlo prima si scollega. */
const kind = shallowRef<PosKind>('sumup')
const form = reactive({ merchantCode: '', appId: '', apiKey: '', affiliateKey: '', code: '' })
const errors = shallowRef<Record<string, string>>({})
/** Errore dell'ultimo collegamento o abbinamento: resta visibile finché non si riprova. */
const failure = shallowRef<{ kind: string; message: string } | null>(null)
const busy = shallowRef<'save' | 'pair' | 'unpair' | 'remove' | null>(null)
const id = useId()

let timer: number | undefined
let unmounted = false
onBeforeUnmount(() => {
  unmounted = true
  window.clearTimeout(timer)
})

function show(s: PosSettings) {
  if (unmounted) return
  settings.value = s
  if (s.kind) kind.value = s.kind
  window.clearTimeout(timer)
  // In attesa della conferma sul lettore.
  if (s.reader && s.reader.status !== 'paired') timer = window.setTimeout(refresh, 3000)
}

async function refresh() {
  try {
    show(await callCore('pos.refreshReader'))
  } catch {
    if (settings.value) show(settings.value)
  }
}

void callCore('pos.settings')
  .then((s) => {
    Object.assign(form, { merchantCode: s.merchantCode, appId: s.appId })
    show(s)
  })
  .catch((err: unknown) => toast.error(errorMessage(err)))

async function run(kind: NonNullable<typeof busy.value>, action: () => Promise<PosSettings>, done: string) {
  busy.value = kind
  errors.value = {}
  failure.value = null
  try {
    show(await action())
    toast.success(done)
    return true
  } catch (err) {
    if (err instanceof CoreError && err.issues.length)
      errors.value = Object.fromEntries(err.issues.map((i) => [i.path, i.message]))
    else failure.value = { kind, message: errorMessage(err) }
    return false
  } finally {
    busy.value = null
  }
}

async function save() {
  const ok = await run(
    'save',
    () =>
      callCore('pos.saveCredentials', {
        merchantCode: form.merchantCode,
        appId: form.appId,
        apiKey: form.apiKey || null,
        affiliateKey: form.affiliateKey || null,
      }),
    'Account SumUp verificato e salvato.',
  )
  if (ok) Object.assign(form, { apiKey: '', affiliateKey: '' })
}

async function pair() {
  const ok = await run(
    'pair',
    () => callCore('pos.pair', { code: form.code, name: 'Fatture in Casa' }),
    'Lettore trovato: conferma sul suo schermo.',
  )
  if (ok) form.code = ''
}

const unpair = () => run('unpair', () => callCore('pos.unpair'), 'Lettore scollegato.')

async function remove() {
  if (await run('remove', () => callCore('pos.remove'), 'Credenziali SumUp tolte.'))
    Object.assign(form, { merchantCode: '', appId: '', apiKey: '', affiliateKey: '' })
}

const FIELDS = [
  { key: 'merchantCode', label: 'Codice esercente', secret: false, saved: () => false },
  { key: 'apiKey', label: 'Chiave API segreta', secret: true, saved: () => settings.value?.hasApiKey },
  { key: 'appId', label: 'Identificativo app', secret: false, saved: () => false },
  { key: 'affiliateKey', label: 'Affiliate Key', secret: true, saved: () => settings.value?.hasAffiliateKey },
] as const
// La Affiliate Key identifica l'app, non l'utente: si chiede solo se la build non la include.
const fields = computed(() =>
  FIELDS.filter((f) => !settings.value?.builtInAffiliate || !['appId', 'affiliateKey'].includes(f.key)),
)
</script>

<template>
  <div v-if="settings" class="flex flex-col gap-5">
    <Field class="max-w-sm gap-1.5">
      <FieldLabel :for="`${id}-kind`">Tipo di POS</FieldLabel>
      <Select v-model="kind" :disabled="settings.kind !== null">
        <SelectTrigger :id="`${id}-kind`" class="w-full"><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectGroup>
            <SelectItem value="sumup">SumUp Solo</SelectItem>
            <SelectItem value="ecr17">POS bancario: Nexi, Axerve, Banca Sella</SelectItem>
          </SelectGroup>
        </SelectContent>
      </Select>
      <FieldDescription v-if="settings.kind">Per cambiarlo, prima togli quello collegato.</FieldDescription>
    </Field>
    <PosTerminalCard v-if="kind === 'ecr17'" :settings="settings" @change="show" />
    <template v-else>
      <div class="grid max-w-xl grid-cols-1 gap-4 sm:grid-cols-2">
        <Field
          v-for="f in fields"
          :key="f.key"
          :data-invalid="Boolean(errors[f.key]) || undefined"
          class="gap-1.5"
        >
          <FieldLabel :for="`${id}-${f.key}`">{{ f.label }}</FieldLabel>
          <Input
            :id="`${id}-${f.key}`"
            v-model="form[f.key]"
            :type="f.secret ? 'password' : 'text'"
            :autocomplete="f.secret ? 'new-password' : 'off'"
            spellcheck="false"
            :placeholder="f.saved() ? 'Salvata: scrivi solo per cambiarla' : ''"
            :aria-invalid="Boolean(errors[f.key]) || undefined"
          />
          <FieldError :errors="errors[f.key] ? [errors[f.key]!] : []" />
        </Field>
      </div>
      <p class="max-w-xl text-[13px] text-muted-foreground">
        La chiave API si crea nel sito di SumUp, in Impostazioni › Per sviluppatori › Toolkit.
        <template v-if="!settings.builtInAffiliate">
          Questa versione dell'app non include una Affiliate Key: creala nella stessa sezione, con
          l'identificativo app a cui è associata.
        </template>
        La chiave API dà accesso completo al tuo account SumUp: resta nel database cifrato e non si rilegge.
      </p>
      <div class="flex gap-2">
        <Button type="button" variant="outline" :disabled="busy !== null" @click="save">
          <Spinner v-if="busy === 'save'" data-icon="inline-start" />Collega l'account SumUp
        </Button>
        <Button
          v-if="settings.verifiedAt && !settings.reader"
          type="button"
          variant="ghost"
          :disabled="busy !== null"
          @click="remove"
        >
          Togli le credenziali
        </Button>
      </div>
      <FieldError v-if="failure && failure.kind !== 'pair'" :errors="[failure.message]" />

      <div v-if="settings.reader" class="flex flex-wrap items-center gap-3 border-t pt-4 text-[13px]">
        <p v-if="settings.reader.status === 'paired'" class="flex items-center gap-1.5 text-status-success">
          <CircleCheckIcon class="size-4" aria-hidden="true" />Lettore pronto<template
            v-if="settings.reader.virtual"
          >
            (di prova, senza addebiti reali)</template
          >
        </p>
        <p v-else-if="settings.reader.status === 'processing'" class="flex items-center gap-1.5">
          <Spinner />Conferma l'abbinamento sullo schermo del lettore
        </p>
        <p v-else class="text-status-danger">Abbinamento scaduto: scollega il lettore e abbinalo di nuovo.</p>
        <Button type="button" size="sm" variant="outline" :disabled="busy !== null" @click="unpair">
          <Spinner v-if="busy === 'unpair'" data-icon="inline-start" />Scollega il lettore
        </Button>
      </div>
      <div v-else class="flex flex-col gap-3 border-t pt-4">
        <Field :data-invalid="Boolean(errors['code']) || undefined" class="max-w-xs gap-1.5">
          <FieldLabel :for="`${id}-code`">Codice del lettore</FieldLabel>
          <Input
            :id="`${id}-code`"
            v-model="form.code"
            maxlength="20"
            autocomplete="off"
            spellcheck="false"
            class="uppercase"
            :disabled="!settings.verifiedAt"
            :aria-invalid="Boolean(errors['code']) || undefined"
            @keydown.enter.prevent="pair"
          />
          <FieldDescription v-if="!settings.verifiedAt">Prima collega l'account SumUp.</FieldDescription>
          <FieldDescription v-else-if="!errors['code']">
            Sul Solo, dopo la disconnessione dall'account: Connections › API › Connect. Vale 5 minuti.
          </FieldDescription>
          <FieldError :errors="errors['code'] ? [errors['code']!] : []" />
        </Field>
        <Button
          type="button"
          variant="outline"
          class="self-start"
          :disabled="busy !== null || !form.code || !settings.verifiedAt"
          @click="pair"
        >
          <Spinner v-if="busy === 'pair'" data-icon="inline-start" />Abbina il lettore
        </Button>
        <FieldError v-if="failure?.kind === 'pair'" :errors="[failure.message]" />
      </div>
    </template>
  </div>
</template>
