// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { validateFatturaPA } from './xsd'

/**
 * Controllo di un file FatturaPA qualsiasi (strumento Anteprima XML): decodifica, controlli di forma,
 * validazione con lo schema. Non salva nulla.
 */

export const CHECK_MAX_BYTES = 5 * 1024 * 1024

export interface XmlFileCheck {
  valid: boolean
  /** Formato dichiarato (FPR12, FPA12) se il file è una FatturaPA. */
  format: string | null
  errors: { path: string; message: string }[]
  /** Contenuto decodificato, da mostrare. */
  xml: string
}

const fail = (message: string, xml = ''): XmlFileCheck => ({
  valid: false,
  format: null,
  errors: [{ path: 'xml', message }],
  xml,
})

function decode(bytes: Uint8Array): string {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf)
    return new TextDecoder('utf-8').decode(bytes.subarray(3))
  if ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff))
    return new TextDecoder(bytes[0] === 0xff ? 'utf-16le' : 'utf-16be').decode(bytes.subarray(2))
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 200))
  const declared = /<\?xml[^>]*encoding\s*=\s*["']([\w.-]+)["']/i.exec(head)?.[1]?.toLowerCase()
  const label = !declared || declared === 'utf8' ? 'utf-8' : declared
  try {
    return new TextDecoder(label, { fatal: label === 'utf-8' }).decode(bytes)
  } catch {
    throw new Error(`Il file dichiara la codifica ${declared ?? 'UTF-8'} ma contiene caratteri non validi.`)
  }
}

export async function checkXmlFile(bytes: Uint8Array): Promise<XmlFileCheck> {
  if (bytes.length === 0) return fail('Il file è vuoto.')
  if (bytes.length > CHECK_MAX_BYTES)
    return fail('Il file supera 5 MB: non è una fattura elettronica ordinaria.')
  if (bytes[0] === 0x30 && bytes[1] === 0x80)
    return fail("Sembra un file firmato (.p7m): si potrà aprire con l'importazione delle fatture.")
  let text: string
  try {
    text = decode(bytes)
  } catch (err) {
    return fail(err instanceof Error ? err.message : String(err))
  }
  // Una fattura non ha DOCTYPE: entità e DTD esterne non si caricano mai.
  if (/<!DOCTYPE/i.test(text))
    return fail(
      'Il file contiene una dichiarazione DOCTYPE, che le fatture elettroniche non prevedono.',
      text,
    )
  // Il testo è già decodificato: si dichiara UTF-8, l'unica codifica che il validatore legge.
  const xml = text.replace(/^(\s*<\?xml[^>]*encoding\s*=\s*["'])[\w.-]+(["'])/i, '$1UTF-8$2')
  const root = /<(?:[\w-]+:)?FatturaElettronica(?:Semplificata)?\b[^>]*>/.exec(xml)
  if (!root) return fail("Non è una fattura elettronica: manca l'elemento FatturaElettronica.", text)
  if (root[0].includes('Semplificata') || /versione\s*=\s*["']FSM10/.test(root[0]))
    return fail('È una fattura semplificata (FSM10): per ora si controllano solo le fatture ordinarie.', text)
  if (!root[0].includes('http://ivaservizi.agenziaentrate.gov.it/docs/xsd/fatture/v1.2'))
    return fail('Lo spazio dei nomi non è quello di FatturaPA 1.2.', text)
  const format = /versione\s*=\s*["'](FP[AR]12)["']/.exec(root[0])?.[1] ?? null
  const schema = await validateFatturaPA(xml, { external: true })
  return {
    valid: schema.valid,
    format,
    errors: schema.errors.map(({ path, message }) => ({ path, message })),
    xml: text,
  }
}
