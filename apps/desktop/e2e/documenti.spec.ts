// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { rmSync } from 'node:fs'
import { completeCompanyAddress, completeSetup, createContact, launch, quit, tempDataDir } from './app'

const YEAR = new Date().getFullYear()
let dataDir: string
let app: ElectronApplication
let page: Page

test.afterEach(async () => {
  await quit(app)
  rmSync(dataDir, { recursive: true, force: true })
})

async function start(regime?: RegExp) {
  dataDir = tempDataDir()
  ;({ app, page } = await launch(dataDir))
  await completeSetup(page, regime)
  await completeCompanyAddress(page)
}

async function pickCustomer(name: string) {
  await page.getByRole('button', { name: 'Scegli il cliente' }).click()
  await page.getByPlaceholder('Cerca per nome, partita IVA, comune…').fill(name.slice(0, 5))
  await page.getByRole('option', { name: new RegExp(name) }).click()
}

test('fattura: bozza, bollo, emissione, nota di credito, numerazione', async () => {
  await start()
  await createContact(page, {
    name: 'Rossi Impianti srl',
    vatNumber: '12345678903',
    address: 'Via Po 2',
    postalCode: '10100',
    city: 'Torino',
    province: 'TO',
  })

  await page.getByRole('link', { name: 'Fatture', exact: true }).click()
  await expect(page.getByText('Ancora nessun documento')).toBeVisible()
  await page.getByRole('link', { name: 'Nuova fattura' }).first().click()
  await expect(page.getByRole('heading', { name: 'Nuova fattura' })).toBeVisible()

  // Il riepilogo dice subito cosa manca, senza segnare il modulo di rosso.
  await expect(page.getByText('Scegli il cliente.')).toBeVisible()
  await pickCustomer('Rossi Impianti srl')
  await page.getByLabel('Descrizione della riga 1').fill('Consulenza di dicembre')
  await page.getByLabel('Prezzo della riga 1').fill('1.000,00')
  // Forfettario: riga senza IVA (N2.2) e promemoria del bollo.
  await expect(page.getByLabel('Totale della riga 1')).toHaveText('€ 1.000,00')
  await expect(page.getByText('Serve il bollo', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Applica il bollo' }).click()
  await expect(page.getByText('Serve il bollo', { exact: true })).toHaveCount(0)
  await page.screenshot({ path: test.info().outputPath('fattura-form.png'), fullPage: true })
  await page.getByRole('button', { name: 'Salva bozza' }).click()

  await expect(page.getByRole('heading', { name: 'Bozza di fattura' })).toBeVisible()
  await page.getByRole('button', { name: 'Emetti' }).click()
  await expect(page.getByRole('alertdialog')).toContainText(`Riceve il numero 1/${YEAR}`)
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: `Emetti 1/${YEAR}` })
    .click()
  await expect(page.getByRole('heading', { name: `Fattura 1/${YEAR}` })).toBeVisible()
  await expect(page.getByText('Bollo virtuale di € 2,00 assolto.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Modifica' })).toHaveCount(0)
  await page.screenshot({ path: test.info().outputPath('fattura-emessa.png'), fullPage: true })

  await page.getByRole('button', { name: 'Crea nota di credito' }).click()
  await expect(page.getByRole('heading', { name: 'Modifica bozza' })).toBeVisible()
  await expect(page.getByLabel('Descrizione della riga 1')).toHaveValue('Consulenza di dicembre')
  await page.getByRole('button', { name: 'Salva bozza' }).click()
  await expect(page.getByRole('heading', { name: 'Bozza di nota di credito' })).toBeVisible()
  await expect(page.getByRole('link', { name: new RegExp(`Storna fattura 1/${YEAR}`) })).toBeVisible()

  await page.getByRole('link', { name: 'Fatture', exact: true }).click()
  await expect(page.getByRole('row')).toHaveCount(2)
  await expect(page.getByRole('cell', { name: `1/${YEAR}`, exact: true })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('fatture.png') })

  await page.getByRole('link', { name: 'Numerazione' }).click()
  const row = page.getByRole('row', { name: new RegExp(`^Fatture ${YEAR}`) })
  await expect(row).toContainText('1')
  await expect(row.getByRole('textbox')).toHaveValue('2')
})

test('ritenuta tolta per un privato; bozza incompleta non si emette', async () => {
  await start(/Ordinario/)
  await createContact(page, {
    type: 'person',
    firstName: 'Anna',
    lastName: 'Bianchi',
    taxCode: 'MRTMTT91D08F205J',
    address: 'Via Bari 3',
    postalCode: '70100',
    city: 'Bari',
    province: 'BA',
  })
  await page.getByRole('link', { name: 'Fatture', exact: true }).click()
  await page.getByRole('link', { name: 'Nuova fattura' }).first().click()
  // Professionista ordinario: la ritenuta è proposta dai Dati azienda.
  await expect(page.getByRole('switch', { name: "Ritenuta d'acconto" })).toBeChecked()
  await pickCustomer('Anna Bianchi')
  await expect(
    page.getByText(
      "Privato senza partita IVA: non è sostituto d'imposta, niente ritenuta. Tolta in automatico.",
    ),
  ).toBeVisible()
  await expect(page.getByRole('switch', { name: "Ritenuta d'acconto" })).not.toBeChecked()
  await page.getByLabel('Prezzo della riga 1').fill('100')
  await expect(page.getByLabel('Totale della riga 1')).toHaveText('€ 100,00')
  await expect(page.getByText('IVA 22% su € 100,00')).toBeVisible()
  await page.getByRole('button', { name: 'Salva bozza' }).click()

  // Senza descrizione la bozza si salva ma non si emette.
  await expect(page.getByRole('heading', { name: 'Bozza di fattura' })).toBeVisible()
  await expect(page.getByText('Per emettere va sistemato')).toBeVisible()
  await expect(page.getByText('Scrivi la descrizione della riga.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Emetti' })).toBeDisabled()
})
