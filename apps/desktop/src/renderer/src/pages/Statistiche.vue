<!--
SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
import ChartCard from '@/components/charts/ChartCard.vue'
import ColumnChart, { type ChartSeries } from '@/components/charts/ColumnChart.vue'
import StatusBadge, { type StatusKind } from '@/components/StatusBadge.vue'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { formatDate } from '@/composables/useDocumentKind'
import { callCore, errorMessage } from '@/lib/core'
import { formatEuro, PAYMENT_STATUS_LABELS, type Statistics } from '@fic/shared'
import { CircleAlertIcon } from '@lucide/vue'
import { computed, shallowRef, watch } from 'vue'

/**
 * Statistiche (SPECS §21). Importi in euro; i grafici sono colonne su un solo asse, ognuno con la sua tabella.
 * Colori: indaco (il colore dell'app), arancio e acqua, controllati con lo strumento della skill dataviz
 * (separazione per daltonismo 12,6; arancio e acqua sotto 3:1 sul bianco, da qui etichette e tabelle).
 */
const COLORS = { income: '#4f46e5', expenses: '#f47230', collected: '#00b894' }
const MONTHS = ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic']
const MONTHS_LONG = [
  'gennaio',
  'febbraio',
  'marzo',
  'aprile',
  'maggio',
  'giugno',
  'luglio',
  'agosto',
  'settembre',
  'ottobre',
  'novembre',
  'dicembre',
]

const year = shallowRef(new Date().getFullYear())
const stats = shallowRef<Statistics>()
const error = shallowRef<string | null>(null)
const basis = shallowRef<'taxable' | 'total'>('taxable')

watch(
  year,
  async (y, _o, onCleanup) => {
    let stale = false
    onCleanup(() => (stale = true))
    try {
      const s = await callCore('statistics.get', { year: y })
      if (!stale) {
        stats.value = s
        error.value = null
      }
    } catch (err) {
      if (!stale) error.value = errorMessage(err)
    }
  },
  { immediate: true },
)

// I numeri servono solo a disegnare; gli importi mostrati vengono dalle stringhe esatte.
const num = (s: string) => Number(s)
const euro = (v: number) => formatEuro(v.toFixed(2))
const s = computed(() => stats.value as Statistics)

function delta(cur: string, prev: string): string | null {
  const c = num(cur)
  const p = num(prev)
  if (!p) return null
  const pct = Math.round(((c - p) / Math.abs(p)) * 100)
  return `${pct > 0 ? '+' : pct < 0 ? '−' : ''}${Math.abs(pct)}% sul ${year.value - 1}`
}

// Entrate per anno: tutti gli anni con documenti, fino a quello in corso.
const yearlySeries = computed<ChartSeries[]>(() => [
  {
    key: 'income',
    name: 'Entrate',
    color: COLORS.income,
    kind: 'bar',
    values: s.value.yearly.map((r) => num(r.income[basis.value])),
  },
])
const yearlyDescription = computed(() => {
  const rows = s.value.yearly
  if (!rows.length) return ''
  const base = 'Fatture meno note di credito, per data del documento'
  if (rows.length === 1) return `${base}, nel ${rows[0]!.year}.`
  const best = rows.reduce((a, b) => (num(b.income[basis.value]) > num(a.income[basis.value]) ? b : a))
  const bestText = num(best.income[basis.value])
    ? ` Anno migliore: ${best.year} (${formatEuro(best.income[basis.value])}).`
    : ''
  return `${base}, dal ${rows[0]!.year} al ${rows.at(-1)!.year}.${bestText}`
})
/** Variazione sull'anno prima, per la tabella. */
function yearChange(i: number): string {
  const rows = s.value.yearly
  if (i === 0) return '—'
  const c = num(rows[i]!.income[basis.value])
  const p = num(rows[i - 1]!.income[basis.value])
  if (!p) return '—'
  const pct = Math.round(((c - p) / Math.abs(p)) * 100)
  return `${pct > 0 ? '+' : pct < 0 ? '−' : ''}${Math.abs(pct)}%`
}

const incomeSeries = computed<ChartSeries[]>(() => [
  {
    key: 'income',
    name: 'Entrate',
    color: COLORS.income,
    kind: 'bar',
    values: s.value.months.map((m) => num(m.income[basis.value])),
  },
  {
    key: 'expenses',
    name: 'Uscite',
    color: COLORS.expenses,
    kind: 'bar',
    values: s.value.months.map((m) => num(m.expenses[basis.value])),
  },
])
const revenueSeries = computed<ChartSeries[]>(() => [
  {
    key: 'revenue',
    name: 'Fatturato',
    color: COLORS.income,
    kind: 'bar',
    values: s.value.months.map((m) => num(m.income.taxable)),
  },
  {
    key: 'collected',
    name: 'Incassato',
    color: COLORS.collected,
    kind: 'line',
    values: s.value.months.map((m) => num(m.collected)),
  },
])
const forecastSeries = computed<ChartSeries[]>(() => [
  {
    key: 'forecast',
    name: 'Incassi attesi',
    color: COLORS.income,
    kind: 'bar',
    values: s.value.forecast.map((w) => num(w.amount)),
  },
])
const weekLabel = (iso: string) => iso.slice(8, 10) + '/' + iso.slice(5, 7)

const AGING_LABELS = {
  not_due: 'Non ancora scaduti',
  '1_30': 'Scaduti da 1–30 giorni',
  '31_60': 'Da 31–60 giorni',
  '61_90': 'Da 61–90 giorni',
  over_90: 'Da oltre 90 giorni',
} as const
const agingMax = computed(() => Math.max(1, ...s.value.aging.map((a) => num(a.amount))))

const STATUS_BADGE: Record<Statistics['statuses'][number]['status'], { kind: StatusKind; label: string }> = {
  unpaid: { kind: 'sdi_to_send', label: PAYMENT_STATUS_LABELS.unpaid },
  partially_paid: { kind: 'sdi_sent', label: PAYMENT_STATUS_LABELS.partially_paid },
  overdue: { kind: 'overdue', label: PAYMENT_STATUS_LABELS.overdue },
  paid: { kind: 'sdi_delivered', label: PAYMENT_STATUS_LABELS.paid },
  credited: { kind: 'unchanged', label: PAYMENT_STATUS_LABELS.credited },
  draft: { kind: 'draft', label: 'Bozze' },
  credit_note: { kind: 'imported', label: 'Note di credito' },
}
/** Giorni medi dalla fattura all'incasso e ritardo sulla scadenza, accanto al grafico degli incassi. */
const collectionTimes = computed(() => {
  const x = stats.value
  if (!x || x.dso === null) return ''
  const giorni = (n: number) => `${n} ${n === 1 ? 'giorno' : 'giorni'}`
  const delay =
    x.averageDelay !== null && x.averageDelay > 0
      ? `, ${giorni(x.averageDelay)} di ritardo medio sulla scadenza`
      : ', in media entro la scadenza'
  return ` In media incassi ${giorni(x.dso)} dopo la fattura${delay}.`
})
</script>

<template>
  <div class="mx-auto flex max-w-6xl flex-col gap-6 px-8 py-7">
    <header class="flex flex-wrap items-end gap-3">
      <div class="flex min-w-0 flex-1 flex-col gap-1">
        <h1 class="text-2xl font-semibold tracking-tight">Statistiche</h1>
        <p class="text-muted-foreground">Importi in euro, dai documenti emessi e registrati.</p>
      </div>
      <Select :model-value="String(year)" @update:model-value="(v) => (year = Number(v))">
        <SelectTrigger class="w-32" aria-label="Anno"><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectGroup>
            <SelectItem v-for="y in stats?.years ?? [year]" :key="y" :value="String(y)">{{ y }}</SelectItem>
          </SelectGroup>
        </SelectContent>
      </Select>
    </header>

    <Alert v-if="error" variant="destructive">
      <CircleAlertIcon />
      <AlertTitle>Non riesco a calcolare le statistiche</AlertTitle>
      <AlertDescription>{{ error }}</AlertDescription>
    </Alert>
    <Skeleton v-else-if="!stats" class="h-96 w-full" />

    <template v-else>
      <Alert v-if="s.excludedWithoutRate">
        <CircleAlertIcon />
        <AlertTitle>
          {{
            s.excludedWithoutRate === 1
              ? '1 documento in valuta escluso'
              : `${s.excludedWithoutRate} documenti in valuta esclusi`
          }}
        </AlertTitle>
        <AlertDescription
          >Manca il cambio: inseriscilo dal dettaglio del documento per contarlo.</AlertDescription
        >
      </Alert>

      <!-- Le cifre dell'anno -->
      <dl class="grid grid-cols-2 divide-x divide-y rounded-lg border lg:grid-cols-4 lg:divide-y-0">
        <div class="flex flex-col gap-1 p-4">
          <dt class="text-[13px] text-muted-foreground">Fatturato netto</dt>
          <dd class="text-[22px] font-semibold tracking-tight">{{ formatEuro(s.income.taxable) }}</dd>
          <dd class="text-xs text-muted-foreground">
            {{ delta(s.income.taxable, s.previousIncome.taxable) ?? `Lordo ${formatEuro(s.income.total)}` }}
          </dd>
        </div>
        <div class="flex flex-col gap-1 p-4">
          <dt class="text-[13px] text-muted-foreground">Incassato</dt>
          <dd class="text-[22px] font-semibold tracking-tight">{{ formatEuro(s.collected) }}</dd>
          <dd class="text-xs text-muted-foreground">
            {{ delta(s.collected, s.previousCollected) ?? 'Per data di incasso' }}
          </dd>
        </div>
        <div class="flex flex-col gap-1 p-4">
          <dt class="text-[13px] text-muted-foreground">Da incassare</dt>
          <dd class="text-[22px] font-semibold tracking-tight">{{ formatEuro(s.receivables.open) }}</dd>
          <dd
            :class="['text-xs', num(s.receivables.overdue) ? 'text-status-warning' : 'text-muted-foreground']"
          >
            {{
              num(s.receivables.overdue)
                ? `di cui scaduti ${formatEuro(s.receivables.overdue)}`
                : 'Niente di scaduto'
            }}
          </dd>
        </div>
        <div class="flex flex-col gap-1 p-4">
          <dt class="text-[13px] text-muted-foreground">Uscite</dt>
          <dd class="text-[22px] font-semibold tracking-tight">{{ formatEuro(s.expenses.taxable) }}</dd>
          <dd class="text-xs text-muted-foreground">
            {{
              delta(s.expenses.taxable, s.previousExpenses.taxable) ?? `Lordo ${formatEuro(s.expenses.total)}`
            }}
          </dd>
        </div>
      </dl>

      <ChartCard
        title="Entrate e uscite per mese"
        :description="`Entrate ${formatEuro(s.income[basis])} (${s.year - 1}: ${formatEuro(s.previousIncome[basis])}) · uscite ${formatEuro(s.expenses[basis])} (${s.year - 1}: ${formatEuro(s.previousExpenses[basis])})`"
      >
        <template #actions>
          <ToggleGroup
            v-model="basis"
            type="single"
            variant="outline"
            size="sm"
            aria-label="Importi"
            @update:model-value="(v) => v || (basis = 'taxable')"
          >
            <ToggleGroupItem value="taxable" class="px-3 text-xs">Imponibile</ToggleGroupItem>
            <ToggleGroupItem value="total" class="px-3 text-xs">IVA inclusa</ToggleGroupItem>
          </ToggleGroup>
        </template>
        <ColumnChart
          :labels="MONTHS"
          :long-labels="MONTHS_LONG.map((m) => `${m} ${s.year}`)"
          :series="incomeSeries"
          :format="euro"
          summary="Entrate e uscite per mese"
        />
        <template #table>
          <Table>
            <TableHeader>
              <TableRow class="hover:bg-transparent">
                <TableHead class="text-xs text-muted-foreground">Mese</TableHead>
                <TableHead class="text-right text-xs text-muted-foreground">Entrate</TableHead>
                <TableHead class="text-right text-xs text-muted-foreground">Uscite</TableHead>
                <TableHead class="text-right text-xs text-muted-foreground"
                  >Entrate {{ s.year - 1 }}</TableHead
                >
              </TableRow>
            </TableHeader>
            <TableBody>
              <TableRow v-for="m in s.months" :key="m.month" class="hover:bg-transparent">
                <TableCell class="capitalize">{{ MONTHS_LONG[m.month - 1] }}</TableCell>
                <TableCell class="text-right tabular">{{ formatEuro(m.income[basis]) }}</TableCell>
                <TableCell class="text-right tabular">{{ formatEuro(m.expenses[basis]) }}</TableCell>
                <TableCell class="text-right tabular text-muted-foreground">{{
                  formatEuro(m.previousIncome[basis])
                }}</TableCell>
              </TableRow>
            </TableBody>
          </Table>
        </template>
      </ChartCard>
      <ChartCard
        title="Fatturato e incassato"
        :description="`Imponibile fatturato per data della fattura, incassi per data di incasso.${collectionTimes}`"
      >
        <ColumnChart
          :labels="MONTHS"
          :long-labels="MONTHS_LONG.map((m) => `${m} ${s.year}`)"
          :series="revenueSeries"
          :format="euro"
          summary="Fatturato e incassato per mese"
        />
        <template #table>
          <Table>
            <TableHeader>
              <TableRow class="hover:bg-transparent">
                <TableHead class="text-xs text-muted-foreground">Mese</TableHead>
                <TableHead class="text-right text-xs text-muted-foreground">Fatturato</TableHead>
                <TableHead class="text-right text-xs text-muted-foreground">Incassato</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              <TableRow v-for="m in s.months" :key="m.month" class="hover:bg-transparent">
                <TableCell class="capitalize">{{ MONTHS_LONG[m.month - 1] }}</TableCell>
                <TableCell class="text-right tabular">{{ formatEuro(m.income.taxable) }}</TableCell>
                <TableCell class="text-right tabular">{{ formatEuro(m.collected) }}</TableCell>
              </TableRow>
            </TableBody>
          </Table>
        </template>
      </ChartCard>

      <div class="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section
          v-for="[title, rows] in [
            ['Clienti principali', s.topCustomers],
            ['Fornitori principali', s.topSuppliers],
          ] as const"
          :key="title"
          class="flex min-w-0 flex-col gap-3 rounded-lg border p-4"
        >
          <h2 class="text-[15px] font-semibold">{{ title }}</h2>
          <p v-if="!rows.length" class="text-[13px] text-muted-foreground">Nessun documento nell'anno.</p>
          <Table v-else class="table-fixed">
            <TableBody>
              <TableRow v-for="r in rows" :key="r.name" class="hover:bg-transparent">
                <TableCell class="truncate">
                  <RouterLink
                    v-if="r.contactId"
                    :to="`/anagrafiche/${r.contactId}`"
                    class="hover:underline"
                    >{{ r.name }}</RouterLink
                  >
                  <span v-else>{{ r.name }}</span>
                </TableCell>
                <TableCell class="w-32 text-right tabular">{{ formatEuro(r.taxable) }}</TableCell>
              </TableRow>
            </TableBody>
          </Table>
        </section>
      </div>

      <div class="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section class="flex min-w-0 flex-col gap-3 rounded-lg border p-4" aria-labelledby="aging-title">
          <div class="flex flex-col gap-0.5">
            <h2 id="aging-title" class="text-[15px] font-semibold">Anzianità dei crediti</h2>
            <p class="text-[13px] text-muted-foreground">
              Residui ancora da incassare oggi, per giorni dalla scadenza.
            </p>
          </div>
          <ul class="flex flex-col gap-2.5">
            <li
              v-for="a in s.aging"
              :key="a.bucket"
              class="grid grid-cols-[10.5rem_1fr_6.5rem] items-center gap-3 text-[13px]"
            >
              <span class="text-muted-foreground">{{ AGING_LABELS[a.bucket] }}</span>
              <span class="h-2 rounded-full bg-muted" aria-hidden="true">
                <span
                  class="block h-2 rounded-full"
                  :style="{ width: `${(num(a.amount) / agingMax) * 100}%`, background: COLORS.income }"
                />
              </span>
              <span class="text-right tabular">{{ formatEuro(a.amount) }}</span>
            </li>
          </ul>
        </section>

        <section class="flex min-w-0 flex-col gap-3 rounded-lg border p-4" aria-labelledby="status-title">
          <div class="flex flex-col gap-0.5">
            <h2 id="status-title" class="text-[15px] font-semibold">Fatture del {{ s.year }}</h2>
            <p class="text-[13px] text-muted-foreground">
              Per stato di pagamento, più bozze e note di credito.
            </p>
          </div>
          <p v-if="!s.statuses.length" class="text-[13px] text-muted-foreground">
            Nessuna fattura nell'anno.
          </p>
          <Table v-else>
            <TableBody>
              <TableRow v-for="r in s.statuses" :key="r.status" class="hover:bg-transparent">
                <TableCell
                  ><StatusBadge :kind="STATUS_BADGE[r.status].kind" :label="STATUS_BADGE[r.status].label"
                /></TableCell>
                <TableCell class="text-right tabular text-muted-foreground">{{ r.count }}</TableCell>
                <TableCell class="w-32 text-right tabular">{{ formatEuro(r.amount) }}</TableCell>
              </TableRow>
            </TableBody>
          </Table>
          <p class="text-xs text-muted-foreground">
            Ritenute d'acconto subite {{ formatEuro(s.withholdings.suffered) }} · ritenute sugli acquisti
            {{ formatEuro(s.withholdings.onPurchases) }}
          </p>
        </section>
      </div>

      <ChartCard
        title="Previsione di cassa · 12 settimane"
        description="Ogni scadenza è spostata del ritardo medio del cliente; quello già scaduto è nella settimana corrente."
      >
        <ColumnChart
          :labels="s.forecast.map((w) => weekLabel(w.weekStart))"
          :long-labels="s.forecast.map((w) => `Settimana del ${formatDate(w.weekStart)}`)"
          :series="forecastSeries"
          :format="euro"
          :height="200"
          summary="Incassi attesi per settimana"
        />
        <template #table>
          <Table>
            <TableHeader>
              <TableRow class="hover:bg-transparent">
                <TableHead class="text-xs text-muted-foreground">Settimana dal</TableHead>
                <TableHead class="text-right text-xs text-muted-foreground">Fatture</TableHead>
                <TableHead class="text-right text-xs text-muted-foreground">Incassi attesi</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              <TableRow v-for="w in s.forecast" :key="w.weekStart" class="hover:bg-transparent">
                <TableCell class="tabular">{{ formatDate(w.weekStart) }}</TableCell>
                <TableCell class="text-right tabular">{{ w.count }}</TableCell>
                <TableCell class="text-right tabular">{{ formatEuro(w.amount) }}</TableCell>
              </TableRow>
            </TableBody>
          </Table>
        </template>
      </ChartCard>

      <ChartCard title="Entrate per anno" :description="yearlyDescription">
        <template #actions>
          <ToggleGroup
            v-model="basis"
            type="single"
            variant="outline"
            size="sm"
            aria-label="Importi delle entrate per anno"
            @update:model-value="(v) => v || (basis = 'taxable')"
          >
            <ToggleGroupItem value="taxable" class="px-3 text-xs">Imponibile</ToggleGroupItem>
            <ToggleGroupItem value="total" class="px-3 text-xs">IVA inclusa</ToggleGroupItem>
          </ToggleGroup>
        </template>
        <ColumnChart
          :labels="s.yearly.map((r) => String(r.year))"
          :series="yearlySeries"
          :format="euro"
          summary="Entrate per anno"
        />
        <template #table>
          <Table>
            <TableHeader>
              <TableRow class="hover:bg-transparent">
                <TableHead class="text-xs text-muted-foreground">Anno</TableHead>
                <TableHead class="text-right text-xs text-muted-foreground">Entrate</TableHead>
                <TableHead class="text-right text-xs text-muted-foreground">Sull'anno prima</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              <TableRow v-for="(r, i) in s.yearly" :key="r.year" class="hover:bg-transparent">
                <TableCell class="tabular">{{ r.year }}</TableCell>
                <TableCell class="text-right tabular">{{ formatEuro(r.income[basis]) }}</TableCell>
                <TableCell class="text-right tabular text-muted-foreground">{{ yearChange(i) }}</TableCell>
              </TableRow>
            </TableBody>
          </Table>
        </template>
      </ChartCard>
    </template>
  </div>
</template>
