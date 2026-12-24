// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import {
  EMPTY_COMPANY,
  EMPTY_CONTACT,
  EMPTY_LINE,
  type CompanySnapshot,
  type ContactSnapshot,
  type DocumentDraft,
} from '@fic/shared'
import { describe, expect, it } from 'vitest'
import {
  buildFatturaPA,
  downloadProgressivo,
  splitReason,
  type FatturaPAInput,
} from '../src/einvoice/fatturapa'
import { checkXmlFile } from '../src/einvoice/check-file'
import { toBasicLatin, toLatin1 } from '../src/einvoice/latin'
import { pathAtLine } from '../src/einvoice/xml-writer'
import { validateFatturaPA } from '../src/einvoice/xsd'

const { featureOverrides: _f, ...BASE_COMPANY } = EMPTY_COMPANY

const company = (over: Partial<CompanySnapshot> = {}): CompanySnapshot => ({
  ...BASE_COMPANY,
  name: 'Studio Esempio srl',
  vatNumber: '01234567897',
  taxCode: '01234567897',
  address: 'Via Roma',
  streetNumber: '1',
  postalCode: '20121',
  city: 'Milano',
  province: 'MI',
  email: 'amministrazione@studioesempio.it',
  ...over,
})

const professional = (over: Partial<CompanySnapshot> = {}): CompanySnapshot =>
  company({
    name: '',
    firstName: 'Giulia',
    lastName: 'Bianchi',
    taxCode: 'BNCGLI80A41F205X',
    vatNumber: '12345678903',
    ...over,
  })

const contact = (over: Partial<ContactSnapshot> = {}): ContactSnapshot => ({
  ...EMPTY_CONTACT,
  id: 1,
  name: 'Rossi Impianti srl',
  vatNumber: '09876543217',
  address: 'Corso Francia',
  streetNumber: '200/B',
  postalCode: '10143',
  city: 'Torino',
  province: 'TO',
  recipientCode: 'M5UXCR1',
  ...over,
})

const draft = (over: Partial<DocumentDraft> = {}): DocumentDraft => ({
  kind: 'invoice',
  documentType: 'TD01',
  contactId: 1,
  date: '2026-03-10',
  dueDate: null,
  reason: '',
  notes: '',
  currency: 'EUR',
  exchangeRate: null,
  exchangeRateDate: null,
  exchangeRateSource: null,
  welfareFund: null,
  withholding: null,
  stampDuty: false,
  relatedDocumentId: null,
  lines: [{ ...EMPTY_LINE, description: 'Consulenza', unitPrice: '1000' }],
  ...over,
})

const input = (over: Partial<FatturaPAInput> = {}): FatturaPAInput => ({
  draft: draft(),
  number: '7/2026',
  company: company(),
  contact: contact(),
  related: null,
  progressivo: downloadProgressivo(42),
  ...over,
})

/** Ogni scenario: XML valido per lo schema, senza problemi, uguale al riferimento salvato. */
const SCENARIOS: Record<string, FatturaPAInput> = {
  'ordinaria-b2b': input({
    company: company({
      iban: 'IT60X0542811101000000123456',
      phone: '02 1234567',
      rea: {
        enabled: true,
        office: 'MI',
        number: '1234567',
        shareCapital: '10000',
        soleShareholder: 'SU',
        liquidation: 'LN',
      },
    }),
    draft: draft({
      dueDate: '2026-04-09',
      reason:
        'Contratto di manutenzione annuale degli impianti di climatizzazione presso la sede di Torino, ' +
        'comprensivo di due interventi programmati, reperibilità nei giorni feriali e fornitura dei materiali ' +
        'di consumo indicati nel capitolato allegato all’offerta n. 12 del 15 gennaio 2026.',
      lines: [
        {
          ...EMPTY_LINE,
          description: 'Manutenzione “ordinaria” – 1° semestre',
          quantity: '2',
          unit: 'interv.',
          unitPrice: '450',
        },
        {
          ...EMPTY_LINE,
          description: 'Materiali di consumo (€ 0,335 al pezzo)',
          quantity: '120',
          unit: 'pz',
          unitPrice: '0.335',
        },
        { ...EMPTY_LINE, description: 'Testi tecnici', quantity: '1', unitPrice: '38.5', vatRate: '4' },
      ],
    }),
  }),
  'forfettario-privato-bollo': input({
    company: professional({ taxRegime: 'RF19', iban: 'IT60X0542811101000000123456' }),
    contact: contact({
      type: 'person',
      name: '',
      firstName: 'Mario',
      lastName: 'Verdi',
      vatNumber: '',
      taxCode: 'VRDMRA75C12L219K',
      recipientCode: '',
      pec: 'mario.verdi@pec.it',
    }),
    draft: draft({
      stampDuty: true,
      lines: [
        {
          ...EMPTY_LINE,
          description: 'Progettazione grafica',
          unitPrice: '800',
          vatRate: '0',
          vatNature: 'N2.2',
        },
      ],
    }),
  }),
  'professionista-inps-ritenuta': input({
    company: professional(),
    draft: draft({
      documentType: 'TD06',
      welfareFund: { type: 'TC22', rate: '4', subjectToWithholding: true },
      withholding: { rate: '20', reason: 'A' },
      lines: [
        { ...EMPTY_LINE, description: 'Onorario per consulenza fiscale', unitPrice: '1500' },
        {
          ...EMPTY_LINE,
          description: 'Rimborso spese di trasferta',
          unitPrice: '84.6',
          subjectToWithholding: false,
          subjectToWelfareFund: false,
        },
      ],
    }),
  }),
  'pubblica-amministrazione': input({
    contact: contact({
      type: 'public_administration',
      name: 'Comune di Esempio',
      vatNumber: '',
      taxCode: '80012345678',
      recipientCode: 'UFABCD',
    }),
  }),
  'cliente-estero-usd': input({
    company: company({ iban: 'IT60X0542811101000000123456' }),
    contact: contact({
      name: 'Acme Corporation',
      country: 'US',
      vatNumber: '981234567',
      address: '500 Market Street',
      streetNumber: '',
      postalCode: '94105',
      city: 'San Francisco',
      province: '',
      recipientCode: '',
    }),
    draft: draft({
      currency: 'USD',
      exchangeRate: '1.0711',
      exchangeRateDate: '2026-03-09',
      exchangeRateSource: 'bancaditalia',
      lines: [
        {
          ...EMPTY_LINE,
          description: 'Software development services',
          quantity: '37.5',
          unit: 'h',
          unitPrice: '95',
          vatRate: '0',
          vatNature: 'N2.1',
        },
        { ...EMPTY_LINE, description: 'Hosting', unitPrice: '120.99', vatRate: '0', vatNature: 'N2.1' },
      ],
    }),
  }),
  'nota-di-credito': input({
    draft: draft({
      kind: 'credit_note',
      documentType: 'TD04',
      reason: 'Storno della fattura 7/2026 del 10/03/2026',
    }),
    number: '2/2026',
    related: { number: '7/2026', date: '2026-03-10' },
  }),
  'psicologa-enpap-esente': input({
    company: professional({ activityType: 'health_professional' }),
    contact: contact({
      type: 'person',
      name: '',
      firstName: 'Anna',
      lastName: 'Neri',
      vatNumber: '',
      taxCode: 'NRENNA90E50H501S',
      recipientCode: '',
    }),
    draft: draft({
      stampDuty: true,
      welfareFund: { type: 'TC21', rate: '2', subjectToWithholding: false },
      lines: [
        {
          ...EMPTY_LINE,
          description: 'Colloquio psicologico',
          quantity: '4',
          unitPrice: '70',
          vatRate: '0',
          vatNature: 'N4',
        },
      ],
    }),
  }),
  'cliente-ue-reverse-charge': input({
    contact: contact({
      name: 'Müller & Söhne GmbH',
      country: 'DE',
      vatNumber: '123456789',
      address: 'Hauptstraße',
      streetNumber: '5',
      postalCode: '10115',
      city: 'Berlin',
      province: '',
      recipientCode: '',
    }),
    draft: draft({
      lines: [
        {
          ...EMPTY_LINE,
          description: 'Consulenza tecnica (art. 7-ter)',
          unitPrice: '2400',
          vatRate: '0',
          vatNature: 'N2.1',
        },
      ],
    }),
  }),
}

describe('scenari FatturaPA', () => {
  for (const [name, scenario] of Object.entries(SCENARIOS)) {
    it(`${name}: valido per lo schema e uguale al riferimento`, async () => {
      const r = buildFatturaPA(scenario)
      expect(r.issues).toEqual([])
      const schema = await validateFatturaPA(r.xml)
      expect(schema.errors).toEqual([])
      expect(schema.valid).toBe(true)
      await expect(r.xml).toMatchFileSnapshot(`./fixtures/xml/${name}.xml`)
    })
  }
})

describe('contenuto dell’XML', () => {
  it('sceglie formato e codice destinatario', () => {
    expect(buildFatturaPA(SCENARIOS['pubblica-amministrazione'] as FatturaPAInput).xml).toContain(
      '<CodiceDestinatario>UFABCD</CodiceDestinatario>',
    )
    expect(buildFatturaPA(SCENARIOS['pubblica-amministrazione'] as FatturaPAInput).format).toBe('FPA12')
    const foreign = buildFatturaPA(SCENARIOS['cliente-estero-usd'] as FatturaPAInput)
    expect(foreign.xml).toContain('<CodiceDestinatario>XXXXXXX</CodiceDestinatario>')
    expect(foreign.xml).toContain('<CAP>00000</CAP>')
    expect(
      foreign.xml.split('<CessionarioCommittente>')[1]?.split('</CessionarioCommittente>')[0],
    ).not.toContain('<Provincia>')
    const pec = buildFatturaPA(SCENARIOS['forfettario-privato-bollo'] as FatturaPAInput).xml
    expect(pec).toContain('<CodiceDestinatario>0000000</CodiceDestinatario>')
    expect(pec).toContain('<PECDestinatario>mario.verdi@pec.it</PECDestinatario>')
    // Con un codice destinatario la PEC non va indicata.
    const both = buildFatturaPA(input({ contact: contact({ pec: 'rossi@pec.it' }) })).xml
    expect(both).not.toContain('PECDestinatario')
  })

  it('scrive in euro i documenti in valuta, con VALUTA su ogni riga e CAMBIO sulla prima', () => {
    const r = buildFatturaPA(SCENARIOS['cliente-estero-usd'] as FatturaPAInput)
    expect(r.xml).toContain('<Divisa>EUR</Divisa>')
    // 95 USD / 1.0711 = 88.69386612 EUR; 37.5 × 88.69386612 = 3326.02
    expect(r.xml).toContain('<PrezzoUnitario>88.69386612</PrezzoUnitario>')
    expect(r.xml).toContain('<PrezzoTotale>3326.02</PrezzoTotale>')
    expect(r.xml.match(/<TipoDato>VALUTA<\/TipoDato>/g)).toHaveLength(2)
    expect(r.xml.match(/<TipoDato>CAMBIO<\/TipoDato>/g)).toHaveLength(1)
    expect(r.xml).toContain('<RiferimentoTesto>1 EUR = 1.0711 USD</RiferimentoTesto>')
    expect(r.xml).toContain('<RiferimentoNumero>3562.50</RiferimentoNumero>')
  })

  it('paga il netto: totale meno ritenuta', () => {
    const r = buildFatturaPA({
      ...(SCENARIOS['professionista-inps-ritenuta'] as FatturaPAInput),
      company: professional({ iban: 'IT60X0542811101000000123456' }),
    })
    // 1500 + 84.60 + INPS 4% su 1500 (60) = 1644.60; IVA 22% = 361.81; totale 2006.41.
    // Ritenuta 20% su 1500 + 60 = 312.00; netto 1694.41.
    expect(r.xml).toContain('<ImportoTotaleDocumento>2006.41</ImportoTotaleDocumento>')
    expect(r.xml).toContain('<ImportoRitenuta>312.00</ImportoRitenuta>')
    expect(r.xml).toContain('<ImportoPagamento>1694.41</ImportoPagamento>')
    expect(r.xml.match(/<Ritenuta>SI<\/Ritenuta>/g)).toHaveLength(2) // riga onorario + cassa
  })

  it('collega la fattura stornata e spezza la causale a 200 caratteri', () => {
    expect(buildFatturaPA(SCENARIOS['nota-di-credito'] as FatturaPAInput).xml).toContain(
      '<DatiFattureCollegate>\n        <IdDocumento>7/2026</IdDocumento>\n        <Data>2026-03-10</Data>',
    )
    const xml = buildFatturaPA(SCENARIOS['ordinaria-b2b'] as FatturaPAInput).xml
    const causali = [...xml.matchAll(/<Causale>([^<]*)<\/Causale>/g)].map((m) => m[1] as string)
    expect(causali.length).toBe(2)
    expect(causali.every((c) => c.length <= 200)).toBe(true)
  })

  it('segnala i caratteri senza equivalente e il regime RF21 prima del 2027', () => {
    const r = buildFatturaPA(
      input({ draft: draft({ lines: [{ ...EMPTY_LINE, description: 'Servizio 東京', unitPrice: '10' }] }) }),
    )
    expect(r.issues).toEqual([{ path: 'lines.0.description', message: expect.stringContaining('«東» «京»') }])
    expect(buildFatturaPA(input({ company: company({ taxRegime: 'RF21' }) })).issues[0]?.path).toBe(
      'company.taxRegime',
    )
    expect(
      buildFatturaPA(input({ company: company({ taxRegime: 'RF21' }), draft: draft({ date: '2027-01-11' }) }))
        .issues,
    ).toEqual([])
  })

  it('il progressivo di un download è l’id in base 36, almeno 5 caratteri', () => {
    expect(downloadProgressivo(42)).toBe('00016')
    expect(downloadProgressivo(36 ** 5)).toBe('100000')
    expect(buildFatturaPA(input()).fileName).toBe('IT01234567897_00016.xml')
  })
})

describe('validazione e messaggi', () => {
  it('traduce gli errori dello schema e indica la parte da correggere', async () => {
    const { xml } = buildFatturaPA(input())
    const broken = xml
      .replace('<CAP>10143</CAP>', '<CAP>1014</CAP>')
      .replace('<Descrizione>Consulenza</Descrizione>', `<Descrizione>${'x'.repeat(1001)}</Descrizione>`)
    const r = await validateFatturaPA(broken)
    expect(r.valid).toBe(false)
    expect(r.errors.map((e) => [e.path, e.message])).toEqual([
      ['contactId', 'Cliente › CAP: il valore «1014» non è valido.'],
      ['lines.0', 'Riga 1 › Descrizione: è troppo lungo, al massimo 1000 caratteri.'],
    ])
  })

  it('ricostruisce il percorso dell’elemento da una riga', () => {
    const { xml } = buildFatturaPA(input())
    const line = xml.split('\n').findIndex((l) => l.includes('<CAP>10143</CAP>')) + 1
    expect(pathAtLine(xml, line)).toEqual([
      'FatturaElettronica',
      'FatturaElettronicaHeader',
      'CessionarioCommittente',
      'Sede',
      'CAP',
    ])
  })
})

describe('caratteri ammessi', () => {
  it('sostituisce la tipografia e toglie i segni diacritici fuori da Latin-1', () => {
    expect(toLatin1('L’offerta “base” – € 10…').text).toBe(`L'offerta "base" - EUR 10...`)
    expect(toLatin1('Łódź, Čapek, Ørsted, città').text).toBe('Lódz, Capek, Ørsted, città')
    expect(toLatin1('Ω').unsupported).toEqual(['Ω'])
    expect(toBasicLatin('12/à').text).toBe('12/a')
  })

  it('spezza la causale fra due parole', () => {
    const parts = splitReason(`${'parola '.repeat(60)}fine`)
    expect(parts.every((p) => p.length <= 200 && !p.startsWith(' ') && !p.endsWith(' '))).toBe(true)
    expect(parts.join(' ')).toBe(`${'parola '.repeat(60)}fine`)
    expect(splitReason('x'.repeat(450)).map((p) => p.length)).toEqual([200, 200, 50])
    expect(splitReason('   ')).toEqual([])
  })
})

describe('controllo di un file XML qualsiasi', () => {
  const enc = (s: string) => new TextEncoder().encode(s)
  const own = () => buildFatturaPA(SCENARIOS['ordinaria-b2b'] as FatturaPAInput).xml

  it('accetta una fattura valida anche in ISO-8859-1 e su una sola riga', async () => {
    const latin1 = own()
      .replace('encoding="UTF-8"', 'encoding="ISO-8859-1"')
      .replace(/>\n\s*</g, '><')
    const bytes = Uint8Array.from([...latin1].map((c) => c.charCodeAt(0)))
    const r = await checkXmlFile(bytes)
    expect(r.errors).toEqual([])
    expect(r.valid).toBe(true)
    expect(r.format).toBe('FPR12')
    expect(r.xml).toContain('1° semestre')
  })

  it('indica la riga del file per gli errori di schema', async () => {
    const r = await checkXmlFile(enc(own().replace('<CAP>10143</CAP>', '<CAP>ABC</CAP>')))
    expect(r.valid).toBe(false)
    expect(r.errors[0]?.message).toMatch(/^Riga \d+ del file › CAP: il valore «ABC» non è valido\.$/)
  })

  it('rifiuta DOCTYPE, file firmati, semplificate e file che non sono fatture', async () => {
    const doctype = await checkXmlFile(enc(`<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a "b">]>${own()}`))
    expect(doctype.errors[0]?.message).toMatch(/DOCTYPE/)
    expect((await checkXmlFile(Uint8Array.from([0x30, 0x80, 0x06]))).errors[0]?.message).toMatch(/p7m/)
    const fsm = await checkXmlFile(enc('<p:FatturaElettronicaSemplificata versione="FSM10"/>'))
    expect(fsm.errors[0]?.message).toMatch(/semplificata/)
    expect((await checkXmlFile(enc('<note>ciao</note>'))).errors[0]?.message).toMatch(/Non è una fattura/)
    expect((await checkXmlFile(new Uint8Array())).errors[0]?.message).toBe('Il file è vuoto.')
  })
})
