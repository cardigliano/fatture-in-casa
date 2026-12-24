// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { procedures } from '@fic/shared'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createCore, type Core } from '../src/core'
import { LATEST_SCHEMA_VERSION } from '../src/db/migrations'
import { openDatabase } from '../src/db/connection'

const KEY = 'a'.repeat(64)
const dirs: string[] = []
const cores: Core[] = []
function tmp() {
  const d = mkdtempSync(join(tmpdir(), 'fic-core-'))
  dirs.push(d)
  return d
}
function core(dir = tmp(), key: string | undefined = KEY) {
  const c = createCore({ dbPath: join(dir, 'test.db'), dbKey: key, dataDir: dir, appVersion: '0.0.0-test' })
  cores.push(c)
  return c
}
afterEach(() => {
  cores.splice(0).forEach((c) => c.close())
  dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true }))
})

describe('core', () => {
  it('apre un database cifrato e applica le migrazioni', async () => {
    const info = procedures['system.info'].output.parse(await core().call('system.info', undefined))
    expect(info.schemaVersion).toBe(LATEST_SCHEMA_VERSION)
    expect(info.dbEncrypted).toBe(true)
  })

  it('rifiuta una chiave sbagliata', () => {
    const dir = tmp()
    core(dir).close()
    cores.length = 0
    expect(() => openDatabase({ path: join(dir, 'test.db'), key: 'b'.repeat(64) })).toThrow()
  })

  it('il file cifrato non contiene testo in chiaro', async () => {
    const dir = tmp()
    const c = core(dir)
    await c.call('system.info', undefined)
    c.close()
    cores.length = 0
    const { readFileSync } = await import('node:fs')
    expect(readFileSync(join(dir, 'test.db')).includes('CREATE TABLE')).toBe(false)
  })

  it('profilo azienda assente al primo avvio', async () => {
    expect(await core().call('company.profile', undefined)).toBeNull()
  })

  it('panoramica valida secondo il contratto', async () => {
    const out = await core().call('todo.overview', { year: 2026 })
    expect(procedures['todo.overview'].output.parse(out).year.year).toBe(2026)
  })

  it('rifiuta procedure sconosciute e input non validi', async () => {
    const c = core()
    await expect(c.call('nope', undefined)).rejects.toThrow('Procedura sconosciuta')
    await expect(c.call('todo.overview', { year: 'x' })).rejects.toThrow('Dati non validi')
  })
})
