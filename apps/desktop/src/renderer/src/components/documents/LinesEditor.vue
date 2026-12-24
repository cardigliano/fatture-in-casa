<!--
SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
import ProductPicker from '@/components/documents/ProductPicker.vue'
import DecimalInput from '@/components/form/DecimalInput.vue'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  EMPTY_LINE,
  formatEuro,
  productLineDescription,
  VAT_NATURES,
  type LineInput,
  type Product,
  type VatNature,
} from '@fic/shared'
import { PlusIcon, Trash2Icon } from '@lucide/vue'

const lines = defineModel<LineInput[]>('lines', { required: true })
const props = defineProps<{
  totals: string[]
  currency: string
  /** Messaggi per percorso ("lines.0.description"), mostrati sotto il campo. */
  errors: Record<string, string>
  showWelfare: boolean
  showWithholding: boolean
  /** Valori proposti per una nuova riga (aliquota del regime). */
  newLine: Pick<LineInput, 'vatRate' | 'vatNature'>
  /** Scelta da Prodotti/Servizi: solo nei documenti di vendita. */
  showProducts: boolean
}>()

const RATES = ['22', '10', '5', '4', '0']
const NATURES = Object.entries(VAT_NATURES).map(([value, label]) => ({ value: value as VatNature, label }))

function update(i: number, patch: Partial<LineInput>) {
  lines.value = lines.value.map((l, j) => {
    if (j !== i) return l
    const next = { ...l, ...patch }
    // La natura esiste solo con IVA allo 0% (SPECS §7.3).
    if (patch.vatRate !== undefined && Number(patch.vatRate) !== 0) next.vatNature = null
    return next
  })
}
function add() {
  lines.value = [...lines.value, { ...EMPTY_LINE, ...props.newLine }]
}
/** Copia il prodotto in una riga: nell'ultima se è ancora vuota, altrimenti in una nuova. */
function addProduct(p: Product) {
  const patch = {
    description: productLineDescription(p),
    // I prezzi salvati sono in euro: in un'altra valuta il prezzo si scrive a mano.
    unitPrice: props.currency === 'EUR' ? p.unitPrice : '',
  }
  const last = lines.value.at(-1)
  if (last && !last.description.trim() && !last.unitPrice.trim()) update(lines.value.length - 1, patch)
  else lines.value = [...lines.value, { ...EMPTY_LINE, ...props.newLine, ...patch }]
}
function remove(i: number) {
  lines.value = lines.value.filter((_, j) => j !== i)
}
const err = (i: number, field: string) => props.errors[`lines.${i}.${field}`]
const money = (v: string | undefined) => (v && /^-?\d+\.\d{2}$/.test(v) ? formatEuro(v, props.currency) : '—')
</script>

<template>
  <div class="flex flex-col gap-2">
    <ol class="flex flex-col divide-y rounded-lg border">
      <li v-for="(line, i) in lines" :key="i" class="flex flex-col gap-2 p-3">
        <div class="flex items-start gap-2">
          <span class="mt-2 w-5 shrink-0 text-right text-xs text-muted-foreground tabular">{{ i + 1 }}</span>
          <div class="flex min-w-0 flex-1 flex-col gap-1">
            <Input
              :model-value="line.description"
              :aria-label="`Descrizione della riga ${i + 1}`"
              placeholder="Descrizione"
              :aria-invalid="Boolean(err(i, 'description')) || undefined"
              @update:model-value="(v) => update(i, { description: String(v) })"
            />
            <p v-if="err(i, 'description')" class="text-[13px] text-destructive">
              {{ err(i, 'description') }}
            </p>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            :aria-label="`Elimina la riga ${i + 1}`"
            :disabled="lines.length === 1"
            @click="remove(i)"
          >
            <Trash2Icon />
          </Button>
        </div>
        <div class="ml-7 grid grid-cols-[5.5rem_5rem_minmax(7rem,1fr)_6rem_8rem] items-start gap-2 pr-10">
          <DecimalInput
            :model-value="line.quantity"
            :aria-label="`Quantità della riga ${i + 1}`"
            align="right"
            :invalid="Boolean(err(i, 'quantity'))"
            @update:model-value="(v) => update(i, { quantity: v })"
          />
          <Input
            :model-value="line.unit"
            :aria-label="`Unità di misura della riga ${i + 1}`"
            placeholder="U.M."
            maxlength="10"
            @update:model-value="(v) => update(i, { unit: String(v) })"
          />
          <DecimalInput
            :model-value="line.unitPrice"
            :aria-label="`Prezzo della riga ${i + 1}`"
            placeholder="Prezzo"
            align="right"
            :invalid="Boolean(err(i, 'unitPrice'))"
            @update:model-value="(v) => update(i, { unitPrice: v })"
          />
          <Select :model-value="line.vatRate" @update:model-value="(v) => update(i, { vatRate: String(v) })">
            <SelectTrigger class="w-full" :aria-label="`IVA della riga ${i + 1}`"
              ><SelectValue
            /></SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem v-for="r in RATES" :key="r" :value="r">{{ r }}%</SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>
          <output class="h-9 py-2 text-right font-medium tabular" :aria-label="`Totale della riga ${i + 1}`">
            {{ money(totals[i]) }}
          </output>
        </div>
        <!-- Con IVA allo 0% serve la natura: riga a sé, perché le descrizioni delle nature sono lunghe. -->
        <div v-if="Number(line.vatRate) === 0" class="ml-7 pr-10">
          <Select
            :model-value="line.vatNature ?? undefined"
            @update:model-value="(v) => update(i, { vatNature: v as VatNature })"
          >
            <SelectTrigger
              class="w-full"
              :aria-label="`Natura IVA della riga ${i + 1}`"
              :aria-invalid="Boolean(err(i, 'vatNature')) || undefined"
            >
              <SelectValue placeholder="Natura dell'operazione senza IVA (obbligatoria)" />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem v-for="n in NATURES" :key="n.value" :value="n.value"
                  >{{ n.value }} · {{ n.label }}</SelectItem
                >
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>
        <div
          v-if="
            showWelfare || showWithholding || err(i, 'quantity') || err(i, 'unitPrice') || err(i, 'vatNature')
          "
          class="ml-7 flex flex-wrap items-center gap-x-5 gap-y-1 text-[13px]"
        >
          <label v-if="showWelfare" class="flex items-center gap-1.5">
            <Checkbox
              :model-value="line.subjectToWelfareFund"
              @update:model-value="(v) => update(i, { subjectToWelfareFund: v === true })"
            />
            Soggetta a cassa
          </label>
          <label v-if="showWithholding" class="flex items-center gap-1.5">
            <Checkbox
              :model-value="line.subjectToWithholding"
              @update:model-value="(v) => update(i, { subjectToWithholding: v === true })"
            />
            Soggetta a ritenuta
          </label>
          <span v-for="f in ['quantity', 'unitPrice', 'vatNature']" :key="f" class="text-destructive">{{
            err(i, f)
          }}</span>
        </div>
      </li>
    </ol>
    <div class="flex flex-wrap gap-2">
      <Button type="button" variant="outline" size="sm" @click="add">
        <PlusIcon data-icon="inline-start" />
        Aggiungi riga
      </Button>
      <ProductPicker v-if="showProducts" :currency="currency" @pick="addProduct" />
    </div>
  </div>
</template>
