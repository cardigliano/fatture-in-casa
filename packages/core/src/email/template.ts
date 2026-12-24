// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { formatEuro, KINDS, type Company, type DocumentDetail } from '@fic/shared'
import { documentTitle } from '../pdf/document-html'

/**
 * Modelli delle email in italiano, con il logo (SPECS §20): email del documento ed email di prova. HTML con stili
 * in linea (i programmi di posta ignorano i fogli di stile) e versione di solo testo. In fondo, sempre, la riga
 * "Inviata con Fatture in Casa" con il simbolo (nei PDF invece si può togliere da Dati azienda).
 */

/** Riga in fondo alle email, fuori dal riquadro del messaggio. */
export const EMAIL_CREDIT = 'Inviata con Fatture in Casa, la fatturazione elettronica sicura e riservata.'

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const date = (iso: string | null) => (iso ? iso.split('-').reverse().join('/') : '')

export function companyName(c: Company | null): string {
  if (!c) return 'Fatture in Casa'
  return c.name || `${c.firstName} ${c.lastName}`.trim() || 'Fatture in Casa'
}

/** Logo per le email: PNG e JPEG in linea (cid:logo). Gli SVG non si vedono in molti programmi di posta. */
export function logoAttachment(
  logo: string | null,
): { filename: string; content: Buffer; contentType: string; cid: string } | null {
  const m = logo ? /^data:(image\/(png|jpeg));base64,(.+)$/.exec(logo) : null
  if (!m) return null
  return {
    filename: `logo.${m[2] === 'png' ? 'png' : 'jpg'}`,
    content: Buffer.from(m[3]!, 'base64'),
    contentType: m[1]!,
    cid: 'logo',
  }
}

/** "Fattura n. 51/2026 del 28/11/2026 – Rossi Srl" */
export function documentSubject(d: DocumentDetail, company: Company | null): string {
  return `${documentTitle(d)} n. ${d.displayNumber ?? ''} del ${date(d.date)} – ${companyName(company)}`
}

/** Le fatture elettroniche arrivano dallo SdI: il PDF è una copia di cortesia (SPECS §20). */
export function isCourtesyCopy(d: DocumentDetail): boolean {
  return KINDS[d.kind].fiscal && !d.health
}

function layout(company: Company | null, hasLogo: boolean, body: string): string {
  const name = esc(companyName(company))
  const footer = company
    ? [
        [company.address, company.streetNumber].filter(Boolean).join(', '),
        [company.postalCode, company.city, company.province ? `(${company.province})` : '']
          .filter(Boolean)
          .join(' '),
        company.vatNumber ? `P.IVA ${company.vatNumber}` : company.taxCode ? `C.F. ${company.taxCode}` : '',
        company.email,
      ]
        .filter(Boolean)
        .map(esc)
        .join(' · ')
    : ''
  return `<!DOCTYPE html>
<html lang="it"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${name}</title></head>
<body style="margin:0;padding:0;background:#f4f5f7;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1f2430;font-size:15px;line-height:1.55">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f5f7;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:8px;border:1px solid #e3e5ea">
<tr><td style="padding:24px 28px 8px">${
    hasLogo
      ? `<img src="cid:logo" alt="${name}" style="max-height:56px;max-width:220px;display:block">`
      : `<div style="font-size:17px;font-weight:600">${name}</div>`
  }</td></tr>
<tr><td style="padding:8px 28px 24px">${body}</td></tr>
${footer ? `<tr><td style="padding:16px 28px;border-top:1px solid #e3e5ea;font-size:12px;color:#6b7280">${name}<br>${footer}</td></tr>` : ''}
</table>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px"><tr><td align="center" style="padding:16px 12px 0;font-size:12px;color:#8a8f99"><img src="cid:fic-logo" width="18" height="18" alt="" style="display:inline-block;width:18px;height:18px;max-width:18px;vertical-align:-5px;border:0;margin:0 5px 0 0">Inviata con <span style="color:#4f4cda;font-weight:600">Fatture in Casa</span>, la fatturazione elettronica sicura e riservata.</td></tr></table>
</td></tr></table></body></html>`
}

const paragraphs = (text: string) =>
  text
    .trim()
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 14px">${esc(p).replace(/\n/g, '<br>')}</p>`)
    .join('')

export interface DocumentMailContent {
  subject: string
  text: string
  html: string
}

export function documentMail(
  d: DocumentDetail,
  company: Company | null,
  message: string,
  hasLogo: boolean,
): DocumentMailContent {
  const what = `${documentTitle(d).toLowerCase()} n. ${d.displayNumber ?? ''} del ${date(d.date)}`
  const greeting = d.contactName ? `Gentile ${d.contactName},` : 'Buongiorno,'
  const intro = `in allegato trovi ${d.kind === 'credit_note' ? 'la' : KINDS[d.kind].feminine ? 'la' : 'il'} ${what}.`
  const money = (v: string) => formatEuro(v, d.currency)
  const rows: [string, string][] = [
    ['Documento', `${documentTitle(d)} n. ${d.displayNumber ?? ''}`],
    ['Data', date(d.date)],
    ['Totale', money(d.totals.total)],
  ]
  if (d.totals.withholdingAmount && d.totals.net !== d.totals.total)
    rows.push(['Netto a pagare', money(d.totals.net)])
  const payable = d.kind === 'invoice' || d.kind === 'proforma'
  if (payable && d.dueDate) rows.push(['Scadenza', date(d.dueDate)])
  if (payable && company?.iban) rows.push(['IBAN', company.iban])
  const courtesy = isCourtesyCopy(d)
    ? "Il PDF è una copia di cortesia: la fattura elettronica, valida ai fini fiscali, ti arriva attraverso il Sistema di Interscambio e la trovi anche nel tuo cassetto fiscale sul sito dell'Agenzia delle Entrate."
    : null
  const name = companyName(company)

  const html = layout(
    company,
    hasLogo,
    `<p style="margin:0 0 14px">${esc(greeting)}</p>
<p style="margin:0 0 14px">${esc(intro)}</p>
${message.trim() ? paragraphs(message) : ''}
<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;margin:6px 0 18px;border-collapse:collapse;font-size:14px">
${rows
  .map(
    ([k, v]) =>
      `<tr><td style="padding:7px 0;border-bottom:1px solid #eef0f3;color:#6b7280">${esc(k)}</td><td style="padding:7px 0;border-bottom:1px solid #eef0f3;text-align:right;font-weight:500">${esc(v)}</td></tr>`,
  )
  .join('\n')}
</table>
${courtesy ? `<p style="margin:0 0 14px;font-size:13px;color:#6b7280">${esc(courtesy)}</p>` : ''}
<p style="margin:0">Cordiali saluti,<br>${esc(name)}</p>`,
  )

  const text = [
    greeting,
    '',
    intro,
    ...(message.trim() ? ['', message.trim()] : []),
    '',
    ...rows.map(([k, v]) => `${k}: ${v}`),
    ...(courtesy ? ['', courtesy] : []),
    '',
    'Cordiali saluti,',
    name,
    '',
    '-- ',
    EMAIL_CREDIT,
  ].join('\n')

  return { subject: documentSubject(d, company), text, html }
}

export function testMail(company: Company | null, hasLogo: boolean): DocumentMailContent {
  const body =
    "Questa è un'email di prova inviata da Fatture in Casa. Se la leggi, l'account di posta funziona e puoi inviare i documenti ai clienti."
  return {
    subject: `Email di prova – ${companyName(company)}`,
    text: `${body}\n\n-- \n${EMAIL_CREDIT}`,
    html: layout(company, hasLogo, `<p style="margin:0 0 14px">${esc(body)}</p>`),
  }
}
