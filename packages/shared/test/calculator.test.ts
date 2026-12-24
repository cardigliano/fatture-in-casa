// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { calculate, type CalcInput, type CalcLine } from '../src/calculator'
import { dec } from '../src/money'

const PERSON_CF = 'RSSMRA85T10A562S'
const line = (over: Partial<CalcLine> = {}): CalcLine => ({
  quantity: '1',
  unitPrice: '1000',
  vatRate: '22',
  vatNature: null,
  subjectToWithholding: true,
  subjectToWelfareFund: true,
  ...over,
})
const base = (over: Partial<CalcInput> = {}): CalcInput => ({
  kind: 'invoice',
  lines: [line()],
  welfareFund: null,
  withholding: null,
  stampDuty: false,
  company: { taxCode: PERSON_CF, taxRegime: 'RF01' },
  customer: { type: 'business', country: 'IT', vatNumber: '01234567897' },
  ...over,
})
const errors = (r: ReturnType<typeof calculate>) =>
  r.issues.filter((i) => i.severity === 'error').map((i) => i.code)

describe('casi di riferimento', () => {
  it('forfettario con rivalsa INPS: niente IVA, niente ritenuta, bollo suggerito', () => {
    const r = calculate(
      base({
        company: { taxCode: PERSON_CF, taxRegime: 'RF19' },
        lines: [line({ vatRate: '0', vatNature: 'N2.2' })],
        welfareFund: { type: 'TC22', rate: '4', subjectToWithholding: true },
      }),
    )
    expect(errors(r)).toEqual([])
    expect(r.welfareFund?.amount).toBe('40.00')
    expect(r.vatSummary).toEqual([
      {
        rate: '0.00',
        nature: 'N2.2',
        taxable: '1040.00',
        tax: '0.00',
        legalReference: 'art. 1, commi 54-89, L. 190/2014',
      },
    ])
    expect([r.taxable, r.tax, r.total, r.net]).toEqual(['1040.00', '0.00', '1040.00', '1040.00'])
    expect(r.stampDuty).toMatchObject({ suggested: true, base: '1040.00', amount: '0.00' })
  })

  it('ordinario con rivalsa INPS soggetta a ritenuta', () => {
    const r = calculate(
      base({
        welfareFund: { type: 'TC22', rate: '4', subjectToWithholding: true },
        withholding: { rate: '20', reason: 'A' },
      }),
    )
    expect(errors(r)).toEqual([])
    expect([r.taxable, r.tax, r.total]).toEqual(['1040.00', '228.80', '1268.80'])
    expect(r.withholding).toMatchObject({ type: 'RT01', base: '1040.00', amount: '208.00' })
    expect(r.net).toBe('1060.80')
  })

  it('avvocato con Cassa Forense non soggetta a ritenuta', () => {
    const r = calculate(
      base({
        welfareFund: { type: 'TC01', rate: '4', subjectToWithholding: false },
        withholding: { rate: '20', reason: 'A' },
      }),
    )
    expect([r.total, r.withholding?.base, r.withholding?.amount, r.net]).toEqual([
      '1268.80',
      '1000.00',
      '200.00',
      '1068.80',
    ])
  })

  it('spese rimborsate N1 fuori da cassa e ritenuta; bollo non suggerito sotto soglia', () => {
    const r = calculate(
      base({
        lines: [
          line(),
          line({
            unitPrice: '50',
            vatRate: '0',
            vatNature: 'N1',
            subjectToWelfareFund: false,
            subjectToWithholding: false,
          }),
        ],
        welfareFund: { type: 'TC22', rate: '4', subjectToWithholding: true },
        withholding: { rate: '20', reason: 'A' },
      }),
    )
    expect(errors(r)).toEqual([])
    expect(r.vatSummary.map((v) => [v.rate, v.nature, v.taxable, v.tax])).toEqual([
      ['22.00', null, '1040.00', '228.80'],
      ['0.00', 'N1', '50.00', '0.00'],
    ])
    expect([r.total, r.withholding?.amount, r.net]).toEqual(['1318.80', '208.00', '1110.80'])
    expect(r.stampDuty.suggested).toBe(false)
  })

  it('ENPAP 2%', () => {
    const r = calculate(base({ welfareFund: { type: 'TC21', rate: '2', subjectToWithholding: false } }))
    expect([r.welfareFund?.amount, r.taxable, r.tax, r.total]).toEqual([
      '20.00',
      '1020.00',
      '224.40',
      '1244.40',
    ])
  })

  it("l'IVA si calcola sul totale del gruppo, non sommando l'IVA arrotondata delle righe", () => {
    const r = calculate(base({ lines: [1, 2, 3].map(() => line({ unitPrice: '1.15' })) }))
    // Riga per riga sarebbe 0,25 × 3 = 0,75; sul gruppo 3,45 × 22% = 0,759 → 0,76.
    expect(r.tax).toBe('0.76')
  })

  it('arrotondamento commerciale (half-up) del totale riga', () => {
    expect(calculate(base({ lines: [line({ quantity: '3', unitPrice: '0.335' })] })).lines[0]?.total).toBe(
      '1.01',
    )
  })

  it('società: ritenuta RT02', () => {
    const r = calculate(
      base({
        company: { taxCode: '01234567897', taxRegime: 'RF01' },
        withholding: { rate: '20', reason: 'A' },
      }),
    )
    expect(r.withholding?.type).toBe('RT02')
  })

  it('bollo convertito in EUR al cambio del documento', () => {
    const r = calculate(
      base({ lines: [line({ unitPrice: '100', vatRate: '0', vatNature: 'N2.1' })], exchangeRate: '2' }),
    )
    expect(r.stampDuty).toMatchObject({ base: '50.00', suggested: false })
  })
})

describe('controlli', () => {
  it('natura obbligatoria a 0%, vietata sopra 0%', () => {
    expect(errors(calculate(base({ lines: [line({ vatRate: '0' })] })))).toContain('nature_required')
    expect(errors(calculate(base({ lines: [line({ vatNature: 'N4' })] })))).toContain('nature_forbidden')
    expect(errors(calculate(base({ kind: 'purchase', lines: [line({ vatRate: '0' })] })))).toEqual([])
  })

  it('cassa su righe con aliquote diverse: errore', () => {
    const r = calculate(
      base({
        lines: [line(), line({ vatRate: '10' })],
        welfareFund: { type: 'TC22', rate: '4', subjectToWithholding: true },
      }),
    )
    expect(errors(r)).toContain('welfare_mixed_vat')
  })

  it('ritenuta rifiutata: forfettario, privato senza P.IVA, cliente estero, nessuna riga soggetta', () => {
    const w = { rate: '20', reason: 'A' as const }
    expect(
      errors(calculate(base({ withholding: w, company: { taxCode: PERSON_CF, taxRegime: 'RF19' } }))),
    ).toContain('withholding_flat_rate')
    expect(
      errors(
        calculate(base({ withholding: w, customer: { type: 'person', country: 'IT', vatNumber: null } })),
      ),
    ).toContain('withholding_private')
    expect(
      errors(
        calculate(base({ withholding: w, customer: { type: 'business', country: 'DE', vatNumber: 'X' } })),
      ),
    ).toContain('withholding_foreign')
    expect(
      errors(calculate(base({ withholding: w, lines: [line({ subjectToWithholding: false })] }))),
    ).toContain('withholding_no_lines')
  })

  it('cassa e ritenuta non si applicano agli acquisti', () => {
    const r = calculate(
      base({ kind: 'purchase', welfareFund: { type: 'TC22', rate: '4', subjectToWithholding: true } }),
    )
    expect(errors(r)).toContain('welfare_not_allowed')
  })

  it('numeri non validi e righe mancanti diventano errori, non eccezioni', () => {
    expect(errors(calculate(base({ lines: [] })))).toContain('no_lines')
    const r = calculate(
      base({ lines: [line({ quantity: '1,5' }), line({ quantity: '0' }), line({ unitPrice: '' })] }),
    )
    expect(errors(r)).toEqual(
      expect.arrayContaining(['invalid_number', 'quantity_not_positive', 'missing_number']),
    )
  })
})

describe('proprietà', () => {
  const amount = fc.integer({ min: 1, max: 10_000_000 }).map((n) => (n / 100).toFixed(2))
  const qty = fc.integer({ min: 1, max: 100_000 }).map((n) => (n / 1000).toString())
  const rate = fc.constantFrom('22', '10', '5', '4', '0')
  const arbLine = fc
    .record({
      quantity: qty,
      unitPrice: amount,
      vatRate: rate,
      subjectToWithholding: fc.boolean(),
      subjectToWelfareFund: fc.constant(true),
    })
    .map((l) => ({ ...l, vatNature: l.vatRate === '0' ? ('N2.2' as const) : null }))
  const arbInput = fc.record({
    lines: fc.array(arbLine, { minLength: 1, maxLength: 12 }),
    withholding: fc.boolean(),
  })

  it('totale = imponibile + IVA, netto = totale − ritenuta, imponibile = righe + cassa', () => {
    fc.assert(
      fc.property(arbInput, ({ lines, withholding }) => {
        const r = calculate(base({ lines, withholding: withholding ? { rate: '20', reason: 'A' } : null }))
        expect(dec(r.total).eq(dec(r.taxable).plus(dec(r.tax)))).toBe(true)
        expect(dec(r.net).eq(dec(r.total).minus(dec(r.withholding?.amount ?? '0')))).toBe(true)
        const lineSum = r.lines.reduce((s, l) => s.plus(dec(l.total)), dec(0))
        expect(dec(r.taxable).eq(lineSum)).toBe(true)
      }),
    )
  })

  it("l'ordine delle righe non cambia i totali", () => {
    fc.assert(
      fc.property(arbInput, ({ lines }) => {
        const a = calculate(base({ lines }))
        const b = calculate(base({ lines: [...lines].reverse() }))
        expect([b.taxable, b.tax, b.total]).toEqual([a.taxable, a.tax, a.total])
        expect(b.vatSummary).toEqual(a.vatSummary)
      }),
    )
  })

  it("l'IVA di ogni gruppo è l'aliquota applicata al suo imponibile, arrotondata", () => {
    fc.assert(
      fc.property(arbInput, ({ lines }) => {
        for (const row of calculate(base({ lines })).vatSummary) {
          const expected = dec(row.taxable).times(dec(row.rate)).dividedBy(100).toDecimalPlaces(2)
          expect(dec(row.tax).eq(expected)).toBe(true)
        }
      }),
    )
  })
})
