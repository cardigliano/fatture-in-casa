// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { randomUUID } from 'node:crypto'
import { readdir, readFile, stat } from 'node:fs/promises'
import { basename, join, relative, sep } from 'node:path'
import { extractInvoices, isSystemEntry, MAX_FILE_BYTES } from './containers'
import { importInvoiceFile, type ImportContext, type ImportOutcome } from './invoices'

/**
 * Import in background con avanzamento: uno zip con migliaia di fatture non blocca il core,
 * che risponde alle altre richieste fra una fattura e l'altra. L'interfaccia chiede lo stato a intervalli.
 */

export interface ImportJobStatus {
  id: string
  done: boolean
  /** Fermato dall'utente (per esempio una cartella scelta per sbaglio): le fatture già importate restano. */
  cancelled: boolean
  /** Fatture lavorate e trovate finora (il totale cresce mentre si aprono gli zip). */
  processed: number
  total: number
  current: string | null
  results: ImportOutcome[]
}

const MAX_ZIP_BYTES = 300 * 1024 * 1024
/** Oltre questo numero di file in una cartella (e sottocartelle) ci si ferma, con un errore che lo dice. */
const MAX_FOLDER_FILES = 50_000
const IMPORTABLE = /\.(xml|p7m|zip)$/i

/**
 * File da importare dentro una cartella, sottocartelle comprese: .xml, .p7m e .zip. Si saltano file e cartelle
 * nascosti, i file di sistema e i collegamenti simbolici (che potrebbero creare giri infiniti). Il nome mostrato
 * è il percorso dentro la cartella scelta ("Fatture 2026/gennaio/IT…xml"). Con stopped() che risponde true, la
 * ricerca si interrompe alla cartella successiva; found() riceve il numero di file trovati finora.
 */
export async function filesInFolder(
  root: string,
  options: { stopped?: () => boolean; found?: (n: number) => void } = {},
): Promise<{ files: { path: string; name: string }[]; truncated: boolean }> {
  const files: { path: string; name: string }[] = []
  const label = (p: string) => [basename(root), ...relative(root, p).split(sep)].join('/')
  const visit = async (dir: string): Promise<boolean> => {
    if (options.stopped?.()) return false
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      return true // cartella non leggibile (permessi): si va avanti con le altre
    }
    entries.sort((a, b) => a.name.localeCompare(b.name, 'it', { numeric: true }))
    for (const e of entries) {
      if (e.name.startsWith('.') || e.isSymbolicLink()) continue
      const path = join(dir, e.name)
      if (e.isDirectory()) {
        if (e.name === '__MACOSX') continue
        if (!(await visit(path))) return false
      } else if (e.isFile() && IMPORTABLE.test(e.name) && !isSystemEntry(e.name)) {
        if (files.length >= MAX_FOLDER_FILES) return false
        files.push({ path, name: label(path) })
        options.found?.(files.length)
      }
    }
    return true
  }
  const complete = await visit(root)
  return { files, truncated: !complete }
}
const KEEP_MS = 3600_000
type Job = ImportJobStatus & { finishedAt: number | null }
const tick = () => new Promise<void>((resolve) => setImmediate(resolve))

export class ImportJobs {
  private readonly jobs = new Map<string, Job>()

  constructor(private readonly ctx: ImportContext) {}

  start(paths: string[]): string {
    this.cleanup()
    const id = randomUUID()
    const job: Job = {
      id,
      done: false,
      cancelled: false,
      processed: 0,
      total: 0,
      current: null,
      results: [],
      finishedAt: null,
    }
    this.jobs.set(id, job)
    void this.run(job, paths)
    return id
  }

  status(id: string): ImportJobStatus | null {
    const job = this.jobs.get(id)
    if (!job) return null
    const { finishedAt: _f, ...rest } = job
    return { ...rest, results: [...rest.results] }
  }

  /** Ferma un lavoro in corso: si ferma alla prossima cartella o fattura, tenendo quelle già importate. */
  cancel(id: string): ImportJobStatus | null {
    const job = this.jobs.get(id)
    if (job && !job.done) job.cancelled = true
    return this.status(id)
  }

  /** Attende la fine di un lavoro (per i test). */
  async wait(id: string): Promise<ImportJobStatus> {
    for (;;) {
      const s = this.status(id)
      if (!s || s.done) return s as ImportJobStatus
      await new Promise((r) => setTimeout(r, 10))
    }
  }

  private async run(job: Job, paths: string[]) {
    const stopped = () => job.cancelled
    const error = (file: string, message: string) =>
      job.results.push({ file, status: 'error', message, documentId: null, kind: null, warning: null })
    try {
      // Le cartelle diventano l'elenco dei file da importare che contengono, sottocartelle comprese.
      const queue: { path: string; name: string }[] = []
      for (const path of paths) {
        if (stopped()) return
        let isDir = false
        try {
          isDir = (await stat(path)).isDirectory()
        } catch {
          // Il file sparito si segnala più avanti, con gli altri errori di lettura.
        }
        if (!isDir) {
          queue.push({ path, name: basename(path) })
          continue
        }
        const searching = `Cerco le fatture in «${basename(path)}»…`
        job.current = searching
        const { files, truncated } = await filesInFolder(path, {
          stopped,
          found: (n) => (job.current = `${searching} ${n === 1 ? '1 file trovato' : `${n} file trovati`}`),
        })
        if (stopped()) return
        if (!files.length) error(basename(path), 'La cartella non contiene fatture (.xml, .p7m o .zip).')
        if (truncated)
          error(
            basename(path),
            `Più di ${MAX_FOLDER_FILES} file: il resto è stato ignorato. Scegli una cartella più piccola.`,
          )
        queue.push(...files)
      }
      for (const { path, name } of queue) {
        if (stopped()) return
        job.current = name
        let bytes: Uint8Array
        try {
          const info = await stat(path)
          const limit = name.toLowerCase().endsWith('.zip') ? MAX_ZIP_BYTES : MAX_FILE_BYTES
          if (!info.isFile()) {
            error(name, 'Non è un file.')
            continue
          }
          if (info.size > limit) {
            error(name, 'File troppo grande.')
            continue
          }
          bytes = new Uint8Array(await readFile(path))
        } catch (err) {
          error(name, `File non leggibile: ${err instanceof Error ? err.message : String(err)}`)
          continue
        }
        const { files, errors } = await extractInvoices(name, bytes)
        for (const e of errors) error(e.name, e.message)
        job.total += files.length
        for (const f of files) {
          if (stopped()) return
          job.current = f.name
          job.results.push(...(await importInvoiceFile(this.ctx, f)))
          job.processed++
          // Lascia passare le altre richieste fra una fattura e l'altra.
          await tick()
        }
      }
    } catch (err) {
      error('Import', `Errore interno: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      job.current = null
      job.done = true
      job.finishedAt = Date.now()
    }
  }

  private cleanup() {
    const t = Date.now()
    for (const [id, j] of this.jobs) if (j.finishedAt && t - j.finishedAt > KEEP_MS) this.jobs.delete(id)
  }
}
