<!--
SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
import { formatEuro, type YearFigures } from '@fic/shared'
import { computed } from 'vue'

const props = defineProps<{ figures: YearFigures }>()

const cells = computed(() => {
  const f = props.figures
  const hasOverdue = f.overdue !== '0.00'
  // Finché l'app non registra gli incassi, crediti e incassato non si possono calcolare: meglio un trattino.
  const pending = 'Arriva con la registrazione degli incassi'
  if (!f.receivablesAvailable)
    return [
      { label: 'Da incassare', value: '—', note: pending, warn: false },
      {
        label: `Fatturato ${f.year}`,
        value: formatEuro(f.revenue),
        note: 'Fatture meno note di credito',
        warn: false,
      },
      { label: `Incassato ${f.year}`, value: '—', note: pending, warn: false },
      {
        label: `Uscite ${f.year}`,
        value: formatEuro(f.expenses),
        note: 'Acquisti meno note di credito dei fornitori',
        warn: false,
      },
    ]
  return [
    {
      label: 'Da incassare',
      value: formatEuro(f.toCollect),
      note: hasOverdue ? `di cui ${formatEuro(f.overdue)} scaduti` : 'Niente di scaduto',
      warn: hasOverdue,
    },
    {
      label: `Fatturato ${f.year}`,
      value: formatEuro(f.revenue),
      note: 'Fatture meno note di credito',
      warn: false,
    },
    {
      label: `Incassato ${f.year}`,
      value: formatEuro(f.collected),
      note: 'Per data di incasso',
      warn: false,
    },
    {
      label: `Uscite ${f.year}`,
      value: formatEuro(f.expenses),
      note: 'Acquisti meno note di credito dei fornitori',
      warn: false,
    },
  ]
})
</script>

<template>
  <section aria-label="L'anno in corso" class="grid grid-cols-2 rounded-lg border xl:grid-cols-4">
    <div
      v-for="(cell, i) in cells"
      :key="cell.label"
      :class="[
        'flex flex-col gap-0.5 px-5 py-4',
        i % 2 === 0 ? 'border-r' : 'xl:border-r',
        i < 2 ? 'border-b xl:border-b-0' : '',
        i === cells.length - 1 ? 'xl:border-r-0' : '',
      ]"
    >
      <span class="text-[13px] font-medium text-muted-foreground">{{ cell.label }}</span>
      <span class="tabular selectable text-[22px] leading-tight font-semibold tracking-tight">{{
        cell.value
      }}</span>
      <span :class="['text-xs', cell.warn ? 'font-medium text-status-warning' : 'text-muted-foreground']">{{
        cell.note
      }}</span>
    </div>
  </section>
</template>
