<!--
SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
import { Button } from '@/components/ui/button'
import { callCore, errorMessage } from '@/lib/core'
import type { LegalStorage } from '@fic/shared'
import { ArchiveIcon, CircleCheckIcon } from '@lucide/vue'
import { shallowRef } from 'vue'
import { toast } from 'vue-sonner'

/**
 * Conservazione a norma (SPECS §22). Le fatture elettroniche vanno conservate per 10 anni: l'app indica il servizio
 * gratuito dell'Agenzia delle Entrate. Come promemoria (in "Cose da fare") resta finché non si conferma; "Più tardi"
 * lo nasconde fino al prossimo avvio dell'app. Nei Dati azienda mostra lo stato e "Ritira la conferma".
 */
const props = defineProps<{ reminder?: boolean }>()
const DISMISS_KEY = 'fic-conservazione-piu-tardi'

const state = shallowRef<LegalStorage>()
const hidden = shallowRef(props.reminder ? sessionStorage.getItem(DISMISS_KEY) === '1' : false)
void callCore('legalStorage.get')
  .then((s) => (state.value = s))
  .catch(() => {})

async function set(method: 'ade' | 'other' | null) {
  try {
    state.value = await callCore('legalStorage.set', { method })
    toast.success(method ? 'Conservazione a norma confermata.' : 'Conferma ritirata.')
  } catch (err) {
    toast.error(errorMessage(err))
  }
}
function later() {
  sessionStorage.setItem(DISMISS_KEY, '1')
  hidden.value = true
}
const when = (iso: string | null) =>
  iso ? new Intl.DateTimeFormat('it-IT', { dateStyle: 'long' }).format(new Date(iso)) : ''
</script>

<template>
  <section
    v-if="state && !(reminder && (state.method || hidden))"
    :class="reminder ? 'flex flex-col gap-3 rounded-lg border p-4' : 'flex flex-col gap-3'"
    aria-labelledby="legal-title"
  >
    <h2 v-if="reminder" id="legal-title" class="flex items-center gap-2 text-base font-semibold">
      <ArchiveIcon class="size-4 text-muted-foreground" aria-hidden="true" />Conserva le fatture elettroniche
      per 10 anni
    </h2>
    <span v-else id="legal-title" class="sr-only">Conservazione a norma</span>

    <p v-if="state.method" class="flex items-center gap-1.5 text-[13px] text-status-success">
      <CircleCheckIcon class="size-4" aria-hidden="true" />
      {{
        state.method === 'ade'
          ? "Aderito al servizio gratuito dell'Agenzia delle Entrate"
          : 'Usi un altro servizio di conservazione'
      }}<template v-if="state.confirmedAt"> (confermato il {{ when(state.confirmedAt) }})</template>.
    </p>
    <template v-if="!state.method || !reminder">
      <p class="max-w-2xl text-[13px]">
        La legge chiede di conservare le fatture elettroniche, emesse e ricevute, per 10 anni. L'Agenzia delle
        Entrate offre un servizio gratuito che conserva quelle passate dallo SdI: basta aderire una volta.
      </p>
      <ol class="flex max-w-2xl list-decimal flex-col gap-1 pl-5 text-[13px]">
        <li>Accedi al portale «Fatture e Corrispettivi» dell'Agenzia delle Entrate con SPID, CIE o CNS.</li>
        <li>
          Apri «Fatturazione elettronica e Conservazione», poi «Conservazione» e «Adesione al servizio».
        </li>
        <li>
          Leggi e accetta l'accordo di servizio. Dura tre anni: alla scadenza si rinnova dallo stesso portale.
        </li>
        <li>Torna qui e conferma.</li>
      </ol>
    </template>
    <div class="flex flex-wrap gap-2">
      <template v-if="!state.method">
        <Button size="sm" @click="set('ade')">Ho aderito</Button>
        <Button size="sm" variant="outline" @click="set('other')">Uso un altro servizio</Button>
        <Button v-if="reminder" size="sm" variant="ghost" @click="later">Più tardi</Button>
      </template>
      <Button v-else-if="!reminder" size="sm" variant="ghost" @click="set(null)">Ritira la conferma</Button>
    </div>
  </section>
</template>
