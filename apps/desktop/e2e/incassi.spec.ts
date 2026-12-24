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
  await completeSetup(page)
  await completeCompanyAddress(page)
})
test.afterEach(async () => {
  await quit(app)
  rmSync(dataDir, { recursive: true, force: true })
})

/** Fattura emessa nel core con data e scadenza nel passato (da oggi meno days). */
async function issuedInvoice(contactId: number, price: string, daysAgo: number): Promise<number> {
  return page.evaluate(
    async ({ contactId, price, daysAgo }) => {
      const d = new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10)
      const r = (await window.fic.call('documents.create', {
        kind: 'invoice',
        documentType: 'TD01',
        contactId,
        date: d,
        dueDate: d,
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
            unitPrice: price,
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
    { contactId, price, daysAgo },
  )
}

test('incassi parziali, scadute, filtro, Cose da fare e statistiche', async () => {
  const rossi = await createContact(page, {
    name: 'Rossi Impianti srl',
    vatNumber: '12345678903',
    address: 'Via Po 2',
    postalCode: '10100',
    city: 'Torino',
    province: 'TO',
  })
  // Due fatture nello stesso anno, una scaduta da poco e una da più tempo.
  const days = Math.min(40, new Date().getDate() + 30)
  const old = await issuedInvoice(rossi, '1000', days)
  await issuedInvoice(rossi, '300', 1)

  await page.evaluate((id) => (location.hash = `#/documenti/fatture/${id}`), old)
  const card = page.getByRole('region', { name: 'Incassi' })
  await expect(card).toContainText('Scaduta')
  await card.getByRole('button', { name: 'Registra incasso' }).click()
  const dialog = page.getByRole('dialog', { name: 'Registra incasso' })
  await expect(dialog.getByLabel('Importo (EUR)')).toHaveValue('1000,00')
  await dialog.getByLabel('Importo (EUR)').fill('400')
  await dialog.getByRole('button', { name: 'Registra' }).click()
  await expect(card).toContainText('€ 600,00')
  await expect(card).toContainText('Scaduta')
  await page.screenshot({ path: test.info().outputPath('incassi.png'), fullPage: true })

  await page.getByRole('navigation').getByRole('link', { name: 'Fatture', exact: true }).click()
  await page.getByRole('combobox', { name: 'Incassi' }).click()
  await page.getByRole('option', { name: 'Scadute' }).click()
  await expect(page.getByRole('row')).toHaveCount(3)
  await expect(page.getByRole('row', { name: new RegExp(`1/${YEAR}`) })).toContainText('residuo € 600,00')

  await page.getByRole('link', { name: 'Cose da fare' }).click()
  await expect(page.getByText(/Scaduta il .*: da incassare/).first()).toBeVisible()

  await page.getByRole('link', { name: 'Statistiche' }).click()
  await expect(page.getByRole('heading', { name: 'Statistiche', level: 1 })).toBeVisible()
  await expect(page.getByText('Incassato', { exact: true }).first()).toBeVisible()
  await expect(page.getByRole('img', { name: 'Entrate e uscite per mese' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Entrate per anno' })).toBeVisible()
  await expect(page.getByRole('img', { name: 'Entrate per anno' })).toBeVisible()
  await page.getByRole('heading', { name: 'Entrate per anno' }).scrollIntoViewIfNeeded()
  await page.screenshot({ path: test.info().outputPath('entrate-per-anno.png') })
  await expect(
    page.getByText(`Fatture meno note di credito, per data del documento, nel ${YEAR}.`),
  ).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('statistiche.png'), fullPage: true })
  const chart = page.getByRole('region', { name: 'Fatturato e incassato' })
  await chart
    .getByRole('radio', { name: 'Tabella' })
    .or(chart.getByRole('button', { name: 'Tabella' }))
    .click()
  await expect(chart.getByRole('table')).toContainText('€ 400,00')
})

test('azioni di gruppo: selezione e "Registra incasso" su più fatture, con l’IBAN della fattura', async () => {
  // L'IBAN nei dati azienda finisce nelle fatture emesse da qui in poi.
  await page.evaluate(async () => {
    const r = (await window.fic.call('company.get', undefined)) as { result: Record<string, unknown> }
    const { updatedAt: _u, ...company } = r.result
    await window.fic.call('company.save', { ...company, iban: 'IT60X0542811101000000123456' })
  })
  const contactId = await createContact(page, {
    name: 'Rossi Impianti srl',
    vatNumber: '12345678903',
    address: 'Via Po 2',
    postalCode: '10100',
    city: 'Torino',
    province: 'TO',
  })
  // Date nell'anno in corso, anche a inizio gennaio: la numerazione resta 1, 2, 3 dello stesso anno.
  const back = Math.min(3, new Date().getDate() - 1)
  await issuedInvoice(contactId, '100', back)
  await issuedInvoice(contactId, '200', back)
  await issuedInvoice(contactId, '300', back)

  await page.getByRole('link', { name: 'Fatture', exact: true }).click()
  await page.getByRole('checkbox', { name: `Seleziona la fattura 1/${YEAR}` }).click()
  await page.getByRole('checkbox', { name: `Seleziona la fattura 2/${YEAR}` }).click()
  await expect(page.getByText('2 fatture selezionate')).toBeVisible()
  await page.getByRole('button', { name: 'Registra incasso' }).click()
  const dialog = page.getByRole('dialog', { name: 'Registra incasso per 2 fatture' })
  await expect(dialog.getByRole('button', { name: 'Data della fattura', pressed: true })).toBeVisible()
  await dialog.getByRole('button', { name: 'Registra' }).click()
  await expect(dialog.getByText('2 incassi registrati')).toBeVisible()
  await expect(dialog.getByText(`Fattura 1/${YEAR}`)).toBeVisible()
  // Data predefinita: quella della fattura.
  const invoiceDate = new Date(Date.now() - back * 86_400_000).toISOString().slice(0, 10)
  await expect(dialog.getByText(`· ${invoiceDate.split('-').reverse().join('/')}`).first()).toBeVisible()
  await expect(dialog.getByText('· bonifico su IBAN').first()).toBeVisible()
  await dialog.getByRole('button', { name: 'Chiudi' }).click()
  await expect(page.getByText('2 fatture selezionate')).toBeHidden()
  await expect(page.getByRole('cell', { name: 'Incassata' })).toHaveCount(2)

  // Tutta la pagina: quelle già incassate si saltano, con il motivo.
  await page.getByRole('checkbox', { name: 'Seleziona le fatture della pagina' }).click()
  await expect(page.getByText('3 fatture selezionate')).toBeVisible()
  await page.getByRole('button', { name: 'Registra incasso' }).click()
  const second = page.getByRole('dialog', { name: 'Registra incasso per 3 fatture' })
  await second.getByRole('button', { name: 'Registra' }).click()
  await expect(second.getByText('1 incasso registrato')).toBeVisible()
  await expect(second.getByText('2 saltate')).toBeVisible()
  await expect(second.getByText('Già incassata (o stornata).').first()).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('incasso-di-gruppo.png') })
  await second.getByRole('button', { name: 'Chiudi' }).click()

  // Il dettaglio mostra il bonifico sull'IBAN della fattura.
  await page.getByRole('link', { name: `3/${YEAR}` }).click()
  await expect(page.getByText(/Bonifico su IBAN IT60X0542811101000000123456/)).toBeVisible()
})

test('azioni di gruppo: selezione ed eliminazione di più acquisti', async () => {
  const contactId = await createContact(page, {
    name: 'Carta Bianca srl',
    vatNumber: '12345678903',
    address: 'Via Po 2',
    postalCode: '10100',
    city: 'Torino',
    province: 'TO',
  })
  await page.evaluate(async (contactId) => {
    for (const n of ['F-1', 'F-2', 'F-3'])
      await window.fic.call('documents.create', {
        kind: 'purchase',
        documentType: null,
        externalNumber: n,
        contactId,
        date: new Date().toISOString().slice(0, 10),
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
            description: 'Carta',
            quantity: '1',
            unit: '',
            unitPrice: '100',
            vatRate: '22',
            vatNature: null,
            subjectToWithholding: false,
            subjectToWelfareFund: false,
          },
        ],
      })
  }, contactId)

  await page.goto(page.url().replace(/#.*$/, '#/documenti/acquisti'))
  await page.getByRole('checkbox', { name: "Seleziona l'acquisto F-1" }).click()
  await page.getByRole('checkbox', { name: "Seleziona l'acquisto F-2" }).click()
  await expect(page.getByText('2 acquisti selezionati')).toBeVisible()
  await page.getByRole('button', { name: 'Elimina' }).click()
  const dialog = page.getByRole('dialog', { name: 'Eliminare 2 acquisti?' })
  await dialog.getByRole('button', { name: 'Elimina' }).click()
  await expect(page.getByText('2 acquisti eliminati.')).toBeVisible()
  await expect(page.getByText('1 documento', { exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: 'F-3' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'F-1' })).toBeHidden()
})
