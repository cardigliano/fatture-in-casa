// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { crc32, deflateSync } from 'node:zlib'
import { completeCompanyAddress, completeSetup, createContact, launch, quit, tempDataDir } from './app'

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

test('dati azienda: completa la sede, il forfettario non ha ritenuta', async () => {
  await page.getByRole('link', { name: 'Dati azienda' }).click()
  await expect(page.getByRole('heading', { name: 'Dati azienda', level: 1 })).toBeVisible()
  await expect(page.getByRole('switch', { name: "Ritenuta d'acconto" })).toBeDisabled()
  await page.getByLabel('Indirizzo', { exact: true }).fill('Via Roma')
  await page.getByLabel('Civico').fill('1')
  await page.getByLabel('CAP').fill('20100')
  await page.getByLabel('Comune').fill('Milano')
  await page.getByLabel('Provincia').fill('mi')
  await page.getByLabel('IBAN').fill('IT60X0542811101000000123457')
  await page.getByRole('button', { name: 'Salva', exact: true }).click()
  await expect(page.getByText('IBAN non valido: controlla le cifre.')).toBeVisible()
  await page.getByLabel('IBAN').fill('IT60 X054 2811 1010 0000 0123 456')
  await page.getByRole('button', { name: 'Salva', exact: true }).click()
  await expect(page.getByText('Dati azienda salvati.')).toBeVisible()
  await expect(page.getByText('Tutto salvato')).toBeVisible()
  await expect(page.getByLabel('Provincia')).toHaveValue('MI')
  await page.screenshot({ path: test.info().outputPath('dati-azienda.png'), fullPage: true })

  await page.getByRole('link', { name: 'Cose da fare' }).click()
  await expect(page.getByText("Completa i dati dell'azienda")).toHaveCount(0)
})

test("dati azienda: l'iscrizione al REA suggerisce il profilo Impresa", async () => {
  await page.getByRole('link', { name: 'Dati azienda' }).click()
  await expect(page.getByText('Controlla il tipo di attività')).toBeHidden()
  await page.getByRole('switch', { name: 'Iscritta al REA' }).click()
  await expect(page.getByText('Controlla il tipo di attività')).toBeVisible()
  await expect(page.getByText(/di solito vuol dire «Impresa, artigiano o commerciante»/)).toBeVisible()
  await page
    .getByRole('button')
    .filter({ has: page.getByText('Impresa, artigiano o commerciante', { exact: true }) })
    .click()
  await expect(page.getByText('Controlla il tipo di attività')).toBeHidden()
})

test('anagrafiche: crea con errori corretti, cerca, modifica ed elimina', async () => {
  await page.getByRole('link', { name: 'Clienti e fornitori' }).click()
  await expect(page.getByText('Ancora nessuna anagrafica')).toBeVisible()
  await page.getByRole('link', { name: 'Nuova anagrafica' }).first().click()

  await page.getByLabel('Ragione sociale').fill('Rossi Impianti srl')
  await page.getByLabel('Partita IVA').fill('01234567890')
  await page.getByRole('button', { name: 'Crea anagrafica' }).click()
  await expect(page.getByText('Partita IVA non valida: controlla le 11 cifre.')).toBeVisible()
  await page.getByLabel('Partita IVA').fill('IT01234567897')
  await page.getByLabel('Comune').fill('Torino')
  await page.getByLabel('Codice destinatario').fill('abc1234')
  await page.getByRole('button', { name: 'Crea anagrafica' }).click()
  await expect(page.getByText('Anagrafica creata.')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Rossi Impianti srl', level: 1 })).toBeVisible()
  await expect(page.getByLabel('Partita IVA')).toHaveValue('01234567897')
  await expect(page.getByLabel('Codice destinatario')).toHaveValue('ABC1234')
  await page.screenshot({ path: test.info().outputPath('anagrafica.png'), fullPage: true })

  // Un privato: nome, cognome e codice fiscale.
  await page.getByRole('link', { name: 'Clienti e fornitori' }).first().click()
  await page.getByRole('link', { name: 'Nuova anagrafica' }).first().click()
  await page.getByRole('button', { name: 'Privato', exact: true }).click()
  await page.getByRole('button', { name: 'Crea anagrafica' }).click()
  await expect(page.getByText('Per un privato italiano serve il codice fiscale.')).toBeVisible()
  await page.getByLabel('Nome', { exact: true }).fill('Anna')
  await page.getByLabel('Cognome').fill('Bianchi')
  await page.getByLabel('Codice fiscale').fill('MRTMTT91D08F205J')
  await page.getByLabel('Comune').fill('Bari')
  await page.getByRole('button', { name: 'Crea anagrafica' }).click()
  await expect(page.getByText('Anagrafica creata.')).toBeVisible()

  await page.getByRole('link', { name: 'Clienti e fornitori' }).first().click()
  await expect(page.getByRole('row')).toHaveCount(3)
  await page.getByRole('searchbox', { name: 'Cerca anagrafiche' }).fill('bari')
  await expect(page.getByRole('row')).toHaveCount(2)
  await expect(page.getByRole('cell', { name: /Anna Bianchi/ })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('anagrafiche.png') })

  await page.getByRole('searchbox', { name: 'Cerca anagrafiche' }).fill('')
  await page.getByRole('link', { name: 'Rossi Impianti srl' }).click()
  await page.getByRole('button', { name: 'Elimina' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Elimina' }).click()
  await expect(page.getByText('Rossi Impianti srl eliminata.')).toBeVisible()
  await expect(page.getByRole('row')).toHaveCount(2)
})

test('paginazione: pagina corrente, quante sono in tutto e salto diretto a una pagina', async () => {
  for (let i = 1; i <= 60; i++)
    await createContact(page, { name: `Cliente ${String(i).padStart(2, '0')} srl`, vatNumber: '12345678903' })
  await page.getByRole('link', { name: 'Clienti e fornitori' }).click()
  await expect(page.getByText('Pagina 1 di 3 · 1–25 di 60 anagrafiche')).toBeVisible()
  await page
    .getByRole('link', { name: 'Pagina 3' })
    .or(page.getByRole('button', { name: 'Pagina 3' }))
    .click()
  await expect(page.getByText('Pagina 3 di 3 · 51–60 di 60 anagrafiche')).toBeVisible()
  await expect(page.getByRole('cell', { name: /Cliente 60 srl/ })).toBeVisible()
  await page.waitForTimeout(500) // fine della transizione dei pulsanti
  await page.screenshot({ path: test.info().outputPath('paginazione.png') })
  await page.getByRole('button', { name: 'Pagina precedente' }).click()
  await expect(page.getByText('Pagina 2 di 3 · 26–50 di 60 anagrafiche')).toBeVisible()
})

/** PNG di rumore casuale (si comprime male, quindi pesa molto): width × height pixel RGB. */
function noisePng(width: number, height: number): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4)
    len.writeUInt32BE(data.length)
    const body = Buffer.concat([Buffer.from(type), data])
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE(crc32(body))
    return Buffer.concat([len, body, crc])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // 8 bit per canale
  ihdr[9] = 2 // RGB
  const raw = Buffer.alloc((width * 3 + 1) * height)
  for (let i = 0; i < raw.length; i++)
    raw[i] = i % (width * 3 + 1) === 0 ? 0 : Math.floor(Math.random() * 256)
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

test("logo: un'immagine grande si riduce da sola invece di essere rifiutata", async () => {
  const file = join(dataDir, 'logo-grande.png')
  writeFileSync(file, noisePng(2000, 800))
  await page.getByRole('link', { name: 'Dati azienda' }).click()
  const logoSection = page.locator('section', { has: page.getByRole('heading', { name: 'Logo' }) })
  await logoSection.locator('input[type=file]').setInputFiles(file)
  await expect(
    page.getByText(/^Logo salvato: ridotto a 800 × 320 pixel \(da [\d,]+ MB a \d+ KB\)\.$/),
  ).toBeVisible()
  await expect(logoSection.getByRole('img', { name: 'Logo attuale' })).toBeVisible()
})

test('PDF: «Generato con Fatture in Casa» si toglie da Dati azienda e resta tolto', async () => {
  await page.getByRole('link', { name: 'Dati azienda' }).click()
  const credit = page.getByRole('switch', { name: '«Generato con Fatture in Casa» nei PDF' })
  await expect(credit).toBeChecked()
  await credit.click()
  await expect(page.getByText('Tolto dai PDF.')).toBeVisible()
  await page.reload()
  await expect(page.getByRole('switch', { name: '«Generato con Fatture in Casa» nei PDF' })).not.toBeChecked()
  expect(
    await page.evaluate(async () => (await window.fic.call('company.pdfCredit', undefined)) as unknown),
  ).toEqual({
    result: false,
  })
})

test('numerazione: formato "2026-001" per le prossime fatture, anche nel dettaglio', async () => {
  await completeCompanyAddress(page)
  const year = new Date().getFullYear()
  await page.getByRole('link', { name: 'Numerazione' }).click()
  await expect(page.getByRole('heading', { name: 'Formato del numero' })).toBeVisible()
  await page.getByText(`${year}-001`, { exact: true }).click()
  await expect(page.getByText(`I prossimi documenti saranno numerati come ${year}-001.`)).toBeVisible()
  await page.reload()
  await expect(page.getByText(`${year}-001`, { exact: true })).toHaveAttribute('data-state', 'on')
  await page.screenshot({ path: test.info().outputPath('numerazione.png') })

  const contactId = await createContact(page, {
    name: 'Rossi Impianti srl',
    vatNumber: '12345678903',
    address: 'Via Po 2',
    postalCode: '10100',
    city: 'Torino',
    province: 'TO',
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
  await page.evaluate((id) => (location.hash = `#/documenti/fatture/${id}`), id)
  await expect(page.getByRole('heading', { name: `Fattura ${year}-001`, level: 1 })).toBeVisible()
})

test('pagine lunghe: scorrendo fino in fondo si muove solo il contenuto, non tutta la finestra', async () => {
  await completeCompanyAddress(page)
  for (const name of ['Dati azienda', 'Sistema']) {
    await page.getByRole('link', { name, exact: true }).click()
    await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible()
    await page.mouse.move(700, 400)
    for (let i = 0; i < 30; i++) await page.mouse.wheel(0, 400)
    // Elementi nascosti con position absolute (sr-only, input dei file) non devono allungare la pagina.
    await expect.poll(() => page.evaluate(() => document.scrollingElement!.scrollTop)).toBe(0)
    expect(await page.evaluate(() => document.querySelector('main')!.scrollTop)).toBeGreaterThan(0)
  }
})
