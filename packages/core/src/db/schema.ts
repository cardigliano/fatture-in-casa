// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { NUMBER_FORMATS, POS_ATTEMPT_STATUSES, POS_KINDS } from '@fic/shared'
import { blob, integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import type { PosFound } from '../pos/provider'

const bool = (name: string) => integer(name, { mode: 'boolean' }).notNull()

/** Una sola riga (id = 1): l'installazione serve una sola azienda (SPECS §2). */
export const company = sqliteTable('company', {
  id: integer('id').primaryKey(),
  activityType: text('activity_type').notNull(),
  taxRegime: text('tax_regime').notNull(),
  name: text('name').notNull(),
  firstName: text('first_name').notNull(),
  lastName: text('last_name').notNull(),
  country: text('country').notNull(),
  vatNumber: text('vat_number').notNull(),
  taxCode: text('tax_code').notNull(),
  address: text('address').notNull(),
  streetNumber: text('street_number').notNull(),
  postalCode: text('postal_code').notNull(),
  city: text('city').notNull(),
  province: text('province').notNull(),
  reaEnabled: bool('rea_enabled'),
  reaOffice: text('rea_office').notNull(),
  reaNumber: text('rea_number').notNull(),
  reaShareCapital: text('rea_share_capital').notNull(),
  reaSoleShareholder: text('rea_sole_shareholder').notNull(),
  reaLiquidation: text('rea_liquidation').notNull(),
  email: text('email').notNull(),
  pec: text('pec').notNull(),
  phone: text('phone').notNull(),
  iban: text('iban').notNull(),
  paymentBeneficiary: text('payment_beneficiary').notNull(),
  welfareEnabled: bool('welfare_enabled'),
  welfareType: text('welfare_type').notNull(),
  welfareRate: text('welfare_rate').notNull(),
  welfareSubjectToWithholding: bool('welfare_subject_to_withholding'),
  withholdingEnabled: bool('withholding_enabled'),
  withholdingRate: text('withholding_rate').notNull(),
  withholdingReason: text('withholding_reason').notNull(),
  featureOverrides: text('feature_overrides').notNull(),
  logo: text('logo').notNull().default(''),
  pdfCredit: bool('pdf_credit').default(true),
  /** Formato del numero dei documenti emessi da ora in poi (Impostazioni › Numerazione). */
  numberFormat: text('number_format', { enum: NUMBER_FORMATS }).notNull().default('number_year'),
  sdiChannel: text('sdi_channel').notNull().default('pec'),
  legalStorageMethod: text('legal_storage_method', { enum: ['ade', 'other'] }),
  legalStorageConfirmedAt: text('legal_storage_confirmed_at'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

export const contacts = sqliteTable('contacts', {
  id: integer('id').primaryKey(),
  isCustomer: bool('is_customer'),
  isSupplier: bool('is_supplier'),
  type: text('type').notNull(),
  name: text('name').notNull(),
  firstName: text('first_name').notNull(),
  lastName: text('last_name').notNull(),
  country: text('country').notNull(),
  vatNumber: text('vat_number').notNull(),
  taxCode: text('tax_code').notNull(),
  address: text('address').notNull(),
  streetNumber: text('street_number').notNull(),
  postalCode: text('postal_code').notNull(),
  city: text('city').notNull(),
  province: text('province').notNull(),
  recipientCode: text('recipient_code').notNull(),
  pec: text('pec').notNull(),
  email: text('email').notNull(),
  phone: text('phone').notNull(),
  notes: text('notes').notNull(),
  displayName: text('display_name').generatedAlwaysAs(
    "CASE WHEN name <> '' THEN name ELSE trim(first_name || ' ' || last_name) END",
  ),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  deletedAt: text('deleted_at'),
})

export const products = sqliteTable('products', {
  id: integer('id').primaryKey(),
  name: text('name').notNull(),
  description: text('description').notNull(),
  unitPrice: text('unit_price').notNull(),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

export const documentSequences = sqliteTable(
  'document_sequences',
  {
    kind: text('kind').notNull(),
    year: integer('year').notNull(),
    lastNumber: integer('last_number').notNull(),
    lastDate: text('last_date'),
  },
  (t) => [primaryKey({ columns: [t.kind, t.year] })],
)

export const documents = sqliteTable('documents', {
  id: integer('id').primaryKey(),
  kind: text('kind').notNull(),
  documentType: text('document_type'),
  status: text('status', { enum: ['draft', 'issued'] }).notNull(),
  source: text('source').notNull(),
  year: integer('year'),
  number: integer('number'),
  externalNumber: text('external_number'),
  /** Formato con cui è stato emesso: il numero mostrato resta quello dell'XML anche se l'impostazione cambia. */
  numberFormat: text('number_format', { enum: NUMBER_FORMATS }).notNull().default('number_year'),
  date: text('date').notNull(),
  dueDate: text('due_date'),
  reason: text('reason').notNull(),
  notes: text('notes').notNull(),
  stampDuty: bool('stamp_duty'),
  contactId: integer('contact_id'),
  relatedDocumentId: integer('related_document_id'),
  currency: text('currency').notNull(),
  exchangeRate: text('exchange_rate'),
  exchangeRateDate: text('exchange_rate_date'),
  exchangeRateSource: text('exchange_rate_source'),
  welfareType: text('welfare_type'),
  welfareRate: text('welfare_rate'),
  welfareSubjectToWithholding: integer('welfare_subject_to_withholding', { mode: 'boolean' }),
  withholdingRate: text('withholding_rate'),
  withholdingReason: text('withholding_reason'),
  withholdingType: text('withholding_type'),
  taxable: integer('taxable').notNull(),
  tax: integer('tax').notNull(),
  total: integer('total').notNull(),
  netAmount: integer('net_amount').notNull(),
  welfareAmount: integer('welfare_amount'),
  withholdingAmount: integer('withholding_amount'),
  taxableEur: integer('taxable_eur'),
  taxEur: integer('tax_eur'),
  totalEur: integer('total_eur'),
  withholdingEur: integer('withholding_eur'),
  netEur: integer('net_eur'),
  vatSummary: text('vat_summary').notNull(),
  companySnapshot: text('company_snapshot'),
  contactSnapshot: text('contact_snapshot'),
  originalFile: text('original_file'),
  originalFileName: text('original_file_name'),
  sdiStatus: text('sdi_status'),
  selfInvoiceNotNeededAt: text('self_invoice_not_needed_at'),
  healthExpense: integer('health_expense', { mode: 'boolean' }).notNull().default(false),
  tsExpenseType: text('ts_expense_type'),
  tsTraceable: integer('ts_traceable', { mode: 'boolean' }),
  tsOpposition: integer('ts_opposition', { mode: 'boolean' }).notNull().default(false),
  tsPaymentDate: text('ts_payment_date'),
  tsDataUpdatedAt: text('ts_data_updated_at'),
  tsStatus: text('ts_status'),
  issuedAt: text('issued_at'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

export const documentLines = sqliteTable('document_lines', {
  id: integer('id').primaryKey(),
  documentId: integer('document_id').notNull(),
  position: integer('position').notNull(),
  description: text('description').notNull(),
  quantity: text('quantity').notNull(),
  unit: text('unit').notNull(),
  unitPrice: text('unit_price').notNull(),
  vatRate: text('vat_rate').notNull(),
  vatNature: text('vat_nature'),
  lineTotal: integer('line_total').notNull(),
  subjectToWithholding: bool('subject_to_withholding'),
  subjectToWelfareFund: bool('subject_to_welfare_fund'),
})

export const municipalities = sqliteTable('municipalities', {
  cadastralCode: text('cadastral_code').primaryKey(),
  istatCode: text('istat_code').notNull(),
  name: text('name').notNull(),
  province: text('province').notNull(),
  region: text('region').notNull(),
  postalCode: text('postal_code').notNull().default(''),
  multiplePostalCodes: bool('multiple_postal_codes').default(false),
  search: text('search').notNull(),
})

export const paEntities = sqliteTable('pa_entities', {
  code: text('code').primaryKey(),
  name: text('name').notNull(),
  taxCode: text('tax_code').notNull(),
  category: text('category').notNull(),
  cadastralCode: text('cadastral_code').notNull(),
  postalCode: text('postal_code').notNull(),
  address: text('address').notNull(),
  pec: text('pec').notNull(),
})

export const paOffices = sqliteTable('pa_offices', {
  officeCode: text('office_code').primaryKey(),
  entityCode: text('entity_code').notNull(),
  entityName: text('entity_name').notNull(),
  officeName: text('office_name').notNull(),
  taxCode: text('tax_code').notNull(),
  cadastralCode: text('cadastral_code').notNull(),
  postalCode: text('postal_code').notNull(),
  address: text('address').notNull(),
  pec: text('pec').notNull(),
  invoicingSince: text('invoicing_since').notNull(),
  search: text('search').notNull(),
})

export const lookupDatasets = sqliteTable('lookup_datasets', {
  name: text('name').primaryKey(),
  origin: text('origin').notNull(),
  sourceDate: text('source_date').notNull(),
  updatedAt: text('updated_at').notNull(),
  rows: integer('rows').notNull(),
  lastError: text('last_error'),
  lastAttempt: text('last_attempt'),
})

export const pecAccounts = sqliteTable('pec_accounts', {
  id: integer('id').primaryKey(),
  address: text('address').notNull(),
  username: text('username').notNull(),
  password: text('password').notNull(),
  smtpHost: text('smtp_host').notNull(),
  smtpPort: integer('smtp_port').notNull(),
  smtpSecurity: text('smtp_security', { enum: ['ssl', 'starttls'] }).notNull(),
  imapHost: text('imap_host').notNull(),
  imapPort: integer('imap_port').notNull(),
  imapSecurity: text('imap_security', { enum: ['ssl', 'starttls'] }).notNull(),
  imapFolder: text('imap_folder').notNull().default('INBOX'),
  verifiedAt: text('verified_at'),
  sdiAddress: text('sdi_address'),
  uidValidity: integer('uid_validity'),
  lastUid: integer('last_uid'),
  since: text('since'),
  lastPollAt: text('last_poll_at'),
  lastError: text('last_error'),
  lastErrorAt: text('last_error_at'),
  updatedAt: text('updated_at').notNull(),
})

export const sdiSubmissions = sqliteTable('sdi_submissions', {
  id: integer('id').primaryKey(),
  documentId: integer('document_id').notNull(),
  provider: text('provider', { enum: ['pec', 'manual'] }).notNull(),
  status: text('status').notNull(),
  progressive: text('progressive').notNull(),
  fileName: text('file_name').notNull(),
  xml: text('xml').notNull(),
  sdiId: text('sdi_id'),
  message: text('message'),
  errors: text('errors').notNull().default('[]'),
  pecMessageId: text('pec_message_id'),
  manualOutcome: bool('manual_outcome').default(false),
  createdAt: text('created_at').notNull(),
  statusAt: text('status_at').notNull(),
})

export const sdiReceipts = sqliteTable('sdi_receipts', {
  id: integer('id').primaryKey(),
  submissionId: integer('submission_id').notNull(),
  type: text('type').notNull(),
  fileName: text('file_name').notNull(),
  content: blob('content', { mode: 'buffer' }).notNull(),
  receivedAt: text('received_at').notNull(),
})

export const sdiReceptions = sqliteTable('sdi_receptions', {
  id: integer('id').primaryKey(),
  messageKey: text('message_key').notNull(),
  fileName: text('file_name').notNull(),
  status: text('status', { enum: ['pending', 'imported', 'duplicate', 'error'] }).notNull(),
  message: text('message'),
  documentId: integer('document_id'),
  attempts: integer('attempts').notNull().default(0),
  content: blob('content', { mode: 'buffer' }),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

export const counters = sqliteTable('counters', {
  name: text('name').primaryKey(),
  value: integer('value').notNull(),
})

export const documentPayments = sqliteTable('document_payments', {
  id: integer('id').primaryKey(),
  documentId: integer('document_id').notNull(),
  amount: integer('amount').notNull(),
  date: text('date').notNull(),
  method: text('method').notNull(),
  notes: text('notes').notNull().default(''),
  createdAt: text('created_at').notNull(),
})

export const posAccount = sqliteTable('pos_account', {
  id: integer('id').primaryKey(),
  apiKey: text('api_key').notNull(),
  merchantCode: text('merchant_code').notNull(),
  affiliateKey: text('affiliate_key').notNull(),
  appId: text('app_id').notNull(),
  readerId: text('reader_id'),
  readerName: text('reader_name'),
  readerModel: text('reader_model'),
  readerStatus: text('reader_status', { enum: ['processing', 'paired', 'expired', 'unknown'] }),
  readerVirtual: integer('reader_virtual', { mode: 'boolean' }).notNull().default(false),
  verifiedAt: text('verified_at'),
  updatedAt: text('updated_at').notNull(),
  kind: text('kind', { enum: POS_KINDS }).notNull().default('sumup'),
  host: text('host'),
  port: integer('port'),
  terminalId: text('terminal_id'),
  lrc: text('lrc', { enum: ['std', 'stx', 'etx', 'stx_etx'] }),
})

export const posAttempts = sqliteTable('pos_attempts', {
  id: integer('id').primaryKey(),
  documentId: integer('document_id').notNull(),
  reference: text('reference').notNull(),
  readerId: text('reader_id').notNull(),
  amount: integer('amount').notNull(),
  status: text('status', { enum: POS_ATTEMPT_STATUSES }).notNull(),
  checkoutId: text('checkout_id'),
  cancelRequested: integer('cancel_requested', { mode: 'boolean' }).notNull().default(false),
  transactionId: text('transaction_id'),
  transactionCode: text('transaction_code'),
  paidAt: text('paid_at'),
  reason: text('reason'),
  error: text('error'),
  paymentId: integer('payment_id'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  finishedAt: text('finished_at'),
  kind: text('kind', { enum: POS_KINDS }).notNull().default('sumup'),
  baseline: text('baseline'),
  found: text('found', { mode: 'json' }).$type<PosFound>(),
})

export const tsAccount = sqliteTable('ts_account', {
  id: integer('id').primaryKey(),
  username: text('username').notNull(),
  password: text('password').notNull(),
  pincode: text('pincode').notNull(),
  environment: text('environment', { enum: ['production', 'test'] }).notNull(),
  endpoint: text('endpoint'),
  certificate: text('certificate'),
  updatedAt: text('updated_at').notNull(),
})

export const tsSubmissions = sqliteTable('ts_submissions', {
  id: integer('id').primaryKey(),
  documentId: integer('document_id').notNull(),
  operation: text('operation', { enum: ['insert', 'update', 'refund', 'cancel'] }).notNull(),
  status: text('status', {
    enum: ['queued', 'accepted', 'accepted_with_warnings', 'rejected', 'failed'],
  }).notNull(),
  environment: text('environment', { enum: ['production', 'test'] }).notNull(),
  attempt: integer('attempt').notNull(),
  protocol: text('protocol'),
  messages: text('messages').notNull(),
  error: text('error'),
  nextAttemptAt: text('next_attempt_at'),
  createdAt: text('created_at').notNull(),
  completedAt: text('completed_at'),
})

export const activityLog = sqliteTable('activity_log', {
  id: integer('id').primaryKey(),
  at: text('at').notNull(),
  action: text('action').notNull(),
  subject: text('subject').notNull().default(''),
  details: text('details').notNull().default(''),
  documentId: integer('document_id'),
})

export const scheduledRuns = sqliteTable('scheduled_runs', {
  name: text('name').primaryKey(),
  lastRunAt: text('last_run_at'),
  lastOkAt: text('last_ok_at'),
  lastError: text('last_error'),
  nextRunAt: text('next_run_at'),
})

export const backupSettings = sqliteTable('backup_settings', {
  id: integer('id').primaryKey(),
  enabled: bool('enabled').default(true),
  folder: text('folder'),
  keepDaily: integer('keep_daily').notNull().default(30),
  keepMonthly: integer('keep_monthly').notNull().default(12),
  recoveryKey: text('recovery_key').notNull(),
  recoveryKeyConfirmedAt: text('recovery_key_confirmed_at'),
  lastBackupAt: text('last_backup_at'),
  lastBackupFile: text('last_backup_file'),
  lastBackupSize: integer('last_backup_size'),
  lastError: text('last_error'),
  lastErrorAt: text('last_error_at'),
  updatedAt: text('updated_at').notNull(),
})

export const emailAccount = sqliteTable('email_account', {
  id: integer('id').primaryKey(),
  address: text('address').notNull(),
  username: text('username').notNull(),
  password: text('password').notNull(),
  smtpHost: text('smtp_host').notNull(),
  smtpPort: integer('smtp_port').notNull(),
  smtpSecurity: text('smtp_security', { enum: ['ssl', 'starttls'] }).notNull(),
  verifiedAt: text('verified_at'),
  lastError: text('last_error'),
  lastErrorAt: text('last_error_at'),
  updatedAt: text('updated_at').notNull(),
})

export const documentEmails = sqliteTable('document_emails', {
  id: integer('id').primaryKey(),
  documentId: integer('document_id').notNull(),
  recipient: text('recipient').notNull(),
  cc: text('cc').notNull().default(''),
  subject: text('subject').notNull(),
  message: text('message').notNull().default(''),
  status: text('status', { enum: ['queued', 'sent', 'failed'] }).notNull(),
  attempts: integer('attempts').notNull().default(0),
  error: text('error'),
  nextAttemptAt: text('next_attempt_at'),
  messageId: text('message_id'),
  createdAt: text('created_at').notNull(),
  sentAt: text('sent_at'),
})
