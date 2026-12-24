// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { expect, test } from '@playwright/test'
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { chooseActivity, completeSetup, launch, quit, tempDataDir } from './app'

test.describe('avvio', () => {
  let dataDir: string
  test.beforeEach(() => {
    dataDir = tempDataDir()
  })
  test.afterEach(() => rmSync(dataDir, { recursive: true, force: true }))

  test('primo avvio: procedura guidata, poi Cose da fare con i dati da completare', async () => {
    const { app, page } = await launch(dataDir)
    await expect(page.getByRole('heading', { name: 'La tua attività' })).toBeVisible()
    await page.screenshot({ path: test.info().outputPath('benvenuto.png') })
    await completeSetup(page)
    await expect(
      page.getByText("Completa i dati dell'azienda per emettere fatture elettroniche"),
    ).toBeVisible()
    await expect(page.getByText('Mancano: indirizzo, CAP, comune, provincia.')).toBeVisible()
    // L'unica cosa da fare al primo avvio è impostare il backup automatico.
    await expect(page.getByText('Imposta il backup automatico')).toBeVisible()
    await expect(page.getByRole('link', { name: 'Apri Backup' })).toBeVisible()
    await page.screenshot({ path: test.info().outputPath('cose-da-fare-vuota.png') })

    const db = join(dataDir, 'fatture-in-casa.db')
    expect(existsSync(db)).toBe(true)
    expect(readFileSync(db).includes('CREATE TABLE')).toBe(false)
    await quit(app)
  })

  test('primo avvio: il tipo di attività va scelto, con gli esempi; una partita IVA sbagliata blocca il passo', async () => {
    const { app, page } = await launch(dataDir)
    // Nessuna attività preselezionata: senza scelta non si va avanti.
    await page.getByRole('button', { name: 'Avanti' }).click()
    await expect(page.getByText('Scegli il tipo di attività: decide quali funzioni vedi.')).toBeVisible()
    await expect(page.getByText(/Idraulico, elettricista, muratore/)).toBeVisible()
    await chooseActivity(page, 'Impresa, artigiano o commerciante')
    await expect(page.getByText(/Niente ritenuta d’acconto né cassa previdenziale/)).toBeVisible()
    await page.getByText('Non sai quale scegliere?').click()
    await expect(page.getByText(/decide l'iscrizione alla Camera di Commercio/)).toBeVisible()
    await page.screenshot({ path: test.info().outputPath('attivita.png') })
    await chooseActivity(page, 'Libero professionista')
    await page.getByRole('button', { name: 'Avanti' }).click()
    await page.getByLabel('Nome', { exact: true }).fill('Mario')
    await page.getByLabel('Cognome').fill('Rossi')
    await page.getByLabel('Partita IVA').fill('01234567890')
    await page.getByRole('button', { name: 'Avanti' }).click()
    await expect(page.getByText('Partita IVA non valida: controlla le 11 cifre.')).toBeVisible()
    await expect(page.getByText('Per una ditta individuale serve il codice fiscale personale.')).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Dati fiscali' })).toBeVisible()
    await quit(app)
  })

  test('secondo avvio: riapre lo stesso database e salta la procedura', async () => {
    const first = await launch(dataDir)
    await completeSetup(first.page)
    await quit(first.app)

    const second = await launch(dataDir)
    await expect(second.page.getByRole('heading', { name: 'Cose da fare', level: 1 })).toBeVisible()
    await quit(second.app)
  })
})
