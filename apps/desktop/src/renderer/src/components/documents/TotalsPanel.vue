<!--
SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
import { Separator } from '@/components/ui/separator'
import { formatDecimal, formatEuro, WELFARE_FUNDS, type WelfareFund } from '@fic/shared'
import { computed } from 'vue'

export interface PanelTotals {
  taxable: string
  tax: string
  total: string
  net: string
  welfareAmount: string | null
  withholdingAmount: string | null
  vatSummary: { rate: string; nature: string | null; taxable: string; tax: string }[]
}

const props = defineProps<{
  totals: PanelTotals
  currency: string
  welfare?: { type: WelfareFund; rate: string } | null
  withholdingRate?: string | null
  eurTotal?: string | null
  exchange?: { rate: string; date: string | null } | null
}>()

const money = (v: string) => formatEuro(v, props.currency)
// Mai togliere zeri a mano: "20" diventerebbe "2". formatDecimal toglie solo quelli dopo la virgola.
const pct = (v: string) => `${formatDecimal(v)}%`
const welfareLabel = computed(() =>
  props.welfare
    ? props.welfare.type === 'TC22'
      ? `Rivalsa INPS ${pct(props.welfare.rate)}`
      : `${WELFARE_FUNDS[props.welfare.type].label} ${pct(props.welfare.rate)}`
    : '',
)
const hasWithholding = computed(
  () => props.totals.withholdingAmount !== null && props.totals.withholdingAmount !== '0.00',
)
</script>

<template>
  <dl class="flex flex-col gap-1.5 text-sm tabular">
    <div v-if="totals.welfareAmount" class="flex justify-between gap-4">
      <dt class="text-muted-foreground">{{ welfareLabel }}</dt>
      <dd>{{ money(totals.welfareAmount) }}</dd>
    </div>
    <div class="flex justify-between gap-4">
      <dt class="text-muted-foreground">Imponibile</dt>
      <dd>{{ money(totals.taxable) }}</dd>
    </div>
    <div
      v-for="row in totals.vatSummary"
      :key="`${row.rate}-${row.nature}`"
      class="flex justify-between gap-4"
    >
      <dt class="text-muted-foreground">
        <template v-if="Number(row.rate) > 0">IVA {{ pct(row.rate) }} su {{ money(row.taxable) }}</template>
        <template v-else
          >Senza IVA<template v-if="row.nature"> ({{ row.nature }})</template> su
          {{ money(row.taxable) }}</template
        >
      </dt>
      <dd>{{ money(row.tax) }}</dd>
    </div>
    <Separator class="my-1" />
    <div class="flex justify-between gap-4 text-base font-semibold">
      <dt>Totale</dt>
      <dd>{{ money(totals.total) }}</dd>
    </div>
    <template v-if="hasWithholding">
      <div class="flex justify-between gap-4">
        <dt class="text-muted-foreground">
          Ritenuta d'acconto {{ withholdingRate ? pct(withholdingRate) : '' }}
        </dt>
        <dd>−{{ money(totals.withholdingAmount!) }}</dd>
      </div>
      <div class="flex justify-between gap-4 font-semibold">
        <dt>Netto a pagare</dt>
        <dd>{{ money(totals.net) }}</dd>
      </div>
    </template>
    <div
      v-if="currency !== 'EUR'"
      class="mt-1 flex flex-col gap-0.5 rounded-md bg-muted px-3 py-2 text-[13px]"
    >
      <div class="flex justify-between gap-4">
        <span class="text-muted-foreground">Totale in euro</span>
        <span>{{ eurTotal ? formatEuro(eurTotal) : 'Cambio mancante' }}</span>
      </div>
      <span v-if="exchange" class="text-muted-foreground">
        1 EUR = {{ exchange.rate.replace('.', ',') }} {{ currency }}
        <template v-if="exchange.date"> ({{ exchange.date.split('-').reverse().join('/') }})</template>
      </span>
    </div>
  </dl>
</template>
