<!--
SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
import SelectField from '@/components/form/SelectField.vue'
import SwitchField from '@/components/form/SwitchField.vue'
import CityField from '@/components/form/CityField.vue'
import TextField from '@/components/form/TextField.vue'
import ViesFill, { type ViesPatch } from '@/components/ViesFill.vue'
import ActivityPicker from '@/components/ActivityPicker.vue'
import CompanyLogoField from '@/components/CompanyLogoField.vue'
import PdfCreditField from '@/components/PdfCreditField.vue'
import FormSection from '@/components/FormSection.vue'
import SdiSettingsCard from '@/components/SdiSettingsCard.vue'
import EmailSettingsCard from '@/components/EmailSettingsCard.vue'
import PosSettingsCard from '@/components/PosSettingsCard.vue'
import LegalStorageCard from '@/components/LegalStorageCard.vue'
import TsCredentialsCard from '@/components/health/TsCredentialsCard.vue'
import SaveBar from '@/components/SaveBar.vue'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Field, FieldContent, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Switch } from '@/components/ui/switch'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { useCompany } from '@/composables/useCompany'
import { useLeaveGuard } from '@/composables/useLeaveGuard'
import { callCore, errorMessage } from '@/lib/core'
import { applyServerIssues, formToast, zodForm } from '@/lib/forms'
import {
  LIQUIDATION_OPTIONS,
  REGIME_OPTIONS,
  SHAREHOLDER_OPTIONS,
  WELFARE_FUND_OPTIONS,
  WITHHOLDING_REASON_OPTIONS,
} from '@/lib/options'
import {
  CompanySchema,
  missingForInvoicing,
  resolveFeatures,
  WELFARE_FUNDS,
  type CompanyInput,
  type Feature,
} from '@fic/shared'
import { CircleAlertIcon, MapPinIcon } from '@lucide/vue'
import { useForm } from 'vee-validate'
import { computed, shallowRef, useId, watch } from 'vue'

const { company, set } = useCompany()

function toInput(): CompanyInput {
  const { updatedAt: _u, ...rest } = company.value!
  return structuredClone(rest)
}

const { values, meta, setFieldValue, setErrors, handleSubmit, isSubmitting, resetForm } =
  useForm<CompanyInput>({
    // I campi nascosti (passi, sezioni opzionali) conservano il loro valore.
    keepValuesOnUnmount: true,
    validationSchema: zodForm(CompanySchema),
    initialValues: toInput(),
  })
const dirty = computed(() => meta.value.dirty)
useLeaveGuard(dirty)

const identity = shallowRef<'person' | 'company'>(values.firstName || values.lastName ? 'person' : 'company')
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

// Segnali che il tipo di attività non corrisponde agli altri dati: solo un suggerimento, mai un blocco.
const activityHint = computed(() => {
  if (values.activityType === 'professional' && values.rea.enabled)
    return "Hai indicato l'iscrizione al Registro delle imprese (REA): di solito vuol dire «Impresa, artigiano o commerciante», senza ritenuta d'acconto."
  if (values.activityType === 'business' && values.welfareFund.enabled)
    return 'Hai attivato la cassa previdenziale (o la rivalsa INPS): è dei liberi professionisti, non delle imprese.'
  return null
})

// Profilo funzioni: default da attività e regime, più le scelte manuali.
const FEATURE_LABELS: Record<Feature, { label: string; description: string }> = {
  welfareFund: {
    label: 'Cassa previdenziale',
    description: 'Rivalsa INPS o contributo integrativo in fattura.',
  },
  withholding: { label: "Ritenuta d'acconto", description: "Trattenuta dal cliente sostituto d'imposta." },
  parcella: { label: 'Parcella (TD06)', description: 'Tipo di documento per i professionisti.' },
  healthInvoices: {
    label: 'Fatture sanitarie e Sistema TS',
    description: 'Fatture cartacee ai pazienti e invio delle spese.',
  },
  selfInvoices: {
    label: 'Acquisti esteri e autofatture',
    description: 'Integrazioni TD16–TD19 e reverse charge.',
  },
  flatRateVat: {
    label: 'IVA da versare con F24',
    description: 'Per il forfettario che riceve fatture in reverse charge.',
  },
}
const defaults = computed(() =>
  resolveFeatures({ activityType: values.activityType, taxRegime: values.taxRegime }),
)
const effective = computed(() =>
  resolveFeatures({
    activityType: values.activityType,
    taxRegime: values.taxRegime,
    overrides: values.featureOverrides,
  }),
)
function toggleFeature(f: Feature, on: boolean) {
  const overrides = { ...values.featureOverrides }
  if (on === defaults.value[f]) delete overrides[f]
  else overrides[f] = on
  setFieldValue('featureOverrides', overrides)
}
const featureIds = Object.fromEntries((Object.keys(FEATURE_LABELS) as Feature[]).map((f) => [f, useId()]))

// Cambiando cassa si propongono aliquota e assoggettamento tipici (SPECS §8).
watch(
  () => values.welfareFund.type,
  (type, old) => {
    if (!old || type === old) return
    setFieldValue('welfareFund.rate', WELFARE_FUNDS[type].defaultRate)
    setFieldValue('welfareFund.subjectToWithholding', WELFARE_FUNDS[type].subjectToWithholding)
  },
)
const flatRate = computed(() => values.taxRegime === 'RF19')
watch(flatRate, (fr) => fr && setFieldValue('withholding.enabled', false))

const missing = computed(() => missingForInvoicing(values))

const save = handleSubmit(
  async (data) => {
    try {
      const saved = await callCore('company.save', data)
      set(saved)
      resetForm({ values: toInput() })
      void formToast.saved('Dati azienda salvati.')
    } catch (err) {
      if (applyServerIssues(err, setErrors)) void formToast.invalid()
      else void formToast.failed(errorMessage(err))
    }
  },
  () => void formToast.invalid(),
)
</script>

<template>
  <form class="mx-auto flex max-w-6xl flex-col px-8 pt-7" @submit.prevent="save">
    <header class="flex flex-col gap-1 pb-6">
      <h1 class="text-2xl font-semibold tracking-tight">Dati azienda</h1>
      <p class="text-muted-foreground">
        Compaiono su fatture, XML e PDF. Le fatture già emesse non cambiano.
      </p>
    </header>

    <Alert v-if="missing.length" class="mb-6">
      <MapPinIcon />
      <AlertTitle>Per emettere fatture elettroniche mancano: {{ missing.join(', ') }}</AlertTitle>
      <AlertDescription>Li trovi nella sezione Sede, qui sotto.</AlertDescription>
    </Alert>

    <FormSection title="Attività e regime" description="Decidono quali funzioni compaiono nell'app.">
      <div class="flex flex-col gap-1.5">
        <span id="activity-label" class="text-sm font-medium">Che lavoro fai?</span>
        <ActivityPicker
          :model-value="values.activityType"
          labelledby="activity-label"
          @update:model-value="(v) => setFieldValue('activityType', v)"
        />
      </div>
      <Alert v-if="activityHint">
        <CircleAlertIcon class="text-status-warning" />
        <AlertTitle>Controlla il tipo di attività</AlertTitle>
        <AlertDescription>{{ activityHint }}</AlertDescription>
      </Alert>
      <SelectField name="taxRegime" label="Regime fiscale" :options="REGIME_OPTIONS" />
      <div class="flex flex-col divide-y rounded-lg border">
        <Field
          v-for="(info, f) in FEATURE_LABELS"
          :key="f"
          orientation="horizontal"
          class="px-4 py-3"
          :data-disabled="(f === 'withholding' && flatRate) || undefined"
        >
          <FieldContent>
            <FieldLabel :for="featureIds[f]">{{ info.label }}</FieldLabel>
            <FieldDescription>
              {{ info.description }}
              <template v-if="effective[f] !== defaults[f]"> Scelta manuale.</template>
            </FieldDescription>
          </FieldContent>
          <Switch
            :id="featureIds[f]"
            :model-value="effective[f]"
            :disabled="f === 'withholding' && flatRate"
            @update:model-value="(v: boolean) => toggleFeature(f, v)"
          />
        </Field>
      </div>
    </FormSection>

    <FormSection title="Dati fiscali" description="Come compari come cedente nelle fatture.">
      <ToggleGroup
        type="single"
        variant="outline"
        :model-value="identity"
        class="w-full"
        @update:model-value="chooseIdentity"
      >
        <ToggleGroupItem value="person" class="flex-1">Persona fisica o ditta individuale</ToggleGroupItem>
        <ToggleGroupItem value="company" class="flex-1">Società o ente</ToggleGroupItem>
      </ToggleGroup>
      <div v-if="identity === 'person'" class="grid grid-cols-2 gap-4">
        <TextField name="firstName" label="Nome" />
        <TextField name="lastName" label="Cognome" />
      </div>
      <TextField v-else name="name" label="Ragione sociale" />
      <div class="grid grid-cols-2 gap-4">
        <TextField name="vatNumber" label="Partita IVA" inputmode="numeric" />
        <TextField name="taxCode" label="Codice fiscale" uppercase />
      </div>
      <ViesFill
        class="self-start"
        :country="values.country"
        :vat-number="values.vatNumber"
        :current="viesCurrent"
        :fill-name="identity === 'company'"
        @fill="applyVies"
      />
    </FormSection>

    <FormSection title="Sede" description="Indirizzo della sede legale o del domicilio fiscale.">
      <div class="grid grid-cols-[1fr_7rem] gap-4">
        <TextField name="address" label="Indirizzo" />
        <TextField name="streetNumber" label="Civico" />
      </div>
      <div class="grid grid-cols-[7rem_1fr_6rem] gap-4">
        <TextField name="postalCode" label="CAP" inputmode="numeric" />
        <CityField :suggest="values.country === 'IT'" />
        <TextField name="province" label="Provincia" uppercase placeholder="RM" />
      </div>
    </FormSection>

    <FormSection
      title="Logo e PDF"
      description="Il logo compare in alto nei PDF e nelle email. PNG, JPEG o SVG: le immagini grandi si riducono da sole. Si salva subito."
    >
      <CompanyLogoField />
      <PdfCreditField />
    </FormSection>

    <FormSection title="Iscrizione al REA" description="Per le imprese iscritte al Registro delle imprese.">
      <SwitchField name="rea.enabled" label="Iscritta al REA" />
      <template v-if="values.rea.enabled">
        <div class="grid grid-cols-[8rem_1fr] gap-4">
          <TextField name="rea.office" label="Ufficio (provincia)" uppercase placeholder="MI" />
          <TextField name="rea.number" label="Numero REA" uppercase />
        </div>
        <div class="grid grid-cols-3 gap-4">
          <TextField name="rea.shareCapital" label="Capitale sociale (€)" inputmode="decimal" />
          <SelectField name="rea.soleShareholder" label="Soci" :options="SHAREHOLDER_OPTIONS" />
          <SelectField name="rea.liquidation" label="Stato" :options="LIQUIDATION_OPTIONS" />
        </div>
      </template>
    </FormSection>

    <FormSection title="Contatti" description="La PEC serve anche per inviare le fatture allo SdI.">
      <div class="grid grid-cols-2 gap-4">
        <TextField name="email" label="Email" type="email" inputmode="email" />
        <TextField name="pec" label="PEC" type="email" inputmode="email" />
      </div>
      <TextField name="phone" label="Telefono" inputmode="tel" class="max-w-xs" />
    </FormSection>

    <FormSection
      title="Invio allo SdI"
      description="Canale per trasmettere le fatture elettroniche e ricevere quelle dei fornitori. Si salva a parte."
    >
      <SdiSettingsCard />
    </FormSection>

    <FormSection
      title="Email ai clienti"
      description="Account di posta da cui partono i documenti con il PDF allegato. Si salva a parte."
    >
      <EmailSettingsCard />
    </FormSection>

    <FormSection
      title="Conservazione a norma"
      description="Le fatture elettroniche si conservano per 10 anni. Si salva a parte."
    >
      <LegalStorageCard />
    </FormSection>

    <FormSection
      v-if="effective.healthInvoices"
      title="Sistema Tessera Sanitaria"
      description="Per trasmettere le spese sanitarie dei pazienti. Si salva a parte."
    >
      <TsCredentialsCard />
    </FormSection>

    <FormSection title="Pagamento" description="Compare nelle fatture come modalità di pagamento (bonifico).">
      <TextField name="iban" label="IBAN" uppercase placeholder="IT60 X054 2811 1010 0000 0123 456" />
      <TextField
        name="paymentBeneficiary"
        label="Beneficiario"
        description="Solo se l'intestatario del conto è diverso da chi emette la fattura."
      />
    </FormSection>

    <FormSection
      title="Pagamenti con il POS"
      description="Collega un lettore SumUp o un POS bancario per incassare con la carta dalla scheda della fattura. Si salva a parte."
    >
      <PosSettingsCard />
    </FormSection>

    <FormSection
      v-if="effective.welfareFund || effective.withholding"
      title="Previdenza e ritenuta"
      description="Valori proposti in ogni nuova fattura; si cambiano documento per documento."
    >
      <template v-if="effective.welfareFund">
        <SwitchField name="welfareFund.enabled" label="Applica la cassa previdenziale" />
        <div v-if="values.welfareFund.enabled" class="grid grid-cols-[1fr_8rem] gap-4">
          <SelectField name="welfareFund.type" label="Cassa" :options="WELFARE_FUND_OPTIONS" />
          <TextField name="welfareFund.rate" label="Aliquota (%)" inputmode="decimal" />
        </div>
        <SwitchField
          v-if="values.welfareFund.enabled"
          name="welfareFund.subjectToWithholding"
          label="Il contributo è soggetto a ritenuta"
          description="Sì per la rivalsa INPS, no per i contributi integrativi delle casse."
        />
      </template>
      <template v-if="effective.withholding">
        <SwitchField
          name="withholding.enabled"
          label="Applica la ritenuta d'acconto"
          :description="flatRate ? 'Nel regime forfettario non si applica.' : undefined"
          :disabled="flatRate"
        />
        <div v-if="values.withholding.enabled" class="grid grid-cols-[8rem_1fr] gap-4">
          <TextField name="withholding.rate" label="Aliquota (%)" inputmode="decimal" />
          <SelectField name="withholding.reason" label="Causale" :options="WITHHOLDING_REASON_OPTIONS" />
        </div>
      </template>
    </FormSection>

    <SaveBar :dirty="dirty" :saving="isSubmitting" @reset="resetForm({ values: toInput() })" />
  </form>
</template>
