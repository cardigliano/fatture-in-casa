// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it } from 'vitest'
import {
  isValidIban,
  isValidItalianTaxCode,
  isValidItalianVat,
  isValidPersonTaxCode,
  normalizeVatNumber,
} from '../src/validators'

describe('partita IVA', () => {
  it.each(['01234567897', '12345678903', '09876543217'])('valida: %s', (v) =>
    expect(isValidItalianVat(v)).toBe(true),
  )
  it.each(['01234567890', '1234567890', '00000000000', '0123456789A'])('non valida: %s', (v) =>
    expect(isValidItalianVat(v)).toBe(false),
  )
  it('normalizza prefisso e spazi', () => {
    expect(normalizeVatNumber('IT 0123 4567 897')).toBe('01234567897')
    expect(normalizeVatNumber('EL123456789', 'GR')).toBe('123456789')
  })
})

describe('codice fiscale', () => {
  it.each(['RSSMRA85T10A562S', 'MRTMTT91D08F205J'])('persona valida: %s', (v) =>
    expect(isValidPersonTaxCode(v)).toBe(true),
  )
  it('omocodia: cifre sostituite da lettere, controllo ricalcolato', () => {
    // RSSMRA85T10A562S con l'ultima cifra (2 → N) sostituita: il carattere di controllo cambia.
    expect(isValidPersonTaxCode('RSSMRA85T10A56NH')).toBe(true)
  })
  it.each(['RSSMRA85T10A562T', 'RSSMRA85Z10A562S', 'RSSMRA85T10A562'])('persona non valida: %s', (v) =>
    expect(isValidPersonTaxCode(v)).toBe(false),
  )
  it('società: 11 cifre con controllo partita IVA', () => {
    expect(isValidItalianTaxCode('01234567897')).toBe(true)
    expect(isValidItalianTaxCode('01234567890')).toBe(false)
  })
})

describe('IBAN', () => {
  it.each(['IT60X0542811101000000123456', 'DE89370400440532013000', 'GB82WEST12345698765432'])(
    'valido: %s',
    (v) => expect(isValidIban(v)).toBe(true),
  )
  it.each(['IT60X0542811101000000123457', 'IT60X054281110100000012345', 'XX00'])('non valido: %s', (v) =>
    expect(isValidIban(v)).toBe(false),
  )
})
