<!--
SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
/** stacked: titolo sopra i campi, per moduli affiancati da un pannello laterale. */
defineProps<{ title: string; description?: string; stacked?: boolean }>()
</script>

<template>
  <!-- Sezione di un modulo: titolo e spiegazione a sinistra (o sopra, se stacked), campi a destra. -->
  <section
    :class="[
      'grid grid-cols-1 gap-x-10 gap-y-4 border-t py-7 first:border-t-0 first:pt-0',
      stacked ? '' : 'lg:grid-cols-[16rem_1fr]',
    ]"
  >
    <div class="flex flex-col gap-1">
      <h2 class="text-[15px] font-semibold">{{ title }}</h2>
      <p v-if="description" class="text-[13px] text-muted-foreground">{{ description }}</p>
    </div>
    <div :class="['flex flex-col gap-4', stacked ? '' : 'max-w-2xl']">
      <slot />
    </div>
  </section>
</template>
