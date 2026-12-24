// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import {
  Contact,
  ContactSchema,
  type ContactInput,
  type ContactListQuery,
  type ContactListResult,
} from '@fic/shared'
import { and, asc, count, desc, eq, isNull, or, sql, type SQL, type SQLWrapper } from 'drizzle-orm'
import type { AppDatabase } from './db/connection'
import { contacts } from './db/schema'
import { NotFoundError, now, ValidationError } from './errors'

type Row = typeof contacts.$inferSelect

function toContact(r: Row): Contact {
  return Contact.parse({ ...r, displayName: r.displayName ?? '' })
}

function validate(input: unknown): ContactInput {
  const parsed = ContactSchema.safeParse(input)
  if (!parsed.success) throw ValidationError.from(parsed.error)
  return parsed.data
}

const SORTS = {
  name: sql`${contacts.displayName} COLLATE NOCASE`,
  city: sql`${contacts.city} COLLATE NOCASE`,
  vatNumber: contacts.vatNumber,
  createdAt: contacts.createdAt,
} as const

/** Cerca per nome, partita IVA, codice fiscale o comune; escape dei caratteri jolly di LIKE. */
function searchCondition(search: string): SQL | undefined {
  const s = search.trim()
  if (!s) return undefined
  const pattern = `%${s.replace(/[\\%_]/g, (c) => `\\${c}`)}%`
  const like = (col: SQLWrapper) => sql`${col} LIKE ${pattern} ESCAPE '\\'`
  return or(
    like(sql`${contacts.displayName}`),
    like(contacts.vatNumber),
    like(contacts.taxCode),
    like(contacts.city),
    like(contacts.email),
  )
}

export function listContacts({ db }: AppDatabase, query: Required<ContactListQuery>): ContactListResult {
  const where = and(
    isNull(contacts.deletedAt),
    query.role === 'customers' ? eq(contacts.isCustomer, true) : undefined,
    query.role === 'suppliers' ? eq(contacts.isSupplier, true) : undefined,
    searchCondition(query.search),
  )
  const order = query.dir === 'desc' ? desc : asc
  const rows = db
    .select()
    .from(contacts)
    .where(where)
    .orderBy(order(SORTS[query.sort]), asc(contacts.id))
    .limit(query.pageSize)
    .offset((query.page - 1) * query.pageSize)
    .all()
  const total = db.select({ n: count() }).from(contacts).where(where).get()?.n ?? 0
  return { items: rows.map(toContact), total }
}

/** Restituisce anche le anagrafiche eliminate: restano visibili nei documenti che le usano. */
export function getContact({ db }: AppDatabase, id: number): Contact {
  const row = db.select().from(contacts).where(eq(contacts.id, id)).get()
  if (!row) throw new NotFoundError('Anagrafica non trovata.')
  return toContact(row)
}

export function createContact(database: AppDatabase, input: unknown): Contact {
  const data = validate(input)
  const ts = now()
  const row = database.db
    .insert(contacts)
    .values({ ...data, createdAt: ts, updatedAt: ts })
    .returning()
    .get()
  return toContact(row)
}

export function updateContact(database: AppDatabase, id: number, input: unknown): Contact {
  const existing = getContact(database, id)
  if (existing.deletedAt) throw new NotFoundError("L'anagrafica è stata eliminata.")
  const data = validate(input)
  const row = database.db
    .update(contacts)
    .set({ ...data, updatedAt: now() })
    .where(eq(contacts.id, id))
    .returning()
    .get()
  return toContact(row as Row)
}

export function deleteContact(database: AppDatabase, id: number): null {
  getContact(database, id)
  database.db
    .update(contacts)
    .set({ deletedAt: now() })
    .where(and(eq(contacts.id, id), isNull(contacts.deletedAt)))
    .run()
  return null
}
