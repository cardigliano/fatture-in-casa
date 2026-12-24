<!--
SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { callCore, errorMessage } from '@/lib/core'
import { EU_COUNTRIES, normalizeVatNumber } from '@fic/shared'
import { SearchCheckIcon } from '@lucide/vue'
import { computed, shallowRef } from 'vue'
import { toast } from 'vue-sonner'

/**
 * "Compila dal VIES" (SPECS §6): ragione sociale e indirizzo dalla partita IVA. Un modulo vuoto si compila
 * subito; se ci sono già dati, si mostrano quelli trovati e si chiede prima di sostituirli.
 */
export type ViesPatch = Partial<
  Record<'name' | 'address' | 'streetNumber' | 'postalCode' | 'city' | 'province', string>
>

// Due radici (pulsante e dialogo): classi e attributi vanno al pulsante.
defineOptions({ inheritAttrs: false })

const props = withDefaults(
  defineProps<{
    country: string
    vatNumber: string
    /** Valori attuali dei campi che il VIES può compilare. */
    current: Required<ViesPatch>
    /** false: il nome non si compila (ditta individuale, che usa nome e cognome). */
    fillName?: boolean
  }>(),
  // Una prop booleana assente varrebbe false.
  { fillName: true },
)
const emit = defineEmits<{ fill: [patch: ViesPatch]; pa: [entityName: string] }>()

const busy = shallowRef(false)
const pending = shallowRef<ViesPatch | null>(null)

const vat = computed(() => normalizeVatNumber(props.vatNumber, props.country))
const enabled = computed(
  () => (EU_COUNTRIES as readonly string[]).includes(props.country) && vat.value.length >= 2,
)

const FIELD_LABELS: Record<keyof ViesPatch, string> = {
  name: 'Ragione sociale',
  address: 'Indirizzo',
  streetNumber: 'Civico',
  postalCode: 'CAP',
  city: 'Comune',
  province: 'Provincia',
}
const pendingRows = computed(() =>
  Object.entries(pending.value ?? {}).map(([k, v]) => ({
    label: FIELD_LABELS[k as keyof ViesPatch],
    value: v,
    old: props.current[k as keyof ViesPatch],
  })),
)

async function lookup() {
  busy.value = true
  try {
    const r = await callCore('lookups.vies', { country: props.country, vatNumber: vat.value })
    if ('paEntity' in r && r.paEntity) emit('pa', r.paEntity.name)
    if (r.status === 'busy')
      return void toast.warning('Il VIES non risponde in questo momento: riprova tra qualche minuto.')
    if (r.status === 'invalid_input')
      return void toast.error('Il VIES non accetta questa partita IVA: controlla le cifre e il paese.')
    // Un ente pubblico spesso non è nel VIES: basta il suggerimento di passare al tipo PA.
    if (r.status === 'not_found' && r.paEntity) return
    if (r.status === 'not_found')
      return void toast.warning(
        'Partita IVA non presente nel VIES. Il VIES elenca solo le partite IVA abilitate agli scambi con altri paesi UE: i dati vanno inseriti a mano.',
        { duration: 8000 },
      )
    const patch: ViesPatch = {}
    if (props.fillName && r.name) patch.name = r.name
    if (r.address) {
      for (const k of ['address', 'streetNumber', 'postalCode', 'city', 'province'] as const)
        if (r.address[k]) patch[k] = r.address[k]
    }
    if (!Object.keys(patch).length)
      return void toast.info('Partita IVA valida, ma il VIES di questo paese non comunica nome e indirizzo.')
    const filled = Object.keys(patch).some((k) => props.current[k as keyof ViesPatch])
    if (filled) pending.value = patch
    else {
      emit('fill', patch)
      toast.success('Dati compilati dal VIES: controllali prima di salvare.')
    }
  } catch (err) {
    toast.error(errorMessage(err))
  } finally {
    busy.value = false
  }
}

function confirm() {
  if (pending.value) emit('fill', pending.value)
  pending.value = null
  toast.success('Dati sostituiti con quelli del VIES: controllali prima di salvare.')
}
</script>

<template>
  <Button
    v-bind="$attrs"
    type="button"
    variant="outline"
    size="sm"
    :disabled="!enabled || busy"
    :title="enabled ? undefined : 'Scrivi una partita IVA di un paese UE'"
    @click="lookup"
  >
    <Spinner v-if="busy" data-icon="inline-start" />
    <SearchCheckIcon v-else data-icon="inline-start" />
    Compila dal VIES
  </Button>

  <AlertDialog :open="pending !== null" @update:open="(o) => !o && (pending = null)">
    <AlertDialogContent>
      <AlertDialogHeader>
        <AlertDialogTitle>Sostituire con i dati del VIES?</AlertDialogTitle>
        <AlertDialogDescription>Nel modulo ci sono già dei dati. Il VIES riporta:</AlertDialogDescription>
      </AlertDialogHeader>
      <dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
        <template v-for="row in pendingRows" :key="row.label">
          <dt class="text-muted-foreground">{{ row.label }}</dt>
          <dd class="selectable">
            {{ row.value }}
            <span v-if="row.old && row.old !== row.value" class="block text-xs text-muted-foreground"
              >ora: {{ row.old }}</span
            >
          </dd>
        </template>
      </dl>
      <AlertDialogFooter>
        <AlertDialogCancel>Lascia i miei dati</AlertDialogCancel>
        <AlertDialogAction @click="confirm">Sostituisci</AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
</template>
