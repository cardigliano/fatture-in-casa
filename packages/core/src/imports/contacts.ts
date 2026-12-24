// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import {
  CONTACT_IMPORT_FIELDS,
  ContactSchema,
  type ContactImportField,
  EMPTY_CONTACT,
  EU_COUNTRIES,
  isValidPaOfficeCode,
  isValidPersonTaxCode,
  type ContactInput,
  type ContactType,
} from '@fic/shared'
import { readFile, stat } from 'node:fs/promises'
import { basename } from 'node:path'
import { and, eq, isNull, sql } from 'drizzle-orm'
import type { AppDatabase } from '../db/connection'
import { contacts } from '../db/schema'
import { now } from '../errors'
import { normalizeSearch } from '../lookups/parse'
import { municipalityByName, searchMunicipalities } from '../lookups/store'
import { MAX_TABLE_BYTES, readTable, type Table } from './table'

/**
 * Import delle anagrafiche da CSV o Excel (SPECS §16): colonne riconosciute dai nomi, correzioni automatiche,
 * prova a secco ("Controlla") e import delle sole righe valide. Il file non viene conservato.
 */

export const IMPORT_FIELDS = CONTACT_IMPORT_FIELDS
export type ImportField = ContactImportField
export type ColumnMapping = Partial<Record<ImportField, number | null>>

/** Nomi di colonna riconosciuti, già normalizzati (minuscolo, senza accenti e punteggiatura). */
const SYNONYMS: Record<ImportField, string[]> = {
  name: [
    'ragione sociale',
    'denominazione',
    'nominativo',
    'azienda',
    'societa',
    'cliente',
    'fornitore',
    'ragione sociale nome',
    'intestatario',
    'nome completo',
    'company',
  ],
  firstName: ['nome', 'first name', 'firstname'],
  lastName: ['cognome', 'last name', 'lastname', 'surname'],
  type: ['tipo', 'tipologia', 'tipo cliente', 'tipo soggetto'],
  vatNumber: ['partita iva', 'p iva', 'piva', 'p iva cee', 'partita iva cee', 'vat', 'vat number', 'iva'],
  taxCode: ['codice fiscale', 'cod fiscale', 'cf', 'c f', 'cod fisc', 'fiscal code'],
  address: ['indirizzo', 'via', 'sede', 'indirizzo sede', 'address', 'strada'],
  streetNumber: ['civico', 'numero civico', 'n civico', 'nr civico', 'n'],
  postalCode: ['cap', 'codice postale', 'zip', 'postal code'],
  city: ['comune', 'citta', 'localita', 'city', 'paese citta'],
  province: ['provincia', 'prov', 'pr', 'sigla provincia'],
  country: ['nazione', 'paese', 'stato', 'country', 'nazionalita'],
  recipientCode: [
    'codice destinatario',
    'cod destinatario',
    'codice sdi',
    'sdi',
    'codice univoco',
    'codice univoco ufficio',
    'codice ufficio',
    'codice ipa',
  ],
  pec: ['pec', 'email pec', 'indirizzo pec', 'posta certificata'],
  email: ['email', 'e mail', 'mail', 'indirizzo email', 'posta elettronica'],
  phone: ['telefono', 'tel', 'cellulare', 'cell', 'phone'],
  notes: ['note', 'annotazioni', 'notes'],
}

const normHeader = (s: string) => normalizeSearch(s)

/** Colonne → campi per sinonimo; ogni campo prende la prima colonna. "Nome" senza "Cognome" è il nome completo. */
export function autoMapping(headers: string[]): ColumnMapping {
  const mapping: ColumnMapping = {}
  const normalized = headers.map(normHeader)
  for (const field of IMPORT_FIELDS) {
    const i = normalized.findIndex((h) => SYNONYMS[field].includes(h))
    mapping[field] = i >= 0 ? i : null
  }
  const used = new Set<number>()
  for (const f of IMPORT_FIELDS) {
    const i = mapping[f]
    if (i === null || i === undefined) continue
    if (used.has(i)) mapping[f] = null
    else used.add(i)
  }
  if (mapping.firstName != null && mapping.lastName == null && mapping.name == null) {
    mapping.name = mapping.firstName
    mapping.firstName = null
  }
  return mapping
}

// --- Correzioni ---

const COUNTRY_NAMES: Record<string, string> = {
  italia: 'IT',
  italy: 'IT',
  germania: 'DE',
  germany: 'DE',
  francia: 'FR',
  france: 'FR',
  spagna: 'ES',
  spain: 'ES',
  svizzera: 'CH',
  switzerland: 'CH',
  austria: 'AT',
  belgio: 'BE',
  'paesi bassi': 'NL',
  olanda: 'NL',
  portogallo: 'PT',
  'regno unito': 'GB',
  'gran bretagna': 'GB',
  inghilterra: 'GB',
  'stati uniti': 'US',
  usa: 'US',
  'san marino': 'SM',
  irlanda: 'IE',
  grecia: 'GR',
  polonia: 'PL',
  romania: 'RO',
  slovenia: 'SI',
  croazia: 'HR',
  lussemburgo: 'LU',
  danimarca: 'DK',
  svezia: 'SE',
  finlandia: 'FI',
  norvegia: 'NO',
  'repubblica ceca': 'CZ',
  ungheria: 'HU',
  cina: 'CN',
  giappone: 'JP',
  canada: 'CA',
}

const CONVENTIONAL_CODES = new Set(['0000000', 'XXXXXXX', '999999', '9999999', '000000'])

const LIMITS: Partial<Record<keyof ContactInput, number>> = {
  name: 80,
  firstName: 60,
  lastName: 60,
  address: 60,
  streetNumber: 8,
  city: 60,
  email: 256,
  pec: 256,
  phone: 12,
  notes: 5000,
}

const FIELD_LABELS: Record<string, string> = {
  name: 'Ragione sociale',
  firstName: 'Nome',
  lastName: 'Cognome',
  vatNumber: 'Partita IVA',
  taxCode: 'Codice fiscale',
  address: 'Indirizzo',
  streetNumber: 'Civico',
  postalCode: 'CAP',
  city: 'Comune',
  province: 'Provincia',
  country: 'Paese',
  recipientCode: 'Codice destinatario',
  pec: 'PEC',
  email: 'Email',
  phone: 'Telefono',
  notes: 'Note',
  isCustomer: 'Ruolo',
}

/** Lettere del codice fiscale per il cognome. */
function surnameCode(s: string): string {
  const l = normalizeSearch(s)
    .toUpperCase()
    .replace(/[^A-Z]/g, '')
  const cons = l.replace(/[AEIOU]/g, '')
  const vow = l.replace(/[^AEIOU]/g, '')
  return `${cons}${vow}XXX`.slice(0, 3)
}

/** Lettere del codice fiscale per il nome: con quattro consonanti o più, la prima, la terza e la quarta. */
function firstNameCode(s: string): string {
  const l = normalizeSearch(s)
    .toUpperCase()
    .replace(/[^A-Z]/g, '')
  const cons = l.replace(/[AEIOU]/g, '')
  if (cons.length >= 4) return `${cons[0]}${cons[2]}${cons[3]}`
  const vow = l.replace(/[^AEIOU]/g, '')
  return `${cons}${vow}XXX`.slice(0, 3)
}

/** "Rossi Mario" o "Mario Rossi" diviso grazie al codice fiscale, che codifica cognome e nome. */
export function splitFullName(full: string, taxCode: string): { firstName: string; lastName: string } | null {
  const tokens = full.trim().split(/\s+/).filter(Boolean)
  if (tokens.length < 2 || taxCode.length !== 16) return null
  const want = taxCode.slice(0, 6).toUpperCase()
  for (let k = 1; k < tokens.length; k++) {
    const a = tokens.slice(0, k).join(' ')
    const b = tokens.slice(k).join(' ')
    if (surnameCode(a) + firstNameCode(b) === want) return { lastName: a, firstName: b }
    if (surnameCode(b) + firstNameCode(a) === want) return { lastName: b, firstName: a }
  }
  return null
}

function parseType(v: string): ContactType | null {
  const t = normalizeSearch(v)
  if (!t) return null
  if (/^(pa|pubblica amministrazione|ente pubblico|ente|public administration)$/.test(t))
    return 'public_administration'
  if (/^(privato|persona|persona fisica|consumatore|person|private)$/.test(t)) return 'person'
  if (/^(azienda|impresa|societa|professionista|ditta|business|company)$/.test(t)) return 'business'
  return null
}

export interface RowOutcome {
  /** Numero di riga nel file (l'intestazione è la riga 1). */
  row: number
  status: 'new' | 'update' | 'unchanged' | 'error' | 'skipped'
  name: string
  /** Correzioni fatte e avvisi. */
  notes: string[]
  /** Perché la riga non si importa. */
  errors: string[]
}

export interface ContactsImportResult {
  rows: RowOutcome[]
  summary: { new: number; update: number; unchanged: number; error: number; skipped: number }
}

interface Prepared {
  data: ContactInput | null
  notes: string[]
  errors: string[]
}

function prepareRow(
  database: AppDatabase,
  get: (f: ImportField) => string,
  role: 'customers' | 'suppliers' | 'both',
): Prepared {
  const notes: string[] = []
  const errors: string[] = []
  const c: ContactInput = {
    ...EMPTY_CONTACT,
    isCustomer: role !== 'suppliers',
    isSupplier: role !== 'customers',
  }
  for (const f of IMPORT_FIELDS)
    if (f !== 'type' && f !== 'country') (c as Record<string, unknown>)[f] = get(f)

  // Paese: codice di due lettere o nome comune.
  const rawCountry = get('country')
  if (rawCountry) {
    const code = rawCountry.trim().toUpperCase()
    const named = COUNTRY_NAMES[normalizeSearch(rawCountry)]
    if (/^[A-Z]{2}$/.test(code)) c.country = code === 'EL' ? 'GR' : code
    else if (named) c.country = named
    else errors.push(`Paese «${rawCountry}» non riconosciuto: usa il codice di due lettere (IT, DE, FR…).`)
  }

  // Partita IVA con il prefisso del paese ("IT…", "DE…"): il prefisso imposta il paese.
  let vat = c.vatNumber.replace(/[\s.-]/g, '').toUpperCase()
  const prefix = /^([A-Z]{2})([A-Z0-9]+)$/.exec(vat)
  if (prefix && ((EU_COUNTRIES as readonly string[]).includes(prefix[1] as string) || prefix[1] === 'EL')) {
    const country = prefix[1] === 'EL' ? 'GR' : (prefix[1] as string)
    if (!rawCountry) c.country = country
    vat = prefix[2] as string
  }
  // Zeri iniziali persi da Excel.
  if (c.country === 'IT' && /^\d{8,10}$/.test(vat)) {
    vat = vat.padStart(11, '0')
    notes.push('Partita IVA: aggiunti gli zeri iniziali persi da Excel.')
  }
  c.vatNumber = vat
  const cf = c.taxCode.replace(/\s/g, '').toUpperCase()
  c.taxCode = /^\d{8,10}$/.test(cf) ? cf.padStart(11, '0') : cf
  if (c.country === 'IT' && /^\d{1,4}$/.test(c.postalCode)) {
    c.postalCode = c.postalCode.padStart(5, '0')
    notes.push('CAP: aggiunti gli zeri iniziali persi da Excel.')
  }

  // "Roma (RM)" nella colonna del comune.
  const cityProv = /^(.+?)\s*\(([A-Za-z]{2})\)$/.exec(c.city)
  if (cityProv) {
    c.city = (cityProv[1] as string).trim()
    if (!c.province) c.province = (cityProv[2] as string).toUpperCase()
  }
  // Provincia mancante o scritta per esteso: dal comune, se il nome non è ambiguo.
  if (c.country === 'IT') {
    if (c.province.length > 2) {
      const capoluogo = municipalityByName(database, c.province)
      if (capoluogo) {
        notes.push(`Provincia «${c.province}» → ${capoluogo.province}.`)
        c.province = capoluogo.province
      }
    }
    if (!c.province && c.city) {
      const matches = searchMunicipalities(database, c.city, 5).filter(
        (m) => normalizeSearch(m.name) === normalizeSearch(c.city),
      )
      if (matches.length === 1) {
        c.province = (matches[0] as { province: string }).province
        notes.push(`Provincia ricavata dal comune: ${c.province}.`)
      }
    }
  }

  const code = c.recipientCode.replace(/\s/g, '').toUpperCase()
  c.recipientCode = CONVENTIONAL_CODES.has(code) ? '' : code
  if (code && !c.recipientCode) notes.push(`Codice destinatario ${code} tolto: è un codice convenzionale.`)
  for (const f of ['email', 'pec'] as const) {
    const parts = c[f].split(/[;,\s]+/).filter(Boolean)
    if (parts.length > 1) notes.push(`${FIELD_LABELS[f]}: più indirizzi, tenuto il primo.`)
    c[f] = parts[0] ?? ''
  }

  // Tipo: dalla colonna, altrimenti dedotto dai codici.
  const explicit = parseType(get('type'))
  if (get('type') && !explicit) notes.push(`Tipo «${get('type')}» non riconosciuto: dedotto dai dati.`)
  c.type =
    explicit ??
    (isValidPaOfficeCode(c.recipientCode)
      ? 'public_administration'
      : c.vatNumber
        ? 'business'
        : isValidPersonTaxCode(c.taxCode)
          ? 'person'
          : 'business')

  // Un privato con il nome completo in una sola colonna: diviso grazie al codice fiscale.
  if (c.type === 'person' && c.name && !c.firstName && !c.lastName) {
    const split = splitFullName(c.name, c.taxCode)
    if (split) {
      c.firstName = split.firstName
      c.lastName = split.lastName
      c.name = ''
    } else
      errors.push(
        'Nome e cognome in una sola colonna: non riesco a dividerli con il codice fiscale. Usa due colonne, Nome e Cognome.',
      )
  }
  if (c.type !== 'person' && !c.name && (c.firstName || c.lastName)) {
    c.name = `${c.firstName} ${c.lastName}`.trim()
    c.firstName = ''
    c.lastName = ''
  }

  for (const [field, max] of Object.entries(LIMITS) as [keyof ContactInput, number][]) {
    const v = c[field]
    if (typeof v === 'string' && v.length > max) {
      ;(c as Record<string, unknown>)[field] = v.slice(0, max)
      notes.push(`${FIELD_LABELS[field]} tagliato a ${max} caratteri.`)
    }
  }
  if (c.province.length > 2 && c.country === 'IT') errors.push(`Provincia «${c.province}» non riconosciuta.`)

  if (errors.length) return { data: null, notes, errors }
  const parsed = ContactSchema.safeParse(c)
  if (!parsed.success) {
    return {
      data: null,
      notes,
      errors: parsed.error.issues.map((i) => {
        const label = FIELD_LABELS[String(i.path[0])]
        return label ? `${label}: ${i.message}` : i.message
      }),
    }
  }
  return { data: parsed.data, notes, errors }
}

type ContactRow = typeof contacts.$inferSelect

function findExisting({ db }: AppDatabase, c: ContactInput): ContactRow | undefined {
  const alive = isNull(contacts.deletedAt)
  if (c.vatNumber)
    return db
      .select()
      .from(contacts)
      .where(and(alive, eq(contacts.vatNumber, c.vatNumber), eq(contacts.country, c.country)))
      .get()
  if (c.taxCode)
    return db
      .select()
      .from(contacts)
      .where(and(alive, eq(contacts.taxCode, c.taxCode)))
      .get()
  const display = c.name || `${c.firstName} ${c.lastName}`.trim()
  return db
    .select()
    .from(contacts)
    .where(
      and(
        alive,
        eq(contacts.country, c.country),
        eq(contacts.vatNumber, ''),
        eq(contacts.taxCode, ''),
        sql`${contacts.displayName} = ${display} COLLATE NOCASE`,
      ),
    )
    .get()
}

const identity = (c: ContactInput) =>
  c.vatNumber
    ? `v:${c.country}:${c.vatNumber}`
    : c.taxCode
      ? `c:${c.taxCode}`
      : `n:${c.country}:${(c.name || `${c.firstName} ${c.lastName}`).toLowerCase().trim()}`

async function loadTable(path: string): Promise<{ fileName: string; table: Table }> {
  const info = await stat(path)
  if (!info.isFile()) throw new Error('Non è un file.')
  if (info.size > MAX_TABLE_BYTES) throw new Error('Il file supera 10 MB.')
  const fileName = basename(path)
  return { fileName, table: await readTable(fileName, new Uint8Array(await readFile(path))) }
}

export interface ContactsImportPreview {
  fileName: string
  rows: number
  columns: { index: number; header: string; samples: string[] }[]
  mapping: ColumnMapping
}

export async function analyzeContactsFile(path: string): Promise<ContactsImportPreview> {
  const { fileName, table } = await loadTable(path)
  return {
    fileName,
    rows: table.rows.length,
    columns: table.headers.map((header, index) => ({
      index,
      header,
      samples: table.rows
        .map((r) => r[index] ?? '')
        .filter(Boolean)
        .slice(0, 3),
    })),
    mapping: autoMapping(table.headers),
  }
}

export async function importContactsFile(
  database: AppDatabase,
  path: string,
  options: {
    mapping: ColumnMapping
    role: 'customers' | 'suppliers' | 'both'
    existing: 'keep' | 'update'
    dryRun: boolean
  },
): Promise<ContactsImportResult> {
  const { table } = await loadTable(path)
  const rows: RowOutcome[] = []
  const seen = new Map<string, number>()
  const writes: (() => void)[] = []

  table.rows.forEach((cells, i) => {
    const rowNumber = i + 2
    const get = (f: ImportField) => {
      const col = options.mapping[f]
      return col === null || col === undefined ? '' : (cells[col] ?? '').trim()
    }
    const p = prepareRow(database, get, options.role)
    const shownName = p.data
      ? p.data.name || `${p.data.firstName} ${p.data.lastName}`.trim()
      : get('name') || `${get('firstName')} ${get('lastName')}`.trim()
    if (!p.data) {
      rows.push({ row: rowNumber, status: 'error', name: shownName, notes: p.notes, errors: p.errors })
      return
    }
    const data = p.data
    const key = identity(data)
    const previous = seen.get(key)
    if (previous !== undefined) {
      rows.push({
        row: rowNumber,
        status: 'skipped',
        name: shownName,
        notes: [`Ripetuta nel file: già considerata alla riga ${previous}.`],
        errors: [],
      })
      return
    }
    seen.set(key, rowNumber)

    const existing = findExisting(database, data)
    if (!existing) {
      rows.push({ row: rowNumber, status: 'new', name: shownName, notes: p.notes, errors: [] })
      writes.push(() => {
        const ts = now()
        database.db
          .insert(contacts)
          .values({ ...data, createdAt: ts, updatedAt: ts })
          .run()
      })
      return
    }
    const roles = {
      isCustomer: existing.isCustomer || data.isCustomer,
      isSupplier: existing.isSupplier || data.isSupplier,
    }
    if (options.existing === 'keep') {
      const changed = roles.isCustomer !== existing.isCustomer || roles.isSupplier !== existing.isSupplier
      rows.push({
        row: rowNumber,
        status: changed ? 'update' : 'unchanged',
        name: shownName,
        notes: [...p.notes, changed ? 'Già presente: aggiunto il ruolo.' : 'Già presente: lasciata com’era.'],
        errors: [],
      })
      if (changed)
        writes.push(() =>
          database.db
            .update(contacts)
            .set({ ...roles, updatedAt: now() })
            .where(eq(contacts.id, existing.id))
            .run(),
        )
      return
    }
    // Aggiornale: si copiano i valori non vuoti del file.
    const patch: Partial<ContactInput> = { ...roles }
    for (const [k, v] of Object.entries(data) as [keyof ContactInput, unknown][])
      if (typeof v === 'string' && v !== '') (patch as Record<string, unknown>)[k] = v
    rows.push({
      row: rowNumber,
      status: 'update',
      name: shownName,
      notes: [...p.notes, 'Già presente: aggiornata con i dati del file.'],
      errors: [],
    })
    writes.push(() =>
      database.db
        .update(contacts)
        .set({ ...patch, updatedAt: now() })
        .where(eq(contacts.id, existing.id))
        .run(),
    )
  })

  if (!options.dryRun) database.sqlite.transaction(() => writes.forEach((w) => w())).immediate()
  const count = (s: RowOutcome['status']) => rows.filter((r) => r.status === s).length
  return {
    rows,
    summary: {
      new: count('new'),
      update: count('update'),
      unchanged: count('unchanged'),
      error: count('error'),
      skipped: count('skipped'),
    },
  }
}
