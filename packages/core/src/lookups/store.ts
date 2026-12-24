// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { eq, sql } from 'drizzle-orm'
import type { AppDatabase } from '../db/connection'
import { lookupDatasets, municipalities, paEntities, paOffices } from '../db/schema'
import { now } from '../errors'
import {
  municipalityPostalCodes,
  normalizeSearch,
  type MunicipalityRow,
  type PaEntityRow,
  type PaOfficeRow,
} from './parse'

/** Tabelle dei dati pubblici e ricerche (SPECS §6). */

export type DatasetName = 'istat' | 'indicepa'

export interface DatasetMeta {
  origin: 'bundled' | 'download'
  /** Quando i dati sono stati prodotti alla fonte (o scaricati): decide se serve aggiornarli. */
  sourceDate: string
}

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`)

function recordDataset({ db }: AppDatabase, name: DatasetName, meta: DatasetMeta, rows: number) {
  const values = { origin: meta.origin, sourceDate: meta.sourceDate, updatedAt: now(), rows, lastError: null }
  db.insert(lookupDatasets)
    .values({ name, ...values, lastAttempt: values.updatedAt })
    .onConflictDoUpdate({ target: lookupDatasets.name, set: { ...values, lastAttempt: values.updatedAt } })
    .run()
}

export function recordFailure({ db }: AppDatabase, name: DatasetName, message: string, at = now()): void {
  const updated = db
    .update(lookupDatasets)
    .set({ lastError: message, lastAttempt: at })
    .where(eq(lookupDatasets.name, name))
    .run()
  if (updated.changes === 0)
    db.insert(lookupDatasets)
      .values({
        name,
        origin: 'download',
        sourceDate: '',
        updatedAt: '',
        rows: 0,
        lastError: message,
        lastAttempt: at,
      })
      .run()
}

export function datasetRows({ db }: AppDatabase, name: DatasetName) {
  return db.select().from(lookupDatasets).where(eq(lookupDatasets.name, name)).get() ?? null
}

/**
 * Dati derivati da entrambe le fonti: CAP dei comuni (da IndicePA) e testo di ricerca degli uffici (con il nome
 * del comune, da ISTAT). Si ricalcolano dopo ogni aggiornamento, di una fonte o dell'altra.
 */
function rebuildDerived({ db, sqlite }: AppDatabase) {
  const entities = db
    .select({
      category: paEntities.category,
      cadastralCode: paEntities.cadastralCode,
      postalCode: paEntities.postalCode,
    })
    .from(paEntities)
    .all()
  const offices = db
    .select({ cadastralCode: paOffices.cadastralCode, postalCode: paOffices.postalCode })
    .from(paOffices)
    .all()
  const caps = municipalityPostalCodes(entities, offices)
  const towns = db
    .select({ code: municipalities.cadastralCode, name: municipalities.name })
    .from(municipalities)
    .all()
  // Aggiornamenti in blocco con istruzioni preparate: decine di migliaia di righe in una transazione.
  const setCap = sqlite.prepare(
    'UPDATE municipalities SET postal_code = ?, multiple_postal_codes = ? WHERE cadastral_code = ?',
  )
  for (const t of towns) {
    const c = caps.get(t.code)
    setCap.run(c?.postalCode ?? '', c?.multiple ? 1 : 0, t.code)
  }

  const townName = new Map(towns.map((t) => [t.code, t.name]))
  const setSearch = sqlite.prepare('UPDATE pa_offices SET search = ? WHERE office_code = ?')
  for (const o of db.select().from(paOffices).all())
    setSearch.run(officeSearch(o, townName.get(o.cadastralCode) ?? ''), o.officeCode)
}

const officeSearch = (o: PaOfficeRow, city: string) =>
  normalizeSearch(
    [o.entityName, o.officeName, city, o.taxCode, o.officeCode.toLowerCase(), o.entityCode].join(' '),
  )

export function replaceMunicipalities(database: AppDatabase, rows: MunicipalityRow[], meta: DatasetMeta) {
  database.sqlite
    .transaction(() => {
      database.db.delete(municipalities).run()
      const insert = database.db
        .insert(municipalities)
        .values({
          cadastralCode: sql.placeholder('cadastralCode'),
          istatCode: sql.placeholder('istatCode'),
          name: sql.placeholder('name'),
          province: sql.placeholder('province'),
          region: sql.placeholder('region'),
          search: sql.placeholder('search'),
        })
        .onConflictDoNothing()
        .prepare()
      for (const r of rows) insert.run({ ...r, search: normalizeSearch(r.name) })
      rebuildDerived(database)
      recordDataset(database, 'istat', meta, rows.length)
    })
    .immediate()
}

export function replacePa(
  database: AppDatabase,
  entities: PaEntityRow[],
  offices: PaOfficeRow[],
  meta: DatasetMeta,
) {
  database.sqlite
    .transaction(() => {
      const { db } = database
      db.delete(paEntities).run()
      db.delete(paOffices).run()
      const insertEntity = db
        .insert(paEntities)
        .values({
          code: sql.placeholder('code'),
          name: sql.placeholder('name'),
          taxCode: sql.placeholder('taxCode'),
          category: sql.placeholder('category'),
          cadastralCode: sql.placeholder('cadastralCode'),
          postalCode: sql.placeholder('postalCode'),
          address: sql.placeholder('address'),
          pec: sql.placeholder('pec'),
        })
        .onConflictDoNothing()
        .prepare()
      for (const e of entities) insertEntity.run({ ...e })
      const insertOffice = db
        .insert(paOffices)
        .values({
          officeCode: sql.placeholder('officeCode'),
          entityCode: sql.placeholder('entityCode'),
          entityName: sql.placeholder('entityName'),
          officeName: sql.placeholder('officeName'),
          taxCode: sql.placeholder('taxCode'),
          cadastralCode: sql.placeholder('cadastralCode'),
          postalCode: sql.placeholder('postalCode'),
          address: sql.placeholder('address'),
          pec: sql.placeholder('pec'),
          invoicingSince: sql.placeholder('invoicingSince'),
          search: '',
        })
        .onConflictDoNothing()
        .prepare()
      for (const o of offices) insertOffice.run({ ...o })
      rebuildDerived(database)
      recordDataset(database, 'indicepa', meta, entities.length + offices.length)
    })
    .immediate()
}

// --- Ricerche ---

export interface MunicipalityHit {
  name: string
  province: string
  postalCode: string
  multiplePostalCodes: boolean
}

/** Comuni il cui nome comincia con il testo, poi quelli che lo contengono; senza badare agli accenti. */
export function searchMunicipalities({ db }: AppDatabase, term: string, limit = 10): MunicipalityHit[] {
  const n = normalizeSearch(term)
  if (!n) return []
  const starts = `${escapeLike(n)}%`
  const contains = `%${escapeLike(n)}%`
  return db
    .select({
      name: municipalities.name,
      province: municipalities.province,
      postalCode: municipalities.postalCode,
      multiplePostalCodes: municipalities.multiplePostalCodes,
    })
    .from(municipalities)
    .where(sql`${municipalities.search} LIKE ${contains} ESCAPE '\\'`)
    .orderBy(
      sql`${municipalities.search} = ${n} DESC`,
      sql`${municipalities.search} LIKE ${starts} ESCAPE '\\' DESC`,
      sql`length(${municipalities.name})`,
      municipalities.name,
    )
    .limit(limit)
    .all()
}

/** Comune per nome esatto (senza accenti): per il CAP e la provincia di un indirizzo già scritto. */
export function municipalityByName(database: AppDatabase, name: string): MunicipalityHit | null {
  const hit = searchMunicipalities(database, name, 1)[0]
  return hit && normalizeSearch(hit.name) === normalizeSearch(name) ? hit : null
}

export interface PaOfficeHit {
  officeCode: string
  officeName: string
  entityName: string
  taxCode: string
  address: string
  postalCode: string
  city: string
  province: string
  pec: string
  invoicingSince: string
}

/** Uffici PA: ogni parola scritta deve comparire in ente, ufficio, comune, codice fiscale o codice ufficio. */
export function searchPaOffices({ db }: AppDatabase, term: string, limit = 25): PaOfficeHit[] {
  const tokens = normalizeSearch(term).split(' ').filter(Boolean).slice(0, 8)
  if (!tokens.length) return []
  const first = tokens[0] as string
  const conditions = tokens.map((t) => sql`${paOffices.search} LIKE ${`%${escapeLike(t)}%`} ESCAPE '\\'`)
  return db
    .select({
      officeCode: paOffices.officeCode,
      officeName: paOffices.officeName,
      entityName: paOffices.entityName,
      taxCode: paOffices.taxCode,
      address: paOffices.address,
      postalCode: paOffices.postalCode,
      city: sql<string>`COALESCE(${municipalities.name}, '')`,
      province: sql<string>`COALESCE(${municipalities.province}, '')`,
      // La PEC dell'ente (SPECS §6); quella dell'ufficio se l'ente non ne ha.
      pec: sql<string>`COALESCE(NULLIF(${paEntities.pec}, ''), ${paOffices.pec})`,
      invoicingSince: paOffices.invoicingSince,
    })
    .from(paOffices)
    .leftJoin(municipalities, eq(municipalities.cadastralCode, paOffices.cadastralCode))
    .leftJoin(paEntities, eq(paEntities.code, paOffices.entityCode))
    .where(sql.join(conditions, sql` AND `))
    .orderBy(
      sql`${paOffices.officeCode} = ${first.toUpperCase()} DESC`,
      sql`${paOffices.search} LIKE ${`${escapeLike(first)}%`} ESCAPE '\\' DESC`,
      paOffices.entityName,
      paOffices.officeName,
    )
    .limit(limit)
    .all()
}

/** Ente PA con questo codice fiscale (o partita IVA, spesso uguale): per suggerire il tipo "PA". */
export function paEntityByTaxCode({ db }: AppDatabase, taxCode: string): { name: string } | null {
  if (!taxCode) return null
  return (
    db
      .select({ name: paEntities.name })
      .from(paEntities)
      .where(eq(paEntities.taxCode, taxCode.toUpperCase()))
      .get() ?? null
  )
}
