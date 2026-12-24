// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import {
  displayNumber,
  EMPTY_CONTACT,
  EMPTY_LINE,
  KINDS,
  resolveFeatures,
  type DocumentDetail,
  type DocumentDraft,
  type LineInput,
} from '@fic/shared'
import { getCompany, getLogo, getNumberFormat, getPdfCredit } from '../company'
import { createContact } from '../contacts'
import type { AppDatabase } from '../db/connection'
import { createDocument, loadDocument } from '../documents'
import { BadRequestError } from '../errors'
import { documentHtml } from '../pdf/document-html'

/**
 * Fattura di esempio per vedere com'è fatta l'email a un cliente (Dati azienda › Email ai clienti). Cliente e
 * fattura passano per le stesse funzioni di un documento vero, con le impostazioni dell'azienda (forfettario,
 * cassa, ritenuta), dentro una transazione che poi si annulla: nel database non resta niente e la numerazione
 * non cambia. La fattura risulta emessa con il numero 1 dell'anno.
 */

export interface SampleInvoice {
  detail: DocumentDetail
  pdfHtml: string
}

/** Cliente inventato: partita IVA con la cifra di controllo giusta, non registrata al VIES. */
const SAMPLE_CONTACT = {
  ...EMPTY_CONTACT,
  name: 'Cliente di esempio srl',
  vatNumber: '01122334459',
  address: 'Via Garibaldi',
  streetNumber: '10',
  postalCode: '40121',
  city: 'Bologna',
  province: 'BO',
}

class Rollback extends Error {}

const isoDate = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

export function sampleInvoice(database: AppDatabase, today: Date = new Date()): SampleInvoice {
  const company = getCompany(database)
  if (!company) throw new BadRequestError('Prima completa i Dati azienda.')
  const features = resolveFeatures({
    activityType: company.activityType,
    taxRegime: company.taxRegime,
    overrides: company.featureOverrides,
  })
  const flatRate = company.taxRegime === 'RF19'
  const professional = company.activityType !== 'business'
  // Righe di vendita come nel modulo di una nuova fattura: nel forfettario senza IVA, natura N2.2 (SPECS §8).
  const vat: Pick<LineInput, 'vatRate' | 'vatNature'> = flatRate
    ? { vatRate: '0', vatNature: 'N2.2' }
    : { vatRate: '22', vatNature: null }
  const lines: LineInput[] = professional
    ? [
        { ...EMPTY_LINE, ...vat, description: 'Consulenza professionale (esempio)', unitPrice: '500' },
        {
          ...EMPTY_LINE,
          ...vat,
          description: 'Assistenza (esempio)',
          quantity: '2',
          unit: 'ore',
          unitPrice: '60',
        },
      ]
    : [
        {
          ...EMPTY_LINE,
          ...vat,
          description: 'Prodotto di esempio',
          quantity: '4',
          unit: 'pz',
          unitPrice: '85',
        },
        { ...EMPTY_LINE, ...vat, description: 'Trasporto (esempio)', unitPrice: '40' },
      ]
  const due = new Date(today)
  due.setDate(due.getDate() + 30)

  let result: SampleInvoice | null = null
  try {
    database.sqlite.transaction(() => {
      const contact = createContact(database, SAMPLE_CONTACT)
      const draft: DocumentDraft = {
        kind: 'invoice',
        documentType: KINDS.invoice.defaultType,
        contactId: contact.id,
        date: isoDate(today),
        dueDate: isoDate(due),
        reason: '',
        notes: '',
        currency: 'EUR',
        exchangeRate: null,
        exchangeRateDate: null,
        exchangeRateSource: null,
        welfareFund:
          features.welfareFund && company.welfareFund.enabled
            ? {
                type: company.welfareFund.type,
                rate: company.welfareFund.rate,
                subjectToWithholding: company.welfareFund.subjectToWithholding,
              }
            : null,
        withholding:
          features.withholding && company.withholding.enabled
            ? { rate: company.withholding.rate, reason: company.withholding.reason }
            : null,
        // Sopra 77,47 euro senza IVA serve il bollo: il forfettario lo applica sempre in questo esempio.
        stampDuty: flatRate,
        relatedDocumentId: null,
        lines,
      }
      const created = createDocument(database, draft)
      const year = today.getFullYear()
      const detail: DocumentDetail = {
        ...created,
        status: 'issued',
        number: 1,
        year,
        displayNumber: displayNumber('invoice', 1, year, getNumberFormat(database)),
        issuedAt: today.toISOString(),
      }
      const doc = loadDocument(database, created.id)
      result = {
        detail,
        pdfHtml: documentHtml({
          detail,
          company: doc.company,
          contact: doc.contact,
          logo: getLogo(database),
          credit: getPdfCredit(database),
        }),
      }
      throw new Rollback()
    })()
  } catch (err) {
    if (!(err instanceof Rollback)) throw err
  }
  if (!result) throw new Error('Fattura di esempio non generata.')
  return result
}
