// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { expect, test } from '@playwright/test'
import { rmSync } from 'node:fs'
import { chooseActivity, completeSetup, launch, quit, tempDataDir } from './app'

test.describe('licenza e avvertenze', () => {
  let dataDir: string
  test.beforeEach(() => {
    dataDir = tempDataDir()
  })
  test.afterEach(() => rmSync(dataDir, { recursive: true, force: true }))

  test('primo avvio: senza la conferma delle avvertenze non si entra nell’app', async () => {
    const { app, page } = await launch(dataDir)
    await chooseActivity(page, 'Libero professionista')
    await page.getByRole('combobox', { name: 'Regime fiscale' }).click()
    await page.getByRole('option', { name: /Regime forfettario/ }).click()
    await page.getByRole('button', { name: 'Avanti' }).click()
    await page.getByLabel('Nome', { exact: true }).fill('Mario')
    await page.getByLabel('Cognome').fill('Rossi')
    await page.getByLabel('Partita IVA').fill('01234567897')
    await page.getByLabel('Codice fiscale').fill('rssmra85t10a562s')
    await page.getByRole('button', { name: 'Avanti' }).click()

    await expect(page.getByText('Prima di iniziare')).toBeVisible()
    await expect(page.getByText(/non sostituisce il commercialista/)).toBeVisible()
    await page.getByRole('button', { name: 'Completa dopo' }).click()
    await expect(
      page.getByText('Spunta la casella per confermare di aver letto le avvertenze.'),
    ).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Sede e contatti' })).toBeVisible()
    await page.screenshot({ path: test.info().outputPath('avvertenze.png'), fullPage: true })

    await page.getByRole('checkbox', { name: 'Ho letto le avvertenze' }).check()
    await expect(page.getByText('Spunta la casella per confermare di aver letto le avvertenze.')).toBeHidden()
    await page.getByRole('button', { name: 'Completa dopo' }).click()
    await expect(page.getByRole('heading', { name: 'Cose da fare', level: 1 })).toBeVisible()
    await quit(app)
  })

  test('Sistema › Licenza: copyright, GPL, avvisi di terze parti e codice sorgente', async () => {
    const { app, page } = await launch(dataDir)
    await completeSetup(page)
    await page.getByRole('link', { name: 'Sistema', exact: true }).click()

    await expect(page.getByRole('heading', { name: 'Licenza' })).toBeVisible()
    await expect(page.getByText(/© 2026 Alfredo Cardigliano/)).toBeVisible()
    await expect(page.getByText(/Fatture in Casa è software libero/)).toBeVisible()
    await expect(page.getByRole('link', { name: 'Codice sorgente' })).toHaveAttribute(
      'href',
      'https://github.com/cardigliano/fatture-in-casa',
    )

    await page.getByRole('button', { name: 'Leggi la licenza' }).click()
    const license = page.getByRole('dialog', { name: 'GNU General Public License versione 3' })
    await expect(license.getByText(/Version 3, 29 June 2007/)).toBeVisible()
    await page.keyboard.press('Escape')

    await page.getByRole('button', { name: 'Componenti di terze parti' }).click()
    const notices = page.getByRole('dialog', { name: 'Componenti di terze parti' })
    await expect(notices.getByText(/Avvisi sui componenti di terze parti/)).toBeVisible()
    await expect(notices.getByText(/better-sqlite3-multiple-ciphers/).first()).toBeAttached()
    await page.screenshot({ path: test.info().outputPath('terze-parti.png') })
    await quit(app)
  })
})
