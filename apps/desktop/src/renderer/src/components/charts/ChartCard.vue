<!--
SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { shallowRef, useId } from 'vue'

/** Riquadro di un grafico con la vista a tabella (SPECS §21: ogni grafico ha la sua tabella). */
defineProps<{ title: string; description?: string }>()
const view = shallowRef<'chart' | 'table'>('chart')
const id = useId()
</script>

<template>
  <section class="flex min-w-0 flex-col gap-3 rounded-lg border p-4" :aria-labelledby="id">
    <div class="flex flex-wrap items-start gap-3">
      <div class="flex min-w-0 flex-1 flex-col gap-0.5">
        <h2 :id="id" class="text-[15px] font-semibold">{{ title }}</h2>
        <p v-if="description" class="text-[13px] text-muted-foreground">{{ description }}</p>
      </div>
      <slot name="actions" />
      <ToggleGroup
        v-model="view"
        type="single"
        variant="outline"
        size="sm"
        :aria-label="`Vista di ${title}`"
        @update:model-value="(v) => v || (view = 'chart')"
      >
        <ToggleGroupItem value="chart" class="px-3 text-xs">Grafico</ToggleGroupItem>
        <ToggleGroupItem value="table" class="px-3 text-xs">Tabella</ToggleGroupItem>
      </ToggleGroup>
    </div>
    <slot v-if="view === 'chart'" />
    <slot v-else name="table" />
  </section>
</template>
