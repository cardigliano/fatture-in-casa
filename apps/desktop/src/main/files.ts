// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { app, BrowserWindow, dialog, ipcMain, session, shell, type IpcMainInvokeEvent } from 'electron'
import { randomUUID } from 'node:crypto'
import { unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'

/**
 * Salvataggio di XML e PDF scelti dall'utente. Il PDF nasce da una pagina HTML del core, stampata da Chromium
 * in una finestra nascosta: senza script, senza rete (sono ammessi solo il file temporaneo e i data URL), in
 * una sessione in memoria separata da quella dell'app.
 */

/** original: file binario (p7m o XML così com'è arrivato), con content in base64. */
export type SaveRequest = { kind: 'xml' | 'pdf' | 'original'; fileName: string; content: string }
export type SaveResult = { path: string | null } | { error: string }

const MAX_CONTENT = 20 * 1024 * 1024
const FILTERS = {
  xml: [{ name: 'Fattura elettronica XML', extensions: ['xml'] }],
  pdf: [{ name: 'Documento PDF', extensions: ['pdf'] }],
  original: [{ name: 'Fattura elettronica', extensions: ['xml', 'p7m'] }],
}
const OPEN_FILTERS = {
  invoices: [{ name: 'Fatture elettroniche (XML, p7m, zip)', extensions: ['xml', 'p7m', 'zip'] }],
  contacts: [{ name: 'Fogli di calcolo (CSV, Excel)', extensions: ['csv', 'xlsx', 'txt'] }],
  receipt: [{ name: 'Ricevuta dello SdI (XML o p7m)', extensions: ['xml', 'p7m'] }],
  certificate: [{ name: 'Certificato (cer, pem, crt)', extensions: ['cer', 'pem', 'crt'] }],
  backup: [{ name: 'Backup di Fatture in Casa', extensions: ['ficbackup'] }],
  folder: [],
  'invoice-folder': [],
}
const OPEN_TITLES = {
  invoices: 'Scegli le fatture da importare',
  contacts: 'Scegli il file delle anagrafiche',
  receipt: 'Scegli la ricevuta scaricata dal portale',
  certificate: 'Scegli il certificato SanitelCF',
  backup: 'Scegli il file di backup',
  folder: 'Scegli la cartella dei backup',
  'invoice-folder': 'Scegli la cartella con le fatture (anche nelle sottocartelle)',
}
/** Dove salvare i file che scrive il core (archivio per un altro computer, pacchetto del commercialista). */
const SAVE_TARGETS = {
  transfer: {
    title: "Salva l'archivio per il nuovo computer",
    filters: [{ name: 'Backup di Fatture in Casa', extensions: ['ficbackup'] }],
  },
  accountant: {
    title: 'Salva il pacchetto per il commercialista',
    filters: [{ name: 'Archivio ZIP', extensions: ['zip'] }],
  },
} as const

let lastDir: string | null = null
/** Solo i file salvati o scelti in questa sessione, e i backup, si possono mostrare nella cartella. */
const saved = new Set<string>()
const revealable = (path: string) => saved.has(path) || /\.(ficbackup|zip)$/i.test(path)
const allowedUrls = new Set<string>()
let pdfSessionReady = false

function pdfSession(): Electron.Session {
  const ses = session.fromPartition('fic-pdf')
  if (!pdfSessionReady) {
    ses.webRequest.onBeforeRequest((details, callback) => {
      const ok = details.url.startsWith('data:') || allowedUrls.has(details.url)
      callback({ cancel: !ok })
    })
    ses.setPermissionRequestHandler((_wc, _p, callback) => callback(false))
    pdfSessionReady = true
  }
  return ses
}

/**
 * Testo del piè di pagina che la pagina chiede (core: PDF_FOOTER_META in pdf/document-html.ts), per esempio
 * "Generato con Fatture in Casa"; null se non c'è.
 */
function footerText(html: string): string | null {
  const m = /<meta name="fic-pdf-footer" content="([^"<>]{1,120})">/.exec(html)
  return m?.[1] ?? null
}

const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** Piè di pagina di ogni pagina: il testo a sinistra (se c'è), il numero di pagina a destra. */
function footerTemplate(text: string | null): string {
  return (
    '<div style="width:100%;font:7px system-ui,sans-serif;color:#6b7280;padding:0 15mm;display:flex;justify-content:space-between">' +
    `<span>${text ? escapeHtml(text) : ''}</span>` +
    '<span><span class="pageNumber"></span> / <span class="totalPages"></span></span></div>'
  )
}

export async function renderPdf(html: string): Promise<Buffer> {
  const file = join(app.getPath('temp'), `fic-pdf-${randomUUID()}.html`)
  const url = pathToFileURL(file).href
  await writeFile(file, html, 'utf8')
  allowedUrls.add(url)
  const win = new BrowserWindow({
    show: false,
    width: 794,
    height: 1123,
    webPreferences: {
      session: pdfSession(),
      sandbox: true,
      javascript: false,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  })
  try {
    await win.loadURL(url)
    return await win.webContents.printToPDF({
      pageSize: 'A4',
      printBackground: true,
      preferCSSPageSize: true,
      displayHeaderFooter: true,
      headerTemplate: '<span></span>',
      footerTemplate: footerTemplate(footerText(html)),
    })
  } finally {
    allowedUrls.delete(url)
    win.destroy()
    await unlink(file).catch(() => {})
  }
}

// Caratteri vietati nei nomi di file su Windows e macOS, più i caratteri di controllo.
// eslint-disable-next-line no-control-regex
const UNSAFE_FILE_CHARS = /[\\/:*?"<>|\u0000-\u001f]/g

function cleanFileName(name: string, kind: SaveRequest['kind']): string {
  const base = basename(name).replace(UNSAFE_FILE_CHARS, '').slice(0, 150) || 'documento'
  if (kind === 'original') return base
  return base.toLowerCase().endsWith(`.${kind}`) ? base : `${base}.${kind}`
}

function isSaveRequest(v: unknown): v is SaveRequest {
  const r = v as SaveRequest
  return (
    typeof r === 'object' &&
    r !== null &&
    (r.kind === 'xml' || r.kind === 'pdf' || r.kind === 'original') &&
    typeof r.fileName === 'string' &&
    typeof r.content === 'string' &&
    r.content.length <= MAX_CONTENT
  )
}

export function registerFileHandlers(
  getWindow: () => BrowserWindow | null,
  log: (level: 'info' | 'error', msg: string) => void,
): void {
  const fromApp = (event: IpcMainInvokeEvent) => event.sender === getWindow()?.webContents

  ipcMain.handle('files:save', async (event, req: unknown): Promise<SaveResult> => {
    const win = getWindow()
    if (!fromApp(event) || !win || !isSaveRequest(req)) return { error: 'Richiesta non valida.' }
    const fileName = cleanFileName(req.fileName, req.kind)
    const { canceled, filePath } = await dialog.showSaveDialog(win, {
      title: req.kind === 'pdf' ? 'Salva il PDF' : "Salva l'XML",
      defaultPath: join(lastDir ?? app.getPath('documents'), fileName),
      filters: FILTERS[req.kind],
    })
    if (canceled || !filePath) return { path: null }
    try {
      const bytes =
        req.kind === 'pdf'
          ? await renderPdf(req.content)
          : req.kind === 'original'
            ? Buffer.from(req.content, 'base64')
            : Buffer.from(req.content, 'utf8')
      await writeFile(filePath, bytes)
      lastDir = dirname(filePath)
      saved.add(filePath)
      return { path: filePath }
    } catch (err) {
      log('error', `Salvataggio di ${fileName} non riuscito: ${String(err)}`)
      return {
        error: `Non sono riuscito a salvare il file: ${err instanceof Error ? err.message : String(err)}`,
      }
    }
  })

  // Scelta dei file da importare: il core li legge dal disco (uno zip può pesare centinaia di MB).
  ipcMain.handle('files:pick', async (event, kind: unknown): Promise<string[]> => {
    const win = getWindow()
    if (!fromApp(event) || !win || !(typeof kind === 'string' && Object.hasOwn(OPEN_TITLES, kind))) return []
    const { canceled, filePaths } = await dialog.showOpenDialog(win, {
      title: OPEN_TITLES[kind as keyof typeof OPEN_TITLES],
      defaultPath: lastDir ?? app.getPath('documents'),
      properties:
        kind === 'invoices'
          ? ['openFile', 'multiSelections']
          : kind === 'folder'
            ? ['openDirectory', 'createDirectory']
            : kind === 'invoice-folder'
              ? ['openDirectory']
              : ['openFile'],
      filters: OPEN_FILTERS[kind as keyof typeof OPEN_FILTERS],
    })
    if (canceled) return []
    if (filePaths[0])
      lastDir = kind === 'folder' || kind === 'invoice-folder' ? filePaths[0] : dirname(filePaths[0])
    for (const p of filePaths) saved.add(p)
    return filePaths
  })

  // Percorso di un file che scriverà il core: solo dal dialogo di sistema, mai scelto dalla pagina.
  ipcMain.handle('files:choose-save', async (event, kind: unknown, name: unknown): Promise<string | null> => {
    const win = getWindow()
    if (!fromApp(event) || !win || !(typeof kind === 'string' && Object.hasOwn(SAVE_TARGETS, kind)))
      return null
    const target = SAVE_TARGETS[kind as keyof typeof SAVE_TARGETS]
    const fileName = cleanFileName(typeof name === 'string' ? name : 'fatture-in-casa', 'original')
    const { canceled, filePath } = await dialog.showSaveDialog(win, {
      title: target.title,
      defaultPath: join(lastDir ?? app.getPath('documents'), fileName),
      filters: target.filters.map((f) => ({ name: f.name, extensions: [...f.extensions] })),
    })
    if (canceled || !filePath) return null
    lastDir = dirname(filePath)
    saved.add(filePath)
    return filePath
  })

  ipcMain.on('files:show', (event, path: unknown) => {
    if (event.sender !== getWindow()?.webContents) return
    if (typeof path === 'string' && revealable(path)) shell.showItemInFolder(path)
  })
}
