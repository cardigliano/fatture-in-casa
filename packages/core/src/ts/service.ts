// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import {
  displayNumber,
  HealthData,
  isValidItalianVat,
  isValidTsDocumentNumber,
  KINDS,
  TS_ACCEPTED,
  TS_ENDPOINTS,
  TS_OPERATION_LABELS,
  TS_STATUS_LABELS,
  tsExpenseItems,
  tsExpenseTypesFor,
  type DocumentKind,
  type TsCertificateInfo,
  type TsDocumentState,
  type TsEnvironment,
  type TsOperation,
  type TsSettings,
  type TsStatus,
  type TsSubmissionView,
  type VatSummaryRow,
} from '@fic/shared'
import { and, asc, eq } from 'drizzle-orm'
import { getCompany } from '../company'
import { localDate } from '../dates'
import type { AppDatabase } from '../db/connection'
import { documents, tsAccount, tsSubmissions } from '../db/schema'
import { healthColumns, healthOf, loadDocument, type LoadedDocument } from '../documents'
import { BadRequestError, now, ValidationError } from '../errors'
import { recordRun } from '../scheduled'
import { activeCertificate, certificateInfo, encryptField, validateReplacement } from './certificates'
import type { TsClient, TsOutcome } from './client'
import type { TsDocumentId, TsExpense, TsRequest } from './request'

/**
 * Sistema Tessera Sanitaria (SPECS §18). I dati si controllano subito (credenziali, codice fiscale, certificato:
 * se manca qualcosa non si mette nulla in coda), poi un lavoro in coda chiama il servizio. Errori di rete o del
 * servizio si ritentano dopo 1 e 5 minuti; ogni tentativo resta nello storico.
 */

type SubmissionRow = typeof tsSubmissions.$inferSelect
type AccountRow = typeof tsAccount.$inferSelect

export interface TsServiceOptions {
  /** Attese prima del secondo e del terzo tentativo. */
  retryDelaysMs?: number[]
  now?: () => Date
  log?: (level: 'info' | 'warn' | 'error', message: string) => void
  notify?: (title: string, body: string) => void
}

const DAY_MS = 86_400_000
/** Dispositivo per serie di numerazione: 1 fatture, 2 note di credito. */
const TS_DEVICES: Record<string, number> = { invoice: 1, credit_note: 2 }

export class TsService {
  private running: Promise<void> | null = null
  private runAgain = false
  private retryTimer: NodeJS.Timeout | null = null
  private certTimer: NodeJS.Timeout | null = null
  private readonly retryDelays: number[]
  private readonly clock: () => Date

  constructor(
    private readonly database: AppDatabase,
    private readonly client: TsClient,
    private readonly options: TsServiceOptions = {},
  ) {
    this.retryDelays = options.retryDelaysMs ?? [60_000, 5 * 60_000]
    this.clock = options.now ?? (() => new Date())
  }

  // --- Impostazioni ---

  private account(): AccountRow {
    return (
      this.database.db.select().from(tsAccount).where(eq(tsAccount.id, 1)).get() ?? {
        id: 1,
        username: '',
        password: '',
        pincode: '',
        environment: 'production',
        endpoint: null,
        certificate: null,
        updatedAt: now(),
      }
    )
  }

  private saveAccount(values: Partial<Omit<AccountRow, 'id'>>): void {
    const row = { ...this.account(), ...values, id: 1, updatedAt: now() }
    this.database.db
      .insert(tsAccount)
      .values(row)
      .onConflictDoUpdate({ target: tsAccount.id, set: row })
      .run()
  }

  certificate(): TsCertificateInfo {
    const { cert, source } = activeCertificate(this.account().certificate)
    return certificateInfo(cert, source, this.clock())
  }

  settings(): TsSettings {
    const a = this.account()
    return {
      username: a.username,
      hasPassword: a.password !== '',
      hasPincode: a.pincode !== '',
      environment: a.environment,
      endpoint: a.endpoint,
      defaultEndpoint: TS_ENDPOINTS[a.environment],
      certificate: this.certificate(),
    }
  }

  saveCredentials(input: { username: string; password: string | null; pincode: string | null }): TsSettings {
    const username = input.username.trim().toUpperCase()
    const issues = []
    if (!/^[A-Z0-9]{1,16}$/.test(username))
      issues.push({ path: 'username', message: 'Nome utente: il codice di 16 caratteri del Sistema TS.' })
    const current = this.account()
    const password = input.password ?? current.password
    const pincode = (input.pincode ?? current.pincode).trim()
    if (!password) issues.push({ path: 'password', message: 'Inserisci la password del Sistema TS.' })
    if (!/^\d{4,20}$/.test(pincode))
      issues.push({ path: 'pincode', message: 'Il pincode è fatto di sole cifre (di solito 10).' })
    if (issues.length) throw new ValidationError(issues)
    this.saveAccount({ username, password, pincode })
    return this.settings()
  }

  saveConnection(input: { environment: TsEnvironment; endpoint: string | null }): TsSettings {
    const endpoint = input.endpoint?.trim() || null
    if (endpoint) {
      let ok: boolean
      try {
        ok = new URL(endpoint).protocol === 'https:'
      } catch {
        ok = false
      }
      if (!ok)
        throw new ValidationError([{ path: 'endpoint', message: "L'indirizzo deve iniziare con https://." }])
    }
    this.saveAccount({ environment: input.environment, endpoint })
    return this.settings()
  }

  /** Certificato sostitutivo; null torna a quello incluso nell'app. */
  setCertificate(bytes: Buffer | null): TsSettings {
    if (bytes === null) this.saveAccount({ certificate: null })
    else {
      let pem: string
      try {
        pem = validateReplacement(bytes, this.clock())
      } catch (err) {
        throw new BadRequestError(err instanceof Error ? err.message : String(err))
      }
      this.saveAccount({ certificate: pem })
    }
    this.checkCertificate()
    return this.settings()
  }

  /** Controllo giornaliero: avviso nei 60 giorni prima della scadenza, errore dopo. */
  checkCertificate(): TsCertificateInfo {
    const info = this.certificate()
    const day = info.validTo.slice(0, 10).split('-').reverse().join('/')
    recordRun(this.database, 'ts-certificate', {
      // In scadenza non è un errore: l'avviso è nella sezione Sistema TS e in Cose da fare.
      error: info.state === 'expired' ? `Certificato scaduto il ${day}: invii bloccati.` : null,
      nextRunAt: new Date(this.clock().getTime() + DAY_MS).toISOString(),
    })
    if (info.state === 'expired')
      this.options.log?.(
        'error',
        `Sistema TS: il certificato SanitelCF è scaduto il ${day}. Gli invii sono bloccati finché non lo sostituisci da Sistema.`,
      )
    else if (info.state === 'expiring')
      this.options.log?.(
        'warn',
        `Sistema TS: il certificato SanitelCF scade il ${day} (fra ${info.daysLeft} giorni). Scarica quello nuovo dal portale del Sistema TS e caricalo da Sistema.`,
      )
    return info
  }

  // --- Stato di un documento ---

  private submissions(documentId: number): SubmissionRow[] {
    return this.database.db
      .select()
      .from(tsSubmissions)
      .where(eq(tsSubmissions.documentId, documentId))
      .orderBy(asc(tsSubmissions.id))
      .all()
  }

  /** Ultima operazione accolta che conta: inserimento, variazione o rimborso (dati presenti) o cancellazione. */
  private lastAccepted(documentId: number): SubmissionRow | null {
    return (
      this.submissions(documentId)
        .filter((s) => TS_ACCEPTED.includes(s.status))
        .at(-1) ?? null
    )
  }

  private isTransmitted(documentId: number): boolean {
    const last = this.lastAccepted(documentId)
    return Boolean(last && last.operation !== 'cancel')
  }

  private operationsFor(doc: LoadedDocument, transmitted: boolean, pending: boolean): TsOperation[] {
    const r = doc.row
    if (!r.healthExpense || r.status !== 'issued' || pending) return []
    if (r.kind === 'invoice') return transmitted ? ['update', 'cancel'] : ['insert']
    if (r.kind === 'credit_note') return transmitted ? ['cancel'] : ['refund']
    return []
  }

  /** Perché l'operazione non si può fare adesso; null se si può. */
  private blocker(doc: LoadedDocument, operation: TsOperation | null): string | null {
    const r = doc.row
    if (!r.healthExpense) return 'Non è una fattura sanitaria.'
    if (r.status !== 'issued') return 'Prima emetti il documento.'
    const a = this.account()
    if (!a.username || !a.password || !a.pincode)
      return 'Inserisci nome utente, password e pincode del Sistema TS in Dati azienda.'
    if (this.certificate().state === 'expired')
      return 'Il certificato SanitelCF è scaduto: carica quello nuovo da Sistema.'
    if (!isValidItalianVat(doc.company.vatNumber))
      return "Nei dati dell'azienda serve una partita IVA valida."
    const number = displayNumber(r.kind as DocumentKind, r.number, r.year, r.numberFormat) ?? ''
    if (!isValidTsDocumentNumber(number)) return `Il numero ${number} non è accettato dal Sistema TS.`
    if (operation === 'cancel' || operation === null) return null
    const health = healthOf(r)
    if (!health?.paymentDate) return 'Manca la data del pagamento: indicala con "Modifica dati TS".'
    if (!health.opposition && !doc.contact?.taxCode) return 'Manca il codice fiscale del paziente.'
    const items = tsExpenseItems(JSON.parse(r.vatSummary) as VatSummaryRow[], health.expenseType)
    if (!items.length) return 'Nessuna voce di spesa da trasmettere (le righe N1 restano fuori).'
    if (operation === 'refund') {
      if (!r.relatedDocumentId) return 'La nota di credito non è collegata a una fattura.'
      const original = loadDocument(this.database, r.relatedDocumentId)
      if (!original.row.healthExpense) return 'La fattura stornata non è una fattura sanitaria.'
      if (!this.isTransmitted(original.row.id))
        return 'Prima trasmetti al Sistema TS la fattura che questa nota di credito rimborsa.'
    }
    return null
  }

  documentState(documentId: number): TsDocumentState {
    const doc = loadDocument(this.database, documentId)
    const subs = this.submissions(documentId)
    const pending = subs.some((s) => s.status === 'queued')
    const last = this.lastAccepted(documentId)
    const transmitted = Boolean(last && last.operation !== 'cancel')
    const operations = this.operationsFor(doc, transmitted, pending)
    const primary = operations[0] ?? null
    return {
      health: healthOf(doc.row),
      transmitted,
      pending,
      operations,
      blocker: pending ? null : this.blocker(doc, primary),
      needsUpdate: Boolean(
        transmitted &&
        last &&
        last.operation !== 'refund' &&
        doc.row.tsDataUpdatedAt &&
        last.completedAt &&
        doc.row.tsDataUpdatedAt > last.completedAt,
      ),
      environment: this.account().environment,
      submissions: subs.map(toView).reverse(),
    }
  }

  /** "Modifica dati TS": tipo di spesa, pagamento, opposizione; anche dopo l'emissione. */
  updateData(documentId: number, input: HealthData): TsDocumentState {
    const parsed = HealthData.safeParse(input)
    if (!parsed.success) throw ValidationError.from(parsed.error)
    const health = parsed.data
    const doc = loadDocument(this.database, documentId)
    if (!doc.row.healthExpense) throw new BadRequestError('Non è una fattura sanitaria.')
    if (this.submissions(documentId).some((s) => s.status === 'queued'))
      throw new BadRequestError('Un invio al Sistema TS è in corso: riprova fra poco.')
    const activity = getCompany(this.database)?.activityType
    if (!activity || !tsExpenseTypesFor(activity).includes(health.expenseType))
      throw new ValidationError([
        { path: 'expenseType', message: 'Tipo di spesa non ammesso per la tua attività.' },
      ])
    if (health.paymentDate && health.paymentDate > localDate(this.clock()))
      throw new ValidationError([
        { path: 'paymentDate', message: 'La data del pagamento non può essere nel futuro.' },
      ])
    const current = healthOf(doc.row)
    const changed = JSON.stringify(current) !== JSON.stringify(health)
    if (changed)
      this.database.db
        .update(documents)
        .set({ ...healthColumns(health), tsDataUpdatedAt: now() })
        .where(eq(documents.id, documentId))
        .run()
    return this.documentState(documentId)
  }

  // --- Invio ---

  /** Mette in coda l'operazione (dopo i controlli) e la esegue subito. */
  async send(documentId: number, operation: TsOperation): Promise<TsDocumentState> {
    const queued = this.database.sqlite
      .transaction(() => {
        const doc = loadDocument(this.database, documentId)
        const subs = this.submissions(documentId)
        if (subs.some((s) => s.status === 'queued'))
          throw new BadRequestError('Un invio al Sistema TS è già in corso per questo documento.')
        const transmitted = this.isTransmitted(documentId)
        const allowed = this.operationsFor(doc, transmitted, false)
        if (!allowed.includes(operation))
          throw new BadRequestError(
            `${TS_OPERATION_LABELS[operation]}: operazione non possibile nello stato attuale del documento.`,
          )
        const blocker = this.blocker(doc, operation)
        if (blocker) throw new BadRequestError(blocker)
        // Il codice fiscale si cifra adesso: un certificato o un dato illeggibile si scopre prima della coda.
        this.buildRequest(documentId, operation)
        return this.database.db
          .insert(tsSubmissions)
          .values({
            documentId,
            operation,
            status: 'queued',
            environment: this.account().environment,
            attempt: 1,
            messages: '[]',
            createdAt: now(),
          })
          .returning()
          .get()
      })
      .immediate()
    this.mirror(documentId)
    await this.run()
    return this.documentState(queued.documentId)
  }

  /** Richiesta per il servizio, con i campi riservati cifrati. */
  private buildRequest(documentId: number, operation: TsOperation): TsRequest {
    const doc = loadDocument(this.database, documentId)
    const r = doc.row
    const a = this.account()
    const { cert } = activeCertificate(a.certificate)
    const company = getCompany(this.database)
    const idOf = (d: LoadedDocument): TsDocumentId => ({
      vatNumber: d.company.vatNumber,
      date: d.row.date,
      device: TS_DEVICES[d.row.kind] ?? 1,
      number: displayNumber(d.row.kind as DocumentKind, d.row.number, d.row.year, d.row.numberFormat) ?? '',
    })
    // Titolare: il codice fiscale della persona fisica, altrimenti il nome utente del Sistema TS.
    const owner = company && company.firstName && company.taxCode.length === 16 ? company.taxCode : a.username
    const base = {
      operation,
      pincode: encryptField(cert, a.pincode),
      ownerTaxCode: encryptField(cert, owner),
    }
    if (operation === 'cancel') return { ...base, target: idOf(doc) }
    const health = healthOf(r)
    if (!health?.paymentDate) throw new BadRequestError('Manca la data del pagamento.')
    const expense: TsExpense = {
      id: idOf(doc),
      paymentDate: health.paymentDate,
      paidInAdvance: health.paymentDate < r.date,
      citizenTaxCode:
        health.opposition || !doc.contact?.taxCode ? null : encryptField(cert, doc.contact.taxCode),
      items: tsExpenseItems(JSON.parse(r.vatSummary) as VatSummaryRow[], health.expenseType),
      traceable: health.traceable,
      opposition: health.opposition,
    }
    if (operation === 'refund') {
      if (!r.relatedDocumentId) throw new BadRequestError('La nota di credito non è collegata a una fattura.')
      return { ...base, expense, target: idOf(loadDocument(this.database, r.relatedDocumentId)) }
    }
    return { ...base, expense }
  }

  private mirror(documentId: number): void {
    const last = this.submissions(documentId).at(-1)
    const status =
      last && last.operation === 'cancel' && TS_ACCEPTED.includes(last.status) ? 'cancelled' : last?.status
    this.database.db
      .update(documents)
      .set({ tsStatus: status ?? null })
      .where(eq(documents.id, documentId))
      .run()
  }

  /** Esegue le operazioni in coda già dovute, una alla volta. Mai due giri insieme. */
  run(): Promise<void> {
    this.runAgain = true
    if (this.running) return this.running
    this.running = (async () => {
      while (this.runAgain) {
        this.runAgain = false
        const due = this.database.db
          .select()
          .from(tsSubmissions)
          .where(eq(tsSubmissions.status, 'queued'))
          .orderBy(asc(tsSubmissions.id))
          .all()
          .filter((s) => !s.nextAttemptAt || new Date(s.nextAttemptAt) <= this.clock())
        for (const s of due) await this.process(s)
      }
      this.scheduleRetry()
    })().finally(() => (this.running = null))
    return this.running
  }

  private async process(s: SubmissionRow): Promise<void> {
    const a = this.account()
    let outcome: TsOutcome
    try {
      const doc = loadDocument(this.database, s.documentId)
      const blocker = this.blocker(doc, s.operation)
      if (blocker) outcome = { status: 'failed', protocol: null, messages: [], error: blocker }
      else
        outcome = await this.client.send(
          {
            endpoint: a.endpoint ?? TS_ENDPOINTS[s.environment],
            environment: s.environment,
            username: a.username,
            password: a.password,
          },
          this.buildRequest(s.documentId, s.operation),
        )
    } catch (err) {
      // Il client non lancia; qui arrivano solo i problemi nel preparare la richiesta.
      outcome = {
        status: 'failed',
        protocol: null,
        messages: [],
        error: err instanceof Error ? err.message : String(err),
      }
    }
    const delay = this.retryDelays[s.attempt - 1]
    const retry = outcome.status === 'failed' && delay !== undefined && !this.isBlocked(s)
    const completedAt = now()
    this.database.sqlite
      .transaction(() => {
        this.database.db
          .update(tsSubmissions)
          .set({
            status: outcome.status,
            protocol: outcome.protocol,
            messages: JSON.stringify(outcome.messages),
            error: retry
              ? `${outcome.error ?? 'Non riuscito.'} Nuovo tentativo fra ${Math.round(delay / 60_000) || 1} ${delay >= 120_000 ? 'minuti' : 'minuto'}.`
              : outcome.error,
            completedAt,
            nextAttemptAt: null,
          })
          .where(and(eq(tsSubmissions.id, s.id), eq(tsSubmissions.status, 'queued')))
          .run()
        if (retry)
          this.database.db
            .insert(tsSubmissions)
            .values({
              documentId: s.documentId,
              operation: s.operation,
              status: 'queued',
              environment: s.environment,
              attempt: s.attempt + 1,
              messages: '[]',
              nextAttemptAt: new Date(this.clock().getTime() + delay).toISOString(),
              createdAt: completedAt,
            })
            .run()
      })
      .immediate()
    this.mirror(s.documentId)
    if (!retry && (outcome.status === 'rejected' || outcome.status === 'failed'))
      this.notifyOutcome(s, outcome)
  }

  /** Errori che un nuovo tentativo non risolve: dati o credenziali mancanti. */
  private isBlocked(s: SubmissionRow): boolean {
    try {
      return this.blocker(loadDocument(this.database, s.documentId), s.operation) !== null
    } catch {
      return true
    }
  }

  private notifyOutcome(s: SubmissionRow, outcome: TsOutcome): void {
    const d = this.database.db.select().from(documents).where(eq(documents.id, s.documentId)).get()
    if (!d) return
    const label = `${KINDS[d.kind as DocumentKind].label} ${displayNumber(d.kind as DocumentKind, d.number, d.year, d.numberFormat)}`
    const reason =
      outcome.messages.find((m) => m.type === 'E')?.description ??
      outcome.error ??
      'Apri il documento per i dettagli.'
    this.options.notify?.(
      `${label}: ${TS_OPERATION_LABELS[s.operation].toLowerCase()} ${TS_STATUS_LABELS[outcome.status].toLowerCase()} dal Sistema TS`,
      reason,
    )
  }

  private scheduleRetry(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer)
    this.retryTimer = null
    const next = this.database.db
      .select({ at: tsSubmissions.nextAttemptAt })
      .from(tsSubmissions)
      .where(eq(tsSubmissions.status, 'queued'))
      .all()
      .map((r) => (r.at ? new Date(r.at).getTime() : 0))
      .sort((x, y) => x - y)[0]
    if (next === undefined) return
    const wait = Math.max(0, next - this.clock().getTime())
    this.retryTimer = setTimeout(() => void this.run(), wait)
    this.retryTimer.unref?.()
  }

  start(): void {
    void this.run()
    this.checkCertificate()
    if (!this.certTimer) {
      this.certTimer = setInterval(() => this.checkCertificate(), DAY_MS)
      this.certTimer.unref?.()
    }
  }

  stop(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer)
    if (this.certTimer) clearInterval(this.certTimer)
    this.retryTimer = null
    this.certTimer = null
  }
}

function toView(s: SubmissionRow): TsSubmissionView {
  return {
    id: s.id,
    operation: s.operation,
    status: s.status as TsStatus,
    environment: s.environment,
    attempt: s.attempt,
    protocol: s.protocol,
    messages: JSON.parse(s.messages) as TsSubmissionView['messages'],
    error: s.error,
    nextAttemptAt: s.nextAttemptAt,
    createdAt: s.createdAt,
    completedAt: s.completedAt,
  }
}
