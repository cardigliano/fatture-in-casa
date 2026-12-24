<!--
SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
import { Button } from '@/components/ui/button'
import {
  Combobox,
  ComboboxAnchor,
  ComboboxEmpty,
  ComboboxGroup,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxTrigger,
} from '@/components/ui/combobox'
import { useDebounced } from '@/composables/useDebounced'
import { callCore, errorMessage } from '@/lib/core'
import { formatDecimal, type Product } from '@fic/shared'
import { PackageIcon, PlusIcon } from '@lucide/vue'
import { shallowRef, watch } from 'vue'

/** Scelta da Prodotti/Servizi, con ricerca nel core. Ogni scelta è un'azione: non resta selezionato nulla. */
defineProps<{ currency: string }>()
const emit = defineEmits<{ pick: [product: Product] }>()

const open = shallowRef(false)
const term = shallowRef('')
const search = useDebounced('', 200)
watch(term, (v) => (search.value = v))
const results = shallowRef<Product[]>([])
const error = shallowRef<string | null>(null)

watch([search, open], async ([s, isOpen], _old, onCleanup) => {
  if (!isOpen) return
  let stale = false
  onCleanup(() => (stale = true))
  try {
    const r = await callCore('products.list', { search: s, pageSize: 30 })
    if (stale) return
    results.value = r.items
    error.value = null
  } catch (err) {
    if (!stale) error.value = errorMessage(err)
  }
})

function pick(v: unknown) {
  if (!v) return
  emit('pick', v as Product)
  open.value = false
  term.value = ''
}
</script>

<template>
  <Combobox v-model:open="open" :model-value="null" :ignore-filter="true" by="id" @update:model-value="pick">
    <ComboboxAnchor as-child class="w-auto">
      <ComboboxTrigger as-child>
        <Button type="button" variant="outline" size="sm" aria-label="Aggiungi da Prodotti/Servizi">
          <PackageIcon data-icon="inline-start" />
          Aggiungi da Prodotti/Servizi
        </Button>
      </ComboboxTrigger>
    </ComboboxAnchor>
    <!-- Senza animazione di chiusura: riaperto subito per un'altra riga, reka lascerebbe il riquadro nascosto agli
         screen reader. -->
    <ComboboxList align="start" class="w-96 data-[state=closed]:animate-none!">
      <ComboboxInput v-model="term" placeholder="Cerca per nome o descrizione…" />
      <p v-if="error" class="p-3 text-[13px] text-destructive">{{ error }}</p>
      <ComboboxEmpty v-else class="py-4 text-center text-[13px] text-muted-foreground">
        {{ search ? 'Nessun prodotto o servizio trovato.' : 'Ancora nessun prodotto o servizio.' }}
      </ComboboxEmpty>
      <ComboboxGroup class="max-h-72 overflow-y-auto p-1">
        <ComboboxItem v-for="p in results" :key="p.id" :value="p" class="items-start">
          <div class="flex min-w-0 flex-1 flex-col">
            <span class="truncate font-medium">{{ p.name }}</span>
            <span v-if="p.description" class="truncate text-xs text-muted-foreground">{{
              p.description
            }}</span>
          </div>
          <span class="tabular">€ {{ formatDecimal(p.unitPrice, 2) }}</span>
        </ComboboxItem>
      </ComboboxGroup>
      <p v-if="currency !== 'EUR'" class="border-t px-3 py-2 text-xs text-muted-foreground">
        I prezzi salvati sono in euro: il prezzo in {{ currency }} si scrive nella riga.
      </p>
      <div class="border-t p-1">
        <Button as-child variant="ghost" size="sm" class="w-full justify-start">
          <RouterLink to="/prodotti/nuovo">
            <PlusIcon data-icon="inline-start" />
            Nuovo prodotto o servizio
          </RouterLink>
        </Button>
      </div>
    </ComboboxList>
  </Combobox>
</template>
