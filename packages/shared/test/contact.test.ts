// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it } from 'vitest'
import { ContactSchema, EMPTY_CONTACT, type ContactInput } from '../src/contact'
import { CompanySchema, EMPTY_COMPANY } from '../src/company'

const issues = (r: { success: boolean; error?: { issues: { path: PropertyKey[]; message: string }[] } }) =>
  r.success ? {} : Object.fromEntries(r.error!.issues.map((i) => [i.path.join('.'), i.message]))
const contact = (over: Partial<ContactInput>) => ContactSchema.safeParse({ ...EMPTY_CONTACT, ...over })

describe('anagrafica', () => {
  it('normalizza prima di controllare', () => {
    const r = contact({
      name: '  Rossi   Impianti srl ',
      vatNumber: 'it 0123 4567 897',
      province: 'mi',
      recipientCode: 'abc1234',
    })
    expect(r.success).toBe(true)
    expect(r.data).toMatchObject({
      name: 'Rossi Impianti srl',
      vatNumber: '01234567897',
      province: 'MI',
      recipientCode: 'ABC1234',
    })
  })

  it('azienda: serve partita IVA o codice fiscale', () => {
    expect(issues(contact({ name: 'Ditta' }))).toHaveProperty('vatNumber')
    expect(contact({ name: 'Ditta', taxCode: '01234567897' }).success).toBe(true)
  })

  it('privato italiano: nome, cognome e codice fiscale', () => {
    const e = issues(contact({ type: 'person' }))
    expect(Object.keys(e)).toEqual(expect.arrayContaining(['firstName', 'lastName', 'taxCode']))
    expect(
      contact({ type: 'person', firstName: 'Mario', lastName: 'Rossi', taxCode: 'RSSMRA85T10A562S' }).success,
    ).toBe(true)
  })

  it('privato estero: niente codice fiscale obbligatorio, CAP libero', () => {
    expect(
      contact({ type: 'person', firstName: 'Hans', lastName: 'Müller', country: 'DE', postalCode: '10115' })
        .success,
    ).toBe(true)
  })

  it('PA: codice ufficio di 6 caratteri obbligatorio', () => {
    const base = { type: 'public_administration' as const, name: 'Comune di Prova', taxCode: '01234567897' }
    expect(issues(contact(base))).toHaveProperty('recipientCode')
    expect(issues(contact({ ...base, recipientCode: 'ABC1234' }))).toHaveProperty('recipientCode')
    expect(contact({ ...base, recipientCode: 'UF1234' }).success).toBe(true)
  })

  it('controlli su P.IVA, CAP, provincia, email e ruolo', () => {
    const e = issues(
      contact({
        name: 'X',
        vatNumber: '01234567890',
        postalCode: '123',
        province: 'Milano',
        email: 'x@',
        isCustomer: false,
      }),
    )
    expect(Object.keys(e)).toEqual(
      expect.arrayContaining(['vatNumber', 'postalCode', 'province', 'email', 'isCustomer']),
    )
  })

  it('limiti FatturaPA sulle lunghezze', () => {
    expect(issues(contact({ name: 'x'.repeat(81), vatNumber: '01234567897' }))).toHaveProperty('name')
  })
})

describe('azienda', () => {
  const company = (over: Partial<typeof EMPTY_COMPANY>) =>
    CompanySchema.safeParse({ ...EMPTY_COMPANY, ...over })

  it('partita IVA obbligatoria e valida', () => {
    expect(issues(company({ name: 'Studio' }))).toHaveProperty('vatNumber')
    expect(company({ name: 'Studio', vatNumber: 'IT01234567897' }).success).toBe(true)
  })

  it('ditta individuale: codice fiscale personale', () => {
    expect(
      issues(company({ firstName: 'Mario', lastName: 'Rossi', vatNumber: '01234567897' })),
    ).toHaveProperty('taxCode')
  })

  it('forfettario: ritenuta non attivabile', () => {
    const r = company({
      name: 'S',
      vatNumber: '01234567897',
      taxRegime: 'RF19',
      withholding: { enabled: true, rate: '20', reason: 'A' },
    })
    expect(issues(r)).toHaveProperty('withholding.enabled')
  })

  it('IBAN e REA', () => {
    const e = issues(
      company({
        name: 'S',
        vatNumber: '01234567897',
        iban: 'IT60 X054 2811 1010 0000 0123 457',
        rea: {
          enabled: true,
          office: '',
          number: '',
          shareCapital: '',
          soleShareholder: '',
          liquidation: 'LN',
        },
      }),
    )
    expect(Object.keys(e)).toEqual(expect.arrayContaining(['iban', 'rea.office', 'rea.number']))
  })
})
