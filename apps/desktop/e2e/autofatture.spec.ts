// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { rmSync } from 'node:fs'
import { completeCompanyAddress, completeSetup, createContact, launch, quit, tempDataDir } from './app'

const YEAR = new Date().getFullYear()
let dataDir: string
let app: ElectronApplication
let page: Page

test.beforeEach(async () => {
  dataDir = tempDataDir()
  ;({ app, page } = await launch(dataDir))
  // Procedura iniziale come forfettario: c'è anche il riquadro F24.
  await completeSetup(page)
  await completeCompanyAddress(page)
})
test.afterEach(async () => {
  await quit(app)
  rmSync(dataDir, { recursive: true, force: true })
})

test('acquisto dall’estero registrato a mano, autofattura TD17, F24 del forfettario', async () => {
  await createContact(page, {
    isCustomer: false,
    isSupplier: true,
    name: 'Acme Inc.',
    country: 'US',
    address: '500 Market Street',
    city: 'San Francisco',
  })
  await page.getByRole('link', { name: 'Acquisti' }).click()
  await page.getByRole('link', { name: 'Nuovo acquisto' }).first().click()
  await expect(page.getByRole('heading', { name: 'Nuovo acquisto' })).toBeVisible()
  await page.getByRole('button', { name: 'Scegli il fornitore' }).click()
  await page.getByPlaceholder('Cerca per nome, partita IVA, comune…').fill('Acme')
  await page.getByRole('option', { name: /Acme Inc\./ }).click()
  await page.getByLabel('Numero della fattura del fornitore').fill('INV-17')
  await page.getByLabel('Descrizione della riga 1').fill('Abbonamento software')
  await page.getByLabel('Prezzo della riga 1').fill('100')
  await page.getByRole('combobox', { name: 'IVA della riga 1' }).click()
  await page.getByRole('option', { name: /^0%/ }).click()
  await page.getByRole('button', { name: "Registra l'acquisto" }).click()

  await expect(page.getByRole('heading', { name: 'Fattura di acquisto INV-17' })).toBeVisible()
  const card = page.getByRole('region', { name: 'Autofattura' })
  await expect(card).toContainText('Entro il')
  await expect(card.getByRole('button', { name: 'Crea autofattura TD19' })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('acquisto.png'), fullPage: true })

  await page.getByRole('navigation').getByRole('link', { name: 'Autofatture' }).click()
  await expect(page.getByRole('row', { name: /Acme Inc\./ })).toContainText('TD17 / TD19')
  await expect(page.getByText('IVA da versare con F24')).toBeVisible()
  await page.getByRole('button', { name: 'Crea TD17' }).click()

  await expect(page.getByText('Regime forfettario')).toBeVisible()
  await expect(page.getByLabel('Prezzo della riga 1')).toHaveValue('100')
  await page.getByRole('button', { name: 'Salva bozza' }).click()
  await expect(page.getByRole('heading', { name: 'Bozza di autofattura' })).toBeVisible()
  await page.getByRole('button', { name: 'Emetti' }).click()
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: `Emetti AF 1/${YEAR}` })
    .click()
  await expect(page.getByRole('heading', { name: `Autofattura AF 1/${YEAR}` })).toBeVisible()
  await expect(page.getByRole('region', { name: 'SdI' })).toBeVisible()
  await expect(page.getByRole('link', { name: /Integra fattura di acquisto INV-17/ })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('autofattura.png'), fullPage: true })

  await page.getByRole('navigation').getByRole('link', { name: 'Autofatture' }).click()
  await expect(page.getByText('Nessun acquisto da integrare.')).toBeVisible()
  await expect(
    page.getByRole('row', {
      name: new RegExp(`^${new Date().toLocaleString('it-IT', { month: 'long' })}`, 'i'),
    }),
  ).toContainText('€ 22,00')
  await page.screenshot({ path: test.info().outputPath('autofatture.png'), fullPage: true })
})
