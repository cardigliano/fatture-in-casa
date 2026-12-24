// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { app, session, shell } from 'electron'

/** Nessuna finestra nuova e nessuna navigazione fuori dall'app; i link esterni vanno nel browser. */
export function hardenWebContents(isAppUrl: (url: string) => boolean): void {
  app.on('web-contents-created', (_e, contents) => {
    contents.setWindowOpenHandler(({ url }) => {
      if (/^https:\/\//.test(url)) void shell.openExternal(url)
      return { action: 'deny' }
    })
    contents.on('will-navigate', (event, url) => {
      if (!isAppUrl(url)) event.preventDefault()
    })
    contents.on('will-redirect', (event, url) => {
      if (!isAppUrl(url)) event.preventDefault()
    })
    contents.on('will-attach-webview', (event) => event.preventDefault())
  })
  void app.whenReady().then(() => {
    // Dei permessi del browser serve solo la scrittura negli appunti ("Copia" della chiave di recupero);
    // fotocamera, notifiche web, geolocalizzazione e il resto no: né chiesti (richiesta) né dati per già concessi
    // (controllo).
    const allowed = (permission: string) => permission === 'clipboard-sanitized-write'
    session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) =>
      callback(allowed(permission)),
    )
    session.defaultSession.setPermissionCheckHandler((_wc, permission) => allowed(permission))
  })
}
