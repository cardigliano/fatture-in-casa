// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { randomUUID } from 'node:crypto'
import {
  dec,
  displayNumber,
  formatEuro,
  isPosOpen,
  POS_OPEN_STATUSES,
  POS_UNCERTAIN_AFTER_MS,
  type DocumentKind,
  type PosAttempt,
  type PosCredentialsInput,
  type PosDocumentState,
  type PosSettings,
  type PosTerminalInput,
} from '@fic/shared'
import { and, asc, eq, inArray } from 'drizzle-orm'
import { documentSubject, logActivity } from '../activity'
import { italianDate, localDate } from '../dates'
import type { AppDatabase } from '../db/connection'
import { documents, posAccount, posAttempts } from '../db/schema'
import { BadRequestError, NotFoundError, now, ValidationError } from '../errors'
import { insertPayment, paymentInfo } from '../payments'
import type { Ecr17Driver } from './ecr17'
import {
  PosError,
  type PosAffiliate,
  type PosCredentials,
  type PosDriver,
  type PosOutcome,
  type PosProvider,
} from './provider'

/**
 * Pagamenti con il POS (SPECS §19). Il tentativo si salva prima di chiamare il fornitore, con un identificativo
 * nostro: se la risposta si perde o l'app si chiude, l'esito si ritrova con quello e il pagamento non si ripete
 * mai da solo. Un solo tentativo aperto per volta (lo garantisce anche un indice del database).
 */

type AccountRow = typeof posAccount.$inferSelect
type AttemptRow = typeof posAttempts.$inferSelect

export interface PosServiceOptions {
  /** Pausa fra due letture dell'esito (predefinita: 2 secondi; dopo 3 minuti almeno 30). */
  pollMs?: number | undefined
  clock?: (() => Date) | undefined
  /** Affiliate Key inclusa nell'app; senza, la inserisce l'utente. */
  affiliate?: PosAffiliate | null | undefined
  notify?: (title: string, body: string) => void
  log?: (message: string) => void
}

const SLOW_AFTER_MS = 3 * 60_000
const SLOW_POLL_MS = 30_000

const euros = (cents: number) => (cents / 100).toFixed(2)
/** Rete locale, o questo computer per il POS finto: il Protocollo 17 viaggia in chiaro e senza password. */
const LOCAL_ADDRESS = /^(10\.\d+|172\.(1[6-9]|2\d|3[01])|192\.168|169\.254|127\.\d+)\.\d+\.\d+$/
const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err))

export class PosService {
  private timer: NodeJS.Timeout | null = null
  private stopped = false
  /** Tentativo di cui si aspetta ancora la risposta all'avvio. */
  private startingId: number | null = null
  private readonly pollMs: number
  private readonly clock: () => Date

  constructor(
    private readonly database: AppDatabase,
    private readonly provider: PosProvider,
    private readonly terminal: Ecr17Driver,
    private readonly options: PosServiceOptions = {},
  ) {
    this.pollMs = options.pollMs ?? 2000
    this.clock = options.clock ?? (() => new Date())
  }

  // --- Impostazioni ---

  private account(): AccountRow | undefined {
    return this.database.db.select().from(posAccount).where(eq(posAccount.id, 1)).get()
  }

  /** Riga salvata, con la Affiliate Key dell'app al posto di quella dell'utente se c'è. */
  private withAffiliate(a: AccountRow): AccountRow {
    const own = this.options.affiliate
    return own ? { ...a, appId: own.appId, affiliateKey: own.key } : a
  }

  private requireAccount(): AccountRow {
    const a = this.account()
    if (a?.kind !== 'sumup') throw new BadRequestError('Prima inserisci le credenziali SumUp.')
    return this.withAffiliate(a)
  }

  /** Il POS configurato, qualunque sia il tipo. */
  private driver(a: AccountRow): PosDriver<void> {
    const bind = <C>(d: PosDriver<C>, c: C): PosDriver<void> => ({
      ...(d.prepare ? { prepare: () => d.prepare!(c) } : {}),
      start: (_c, p) => d.start(c, p),
      outcome: (_c, p) => d.outcome(c, p),
      ...(d.cancel ? { cancel: (_c, id) => d.cancel!(c, id) } : {}),
    })
    if (a.kind === 'sumup') return bind(this.provider, this.withAffiliate(a))
    return bind(this.terminal, {
      host: a.host!,
      port: a.port!,
      terminalId: a.terminalId!,
      lrc: a.lrc!,
    })
  }

  private setReader(r: { id: string; name: string; model: string; status: string; virtual: boolean } | null) {
    this.database.db
      .update(posAccount)
      .set({
        readerId: r?.id ?? null,
        readerName: r?.name ?? null,
        readerModel: r?.model ?? null,
        readerStatus: (r?.status as AccountRow['readerStatus']) ?? null,
        readerVirtual: r?.virtual ?? false,
        updatedAt: now(),
      })
      .run()
  }

  settings(): PosSettings {
    const a = this.account()
    return {
      kind: a?.kind ?? null,
      terminal:
        a?.kind === 'ecr17'
          ? {
              host: a.host ?? '',
              port: String(a.port ?? ''),
              terminalId: Number(a.terminalId) ? a.terminalId! : '',
            }
          : null,
      merchantCode: a?.merchantCode ?? '',
      appId: a?.appId ?? '',
      hasApiKey: Boolean(a?.apiKey),
      hasAffiliateKey: Boolean(a?.affiliateKey),
      builtInAffiliate: Boolean(this.options.affiliate),
      verifiedAt: a?.verifiedAt ?? null,
      reader: a?.readerId
        ? {
            id: a.readerId,
            name: a.readerName ?? '',
            model: a.readerModel ?? '',
            status: a.readerStatus ?? 'unknown',
            virtual: a.readerVirtual,
          }
        : null,
    }
  }

  /** Chiamata al fornitore da una procedura: gli errori previsti arrivano all'utente così come sono. */
  private async ask<T>(request: Promise<T>): Promise<T> {
    try {
      return await request
    } catch (err) {
      if (err instanceof PosError) throw new BadRequestError(err.message)
      throw err
    }
  }

  private refuseWhileOpen(): void {
    if (this.openAttempt())
      throw new BadRequestError("C'è un pagamento POS in corso: aspetta l'esito prima di continuare.")
  }

  /** "Collega l'account SumUp": si salva solo ciò che SumUp accetta. */
  async saveCredentials(input: PosCredentialsInput): Promise<PosSettings> {
    const current = this.account()
    if (current?.kind === 'ecr17') throw new BadRequestError('Prima scollega il POS attuale.')
    const c: PosCredentials = {
      merchantCode: input.merchantCode.trim().toUpperCase(),
      appId: input.appId.trim(),
      apiKey: (input.apiKey ?? current?.apiKey ?? '').trim(),
      affiliateKey: (input.affiliateKey ?? current?.affiliateKey ?? '').trim(),
    }
    const issues = []
    const secret = /^[\x21-\x7e]+$/
    if (!/^[A-Z0-9]+$/.test(c.merchantCode))
      issues.push({ path: 'merchantCode', message: 'Inserisci il codice esercente (lettere e cifre).' })
    const builtIn = Boolean(this.options.affiliate)
    // Lo sceglie l'utente su SumUp: può contenere spazi e accenti.
    if (!builtIn && !c.appId)
      issues.push({ path: 'appId', message: "Inserisci l'identificativo associato alla Affiliate Key." })
    if (!secret.test(c.apiKey)) issues.push({ path: 'apiKey', message: 'Inserisci la chiave API segreta.' })
    else if (c.apiKey.startsWith('sup_pk_'))
      issues.push({
        path: 'apiKey',
        message: 'Questa è la chiave pubblica: serve quella segreta (sup_sk_…).',
      })
    if (!builtIn && !secret.test(c.affiliateKey))
      issues.push({ path: 'affiliateKey', message: 'Inserisci la Affiliate Key.' })
    if (issues.length) throw new ValidationError(issues)

    const otherMerchant = current !== undefined && current.merchantCode !== c.merchantCode
    // I tentativi aperti si leggono con l'account da cui sono partiti.
    if (otherMerchant) this.refuseWhileOpen()
    await this.ask(this.provider.verify(c))
    if (otherMerchant) this.refuseWhileOpen()
    const values = { ...c, verifiedAt: now(), updatedAt: now() }
    this.database.db
      .insert(posAccount)
      .values({ id: 1, ...values })
      .onConflictDoUpdate({ target: posAccount.id, set: values })
      .run()
    if (otherMerchant) this.setReader(null)
    this.schedule(0)
    return this.settings()
  }

  /** "Collega il POS" sulla rete locale: si salva solo se risponde con il Protocollo 17. */
  async saveTerminal(input: PosTerminalInput): Promise<PosSettings> {
    if (this.account()?.kind === 'sumup') throw new BadRequestError("Prima togli l'account SumUp.")
    const host = input.host.trim()
    const port = Number(input.port.trim())
    const id = input.terminalId.trim()
    const issues = []
    if (!LOCAL_ADDRESS.test(host) || host.split('.').some((n) => Number(n) > 255))
      issues.push({
        path: 'host',
        message: "Inserisci l'indirizzo IP del POS nella rete locale, per esempio 192.168.1.50.",
      })
    if (!/^\d+$/.test(input.port.trim()) || port < 1 || port > 65535)
      issues.push({ path: 'port', message: 'Inserisci la porta impostata sul POS (da 1 a 65535).' })
    if (id && !/^\d{1,8}$/.test(id))
      issues.push({ path: 'terminalId', message: 'Il codice terminale ha al massimo 8 cifre.' })
    if (issues.length) throw new ValidationError(issues)
    this.refuseWhileOpen()
    const terminalId = id.padStart(8, '0')
    const lrc = await this.ask(this.terminal.verify({ host, port, terminalId }))
    this.refuseWhileOpen()
    if (this.account()?.kind === 'sumup') throw new BadRequestError("Prima togli l'account SumUp.")
    const values = {
      kind: 'ecr17' as const,
      host,
      port,
      terminalId,
      lrc,
      apiKey: '',
      merchantCode: '',
      affiliateKey: '',
      appId: '',
      readerId: `${host}:${port}`,
      readerName: 'POS',
      readerModel: 'ecr17',
      readerStatus: 'paired' as const,
      readerVirtual: host.startsWith('127.'),
      verifiedAt: now(),
      updatedAt: now(),
    }
    this.database.db
      .insert(posAccount)
      .values({ id: 1, ...values })
      .onConflictDoUpdate({ target: posAccount.id, set: values })
      .run()
    return this.settings()
  }

  async pair(code: string, name: string): Promise<PosSettings> {
    const account = this.requireAccount()
    this.refuseWhileOpen()
    if (account.readerId) throw new BadRequestError('Prima scollega il lettore attuale.')
    const clean = code.replace(/[\s-]/g, '').toUpperCase()
    if (!/^[A-Z0-9]{8,9}$/.test(clean))
      throw new ValidationError([
        { path: 'code', message: 'Il codice mostrato dal lettore ha 8 o 9 lettere e cifre.' },
      ])
    this.setReader(await this.ask(this.provider.pair(account, clean, name.trim() || 'Fatture in Casa')))
    return this.settings()
  }

  async refreshReader(): Promise<PosSettings> {
    const account = this.requireAccount()
    if (account.readerId) {
      const reader = await this.ask(this.provider.reader(account, account.readerId))
      // Scollegato o cambiato durante la richiesta: la risposta è superata.
      if (this.account()?.readerId === account.readerId) this.setReader(reader)
    }
    return this.settings()
  }

  async unpair(): Promise<PosSettings> {
    const account = this.requireAccount()
    this.refuseWhileOpen()
    if (account.readerId) await this.ask(this.provider.unpair(account, account.readerId))
    this.setReader(null)
    return this.settings()
  }

  /** Toglie da questo computer le credenziali o il POS della rete locale. */
  remove(): PosSettings {
    this.refuseWhileOpen()
    const a = this.account()
    if (a?.kind === 'sumup' && a.readerId) throw new BadRequestError('Prima scollega il lettore.')
    this.database.db.delete(posAccount).run()
    return this.settings()
  }

  // --- Tentativi ---

  private openAttempt(): AttemptRow | undefined {
    return this.database.db
      .select()
      .from(posAttempts)
      .where(inArray(posAttempts.status, [...POS_OPEN_STATUSES]))
      .get()
  }

  private requireAttempt(id: number): AttemptRow {
    const a = this.database.db.select().from(posAttempts).where(eq(posAttempts.id, id)).get()
    if (!a) throw new NotFoundError('Pagamento POS non trovato.')
    return a
  }

  private age = (a: AttemptRow) => this.clock().getTime() - Date.parse(a.createdAt)

  private view(a: AttemptRow): PosAttempt {
    return {
      id: a.id,
      documentId: a.documentId,
      status: a.status,
      amount: euros(a.amount),
      createdAt: a.createdAt,
      transactionCode: a.transactionCode,
      reason: a.reason,
      error: a.error,
      cancelRequested: a.cancelRequested,
      resolvable:
        a.status === 'to_reconcile' ||
        (isPosOpen(a.status) && (a.found !== null || this.age(a) >= POS_UNCERTAIN_AFTER_MS)),
      kind: a.kind,
      found: a.found && {
        paid: a.found.paid,
        reason: a.found.reason,
        code: a.found.transactionCode,
        paidAt: a.found.paidAt,
        amount: a.found.amount === null ? null : euros(a.found.amount),
      },
    }
  }

  attempt(id: number): PosAttempt {
    return this.view(this.requireAttempt(id))
  }

  documentState(documentId: number): PosDocumentState {
    const { reader } = this.settings()
    const open = this.openAttempt()
    return {
      ready: reader?.status === 'paired',
      virtual: reader?.virtual ?? false,
      attempts: this.database.db
        .select()
        .from(posAttempts)
        .where(
          and(
            eq(posAttempts.documentId, documentId),
            inArray(posAttempts.status, [...POS_OPEN_STATUSES, 'to_reconcile']),
          ),
        )
        .orderBy(asc(posAttempts.id))
        .all()
        .map((a) => this.view(a)),
      busyWith:
        open && open.documentId !== documentId ? documentSubject(this.database, open.documentId) : null,
    }
  }

  /** Avvia il pagamento sul lettore. Se la risposta si perde il tentativo resta aperto e si cerca l'esito. */
  async start(documentId: number, amount: string): Promise<PosAttempt> {
    const saved = this.account()
    if (!saved?.readerId || saved.readerStatus !== 'paired')
      throw new BadRequestError('Nessun lettore POS pronto: abbinalo nei Dati azienda.')
    const account = saved.kind === 'sumup' ? this.withAffiliate(saved) : saved
    const readerId = saved.readerId
    // Account collegato con una versione dell'app che aveva la sua chiave, aperto con una che non l'ha.
    if (account.kind === 'sumup' && (!account.appId || !account.affiliateKey))
      throw new BadRequestError('Manca la Affiliate Key di SumUp: inseriscila nei Dati azienda.')
    const { db } = this.database
    const doc = db.select().from(documents).where(eq(documents.id, documentId)).get()
    const info = paymentInfo(this.database, documentId)
    if (!doc || !info) throw new BadRequestError('Con il POS si incassano solo le fatture emesse.')
    if (doc.currency !== 'EUR') throw new BadRequestError('Con il POS si incassano solo fatture in euro.')
    const cents = dec(amount).times(100).toNumber()
    if (cents <= 0)
      throw new ValidationError([{ path: 'amount', message: "L'importo deve essere maggiore di zero." }])
    if (cents > dec(info.residual).times(100).toNumber())
      throw new ValidationError([
        {
          path: 'amount',
          message: `L'importo supera il residuo da incassare (${formatEuro(info.residual)}).`,
        },
      ])
    this.refuseWhileOpen()
    const driver = this.driver(account)
    const baseline = driver.prepare ? await this.ask(driver.prepare()) : null
    if (this.stopped) throw new BadRequestError("L'app si sta chiudendo.")
    // Nel frattempo può essere partito un altro pagamento, o cambiato il POS.
    this.refuseWhileOpen()
    if (this.account()?.readerId !== readerId) throw new BadRequestError('Il POS è cambiato: riprova.')

    const reference = randomUUID()
    const createdAt = this.clock().toISOString()
    const { id } = db
      .insert(posAttempts)
      .values({
        documentId,
        reference,
        readerId,
        kind: account.kind,
        baseline,
        amount: cents,
        status: 'starting',
        createdAt,
        updatedAt: createdAt,
      })
      .returning({ id: posAttempts.id })
      .get()
    this.startingId = id
    // A SumUp vanno solo importo e numero della fattura, mai il cliente o la prestazione.
    const number = displayNumber(doc.kind as DocumentKind, doc.number, doc.year, doc.numberFormat)
    try {
      const { checkoutId } = await driver.start(undefined, {
        readerId,
        reference,
        baseline,
        amount: cents,
        description: `Fattura ${number ?? doc.externalNumber ?? ''}`.trim(),
      })
      // App in chiusura: al riavvio l'esito si ritrova con il nostro identificativo.
      if (!this.stopped) this.update(id, { status: 'pending', checkoutId })
    } catch (err) {
      if (this.stopped) throw err
      if (err instanceof PosError && err.kind === 'rejected')
        this.update(id, { status: 'failed', reason: err.message, finishedAt: now() })
      else this.update(id, { error: messageOf(err) })
    } finally {
      this.startingId = null
    }
    if (this.stopped) throw new BadRequestError("L'app si sta chiudendo.")
    this.schedule(this.pollMs)
    return this.attempt(id)
  }

  /** Modifica un tentativo solo se è ancora aperto; false se nel frattempo si è chiuso. */
  private update(id: number, values: Partial<AttemptRow>): boolean {
    return (
      this.database.db
        .update(posAttempts)
        .set({ ...values, updatedAt: now() })
        .where(and(eq(posAttempts.id, id), inArray(posAttempts.status, [...POS_OPEN_STATUSES])))
        .run().changes > 0
    )
  }

  /** Chiede l'annullamento; l'esito resta quello che dirà il fornitore. */
  async cancel(id: number): Promise<PosAttempt> {
    const a = this.requireAttempt(id)
    if (!isPosOpen(a.status)) return this.view(a)
    if (this.startingId === id)
      throw new BadRequestError('Il pagamento si sta avviando: riprova fra un istante.')
    const account = this.account()
    const driver = account && this.driver(account)
    if (!driver?.cancel) throw new BadRequestError('Annulla il pagamento sul POS.')
    await this.ask(driver.cancel(undefined, a.readerId))
    if (!this.stopped) {
      this.update(id, { status: 'cancelling', cancelRequested: true })
      this.schedule(0)
    }
    return this.attempt(id)
  }

  /**
   * L'utente ha controllato di persona: chiude un tentativo da sistemare o rimasto senza esito. paid: ha visto
   * il pagamento sul POS, quindi l'incasso si registra (solo rete locale: su SumUp l'esito si ritrova da solo).
   */
  resolve(id: number, paid = false): PosAttempt {
    const a = this.requireAttempt(id)
    if (!this.view(a).resolvable)
      throw new BadRequestError("L'esito può ancora arrivare: aspetta qualche minuto.")
    if (paid) {
      if (!isPosOpen(a.status) || a.kind !== 'ecr17')
        throw new BadRequestError("L'incasso di questo pagamento non si può registrare da qui.")
      const found = a.found?.paid ? a.found : null
      this.record(a, {
        status: 'successful',
        transactionId: found?.transactionId ?? null,
        transactionCode: found?.transactionCode ?? null,
        amount: found?.amount ?? null,
        currency: 'EUR',
        paidAt: found?.paidAt ?? a.createdAt,
      })
      return this.attempt(id)
    }
    this.database.db
      .update(posAttempts)
      .set({ status: 'resolved', finishedAt: now(), updatedAt: now() })
      .where(eq(posAttempts.id, id))
      .run()
    return this.attempt(id)
  }

  // --- Lettura dell'esito ---

  private schedule(delay: number): void {
    if (this.stopped) return
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.timer = null
      void this.poll().catch((err: unknown) => {
        this.options.log?.(`POS: ${messageOf(err)}`)
        this.schedule(SLOW_POLL_MS)
      })
    }, delay)
    this.timer.unref?.()
  }

  private async poll(): Promise<void> {
    const account = this.account()
    const a = this.openAttempt()
    if (!account || !a) return
    try {
      const outcome = await this.driver(account).outcome(undefined, a)
      if (this.stopped) return
      this.apply(a, outcome)
    } catch (err) {
      if (this.stopped) return
      if (!(err instanceof PosError)) throw err
      // Non sapere l'esito non dice nulla sull'addebito: si continua a chiedere.
      this.update(a.id, { error: err.message })
    }
    if (this.openAttempt())
      this.schedule(this.age(a) < SLOW_AFTER_MS ? this.pollMs : Math.max(this.pollMs, SLOW_POLL_MS))
  }

  private apply(a: AttemptRow, o: PosOutcome): void {
    switch (o.status) {
      case 'pending':
        if (a.error) this.update(a.id, { error: null })
        return
      case 'not_found':
        // Il lettore può ancora incassare: solo dopo un margine ampio l'assenza vuol dire "non pagato".
        if (this.age(a) >= POS_UNCERTAIN_AFTER_MS)
          this.update(a.id, {
            status: a.cancelRequested ? 'cancelled' : 'failed',
            reason: 'SumUp non ha nessun pagamento per questo tentativo.',
            error: null,
            finishedAt: now(),
          })
        return
      case 'failed':
      case 'cancelled':
        this.update(a.id, { status: o.status, reason: o.reason, error: null, finishedAt: now() })
        return
      case 'found': {
        const { status: _s, ...found } = o
        // È l'esito di un altro pagamento già registrato: di questo non dice nulla.
        if (found.transactionId && this.recorded(found.transactionId)) return
        if (JSON.stringify(found) !== JSON.stringify(a.found)) this.update(a.id, { found, error: null })
        return
      }
      case 'successful':
        if (o.transactionId && this.recorded(o.transactionId))
          this.update(a.id, { error: 'Il POS ha ripetuto un esito già registrato.' })
        else this.record(a, o)
    }
  }

  private recorded(transactionId: string): boolean {
    return (
      this.database.db
        .select({ id: posAttempts.id })
        .from(posAttempts)
        .where(eq(posAttempts.transactionId, transactionId))
        .get() !== undefined
    )
  }

  /** Pagato: incasso e chiusura del tentativo insieme, una volta sola. */
  private record(a: AttemptRow, o: Extract<PosOutcome, { status: 'successful' }>): void {
    const paid = new Date(o.paidAt)
    const today = localDate()
    const paidOn = Number.isNaN(paid.getTime()) ? today : localDate(paid)
    const label = a.kind === 'sumup' ? 'POS SumUp' : 'POS'
    const charged = o.amount ?? a.amount
    // L'orologio del computer può essere indietro rispetto a quello del fornitore.
    const date = paidOn > today ? today : paidOn
    const closed = this.database.sqlite
      .transaction((): 'successful' | 'to_reconcile' | null => {
        const done = {
          transactionId: o.transactionId,
          transactionCode: o.transactionCode,
          paidAt: o.paidAt,
          error: null,
          finishedAt: now(),
        }
        if (!this.update(a.id, { ...done, status: 'successful' })) return null
        const reconcile = (reason: string) => {
          this.database.db
            .update(posAttempts)
            .set({ status: 'to_reconcile', reason })
            .where(eq(posAttempts.id, a.id))
            .run()
          return 'to_reconcile' as const
        }
        if (o.currency !== 'EUR' || charged !== a.amount)
          return reconcile(`Incassati ${formatEuro(euros(charged), o.currency)}, importo diverso.`)
        try {
          const paymentId = insertPayment(this.database, a.documentId, {
            amount: euros(a.amount),
            date,
            method: 'card',
            notes: `${label}${o.transactionCode ? ` ${o.transactionCode}` : ''}`,
          })
          this.database.db.update(posAttempts).set({ paymentId }).where(eq(posAttempts.id, a.id)).run()
          return 'successful'
        } catch (err) {
          if (err instanceof ValidationError || err instanceof BadRequestError) return reconcile(err.message)
          throw err
        }
      })
      .immediate()
    if (!closed) return
    const subject = documentSubject(this.database, a.documentId)
    const amount = formatEuro(euros(a.amount))
    logActivity(this.database, {
      action: closed === 'successful' ? 'payment.add' : 'payment.pos_reconcile',
      subject,
      documentId: a.documentId,
      details: `${amount} del ${italianDate(date)} · ${label} ${o.transactionCode ?? ''}`.trim(),
    })
    if (closed === 'to_reconcile')
      this.options.notify?.(
        'Pagamento POS da sistemare',
        `${subject}: ${amount} pagati, incasso non registrato.`,
      )
  }

  /** All'avvio: i tentativi rimasti aperti alla chiusura dell'app. */
  startBackground(): void {
    this.schedule(0)
  }

  stop(): void {
    this.stopped = true
    this.terminal.close()
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }
}
