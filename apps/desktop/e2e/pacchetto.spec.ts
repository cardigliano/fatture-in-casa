// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { _electron as electron, expect, test } from '@playwright/test'
import { readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { completeCompanyAddress, completeSetup, createContact, quit, tempDataDir } from './app'

/**
 * Prova sull'app impacchettata (FIC_PACKAGED_APP = percorso dell'eseguibile): i moduli che si caricano da file
 * (SQLite nativo, worker e WebAssembly della validazione XSD) funzionano anche fuori da out/.
 */
const executablePath = process.env['FIC_PACKAGED_APP']
test.skip(!executablePath, 'Serve FIC_PACKAGED_APP con il percorso dell’app impacchettata')

test('app impacchettata: emissione con XML validato e PDF stampato', async () => {
  const dataDir = tempDataDir()
  const app = await electron.launch({
    executablePath: executablePath as string,
    args: process.platform === 'linux' ? ['--no-sandbox'] : [],
    env: {
      ...process.env,
      FIC_DATA_DIR: dataDir,
      FIC_FAKE_SERVICES: '1',
      FIC_UNPROTECTED_KEY: '1',
    } as Record<string, string>,
  })
  try {
    const page = await app.firstWindow()
    await completeSetup(page)
    await completeCompanyAddress(page)
    const contactId = await createContact(page, {
      name: 'Rossi Impianti srl',
      vatNumber: '12345678903',
      address: 'Via Po 2',
      postalCode: '10100',
      city: 'Torino',
      province: 'TO',
    })
    const result = await page.evaluate(async (id) => {
      const call = async (m: string, p: unknown) => {
        const r = await window.fic.call(m, p)
        if ('error' in r) throw new Error(r.error.message)
        return r.result as Record<string, unknown>
      }
      const d = await call('documents.create', {
        kind: 'invoice',
        documentType: 'TD01',
        contactId: id,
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
            description: 'Prova',
            quantity: '1',
            unit: '',
            unitPrice: '50',
            vatRate: '0',
            vatNature: 'N2.2',
            subjectToWithholding: true,
            subjectToWelfareFund: true,
          },
        ],
      })
      const preview = await call('documents.xmlPreview', { id: d['id'] })
      await call('documents.issue', { id: d['id'] })
      const pdf = await call('documents.pdf', { id: d['id'] })
      return { preview, pdf }
    }, contactId)
    expect(result.preview['errors']).toEqual([])
    expect(result.preview['valid']).toBe(true)

    const target = join(dataDir, 'prova.pdf')
    await app.evaluate(({ dialog }, t) => {
      dialog.showSaveDialog = (async () => ({ canceled: false, filePath: t })) as typeof dialog.showSaveDialog
    }, target)
    const saved = await page.evaluate(
      (p) => window.fic.saveFile({ kind: 'pdf', fileName: p.fileName, content: p.html }),
      result.pdf as { fileName: string; html: string },
    )
    expect(saved).toEqual({ path: target })
    expect(readFileSync(target).subarray(0, 5).toString()).toBe('%PDF-')

    // La copia iniziale dei dati pubblici viaggia con l'installer.
    await expect
      .poll(() =>
        page.evaluate(async () => {
          const r = await window.fic.call('lookups.municipalities', { term: 'roma' })
          return 'result' in r ? (r.result as { name: string }[])[0]?.name : null
        }),
      )
      .toBe('Roma')

    // Licenza e avvisi di terze parti (generati dal build) arrivano nell'app installata.
    await page.getByRole('link', { name: 'Sistema', exact: true }).click()
    await page.getByRole('button', { name: 'Componenti di terze parti' }).click()
    const notices = page.getByRole('dialog', { name: 'Componenti di terze parti' })
    await expect(notices.getByText(/Avvisi sui componenti di terze parti/)).toBeVisible()
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: 'Leggi la licenza' }).click()
    await expect(page.getByRole('dialog').getByText(/Version 3, 29 June 2007/)).toBeVisible()
  } finally {
    await quit(app)
    rmSync(dataDir, { recursive: true, force: true })
  }
})
