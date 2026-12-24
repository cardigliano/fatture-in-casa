// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

// Esporta i PNG del logo e delle icone dell'app dagli SVG generati da genera-logo.py.
//   node brand/esporta-png.mjs        (CHROME=/percorso/chrome per usare un Chromium specifico)
// Dopo, rigenera le icone Linux: xvfb-run -a node_modules/.bin/electron scripts/linux-icons.mjs
import { chromium } from 'playwright'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const brand = import.meta.dirname
const build = join(brand, '../apps/desktop/build')
const jobs = [
  [join(brand, 'icona-app.svg'), join(brand, 'icona-app.png'), 1024],
  [join(brand, 'simbolo.svg'), join(brand, 'simbolo.png'), 1024],
  [join(brand, 'logo-orizzontale.svg'), join(brand, 'logo-orizzontale.png'), 2400],
  [join(build, 'icon.svg'), join(build, 'icon.png'), 1024],
  // Area di notifica: simbolo viola (Windows, Linux) e "template" nero per macOS.
  [join(brand, 'simbolo.svg'), join(build, 'tray.png'), 32],
  [join(brand, 'simbolo-nero.svg'), join(build, 'trayTemplate.png'), 16, '#000'],
  [join(brand, 'simbolo-nero.svg'), join(build, 'trayTemplate@2x.png'), 32, '#000'],
]

const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {})
const page = await browser.newPage()
for (const [src, out, width, recolor] of jobs) {
  let svg = readFileSync(src, 'utf8')
  if (recolor) svg = svg.replaceAll('#191E30', recolor)
  const [, w, h] = svg.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/).map(Number)
  const height = Math.round((width * h) / w)
  await page.setViewportSize({ width, height })
  const data = Buffer.from(svg).toString('base64')
  await page.setContent(
    `<style>body{margin:0}</style><img src="data:image/svg+xml;base64,${data}" width="${width}" height="${height}">`,
  )
  await page.screenshot({ path: out, omitBackground: true })
}
await browser.close()
console.log('ok')
