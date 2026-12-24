<!--
SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
import RestoreDialog from '@/components/backup/RestoreDialog.vue'
import FormSection from '@/components/FormSection.vue'
import StatusBadge from '@/components/StatusBadge.vue'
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
import { Field, FieldContent, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useOpenBackup } from '@/composables/useOpenBackup'
import { callCore, CoreError, errorMessage } from '@/lib/core'
import { BACKUP_OLD_DAYS, TRANSFER_PASSWORD_MIN, type BackupSettings } from '@fic/shared'
import {
  CircleAlertIcon,
  CircleCheckIcon,
  CopyIcon,
  DatabaseBackupIcon,
  EyeIcon,
  FolderOpenIcon,
  LaptopIcon,
  RotateCcwIcon,
} from '@lucide/vue'
import { computed, reactive, shallowRef, useId, watch } from 'vue'
import { toast } from 'vue-sonner'

/**
 * Backup: backup automatico giornaliero in una cartella scelta, copie da tenere, "Esegui ora", chiave
 * di recupero da annotare, ripristino da un file, archivio con password per un nuovo computer.
 */
const id = useId()
const settings = shallowRef<BackupSettings>()
const loadError = shallowRef<string | null>(null)
const form = reactive({ enabled: true, folder: null as string | null, keepDaily: 30, keepMonthly: 12 })
const formErrors = shallowRef<Record<string, string>>({})
const saving = shallowRef(false)
const running = shallowRef(false)

function apply(s: BackupSettings) {
  settings.value = s
  Object.assign(form, {
    enabled: s.enabled,
    folder: s.folder,
    keepDaily: s.keepDaily,
    keepMonthly: s.keepMonthly,
  })
}

async function load() {
  try {
    apply(await callCore('backup.settings'))
  } catch (err) {
    loadError.value = errorMessage(err)
  }
}
void load()

const dirty = computed(
  () =>
    settings.value !== undefined &&
    (form.enabled !== settings.value.enabled ||
      form.folder !== settings.value.folder ||
      form.keepDaily !== settings.value.keepDaily ||
      form.keepMonthly !== settings.value.keepMonthly),
)

async function chooseFolder() {
  const [folder] = await window.fic.pickFiles('folder')
  if (folder) form.folder = folder
}

async function save() {
  saving.value = true
  formErrors.value = {}
  try {
    apply(
      await callCore('backup.save', {
        ...form,
        keepDaily: Number(form.keepDaily),
        keepMonthly: Number(form.keepMonthly),
      }),
    )
    toast.success('Impostazioni del backup salvate.')
  } catch (err) {
    if (err instanceof CoreError && err.issues.length)
      formErrors.value = Object.fromEntries(err.issues.map((i) => [i.path, i.message]))
    else toast.error(errorMessage(err))
  } finally {
    saving.value = false
  }
}

async function runNow() {
  running.value = true
  try {
    apply(await callCore('backup.run'))
    toast.success(`Backup fatto: ${settings.value?.lastBackupFile ?? ''}.`)
  } catch (err) {
    toast.error(errorMessage(err))
    await load()
  } finally {
    running.value = false
  }
}

// --- Chiave di recupero ---
const recoveryKey = shallowRef<string | null>(null)
const confirmKey = shallowRef('')
const confirmError = shallowRef<string | null>(null)

async function showKey() {
  try {
    recoveryKey.value = (await callCore('backup.recoveryKey')).key
  } catch (err) {
    toast.error(errorMessage(err))
  }
}
async function copyKey() {
  if (!recoveryKey.value) return
  await navigator.clipboard.writeText(recoveryKey.value)
  toast.success('Chiave copiata: incollala in un posto sicuro, poi svuota gli appunti.')
}
async function confirmRecovery() {
  confirmError.value = null
  try {
    apply(await callCore('backup.confirmRecoveryKey', { key: confirmKey.value }))
    confirmKey.value = ''
    recoveryKey.value = null
    toast.success('Chiave di recupero confermata.')
  } catch (err) {
    confirmError.value = err instanceof CoreError && err.issues[0] ? err.issues[0].message : errorMessage(err)
  }
}

const reveal = (path: string) => window.fic.showInFolder(path)

// --- Ripristino ---
const restorePath = shallowRef<string | null>(null)
const restoreOpen = shallowRef(false)
function restoreFrom(path: string) {
  restorePath.value = path
  restoreOpen.value = true
}
async function pickRestore() {
  const [path] = await window.fic.pickFiles('backup')
  if (path) restoreFrom(path)
}

// File aperto con un doppio clic: si propone subito il ripristino.
const openBackup = useOpenBackup()
watch(
  openBackup.requested,
  () => {
    const p = openBackup.take()
    if (p) restoreFrom(p)
  },
  { immediate: true },
)

// --- Nuovo computer ---
const exportOpen = shallowRef(false)
const exportForm = reactive({ password: '', repeat: '' })
const exportErrors = shallowRef<Record<string, string>>({})
const exporting = shallowRef(false)
function startExport() {
  Object.assign(exportForm, { password: '', repeat: '' })
  exportErrors.value = {}
  exportOpen.value = true
}
async function doExport() {
  exportErrors.value = {}
  if (exportForm.password.length < TRANSFER_PASSWORD_MIN)
    return (exportErrors.value = { password: `Almeno ${TRANSFER_PASSWORD_MIN} caratteri.` })
  if (exportForm.password !== exportForm.repeat)
    return (exportErrors.value = { repeat: 'Le due password non coincidono.' })
  const today = new Date().toISOString().slice(0, 10)
  const path = await window.fic.chooseSavePath('transfer', `fatture-in-casa-archivio-${today}.ficbackup`)
  if (!path) return
  exporting.value = true
  try {
    const out = await callCore('backup.export', { path, password: exportForm.password })
    exportOpen.value = false
    toast.success(`Archivio salvato (${size(out.size)}).`, {
      action: { label: 'Mostra nella cartella', onClick: () => window.fic.showInFolder(out.path) },
    })
  } catch (err) {
    if (err instanceof CoreError && err.issues.length)
      exportErrors.value = Object.fromEntries(err.issues.map((i) => [i.path, i.message]))
    else toast.error(errorMessage(err))
  } finally {
    exporting.value = false
  }
}

const when = (iso: string | null) =>
  iso
    ? new Intl.DateTimeFormat('it-IT', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso))
    : '—'
/** "domani" per il giro di mezzanotte, altrimenti data e ora. */
function next(iso: string | null) {
  if (!iso) return '—'
  const d = new Date(iso)
  const t = new Date()
  const tomorrow = new Date(t.getFullYear(), t.getMonth(), t.getDate() + 1)
  return d.getTime() === tomorrow.getTime() ? 'domani' : when(iso)
}
function size(bytes: number | null) {
  if (bytes === null) return ''
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / 1024 / 1024).toLocaleString('it-IT', { maximumFractionDigits: 1 })} MB`
}
</script>

<template>
  <div class="mx-auto flex max-w-6xl flex-col px-8 py-7">
    <header class="flex flex-col gap-1 pb-6">
      <h1 class="text-2xl font-semibold tracking-tight">Backup</h1>
      <p class="text-muted-foreground">
        Una copia cifrata di tutti i dati, ogni giorno, in una cartella fuori da questo computer: un disco
        esterno o una cartella sincronizzata nel cloud (iCloud Drive, OneDrive, Dropbox, Google Drive).
      </p>
    </header>

    <Alert v-if="loadError" variant="destructive">
      <CircleAlertIcon />
      <AlertTitle>Non riesco a leggere le impostazioni</AlertTitle>
      <AlertDescription>{{ loadError }}</AlertDescription>
    </Alert>
    <Skeleton v-else-if="!settings" class="h-96 w-full" />

    <template v-else>
      <FormSection
        title="Backup automatico"
        description="Ogni giorno, alla prima occasione con l'app aperta (anche solo nella barra). Si salva a parte."
      >
        <Alert v-if="settings.state === 'ok'">
          <CircleCheckIcon class="text-status-success" />
          <AlertTitle>Ultimo backup: {{ when(settings.lastBackupAt) }}</AlertTitle>
          <AlertDescription>
            {{ settings.lastBackupFile }} · {{ size(settings.lastBackupSize) }}. Il prossimo:
            {{ next(settings.nextBackupAt) }}.
          </AlertDescription>
        </Alert>
        <Alert v-else-if="settings.state === 'error'" variant="destructive">
          <CircleAlertIcon />
          <AlertTitle>Ultimo backup non riuscito ({{ when(settings.lastErrorAt) }})</AlertTitle>
          <AlertDescription>{{ settings.lastError }} Riprovo fra un'ora.</AlertDescription>
        </Alert>
        <Alert v-else-if="settings.state === 'old'">
          <CircleAlertIcon class="text-status-warning" />
          <AlertTitle>{{ settings.lastBackupAt ? 'Backup vecchio' : 'Ancora nessun backup' }}</AlertTitle>
          <AlertDescription>
            {{
              settings.lastBackupAt
                ? `L'ultimo è del ${when(settings.lastBackupAt)}, più di ${BACKUP_OLD_DAYS} giorni fa: controlla che la cartella sia raggiungibile.`
                : 'Il primo backup parte fra un minuto, oppure subito con «Esegui ora».'
            }}
          </AlertDescription>
        </Alert>
        <Alert v-else-if="settings.state === 'not_configured'">
          <DatabaseBackupIcon class="text-status-warning" />
          <AlertTitle>Scegli dove salvare i backup</AlertTitle>
          <AlertDescription>
            Senza backup, un disco guasto o un computer rubato significano perdere fatture e registri.
          </AlertDescription>
        </Alert>

        <Field orientation="horizontal">
          <FieldContent>
            <FieldLabel :for="`${id}-enabled`">Backup automatico ogni giorno</FieldLabel>
            <FieldDescription>Spegnerlo è sconsigliato: «Cose da fare» lo ricorderà.</FieldDescription>
          </FieldContent>
          <Switch :id="`${id}-enabled`" v-model="form.enabled" />
        </Field>

        <Field :data-invalid="Boolean(formErrors.folder) || undefined" class="gap-1.5">
          <FieldLabel :for="`${id}-folder`">Cartella dei backup</FieldLabel>
          <div class="flex gap-2">
            <Input
              :id="`${id}-folder`"
              :model-value="form.folder ?? ''"
              readonly
              placeholder="Nessuna cartella scelta"
              class="selectable"
            />
            <Button type="button" variant="outline" @click="chooseFolder">
              <FolderOpenIcon data-icon="inline-start" />Scegli…
            </Button>
          </div>
          <FieldError v-if="formErrors.folder" :errors="[formErrors.folder]" />
          <FieldDescription v-else>
            I file sono cifrati: anche in una cartella nel cloud nessuno può leggerli senza la chiave di
            recupero.
          </FieldDescription>
        </Field>

        <div class="grid max-w-md grid-cols-2 gap-4">
          <Field class="gap-1.5">
            <FieldLabel :for="`${id}-daily`">Giorni da tenere</FieldLabel>
            <Input :id="`${id}-daily`" v-model.number="form.keepDaily" type="number" min="1" max="365" />
          </Field>
          <Field class="gap-1.5">
            <FieldLabel :for="`${id}-monthly`">Mesi da tenere</FieldLabel>
            <Input :id="`${id}-monthly`" v-model.number="form.keepMonthly" type="number" min="0" max="120" />
          </Field>
        </div>
        <p class="-mt-2 text-[13px] text-muted-foreground">
          Si tiene un backup per ognuno degli ultimi giorni e uno per ognuno degli ultimi mesi; quelli più
          vecchi si cancellano. I backup manuali restano sempre.
        </p>

        <div class="flex flex-wrap gap-2">
          <Button type="button" :disabled="!dirty || saving" @click="save">
            <Spinner v-if="saving" data-icon="inline-start" />Salva
          </Button>
          <Button
            type="button"
            variant="outline"
            :disabled="running || !settings.folder || dirty"
            :title="dirty ? 'Prima salva le modifiche' : undefined"
            @click="runNow"
          >
            <Spinner v-if="running" data-icon="inline-start" />
            <DatabaseBackupIcon v-else data-icon="inline-start" />Esegui ora
          </Button>
        </div>
      </FormSection>

      <FormSection
        title="Chiave di recupero"
        description="Apre i backup su un altro computer, se questo si guasta. Senza, i backup non servono a nulla."
      >
        <p
          v-if="settings.recoveryKeyConfirmed"
          class="flex items-center gap-1.5 text-[13px] text-status-success"
        >
          <CircleCheckIcon class="size-4" aria-hidden="true" />Chiave annotata e confermata.
        </p>
        <Alert v-else>
          <CircleAlertIcon class="text-status-warning" />
          <AlertTitle>Annota la chiave di recupero</AlertTitle>
          <AlertDescription>
            Scrivila su carta o in un gestore di password, lontano da questo computer. Poi riscrivila qui
            sotto per confermare.
          </AlertDescription>
        </Alert>

        <div v-if="recoveryKey" class="flex flex-col gap-3">
          <div class="flex items-center gap-3">
            <code
              class="selectable rounded-md border bg-muted px-4 py-2.5 font-mono text-lg tracking-wider tabular"
              aria-label="Chiave di recupero"
              >{{ recoveryKey }}</code
            >
            <Button type="button" variant="outline" size="sm" @click="copyKey">
              <CopyIcon data-icon="inline-start" />Copia
            </Button>
          </div>
          <form
            v-if="!settings.recoveryKeyConfirmed"
            class="flex max-w-xl items-start gap-2"
            @submit.prevent="confirmRecovery"
          >
            <Field :data-invalid="Boolean(confirmError) || undefined" class="flex-1 gap-1.5">
              <FieldLabel :for="`${id}-confirm`">Riscrivi la chiave per confermare</FieldLabel>
              <Input :id="`${id}-confirm`" v-model="confirmKey" autocomplete="off" spellcheck="false" />
              <FieldError :errors="confirmError ? [confirmError] : []" />
            </Field>
            <Button type="submit" class="mt-[1.375rem]" :disabled="!confirmKey">Conferma</Button>
          </form>
        </div>
        <Button v-else type="button" variant="outline" class="self-start" @click="showKey">
          <EyeIcon data-icon="inline-start" />Mostra la chiave
        </Button>
      </FormSection>

      <FormSection
        title="Backup nella cartella"
        description="I più recenti in cima. Ripristinare sostituisce i dati attuali, che restano da parte."
      >
        <p v-if="!settings.files.length" class="text-[13px] text-muted-foreground">
          {{ settings.folder ? 'Nessun backup nella cartella.' : 'Scegli prima la cartella.' }}
        </p>
        <Table v-else class="table-fixed">
          <colgroup>
            <col />
            <col class="w-28" />
            <col class="w-24" />
            <col class="w-56" />
          </colgroup>
          <TableHeader>
            <TableRow class="hover:bg-transparent">
              <TableHead class="text-xs text-muted-foreground">Data</TableHead>
              <TableHead class="text-xs text-muted-foreground">Tipo</TableHead>
              <TableHead class="text-right text-xs text-muted-foreground">Dimensione</TableHead>
              <TableHead><span class="sr-only">Azioni</span></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow v-for="f in settings.files.slice(0, 20)" :key="f.fileName" class="hover:bg-transparent">
              <TableCell class="tabular">{{ when(f.createdAt) }}</TableCell>
              <TableCell>
                <StatusBadge v-if="f.kind === 'manual'" kind="unchanged" label="Manuale" />
                <span v-else class="text-[13px] text-muted-foreground">Automatico</span>
              </TableCell>
              <TableCell class="text-right tabular">{{ size(f.size) }}</TableCell>
              <TableCell class="text-right">
                <Button variant="ghost" size="sm" @click="reveal(f.path)">Mostra</Button>
                <Button variant="outline" size="sm" @click="restoreFrom(f.path)">
                  <RotateCcwIcon data-icon="inline-start" />Ripristina
                </Button>
              </TableCell>
            </TableRow>
          </TableBody>
        </Table>
        <Button type="button" variant="outline" class="self-start" @click="pickRestore">
          <RotateCcwIcon data-icon="inline-start" />Ripristina da un altro file…
        </Button>
      </FormSection>

      <FormSection
        title="Nuovo computer"
        description="Per spostare tutto su un altro computer: un archivio unico protetto da una password scelta da te."
      >
        <ol class="flex max-w-2xl list-decimal flex-col gap-1 pl-5 text-[13px]">
          <li>
            Qui: «Esporta l'archivio», scegli una password e salva il file su una chiavetta o nel cloud.
          </li>
          <li>
            Sul nuovo computer: installa Fatture in Casa e, al primo avvio, scegli «Ripristina da un backup».
          </li>
          <li>
            Scegli il file e scrivi la password: ritrovi documenti, anagrafiche, impostazioni e file
            originali.
          </li>
        </ol>
        <Button type="button" variant="outline" class="self-start" @click="startExport">
          <LaptopIcon data-icon="inline-start" />Esporta l'archivio…
        </Button>
      </FormSection>
    </template>

    <RestoreDialog v-model:open="restoreOpen" :path="restorePath" />

    <Dialog v-model:open="exportOpen">
      <DialogContent class="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Esporta l'archivio</DialogTitle>
          <DialogDescription>
            Servirà per aprirlo sul nuovo computer. Non si può recuperare: se la dimentichi, l'archivio è
            inutile.
          </DialogDescription>
        </DialogHeader>
        <form class="flex flex-col gap-4" @submit.prevent="doExport">
          <Field :data-invalid="Boolean(exportErrors.password) || undefined" class="gap-1.5">
            <FieldLabel :for="`${id}-pw`">Password</FieldLabel>
            <Input
              :id="`${id}-pw`"
              v-model="exportForm.password"
              type="password"
              autocomplete="new-password"
            />
            <FieldError v-if="exportErrors.password" :errors="[exportErrors.password]" />
            <FieldDescription v-else
              >Almeno {{ TRANSFER_PASSWORD_MIN }} caratteri; meglio una frase.</FieldDescription
            >
          </Field>
          <Field :data-invalid="Boolean(exportErrors.repeat) || undefined" class="gap-1.5">
            <FieldLabel :for="`${id}-pw2`">Ripeti la password</FieldLabel>
            <Input
              :id="`${id}-pw2`"
              v-model="exportForm.repeat"
              type="password"
              autocomplete="new-password"
            />
            <FieldError :errors="exportErrors.repeat ? [exportErrors.repeat] : []" />
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" @click="exportOpen = false">Annulla</Button>
            <Button type="submit" :disabled="exporting">
              <Spinner v-if="exporting" data-icon="inline-start" />Scegli dove salvare…
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  </div>
</template>
