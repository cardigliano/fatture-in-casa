// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { rmSync } from 'node:fs'
import { completeSetup, launch, quit, tempDataDir } from './app'

// VIES finto (FIC_FAKE_SERVICES=1, impostato da launch): nessuna chiamata alla Commissione europea.
let dataDir: string
let app: ElectronApplication
let page: Page

test.beforeEach(async () => {
  dataDir = tempDataDir()
  ;({ app, page } = await launch(dataDir))
  await completeSetup(page)
})

test.afterEach(async () => {
  await quit(app)
  rmSync(dataDir, { recursive: true, force: true })
})

const field = (label: string) => page.getByLabel(label, { exact: true })

test('anagrafica: VIES, comuni con più CAP, ente pubblico dall’Indice PA', async () => {
  await page.getByRole('link', { name: 'Clienti e fornitori' }).click()
  await page.getByRole('link', { name: 'Nuova anagrafica' }).first().click()

  // Modulo vuoto: il VIES compila subito.
  await field('Partita IVA').fill('12345678903')
  await page.getByRole('button', { name: 'Compila dal VIES' }).click()
  await expect(field('Ragione sociale')).toHaveValue('ROSSI IMPIANTI SRL')
  await expect(field('Indirizzo')).toHaveValue('VIA PO')
  await expect(field('Civico')).toHaveValue('2/B')
  await expect(field('CAP')).toHaveValue('10124')
  await expect(field('Comune')).toHaveValue('TORINO')
  await expect(field('Provincia')).toHaveValue('TO')

  // Con dati già presenti chiede prima di sostituire.
  await page.getByRole('button', { name: 'Compila dal VIES' }).click()
  await expect(page.getByRole('alertdialog', { name: 'Sostituire con i dati del VIES?' })).toBeVisible()
  await page.getByRole('button', { name: 'Lascia i miei dati' }).click()

  // Servizio occupato.
  await field('Partita IVA').fill('00000000000')
  await page.getByRole('button', { name: 'Compila dal VIES' }).click()
  await expect(page.getByText('Il VIES non risponde in questo momento')).toBeVisible()

  // Comune con i suggerimenti, senza accenti: provincia e CAP (vuoto) si compilano.
  await field('CAP').fill('')
  await field('Comune').fill('forli')
  await page.getByRole('option', { name: /^Forlì\s*FC/ }).click()
  await expect(field('Comune')).toHaveValue('Forlì')
  await expect(field('Provincia')).toHaveValue('FC')
  await expect(field('CAP')).toHaveValue('47121')
  await expect(page.getByText('Questo comune ha più CAP: controlla che sia quello giusto.')).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('anagrafica-vies.png'), fullPage: true })

  // Partita IVA di un ente dell'Indice PA: si propone il tipo PA, poi si sceglie l'ufficio.
  await field('Partita IVA').fill('02438750586')
  await page.getByRole('button', { name: 'Compila dal VIES' }).click()
  await expect(page.getByText('È un ente pubblico')).toBeVisible()
  await page.getByRole('button', { name: 'Imposta come pubblica amministrazione' }).click()
  await page.getByRole('button', { name: "Cerca nell'Indice PA" }).click()
  const dialog = page.getByRole('dialog', { name: "Cerca nell'Indice PA" })
  await dialog.getByRole('textbox', { name: 'Cerca un ufficio PA' }).fill('roma capitale ragioneria')
  const first = dialog.getByRole('list', { name: 'Uffici trovati' }).getByRole('button').first()
  await expect(first).toContainText('ROMA CAPITALE')
  await page.screenshot({ path: test.info().outputPath('indice-pa.png') })
  await first.click()
  await expect(field('Ente')).toHaveValue('ROMA CAPITALE')
  await expect(field('Codice univoco ufficio')).toHaveValue(/^[A-Z0-9]{6}$/)
  await expect(field('Comune')).toHaveValue('Roma')
  await expect(field('Provincia')).toHaveValue('RM')

  await page.getByRole('button', { name: 'Crea anagrafica' }).click()
  await expect(page.getByRole('heading', { name: 'ROMA CAPITALE', level: 1 })).toBeVisible()
})

test('Sistema: stato dei dati pubblici inclusi nell’app', async () => {
  await page.getByRole('link', { name: 'Sistema' }).click()
  await expect(page.getByRole('heading', { name: 'Sistema', level: 1 })).toBeVisible()
  const towns = page.getByRole('row', { name: /Comuni italiani/ })
  await expect(towns).toContainText("copia inclusa nell'app")
  // In italiano le migliaia si separano da 10.000 in su: 7896.
  await expect(towns).toContainText(/78\d\d/)
  await expect(page.getByRole('row', { name: /Enti e uffici pubblici/ })).toContainText(/\d{2}\.\d{3}/)
  // Nei test i download sono disattivati.
  await expect(towns.getByRole('button', { name: 'Aggiorna ora' })).toBeDisabled()
  await page.screenshot({ path: test.info().outputPath('sistema.png') })
})
