<!--
SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'

/** creating: modulo di creazione, sempre salvabile e senza stato "salvato". */
defineProps<{ dirty: boolean; saving: boolean; label?: string; creating?: boolean }>()
defineEmits<{ reset: [] }>()
</script>

<template>
  <!-- Barra in fondo alla pagina: resta visibile mentre si scorre un modulo lungo. -->
  <div
    class="sticky bottom-0 z-10 -mx-8 mt-2 flex items-center gap-3 border-t bg-background/95 px-8 py-3 backdrop-blur"
  >
    <span v-if="!creating" class="text-[13px] text-muted-foreground" aria-live="polite">
      {{ dirty ? 'Modifiche non salvate' : 'Tutto salvato' }}
    </span>
    <slot />
    <Button
      v-if="dirty || creating"
      type="button"
      variant="ghost"
      class="ml-auto"
      :disabled="saving"
      @click="$emit('reset')"
    >
      {{ creating ? 'Annulla' : 'Annulla modifiche' }}
    </Button>
    <Button
      type="submit"
      :class="dirty || creating ? '' : 'ml-auto'"
      :disabled="saving || (!dirty && !creating)"
    >
      <Spinner v-if="saving" data-icon="inline-start" />
      {{ label ?? 'Salva' }}
    </Button>
  </div>
</template>
