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
  ComboboxItemIndicator,
  ComboboxList,
  ComboboxTrigger,
} from '@/components/ui/combobox'
import { useDebounced } from '@/composables/useDebounced'
import { callCore } from '@/lib/core'
import type { Contact } from '@fic/shared'
import { CheckIcon, ChevronsUpDownIcon, PlusIcon } from '@lucide/vue'
import { computed, shallowRef, watch } from 'vue'

/** Scelta del cliente con ricerca nel core: nessun limite sul numero di anagrafiche (SPECS §27). */
const model = defineModel<Contact | null>({ required: true })
const props = defineProps<{ role: 'customers' | 'suppliers'; invalid?: boolean; id?: string }>()

const placeholder = computed(() => (props.role === 'customers' ? 'Scegli il cliente' : 'Scegli il fornitore'))
const open = shallowRef(false)
const term = shallowRef('')
const search = useDebounced('', 200)
watch(term, (v) => (search.value = v))
const results = shallowRef<Contact[]>([])

watch(
  [search, open],
  async ([s, isOpen], _old, onCleanup) => {
    if (!isOpen) return
    let stale = false
    onCleanup(() => (stale = true))
    const r = await callCore('contacts.list', { search: s, role: props.role, pageSize: 30 })
    if (!stale) results.value = r.items
  },
  { immediate: true },
)
</script>

<template>
  <Combobox v-model="model" v-model:open="open" :ignore-filter="true" by="id">
    <ComboboxAnchor as-child class="w-full">
      <ComboboxTrigger as-child>
        <!-- Etichetta esplicita: reka metterebbe "Show popup", in inglese e senza il nome del cliente. -->
        <Button
          :id="id"
          :aria-label="
            model ? `${role === 'customers' ? 'Cliente' : 'Fornitore'}: ${model.displayName}` : placeholder
          "
          variant="outline"
          class="w-full justify-between font-normal"
          :aria-invalid="invalid || undefined"
        >
          <span :class="['truncate', model ? '' : 'text-muted-foreground']">
            {{
              model ? model.displayName : role === 'customers' ? 'Scegli il cliente…' : 'Scegli il fornitore…'
            }}
          </span>
          <ChevronsUpDownIcon data-icon="inline-end" class="opacity-50" />
        </Button>
      </ComboboxTrigger>
    </ComboboxAnchor>
    <ComboboxList class="w-(--reka-combobox-trigger-width) min-w-80">
      <ComboboxInput v-model="term" placeholder="Cerca per nome, partita IVA, comune…" />
      <ComboboxEmpty class="py-4 text-center text-[13px] text-muted-foreground"
        >Nessuna anagrafica trovata.</ComboboxEmpty
      >
      <ComboboxGroup class="max-h-72 overflow-y-auto p-1">
        <ComboboxItem v-for="c in results" :key="c.id" :value="c" class="items-start">
          <div class="flex min-w-0 flex-1 flex-col">
            <span class="truncate font-medium">{{ c.displayName }}</span>
            <span class="truncate text-xs text-muted-foreground">
              {{ [c.vatNumber || c.taxCode, c.city].filter(Boolean).join(' · ') }}
            </span>
          </div>
          <ComboboxItemIndicator><CheckIcon /></ComboboxItemIndicator>
        </ComboboxItem>
      </ComboboxGroup>
      <div class="border-t p-1">
        <Button as-child variant="ghost" size="sm" class="w-full justify-start">
          <RouterLink to="/anagrafiche/nuova">
            <PlusIcon data-icon="inline-start" />
            Nuova anagrafica
          </RouterLink>
        </Button>
      </div>
    </ComboboxList>
  </Combobox>
</template>
