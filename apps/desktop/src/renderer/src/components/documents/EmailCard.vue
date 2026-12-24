<!--
SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
import StatusBadge, { type StatusKind } from '@/components/StatusBadge.vue'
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
import { Textarea } from '@/components/ui/textarea'
import { callCore, CoreError, errorMessage } from '@/lib/core'
import { EMAIL_STATUS_LABELS, type DocumentEmailState, type EmailStatus } from '@fic/shared'
import { MailIcon, PaperclipIcon, RotateCcwIcon } from '@lucide/vue'
import { computed, onUnmounted, reactive, shallowRef, watch } from 'vue'
import { toast } from 'vue-sonner'

/**
 * Invio via email (SPECS §20): ultimo invio con lo stato, "Invia via email" con destinatario proposto, copia e
 * messaggio, storico degli invii. Si aggiorna da solo mentre un'email è in coda.
 */
const props = defineProps<{ documentId: number }>()

const BADGE: Record<EmailStatus, StatusKind> = {
  queued: 'email_queued',
  sent: 'email_sent',
  failed: 'email_failed',
}

const state = shallowRef<DocumentEmailState>()
const open = shallowRef(false)
const sending = shallowRef(false)
const errors = shallowRef<Record<string, string>>({})
const form = reactive({ recipient: '', cc: '', message: '' })
let timer: ReturnType<typeof setTimeout> | null = null

async function load() {
  try {
    state.value = await callCore('email.document', { id: props.documentId })
  } catch (err) {
    toast.error(errorMessage(err))
  }
}

const last = computed(() => state.value?.history[0] ?? null)
const pending = computed(() => state.value?.history.some((e) => e.status === 'queued') ?? false)

// Mentre un'email è in coda (tentativi dopo 1 e 5 minuti) il riquadro si aggiorna da solo.
watch(pending, (p) => {
  if (timer) clearTimeout(timer)
  timer = null
  if (!p) return
  const tick = async () => {
    await load()
    if (pending.value) timer = setTimeout(tick, 2000)
  }
  timer = setTimeout(tick, 1500)
})
onUnmounted(() => timer && clearTimeout(timer))
watch(() => props.documentId, load, { immediate: true })

function start() {
  Object.assign(form, { recipient: state.value?.defaultRecipient ?? '', cc: '', message: '' })
  errors.value = {}
  open.value = true
}

async function send() {
  sending.value = true
  errors.value = {}
  try {
    state.value = await callCore('email.send', { id: props.documentId, ...form })
    open.value = false
    toast.success(`Email in invio a ${form.recipient}.`)
  } catch (err) {
    if (err instanceof CoreError && err.issues.length)
      errors.value = Object.fromEntries(err.issues.map((i) => [i.path, i.message]))
    else toast.error(errorMessage(err))
  } finally {
    sending.value = false
  }
}

async function retry(emailId: number) {
  try {
    await callCore('email.retry', { emailId })
    await load()
  } catch (err) {
    toast.error(errorMessage(err))
  }
}

const when = (iso: string | null) =>
  iso
    ? new Intl.DateTimeFormat('it-IT', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(iso))
    : ''
</script>

<template>
  <section
    v-if="state && !state.blocker"
    class="flex flex-col gap-3 rounded-lg border p-4"
    aria-labelledby="mail-title"
  >
    <div class="flex items-center justify-between gap-2">
      <h2 id="mail-title" class="text-[15px] font-semibold">Email</h2>
      <StatusBadge v-if="last" :kind="BADGE[last.status]" :label="EMAIL_STATUS_LABELS[last.status]" />
    </div>

    <p v-if="last" class="text-[13px]">
      <span class="text-muted-foreground">{{
        last.status === 'sent' ? 'Inviata a ' : 'Ultimo invio a '
      }}</span>
      <span class="selectable">{{ last.recipient }}</span>
      <span class="text-muted-foreground tabular"> · {{ when(last.sentAt ?? last.createdAt) }}</span>
      <span v-if="last.status === 'failed' && last.error" class="mt-1 block text-status-danger">{{
        last.error
      }}</span>
      <span v-else-if="last.status === 'queued' && last.attempts > 0" class="mt-1 block text-muted-foreground"
        >Tentativo {{ last.attempts }} non riuscito, riprovo fra poco.</span
      >
    </p>
    <p v-else-if="!state.accountReady" class="text-[13px] text-muted-foreground">
      Per inviare i documenti ai clienti serve l'account email dell'azienda.
      <RouterLink to="/azienda" class="text-primary hover:underline">Configuralo in Dati azienda</RouterLink>.
    </p>
    <p v-else class="text-[13px] text-muted-foreground">
      Il PDF parte allegato{{
        state.courtesyCopy ? " come copia di cortesia: l'originale arriva dallo SdI" : ''
      }}.
    </p>

    <div class="flex flex-wrap gap-2">
      <Button
        size="sm"
        :variant="last ? 'outline' : 'default'"
        :disabled="!state.accountReady"
        @click="start"
      >
        <MailIcon data-icon="inline-start" />{{ last ? 'Invia di nuovo' : 'Invia via email' }}
      </Button>
      <Button v-if="last?.status === 'failed'" size="sm" variant="ghost" @click="retry(last.id)">
        <RotateCcwIcon data-icon="inline-start" />Riprova
      </Button>
    </div>

    <details v-if="state.history.length > 1" class="text-[13px]">
      <summary class="cursor-pointer font-medium select-none">Storico ({{ state.history.length }})</summary>
      <ul class="mt-2 flex flex-col gap-2">
        <li v-for="e in state.history" :key="e.id" class="flex flex-col gap-0.5">
          <div class="flex items-center gap-2">
            <StatusBadge :kind="BADGE[e.status]" :label="EMAIL_STATUS_LABELS[e.status]" />
            <span class="text-muted-foreground tabular">{{ when(e.sentAt ?? e.createdAt) }}</span>
          </div>
          <span class="selectable"
            >{{ e.recipient }}<template v-if="e.cc"> · cc {{ e.cc }}</template></span
          >
          <span v-if="e.error" class="text-status-danger">{{ e.error }}</span>
        </li>
      </ul>
    </details>

    <Dialog v-model:open="open">
      <DialogContent class="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Invia via email</DialogTitle>
          <DialogDescription class="selectable">{{ state.subject }}</DialogDescription>
        </DialogHeader>
        <form class="flex flex-col gap-4" @submit.prevent="send">
          <Field :data-invalid="Boolean(errors.recipient) || undefined" class="gap-1.5">
            <FieldLabel for="mail-to">A</FieldLabel>
            <Input
              id="mail-to"
              v-model="form.recipient"
              type="text"
              inputmode="email"
              spellcheck="false"
              autocomplete="off"
            />
            <FieldError v-if="errors.recipient" :errors="[errors.recipient]" />
            <FieldDescription v-else>Più indirizzi separati da virgola.</FieldDescription>
          </Field>
          <Field :data-invalid="Boolean(errors.cc) || undefined" class="gap-1.5">
            <FieldLabel for="mail-cc">Copia (facoltativa)</FieldLabel>
            <Input
              id="mail-cc"
              v-model="form.cc"
              type="text"
              inputmode="email"
              spellcheck="false"
              autocomplete="off"
            />
            <FieldError :errors="errors.cc ? [errors.cc] : []" />
          </Field>
          <Field class="gap-1.5">
            <FieldLabel for="mail-msg">Messaggio (facoltativo)</FieldLabel>
            <Textarea id="mail-msg" v-model="form.message" rows="4" maxlength="5000" />
            <FieldDescription>Compare dopo il saluto, prima del riepilogo del documento.</FieldDescription>
          </Field>
          <p class="flex items-center gap-1.5 text-[13px] text-muted-foreground">
            <PaperclipIcon class="size-3.5" aria-hidden="true" />PDF allegato{{
              state.courtesyCopy ? ', con la nota di copia di cortesia' : ''
            }}
          </p>
          <DialogFooter>
            <Button type="button" variant="outline" @click="open = false">Annulla</Button>
            <Button type="submit" :disabled="sending"><MailIcon data-icon="inline-start" />Invia</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  </section>
</template>
