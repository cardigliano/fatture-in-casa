// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { readFile, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import {
  ActivityListQuery,
  BACKUP_OLD_DAYS,
  ContactListQuery,
  DocumentListQuery,
  ProductListQuery,
  resolveFeatures,
  type TodoItem,
  procedures,
  type Input,
  type Method,
  type Output,
} from '@fic/shared'
import { AccountantJobs } from './accountant'
import { listActivity, logActivity } from './activity'
import { auditHooks } from './audit'
import { applyPendingRestore, BackupService } from './backup/backup'
import {
  getCompany,
  getLegalStorage,
  getLogo,
  getNumberFormat,
  getPdfCredit,
  saveCompany,
  setLegalStorage,
  setLogo,
  setNumberFormat,
  setPdfCredit,
} from './company'
import { EmailService, type RenderPdf } from './email/service'
import { FakeMailTransport, NodeMailTransport, type MailTransport } from './email/transport'
import { systemStatus, tailLog } from './system-status'
import { createContact, deleteContact, getContact, listContacts, updateContact } from './contacts'
import {
  documentOriginal,
  documentPdfHtml,
  documentXml,
  draftSchemaIssues,
  xmlPreview,
} from './document-files'
import { analyzeContactsFile, importContactsFile } from './imports/contacts'
import { ImportJobs } from './imports/jobs'
import { setImportedExchangeRate } from './exchange-edit'
import { addBulkPayments, addPayment, deletePayment } from './payments'
import { Ecr17Driver, type Ecr17Timings } from './pos/ecr17'
import { FakePosProvider } from './pos/fake'
import type { PosAffiliate, PosProvider } from './pos/provider'
import { PosService } from './pos/service'
import { SumUpProvider } from './pos/sumup'
import { createProduct, deleteProduct, getProduct, listProducts, updateProduct } from './products'
import { statistics } from './statistics'
import { dueSelfInvoices, selfInvoiceVatDue, setSelfInvoiceNeeded } from './self-invoices'
import { FakePecTransport } from './sdi/fake'
import { getPecRow, PecService, type Notify } from './sdi/pec'
import {
  cancelSubmission,
  createSubmission,
  listSubmissions,
  recordManualOutcome,
  recordReceipt,
  requireSubmission,
  transmitBlocker,
} from './sdi/submissions'
import { NodePecTransport, type PecTransport } from './sdi/transport'
import { company as companyTable } from './db/schema'
import { checkXmlFile } from './einvoice/check-file'
import { openDatabase, schemaVersion, type AppDatabase } from './db/connection'
import {
  createDocument,
  correctDocument,
  deleteDocument,
  deleteDocuments,
  deriveDocument,
  getDocument,
  issueDocument,
  listDocumentIds,
  listDocuments,
  listSequences,
  nextNumber,
  setNextNumber,
  updateDocument,
} from './documents'
import { BancaDItaliaRates, type ExchangeRateProvider } from './exchange-rates'
import { BadRequestError } from './errors'
import { FakeViesClient } from './lookups/fakes'
import { datasetRows, paEntityByTaxCode, searchMunicipalities, searchPaOffices } from './lookups/store'
import { HttpLookupSources, LookupService, type LookupSources } from './lookups/updater'
import { CachedVies, HttpViesClient, isViesCountry, RateLimitError, type ViesClient } from './lookups/vies'
import { LOOKUP_DATASETS, type LookupStatus } from '@fic/shared'
import { todoOverview } from './todo'
import { HttpTsClient, type TsClient } from './ts/client'
import { FakeTsClient } from './ts/fake'
import { TsService } from './ts/service'

export interface CoreOptions {
  dbPath: string
  dbKey?: string | undefined
  dataDir: string
  appVersion: string
  /** Sostituibile nei test; predefinito: Banca d'Italia. */
  exchangeRates?: ExchangeRateProvider
  busyTimeoutMs?: number
  /** Copie iniziali dei dati pubblici (comuni, IndicePA); null: nessuna. */
  lookupsSeedDir?: string | null
  /** Fonti per gli aggiornamenti dei dati pubblici; null: nessun download. Predefinito: null. */
  lookupSources?: LookupSources | null
  /** Client VIES; predefinito: il servizio della Commissione europea. */
  vies?: ViesClient
  /** Servizi esterni finti (sviluppo, test end-to-end): VIES senza rete, nessun download. */
  fakeServices?: boolean
  /** Trasporto PEC; predefinito: SMTP e IMAP veri (finto con fakeServices). */
  pecTransport?: PecTransport
  /** Notifiche di sistema (esiti SdI, fatture ricevute), mostrate dal processo principale. */
  notify?: Notify
  /** Client del Sistema TS; predefinito: il servizio vero (finto con fakeServices). */
  tsClient?: TsClient
  /** Attese prima dei nuovi tentativi verso il Sistema TS (predefinite: 1 e 5 minuti). */
  tsRetryDelaysMs?: number[]
  /** Fornitore del POS; predefinito: SumUp (finto con fakeServices). */
  posProvider?: PosProvider
  /** Affiliate Key di SumUp inclusa nell'app; senza, la inserisce l'utente. */
  posAffiliate?: PosAffiliate | null
  /** Pausa fra due letture dell'esito di un pagamento POS (predefinita: 2 secondi). */
  posPollMs?: number
  /** Tempi del POS sulla rete locale, per i test. */
  posTerminalTimings?: Partial<Ecr17Timings>
  /** Orologio dei pagamenti POS, per i test. */
  posClock?: () => Date
  /** Stampa una pagina HTML in PDF (processo principale): allegati delle email e pacchetto del commercialista. */
  renderPdf?: RenderPdf
  /** Trasporto delle email ai clienti; predefinito: SMTP vero (finto con fakeServices). */
  mailTransport?: MailTransport
  /** Attese prima del secondo e terzo tentativo di un'email (predefinite: 1 e 5 minuti). */
  emailRetryDelaysMs?: number[]
  /** Pausa fra due email (predefinita: 3 secondi, 20 al minuto). */
  emailSpacingMs?: number
  /** File di log dell'app, mostrato nella pagina Sistema; predefinito: <dati>/logs/main.log. */
  logPath?: string
}

/** Opzioni che arrivano dal processo principale (solo dati serializzabili). */
export interface CoreInit {
  dbPath: string
  dbKey?: string
  dataDir: string
  appVersion: string
  lookupsSeedDir?: string | null
  /** false: niente download dei dati pubblici. */
  lookupDownloads?: boolean
  fakeServices?: boolean
}

export function coreOptionsFromInit(init: CoreInit): CoreOptions {
  return {
    ...init,
    lookupSources: init.fakeServices || init.lookupDownloads === false ? null : new HttpLookupSources(),
  }
}

type Handlers = { [M in Method]: (input: Input<M>) => Output<M> | Promise<Output<M>> }

export interface Core {
  call(method: string, params: unknown): Promise<unknown>
  /** Lavori in background dopo l'avvio: copia iniziale dei dati pubblici e aggiornamenti pianificati. */
  startBackground(log?: (message: string) => void): void
  close(): void
}

export function createCore(options: CoreOptions): Core {
  // Ripristino preparato prima del riavvio: i dati del backup prendono il posto di quelli attuali.
  const restoredFrom = applyPendingRestore(options.dataDir, options.dbPath)
  const database: AppDatabase = openDatabase({
    path: options.dbPath,
    key: options.dbKey,
    busyTimeoutMs: options.busyTimeoutMs,
  })
  const rates = options.exchangeRates ?? new BancaDItaliaRates()
  let logLookups: (m: string) => void = () => {}
  const lookups = new LookupService(database, {
    seedDir: options.lookupsSeedDir ?? null,
    sources: options.lookupSources ?? null,
    log: (m) => logLookups(m),
  })
  const imports = new ImportJobs({ database, dataDir: options.dataDir, rates })
  const pec = new PecService(
    { database, dataDir: options.dataDir, rates },
    options.pecTransport ?? (options.fakeServices ? new FakePecTransport() : new NodePecTransport()),
    (title, body) => options.notify?.(title, body),
  )
  const ts = new TsService(
    database,
    options.tsClient ?? (options.fakeServices ? new FakeTsClient() : new HttpTsClient()),
    {
      retryDelaysMs: options.tsRetryDelaysMs,
      notify: (title, body) => options.notify?.(title, body),
      log: (level, message) => logLookups(`[${level}] ${message}`),
    },
  )
  const backup = new BackupService({
    database,
    dbKey: options.dbKey,
    dataDir: options.dataDir,
    appVersion: options.appVersion,
    log: (m) => logLookups(m),
  })
  const email = new EmailService(
    database,
    options.mailTransport ?? (options.fakeServices ? new FakeMailTransport() : new NodeMailTransport()),
    {
      renderPdf: options.renderPdf,
      retryDelaysMs: options.emailRetryDelaysMs,
      spacingMs: options.emailSpacingMs,
      notify: (title, body) => options.notify?.(title, body),
      log: (m) => logLookups(m),
    },
  )
  const pos = new PosService(
    database,
    options.posProvider ?? (options.fakeServices ? new FakePosProvider() : new SumUpProvider()),
    new Ecr17Driver(options.posTerminalTimings),
    {
      pollMs: options.posPollMs,
      clock: options.posClock,
      affiliate: options.posAffiliate,
      notify: (title, body) => options.notify?.(title, body),
      log: (m) => logLookups(m),
    },
  )
  const accountant = new AccountantJobs({ database, dataDir: options.dataDir, renderPdf: options.renderPdf })
  if (restoredFrom)
    logActivity(database, {
      action: 'backup.restore',
      details: `Ripristino completato. I dati sostituiti sono in ${restoredFrom}`,
    })

  /** Voce di "Cose da fare" sul backup: mai configurato, spento, vecchio o non riuscito. */
  const backupTodo = (): TodoItem[] => {
    if (!getCompany(database)) return []
    const b = backup.settings()
    const base = {
      kind: 'backup' as const,
      documentId: null,
      amount: null,
      dueDate: null,
      link: '/impostazioni/backup',
    }
    if (b.state === 'ok') return []
    if (b.state === 'not_configured')
      return [
        {
          ...base,
          title: 'Imposta il backup automatico',
          detail:
            'Scegli una cartella su un disco esterno o sincronizzata nel cloud: se il computer si guasta, i dati restano al sicuro.',
        },
      ]
    if (b.state === 'disabled')
      return [
        {
          ...base,
          title: 'Il backup automatico è spento',
          detail: 'Riaccendilo per avere ogni giorno una copia dei dati.',
        },
      ]
    if (b.state === 'error')
      return [
        { ...base, title: 'Backup non riuscito', detail: b.lastError ?? 'Controlla la cartella dei backup.' },
      ]
    return [
      {
        ...base,
        title: 'Backup vecchio',
        detail: b.lastBackupAt
          ? `L'ultimo backup ha più di ${BACKUP_OLD_DAYS} giorni: controlla che la cartella sia raggiungibile.`
          : 'Non è ancora stato fatto nessun backup.',
      },
    ]
  }
  const audit = auditHooks(database, {
    company: () => getCompany(database),
    pec: () => {
      const r = getPecRow(database)
      return r ? { ...r, password: undefined } : null
    },
    ts: () => ts.settings(),
    email: () => email.settings().account,
    pos: () => {
      const { merchantCode, appId, kind, terminal } = pos.settings()
      return kind && (terminal ?? { merchantCode, appId })
    },
    backup: () => {
      const { files: _f, ...rest } = backup.settings()
      return {
        enabled: rest.enabled,
        folder: rest.folder,
        keepDaily: rest.keepDaily,
        keepMonthly: rest.keepMonthly,
      }
    },
  })

  const channel = () =>
    (database.db.select({ c: companyTable.sdiChannel }).from(companyTable).get()?.c ?? 'pec') as
      'pec' | 'manual'
  const sdiSettings = () => {
    const row = getPecRow(database)
    return {
      channel: channel(),
      pec: row
        ? {
            address: row.address,
            username: row.username,
            smtpHost: row.smtpHost,
            smtpPort: row.smtpPort,
            smtpSecurity: row.smtpSecurity,
            imapHost: row.imapHost,
            imapPort: row.imapPort,
            imapSecurity: row.imapSecurity,
            imapFolder: row.imapFolder,
            hasPassword: row.password !== '',
            verifiedAt: row.verifiedAt,
            sdiAddress: row.sdiAddress,
            lastPollAt: row.lastPollAt,
            lastError: row.lastError,
            lastErrorAt: row.lastErrorAt,
          }
        : null,
    }
  }
  const sdiDocument = (id: number) => {
    const doc = getDocument(database, id)
    const contact = doc.contact as { type?: string } | null
    return {
      channel: channel(),
      pecReady: Boolean(getPecRow(database)?.verifiedAt),
      publicAdministration: contact?.type === 'public_administration',
      blocker: transmitBlocker(database, id),
      correctable: doc.status === 'issued' && doc.source === 'manual' && doc.sdiStatus === 'discarded',
      submissions: listSubmissions(database, id),
    }
  }
  const wrapBadRequest = async <T>(fn: () => Promise<T> | T): Promise<T> => {
    try {
      return await fn()
    } catch (err) {
      if (err instanceof Error && !(err instanceof BadRequestError) && err.constructor === Error)
        throw new BadRequestError(err.message)
      throw err
    }
  }
  const vies = new CachedVies(
    options.vies ?? (options.fakeServices ? new FakeViesClient() : new HttpViesClient()),
  )
  const lookupStatus = (): LookupStatus => ({
    downloads: Boolean(options.lookupSources),
    datasets: LOOKUP_DATASETS.map((name) => {
      const r = datasetRows(database, name)
      return {
        name,
        origin: (r?.origin as 'bundled' | 'download' | undefined) ?? null,
        sourceDate: r?.sourceDate || null,
        rows: r?.rows ?? 0,
        lastError: r?.lastError ?? null,
        lastAttempt: r?.lastAttempt ?? null,
      }
    }),
  })

  const handlers: Handlers = {
    'system.info': () => ({
      appVersion: options.appVersion,
      schemaVersion: schemaVersion(database.sqlite),
      dataDir: options.dataDir,
      dbEncrypted: database.encrypted,
    }),
    'company.profile': () => {
      const c = getCompany(database)
      return c
        ? {
            name: c.name || `${c.firstName} ${c.lastName}`,
            activityType: c.activityType,
            taxRegime: c.taxRegime,
          }
        : null
    },
    'company.get': () => getCompany(database),
    'company.save': (input) => saveCompany(database, input),
    'company.logo': () => getLogo(database),
    'company.setLogo': ({ dataUrl }) => setLogo(database, dataUrl),
    'company.pdfCredit': () => getPdfCredit(database),
    'company.setPdfCredit': ({ enabled }) => setPdfCredit(database, enabled),
    'company.numberFormat': () => getNumberFormat(database),
    'company.setNumberFormat': ({ format }) => setNumberFormat(database, format),
    'contacts.list': (input) =>
      listContacts(database, ContactListQuery.parse(input) as Required<typeof input>),
    'contacts.get': ({ id }) => getContact(database, id),
    'contacts.create': (input) => createContact(database, input),
    'contacts.update': ({ id, data }) => updateContact(database, id, data),
    'contacts.delete': ({ id }) => deleteContact(database, id),
    'products.list': (input) =>
      listProducts(database, ProductListQuery.parse(input) as Required<typeof input>),
    'products.get': ({ id }) => getProduct(database, id),
    'products.create': (input) => createProduct(database, input),
    'products.update': ({ id, data }) => updateProduct(database, id, data),
    'products.delete': ({ id }) => deleteProduct(database, id),
    'documents.list': (input) =>
      listDocuments(database, DocumentListQuery.parse(input) as Required<typeof input>),
    'documents.get': async ({ id }) => {
      const detail = getDocument(database, id)
      const xmlIssues = await draftSchemaIssues(database, id, detail.issues)
      return xmlIssues.length ? { ...detail, issues: [...detail.issues, ...xmlIssues] } : detail
    },
    'documents.create': (input) => createDocument(database, input),
    'documents.update': ({ id, data }) => updateDocument(database, id, data),
    'documents.delete': ({ id }) => deleteDocument(database, id, options.dataDir),
    'documents.deleteBulk': ({ ids }) => deleteDocuments(database, ids, options.dataDir),
    'documents.issue': ({ id }) => issueDocument(database, id),
    'documents.derive': ({ id, kind, documentType }) =>
      deriveDocument(database, id, kind, undefined, documentType ?? null),
    'selfInvoices.due': () => dueSelfInvoices(database),
    'selfInvoices.vatDue': () => selfInvoiceVatDue(database),
    'documents.setSelfInvoiceNeeded': ({ id, needed }) => {
      setSelfInvoiceNeeded(database, id, needed)
      return null
    },
    'documents.nextNumber': ({ id }) => nextNumber(database, id),
    'documents.xml': ({ id }) => documentXml(database, id),
    'documents.xmlPreview': ({ id }) => xmlPreview(database, id),
    'documents.pdf': ({ id }) => documentPdfHtml(database, id),
    'documents.original': ({ id }) => documentOriginal(database, options.dataDir, id),
    'imports.invoicesStart': ({ paths }) => ({ jobId: imports.start(paths) }),
    'imports.invoicesStatus': ({ jobId }) => imports.status(jobId),
    'imports.invoicesCancel': ({ jobId }) => imports.cancel(jobId),
    'imports.contactsAnalyze': async ({ path }) => {
      try {
        return await analyzeContactsFile(path)
      } catch (err) {
        throw new BadRequestError(err instanceof Error ? err.message : String(err))
      }
    },
    'imports.contactsRun': async ({ path, ...opts }) => {
      try {
        return await importContactsFile(database, path, opts)
      } catch (err) {
        throw new BadRequestError(err instanceof Error ? err.message : String(err))
      }
    },
    'einvoice.checkFile': ({ base64 }) => checkXmlFile(Buffer.from(base64, 'base64')),
    'sdi.settings': () => sdiSettings(),
    'sdi.setChannel': ({ channel: c }) => {
      database.db.update(companyTable).set({ sdiChannel: c }).run()
      return sdiSettings()
    },
    'sdi.savePec': (input) => {
      pec.save(input)
      return sdiSettings()
    },
    'sdi.verifyPec': async () => {
      await pec.verify()
      return sdiSettings()
    },
    'sdi.poll': async () => {
      const events = await pec.poll()
      return { events: events.length, error: getPecRow(database)?.lastError ?? null }
    },
    'sdi.document': ({ id }) => sdiDocument(id),
    'sdi.transmit': async ({ id }) => {
      await pec.transmit(id)
      return sdiDocument(id)
    },
    'sdi.prepare': async ({ id }) => {
      await createSubmission(database, id, 'manual')
      return sdiDocument(id)
    },
    'sdi.cancel': ({ submissionId }) => {
      const s = requireSubmission(database, submissionId)
      cancelSubmission(database, submissionId)
      return sdiDocument(s.documentId)
    },
    'sdi.recordOutcome': ({ submissionId, ...outcome }) => {
      const s = recordManualOutcome(database, submissionId, outcome)
      return sdiDocument(s.documentId)
    },
    'sdi.uploadReceipt': ({ submissionId, path }) =>
      wrapBadRequest(async () => {
        const s = requireSubmission(database, submissionId)
        const info = await stat(path)
        if (!info.isFile() || info.size > 5 * 1024 * 1024)
          throw new BadRequestError('Il file non è una ricevuta.')
        const bytes = new Uint8Array(await readFile(path))
        recordReceipt(database, bytes, basename(path), submissionId)
        return sdiDocument(s.documentId)
      }),
    'sdi.submissionXml': ({ submissionId }) => {
      const s = requireSubmission(database, submissionId)
      return { fileName: s.fileName, xml: s.xml }
    },
    'documents.correct': ({ id, data }) => correctDocument(database, id, data),
    'statistics.get': ({ year }) => statistics(database, year),
    'payments.add': ({ id, data }) => addPayment(database, id, data),
    'payments.delete': ({ paymentId }) => deletePayment(database, paymentId),
    'payments.addBulk': (input) => addBulkPayments(database, input),
    'pos.settings': () => pos.settings(),
    'pos.saveCredentials': (input) => pos.saveCredentials(input),
    'pos.saveTerminal': (input) => pos.saveTerminal(input),
    'pos.pair': ({ code, name }) => pos.pair(code, name),
    'pos.refreshReader': () => pos.refreshReader(),
    'pos.unpair': () => pos.unpair(),
    'pos.remove': () => pos.remove(),
    'pos.document': ({ id }) => pos.documentState(id),
    'pos.start': ({ id, amount }) => pos.start(id, amount),
    'pos.attempt': ({ attemptId }) => pos.attempt(attemptId),
    'pos.cancel': ({ attemptId }) => pos.cancel(attemptId),
    'pos.resolve': ({ attemptId, paid }) => pos.resolve(attemptId, paid),
    'documents.listIds': (input) =>
      listDocumentIds(database, DocumentListQuery.parse(input) as Required<typeof input>),
    'documents.setExchangeRate': async ({ id, manual }) => {
      await setImportedExchangeRate(database, rates, id, manual)
      return getDocument(database, id)
    },
    'sequences.list': () => listSequences(database),
    'sequences.setNext': ({ kind, year, next }) => setNextNumber(database, kind, year, next),
    'exchangeRates.get': async ({ currency, date }) => {
      try {
        return await rates.rate(currency, date)
      } catch {
        // Servizio non raggiungibile: la bozza si salva lo stesso, senza cambio (SPECS §9).
        return null
      }
    },
    'todo.overview': ({ year }) => todoOverview(database, year, backupTodo()),
    'ts.settings': () => ts.settings(),
    'ts.saveCredentials': (input) => ts.saveCredentials(input),
    'ts.saveConnection': (input) => ts.saveConnection(input),
    'ts.setCertificate': ({ path }) =>
      wrapBadRequest(async () => {
        if (path === null) return ts.setCertificate(null)
        const info = await stat(path)
        if (!info.isFile() || info.size > 64 * 1024)
          throw new BadRequestError('Il file non è un certificato.')
        return ts.setCertificate(await readFile(path))
      }),
    'ts.document': ({ id }) => ts.documentState(id),
    'ts.send': ({ id, operation }) => ts.send(id, operation),
    'ts.updateData': ({ id, health }) => ts.updateData(id, health),
    'lookups.municipalities': ({ term }) => searchMunicipalities(database, term),
    'lookups.paOffices': ({ term }) => searchPaOffices(database, term),
    'lookups.vies': async ({ country, vatNumber }) => {
      if (!isViesCountry(country)) return { status: 'invalid_input' as const }
      let result
      try {
        result = await vies.check(country, vatNumber)
      } catch (err) {
        if (err instanceof RateLimitError) throw new BadRequestError(err.message)
        throw err
      }
      // Una partita IVA (o codice fiscale numerico) di un ente pubblico: si propone il tipo PA.
      const paEntity = country === 'IT' ? paEntityByTaxCode(database, vatNumber) : null
      if (result.status === 'valid' || result.status === 'not_found') return { ...result, paEntity }
      return result
    },
    'lookups.status': () => lookupStatus(),
    'lookups.update': async ({ name }) => {
      try {
        await lookups.update(name)
      } catch (err) {
        throw new BadRequestError(err instanceof Error ? err.message : String(err))
      }
      return lookupStatus()
    },
    'email.settings': () => email.settings(),
    'email.save': (input) => email.save(input),
    'email.test': () => email.test(),
    'email.sample': () => email.sample(),
    'email.document': ({ id }) => email.documentState(id),
    'email.send': (input) => {
      email.queue(input)
      return email.documentState(input.id)
    },
    'email.retry': ({ emailId }) => {
      email.retry(emailId)
      return null
    },
    'email.delete': ({ emailId }) => {
      email.delete(emailId)
      return null
    },
    'legalStorage.get': () => getLegalStorage(database),
    'legalStorage.set': ({ method: m }) => setLegalStorage(database, m),
    'backup.settings': () => backup.settings(),
    'backup.save': (input) => backup.save(input),
    'backup.run': () => backup.run('manual'),
    'backup.recoveryKey': () => ({ key: backup.recoveryKey() }),
    'backup.confirmRecoveryKey': ({ key }) => backup.confirmRecoveryKey(key),
    'backup.export': ({ path, password }) => backup.exportArchive(path, password),
    'backup.inspect': ({ path, secret }) => backup.inspect(path, secret),
    'backup.restore': ({ path, secret }) => {
      backup.prepareRestore(path, secret)
      return { restartRequired: true as const }
    },
    'accountant.start': (input) => ({ jobId: accountant.start(input) }),
    'accountant.status': ({ jobId }) => accountant.status(jobId),
    'activity.list': (input) =>
      listActivity(database, ActivityListQuery.parse(input) as Required<typeof input>),
    'system.status': () => {
      const company = getCompany(database)
      const pecRow = getPecRow(database)
      return systemStatus(database, {
        pec: {
          active: channel() === 'pec' && Boolean(pecRow?.verifiedAt),
          lastPollAt: pecRow?.lastPollAt ?? null,
          lastError: pecRow?.lastError ?? null,
          lastErrorAt: pecRow?.lastErrorAt ?? null,
        },
        lookupsActive: Boolean(options.lookupSources),
        tsActive: company
          ? resolveFeatures({
              activityType: company.activityType,
              taxRegime: company.taxRegime,
              overrides: company.featureOverrides,
            }).healthInvoices
          : false,
        backup: backup.settings(),
      })
    },
    'system.log': () => {
      const path = options.logPath ?? join(options.dataDir, 'logs', 'main.log')
      return { lines: tailLog(path), path }
    },
  }

  return {
    async call(method, params) {
      if (!Object.hasOwn(procedures, method)) throw new BadRequestError(`Procedura sconosciuta: ${method}`)
      const m = method as Method
      const parsed = procedures[m].input.safeParse(params)
      if (!parsed.success) throw new BadRequestError(`Dati non validi per ${m}: ${parsed.error.message}`)
      const handler = handlers[m] as (input: unknown) => unknown
      const hooks = audit[m]
      const input = parsed.data as Record<string, unknown>
      const before = hooks?.before?.(input)
      const result = await handler(parsed.data)
      if (hooks) {
        try {
          const entry = hooks.entry(input, result, before)
          if (entry) logActivity(database, entry)
        } catch (err) {
          // Il registro non deve mai far fallire un'operazione già riuscita.
          logLookups(`Registro attività: voce per ${m} non scritta (${String(err)})`)
        }
      }
      return result
    },
    startBackground(log) {
      if (log) logLookups = log
      // Dopo il primo messaggio "pronto": la copia iniziale si carica senza ritardare l'apertura della finestra.
      setTimeout(() => {
        lookups.loadSeed()
        lookups.start()
        pec.start()
        ts.start()
        email.start()
        pos.startBackground()
        backup.start()
      }, 0)
    },
    close() {
      lookups.stop()
      pec.stop()
      ts.stop()
      email.stop()
      pos.stop()
      backup.stop()
      database.sqlite.close()
    },
  }
}
