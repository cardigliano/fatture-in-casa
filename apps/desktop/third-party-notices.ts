// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import type { Plugin, Rollup } from 'vite'

/**
 * Avvisi sui componenti di terze parti distribuiti con l'app (licenze MIT, BSD, Apache, OFL… chiedono di
 * consegnarne il testo insieme al programma). Il bundler toglie i commenti con le licenze, quindi l'elenco si
 * ricava dai moduli che finiscono davvero nei bundle: collector() va nei build del processo principale e del
 * preload, emitter() in quello dell'interfaccia, che electron-vite esegue per ultimo. emitter() aggiunge i
 * pacchetti che electron-builder copia in node_modules (le dependencies dell'app, con le loro) e le voci scritte
 * a mano in third-party/, poi scrive third-party-notices.txt fra i file dell'interfaccia.
 */

const APP_DIR = import.meta.dirname
const OUTPUT = 'third-party-notices.txt'
const RESOURCE_COPY = 'resources/THIRD_PARTY_NOTICES.txt'
const LICENSE_FILE = /^(licen[cs]e|copying|notice)([.-].*)?$/i

interface Pkg {
  name: string
  version: string
  license: string
  homepage: string | null
  texts: string[]
}

const found = new Map<string, Pkg>()
const done = new Set<string>()

function readPkg(dir: string): Pkg | null {
  const file = join(dir, 'package.json')
  if (!existsSync(file)) return null
  const json = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
  if (typeof json.name !== 'string' || typeof json.version !== 'string') return null
  const lic = json.license
  const license =
    typeof lic === 'string'
      ? lic
      : lic && typeof lic === 'object' && 'type' in lic
        ? String((lic as { type: unknown }).type)
        : 'non indicata'
  const repo = json.repository
  const repoUrl =
    typeof repo === 'string'
      ? repo
      : repo && typeof repo === 'object' && 'url' in repo
        ? String(repo.url)
        : null
  const homepage = typeof json.homepage === 'string' ? json.homepage : repoUrl
  const texts = readdirSync(dir)
    .filter((f) => LICENSE_FILE.test(f))
    .sort()
    .map((f) => readFileSync(join(dir, f), 'utf8').trim())
  // Pacchetti pubblicati senza il file: il testo preso dal loro repository, in third-party/<nome>-LICENSE.txt.
  const manual = resolve(APP_DIR, 'third-party', `${json.name.replace('/', '__')}-LICENSE.txt`)
  if (texts.length === 0 && existsSync(manual)) texts.push(readFileSync(manual, 'utf8').trim())
  return { name: json.name, version: json.version, license, homepage, texts }
}

/** Cartella del pacchetto che contiene un modulo, dall'ultimo node_modules/ del percorso. */
function packageDir(id: string): string | null {
  const path = id.replace(/^\0/, '').split('?')[0]!.replaceAll('\\', '/')
  const at = path.lastIndexOf('/node_modules/')
  if (at < 0) return null
  const rest = path.slice(at + '/node_modules/'.length).split('/')
  const name = rest[0]!.startsWith('@') ? `${rest[0]}/${rest[1]}` : rest[0]!
  return `${path.slice(0, at)}/node_modules/${name}`
}

function addDir(dir: string): Pkg | null {
  const pkg = readPkg(dir)
  if (pkg) found.set(`${pkg.name}@${pkg.version}`, pkg)
  return pkg
}

function collect(ctx: Rollup.PluginContext): void {
  for (const id of ctx.getModuleIds()) {
    const dir = packageDir(id)
    if (dir) addDir(dir)
  }
}

/** Una dipendenza vista da un pacchetto: la cartella node_modules più vicina che la contiene. */
function resolveDep(fromDir: string, name: string): string | null {
  let dir = fromDir
  for (;;) {
    const candidate = join(dir, 'node_modules', name)
    if (existsSync(join(candidate, 'package.json'))) return realpathSync(candidate)
    // Con pnpm le dipendenze stanno accanto al pacchetto: .pnpm/<pkg>/node_modules/<dep>.
    if (dir.endsWith('node_modules')) {
      const sibling = join(dir, name)
      if (existsSync(join(sibling, 'package.json'))) return realpathSync(sibling)
    }
    const parent = dirname(dir)
    if (parent === dir) return null
    dir = parent
  }
}

/** Le dependencies dell'app e le loro: electron-builder le copia così come sono in node_modules. */
function addRuntimeDependencies(): void {
  const seen = new Set<string>()
  const visit = (dir: string) => {
    if (seen.has(dir)) return
    seen.add(dir)
    const json = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>
    }
    if (dir !== APP_DIR) addDir(dir)
    for (const name of Object.keys(json.dependencies ?? {})) {
      const dep = resolveDep(dir, name)
      if (!dep) throw new Error(`Avvisi di terze parti: dipendenza ${name} non trovata da ${dir}`)
      visit(dep)
    }
  }
  visit(APP_DIR)
}

/** Pacchetti CSS che il plugin di Tailwind legge da sé, fuori dal grafo dei moduli: gli @import di main.css. */
const CSS_PACKAGES = ['tailwindcss', 'tw-animate-css']

function addCssPackages(): void {
  for (const name of CSS_PACKAGES) {
    const dir = resolveDep(APP_DIR, name)
    if (!dir) throw new Error(`Avvisi di terze parti: pacchetto CSS ${name} non trovato`)
    addDir(dir)
  }
}

const read = (file: string) => readFileSync(resolve(APP_DIR, file), 'utf8').trim()

/** Componenti che non arrivano da un pacchetto npm: codice copiato, schemi e dati inclusi nell'app. */
function manualEntries(): string[] {
  return [
    section(
      'shadcn-vue (componenti in src/renderer/src/components/ui e src/renderer/src/lib/utils.ts)',
      [
        'Licenza: MIT',
        'Sito: https://www.shadcn-vue.com',
        'Componenti dell\u2019interfaccia generati con shadcn-vue e poi adattati.',
      ],
      [read('third-party/shadcn-vue-LICENSE.txt')],
    ),
    section(
      'SQLite',
      [
        'Licenza: pubblico dominio',
        'Sito: https://sqlite.org',
        'Incluso nel modulo better-sqlite3-multiple-ciphers (SQLite3 Multiple Ciphers, licenza MIT).',
      ],
      [
        'The author disclaims copyright to this source code. In place of a legal notice, here is a blessing:\n\n' +
          'May you do good and not evil.\nMay you find forgiveness for yourself and forgive others.\n' +
          'May you share freely, never taking more than you give.',
      ],
    ),
    section(
      'Schema XML Signature (xmldsig-core-schema.xsd)',
      [
        'Licenza: W3C Software Notice and License (1998-07-20)',
        'Fonte: http://www.w3.org/2000/09/xmldsig#',
        'Copyright 2001 The Internet Society and W3C (Massachusetts Institute of Technology, Institut National de',
        'Recherche en Informatique et en Automatique, Keio University). All Rights Reserved.',
        'Incluso senza modifiche, per la validazione delle fatture elettroniche.',
      ],
      [read('third-party/W3C-19980720.txt')],
    ),
    section(
      'Schema della fattura elettronica (Schema_VFPR12_v1.2.4.xsd)',
      [
        'Fonte: Agenzia delle Entrate, specifiche tecniche della fattura elettronica',
        'Incluso senza modifiche, per la validazione delle fatture elettroniche prima dell\u2019invio allo SdI.',
      ],
      [],
    ),
    section(
      'Dati pubblici: comuni italiani',
      [
        'Licenza: Creative Commons Attribuzione 4.0 (CC BY 4.0), https://creativecommons.org/licenses/by/4.0/',
        'Fonte: ISTAT, Elenco dei comuni italiani,',
        'https://www.istat.it/classificazione/codici-dei-comuni-delle-province-e-delle-regioni/',
        'Modifiche: tenute solo le colonne usate dall\u2019app; testo in UTF-8 compresso con gzip.',
      ],
      [],
    ),
    section(
      'Dati pubblici: enti e uffici della pubblica amministrazione',
      [
        'Licenza: Creative Commons Attribuzione 4.0 (CC BY 4.0), https://creativecommons.org/licenses/by/4.0/',
        'Fonte: AgID, IndicePA, https://indicepa.gov.it/ipa-dati/',
        'Modifiche: tenute solo le colonne usate dall\u2019app, tolti fra l\u2019altro i nomi dei responsabili; testo',
        'in UTF-8 compresso con gzip.',
      ],
      [],
    ),
  ]
}

const RULE = '='.repeat(78)

function section(title: string, lines: string[], texts: string[]): string {
  return [RULE, title, ...lines, ...texts.map((t) => `\n${t}`)].join('\n')
}

function render(): string {
  const pkgs = [...found.values()].sort(
    (a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version),
  )
  const missing = pkgs.filter((p) => p.texts.length === 0)
  if (missing.length > 0) {
    throw new Error(
      `Avvisi di terze parti: pacchetti senza file di licenza, da aggiungere a mano in third-party/: ${missing
        .map((p) => `${p.name}@${p.version}`)
        .join(', ')}`,
    )
  }
  const header = [
    'Fatture in Casa \u2013 Avvisi sui componenti di terze parti',
    '',
    'Fatture in Casa \u00e8 distribuito con licenza GNU General Public License versione 3 (file LICENSE).',
    'Include i componenti elencati qui sotto, ciascuno con la propria licenza, di cui si riporta il testo.',
    'Electron e Chromium hanno i loro avvisi nei file LICENSE.electron.txt e LICENSES.chromium.html',
    'accanto all\u2019app installata.',
    '',
  ].join('\n')
  const entries = pkgs.map((p) =>
    section(
      `${p.name} ${p.version}`,
      [`Licenza: ${p.license}`, ...(p.homepage ? [`Sito: ${p.homepage.replace(/^git\+/, '')}`] : [])],
      p.texts,
    ),
  )
  return `${header}\n${[...manualEntries(), ...entries].join('\n\n')}\n`
}

export const thirdPartyNotices = {
  /** Per i build del processo principale e del preload. */
  collector(target: 'main' | 'preload'): Plugin {
    return {
      name: `fic-third-party-notices-${target}`,
      apply: 'build',
      generateBundle() {
        collect(this)
        done.add(target)
      },
    }
  },
  /** Per il build dell'interfaccia, l'ultimo: scrive il file. */
  emitter(): Plugin {
    return {
      name: 'fic-third-party-notices',
      apply: 'build',
      generateBundle() {
        if (!done.has('main') || !done.has('preload')) {
          throw new Error(
            'Avvisi di terze parti: il build dell\u2019interfaccia deve venire dopo main e preload',
          )
        }
        collect(this)
        addRuntimeDependencies()
        addCssPackages()
        const source = render()
        this.emitFile({ type: 'asset', fileName: OUTPUT, source })
        // Copia per electron-builder (extraResources), che toglie dall'archivio dell'app i file che copia accanto:
        // l'interfaccia legge l'altra.
        this.emitFile({ type: 'asset', fileName: RESOURCE_COPY, source })
      },
    }
  },
}
