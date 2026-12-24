<!--
SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'
import { useDebounced } from '@/composables/useDebounced'
import { callCore } from '@/lib/core'
import { cn } from '@/lib/utils'
import type { MunicipalityHit } from '@fic/shared'
import {
  ComboboxAnchor,
  ComboboxContent,
  ComboboxInput,
  ComboboxItem,
  ComboboxPortal,
  ComboboxRoot,
  ComboboxViewport,
} from 'reka-ui'
import { useField } from 'vee-validate'
import { computed, shallowRef, useId, watch } from 'vue'

/**
 * Comune con i suggerimenti dei comuni italiani (SPECS §6): scegliendone uno si compilano la provincia e,
 * se vuoto, il CAP. Per un indirizzo estero è un campo di testo normale.
 */
const props = withDefaults(
  defineProps<{ suggest: boolean; name?: string; provinceName?: string; postalCodeName?: string }>(),
  { name: 'city', provinceName: 'province', postalCodeName: 'postalCode' },
)

const id = useId()
const city = useField<string>(() => props.name, undefined, { validateOnValueUpdate: false })
const province = useField<string>(() => props.provinceName, undefined, { validateOnValueUpdate: false })
const postalCode = useField<string>(() => props.postalCodeName, undefined, { validateOnValueUpdate: false })
const invalid = computed(() => Boolean(city.errorMessage.value))

const open = shallowRef(false)
const results = shallowRef<MunicipalityHit[]>([])
const term = useDebounced('', 150)
/** Avviso dopo la scelta di un comune con più CAP. */
const checkCap = shallowRef(false)

function onInput(v: string) {
  city.handleChange(v, invalid.value)
  checkCap.value = false
  term.value = v
}

watch(term, async (t, _old, onCleanup) => {
  let stale = false
  onCleanup(() => (stale = true))
  if (!props.suggest || t.trim().length < 2) {
    results.value = []
    open.value = false
    return
  }
  const hits = await callCore('lookups.municipalities', { term: t })
  if (stale) return
  results.value = hits
  // Niente tendina se l'unico suggerimento è già quello scritto.
  open.value = hits.length > 0 && !(hits.length === 1 && hits[0]?.name === t)
})

function pick(value: unknown) {
  const m = value as MunicipalityHit | null
  if (!m) return
  city.handleChange(m.name, true)
  province.handleChange(m.province, true)
  if (!postalCode.value.value && m.postalCode) postalCode.handleChange(m.postalCode, true)
  checkCap.value = m.multiplePostalCodes
  open.value = false
}
</script>

<template>
  <Field :data-invalid="invalid || undefined" class="gap-1.5">
    <FieldLabel :for="id">Comune</FieldLabel>
    <ComboboxRoot
      v-model:open="open"
      :model-value="null"
      :ignore-filter="true"
      :reset-search-term-on-blur="false"
      :reset-search-term-on-select="false"
      :open-on-click="false"
      @update:model-value="pick"
    >
      <ComboboxAnchor as-child>
        <ComboboxInput
          :id="id"
          :model-value="city.value.value"
          :aria-invalid="invalid || undefined"
          autocomplete="off"
          spellcheck="false"
          :class="
            cn(
              'h-9 w-full min-w-0 rounded-md border border-input bg-transparent px-3 py-1 text-base shadow-xs transition-[color,box-shadow] outline-none placeholder:text-muted-foreground disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 md:text-sm',
              'focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50',
              'aria-invalid:border-destructive aria-invalid:ring-destructive/20',
            )
          "
          @update:model-value="onInput"
          @blur="city.handleBlur($event, true)"
        />
      </ComboboxAnchor>
      <ComboboxPortal>
        <ComboboxContent
          position="popper"
          :side-offset="4"
          align="start"
          class="z-50 w-(--reka-combobox-trigger-width) min-w-64 overflow-hidden rounded-md border bg-popover text-popover-foreground shadow-md"
        >
          <ComboboxViewport class="max-h-72 p-1">
            <ComboboxItem
              v-for="m in results"
              :key="`${m.name}-${m.province}`"
              :value="m"
              class="flex cursor-default items-baseline justify-between gap-3 rounded-sm px-2 py-1.5 text-sm outline-hidden select-none data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground"
            >
              <span class="truncate">{{ m.name }}</span>
              <span class="shrink-0 text-xs text-muted-foreground tabular"
                >{{ m.province }}{{ m.postalCode ? ` · ${m.postalCode}` : '' }}</span
              >
            </ComboboxItem>
          </ComboboxViewport>
          <p class="border-t px-3 py-1.5 text-xs text-muted-foreground">
            Fonti: ISTAT e IndicePA, licenza CC BY 4.0
          </p>
        </ComboboxContent>
      </ComboboxPortal>
    </ComboboxRoot>
    <FieldDescription v-if="checkCap && !invalid" class="text-status-warning">
      Questo comune ha più CAP: controlla che sia quello giusto.
    </FieldDescription>
    <FieldError :errors="city.errorMessage.value ? [city.errorMessage.value] : []" />
  </Field>
</template>
