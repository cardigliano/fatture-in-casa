// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { rmSync } from 'node:fs'
import { completeCompanyAddress, completeSetup, createContact, launch, quit, tempDataDir } from './app'

// PEC e SdI finti (FIC_FAKE_SERVICES=1): ogni invio riceve una ricevuta di consegna, o di scarto se il cliente
// si chiama "… scarto …".
const YEAR = new Date().getFullYear()
let dataDir: string
let app: ElectronApplication
let page: Page

test.beforeEach(async () => {
  dataDir = tempDataDir()
  ;({ app, page } = await launch(dataDir))
  await completeSetup(page)
  await completeCompanyAddress(page)
})
test.afterEach(async () => {
  await quit(app)
  rmSync(dataDir, { recursive: true, force: true })
})

const customer = (name: string, vatNumber: string) =>
  createContact(page, {
    name,
    vatNumber,
    address: 'Via Po 2',
    postalCode: '10100',
    city: 'Torino',
    province: 'TO',
  })

/** Fattura emessa nel core, poi aperta nel dettaglio. */
async function openIssued(contactId: number): Promise<number> {
  const id = await page.evaluate(
    async ({ contactId, date }) => {
      const r = (await window.fic.call('documents.create', {
        kind: 'invoice',
        documentType: 'TD01',
        contactId,
        date,
        dueDate: null,
        reason: '',
        notes: '',
        currency: 'EUR',
        exchangeRate: null,
        exchangeRateDate: null,
        exchangeRateSource: null,
        welfareFund: null,
        withholding: null,
        stampDuty: false,
        relatedDocumentId: null,
        lines: [
          {
            description: 'Consulenza',
            quantity: '1',
            unit: '',
            unitPrice: '50',
            vatRate: '0',
            vatNature: 'N2.2',
            subjectToWithholding: true,
            subjectToWelfareFund: true,
          },
        ],
      })) as { result: { id: number } }
      await window.fic.call('documents.issue', { id: r.result.id })
      return r.result.id
    },
    { contactId, date: new Date().toISOString().slice(0, 10) },
  )
  await page.evaluate((docId) => (location.hash = `#/documenti/fatture/${docId}`), id)
  return id
}

const card = () => page.getByRole('region', { name: 'SdI' })
async function pollAndReload() {
  await page.evaluate(() => window.fic.call('sdi.poll', undefined))
  await page.reload()
}

test('PEC: verifica, invio, consegna; scarto, correzione e nuovo invio', async () => {
  await page.getByRole('link', { name: 'Dati azienda' }).click()
  await page.getByLabel('Indirizzo PEC').fill('mario.rossi@pec.it')
  await page.getByLabel('Password', { exact: true }).fill('segreta')
  await page.getByRole('button', { name: 'Salva e verifica' }).click()
  await expect(page.getByText(/^PEC verificata il/)).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('pec.png'), fullPage: true })

  await openIssued(await customer('Rossi Impianti srl', '12345678903'))
  await expect(card()).toContainText('Da inviare')
  await card().getByRole('button', { name: 'Invia allo SdI' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Invia' }).click()
  // Prima che lo SdI possa rispondere, l'invio deve essere partito.
  await expect(page.getByText('Inviata allo SdI: l’esito arriva sulla PEC.').last()).toBeVisible()
  await expect(card()).toContainText('Inviata')
  await pollAndReload()
  await expect(card()).toContainText('Consegnata')

  await openIssued(await customer('Cliente scarto srl', '09876543217'))
  await card().getByRole('button', { name: 'Invia allo SdI' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Invia' }).click()
  // Prima che lo SdI possa rispondere, l'invio deve essere partito.
  await expect(page.getByText('Inviata allo SdI: l’esito arriva sulla PEC.').last()).toBeVisible()
  await pollAndReload()
  await expect(card()).toContainText('Scartata')
  await expect(card()).toContainText('00305 – 1.4.1.1.2 IdCodice non valido')
  await page.screenshot({ path: test.info().outputPath('scartata.png'), fullPage: true })

  await card().getByRole('link', { name: 'Correggi la fattura' }).click()
  await expect(page.getByRole('heading', { name: `Correggi fattura 2/${YEAR}` })).toBeVisible()
  await expect(page.getByLabel('Data', { exact: true })).toBeDisabled()
  await page.getByRole('button', { name: /^Cliente:/ }).click()
  await page.getByPlaceholder('Cerca per nome, partita IVA, comune…').fill('Rossi')
  await page.getByRole('option', { name: /Rossi Impianti srl/ }).click()
  await page.getByRole('button', { name: 'Salva la correzione' }).click()
  await expect(page.getByRole('heading', { name: `Fattura 2/${YEAR}` })).toBeVisible()
  await card().getByRole('button', { name: 'Invia di nuovo' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Invia' }).click()
  // Prima che lo SdI possa rispondere, l'invio deve essere partito.
  await expect(page.getByText('Inviata allo SdI: l’esito arriva sulla PEC.').last()).toBeVisible()
  await pollAndReload()
  await expect(card()).toContainText('Consegnata')
  await expect(card()).toContainText('Storico (2 invii)')

  await page.getByRole('link', { name: 'Cose da fare' }).click()
  await expect(page.getByText(/Fattura .* · consegnata/).first()).toBeVisible()
})

test('portale: prepara, salva, registra l’esito a mano; filtro "da caricare"', async () => {
  await page.getByRole('link', { name: 'Dati azienda' }).click()
  await page.getByRole('button', { name: 'A mano sul portale' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Cambia canale' }).click()
  await expect(page.getByText('Canale di invio cambiato', { exact: false })).toBeVisible()

  await openIssued(await customer('Rossi Impianti srl', '12345678903'))
  await page.getByRole('link', { name: 'Cose da fare' }).click()
  await expect(page.getByText(/non ancora inviata allo SdI/)).toBeVisible()
  await page.getByRole('link', { name: 'Invia' }).first().click()
  await card().getByRole('button', { name: 'Prepara per il portale' }).click()
  await expect(card()).toContainText('Da caricare')
  await expect(card().getByRole('button', { name: /IT01234567897_A0000\.xml/ })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('portale.png'), fullPage: true })

  await page.getByRole('navigation').getByRole('link', { name: 'Fatture', exact: true }).click()
  await page.getByRole('combobox', { name: 'Stato SdI' }).click()
  await page.getByRole('option', { name: 'Da caricare sul portale' }).click()
  await expect(page.getByRole('row')).toHaveCount(2)
  await page.getByRole('link', { name: `1/${YEAR}` }).click()

  await card().getByRole('button', { name: 'Inserisci a mano' }).click()
  const dialog = page.getByRole('dialog', { name: 'Esito dello SdI' })
  await dialog.getByRole('combobox', { name: 'Esito' }).click()
  await page.getByRole('option', { name: 'Consegnata', exact: true }).click()
  await dialog.getByLabel('Identificativo SdI').fill('123456')
  await dialog.getByRole('button', { name: 'Registra' }).click()
  await expect(card()).toContainText('Consegnata')
  await expect(card().getByRole('button', { name: "Correggi l'esito" })).toBeVisible()
})
