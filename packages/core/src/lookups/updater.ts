// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import type { AppDatabase } from '../db/connection'
import {
  DatasetError,
  parseMunicipalities,
  parsePaEntities,
  parsePaOffices,
  type MunicipalityRow,
  type PaEntityRow,
  type PaOfficeRow,
} from './parse'
import {
  datasetRows,
  recordFailure,
  replaceMunicipalities,
  replacePa,
  type DatasetMeta,
  type DatasetName,
} from './store'

/**
 * Aggiornamento dei dati pubblici (SPECS §6): copia iniziale inclusa nell'app, poi IndicePA ogni giorno dalle
 * 05:30 e ISTAT ogni mese dal giorno 2 alle 05:00. Un aggiornamento saltato (app chiusa) si recupera al primo
 * controllo. Un download incompleto o sospetto viene scartato e restano i dati che c'erano.
 */

export type SourceFile = 'istat' | 'pa-entities' | 'pa-offices'

export interface LookupSources {
  fetch(file: SourceFile): Promise<Uint8Array>
}

const ISTAT_URL = 'https://www.istat.it/storage/codici-unita-amministrative/Elenco-comuni-italiani.csv'
const IPA = 'https://indicepa.gov.it/ipa-dati'
/** Dataset IndicePA e risorsa nota (se il catalogo non risponde o cambia forma). */
const IPA_DATASETS: Record<'pa-entities' | 'pa-offices', { pkg: string; fallback: string }> = {
  'pa-entities': { pkg: 'enti', fallback: 'd09adf99-dc10-4349-8c53-27b1e5aa97b6' },
  'pa-offices': {
    pkg: 'unita-organizzative-che-ricevono-fatture-elettroniche',
    fallback: '57bd2be0-4d3d-41cd-bdb8-2f0a60d6f490',
  },
}
const MAX_BYTES = 100 * 1024 * 1024

async function download(url: string, signal?: AbortSignal): Promise<Uint8Array> {
  const res = await fetch(url, {
    signal: signal ?? AbortSignal.timeout(180_000),
    headers: { 'User-Agent': 'FattureInCasa' },
  })
  if (!res.ok) throw new DatasetError(`Il server ha risposto ${res.status}.`)
  const declared = Number(res.headers.get('content-length') ?? NaN)
  if (declared > MAX_BYTES) throw new DatasetError('File troppo grande.')
  const bytes = new Uint8Array(await res.arrayBuffer())
  if (!Number.isNaN(declared) && bytes.length !== declared)
    throw new DatasetError(`Download interrotto: ricevuti ${bytes.length} byte su ${declared}.`)
  return bytes
}

/** Fonti reali: ISTAT e le esportazioni CSV del catalogo IndicePA. */
export class HttpLookupSources implements LookupSources {
  async fetch(file: SourceFile): Promise<Uint8Array> {
    if (file === 'istat') return download(ISTAT_URL)
    const { pkg, fallback } = IPA_DATASETS[file]
    let resource = fallback
    try {
      const res = await fetch(`${IPA}/api/3/action/package_show?id=${pkg}`, {
        signal: AbortSignal.timeout(30_000),
      })
      const json = (await res.json()) as {
        result?: { resources?: { id: string; datastore_active?: boolean }[] }
      }
      resource = json.result?.resources?.find((r) => r.datastore_active)?.id ?? fallback
    } catch {
      // Catalogo non raggiungibile: si prova con la risorsa nota.
    }
    return download(`${IPA}/datastore/dump/${resource}?format=csv`)
  }
}

/** Quantità minime: sotto, il file è quasi certamente tronco o sbagliato. */
const MINIMUM = { istat: 7000, entities: 10_000, offices: 20_000 }
export type MinimumRows = typeof MINIMUM

function checkSize(what: string, rows: number, minimum: number, previous: number) {
  if (rows < minimum || rows < previous * 0.8)
    throw new DatasetError(
      `${what}: ${rows} righe, troppo poche rispetto alle ${Math.max(previous, minimum)} attese. Tengo i dati attuali.`,
    )
}

/** L'ultimo orario pianificato già passato. */
export function lastScheduled(name: DatasetName, at: Date): Date {
  if (name === 'indicepa') {
    const d = new Date(at.getFullYear(), at.getMonth(), at.getDate(), 5, 30)
    if (d > at) d.setDate(d.getDate() - 1)
    return d
  }
  const d = new Date(at.getFullYear(), at.getMonth(), 2, 5, 0)
  if (d > at) d.setMonth(d.getMonth() - 1)
  return d
}

export interface LookupServiceOptions {
  /** Cartella con le copie iniziali (istat.csv.gz, pa-entities.csv.gz, pa-offices.csv.gz, manifest.json). */
  seedDir: string | null
  /** null: nessun download (test, uso senza rete). */
  sources: LookupSources | null
  log?: (message: string) => void
  now?: () => Date
  /** Righe minime per accettare un download; i test usano file piccoli. */
  minimumRows?: MinimumRows
}

export class LookupService {
  private timer: ReturnType<typeof setInterval> | null = null
  private running: Promise<void> | null = null

  constructor(
    private readonly database: AppDatabase,
    private readonly options: LookupServiceOptions,
  ) {}

  private now() {
    return this.options.now?.() ?? new Date()
  }

  private log(message: string) {
    this.options.log?.(message)
  }

  /** Carica la copia inclusa nell'app se le tabelle sono vuote o se la copia è più recente. */
  loadSeed(): void {
    const dir = this.options.seedDir
    if (!dir) return
    let manifest: Record<DatasetName, string>
    try {
      manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as Record<DatasetName, string>
    } catch {
      this.log('Dati pubblici: copia iniziale non trovata.')
      return
    }
    const read = (f: SourceFile) => gunzipSync(readFileSync(join(dir, `${f}.csv.gz`)))
    for (const name of ['istat', 'indicepa'] as const) {
      const current = datasetRows(this.database, name)
      if (current?.sourceDate && current.sourceDate >= manifest[name]) continue
      try {
        const meta: DatasetMeta = { origin: 'bundled', sourceDate: manifest[name] }
        if (name === 'istat') replaceMunicipalities(this.database, parseMunicipalities(read('istat')), meta)
        else
          replacePa(
            this.database,
            parsePaEntities(read('pa-entities')),
            parsePaOffices(read('pa-offices')),
            meta,
          )
        this.log(`Dati pubblici: caricata la copia inclusa di ${name} (${manifest[name]}).`)
      } catch (err) {
        this.log(`Dati pubblici: copia inclusa di ${name} non leggibile: ${String(err)}`)
      }
    }
  }

  /** Scarica e sostituisce un insieme di dati. Lancia un errore leggibile se non riesce. */
  async update(name: DatasetName): Promise<void> {
    const sources = this.options.sources
    if (!sources) throw new DatasetError('Aggiornamento dei dati pubblici disattivato.')
    const previous = datasetRows(this.database, name)
    const min = this.options.minimumRows ?? MINIMUM
    const meta: DatasetMeta = { origin: 'download', sourceDate: this.now().toISOString() }
    try {
      if (name === 'istat') {
        const rows: MunicipalityRow[] = parseMunicipalities(await sources.fetch('istat'))
        checkSize('Comuni ISTAT', rows.length, min.istat, previous?.rows ?? 0)
        replaceMunicipalities(this.database, rows, meta)
      } else {
        const [e, o] = await Promise.all([sources.fetch('pa-entities'), sources.fetch('pa-offices')])
        const entities: PaEntityRow[] = parsePaEntities(e)
        const offices: PaOfficeRow[] = parsePaOffices(o)
        checkSize('Enti di IndicePA', entities.length, min.entities, 0)
        checkSize(
          'IndicePA',
          entities.length + offices.length,
          min.entities + min.offices,
          previous?.rows ?? 0,
        )
        replacePa(this.database, entities, offices, meta)
      }
      this.log(`Dati pubblici: ${name} aggiornato.`)
    } catch (err) {
      const message =
        err instanceof DatasetError
          ? err.message
          : `Fonte non raggiungibile (${err instanceof Error ? err.message : String(err)}).`
      recordFailure(this.database, name, message, this.now().toISOString())
      this.log(`Dati pubblici: aggiornamento di ${name} non riuscito: ${message}`)
      throw new DatasetError(message)
    }
  }

  /** Vero se l'ultimo aggiornamento precede l'ultimo orario pianificato e non c'è stato un errore nell'ultima ora. */
  isDue(name: DatasetName): boolean {
    const row = datasetRows(this.database, name)
    const at = this.now()
    if (row?.lastError && row.lastAttempt && at.getTime() - Date.parse(row.lastAttempt) < 3600_000)
      return false
    return !row?.sourceDate || new Date(row.sourceDate) < lastScheduled(name, at)
  }

  /** Esegue gli aggiornamenti dovuti, uno alla volta. */
  tick(): Promise<void> {
    if (this.running) return this.running
    this.running = (async () => {
      for (const name of ['indicepa', 'istat'] as const)
        if (this.isDue(name)) await this.update(name).catch(() => {})
    })().finally(() => (this.running = null))
    return this.running
  }

  /** Controlla subito e poi ogni 30 minuti (copre anche il risveglio dopo una sospensione). */
  start(): void {
    if (!this.options.sources || this.timer) return
    void this.tick()
    this.timer = setInterval(() => void this.tick(), 30 * 60_000)
    this.timer.unref?.()
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }
}
