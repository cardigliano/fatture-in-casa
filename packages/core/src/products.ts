// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import {
  Product,
  ProductSchema,
  type ProductInput,
  type ProductListQuery,
  type ProductListResult,
} from '@fic/shared'
import { asc, count, desc, eq, or, sql, type SQL } from 'drizzle-orm'
import type { AppDatabase } from './db/connection'
import { products } from './db/schema'
import { NotFoundError, now, ValidationError } from './errors'

function validate(input: unknown): ProductInput {
  const parsed = ProductSchema.safeParse(input)
  if (!parsed.success) throw ValidationError.from(parsed.error)
  return parsed.data
}

const SORTS = {
  name: sql`${products.name} COLLATE NOCASE`,
  // Il prezzo è un testo decimale esatto: il valore numerico serve solo per l'ordine.
  unitPrice: sql`CAST(${products.unitPrice} AS REAL)`,
} as const

/** Cerca nel nome e nella descrizione; escape dei caratteri jolly di LIKE. */
function searchCondition(search: string): SQL | undefined {
  const s = search.trim()
  if (!s) return undefined
  const pattern = `%${s.replace(/[\\%_]/g, (c) => `\\${c}`)}%`
  return or(
    sql`${products.name} LIKE ${pattern} ESCAPE '\\'`,
    sql`${products.description} LIKE ${pattern} ESCAPE '\\'`,
  )
}

export function listProducts({ db }: AppDatabase, query: Required<ProductListQuery>): ProductListResult {
  const where = searchCondition(query.search)
  const order = query.dir === 'desc' ? desc : asc
  const rows = db
    .select()
    .from(products)
    .where(where)
    .orderBy(order(SORTS[query.sort]), asc(products.id))
    .limit(query.pageSize)
    .offset((query.page - 1) * query.pageSize)
    .all()
  const total = db.select({ n: count() }).from(products).where(where).get()?.n ?? 0
  return { items: rows.map((r) => Product.parse(r)), total }
}

export function getProduct({ db }: AppDatabase, id: number): Product {
  const row = db.select().from(products).where(eq(products.id, id)).get()
  if (!row) throw new NotFoundError('Prodotto o servizio non trovato.')
  return Product.parse(row)
}

export function createProduct({ db }: AppDatabase, input: unknown): Product {
  const data = validate(input)
  const ts = now()
  return Product.parse(
    db
      .insert(products)
      .values({ ...data, createdAt: ts, updatedAt: ts })
      .returning()
      .get(),
  )
}

export function updateProduct(database: AppDatabase, id: number, input: unknown): Product {
  getProduct(database, id)
  const data = validate(input)
  database.db
    .update(products)
    .set({ ...data, updatedAt: now() })
    .where(eq(products.id, id))
    .run()
  return getProduct(database, id)
}

/** Eliminazione vera: le righe dei documenti hanno una copia dei dati e non puntano al prodotto. */
export function deleteProduct(database: AppDatabase, id: number): null {
  getProduct(database, id)
  database.db.delete(products).where(eq(products.id, id)).run()
  return null
}
