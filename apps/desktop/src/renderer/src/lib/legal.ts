// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

/** Dati legali mostrati nell'app: titolare, licenza (GPL-3.0-only) e dove trovare il codice sorgente. */
export const COPYRIGHT = '© 2026 Alfredo Cardigliano'
export const SOURCE_URL = 'https://github.com/cardigliano/fatture-in-casa'

/** Testo della licenza (file LICENSE del progetto), in un pezzo a parte caricato solo quando serve. */
export async function loadLicense(): Promise<string> {
  return (await import('../../../../../../LICENSE?raw')).default
}

/**
 * Avvisi sui componenti di terze parti: li scrive il build (third-party-notices.ts) accanto all'interfaccia.
 * Con `pnpm dev` il file non c'è e il server risponde con la pagina dell'app.
 */
export async function loadThirdPartyNotices(): Promise<string> {
  const res = await fetch('/third-party-notices.txt')
  if (!res.ok || !res.headers.get('content-type')?.startsWith('text/plain')) {
    throw new Error("Gli avvisi si generano con la compilazione dell'app: non sono disponibili in sviluppo.")
  }
  return res.text()
}
