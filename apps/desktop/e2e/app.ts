// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export function tempDataDir(): string {
  return mkdtempSync(join(tmpdir(), 'fic-e2e-'))
}

/** Avvia l'app compilata (out/) con una cartella dati dedicata e restituisce la prima finestra. */
export async function launch(
  dataDir: string,
  env: Record<string, string> = {},
): Promise<{ app: ElectronApplication; page: Page }> {
  const app = await electron.launch({
    args: [
      join(import.meta.dirname, '../out/main/index.js'),
      ...(process.platform === 'linux' ? ['--no-sandbox'] : []),
    ],
    // Nessun servizio esterno nei test: VIES finto, nessun download dei dati pubblici.
    // Su Linux senza portachiavi l'app chiederebbe la sua password: i test la saltano, tranne quello
    // dedicato (keyprotection.spec.ts), che toglie questa variabile.
    env: {
      ...process.env,
      FIC_DATA_DIR: dataDir,
      FIC_FAKE_SERVICES: '1',
      FIC_UNPROTECTED_KEY: '1',
      ...env,
    } as Record<string, string>,
  })
  const page = await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  return { app, page }
}

/** L'app resta nella barra quando si chiude la finestra: per i test si chiude il processo. */
export async function quit(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ app: a }) => a.exit(0)).catch(() => {})
  await app.close().catch(() => {})
}

/** Sceglie la scheda dell'attività (il nome compare anche nella spiegazione "Non sai quale scegliere?"). */
export async function chooseActivity(page: Page, activity: string): Promise<void> {
  await page
    .getByRole('button')
    .filter({ has: page.getByText(activity, { exact: true }) })
    .click()
}

/**
 * Completa la procedura di primo avvio (libero professionista in regime forfettario se non indicato), senza
 * sede. L'attività non ha un valore predefinito: va scelta.
 */
export async function completeSetup(
  page: Page,
  regime: RegExp = /Regime forfettario/,
  activity = 'Libero professionista',
): Promise<void> {
  await page.getByRole('heading', { name: 'La tua attività' }).waitFor()
  await chooseActivity(page, activity)
  await page.getByRole('combobox', { name: 'Regime fiscale' }).click()
  await page.getByRole('option', { name: regime }).click()
  await page.getByRole('button', { name: 'Avanti' }).click()
  await page.getByLabel('Nome', { exact: true }).fill('Mario')
  await page.getByLabel('Cognome').fill('Rossi')
  await page.getByLabel('Partita IVA').fill('01234567897')
  await page.getByLabel('Codice fiscale').fill('rssmra85t10a562s')
  await page.getByRole('button', { name: 'Avanti' }).click()
  await page.getByRole('checkbox', { name: 'Ho letto le avvertenze' }).check()
  await page.getByRole('button', { name: 'Completa dopo' }).click()
  await page.getByRole('heading', { name: 'Cose da fare', level: 1 }).waitFor()
}

/** Scorciatoia per i test: completa la sede dell'azienda direttamente nel core. */
export async function completeCompanyAddress(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const r = (await window.fic.call('company.get', undefined)) as { result: Record<string, unknown> }
    const { updatedAt: _u, ...company } = r.result
    await window.fic.call('company.save', {
      ...company,
      address: 'Via Roma 1',
      postalCode: '20100',
      city: 'Milano',
      province: 'MI',
    })
  })
  // L'interfaccia tiene in memoria i dati dell'azienda: si ricarica come dopo un riavvio.
  await page.reload()
  await page.getByRole('heading', { name: 'Cose da fare', level: 1 }).waitFor()
}

/** Scorciatoia per i test: crea un'anagrafica nel core e ne restituisce l'id. */
export async function createContact(page: Page, data: Record<string, unknown>): Promise<number> {
  return page.evaluate(async (d) => {
    const base = {
      isCustomer: true,
      isSupplier: false,
      type: 'business',
      name: '',
      firstName: '',
      lastName: '',
      country: 'IT',
      vatNumber: '',
      taxCode: '',
      address: '',
      streetNumber: '',
      postalCode: '',
      city: '',
      province: '',
      recipientCode: '',
      pec: '',
      email: '',
      phone: '',
      notes: '',
    }
    const r = (await window.fic.call('contacts.create', { ...base, ...d })) as { result: { id: number } }
    return r.result.id
  }, data)
}
