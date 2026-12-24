// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { XMLParser } from 'fast-xml-parser'
import Papa from 'papaparse'
import yauzl from 'yauzl'

/**
 * Tabelle da importare (SPECS §16): CSV (separatore ";", ",", tab o "|", UTF-8 o Windows-1252) e XLSX (primo
 * foglio, solo valori). Il vecchio .xls non si legge: va salvato come .xlsx o .csv.
 */

export interface Table {
  headers: string[]
  rows: string[][]
}

export class TableError extends Error {}

export const MAX_TABLE_BYTES = 10 * 1024 * 1024
export const MAX_TABLE_ROWS = 5000

function decode(bytes: Uint8Array): string {
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    text = new TextDecoder('windows-1252').decode(bytes)
  }
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
}

/** Il separatore più frequente nella prima riga, fuori dalle virgolette. */
export function detectDelimiter(text: string): string {
  const counts: Record<string, number> = { ';': 0, ',': 0, '\t': 0, '|': 0 }
  let quoted = false
  for (const ch of text) {
    if (ch === '"') quoted = !quoted
    else if (!quoted && (ch === '\n' || ch === '\r')) break
    else if (!quoted && ch in counts) counts[ch] = (counts[ch] ?? 0) + 1
  }
  return Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] ?? ';'
}

function fromCsv(bytes: Uint8Array): string[][] {
  const text = decode(bytes).replace(/\r\n?/g, '\n')
  const parsed = Papa.parse<string[]>(text, {
    delimiter: detectDelimiter(text),
    newline: '\n',
    skipEmptyLines: 'greedy',
  })
  return parsed.data
}

// --- XLSX: uno zip con XML dentro ---

async function zipEntries(
  bytes: Uint8Array,
  wanted: (name: string) => boolean,
): Promise<Map<string, string>> {
  const zip = await new Promise<yauzl.ZipFile>((resolve, reject) =>
    yauzl.fromBuffer(
      Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength),
      { lazyEntries: true, validateEntrySizes: true },
      (err, z) => (err || !z ? reject(err ?? new Error('zip')) : resolve(z)),
    ),
  )
  const out = new Map<string, string>()
  let total = 0
  await new Promise<void>((resolve, reject) => {
    zip.on('error', reject)
    zip.on('end', () => resolve())
    zip.on('entry', (entry: yauzl.Entry) => {
      if (!wanted(entry.fileName)) return zip.readEntry()
      zip.openReadStream(entry, (err, stream) => {
        if (err || !stream) return reject(err ?? new Error('zip'))
        const chunks: Buffer[] = []
        stream.on('data', (c: Buffer) => {
          total += c.length
          // Un foglio da 5.000 righe sta ampiamente in 100 MB di XML: oltre è un file anomalo.
          if (total > 100 * 1024 * 1024) {
            stream.destroy()
            reject(new TableError('Il file Excel è troppo grande una volta aperto.'))
          } else chunks.push(c)
        })
        stream.on('error', reject)
        stream.on('end', () => {
          out.set(entry.fileName, Buffer.concat(chunks).toString('utf8'))
          zip.readEntry()
        })
      })
    })
    zip.readEntry()
  })
  return out
}

const xml = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  removeNSPrefix: true,
  parseTagValue: false,
  trimValues: false,
  processEntities: true,
  htmlEntities: false,
  isArray: (name) => ['sheet', 'Relationship', 'si', 'r', 'row', 'c'].includes(name),
})
type Node = Record<string, unknown>
const node = (v: unknown): Node => (v && typeof v === 'object' ? (v as Node) : {})
const arr = (v: unknown): Node[] => (Array.isArray(v) ? v.map(node) : v ? [node(v)] : [])
const str = (v: unknown): string =>
  typeof v === 'string'
    ? v
    : typeof v === 'number'
      ? String(v)
      : typeof v === 'object' && v
        ? str((v as Node)['#text'])
        : ''

/** Testo di una stringa condivisa: semplice (<t>) o formattata (<r><t>). */
const richText = (si: Node) =>
  si['t'] !== undefined
    ? str(si['t'])
    : arr(si['r'])
        .map((r) => str(r['t']))
        .join('')

/** "B12" → 1. */
function columnIndex(ref: string): number {
  const letters = /^[A-Z]+/.exec(ref)?.[0] ?? 'A'
  let n = 0
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64)
  return n - 1
}

/** Un numero di Excel come testo: gli interi senza notazione scientifica ("1.2345678901E10" → "12345678901"). */
export function excelNumber(v: string): string {
  if (!/^-?\d+(\.\d+)?([eE][-+]?\d+)?$/.test(v)) return v
  const n = Number(v)
  if (Number.isInteger(n) && Math.abs(n) < Number.MAX_SAFE_INTEGER) return BigInt(n).toString()
  return String(n)
}

async function fromXlsx(bytes: Uint8Array): Promise<string[][]> {
  const files = await zipEntries(
    bytes,
    (n) =>
      n === 'xl/workbook.xml' ||
      n === 'xl/_rels/workbook.xml.rels' ||
      n === 'xl/sharedStrings.xml' ||
      n.startsWith('xl/worksheets/'),
  )
  const workbook = node(xml.parse(files.get('xl/workbook.xml') ?? ''))
  const first = arr(node(node(workbook['workbook'])['sheets'])['sheet'])[0]
  if (!first) throw new TableError('Il file Excel non ha fogli.')
  const relId = str(first['@_id'])
  const rels = arr(
    node(node(xml.parse(files.get('xl/_rels/workbook.xml.rels') ?? ''))['Relationships'])['Relationship'],
  )
  const target = str(rels.find((r) => str(r['@_Id']) === relId)?.['@_Target'])
  const sheetPath = target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`
  const sheetXml = files.get(sheetPath)
  if (!sheetXml) throw new TableError('Il primo foglio del file Excel non si trova.')
  const shared = arr(node(node(xml.parse(files.get('xl/sharedStrings.xml') ?? ''))['sst'])['si']).map(
    richText,
  )
  const rows = arr(node(node(node(xml.parse(sheetXml))['worksheet'])['sheetData'])['row'])
  const out: string[][] = []
  for (const row of rows) {
    const r = Number(str(row['@_r'])) || out.length + 1
    if (r > MAX_TABLE_ROWS + 2) break
    const cells: string[] = []
    for (const c of arr(row['c'])) {
      const t = str(c['@_t'])
      const v = str(c['v'])
      const value =
        t === 's'
          ? (shared[Number(v)] ?? '')
          : t === 'inlineStr'
            ? richText(node(c['is']))
            : t === 'b'
              ? v === '1'
                ? 'VERO'
                : 'FALSO'
              : t === 'str' || t === 'e'
                ? v
                : excelNumber(v)
      cells[columnIndex(str(c['@_r']))] = value
    }
    out[r - 1] = Array.from(cells, (x) => x ?? '')
  }
  return Array.from(out, (x) => x ?? [])
}

export async function readTable(fileName: string, bytes: Uint8Array): Promise<Table> {
  const lower = fileName.toLowerCase()
  if (bytes.length > MAX_TABLE_BYTES) throw new TableError('Il file supera 10 MB.')
  if (lower.endsWith('.xls'))
    throw new TableError(
      'Il vecchio formato .xls non si legge: in Excel scegli "Salva con nome" e il formato .xlsx o .csv.',
    )
  let data: string[][]
  if (lower.endsWith('.xlsx')) {
    try {
      data = await fromXlsx(bytes)
    } catch (err) {
      throw err instanceof TableError ? err : new TableError('File Excel non leggibile: è un .xlsx valido?')
    }
  } else if (lower.endsWith('.csv') || lower.endsWith('.txt')) data = fromCsv(bytes)
  else throw new TableError('Si importano file .csv e .xlsx.')
  const nonEmpty = data.filter((r) => r.some((c) => c.trim() !== ''))
  const [headers, ...rows] = nonEmpty
  if (!headers) throw new TableError('Il file è vuoto.')
  if (rows.length > MAX_TABLE_ROWS)
    throw new TableError(`Al massimo ${MAX_TABLE_ROWS} righe per volta: il file ne ha ${rows.length}.`)
  const width = Math.max(headers.length, ...rows.map((r) => r.length))
  const pad = (r: string[]) => Array.from({ length: width }, (_, i) => (r[i] ?? '').trim())
  return { headers: pad(headers), rows: rows.map(pad) }
}
