// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { EMPTY_COMPANY, EMPTY_CONTACT, procedures, type BackupSettings } from '@fic/shared'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  backupsToDelete,
  generateRecoveryKey,
  listBackupFiles,
  normalizeRecoveryKey,
} from '../src/backup/backup'
import { createCore, type Core } from '../src/core'

const KEY = 'a'.repeat(64)
let root: string
let dataDir: string
let folder: string
let core: Core
const call = <T>(m: string, p?: unknown) => core.call(m, p) as Promise<T>

function open(dir = dataDir, key = KEY) {
  core = createCore({
    dbPath: join(dir, 'fatture-in-casa.db'),
    dbKey: key,
    dataDir: dir,
    appVersion: '1.2.3',
  })
  return core
}

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'fic-backup-'))
  dataDir = join(root, 'dati')
  folder = join(root, 'backup')
  mkdirSync(dataDir)
  mkdirSync(folder)
  open()
  await call('company.save', { ...EMPTY_COMPANY, name: 'Studio Esempio srl', vatNumber: '01234567897' })
  await call('contacts.create', { ...EMPTY_CONTACT, name: 'Cliente Uno srl', vatNumber: '09876543217' })
  // Un file originale importato, che deve viaggiare con il backup.
  mkdirSync(join(dataDir, 'files', 'originals'), { recursive: true })
  writeFileSync(join(dataDir, 'files', 'originals', 'IT01234567897_00001.xml'), '<FatturaElettronica/>')
})
afterEach(() => {
  core.close()
  rmSync(root, { recursive: true, force: true })
})

describe('chiave di recupero', () => {
  it('6 gruppi di 4 caratteri senza lettere ambigue', () => {
    const k = generateRecoveryKey()
    expect(k).toMatch(/^([0-9A-HJKMNP-TV-Z]{4}-){5}[0-9A-HJKMNP-TV-Z]{4}$/)
    expect(new Set(Array.from({ length: 20 }, generateRecoveryKey)).size).toBe(20)
  })

  it('accetta la chiave scritta a mano: minuscole, spazi, O al posto di 0', () => {
    expect(normalizeRecoveryKey('abcd efgh jkmn pqrs tvwx yz01')).toBe('ABCD-EFGH-JKMN-PQRS-TVWX-YZ01')
    expect(normalizeRecoveryKey('ABCD-EFGH-JKMN-PQRS-TVWX-YZOI')).toBe('ABCD-EFGH-JKMN-PQRS-TVWX-YZ01')
    expect(normalizeRecoveryKey('troppo corta')).toBeNull()
  })
})

describe('conservazione dei backup automatici', () => {
  const file = (iso: string, kind: 'auto' | 'manual' = 'auto') => ({
    fileName: iso,
    path: iso,
    createdAt: new Date(iso).toISOString(),
    size: 1,
    kind,
  })

  it('tiene il più recente di ogni giorno e di ogni mese; i manuali mai cancellati', () => {
    const files = [
      file('2026-12-19T10:00:00'),
      file('2026-12-19T08:00:00'),
      file('2026-12-18T08:00:00'),
      file('2026-12-17T08:00:00'),
      file('2026-11-30T08:00:00'),
      file('2026-11-02T08:00:00'),
      file('2026-10-15T08:00:00'),
      file('2026-09-01T08:00:00', 'manual'),
    ]
    const removed = backupsToDelete(files, 2, 2).map((f) => f.fileName)
    // Giorni: 19 (10:00) e 18. Mesi: dicembre (19 alle 10) e novembre (30).
    expect(removed).toEqual([
      '2026-12-19T08:00:00',
      '2026-12-17T08:00:00',
      '2026-11-02T08:00:00',
      '2026-10-15T08:00:00',
    ])
  })
})

describe('backup e ripristino', () => {
  it('senza cartella lo stato è "da impostare" e Cose da fare lo dice', async () => {
    const s = await call<BackupSettings>('backup.settings')
    expect(s.state).toBe('not_configured')
    const todo = await call<{ items: { kind: string; title: string }[] }>('todo.overview', { year: 2026 })
    expect(todo.items.at(-1)).toMatchObject({ kind: 'backup', title: 'Imposta il backup automatico' })
  })

  it('rifiuta una cartella dentro i dati dell’app o inesistente', async () => {
    const save = (f: string) =>
      call('backup.save', { enabled: true, folder: f, keepDaily: 30, keepMonthly: 12 })
    await expect(save(join(dataDir, 'copie'))).rejects.toThrow()
    await expect(save(join(root, 'non-esiste'))).rejects.toThrow(/non esiste/)
    await expect(save('relativa')).rejects.toThrow()
  })

  it('backup cifrato: nessun dato in chiaro, si apre con la chiave di recupero e si ripristina al riavvio', async () => {
    await call('backup.save', { enabled: true, folder, keepDaily: 30, keepMonthly: 12 })
    const s = procedures['backup.settings'].output.parse(await call('backup.run'))
    expect(s.state).toBe('ok')
    expect(s.files).toHaveLength(1)
    expect(s.files[0]!.kind).toBe('manual')
    const path = s.files[0]!.path
    const bytes = readFileSync(path)
    expect(bytes.includes('Cliente Uno')).toBe(false)
    expect(bytes.includes('FatturaElettronica')).toBe(false)
    // Nessun file temporaneo lasciato in giro.
    expect(readdirSync(folder)).toEqual([s.files[0]!.fileName])
    expect(readdirSync(join(dataDir, 'tmp'))).toEqual([])

    // Sullo stesso computer basta la chiave salvata.
    const inspected = procedures['backup.inspect'].output.parse(
      await call('backup.inspect', { path, secret: null }),
    )
    expect(inspected).toMatchObject({
      status: 'ok',
      backup: {
        companyName: 'Studio Esempio srl',
        contacts: 1,
        files: 1,
        appVersion: '1.2.3',
        kind: 'manual',
      },
    })

    // Dopo il backup si aggiunge un cliente: il ripristino lo fa sparire.
    await call('contacts.create', { ...EMPTY_CONTACT, name: 'Cliente Due srl', vatNumber: '09876543217' })
    rmSync(join(dataDir, 'files'), { recursive: true })
    await call('backup.restore', { path, secret: null })
    core.close()

    open()
    const list = await call<{ items: { name: string }[] }>('contacts.list', {})
    expect(list.items.map((c) => c.name)).toEqual(['Cliente Uno srl'])
    expect(readFileSync(join(dataDir, 'files', 'originals', 'IT01234567897_00001.xml'), 'utf8')).toBe(
      '<FatturaElettronica/>',
    )
    // I dati sostituiti restano da parte; il registro dice che il ripristino è completo.
    expect(readdirSync(dataDir).some((f) => f.startsWith('prima-del-ripristino-'))).toBe(true)
    const log = await call<{ items: { action: string; details: string }[] }>('activity.list', {})
    expect(log.items[0]).toMatchObject({ action: 'backup.restore' })
    expect(log.items[0]!.details).toMatch(/Ripristino completato/)
  })

  it('su un altro computer: serve la chiave di recupero; una chiave sbagliata non apre nulla', async () => {
    await call('backup.save', { enabled: true, folder, keepDaily: 30, keepMonthly: 12 })
    const { key } = await call<{ key: string }>('backup.recoveryKey')
    const path = (await call<BackupSettings>('backup.run')).files[0]!.path
    core.close()

    // Nuovo computer: altra cartella dati, altra chiave del database, nessuna azienda.
    const other = join(root, 'nuovo')
    mkdirSync(other)
    open(other, 'b'.repeat(64))
    expect(await call('backup.inspect', { path, secret: null })).toEqual({
      status: 'needs_secret',
      wrongSecret: false,
    })
    expect(await call('backup.inspect', { path, secret: 'AAAA-BBBB-CCCC-DDDD-EEEE-FFFF' })).toEqual({
      status: 'needs_secret',
      wrongSecret: true,
    })
    // Scritta a mano, minuscola e con spazi.
    const handwritten = key.toLowerCase().replace(/-/g, ' ')
    expect(await call('backup.inspect', { path, secret: handwritten })).toMatchObject({ status: 'ok' })
    await call('backup.restore', { path, secret: handwritten })
    core.close()

    open(other, 'b'.repeat(64))
    expect(await call<{ name: string } | null>('company.profile')).toMatchObject({
      name: 'Studio Esempio srl',
    })
  })

  it('archivio per un altro computer con password: almeno 10 caratteri', async () => {
    const target = join(root, 'trasferimento')
    await expect(call('backup.export', { path: target, password: 'corta' })).rejects.toThrow(/10 caratteri/)
    const out = await call<{ path: string; size: number }>('backup.export', {
      path: target,
      password: 'una password lunga',
    })
    expect(out.path).toBe(`${target}.ficbackup`)
    expect(existsSync(out.path)).toBe(true)
    expect(await call('backup.inspect', { path: out.path, secret: null })).toMatchObject({
      status: 'needs_secret',
    })
    expect(await call('backup.inspect', { path: out.path, secret: 'una password lunga' })).toMatchObject({
      status: 'ok',
      backup: { kind: 'transfer' },
    })
  })

  it('conferma della chiave di recupero: va riscritta uguale', async () => {
    const { key } = await call<{ key: string }>('backup.recoveryKey')
    await expect(call('backup.confirmRecoveryKey', { key: 'sbagliata' })).rejects.toThrow(/non corrisponde/)
    const s = await call<BackupSettings>('backup.confirmRecoveryKey', { key: key.toLowerCase() })
    expect(s.recoveryKeyConfirmed).toBe(true)
  })

  it('elenca solo i file di backup con il nome giusto', () => {
    writeFileSync(join(folder, 'fatture-in-casa-2026-12-01-0930.ficbackup'), 'x')
    writeFileSync(join(folder, 'fatture-in-casa-2026-12-02-0930-manuale.ficbackup'), 'x')
    writeFileSync(join(folder, 'altro.ficbackup'), 'x')
    expect(listBackupFiles(folder).map((f) => [f.fileName, f.kind])).toEqual([
      ['fatture-in-casa-2026-12-02-0930-manuale.ficbackup', 'manual'],
      ['fatture-in-casa-2026-12-01-0930.ficbackup', 'auto'],
    ])
  })
})
