// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { z } from 'zod'

/**
 * Email dei documenti (SPECS §20), conservazione (§22), pagina Sistema e registro attività (§23),
 * backup, pacchetto per il commercialista e trasferimento su un nuovo computer.
 */

const Security = z.enum(['ssl', 'starttls'])

// --- Email ai clienti ---

/** Impostazioni note dei servizi di posta più diffusi. */
export const EMAIL_PRESETS = {
  gmail: { label: 'Gmail', smtpHost: 'smtp.gmail.com', smtpPort: 465, smtpSecurity: 'ssl' },
  outlook: {
    label: 'Outlook / Microsoft 365',
    smtpHost: 'smtp.office365.com',
    smtpPort: 587,
    smtpSecurity: 'starttls',
  },
  aruba: { label: 'Aruba', smtpHost: 'smtps.aruba.it', smtpPort: 465, smtpSecurity: 'ssl' },
} as const

export const EmailAccountInput = z.object({
  address: z.string().max(256),
  username: z.string().max(256),
  /** null: lascia quella salvata. */
  password: z.string().max(256).nullable(),
  smtpHost: z.string().max(256),
  smtpPort: z.number().int().min(1).max(65535),
  smtpSecurity: Security,
})
export type EmailAccountInput = z.infer<typeof EmailAccountInput>

export const EmailAccountView = EmailAccountInput.omit({ password: true }).extend({
  hasPassword: z.boolean(),
  /** Email di prova inviata con successo: le email ai clienti si possono spedire. */
  verifiedAt: z.string().nullable(),
  lastError: z.string().nullable(),
  lastErrorAt: z.string().nullable(),
})
export type EmailAccountView = z.infer<typeof EmailAccountView>
export const EmailSettings = z.object({
  account: EmailAccountView.nullable(),
  /** Mittente mostrato ai clienti: il nome dell'azienda. */
  fromName: z.string(),
  /** Indirizzo per le risposte: l'email dell'azienda (o la PEC). */
  replyTo: z.string().nullable(),
})
export type EmailSettings = z.infer<typeof EmailSettings>

export const EMAIL_STATUSES = ['queued', 'sent', 'failed'] as const
export type EmailStatus = (typeof EMAIL_STATUSES)[number]
export const EMAIL_STATUS_LABELS: Record<EmailStatus, string> = {
  queued: 'In invio',
  sent: 'Inviata',
  failed: 'Non riuscita',
}
/** Tentativi per ogni email (SPECS §20). */
export const EMAIL_MAX_ATTEMPTS = 3

export const DocumentEmailView = z.object({
  id: z.number().int(),
  recipient: z.string(),
  cc: z.string(),
  subject: z.string(),
  status: z.enum(EMAIL_STATUSES),
  attempts: z.number().int(),
  error: z.string().nullable(),
  nextAttemptAt: z.string().nullable(),
  createdAt: z.string(),
  sentAt: z.string().nullable(),
})
export type DocumentEmailView = z.infer<typeof DocumentEmailView>

export const DocumentEmailState = z.object({
  /** Perché ora non si può inviare; null se si può. */
  blocker: z.string().nullable(),
  /** L'account non è pronto: il riquadro rimanda a Dati azienda. */
  accountReady: z.boolean(),
  defaultRecipient: z.string(),
  subject: z.string(),
  /** Copia di cortesia: l'originale arriva dallo SdI. */
  courtesyCopy: z.boolean(),
  history: z.array(DocumentEmailView),
})
export type DocumentEmailState = z.infer<typeof DocumentEmailState>

/** Più indirizzi separati da virgola o punto e virgola. */
export const EmailSendInput = z.object({
  id: z.number().int(),
  recipient: z.string().max(1000),
  cc: z.string().max(1000),
  message: z.string().max(5000),
})

// --- Conservazione a norma (SPECS §22) ---

export const LegalStorage = z.object({
  method: z.enum(['ade', 'other']).nullable(),
  confirmedAt: z.string().nullable(),
})
export type LegalStorage = z.infer<typeof LegalStorage>

// --- Backup e trasferimento ---

export const BACKUP_STATES = ['ok', 'not_configured', 'disabled', 'old', 'error'] as const
export type BackupState = (typeof BACKUP_STATES)[number]
/** Oltre questo intervallo l'ultimo backup è vecchio e "Cose da fare" lo segnala. */
export const BACKUP_OLD_DAYS = 3

export const BackupFile = z.object({
  fileName: z.string(),
  path: z.string(),
  createdAt: z.string(),
  size: z.number().int(),
  kind: z.enum(['auto', 'manual']),
})
export type BackupFile = z.infer<typeof BackupFile>

export const BackupSettings = z.object({
  enabled: z.boolean(),
  folder: z.string().nullable(),
  keepDaily: z.number().int(),
  keepMonthly: z.number().int(),
  /** L'utente ha riscritto la chiave di recupero: sa dov'è. */
  recoveryKeyConfirmed: z.boolean(),
  lastBackupAt: z.string().nullable(),
  lastBackupFile: z.string().nullable(),
  lastBackupSize: z.number().int().nullable(),
  lastError: z.string().nullable(),
  lastErrorAt: z.string().nullable(),
  nextBackupAt: z.string().nullable(),
  state: z.enum(BACKUP_STATES),
  /** File di backup nella cartella, dal più recente. */
  files: z.array(BackupFile),
})
export type BackupSettings = z.infer<typeof BackupSettings>

export const BackupSettingsInput = z.object({
  enabled: z.boolean(),
  folder: z.string().max(4096).nullable(),
  keepDaily: z.number().int().min(1).max(365),
  keepMonthly: z.number().int().min(0).max(120),
})

/** Contenuto di un file di backup, letto prima del ripristino. */
export const BackupInspection = z.object({
  createdAt: z.string(),
  appVersion: z.string(),
  schemaVersion: z.number().int(),
  kind: z.enum(['auto', 'manual', 'transfer']),
  companyName: z.string().nullable(),
  documents: z.number().int(),
  contacts: z.number().int(),
  files: z.number().int(),
})
export type BackupInspection = z.infer<typeof BackupInspection>
/** Il file non si apre con la chiave di recupero di questo computer: serve quella giusta o la password. */
export const BackupInspectResult = z.discriminatedUnion('status', [
  z.object({ status: z.literal('ok'), backup: BackupInspection }),
  z.object({ status: z.literal('needs_secret'), wrongSecret: z.boolean() }),
])
export type BackupInspectResult = z.infer<typeof BackupInspectResult>

/** Password dell'archivio per il trasferimento: scelta dall'utente. */
export const TRANSFER_PASSWORD_MIN = 10

// --- Pacchetto per il commercialista ---

export const AccountantPackageInput = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  path: z.string().max(4096),
  includePdf: z.boolean(),
})
export const AccountantJobStatus = z.object({
  id: z.string(),
  done: z.boolean(),
  processed: z.number().int(),
  total: z.number().int(),
  error: z.string().nullable(),
  path: z.string(),
  counts: z.object({
    issued: z.number().int(),
    received: z.number().int(),
    pdf: z.number().int(),
    receipts: z.number().int(),
  }),
})
export type AccountantJobStatus = z.infer<typeof AccountantJobStatus>

// --- Registro attività (SPECS §23) ---

export const ACTIVITY_CATEGORIES = {
  documents: 'Documenti',
  transmissions: 'Invii',
  settings: 'Impostazioni',
  data: 'Dati e backup',
} as const
export type ActivityCategory = keyof typeof ACTIVITY_CATEGORIES

export const ACTIVITY_ACTIONS = {
  'document.issue': { label: 'Documento emesso', category: 'documents' },
  'document.delete': { label: 'Documento eliminato', category: 'documents' },
  'document.correct': { label: 'Fattura scartata corretta', category: 'documents' },
  'document.exchange_rate': { label: 'Cambio modificato', category: 'documents' },
  'document.self_invoice_needed': { label: 'Autofattura: necessità cambiata', category: 'documents' },
  'payment.add': { label: 'Incasso registrato', category: 'documents' },
  'payment.delete': { label: 'Incasso eliminato', category: 'documents' },
  'payment.pos_reconcile': { label: 'Pagamento POS da sistemare', category: 'documents' },
  'payment.pos_resolve': { label: 'Pagamento POS chiuso a mano', category: 'documents' },
  'sdi.transmit': { label: 'Inviata allo SdI dalla PEC', category: 'transmissions' },
  'sdi.prepare': { label: 'Preparata per il portale', category: 'transmissions' },
  'sdi.cancel': { label: 'Invio allo SdI annullato', category: 'transmissions' },
  'sdi.outcome': { label: 'Esito SdI registrato a mano', category: 'transmissions' },
  'sdi.receipt': { label: 'Ricevuta SdI caricata', category: 'transmissions' },
  'ts.send': { label: 'Operazione verso il Sistema TS', category: 'transmissions' },
  'ts.update_data': { label: 'Dati TS modificati', category: 'transmissions' },
  'email.send': { label: 'Email del documento', category: 'transmissions' },
  'numbering.set': { label: 'Numerazione modificata', category: 'settings' },
  'settings.company': { label: 'Dati azienda modificati', category: 'settings' },
  'settings.logo': { label: 'Logo modificato', category: 'settings' },
  'settings.number_format': { label: 'Formato del numero cambiato', category: 'settings' },
  'settings.sdi_channel': { label: 'Canale di invio SdI cambiato', category: 'settings' },
  'settings.pec': { label: 'Account PEC salvato', category: 'settings' },
  'settings.pec_verify': { label: 'Verifica della PEC', category: 'settings' },
  'settings.ts_credentials': { label: 'Credenziali del Sistema TS salvate', category: 'settings' },
  'settings.ts_connection': { label: 'Collegamento al Sistema TS cambiato', category: 'settings' },
  'settings.ts_certificate': { label: 'Certificato SanitelCF cambiato', category: 'settings' },
  'settings.email': { label: 'Account email salvato', category: 'settings' },
  'settings.email_test': { label: 'Email di prova', category: 'settings' },
  'settings.email_sample': { label: 'Email di esempio', category: 'settings' },
  'settings.pos': { label: 'Collegamento POS cambiato', category: 'settings' },
  'settings.pos_reader': { label: 'Lettore POS cambiato', category: 'settings' },
  'settings.legal_storage': { label: 'Conservazione a norma', category: 'settings' },
  'settings.backup': { label: 'Impostazioni di backup salvate', category: 'data' },
  'backup.run': { label: 'Backup', category: 'data' },
  'backup.recovery_key': { label: 'Chiave di recupero mostrata', category: 'data' },
  'backup.export': { label: 'Archivio esportato per un altro computer', category: 'data' },
  'backup.restore': { label: 'Ripristino da backup', category: 'data' },
  'accountant.export': { label: 'Pacchetto per il commercialista', category: 'data' },
  'imports.invoices': { label: 'Importazione di fatture', category: 'data' },
  'imports.contacts': { label: 'Importazione di anagrafiche', category: 'data' },
  'lookups.update': { label: 'Dati pubblici aggiornati a mano', category: 'data' },
} as const satisfies Record<string, { label: string; category: ActivityCategory }>
export type ActivityAction = keyof typeof ACTIVITY_ACTIONS

export const ActivityListQuery = z.object({
  search: z.string().max(100).default(''),
  category: z.enum(['all', 'documents', 'transmissions', 'settings', 'data']).default('all'),
  page: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(1).max(100).default(50),
})
export type ActivityListQuery = z.input<typeof ActivityListQuery>
export const ActivityEntry = z.object({
  id: z.number().int(),
  at: z.string(),
  action: z.string(),
  subject: z.string(),
  details: z.string(),
  /** Pagina del documento collegato, se esiste ancora. */
  link: z.string().nullable(),
})
export type ActivityEntry = z.infer<typeof ActivityEntry>
export const ActivityListResult = z.object({ items: z.array(ActivityEntry), total: z.number().int() })
export type ActivityListResult = z.infer<typeof ActivityListResult>

// --- Pagina Sistema: lavori pianificati e coda (SPECS §23, §24) ---

export const SCHEDULED_JOBS = {
  'pec-poll': { label: 'Lettura della PEC', frequency: 'ogni 10 minuti' },
  'lookups-indicepa': { label: 'Aggiornamento di IndicePA', frequency: 'ogni giorno alle 5:30' },
  'lookups-istat': { label: 'Aggiornamento dei comuni ISTAT', frequency: 'ogni mese, il giorno 2' },
  'ts-certificate': { label: 'Scadenza del certificato SanitelCF', frequency: 'ogni giorno' },
  backup: { label: 'Backup automatico', frequency: 'ogni giorno' },
} as const
export type ScheduledJob = keyof typeof SCHEDULED_JOBS

export const ScheduledRun = z.object({
  name: z.enum(Object.keys(SCHEDULED_JOBS) as [ScheduledJob, ...ScheduledJob[]]),
  /** false: il lavoro è spento (per esempio PEC non configurata o canale manuale). */
  active: z.boolean(),
  lastRunAt: z.string().nullable(),
  lastOkAt: z.string().nullable(),
  lastError: z.string().nullable(),
  nextRunAt: z.string().nullable(),
})
export type ScheduledRun = z.infer<typeof ScheduledRun>

export const QueueItem = z.object({
  queue: z.enum(['sdi', 'ts', 'email']),
  id: z.number().int(),
  status: z.enum(['queued', 'failed']),
  title: z.string(),
  error: z.string().nullable(),
  at: z.string(),
  link: z.string().nullable(),
  /** Si può ritentare o eliminare da qui (email); gli altri si gestiscono dal documento. */
  actions: z.boolean(),
})
export type QueueItem = z.infer<typeof QueueItem>

export const SystemStatus = z.object({
  scheduled: z.array(ScheduledRun),
  queue: z.array(QueueItem),
  counts: z.object({ documents: z.number().int(), contacts: z.number().int() }),
})
export type SystemStatus = z.infer<typeof SystemStatus>
