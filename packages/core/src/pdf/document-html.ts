// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import {
  contactDisplayName,
  companyDisplayName,
  DOCUMENT_TYPES,
  formatDecimal,
  formatEuro,
  KINDS,
  VAT_NATURES,
  WELFARE_FUNDS,
  type CompanySnapshot,
  type ContactSnapshot,
  type DocumentDetail,
  type VatNature,
} from '@fic/shared'
import interFont from '@fontsource-variable/inter/files/inter-latin-wght-normal.woff2?inline'

/**
 * Modello HTML dei PDF (SPECS §11). Pagina autonoma: nessuna risorsa esterna, nessuno script. Il processo
 * principale la stampa con Chromium in una finestra nascosta, uguale su Mac e Windows.
 */

export interface PdfInput {
  detail: DocumentDetail
  company: CompanySnapshot
  contact: ContactSnapshot | null
  /** Logo come data URL, o null. */
  logo: string | null
  /** "Generato con Fatture in Casa" nel piè di pagina (impostazione di Dati azienda). */
  credit?: boolean
}

/**
 * Testo del piè di pagina, per il processo principale che stampa il PDF: lo legge da questo tag e lo mette accanto
 * al numero di pagina, su ogni pagina.
 */
export const PDF_FOOTER_META = 'fic-pdf-footer'
export const PDF_CREDIT = 'Generato con Fatture in Casa'

const esc = (s: string) =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')

const date = (iso: string | null) => (iso ? iso.split('-').reverse().join('/') : '')
const pct = (v: string) => `${formatDecimal(v)}%`

/** Titolo del documento: il tipo FatturaPA quando dice qualcosa di più ("Parcella", "Nota di debito"). */
function title(d: DocumentDetail): string {
  if (d.kind === 'proforma') return 'Fattura pro forma'
  if (d.kind === 'invoice' && d.documentType === 'TD06') return 'Parcella'
  if (d.kind === 'invoice' && d.documentType === 'TD05') return 'Nota di debito'
  if (d.kind === 'invoice' && d.documentType === 'TD24') return 'Fattura differita'
  return KINDS[d.kind].label
}

/** Nome del file PDF: "Fattura 12-2026 - Rossi srl.pdf". */
export function pdfFileName(d: DocumentDetail): string {
  const number = d.displayNumber ? d.displayNumber.replace(/\//g, '-') : 'bozza'
  const who = d.contactName ? ` - ${d.contactName}` : ''
  // eslint-disable-next-line no-control-regex
  return `${title(d)} ${number}${who}.pdf`.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '').slice(0, 150)
}

function notice(d: DocumentDetail): string | null {
  if (d.status === 'draft') return 'Bozza: documento non ancora emesso, senza valore fiscale.'
  // La fattura sanitaria cartacea è l'originale: niente avviso di copia (SPECS §11, §18).
  if (d.health) return null
  if (KINDS[d.kind].fiscal)
    return 'Copia di cortesia. Il documento valido ai fini fiscali è la fattura elettronica trasmessa tramite il Sistema di Interscambio.'
  if (d.kind === 'proforma')
    return 'Non costituisce fattura: la fattura sarà emessa al momento del pagamento.'
  return null
}

function welfareLabel(type: keyof typeof WELFARE_FUNDS, rate: string): string {
  return type === 'TC22'
    ? `Rivalsa INPS ${pct(rate)} (art. 1, c. 212, L. 662/1996)`
    : `Contributo integrativo ${WELFARE_FUNDS[type].label} ${pct(rate)}`
}

/** Note a piè di pagina, aggiunte in base al contenuto (SPECS §11). */
export function footerNotes(d: DocumentDetail, company: CompanySnapshot): string[] {
  const notes: string[] = []
  if (company.taxRegime === 'RF19')
    notes.push(
      "Operazione effettuata ai sensi dell'art. 1, commi da 54 a 89, della Legge n. 190/2014 – Regime forfettario. " +
        "Operazione senza applicazione dell'IVA, ai sensi dell'art. 1, comma 58, L. 190/2014, e non soggetta a " +
        "ritenuta d'acconto ai sensi dell'art. 1, comma 67, L. 190/2014.",
    )
  if (d.withholding && d.totals.withholdingAmount)
    notes.push(
      `Ritenuta d'acconto del ${pct(d.withholding.rate)} da versare a cura del committente in qualità di sostituto d'imposta.`,
    )
  if (d.stampDuty)
    notes.push(
      d.health
        ? "Imposta di bollo da € 2,00 assolta sull'originale."
        : "Imposta di bollo assolta in modo virtuale ai sensi dell'art. 6 del DM 17 giugno 2014.",
    )
  if (d.health) {
    notes.push(
      d.health.opposition
        ? 'Il paziente si è opposto alla trasmissione dei dati di questa spesa al Sistema Tessera Sanitaria.'
        : 'I dati di questa spesa sono trasmessi al Sistema Tessera Sanitaria per la dichiarazione precompilata.',
    )
    notes.push(
      d.health.traceable
        ? 'Pagamento effettuato con strumento tracciabile.'
        : 'Pagamento effettuato in contanti.',
    )
  }
  const natures = [...new Set(d.totals.vatSummary.map((r) => r.nature).filter(Boolean))] as VatNature[]
  for (const n of natures) notes.push(`${n}: ${VAT_NATURES[n]}.`)
  return notes
}

function addressLines(a: {
  address: string
  streetNumber: string
  postalCode: string
  city: string
  province: string
  country: string
}): string[] {
  const street = [a.address, a.streetNumber].filter(Boolean).join(', ')
  const city = [a.postalCode, a.city, a.province && a.country === 'IT' ? `(${a.province})` : '']
    .filter(Boolean)
    .join(' ')
  return [street, a.country === 'IT' ? city : `${city} – ${a.country}`].filter((l) => l.trim())
}

export function documentHtml({ detail: d, company, contact, logo, credit = true }: PdfInput): string {
  const money = (v: string) => formatEuro(v, d.currency)
  const eur = (v: string) => formatEuro(v)
  const fiscal = KINDS[d.kind].fiscal
  const t = d.totals
  const rows: string[] = []

  // --- Intestazione ---
  const companyLines = [
    ...addressLines(company),
    [
      company.vatNumber && `P. IVA ${company.country}${company.vatNumber}`,
      company.taxCode && `C.F. ${company.taxCode}`,
    ]
      .filter(Boolean)
      .join(' · '),
    company.rea.enabled
      ? `REA ${company.rea.office} ${company.rea.number}${company.rea.shareCapital ? ` · Capitale sociale ${eur(company.rea.shareCapital)}` : ''}${company.rea.liquidation === 'LS' ? ' · In liquidazione' : ''}`
      : '',
    [company.email, company.pec && `PEC ${company.pec}`, company.phone && `Tel. ${company.phone}`]
      .filter(Boolean)
      .join(' · '),
  ].filter(Boolean)

  const meta = [
    `<div class="doc-title">${esc(title(d))}</div>`,
    `<div class="doc-number">${d.displayNumber ? `n. ${esc(d.displayNumber)}` : 'Bozza'}</div>`,
    `<dl class="doc-meta">`,
    `<dt>Data</dt><dd>${date(d.date)}</dd>`,
    d.dueDate ? `<dt>Scadenza</dt><dd>${date(d.dueDate)}</dd>` : '',
    fiscal && d.documentType && !['TD01', 'TD04'].includes(d.documentType)
      ? `<dt>Tipo</dt><dd>${esc(d.documentType)} · ${esc(DOCUMENT_TYPES[d.documentType])}</dd>`
      : '',
    `</dl>`,
  ].join('')

  const n = notice(d)
  rows.push(`
    ${n ? `<div class="notice">${esc(n)}</div>` : ''}
    <header class="head">
      <div class="issuer">
        ${logo ? `<img class="logo" src="${esc(logo)}" alt="">` : ''}
        <div class="issuer-name">${esc(companyDisplayName(company))}</div>
        ${companyLines.map((l) => `<div>${esc(l)}</div>`).join('')}
      </div>
      <div class="meta">${meta}</div>
    </header>`)

  // --- Cliente ---
  if (contact) {
    const ids = [
      contact.vatNumber && `P. IVA ${contact.country}${contact.vatNumber}`,
      contact.taxCode && `C.F. ${contact.taxCode}`,
    ].filter(Boolean)
    const delivery = fiscal
      ? contact.type === 'public_administration'
        ? `Codice ufficio ${contact.recipientCode}`
        : contact.country !== 'IT'
          ? ''
          : contact.recipientCode
            ? `Codice destinatario ${contact.recipientCode}`
            : contact.pec
              ? `PEC ${contact.pec}`
              : ''
      : ''
    rows.push(`
      <section class="parties">
        <div class="party">
          <div class="label">${d.kind === 'quote' ? 'Alla cortese attenzione di' : 'Cliente'}</div>
          <div class="party-name">${esc(contactDisplayName(contact))}</div>
          ${addressLines(contact)
            .map((l) => `<div>${esc(l)}</div>`)
            .join('')}
          ${ids.length ? `<div>${esc(ids.join(' · '))}</div>` : ''}
          ${delivery ? `<div>${esc(delivery)}</div>` : ''}
        </div>
      </section>`)
  }

  if (d.related)
    rows.push(
      `<p class="related">Riferita a ${esc(KINDS[d.related.kind].label.toLowerCase())} n. ${esc(d.related.displayNumber ?? '')} del ${date(d.related.date)}.</p>`,
    )
  if (d.reason.trim()) rows.push(`<p class="reason">${esc(d.reason.trim()).replace(/\n/g, '<br>')}</p>`)

  // --- Righe ---
  const lineRows = d.lines
    .map((l, i) => {
      const vat = Number(l.vatRate) === 0 && l.vatNature ? l.vatNature : pct(l.vatRate)
      const qty = `${formatDecimal(l.quantity)}${l.unit ? ` ${esc(l.unit)}` : ''}`
      return `<tr>
        <td class="desc">${esc(l.description).replace(/\n/g, '<br>')}</td>
        <td class="num">${qty}</td>
        <td class="num">${esc(formatDecimal(l.unitPrice, 2))}</td>
        <td class="num">${esc(vat)}</td>
        <td class="num">${money(d.lineTotals[i] ?? '0.00')}</td>
      </tr>`
    })
    .join('')
  rows.push(`
    <table class="lines">
      <thead><tr>
        <th class="desc">Descrizione</th><th class="num">Quantità</th><th class="num">Prezzo</th>
        <th class="num">IVA</th><th class="num">Importo</th>
      </tr></thead>
      <tbody>${lineRows}</tbody>
    </table>`)

  // --- Riepilogo IVA e totali ---
  const summary = t.vatSummary
    .map(
      (r) => `<tr>
        <td>${r.nature ? `${esc(r.nature)} · ${esc(VAT_NATURES[r.nature as VatNature] ?? '')}` : pct(r.rate)}</td>
        <td class="num">${money(r.taxable)}</td>
        <td class="num">${money(r.tax)}</td>
      </tr>${r.legalReference ? `<tr class="ref"><td colspan="3">${esc(r.legalReference)}</td></tr>` : ''}`,
    )
    .join('')

  const linesTotal = d.lineTotals.reduce((acc, v) => addAmounts(acc, v), '0.00')
  const totalRows = [
    t.welfareAmount && d.welfareFund
      ? `<tr><th>Onorari e spese</th><td>${money(linesTotal)}</td></tr>
         <tr><th>${esc(welfareLabel(d.welfareFund.type, d.welfareFund.rate))}</th><td>${money(t.welfareAmount)}</td></tr>`
      : '',
    `<tr><th>Imponibile</th><td>${money(t.taxable)}</td></tr>`,
    `<tr><th>IVA</th><td>${money(t.tax)}</td></tr>`,
    `<tr class="strong"><th>Totale documento</th><td>${money(t.total)}</td></tr>`,
    t.withholdingAmount && d.withholding
      ? `<tr><th>Ritenuta d'acconto ${pct(d.withholding.rate)}</th><td>−${money(t.withholdingAmount)}</td></tr>
         <tr class="strong"><th>Netto a pagare</th><td>${money(t.net)}</td></tr>`
      : '',
    d.stampDuty
      ? `<tr class="muted"><th>${d.health ? 'Bollo' : 'Bollo virtuale'}</th><td>${eur('2.00')}</td></tr>`
      : '',
  ].join('')

  rows.push(`
    <section class="totals">
      <table class="summary">
        <thead><tr><th>Riepilogo IVA</th><th class="num">Imponibile</th><th class="num">Imposta</th></tr></thead>
        <tbody>${summary}</tbody>
      </table>
      <table class="sums"><tbody>${totalRows}</tbody></table>
    </section>`)

  if (d.currency !== 'EUR' && d.exchangeRate && d.eur.total) {
    const net = d.eur.net && d.totals.withholdingAmount ? `, netto a pagare ${eur(d.eur.net)}` : ''
    rows.push(
      `<p class="fx">Controvalore in euro: totale ${eur(d.eur.total)}${net}. Cambio 1 EUR = ${esc(formatDecimal(d.exchangeRate))} ${esc(d.currency)}${d.exchangeRateDate ? ` del ${date(d.exchangeRateDate)}` : ''}${d.exchangeRateSource === 'bancaditalia' ? " (Banca d'Italia)" : ''}.</p>`,
    )
  }

  // --- Pagamento e note ---
  if (company.iban && d.kind !== 'credit_note') {
    const holder = company.paymentBeneficiary || companyDisplayName(company)
    rows.push(`
      <section class="payment">
        <div class="label">Pagamento</div>
        <div>Bonifico bancario${d.dueDate ? ` entro il ${date(d.dueDate)}` : ''}</div>
        <div>IBAN <span class="mono">${esc(company.iban.replace(/(.{4})/g, '$1 ').trim())}</span></div>
        <div>Intestato a ${esc(holder)}</div>
      </section>`)
  }
  if (d.notes.trim())
    rows.push(
      `<section class="notes"><div class="label">Note</div><p>${esc(d.notes.trim()).replace(/\n/g, '<br>')}</p></section>`,
    )

  const notes = footerNotes(d, company)
  if (notes.length)
    rows.push(`<footer class="legal">${notes.map((x) => `<p>${esc(x)}</p>`).join('')}</footer>`)

  return `<!DOCTYPE html>
<html lang="it">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'">
${credit ? `<meta name="${PDF_FOOTER_META}" content="${PDF_CREDIT}">` : ''}
<title>${esc(pdfFileName(d).replace(/\.pdf$/, ''))}</title>
<style>${STYLE}</style>
</head>
<body>
${rows.join('\n')}
</body>
</html>`
}

/** Somma di importi a due decimali senza passare da number. */
function addAmounts(a: string, b: string): string {
  const toCents = (s: string) => BigInt(s.replace('.', '').replace(/^(-?)0+(?=\d)/, '$1'))
  const c = toCents(a) + toCents(b)
  const neg = c < 0n
  const abs = (neg ? -c : c).toString().padStart(3, '0')
  return `${neg ? '-' : ''}${abs.slice(0, -2)}.${abs.slice(-2)}`
}

const STYLE = `
@font-face { font-family: 'Inter'; src: url(${interFont}) format('woff2'); font-weight: 100 900; font-style: normal; }
@page { size: A4; margin: 16mm 15mm 20mm; }
* { box-sizing: border-box; }
html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { margin: 0; font-family: 'Inter', system-ui, sans-serif; font-size: 9pt; line-height: 1.45;
  color: oklch(0.24 0.035 270); font-feature-settings: 'cv11', 'ss01'; }
.num, .sums td, .doc-meta dd { font-variant-numeric: tabular-nums; }
.notice { border: 1px solid oklch(0.885 0.012 255); background: oklch(0.975 0.004 260); border-radius: 6px;
  padding: 6px 10px; margin-bottom: 14pt; font-size: 8pt; color: oklch(0.45 0.02 262); }
.head { display: flex; justify-content: space-between; gap: 24pt; padding-bottom: 14pt;
  border-bottom: 1px solid oklch(0.925 0.008 255); }
.issuer { color: oklch(0.5 0.03 262); font-size: 8.5pt; }
.logo { display: block; max-height: 52px; max-width: 200px; margin-bottom: 10pt; object-fit: contain; }
.issuer-name { font-size: 12pt; font-weight: 600; color: oklch(0.24 0.035 270); margin-bottom: 3pt; }
.meta { text-align: right; min-width: 150pt; }
.doc-title { font-size: 18pt; font-weight: 600; letter-spacing: -0.01em; }
.doc-number { font-size: 11pt; font-weight: 500; color: oklch(0.51 0.21 277); margin-top: 1pt; }
.doc-meta { display: grid; grid-template-columns: auto auto; justify-content: end; gap: 1pt 10pt; margin: 8pt 0 0; }
.doc-meta dt { color: oklch(0.5 0.03 262); }
.doc-meta dd { margin: 0; }
.parties { padding: 14pt 0 4pt; }
.label { font-size: 7.5pt; font-weight: 600; text-transform: uppercase; letter-spacing: 0.06em;
  color: oklch(0.5 0.03 262); margin-bottom: 3pt; }
.party-name { font-size: 10.5pt; font-weight: 600; }
.related, .reason { margin: 10pt 0 0; }
.reason { white-space: normal; }
table { border-collapse: collapse; width: 100%; }
.lines { margin-top: 16pt; }
.lines th { font-size: 7.5pt; font-weight: 600; text-transform: uppercase; letter-spacing: 0.06em;
  color: oklch(0.5 0.03 262); text-align: left; padding: 0 0 5pt; border-bottom: 1px solid oklch(0.885 0.012 255); }
.lines td { padding: 6pt 0; border-bottom: 1px solid oklch(0.925 0.008 255); vertical-align: top; }
.lines tr { break-inside: avoid; }
.lines .num, .summary .num { text-align: right; padding-left: 12pt; white-space: nowrap; }
.lines .desc { width: 100%; }
.totals { display: flex; justify-content: space-between; align-items: flex-start; gap: 24pt; margin-top: 14pt;
  break-inside: avoid; }
.summary { width: 52%; font-size: 8pt; }
.summary th { font-size: 7.5pt; font-weight: 600; text-transform: uppercase; letter-spacing: 0.06em;
  color: oklch(0.5 0.03 262); text-align: left; padding: 0 0 4pt; border-bottom: 1px solid oklch(0.925 0.008 255); }
.summary td { padding: 3pt 0; }
.summary .ref td { padding-top: 0; color: oklch(0.5 0.03 262); font-size: 7.5pt; }
.sums { width: 42%; }
.sums th { text-align: left; font-weight: 400; color: oklch(0.5 0.03 262); padding: 2.5pt 0; }
.sums td { text-align: right; padding: 2.5pt 0 2.5pt 12pt; white-space: nowrap; }
.sums .strong th, .sums .strong td { color: oklch(0.24 0.035 270); font-weight: 600; font-size: 10pt;
  border-top: 1px solid oklch(0.885 0.012 255); padding-top: 5pt; }
.sums .muted th, .sums .muted td { font-size: 8pt; }
.fx { margin: 10pt 0 0; font-size: 8pt; color: oklch(0.5 0.03 262); }
.payment, .notes { margin-top: 16pt; break-inside: avoid; }
.notes p { margin: 0; }
.mono { font-variant-numeric: tabular-nums; letter-spacing: 0.02em; }
.legal { margin-top: 18pt; padding-top: 8pt; border-top: 1px solid oklch(0.925 0.008 255); font-size: 7.5pt;
  color: oklch(0.5 0.03 262); break-inside: avoid; }
.legal p { margin: 0 0 3pt; }
`

/** Titolo del documento per l'oggetto delle email (SPECS §20): lo stesso del PDF. */
export const documentTitle = title
