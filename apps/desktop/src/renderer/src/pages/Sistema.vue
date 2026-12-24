<!--
SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
import FormSection from '@/components/FormSection.vue'
import KeyProtectionSection from '@/components/KeyProtectionSection.vue'
import LicenseSection from '@/components/legal/LicenseSection.vue'
import StatusBadge from '@/components/StatusBadge.vue'
import TsSystemSection from '@/components/health/TsSystemSection.vue'
import { useCompany } from '@/composables/useCompany'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { callCore, errorMessage } from '@/lib/core'
import {
  SCHEDULED_JOBS,
  type BackupSettings,
  type EmailSettings,
  type LookupStatus,
  type SdiSettings,
  type SystemInfo,
  type SystemStatus,
} from '@fic/shared'
import { CircleAlertIcon, FolderOpenIcon, RefreshCwIcon, RotateCcwIcon, Trash2Icon } from '@lucide/vue'
import { shallowRef } from 'vue'
import { toast } from 'vue-sonner'

/**
 * Impostazioni › Sistema (SPECS §23, adattati): app e dati, lavori pianificati, coda degli invii, backup, email,
 * PEC, Sistema TS, dati pubblici e log.
 */
const { features } = useCompany()
const status = shallowRef<LookupStatus>()
const sdi = shallowRef<SdiSettings>()
void callCore('sdi.settings').then((v) => (sdi.value = v))
const info = shallowRef<SystemInfo>()
const system = shallowRef<SystemStatus>()
const backup = shallowRef<BackupSettings>()
const email = shallowRef<EmailSettings>()
const log = shallowRef<{ lines: string[]; path: string }>()
async function loadSystem() {
  ;[info.value, system.value, backup.value, email.value, log.value] = await Promise.all([
    callCore('system.info'),
    callCore('system.status'),
    callCore('backup.settings'),
    callCore('email.settings'),
    callCore('system.log'),
  ])
}
void loadSystem().catch((err: unknown) => (error.value = errorMessage(err)))

async function retryEmail(emailId: number) {
  try {
    await callCore('email.retry', { emailId })
    toast.success('Email rimessa in coda.')
    await loadSystem()
  } catch (err) {
    toast.error(errorMessage(err))
  }
}
async function deleteEmail(emailId: number) {
  try {
    await callCore('email.delete', { emailId })
    toast.success('Email eliminata dalla coda.')
    await loadSystem()
  } catch (err) {
    toast.error(errorMessage(err))
  }
}
const openLogs = () => window.fic.openLogs()
const plural = (n: number, one: string, many: string) =>
  `${n.toLocaleString('it-IT')} ${n === 1 ? one : many}`
const QUEUE_LABELS = { sdi: 'SdI', ts: 'Sistema TS', email: 'Email' } as const
const error = shallowRef<string | null>(null)
const updating = shallowRef<string | null>(null)

const LABELS = {
  istat: { title: 'Comuni italiani', source: 'ISTAT', schedule: 'ogni mese, il giorno 2' },
  indicepa: { title: 'Enti e uffici pubblici', source: 'IndicePA (AgID)', schedule: 'ogni giorno alle 5:30' },
} as const

async function load() {
  try {
    status.value = await callCore('lookups.status')
  } catch (err) {
    error.value = errorMessage(err)
  }
}
void load()

const when = (iso: string | null) =>
  iso
    ? new Intl.DateTimeFormat('it-IT', {
        dateStyle: 'medium',
        timeStyle: iso.length > 10 ? 'short' : undefined,
      }).format(new Date(iso))
    : '—'

async function update(name: 'istat' | 'indicepa') {
  updating.value = name
  try {
    status.value = await callCore('lookups.update', { name })
    toast.success(`${LABELS[name].title}: dati aggiornati.`)
  } catch (err) {
    toast.error(errorMessage(err))
    await load()
  } finally {
    updating.value = null
  }
}
</script>

<template>
  <div class="mx-auto flex max-w-6xl flex-col px-8 py-7">
    <header class="flex flex-col gap-1 pb-6">
      <h1 class="text-2xl font-semibold tracking-tight">Sistema</h1>
      <p class="text-muted-foreground">
        Stato dell'app e dei lavori che fa da sola. Le operazioni fatte sono nel
        <RouterLink to="/impostazioni/registro" class="text-primary hover:underline"
          >Registro attività</RouterLink
        >.
      </p>
    </header>

    <FormSection title="App e dati" description="Versione, cartella dei dati e protezione del database.">
      <dl v-if="info && system" class="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5 text-[13px]">
        <dt class="text-muted-foreground">Versione</dt>
        <dd class="tabular">{{ info.appVersion }} · schema del database {{ info.schemaVersion }}</dd>
        <dt class="text-muted-foreground">Cartella dei dati</dt>
        <dd class="selectable break-all">{{ info.dataDir }}</dd>
        <dt class="text-muted-foreground">Database</dt>
        <dd :class="info.dbEncrypted ? '' : 'text-status-danger'">
          {{ info.dbEncrypted ? 'Cifrato (SQLCipher)' : 'Non cifrato (solo sviluppo)' }}
        </dd>
        <dt class="text-muted-foreground">Contenuto</dt>
        <dd class="tabular">
          {{ plural(system.counts.documents, 'documento emesso', 'documenti emessi') }},
          {{ plural(system.counts.contacts, 'anagrafica', 'anagrafiche') }}
        </dd>
        <dt class="text-muted-foreground">Backup</dt>
        <dd>
          <template v-if="backup?.state === 'ok'">Ultimo il {{ when(backup.lastBackupAt) }}</template>
          <span v-else-if="backup?.state === 'error'" class="text-status-danger"
            >Non riuscito: {{ backup.lastError }}</span
          >
          <span v-else-if="backup?.state === 'not_configured'" class="text-status-warning">Da impostare</span>
          <span v-else-if="backup?.state === 'disabled'" class="text-status-warning">Spento</span>
          <span v-else class="text-status-warning">Vecchio o mai fatto</span>
          · <RouterLink to="/impostazioni/backup" class="text-primary hover:underline">Backup</RouterLink>
        </dd>
        <dt class="text-muted-foreground">Email ai clienti</dt>
        <dd>
          <template v-if="email?.account?.verifiedAt"
            >{{ email.account.address }}, provato il {{ when(email.account.verifiedAt) }}</template
          >
          <span v-else class="text-muted-foreground">Account non configurato o non provato</span>
          · <RouterLink to="/azienda" class="text-primary hover:underline">Dati azienda</RouterLink>
        </dd>
      </dl>
      <Skeleton v-else class="h-32 w-full" />
    </FormSection>

    <FormSection
      title="Licenza"
      description="Copyright, licenza del programma, componenti inclusi e avvertenze d'uso."
    >
      <LicenseSection :version="info?.appVersion" />
    </FormSection>

    <FormSection
      title="Protezione dei dati"
      description="Chi può aprire i dati su questo computer: portachiavi del sistema o blocco con password."
    >
      <KeyProtectionSection />
    </FormSection>

    <FormSection
      title="Lavori pianificati"
      description="Partono da soli mentre l'app è aperta, anche solo nella barra. Quelli saltati ripartono all'avvio."
    >
      <Table v-if="system" class="table-fixed">
        <colgroup>
          <col />
          <col class="w-44" />
          <col class="w-44" />
        </colgroup>
        <TableHeader>
          <TableRow class="hover:bg-transparent">
            <TableHead class="text-xs text-muted-foreground">Lavoro</TableHead>
            <TableHead class="text-xs text-muted-foreground">Ultimo giro</TableHead>
            <TableHead class="text-xs text-muted-foreground">Prossimo</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow v-for="r in system.scheduled" :key="r.name" class="hover:bg-transparent">
            <TableCell class="whitespace-normal">
              <div class="font-medium">{{ SCHEDULED_JOBS[r.name].label }}</div>
              <div class="text-xs text-muted-foreground">
                {{ r.active ? SCHEDULED_JOBS[r.name].frequency : 'Spento' }}
              </div>
              <div
                v-if="r.active && r.lastError"
                class="mt-1 flex items-start gap-1.5 text-xs text-status-danger"
              >
                <CircleAlertIcon class="mt-px size-3.5 shrink-0" aria-hidden="true" />
                <span>{{ r.lastError }}</span>
              </div>
            </TableCell>
            <TableCell class="align-top tabular">{{ r.active ? when(r.lastRunAt) : '—' }}</TableCell>
            <TableCell class="align-top tabular">{{ r.active ? when(r.nextRunAt) : '—' }}</TableCell>
          </TableRow>
        </TableBody>
      </Table>
    </FormSection>

    <FormSection
      title="Coda degli invii"
      description="Invii in attesa o non riusciti verso SdI, Sistema TS e clienti. Gli altri si gestiscono dal documento."
    >
      <p v-if="system && !system.queue.length" class="text-[13px] text-muted-foreground">
        Nessun invio in attesa o non riuscito.
      </p>
      <Table v-else-if="system" class="table-fixed">
        <colgroup>
          <col class="w-36" />
          <col />
          <col class="w-52" />
        </colgroup>
        <TableHeader>
          <TableRow class="hover:bg-transparent">
            <TableHead class="text-xs text-muted-foreground">Stato</TableHead>
            <TableHead class="text-xs text-muted-foreground">Invio</TableHead>
            <TableHead><span class="sr-only">Azioni</span></TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow v-for="q in system.queue" :key="`${q.queue}-${q.id}`" class="hover:bg-transparent">
            <TableCell class="align-top">
              <StatusBadge
                :kind="q.status === 'queued' ? 'sdi_queued' : 'error'"
                :label="`${QUEUE_LABELS[q.queue]}: ${q.status === 'queued' ? 'in coda' : 'non riuscito'}`"
              />
            </TableCell>
            <TableCell class="whitespace-normal">
              <RouterLink v-if="q.link" :to="q.link" class="font-medium hover:underline">{{
                q.title
              }}</RouterLink>
              <span v-else class="font-medium">{{ q.title }}</span>
              <div class="text-[13px] text-muted-foreground tabular">{{ when(q.at) }}</div>
              <div v-if="q.error" class="text-[13px] text-status-danger">{{ q.error }}</div>
            </TableCell>
            <TableCell class="align-top text-right">
              <template v-if="q.actions">
                <Button variant="ghost" size="sm" @click="deleteEmail(q.id)">
                  <Trash2Icon data-icon="inline-start" />Elimina
                </Button>
                <Button variant="outline" size="sm" @click="retryEmail(q.id)">
                  <RotateCcwIcon data-icon="inline-start" />Riprova
                </Button>
              </template>
            </TableCell>
          </TableRow>
        </TableBody>
      </Table>
    </FormSection>

    <FormSection
      title="PEC e SdI"
      description="Stato della casella PEC usata per inviare e ricevere le fatture."
    >
      <p v-if="!sdi" class="text-[13px] text-muted-foreground">…</p>
      <p v-else-if="sdi.channel === 'manual'" class="text-[13px]">
        Canale manuale: le fatture si caricano sul portale Fatture e Corrispettivi.
      </p>
      <p v-else-if="!sdi.pec?.verifiedAt" class="text-[13px] text-status-warning">
        PEC non verificata: le fatture non partono finché non la verifichi.
        <RouterLink to="/azienda" class="text-primary hover:underline">Vai a Dati azienda</RouterLink>
      </p>
      <dl v-else class="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5 text-[13px]">
        <dt class="text-muted-foreground">Casella</dt>
        <dd class="selectable">{{ sdi.pec.address }}</dd>
        <dt class="text-muted-foreground">Verificata</dt>
        <dd class="tabular">{{ when(sdi.pec.verifiedAt) }}</dd>
        <dt class="text-muted-foreground">Ultima lettura</dt>
        <dd class="tabular">{{ when(sdi.pec.lastPollAt) }} · ogni 10 minuti</dd>
        <dt class="text-muted-foreground">Indirizzo SdI</dt>
        <dd>{{ sdi.pec.sdiAddress ?? 'sdi01@pec.fatturapa.it (primo invio)' }}</dd>
        <template v-if="sdi.pec.lastError">
          <dt class="text-status-danger">Ultimo errore</dt>
          <dd class="text-status-danger">{{ when(sdi.pec.lastErrorAt) }}: {{ sdi.pec.lastError }}</dd>
        </template>
      </dl>
    </FormSection>

    <FormSection
      v-if="features?.healthInvoices"
      title="Sistema TS"
      description="Collegamento al Sistema Tessera Sanitaria e certificato per cifrare i dati riservati."
    >
      <TsSystemSection />
    </FormSection>

    <FormSection
      title="Dati pubblici"
      description="Comuni ed enti pubblici per i suggerimenti nei moduli. L'app ne include una copia e li aggiorna da sola."
    >
      <Alert v-if="error" variant="destructive">
        <CircleAlertIcon />
        <AlertTitle>Non riesco a leggere lo stato</AlertTitle>
        <AlertDescription>{{ error }}</AlertDescription>
      </Alert>
      <Skeleton v-else-if="!status" class="h-28 w-full" />
      <template v-else>
        <Table>
          <TableHeader>
            <TableRow class="hover:bg-transparent">
              <TableHead class="text-xs text-muted-foreground">Dati</TableHead>
              <TableHead class="text-right text-xs text-muted-foreground">Voci</TableHead>
              <TableHead class="text-xs text-muted-foreground">Aggiornati</TableHead>
              <TableHead class="sr-only">Azioni</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow v-for="d in status.datasets" :key="d.name" class="hover:bg-transparent">
              <TableCell class="whitespace-normal">
                <div class="font-medium">{{ LABELS[d.name].title }}</div>
                <div class="text-xs text-muted-foreground">
                  {{ LABELS[d.name].source }}, licenza CC BY 4.0 · {{ LABELS[d.name].schedule }}
                </div>
                <div v-if="d.lastError" class="mt-1 flex items-start gap-1.5 text-xs text-status-danger">
                  <CircleAlertIcon class="mt-px size-3.5 shrink-0" aria-hidden="true" />
                  <span>Ultimo tentativo ({{ when(d.lastAttempt) }}) non riuscito: {{ d.lastError }}</span>
                </div>
              </TableCell>
              <TableCell class="text-right tabular">{{ d.rows.toLocaleString('it-IT') }}</TableCell>
              <TableCell class="tabular">
                {{ when(d.sourceDate) }}
                <div class="text-xs text-muted-foreground">
                  {{
                    d.origin === 'bundled'
                      ? "copia inclusa nell'app"
                      : d.origin === 'download'
                        ? 'scaricati'
                        : 'mai caricati'
                  }}
                </div>
              </TableCell>
              <TableCell class="text-right">
                <Button
                  variant="outline"
                  size="sm"
                  :disabled="!status.downloads || updating !== null"
                  :title="status.downloads ? undefined : 'Download disattivati (FIC_OFFLINE o servizi finti)'"
                  @click="update(d.name)"
                >
                  <Spinner v-if="updating === d.name" data-icon="inline-start" />
                  <RefreshCwIcon v-else data-icon="inline-start" />
                  Aggiorna ora
                </Button>
              </TableCell>
            </TableRow>
          </TableBody>
        </Table>
      </template>
    </FormSection>
    <FormSection title="Log" description="Le ultime righe del registro tecnico, utili per l'assistenza.">
      <pre
        v-if="log?.lines.length"
        class="selectable max-h-72 overflow-auto rounded-md border bg-muted px-3 py-2 font-mono text-[11px] leading-relaxed whitespace-pre-wrap"
        >{{ log.lines.slice(-80).join('\n') }}</pre>
      <p v-else class="text-[13px] text-muted-foreground">Il log è vuoto.</p>
      <Button type="button" variant="outline" class="self-start" @click="openLogs">
        <FolderOpenIcon data-icon="inline-start" />Apri la cartella dei log
      </Button>
    </FormSection>
  </div>
</template>
