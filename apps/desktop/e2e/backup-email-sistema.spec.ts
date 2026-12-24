// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { existsSync, readFileSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { completeCompanyAddress, completeSetup, createContact, launch, quit, tempDataDir } from './app'

/** Backup e ripristino, email ai clienti, registro attività, Sistema, pacchetto per il commercialista. */

const YEAR = new Date().getFullYear()
let dataDir: string
let elsewhere: string
let app: ElectronApplication
let page: Page

test.beforeEach(() => {
  dataDir = tempDataDir()
  // La cartella dei backup deve stare fuori dai dati dell'app.
  elsewhere = tempDataDir()
})
test.afterEach(async () => {
  await quit(app)
  rmSync(dataDir, { recursive: true, force: true })
  rmSync(elsewhere, { recursive: true, force: true })
})

/** I dialoghi di sistema non si pilotano: si sostituiscono nel processo principale. */
async function stubOpenDialog(paths: string[]) {
  await app.evaluate(({ dialog }, p) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: p })) as typeof dialog.showOpenDialog
  }, paths)
}
async function stubSaveDialog(path: string) {
  await app.evaluate(({ dialog }, p) => {
    dialog.showSaveDialog = (async () => ({ canceled: false, filePath: p })) as typeof dialog.showSaveDialog
  }, path)
}

async function contactNames(): Promise<string[]> {
  return page.evaluate(async () => {
    const r = (await window.fic.call('contacts.list', {})) as { result: { items: { name: string }[] } }
    return r.result.items.map((c) => c.name)
  })
}

test('backup: cartella, backup manuale, chiave di recupero e ripristino al riavvio', async () => {
  ;({ app, page } = await launch(dataDir))
  await completeSetup(page)
  await createContact(page, { name: 'Cliente prima del backup', vatNumber: '12345678903' })

  // Al primo avvio "Cose da fare" chiede di impostare il backup; la conservazione si rimanda.
  await expect(
    page.getByRole('heading', { name: 'Conserva le fatture elettroniche per 10 anni' }),
  ).toBeVisible()
  await page.getByRole('button', { name: 'Più tardi' }).click()
  await expect(
    page.getByRole('heading', { name: 'Conserva le fatture elettroniche per 10 anni' }),
  ).toBeHidden()
  await page.getByRole('link', { name: 'Apri Backup' }).click()
  await expect(page.getByRole('heading', { name: 'Backup', level: 1 })).toBeVisible()
  await expect(page.getByText('Scegli dove salvare i backup')).toBeVisible()

  await stubOpenDialog([elsewhere])
  await page.getByRole('button', { name: 'Scegli…' }).click()
  await expect(page.getByLabel('Cartella dei backup')).toHaveValue(elsewhere)
  await page.getByRole('button', { name: 'Salva', exact: true }).click()
  await expect(page.getByText('Impostazioni del backup salvate.')).toBeVisible()
  await page.getByRole('button', { name: 'Esegui ora' }).click()
  await expect(page.getByText(/^Ultimo backup:/)).toBeVisible()
  await expect(page.getByRole('cell', { name: 'Manuale' })).toBeVisible()

  // La chiave di recupero va riscritta per confermare di averla annotata.
  await page.getByRole('button', { name: 'Mostra la chiave' }).click()
  const key = (await page.getByLabel('Chiave di recupero', { exact: true }).textContent())!.trim()
  expect(key).toMatch(/^([0-9A-Z]{4}-){5}[0-9A-Z]{4}$/)
  // "Copia" scrive negli appunti: l'unico permesso del browser che l'app concede (security.ts).
  await page.getByRole('button', { name: 'Copia', exact: true }).click()
  await expect(page.getByText(/^Chiave copiata/)).toBeVisible()
  expect(await app.evaluate(({ clipboard }) => clipboard.readText())).toBe(key)
  await page.getByLabel('Riscrivi la chiave per confermare').fill(key.toLowerCase())
  await page.getByRole('button', { name: 'Conferma' }).click()
  await expect(page.getByText('Chiave annotata e confermata.')).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('backup.png') })

  // Dopo il backup si aggiunge un cliente: ripristinando sparisce.
  await createContact(page, { name: 'Cliente dopo il backup', vatNumber: '12345678903' })
  await page.getByRole('button', { name: 'Ripristina', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Ripristina da un backup' })
  await expect(dialog.getByText('0 documenti, 1 anagrafica, 0 file originali')).toBeVisible()
  await expect(dialog.getByText('I dati attuali saranno sostituiti')).toBeVisible()
  // Il riavvio vero lascerebbe un processo staccato dal test: si chiude l'app e la si riapre a mano.
  await app.evaluate(({ app: a }) => {
    a.relaunch = () => {}
  })
  const closed = app.waitForEvent('close')
  await dialog.getByRole('button', { name: 'Ripristina e riavvia' }).click()
  await closed

  ;({ app, page } = await launch(dataDir))
  await expect(page.getByRole('heading', { name: 'Cose da fare', level: 1 })).toBeVisible()
  expect(await contactNames()).toEqual(['Cliente prima del backup'])
  await page.getByRole('link', { name: 'Registro attività' }).click()
  await expect(page.getByText(/^Ripristino completato\./)).toBeVisible()
})

test("email: account provato, invio all'emissione, storico; registro e Sistema", async () => {
  ;({ app, page } = await launch(dataDir))
  await completeSetup(page)
  await completeCompanyAddress(page)

  await page.getByRole('link', { name: 'Dati azienda' }).click()
  const mail = page.locator('section', { has: page.getByRole('heading', { name: 'Email ai clienti' }) })
  await mail.getByLabel('Indirizzo del mittente').fill('studio@esempio.it')
  await mail.getByLabel('Password della posta').fill('segreta')
  await mail.getByRole('button', { name: 'Salva e invia una prova' }).click()
  await expect(mail.getByText(/^Account pronto: prova riuscita/)).toBeVisible()
  // Con l'account pronto si può mandare a sé stessi l'email che riceve un cliente, con una fattura inventata.
  await mail.getByRole('button', { name: 'Invia un esempio' }).click()
  await expect(page.getByText(/^Esempio inviato a studio@esempio\.it/)).toBeVisible()

  const contactId = await createContact(page, {
    name: 'Rossi Impianti srl',
    vatNumber: '12345678903',
    address: 'Via Po 2',
    postalCode: '10100',
    city: 'Torino',
    province: 'TO',
    recipientCode: 'M5UXCR1',
    email: 'fatture@rossi.it',
  })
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
        stampDuty: true,
        relatedDocumentId: null,
        lines: [
          {
            description: 'Consulenza',
            quantity: '1',
            unit: '',
            unitPrice: '300',
            vatRate: '0',
            vatNature: 'N2.2',
            subjectToWithholding: true,
            subjectToWelfareFund: true,
          },
        ],
      })) as { result: { id: number } }
      return r.result.id
    },
    { contactId, date: new Date().toISOString().slice(0, 10) },
  )
  await page.evaluate((docId) => (location.hash = `#/documenti/fatture/${docId}`), id)
  await page.getByRole('button', { name: 'Emetti' }).click()
  const confirm = page.getByRole('alertdialog')
  await expect(confirm.getByRole('checkbox')).toBeChecked()
  await expect(confirm.getByText('Invia anche via email a fatture@rossi.it')).toBeVisible()
  await confirm.getByRole('button', { name: `Emetti 1/${YEAR}` }).click()
  await expect(page.getByRole('heading', { name: `Fattura 1/${YEAR}` })).toBeVisible()
  const card = page.locator('section', { has: page.getByRole('heading', { name: 'Email', exact: true }) })
  await expect(card.getByText('Inviata a')).toBeVisible()
  await expect(card.getByText('fatture@rossi.it')).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('email-documento.png') })

  await page.getByRole('link', { name: 'Registro attività' }).click()
  await expect(page.getByRole('cell', { name: 'Documento emesso' })).toBeVisible()
  await expect(page.getByRole('cell', { name: 'Email del documento' })).toBeVisible()
  await expect(page.getByText('A fatture@rossi.it', { exact: true })).toBeVisible()
  await page.getByRole('tab', { name: 'Impostazioni' }).click()
  await expect(page.getByRole('cell', { name: 'Email di prova' })).toBeVisible()
  await expect(page.getByRole('cell', { name: 'Documento emesso' })).toBeHidden()

  await page.getByRole('link', { name: 'Sistema', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Lavori pianificati' })).toBeVisible()
  await expect(page.getByText('Backup automatico', { exact: true })).toBeVisible()
  await expect(page.getByText('Nessun invio in attesa o non riuscito.')).toBeVisible()
  await expect(page.getByText(/studio@esempio\.it, provato il/)).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('sistema.png'), fullPage: true })
})

test('pacchetto per il commercialista: zip con XML, PDF e riepiloghi', async () => {
  ;({ app, page } = await launch(dataDir))
  await completeSetup(page)
  await page.getByRole('link', { name: 'Per il commercialista' }).click()
  await expect(page.getByRole('heading', { name: 'Per il commercialista', level: 1 })).toBeVisible()
  await page.getByText("Quest'anno", { exact: true }).click()
  const target = join(elsewhere, 'pacchetto.zip')
  await stubSaveDialog(target)
  await page.getByRole('button', { name: 'Prepara il pacchetto…' }).click()
  await expect(page.getByText(/^Pacchetto pronto:/)).toBeVisible()
  expect(existsSync(target)).toBe(true)
  expect(statSync(target).size).toBeGreaterThan(100)
  // Un archivio ZIP valido: firma iniziale e indice finale.
  const zip = readFileSync(target)
  expect(zip.subarray(0, 4).toString('hex')).toBe('504b0304')
  expect(zip.includes(Buffer.from('riepilogo/documenti.csv'))).toBe(true)
})
