// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { z } from 'zod'
import { CONTACT_TYPE_CODES } from './codes'
import {
  isValidEmail,
  isValidItalianPostalCode,
  isValidItalianTaxCode,
  isValidItalianVat,
  isValidPaOfficeCode,
  isValidProvince,
  isValidRecipientCode,
  normalizeCode,
  normalizeVatNumber,
} from './validators'

/** Le lunghezze massime seguono i limiti FatturaPA (SPECS §5). Le stringhe vuote valgono "non indicato". */
const text = (max: number, label: string) =>
  z.string().max(max, { error: `${label}: al massimo ${max} caratteri.` })

export const ContactShape = z.object({
  isCustomer: z.boolean(),
  isSupplier: z.boolean(),
  type: z.enum(CONTACT_TYPE_CODES),
  name: text(80, 'Ragione sociale'),
  firstName: text(60, 'Nome'),
  lastName: text(60, 'Cognome'),
  country: z.string().regex(/^[A-Z]{2}$/, { error: 'Paese: usa il codice di due lettere (IT, DE, FR…).' }),
  vatNumber: text(28, 'Partita IVA'),
  taxCode: text(16, 'Codice fiscale'),
  address: text(60, 'Indirizzo'),
  streetNumber: text(8, 'Numero civico'),
  postalCode: text(10, 'CAP'),
  city: text(60, 'Comune'),
  province: text(2, 'Provincia'),
  recipientCode: text(7, 'Codice destinatario'),
  pec: text(256, 'PEC'),
  email: text(256, 'Email'),
  phone: text(12, 'Telefono'),
  notes: text(5000, 'Note'),
})
export type ContactInput = z.infer<typeof ContactShape>

export const EMPTY_CONTACT: ContactInput = {
  isCustomer: true,
  isSupplier: false,
  type: 'business',
  name: '',
  firstName: '',
  lastName: '',
  country: 'IT',
  vatNumber: '',
  taxCode: '',
  address: '',
  streetNumber: '',
  postalCode: '',
  city: '',
  province: '',
  recipientCode: '',
  pec: '',
  email: '',
  phone: '',
  notes: '',
}

/** Normalizzazione comune a form, import e core: spazi, maiuscole, prefisso paese della partita IVA. */
export function normalizeContact(raw: ContactInput): ContactInput {
  const trimmed = Object.fromEntries(
    Object.entries(raw).map(([k, v]) => [k, typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : v]),
  ) as ContactInput
  const country = normalizeCode(trimmed.country) || 'IT'
  return {
    ...trimmed,
    country,
    vatNumber: normalizeVatNumber(trimmed.vatNumber, country),
    taxCode: normalizeCode(trimmed.taxCode),
    postalCode: normalizeCode(trimmed.postalCode),
    province: normalizeCode(trimmed.province),
    recipientCode: normalizeCode(trimmed.recipientCode),
    pec: trimmed.pec.toLowerCase(),
    email: trimmed.email.toLowerCase(),
  }
}

type Ctx = z.RefinementCtx
const issue = (ctx: Ctx, path: string, message: string) =>
  ctx.addIssue({ code: 'custom', path: [path], message })

/** Regole di §5, condivise da form, import da CSV e core. */
export function checkContact(c: ContactInput, ctx: Ctx): void {
  const italian = c.country === 'IT'
  if (!c.isCustomer && !c.isSupplier)
    issue(ctx, 'isCustomer', 'Indica se è un cliente, un fornitore o entrambi.')

  const hasPersonName = c.firstName !== '' && c.lastName !== ''
  if (c.name === '' && !hasPersonName) {
    if (c.type === 'person' || c.firstName || c.lastName) {
      if (!c.firstName) issue(ctx, 'firstName', 'Indica il nome.')
      if (!c.lastName) issue(ctx, 'lastName', 'Indica il cognome.')
    } else issue(ctx, 'name', 'Indica la ragione sociale.')
  }

  if (c.vatNumber) {
    if (italian && !isValidItalianVat(c.vatNumber))
      issue(ctx, 'vatNumber', 'Partita IVA non valida: controlla le 11 cifre.')
    else if (!italian && !/^[A-Z0-9]{2,28}$/.test(c.vatNumber))
      issue(ctx, 'vatNumber', 'Partita IVA estera: solo lettere e cifre, senza il prefisso del paese.')
  }
  if (c.taxCode && italian && !isValidItalianTaxCode(c.taxCode))
    issue(ctx, 'taxCode', 'Codice fiscale non valido: 16 caratteri per le persone, 11 cifre per le società.')

  // Un soggetto estero può non avere un identificativo fiscale (per esempio un fornitore extra UE): per le
  // vendite all'estero la partita IVA si controlla all'emissione.
  if (italian && c.type !== 'person' && !c.vatNumber && !c.taxCode)
    issue(ctx, 'vatNumber', 'Indica la partita IVA o il codice fiscale.')
  if (c.type === 'person' && italian && !c.taxCode)
    issue(ctx, 'taxCode', 'Per un privato italiano serve il codice fiscale.')

  if (c.postalCode) {
    if (italian && !isValidItalianPostalCode(c.postalCode))
      issue(ctx, 'postalCode', 'Il CAP italiano ha 5 cifre.')
  }
  if (c.province && !isValidProvince(c.province))
    issue(ctx, 'province', 'La provincia è una sigla di due lettere (es. RM).')

  if (c.type === 'public_administration') {
    if (!c.recipientCode)
      issue(ctx, 'recipientCode', "Per la PA serve il codice univoco dell'ufficio (6 caratteri).")
    else if (!isValidPaOfficeCode(c.recipientCode))
      issue(ctx, 'recipientCode', "Il codice univoco dell'ufficio PA ha 6 caratteri, lettere e cifre.")
  } else if (c.recipientCode && !isValidRecipientCode(c.recipientCode)) {
    issue(ctx, 'recipientCode', 'Il codice destinatario ha 7 caratteri, lettere e cifre.')
  }

  if (c.pec && !isValidEmail(c.pec)) issue(ctx, 'pec', 'Indirizzo PEC non valido.')
  if (c.email && !isValidEmail(c.email)) issue(ctx, 'email', 'Indirizzo email non valido.')
  if (c.phone && !/^[+\d][\d ]{4,11}$/.test(c.phone)) issue(ctx, 'phone', 'Telefono: da 5 a 12 cifre.')
}

/** Schema completo: normalizza, poi controlla. L'output è il contatto normalizzato. */
export const ContactSchema = z.preprocess(
  (v) =>
    v && typeof v === 'object' ? normalizeContact({ ...EMPTY_CONTACT, ...(v as Partial<ContactInput>) }) : v,
  ContactShape.superRefine(checkContact),
)

export const Contact = ContactShape.extend({
  id: z.number().int(),
  displayName: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  deletedAt: z.string().nullable(),
})
export type Contact = z.infer<typeof Contact>

export function contactDisplayName(c: Pick<ContactInput, 'name' | 'firstName' | 'lastName'>): string {
  return c.name || `${c.firstName} ${c.lastName}`.trim()
}
