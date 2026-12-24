// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { isAbsolute, join, relative, sep } from 'node:path'

/** Schema e host da cui si serve l'interfaccia (app-protocol.ts). */
export const APP_SCHEME = 'app'
export const APP_HOST = 'fic'
export const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`

/** Vero per una pagina dell'interfaccia servita dall'app (non per un file qualsiasi del disco). */
export function isAppPage(url: string): boolean {
  return url.startsWith(`${APP_ORIGIN}/`)
}

/** Percorso del file servito per un indirizzo app://fic/…, o null se esce dalla cartella o non è dell'app. */
export function resolveAppFile(rootDir: string, url: string): string | null {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  if (parsed.protocol !== `${APP_SCHEME}:` || parsed.host !== APP_HOST) return null
  let pathname: string
  try {
    pathname = decodeURIComponent(parsed.pathname)
  } catch {
    return null
  }
  const file = join(rootDir, pathname)
  const rel = relative(rootDir, file)
  if (rel === '' || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return null
  return file
}
