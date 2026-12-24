<!--
SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
import CheckboxField from '@/components/form/CheckboxField.vue'
import CityField from '@/components/form/CityField.vue'
import SelectField from '@/components/form/SelectField.vue'
import TextField from '@/components/form/TextField.vue'
import FormSection from '@/components/FormSection.vue'
import PaSearchDialog from '@/components/PaSearchDialog.vue'
import SaveBar from '@/components/SaveBar.vue'
import ViesFill, { type ViesPatch } from '@/components/ViesFill.vue'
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
import { FieldError } from '@/components/ui/field'
import { Skeleton } from '@/components/ui/skeleton'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { useLeaveGuard } from '@/composables/useLeaveGuard'
import { callCore, errorMessage } from '@/lib/core'
import { COUNTRIES } from '@/lib/countries'
import { applyServerIssues, formToast, zodForm } from '@/lib/forms'
import { CONTACT_TYPE_OPTIONS } from '@/lib/options'
import {
  ContactSchema,
  EMPTY_CONTACT,
  type Contact,
  type ContactInput,
  type ContactType,
  type PaOfficeHit,
} from '@fic/shared'
import { ArchiveIcon, ArrowLeftIcon, LandmarkIcon, Trash2Icon } from '@lucide/vue'
import { useForm } from 'vee-validate'
import { computed, shallowRef } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { toast } from 'vue-sonner'

const route = useRoute()
const router = useRouter()

const id = computed(() => (route.params['id'] ? Number(route.params['id']) : null))
const isNew = computed(() => id.value === null)

const existing = shallowRef<Contact | null>(null)
const loadError = shallowRef<string | null>(null)
const loading = shallowRef(!isNew.value)

const { values, errors, meta, setFieldValue, setErrors, handleSubmit, isSubmitting, resetForm } =
  useForm<ContactInput>({
    // I campi nascosti (passi, sezioni opzionali) conservano il loro valore.
    keepValuesOnUnmount: true,
    validationSchema: zodForm(ContactSchema),
    initialValues: structuredClone(EMPTY_CONTACT),
  })
const dirty = computed(() => meta.value.dirty)
useLeaveGuard(dirty)

function toInput(c: Contact): ContactInput {
  const { id: _i, displayName: _d, createdAt: _c, updatedAt: _u, deletedAt: _x, ...input } = c
  return input
}

if (id.value !== null) {
  callCore('contacts.get', { id: id.value })
    .then((c) => {
      existing.value = c
      resetForm({ values: toInput(c) })
    })
    .catch((err) => (loadError.value = errorMessage(err)))
    .finally(() => (loading.value = false))
}

const deleted = computed(() => Boolean(existing.value?.deletedAt))
const italian = computed(() => values.country === 'IT')
const title = computed(() =>
  isNew.value ? 'Nuova anagrafica' : existing.value ? existing.value.displayName : 'Anagrafica',
)

function chooseType(v: unknown) {
  if (typeof v !== 'string') return
  setFieldValue('type', v as ContactType)
  // Un privato si indica con nome e cognome, un'azienda o una PA con la ragione sociale.
  if (v === 'person') setFieldValue('name', '')
  else {
    setFieldValue('firstName', '')
    setFieldValue('lastName', '')
  }
}

/** Ente pubblico riconosciuto dalla partita IVA: si propone di passare al tipo PA. */
const paSuggestion = shallowRef<string | null>(null)
const viesCurrent = computed(() => ({
  name: values.name,
  address: values.address,
  streetNumber: values.streetNumber,
  postalCode: values.postalCode,
  city: values.city,
  province: values.province,
}))

function applyVies(patch: ViesPatch) {
  // Chi ha una partita IVA non è un privato: con la ragione sociale del VIES diventa azienda o professionista.
  if (patch.name && values.type === 'person') chooseType('business')
  for (const [k, v] of Object.entries(patch)) setFieldValue(k as keyof ContactInput, v)
}

function applyPa(o: PaOfficeHit) {
  chooseType('public_administration')
  paSuggestion.value = null
  setFieldValue('country', 'IT')
  setFieldValue('name', o.entityName.slice(0, 80))
  setFieldValue('taxCode', o.taxCode)
  setFieldValue('recipientCode', o.officeCode)
  setFieldValue('address', o.address.slice(0, 60))
  setFieldValue('streetNumber', '')
  setFieldValue('postalCode', o.postalCode)
  setFieldValue('city', o.city)
  setFieldValue('province', o.province)
  if (o.pec) setFieldValue('pec', o.pec)
  toast.success(
    `Compilato con l'ufficio ${o.officeName} (codice ${o.officeCode}): controlla prima di salvare.`,
  )
}

const save = handleSubmit(
  async (data) => {
    try {
      const saved = existing.value
        ? await callCore('contacts.update', { id: existing.value.id, data })
        : await callCore('contacts.create', data)
      existing.value = saved
      resetForm({ values: toInput(saved) })
      void formToast.saved(isNew.value ? 'Anagrafica creata.' : 'Anagrafica salvata.')
      if (isNew.value) await router.replace(`/anagrafiche/${saved.id}`)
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
    await callCore('contacts.delete', { id: existing.value.id })
    resetForm({ values: values })
    toast.success(`${existing.value.displayName} eliminata.`)
    await router.replace('/anagrafiche')
  } catch (err) {
    toast.error(errorMessage(err))
  }
}
</script>

<template>
  <div class="mx-auto flex max-w-6xl flex-col px-8 pt-7">
    <RouterLink
      to="/anagrafiche"
      class="mb-3 inline-flex w-fit items-center gap-1 text-[13px] text-muted-foreground hover:text-foreground"
    >
      <ArrowLeftIcon class="size-3.5" aria-hidden="true" />
      Clienti e fornitori
    </RouterLink>

    <Alert v-if="loadError" variant="destructive">
      <AlertTitle>Non riesco ad aprire l'anagrafica</AlertTitle>
      <AlertDescription>{{ loadError }}</AlertDescription>
    </Alert>

    <Skeleton v-else-if="loading" class="h-96 w-full" />

    <form v-else class="flex flex-col" @submit.prevent="save">
      <header class="flex items-start gap-3 pb-6">
        <h1 class="min-w-0 flex-1 text-2xl font-semibold tracking-tight break-words">{{ title }}</h1>
        <AlertDialog v-if="existing && !deleted">
          <AlertDialogTrigger as-child>
            <Button type="button" variant="outline" size="sm">
              <Trash2Icon data-icon="inline-start" />
              Elimina
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Eliminare {{ existing.displayName }}?</AlertDialogTitle>
              <AlertDialogDescription>
                Sparisce dall'elenco e dalle nuove fatture. I documenti già emessi continuano a mostrarla.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Annulla</AlertDialogCancel>
              <AlertDialogAction @click="remove">Elimina</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </header>

      <Alert v-if="deleted" class="mb-6">
        <ArchiveIcon />
        <AlertTitle>Anagrafica eliminata</AlertTitle>
        <AlertDescription
          >Resta visibile per i documenti che la usano, ma non si può modificare.</AlertDescription
        >
      </Alert>

      <fieldset :disabled="deleted" class="contents">
        <FormSection
          title="Tipo e ruolo"
          description="Lo stesso soggetto può essere sia cliente sia fornitore."
        >
          <ToggleGroup
            type="single"
            variant="outline"
            :model-value="values.type"
            class="w-full"
            :disabled="deleted"
            @update:model-value="chooseType"
          >
            <ToggleGroupItem v-for="o in CONTACT_TYPE_OPTIONS" :key="o.value" :value="o.value" class="flex-1">
              {{ o.label }}
            </ToggleGroupItem>
          </ToggleGroup>
          <div class="flex flex-col gap-1">
            <div class="flex gap-6">
              <CheckboxField name="isCustomer" label="Cliente" />
              <CheckboxField name="isSupplier" label="Fornitore" />
            </div>
            <FieldError :errors="errors.isCustomer ? [errors.isCustomer] : []" />
          </div>
        </FormSection>

        <FormSection
          title="Dati fiscali"
          :description="
            values.type === 'public_administration'
              ? 'Ente, codice ufficio, indirizzo e PEC si possono prendere dall\'Indice PA.'
              : undefined
          "
        >
          <PaSearchDialog v-if="values.type === 'public_administration'" class="self-start" @pick="applyPa" />
          <div v-if="values.type === 'person'" class="grid grid-cols-2 gap-4">
            <TextField name="firstName" label="Nome" />
            <TextField name="lastName" label="Cognome" />
          </div>
          <TextField
            v-else
            name="name"
            :label="values.type === 'public_administration' ? 'Ente' : 'Ragione sociale'"
            description="Per un professionista puoi indicare nome e cognome qui."
          />
          <SelectField name="country" label="Paese" :options="COUNTRIES" class="max-w-xs" />
          <div class="grid grid-cols-2 gap-4">
            <TextField
              name="vatNumber"
              label="Partita IVA"
              uppercase
              :inputmode="italian ? 'numeric' : 'text'"
              :description="italian ? undefined : 'Senza il prefisso del paese.'"
            />
            <TextField name="taxCode" label="Codice fiscale" uppercase />
          </div>
          <ViesFill
            v-if="values.type !== 'public_administration'"
            class="self-start"
            :country="values.country"
            :vat-number="values.vatNumber"
            :current="viesCurrent"
            @fill="applyVies"
            @pa="(n) => (paSuggestion = n)"
          />
          <Alert v-if="paSuggestion && values.type !== 'public_administration'">
            <LandmarkIcon />
            <AlertTitle>È un ente pubblico</AlertTitle>
            <AlertDescription>
              Questa partita IVA è di {{ paSuggestion }}, nell'Indice PA. Alla PA si fattura con il codice
              univoco dell'ufficio.
              <Button
                type="button"
                variant="link"
                class="h-auto p-0"
                @click="(chooseType('public_administration'), (paSuggestion = null))"
                >Imposta come pubblica amministrazione</Button
              >
            </AlertDescription>
          </Alert>
        </FormSection>

        <FormSection title="Indirizzo" description="Serve per intestare le fatture elettroniche.">
          <div class="grid grid-cols-[1fr_7rem] gap-4">
            <TextField name="address" label="Indirizzo" />
            <TextField name="streetNumber" label="Civico" />
          </div>
          <div class="grid grid-cols-[7rem_1fr_6rem] gap-4">
            <TextField name="postalCode" label="CAP" uppercase :inputmode="italian ? 'numeric' : 'text'" />
            <CityField :suggest="italian" />
            <TextField name="province" label="Provincia" uppercase :placeholder="italian ? 'RM' : ''" />
          </div>
        </FormSection>

        <FormSection
          title="Fatturazione elettronica"
          :description="
            values.type === 'public_administration'
              ? 'Per la PA serve il codice univoco dell\'ufficio, di 6 caratteri.'
              : 'Il codice destinatario o la PEC del cliente. Se mancano, la fattura arriva nel suo cassetto fiscale.'
          "
        >
          <div class="grid grid-cols-[12rem_1fr] gap-4">
            <TextField
              name="recipientCode"
              :label="
                values.type === 'public_administration' ? 'Codice univoco ufficio' : 'Codice destinatario'
              "
              uppercase
            />
            <TextField name="pec" label="PEC" type="email" inputmode="email" />
          </div>
        </FormSection>

        <FormSection title="Contatti e note">
          <div class="grid grid-cols-2 gap-4">
            <TextField
              name="email"
              label="Email"
              type="email"
              inputmode="email"
              description="Per inviare le fatture in copia."
            />
            <TextField name="phone" label="Telefono" inputmode="tel" />
          </div>
          <TextField name="notes" label="Note" multiline />
        </FormSection>
      </fieldset>

      <SaveBar
        v-if="!deleted"
        :dirty="dirty"
        :creating="isNew"
        :saving="isSubmitting"
        :label="isNew ? 'Crea anagrafica' : 'Salva'"
        @reset="isNew ? router.push('/anagrafiche') : resetForm()"
      />
    </form>
  </div>
</template>
