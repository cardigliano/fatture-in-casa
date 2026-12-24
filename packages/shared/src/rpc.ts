// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { z } from 'zod'
import { ACTIVITY_TYPES, TAX_REGIME_CODES } from './codes'
import { Company, CompanyShape } from './company'
import { Contact, ContactShape } from './contact'
import { DOCUMENT_KINDS } from './calculator'
import { DocumentDraft, NUMBER_FORMATS } from './documents'
import { HealthData, TS_ENVIRONMENTS, TS_OPERATIONS, TS_STATUSES } from './health'
import { PAYMENT_STATUSES } from './payments'
import { PosAttempt, PosCredentialsInput, PosDocumentState, PosSettings, PosTerminalInput } from './pos'
import { Product, ProductListQuery, ProductListResult, ProductShape } from './product'
import { SDI_STATUSES } from './sdi'
import { SELF_INVOICE_TYPES } from './self-invoices'
import {
  AccountantJobStatus,
  AccountantPackageInput,
  ActivityListQuery,
  ActivityListResult,
  BackupInspectResult,
  BackupSettings,
  BackupSettingsInput,
  DocumentEmailState,
  EmailAccountInput,
  EmailSendInput,
  EmailSettings,
  LegalStorage,
  SystemStatus,
} from './system'

/** Importo decimale come stringa ("1234.50"): mai number sul confine RPC. */
export const Amount = z.string().regex(/^-?\d+\.\d{2}$/)

export const SystemInfo = z.object({
  appVersion: z.string(),
  schemaVersion: z.number().int(),
  dataDir: z.string(),
  dbEncrypted: z.boolean(),
})

export const CompanyProfile = z.object({
  name: z.string(),
  activityType: z.enum(ACTIVITY_TYPES),
  taxRegime: z.enum(TAX_REGIME_CODES),
})

export const TODO_KINDS = [
  'sdi_discarded',
  'sdi_to_send',
  'overdue',
  'self_invoice_due',
  'ts_to_send',
  'ts_problem',
  'ts_certificate',
  'backup',
  'email_failed',
  'pos_reconcile',
] as const

export const TodoItem = z.object({
  kind: z.enum(TODO_KINDS),
  documentId: z.number().int().nullable(),
  title: z.string(),
  detail: z.string(),
  amount: Amount.nullable(),
  dueDate: z.string().nullable(),
  /** Pagina del documento nell'app. */
  link: z.string().nullable(),
})

export const Arrival = z.object({
  kind: z.enum(['delivered', 'received']),
  documentId: z.number().int(),
  title: z.string(),
  at: z.string(),
  amount: Amount.nullable(),
  link: z.string().nullable(),
})

export const YearFigures = z.object({
  year: z.number().int(),
  toCollect: Amount,
  overdue: Amount,
  revenue: Amount,
  collected: Amount,
  /** Uscite dell'anno: imponibile degli acquisti meno le note di credito dei fornitori (SPECS §21). */
  expenses: Amount,
  /** Da incassare e incassato calcolabili: sempre vero ora che l'app registra gli incassi. */
  receivablesAvailable: z.boolean(),
})

export const TodoOverview = z.object({
  items: z.array(TodoItem),
  arrivals: z.array(Arrival),
  year: YearFigures,
})

export const CONTACT_SORTS = ['name', 'city', 'vatNumber', 'createdAt'] as const
export const ContactListQuery = z.object({
  search: z.string().max(100).default(''),
  role: z.enum(['all', 'customers', 'suppliers']).default('all'),
  sort: z.enum(CONTACT_SORTS).default('name'),
  dir: z.enum(['asc', 'desc']).default('asc'),
  page: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(1).max(100).default(25),
})
export const ContactListResult = z.object({ items: z.array(Contact), total: z.number().int() })

// --- Documenti (SPECS §7) ---

const AmountOrNull = Amount.nullable()

export const DOCUMENT_SOURCES = ['manual', 'import', 'sdi'] as const

export const PAYMENT_METHOD_CODES = [
  'bank_transfer',
  'card',
  'cash',
  'check',
  'direct_debit',
  'other',
] as const
export const PaymentInput = z.object({
  amount: z.string().regex(/^\d+(\.\d{1,2})?$/, { error: 'Importo: un numero con al massimo due decimali.' }),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { error: 'Data non valida.' }),
  method: z.enum(PAYMENT_METHOD_CODES),
  notes: z.string().max(500),
})
export type PaymentInput = z.infer<typeof PaymentInput>
/** Incassi di una fattura emessa (SPECS §19); importi nella valuta della fattura. */
export const PaymentInfo = z.object({
  net: Amount,
  credited: Amount,
  collected: Amount,
  residual: Amount,
  dueDate: z.string(),
  status: z.enum(PAYMENT_STATUSES),
  payments: z.array(
    z.object({
      id: z.number().int(),
      amount: Amount,
      date: z.string(),
      method: z.enum(PAYMENT_METHOD_CODES),
      notes: z.string(),
      /** Registrato dal POS: eliminarlo non rimborsa il cliente. */
      pos: z.boolean(),
    }),
  ),
})
export type PaymentInfo = z.infer<typeof PaymentInfo>

const Pair = z.object({ taxable: Amount, total: Amount })
export const AGING_BUCKETS = ['not_due', '1_30', '31_60', '61_90', 'over_90'] as const
/** Statistiche dell'anno (SPECS §21). Importi in euro; i documenti in valuta senza cambio sono esclusi e contati. */
export const Statistics = z.object({
  year: z.number().int(),
  years: z.array(z.number().int()),
  /** Entrate di ogni anno, dal primo con entrate a quello in corso (anni vuoti a zero). */
  yearly: z.array(z.object({ year: z.number().int(), income: Pair })),
  excludedWithoutRate: z.number().int(),
  months: z.array(
    z.object({
      month: z.number().int(),
      income: Pair,
      expenses: Pair,
      collected: Amount,
      previousIncome: Pair,
    }),
  ),
  income: Pair,
  expenses: Pair,
  previousIncome: Pair,
  previousExpenses: Pair,
  topCustomers: z.array(
    z.object({ contactId: z.number().int().nullable(), name: z.string(), taxable: Amount }),
  ),
  topSuppliers: z.array(
    z.object({ contactId: z.number().int().nullable(), name: z.string(), taxable: Amount }),
  ),
  withholdings: z.object({ suffered: Amount, onPurchases: Amount }),
  collected: Amount,
  previousCollected: Amount,
  receivables: z.object({ open: Amount, overdue: Amount }),
  /** Giorni medi fra fattura e incasso, pesati sugli importi incassati nell'anno. */
  dso: z.number().nullable(),
  /** Giorni medi di ritardo rispetto alla scadenza (negativi: in anticipo). */
  averageDelay: z.number().nullable(),
  aging: z.array(z.object({ bucket: z.enum(AGING_BUCKETS), amount: Amount, count: z.number().int() })),
  statuses: z.array(
    z.object({
      status: z.enum([...PAYMENT_STATUSES, 'draft', 'credit_note']),
      count: z.number().int(),
      amount: Amount,
    }),
  ),
  /** Previsione di cassa: 12 settimane da lunedì di questa. */
  forecast: z.array(z.object({ weekStart: z.string(), amount: Amount, count: z.number().int() })),
})
export type Statistics = z.infer<typeof Statistics>

export const DocumentListItem = z.object({
  id: z.number().int(),
  kind: z.enum(DOCUMENT_KINDS),
  status: z.enum(['draft', 'issued']),
  documentType: z.string().nullable(),
  displayNumber: z.string().nullable(),
  date: z.string(),
  dueDate: z.string().nullable(),
  contactId: z.number().int().nullable(),
  contactName: z.string().nullable(),
  currency: z.string(),
  total: Amount,
  totalEur: AmountOrNull,
  source: z.enum(DOCUMENT_SOURCES),
  sdiStatus: z.enum(SDI_STATUSES).nullable(),
  /** Fatture emesse: stato di pagamento e residuo (valuta della fattura). */
  payment: z.object({ status: z.enum(PAYMENT_STATUSES), residual: Amount }).nullable(),
  /** Fattura sanitaria cartacea; tsStatus: esito dell'ultima operazione verso il Sistema TS. */
  health: z.boolean(),
  /** "cancelled": l'ultima operazione accolta è una cancellazione. */
  tsStatus: z.enum([...TS_STATUSES, 'cancelled']).nullable(),
})
export type DocumentListItem = z.infer<typeof DocumentListItem>

export const DOCUMENT_SORTS = ['default', 'number', 'date', 'contact', 'status', 'total'] as const
export const DocumentListQuery = z.object({
  kind: z.enum(DOCUMENT_KINDS),
  status: z.enum(['all', 'draft', 'issued']).default('all'),
  year: z.number().int().nullable().default(null),
  contactId: z.number().int().nullable().default(null),
  search: z.string().max(100).default(''),
  /** Filtro per stato SdI; "to_send": emessi in app e mai consegnati (mai inviati, non riusciti, scartati). */
  sdi: z.enum([...SDI_STATUSES, 'to_send', 'all']).default('all'),
  /** Fatture: da incassare (residuo), scadute, incassate. */
  payment: z.enum(['all', 'open', 'overdue', 'paid']).default('all'),
  sort: z.enum(DOCUMENT_SORTS).default('default'),
  dir: z.enum(['asc', 'desc']).default('desc'),
  page: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(1).max(100).default(25),
})
export type DocumentListQuery = z.input<typeof DocumentListQuery>
export const DocumentListResult = z.object({
  items: z.array(DocumentListItem),
  total: z.number().int(),
  years: z.array(z.number().int()),
})
export type DocumentListResult = z.infer<typeof DocumentListResult>

const CalcIssueSchema = z.object({
  severity: z.enum(['error', 'warning']),
  code: z.string(),
  path: z.string(),
  message: z.string(),
})

/** Documento completo per dettaglio e modifica. Le cifre sono quelle del calcolatore (stringhe con 2 decimali). */
export const PurchaseSelfInvoice = z.object({
  types: z.array(z.enum(SELF_INVOICE_TYPES)),
  receivedOn: z.string(),
  deadline: z.string().nullable(),
  status: z.enum(['not_required', 'not_needed', 'done', 'draft', 'due', 'overdue']),
  selfInvoiceId: z.number().int().nullable(),
  selfInvoiceNumber: z.string().nullable(),
})
export type PurchaseSelfInvoice = z.infer<typeof PurchaseSelfInvoice>
export const DueSelfInvoice = PurchaseSelfInvoice.extend({
  purchaseId: z.number().int(),
  supplier: z.string(),
  number: z.string(),
  date: z.string(),
  total: Amount,
  currency: z.string(),
})
export type DueSelfInvoice = z.infer<typeof DueSelfInvoice>
export const VatDueMonth = z.object({
  month: z.string(),
  tax: Amount,
  dueDate: z.string(),
  taxCode: z.string(),
  count: z.number().int(),
})
export type VatDueMonth = z.infer<typeof VatDueMonth>

export const DocumentDetail = DocumentDraft.extend({
  kind: z.enum(DOCUMENT_KINDS),
  id: z.number().int(),
  status: z.enum(['draft', 'issued']),
  /** manual: creato in app; import: da un file; sdi: ricevuto dallo SdI. */
  source: z.enum(DOCUMENT_SOURCES),
  /** Numero originale dei documenti importati o ricevuti. */
  externalNumber: z.string().nullable(),
  /** Nome del file originale conservato (XML o p7m), per i documenti importati. */
  originalFileName: z.string().nullable(),
  /** Stato dell'ultimo invio allo SdI; null se mai inviato. */
  sdiStatus: z.enum(SDI_STATUSES).nullable(),
  /** Per gli acquisti: serve un'autofattura? Con tipi, scadenza e stato (SPECS §17). */
  selfInvoice: PurchaseSelfInvoice.nullable(),
  /** Fatture emesse: incassi, residuo e stato (SPECS §19). */
  payment: PaymentInfo.nullable(),
  displayNumber: z.string().nullable(),
  number: z.number().int().nullable(),
  year: z.number().int().nullable(),
  issuedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  /** Cliente: dati congelati se emesso, dati attuali se bozza. */
  contact: z.record(z.string(), z.unknown()).nullable(),
  contactName: z.string().nullable(),
  related: z
    .object({
      id: z.number().int(),
      kind: z.enum(DOCUMENT_KINDS),
      displayNumber: z.string().nullable(),
      date: z.string(),
    })
    .nullable(),
  /** Documenti creati da questo (per esempio le note di credito di una fattura). */
  derived: z.array(
    z.object({
      id: z.number().int(),
      kind: z.enum(DOCUMENT_KINDS),
      displayNumber: z.string().nullable(),
      status: z.enum(['draft', 'issued']),
    }),
  ),
  lineTotals: z.array(Amount),
  totals: z.object({
    taxable: Amount,
    tax: Amount,
    total: Amount,
    net: Amount,
    welfareAmount: AmountOrNull,
    withholdingAmount: AmountOrNull,
    withholdingType: z.string().nullable(),
    vatSummary: z.array(
      z.object({
        rate: z.string(),
        nature: z.string().nullable(),
        taxable: Amount,
        tax: Amount,
        legalReference: z.string().nullable(),
      }),
    ),
    stampDutySuggested: z.boolean(),
  }),
  eur: z.object({ taxable: AmountOrNull, tax: AmountOrNull, total: AmountOrNull, net: AmountOrNull }),
  /** Per le bozze: cosa impedisce l'emissione e cosa va controllato. */
  issues: z.array(CalcIssueSchema),
})
export type DocumentDetail = z.infer<typeof DocumentDetail>

export const SequenceRow = z.object({
  kind: z.enum(DOCUMENT_KINDS),
  year: z.number().int(),
  lastNumber: z.number().int(),
  lastDate: z.string().nullable(),
  /** Il numero più alto emesso in app: il prossimo non può scendere sotto questo + 1. */
  maxIssued: z.number().int(),
})
export type SequenceRow = z.infer<typeof SequenceRow>

export const ExchangeRate = z.object({ rate: z.string(), date: z.string() })

export const FieldIssueSchema = z.object({ path: z.string(), message: z.string() })

export const XmlFile = z.object({ fileName: z.string(), xml: z.string() })
export type XmlFile = z.infer<typeof XmlFile>
export const XmlPreview = XmlFile.extend({ valid: z.boolean(), errors: z.array(FieldIssueSchema) })
export type XmlPreview = z.infer<typeof XmlPreview>
export const XmlFileCheck = z.object({
  valid: z.boolean(),
  format: z.string().nullable(),
  errors: z.array(FieldIssueSchema),
  xml: z.string(),
})
export type XmlFileCheck = z.infer<typeof XmlFileCheck>
export const MunicipalityHit = z.object({
  name: z.string(),
  province: z.string(),
  postalCode: z.string(),
  /** Comune con più CAP: quello proposto è del municipio e va controllato. */
  multiplePostalCodes: z.boolean(),
})
export type MunicipalityHit = z.infer<typeof MunicipalityHit>

export const PaOfficeHit = z.object({
  officeCode: z.string(),
  officeName: z.string(),
  entityName: z.string(),
  taxCode: z.string(),
  address: z.string(),
  postalCode: z.string(),
  city: z.string(),
  province: z.string(),
  pec: z.string(),
  invoicingSince: z.string(),
})
export type PaOfficeHit = z.infer<typeof PaOfficeHit>

const ViesAddress = z.object({
  address: z.string(),
  streetNumber: z.string(),
  postalCode: z.string(),
  city: z.string(),
  province: z.string(),
})
export const ViesLookup = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('valid'),
    name: z.string().nullable(),
    address: ViesAddress.nullable(),
    rawAddress: z.string().nullable(),
    /** La partita IVA è di un ente dell'Indice PA: conviene il tipo "Pubblica amministrazione". */
    paEntity: z.object({ name: z.string() }).nullable(),
  }),
  z.object({ status: z.literal('not_found'), paEntity: z.object({ name: z.string() }).nullable() }),
  z.object({ status: z.literal('busy') }),
  z.object({ status: z.literal('invalid_input') }),
])
export type ViesLookup = z.infer<typeof ViesLookup>

export const LOOKUP_DATASETS = ['istat', 'indicepa'] as const
export const LookupDataset = z.object({
  name: z.enum(LOOKUP_DATASETS),
  origin: z.enum(['bundled', 'download']).nullable(),
  sourceDate: z.string().nullable(),
  rows: z.number().int(),
  lastError: z.string().nullable(),
  lastAttempt: z.string().nullable(),
})
export const LookupStatus = z.object({ downloads: z.boolean(), datasets: z.array(LookupDataset) })
export type LookupStatus = z.infer<typeof LookupStatus>

export const PdfPage = z.object({ fileName: z.string(), html: z.string() })

/** Campi di un'anagrafica che si possono leggere da una colonna (SPECS §16). */
export const CONTACT_IMPORT_FIELDS = [
  'name',
  'firstName',
  'lastName',
  'type',
  'vatNumber',
  'taxCode',
  'address',
  'streetNumber',
  'postalCode',
  'city',
  'province',
  'country',
  'recipientCode',
  'pec',
  'email',
  'phone',
  'notes',
] as const
export type ContactImportField = (typeof CONTACT_IMPORT_FIELDS)[number]
export const ColumnMapping = z.partialRecord(
  z.enum(CONTACT_IMPORT_FIELDS),
  z.number().int().min(0).nullable(),
)
export const ContactsImportPreview = z.object({
  fileName: z.string(),
  rows: z.number().int(),
  columns: z.array(z.object({ index: z.number().int(), header: z.string(), samples: z.array(z.string()) })),
  mapping: ColumnMapping,
})
export type ContactsImportPreview = z.infer<typeof ContactsImportPreview>
export const ContactsImportResult = z.object({
  rows: z.array(
    z.object({
      row: z.number().int(),
      status: z.enum(['new', 'update', 'unchanged', 'error', 'skipped']),
      name: z.string(),
      notes: z.array(z.string()),
      errors: z.array(z.string()),
    }),
  ),
  summary: z.object({
    new: z.number().int(),
    update: z.number().int(),
    unchanged: z.number().int(),
    error: z.number().int(),
    skipped: z.number().int(),
  }),
})
export type ContactsImportResult = z.infer<typeof ContactsImportResult>

// --- SdI (SPECS §13, §14) ---

const Security = z.enum(['ssl', 'starttls'])
export const PecAccountInput = z.object({
  address: z.string().max(256),
  username: z.string().max(256),
  /** null: lascia quella salvata. */
  password: z.string().max(256).nullable(),
  smtpHost: z.string().max(256),
  smtpPort: z.number().int().min(1).max(65535),
  smtpSecurity: Security,
  imapHost: z.string().max(256),
  imapPort: z.number().int().min(1).max(65535),
  imapSecurity: Security,
  imapFolder: z.string().max(256),
})
export type PecAccountInput = z.infer<typeof PecAccountInput>
export const PecAccountView = PecAccountInput.omit({ password: true }).extend({
  hasPassword: z.boolean(),
  verifiedAt: z.string().nullable(),
  sdiAddress: z.string().nullable(),
  lastPollAt: z.string().nullable(),
  lastError: z.string().nullable(),
  lastErrorAt: z.string().nullable(),
})
export type PecAccountView = z.infer<typeof PecAccountView>
export const SdiSettings = z.object({ channel: z.enum(['pec', 'manual']), pec: PecAccountView.nullable() })
export type SdiSettings = z.infer<typeof SdiSettings>

export const SubmissionView = z.object({
  id: z.number().int(),
  provider: z.enum(['pec', 'manual']),
  status: z.enum(SDI_STATUSES),
  progressive: z.string(),
  fileName: z.string(),
  sdiId: z.string().nullable(),
  message: z.string().nullable(),
  errors: z.array(z.object({ code: z.string(), description: z.string(), hint: z.string() })),
  manualOutcome: z.boolean(),
  createdAt: z.string(),
  statusAt: z.string(),
  receipts: z.array(
    z.object({ id: z.number().int(), type: z.string(), fileName: z.string(), receivedAt: z.string() }),
  ),
})
export type SubmissionView = z.infer<typeof SubmissionView>
/** Sistema TS (SPECS §18). */
export const TsSubmissionView = z.object({
  id: z.number().int(),
  operation: z.enum(TS_OPERATIONS),
  status: z.enum(TS_STATUSES),
  environment: z.enum(TS_ENVIRONMENTS),
  attempt: z.number().int(),
  protocol: z.string().nullable(),
  messages: z.array(z.object({ code: z.string(), description: z.string(), type: z.string() })),
  error: z.string().nullable(),
  nextAttemptAt: z.string().nullable(),
  createdAt: z.string(),
  completedAt: z.string().nullable(),
})
export const TsDocumentState = z.object({
  health: HealthData.nullable(),
  /** I dati di spesa sono nel Sistema TS (inviati o variati, e non cancellati). */
  transmitted: z.boolean(),
  /** Un'operazione è in coda o in corso. */
  pending: z.boolean(),
  /** Operazioni possibili adesso, secondo lo stato. */
  operations: z.array(z.enum(TS_OPERATIONS)),
  /** Perché ora non si può inviare; null se si può. */
  blocker: z.string().nullable(),
  /** Dati TS cambiati dopo l'ultimo invio accolto: serve una variazione. */
  needsUpdate: z.boolean(),
  environment: z.enum(TS_ENVIRONMENTS),
  submissions: z.array(TsSubmissionView),
})
export const TsCertificateInfo = z.object({
  source: z.enum(['bundled', 'custom']),
  subject: z.string(),
  issuer: z.string(),
  validFrom: z.string(),
  validTo: z.string(),
  /** ok; expiring: scade entro 60 giorni; expired: scaduto, invii bloccati. */
  state: z.enum(['ok', 'expiring', 'expired']),
  daysLeft: z.number().int(),
})
export const TsSettings = z.object({
  username: z.string(),
  hasPassword: z.boolean(),
  hasPincode: z.boolean(),
  environment: z.enum(TS_ENVIRONMENTS),
  /** Indirizzo del servizio scelto a mano; null: quello dell'ambiente. */
  endpoint: z.string().nullable(),
  defaultEndpoint: z.string(),
  certificate: TsCertificateInfo,
})
export const TsCredentialsInput = z.object({
  username: z.string().max(16),
  /** null: lascia quella salvata. */
  password: z.string().max(200).nullable(),
  pincode: z.string().max(20).nullable(),
})

export const SdiDocumentState = z.object({
  channel: z.enum(['pec', 'manual']),
  /** La PEC è verificata e si può usare. */
  pecReady: z.boolean(),
  /** Cliente PA: dalla PEC non si invia (serve la firma). */
  publicAdministration: z.boolean(),
  /** Perché ora non si può inviare; null se si può. */
  blocker: z.string().nullable(),
  /** Scartata dallo SdI: si può correggere mantenendo numero e data. */
  correctable: z.boolean(),
  submissions: z.array(SubmissionView),
})
export type SdiDocumentState = z.infer<typeof SdiDocumentState>

export const ImportOutcome = z.object({
  file: z.string(),
  status: z.enum(['imported', 'duplicate', 'error']),
  message: z.string(),
  documentId: z.number().int().nullable(),
  kind: z.enum(DOCUMENT_KINDS).nullable(),
  warning: z.string().nullable(),
})
export type ImportOutcome = z.infer<typeof ImportOutcome>
export const ImportJobStatus = z.object({
  id: z.string(),
  done: z.boolean(),
  cancelled: z.boolean(),
  processed: z.number().int(),
  total: z.number().int(),
  current: z.string().nullable(),
  results: z.array(ImportOutcome),
})
export type ImportJobStatus = z.infer<typeof ImportJobStatus>
export type PdfPage = z.infer<typeof PdfPage>

/**
 * Contratto RPC fra interfaccia e core. Ogni procedura ha input e output validati con zod:
 * il core valida l'input, i test verificano l'output.
 */
export const procedures = {
  'system.info': { input: z.undefined(), output: SystemInfo },
  'company.profile': { input: z.undefined(), output: CompanyProfile.nullable() },
  'company.get': { input: z.undefined(), output: Company.nullable() },
  /** Il core normalizza e valida con CompanySchema; qui basta la forma. */
  'company.save': { input: CompanyShape, output: Company },
  /** Logo per PDF ed email, come data URL; null se non c'è. */
  'company.logo': { input: z.undefined(), output: z.string().nullable() },
  'company.setLogo': { input: z.object({ dataUrl: z.string().nullable() }), output: z.null() },
  /** "Generato con Fatture in Casa" nel piè di pagina dei PDF. */
  'company.pdfCredit': { input: z.undefined(), output: z.boolean() },
  'company.setPdfCredit': { input: z.object({ enabled: z.boolean() }), output: z.boolean() },
  /** Formato del numero dei prossimi documenti emessi: "1/2026" o "2026-001". */
  'company.numberFormat': { input: z.undefined(), output: z.enum(NUMBER_FORMATS) },
  'company.setNumberFormat': {
    input: z.object({ format: z.enum(NUMBER_FORMATS) }),
    output: z.enum(NUMBER_FORMATS),
  },
  'contacts.list': { input: ContactListQuery, output: ContactListResult },
  'contacts.get': { input: z.object({ id: z.number().int() }), output: Contact },
  'contacts.create': { input: ContactShape, output: Contact },
  'contacts.update': { input: z.object({ id: z.number().int(), data: ContactShape }), output: Contact },
  'contacts.delete': { input: z.object({ id: z.number().int() }), output: z.null() },
  'products.list': { input: ProductListQuery, output: ProductListResult },
  'products.get': { input: z.object({ id: z.number().int() }), output: Product },
  'products.create': { input: ProductShape, output: Product },
  'products.update': { input: z.object({ id: z.number().int(), data: ProductShape }), output: Product },
  'products.delete': { input: z.object({ id: z.number().int() }), output: z.null() },
  'documents.list': { input: DocumentListQuery, output: DocumentListResult },
  'documents.get': { input: z.object({ id: z.number().int() }), output: DocumentDetail },
  'documents.create': { input: DocumentDraft, output: DocumentDetail },
  'documents.update': {
    input: z.object({ id: z.number().int(), data: DocumentDraft }),
    output: DocumentDetail,
  },
  'documents.delete': { input: z.object({ id: z.number().int() }), output: z.null() },
  'documents.issue': { input: z.object({ id: z.number().int() }), output: DocumentDetail },
  /** Nuova bozza precompilata: nota di credito da fattura, fattura da preventivo o pro forma (SPECS §7.4). */
  'documents.derive': {
    input: z.object({
      id: z.number().int(),
      kind: z.enum(['invoice', 'credit_note', 'self_invoice']),
      /** Per l'autofattura: TD16–TD19 (predefinito: quello proposto). */
      documentType: z.enum(SELF_INVOICE_TYPES).optional(),
    }),
    output: DocumentDetail,
  },
  /** Numero che riceverebbe il documento se emesso ora. */
  'documents.nextNumber': {
    input: z.object({ id: z.number().int() }),
    output: z.object({ displayNumber: z.string() }),
  },
  /** XML FatturaPA di un documento emesso. */
  'documents.xml': { input: z.object({ id: z.number().int() }), output: XmlFile },
  /** Genera e valida l'XML senza salvare nulla (anche per le bozze). */
  'documents.xmlPreview': { input: z.object({ id: z.number().int() }), output: XmlPreview },
  /** Pagina HTML del PDF, che il processo principale stampa. */
  'documents.pdf': { input: z.object({ id: z.number().int() }), output: PdfPage },
  /** Strumento Anteprima XML: controlla un file FatturaPA qualsiasi (contenuto in base64), senza salvarlo. */
  'einvoice.checkFile': {
    input: z.object({ base64: z.string().max(7_200_000) }),
    output: XmlFileCheck,
  },
  /** Comuni italiani che cominciano con (o contengono) il testo, senza badare agli accenti (SPECS §6). */
  'lookups.municipalities': {
    input: z.object({ term: z.string().max(100) }),
    output: z.array(MunicipalityHit),
  },
  /** Uffici PA che ricevono fatture: ogni parola deve comparire in ente, ufficio, comune o codici. */
  'lookups.paOffices': { input: z.object({ term: z.string().max(200) }), output: z.array(PaOfficeHit) },
  'lookups.vies': {
    input: z.object({
      country: z.string().regex(/^[A-Z]{2}$/),
      vatNumber: z.string().regex(/^[A-Z0-9+*]{2,14}$/),
    }),
    output: ViesLookup,
  },
  'lookups.status': { input: z.undefined(), output: LookupStatus },
  /** Aggiorna subito un insieme di dati pubblici (Impostazioni › Sistema). */
  'lookups.update': { input: z.object({ name: z.enum(LOOKUP_DATASETS) }), output: LookupStatus },
  /** File originale di un documento importato (XML o p7m), in base64. */
  'documents.original': {
    input: z.object({ id: z.number().int() }),
    output: z.object({ fileName: z.string(), base64: z.string() }),
  },
  /** Avvia l'import di fatture da file sul disco (xml, p7m, zip); l'avanzamento con imports.invoicesStatus. */
  'imports.invoicesStart': {
    input: z.object({ paths: z.array(z.string().min(1).max(4096)).min(1).max(1000) }),
    output: z.object({ jobId: z.string() }),
  },
  'imports.invoicesStatus': { input: z.object({ jobId: z.string() }), output: ImportJobStatus.nullable() },
  /** Ferma l'import (per esempio una cartella scelta per sbaglio): le fatture già importate restano. */
  'imports.invoicesCancel': { input: z.object({ jobId: z.string() }), output: ImportJobStatus.nullable() },
  /** Legge un CSV o XLSX dal disco e propone a quale campo corrisponde ogni colonna. Non salva nulla. */
  'imports.contactsAnalyze': {
    input: z.object({ path: z.string().min(1).max(4096) }),
    output: ContactsImportPreview,
  },
  /** Importa le anagrafiche; con dryRun ("Controlla") restituisce solo l'esito riga per riga. */
  'imports.contactsRun': {
    input: z.object({
      path: z.string().min(1).max(4096),
      mapping: ColumnMapping,
      role: z.enum(['customers', 'suppliers', 'both']),
      existing: z.enum(['keep', 'update']),
      dryRun: z.boolean(),
    }),
    output: ContactsImportResult,
  },
  'sdi.settings': { input: z.undefined(), output: SdiSettings },
  'sdi.setChannel': { input: z.object({ channel: z.enum(['pec', 'manual']) }), output: SdiSettings },
  'sdi.savePec': { input: PecAccountInput, output: SdiSettings },
  /** "Salva e verifica": prova SMTP e IMAP. */
  'sdi.verifyPec': { input: z.undefined(), output: SdiSettings },
  /** Legge subito la casella PEC (oltre alla lettura ogni 10 minuti). */
  'sdi.poll': {
    input: z.undefined(),
    output: z.object({ events: z.number().int(), error: z.string().nullable() }),
  },
  'sdi.document': { input: z.object({ id: z.number().int() }), output: SdiDocumentState },
  /** "Invia allo SdI" dalla PEC dell'azienda. */
  'sdi.transmit': { input: z.object({ id: z.number().int() }), output: SdiDocumentState },
  /** "Prepara per il portale": XML con il suo progressivo, stato "da caricare". */
  'sdi.prepare': { input: z.object({ id: z.number().int() }), output: SdiDocumentState },
  'sdi.cancel': { input: z.object({ submissionId: z.number().int() }), output: SdiDocumentState },
  'sdi.recordOutcome': {
    input: z.object({
      submissionId: z.number().int(),
      status: z.enum(SDI_STATUSES),
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      sdiId: z.string().max(20),
      note: z.string().max(500),
    }),
    output: SdiDocumentState,
  },
  /** Ricevuta scaricata dal portale (XML o p7m), abbinata all'invio per nome del file. */
  'sdi.uploadReceipt': {
    input: z.object({ submissionId: z.number().int(), path: z.string().min(1).max(4096) }),
    output: SdiDocumentState,
  },
  /** XML esatto di un invio, da caricare sul portale senza rinominarlo. */
  'sdi.submissionXml': { input: z.object({ submissionId: z.number().int() }), output: XmlFile },
  /** Correzione di una fattura scartata: stesso numero e stessa data (SPECS §7.4). */
  'documents.correct': {
    input: z.object({ id: z.number().int(), data: DocumentDraft }),
    output: DocumentDetail,
  },
  /** Autofatture › Da integrare. */
  'selfInvoices.due': { input: z.undefined(), output: z.array(DueSelfInvoice) },
  /** Regime forfettario: IVA delle autofatture da versare con F24, ultimi 6 mesi; null negli altri regimi. */
  'selfInvoices.vatDue': { input: z.undefined(), output: z.array(VatDueMonth).nullable() },
  /** "Non serve" / "Serve l'autofattura" su un acquisto. */
  'documents.setSelfInvoiceNeeded': {
    input: z.object({ id: z.number().int(), needed: z.boolean() }),
    output: z.null(),
  },
  'statistics.get': { input: z.object({ year: z.number().int().min(2000).max(2100) }), output: Statistics },
  /** "Registra incasso" su una fattura emessa. */
  'payments.add': { input: z.object({ id: z.number().int(), data: PaymentInput }), output: PaymentInfo },
  'payments.delete': { input: z.object({ paymentId: z.number().int() }), output: PaymentInfo },
  /** Cambio di un documento importato: a mano, o null per quello della Banca d'Italia (SPECS §9). */
  'documents.setExchangeRate': {
    input: z.object({
      id: z.number().int(),
      manual: z.object({ rate: z.string().max(20), date: z.string().max(10) }).nullable(),
    }),
    output: DocumentDetail,
  },
  'sequences.list': { input: z.undefined(), output: z.array(SequenceRow) },
  'sequences.setNext': {
    input: z.object({ kind: z.enum(DOCUMENT_KINDS), year: z.number().int(), next: z.number().int().min(1) }),
    output: SequenceRow,
  },
  'exchangeRates.get': {
    input: z.object({
      currency: z.string().regex(/^[A-Z]{3}$/),
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    }),
    output: ExchangeRate.nullable(),
  },
  'ts.settings': { input: z.undefined(), output: TsSettings },
  'ts.saveCredentials': { input: TsCredentialsInput, output: TsSettings },
  'ts.saveConnection': {
    input: z.object({ environment: z.enum(TS_ENVIRONMENTS), endpoint: z.string().max(300).nullable() }),
    output: TsSettings,
  },
  /** Certificato SanitelCF sostitutivo (file .cer o .pem scelto dall'utente); null: torna a quello incluso. */
  'ts.setCertificate': { input: z.object({ path: z.string().max(4096).nullable() }), output: TsSettings },
  'ts.document': { input: z.object({ id: z.number().int() }), output: TsDocumentState },
  'ts.send': {
    input: z.object({ id: z.number().int(), operation: z.enum(TS_OPERATIONS) }),
    output: TsDocumentState,
  },
  /** "Modifica dati TS": anche dopo l'emissione. */
  'ts.updateData': { input: z.object({ id: z.number().int(), health: HealthData }), output: TsDocumentState },
  'todo.overview': { input: z.object({ year: z.number().int().min(2000).max(2100) }), output: TodoOverview },
  /** Tutti i documenti che corrispondono ai filtri, su tutte le pagine ("seleziona tutte"), al massimo 5000. */
  'documents.listIds': {
    input: DocumentListQuery,
    output: z.object({ ids: z.array(z.number().int()), truncated: z.boolean() }),
  },
  /** Elimina più documenti (azione di gruppo): quelli che non si possono eliminare si saltano, con il motivo. */
  'documents.deleteBulk': {
    input: z.object({ ids: z.array(z.number().int()).min(1).max(5000) }),
    output: z.object({
      deleted: z.array(z.object({ id: z.number().int(), subject: z.string(), draft: z.boolean() })),
      skipped: z.array(z.object({ id: z.number().int(), subject: z.string(), reason: z.string() })),
    }),
  },
  /** "Registra incasso" su più fatture: il residuo di ognuna; con l'IBAN in fattura, bonifico su quell'IBAN. */
  'payments.addBulk': {
    input: z.object({
      ids: z.array(z.number().int()).min(1).max(5000),
      /** null: la data di ciascuna fattura. */
      date: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/)
        .nullable(),
      method: z.enum(PAYMENT_METHOD_CODES),
    }),
    output: z.object({
      recorded: z.array(
        z.object({
          id: z.number().int(),
          displayNumber: z.string(),
          amount: Amount,
          currency: z.string(),
          iban: z.string().nullable(),
          date: z.string(),
        }),
      ),
      skipped: z.array(z.object({ id: z.number().int(), displayNumber: z.string(), reason: z.string() })),
    }),
  },
  // Pagamenti con il POS (SPECS §19).
  'pos.settings': { input: z.undefined(), output: PosSettings },
  /** "Collega l'account SumUp": si salva solo ciò che il fornitore accetta. */
  'pos.saveCredentials': { input: PosCredentialsInput, output: PosSettings },
  /** "Collega il POS" sulla rete locale: si salva solo se risponde. */
  'pos.saveTerminal': { input: PosTerminalInput, output: PosSettings },
  'pos.pair': {
    input: z.object({ code: z.string().max(20), name: z.string().max(100) }),
    output: PosSettings,
  },
  /** Rilegge lo stato del lettore (conferma dell'abbinamento). */
  'pos.refreshReader': { input: z.undefined(), output: PosSettings },
  'pos.unpair': { input: z.undefined(), output: PosSettings },
  'pos.remove': { input: z.undefined(), output: PosSettings },
  'pos.document': { input: z.object({ id: z.number().int() }), output: PosDocumentState },
  /** "Incassa con POS": l'esito si legge con pos.attempt, l'incasso si registra da solo. */
  'pos.start': {
    input: z.object({ id: z.number().int(), amount: PaymentInput.shape.amount }),
    output: PosAttempt,
  },
  'pos.attempt': { input: z.object({ attemptId: z.number().int() }), output: PosAttempt },
  'pos.cancel': { input: z.object({ attemptId: z.number().int() }), output: PosAttempt },
  /** Chiuso dall'utente dopo un controllo; paid: ha visto il pagamento sul POS, l'incasso si registra. */
  'pos.resolve': {
    input: z.object({ attemptId: z.number().int(), paid: z.boolean().default(false) }),
    output: PosAttempt,
  },
  // Email, conservazione, backup, pacchetto per il commercialista, Sistema e registro.
  'email.settings': { input: z.undefined(), output: EmailSettings },
  'email.save': { input: EmailAccountInput, output: EmailSettings },
  /** Invia un'email di prova all'indirizzo dell'account: riuscita, l'account è pronto. */
  'email.test': { input: z.undefined(), output: EmailSettings },
  /** Email di esempio all'indirizzo dell'account, con una fattura inventata: per vedere com'è fatta. */
  'email.sample': { input: z.undefined(), output: z.object({ to: z.string() }) },
  'email.document': { input: z.object({ id: z.number().int() }), output: DocumentEmailState },
  'email.send': { input: EmailSendInput, output: DocumentEmailState },
  'email.retry': { input: z.object({ emailId: z.number().int() }), output: z.null() },
  'email.delete': { input: z.object({ emailId: z.number().int() }), output: z.null() },
  'legalStorage.get': { input: z.undefined(), output: LegalStorage },
  'legalStorage.set': {
    input: z.object({ method: z.enum(['ade', 'other']).nullable() }),
    output: LegalStorage,
  },
  'backup.settings': { input: z.undefined(), output: BackupSettings },
  'backup.save': { input: BackupSettingsInput, output: BackupSettings },
  'backup.run': { input: z.undefined(), output: BackupSettings },
  'backup.recoveryKey': { input: z.undefined(), output: z.object({ key: z.string() }) },
  /** L'utente riscrive la chiave di recupero: conferma di averla annotata. */
  'backup.confirmRecoveryKey': { input: z.object({ key: z.string().max(100) }), output: BackupSettings },
  'backup.export': {
    input: z.object({ path: z.string().max(4096), password: z.string().max(200) }),
    output: z.object({ path: z.string(), size: z.number().int() }),
  },
  'backup.inspect': {
    input: z.object({ path: z.string().max(4096), secret: z.string().max(200).nullable() }),
    output: BackupInspectResult,
  },
  /** Prepara il ripristino: si completa al riavvio dell'app. */
  'backup.restore': {
    input: z.object({ path: z.string().max(4096), secret: z.string().max(200).nullable() }),
    output: z.object({ restartRequired: z.literal(true) }),
  },
  'accountant.start': { input: AccountantPackageInput, output: z.object({ jobId: z.string() }) },
  'accountant.status': { input: z.object({ jobId: z.string() }), output: AccountantJobStatus.nullable() },
  'activity.list': { input: ActivityListQuery, output: ActivityListResult },
  'system.status': { input: z.undefined(), output: SystemStatus },
  /** Ultime righe del log dell'app (il più recente in fondo). */
  'system.log': { input: z.undefined(), output: z.object({ lines: z.array(z.string()), path: z.string() }) },
} as const

export type Procedures = typeof procedures
export type Method = keyof Procedures
export type Input<M extends Method> = z.input<Procedures[M]['input']>
export type Output<M extends Method> = z.output<Procedures[M]['output']>

export type RpcRequest = { id: number; method: string; params: unknown }
/** Un problema su un campo, con il percorso (es. "rea.number") e il messaggio in italiano. */
export type FieldIssue = { path: string; message: string }
export type RpcError = {
  code: 'bad_request' | 'validation' | 'not_found' | 'internal'
  message: string
  issues?: FieldIssue[]
}
export type RpcResponse = { id: number; result: unknown } | { id: number; error: RpcError }

export type SystemInfo = z.infer<typeof SystemInfo>
export type CompanyProfile = z.infer<typeof CompanyProfile>
export type TodoItem = z.infer<typeof TodoItem>
export type Arrival = z.infer<typeof Arrival>
export type YearFigures = z.infer<typeof YearFigures>
export type TodoOverview = z.infer<typeof TodoOverview>
export type ContactListQuery = z.input<typeof ContactListQuery>
export type ContactListResult = z.infer<typeof ContactListResult>
export type TsSubmissionView = z.infer<typeof TsSubmissionView>
export type TsDocumentState = z.infer<typeof TsDocumentState>
export type TsCertificateInfo = z.infer<typeof TsCertificateInfo>
export type TsSettings = z.infer<typeof TsSettings>
export type TsCredentialsInput = z.infer<typeof TsCredentialsInput>
