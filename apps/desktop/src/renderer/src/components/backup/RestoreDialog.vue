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
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { callCore, errorMessage } from '@/lib/core'
import type { BackupInspection } from '@fic/shared'
import { KeyRoundIcon, RotateCcwIcon, TriangleAlertIcon } from '@lucide/vue'
import { computed, shallowRef, watch } from 'vue'

/**
 * Ripristino da un backup o da un archivio di un altro computer. Si sceglie il file; se non si apre
 * con la chiave di questo computer si chiede la chiave di recupero o la password; si mostra cosa contiene; con la
 * conferma il core prepara i dati e l'app si riavvia per sostituirli.
 */
const props = defineProps<{ open: boolean; path: string | null; firstRun?: boolean }>()
const emit = defineEmits<{ 'update:open': [boolean] }>()

const step = shallowRef<'secret' | 'confirm' | 'working'>('confirm')
const secret = shallowRef('')
const secretError = shallowRef<string | null>(null)
const backup = shallowRef<BackupInspection | null>(null)
const error = shallowRef<string | null>(null)
const busy = shallowRef(false)

const fileName = computed(() => props.path?.split(/[\\/]/).pop() ?? '')

async function inspect(withSecret: string | null) {
  if (!props.path) return
  busy.value = true
  error.value = null
  try {
    const r = await callCore('backup.inspect', { path: props.path, secret: withSecret })
    if (r.status === 'ok') {
      backup.value = r.backup
      step.value = 'confirm'
    } else {
      step.value = 'secret'
      secretError.value = r.wrongSecret
        ? 'Non apre il file: controlla la chiave di recupero o la password.'
        : null
    }
  } catch (err) {
    error.value = errorMessage(err)
  } finally {
    busy.value = false
  }
}

watch(
  () => [props.open, props.path] as const,
  ([open]) => {
    if (!open) return
    step.value = 'confirm'
    secret.value = ''
    secretError.value = null
    backup.value = null
    void inspect(null)
  },
  { immediate: true },
)

async function restore() {
  if (!props.path) return
  step.value = 'working'
  error.value = null
  try {
    await callCore('backup.restore', { path: props.path, secret: secret.value || null })
    // Il core ha preparato i dati: al riavvio prendono il posto di quelli attuali.
    window.fic.relaunch()
  } catch (err) {
    error.value = errorMessage(err)
    step.value = 'confirm'
  }
}

const plural = (n: number, one: string, many: string) =>
  `${n.toLocaleString('it-IT')} ${n === 1 ? one : many}`
const when = (iso: string) =>
  new Intl.DateTimeFormat('it-IT', { dateStyle: 'long', timeStyle: 'short' }).format(new Date(iso))
const KIND = {
  auto: 'Backup automatico',
  manual: 'Backup manuale',
  transfer: 'Archivio per un altro computer',
} as const
</script>

<template>
  <Dialog :open="open" @update:open="(v) => step !== 'working' && emit('update:open', v)">
    <DialogContent class="sm:max-w-lg">
      <DialogHeader>
        <DialogTitle>Ripristina da un backup</DialogTitle>
        <DialogDescription class="selectable">{{ fileName }}</DialogDescription>
      </DialogHeader>

      <Alert v-if="error" variant="destructive">
        <TriangleAlertIcon />
        <AlertTitle>Non riesco a ripristinare</AlertTitle>
        <AlertDescription>{{ error }}</AlertDescription>
      </Alert>

      <p
        v-if="busy && !backup && step !== 'secret'"
        class="flex items-center gap-2 text-[13px] text-muted-foreground"
      >
        <Spinner /> Apro il file…
      </p>

      <form v-else-if="step === 'secret'" class="flex flex-col gap-4" @submit.prevent="inspect(secret)">
        <p class="text-[13px]">
          Il file è cifrato con una chiave diversa da quella di questo computer. Scrivi la
          <strong>chiave di recupero</strong> del computer da cui viene, oppure la
          <strong>password</strong> scelta quando hai esportato l'archivio.
        </p>
        <Field :data-invalid="Boolean(secretError) || undefined" class="gap-1.5">
          <FieldLabel for="restore-secret">Chiave di recupero o password</FieldLabel>
          <Input
            id="restore-secret"
            v-model="secret"
            type="password"
            autocomplete="off"
            spellcheck="false"
            placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX"
          />
          <FieldError v-if="secretError" :errors="[secretError]" />
          <FieldDescription v-else>La chiave si può scrivere in minuscolo e senza trattini.</FieldDescription>
        </Field>
        <DialogFooter>
          <Button type="button" variant="outline" @click="emit('update:open', false)">Annulla</Button>
          <Button type="submit" :disabled="busy || !secret">
            <Spinner v-if="busy" data-icon="inline-start" />
            <KeyRoundIcon v-else data-icon="inline-start" />Apri il backup
          </Button>
        </DialogFooter>
      </form>

      <template v-else-if="backup">
        <dl class="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5 text-[13px]">
          <dt class="text-muted-foreground">Creato il</dt>
          <dd class="tabular">{{ when(backup.createdAt) }}</dd>
          <dt class="text-muted-foreground">Tipo</dt>
          <dd>{{ KIND[backup.kind] }}</dd>
          <template v-if="backup.companyName">
            <dt class="text-muted-foreground">Azienda</dt>
            <dd>{{ backup.companyName }}</dd>
          </template>
          <dt class="text-muted-foreground">Contiene</dt>
          <dd class="tabular">
            {{ plural(backup.documents, 'documento', 'documenti') }},
            {{ plural(backup.contacts, 'anagrafica', 'anagrafiche') }},
            {{ plural(backup.files, 'file originale', 'file originali') }}
          </dd>
          <dt class="text-muted-foreground">Versione dell'app</dt>
          <dd class="tabular">{{ backup.appVersion }}</dd>
        </dl>
        <Alert v-if="!firstRun">
          <TriangleAlertIcon />
          <AlertTitle>I dati attuali saranno sostituiti</AlertTitle>
          <AlertDescription>
            Tutto quello che hai fatto dopo questo backup sparisce dall'app. I dati attuali non si cancellano:
            restano in una cartella «prima-del-ripristino» nella cartella dei dati.
          </AlertDescription>
        </Alert>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            :disabled="step === 'working'"
            @click="emit('update:open', false)"
          >
            Annulla
          </Button>
          <Button type="button" :disabled="step === 'working'" @click="restore">
            <Spinner v-if="step === 'working'" data-icon="inline-start" />
            <RotateCcwIcon v-else data-icon="inline-start" />Ripristina e riavvia
          </Button>
        </DialogFooter>
      </template>
    </DialogContent>
  </Dialog>
</template>
