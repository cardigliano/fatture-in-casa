// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { net, protocol } from 'electron'
import { pathToFileURL } from 'node:url'
import { APP_SCHEME, resolveAppFile } from './app-url'

/**
 * L'interfaccia si serve da app://fic/ invece che da file:// (checklist di sicurezza di Electron, punto 18):
 * una pagina file:// ha privilegi in più (fetch di altri file del disco, accesso fra frame file://) e la regola
 * sulla navigazione dovrebbe accettare qualunque file:// del disco. Così il fuse
 * grantFileProtocolExtraPrivileges si può spegnere (electron-builder.yml) e si naviga solo dentro l'app.
 */

/** Va chiamata prima di app.whenReady(). */
export function registerAppScheme(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
  ])
}

/** Serve i file della cartella dell'interfaccia compilata (out/renderer), e nient'altro. */
export function serveApp(rootDir: string): void {
  protocol.handle(APP_SCHEME, (request) => {
    const file = resolveAppFile(rootDir, request.url)
    if (!file) return new Response('Non trovato', { status: 404 })
    return net.fetch(pathToFileURL(file).href)
  })
}
