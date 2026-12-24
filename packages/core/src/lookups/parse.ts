// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import Papa from 'papaparse'

/**
 * Lettura dei dati pubblici (SPECS §6): elenco dei comuni ISTAT ed esportazioni CSV di IndicePA.
 * Le colonne si cercano per nome, così funzionano sia i file completi sia le copie ridotte incluse nell'app.
 * Un file che non ha le colonne attese o righe rotte viene rifiutato: meglio tenere i dati vecchi.
 */

export class DatasetError extends Error {}

/** Testo su cui cercare: minuscolo, senza accenti, apostrofi e trattini come spazi. */
export function normalizeSearch(s: string): string {
  return s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/['’`\-/.,()"]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function decode(bytes: Uint8Array, encoding: 'utf-8' | 'windows-1252'): string {
  const text = new TextDecoder(encoding).decode(bytes)
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
}

function table(text: string, delimiter: string, required: string[], what: string) {
  // IndicePA chiude l'intestazione con \r\n e le righe con \n: si uniforma prima di leggere.
  const parsed = Papa.parse<string[]>(text.replace(/\r\n?/g, '\n'), {
    delimiter,
    newline: '\n',
    skipEmptyLines: 'greedy',
  })
  const fatal = parsed.errors.find((e) => e.type !== 'Delimiter')
  if (fatal)
    throw new DatasetError(`${what}: file non leggibile alla riga ${fatal.row ?? '?'} (${fatal.message}).`)
  const [header, ...rows] = parsed.data
  if (!header) throw new DatasetError(`${what}: file vuoto.`)
  // Le intestazioni ISTAT vanno a capo e hanno note fra parentesi: si confronta solo l'inizio.
  const names = header.map((h) => h.replace(/\s+/g, ' ').trim())
  const index: Record<string, number> = {}
  for (const r of required) {
    const i = names.findIndex((n) => n === r || n.startsWith(`${r} (`) || n.startsWith(`${r}(`))
    if (i < 0) throw new DatasetError(`${what}: manca la colonna «${r}».`)
    index[r] = i
  }
  const broken = rows.findIndex((row) => row.length < header.length)
  if (broken >= 0)
    throw new DatasetError(`${what}: la riga ${broken + 2} è incompleta (download interrotto?).`)
  return rows.map((row) => (col: string) => (row[index[col] as number] ?? '').trim())
}

export interface MunicipalityRow {
  cadastralCode: string
  istatCode: string
  name: string
  province: string
  region: string
}

const ISTAT_COLUMNS = {
  istat: 'Codice Comune formato alfanumerico',
  name: 'Denominazione in italiano',
  region: 'Denominazione Regione',
  province: 'Sigla automobilistica',
  cadastral: 'Codice Catastale del comune',
}

/** Elenco dei comuni italiani di ISTAT: CSV con ";" in Windows-1252. */
export function parseMunicipalities(bytes: Uint8Array): MunicipalityRow[] {
  // ISTAT pubblica in Windows-1252; la copia inclusa nell'app è in UTF-8.
  const text = decode(bytes, isUtf8(bytes) ? 'utf-8' : 'windows-1252')
  const rows = table(text, ';', Object.values(ISTAT_COLUMNS), 'Elenco dei comuni ISTAT')
  return rows
    .map((get) => ({
      cadastralCode: get(ISTAT_COLUMNS.cadastral).toUpperCase(),
      istatCode: get(ISTAT_COLUMNS.istat),
      name: get(ISTAT_COLUMNS.name),
      province: get(ISTAT_COLUMNS.province).toUpperCase(),
      region: get(ISTAT_COLUMNS.region),
    }))
    .filter((m) => /^[A-Z]\d{3}$/.test(m.cadastralCode) && m.name)
}

function isUtf8(bytes: Uint8Array): boolean {
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    return true
  } catch {
    return false
  }
}

export interface PaEntityRow {
  code: string
  name: string
  taxCode: string
  category: string
  cadastralCode: string
  postalCode: string
  address: string
  pec: string
}

const pecOf = (get: (c: string) => string, slots: number) => {
  for (let i = 1; i <= slots; i++)
    if (get(`Tipo_Mail${i}`).toLowerCase() === 'pec' && get(`Mail${i}`)) return get(`Mail${i}`).toLowerCase()
  return ''
}

/** Enti di IndicePA (esportazione CSV). */
export function parsePaEntities(bytes: Uint8Array): PaEntityRow[] {
  const cols = [
    'Codice_IPA',
    'Denominazione_ente',
    'Codice_fiscale_ente',
    'Codice_Categoria',
    'Codice_catastale_comune',
    'CAP',
    'Indirizzo',
    'Mail1',
    'Tipo_Mail1',
    'Mail2',
    'Tipo_Mail2',
  ]
  return table(decode(bytes, 'utf-8'), ',', cols, 'Enti di IndicePA')
    .map((get) => ({
      code: get('Codice_IPA'),
      name: get('Denominazione_ente'),
      taxCode: get('Codice_fiscale_ente').toUpperCase(),
      category: get('Codice_Categoria'),
      cadastralCode: get('Codice_catastale_comune').toUpperCase(),
      postalCode: get('CAP'),
      address: get('Indirizzo'),
      pec: pecOf(get, 2),
    }))
    .filter((e) => e.code && e.name)
}

export interface PaOfficeRow {
  officeCode: string
  entityCode: string
  entityName: string
  officeName: string
  taxCode: string
  cadastralCode: string
  postalCode: string
  address: string
  pec: string
  invoicingSince: string
}

/** Uffici di IndicePA che ricevono fatture elettroniche (esportazione CSV). */
export function parsePaOffices(bytes: Uint8Array): PaOfficeRow[] {
  const cols = [
    'Codice_IPA',
    'Denominazione_ente',
    'Codice_fiscale_ente',
    'Codice_uni_uo',
    'Descrizione_uo',
    'Codice_catastale_comune',
    'Indirizzo',
    'CAP',
    'Mail1',
    'Tipo_Mail1',
    'Codice_fiscale_sfe',
    'Data_avvio_sfe',
  ]
  return table(decode(bytes, 'utf-8'), ',', cols, 'Uffici di IndicePA')
    .map((get) => ({
      officeCode: get('Codice_uni_uo').toUpperCase(),
      entityCode: get('Codice_IPA'),
      entityName: get('Denominazione_ente'),
      officeName: get('Descrizione_uo'),
      // Il codice fiscale del servizio di fatturazione può essere diverso da quello dell'ente.
      taxCode: (get('Codice_fiscale_sfe') || get('Codice_fiscale_ente')).toUpperCase(),
      cadastralCode: get('Codice_catastale_comune').toUpperCase(),
      postalCode: get('CAP'),
      address: get('Indirizzo'),
      pec: pecOf(get, 1),
      invoicingSince: get('Data_avvio_sfe'),
    }))
    .filter((o) => /^[A-Z0-9]{6}$/.test(o.officeCode) && o.entityName)
}

/**
 * CAP dei comuni (ISTAT non li pubblica): quello del municipio in IndicePA, altrimenti il più frequente fra gli
 * enti e gli uffici del comune. Più CAP diversi, ognuno presente almeno due volte, segnalano un comune con
 * più CAP (Roma, Milano, Genova…): lì il CAP va controllato.
 */
export function municipalityPostalCodes(
  entities: Pick<PaEntityRow, 'category' | 'cadastralCode' | 'postalCode'>[],
  offices: Pick<PaOfficeRow, 'cadastralCode' | 'postalCode'>[],
): Map<string, { postalCode: string; multiple: boolean }> {
  const townHall = new Map<string, string>()
  const counts = new Map<string, Map<string, number>>()
  for (const r of [...entities, ...offices]) {
    if (!/^\d{5}$/.test(r.postalCode) || !r.cadastralCode) continue
    if ('category' in r && r.category === 'L6') townHall.set(r.cadastralCode, r.postalCode)
    const c = counts.get(r.cadastralCode) ?? new Map<string, number>()
    c.set(r.postalCode, (c.get(r.postalCode) ?? 0) + 1)
    counts.set(r.cadastralCode, c)
  }
  const out = new Map<string, { postalCode: string; multiple: boolean }>()
  for (const [code, c] of counts) {
    const sorted = [...c.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    const postalCode = townHall.get(code) ?? (sorted[0]?.[0] as string)
    out.set(code, { postalCode, multiple: sorted.filter(([, n]) => n >= 2).length >= 2 })
  }
  return out
}
