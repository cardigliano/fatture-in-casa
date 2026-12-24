<!--
SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { useDebounced } from '@/composables/useDebounced'
import { callCore, errorMessage } from '@/lib/core'
import type { PaOfficeHit } from '@fic/shared'
import { LandmarkIcon, SearchIcon } from '@lucide/vue'
import { shallowRef, watch } from 'vue'

/**
 * Ricerca nell'Indice PA (SPECS §6): uffici che ricevono fatture elettroniche, per ente, ufficio, comune,
 * codice fiscale o codice ufficio, anche combinati ("comune milano ragioneria").
 */
const emit = defineEmits<{ pick: [office: PaOfficeHit] }>()
// Il dialogo non ha un elemento proprio: classi e attributi vanno al pulsante.
defineOptions({ inheritAttrs: false })

const open = shallowRef(false)
const text = shallowRef('')
const term = useDebounced('', 200)
const results = shallowRef<PaOfficeHit[] | null>(null)
const error = shallowRef<string | null>(null)

watch(text, (v) => (term.value = v))
watch(term, async (t, _old, onCleanup) => {
  let stale = false
  onCleanup(() => (stale = true))
  if (t.trim().length < 2) return void (results.value = null)
  try {
    const hits = await callCore('lookups.paOffices', { term: t })
    if (!stale) {
      results.value = hits
      error.value = null
    }
  } catch (err) {
    if (!stale) error.value = errorMessage(err)
  }
})

const year = (iso: string) => iso.slice(0, 4)

function choose(o: PaOfficeHit) {
  emit('pick', o)
  open.value = false
}
</script>

<template>
  <Dialog v-model:open="open">
    <DialogTrigger as-child>
      <Button v-bind="$attrs" type="button" variant="outline" size="sm">
        <LandmarkIcon data-icon="inline-start" />Cerca nell'Indice PA
      </Button>
    </DialogTrigger>
    <DialogContent class="flex max-h-[80vh] flex-col gap-3 sm:max-w-2xl">
      <DialogHeader>
        <DialogTitle>Cerca nell'Indice PA</DialogTitle>
        <DialogDescription>
          Scrivi ente, ufficio, comune, codice fiscale o codice ufficio, anche insieme: per esempio «comune
          bologna ragioneria».
        </DialogDescription>
      </DialogHeader>
      <div class="relative">
        <SearchIcon
          class="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden="true"
        />
        <Input v-model="text" class="pl-9" aria-label="Cerca un ufficio PA" autofocus spellcheck="false" />
      </div>

      <p v-if="error" class="text-sm text-destructive">{{ error }}</p>
      <p v-else-if="results === null" class="py-6 text-center text-[13px] text-muted-foreground">
        Scrivi almeno due lettere.
      </p>
      <p v-else-if="!results.length" class="py-6 text-center text-[13px] text-muted-foreground">
        Nessun ufficio trovato. Prova con meno parole o con il codice fiscale dell'ente.
      </p>
      <ul v-else class="-mx-2 min-h-0 flex-1 overflow-y-auto" aria-label="Uffici trovati">
        <li v-for="o in results" :key="o.officeCode">
          <button
            type="button"
            class="flex w-full flex-col gap-0.5 rounded-md px-3 py-2 text-left hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
            @click="choose(o)"
          >
            <span class="text-sm font-medium">{{ o.entityName }}</span>
            <span class="text-[13px]">{{ o.officeName }}</span>
            <span class="text-xs text-muted-foreground tabular">
              Codice {{ o.officeCode }} · C.F. {{ o.taxCode }}
              <template v-if="o.city"> · {{ o.city }} ({{ o.province }})</template>
              <template v-if="o.invoicingSince"> · fatture dal {{ year(o.invoicingSince) }}</template>
            </span>
          </button>
        </li>
      </ul>
      <p class="border-t pt-2 text-xs text-muted-foreground">Fonte: IndicePA (AgID), licenza CC BY 4.0</p>
    </DialogContent>
  </Dialog>
</template>
