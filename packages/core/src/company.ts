// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import {
  Company,
  CompanySchema,
  FEATURES,
  type CompanyInput,
  type Feature,
  type LegalStorage,
  type NumberFormat,
} from '@fic/shared'
import { eq } from 'drizzle-orm'
import type { AppDatabase } from './db/connection'
import { company } from './db/schema'
import { now, ValidationError } from './errors'

type Row = typeof company.$inferSelect

function toCompany(r: Row): Company {
  const overrides = JSON.parse(r.featureOverrides) as Record<string, boolean>
  return Company.parse({
    activityType: r.activityType,
    taxRegime: r.taxRegime,
    name: r.name,
    firstName: r.firstName,
    lastName: r.lastName,
    country: r.country,
    vatNumber: r.vatNumber,
    taxCode: r.taxCode,
    address: r.address,
    streetNumber: r.streetNumber,
    postalCode: r.postalCode,
    city: r.city,
    province: r.province,
    rea: {
      enabled: r.reaEnabled,
      office: r.reaOffice,
      number: r.reaNumber,
      shareCapital: r.reaShareCapital,
      soleShareholder: r.reaSoleShareholder,
      liquidation: r.reaLiquidation,
    },
    email: r.email,
    pec: r.pec,
    phone: r.phone,
    iban: r.iban,
    paymentBeneficiary: r.paymentBeneficiary,
    welfareFund: {
      enabled: r.welfareEnabled,
      type: r.welfareType,
      rate: r.welfareRate,
      subjectToWithholding: r.welfareSubjectToWithholding,
    },
    withholding: { enabled: r.withholdingEnabled, rate: r.withholdingRate, reason: r.withholdingReason },
    featureOverrides: Object.fromEntries(
      Object.entries(overrides).filter(([k]) => (FEATURES as readonly string[]).includes(k)),
    ) as Partial<Record<Feature, boolean>>,
    updatedAt: r.updatedAt,
  })
}

function toRow(c: CompanyInput) {
  return {
    activityType: c.activityType,
    taxRegime: c.taxRegime,
    name: c.name,
    firstName: c.firstName,
    lastName: c.lastName,
    country: c.country,
    vatNumber: c.vatNumber,
    taxCode: c.taxCode,
    address: c.address,
    streetNumber: c.streetNumber,
    postalCode: c.postalCode,
    city: c.city,
    province: c.province,
    reaEnabled: c.rea.enabled,
    reaOffice: c.rea.office,
    reaNumber: c.rea.number,
    reaShareCapital: c.rea.shareCapital,
    reaSoleShareholder: c.rea.soleShareholder,
    reaLiquidation: c.rea.liquidation,
    email: c.email,
    pec: c.pec,
    phone: c.phone,
    iban: c.iban,
    paymentBeneficiary: c.paymentBeneficiary,
    welfareEnabled: c.welfareFund.enabled,
    welfareType: c.welfareFund.type,
    welfareRate: c.welfareFund.rate,
    welfareSubjectToWithholding: c.welfareFund.subjectToWithholding,
    withholdingEnabled: c.withholding.enabled,
    withholdingRate: c.withholding.rate,
    withholdingReason: c.withholding.reason,
    featureOverrides: JSON.stringify(c.featureOverrides),
  }
}

export function getCompany({ db }: AppDatabase): Company | null {
  const row = db.select().from(company).where(eq(company.id, 1)).get()
  return row ? toCompany(row) : null
}

export function saveCompany({ db }: AppDatabase, input: unknown): Company {
  const parsed = CompanySchema.safeParse(input)
  if (!parsed.success) throw ValidationError.from(parsed.error)
  const values = { ...toRow(parsed.data), updatedAt: now() }
  db.insert(company)
    .values({ id: 1, ...values, createdAt: values.updatedAt })
    .onConflictDoUpdate({ target: company.id, set: values })
    .run()
  return getCompany({ db } as AppDatabase) as Company
}

/** "Generato con Fatture in Casa" nel piè di pagina dei PDF: attivo finché l'utente non lo toglie. */
export function getPdfCredit({ db }: AppDatabase): boolean {
  return db.select({ c: company.pdfCredit }).from(company).where(eq(company.id, 1)).get()?.c ?? true
}

export function setPdfCredit({ db }: AppDatabase, enabled: boolean): boolean {
  const updated = db
    .update(company)
    .set({ pdfCredit: enabled, updatedAt: now() })
    .where(eq(company.id, 1))
    .run()
  if (updated.changes === 0)
    throw new ValidationError([{ path: 'pdfCredit', message: "Prima inserisci i dati dell'azienda." }])
  return enabled
}

/** Formato del numero dei prossimi documenti emessi: "1/2026" finché l'utente non sceglie "2026-001". */
export function getNumberFormat({ db }: AppDatabase): NumberFormat {
  return (
    db.select({ f: company.numberFormat }).from(company).where(eq(company.id, 1)).get()?.f ?? 'number_year'
  )
}

export function setNumberFormat({ db }: AppDatabase, format: NumberFormat): NumberFormat {
  const updated = db
    .update(company)
    .set({ numberFormat: format, updatedAt: now() })
    .where(eq(company.id, 1))
    .run()
  if (updated.changes === 0)
    throw new ValidationError([{ path: 'format', message: "Prima inserisci i dati dell'azienda." }])
  return format
}

/** Logo dell'azienda per PDF ed email: data URL PNG, JPEG o SVG, al massimo 512 KB. */
export const LOGO_MAX_BYTES = 512 * 1024
const LOGO_PATTERN = /^data:image\/(png|jpeg|svg\+xml);base64,[A-Za-z0-9+/]+=*$/

export function getLogo({ db }: AppDatabase): string | null {
  const row = db.select({ logo: company.logo }).from(company).where(eq(company.id, 1)).get()
  return row?.logo || null
}

export function setLogo({ db }: AppDatabase, dataUrl: string | null): null {
  if (dataUrl !== null) {
    if (!LOGO_PATTERN.test(dataUrl))
      throw new ValidationError([{ path: 'logo', message: 'Il logo deve essere un file PNG, JPEG o SVG.' }])
    const bytes = Math.floor(((dataUrl.length - dataUrl.indexOf(',') - 1) * 3) / 4)
    if (bytes > LOGO_MAX_BYTES)
      throw new ValidationError([{ path: 'logo', message: 'Il logo può pesare al massimo 512 KB.' }])
  }
  const updated = db
    .update(company)
    .set({ logo: dataUrl ?? '', updatedAt: now() })
    .where(eq(company.id, 1))
    .run()
  if (updated.changes === 0)
    throw new ValidationError([{ path: 'logo', message: "Prima inserisci i dati dell'azienda." }])
  return null
}

/** Conservazione a norma (SPECS §22): servizio gratuito dell'Agenzia delle Entrate, un altro servizio, o nulla. */
export function getLegalStorage({ db }: AppDatabase): LegalStorage {
  const row = db
    .select({ method: company.legalStorageMethod, at: company.legalStorageConfirmedAt })
    .from(company)
    .where(eq(company.id, 1))
    .get()
  return { method: row?.method ?? null, confirmedAt: row?.at ?? null }
}

export function setLegalStorage({ db }: AppDatabase, method: 'ade' | 'other' | null): LegalStorage {
  const updated = db
    .update(company)
    .set({ legalStorageMethod: method, legalStorageConfirmedAt: method ? now() : null })
    .where(eq(company.id, 1))
    .run()
  if (updated.changes === 0)
    throw new ValidationError([{ path: 'method', message: "Prima inserisci i dati dell'azienda." }])
  return getLegalStorage({ db } as AppDatabase)
}
