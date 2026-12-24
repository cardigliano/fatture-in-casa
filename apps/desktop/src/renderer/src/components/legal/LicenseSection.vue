<!--
SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
import { Button } from '@/components/ui/button'
import { COPYRIGHT, loadLicense, loadThirdPartyNotices, SOURCE_URL } from '@/lib/legal'
import { ExternalLinkIcon, FileTextIcon, PackageIcon } from '@lucide/vue'
import { shallowRef } from 'vue'
import LegalTextDialog from './LegalTextDialog.vue'
import UsageNotices from './UsageNotices.vue'

/** Sistema › Licenza: le note legali che la GPL-3.0 chiede di mostrare nei programmi interattivi. */
defineProps<{ version?: string }>()

const licenseOpen = shallowRef(false)
const noticesOpen = shallowRef(false)
</script>

<template>
  <p class="text-sm">
    Fatture in Casa<template v-if="version"> {{ version }}</template> · {{ COPYRIGHT }}
  </p>
  <p class="max-w-2xl text-[13px]">
    Fatture in Casa è software libero: puoi ridistribuirlo e modificarlo secondo i termini della GNU General
    Public License versione 3. È distribuito senza alcuna garanzia, nei limiti consentiti dalla legge: i
    dettagli sono nella licenza.
  </p>
  <UsageNotices />
  <div class="flex flex-wrap gap-2">
    <Button type="button" variant="outline" size="sm" @click="licenseOpen = true">
      <FileTextIcon data-icon="inline-start" />Leggi la licenza
    </Button>
    <Button type="button" variant="outline" size="sm" @click="noticesOpen = true">
      <PackageIcon data-icon="inline-start" />Componenti di terze parti
    </Button>
    <Button as-child variant="ghost" size="sm">
      <a :href="SOURCE_URL" target="_blank" rel="noopener">
        <ExternalLinkIcon data-icon="inline-start" />Codice sorgente
      </a>
    </Button>
  </div>

  <LegalTextDialog
    v-model:open="licenseOpen"
    title="GNU General Public License versione 3"
    description="La licenza con cui è distribuito Fatture in Casa. Il testo ufficiale è in inglese."
    :load="loadLicense"
  />
  <LegalTextDialog
    v-model:open="noticesOpen"
    title="Componenti di terze parti"
    description="Librerie, schemi e dati inclusi nell'app, ciascuno con la propria licenza."
    :load="loadThirdPartyNotices"
  />
</template>
