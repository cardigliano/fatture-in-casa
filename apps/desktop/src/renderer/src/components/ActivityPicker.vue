<!--
SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { ACTIVITY_TYPE_INFO, ACTIVITY_TYPE_LABELS, ACTIVITY_TYPES, type ActivityType } from '@fic/shared'

/**
 * Scelta del tipo di attività: schede con esempi di mestieri reali e, sulla scheda scelta, cosa cambia
 * nell'app. Sotto, "Non sai quale scegliere?" con la regola che decide e i casi dubbi. Nessuna scelta predefinita:
 * con modelValue null nessuna scheda è selezionata.
 */
defineProps<{ modelValue: ActivityType | null; invalid?: boolean; labelledby?: string }>()
const emit = defineEmits<{ 'update:modelValue': [ActivityType] }>()

function choose(v: unknown) {
  if (typeof v === 'string' && (ACTIVITY_TYPES as readonly string[]).includes(v))
    emit('update:modelValue', v as ActivityType)
}
</script>

<template>
  <div class="flex flex-col gap-3">
    <ToggleGroup
      type="single"
      :model-value="modelValue ?? undefined"
      class="flex w-full flex-col items-stretch gap-2"
      :spacing="2"
      :aria-labelledby="labelledby"
      :aria-invalid="invalid || undefined"
      @update:model-value="choose"
    >
      <ToggleGroupItem
        v-for="a in ACTIVITY_TYPES"
        :key="a"
        :value="a"
        variant="outline"
        class="h-auto w-full flex-col items-start gap-0.5 rounded-lg px-4 py-3 text-left whitespace-normal data-[state=on]:border-primary data-[state=on]:bg-accent"
      >
        <span class="font-medium">{{ ACTIVITY_TYPE_LABELS[a] }}</span>
        <span class="text-[13px] font-normal text-muted-foreground">{{
          ACTIVITY_TYPE_INFO[a].examples
        }}</span>
        <span v-if="modelValue === a" class="mt-1 text-[13px] font-normal text-foreground">
          {{ ACTIVITY_TYPE_INFO[a].effect }}
        </span>
      </ToggleGroupItem>
    </ToggleGroup>

    <details class="rounded-md border px-4 py-3 text-[13px] open:pb-4">
      <summary class="cursor-pointer font-medium select-none">Non sai quale scegliere?</summary>
      <ul class="mt-3 flex list-disc flex-col gap-1.5 pl-5">
        <li>
          <strong>Sei iscritto alla Camera di Commercio</strong> (Registro delle imprese), come artigiani,
          commercianti e ditte? Scegli <strong>Impresa</strong>, anche se lavori da solo.
        </li>
        <li>
          <strong>Fai un lavoro intellettuale con partita IVA</strong>, con o senza albo, e versi i contributi
          a una cassa professionale o alla Gestione separata INPS? Scegli
          <strong>Libero professionista</strong>.
        </li>
        <li>
          <strong>Fotografo, grafico, web designer, formatore</strong> possono essere l'uno o l'altro: decide
          l'iscrizione alla Camera di Commercio.
        </li>
        <li>
          <strong>Agente di commercio:</strong> scegli Impresa. La ritenuta sulle provvigioni e l'ENASARCO non
          sono ancora gestite dall'app.
        </li>
        <li>Nel dubbio chiedi al tuo commercialista: la scelta si cambia quando vuoi, senza perdere dati.</li>
      </ul>
    </details>
  </div>
</template>
