// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { productLineDescription, type Product, type ProductListResult } from '@fic/shared'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createCore, type Core } from '../src/core'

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
const add = (name: string, unitPrice: string, description = '') =>
  call<Product>('products.create', { name, description, unitPrice })

describe('prodotti e servizi', () => {
  it('crea, modifica ed elimina', async () => {
    const p = await add('  Consulenza   oraria ', '80.5', 'In sede')
    expect(p).toMatchObject({ name: 'Consulenza oraria', description: 'In sede', unitPrice: '80.5' })
    await call('products.update', {
      id: p.id,
      data: { name: 'Consulenza', description: '', unitPrice: '90' },
    })
    expect(await call('products.get', { id: p.id })).toMatchObject({ name: 'Consulenza', unitPrice: '90' })
    await call('products.delete', { id: p.id })
    await expect(call('products.get', { id: p.id })).rejects.toThrow('non trovato')
    await expect(call('products.delete', { id: p.id })).rejects.toThrow('non trovato')
  })

  it('richiede nome e prezzo valido', async () => {
    await expect(add(' ', '')).rejects.toMatchObject({
      issues: [{ path: 'name' }, { path: 'unitPrice' }],
    })
    await expect(add('A', 'dieci')).rejects.toMatchObject({ issues: [{ path: 'unitPrice' }] })
    await expect(add('A', '0.123456789')).rejects.toMatchObject({ issues: [{ path: 'unitPrice' }] })
  })

  it('cerca in nome e descrizione e ordina i prezzi come numeri', async () => {
    await add('sito web', '1000')
    await add('Dominio', '9.9', 'Rinnovo 100% annuale')
    await add('Assistenza', '80')
    const names = async (q: object) =>
      (await call<ProductListResult>('products.list', q)).items.map((p) => p.name)
    expect(await names({})).toEqual(['Assistenza', 'Dominio', 'sito web'])
    expect(await names({ sort: 'unitPrice', dir: 'desc' })).toEqual(['sito web', 'Assistenza', 'Dominio'])
    expect(await names({ search: '100%' })).toEqual(['Dominio'])
    expect(await call('products.list', { page: 2, pageSize: 2 })).toMatchObject({
      total: 3,
      items: [{ name: 'sito web' }],
    })
  })

  it('testo della riga: nome e descrizione, sempre entro il limite', () => {
    expect(productLineDescription({ name: 'Dominio', description: '' })).toBe('Dominio')
    expect(productLineDescription({ name: 'Dominio', description: 'Rinnovo' })).toBe('Dominio - Rinnovo')
    expect(
      productLineDescription({ name: 'x'.repeat(100), description: 'x'.repeat(850) }).length,
    ).toBeLessThanOrEqual(1000)
  })
})
