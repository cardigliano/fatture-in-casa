// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { completeCompanyAddress, completeSetup, createContact, launch, quit, tempDataDir } from './app'

const YEAR = new Date().getFullYear()
let dataDir: string
let app: ElectronApplication
let page: Page

test.afterEach(async () => {
  await quit(app)
  rmSync(dataDir, { recursive: true, force: true })
})

/** Il dialogo "Salva" di sistema non si può pilotare: lo si sostituisce con un percorso fisso. */
async function stubSaveDialog(path: string) {
  await app.evaluate(({ dialog }, target) => {
    dialog.showSaveDialog = (async () => ({
      canceled: false,
      filePath: target,
    })) as typeof dialog.showSaveDialog
  }, path)
}

/** Crea una bozza di fattura nel core e apre il dettaglio. */
async function openDraft(description: string): Promise<number> {
  const contactId = await createContact(page, {
    name: 'Rossi Impianti srl',
    vatNumber: '12345678903',
    address: 'Via Po 2',
    postalCode: '10100',
    city: 'Torino',
    province: 'TO',
    recipientCode: 'M5UXCR1',
  })
  const id = await page.evaluate(
    async ({ contactId, description, date }) => {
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
        stampDuty: true,
        relatedDocumentId: null,
        lines: [
          {
            description,
            quantity: '2',
            unit: 'ore',
            unitPrice: '60',
            vatRate: '0',
            vatNature: 'N2.2',
            subjectToWithholding: true,
            subjectToWelfareFund: true,
          },
        ],
      })) as { result: { id: number } }
      return r.result.id
    },
    { contactId, description, date: new Date().toISOString().slice(0, 10) },
  )
  await page.evaluate((docId) => (location.hash = `#/documenti/fatture/${docId}`), id)
  await expect(page.getByRole('heading', { name: 'Bozza di fattura' })).toBeVisible()
  return id
}

test('anteprima XML, emissione, salvataggio di XML e PDF', async () => {
  dataDir = tempDataDir()
  ;({ app, page } = await launch(dataDir))
  await completeSetup(page)
  await completeCompanyAddress(page)
  await openDraft('Consulenza grafica')

  await page.getByRole('button', { name: 'Anteprima XML' }).click()
  const dialog = page.getByRole('dialog', { name: 'Anteprima XML' })
  await expect(dialog.getByText("L'XML rispetta lo schema")).toBeVisible()
  await expect(dialog.getByLabel(/Contenuto di IT01234567897_/)).toContainText(`<Numero>1/${YEAR}</Numero>`)
  await expect(dialog.getByLabel(/Contenuto di/)).toContainText('<RegimeFiscale>RF19</RegimeFiscale>')
  await page.screenshot({ path: test.info().outputPath('anteprima-xml.png') })
  await page.keyboard.press('Escape')

  await page.getByRole('button', { name: 'Emetti' }).click()
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: `Emetti 1/${YEAR}` })
    .click()
  await expect(page.getByRole('heading', { name: `Fattura 1/${YEAR}` })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Salva XML' }).first()).toBeVisible()

  const xmlPath = join(dataDir, 'fattura.xml')
  await stubSaveDialog(xmlPath)
  await page.getByRole('main').getByRole('button', { name: 'Salva XML' }).click()
  await expect(page.getByText('Salvato «fattura.xml».')).toBeVisible()
  const xml = readFileSync(xmlPath, 'utf8')
  expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true)
  expect(xml).toContain(`<Numero>1/${YEAR}</Numero>`)
  expect(xml).toContain('<Natura>N2.2</Natura>')
  expect(xml).toContain('<BolloVirtuale>SI</BolloVirtuale>')

  const pdfPath = join(dataDir, 'fattura.pdf')
  await stubSaveDialog(pdfPath)
  await page.getByRole('main').getByRole('button', { name: 'Salva PDF' }).click()
  await expect(page.getByText('Salvato «fattura.pdf».')).toBeVisible()
  const pdf = readFileSync(pdfPath)
  expect(pdf.subarray(0, 5).toString()).toBe('%PDF-')
  expect(statSync(pdfPath).size).toBeGreaterThan(10_000)
  expect(pdf.toString('latin1')).toMatch(/\/Count 1\b/)
  writeFileSync(test.info().outputPath('fattura.pdf'), pdf)

  // Lo strumento Anteprima XML controlla anche un file già salvato.
  await page.getByRole('link', { name: 'Anteprima XML' }).click()
  await expect(page.getByText('Scegli o trascina qui un file XML')).toBeVisible()
  await page.locator('input[type=file]').setInputFiles(xmlPath)
  await expect(page.getByText('Il file rispetta lo schema FatturaPA')).toBeVisible()
  await expect(page.getByText('fattura.xml · formato FPR12')).toBeVisible()
  writeFileSync(
    join(dataDir, 'rotto.xml'),
    xml.replace('<Numero>', '<Numero>XX').replace(/<CAP>20100<\/CAP>/, '<CAP>2010</CAP>'),
  )
  await page.locator('input[type=file]').setInputFiles(join(dataDir, 'rotto.xml'))
  await expect(page.getByText('Un problema')).toBeVisible()
  await expect(page.getByText(/Riga \d+ del file › CAP: il valore «2010» non è valido\./)).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('strumento-xml.png') })
})

test("un carattere che l'XML non ammette blocca l'emissione e dice dove", async () => {
  dataDir = tempDataDir()
  ;({ app, page } = await launch(dataDir))
  await completeSetup(page)
  await completeCompanyAddress(page)
  await openDraft('Ricerca sul mercato 日本')

  await expect(page.getByText('Per emettere va sistemato')).toBeVisible()
  await expect(page.getByText(/Descrizione della riga 1: «日» «本» non sono ammessi/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Emetti' })).toBeDisabled()
})
