<!--
SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
import StatusBadge from '@/components/StatusBadge.vue'
import { Button } from '@/components/ui/button'
import { formatDate } from '@/composables/useDocumentKind'
import { callCore, errorMessage } from '@/lib/core'
import { SELF_INVOICE_TYPE_LABELS, type PurchaseSelfInvoice } from '@fic/shared'
import { shallowRef } from 'vue'
import { useRouter } from 'vue-router'
import { toast } from 'vue-sonner'

/** Sull'acquisto: serve l'autofattura? Scadenza, "Crea TDxx", "Non serve" / "Serve l'autofattura" (SPECS §17). */
const props = defineProps<{ purchaseId: number; info: PurchaseSelfInvoice }>()
const emit = defineEmits<{ changed: [] }>()
const router = useRouter()
const busy = shallowRef(false)

async function create(type: PurchaseSelfInvoice['types'][number]) {
  busy.value = true
  try {
    const af = await callCore('documents.derive', {
      id: props.purchaseId,
      kind: 'self_invoice',
      documentType: type,
    })
    await router.push(`/documenti/autofatture/${af.id}/modifica`)
  } catch (err) {
    toast.error(errorMessage(err))
  } finally {
    busy.value = false
  }
}

async function setNeeded(needed: boolean) {
  busy.value = true
  try {
    await callCore('documents.setSelfInvoiceNeeded', { id: props.purchaseId, needed })
    emit('changed')
  } catch (err) {
    toast.error(errorMessage(err))
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <section class="flex flex-col gap-3 rounded-lg border p-4" aria-labelledby="af-title">
    <div class="flex items-center justify-between gap-2">
      <h2 id="af-title" class="text-[15px] font-semibold">Autofattura</h2>
      <StatusBadge v-if="info.status === 'overdue'" kind="overdue" />
      <StatusBadge v-else-if="info.status === 'done'" kind="imported" label="Fatta" />
      <StatusBadge v-else-if="info.status === 'due' || info.status === 'draft'" kind="self_invoice_due" />
    </div>
    <template v-if="info.status === 'done'">
      <p class="text-[13px]">
        Integrata con
        <RouterLink
          :to="`/documenti/autofatture/${info.selfInvoiceId}`"
          class="text-primary hover:underline"
          >{{ info.selfInvoiceNumber }}</RouterLink>.
      </p>
    </template>
    <template v-else-if="info.status === 'not_needed'">
      <p class="text-[13px] text-muted-foreground">
        Segnata come non necessaria (per esempio, la fa il commercialista).
      </p>
      <Button variant="outline" size="sm" class="self-start" :disabled="busy" @click="setNeeded(true)"
        >Serve l'autofattura</Button
      >
    </template>
    <template v-else>
      <p class="text-[13px]">
        Entro il <span class="font-medium tabular">{{ formatDate(info.deadline) }}</span>{{ ' '
        }}<span class="text-muted-foreground">(ricevuta il {{ formatDate(info.receivedOn) }})</span>.
      </p>
      <Button v-if="info.selfInvoiceId" as-child size="sm" class="self-start">
        <RouterLink :to="`/documenti/autofatture/${info.selfInvoiceId}`">Riprendi la bozza</RouterLink>
      </Button>
      <div v-else class="flex flex-col items-start gap-2">
        <Button
          v-for="(t, i) in info.types"
          :key="t"
          size="sm"
          :variant="i === 0 ? 'default' : 'outline'"
          :disabled="busy"
          @click="create(t)"
        >
          Crea autofattura {{ t }}
        </Button>
        <p class="text-xs text-muted-foreground">
          {{ info.types.map((t) => `${t}: ${SELF_INVOICE_TYPE_LABELS[t].toLowerCase()}`).join(' · ') }}
        </p>
      </div>
      <Button variant="ghost" size="sm" class="-ml-2 self-start" :disabled="busy" @click="setNeeded(false)"
        >Non serve</Button
      >
    </template>
  </section>
</template>
