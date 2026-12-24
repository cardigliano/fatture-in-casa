// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

/**
 * Scrittore XML minimo per FatturaPA: un elemento per riga, rientro di due spazi, nessun attributo tranne sulla
 * radice. Una riga per elemento permette di ricondurre gli errori dello schema (che citano il numero di riga)
 * all'elemento e ai suoi antenati.
 */

export interface XNode {
  name: string
  text?: string
  children?: XNode[]
}
export type XChild = XNode | null | undefined | false

/** Elemento con testo, o con figli (quelli falsy vengono ignorati: comodo per gli elementi facoltativi). */
export function el(name: string, content: string | XChild[]): XNode {
  return typeof content === 'string'
    ? { name, text: content }
    : { name, children: content.filter((c): c is XNode => Boolean(c)) }
}

/** Elemento facoltativo: assente se il valore è vuoto. */
export function opt(name: string, value: string | null | undefined): XNode | null {
  return value ? { name, text: value } : null
}

const escapeText = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const escapeAttr = (s: string) => escapeText(s).replace(/"/g, '&quot;')

export function serialize(root: XNode, attributes: Record<string, string>): string {
  const lines = ['<?xml version="1.0" encoding="UTF-8"?>']
  const attrs = Object.entries(attributes)
    .map(([k, v]) => ` ${k}="${escapeAttr(v)}"`)
    .join('')
  const write = (node: XNode, depth: number, extra = '') => {
    const pad = '  '.repeat(depth)
    if (node.text !== undefined) {
      // Gli a capo nel testo diventerebbero righe in più e sfaserebbero la mappa riga → elemento.
      lines.push(
        `${pad}<${node.name}${extra}>${escapeText(node.text).replace(/\n/g, '&#10;')}</${node.name}>`,
      )
      return
    }
    lines.push(`${pad}<${node.name}${extra}>`)
    for (const c of node.children ?? []) write(c, depth + 1)
    lines.push(`${pad}</${node.name}>`)
  }
  write(root, 0, attrs)
  return `${lines.join('\n')}\n`
}

/** Percorso dell'elemento aperto o chiuso alla riga indicata (da 1), es. "CessionarioCommittente/Sede/CAP". */
export function pathAtLine(xml: string, lineNumber: number): string[] {
  const stack: string[] = []
  const lines = xml.split('\n')
  for (let i = 0; i < Math.min(lineNumber, lines.length); i++) {
    const line = (lines[i] ?? '').trim()
    if (line.startsWith('<?')) continue
    const open = /^<([\w:]+)[\s>]/.exec(line)
    const close = /<\/([\w:]+)>$/.exec(line)
    const isLast = i === lineNumber - 1
    if (open && close) {
      if (isLast) return [...stack, open[1] as string].map(stripPrefix)
    } else if (open) {
      stack.push(open[1] as string)
      if (isLast) return stack.map(stripPrefix)
    } else if (close) {
      if (isLast) return stack.map(stripPrefix)
      stack.pop()
    }
  }
  return stack.map(stripPrefix)
}

const stripPrefix = (n: string) => n.replace(/^\w+:/, '')
