// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { z } from 'zod'
import {
  ACTIVITY_TYPES,
  DEFAULT_WITHHOLDING_RATE,
  TAX_REGIME_CODES,
  WELFARE_FUND_CODES,
  WITHHOLDING_REASONS,
} from './codes'
import { FEATURES } from './features'
import {
  isValidEmail,
  isValidIban,
  isValidItalianPostalCode,
  isValidItalianTaxCode,
  isValidItalianVat,
  isValidPersonTaxCode,
  isValidProvince,
  normalizeCode,
  normalizeVatNumber,
} from './validators'

const text = (max: number, label: string) =>
  z.string().max(max, { error: `${label}: al massimo ${max} caratteri.` })
const rate = (label: string) =>
  z
    .string()
    .regex(/^\d{1,3}(\.\d{1,2})?$/, { error: `${label}: una percentuale con al massimo due decimali.` })

/** Dati dell'azienda (SPECS §4). */
export const CompanyShape = z.object({
  activityType: z.enum(ACTIVITY_TYPES),
  taxRegime: z.enum(TAX_REGIME_CODES),
  name: text(80, 'Ragione sociale'),
  firstName: text(60, 'Nome'),
  lastName: text(60, 'Cognome'),
  country: z.string().regex(/^[A-Z]{2}$/),
  vatNumber: z.string(),
  taxCode: text(16, 'Codice fiscale'),
  address: text(60, 'Indirizzo'),
  streetNumber: text(8, 'Numero civico'),
  postalCode: text(5, 'CAP'),
  city: text(60, 'Comune'),
  province: text(2, 'Provincia'),
  rea: z.object({
    enabled: z.boolean(),
    office: text(2, 'Ufficio REA'),
    number: text(20, 'Numero REA'),
    shareCapital: z.string(),
    soleShareholder: z.enum(['', 'SU', 'SM']),
    liquidation: z.enum(['LN', 'LS']),
  }),
  email: text(256, 'Email'),
  pec: text(256, 'PEC'),
  phone: text(12, 'Telefono'),
  iban: text(34, 'IBAN'),
  paymentBeneficiary: text(200, 'Beneficiario'),
  welfareFund: z.object({
    enabled: z.boolean(),
    type: z.enum(WELFARE_FUND_CODES),
    rate: rate('Aliquota della cassa'),
    subjectToWithholding: z.boolean(),
  }),
  withholding: z.object({
    enabled: z.boolean(),
    rate: rate('Aliquota della ritenuta'),
    reason: z.enum(WITHHOLDING_REASONS),
  }),
  featureOverrides: z.partialRecord(z.enum(FEATURES), z.boolean()),
})
export type CompanyInput = z.infer<typeof CompanyShape>

export const EMPTY_COMPANY: CompanyInput = {
  activityType: 'professional',
  taxRegime: 'RF01',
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
  rea: { enabled: false, office: '', number: '', shareCapital: '', soleShareholder: '', liquidation: 'LN' },
  email: '',
  pec: '',
  phone: '',
  iban: '',
  paymentBeneficiary: '',
  welfareFund: { enabled: false, type: 'TC22', rate: '4', subjectToWithholding: true },
  withholding: { enabled: false, rate: DEFAULT_WITHHOLDING_RATE, reason: 'A' },
  featureOverrides: {},
}

export function normalizeCompany(raw: CompanyInput): CompanyInput {
  const t = (s: string) => s.trim().replace(/\s+/g, ' ')
  return {
    ...raw,
    name: t(raw.name),
    firstName: t(raw.firstName),
    lastName: t(raw.lastName),
    country: normalizeCode(raw.country) || 'IT',
    vatNumber: normalizeVatNumber(raw.vatNumber, raw.country || 'IT'),
    taxCode: normalizeCode(raw.taxCode),
    address: t(raw.address),
    streetNumber: t(raw.streetNumber),
    postalCode: normalizeCode(raw.postalCode),
    city: t(raw.city),
    province: normalizeCode(raw.province),
    rea: {
      ...raw.rea,
      office: normalizeCode(raw.rea.office),
      number: normalizeCode(raw.rea.number),
      shareCapital: raw.rea.shareCapital.trim().replace(',', '.'),
    },
    email: t(raw.email).toLowerCase(),
    pec: t(raw.pec).toLowerCase(),
    phone: t(raw.phone),
    iban: normalizeCode(raw.iban),
    paymentBeneficiary: t(raw.paymentBeneficiary),
    welfareFund: { ...raw.welfareFund, rate: raw.welfareFund.rate.trim().replace(',', '.') },
    withholding: { ...raw.withholding, rate: raw.withholding.rate.trim().replace(',', '.') },
  }
}

type Ctx = z.RefinementCtx
const issue = (ctx: Ctx, path: (string | number)[], message: string) =>
  ctx.addIssue({ code: 'custom', path, message })

export function checkCompany(c: CompanyInput, ctx: Ctx): void {
  const soleTrader = c.firstName !== '' || c.lastName !== ''
  if (soleTrader) {
    if (!c.firstName) issue(ctx, ['firstName'], 'Indica il nome.')
    if (!c.lastName) issue(ctx, ['lastName'], 'Indica il cognome.')
  } else if (!c.name) issue(ctx, ['name'], 'Indica la ragione sociale, oppure nome e cognome.')

  if (!c.vatNumber) issue(ctx, ['vatNumber'], 'La partita IVA è obbligatoria.')
  else if (c.country === 'IT' && !isValidItalianVat(c.vatNumber))
    issue(ctx, ['vatNumber'], 'Partita IVA non valida: controlla le 11 cifre.')

  if (c.taxCode && !isValidItalianTaxCode(c.taxCode))
    issue(
      ctx,
      ['taxCode'],
      'Codice fiscale non valido: 16 caratteri per le persone, 11 cifre per le società.',
    )
  if (soleTrader && c.taxCode && !isValidPersonTaxCode(c.taxCode))
    issue(ctx, ['taxCode'], 'Per una ditta individuale serve il codice fiscale personale (16 caratteri).')
  if (soleTrader && !c.taxCode)
    issue(ctx, ['taxCode'], 'Per una ditta individuale serve il codice fiscale personale.')

  if (c.postalCode && !isValidItalianPostalCode(c.postalCode))
    issue(ctx, ['postalCode'], 'Il CAP ha 5 cifre.')
  if (c.province && !isValidProvince(c.province))
    issue(ctx, ['province'], 'La provincia è una sigla di due lettere (es. RM).')

  if (c.rea.enabled) {
    if (!isValidProvince(c.rea.office))
      issue(ctx, ['rea', 'office'], "Indica la provincia dell'ufficio REA (es. MI).")
    if (!c.rea.number) issue(ctx, ['rea', 'number'], 'Indica il numero REA.')
    if (c.rea.shareCapital && !/^\d+(\.\d{1,2})?$/.test(c.rea.shareCapital))
      issue(ctx, ['rea', 'shareCapital'], 'Capitale sociale: un importo, per esempio 10000,00.')
  }

  if (c.email && !isValidEmail(c.email)) issue(ctx, ['email'], 'Indirizzo email non valido.')
  if (c.pec && !isValidEmail(c.pec)) issue(ctx, ['pec'], 'Indirizzo PEC non valido.')
  if (c.phone && !/^[+\d][\d ]{4,11}$/.test(c.phone)) issue(ctx, ['phone'], 'Telefono: da 5 a 12 cifre.')
  if (c.iban && !isValidIban(c.iban)) issue(ctx, ['iban'], 'IBAN non valido: controlla le cifre.')

  if (c.withholding.enabled && c.taxRegime === 'RF19')
    issue(ctx, ['withholding', 'enabled'], 'Nel regime forfettario non si applica la ritenuta.')
  for (const [path, r] of [
    [['welfareFund', 'rate'], c.welfareFund.rate],
    [['withholding', 'rate'], c.withholding.rate],
  ] as const) {
    if (Number(r) > 100) issue(ctx, [...path], 'La percentuale non può superare 100.')
  }
}

/** Lo stato in cui l'azienda può emettere fatture elettroniche: servono i dati della sede (SPECS §10). */
export function missingForInvoicing(c: CompanyInput): string[] {
  const missing: string[] = []
  if (!c.address) missing.push('indirizzo')
  if (!c.postalCode) missing.push('CAP')
  if (!c.city) missing.push('comune')
  if (!c.province) missing.push('provincia')
  return missing
}

export const CompanySchema = z.preprocess(
  (v) =>
    v && typeof v === 'object' ? normalizeCompany({ ...EMPTY_COMPANY, ...(v as Partial<CompanyInput>) }) : v,
  CompanyShape.superRefine(checkCompany),
)

export const Company = CompanyShape.extend({ updatedAt: z.string() })
export type Company = z.infer<typeof Company>

export function companyDisplayName(c: Pick<CompanyInput, 'name' | 'firstName' | 'lastName'>): string {
  return c.name || `${c.firstName} ${c.lastName}`.trim()
}
