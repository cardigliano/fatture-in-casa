// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import {
  CONTACT_TYPE_CODES,
  dec,
  displayNumber,
  isValidPaOfficeCode,
  isValidPersonTaxCode,
  KINDS,
  sum,
  toAmount,
  type CompanySnapshot,
  type ContactSnapshot,
  type DocumentKind,
} from '@fic/shared'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { and, eq, isNull, or, sql } from 'drizzle-orm'
import { getCompany } from '../company'
import type { AppDatabase } from '../db/connection'
import { contacts, documentLines, documents, documentSequences } from '../db/schema'
import { checkXmlFile } from '../einvoice/check-file'
import { now } from '../errors'
import type { ExchangeRateProvider } from '../exchange-rates'
import type { InvoiceFile } from './containers'
import {
  numberFormatOf,
  progressiveOf,
  readFatturaPA,
  type ParsedBody,
  type ParsedParty,
} from './fatturapa-reader'

/**
 * Import delle fatture (SPECS §15). Ogni corpo di un file ("lotto") dà un esito: importata, doppione o errore.
 * L'azienda cessionaria → acquisto; l'azienda cedente → fattura o nota di credito emessa (migrazione da un altro
 * programma). Gli importi restano quelli del file; i dati dell'utente nelle anagrafiche non si toccano.
 */

export interface ImportContext {
  database: AppDatabase
  dataDir: string
  rates: ExchangeRateProvider
  /** import: file caricato dall'utente; sdi: fattura ricevuta dallo SdI via PEC (SPECS §14). */
  source?: 'import' | 'sdi'
}

export interface ImportOutcome {
  file: string
  status: 'imported' | 'duplicate' | 'error'
  message: string
  documentId: number | null
  kind: DocumentKind | null
  /** Avviso sulla numerazione o sul cambio, per i documenti importati. */
  warning: string | null
}

/** Tipi che l'azienda emette per sé (autofatture e integrazioni): non sono acquisti. */
const OWN_SELF_INVOICES = new Set(['TD16', 'TD17', 'TD18', 'TD19', 'TD20', 'TD21', 'TD27', 'TD28'])
/** Codici destinatario convenzionali: non identificano nessuno e non si salvano (SPECS §15). */
const CONVENTIONAL_CODES = new Set(['0000000', 'XXXXXXX', '9999999', '999999'])

const toCents = (amount: string) => dec(amount).times(100).toNumber()
const clip = (s: string, max: number) => (s.length > max ? s.slice(0, max) : s)

// --- File originali ---

/** Salva il file così com'è arrivato, una volta sola per contenuto. Restituisce il percorso relativo. */
function storeOriginal(dataDir: string, file: InvoiceFile): string {
  const hash = createHash('sha256').update(file.original).digest('hex')
  const ext = file.originalName.toLowerCase().endsWith('.p7m') ? 'p7m' : 'xml'
  const rel = join('files', 'originals', `${hash}.${ext}`)
  const abs = join(dataDir, rel)
  if (!existsSync(abs)) {
    mkdirSync(join(dataDir, 'files', 'originals'), { recursive: true })
    writeFileSync(abs, file.original)
  }
  return rel
}

/** Toglie il file originale se nessun documento lo usa più. */
export function releaseOriginal({ db }: AppDatabase, dataDir: string, rel: string | null): void {
  if (!rel) return
  const used = db.select({ id: documents.id }).from(documents).where(eq(documents.originalFile, rel)).get()
  if (!used) {
    try {
      unlinkSync(join(dataDir, rel))
    } catch {
      // Già tolto: niente da fare.
    }
  }
}

// --- Controparte ---

function isCompany(p: ParsedParty, company: CompanySnapshot): boolean {
  const vat = company.vatNumber.toUpperCase()
  const cf = company.taxCode.toUpperCase()
  if (p.vatNumber && p.vatNumber === vat && (p.country === company.country || !p.country)) return true
  return Boolean(p.taxCode && (p.taxCode === cf || p.taxCode === vat))
}

function contactFromParty(
  p: ParsedParty,
  role: 'customer' | 'supplier',
  recipientCode: string,
): Omit<ContactSnapshot, 'id'> {
  const italian = p.country === 'IT'
  const office = role === 'customer' && isValidPaOfficeCode(recipientCode) ? recipientCode : ''
  const type: (typeof CONTACT_TYPE_CODES)[number] = office
    ? 'public_administration'
    : !p.vatNumber && italian && isValidPersonTaxCode(p.taxCode)
      ? 'person'
      : 'business'
  const code =
    role === 'customer' &&
    !office &&
    recipientCode &&
    !CONVENTIONAL_CODES.has(recipientCode) &&
    recipientCode.length === 7
      ? recipientCode
      : office
  return {
    isCustomer: role === 'customer',
    isSupplier: role === 'supplier',
    type,
    name: clip(p.name, 80),
    firstName: p.name ? '' : clip(p.firstName, 60),
    lastName: p.name ? '' : clip(p.lastName, 60),
    country: p.country,
    // Il codice convenzionale dei soggetti esteri senza partita IVA non è una partita IVA.
    vatNumber: /^9{11}$/.test(p.vatNumber) ? '' : clip(p.vatNumber, 28),
    taxCode: clip(p.taxCode, 16),
    address: clip(p.address, 60),
    streetNumber: clip(p.streetNumber, 8),
    postalCode: italian ? clip(p.postalCode, 10) : p.postalCode === '00000' ? '' : clip(p.postalCode, 10),
    city: clip(p.city, 60),
    province: italian ? clip(p.province, 2) : '',
    recipientCode: code,
    pec: '',
    email: clip(p.email, 256),
    phone: clip(p.phone, 12),
    notes: '',
  }
}

/**
 * Anagrafica della controparte: per partita IVA (e paese) o codice fiscale. Se esiste le si aggiunge solo il
 * ruolo mancante; altrimenti si crea dall'XML.
 */
function matchContact(
  { db }: AppDatabase,
  p: ParsedParty,
  role: 'customer' | 'supplier',
  recipientCode: string,
): { id: number; created: boolean } {
  const vat = /^9{11}$/.test(p.vatNumber) ? '' : p.vatNumber
  const conditions = [
    vat ? and(eq(contacts.vatNumber, vat), eq(contacts.country, p.country)) : undefined,
    p.taxCode ? eq(contacts.taxCode, p.taxCode) : undefined,
  ].filter(Boolean)
  const existing = conditions.length
    ? db
        .select()
        .from(contacts)
        .where(and(isNull(contacts.deletedAt), or(...conditions)))
        .orderBy(contacts.id)
        .get()
    : undefined
  if (existing) {
    const flag = role === 'customer' ? { isCustomer: true } : { isSupplier: true }
    if ((role === 'customer' && !existing.isCustomer) || (role === 'supplier' && !existing.isSupplier))
      db.update(contacts)
        .set({ ...flag, updatedAt: now() })
        .where(eq(contacts.id, existing.id))
        .run()
    return { id: existing.id, created: false }
  }
  const ts = now()
  const row = db
    .insert(contacts)
    .values({ ...contactFromParty(p, role, recipientCode), createdAt: ts, updatedAt: ts })
    .returning({ id: contacts.id })
    .get()
  return { id: row.id, created: true }
}

// --- Un corpo della fattura ---

interface Routed {
  kind: DocumentKind
  counterpart: ParsedParty
  own: ParsedParty
  role: 'customer' | 'supplier'
}

function route(
  b: ParsedBody,
  supplier: ParsedParty,
  customer: ParsedParty,
  company: CompanySnapshot,
): Routed | string {
  const asSupplier = isCompany(supplier, company)
  const asCustomer = isCompany(customer, company)
  if (asCustomer && (asSupplier || OWN_SELF_INVOICES.has(b.documentType)))
    return "È un'autofattura emessa dalla tua azienda: non è un acquisto. Le autofatture si gestiscono nella sezione Autofatture."
  if (asCustomer) return { kind: 'purchase', counterpart: supplier, own: customer, role: 'supplier' }
  if (asSupplier) {
    if (OWN_SELF_INVOICES.has(b.documentType))
      return 'Autofattura: le autofatture si gestiscono nella sezione Autofatture.'
    return {
      kind: b.documentType === 'TD04' ? 'credit_note' : 'invoice',
      counterpart: customer,
      own: supplier,
      role: 'customer',
    }
  }
  return 'La fattura non è intestata alla tua azienda: la partita IVA e il codice fiscale non sono né del cedente né del cessionario.'
}

function companySnapshotFrom(own: ParsedParty, current: CompanySnapshot): CompanySnapshot {
  // Dati dell'azienda come scritti nel file; quello che manca viene dai dati attuali.
  const pick = (v: string, fallback: string) => v || fallback
  return {
    ...current,
    name: own.name || (own.firstName || own.lastName ? '' : current.name),
    firstName: own.name ? '' : pick(own.firstName, current.firstName),
    lastName: own.name ? '' : pick(own.lastName, current.lastName),
    address: pick(own.address, current.address),
    streetNumber: own.address ? own.streetNumber : current.streetNumber,
    postalCode: pick(own.postalCode, current.postalCode),
    city: pick(own.city, current.city),
    province: pick(own.province, current.province),
    taxRegime: (own.taxRegime || current.taxRegime) as CompanySnapshot['taxRegime'],
  }
}

async function importBody(
  ctx: ImportContext,
  file: InvoiceFile,
  label: string,
  parsed: ReturnType<typeof readFatturaPA>,
  b: ParsedBody,
): Promise<ImportOutcome> {
  const { database } = ctx
  const { db, sqlite } = database
  const fail = (message: string): ImportOutcome => ({
    file: label,
    status: 'error',
    message,
    documentId: null,
    kind: null,
    warning: null,
  })
  const companyRow = getCompany(database)
  if (!companyRow) return fail("Prima inserisci i dati dell'azienda.")
  const { featureOverrides: _f, updatedAt: _u, ...company } = companyRow
  const routed = route(b, parsed.supplier, parsed.customer, company)
  if (typeof routed === 'string') return fail(routed)
  const { kind, counterpart, own, role } = routed
  const year = Number(b.date.slice(0, 4))

  // Totali dal file. La cassa compare già nel riepilogo IVA come riga a sé.
  const taxable = sum(b.summary.map((r) => dec(r.taxable)))
  const tax = sum(b.summary.map((r) => dec(r.tax)))
  let total = b.total !== null ? dec(b.total) : taxable.plus(tax)
  const withheld = sum(b.withholdings.map((w) => dec(w.amount)))
  let currency = b.currency.toUpperCase()
  let notes = ''
  // Variante ammessa dall'Agenzia: righe e IVA in euro, solo il totale in valuta (SPECS §9).
  if (currency !== 'EUR' && b.total !== null) {
    const diff = total.minus(taxable.plus(tax)).abs()
    if (diff.gt(1) && diff.gt(total.abs().times('0.01'))) {
      notes = `Totale indicato nel file: ${toAmount(total)} ${currency}. Righe e IVA sono in euro.`
      currency = 'EUR'
      total = taxable.plus(tax)
    }
  }
  const net = total.minus(withheld)

  let warning: string | null = null
  let rate: { rate: string; date: string } | null = null
  if (currency !== 'EUR') {
    rate = await ctx.rates.rate(currency, b.date).catch(() => null)
    if (!rate)
      warning = `Cambio ${currency} non disponibile: inseriscilo dal dettaglio. Finché manca, il documento resta fuori dalle statistiche.`
  }
  const fx = currency === 'EUR' ? dec(1) : rate ? dec(rate.rate) : null
  const eur = (v: ReturnType<typeof dec>) => (fx ? toCents(toAmount(v.dividedBy(fx))) : null)
  const taxableEur = eur(taxable)
  const taxEur = eur(tax)
  const totalEur = taxableEur !== null && taxEur !== null ? taxableEur + taxEur : null
  const withheldEur = eur(withheld)
  const netEur = totalEur !== null && withheldEur !== null ? totalEur - withheldEur : null

  const sales = kind !== 'purchase'
  const firstWithholding = b.withholdings[0]
  const fund = b.welfare[0]

  return sqlite
    .transaction((): ImportOutcome => {
      const contact = matchContact(database, counterpart, role, parsed.recipientCode)

      // Doppione: stesso tipo, controparte, numero e data.
      const dup = db
        .select({ id: documents.id })
        .from(documents)
        .where(
          and(
            eq(documents.kind, kind),
            eq(documents.contactId, contact.id),
            eq(documents.date, b.date),
            or(
              eq(documents.externalNumber, b.number),
              sql`(${documents.number} || '/' || ${documents.year}) = ${b.number}`,
              sql`printf('%d-%03d', ${documents.year}, ${documents.number}) = ${b.number}`,
              sql`CAST(${documents.number} AS TEXT) = ${b.number}`,
            ),
          ),
        )
        .get()
      if (dup)
        return {
          file: label,
          status: 'duplicate',
          message: `${KINDS[kind].label} n. ${b.number} del ${b.date.split('-').reverse().join('/')} è già presente.`,
          documentId: dup.id,
          kind,
          warning: null,
        }

      // Numerazione delle fatture emesse con un altro programma.
      let number: number | null = null
      if (sales) {
        number = progressiveOf(b.number, year)
        if (number === null)
          warning = `Numero «${b.number}» non riconosciuto: la numerazione dell'app non tiene conto di questo documento.`
        else if (
          db
            .select({ id: documents.id })
            .from(documents)
            .where(and(eq(documents.kind, kind), eq(documents.year, year), eq(documents.number, number)))
            .get()
        ) {
          warning = `Il numero ${number}/${year} è già usato da un altro documento: importato senza numero progressivo.`
          number = null
        }
      }

      // Nota di credito: collegata alla fattura stornata, se c'è.
      let relatedId: number | null = null
      if (kind === 'credit_note')
        for (const r of b.related) {
          const found = db
            .select({ id: documents.id })
            .from(documents)
            .where(
              and(
                eq(documents.kind, 'invoice'),
                eq(documents.contactId, contact.id),
                or(
                  eq(documents.externalNumber, r.number),
                  sql`(${documents.number} || '/' || ${documents.year}) = ${r.number}`,
                  sql`printf('%d-%03d', ${documents.year}, ${documents.number}) = ${r.number}`,
                ),
                r.date ? eq(documents.date, r.date) : undefined,
              ),
            )
            .get()
          if (found) {
            relatedId = found.id
            break
          }
        }

      const snapshot: ContactSnapshot = {
        id: contact.id,
        ...contactFromParty(counterpart, role, parsed.recipientCode),
      }
      const ts = now()
      const original = storeOriginal(ctx.dataDir, file)
      const row = db
        .insert(documents)
        .values({
          kind,
          documentType: b.documentType,
          status: 'issued',
          source: ctx.source ?? 'import',
          year: sales ? year : null,
          number,
          externalNumber: b.number,
          // Il numero si mostra nel formato del documento originale ("2026-045" resta con l'anno davanti).
          numberFormat: numberFormatOf(b.number),
          date: b.date,
          dueDate: b.payment?.dueDate ?? null,
          reason: b.reasons.join('\n').slice(0, 2000),
          notes,
          stampDuty: b.stampDuty,
          contactId: contact.id,
          relatedDocumentId: relatedId,
          currency,
          exchangeRate: rate?.rate ?? null,
          exchangeRateDate: rate?.date ?? null,
          exchangeRateSource: rate ? 'bancaditalia' : null,
          welfareType: fund?.type ?? null,
          welfareRate: fund?.rate ?? null,
          welfareSubjectToWithholding: fund ? fund.withholding : null,
          withholdingRate: firstWithholding?.rate ?? null,
          withholdingReason: firstWithholding?.reason ?? null,
          withholdingType: firstWithholding?.type ?? null,
          taxable: toCents(toAmount(taxable)),
          tax: toCents(toAmount(tax)),
          total: toCents(toAmount(total)),
          netAmount: toCents(toAmount(net)),
          welfareAmount: b.welfare.length
            ? toCents(toAmount(sum(b.welfare.map((w) => dec(w.amount)))))
            : null,
          withholdingAmount: b.withholdings.length ? toCents(toAmount(withheld)) : null,
          taxableEur,
          taxEur,
          totalEur,
          withholdingEur: b.withholdings.length ? withheldEur : null,
          netEur,
          vatSummary: JSON.stringify(b.summary),
          companySnapshot: JSON.stringify(companySnapshotFrom(own, company)),
          contactSnapshot: JSON.stringify(snapshot),
          originalFile: original,
          originalFileName: file.originalName,
          issuedAt: ts,
          createdAt: ts,
          updatedAt: ts,
        })
        .returning({ id: documents.id })
        .get()

      b.lines.forEach((l, i) =>
        db
          .insert(documentLines)
          .values({
            documentId: row.id,
            position: i + 1,
            description: l.description,
            quantity: l.quantity,
            unit: l.unit,
            unitPrice: l.unitPrice,
            vatRate: l.vatRate,
            vatNature: dec(l.vatRate).isZero() ? l.nature : null,
            lineTotal: toCents(l.total),
            subjectToWithholding: l.withholding,
            subjectToWelfareFund: false,
          })
          .run(),
      )

      // La serie continua dopo i documenti importati e non può tornare indietro nelle date.
      if (sales) {
        const seq = db
          .select()
          .from(documentSequences)
          .where(and(eq(documentSequences.kind, kind), eq(documentSequences.year, year)))
          .get()
        const lastNumber = Math.max(seq?.lastNumber ?? 0, number ?? 0)
        const lastDate = !seq?.lastDate || b.date > seq.lastDate ? b.date : seq.lastDate
        db.insert(documentSequences)
          .values({ kind, year, lastNumber, lastDate })
          .onConflictDoUpdate({
            target: [documentSequences.kind, documentSequences.year],
            set: { lastNumber, lastDate },
          })
          .run()
      }

      const who = counterpart.name || `${counterpart.firstName} ${counterpart.lastName}`.trim()
      const shown = displayNumber(kind, number, year, numberFormatOf(b.number)) ?? b.number
      return {
        file: label,
        status: 'imported',
        message: `${KINDS[kind].label} n. ${shown} di ${who}${contact.created ? ' (nuova anagrafica)' : ''}.`,
        documentId: row.id,
        kind,
        warning,
      }
    })
    .immediate()
}

/** Importa tutte le fatture di un file XML o p7m già estratto. */
export async function importInvoiceFile(ctx: ImportContext, file: InvoiceFile): Promise<ImportOutcome[]> {
  const fail = (message: string): ImportOutcome[] => [
    { file: file.name, status: 'error', message, documentId: null, kind: null, warning: null },
  ]
  // Lo stesso controllo dello strumento Anteprima XML: codifica, forma e schema.
  const check = await checkXmlFile(file.xml)
  if (!check.valid) {
    const shown = check.errors.slice(0, 3).map((e) => e.message)
    const more = check.errors.length > 3 ? ` (e altri ${check.errors.length - 3})` : ''
    return fail(`Non rispetta lo schema FatturaPA: ${shown.join(' ')}${more}`)
  }
  let parsed: ReturnType<typeof readFatturaPA>
  try {
    parsed = readFatturaPA(check.xml)
  } catch (err) {
    return fail(`XML non leggibile: ${err instanceof Error ? err.message : String(err)}`)
  }
  const out: ImportOutcome[] = []
  for (const [i, b] of parsed.bodies.entries()) {
    const label =
      parsed.bodies.length > 1 ? `${file.name} (fattura ${i + 1} di ${parsed.bodies.length})` : file.name
    try {
      out.push(await importBody(ctx, file, label, parsed, b))
    } catch (err) {
      out.push({
        file: label,
        status: 'error',
        message: `Errore interno durante l'import: ${err instanceof Error ? err.message : String(err)}`,
        documentId: null,
        kind: null,
        warning: null,
      })
    }
  }
  return out
}
