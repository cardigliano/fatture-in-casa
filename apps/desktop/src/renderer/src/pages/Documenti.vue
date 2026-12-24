<!--
SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
import BulkDeleteDialog from '@/components/documents/BulkDeleteDialog.vue'
import BulkPaymentDialog from '@/components/documents/BulkPaymentDialog.vue'
import SelfInvoiceDue from '@/components/self-invoices/SelfInvoiceDue.vue'
import VatDueBox from '@/components/self-invoices/VatDueBox.vue'
import SortableHead from '@/components/SortableHead.vue'
import StatusBadge from '@/components/StatusBadge.vue'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty'
import { Input } from '@/components/ui/input'
import ListPagination from '@/components/ListPagination.vue'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { formatDate, useDocumentKind } from '@/composables/useDocumentKind'
import { useDebounced } from '@/composables/useDebounced'
import { callCore, errorMessage } from '@/lib/core'
import { sdiBadge, tsBadge } from '@/lib/sdi'
import {
  formatEuro,
  PAYMENT_STATUS_LABELS,
  SDI_STATUS_LABELS,
  type DocumentListResult,
  type PaymentStatus,
  type SdiStatus,
} from '@fic/shared'
import type { StatusKind } from '@/components/StatusBadge.vue'
import {
  BanknoteIcon,
  CalendarClockIcon,
  FileInputIcon,
  FileTextIcon,
  PlusIcon,
  SearchIcon,
  Trash2Icon,
  TriangleAlertIcon,
} from '@lucide/vue'
import { computed, shallowRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'

type Status = 'all' | 'draft' | 'issued'
type Sort = 'default' | 'number' | 'date' | 'contact' | 'status' | 'total'
const PAGE_SIZE = 25

const route = useRoute()
const router = useRouter()
const { kind, info, base, creatable, newLabel, issuedLabel, counterpart } = useDocumentKind()

// Filtri nell'URL, come per le anagrafiche: tornando dal dettaglio si ritrova la stessa vista.
const q = route.query
const searchInput = shallowRef(String(q['cerca'] ?? ''))
const search = useDebounced(searchInput.value)
watch(searchInput, (v) => (search.value = v))
const status = shallowRef<Status>(
  (['all', 'draft', 'issued'] as const).find((s) => s === q['stato']) ?? 'all',
)
const year = shallowRef<string>(String(q['anno'] ?? 'all'))
// Filtro per stato SdI (fatture e note di credito): "da inviare" raccoglie mai inviate, non riuscite e scartate.
const SDI_FILTERS = [
  'to_send',
  'awaiting_upload',
  'sent',
  'delivered',
  'not_delivered',
  'discarded',
  'failed',
] as const
type SdiFilter = (typeof SDI_FILTERS)[number] | 'all'
const sdi = shallowRef<SdiFilter>(
  (SDI_FILTERS as readonly string[]).includes(String(q['sdi'])) ? (q['sdi'] as SdiFilter) : 'all',
)
// Incassi delle fatture (SPECS §19).
type PaymentFilter = 'all' | 'open' | 'overdue' | 'paid'
const payment = shallowRef<PaymentFilter>(
  (['open', 'overdue', 'paid'] as const).find((p) => p === q['incassi']) ?? 'all',
)
const PAYMENT_BADGE: Record<PaymentStatus, StatusKind> = {
  unpaid: 'sdi_to_send',
  partially_paid: 'sdi_sent',
  overdue: 'overdue',
  paid: 'sdi_delivered',
  credited: 'unchanged',
}
/** Fatture e note di credito: hanno uno stato SdI. */
const fiscalSent = computed(
  () => kind.value === 'invoice' || kind.value === 'credit_note' || kind.value === 'self_invoice',
)
const sdiLabel = (f: (typeof SDI_FILTERS)[number]) =>
  f === 'to_send' ? 'Da inviare' : SDI_STATUS_LABELS[f as SdiStatus]
const sort = shallowRef<Sort>(
  (['default', 'number', 'date', 'contact', 'status', 'total'] as const).find((s) => s === q['ordina']) ??
    'default',
)
const dir = shallowRef<'asc' | 'desc'>(q['verso'] === 'asc' ? 'asc' : 'desc')
const page = shallowRef(Math.max(1, Number(q['pagina']) || 1))

const result = shallowRef<DocumentListResult>()
const loading = shallowRef(true)
const error = shallowRef<string | null>(null)

const query = computed(() => ({
  kind: kind.value,
  status: status.value,
  year: year.value === 'all' ? null : Number(year.value),
  search: search.value,
  sdi: fiscalSent.value ? sdi.value : 'all',
  payment: kind.value === 'invoice' ? payment.value : 'all',
  sort: sort.value,
  dir: dir.value,
  page: page.value,
  pageSize: PAGE_SIZE,
}))
watch([search, status, year, sdi, payment], () => (page.value = 1))

watch(
  query,
  async (qv, _o, onCleanup) => {
    let stale = false
    onCleanup(() => (stale = true))
    void router.replace({
      query: {
        ...(qv.search ? { cerca: qv.search } : {}),
        ...(qv.status !== 'all' ? { stato: qv.status } : {}),
        ...(qv.year ? { anno: String(qv.year) } : {}),
        ...(qv.sdi !== 'all' ? { sdi: qv.sdi } : {}),
        ...(qv.payment !== 'all' ? { incassi: qv.payment } : {}),
        ...(qv.sort !== 'default' ? { ordina: qv.sort, verso: qv.dir } : {}),
        ...(qv.page > 1 ? { pagina: String(qv.page) } : {}),
      },
    })
    loading.value = true
    try {
      const r = await callCore('documents.list', qv)
      if (!stale) {
        result.value = r
        error.value = null
      }
    } catch (err) {
      if (!stale) error.value = errorMessage(err)
    } finally {
      if (!stale) loading.value = false
    }
  },
  { immediate: true },
)

function toggleSort(column: string) {
  if (sort.value === column) dir.value = dir.value === 'asc' ? 'desc' : 'asc'
  else {
    sort.value = column as Sort
    dir.value = column === 'contact' ? 'asc' : 'desc'
  }
}

const items = computed(() => result.value?.items ?? [])
const total = computed(() => result.value?.total ?? 0)
const filtered = computed(
  () =>
    Boolean(search.value) ||
    status.value !== 'all' ||
    year.value !== 'all' ||
    (fiscalSent.value && sdi.value !== 'all') ||
    (kind.value === 'invoice' && payment.value !== 'all'),
)
const showDue = computed(() => kind.value === 'invoice')
// Acquisti: quanti chiedono ancora un'autofattura (SPECS §17).
const dueCount = shallowRef(0)
watch(
  kind,
  async (k) => {
    dueCount.value = k === 'purchase' ? (await callCore('selfInvoices.due')).length : 0
  },
  { immediate: true },
)
const open = (id: number) => router.push(`${base.value}/${id}`)

// --- Selezione multipla e azioni di gruppo (fatture: incasso; acquisti: eliminazione) ---
const selectable = computed(() => kind.value === 'invoice' || kind.value === 'purchase')
/** "1 fattura", "3 acquisti". */
const selectionNoun = (n: number) =>
  kind.value === 'purchase'
    ? n === 1
      ? '1 acquisto selezionato'
      : `${n} acquisti selezionati`
    : n === 1
      ? '1 fattura selezionata'
      : `${n} fatture selezionate`
const rowLabel = (number: string | null) =>
  `Seleziona ${kind.value === 'purchase' ? "l'acquisto" : 'la fattura'} ${number ?? 'bozza'}`
const selected = shallowRef(new Set<number>())
/** "Seleziona tutte le N": tutti i documenti dei filtri, anche nelle altre pagine. */
const allMatching = shallowRef(false)
function clearSelection() {
  selected.value = new Set()
  allMatching.value = false
}
// Con filtri diversi la selezione non avrebbe più senso; cambiando pagina invece resta.
watch([search, status, year, sdi, payment, kind], clearSelection)
const pageIds = computed(() => items.value.map((d) => d.id))
const pageAll = computed(
  () => pageIds.value.length > 0 && pageIds.value.every((id) => selected.value.has(id)),
)
const pageSome = computed(() => pageIds.value.some((id) => selected.value.has(id)))
const selectionCount = computed(() => (allMatching.value ? total.value : selected.value.size))
function toggle(id: number, on: boolean) {
  const next = new Set(selected.value)
  if (on) next.add(id)
  else next.delete(id)
  selected.value = next
  allMatching.value = false
}
function togglePage(on: boolean) {
  const next = new Set(selected.value)
  for (const id of pageIds.value) {
    if (on) next.add(id)
    else next.delete(id)
  }
  selected.value = next
  allMatching.value = false
}
async function selectedIds(): Promise<number[]> {
  if (!allMatching.value) return [...selected.value]
  const { page: _p, pageSize: _s, ...filters } = query.value
  return (await callCore('documents.listIds', filters)).ids
}
const bulkPayment = shallowRef(false)
const bulkDelete = shallowRef(false)
async function afterBulk() {
  clearSelection()
  // Ricarica l'elenco: gli stati d'incasso sono cambiati, o i documenti non ci sono più.
  result.value = await callCore('documents.list', query.value)
}
</script>

<template>
  <div class="mx-auto flex max-w-6xl flex-col gap-5 px-8 py-7">
    <header class="flex items-end gap-3">
      <div class="flex flex-col gap-1">
        <h1 class="text-2xl font-semibold tracking-tight">{{ info.plural }}</h1>
        <p class="text-muted-foreground tabular" aria-live="polite">
          {{ total === 1 ? '1 documento' : `${total} documenti` }}{{ filtered ? ' con questi filtri' : '' }}
        </p>
      </div>
      <Button v-if="kind === 'purchase'" as-child variant="outline" class="ml-auto">
        <RouterLink to="/documenti/importa">
          <FileInputIcon data-icon="inline-start" />
          Importa fatture
        </RouterLink>
      </Button>
      <!-- Per le fatture "Nuova fattura" è già nella barra in alto: qui sarebbe un doppione. -->
      <Button v-if="creatable && kind !== 'invoice'" as-child :class="kind === 'purchase' ? '' : 'ml-auto'">
        <RouterLink :to="`${base}/nuovo`">
          <PlusIcon data-icon="inline-start" />
          {{ newLabel }}
        </RouterLink>
      </Button>
      <Button v-else-if="!creatable" as-child class="ml-auto">
        <RouterLink to="/documenti/importa">
          <FileInputIcon data-icon="inline-start" />
          Importa fatture
        </RouterLink>
      </Button>
    </header>

    <Alert v-if="dueCount">
      <CalendarClockIcon />
      <AlertTitle>{{
        dueCount === 1
          ? "1 acquisto da integrare con l'autofattura"
          : `${dueCount} acquisti da integrare con l'autofattura`
      }}</AlertTitle>
      <AlertDescription>
        Acquisti dall'estero o in reverse charge: l'autofattura va emessa entro il 15 del mese dopo la
        ricezione.
        <RouterLink to="/documenti/autofatture" class="font-medium text-primary hover:underline"
          >Vai alle autofatture</RouterLink
        >
      </AlertDescription>
    </Alert>

    <template v-if="kind === 'self_invoice'">
      <SelfInvoiceDue />
      <VatDueBox />
      <h2 class="pt-2 text-base font-semibold">Emesse e bozze</h2>
    </template>

    <div class="flex flex-wrap items-center gap-3">
      <div class="relative w-full max-w-xs">
        <SearchIcon
          class="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden="true"
        />
        <Input
          v-model="searchInput"
          type="search"
          class="pl-8"
          :placeholder="`Numero o ${counterpart.toLowerCase()}…`"
          :aria-label="`Cerca ${info.plural.toLowerCase()}`"
        />
      </div>
      <Tabs v-if="creatable" v-model="status">
        <TabsList>
          <TabsTrigger value="all">Tutti</TabsTrigger>
          <TabsTrigger value="draft">Bozze</TabsTrigger>
          <TabsTrigger value="issued">{{ info.feminine ? 'Emesse' : 'Emessi' }}</TabsTrigger>
        </TabsList>
      </Tabs>
      <Select v-if="kind === 'invoice'" v-model="payment">
        <SelectTrigger class="w-44" aria-label="Incassi"><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectGroup>
            <SelectItem value="all">Tutti gli incassi</SelectItem>
            <SelectItem value="open">Da incassare</SelectItem>
            <SelectItem value="overdue">Scadute</SelectItem>
            <SelectItem value="paid">Incassate</SelectItem>
          </SelectGroup>
        </SelectContent>
      </Select>
      <Select v-if="fiscalSent" v-model="sdi">
        <SelectTrigger class="w-52" aria-label="Stato SdI"><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectGroup>
            <SelectItem value="all">Tutti gli stati SdI</SelectItem>
            <SelectItem v-for="f in SDI_FILTERS" :key="f" :value="f">{{ sdiLabel(f) }}</SelectItem>
          </SelectGroup>
        </SelectContent>
      </Select>
      <Select v-model="year">
        <SelectTrigger class="w-36" aria-label="Anno"><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectGroup>
            <SelectItem value="all">Tutti gli anni</SelectItem>
            <SelectItem v-for="y in result?.years ?? []" :key="y" :value="String(y)">{{ y }}</SelectItem>
          </SelectGroup>
        </SelectContent>
      </Select>
    </div>

    <Alert v-if="error" variant="destructive">
      <TriangleAlertIcon />
      <AlertTitle>Non riesco a leggere i documenti</AlertTitle>
      <AlertDescription>{{ error }}</AlertDescription>
    </Alert>

    <Skeleton v-else-if="loading && !result" class="h-64 w-full" />

    <Empty v-else-if="!items.length" class="gap-3 border p-8 md:p-8">
      <EmptyHeader>
        <EmptyMedia variant="icon"><FileTextIcon /></EmptyMedia>
        <EmptyTitle>{{ filtered ? 'Nessun documento trovato' : `Ancora nessun documento` }}</EmptyTitle>
        <EmptyDescription>
          {{
            filtered
              ? 'Prova a togliere qualche filtro.'
              : creatable
                ? `Crea il primo: resta una bozza finché non lo emetti.`
                : 'Importa le fatture dei fornitori scaricate dal portale Fatture e Corrispettivi (XML, p7m o zip).'
          }}
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent v-if="!filtered">
        <Button as-child size="sm">
          <RouterLink :to="creatable ? `${base}/nuovo` : '/documenti/importa'">{{
            creatable ? newLabel : 'Importa fatture'
          }}</RouterLink>
        </Button>
      </EmptyContent>
    </Empty>

    <template v-else>
      <div
        v-if="selectable && selectionCount > 0"
        class="flex flex-wrap items-center gap-3 rounded-lg border bg-accent px-4 py-2 text-[13px]"
        role="region"
        :aria-label="`Azioni su ${kind === 'purchase' ? 'gli acquisti selezionati' : 'le fatture selezionate'}`"
      >
        <span class="font-medium tabular">{{ selectionNoun(selectionCount) }}</span>
        <Button
          v-if="pageAll && !allMatching && total > pageIds.length"
          variant="link"
          size="sm"
          class="h-auto px-0"
          @click="allMatching = true"
        >
          {{ kind === 'purchase' ? `Seleziona tutti i ${total}` : `Seleziona tutte le ${total}` }}
        </Button>
        <Button variant="ghost" size="sm" @click="clearSelection">Annulla selezione</Button>
        <Button v-if="kind === 'invoice'" size="sm" class="ml-auto" @click="bulkPayment = true">
          <BanknoteIcon data-icon="inline-start" />Registra incasso
        </Button>
        <Button v-else variant="destructive" size="sm" class="ml-auto" @click="bulkDelete = true">
          <Trash2Icon data-icon="inline-start" />Elimina
        </Button>
      </div>

      <Table :class="['table-fixed', loading ? 'opacity-60' : '']">
        <colgroup>
          <col v-if="selectable" class="w-10" />
          <col class="w-32" />
          <col class="w-28" />
          <col />
          <col v-if="showDue" class="w-28" />
          <col v-if="showDue" class="w-40" />
          <col class="w-32" />
          <col class="w-36" />
        </colgroup>
        <TableHeader>
          <TableRow class="hover:bg-transparent">
            <TableHead v-if="selectable" class="w-10">
              <Checkbox
                :model-value="allMatching || pageAll ? true : pageSome ? 'indeterminate' : false"
                :aria-label="`Seleziona ${kind === 'purchase' ? 'gli acquisti' : 'le fatture'} della pagina`"
                @update:model-value="(v) => togglePage(v === true)"
              />
            </TableHead>
            <SortableHead label="Numero" column="number" :sort="sort" :dir="dir" @sort="toggleSort" />
            <SortableHead label="Data" column="date" :sort="sort" :dir="dir" @sort="toggleSort" />
            <SortableHead :label="counterpart" column="contact" :sort="sort" :dir="dir" @sort="toggleSort" />
            <TableHead v-if="showDue" class="text-xs text-muted-foreground">Scadenza</TableHead>
            <TableHead v-if="showDue" class="text-xs text-muted-foreground">Incasso</TableHead>
            <SortableHead label="Stato" column="status" :sort="sort" :dir="dir" @sort="toggleSort" />
            <SortableHead
              label="Totale"
              column="total"
              :sort="sort"
              :dir="dir"
              align="right"
              @sort="toggleSort"
            />
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow
            v-for="d in items"
            :key="d.id"
            class="cursor-pointer"
            tabindex="0"
            @click="open(d.id)"
            @keydown.enter="open(d.id)"
          >
            <TableCell v-if="selectable" @click.stop>
              <Checkbox
                :model-value="allMatching || selected.has(d.id)"
                :aria-label="rowLabel(d.displayNumber)"
                @update:model-value="(v) => toggle(d.id, v === true)"
              />
            </TableCell>
            <TableCell>
              <RouterLink
                :to="`${base}/${d.id}`"
                class="font-medium tabular hover:underline"
                tabindex="-1"
                @click.stop
              >
                {{ d.displayNumber ?? 'Bozza' }}
              </RouterLink>
              <span
                v-if="d.documentType && d.documentType !== (info.defaultType ?? 'TD01')"
                class="ml-1.5 text-xs text-muted-foreground"
              >
                {{ d.documentType }}
              </span>
              <span v-if="d.source === 'import' && creatable" class="block text-xs text-muted-foreground"
                >importata</span
              >
            </TableCell>
            <TableCell class="tabular">{{ formatDate(d.date) }}</TableCell>
            <TableCell class="truncate">{{ d.contactName ?? '—' }}</TableCell>
            <TableCell v-if="showDue" class="tabular text-muted-foreground">{{
              d.dueDate ? formatDate(d.dueDate) : 'A vista'
            }}</TableCell>
            <TableCell v-if="showDue">
              <template v-if="d.payment">
                <StatusBadge
                  :kind="PAYMENT_BADGE[d.payment.status]"
                  :label="PAYMENT_STATUS_LABELS[d.payment.status]"
                />
                <div
                  v-if="d.payment.status === 'overdue' || d.payment.status === 'partially_paid'"
                  class="mt-0.5 text-xs text-muted-foreground tabular"
                >
                  residuo {{ formatEuro(d.payment.residual, d.currency) }}
                </div>
              </template>
              <span v-else class="text-muted-foreground">—</span>
            </TableCell>
            <TableCell>
              <!-- Fattura sanitaria emessa: conta il Sistema TS; emessa in app: conta lo stato SdI. -->
              <StatusBadge
                v-if="d.health && d.status === 'issued'"
                :kind="tsBadge(d.tsStatus).kind"
                :label="tsBadge(d.tsStatus).label"
              />
              <StatusBadge
                v-else-if="fiscalSent && d.status === 'issued' && d.source === 'manual'"
                :kind="sdiBadge(d.sdiStatus)"
              />
              <StatusBadge v-else :kind="d.status" :label="d.status === 'issued' ? issuedLabel : undefined" />
            </TableCell>
            <TableCell class="text-right tabular">
              {{ formatEuro(d.total, d.currency) }}
              <div v-if="d.currency !== 'EUR'" class="text-xs text-muted-foreground">
                {{ d.totalEur ? formatEuro(d.totalEur) : 'Cambio mancante' }}
              </div>
            </TableCell>
          </TableRow>
        </TableBody>
      </Table>
      <ListPagination
        :page="page"
        :total="total"
        :page-size="PAGE_SIZE"
        noun="documenti"
        @update:page="(p) => (page = p)"
      />
    </template>

    <BulkPaymentDialog
      v-model:open="bulkPayment"
      :count="selectionCount"
      :ids="selectedIds"
      @done="afterBulk"
    />
    <BulkDeleteDialog
      v-model:open="bulkDelete"
      :count="selectionCount"
      :ids="selectedIds"
      @done="afterBulk"
    />
  </div>
</template>
