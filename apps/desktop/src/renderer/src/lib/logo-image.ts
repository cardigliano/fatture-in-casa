// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

/**
 * Preparazione del logo prima del salvataggio: nel PDF è al massimo 200 × 52 punti, quindi un'immagine larga
 * 800 pixel è più che nitida anche in stampa. Le immagini PNG e JPEG più grandi si riducono qui, con il canvas del
 * browser, invece di essere rifiutate; gli SVG restano come sono (vettoriali, di solito leggeri).
 */

/** Limite del core per il logo salvato (company.setLogo). */
export const LOGO_MAX_BYTES = 512 * 1024
/** File accettati in ingresso, prima della riduzione. */
export const LOGO_MAX_INPUT_BYTES = 20 * 1024 * 1024
const MAX_WIDTH = 800
const MAX_HEIGHT = 400

export interface PreparedLogo {
  dataUrl: string
  /** Descrizione della riduzione, se c'è stata ("da 4,2 MB a 85 KB"). */
  reduced: string | null
}

/** Byte effettivi di un data URL in base64. */
export const dataUrlBytes = (url: string) => Math.floor(((url.length - url.indexOf(',') - 1) * 3) / 4)

export function formatBytes(n: number): string {
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`
  return `${(n / 1024 / 1024).toLocaleString('it-IT', { maximumFractionDigits: 1 })} MB`
}

function readAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error ?? new Error('Lettura non riuscita.'))
    reader.readAsDataURL(file)
  })
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () =>
      reject(new Error("Non riesco a leggere l'immagine: il file potrebbe essere danneggiato."))
    img.src = src
  })
}

/** Lancia un errore leggibile se il file non si può usare come logo. */
export async function prepareLogo(file: File): Promise<PreparedLogo> {
  const svg = file.type === 'image/svg+xml'
  if (!svg && file.type !== 'image/png' && file.type !== 'image/jpeg')
    throw new Error('Il logo deve essere un file PNG, JPEG o SVG.')
  if (file.size > LOGO_MAX_INPUT_BYTES)
    throw new Error(`Il file pesa ${formatBytes(file.size)}: scegli un'immagine sotto i 20 MB.`)
  const original = await readAsDataUrl(file)
  if (svg) {
    if (file.size > LOGO_MAX_BYTES)
      throw new Error(
        `L'SVG pesa ${formatBytes(file.size)}, oltre 512 KB: di solito contiene una foto incorporata. Esportalo di nuovo come SVG semplice, oppure come PNG.`,
      )
    return { dataUrl: original, reduced: null }
  }

  const img = await loadImage(original)
  const scale = Math.min(1, MAX_WIDTH / img.naturalWidth, MAX_HEIGHT / img.naturalHeight)
  // Già piccola e leggera: si tiene il file così com'è, senza ricomprimere.
  if (scale === 1 && file.size <= LOGO_MAX_BYTES) return { dataUrl: original, reduced: null }

  const width = Math.max(1, Math.round(img.naturalWidth * scale))
  const height = Math.max(1, Math.round(img.naturalHeight * scale))
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error("Non riesco a ridurre l'immagine.")
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(img, 0, 0, width, height)
  // PNG per tenere la trasparenza; se resta troppo pesante (foto), JPEG su fondo bianco.
  let dataUrl = canvas.toDataURL('image/png')
  if (dataUrlBytes(dataUrl) > LOGO_MAX_BYTES) {
    ctx.globalCompositeOperation = 'destination-over'
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, width, height)
    for (const quality of [0.9, 0.8, 0.7, 0.6]) {
      dataUrl = canvas.toDataURL('image/jpeg', quality)
      if (dataUrlBytes(dataUrl) <= LOGO_MAX_BYTES) break
    }
  }
  if (dataUrlBytes(dataUrl) > LOGO_MAX_BYTES)
    throw new Error("Non riesco a ridurre l'immagine sotto i 512 KB: prova con un logo più semplice.")
  const size = `da ${formatBytes(file.size)} a ${formatBytes(dataUrlBytes(dataUrl))}`
  return {
    dataUrl,
    reduced: scale < 1 ? `ridotto a ${width} × ${height} pixel (${size})` : `ricompresso (${size})`,
  }
}
