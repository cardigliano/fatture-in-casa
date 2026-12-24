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

test('fattura sanitaria: emissione cartacea, Sistema TS, variazione, rimborso', async () => {
  dataDir = tempDataDir()
  ;({ app, page } = await launch(dataDir))
  await completeSetup(page, /Regime forfettario/, 'Professione sanitaria')
  await completeCompanyAddress(page)

  // Credenziali del Sistema TS in Dati azienda (Sistema TS finto: FIC_FAKE_SERVICES).
  await page.getByRole('link', { name: 'Dati azienda' }).click()
  const tsSection = page.locator('section', {
    has: page.getByRole('heading', { name: 'Sistema Tessera Sanitaria' }),
  })
  await tsSection.getByLabel('Nome utente').fill('rssmra85t10a562s')
  await tsSection.getByLabel('Password', { exact: true }).fill('Prova123')
  await tsSection.getByLabel('Pincode').fill('1234567890')
  await tsSection.getByRole('button', { name: 'Salva le credenziali' }).click()
  await expect(page.getByText('Credenziali inserite')).toBeVisible()

  await createContact(page, {
    type: 'person',
    firstName: 'Giulia',
    lastName: 'Bianchi',
    taxCode: 'BNCGLI80A41H501C',
    address: 'Via Po 2',
    postalCode: '10100',
    city: 'Torino',
    province: 'TO',
  })

  await page.getByRole('link', { name: 'Fatture', exact: true }).click()
  await page.getByRole('link', { name: 'Nuova fattura' }).first().click()
  // Per una professione sanitaria la nuova fattura parte come fattura sanitaria, in euro.
  await expect(page.getByRole('heading', { name: 'Spesa sanitaria' })).toBeVisible()
  await expect(page.getByRole('switch', { name: 'Fattura sanitaria' })).toBeChecked()
  await expect(page.getByRole('heading', { name: 'Valuta' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Scegli il cliente' }).click()
  await page.getByPlaceholder('Cerca per nome, partita IVA, comune…').fill('Bianc')
  await page.getByRole('option', { name: /Bianchi Giulia|Giulia Bianchi/ }).click()
  await page.getByLabel('Descrizione della riga 1').fill('Seduta di psicoterapia')
  await page.getByLabel('Prezzo della riga 1').fill('80')
  await page.getByRole('button', { name: 'Applica il bollo' }).click()
  await page.screenshot({ path: test.info().outputPath('fattura-sanitaria-form.png'), fullPage: true })
  await page.getByRole('button', { name: 'Salva bozza' }).click()

  await page.getByRole('button', { name: 'Emetti' }).click()
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: `Emetti 1/${YEAR}` })
    .click()
  await expect(page.getByRole('heading', { name: `Fattura 1/${YEAR}` })).toBeVisible()
  await expect(page.getByText("Marca da bollo di € 2,00, assolta sull'originale.")).toBeVisible()
  // Cartacea: niente SdI, niente XML.
  await expect(page.getByRole('heading', { name: 'SdI', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Salva XML' })).toHaveCount(0)

  const card = page.getByRole('region', { name: 'Sistema TS' })
  await expect(card).toContainText('Da trasmettere')
  await card.getByRole('button', { name: 'Trasmetti al Sistema TS' }).click()
  await expect(card).toContainText('Trasmessa')
  await expect(card).toContainText('protocollo')

  // Modifica dati TS dopo l'invio: la scheda chiede la variazione.
  await card.getByRole('button', { name: 'Modifica dati TS' }).click()
  const dialog = page.getByRole('dialog', { name: 'Modifica dati TS' })
  await dialog.getByText('Contanti', { exact: true }).click()
  await dialog.getByRole('button', { name: 'Salva' }).click()
  await expect(card).toContainText('I dati TS sono cambiati')
  await page.screenshot({ path: test.info().outputPath('fattura-sanitaria-ts.png'), fullPage: true })
  await card.getByRole('button', { name: 'Invia la variazione' }).click()
  await expect(card).not.toContainText('I dati TS sono cambiati')
  await expect(card).toContainText('Variazione · protocollo')

  // Nota di credito: rimborso della fattura trasmessa.
  await page.getByRole('button', { name: 'Crea nota di credito' }).click()
  await expect(page.getByRole('switch', { name: 'Fattura sanitaria' })).toBeChecked()
  await page.getByRole('button', { name: 'Salva bozza' }).click()
  await page.getByRole('button', { name: 'Emetti' }).click()
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: /Emetti/ })
    .click()
  await expect(page.getByRole('heading', { name: `Nota di credito 1/${YEAR}` })).toBeVisible()
  const cnCard = page.getByRole('region', { name: 'Sistema TS' })
  await cnCard.getByRole('button', { name: 'Trasmetti il rimborso' }).click()
  await expect(cnCard).toContainText('Rimborso · protocollo')

  await page.getByRole('link', { name: 'Fatture', exact: true }).click()
  await expect(page.getByRole('row', { name: new RegExp(`1/${YEAR}`) })).toContainText('Trasmessa al TS')

  // Sistema: ambiente e certificato SanitelCF.
  await page.getByRole('link', { name: 'Sistema' }).click()
  await expect(page.getByRole('heading', { name: 'Certificato SanitelCF' })).toBeVisible()
  await expect(page.getByText('CA Agenzia delle Entrate')).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('sistema-ts.png'), fullPage: true })
})
