<!--
SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
import ContactPicker from '@/components/documents/ContactPicker.vue'
import LinesEditor from '@/components/documents/LinesEditor.vue'
import TotalsPanel from '@/components/documents/TotalsPanel.vue'
import DecimalInput from '@/components/form/DecimalInput.vue'
import FormSection from '@/components/FormSection.vue'
import HealthFields from '@/components/health/HealthFields.vue'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Field, FieldContent, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { useCompany } from '@/composables/useCompany'
import { useDocumentKind } from '@/composables/useDocumentKind'
import { useLeaveGuard } from '@/composables/useLeaveGuard'
import { callCore, CoreError, errorMessage } from '@/lib/core'
import { formToast } from '@/lib/forms'
import { WELFARE_FUND_OPTIONS, WITHHOLDING_REASON_OPTIONS } from '@/lib/options'
import {
  allowedTypes,
  CURRENCIES,
  defaultHealthData,
  DOCUMENT_TYPES,
  EMPTY_LINE,
  eurEquivalents,
  isSelfInvoiceType,
  SELF_INVOICE_TYPE_LABELS,
  issueChecks,
  WELFARE_FUNDS,
  type CompanySnapshot,
  type Contact,
  type ContactSnapshot,
  type DocumentDetail,
  type DocumentDraft,
  type EditableKind,
  type WelfareFund,
} from '@fic/shared'
import { ArrowLeftIcon, CircleAlertIcon, StampIcon } from '@lucide/vue'
import { computed, ref, shallowRef, useId, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'

const route = useRoute()
const router = useRouter()
const { kind, info, base, newLabel, counterpart } = useDocumentKind()
const { company, features } = useCompany()

const id = computed(() => (route.params['id'] ? Number(route.params['id']) : null))
const pad = (n: number) => String(n).padStart(2, '0')
const now = new Date()
const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
const flatRate = computed(() => company.value?.taxRegime === 'RF19')
const isPurchase = computed(() => kind.value === 'purchase')
const isSelfInvoice = computed(() => kind.value === 'self_invoice')
/** Acquisti e autofatture: la controparte è il fornitore; niente cassa, ritenuta e bollo. */
const supplierSide = computed(() => isPurchase.value || isSelfInvoice.value)

function defaults(): DocumentDraft {
  const c = company.value!
  const f = features.value!
  return {
    // Il modulo esiste solo per i tipi che si creano a mano (le sue rotte li limitano).
    kind: kind.value as EditableKind,
    documentType: info.value.fiscal ? info.value.defaultType : null,
    contactId: null,
    date: today,
    dueDate: null,
    reason: '',
    notes: '',
    currency: 'EUR',
    exchangeRate: null,
    exchangeRateDate: null,
    exchangeRateSource: null,
    welfareFund:
      !supplierSide.value && f.welfareFund && c.welfareFund.enabled
        ? {
            type: c.welfareFund.type,
            rate: c.welfareFund.rate,
            subjectToWithholding: c.welfareFund.subjectToWithholding,
          }
        : null,
    withholding:
      !supplierSide.value && f.withholding && c.withholding.enabled
        ? { rate: c.withholding.rate, reason: c.withholding.reason }
        : null,
    stampDuty: false,
    relatedDocumentId: null,
    externalNumber: isPurchase.value ? '' : null,
    // Medici, professioni sanitarie e veterinari: una nuova fattura parte come fattura sanitaria (SPECS §18).
    health: kind.value === 'invoice' && f.healthInvoices ? defaultHealthData(c.activityType, today) : null,
    lines: [{ ...EMPTY_LINE, ...newLineDefaults.value }],
  }
}
// Nel forfettario una nuova riga di vendita è senza IVA, natura N2.2 (SPECS §8); acquisti e autofatture al 22%.
const newLineDefaults = computed(() =>
  flatRate.value && !supplierSide.value
    ? { vatRate: '0', vatNature: 'N2.2' as const }
    : { vatRate: '22', vatNature: null },
)

const draft = ref<DocumentDraft>(defaults())
const contact = shallowRef<Contact | null>(null)
const original = shallowRef(JSON.stringify(draft.value))
const loading = shallowRef(id.value !== null)
const loadError = shallowRef<string | null>(null)
const saving = shallowRef(false)
const attempted = shallowRef(false)
/** Numero della fattura scartata che si sta correggendo; null per le bozze. */
const correcting = shallowRef<string | null>(null)
const serverErrors = shallowRef<Record<string, string>>({})

async function load() {
  if (id.value === null) {
    const cid = Number(route.query['cliente'])
    if (cid) contact.value = await callCore('contacts.get', { id: cid }).catch(() => null)
    return
  }
  try {
    const d = await callCore('documents.get', { id: id.value })
    // Una fattura emessa si modifica solo se scartata dallo SdI: stesso numero e stessa data (SPECS §7.4).
    const discarded = d.status === 'issued' && d.source === 'manual' && d.sdiStatus === 'discarded'
    // Gli acquisti registrati a mano restano modificabili (SPECS §17).
    const manualPurchase = d.kind === 'purchase' && d.source === 'manual'
    if (d.status !== 'draft' && !discarded && !manualPurchase)
      return void router.replace(`${base.value}/${d.id}`)
    correcting.value = discarded ? (d.displayNumber ?? '') : null
    draft.value = pickDraft(d)
    original.value = JSON.stringify(draft.value)
    contact.value = d.contactId ? await callCore('contacts.get', { id: d.contactId }) : null
  } catch (err) {
    loadError.value = errorMessage(err)
  } finally {
    loading.value = false
  }
}
function pickDraft(d: DocumentDetail): DocumentDraft {
  const {
    kind: k,
    documentType,
    contactId,
    date,
    dueDate,
    reason,
    notes,
    currency,
    exchangeRate,
    exchangeRateDate,
  } = d
  return {
    kind: k as DocumentDraft['kind'],
    documentType,
    contactId,
    date,
    dueDate,
    reason,
    notes,
    currency,
    exchangeRate,
    exchangeRateDate,
    exchangeRateSource: d.exchangeRateSource,
    welfareFund: d.welfareFund,
    withholding: d.withholding,
    stampDuty: d.stampDuty,
    relatedDocumentId: d.relatedDocumentId,
    externalNumber: d.kind === 'purchase' ? (d.externalNumber ?? '') : null,
    health: d.health ?? null,
    lines: d.lines,
  }
}
void load()

watch(contact, (c) => (draft.value.contactId = c?.id ?? null))

const dirty = computed(() => JSON.stringify(draft.value) !== original.value)
useLeaveGuard(dirty)

// --- Calcolo dal vivo, con lo stesso codice che userà il core all'emissione ---

const companySnap = computed<CompanySnapshot | null>(() => {
  if (!company.value) return null
  const { featureOverrides: _f, updatedAt: _u, ...rest } = company.value
  return rest
})
const contactSnap = computed<ContactSnapshot | null>(() => {
  if (!contact.value) return null
  const { displayName: _d, createdAt: _c, updatedAt: _u, deletedAt: _x, ...rest } = contact.value
  return rest
})
const check = computed(() =>
  companySnap.value
    ? issueChecks({ draft: draft.value, company: companySnap.value, contact: contactSnap.value, today })
    : null,
)
const blocking = computed(() => check.value?.issues.filter((i) => i.severity === 'error') ?? [])
// Il bollo ha già il suo avviso con il pulsante "Applica il bollo": non si ripete nell'elenco.
const warnings = computed(
  () =>
    check.value?.issues.filter((i) => i.severity === 'warning' && i.code !== 'stamp_duty_suggested') ?? [],
)
/** Errori sui campi: si mostrano dopo il primo salvataggio, per non riempire di rosso un modulo appena aperto. */
const fieldErrors = computed<Record<string, string>>(() => {
  const fromCalc = attempted.value ? Object.fromEntries(blocking.value.map((i) => [i.path, i.message])) : {}
  // Un numero scritto male si segnala subito.
  for (const i of blocking.value) if (i.code === 'invalid_number') fromCalc[i.path] = i.message
  return { ...fromCalc, ...serverErrors.value }
})

// --- Cassa e ritenuta (SPECS §8) ---

const withholdingBlocked = computed<string | null>(() => {
  if (flatRate.value) return 'Nel regime forfettario non si applica la ritenuta.'
  const c = contact.value
  if (c && c.country !== 'IT') return "Cliente estero: non è sostituto d'imposta, niente ritenuta."
  if (c && c.type === 'person' && !c.vatNumber)
    return "Privato senza partita IVA: non è sostituto d'imposta, niente ritenuta."
  return null
})
const withholdingAutoOff = shallowRef(false)
watch(withholdingBlocked, (reason) => {
  if (reason && draft.value.withholding) {
    draft.value.withholding = null
    withholdingAutoOff.value = true
  }
})
const showWelfare = computed(() => Boolean(features.value?.welfareFund) || draft.value.welfareFund !== null)
const showWithholding = computed(
  () => Boolean(features.value?.withholding) || draft.value.withholding !== null,
)

function toggleWelfare(on: boolean) {
  const c = company.value!.welfareFund
  draft.value.welfareFund = on
    ? { type: c.type, rate: c.rate, subjectToWithholding: c.subjectToWithholding }
    : null
}
function toggleWithholding(on: boolean) {
  const c = company.value!.withholding
  draft.value.withholding = on ? { rate: c.rate, reason: c.reason } : null
  withholdingAutoOff.value = false
}
function setWelfareType(type: WelfareFund) {
  if (!draft.value.welfareFund) return
  draft.value.welfareFund = {
    type,
    rate: WELFARE_FUNDS[type].defaultRate,
    subjectToWithholding: WELFARE_FUNDS[type].subjectToWithholding,
  }
}

// --- Fattura sanitaria (SPECS §18) ---

const showHealth = computed(
  () =>
    (kind.value === 'invoice' || kind.value === 'credit_note') &&
    (Boolean(features.value?.healthInvoices) || Boolean(draft.value.health)),
)
function toggleHealth(on: boolean) {
  draft.value.health = on ? defaultHealthData(company.value!.activityType, draft.value.date) : null
  if (on) {
    draft.value.currency = 'EUR'
    draft.value.documentType = info.value.defaultType
  }
}

// --- Valuta (SPECS §9) ---

const rateStatus = shallowRef<'idle' | 'loading' | 'missing'>('idle')
watch(
  () => [draft.value.currency, draft.value.date, draft.value.exchangeRateSource] as const,
  async ([currency, date, source], old, onCleanup) => {
    if (currency === 'EUR') {
      Object.assign(draft.value, { exchangeRate: null, exchangeRateDate: null, exchangeRateSource: null })
      return
    }
    if (source === 'manual') return
    // Non si sovrascrive il cambio di una bozza appena caricata.
    if (!old && draft.value.exchangeRate) return
    let stale = false
    onCleanup(() => (stale = true))
    rateStatus.value = 'loading'
    const r = await callCore('exchangeRates.get', { currency, date }).catch(() => null)
    if (stale) return
    rateStatus.value = r ? 'idle' : 'missing'
    Object.assign(draft.value, {
      exchangeRate: r?.rate ?? null,
      exchangeRateDate: r?.date ?? null,
      exchangeRateSource: 'bancaditalia',
    })
  },
  { immediate: true },
)
function setRateMode(v: unknown) {
  if (v !== 'bancaditalia' && v !== 'manual') return
  draft.value.exchangeRateSource = v
  if (v === 'manual') draft.value.exchangeRateDate ??= draft.value.date
}

// --- Salvataggio ---

async function save() {
  attempted.value = true
  saving.value = true
  serverErrors.value = {}
  try {
    const saved =
      id.value === null
        ? await callCore('documents.create', draft.value)
        : correcting.value !== null
          ? await callCore('documents.correct', { id: id.value, data: draft.value })
          : await callCore('documents.update', { id: id.value, data: draft.value })
    original.value = JSON.stringify(draft.value)
    formToast.saved(
      correcting.value !== null
        ? 'Fattura corretta: ora puoi inviarla di nuovo.'
        : isPurchase.value
          ? 'Acquisto registrato.'
          : 'Bozza salvata.',
    )
    await router.replace(`${base.value}/${saved.id}`)
  } catch (err) {
    if (err instanceof CoreError && err.code === 'validation') {
      serverErrors.value = Object.fromEntries(err.issues.map((i) => [i.path, i.message]))
      void formToast.invalid()
    } else formToast.failed(errorMessage(err))
  } finally {
    saving.value = false
  }
}

const typeOptions = computed(() => allowedTypes(kind.value, features.value))
const ids = {
  contact: useId(),
  date: useId(),
  due: useId(),
  type: useId(),
  reason: useId(),
  notes: useId(),
  rate: useId(),
  external: useId(),
}
const title = computed(() =>
  id.value === null
    ? newLabel.value
    : isPurchase.value
      ? 'Modifica acquisto'
      : correcting.value !== null
        ? `Correggi ${info.value.label.toLowerCase()} ${correcting.value}`
        : `Modifica bozza`,
)
</script>

<template>
  <div class="mx-auto flex max-w-6xl flex-col px-8 pt-7 pb-10">
    <RouterLink
      :to="base"
      class="mb-3 inline-flex w-fit items-center gap-1 text-[13px] text-muted-foreground hover:text-foreground"
    >
      <ArrowLeftIcon class="size-3.5" aria-hidden="true" />
      {{ info.plural }}
    </RouterLink>

    <Alert v-if="loadError" variant="destructive">
      <AlertTitle>Non riesco ad aprire il documento</AlertTitle>
      <AlertDescription>{{ loadError }}</AlertDescription>
    </Alert>
    <Skeleton v-else-if="loading" class="h-96 w-full" />

    <form v-else class="grid grid-cols-1 gap-8 xl:grid-cols-[minmax(0,1fr)_20rem]" @submit.prevent="save">
      <div class="flex min-w-0 flex-col">
        <h1 class="pb-6 text-2xl font-semibold tracking-tight">{{ title }}</h1>

        <FormSection stacked :title="`${counterpart} e date`">
          <Alert v-if="isSelfInvoice">
            <CircleAlertIcon />
            <AlertTitle>{{ flatRate ? 'Regime forfettario' : 'Regime ordinario' }}</AlertTitle>
            <AlertDescription>
              {{
                flatRate
                  ? "L'IVA dell'autofattura non si detrae: si versa con F24 entro il 16 del mese successivo."
                  : "L'IVA dell'autofattura è sia a debito sia a credito: va registrata in entrambi i registri."
              }}
            </AlertDescription>
          </Alert>
          <Field :data-invalid="Boolean(fieldErrors.contactId) || undefined" class="gap-1.5">
            <FieldLabel :for="ids.contact">{{ counterpart }}</FieldLabel>
            <ContactPicker
              :id="ids.contact"
              v-model="contact"
              :role="supplierSide ? 'suppliers' : 'customers'"
              :invalid="Boolean(fieldErrors.contactId)"
            />
            <FieldError :errors="fieldErrors.contactId ? [fieldErrors.contactId] : []" />
          </Field>
          <Field
            v-if="isPurchase"
            :data-invalid="Boolean(fieldErrors.externalNumber) || undefined"
            class="max-w-xs gap-1.5"
          >
            <FieldLabel :for="ids.external">Numero della fattura del fornitore</FieldLabel>
            <Input
              :id="ids.external"
              :model-value="draft.externalNumber ?? ''"
              maxlength="20"
              spellcheck="false"
              :aria-invalid="Boolean(fieldErrors.externalNumber) || undefined"
              @update:model-value="(v) => (draft.externalNumber = String(v))"
            />
            <FieldError :errors="fieldErrors.externalNumber ? [fieldErrors.externalNumber] : []" />
          </Field>
          <div class="grid grid-cols-[11rem_11rem_minmax(0,1fr)] gap-4">
            <Field :data-invalid="Boolean(fieldErrors.date) || undefined" class="gap-1.5">
              <FieldLabel :for="ids.date">Data</FieldLabel>
              <Input
                :id="ids.date"
                v-model="draft.date"
                type="date"
                required
                :disabled="correcting !== null"
                :aria-invalid="Boolean(fieldErrors.date) || undefined"
              />
              <FieldDescription v-if="correcting !== null && !fieldErrors.date"
                >Numero e data restano quelli della fattura scartata.</FieldDescription
              >
              <FieldError :errors="fieldErrors.date ? [fieldErrors.date] : []" />
            </Field>
            <Field :data-invalid="Boolean(fieldErrors.dueDate) || undefined" class="gap-1.5">
              <FieldLabel :for="ids.due">Scadenza</FieldLabel>
              <Input
                :id="ids.due"
                :model-value="draft.dueDate ?? ''"
                type="date"
                :aria-invalid="Boolean(fieldErrors.dueDate) || undefined"
                @update:model-value="(v) => (draft.dueDate = v ? String(v) : null)"
              />
              <FieldDescription v-if="!fieldErrors.dueDate">Vuota: pagamento a vista.</FieldDescription>
              <FieldError :errors="fieldErrors.dueDate ? [fieldErrors.dueDate] : []" />
            </Field>
            <Field
              v-if="info.fiscal && typeOptions.length > 1 && !draft.health"
              :data-invalid="Boolean(fieldErrors.documentType) || undefined"
              class="gap-1.5"
            >
              <FieldLabel :for="ids.type">Tipo</FieldLabel>
              <Select v-model="draft.documentType">
                <SelectTrigger :id="ids.type" class="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem v-for="t in typeOptions" :key="t" :value="t"
                      >{{ isSelfInvoiceType(t) ? SELF_INVOICE_TYPE_LABELS[t] : DOCUMENT_TYPES[t] }} ({{
                        t
                      }})</SelectItem
                    >
                  </SelectGroup>
                </SelectContent>
              </Select>
              <FieldError :errors="fieldErrors.documentType ? [fieldErrors.documentType] : []" />
            </Field>
          </div>
        </FormSection>

        <FormSection
          v-if="showHealth"
          stacked
          title="Spesa sanitaria"
          description="Fattura cartacea al paziente: niente XML né SdI, i dati di spesa vanno al Sistema Tessera Sanitaria."
        >
          <Field orientation="horizontal">
            <FieldContent>
              <FieldLabel>Fattura sanitaria</FieldLabel>
              <FieldError v-if="fieldErrors.health" :errors="[fieldErrors.health]" />
            </FieldContent>
            <Switch
              :model-value="draft.health != null"
              aria-label="Fattura sanitaria"
              @update:model-value="toggleHealth"
            />
          </Field>
          <HealthFields
            v-if="draft.health && company"
            v-model="draft.health"
            :activity="company.activityType"
            :errors="fieldErrors"
            prefix="health."
          />
        </FormSection>

        <FormSection
          stacked
          title="Righe"
          description="Quantità per prezzo, arrotondato al centesimo. L'IVA si calcola sul totale di ogni aliquota."
        >
          <LinesEditor
            v-model:lines="draft.lines"
            :totals="check?.result.lines.map((l) => l.total) ?? []"
            :currency="draft.currency"
            :errors="fieldErrors"
            :show-welfare="draft.welfareFund !== null"
            :show-withholding="draft.withholding !== null"
            :new-line="newLineDefaults"
            :show-products="!supplierSide"
          />
          <FieldError v-if="fieldErrors.lines" :errors="[fieldErrors.lines]" />
        </FormSection>

        <FormSection
          v-if="!supplierSide && (showWelfare || showWithholding)"
          stacked
          title="Previdenza e ritenuta"
          description="Proposte dai Dati azienda; si cambiano per questo documento."
        >
          <template v-if="showWelfare">
            <Field orientation="horizontal">
              <FieldContent>
                <FieldLabel>Cassa previdenziale</FieldLabel>
                <FieldError v-if="fieldErrors.welfareFund" :errors="[fieldErrors.welfareFund]" />
              </FieldContent>
              <Switch
                :model-value="draft.welfareFund !== null"
                aria-label="Cassa previdenziale"
                @update:model-value="toggleWelfare"
              />
            </Field>
            <div v-if="draft.welfareFund" class="grid grid-cols-[1fr_7rem] gap-4">
              <Select
                :model-value="draft.welfareFund.type"
                @update:model-value="(v) => setWelfareType(v as WelfareFund)"
              >
                <SelectTrigger class="w-full" aria-label="Cassa"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem v-for="o in WELFARE_FUND_OPTIONS" :key="o.value" :value="o.value">{{
                      o.label
                    }}</SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
              <DecimalInput
                v-model="draft.welfareFund.rate"
                aria-label="Aliquota della cassa (%)"
                align="right"
              />
            </div>
          </template>
          <template v-if="showWithholding">
            <Field orientation="horizontal" :data-disabled="Boolean(withholdingBlocked) || undefined">
              <FieldContent>
                <FieldLabel>Ritenuta d'acconto</FieldLabel>
                <FieldDescription v-if="withholdingBlocked">
                  {{ withholdingBlocked }}{{ withholdingAutoOff ? ' Tolta in automatico.' : '' }}
                </FieldDescription>
                <FieldError v-if="fieldErrors.withholding" :errors="[fieldErrors.withholding]" />
              </FieldContent>
              <Switch
                :model-value="draft.withholding !== null"
                :disabled="Boolean(withholdingBlocked) && draft.withholding === null"
                aria-label="Ritenuta d'acconto"
                @update:model-value="toggleWithholding"
              />
            </Field>
            <div v-if="draft.withholding" class="grid grid-cols-[7rem_1fr] gap-4">
              <DecimalInput
                v-model="draft.withholding.rate"
                aria-label="Aliquota della ritenuta (%)"
                align="right"
              />
              <Select v-model="draft.withholding.reason">
                <SelectTrigger class="w-full" aria-label="Causale della ritenuta"
                  ><SelectValue
                /></SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem v-for="o in WITHHOLDING_REASON_OPTIONS" :key="o.value" :value="o.value">{{
                      o.label
                    }}</SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
            </div>
          </template>
        </FormSection>

        <FormSection
          v-if="!draft.health"
          stacked
          title="Valuta"
          description="Il cliente vede importi e PDF nella sua valuta; l'XML è sempre in euro."
        >
          <div class="grid grid-cols-[8rem_1fr] items-start gap-4">
            <Select v-model="draft.currency">
              <SelectTrigger class="w-full" aria-label="Valuta"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem v-for="c in CURRENCIES" :key="c" :value="c">{{ c }}</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
            <ToggleGroup
              v-if="draft.currency !== 'EUR'"
              type="single"
              variant="outline"
              :model-value="draft.exchangeRateSource ?? 'bancaditalia'"
              @update:model-value="setRateMode"
            >
              <ToggleGroupItem value="bancaditalia">Cambio Banca d'Italia</ToggleGroupItem>
              <ToggleGroupItem value="manual">Cambio manuale</ToggleGroupItem>
            </ToggleGroup>
          </div>
          <template v-if="draft.currency !== 'EUR'">
            <div v-if="draft.exchangeRateSource === 'manual'" class="grid grid-cols-2 gap-4">
              <Field class="gap-1.5" :data-invalid="Boolean(fieldErrors.exchangeRate) || undefined">
                <FieldLabel :for="ids.rate">{{ draft.currency }} per 1 EUR</FieldLabel>
                <DecimalInput
                  :id="ids.rate"
                  :model-value="draft.exchangeRate ?? ''"
                  @update:model-value="(v) => (draft.exchangeRate = v || null)"
                />
                <FieldError :errors="fieldErrors.exchangeRate ? [fieldErrors.exchangeRate] : []" />
              </Field>
              <Field class="gap-1.5">
                <FieldLabel>Data del cambio</FieldLabel>
                <Input
                  :model-value="draft.exchangeRateDate ?? ''"
                  type="date"
                  @update:model-value="(v) => (draft.exchangeRateDate = v ? String(v) : null)"
                />
              </Field>
            </div>
            <p v-else class="text-[13px] text-muted-foreground" aria-live="polite">
              <template v-if="rateStatus === 'loading'">Cerco il cambio della Banca d'Italia…</template>
              <template v-else-if="draft.exchangeRate">
                1 EUR = {{ draft.exchangeRate.replace('.', ',') }} {{ draft.currency }}, quotazione del
                {{ draft.exchangeRateDate?.split('-').reverse().join('/') }}.
              </template>
              <span v-else class="text-destructive">
                Cambio non disponibile (servizio non raggiungibile o valuta non quotata): la bozza si salva,
                ma per emettere serve il cambio manuale.
              </span>
            </p>
          </template>
        </FormSection>

        <FormSection stacked title="Causale e note">
          <Field class="gap-1.5">
            <FieldLabel :for="ids.reason">Causale</FieldLabel>
            <Textarea :id="ids.reason" v-model="draft.reason" maxlength="2000" class="min-h-16" />
            <FieldDescription>{{
              draft.health ? 'Compare nella fattura.' : 'Compare nella fattura elettronica.'
            }}</FieldDescription>
          </Field>
          <Field class="gap-1.5">
            <FieldLabel :for="ids.notes">Note</FieldLabel>
            <Textarea :id="ids.notes" v-model="draft.notes" maxlength="5000" class="min-h-16" />
            <FieldDescription>Solo nel PDF, per il cliente.</FieldDescription>
          </Field>
        </FormSection>
      </div>

      <aside class="flex flex-col gap-4 xl:sticky xl:top-6 xl:self-start">
        <div class="flex flex-col gap-4 rounded-lg border p-4">
          <h2 class="text-[15px] font-semibold">Totali</h2>
          <TotalsPanel
            v-if="check"
            :totals="{
              ...check.result,
              welfareAmount: check.result.welfareFund?.amount ?? null,
              withholdingAmount: check.result.withholding?.amount ?? null,
            }"
            :currency="draft.currency"
            :welfare="draft.welfareFund"
            :withholding-rate="draft.withholding?.rate"
            :exchange="draft.exchangeRate ? { rate: draft.exchangeRate, date: draft.exchangeRateDate } : null"
            :eur-total="eurEquivalents(check.result, draft.currency, draft.exchangeRate)?.total ?? null"
          />
          <Field v-if="!supplierSide" orientation="horizontal" class="border-t pt-3">
            <FieldContent>
              <FieldLabel class="text-[13px]">{{
                draft.health ? 'Marca da bollo (€ 2,00)' : 'Bollo virtuale (€ 2,00)'
              }}</FieldLabel>
            </FieldContent>
            <Switch
              v-model="draft.stampDuty"
              :aria-label="draft.health ? 'Marca da bollo' : 'Bollo virtuale'"
            />
          </Field>
          <Alert v-if="!supplierSide && check?.result.stampDuty.suggested">
            <StampIcon />
            <AlertTitle class="text-[13px]">Serve il bollo</AlertTitle>
            <AlertDescription class="flex flex-col items-start gap-2 text-[13px]">
              Le operazioni senza IVA superano € 77,47.
              <Button type="button" size="sm" variant="outline" @click="draft.stampDuty = true"
                >Applica il bollo</Button
              >
            </AlertDescription>
          </Alert>
        </div>

        <div
          v-if="blocking.length || warnings.length"
          class="flex flex-col gap-2 rounded-lg border p-4 text-[13px]"
        >
          <h2 class="flex items-center gap-1.5 text-[13px] font-semibold">
            <CircleAlertIcon class="size-4 text-muted-foreground" aria-hidden="true" />
            {{ isPurchase ? "Per registrare l'acquisto" : 'Prima di emettere' }}
          </h2>
          <ul class="flex list-disc flex-col gap-1 pl-5">
            <li v-for="i in blocking" :key="i.path + i.code">{{ i.message }}</li>
            <li v-for="w in warnings" :key="w.path + w.code" class="text-muted-foreground">
              {{ w.message }}
            </li>
          </ul>
          <p v-if="correcting === null && !isPurchase" class="text-muted-foreground">
            La bozza si può salvare anche così.
          </p>
        </div>

        <Button type="submit" :disabled="saving">
          <Spinner v-if="saving" data-icon="inline-start" />
          {{
            correcting !== null
              ? 'Salva la correzione'
              : isPurchase
                ? id === null
                  ? "Registra l'acquisto"
                  : 'Salva'
                : 'Salva bozza'
          }}
        </Button>
      </aside>
    </form>
  </div>
</template>
