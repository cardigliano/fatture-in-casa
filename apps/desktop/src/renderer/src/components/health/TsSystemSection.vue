<!--
SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
import StatusBadge from '@/components/StatusBadge.vue'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { callCore, CoreError, errorMessage } from '@/lib/core'
import type { TsEnvironment, TsSettings } from '@fic/shared'
import { ExternalLinkIcon, FileUpIcon, Undo2Icon } from '@lucide/vue'
import { computed, reactive, shallowRef, useId } from 'vue'
import { toast } from 'vue-sonner'

/**
 * Sistema › Sistema TS (SPECS §18, §23): ambiente e indirizzo del servizio, certificato SanitelCF con scadenza,
 * sostituzione e ripristino di quello incluso.
 */
const settings = shallowRef<TsSettings>()
const form = reactive<{ environment: TsEnvironment; endpoint: string }>({
  environment: 'production',
  endpoint: '',
})
const error = shallowRef<string | null>(null)
const busy = shallowRef<'connection' | 'cert' | null>(null)
const endpointId = useId()

function apply(s: TsSettings) {
  settings.value = s
  Object.assign(form, { environment: s.environment, endpoint: s.endpoint ?? '' })
}
void callCore('ts.settings').then(apply)

const dirty = computed(
  () =>
    settings.value &&
    (form.environment !== settings.value.environment ||
      (form.endpoint.trim() || null) !== settings.value.endpoint),
)
const day = (iso: string) => new Intl.DateTimeFormat('it-IT', { dateStyle: 'long' }).format(new Date(iso))
const cert = computed(() => settings.value?.certificate)

async function saveConnection() {
  busy.value = 'connection'
  error.value = null
  try {
    apply(
      await callCore('ts.saveConnection', { environment: form.environment, endpoint: form.endpoint || null }),
    )
    toast.success('Collegamento al Sistema TS salvato.')
  } catch (err) {
    if (err instanceof CoreError && err.issues.length) error.value = err.issues[0]?.message ?? null
    else toast.error(errorMessage(err))
  } finally {
    busy.value = null
  }
}

async function setCertificate(reset: boolean) {
  const path = reset ? null : (await window.fic.pickFiles('certificate'))[0]
  if (path === undefined) return
  busy.value = 'cert'
  try {
    apply(await callCore('ts.setCertificate', { path }))
    toast.success(
      reset ? "Torna in uso il certificato incluso nell'app." : 'Certificato SanitelCF aggiornato.',
    )
  } catch (err) {
    toast.error(errorMessage(err))
  } finally {
    busy.value = null
  }
}
</script>

<template>
  <div v-if="settings && cert" class="flex flex-col gap-6">
    <div class="flex flex-col gap-3">
      <h3 class="text-[13px] font-semibold">Certificato SanitelCF</h3>
      <dl class="grid grid-cols-[auto_1fr] items-center gap-x-6 gap-y-1.5 text-[13px]">
        <dt class="text-muted-foreground">Stato</dt>
        <dd>
          <StatusBadge
            :kind="
              cert.state === 'ok' ? 'ts_accepted' : cert.state === 'expiring' ? 'overdue' : 'ts_rejected'
            "
            :label="
              cert.state === 'ok'
                ? 'Valido'
                : cert.state === 'expiring'
                  ? `Scade fra ${cert.daysLeft} giorni`
                  : 'Scaduto: invii bloccati'
            "
          />
        </dd>
        <dt class="text-muted-foreground">Valido fino al</dt>
        <dd class="tabular">{{ day(cert.validTo) }}</dd>
        <dt class="text-muted-foreground">Emesso da</dt>
        <dd>{{ cert.issuer }}</dd>
        <dt class="text-muted-foreground">Origine</dt>
        <dd>{{ cert.source === 'bundled' ? "Incluso nell'app" : 'Caricato da te' }}</dd>
      </dl>
      <p v-if="cert.state !== 'ok'" class="text-[13px] text-muted-foreground">
        Scarica il kit aggiornato dal portale del Sistema TS (Spese sanitarie › Documenti e specifiche
        tecniche › Strumenti per lo sviluppo) e carica il file SanitelCF.cer: non serve aggiornare l'app.
      </p>
      <div class="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          :disabled="busy !== null"
          @click="setCertificate(false)"
        >
          <Spinner v-if="busy === 'cert'" data-icon="inline-start" />
          <FileUpIcon v-else data-icon="inline-start" />Carica un certificato
        </Button>
        <Button
          v-if="cert.source === 'custom'"
          type="button"
          variant="ghost"
          size="sm"
          :disabled="busy !== null"
          @click="setCertificate(true)"
        >
          <Undo2Icon data-icon="inline-start" />Usa quello incluso
        </Button>
        <Button as-child variant="ghost" size="sm">
          <a
            href="https://sistemats1.sanita.finanze.it/portale/spese-sanitarie/documenti-e-specifiche-tecniche-strumenti-per-lo-sviluppo"
            target="_blank"
            rel="noopener"
            ><ExternalLinkIcon data-icon="inline-start" />Portale del Sistema TS</a
          >
        </Button>
      </div>
    </div>

    <div class="flex flex-col gap-3 border-t pt-6">
      <h3 class="text-[13px] font-semibold">Ambiente</h3>
      <ToggleGroup
        v-model="form.environment"
        type="single"
        variant="outline"
        size="sm"
        aria-label="Ambiente del Sistema TS"
        class="self-start"
        @update:model-value="(v) => v || (form.environment = settings!.environment)"
      >
        <ToggleGroupItem value="production" class="px-3">Produzione</ToggleGroupItem>
        <ToggleGroupItem value="test" class="px-3">Test</ToggleGroupItem>
      </ToggleGroup>
      <p v-if="form.environment === 'test'" class="text-[13px] text-status-warning">
        In test gli invii non arrivano all'Agenzia delle Entrate. Servono le credenziali di prova del kit.
      </p>
      <Field :data-invalid="Boolean(error) || undefined" class="max-w-2xl gap-1.5">
        <FieldLabel :for="endpointId">Indirizzo del servizio</FieldLabel>
        <Input
          :id="endpointId"
          v-model="form.endpoint"
          :placeholder="form.environment === settings.environment ? settings.defaultEndpoint : ''"
          spellcheck="false"
          :aria-invalid="Boolean(error) || undefined"
        />
        <FieldDescription v-if="!error">Vuoto: quello ufficiale dell'ambiente scelto.</FieldDescription>
        <FieldError :errors="error ? [error] : []" />
      </Field>
      <Button
        type="button"
        variant="outline"
        size="sm"
        class="self-start"
        :disabled="!dirty || busy !== null"
        @click="saveConnection"
      >
        <Spinner v-if="busy === 'connection'" data-icon="inline-start" />Salva
      </Button>
    </div>
  </div>
</template>
