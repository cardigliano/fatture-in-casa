<!--
SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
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
import { EMAIL_PRESETS, type EmailAccountInput, type EmailSettings } from '@fic/shared'
import { CircleAlertIcon, CircleCheckIcon, MailCheckIcon, SendIcon } from '@lucide/vue'
import { computed, reactive, shallowRef, useId } from 'vue'
import { toast } from 'vue-sonner'

/**
 * Account email per inviare i documenti ai clienti (SPECS §20): preset Gmail, Outlook, Aruba o un
 * server qualsiasi. "Salva e invia una prova" manda un'email all'indirizzo stesso: se arriva, l'account è pronto.
 * Si salva a parte rispetto al resto dei Dati azienda. Con l'account pronto, "Invia un esempio" manda allo stesso
 * indirizzo l'email che riceve un cliente, con una fattura inventata in PDF.
 */
type Preset = keyof typeof EMAIL_PRESETS | 'other'

const settings = shallowRef<EmailSettings>()
const busy = shallowRef(false)
const sampling = shallowRef(false)
const error = shallowRef<string | null>(null)
const errors = shallowRef<Record<string, string>>({})
const id = useId()
const usernameTouched = shallowRef(false)

const form = reactive<EmailAccountInput & { preset: Preset }>({
  preset: 'gmail',
  address: '',
  username: '',
  password: null,
  smtpHost: EMAIL_PRESETS.gmail.smtpHost,
  smtpPort: EMAIL_PRESETS.gmail.smtpPort,
  smtpSecurity: EMAIL_PRESETS.gmail.smtpSecurity,
})

function presetOf(a: NonNullable<EmailSettings['account']>): Preset {
  const found = (Object.entries(EMAIL_PRESETS) as [keyof typeof EMAIL_PRESETS, { smtpHost: string }][]).find(
    ([, v]) => v.smtpHost === a.smtpHost,
  )
  return found?.[0] ?? 'other'
}

async function load() {
  settings.value = await callCore('email.settings')
  const a = settings.value.account
  if (a) {
    Object.assign(form, { ...a, password: null, preset: presetOf(a) })
    usernameTouched.value = a.username !== a.address
  }
}
void load()

function choosePreset(v: unknown) {
  const p = v as Preset
  form.preset = p
  if (p !== 'other') {
    const { label: _l, ...conn } = EMAIL_PRESETS[p]
    Object.assign(form, conn)
  }
}

function onAddress(v: string | number) {
  form.address = String(v).trim()
  if (!usernameTouched.value) form.username = form.address
}

const verified = computed(() => settings.value?.account?.verifiedAt ?? null)
const when = (iso: string | null) =>
  iso
    ? new Intl.DateTimeFormat('it-IT', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso))
    : ''

async function saveAndTest() {
  busy.value = true
  error.value = null
  errors.value = {}
  try {
    const { preset: _p, ...data } = form
    await callCore('email.save', { ...data, password: form.password || null })
    settings.value = await callCore('email.test')
    form.password = null
    toast.success(`Email di prova inviata a ${form.address}: controlla che sia arrivata.`)
  } catch (err) {
    if (err instanceof CoreError && err.issues.length)
      errors.value = Object.fromEntries(err.issues.map((i) => [i.path, i.message]))
    else error.value = errorMessage(err)
    settings.value = await callCore('email.settings')
  } finally {
    busy.value = false
  }
}

async function sendSample() {
  sampling.value = true
  try {
    const { to } = await callCore('email.sample')
    toast.success(`Esempio inviato a ${to}: è l'email che riceve un cliente, con una fattura inventata.`)
  } catch (err) {
    toast.error(errorMessage(err))
  } finally {
    sampling.value = false
  }
}
</script>

<template>
  <div v-if="settings" class="flex flex-col gap-5">
    <Alert v-if="verified && !error">
      <CircleCheckIcon class="text-status-success" />
      <AlertTitle>Account pronto: prova riuscita il {{ when(verified) }}</AlertTitle>
      <AlertDescription>
        I clienti vedono come mittente «{{ settings.fromName }}»<template v-if="settings.replyTo">
          e rispondono a {{ settings.replyTo }}</template
        >.
      </AlertDescription>
    </Alert>
    <Alert v-else-if="error || settings.account?.lastError" variant="destructive">
      <CircleAlertIcon />
      <AlertTitle>Email di prova non inviata</AlertTitle>
      <AlertDescription>{{ error ?? settings.account?.lastError }}</AlertDescription>
    </Alert>

    <div class="grid grid-cols-2 gap-4">
      <Field class="gap-1.5">
        <FieldLabel :for="`${id}-preset`">Servizio</FieldLabel>
        <Select :model-value="form.preset" @update:model-value="choosePreset">
          <SelectTrigger :id="`${id}-preset`" class="w-full"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectItem v-for="(p, key) in EMAIL_PRESETS" :key="key" :value="key">{{ p.label }}</SelectItem>
              <SelectItem value="other">Altro server SMTP</SelectItem>
            </SelectGroup>
          </SelectContent>
        </Select>
      </Field>
      <Field :data-invalid="Boolean(errors.address) || undefined" class="gap-1.5">
        <FieldLabel :for="`${id}-address`">Indirizzo del mittente</FieldLabel>
        <Input
          :id="`${id}-address`"
          :model-value="form.address"
          type="email"
          autocomplete="off"
          spellcheck="false"
          @update:model-value="onAddress"
        />
        <FieldError :errors="errors.address ? [errors.address] : []" />
      </Field>
      <Field :data-invalid="Boolean(errors.username) || undefined" class="gap-1.5">
        <FieldLabel :for="`${id}-user`">Nome utente della posta</FieldLabel>
        <Input
          :id="`${id}-user`"
          v-model="form.username"
          autocomplete="off"
          spellcheck="false"
          @input="usernameTouched = true"
        />
        <FieldError :errors="errors.username ? [errors.username] : []" />
      </Field>
      <Field :data-invalid="Boolean(errors.password) || undefined" class="gap-1.5">
        <FieldLabel :for="`${id}-password`">Password della posta</FieldLabel>
        <Input
          :id="`${id}-password`"
          :model-value="form.password ?? ''"
          type="password"
          autocomplete="new-password"
          :placeholder="settings.account?.hasPassword ? 'Salvata: scrivi solo per cambiarla' : ''"
          @update:model-value="(v) => (form.password = String(v) || null)"
        />
        <FieldError v-if="errors.password" :errors="[errors.password]" />
        <FieldDescription v-else-if="form.preset === 'gmail' || form.preset === 'outlook'"
          >Serve una «password per le app», creata nelle impostazioni di sicurezza
          dell'account.</FieldDescription
        >
        <FieldDescription v-else>Conservata nel database cifrato sul tuo computer.</FieldDescription>
      </Field>
    </div>

    <details v-if="form.preset === 'gmail'" class="rounded-md border px-4 py-3 text-[13px] open:pb-4">
      <summary class="cursor-pointer text-sm font-medium select-none">
        Gmail: creare la password per le app
      </summary>
      <ol class="mt-3 flex list-decimal flex-col gap-1.5 pl-5">
        <li>
          Gmail non accetta la password normale dell'account nei programmi di posta. Serve la
          <strong>verifica in due passaggi</strong> attiva: Account Google › Sicurezza › Verifica in due
          passaggi.
        </li>
        <li>
          Apri <strong>myaccount.google.com/apppasswords</strong>, scrivi un nome (per esempio «Fatture in
          Casa») e premi Crea.
        </li>
        <li>
          Copia la password di 16 lettere e incollala in «Password della posta», anche con gli spazi: l'app li
          toglie. Indirizzo e nome utente: l'indirizzo Gmail completo.
        </li>
        <li>
          Con un account di lavoro (Google Workspace) la pagina delle password per le app può mancare: l'ha
          disattivata l'amministratore, che può riattivarla.
        </li>
      </ol>
    </details>

    <details class="rounded-md border px-4 py-3 open:pb-4" :open="form.preset === 'other'">
      <summary class="cursor-pointer text-sm font-medium select-none">Server di posta</summary>
      <div class="mt-4 grid grid-cols-[1fr_6rem_9rem] gap-4">
        <Field :data-invalid="Boolean(errors.smtpHost) || undefined" class="gap-1.5">
          <FieldLabel :for="`${id}-smtp`">Server SMTP</FieldLabel>
          <Input :id="`${id}-smtp`" v-model="form.smtpHost" spellcheck="false" />
          <FieldError :errors="errors.smtpHost ? [errors.smtpHost] : []" />
        </Field>
        <Field class="gap-1.5">
          <FieldLabel :for="`${id}-port`">Porta</FieldLabel>
          <Input :id="`${id}-port`" v-model.number="form.smtpPort" inputmode="numeric" />
        </Field>
        <Field class="gap-1.5">
          <FieldLabel :for="`${id}-sec`">Sicurezza</FieldLabel>
          <Select v-model="form.smtpSecurity">
            <SelectTrigger :id="`${id}-sec`" class="w-full"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem value="ssl">SSL/TLS</SelectItem>
                <SelectItem value="starttls">STARTTLS</SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>
        </Field>
      </div>
    </details>

    <div class="flex flex-wrap items-center gap-2">
      <Button type="button" :disabled="busy || !form.address" @click="saveAndTest">
        <Spinner v-if="busy" data-icon="inline-start" />
        <MailCheckIcon v-else data-icon="inline-start" />Salva e invia una prova
      </Button>
      <Button
        v-if="verified && !error"
        type="button"
        variant="outline"
        :disabled="busy || sampling"
        @click="sendSample"
      >
        <Spinner v-if="sampling" data-icon="inline-start" />
        <SendIcon v-else data-icon="inline-start" />Invia un esempio
      </Button>
    </div>
    <p class="max-w-2xl text-[13px] text-muted-foreground">
      L'email di prova arriva all'indirizzo del mittente. Le risposte dei clienti vanno all'email dell'azienda
      indicata in Contatti.<template v-if="verified && !error">
        «Invia un esempio» ti manda l'email che riceve un cliente, con una fattura inventata in PDF.</template
      >
    </p>
  </div>
</template>
