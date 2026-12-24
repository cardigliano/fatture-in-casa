// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { expect, test, type Page } from '@playwright/test'
import { rmSync } from 'node:fs'
import { Ecr17Simulator } from '../../../scripts/ecr17-simulator.mjs'
import { completeCompanyAddress, completeSetup, createContact, launch, quit, tempDataDir } from './app'

/** Fattura emessa da 1000 euro. */
async function issueInvoice(page: Page): Promise<number> {
  const contactId = await createContact(page, {
    name: 'Rossi Impianti srl',
    vatNumber: '12345678903',
    address: 'Via Po 2',
    postalCode: '10100',
    city: 'Torino',
    province: 'TO',
  })
  return page.evaluate(async (contactId) => {
    const r = (await window.fic.call('documents.create', {
      kind: 'invoice',
      documentType: 'TD01',
      contactId,
      date: `${new Date().getFullYear()}-01-01`,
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
          unitPrice: '1000',
          vatRate: '0',
          vatNature: 'N2.2',
          subjectToWithholding: true,
          subjectToWelfareFund: true,
        },
      ],
    })) as { result: { id: number } }
    await window.fic.call('documents.issue', { id: r.result.id })
    return r.result.id
  }, contactId)
}

test('POS: collega il lettore, rifiuto, annullamento e incasso registrato da solo', async () => {
  const dataDir = tempDataDir()
  const { app, page } = await launch(dataDir)
  try {
    await completeSetup(page)
    await completeCompanyAddress(page)
    const id = await issueInvoice(page)
    const showInvoice = () => page.evaluate((i) => (location.hash = `#/documenti/fatture/${i}`), id)
    const card = page.getByRole('region', { name: 'Incassi' })
    const collect = card.getByRole('button', { name: 'Incassa con POS' })

    // Senza lettore il pulsante non compare.
    await showInvoice()
    await expect(card.getByRole('button', { name: 'Registra incasso' })).toBeVisible()
    await expect(collect).toHaveCount(0)

    await page.evaluate(() => (location.hash = '#/azienda'))
    // L'abbinamento si vede subito, ma aspetta l'account.
    const pair = page.getByRole('button', { name: 'Abbina il lettore' })
    await expect(pair).toBeDisabled()
    await expect(page.getByLabel('Codice del lettore')).toBeDisabled()
    await expect(page.getByText("Prima collega l'account SumUp.")).toBeVisible()
    await page.getByLabel('Codice esercente').fill('MPROVA1')
    // La Affiliate Key è dell'app: all'utente non si chiede.
    await expect(page.getByLabel('Affiliate Key')).toHaveCount(0)
    await expect(page.getByLabel('Identificativo app')).toHaveCount(0)
    await page.getByLabel('Chiave API segreta').fill('sup_pk_pubblica')
    const save = page.getByRole('button', { name: "Collega l'account SumUp" })
    await save.click()
    await expect(page.getByText('Questa è la chiave pubblica')).toBeVisible()
    await page.getByLabel('Chiave API segreta').fill('sbagliata')
    await save.click()
    await expect(page.getByText('SumUp non accetta la chiave API.')).toBeVisible()
    await page.getByLabel('Chiave API segreta').fill('sup_sk_prova')
    await save.click()
    await page.getByLabel('Codice del lettore').fill('4U200PVKQ')
    await expect(page.getByText('SumUp non accetta la chiave API.')).toHaveCount(0)
    await pair.click()
    await expect(page.getByText(/Lettore pronto/)).toBeVisible({ timeout: 10_000 })
    await page.getByText(/Lettore pronto/).scrollIntoViewIfNeeded()
    await page.screenshot({ path: test.info().outputPath('pos-impostazioni.png') })

    await showInvoice()
    await collect.click()
    const dialog = page.getByRole('dialog', { name: 'Incassa con POS' })
    const amount = dialog.getByLabel('Importo (EUR)')
    await expect(amount).toHaveValue('1000,00')
    await amount.fill('42,51')
    await dialog.getByRole('button', { name: 'Avvia sul lettore' }).click()
    await expect(dialog.getByText('Completa il pagamento sul lettore')).toBeVisible()
    await page.screenshot({ path: test.info().outputPath('pos-attesa.png') })
    await expect(dialog.getByText('Pagamento non riuscito')).toBeVisible()
    await expect(dialog.getByText('Insufficient funds')).toBeVisible()

    await dialog.getByRole('button', { name: 'Riprova' }).click()
    await amount.fill('10,99')
    await dialog.getByRole('button', { name: 'Avvia sul lettore' }).click()
    await dialog.getByRole('button', { name: 'Annulla il pagamento' }).click()
    await expect(dialog.getByText('Pagamento annullato')).toBeVisible()

    // Finestra chiusa durante il pagamento: l'incasso si registra lo stesso.
    await dialog.getByRole('button', { name: 'Riprova' }).click()
    await amount.fill('400')
    await dialog.getByRole('button', { name: 'Avvia sul lettore' }).click()
    await expect(dialog.getByText('Completa il pagamento sul lettore')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(card.getByRole('button', { name: 'Pagamento POS in corso' })).toBeVisible()
    await expect(card).toContainText('€ 600,00')
    await expect(card).toContainText(/Carta \/ POS · POS SumUp TPROVA/)
    await page.screenshot({ path: test.info().outputPath('pos-incassato.png') })

    await card.getByRole('button', { name: /Elimina l'incasso/ }).click()
    const confirm = page.getByRole('alertdialog')
    await expect(confirm).toContainText('il cliente non viene rimborsato')
    await confirm.getByRole('button', { name: 'Elimina' }).click()
    await expect(card).not.toContainText('TPROVA')
  } finally {
    await quit(app)
    rmSync(dataDir, { recursive: true, force: true })
  }
})

test('POS sulla rete locale: collegamento, incasso, e conferma dopo una caduta', async () => {
  const dataDir = tempDataDir()
  const terminal = new Ecr17Simulator({ lrc: 'stx_etx' })
  terminal.payAfterMs = 1500
  const port = await terminal.listen()
  const { app, page } = await launch(dataDir)
  try {
    await completeSetup(page)
    await completeCompanyAddress(page)
    const id = await issueInvoice(page)

    await page.evaluate(() => (location.hash = '#/azienda'))
    await page.getByRole('combobox', { name: 'Tipo di POS' }).click()
    await page.getByRole('option', { name: /Nexi, Axerve/ }).click()
    const connect = page.getByRole('button', { name: 'Collega il POS', exact: true })
    await page.getByLabel('Indirizzo IP del POS').fill('8.8.8.8')
    await page.getByLabel('Porta del POS').fill(String(port))
    await connect.click()
    await expect(page.getByText(/Inserisci l'indirizzo IP del POS/)).toBeVisible()
    await page.getByLabel('Indirizzo IP del POS').fill('127.0.0.1')
    await connect.click()
    await expect(page.getByText(/POS pronto/)).toBeVisible()
    await expect(page.getByRole('combobox', { name: 'Tipo di POS' })).toBeDisabled()
    await page.getByText(/POS pronto/).scrollIntoViewIfNeeded()
    await page.screenshot({ path: test.info().outputPath('pos-locale-impostazioni.png') })

    await page.evaluate((i) => (location.hash = `#/documenti/fatture/${i}`), id)
    const card = page.getByRole('region', { name: 'Incassi' })
    const collect = card.getByRole('button', { name: 'Incassa con POS' })
    const dialog = page.getByRole('dialog', { name: 'Incassa con POS' })
    const pay = async (amount: string) => {
      await collect.click()
      await dialog.getByLabel('Importo (EUR)').fill(amount)
      await dialog.getByRole('button', { name: 'Avvia sul lettore' }).click()
    }
    await pay('400')
    await expect(dialog.getByText('Per annullare usa il tasto rosso del POS.')).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Annulla il pagamento' })).toHaveCount(0)
    await expect(card).toContainText('€ 600,00')
    await expect(card).toContainText('POS aut. A10001, STAN 000001')

    await pay('99,97')
    await expect(dialog.getByText('Il cliente ha pagato?')).toBeVisible({ timeout: 15_000 })
    await expect(dialog).toContainText('aut. A10002')
    await page.screenshot({ path: test.info().outputPath('pos-locale-conferma.png') })
    await dialog.getByRole('button', { name: "Ha pagato, registra l'incasso" }).click()
    await expect(dialog).toHaveCount(0)
    await expect(card).toContainText('€ 500,03')
    expect(terminal.paid).toEqual([40000, 9997])
  } finally {
    await quit(app)
    await terminal.close()
    rmSync(dataDir, { recursive: true, force: true })
  }
})
