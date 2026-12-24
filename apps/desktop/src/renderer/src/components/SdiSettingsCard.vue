<!--
SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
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
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { callCore, CoreError, errorMessage } from '@/lib/core'
import { PEC_PRESETS, type PecAccountInput, type SdiSettings } from '@fic/shared'
import { CircleAlertIcon, CircleCheckIcon, MailCheckIcon, RefreshCwIcon } from '@lucide/vue'
import { computed, reactive, shallowRef, useId } from 'vue'
import { toast } from 'vue-sonner'

/**
 * Invio allo SdI (SPECS §13): canale (PEC dell'azienda o portale) e casella PEC con "Salva e verifica".
 * Si salva a parte rispetto al resto dei Dati azienda.
 */
type Preset = keyof typeof PEC_PRESETS | 'other'

const settings = shallowRef<SdiSettings>()
const pendingChannel = shallowRef<'pec' | 'manual' | null>(null)
const busy = shallowRef<'verify' | 'poll' | null>(null)
const error = shallowRef<string | null>(null)
const id = useId()

const form = reactive<PecAccountInput & { preset: Preset }>({
  preset: 'aruba',
  address: '',
  username: '',
  password: null,
  ...PEC_PRESETS.aruba,
  imapFolder: 'INBOX',
})
// L'etichetta del gestore non fa parte dei dati da salvare.
delete (form as Record<string, unknown>)['label']
const usernameTouched = shallowRef(false)

function presetOf(p: SdiSettings['pec']): Preset {
  if (!p) return 'aruba'
  const found = (
    Object.entries(PEC_PRESETS) as [keyof typeof PEC_PRESETS, (typeof PEC_PRESETS)['aruba']][]
  ).find(([, v]) => v.smtpHost === p.smtpHost && v.imapHost === p.imapHost)
  return found?.[0] ?? 'other'
}

async function load() {
  settings.value = await callCore('sdi.settings')
  const p = settings.value.pec
  if (p) {
    Object.assign(form, { ...p, password: null, preset: presetOf(p) })
    usernameTouched.value = p.username !== p.address
  }
}
void load()

function choosePreset(v: unknown) {
  const p = v as Preset
  form.preset = p
  if (p !== 'other') {
    const { label: _l, ...conn } = PEC_PRESETS[p]
    Object.assign(form, conn)
  }
}

function onAddress(v: string | number) {
  form.address = String(v).trim()
  // Con i gestori più diffusi il nome utente è l'indirizzo PEC.
  if (!usernameTouched.value) form.username = form.address
}

// La scelta resta qui anche quando il dialogo, chiudendosi, azzera pendingChannel prima della conferma.
let chosen: 'pec' | 'manual' = 'pec'
function askChannel(v: unknown) {
  if ((v !== 'pec' && v !== 'manual') || v === settings.value?.channel) return
  chosen = v
  pendingChannel.value = v
}

async function confirmChannel() {
  settings.value = await callCore('sdi.setChannel', { channel: chosen })
  pendingChannel.value = null
  toast.success('Canale di invio cambiato. Gli invii già fatti proseguono sul canale con cui sono partiti.')
}

const verified = computed(() => settings.value?.pec?.verifiedAt ?? null)
const when = (iso: string | null) =>
  iso
    ? new Intl.DateTimeFormat('it-IT', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso))
    : ''

async function saveAndVerify() {
  busy.value = 'verify'
  error.value = null
  try {
    const { preset: _p, ...data } = form
    await callCore('sdi.savePec', { ...data, password: form.password || null })
    settings.value = await callCore('sdi.verifyPec')
    form.password = null
    toast.success('PEC verificata: invio e lettura funzionano.')
  } catch (err) {
    error.value = err instanceof CoreError && err.issues[0] ? err.issues[0].message : errorMessage(err)
    settings.value = await callCore('sdi.settings')
  } finally {
    busy.value = null
  }
}

async function pollNow() {
  busy.value = 'poll'
  try {
    const r = await callCore('sdi.poll')
    settings.value = await callCore('sdi.settings')
    if (r.error) toast.error(r.error)
    else toast.success(r.events ? `Casella letta: ${r.events} novità.` : 'Casella letta: nessuna novità.')
  } catch (err) {
    toast.error(errorMessage(err))
  } finally {
    busy.value = null
  }
}
</script>

<template>
  <div v-if="settings" class="flex flex-col gap-5">
    <div class="flex flex-col gap-1.5">
      <span :id="`${id}-channel`" class="text-sm font-medium">Come invii le fatture</span>
      <ToggleGroup
        type="single"
        variant="outline"
        :model-value="settings.channel"
        class="w-full max-w-lg"
        :aria-labelledby="`${id}-channel`"
        @update:model-value="askChannel"
      >
        <ToggleGroupItem value="pec" class="flex-1">Dalla PEC dell'azienda</ToggleGroupItem>
        <ToggleGroupItem value="manual" class="flex-1">A mano sul portale</ToggleGroupItem>
      </ToggleGroup>
      <p class="text-[13px] text-muted-foreground">
        {{
          settings.channel === 'pec'
            ? "L'app spedisce l'XML allo SdI dalla tua PEC e legge le risposte ogni 10 minuti. Le fatture alla PA vanno firmate: per quelle si usa il portale."
            : "Prepari l'XML nell'app, lo carichi tu sul portale Fatture e Corrispettivi e registri l'esito."
        }}
      </p>
    </div>

    <template v-if="settings.channel === 'pec'">
      <Alert v-if="verified && !error">
        <CircleCheckIcon class="text-status-success" />
        <AlertTitle>PEC verificata il {{ when(verified) }}</AlertTitle>
        <AlertDescription>
          <span v-if="settings.pec?.lastError" class="text-status-danger"
            >Ultima lettura non riuscita ({{ when(settings.pec.lastErrorAt) }}):
            {{ settings.pec.lastError }}</span
          >
          <span v-else-if="settings.pec?.lastPollAt"
            >Ultima lettura della casella: {{ when(settings.pec.lastPollAt) }}.</span
          >
          <span v-else>La casella sarà letta a breve.</span>
        </AlertDescription>
      </Alert>
      <Alert v-else-if="error || settings.pec?.lastError" variant="destructive">
        <CircleAlertIcon />
        <AlertTitle>Verifica non riuscita</AlertTitle>
        <AlertDescription>{{ error ?? settings.pec?.lastError }}</AlertDescription>
      </Alert>

      <div class="grid grid-cols-2 gap-4">
        <Field class="gap-1.5">
          <FieldLabel :for="`${id}-preset`">Gestore</FieldLabel>
          <Select :model-value="form.preset" @update:model-value="choosePreset">
            <SelectTrigger :id="`${id}-preset`" class="w-full"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem value="aruba">Aruba PEC</SelectItem>
                <SelectItem value="legalmail">Legalmail</SelectItem>
                <SelectItem value="other">Altro gestore</SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>
        </Field>
        <Field class="gap-1.5">
          <FieldLabel :for="`${id}-address`">Indirizzo PEC</FieldLabel>
          <Input
            :id="`${id}-address`"
            :model-value="form.address"
            type="email"
            autocomplete="off"
            spellcheck="false"
            @update:model-value="onAddress"
          />
        </Field>
        <Field class="gap-1.5">
          <FieldLabel :for="`${id}-user`">Nome utente</FieldLabel>
          <Input
            :id="`${id}-user`"
            v-model="form.username"
            autocomplete="off"
            spellcheck="false"
            @input="usernameTouched = true"
          />
        </Field>
        <Field class="gap-1.5">
          <FieldLabel :for="`${id}-password`">Password</FieldLabel>
          <Input
            :id="`${id}-password`"
            :model-value="form.password ?? ''"
            type="password"
            autocomplete="new-password"
            :placeholder="settings.pec?.hasPassword ? 'Salvata: scrivi solo per cambiarla' : ''"
            @update:model-value="(v) => (form.password = String(v) || null)"
          />
          <FieldDescription>
            Se la PEC ha la verifica in due passaggi, serve la password per programmi di posta creata nel
            pannello del gestore, non quella della webmail. Conservata nel database cifrato sul tuo computer.
          </FieldDescription>
        </Field>
      </div>

      <details v-if="form.preset === 'aruba'" class="rounded-md border px-4 py-3 text-[13px] open:pb-4">
        <summary class="cursor-pointer text-sm font-medium select-none">
          Aruba PEC: abilitare l'accesso dall'app
        </summary>
        <ol class="mt-3 flex list-decimal flex-col gap-1.5 pl-5">
          <li>
            <strong>Protocolli.</strong> Nella Webmail PEC apri il menu utente in alto a destra, poi
            Impostazioni › SMTP/POP/IMAP › scheda Accessi, e attiva IMAP e SMTP. Di solito sono già attivi.
          </li>
          <li>
            <strong>Con la verifica in due passaggi.</strong> In Gestione account PEC accedi con indirizzo e
            password della casella e conferma dall'app Aruba PEC; nel menu a sinistra scegli Sicurezza ›
            Password per programmi di posta › Attiva, poi Copia e incolla la password qui sopra.
          </li>
          <li>
            La password per programmi di posta si vede una volta sola e scade dopo 6 mesi: dalle due settimane
            prima puoi posticipare la scadenza, oppure generarne una nuova e inserirla qui.
          </li>
        </ol>
      </details>

      <details class="group rounded-md border px-4 py-3 open:pb-4" :open="form.preset === 'other'">
        <summary class="cursor-pointer text-sm font-medium select-none">Server di posta</summary>
        <div class="mt-4 grid grid-cols-[1fr_6rem_9rem] gap-4">
          <Field class="gap-1.5">
            <FieldLabel :for="`${id}-smtp`">Server SMTP (invio)</FieldLabel>
            <Input :id="`${id}-smtp`" v-model="form.smtpHost" spellcheck="false" />
          </Field>
          <Field class="gap-1.5">
            <FieldLabel :for="`${id}-smtp-port`">Porta</FieldLabel>
            <Input :id="`${id}-smtp-port`" v-model.number="form.smtpPort" inputmode="numeric" />
          </Field>
          <Field class="gap-1.5">
            <FieldLabel :for="`${id}-smtp-sec`">Sicurezza</FieldLabel>
            <Select v-model="form.smtpSecurity">
              <SelectTrigger :id="`${id}-smtp-sec`" class="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="ssl">SSL/TLS</SelectItem>
                  <SelectItem value="starttls">STARTTLS</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          </Field>
          <Field class="gap-1.5">
            <FieldLabel :for="`${id}-imap`">Server IMAP (lettura)</FieldLabel>
            <Input :id="`${id}-imap`" v-model="form.imapHost" spellcheck="false" />
          </Field>
          <Field class="gap-1.5">
            <FieldLabel :for="`${id}-imap-port`">Porta</FieldLabel>
            <Input :id="`${id}-imap-port`" v-model.number="form.imapPort" inputmode="numeric" />
          </Field>
          <Field class="gap-1.5">
            <FieldLabel :for="`${id}-imap-sec`">Sicurezza</FieldLabel>
            <Select v-model="form.imapSecurity">
              <SelectTrigger :id="`${id}-imap-sec`" class="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="ssl">SSL/TLS</SelectItem>
                  <SelectItem value="starttls">STARTTLS</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          </Field>
          <Field class="col-span-3 max-w-xs gap-1.5">
            <FieldLabel :for="`${id}-folder`">Cartella da leggere</FieldLabel>
            <Input :id="`${id}-folder`" v-model="form.imapFolder" spellcheck="false" />
          </Field>
        </div>
      </details>

      <div class="flex flex-wrap items-center gap-2">
        <Button type="button" :disabled="busy !== null || !form.address" @click="saveAndVerify">
          <Spinner v-if="busy === 'verify'" data-icon="inline-start" />
          <MailCheckIcon v-else data-icon="inline-start" />Salva e verifica
        </Button>
        <Button v-if="verified" type="button" variant="outline" :disabled="busy !== null" @click="pollNow">
          <Spinner v-if="busy === 'poll'" data-icon="inline-start" />
          <RefreshCwIcon v-else data-icon="inline-start" />Leggi la casella ora
        </Button>
      </div>
      <p class="max-w-2xl text-[13px] text-muted-foreground">
        Per ricevere qui anche le fatture dei fornitori, registra questa PEC come indirizzo telematico sul
        portale Fatture e Corrispettivi ("Registrazione dell'indirizzo telematico"), oppure comunicala ai
        fornitori. Altrimenti le fatture restano solo nel tuo cassetto fiscale. L'app non sposta e non segna
        come letti i messaggi.
      </p>
    </template>

    <AlertDialog :open="pendingChannel !== null" @update:open="(o) => !o && (pendingChannel = null)">
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Cambiare il canale di invio?</AlertDialogTitle>
          <AlertDialogDescription>
            Le nuove fatture partiranno
            {{
              pendingChannel === 'pec'
                ? "dalla PEC dell'azienda"
                : 'a mano dal portale Fatture e Corrispettivi'
            }}. Gli invii già fatti proseguono sul canale con cui sono partiti.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Annulla</AlertDialogCancel>
          <AlertDialogAction @click="confirmChannel">Cambia canale</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </div>
</template>
