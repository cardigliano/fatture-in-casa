<!--
SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
import SelectField from '@/components/form/SelectField.vue'
import CityField from '@/components/form/CityField.vue'
import TextField from '@/components/form/TextField.vue'
import ViesFill, { type ViesPatch } from '@/components/ViesFill.vue'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from '@/components/ui/field'
import { Spinner } from '@/components/ui/spinner'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { useCompany } from '@/composables/useCompany'
import { useOpenBackup } from '@/composables/useOpenBackup'
import { callCore, errorMessage } from '@/lib/core'
import { applyServerIssues, zodForm } from '@/lib/forms'
import { REGIME_OPTIONS } from '@/lib/options'
import { CompanySchema, EMPTY_COMPANY, type ActivityType, type CompanyInput } from '@fic/shared'
import { ArrowLeftIcon, ArrowRightIcon } from '@lucide/vue'
import { useForm } from 'vee-validate'
import { computed, shallowRef, watch } from 'vue'
import { useRouter } from 'vue-router'
import { toast } from 'vue-sonner'
import ActivityPicker from '../components/ActivityPicker.vue'
import UsageNotices from '../components/legal/UsageNotices.vue'
import AppLogo from '../components/AppLogo.vue'
import RestoreDialog from '../components/backup/RestoreDialog.vue'

const router = useRouter()
const { set } = useCompany()

const { values, errors, validateField, setFieldValue, setErrors, handleSubmit, isSubmitting } =
  useForm<CompanyInput>({
    // I campi nascosti (passi, sezioni opzionali) conservano il loro valore.
    keepValuesOnUnmount: true,
    validationSchema: zodForm(CompanySchema),
    initialValues: structuredClone(EMPTY_COMPANY),
  })

const step = shallowRef(1)

// Arriva da un altro computer o da un backup: si ripristina invece di ricominciare.
const restorePath = shallowRef<string | null>(null)
const restoreOpen = shallowRef(false)
const openBackup = useOpenBackup()
watch(
  openBackup.requested,
  () => {
    const p = openBackup.take()
    if (p) {
      restorePath.value = p
      restoreOpen.value = true
    }
  },
  { immediate: true },
)
async function pickRestore() {
  const [path] = await window.fic.pickFiles('backup')
  if (!path) return
  restorePath.value = path
  restoreOpen.value = true
}
const STEPS = ['La tua attività', 'Dati fiscali', 'Sede e contatti']
/** Ditta individuale o professionista (nome e cognome) oppure società (ragione sociale). */
const identity = shallowRef<'person' | 'company'>('person')

const STEP_FIELDS: Record<number, (keyof CompanyInput)[]> = {
  1: ['activityType', 'taxRegime'],
  2: ['name', 'firstName', 'lastName', 'vatNumber', 'taxCode'],
  3: ['address', 'streetNumber', 'postalCode', 'city', 'province', 'email', 'pec'],
}

// Nessuna attività predefinita: chi va avanti senza leggere non finisce nel profilo sbagliato.
const activityChosen = shallowRef(false)
const activityError = shallowRef<string | null>(null)
function chooseActivity(v: ActivityType) {
  setFieldValue('activityType', v)
  activityChosen.value = true
  activityError.value = null
  // L'identità più probabile (si cambia al passo dopo): società per le imprese, persona fisica per gli altri.
  chooseIdentity(v === 'business' ? 'company' : 'person')
}

function chooseIdentity(v: unknown) {
  if (v !== 'person' && v !== 'company') return
  identity.value = v
  if (v === 'company') {
    setFieldValue('firstName', '')
    setFieldValue('lastName', '')
  } else setFieldValue('name', '')
}

const viesCurrent = computed(() => ({
  name: values.name,
  address: values.address,
  streetNumber: values.streetNumber,
  postalCode: values.postalCode,
  city: values.city,
  province: values.province,
}))
function applyVies(patch: ViesPatch) {
  for (const [k, v] of Object.entries(patch)) setFieldValue(k as keyof CompanyInput, v)
}

async function next() {
  if (step.value === 1 && !activityChosen.value) {
    activityError.value = 'Scegli il tipo di attività: decide quali funzioni vedi.'
    return
  }
  const results = await Promise.all(STEP_FIELDS[step.value]!.map((f) => validateField(f)))
  if (results.every((r) => r.valid)) step.value++
}

/** Riporta al primo passo che contiene un campo da correggere. */
function goToFirstError(paths: string[]) {
  const first = paths[0]?.split('.')[0] as keyof CompanyInput | undefined
  const target = Object.entries(STEP_FIELDS).find(([, f]) => first && f.includes(first))
  if (target) step.value = Number(target[0])
}

// Avvertenze d'uso: si confermano una volta, prima di entrare nell'app (vale anche per "Completa dopo").
const noticesRead = shallowRef(false)
const noticesError = shallowRef<string | null>(null)
function finish() {
  if (!noticesRead.value) {
    noticesError.value = 'Spunta la casella per confermare di aver letto le avvertenze.'
    return
  }
  void save()
}
watch(noticesRead, (v) => v && (noticesError.value = null))

const save = handleSubmit(
  async (data) => {
    // Default ragionevoli per i professionisti in regime ordinario; si cambiano in Dati azienda.
    const professional = data.activityType !== 'business'
    const withDefaults: CompanyInput = {
      ...data,
      withholding: { ...data.withholding, enabled: professional && data.taxRegime !== 'RF19' },
    }
    try {
      const saved = await callCore('company.save', withDefaults)
      set(saved)
      toast.success('Fatto. Puoi cominciare a fatturare.')
      await router.replace('/')
    } catch (err) {
      if (applyServerIssues(err, setErrors)) goToFirstError(Object.keys(errors.value))
      else toast.error(errorMessage(err))
    }
  },
  ({ errors: invalid }) => {
    goToFirstError(Object.keys(invalid))
  },
)

const isLast = computed(() => step.value === STEPS.length)
</script>

<template>
  <div class="flex min-h-full flex-col items-center bg-sidebar px-6 py-12">
    <div class="flex w-full max-w-xl flex-col gap-8">
      <header class="flex flex-col gap-4">
        <div class="flex items-center gap-2 font-semibold text-primary">
          <AppLogo class="size-7" />
          <span class="text-base">Fatture in Casa</span>
        </div>
        <div class="flex flex-col gap-1">
          <h1 class="text-2xl font-semibold tracking-tight">{{ STEPS[step - 1] }}</h1>
          <p class="text-muted-foreground">
            Passo {{ step }} di {{ STEPS.length }}. I dati restano su questo computer e si cambiano quando
            vuoi in Dati azienda.
          </p>
        </div>
        <ol class="grid grid-cols-3 gap-2" aria-label="Avanzamento">
          <li
            v-for="(label, i) in STEPS"
            :key="label"
            :aria-current="i + 1 === step ? 'step' : undefined"
            :class="['h-1 rounded-full', i + 1 <= step ? 'bg-primary' : 'bg-border']"
          >
            <span class="sr-only">{{ label }}</span>
          </li>
        </ol>
      </header>

      <form
        class="flex flex-col gap-8 rounded-xl border bg-background p-6"
        @submit.prevent="isLast ? finish() : next()"
      >
        <FieldGroup v-if="step === 1">
          <FieldSet>
            <FieldLegend id="activity-legend" variant="label">Che lavoro fai?</FieldLegend>
            <FieldDescription
              >Decide quali funzioni vedi: cassa e ritenuta, Sistema TS, autofatture. Si cambia anche
              dopo.</FieldDescription
            >
            <ActivityPicker
              :model-value="activityChosen ? values.activityType : null"
              :invalid="Boolean(activityError)"
              labelledby="activity-legend"
              @update:model-value="chooseActivity"
            />
            <FieldError v-if="activityError" :errors="[activityError]" />
          </FieldSet>
          <SelectField
            name="taxRegime"
            label="Regime fiscale"
            :options="REGIME_OPTIONS"
            description="Se non sei sicuro, chiedi al tuo commercialista. Si cambia anche dopo."
          />
        </FieldGroup>

        <FieldGroup v-else-if="step === 2">
          <Field class="gap-1.5">
            <FieldLabel>Fatturi come</FieldLabel>
            <ToggleGroup
              type="single"
              variant="outline"
              :model-value="identity"
              class="w-full"
              @update:model-value="chooseIdentity"
            >
              <ToggleGroupItem value="person" class="flex-1"
                >Persona fisica o ditta individuale</ToggleGroupItem
              >
              <ToggleGroupItem value="company" class="flex-1">Società o ente</ToggleGroupItem>
            </ToggleGroup>
          </Field>
          <div v-if="identity === 'person'" class="grid grid-cols-2 gap-4">
            <TextField name="firstName" label="Nome" autocomplete="given-name" />
            <TextField name="lastName" label="Cognome" autocomplete="family-name" />
          </div>
          <TextField v-else name="name" label="Ragione sociale" autocomplete="organization" />
          <div class="grid grid-cols-2 gap-4">
            <TextField name="vatNumber" label="Partita IVA" inputmode="numeric" placeholder="11 cifre" />
            <TextField
              name="taxCode"
              label="Codice fiscale"
              uppercase
              :description="
                identity === 'person' ? 'Il tuo codice fiscale personale.' : 'Se diverso dalla partita IVA.'
              "
            />
          </div>
          <ViesFill
            class="self-start"
            :country="values.country"
            :vat-number="values.vatNumber"
            :current="viesCurrent"
            :fill-name="identity === 'company'"
            @fill="applyVies"
          />
        </FieldGroup>

        <FieldGroup v-else>
          <FieldDescription
            >Servono per emettere fatture elettroniche. Se preferisci, completali dopo.</FieldDescription
          >
          <div class="grid grid-cols-[1fr_7rem] gap-4">
            <TextField name="address" label="Indirizzo" autocomplete="address-line1" />
            <TextField name="streetNumber" label="Civico" />
          </div>
          <div class="grid grid-cols-[7rem_1fr_6rem] gap-4">
            <TextField name="postalCode" label="CAP" inputmode="numeric" autocomplete="postal-code" />
            <CityField :suggest="values.country === 'IT'" />
            <TextField name="province" label="Provincia" uppercase placeholder="RM" />
          </div>
          <div class="grid grid-cols-2 gap-4">
            <TextField name="email" label="Email" type="email" inputmode="email" autocomplete="email" />
            <TextField
              name="pec"
              label="PEC"
              type="email"
              inputmode="email"
              description="Serve per inviare allo SdI."
            />
          </div>
        </FieldGroup>

        <FieldError v-if="step === 1 && errors.activityType" :errors="[errors.activityType]" />

        <FieldSet v-if="isLast" class="gap-3 rounded-lg border bg-background p-4">
          <FieldLegend variant="label">Prima di iniziare</FieldLegend>
          <UsageNotices />
          <Field orientation="horizontal" class="gap-2" :data-invalid="noticesError ? true : undefined">
            <Checkbox
              id="notices-read"
              :model-value="noticesRead"
              :aria-invalid="noticesError ? true : undefined"
              @update:model-value="(v) => (noticesRead = v === true)"
            />
            <FieldLabel for="notices-read" class="font-normal">Ho letto le avvertenze</FieldLabel>
          </Field>
          <FieldError v-if="noticesError" :errors="[noticesError]" />
        </FieldSet>

        <div class="flex items-center gap-2">
          <Button v-if="step > 1" type="button" variant="ghost" @click="step--">
            <ArrowLeftIcon data-icon="inline-start" />
            Indietro
          </Button>
          <Button
            v-if="isLast"
            type="button"
            variant="outline"
            class="ml-auto"
            :disabled="isSubmitting"
            @click="finish"
          >
            Completa dopo
          </Button>
          <Button type="submit" :class="isLast ? '' : 'ml-auto'" :disabled="isSubmitting">
            <Spinner v-if="isSubmitting" data-icon="inline-start" />
            {{ isLast ? 'Inizia a usare Fatture in Casa' : 'Avanti' }}
            <ArrowRightIcon v-if="!isLast" data-icon="inline-end" />
          </Button>
        </div>
      </form>

      <p v-if="step === 1" class="text-center text-[13px] text-muted-foreground">
        Usavi già Fatture in Casa su un altro computer?
        <button type="button" class="font-medium text-primary hover:underline" @click="pickRestore">
          Ripristina da un backup
        </button>
      </p>
      <RestoreDialog v-model:open="restoreOpen" :path="restorePath" first-run />
    </div>
  </div>
</template>
