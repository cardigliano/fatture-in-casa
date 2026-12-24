// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { validateXML } from 'xmllint-wasm'
import fatturaSchema from '../../resources/xsd/Schema_VFPR12_v1.2.4.xsd?raw'
import dsigSchema from '../../resources/xsd/xmldsig-core-schema.xsd?raw'
import { pathAtLine } from './xml-writer'

/**
 * Validazione offline contro lo schema FatturaPA incluso nell'app (libxml2 in WebAssembly, in un worker):
 * nessun accesso di rete, nessuna entità esterna. Gli errori di libxml2 vengono tradotti in italiano e
 * ricondotti alla parte del documento da correggere.
 */

export interface SchemaError {
  /** Dove correggere: "company", "contactId", "lines.2", "xml". */
  path: string
  message: string
  /** Messaggio originale di libxml2, per il log e per il supporto. */
  raw: string
}

export interface SchemaResult {
  valid: boolean
  errors: SchemaError[]
}

/**
 * external: file prodotto da un altro programma. La mappa riga → sezione vale solo per l'XML generato qui
 * (un elemento per riga); per gli altri file gli errori citano il numero di riga.
 */
export async function validateFatturaPA(xml: string, { external = false } = {}): Promise<SchemaResult> {
  const result = await validateXML({
    xml: [{ fileName: 'fattura.xml', contents: xml }],
    schema: [{ fileName: 'Schema_VFPR12_v1.2.4.xsd', contents: fatturaSchema }],
    preload: [{ fileName: 'xmldsig-core-schema.xsd', contents: dsigSchema }],
  })
  if (result.valid) return { valid: true, errors: [] }
  const errors = result.errors
    .filter((e) => e.message.trim() !== '' && !/fails to validate$/.test(e.rawMessage.trim()))
    .map((e) => translate(xml, e.loc?.lineNumber ?? null, e.message, e.rawMessage, external))
  // Lo stesso problema può comparire due volte (pattern e tipo atomico): una basta.
  const seen = new Set<string>()
  return {
    valid: false,
    errors: errors.filter((e) => (seen.has(e.message) ? false : (seen.add(e.message), true))),
  }
}

const SECTIONS: [string, string, string][] = [
  // [elemento, etichetta, percorso del campo]
  ['DatiTrasmissione', 'Trasmissione', 'contactId'],
  ['CedentePrestatore', "Dati dell'azienda", 'company'],
  ['CessionarioCommittente', 'Cliente', 'contactId'],
  ['DatiRitenuta', 'Ritenuta', 'withholding'],
  ['DatiCassaPrevidenziale', 'Cassa previdenziale', 'welfareFund'],
  ['DatiBollo', 'Bollo', 'stampDuty'],
  ['DatiFattureCollegate', 'Fattura collegata', 'relatedDocumentId'],
  ['DatiRiepilogo', 'Riepilogo IVA', 'lines'],
  ['DatiPagamento', 'Pagamento', 'company'],
  ['DatiGeneraliDocumento', 'Documento', 'xml'],
]

const FIELDS: Record<string, string> = {
  IdCodice: 'identificativo fiscale (partita IVA)',
  CodiceFiscale: 'codice fiscale',
  Denominazione: 'ragione sociale',
  Nome: 'nome',
  Cognome: 'cognome',
  Indirizzo: 'indirizzo',
  NumeroCivico: 'numero civico',
  CAP: 'CAP',
  Comune: 'comune',
  Provincia: 'provincia',
  Nazione: 'paese',
  IdPaese: 'paese',
  Telefono: 'telefono',
  Email: 'email',
  CodiceDestinatario: 'codice destinatario',
  PECDestinatario: 'PEC',
  ProgressivoInvio: 'progressivo di invio',
  RegimeFiscale: 'regime fiscale',
  Ufficio: 'ufficio REA',
  NumeroREA: 'numero REA',
  CapitaleSociale: 'capitale sociale',
  Numero: 'numero',
  Data: 'data',
  Causale: 'causale',
  Descrizione: 'descrizione',
  Quantita: 'quantità',
  UnitaMisura: 'unità di misura',
  PrezzoUnitario: 'prezzo unitario',
  PrezzoTotale: 'totale riga',
  AliquotaIVA: 'aliquota IVA',
  Natura: 'natura IVA',
  IBAN: 'IBAN',
  Beneficiario: 'beneficiario',
  ImportoPagamento: 'importo da pagare',
  DataScadenzaPagamento: 'scadenza',
  AliquotaRitenuta: 'aliquota della ritenuta',
  AlCassa: 'aliquota della cassa',
  IdDocumento: 'numero della fattura collegata',
  Anagrafica: 'nome o ragione sociale',
}

function locate(xml: string, line: number | null): { where: string; path: string } {
  if (line === null) return { where: 'Fattura', path: 'xml' }
  const stack = pathAtLine(xml, line)
  const lineIndex = stack.indexOf('DettaglioLinee')
  if (lineIndex >= 0) {
    const before = xml.split('\n').slice(0, line)
    const n = before.filter((l) => l.trim() === '<DettaglioLinee>').length
    return { where: `Riga ${n}`, path: `lines.${n - 1}` }
  }
  for (const [name, label, path] of SECTIONS) if (stack.includes(name)) return { where: label, path }
  return { where: 'Fattura', path: 'xml' }
}

function fieldsList(list: string): string {
  return list
    .split(',')
    .map((s) => s.trim().replace(/^\{[^}]*\}/, ''))
    .filter(Boolean)
    .map((n) => FIELDS[n] ?? n)
    .join(', ')
}

function translate(
  xml: string,
  line: number | null,
  message: string,
  raw: string,
  external: boolean,
): SchemaError {
  const { where, path } = external
    ? {
        where: line === null ? 'File' : `Riga ${line} del file`,
        path: line === null ? 'xml' : `line.${line}`,
      }
    : locate(xml, line)
  const element = /Element '(?:\{[^}]*\})?([\w:]+)'/.exec(message)?.[1] ?? ''
  const field = FIELDS[element] ?? element
  const fullValue =
    /The value '([^']*)'/.exec(message)?.[1] ?? /'([^']*)' is not a valid value/.exec(message)?.[1]
  const value = fullValue && fullValue.length > 40 ? `${fullValue.slice(0, 40)}…` : fullValue

  let problem: string
  let m: RegExpExecArray | null
  if ((m = /exceeds the allowed maximum length of '(\d+)'/.exec(message)))
    problem = `è troppo lungo, al massimo ${m[1]} caratteri`
  else if ((m = /less than the allowed minimum length of '(\d+)'/.exec(message)))
    problem = `è troppo corto, almeno ${m[1]} caratteri`
  else if ((m = /Missing child element\(s\)\. Expected is (?:one of )?\( ([^)]*) \)/.exec(message)))
    problem = `manca un dato obbligatorio (${fieldsList(m[1] as string)})`
  else if (/This element is not expected/.test(message))
    problem = 'dato non previsto in questa posizione (errore del programma: segnalalo)'
  else if (
    (m = /The value '([^']*)' is not accepted by the pattern '.*\{\d+,(\d+)\}\)?'/.exec(message)) &&
    (m[1] as string).length > Number(m[2])
  )
    // I testi hanno la lunghezza massima nel pattern ([...]{1,80}): libxml2 la segnala come pattern.
    problem = `è troppo lungo, al massimo ${m[2]} caratteri`
  else if (/is not an element of the set/.test(message))
    problem = value ? `il valore «${value}» non è fra quelli ammessi` : 'valore non ammesso'
  else if (/facet 'pattern'|is not a valid value|maxInclusive|minInclusive/.test(message))
    problem =
      value !== undefined && value !== '' ? `il valore «${value}» non è valido` : 'il valore non è valido'
  else problem = message.replace(/^.*?:\s*/, '')

  return {
    path,
    message: `${where} › ${field ? field.charAt(0).toUpperCase() + field.slice(1) : 'dato'}: ${problem}.`,
    raw: raw.trim(),
  }
}
