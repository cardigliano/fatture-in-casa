// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { MessageChannelMain, utilityProcess, type UtilityProcess, type WebContents } from 'electron'
import { join } from 'node:path'

export interface CoreInit {
  dbPath: string
  dbKey: string
  dataDir: string
  appVersion: string
  /** Copia iniziale dei dati pubblici (comuni, IndicePA). */
  lookupsSeedDir: string
  /** false: niente download dei dati pubblici (FIC_OFFLINE=1). */
  lookupDownloads: boolean
  /** Servizi esterni finti, per sviluppo e test end-to-end (FIC_FAKE_SERVICES=1). */
  fakeServices: boolean
}

type FromCore =
  | { type: 'ready' }
  | { type: 'fatal'; message: string }
  | { type: 'log'; level: 'info' | 'error'; message: string }
  | { type: 'notify'; title: string; body: string }
  | { type: 'renderPdf'; id: number; html: string }

/** Avvia il core in un utility process e gli passa le porte di comunicazione. */
export class CoreHost {
  private child: UtilityProcess | null = null

  constructor(
    private readonly log: (level: 'info' | 'error', msg: string) => void,
    private readonly notify: (title: string, body: string) => void = () => {},
    private readonly renderPdf: (html: string) => Promise<Uint8Array> = () =>
      Promise.reject(new Error('PDF non disponibile')),
  ) {}

  start(init: CoreInit): Promise<void> {
    const child = utilityProcess.fork(join(import.meta.dirname, 'core-process.js'), [], {
      serviceName: 'Fatture in Casa (core)',
      stdio: 'inherit',
    })
    this.child = child
    return new Promise((resolve, reject) => {
      child.on('message', (msg: FromCore) => {
        if (msg.type === 'ready') resolve()
        else if (msg.type === 'fatal') reject(new Error(msg.message))
        else if (msg.type === 'log') this.log(msg.level, `[core] ${msg.message}`)
        else if (msg.type === 'notify') this.notify(msg.title, msg.body)
        else if (msg.type === 'renderPdf')
          this.renderPdf(msg.html).then(
            (data) => this.child?.postMessage({ type: 'pdf', id: msg.id, data: new Uint8Array(data) }),
            (err: unknown) =>
              this.child?.postMessage({
                type: 'pdf',
                id: msg.id,
                error: err instanceof Error ? err.message : String(err),
              }),
          )
      })
      child.once('exit', (code) => {
        this.child = null
        reject(new Error(`Il processo del core si è chiuso (codice ${code}).`))
        this.log('error', `Il processo del core si è chiuso (codice ${code}).`)
      })
      child.postMessage({ type: 'init', init })
    })
  }

  /** Crea un canale dedicato fra una finestra e il core. */
  connect(target: WebContents): void {
    if (!this.child) throw new Error('Core non avviato')
    const { port1, port2 } = new MessageChannelMain()
    this.child.postMessage({ type: 'connect' }, [port1])
    target.postMessage('core:port', null, [port2])
  }

  stop(): void {
    this.child?.kill()
    this.child = null
  }
}
