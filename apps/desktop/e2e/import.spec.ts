// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { completeCompanyAddress, completeSetup, launch, quit, tempDataDir } from './app'

const FIX = join(import.meta.dirname, '../../../packages/core/test/fixtures')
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

/** Il dialogo "Apri" di sistema non si può pilotare: restituisce i file indicati. */
async function stubOpenDialog(paths: string[]) {
  await app.evaluate(({ dialog }, files) => {
    dialog.showOpenDialog = (async () => ({
      canceled: false,
      filePaths: files,
    })) as typeof dialog.showOpenDialog
  }, paths)
}

/** L'azienda della procedura iniziale ha la P.IVA del cedente delle fatture di prova; qui diventa il cessionario. */
async function becomeCustomerOfFixtures() {
  await page.evaluate(async () => {
    const r = (await window.fic.call('company.get', undefined)) as { result: Record<string, unknown> }
    const { updatedAt: _u, ...company } = r.result
    await window.fic.call('company.save', { ...company, vatNumber: '09876543217' })
  })
}

test('fatture emesse con un altro programma: import, doppioni, numerazione, file originale', async () => {
  await page.getByRole('link', { name: 'Importa fatture' }).click()
  await expect(page.getByText('Scegli o trascina qui le fatture')).toBeVisible()
  await stubOpenDialog([join(FIX, 'imports/fattura.xml'), join(FIX, 'imports/lotto.xml')])
  await page.getByRole('button', { name: 'Scegli i file' }).click()
  await expect(page.getByText(/Fatto\. 2 importate · 1 già presente · 0 errori/)).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('import-fatture.png') })

  await page.getByRole('link', { name: 'Fatture', exact: true }).click()
  await expect(page.getByRole('cell', { name: /^9\/2026/ })).toContainText('importata')
  await page.getByRole('link', { name: '7/2026' }).click()
  await expect(page.getByRole('heading', { name: 'Fattura 7/2026' })).toBeVisible()
  await expect(page.getByText(/Importata dal file fattura\.xml/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Salva file originale' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Salva XML' })).toHaveCount(0)

  await page.getByRole('link', { name: 'Numerazione' }).click()
  await expect(page.getByRole('row', { name: /^Fatture 2026/ }).getByRole('textbox')).toHaveValue('10')
})

test('acquisti dai fornitori: zip e p7m, errori per file, elenco ed eliminazione', async () => {
  await becomeCustomerOfFixtures()
  await page.getByRole('link', { name: 'Acquisti' }).click()
  await expect(page.getByText('Ancora nessun documento')).toBeVisible()
  await page.getByRole('link', { name: 'Importa fatture' }).first().click()
  await stubOpenDialog([join(FIX, 'imports/archivio.zip'), join(FIX, 'imports/non-valida.xml')])
  await page.getByRole('button', { name: 'Scegli i file' }).click()
  await expect(page.getByText(/Fatto\. 2 importate · 0 già presenti · 1 errore/)).toBeVisible()
  // Gli errori in cima, con il motivo.
  await expect(page.getByRole('row').nth(1)).toContainText('non-valida.xml')
  await expect(page.getByRole('row').nth(1)).toContainText('CAP')

  await page.getByRole('link', { name: 'Acquisti' }).click()
  await expect(page.getByRole('row')).toHaveCount(3)
  await expect(page.getByRole('columnheader', { name: 'Fornitore' })).toBeVisible()
  await page.getByRole('link', { name: '8/2026' }).click()
  await expect(page.getByRole('heading', { name: 'Fattura di acquisto 8/2026' })).toBeVisible()
  await expect(page.getByText('Studio Esempio srl').first()).toBeVisible()
  await expect(page.getByRole('button', { name: 'Salva PDF' })).toHaveCount(0)
  await page.screenshot({ path: test.info().outputPath('acquisto.png'), fullPage: true })
  await page.getByRole('button', { name: 'Elimina' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Elimina' }).click()
  await expect(page.getByRole('row')).toHaveCount(2)
})

test('anagrafiche da CSV: colonne riconosciute, controllo, import', async () => {
  await page.getByRole('link', { name: 'Clienti e fornitori' }).click()
  await page.getByRole('link', { name: 'Importa da Excel o CSV' }).click()
  await stubOpenDialog([join(FIX, 'contacts/excel-italiano.csv')])
  await page.getByRole('button', { name: 'Scegli il file' }).click()
  await expect(page.getByText('excel-italiano.csv: 7 righe')).toBeVisible()
  await expect(page.getByRole('combobox', { name: 'Dato della colonna P. IVA' })).toHaveText('Partita IVA')
  await expect(page.getByRole('combobox', { name: 'Dato della colonna Città' })).toHaveText('Comune')

  await page.getByRole('button', { name: 'Controlla' }).click()
  await expect(
    page.getByText('5 nuove · 0 da aggiornare · 0 invariate · 1 ripetute · 1 con errori'),
  ).toBeVisible()
  await expect(page.getByText('Partita IVA: aggiunti gli zeri iniziali persi da Excel.')).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('import-anagrafiche.png'), fullPage: true })
  await page.getByRole('button', { name: 'Importa 5 righe' }).click()
  await expect(page.getByText('Anagrafiche importate: 5 nuove, 0 aggiornate.')).toBeVisible()
  await page.getByRole('link', { name: 'Vai a Clienti e fornitori' }).click()
  await expect(page.getByRole('row', { name: /Mario Rossi/ })).toBeVisible()
  await expect(page.getByRole('row', { name: /Roma Capitale/ })).toBeVisible()
})

test('una cartella: le fatture si cercano anche nelle sottocartelle, gli altri file si ignorano', async () => {
  const root = join(dataDir, 'Archivio fatture')
  mkdirSync(join(root, '2026', 'marzo'), { recursive: true })
  copyFileSync(join(FIX, 'imports/fattura.xml'), join(root, '2026', 'fattura.xml'))
  copyFileSync(join(FIX, 'imports/seconda.xml'), join(root, '2026', 'marzo', 'seconda.xml'))
  writeFileSync(join(root, '2026', 'marzo', 'ricevuta.pdf'), 'non è una fattura')

  await page.getByRole('link', { name: 'Importa fatture' }).click()
  await stubOpenDialog([root])
  await page.getByRole('button', { name: 'Scegli una cartella' }).click()
  await expect(page.getByText(/Fatto\. 2 importate · 0 già presenti · 0 errori/)).toBeVisible()
  await expect(page.getByRole('cell', { name: 'Archivio fatture/2026/marzo/seconda.xml' })).toBeVisible()
  await expect(page.getByRole('cell', { name: 'Archivio fatture/2026/fattura.xml' })).toBeVisible()
  await expect(page.getByText('ricevuta.pdf')).toHaveCount(0)
})

test('"Ferma" interrompe l’import di una cartella scelta per sbaglio', async () => {
  const root = join(dataDir, 'Cartella sbagliata')
  mkdirSync(root)
  for (let i = 0; i < 2000; i++) copyFileSync(join(FIX, 'imports/fattura.xml'), join(root, `f${i}.xml`))

  await page.getByRole('link', { name: 'Importa fatture' }).click()
  await stubOpenDialog([root])
  await page.getByRole('button', { name: 'Scegli una cartella' }).click()
  await page.getByRole('button', { name: 'Ferma' }).click()
  await expect(page.getByText(/Import fermato\./)).toBeVisible()
  await expect(page.getByText('Le fatture già importate restano', { exact: false })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Importa una cartella' })).toBeVisible()
  // Non è arrivato in fondo: le righe dell'esito sono meno dei file.
  expect(await page.getByRole('row').count()).toBeLessThan(2000)
})
