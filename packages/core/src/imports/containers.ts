// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import * as asn1js from 'asn1js'
import yauzl from 'yauzl'

/**
 * File delle fatture così come arrivano (SPECS §15): XML, p7m (CAdES in DER, BER o Base64; la firma non si
 * verifica) e zip che li contengono. Dagli zip si leggono solo i byte reali, con un limite: la dimensione
 * dichiarata nell'archivio può mentire.
 */

export interface InvoiceFile {
  /** Nome da mostrare: "archivio.zip › IT01234567890_00001.xml". */
  name: string
  /** XML della fattura (estratto dal p7m se serve). */
  xml: Uint8Array
  /** File da conservare così com'è (XML o p7m). */
  original: Uint8Array
  originalName: string
}

export interface ContainerError {
  name: string
  message: string
}

export const MAX_FILE_BYTES = 20 * 1024 * 1024
const MAX_ZIP_TOTAL = 500 * 1024 * 1024
const MAX_ZIP_ENTRIES = 10_000

const ext = (name: string) => name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? ''
const baseName = (name: string) => name.split(/[\\/]/).pop() ?? name

/** Contenuto firmato di un p7m: SignedData → encapContentInfo → eContent (anche spezzato in più parti). */
export function unwrapP7m(input: Uint8Array): Uint8Array {
  let der = input
  const head = new TextDecoder('latin1').decode(input.subarray(0, 64)).trim()
  // Base64, con o senza intestazioni PEM.
  if (/^(-----BEGIN|[A-Za-z0-9+/=\r\n]+$)/.test(head) && !head.startsWith('<')) {
    const text = new TextDecoder('latin1')
      .decode(input)
      .replace(/-----(BEGIN|END)[^-]*-----/g, '')
      .replace(/\s+/g, '')
    if (/^[A-Za-z0-9+/]+=*$/.test(text)) der = Uint8Array.from(Buffer.from(text, 'base64'))
  }
  const parsed = asn1js.fromBER(der)
  if (parsed.offset === -1) throw new Error('File p7m non leggibile: la busta della firma è danneggiata.')
  const children = (b: asn1js.AsnType | undefined): asn1js.AsnType[] =>
    ((b as asn1js.Constructed | undefined)?.valueBlock?.value as asn1js.AsnType[] | undefined) ?? []
  // ContentInfo = SEQUENCE { contentType OID, [0] SignedData }
  const contentInfo = children(parsed.result)
  const oid = (contentInfo[0] as asn1js.ObjectIdentifier | undefined)?.valueBlock.toString()
  if (oid !== '1.2.840.113549.1.7.2') throw new Error('Il p7m non contiene dati firmati (SignedData).')
  const signedData = children(contentInfo[1])[0]
  // SignedData = SEQUENCE { version, digestAlgorithms, encapContentInfo, ... }
  const encap = children(signedData)[2]
  const eContent = children(children(encap)[1])[0]
  if (!eContent) throw new Error('Il p7m non contiene il documento firmato (firma "staccata").')
  const parts: Uint8Array[] = []
  const collect = (node: asn1js.AsnType) => {
    const block = (node as asn1js.OctetString).valueBlock as {
      isConstructed?: boolean
      valueHexView?: Uint8Array
    }
    if (block.isConstructed || node.idBlock.isConstructed) for (const c of children(node)) collect(c)
    else if (block.valueHexView) parts.push(block.valueHexView)
  }
  collect(eContent)
  const total = parts.reduce((n, p) => n + p.length, 0)
  const out = new Uint8Array(total)
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  if (!out.length) throw new Error('Il p7m è vuoto.')
  return out
}

export function isSystemEntry(path: string): boolean {
  const name = baseName(path)
  return (
    path.endsWith('/') ||
    path.startsWith('__MACOSX/') ||
    path.includes('/__MACOSX/') ||
    name.startsWith('._') ||
    name === '.DS_Store' ||
    name === 'Thumbs.db'
  )
}

/** Voci .xml e .p7m di uno zip, con i byte contati davvero. */
async function readZip(
  zipName: string,
  bytes: Uint8Array,
): Promise<{ entries: { name: string; bytes: Uint8Array }[]; errors: ContainerError[] }> {
  const zip = await new Promise<yauzl.ZipFile>((resolve, reject) =>
    yauzl.fromBuffer(
      Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength),
      { lazyEntries: true, validateEntrySizes: true, decodeStrings: true },
      (err, z) => (err || !z ? reject(err ?? new Error('zip')) : resolve(z)),
    ),
  )
  const entries: { name: string; bytes: Uint8Array }[] = []
  const errors: ContainerError[] = []
  let total = 0
  let count = 0
  await new Promise<void>((resolve, reject) => {
    zip.on('error', reject)
    zip.on('end', () => resolve())
    zip.on('entry', (entry: yauzl.Entry) => {
      const label = `${zipName} › ${entry.fileName}`
      if (++count > MAX_ZIP_ENTRIES) {
        errors.push({ name: zipName, message: `Più di ${MAX_ZIP_ENTRIES} file: il resto è stato ignorato.` })
        zip.close()
        return resolve()
      }
      const kind = ext(entry.fileName)
      if (isSystemEntry(entry.fileName) || (kind !== 'xml' && kind !== 'p7m')) return zip.readEntry()
      zip.openReadStream(entry, (err, stream) => {
        if (err || !stream) {
          errors.push({ name: label, message: `Voce dello zip non leggibile: ${err?.message ?? ''}` })
          return zip.readEntry()
        }
        const chunks: Buffer[] = []
        let size = 0
        let aborted = false
        stream.on('data', (c: Buffer) => {
          size += c.length
          total += c.length
          if (!aborted && (size > MAX_FILE_BYTES || total > MAX_ZIP_TOTAL)) {
            aborted = true
            stream.destroy()
            errors.push({ name: label, message: 'File troppo grande una volta estratto: ignorato.' })
            zip.readEntry()
            return
          }
          chunks.push(c)
        })
        stream.on('error', (e) => {
          if (aborted) return
          aborted = true
          errors.push({ name: label, message: `Voce dello zip danneggiata: ${e.message}` })
          zip.readEntry()
        })
        stream.on('end', () => {
          if (aborted) return
          entries.push({ name: entry.fileName, bytes: new Uint8Array(Buffer.concat(chunks)) })
          zip.readEntry()
        })
      })
    })
    zip.readEntry()
  })
  return { entries, errors }
}

function single(name: string, bytes: Uint8Array): InvoiceFile {
  const kind = ext(name)
  return {
    name,
    xml: kind === 'p7m' ? unwrapP7m(bytes) : bytes,
    original: bytes,
    originalName: baseName(name),
  }
}

/** Fatture contenute in un file caricato dall'utente. Gli errori di un file non fermano gli altri. */
export async function extractInvoices(
  name: string,
  bytes: Uint8Array,
): Promise<{ files: InvoiceFile[]; errors: ContainerError[] }> {
  const kind = ext(name)
  if (kind === 'zip') {
    let zip: Awaited<ReturnType<typeof readZip>>
    try {
      zip = await readZip(name, bytes)
    } catch (err) {
      return {
        files: [],
        errors: [{ name, message: `Zip non leggibile: ${err instanceof Error ? err.message : String(err)}` }],
      }
    }
    const files: InvoiceFile[] = []
    const errors = [...zip.errors]
    for (const e of zip.entries) {
      const label = `${name} › ${e.name}`
      try {
        files.push({ ...single(e.name, e.bytes), name: label })
      } catch (err) {
        errors.push({ name: label, message: err instanceof Error ? err.message : String(err) })
      }
    }
    if (!files.length && !errors.length)
      errors.push({ name, message: 'Lo zip non contiene fatture (.xml o .p7m).' })
    return { files, errors }
  }
  if (kind !== 'xml' && kind !== 'p7m')
    return {
      files: [],
      errors: [{ name, message: 'Non è una fattura: si importano file .xml, .p7m e .zip.' }],
    }
  if (bytes.length > MAX_FILE_BYTES) return { files: [], errors: [{ name, message: 'File troppo grande.' }] }
  try {
    return { files: [single(name, bytes)], errors: [] }
  } catch (err) {
    return { files: [], errors: [{ name, message: err instanceof Error ? err.message : String(err) }] }
  }
}
