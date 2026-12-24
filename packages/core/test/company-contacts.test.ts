// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { EMPTY_COMPANY, EMPTY_CONTACT, type Contact, type ContactListResult } from '@fic/shared'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createCore, type Core } from '../src/core'
import { ValidationError } from '../src/errors'

let dir: string
let core: Core
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'fic-core-'))
  core = createCore({ dbPath: join(dir, 't.db'), dataDir: dir, appVersion: 'test' })
})
afterEach(() => {
  core.close()
  rmSync(dir, { recursive: true, force: true })
})

const call = <T>(m: string, p?: unknown) => core.call(m, p) as Promise<T>
const company = { ...EMPTY_COMPANY, name: 'Studio Esempio', vatNumber: 'IT 01234567897', city: 'Milano' }

describe('azienda', () => {
  it('salva, normalizza e rilegge', async () => {
    const saved = await call<{ vatNumber: string; city: string }>('company.save', company)
    expect(saved.vatNumber).toBe('01234567897')
    expect(await call('company.get')).toMatchObject({ name: 'Studio Esempio', city: 'Milano' })
    expect(await call('company.profile')).toEqual({
      name: 'Studio Esempio',
      activityType: 'professional',
      taxRegime: 'RF01',
    })
  })

  it('aggiorna la stessa riga', async () => {
    await call('company.save', company)
    await call('company.save', { ...company, taxRegime: 'RF19', featureOverrides: { selfInvoices: false } })
    expect(await call('company.get')).toMatchObject({
      taxRegime: 'RF19',
      featureOverrides: { selfInvoices: false },
    })
  })

  it('rifiuta dati non validi con il dettaglio dei campi', async () => {
    const err = await core
      .call('company.save', { ...company, vatNumber: '01234567890' })
      .catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ValidationError)
    expect((err as ValidationError).issues).toEqual([
      { path: 'vatNumber', message: expect.stringContaining('Partita IVA') },
    ])
  })
})

describe('anagrafiche', () => {
  const rossi = { ...EMPTY_CONTACT, name: 'Rossi Impianti srl', vatNumber: '01234567897', city: 'Torino' }
  const bianchi = {
    ...EMPTY_CONTACT,
    type: 'person' as const,
    firstName: 'Anna',
    lastName: 'Bianchi',
    taxCode: 'RSSMRA85T10A562S',
    city: 'Bari',
    isCustomer: false,
    isSupplier: true,
  }

  it('crea, cerca, ordina, filtra e pagina', async () => {
    await call('contacts.create', rossi)
    await call('contacts.create', bianchi)
    for (let i = 0; i < 30; i++)
      await call('contacts.create', { ...rossi, name: `Cliente ${String(i).padStart(2, '0')}` })

    const all = await call<ContactListResult>('contacts.list', { pageSize: 10 })
    expect(all.total).toBe(32)
    expect(all.items.map((c) => c.displayName).slice(0, 2)).toEqual(['Anna Bianchi', 'Cliente 00'])

    const page4 = await call<ContactListResult>('contacts.list', { pageSize: 10, page: 4 })
    expect(page4.items.map((c) => c.displayName)).toEqual(['Cliente 29', 'Rossi Impianti srl'])

    const suppliers = await call<ContactListResult>('contacts.list', { role: 'suppliers' })
    expect(suppliers.items.map((c) => c.displayName)).toEqual(['Anna Bianchi'])

    expect((await call<ContactListResult>('contacts.list', { search: 'bari' })).total).toBe(1)
    expect((await call<ContactListResult>('contacts.list', { search: '0123456' })).total).toBe(31)
    expect((await call<ContactListResult>('contacts.list', { search: '100%' })).total).toBe(0)

    const byCity = await call<ContactListResult>('contacts.list', { sort: 'city', dir: 'desc', pageSize: 1 })
    expect(byCity.items[0]?.city).toBe('Torino')
  })

  it('aggiorna ed elimina (logicamente)', async () => {
    const c = await call<Contact>('contacts.create', rossi)
    const u = await call<Contact>('contacts.update', { id: c.id, data: { ...rossi, email: 'INFO@Rossi.it' } })
    expect(u.email).toBe('info@rossi.it')
    await call('contacts.delete', { id: c.id })
    expect((await call<ContactListResult>('contacts.list', {})).total).toBe(0)
    // Ancora leggibile, per i documenti che la usano.
    expect((await call<Contact>('contacts.get', { id: c.id })).deletedAt).not.toBeNull()
    await expect(call('contacts.update', { id: c.id, data: rossi })).rejects.toThrow('eliminata')
  })

  it('valida con le regole condivise', async () => {
    const err = (await core
      .call('contacts.create', { ...rossi, vatNumber: '' })
      .catch((e: unknown) => e)) as ValidationError
    expect(err.issues.map((i) => i.path)).toEqual(['vatNumber'])
    await expect(call('contacts.get', { id: 999 })).rejects.toThrow('non trovata')
  })
})
