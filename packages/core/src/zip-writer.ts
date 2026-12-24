// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { closeSync, openSync, writeSync } from 'node:fs'
import { crc32, deflateRawSync } from 'node:zlib'

/**
 * Scrittore ZIP minimo (pacchetto per il commercialista): una voce alla volta direttamente su file, nomi in
 * UTF-8, compressione deflate (o nessuna, per i dati già compressi). Niente ZIP64: oltre 4 GB o 65.535 voci si
 * ferma con un errore chiaro invece di produrre un archivio rotto.
 */

interface Entry {
  name: Buffer
  crc: number
  method: number
  compressed: number
  size: number
  offset: number
  time: number
  date: number
}

const LIMIT = 0xffffffff

function dosDateTime(d: Date): { time: number; date: number } {
  const year = Math.max(1980, d.getFullYear())
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
    date: ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  }
}

export class ZipWriter {
  private readonly fd: number
  private offset = 0
  private readonly entries: Entry[] = []
  private readonly names = new Set<string>()
  private closed = false

  constructor(path: string) {
    this.fd = openSync(path, 'w')
  }

  private write(buf: Buffer): void {
    let done = 0
    while (done < buf.length) done += writeSync(this.fd, buf, done, buf.length - done)
    this.offset += buf.length
  }

  /** Aggiunge un file. Un nome già usato riceve un suffisso ("fattura (2).xml"). */
  add(name: string, data: Uint8Array | string, options: { date?: Date; store?: boolean } = {}): string {
    if (this.closed) throw new Error('Archivio già chiuso.')
    const unique = this.uniqueName(name.replace(/\\/g, '/').replace(/^\/+/, ''))
    const bytes = typeof data === 'string' ? Buffer.from(data, 'utf8') : Buffer.from(data)
    const deflated = options.store ? null : deflateRawSync(bytes, { level: 6 })
    // Se la compressione non fa guadagnare nulla (p7m, PDF), si salva così com'è.
    const useDeflate = deflated !== null && deflated.length < bytes.length
    const body = useDeflate ? deflated : bytes
    if (this.entries.length >= 0xffff) throw new Error('Troppi file per un archivio ZIP.')
    if (bytes.length >= LIMIT || this.offset + body.length + 1024 >= LIMIT)
      throw new Error("L'archivio supera 4 GB: scegli un periodo più breve.")
    const { time, date } = dosDateTime(options.date ?? new Date())
    const entry: Entry = {
      name: Buffer.from(unique, 'utf8'),
      crc: crc32(bytes),
      method: useDeflate ? 8 : 0,
      compressed: body.length,
      size: bytes.length,
      offset: this.offset,
      time,
      date,
    }
    const header = Buffer.alloc(30)
    header.writeUInt32LE(0x04034b50, 0)
    header.writeUInt16LE(20, 4)
    header.writeUInt16LE(0x0800, 6) // nomi in UTF-8
    header.writeUInt16LE(entry.method, 8)
    header.writeUInt16LE(time, 10)
    header.writeUInt16LE(date, 12)
    header.writeUInt32LE(entry.crc, 14)
    header.writeUInt32LE(entry.compressed, 18)
    header.writeUInt32LE(entry.size, 22)
    header.writeUInt16LE(entry.name.length, 26)
    header.writeUInt16LE(0, 28)
    this.write(header)
    this.write(entry.name)
    this.write(body)
    this.entries.push(entry)
    return unique
  }

  private uniqueName(name: string): string {
    let candidate = name
    for (let i = 2; this.names.has(candidate.toLowerCase()); i++) {
      const dot = name.lastIndexOf('.')
      const slash = name.lastIndexOf('/')
      candidate = dot > slash ? `${name.slice(0, dot)} (${i})${name.slice(dot)}` : `${name} (${i})`
    }
    this.names.add(candidate.toLowerCase())
    return candidate
  }

  get count(): number {
    return this.entries.length
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    try {
      const start = this.offset
      for (const e of this.entries) {
        const h = Buffer.alloc(46)
        h.writeUInt32LE(0x02014b50, 0)
        h.writeUInt16LE(0x031e, 4) // creato su Unix, versione 3.0
        h.writeUInt16LE(20, 6)
        h.writeUInt16LE(0x0800, 8)
        h.writeUInt16LE(e.method, 10)
        h.writeUInt16LE(e.time, 12)
        h.writeUInt16LE(e.date, 14)
        h.writeUInt32LE(e.crc, 16)
        h.writeUInt32LE(e.compressed, 20)
        h.writeUInt32LE(e.size, 24)
        h.writeUInt16LE(e.name.length, 28)
        h.writeUInt32LE((0o100644 << 16) >>> 0, 38) // permessi rw-r--r--
        h.writeUInt32LE(e.offset, 42)
        this.write(h)
        this.write(e.name)
      }
      const end = Buffer.alloc(22)
      end.writeUInt32LE(0x06054b50, 0)
      end.writeUInt16LE(this.entries.length, 8)
      end.writeUInt16LE(this.entries.length, 10)
      end.writeUInt32LE(this.offset - start, 12)
      end.writeUInt32LE(start, 16)
      this.write(end)
    } finally {
      closeSync(this.fd)
    }
  }

  /** Chiude senza scrivere l'indice (archivio da buttare dopo un errore). */
  abort(): void {
    if (this.closed) return
    this.closed = true
    closeSync(this.fd)
  }
}
