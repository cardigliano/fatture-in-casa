// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { coreOptionsFromInit, createCore, servePort, type Core, type CoreInit } from '@fic/core'

/**
 * Processo del core (utility process di Electron). Riceve "init" con percorsi e chiave del DB,
 * poi una porta per ogni finestra con "connect". Solo questo processo apre il database.
 */
declare const __FIC_SUMUP_AFFILIATE__: { appId: string; key: string } | null

interface InitMessage {
  type: 'init'
  init: CoreInit
}
interface ConnectMessage {
  type: 'connect'
}
interface PdfMessage {
  type: 'pdf'
  id: number
  data?: Uint8Array
  error?: string
}

const parent = process.parentPort
let core: Core | null = null

const log = (level: 'info' | 'error', message: string) => parent.postMessage({ type: 'log', level, message })

// PDF per allegati e pacchetto del commercialista: li stampa il processo principale con Chromium.
const pdfRequests = new Map<number, { resolve: (b: Uint8Array) => void; reject: (e: Error) => void }>()
let nextPdf = 1
function renderPdf(html: string): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const id = nextPdf++
    // Una finestra di stampa bloccata non deve fermare per sempre la coda delle email.
    const timer = setTimeout(() => {
      pdfRequests.delete(id)
      reject(new Error('Il PDF non è stato generato entro 2 minuti.'))
    }, 120_000)
    pdfRequests.set(id, {
      resolve: (b) => (clearTimeout(timer), resolve(b)),
      reject: (e) => (clearTimeout(timer), reject(e)),
    })
    parent.postMessage({ type: 'renderPdf', id, html })
  })
}

parent.on('message', (e) => {
  const msg = e.data as InitMessage | ConnectMessage | PdfMessage
  if (msg.type === 'pdf') {
    const req = pdfRequests.get(msg.id)
    pdfRequests.delete(msg.id)
    if (msg.data) req?.resolve(msg.data)
    else req?.reject(new Error(msg.error ?? 'PDF non generato.'))
  } else if (msg.type === 'init') {
    try {
      core = createCore({
        ...coreOptionsFromInit(msg.init),
        // Esiti SdI e fatture ricevute: il processo principale li mostra come notifiche di sistema.
        notify: (title, body) => parent.postMessage({ type: 'notify', title, body }),
        renderPdf,
        // Con i servizi finti la chiave è finta: i test non dipendono da come è stata fatta la build.
        posAffiliate: msg.init.fakeServices
          ? { appId: 'it.prova.app', key: 'finta' }
          : __FIC_SUMUP_AFFILIATE__,
      })
      parent.postMessage({ type: 'ready' })
      core.startBackground((m) => log('info', m))
    } catch (err) {
      parent.postMessage({ type: 'fatal', message: err instanceof Error ? err.message : String(err) })
    }
  } else if (msg.type === 'connect') {
    const port = e.ports[0]
    if (!core || !port) return
    servePort(port, core, (m, err) =>
      log('error', `${m}: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`),
    )
  }
})

process.on('exit', () => core?.close())
