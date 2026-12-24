// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { rmSync } from 'node:fs'
import { completeSetup, launch, quit, tempDataDir } from './app'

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

test('prodotti/servizi: creazione, scelta nella fattura insieme alle righe a mano, modifica, eliminazione', async () => {
  const nav = page.getByRole('navigation', { name: 'Navigazione principale' })
  await nav.getByRole('link', { name: 'Prodotti/Servizi' }).click()
  await expect(page.getByText('Ancora nessun prodotto o servizio')).toBeVisible()
  await page.getByRole('link', { name: 'Nuovo prodotto o servizio' }).first().click()

  // Nome e prezzo sono obbligatori.
  await page.getByRole('button', { name: 'Aggiungi', exact: true }).click()
  await expect(page.getByText('Indica il nome.')).toBeVisible()
  await expect(page.getByText('Indica il prezzo.')).toBeVisible()
  await page.getByLabel('Nome', { exact: true }).fill('Consulenza')
  await page.getByLabel('Descrizione', { exact: true }).fill('Tariffa oraria')
  await page.getByLabel('Prezzo', { exact: true }).fill('1.080,50')
  await page.screenshot({ path: test.info().outputPath('prodotto.png') })
  await page.getByRole('button', { name: 'Aggiungi', exact: true }).click()
  await expect(page.getByRole('row', { name: /Consulenza/ })).toContainText('€ 1.080,50')
  await page.screenshot({ path: test.info().outputPath('prodotti.png') })

  // La prima scelta riempie la riga vuota, la seconda ne aggiunge una; resta l'inserimento a mano.
  await nav.getByRole('link', { name: 'Fatture', exact: true }).click()
  await page.getByRole('link', { name: 'Nuova fattura' }).first().click()
  const pick = async () => {
    await page.getByRole('button', { name: 'Aggiungi da Prodotti/Servizi' }).click()
    await page.getByPlaceholder('Cerca per nome o descrizione…').fill('orar')
    await page.getByRole('option', { name: /Consulenza/ }).click()
  }
  await pick()
  await expect(page.getByLabel('Descrizione della riga 1')).toHaveValue('Consulenza - Tariffa oraria')
  await expect(page.getByLabel('Prezzo della riga 1')).toHaveValue('1080,5')
  await expect(page.getByLabel('Totale della riga 1')).toHaveText('€ 1.080,50')
  await expect(page.getByLabel('Descrizione della riga 2')).toHaveCount(0)
  await page.getByLabel('Quantità della riga 1').fill('2')
  await pick()
  await expect(page.getByLabel('Descrizione della riga 2')).toHaveValue('Consulenza - Tariffa oraria')
  await expect(page.getByLabel('Quantità della riga 1')).toHaveValue('2')
  await page.getByRole('button', { name: 'Aggiungi riga' }).click()
  await page.getByLabel('Descrizione della riga 3').fill('Trasferta')
  await page.getByLabel('Prezzo della riga 3').fill('30')
  await page.getByRole('button', { name: 'Aggiungi da Prodotti/Servizi' }).click()
  await expect(page.getByRole('option', { name: /Consulenza/ })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('fattura-prodotti.png') })
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Salva bozza' }).click()
  await expect(page.getByRole('heading', { name: 'Bozza di fattura' })).toBeVisible()

  // Modificare ed eliminare il prodotto non tocca la bozza.
  await nav.getByRole('link', { name: 'Prodotti/Servizi' }).click()
  await page.getByRole('link', { name: 'Consulenza' }).click()
  await page.getByLabel('Prezzo', { exact: true }).fill('90')
  await page.getByRole('button', { name: 'Salva', exact: true }).click()
  await expect(page.getByText('Tutto salvato')).toBeVisible()
  await page.getByRole('button', { name: 'Elimina' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Elimina' }).click()
  await expect(page.getByText('Ancora nessun prodotto o servizio')).toBeVisible()
  await nav.getByRole('link', { name: 'Fatture', exact: true }).click()
  await page.getByRole('row').nth(1).click()
  await expect(page.getByText('Consulenza - Tariffa oraria')).toHaveCount(2)
})

test('acquisti senza prodotti; in valuta estera il prezzo resta da scrivere', async () => {
  await page.evaluate(() =>
    window.fic.call('products.create', { name: 'Licenza', description: '', unitPrice: '50' }),
  )
  await page.getByRole('link', { name: 'Acquisti', exact: true }).click()
  await page
    .getByRole('link', { name: /acquisto/i })
    .first()
    .click()
  await expect(page.getByRole('button', { name: 'Aggiungi riga' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Aggiungi da Prodotti/Servizi' })).toHaveCount(0)

  await page.getByRole('link', { name: 'Fatture', exact: true }).click()
  await page.getByRole('link', { name: 'Nuova fattura' }).first().click()
  await page.getByRole('combobox', { name: 'Valuta' }).click()
  await page.getByRole('option', { name: 'USD' }).click()
  await page.getByRole('button', { name: 'Aggiungi da Prodotti/Servizi' }).click()
  await expect(page.getByText('I prezzi salvati sono in euro')).toBeVisible()
  await page.getByRole('option', { name: /Licenza/ }).click()
  await expect(page.getByLabel('Descrizione della riga 1')).toHaveValue('Licenza')
  await expect(page.getByLabel('Prezzo della riga 1')).toHaveValue('')
})
