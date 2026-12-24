// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { expect, test } from '@playwright/test'
import { readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { _electron as electron, type ElectronApplication } from '@playwright/test'
import { completeSetup, quit, tempDataDir } from './app'

/**
 * Password dell'app: su Linux senza portachiavi la chiave del database si protegge con una
 * password scelta al primo avvio e chiesta a ogni avvio. Su macOS e Windows il portachiavi c'è sempre.
 */
test.skip(process.platform !== 'linux', 'Solo Linux: altrove la chiave è sempre nel portachiavi del sistema')

let dataDir: string
let app: ElectronApplication
test.afterEach(async () => {
  await quit(app)
  rmSync(dataDir, { recursive: true, force: true })
})

async function launchLocked() {
  const env = { ...process.env, FIC_DATA_DIR: dataDir, FIC_FAKE_SERVICES: '1' } as Record<string, string>
  delete env['FIC_UNPROTECTED_KEY']
  app = await electron.launch({
    args: [join(import.meta.dirname, '../out/main/index.js'), '--no-sandbox'],
    env,
  })
  const page = await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  return page
}

test('senza portachiavi: password scelta al primo avvio, chiesta ai successivi', async () => {
  dataDir = tempDataDir()
  let unlock = await launchLocked()
  // Questa macchina di prova non ha un portachiavi: se l'avesse, il test non avrebbe senso.
  const isLocked = await unlock
    .getByRole('heading', { name: 'Scegli la password dell’app' })
    .isVisible({ timeout: 5000 })
    .catch(() => false)
  test.skip(!isLocked, 'Il sistema ha un portachiavi: la chiave non va protetta con una password')

  await unlock.screenshot({ path: test.info().outputPath('password-app.png') })
  await unlock.getByLabel('Password', { exact: true }).fill('corta')
  await unlock.getByRole('button', { name: 'Proteggi e continua' }).click()
  await expect(unlock.getByText('Almeno 8 caratteri; meglio una frase.')).toBeVisible()
  await unlock.getByLabel('Password', { exact: true }).fill('una password lunga')
  await unlock.getByLabel('Ripeti la password').fill('una password lunga')
  const main = app.waitForEvent('window')
  await unlock.getByRole('button', { name: 'Proteggi e continua' }).click()
  const page = await main
  await completeSetup(page)

  // Il file della chiave non contiene la chiave in chiaro.
  const keyFile = JSON.parse(readFileSync(join(dataDir, 'db.key'), 'utf8')) as {
    v: number
    protection: string
  }
  expect(keyFile).toMatchObject({ v: 2, protection: 'password' })
  await quit(app)

  unlock = await launchLocked()
  await expect(unlock.getByRole('heading', { name: 'Inserisci la password' })).toBeVisible()
  await unlock.getByLabel('Password', { exact: true }).fill('sbagliata!')
  await unlock.getByRole('button', { name: 'Apri' }).click()
  await expect(unlock.getByText('Password sbagliata.')).toBeVisible()
  const reopened = app.waitForEvent('window')
  await unlock.getByLabel('Password', { exact: true }).fill('una password lunga')
  await unlock.getByRole('button', { name: 'Apri' }).click()
  const second = await reopened
  await expect(second.getByRole('heading', { name: 'Cose da fare', level: 1 })).toBeVisible()

  await second.getByRole('link', { name: 'Sistema', exact: true }).click()
  await expect(
    second.getByText("Chiave protetta dalla password dell'app, chiesta a ogni avvio."),
  ).toBeVisible()
  await second.getByRole('button', { name: 'Cambia password' }).click()
  await second.getByLabel('Password attuale').fill('sbagliata!')
  await second.getByLabel('Nuova password', { exact: true }).fill('nuova password lunga')
  await second.getByLabel('Ripeti la nuova password').fill('nuova password lunga')
  await second.getByRole('button', { name: 'Salva', exact: true }).click()
  await expect(second.getByText('Password attuale sbagliata.')).toBeVisible()
  await second.getByLabel('Password attuale').fill('una password lunga')
  await second.getByRole('button', { name: 'Salva', exact: true }).click()
  await expect(second.getByText('Password salvata.')).toBeVisible()
})
