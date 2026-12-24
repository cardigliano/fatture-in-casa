// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import {
  DOCUMENT_TYPES,
  KINDS,
  PAYMENT_METHODS,
  SDI_STATUS_LABELS,
  type AccountantJobStatus,
  type DocumentDetail,
  type DocumentKind,
} from '@fic/shared'
import { and, asc, between, desc, eq, inArray, notInArray } from 'drizzle-orm'
import { randomUUID } from 'node:crypto'
import { readFileSync, renameSync, rmSync } from 'node:fs'
import { dirname, isAbsolute, join } from 'node:path'
import type { AppDatabase } from './db/connection'
import { documentPayments, documents, sdiReceipts, sdiSubmissions } from './db/schema'
import { documentPdfHtml, documentXml } from './document-files'
import { getDocument } from './documents'
import { BadRequestError, ValidationError } from './errors'
import { pdfFileName } from './pdf/document-html'
import { ZipWriter } from './zip-writer'

/**
 * Pacchetto per il commercialista, al posto del ruolo "accountant" della spec: per un periodo, uno
 * zip con gli XML emessi (quelli esatti inviati allo SdI) e ricevuti (i file originali), le ricevute dello SdI,
 * i PDF se richiesti e tre riepiloghi CSV pronti per Excel (separatore ";", virgola decimale, UTF-8 con BOM).
 */

type RenderPdf = (html: string) => Promise<Uint8Array>

const SALES: DocumentKind[] = ['invoice', 'credit_note']
const UNUSABLE = ['failed', 'discarded', 'queued', 'awaiting_upload'] as const

/** Una cella CSV: tra virgolette se serve. */
function cell(v: string | number | null | undefined): string {
  const s = v === null || v === undefined ? '' : String(v)
  return /[";\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}
const csv = (rows: (string | number | null | undefined)[][]) =>
  `\uFEFF${rows.map((r) => r.map(cell).join(';')).join('\r\n')}\r\n`
/** "1234.50" → "1234,50": Excel in italiano lo legge come numero. */
const num = (v: string | null | undefined) => (v ? v.replace('.', ',') : '')
const itDate = (iso: string | null | undefined) =>
  iso ? iso.slice(0, 10).split('-').reverse().join('/') : ''
const safe = (s: string) =>
  // eslint-disable-next-line no-control-regex
  s.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '').slice(0, 150) || 'documento'

export interface AccountantDeps {
  database: AppDatabase
  dataDir: string
  renderPdf?: RenderPdf
}

interface Job {
  status: AccountantJobStatus
}

export class AccountantJobs {
  private readonly jobs = new Map<string, Job>()

  constructor(private readonly deps: AccountantDeps) {}

  start(input: { from: string; to: string; path: string; includePdf: boolean }): string {
    if (input.from > input.to)
      throw new ValidationError([{ path: 'to', message: 'La fine del periodo viene prima dell’inizio.' }])
    if (!isAbsolute(input.path)) throw new BadRequestError('Percorso non valido.')
    if (input.includePdf && !this.deps.renderPdf)
      throw new BadRequestError('Generazione dei PDF non disponibile.')
    const path = input.path.toLowerCase().endsWith('.zip') ? input.path : `${input.path}.zip`
    const id = randomUUID()
    const job: Job = {
      status: {
        id,
        done: false,
        processed: 0,
        total: 0,
        error: null,
        path,
        counts: { issued: 0, received: 0, pdf: 0, receipts: 0 },
      },
    }
    this.jobs.set(id, job)
    void this.run(job, { ...input, path })
    return id
  }

  status(id: string): AccountantJobStatus | null {
    const job = this.jobs.get(id)
    return job ? structuredClone(job.status) : null
  }

  private async run(job: Job, input: { from: string; to: string; path: string; includePdf: boolean }) {
    const { db } = this.deps.database
    const s = job.status
    const tmp = join(dirname(input.path), `.${randomUUID()}.zip.parziale`)
    let zip: ZipWriter | null = null
    try {
      zip = new ZipWriter(tmp)
      const inPeriod = between(documents.date, input.from, input.to)
      const ids = db
        .select({ id: documents.id })
        .from(documents)
        .where(
          and(
            eq(documents.status, 'issued'),
            inArray(documents.kind, [...SALES, 'self_invoice', 'purchase']),
            inPeriod,
          ),
        )
        .orderBy(asc(documents.date), asc(documents.id))
        .all()
        .map((r) => r.id)
      s.total = ids.length
      const docRows: (string | number | null)[][] = [
        [
          'Registro',
          'Tipo',
          'Tipo documento',
          'Numero',
          'Data',
          'Controparte',
          'Partita IVA',
          'Codice fiscale',
          'Imponibile',
          'IVA',
          'Totale',
          'Ritenuta',
          'Netto a pagare',
          'Valuta',
          'Cambio',
          'Totale in EUR',
          'Stato SdI',
          'Origine',
          'File',
        ],
      ]
      const vatRows: (string | number | null)[][] = [
        [
          'Registro',
          'Documento',
          'Data',
          'Controparte',
          'Aliquota',
          'Natura',
          'Imponibile',
          'Imposta',
          'Riferimento normativo',
        ],
      ]

      for (const id of ids) {
        const d = getDocument(this.deps.database, id)
        const register =
          d.kind === 'purchase' ? 'Acquisti' : d.kind === 'self_invoice' ? 'Autofatture' : 'Vendite'
        const folder =
          d.kind === 'purchase'
            ? 'fatture-ricevute'
            : d.kind === 'self_invoice'
              ? 'autofatture'
              : 'fatture-emesse'
        const number = d.displayNumber ?? d.externalNumber ?? ''
        const contact = (d.contact ?? {}) as { vatNumber?: string; taxCode?: string }
        let fileName = ''
        if (d.originalFileName && d.source !== 'manual') {
          const original = db
            .select({ f: documents.originalFile })
            .from(documents)
            .where(eq(documents.id, id))
            .get()?.f
          if (original) {
            try {
              fileName = zip.add(
                `${folder}/${safe(d.originalFileName)}`,
                readFileSync(join(this.deps.dataDir, original)),
              )
            } catch {
              fileName = ''
            }
          }
        } else if (!d.health && d.kind !== 'purchase') {
          fileName = this.addSentXml(zip, folder, d)
          s.counts.receipts += this.addReceipts(zip, d.id)
        }
        if (fileName) {
          if (d.kind === 'purchase') s.counts.received++
          else s.counts.issued++
        }
        if (input.includePdf && d.kind !== 'purchase' && d.kind !== 'self_invoice' && this.deps.renderPdf) {
          const pdf = await this.deps.renderPdf(documentPdfHtml(this.deps.database, id).html)
          zip.add(`pdf/${pdfFileName(d)}`, pdf)
          s.counts.pdf++
        }
        docRows.push([
          register,
          KINDS[d.kind].label + (d.health ? ' sanitaria' : ''),
          d.documentType
            ? `${d.documentType} ${DOCUMENT_TYPES[d.documentType as keyof typeof DOCUMENT_TYPES] ?? ''}`.trim()
            : '',
          number,
          itDate(d.date),
          d.contactName,
          contact.vatNumber ?? '',
          contact.taxCode ?? '',
          num(d.totals.taxable),
          num(d.totals.tax),
          num(d.totals.total),
          num(d.totals.withholdingAmount),
          num(d.totals.net),
          d.currency,
          d.exchangeRate ? d.exchangeRate.replace('.', ',') : '',
          num(d.eur.total),
          d.sdiStatus ? SDI_STATUS_LABELS[d.sdiStatus] : '',
          d.source === 'manual' ? 'Creato in app' : d.source === 'sdi' ? 'Ricevuto dallo SdI' : 'Importato',
          fileName,
        ])
        for (const v of d.totals.vatSummary)
          vatRows.push([
            register,
            number,
            itDate(d.date),
            d.contactName,
            num(v.rate),
            v.nature ?? '',
            num(v.taxable),
            num(v.tax),
            v.legalReference ?? '',
          ])
        s.processed++
        // Lascia rispondere il core alle altre richieste fra un documento e l'altro.
        await new Promise((r) => setImmediate(r))
      }

      const payments = db
        .select({
          documentId: documentPayments.documentId,
          amount: documentPayments.amount,
          date: documentPayments.date,
          method: documentPayments.method,
          notes: documentPayments.notes,
        })
        .from(documentPayments)
        .where(between(documentPayments.date, input.from, input.to))
        .orderBy(asc(documentPayments.date), asc(documentPayments.id))
        .all()
      const payRows: (string | number | null)[][] = [
        ['Data incasso', 'Fattura', 'Data fattura', 'Cliente', 'Importo', 'Valuta', 'Metodo', 'Note'],
      ]
      for (const p of payments) {
        const d = getDocument(this.deps.database, p.documentId)
        const cents = `${Math.floor(p.amount / 100)}.${String(p.amount % 100).padStart(2, '0')}`
        payRows.push([
          itDate(p.date),
          d.displayNumber ?? d.externalNumber ?? '',
          itDate(d.date),
          d.contactName,
          num(cents),
          d.currency,
          PAYMENT_METHODS[p.method as keyof typeof PAYMENT_METHODS] ?? p.method,
          p.notes,
        ])
      }

      zip.add('riepilogo/documenti.csv', csv(docRows))
      zip.add('riepilogo/righe-iva.csv', csv(vatRows))
      zip.add('riepilogo/incassi.csv', csv(payRows))
      zip.add('LEGGIMI.txt', readme(input.from, input.to, s.counts, input.includePdf))
      zip.close()
      renameSync(tmp, input.path)
    } catch (err) {
      zip?.abort()
      rmSync(tmp, { force: true })
      s.error = err instanceof Error ? err.message : String(err)
    } finally {
      s.done = true
    }
  }

  /** XML esatto dell'ultimo invio valido allo SdI; se non c'è, l'XML rigenerato dai dati congelati. */
  private addSentXml(zip: ZipWriter, folder: string, d: DocumentDetail): string {
    const { db } = this.deps.database
    const sent = db
      .select({ fileName: sdiSubmissions.fileName, xml: sdiSubmissions.xml })
      .from(sdiSubmissions)
      .where(and(eq(sdiSubmissions.documentId, d.id), notInArray(sdiSubmissions.status, [...UNUSABLE])))
      .orderBy(desc(sdiSubmissions.id))
      .get()
    if (sent) return zip.add(`${folder}/${sent.fileName}`, sent.xml)
    try {
      const x = documentXml(this.deps.database, d.id)
      return zip.add(`${folder}/non-inviate/${x.fileName}`, x.xml)
    } catch {
      return ''
    }
  }

  private addReceipts(zip: ZipWriter, documentId: number): number {
    const { db } = this.deps.database
    const rows = db
      .select({ fileName: sdiReceipts.fileName, content: sdiReceipts.content })
      .from(sdiReceipts)
      .innerJoin(sdiSubmissions, eq(sdiSubmissions.id, sdiReceipts.submissionId))
      .where(eq(sdiSubmissions.documentId, documentId))
      .all()
    for (const r of rows) zip.add(`ricevute-sdi/${safe(r.fileName)}`, r.content)
    return rows.length
  }
}

function readme(from: string, to: string, counts: AccountantJobStatus['counts'], pdf: boolean): string {
  return [
    `Pacchetto per il commercialista – documenti dal ${itDate(from)} al ${itDate(to)}`,
    `Preparato con Fatture in Casa il ${itDate(new Date().toISOString())}.`,
    '',
    `fatture-emesse/       XML delle fatture e note di credito emesse (${counts.issued} file fra emesse e autofatture).`,
    '                      Per quelle inviate allo SdI è il file esatto trasmesso; in "non-inviate" quelle mai',
    '                      trasmesse o non ancora consegnate. Le fatture importate sono i file originali.',
    `fatture-ricevute/     File originali delle fatture dei fornitori (${counts.received}), XML o p7m così come sono arrivati.`,
    '                      Gli acquisti registrati a mano non hanno un file: sono solo nel riepilogo.',
    'autofatture/          XML delle autofatture (TD16–TD19).',
    `ricevute-sdi/         Ricevute e notifiche dello SdI (${counts.receipts}).`,
    ...(pdf ? [`pdf/                  Copie in PDF dei documenti emessi (${counts.pdf}).`] : []),
    'riepilogo/            documenti.csv, righe-iva.csv, incassi.csv: si aprono con Excel o LibreOffice',
    '                      (separatore ";", virgola per i decimali).',
    '',
    'Gli incassi sono quelli registrati nel periodo, anche di fatture emesse prima.',
    '',
  ].join('\r\n')
}
