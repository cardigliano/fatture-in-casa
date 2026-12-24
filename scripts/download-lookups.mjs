// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

// Scarica la copia iniziale dei dati pubblici inclusa nell'app (SPECS §6):
// comuni ISTAT ed esportazioni CSV di IndicePA, ridotte alle colonne che l'app usa e compresse.
// Uso: node scripts/download-lookups.mjs   (poi verificare con i test e fare commit dei file)
import Papa from 'papaparse'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'

const OUT = join(import.meta.dirname, '../packages/core/resources/lookups')
const IPA = 'https://indicepa.gov.it/ipa-dati'

const SOURCES = {
  istat: {
    url: 'https://www.istat.it/storage/codici-unita-amministrative/Elenco-comuni-italiani.csv',
    encoding: 'windows-1252',
    delimiter: ';',
    columns: [
      'Codice Comune formato alfanumerico',
      'Denominazione in italiano',
      'Denominazione Regione',
      'Sigla automobilistica',
      'Codice Catastale del comune',
    ],
  },
  'pa-entities': {
    pkg: 'enti',
    delimiter: ',',
    columns: [
      'Codice_IPA',
      'Denominazione_ente',
      'Codice_fiscale_ente',
      'Codice_Categoria',
      'Codice_catastale_comune',
      'CAP',
      'Indirizzo',
      'Mail1',
      'Tipo_Mail1',
      'Mail2',
      'Tipo_Mail2',
    ],
  },
  'pa-offices': {
    pkg: 'unita-organizzative-che-ricevono-fatture-elettroniche',
    delimiter: ',',
    columns: [
      'Codice_IPA',
      'Denominazione_ente',
      'Codice_fiscale_ente',
      'Codice_uni_uo',
      'Descrizione_uo',
      'Codice_catastale_comune',
      'Indirizzo',
      'CAP',
      'Mail1',
      'Tipo_Mail1',
      'Codice_fiscale_sfe',
      'Data_avvio_sfe',
    ],
  },
}

async function get(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(300_000) })
  if (!res.ok) throw new Error(`${url}: ${res.status}`)
  const bytes = new Uint8Array(await res.arrayBuffer())
  const declared = Number(res.headers.get('content-length') ?? NaN)
  if (!Number.isNaN(declared) && declared !== bytes.length) throw new Error(`${url}: download incompleto`)
  return bytes
}

async function urlOf(src) {
  if (src.url) return src.url
  const res = await fetch(`${IPA}/api/3/action/package_show?id=${src.pkg}`)
  const json = await res.json()
  const resource = json.result.resources.find((r) => r.datastore_active)
  if (!resource) throw new Error(`${src.pkg}: nessuna risorsa esportabile`)
  return `${IPA}/datastore/dump/${resource.id}?format=csv`
}

mkdirSync(OUT, { recursive: true })
const manifest = {}
for (const [name, src] of Object.entries(SOURCES)) {
  const bytes = await get(await urlOf(src))
  const text = new TextDecoder(src.encoding ?? 'utf-8').decode(bytes).replace(/^\uFEFF/, '')
  const { data } = Papa.parse(text.replace(/\r\n?/g, '\n'), {
    delimiter: src.delimiter,
    newline: '\n',
    skipEmptyLines: 'greedy',
  })
  const header = data[0].map((h) => h.replace(/\s+/g, ' ').trim())
  const index = src.columns.map((c) => {
    const i = header.findIndex((h) => h === c || h.startsWith(`${c} (`) || h.startsWith(`${c}(`))
    if (i < 0) throw new Error(`${name}: manca la colonna ${c}`)
    return i
  })
  const rows = data.slice(1).map((row) => index.map((i) => row[i] ?? ''))
  const csv = Papa.unparse([src.columns, ...rows], { delimiter: src.delimiter, newline: '\n' })
  writeFileSync(join(OUT, `${name}.csv.gz`), gzipSync(Buffer.from(csv, 'utf8'), { level: 9 }))
  console.log(`${name}: ${rows.length} righe`)
}
const date = new Date().toISOString()
manifest.istat = date
manifest.indicepa = date
writeFileSync(join(OUT, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`)
writeFileSync(
  join(OUT, 'README.md'),
  `# Dati pubblici inclusi nell'app

Copia iniziale per le ricerche (SPECS §6), scaricata il ${date.slice(0, 10)} con \`node scripts/download-lookups.mjs\`.
L'app la aggiorna da sola: IndicePA ogni giorno, ISTAT ogni mese.

| File | Fonte | Licenza |
|---|---|---|
| \`istat.csv.gz\` | ISTAT, [Elenco dei comuni italiani](https://www.istat.it/classificazione/codici-dei-comuni-delle-province-e-delle-regioni/) | CC BY 4.0 |
| \`pa-entities.csv.gz\` | AgID, [IndicePA – Enti](${IPA}/dataset/enti) | CC BY 4.0 |
| \`pa-offices.csv.gz\` | AgID, [IndicePA – Unità organizzative che ricevono fatture elettroniche](${IPA}/dataset/unita-organizzative-che-ricevono-fatture-elettroniche) | CC BY 4.0 |

Modifiche: tenute solo le colonne usate dall'app (codici, denominazioni, indirizzi, CAP, PEC, date di avvio della
fatturazione); tolti fra l'altro i nomi dei responsabili. Testo in UTF-8, compresso con gzip.
`,
)
