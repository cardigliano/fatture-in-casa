// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { expect, test, type ElectronApplication } from '@playwright/test'
import { rmSync } from 'node:fs'
import { completeSetup, launch, quit, tempDataDir } from './app'

/** Blocco facoltativo dell'app: password all'avvio, dopo inattività e a richiesta; Touch ID su macOS. */
const PASSWORD = 'una password lunga'
let dataDir: string
let app: ElectronApplication
test.beforeEach(() => (dataDir = tempDataDir()))
test.afterEach(async () => {
  await quit(app)
  rmSync(dataDir, { recursive: true, force: true })
})

/** Finestre visibili, per titolo della pagina caricata: "index" è quella principale, "unlock" quella di sblocco. */
const visible = () =>
  app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()
      .filter((w) => w.isVisible())
      .map((w) => (w.webContents.getURL().includes('unlock') ? 'unlock' : 'index')),
  )

test('blocco con password: a richiesta, per inattività e all’avvio', async () => {
  const first = await launch(dataDir)
  app = first.app
  const page = first.page
  await completeSetup(page)
  await page.getByRole('link', { name: 'Sistema', exact: true }).click()
  await page.getByRole('button', { name: 'Blocca con una password' }).click()
  await page.getByLabel('Nuova password', { exact: true }).fill(PASSWORD)
  await page.getByLabel('Ripeti la nuova password').fill(PASSWORD)
  await page.getByRole('button', { name: 'Salva', exact: true }).click()
  await expect(page.getByText('Blocco attivo.')).toBeVisible()
  await expect(page.getByRole('combobox', { name: 'Blocca quando non usi il computer' })).toHaveText(
    'Dopo 10 minuti',
  )
  await page.getByRole('button', { name: 'Blocca ora' }).scrollIntoViewIfNeeded()
  await page.screenshot({ path: test.info().outputPath('protezione.png') })

  // Lavoro in corso: deve ritrovarsi dopo lo sblocco.
  await page.getByRole('button', { name: 'Cambia password' }).click()
  await page.getByLabel('Password attuale').fill('a metà')

  // Inattività: compare la finestra di sblocco, quella principale si nasconde e non torna da altre vie.
  let next = app.waitForEvent('window', { timeout: 20_000 })
  await app.evaluate(({ powerMonitor }) => {
    powerMonitor.getSystemIdleTime = () => 100_000
    const now = Date.now
    Date.now = () => now() + 3_600_000
  })
  let lock = await next
  await expect(lock.getByRole('heading', { name: 'Fatture in Casa è bloccata' })).toBeVisible()
  await expect.poll(visible).toEqual(['unlock'])
  await lock.screenshot({ path: test.info().outputPath('bloccata.png') })
  // macOS registra la chiusura della finestra con un po' di ritardo, e solo dopo emette un nuovo "show".
  await lock.waitForTimeout(1000)
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()
      .find((w) => !w.webContents.getURL().includes('unlock'))
      ?.show(),
  )
  await expect.poll(visible).toEqual(['unlock'])
  await app.evaluate(({ powerMonitor }) => {
    powerMonitor.getSystemIdleTime = () => 0
  })

  await lock.getByLabel('Password', { exact: true }).fill('sbagliata!')
  await lock.getByRole('button', { name: 'Sblocca' }).click()
  await expect(lock.getByText('Password sbagliata.')).toBeVisible()
  await lock.getByLabel('Password', { exact: true }).fill(PASSWORD)
  await lock.getByRole('button', { name: 'Sblocca' }).click()
  await expect.poll(visible).toEqual(['index'])
  await expect(page.getByLabel('Password attuale')).toHaveValue('a metà')
  await page.getByRole('button', { name: 'Annulla' }).click()

  // Ridotta a icona: il blocco la toglie anche da lì, e lo sblocco la riporta visibile.
  const mainState = () =>
    app.evaluate(({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows().find((x) => !x.webContents.getURL().includes('unlock'))
      return { minimized: w?.isMinimized(), visible: w?.isVisible(), opacity: w?.getOpacity() }
    })
  if (process.platform !== 'linux') {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.minimize())
    await expect.poll(async () => (await mainState()).minimized).toBe(true)
    next = app.waitForEvent('window')
    await page.evaluate(() => window.fic.keyProtection.lockNow())
    lock = await next
    await expect.poll(mainState).toEqual({ minimized: false, visible: false, opacity: 0 })
    await lock.getByLabel('Password', { exact: true }).fill(PASSWORD)
    await lock.getByRole('button', { name: 'Sblocca' }).click()
    await expect.poll(mainState).toEqual({ minimized: false, visible: true, opacity: 1 })
  }

  // A richiesta; chiudere la finestra di sblocco lascia l'app bloccata.
  next = app.waitForEvent('window')
  await page.getByRole('button', { name: 'Blocca ora' }).click()
  lock = await next
  await expect(lock.getByRole('button', { name: 'Sblocca' })).toBeVisible()
  await lock.close()
  await expect.poll(visible).toEqual([])
  next = app.waitForEvent('window')
  await app.evaluate(({ app: a }) => a.emit('second-instance', {}, []))
  lock = await next
  await expect(lock.getByRole('heading', { name: 'Fatture in Casa è bloccata' })).toBeVisible()
  await quit(app)

  // Avvio: la password prima dei dati.
  const second = await launch(dataDir)
  app = second.app
  await expect(second.page.getByRole('heading', { name: 'Inserisci la password' })).toBeVisible()
  next = app.waitForEvent('window')
  await second.page.getByLabel('Password', { exact: true }).fill(PASSWORD)
  await second.page.getByRole('button', { name: 'Apri' }).click()
  const main = await next
  await expect(main.getByRole('heading', { name: 'Cose da fare', level: 1 })).toBeVisible()

  // Su Linux senza portachiavi il blocco non si può togliere.
  if (process.platform === 'linux') return
  await main.getByRole('link', { name: 'Sistema', exact: true }).click()
  await main.getByRole('button', { name: 'Disattiva il blocco' }).click()
  await main.getByLabel('Password attuale').fill(PASSWORD)
  await main.getByRole('button', { name: 'Disattiva', exact: true }).click()
  await expect(main.getByText('Chiave protetta dal portachiavi del sistema.')).toBeVisible()
})

test('Touch ID sblocca; se annullato resta la password', async () => {
  test.skip(process.platform !== 'darwin', 'Touch ID esiste solo su macOS')
  const first = await launch(dataDir)
  app = first.app
  const page = first.page
  // Sensore finto: la richiesta vera aprirebbe una finestra di sistema.
  await app.evaluate(({ systemPreferences }) => {
    const g = globalThis as { touchOk?: boolean }
    g.touchOk = false
    systemPreferences.canPromptTouchID = () => true
    systemPreferences.promptTouchID = () =>
      g.touchOk ? Promise.resolve() : Promise.reject(new Error('annullato'))
  })
  await completeSetup(page)
  await page.getByRole('link', { name: 'Sistema', exact: true }).click()
  await page.getByRole('button', { name: 'Blocca con una password' }).click()
  await page.getByLabel('Nuova password', { exact: true }).fill(PASSWORD)
  await page.getByLabel('Ripeti la nuova password').fill(PASSWORD)
  await page.getByRole('button', { name: 'Salva', exact: true }).click()
  await page.getByRole('switch', { name: 'Sblocca con Touch ID' }).click()
  await page.getByLabel('Password attuale').fill(PASSWORD)
  await page.getByRole('button', { name: 'Attiva Touch ID' }).click()
  await expect(page.getByRole('switch', { name: 'Sblocca con Touch ID' })).toBeChecked()

  const next = app.waitForEvent('window')
  await page.getByRole('button', { name: 'Blocca ora' }).click()
  const lock = await next
  await lock.getByRole('button', { name: 'Usa Touch ID' }).click()
  await expect(lock.getByText('riprova o usa la password')).toBeVisible()
  await lock.screenshot({ path: test.info().outputPath('touch-id.png') })
  expect(await visible()).toEqual(['unlock'])
  await app.evaluate(() => {
    ;(globalThis as { touchOk?: boolean }).touchOk = true
  })
  await lock.getByRole('button', { name: 'Usa Touch ID' }).click()
  await expect.poll(visible).toEqual(['index'])
})
