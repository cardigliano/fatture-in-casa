<!--
SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
import DecimalInput from '@/components/form/DecimalInput.vue'
import TextField from '@/components/form/TextField.vue'
import FormSection from '@/components/FormSection.vue'
import SaveBar from '@/components/SaveBar.vue'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'
import { Skeleton } from '@/components/ui/skeleton'
import { useLeaveGuard } from '@/composables/useLeaveGuard'
import { callCore, errorMessage } from '@/lib/core'
import { applyServerIssues, formToast, zodForm } from '@/lib/forms'
import { EMPTY_PRODUCT, ProductSchema, type Product, type ProductInput } from '@fic/shared'
import { ArrowLeftIcon, Trash2Icon } from '@lucide/vue'
import { useField, useForm } from 'vee-validate'
import { computed, shallowRef, useId } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { toast } from 'vue-sonner'

const route = useRoute()
const router = useRouter()

const id = computed(() => (route.params['id'] ? Number(route.params['id']) : null))
const isNew = computed(() => id.value === null)

const existing = shallowRef<Product | null>(null)
const loadError = shallowRef<string | null>(null)
const loading = shallowRef(!isNew.value)

const { meta, setErrors, handleSubmit, isSubmitting, resetForm } = useForm<ProductInput>({
  validationSchema: zodForm(ProductSchema),
  initialValues: { ...EMPTY_PRODUCT },
})
const priceId = useId()
const {
  value: price,
  errorMessage: priceError,
  handleChange: changePrice,
  handleBlur: blurPrice,
} = useField<string>('unitPrice', undefined, { validateOnValueUpdate: false })

const dirty = computed(() => meta.value.dirty)
useLeaveGuard(dirty)

const toInput = (p: Product): ProductInput => ({
  name: p.name,
  description: p.description,
  unitPrice: p.unitPrice,
})

if (id.value !== null) {
  callCore('products.get', { id: id.value })
    .then((p) => {
      existing.value = p
      resetForm({ values: toInput(p) })
    })
    .catch((err) => (loadError.value = errorMessage(err)))
    .finally(() => (loading.value = false))
}

const save = handleSubmit(
  async (data) => {
    try {
      const saved = existing.value
        ? await callCore('products.update', { id: existing.value.id, data })
        : await callCore('products.create', data)
      const creating = !existing.value
      existing.value = saved
      resetForm({ values: toInput(saved) })
      void formToast.saved(creating ? 'Aggiunto a Prodotti/Servizi.' : 'Modifiche salvate.')
      if (creating) await router.replace('/prodotti')
    } catch (err) {
      if (applyServerIssues(err, setErrors)) void formToast.invalid()
      else void formToast.failed(errorMessage(err))
    }
  },
  () => void formToast.invalid(),
)

async function remove() {
  if (!existing.value) return
  try {
    await callCore('products.delete', { id: existing.value.id })
    // Le modifiche non salvate non contano più: si esce senza chiedere conferma.
    resetForm({ values: toInput(existing.value) })
    toast.success(`Eliminato: ${existing.value.name}.`)
    await router.replace('/prodotti')
  } catch (err) {
    toast.error(errorMessage(err))
  }
}
</script>

<template>
  <div class="mx-auto flex max-w-6xl flex-col px-8 pt-7">
    <RouterLink
      to="/prodotti"
      class="mb-3 inline-flex w-fit items-center gap-1 text-[13px] text-muted-foreground hover:text-foreground"
    >
      <ArrowLeftIcon class="size-3.5" aria-hidden="true" />
      Prodotti/Servizi
    </RouterLink>

    <Alert v-if="loadError" variant="destructive">
      <AlertTitle>Non riesco ad aprire il prodotto o servizio</AlertTitle>
      <AlertDescription>{{ loadError }}</AlertDescription>
    </Alert>

    <Skeleton v-else-if="loading" class="h-64 w-full" />

    <form v-else class="flex flex-col" @submit.prevent="save">
      <header class="flex items-start gap-3 pb-6">
        <h1 class="min-w-0 flex-1 text-2xl font-semibold tracking-tight break-words">
          {{ existing?.name ?? 'Nuovo prodotto o servizio' }}
        </h1>
        <AlertDialog v-if="existing">
          <AlertDialogTrigger as-child>
            <Button type="button" variant="outline" size="sm">
              <Trash2Icon data-icon="inline-start" />
              Elimina
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Eliminare {{ existing.name }}?</AlertDialogTitle>
              <AlertDialogDescription>
                Non si potrà più scegliere nelle fatture. I documenti che lo contengono non cambiano.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Annulla</AlertDialogCancel>
              <AlertDialogAction @click="remove">Elimina</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </header>

      <FormSection
        title="Dati per la fattura"
        description="Si copiano nella riga, dove puoi ancora cambiarli. Le modifiche fatte qui non toccano i documenti già creati."
      >
        <TextField name="name" label="Nome" />
        <TextField
          name="description"
          label="Descrizione"
          description="Facoltativa: nella riga compare dopo il nome."
        />
        <Field :data-invalid="Boolean(priceError) || undefined" class="max-w-xs gap-1.5">
          <FieldLabel :for="priceId">Prezzo</FieldLabel>
          <DecimalInput
            :id="priceId"
            :model-value="price"
            align="right"
            :invalid="Boolean(priceError)"
            @update:model-value="(v) => changePrice(v, Boolean(priceError))"
            @blur="blurPrice($event, true)"
          />
          <FieldDescription v-if="!priceError">Unitario, in euro, senza IVA.</FieldDescription>
          <FieldError :errors="priceError ? [priceError] : []" />
        </Field>
      </FormSection>

      <SaveBar
        :dirty="dirty"
        :creating="isNew"
        :saving="isSubmitting"
        :label="isNew ? 'Aggiungi' : 'Salva'"
        @reset="isNew ? router.push('/prodotti') : resetForm()"
      />
    </form>
  </div>
</template>
