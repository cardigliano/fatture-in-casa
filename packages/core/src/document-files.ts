// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { displayNumber, KINDS, type CalcIssue, type DocumentKind, type FieldIssue } from '@fic/shared'
import { getLogo, getPdfCredit } from './company'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AppDatabase } from './db/connection'
import { fatturaInput, getDocument, loadDocument, nextNumber, type LoadedDocument } from './documents'
import { buildFatturaPA } from './einvoice/fatturapa'
import { validateFatturaPA } from './einvoice/xsd'
import { BadRequestError, NotFoundError } from './errors'
import { documentHtml, pdfFileName } from './pdf/document-html'

/** XML, anteprima XML e controllo dello schema dei documenti (SPECS §10). */

function numberOf(database: AppDatabase, doc: LoadedDocument): string {
  const issued = displayNumber(
    doc.draft.kind as DocumentKind,
    doc.row.number,
    doc.row.year,
    doc.row.numberFormat,
  )
  return issued ?? nextNumber(database, doc.row.id).displayNumber
}

function requireFiscal(doc: LoadedDocument): void {
  if (!KINDS[doc.draft.kind].fiscal)
    throw new BadRequestError("Preventivi e pro forma non hanno l'XML: non sono documenti fiscali.")
  if (doc.draft.health)
    throw new BadRequestError("La fattura sanitaria è cartacea: non ha l'XML e non passa dallo SdI.")
  if (!doc.contact) throw new BadRequestError("Scegli il cliente per generare l'XML.")
}

/** XML di un documento emesso, da scaricare o caricare sul portale. */
export function documentXml(database: AppDatabase, id: number): { fileName: string; xml: string } {
  const doc = loadDocument(database, id)
  requireFiscal(doc)
  if (doc.row.status !== 'issued')
    throw new BadRequestError(
      "Emetti il documento per scaricare l'XML. Per controllarlo prima, usa l'anteprima.",
    )
  if (doc.row.source !== 'manual')
    throw new BadRequestError("Per un documento importato si scarica il file originale, così com'è arrivato.")
  const { xml, fileName } = buildFatturaPA(fatturaInput(doc, numberOf(database, doc)))
  return { fileName, xml }
}

export interface XmlPreview {
  fileName: string
  xml: string
  valid: boolean
  errors: FieldIssue[]
}

/** Anteprima: genera e valida l'XML senza salvare nulla. Per le bozze usa il numero che riceverebbero. */
export async function xmlPreview(database: AppDatabase, id: number): Promise<XmlPreview> {
  const doc = loadDocument(database, id)
  requireFiscal(doc)
  const built = buildFatturaPA(fatturaInput(doc, numberOf(database, doc)))
  const schema = await validateFatturaPA(built.xml)
  const errors = [...built.issues, ...schema.errors.map(({ path, message }) => ({ path, message }))]
  return { fileName: built.fileName, xml: built.xml, valid: errors.length === 0, errors }
}

/**
 * Problemi dell'XML di una bozza fiscale, da elencare con gli altri controlli di emissione.
 * Si cercano solo quando il resto è a posto: prima vanno corretti i dati mancanti.
 */
export async function draftSchemaIssues(
  database: AppDatabase,
  id: number,
  otherIssues: CalcIssue[],
): Promise<CalcIssue[]> {
  if (otherIssues.some((i) => i.severity === 'error')) return []
  const doc = loadDocument(database, id)
  if (doc.row.status !== 'draft' || !KINDS[doc.draft.kind].fiscal || !doc.contact || doc.draft.health)
    return []
  const preview = await xmlPreview(database, id)
  return preview.errors.map((e) => ({ severity: 'error', code: 'xml', path: e.path, message: e.message }))
}

/** Pagina HTML del PDF, da stampare nel processo principale (SPECS §11). */
export function documentPdfHtml(database: AppDatabase, id: number): { fileName: string; html: string } {
  const doc = loadDocument(database, id)
  const detail = getDocument(database, id)
  return {
    fileName: pdfFileName(detail),
    html: documentHtml({
      detail,
      company: doc.company,
      contact: doc.contact,
      logo: getLogo(database),
      credit: getPdfCredit(database),
    }),
  }
}

/** File originale di un documento importato, così com'è arrivato (SPECS §15). */
export function documentOriginal(
  database: AppDatabase,
  dataDir: string,
  id: number,
): { fileName: string; base64: string } {
  const { row } = loadDocument(database, id)
  if (!row.originalFile) throw new BadRequestError('Questo documento non ha un file originale.')
  try {
    const bytes = readFileSync(join(dataDir, row.originalFile))
    return { fileName: row.originalFileName ?? 'fattura.xml', base64: bytes.toString('base64') }
  } catch {
    throw new NotFoundError('Il file originale non si trova più nella cartella dei dati.')
  }
}
