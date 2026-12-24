<!--
SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
import ImportedRateCard from '@/components/documents/ImportedRateCard.vue'
import EmailCard from '@/components/documents/EmailCard.vue'
import PaymentsCard from '@/components/documents/PaymentsCard.vue'
import SdiCard from '@/components/documents/SdiCard.vue'
import TsCard from '@/components/health/TsCard.vue'
import PurchaseSelfInvoiceCard from '@/components/self-invoices/PurchaseSelfInvoiceCard.vue'
import TotalsPanel from '@/components/documents/TotalsPanel.vue'
import XmlPreviewDialog from '@/components/documents/XmlPreviewDialog.vue'
import StatusBadge from '@/components/StatusBadge.vue'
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
import { Checkbox } from '@/components/ui/checkbox'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useDocumentFiles } from '@/composables/useDocumentFiles'
import { formatDate, useDocumentKind } from '@/composables/useDocumentKind'
import { callCore, CoreError, errorMessage } from '@/lib/core'
import {
  DOCUMENT_TYPES,
  formatDecimal,
  formatEuro,
  KINDS,
  type DocumentDetail,
  type DocumentEmailState,
  type DocumentKind,
} from '@fic/shared'
import {
  ArrowLeftIcon,
  CircleAlertIcon,
  FileCodeIcon,
  FileDownIcon,
  FileMinusIcon,
  FilePlusIcon,
  PencilIcon,
  StampIcon,
  Trash2Icon,
} from '@lucide/vue'
import { computed, shallowRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { toast } from 'vue-sonner'

const route = useRoute()
const router = useRouter()
const { info, base, issuedLabel, counterpart } = useDocumentKind()

const doc = shallowRef<DocumentDetail>()
const error = shallowRef<string | null>(null)
const nextNumber = shallowRef<string | null>(null)
const busy = shallowRef(false)
const { saving, savePdf, saveXml, saveOriginal } = useDocumentFiles(() => doc.value!.id)

/** Documenti che si mandano al cliente via email (SPECS §20). */
const SENDABLE: DocumentKind[] = ['invoice', 'credit_note', 'quote', 'proforma']
const emailState = shallowRef<DocumentEmailState | null>(null)
const sendAfterIssue = shallowRef(false)

async function load() {
  try {
    doc.value = await callCore('documents.get', { id: Number(route.params['id']) })
    error.value = null
    if (doc.value.status === 'draft')
      nextNumber.value = (await callCore('documents.nextNumber', { id: doc.value.id })).displayNumber
    // Nella finestra di emissione: "Invia anche via email al cliente", se l'account è pronto.
    emailState.value =
      doc.value.status === 'draft' && SENDABLE.includes(doc.value.kind)
        ? await callCore('email.document', { id: doc.value.id }).catch(() => null)
        : null
    sendAfterIssue.value = Boolean(emailState.value?.accountReady && emailState.value.defaultRecipient)
  } catch (err) {
    error.value = errorMessage(err)
  }
}
// La stessa pagina passa da un documento all'altro (documenti collegati, Cose da fare): si ricarica.
watch(
  () => route.params['id'],
  () => {
    doc.value = undefined
    void load()
  },
  { immediate: true },
)

const d = computed(() => doc.value!)
const isDraft = computed(() => doc.value?.status === 'draft')
/** Importato da un file o ricevuto dallo SdI: non creato in app. */
const imported = computed(() => doc.value?.source !== undefined && doc.value.source !== 'manual')
/** Acquisto registrato a mano: resta modificabile ed eliminabile (SPECS §17). */
const manualPurchase = computed(() => doc.value?.kind === 'purchase' && doc.value.source === 'manual')
const blocking = computed(() => doc.value?.issues.filter((i) => i.severity === 'error') ?? [])
const warnings = computed(() => doc.value?.issues.filter((i) => i.severity === 'warning') ?? [])
const title = computed(() =>
  !doc.value
    ? info.value.label
    : isDraft.value
      ? `Bozza di ${info.value.label.toLowerCase()}`
      : `${info.value.label} ${doc.value.displayNumber}`,
)
const contact = computed(() => (doc.value?.contact ?? null) as Record<string, string> | null)
const address = computed(() => {
  const c = contact.value
  if (!c) return []
  return [
    [c['address'], c['streetNumber']].filter(Boolean).join(', '),
    [c['postalCode'], c['city'], c['province'] ? `(${c['province']})` : ''].filter(Boolean).join(' '),
    c['country'] !== 'IT' ? c['country'] : '',
  ].filter(Boolean)
})
const pathOf = (kind: DocumentKind, id: number) => `/documenti/${KINDS[kind].slug}/${id}`
const money = (v: string) => formatEuro(v, d.value.currency)

async function issue() {
  busy.value = true
  try {
    const issued = await callCore('documents.issue', { id: d.value.id })
    // L'email parte prima di mostrare il documento emesso, così il riquadro Email la trova già in coda.
    if (sendAfterIssue.value && emailState.value?.defaultRecipient) {
      const recipient = emailState.value.defaultRecipient
      await callCore('email.send', { id: issued.id, recipient, cc: '', message: '' })
        .then(() => toast.info(`Email in invio a ${recipient}.`))
        .catch((err: unknown) => toast.error(`Email non inviata: ${errorMessage(err)}`))
    }
    doc.value = issued
    toast.success(
      `${info.value.label} ${doc.value.displayNumber} ${issuedLabel.value.toLowerCase()}.${
        doc.value.health
          ? ' Ora trasmettila al Sistema TS dalla scheda a destra.'
          : info.value.fiscal
            ? ' Ora inviala allo SdI dalla scheda a destra.'
            : ''
      }`,
    )
  } catch (err) {
    toast.error(
      err instanceof CoreError && err.issues.length
        ? err.issues.map((i) => i.message).join(' ')
        : errorMessage(err),
    )
    await load()
  } finally {
    busy.value = false
  }
}

async function remove() {
  try {
    await callCore('documents.delete', { id: d.value.id })
    toast.success(
      isDraft.value
        ? 'Bozza eliminata.'
        : manualPurchase.value
          ? 'Acquisto eliminato.'
          : 'Documento importato eliminato.',
    )
    await router.replace(base.value)
  } catch (err) {
    toast.error(errorMessage(err))
  }
}

async function derive(kind: 'invoice' | 'credit_note') {
  try {
    const created = await callCore('documents.derive', { id: d.value.id, kind })
    toast.success(
      kind === 'credit_note' ? 'Nota di credito creata come bozza.' : 'Fattura creata come bozza.',
    )
    await router.push(`${pathOf(created.kind, created.id)}/modifica`)
  } catch (err) {
    toast.error(errorMessage(err))
  }
}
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

    <Alert v-if="error" variant="destructive">
      <AlertTitle>Non riesco ad aprire il documento</AlertTitle>
      <AlertDescription>{{ error }}</AlertDescription>
    </Alert>
    <Skeleton v-else-if="!doc" class="h-96 w-full" />

    <template v-else>
      <header class="flex flex-wrap items-start gap-3 pb-6">
        <div class="flex min-w-0 flex-1 flex-col gap-1">
          <div class="flex items-center gap-2">
            <h1 class="text-2xl font-semibold tracking-tight tabular">{{ title }}</h1>
            <StatusBadge :kind="d.status" :label="isDraft ? undefined : issuedLabel" />
          </div>
          <p class="text-[13px] text-muted-foreground">
            {{ d.contactName ?? `Nessun ${counterpart.toLowerCase()}` }} · {{ formatDate(d.date) }}
            <template v-if="d.documentType && d.documentType !== (info.defaultType ?? 'TD01')">
              · {{ DOCUMENT_TYPES[d.documentType] }}</template
            >
          </p>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <template v-if="isDraft">
            <AlertDialog>
              <AlertDialogTrigger as-child>
                <Button variant="ghost" size="sm"><Trash2Icon data-icon="inline-start" />Elimina</Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Eliminare la bozza?</AlertDialogTitle>
                  <AlertDialogDescription
                    >Non ha ancora un numero: eliminarla non lascia buchi nella
                    numerazione.</AlertDialogDescription
                  >
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Annulla</AlertDialogCancel>
                  <AlertDialogAction @click="remove">Elimina</AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
            <XmlPreviewDialog v-if="info.fiscal" :document-id="d.id" draft />
            <Button variant="ghost" size="sm" :disabled="saving === 'pdf'" @click="savePdf">
              <FileDownIcon data-icon="inline-start" />Salva PDF
            </Button>
            <Button as-child variant="outline" size="sm">
              <RouterLink :to="`${base}/${d.id}/modifica`"
                ><PencilIcon data-icon="inline-start" />Modifica</RouterLink
              >
            </Button>
            <AlertDialog>
              <AlertDialogTrigger as-child>
                <Button
                  size="sm"
                  :disabled="blocking.length > 0 || busy"
                  :title="blocking.length ? 'Prima correggi i punti indicati' : undefined"
                >
                  <StampIcon data-icon="inline-start" />Emetti
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle
                    >Emettere {{ info.feminine ? 'la' : 'il' }} {{ info.label.toLowerCase() }}
                    {{ nextNumber }}?</AlertDialogTitle
                  >
                  <AlertDialogDescription>
                    Riceve il numero {{ nextNumber }} con data {{ formatDate(d.date) }}. Dopo l'emissione non
                    si può più modificare né eliminare{{
                      info.fiscal ? ': un errore si corregge con una nota di credito' : ''
                    }}.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <Alert v-if="d.totals.stampDutySuggested">
                  <StampIcon />
                  <AlertTitle>Manca il bollo</AlertTitle>
                  <AlertDescription
                    >Le operazioni senza IVA superano € 77,47: di solito serve il bollo da € 2,00. Si aggiunge
                    da Modifica.</AlertDescription
                  >
                </Alert>
                <label
                  v-if="emailState?.accountReady && emailState.defaultRecipient"
                  class="flex items-center gap-2 text-sm"
                >
                  <Checkbox v-model="sendAfterIssue" />
                  <span
                    >Invia anche via email a
                    <span class="selectable">{{ emailState.defaultRecipient }}</span></span
                  >
                </label>
                <AlertDialogFooter>
                  <AlertDialogCancel>Annulla</AlertDialogCancel>
                  <AlertDialogAction @click="issue">Emetti {{ nextNumber }}</AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </template>
          <template v-if="!isDraft">
            <Button v-if="manualPurchase" as-child variant="outline" size="sm">
              <RouterLink :to="`${base}/${d.id}/modifica`"
                ><PencilIcon data-icon="inline-start" />Modifica</RouterLink
              >
            </Button>
            <AlertDialog v-if="imported || manualPurchase">
              <AlertDialogTrigger as-child>
                <Button variant="ghost" size="sm"><Trash2Icon data-icon="inline-start" />Elimina</Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>{{
                    manualPurchase ? "Eliminare l'acquisto?" : 'Eliminare il documento importato?'
                  }}</AlertDialogTitle>
                  <AlertDialogDescription>{{
                    manualPurchase
                      ? "Sparisce dai registri dell'app. Le anagrafiche restano."
                      : "Sparisce dai registri dell'app; se serve, si può importare di nuovo dal file. Le anagrafiche restano."
                  }}</AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Annulla</AlertDialogCancel>
                  <AlertDialogAction @click="remove">Elimina</AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
            <Button
              v-if="d.kind !== 'purchase' && d.kind !== 'self_invoice'"
              variant="outline"
              size="sm"
              :disabled="saving === 'pdf'"
              @click="savePdf"
            >
              <FileDownIcon data-icon="inline-start" />Salva PDF
            </Button>
            <Button
              v-if="imported && d.originalFileName"
              variant="outline"
              size="sm"
              :disabled="saving === 'original'"
              @click="saveOriginal"
            >
              <FileCodeIcon data-icon="inline-start" />Salva file originale
            </Button>
            <Button
              v-else-if="info.fiscal && !d.health"
              variant="outline"
              size="sm"
              :disabled="saving === 'xml'"
              @click="saveXml"
            >
              <FileCodeIcon data-icon="inline-start" />Salva XML
            </Button>
          </template>
          <Button
            v-if="d.kind === 'invoice' && !isDraft"
            variant="outline"
            size="sm"
            @click="derive('credit_note')"
          >
            <FileMinusIcon data-icon="inline-start" />Crea nota di credito
          </Button>
          <Button
            v-if="d.kind === 'quote' || d.kind === 'proforma'"
            variant="outline"
            size="sm"
            @click="derive('invoice')"
          >
            <FilePlusIcon data-icon="inline-start" />Crea fattura
          </Button>
        </div>
      </header>

      <p v-if="imported" class="-mt-3 mb-6 text-[13px] text-muted-foreground">
        Importata dal file <span class="selectable">{{ d.originalFileName ?? '—' }}</span> il
        {{ formatDate(d.issuedAt?.slice(0, 10) ?? null) }}. Gli importi sono quelli del file, senza ricalcoli.
      </p>

      <Alert v-if="isDraft && blocking.length" class="mb-6">
        <CircleAlertIcon />
        <AlertTitle>Per emettere va sistemato</AlertTitle>
        <AlertDescription>
          <ul class="list-disc pl-5">
            <li v-for="i in blocking" :key="i.path + i.code">{{ i.message }}</li>
          </ul>
          <RouterLink :to="`${base}/${d.id}/modifica`" class="font-medium text-primary hover:underline"
            >Modifica la bozza</RouterLink
          >
        </AlertDescription>
      </Alert>

      <div class="grid grid-cols-1 gap-8 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <div class="flex min-w-0 flex-col gap-7">
          <section class="grid grid-cols-2 gap-6 lg:grid-cols-4" aria-label="Dati del documento">
            <div class="col-span-2 flex flex-col gap-0.5">
              <span class="text-xs font-medium text-muted-foreground">{{ counterpart }}</span>
              <RouterLink
                v-if="d.contactId"
                :to="`/anagrafiche/${d.contactId}`"
                class="font-medium hover:underline"
                >{{ d.contactName }}</RouterLink
              >
              <span v-else class="text-muted-foreground">—</span>
              <span
                v-for="line in address"
                :key="line"
                class="text-[13px] text-muted-foreground selectable"
                >{{ line }}</span
              >
              <span v-if="contact?.['vatNumber']" class="text-[13px] text-muted-foreground tabular selectable"
                >P.IVA {{ contact['vatNumber'] }}</span
              >
            </div>
            <div class="flex flex-col gap-0.5">
              <span class="text-xs font-medium text-muted-foreground">Data</span>
              <span class="tabular">{{ formatDate(d.date) }}</span>
            </div>
            <div class="flex flex-col gap-0.5">
              <span class="text-xs font-medium text-muted-foreground">Scadenza</span>
              <span class="tabular">{{ d.dueDate ? formatDate(d.dueDate) : 'A vista' }}</span>
            </div>
          </section>

          <section aria-labelledby="lines-title" class="flex flex-col gap-2">
            <h2 id="lines-title" class="text-base font-semibold">Righe</h2>
            <Table class="table-fixed">
              <colgroup>
                <col />
                <col class="w-24" />
                <col class="w-32" />
                <col class="w-24" />
                <col class="w-32" />
              </colgroup>
              <TableHeader>
                <TableRow class="hover:bg-transparent">
                  <TableHead class="text-xs text-muted-foreground">Descrizione</TableHead>
                  <TableHead class="text-right text-xs text-muted-foreground">Quantità</TableHead>
                  <TableHead class="text-right text-xs text-muted-foreground">Prezzo</TableHead>
                  <TableHead class="text-right text-xs text-muted-foreground">IVA</TableHead>
                  <TableHead class="text-right text-xs text-muted-foreground">Totale</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <TableRow v-for="(l, i) in d.lines" :key="i" class="hover:bg-transparent">
                  <TableCell class="whitespace-normal">
                    {{ l.description || '—' }}
                    <div
                      v-if="d.withholding && !l.subjectToWithholding"
                      class="text-xs text-muted-foreground"
                    >
                      Non soggetta a ritenuta
                    </div>
                  </TableCell>
                  <TableCell class="text-right tabular">{{
                    l.quantity ? `${formatDecimal(l.quantity)} ${l.unit}` : '—'
                  }}</TableCell>
                  <TableCell class="text-right tabular">{{ formatDecimal(l.unitPrice, 2) }}</TableCell>
                  <TableCell class="text-right tabular">{{
                    Number(l.vatRate) > 0 ? `${formatDecimal(l.vatRate)}%` : (l.vatNature ?? '0%')
                  }}</TableCell>
                  <TableCell class="text-right font-medium tabular">{{
                    d.lineTotals[i] ? money(d.lineTotals[i]!) : '—'
                  }}</TableCell>
                </TableRow>
              </TableBody>
            </Table>
          </section>

          <section v-if="d.reason || d.notes" class="flex flex-col gap-3">
            <div v-if="d.reason" class="flex flex-col gap-0.5">
              <span class="text-xs font-medium text-muted-foreground">Causale</span>
              <p class="whitespace-pre-line selectable">{{ d.reason }}</p>
            </div>
            <div v-if="d.notes" class="flex flex-col gap-0.5">
              <span class="text-xs font-medium text-muted-foreground">Note</span>
              <p class="whitespace-pre-line selectable">{{ d.notes }}</p>
            </div>
          </section>
        </div>

        <aside class="flex flex-col gap-4 xl:sticky xl:top-6 xl:self-start">
          <div class="flex flex-col gap-4 rounded-lg border p-4">
            <h2 class="text-[15px] font-semibold">Totali</h2>
            <TotalsPanel
              :totals="d.totals"
              :currency="d.currency"
              :welfare="d.welfareFund"
              :withholding-rate="d.withholding?.rate"
              :eur-total="d.eur.total"
              :exchange="d.exchangeRate ? { rate: d.exchangeRate, date: d.exchangeRateDate } : null"
            />
            <p v-if="d.stampDuty" class="border-t pt-3 text-[13px] text-muted-foreground">
              {{
                d.health
                  ? "Marca da bollo di € 2,00, assolta sull'originale."
                  : 'Bollo virtuale di € 2,00 assolto.'
              }}
            </p>
          </div>

          <TsCard
            v-if="!isDraft && d.health && (d.kind === 'invoice' || d.kind === 'credit_note')"
            :document-id="d.id"
            :kind="d.kind"
            :display-number="`${info.label.toLowerCase()} ${d.displayNumber}`"
            @changed="load"
          />

          <SdiCard
            v-if="
              !isDraft &&
              !imported &&
              !d.health &&
              (d.kind === 'invoice' || d.kind === 'credit_note' || d.kind === 'self_invoice')
            "
            :document-id="d.id"
            :display-number="`${info.label.toLowerCase()} ${d.displayNumber}`"
            :edit-path="`${base}/${d.id}/modifica`"
            @changed="load"
          />

          <EmailCard
            v-if="!isDraft && SENDABLE.includes(d.kind)"
            :key="`email-${d.id}`"
            :document-id="d.id"
          />

          <PaymentsCard
            v-if="d.payment"
            :document-id="d.id"
            :info="d.payment"
            :currency="d.currency"
            @changed="load"
          />

          <ImportedRateCard v-if="imported && d.currency !== 'EUR'" :doc="d" @changed="load" />

          <PurchaseSelfInvoiceCard
            v-if="d.kind === 'purchase' && d.selfInvoice && d.selfInvoice.status !== 'not_required'"
            :purchase-id="d.id"
            :info="d.selfInvoice"
            @changed="load"
          />

          <div v-if="warnings.length" class="rounded-lg border p-4 text-[13px] text-muted-foreground">
            <ul class="list-disc pl-5">
              <li v-for="w in warnings" :key="w.code">{{ w.message }}</li>
            </ul>
          </div>

          <div
            v-if="d.related || d.derived.length"
            class="flex flex-col gap-2 rounded-lg border p-4 text-[13px]"
          >
            <h2 class="text-[13px] font-semibold">Documenti collegati</h2>
            <RouterLink
              v-if="d.related"
              :to="pathOf(d.related.kind, d.related.id)"
              class="text-primary hover:underline"
            >
              {{ d.kind === 'self_invoice' ? 'Integra' : 'Storna' }}
              {{ KINDS[d.related.kind].label.toLowerCase() }} {{ d.related.displayNumber }} del
              {{ formatDate(d.related.date) }}
            </RouterLink>
            <RouterLink
              v-for="x in d.derived"
              :key="x.id"
              :to="pathOf(x.kind, x.id)"
              class="text-primary hover:underline"
            >
              {{ KINDS[x.kind].label }} {{ x.displayNumber ?? '(bozza)' }}
            </RouterLink>
          </div>
        </aside>
      </div>
    </template>
  </div>
</template>
