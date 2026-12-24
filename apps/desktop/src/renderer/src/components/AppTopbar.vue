<!--
SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { PlusIcon, SearchIcon } from '@lucide/vue'
</script>

<template>
  <header class="flex h-14 shrink-0 items-center gap-3 border-b px-8">
    <div class="relative w-full max-w-sm">
      <SearchIcon
        class="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
        aria-hidden="true"
      />
      <!-- La ricerca globale non c'è ancora: il campo è visibile ma disattivato. -->
      <Input
        type="search"
        class="h-8 bg-muted pl-8"
        placeholder="Cerca fatture, clienti, importi…"
        aria-label="Cerca"
        disabled
        title="La ricerca arriva con i documenti"
      />
    </div>
    <Button as-child size="sm" class="ml-auto">
      <RouterLink to="/documenti/fatture/nuovo">
        <PlusIcon data-icon="inline-start" />
        Nuova fattura
      </RouterLink>
    </Button>
  </header>
</template>
