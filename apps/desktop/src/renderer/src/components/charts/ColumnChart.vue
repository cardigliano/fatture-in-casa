<!--
SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
import { useElementSize } from '@vueuse/core'
import { computed, shallowRef, useId, useTemplateRef } from 'vue'

/**
 * Colonne (e una linea, sullo stesso asse) in SVG. Specifiche della skill dataviz: colonne al massimo 24px con
 * l'estremo dei dati arrotondato a 4px, 2px di spazio fra colonne vicine, linea 2px con marcatori 8px e anello del
 * colore di fondo, griglia sottile e recessiva, un solo asse. Passando sopra (o con il tasto Tab) un riferimento
 * verticale e un riquadro con i valori della colonna.
 */
export interface ChartSeries {
  key: string
  name: string
  color: string
  kind: 'bar' | 'line'
  values: number[]
}

const props = withDefaults(
  defineProps<{
    labels: string[]
    /** Etichette lunghe per il riquadro (es. "marzo 2026"); predefinite: labels. */
    longLabels?: string[]
    series: ChartSeries[]
    format: (v: number) => string
    height?: number
    /** Descrizione del grafico per chi usa uno screen reader. */
    summary: string
  }>(),
  { height: 240, longLabels: undefined },
)

const root = useTemplateRef<HTMLElement>('root')
const { width } = useElementSize(root)
const id = useId()
const hover = shallowRef<number | null>(null)

const M = { top: 12, right: 8, bottom: 26, left: 56 }
const plotW = computed(() => Math.max(0, width.value - M.left - M.right))
const plotH = computed(() => props.height - M.top - M.bottom)
const n = computed(() => props.labels.length)
const band = computed(() => (n.value ? plotW.value / n.value : 0))

/** Scala con valori "puliti" (1, 2, 2,5, 5 × 10^k) e quattro intervalli. */
const scale = computed(() => {
  const all = props.series.flatMap((s) => s.values)
  const max = Math.max(0, ...all)
  const min = Math.min(0, ...all)
  const span = max - min || 1
  const raw = span / 4
  const pow = 10 ** Math.floor(Math.log10(raw))
  const step = ([1, 2, 2.5, 5, 10].find((m) => m * pow >= raw) ?? 10) * pow
  const lo = Math.floor(min / step) * step
  const hi = Math.ceil(max / step) * step || step
  const ticks: number[] = []
  for (let v = lo; v <= hi + step / 2; v += step) ticks.push(Math.round(v * 100) / 100)
  return { lo, hi, ticks }
})
const y = (v: number) =>
  M.top + plotH.value - ((v - scale.value.lo) / (scale.value.hi - scale.value.lo)) * plotH.value
const axis = new Intl.NumberFormat('it-IT', { notation: 'compact', maximumFractionDigits: 1 })

const bars = computed(() => props.series.filter((s) => s.kind === 'bar'))
const lines = computed(() => props.series.filter((s) => s.kind === 'line'))
const barW = computed(() => {
  const k = bars.value.length || 1
  return Math.max(2, Math.min(24, (band.value * 0.72 - (k - 1) * 2) / k))
})

/** Colonna con l'estremo dei dati arrotondato e la base squadrata. */
function barPath(i: number, s: number, v: number): string {
  const k = bars.value.length
  const group = k * barW.value + (k - 1) * 2
  const x = M.left + i * band.value + (band.value - group) / 2 + s * (barW.value + 2)
  const base = y(0)
  const top = y(v)
  const h = Math.abs(base - top)
  if (h < 0.5) return ''
  const r = Math.min(4, h, barW.value / 2)
  const w = barW.value
  if (v >= 0)
    return `M${x},${base}V${top + r}Q${x},${top} ${x + r},${top}H${x + w - r}Q${x + w},${top} ${x + w},${top + r}V${base}Z`
  return `M${x},${base}V${top - r}Q${x},${top} ${x + r},${top}H${x + w - r}Q${x + w},${top} ${x + w},${top - r}V${base}Z`
}
const cx = (i: number) => M.left + i * band.value + band.value / 2
const linePath = (s: ChartSeries) => s.values.map((v, i) => `${i ? 'L' : 'M'}${cx(i)},${y(v)}`).join('')

const tip = computed(() => {
  const i = hover.value
  if (i === null) return null
  const left = Math.min(Math.max(cx(i) + 12, 0), Math.max(0, width.value - 200))
  return {
    i,
    left: cx(i) > width.value - 220 ? cx(i) - 212 : left,
    title: (props.longLabels ?? props.labels)[i],
    rows: props.series.map((s) => ({ name: s.name, color: s.color, value: props.format(s.values[i] ?? 0) })),
  }
})
const bandLabel = (i: number) =>
  `${(props.longLabels ?? props.labels)[i]}: ${props.series.map((s) => `${s.name} ${props.format(s.values[i] ?? 0)}`).join(', ')}`
</script>

<template>
  <div ref="root" class="relative w-full">
    <ul v-if="series.length > 1" class="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
      <li v-for="s in series" :key="s.key" class="flex items-center gap-1.5">
        <span
          :class="s.kind === 'line' ? 'h-0.5 w-3 rounded-full' : 'size-2.5 rounded-[3px]'"
          :style="{ background: s.color }"
          aria-hidden="true"
        />{{ s.name }}
      </li>
    </ul>
    <svg
      v-if="width > 0"
      :width="width"
      :height="height"
      role="img"
      :aria-labelledby="`${id}-t`"
      class="block overflow-visible"
      @mouseleave="hover = null"
    >
      <title :id="`${id}-t`">{{ summary }}</title>
      <!-- Griglia e asse: sottili, recessivi -->
      <g class="text-xs" fill="currentColor">
        <g v-for="t in scale.ticks" :key="t">
          <line
            :x1="M.left"
            :x2="M.left + plotW"
            :y1="y(t)"
            :y2="y(t)"
            class="stroke-border"
            stroke-width="1"
          />
          <text :x="M.left - 8" :y="y(t)" dy="0.32em" text-anchor="end" class="fill-muted-foreground tabular">
            {{ axis.format(t) }}
          </text>
        </g>
        <text
          v-for="(l, i) in labels"
          :key="i"
          :x="cx(i)"
          :y="height - 8"
          text-anchor="middle"
          class="fill-muted-foreground"
        >
          {{ l }}
        </text>
      </g>
      <!-- Riferimento della colonna sotto il puntatore -->
      <rect
        v-if="hover !== null"
        :x="M.left + hover * band"
        :y="M.top"
        :width="band"
        :height="plotH"
        class="fill-muted"
        opacity="0.7"
      />
      <g v-for="(s, si) in bars" :key="s.key">
        <path v-for="(v, i) in s.values" :key="i" :d="barPath(i, si, v)" :fill="s.color" />
      </g>
      <g v-for="s in lines" :key="s.key">
        <path
          :d="linePath(s)"
          fill="none"
          :stroke="s.color"
          stroke-width="2"
          stroke-linejoin="round"
          stroke-linecap="round"
        />
        <circle
          v-for="(v, i) in s.values"
          :key="i"
          :cx="cx(i)"
          :cy="y(v)"
          :r="hover === i ? 5 : 4"
          :fill="s.color"
          class="stroke-background"
          stroke-width="2"
        />
      </g>
      <!-- Zone di aggancio: più grandi delle colonne, raggiungibili con Tab -->
      <rect
        v-for="(_, i) in labels"
        :key="`hit-${i}`"
        :x="M.left + i * band"
        :y="M.top"
        :width="band"
        :height="plotH"
        fill="transparent"
        tabindex="0"
        :aria-label="bandLabel(i)"
        class="outline-none"
        @mouseenter="hover = i"
        @focus="hover = i"
        @blur="hover = null"
      />
    </svg>
    <div
      v-if="tip"
      class="pointer-events-none absolute top-6 z-10 w-52 rounded-md border bg-popover px-3 py-2 text-xs shadow-md"
      :style="{ left: `${tip.left}px` }"
      aria-hidden="true"
    >
      <div class="mb-1 font-medium capitalize">{{ tip.title }}</div>
      <div v-for="r in tip.rows" :key="r.name" class="flex items-center justify-between gap-3">
        <span class="flex items-center gap-1.5 text-muted-foreground"
          ><span class="size-2 rounded-[2px]" :style="{ background: r.color }" />{{ r.name }}</span
        >
        <span class="tabular">{{ r.value }}</span>
      </div>
    </div>
  </div>
</template>
