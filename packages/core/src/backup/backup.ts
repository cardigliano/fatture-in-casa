// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import {
  BACKUP_OLD_DAYS,
  TRANSFER_PASSWORD_MIN,
  type BackupFile,
  type BackupInspection,
  type BackupInspectResult,
  type BackupSettings,
} from '@fic/shared'
import Database from 'better-sqlite3'
import { eq } from 'drizzle-orm'
import { randomBytes, randomUUID } from 'node:crypto'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { localDate } from '../dates'
import { schemaVersion, type AppDatabase } from '../db/connection'
import { LATEST_SCHEMA_VERSION } from '../db/migrations'
import { backupSettings, company } from '../db/schema'
import { BadRequestError, now, ValidationError } from '../errors'
import { recordRun } from '../scheduled'

/**
 * Backup. Un file di backup è un database SQLite cifrato che contiene tutto: i dati (copiati a caldo
 * con VACUUM INTO) e i file originali delle fatture. Si apre con la chiave di recupero (backup automatici e
 * manuali) o con una password scelta dall'utente (archivio per un altro computer): niente esce mai in chiaro,
 * neanche in una cartella sincronizzata nel cloud.
 *
 * Il ripristino si prepara in una cartella accanto ai dati e si completa al riavvio, prima di aprire il
 * database; i dati sostituiti restano in una cartella "prima-del-ripristino".
 */

export const BACKUP_EXTENSION = '.ficbackup'
const NAME = /^fatture-in-casa-(\d{4})-(\d{2})-(\d{2})-(\d{2})(\d{2})(-manuale)?\.ficbackup$/
const MANIFEST_TABLE = 'fic_backup_manifest'
const FILES_TABLE = 'fic_backup_files'
const PENDING_DIR = 'ripristino-in-corso'
const READY_FILE = 'PRONTO'
const RETRY_AFTER_ERROR_MS = 60 * 60_000
const TICK_MS = 30 * 60_000

type Row = typeof backupSettings.$inferSelect
type Kind = 'auto' | 'manual' | 'transfer'

export interface BackupDeps {
  database: AppDatabase
  /** Chiave del database (64 cifre esadecimali); assente solo in sviluppo e nei test senza cifratura. */
  dbKey: string | undefined
  dataDir: string
  appVersion: string
  now?: () => Date
  log?: (message: string) => void
}

// --- Chiave di recupero ---

/** Alfabeto Crockford: niente I, L, O, U, che si confondono scrivendo a mano. */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'

/** 6 gruppi di 4 caratteri, 120 bit: "7K2Q-M9XD-…". */
export function generateRecoveryKey(): string {
  const bytes = randomBytes(24)
  const chars = [...bytes].map((b) => ALPHABET[b % 32]).join('')
  return chars.match(/.{4}/g)!.join('-')
}

/** Ripulisce una chiave scritta a mano: maiuscole, senza spazi né trattini, O→0 e I/L→1. */
export function normalizeRecoveryKey(input: string): string | null {
  const clean = input.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1')
  if (!/^[0-9A-HJKMNP-TV-Z]{24}$/.test(clean)) return null
  return clean.match(/.{4}/g)!.join('-')
}

// --- Apertura dei file cifrati ---

const quote = (s: string) => `'${s.replace(/'/g, "''")}'`

function openEncrypted(path: string, key: { hex: string } | { passphrase: string } | null, readonly = false) {
  const db = new Database(path, { readonly, fileMustExist: true })
  try {
    if (key) {
      db.pragma(`cipher='sqlcipher'`)
      db.pragma('legacy=4')
      db.pragma('hex' in key ? `key="x'${key.hex}'"` : `key=${quote(key.passphrase)}`)
    }
    db.prepare('SELECT count(*) FROM sqlite_master').get()
    return db
  } catch (err) {
    db.close()
    throw err
  }
}

function rekey(db: Database.Database, key: { hex: string } | { passphrase: string } | null): void {
  if (!key) db.pragma(`rekey=''`)
  else if ('hex' in key) db.pragma(`rekey="x'${key.hex}'"`)
  else db.pragma(`rekey=${quote(key.passphrase)}`)
}

function readManifest(db: Database.Database): Record<string, string> {
  const rows = db.prepare(`SELECT key, value FROM ${MANIFEST_TABLE}`).all() as {
    key: string
    value: string
  }[]
  const m = Object.fromEntries(rows.map((r) => [r.key, r.value]))
  if (m['format'] !== 'fatture-in-casa-backup') throw new Error('Non è un backup di Fatture in Casa.')
  return m
}

/** Tutti i file sotto una cartella, con il percorso relativo (barre "/" anche su Windows). */
function walk(root: string, dir = root): { rel: string; abs: string }[] {
  if (!existsSync(dir)) return []
  const out: { rel: string; abs: string }[] = []
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const abs = join(dir, e.name)
    if (e.isDirectory()) out.push(...walk(root, abs))
    else if (e.isFile()) out.push({ rel: relative(root, abs).split(sep).join('/'), abs })
  }
  return out
}

function backupName(d: Date, kind: 'auto' | 'manual'): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `fatture-in-casa-${localDate(d)}-${pad(d.getHours())}${pad(d.getMinutes())}${
    kind === 'manual' ? '-manuale' : ''
  }${BACKUP_EXTENSION}`
}

/** Elenco dei backup in una cartella, dal più recente. */
export function listBackupFiles(folder: string | null): BackupFile[] {
  if (!folder || !existsSync(folder)) return []
  let names: string[]
  try {
    names = readdirSync(folder)
  } catch {
    return []
  }
  const out: BackupFile[] = []
  for (const fileName of names) {
    const m = NAME.exec(fileName)
    if (!m) continue
    const [, y, mo, d, h, mi, manual] = m
    try {
      const path = join(folder, fileName)
      out.push({
        fileName,
        path,
        createdAt: new Date(+y!, +mo! - 1, +d!, +h!, +mi!).toISOString(),
        size: statSync(path).size,
        kind: manual ? 'manual' : 'auto',
      })
    } catch {
      // File sparito nel frattempo (sincronizzazione in corso): si salta.
    }
  }
  return out.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.fileName.localeCompare(a.fileName))
}

/**
 * Backup automatici da tenere: il più recente di ciascuno degli ultimi keepDaily giorni e di ciascuno degli
 * ultimi keepMonthly mesi. I backup manuali non si cancellano mai.
 */
export function backupsToDelete(files: BackupFile[], keepDaily: number, keepMonthly: number): BackupFile[] {
  const auto = files.filter((f) => f.kind === 'auto')
  const keep = new Set<string>()
  const days = new Set<string>()
  const months = new Set<string>()
  for (const f of auto) {
    const day = localDate(new Date(f.createdAt))
    if (!days.has(day) && days.size < keepDaily) {
      days.add(day)
      keep.add(f.fileName)
    }
    const month = day.slice(0, 7)
    if (!months.has(month) && months.size < keepMonthly) {
      months.add(month)
      keep.add(f.fileName)
    }
  }
  if (auto[0]) keep.add(auto[0].fileName)
  return auto.filter((f) => !keep.has(f.fileName))
}

// --- Ripristino al riavvio ---

/**
 * Da chiamare prima di aprire il database: se un ripristino è pronto, mette da parte i dati attuali e porta al
 * loro posto quelli del backup. Restituisce la cartella con i dati sostituiti, o null se non c'era nulla da fare.
 */
export function applyPendingRestore(dataDir: string, dbPath: string): string | null {
  const pending = join(dataDir, PENDING_DIR)
  if (!existsSync(join(pending, READY_FILE)) || !existsSync(join(pending, 'database.db'))) return null
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const keep = join(dataDir, `prima-del-ripristino-${stamp}`)
  mkdirSync(keep, { recursive: true })
  for (const suffix of ['', '-wal', '-shm']) {
    const f = `${dbPath}${suffix}`
    if (existsSync(f)) renameSync(f, join(keep, `database.db${suffix}`))
  }
  const files = join(dataDir, 'files')
  if (existsSync(files)) renameSync(files, join(keep, 'files'))
  renameSync(join(pending, 'database.db'), dbPath)
  if (existsSync(join(pending, 'files'))) renameSync(join(pending, 'files'), files)
  rmSync(pending, { recursive: true, force: true })
  return keep
}

// --- Servizio ---

export class BackupService {
  private timer: ReturnType<typeof setInterval> | null = null
  private firstTimer: ReturnType<typeof setTimeout> | null = null
  private running: Promise<void> | null = null

  constructor(private readonly deps: BackupDeps) {}

  private get db() {
    return this.deps.database.db
  }

  private clock(): Date {
    return this.deps.now?.() ?? new Date()
  }

  private row(): Row {
    const existing = this.db.select().from(backupSettings).where(eq(backupSettings.id, 1)).get()
    if (existing) return existing
    const created = { id: 1, recoveryKey: generateRecoveryKey(), updatedAt: now() }
    this.db.insert(backupSettings).values(created).onConflictDoNothing().run()
    return this.db.select().from(backupSettings).where(eq(backupSettings.id, 1)).get() as Row
  }

  private update(values: Partial<Omit<Row, 'id'>>): void {
    this.row()
    this.db
      .update(backupSettings)
      .set({ ...values, updatedAt: now() })
      .where(eq(backupSettings.id, 1))
      .run()
  }

  private state(r: Row): BackupSettings['state'] {
    if (!r.enabled) return 'disabled'
    if (!r.folder) return 'not_configured'
    if (r.lastError && (!r.lastBackupAt || (r.lastErrorAt ?? '') > r.lastBackupAt)) return 'error'
    if (!r.lastBackupAt) return 'old'
    const age = this.clock().getTime() - Date.parse(r.lastBackupAt)
    return age > BACKUP_OLD_DAYS * 86_400_000 ? 'old' : 'ok'
  }

  /** Vero se oggi non c'è ancora un backup automatico (e non c'è stato un errore nell'ultima ora). */
  isDue(r = this.row()): boolean {
    if (!r.enabled || !r.folder) return false
    const at = this.clock()
    if (r.lastError && r.lastErrorAt && at.getTime() - Date.parse(r.lastErrorAt) < RETRY_AFTER_ERROR_MS)
      return false
    return !r.lastBackupAt || localDate(new Date(r.lastBackupAt)) !== localDate(at)
  }

  private nextBackupAt(r: Row): string | null {
    if (!r.enabled || !r.folder) return null
    const at = this.clock()
    if (this.isDue(r)) return new Date(at.getTime() + 60_000).toISOString()
    if (r.lastError && r.lastErrorAt && (!r.lastBackupAt || r.lastErrorAt > r.lastBackupAt))
      return new Date(Date.parse(r.lastErrorAt) + RETRY_AFTER_ERROR_MS).toISOString()
    return new Date(at.getFullYear(), at.getMonth(), at.getDate() + 1).toISOString()
  }

  settings(): BackupSettings {
    const r = this.row()
    return {
      enabled: r.enabled,
      folder: r.folder,
      keepDaily: r.keepDaily,
      keepMonthly: r.keepMonthly,
      recoveryKeyConfirmed: r.recoveryKeyConfirmedAt !== null,
      lastBackupAt: r.lastBackupAt,
      lastBackupFile: r.lastBackupFile,
      lastBackupSize: r.lastBackupSize,
      lastError: r.lastError,
      lastErrorAt: r.lastErrorAt,
      nextBackupAt: this.nextBackupAt(r),
      state: this.state(r),
      files: listBackupFiles(r.folder),
    }
  }

  save(input: {
    enabled: boolean
    folder: string | null
    keepDaily: number
    keepMonthly: number
  }): BackupSettings {
    const folder = input.folder?.trim() || null
    if (folder) this.checkFolder(folder)
    const current = this.row()
    this.update({
      enabled: input.enabled,
      folder,
      keepDaily: input.keepDaily,
      keepMonthly: input.keepMonthly,
      // Nuova cartella: l'errore della vecchia non vale più.
      ...(folder !== current.folder ? { lastError: null, lastErrorAt: null } : {}),
    })
    return this.settings()
  }

  private checkFolder(folder: string): void {
    const fail = (message: string) => {
      throw new ValidationError([{ path: 'folder', message }])
    }
    if (!isAbsolute(folder)) fail('Scegli una cartella con il pulsante.')
    const abs = resolve(folder)
    const data = resolve(this.deps.dataDir)
    if (abs === data || abs.startsWith(data + sep))
      fail(
        "Scegli una cartella fuori dai dati dell'app: un disco esterno o una cartella sincronizzata nel cloud.",
      )
    try {
      if (!statSync(abs).isDirectory()) fail('Il percorso scelto non è una cartella.')
    } catch (err) {
      if (err instanceof ValidationError) throw err
      fail('La cartella non esiste o non è raggiungibile (disco scollegato?).')
    }
    const probe = join(abs, `.fic-prova-${randomUUID()}`)
    try {
      writeFileSync(probe, 'ok')
      unlinkSync(probe)
    } catch {
      fail("Non posso scrivere in questa cartella: controlla i permessi o scegline un'altra.")
    }
  }

  recoveryKey(): string {
    return this.row().recoveryKey
  }

  confirmRecoveryKey(input: string): BackupSettings {
    const key = normalizeRecoveryKey(input)
    if (!key || key !== this.row().recoveryKey)
      throw new ValidationError([
        { path: 'key', message: 'La chiave non corrisponde: controlla di averla copiata tutta.' },
      ])
    this.update({ recoveryKeyConfirmedAt: now() })
    return this.settings()
  }

  // --- Creazione ---

  /**
   * Scrive un file di backup: copia a caldo del database, file originali dentro la copia, nuova chiave.
   * Il file si prepara nella cartella dei dati e si copia nella destinazione solo quando è completo.
   */
  private writeBackup(target: string, passphrase: string, kind: Kind): number {
    const tmpDir = join(this.deps.dataDir, 'tmp')
    mkdirSync(tmpDir, { recursive: true })
    const tmp = join(tmpDir, `backup-${randomUUID()}.db`)
    const partial = `${target}.parziale`
    try {
      this.deps.database.sqlite.exec(`VACUUM INTO ${quote(tmp)}`)
      const copy = openEncrypted(tmp, this.deps.dbKey ? { hex: this.deps.dbKey } : null)
      try {
        const c = this.db
          .select({ name: company.name, first: company.firstName, last: company.lastName })
          .from(company)
          .get()
        const manifest: Record<string, string> = {
          format: 'fatture-in-casa-backup',
          version: '1',
          createdAt: this.clock().toISOString(),
          appVersion: this.deps.appVersion,
          schemaVersion: String(schemaVersion(this.deps.database.sqlite)),
          kind,
          companyName: c ? c.name || `${c.first} ${c.last}`.trim() : '',
        }
        copy.exec(`CREATE TABLE ${MANIFEST_TABLE} (key TEXT PRIMARY KEY, value TEXT NOT NULL);
                   CREATE TABLE ${FILES_TABLE} (path TEXT PRIMARY KEY, content BLOB NOT NULL);`)
        const files = walk(join(this.deps.dataDir, 'files'))
        manifest['files'] = String(files.length)
        const putManifest = copy.prepare(`INSERT INTO ${MANIFEST_TABLE} (key, value) VALUES (?, ?)`)
        const putFile = copy.prepare(`INSERT INTO ${FILES_TABLE} (path, content) VALUES (?, ?)`)
        copy.transaction(() => {
          for (const [k, v] of Object.entries(manifest)) putManifest.run(k, v)
          for (const f of files) putFile.run(`files/${f.rel}`, readFileSync(f.abs))
          // I dati pubblici (comuni, IndicePA) sono già nell'app e si ricaricano da soli dopo un ripristino: fuori
          // dal backup, che così passa da decine di MB a poche centinaia di KB.
          copy.exec(`DELETE FROM pa_offices; DELETE FROM pa_entities; DELETE FROM municipalities;
                     DELETE FROM lookup_datasets;`)
        })()
        copy.exec('VACUUM')
        rekey(copy, { passphrase })
      } finally {
        copy.close()
      }
      mkdirSync(dirname(target), { recursive: true })
      copyFileSync(tmp, partial)
      renameSync(partial, target)
      return statSync(target).size
    } finally {
      rmSync(tmp, { force: true })
      rmSync(partial, { force: true })
    }
  }

  /** Backup nella cartella scelta: automatico (pianificato) o manuale ("Esegui ora"). */
  run(kind: 'auto' | 'manual'): BackupSettings {
    const r = this.row()
    if (!r.folder) throw new BadRequestError('Scegli prima la cartella dei backup.')
    const at = this.clock()
    const fileName = backupName(at, kind)
    try {
      if (!existsSync(r.folder)) throw new Error('La cartella non è raggiungibile (disco scollegato?).')
      const size = this.writeBackup(join(r.folder, fileName), r.recoveryKey, kind)
      this.update({
        lastBackupAt: at.toISOString(),
        lastBackupFile: fileName,
        lastBackupSize: size,
        lastError: null,
        lastErrorAt: null,
      })
      for (const f of backupsToDelete(listBackupFiles(r.folder), r.keepDaily, r.keepMonthly)) {
        try {
          unlinkSync(f.path)
        } catch {
          // Un backup vecchio che non si cancella non è un errore del backup di oggi.
        }
      }
      this.deps.log?.(`Backup ${kind === 'auto' ? 'automatico' : 'manuale'} scritto: ${fileName}`)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      this.update({ lastError: message, lastErrorAt: at.toISOString() })
      this.deps.log?.(`Backup non riuscito: ${message}`)
      if (kind === 'manual') throw new BadRequestError(`Backup non riuscito: ${message}`)
    }
    return this.settings()
  }

  /** Archivio per spostare tutto su un altro computer, protetto da una password scelta dall'utente. */
  exportArchive(path: string, password: string): { path: string; size: number } {
    if (password.length < TRANSFER_PASSWORD_MIN)
      throw new ValidationError([
        { path: 'password', message: `La password deve avere almeno ${TRANSFER_PASSWORD_MIN} caratteri.` },
      ])
    if (!isAbsolute(path)) throw new BadRequestError('Percorso non valido.')
    const target = path.toLowerCase().endsWith(BACKUP_EXTENSION) ? path : `${path}${BACKUP_EXTENSION}`
    try {
      return { path: target, size: this.writeBackup(target, password, 'transfer') }
    } catch (err) {
      throw new BadRequestError(
        `Esportazione non riuscita: ${err instanceof Error ? err.message : String(err)}`,
      )
    }
  }

  // --- Lettura e ripristino ---

  /** Prova ad aprire un backup: con la chiave di questo computer, o con quella (o la password) indicata. */
  private open(path: string, secret: string | null) {
    if (!isAbsolute(path) || !existsSync(path)) throw new BadRequestError('Il file non esiste più.')
    const candidates = secret
      ? [...new Set([secret, normalizeRecoveryKey(secret)].filter((s): s is string => Boolean(s)))]
      : [this.row().recoveryKey]
    for (const passphrase of candidates) {
      let db: Database.Database | null = null
      try {
        db = openEncrypted(path, { passphrase }, true)
        const manifest = readManifest(db)
        return { db, manifest, passphrase }
      } catch {
        db?.close()
      }
    }
    return null
  }

  inspect(path: string, secret: string | null): BackupInspectResult {
    const opened = this.open(path, secret)
    if (!opened) return { status: 'needs_secret', wrongSecret: secret !== null }
    const { db, manifest } = opened
    try {
      const count = (table: string) => {
        try {
          return (db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n
        } catch {
          return 0
        }
      }
      const backup: BackupInspection = {
        createdAt: manifest['createdAt'] ?? '',
        appVersion: manifest['appVersion'] ?? '',
        schemaVersion: Number(manifest['schemaVersion'] ?? 0),
        kind: (['auto', 'manual', 'transfer'].includes(manifest['kind'] ?? '')
          ? manifest['kind']
          : 'manual') as Kind,
        companyName: manifest['companyName'] || null,
        documents: count('documents'),
        contacts: count('contacts'),
        files: count(FILES_TABLE),
      }
      return { status: 'ok', backup }
    } finally {
      db.close()
    }
  }

  /** Prepara il ripristino; i dati si sostituiscono al riavvio (applyPendingRestore). */
  prepareRestore(path: string, secret: string | null): void {
    const opened = this.open(path, secret)
    if (!opened)
      throw new BadRequestError(
        'Non riesco ad aprire il backup: la chiave di recupero o la password non è giusta, oppure il file non è un backup di Fatture in Casa.',
      )
    const { manifest, passphrase } = opened
    opened.db.close()
    if (Number(manifest['schemaVersion'] ?? 0) > LATEST_SCHEMA_VERSION)
      throw new BadRequestError(
        "Il backup è stato creato da una versione più recente dell'app: aggiorna Fatture in Casa e riprova.",
      )
    const pending = join(this.deps.dataDir, PENDING_DIR)
    rmSync(pending, { recursive: true, force: true })
    mkdirSync(pending, { recursive: true })
    try {
      const staged = join(pending, 'database.db')
      copyFileSync(path, staged)
      const db = openEncrypted(staged, { passphrase })
      try {
        const files = db.prepare(`SELECT path, content FROM ${FILES_TABLE}`).all() as {
          path: string
          content: Buffer
        }[]
        for (const f of files) {
          const target = resolve(pending, f.path)
          // Solo dentro la cartella files: un percorso con ".." non esce dalla cartella dei dati.
          if (!f.path.startsWith('files/') || !target.startsWith(resolve(pending, 'files') + sep)) continue
          mkdirSync(dirname(target), { recursive: true })
          writeFileSync(target, f.content)
        }
        db.exec(`DROP TABLE ${FILES_TABLE}; DROP TABLE ${MANIFEST_TABLE};`)
        rekey(db, this.deps.dbKey ? { hex: this.deps.dbKey } : null)
        db.exec('VACUUM')
      } finally {
        db.close()
      }
      writeFileSync(
        join(pending, READY_FILE),
        JSON.stringify({ backupCreatedAt: manifest['createdAt'], preparedAt: now() }),
      )
    } catch (err) {
      rmSync(pending, { recursive: true, force: true })
      throw new BadRequestError(
        `Ripristino non riuscito: ${err instanceof Error ? err.message : String(err)}`,
      )
    }
  }

  // --- Pianificazione ---

  tick(): Promise<void> {
    if (this.running) return this.running
    this.running = (async () => {
      const r = this.row()
      if (!this.isDue(r)) return
      // run('auto') non lancia: l'errore resta nelle impostazioni e in Cose da fare.
      const settings = this.run('auto')
      recordRun(this.deps.database, 'backup', {
        error: settings.state === 'error' ? settings.lastError : null,
        nextRunAt: settings.nextBackupAt,
      })
    })().finally(() => (this.running = null))
    return this.running
  }

  /** Primo controllo un minuto dopo l'avvio, poi ogni 30 minuti (copre anche il risveglio dalla sospensione). */
  start(): void {
    if (this.timer) return
    this.firstTimer = setTimeout(() => void this.tick(), 60_000)
    this.firstTimer.unref?.()
    this.timer = setInterval(() => void this.tick(), TICK_MS)
    this.timer.unref?.()
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    if (this.firstTimer) clearTimeout(this.firstTimer)
    this.timer = null
    this.firstTimer = null
  }
}
