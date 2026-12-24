// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { app, BrowserWindow, dialog, ipcMain, Notification, shell } from 'electron'
import { appendFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { registerAppScheme, serveApp } from './app-protocol'
import { APP_ORIGIN, isAppPage } from './app-url'
import { CoreHost } from './core-host'
import { DbKeyStore } from './db-key'
import { askForKey } from './unlock-window'
import { registerFileHandlers, renderPdf } from './files'
import { hardenWebContents } from './security'
import { createTray } from './tray'

// Interfaccia in italiano anche per i controlli nativi (date gg/mm/aaaa, correttore ortografico).
app.commandLine.appendSwitch('lang', 'it-IT')

const isDev = !app.isPackaged
const rendererUrl = process.env['ELECTRON_RENDERER_URL']
// Interfaccia da app://fic/ e non da file:// (app-protocol.ts); in sviluppo dal server di Vite.
registerAppScheme()

// Dati in una cartella dedicata; FIC_DATA_DIR permette ai test di usarne una temporanea.
if (process.env['FIC_DATA_DIR']) app.setPath('userData', process.env['FIC_DATA_DIR'])
const dataDir = app.getPath('userData')
const logDir = join(dataDir, 'logs')

function log(level: 'info' | 'error', message: string): void {
  const line = `${new Date().toISOString()} ${level.toUpperCase()} ${message}\n`
  ;(level === 'error' ? console.error : console.log)(line.trimEnd())
  try {
    appendFileSync(join(logDir, 'main.log'), line)
  } catch {
    // La cartella dei log può non esistere ancora al primo avvio.
  }
}

const resources = isDev ? join(import.meta.dirname, '../../build') : process.resourcesPath
const core = new CoreHost(
  log,
  (title, body) => {
    // Notifiche di sistema: esiti SdI, scarti, fatture ricevute. Un clic riapre la finestra.
    if (!Notification.isSupported()) return
    const n = new Notification({ title, body, silent: false })
    n.on('click', () => showWindow())
    n.show()
  },
  renderPdf,
)
let mainWindow: BrowserWindow | null = null
let quitting = false
// Avvio al login: l'app parte nella barra, senza aprire la finestra.
const startHidden =
  process.argv.includes('--hidden') ||
  (process.platform === 'darwin' && app.getLoginItemSettings().wasOpenedAtLogin)

/** Un file .ficbackup aperto con un doppio clic (o passato all'avvio): si propone il ripristino. */
const backupArg = (argv: string[]) => argv.find((a) => a.toLowerCase().endsWith('.ficbackup')) ?? null
let pendingBackup: string | null = backupArg(process.argv)
function openBackup(path: string): void {
  pendingBackup = path
  showWindow()
  if (mainWindow && !mainWindow.webContents.isLoading()) {
    mainWindow.webContents.send('app:open-backup', path)
    pendingBackup = null
  }
}
app.on('open-file', (event, path) => {
  // macOS: doppio clic su un file associato all'app.
  event.preventDefault()
  if (path.toLowerCase().endsWith('.ficbackup')) {
    if (app.isReady() && mainWindow) openBackup(path)
    else pendingBackup = path
  }
})

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', (_e, argv) => {
    const backup = backupArg(argv)
    if (backup) openBackup(backup)
    else showWindow()
  })
  hardenWebContents((url) => (rendererUrl ? url.startsWith(rendererUrl) : isAppPage(url)))
  void app.whenReady().then(start)
}

const keys = new DbKeyStore(dataDir, (m) => log('error', m))

async function start(): Promise<void> {
  mkdirSync(logDir, { recursive: true })
  if (!rendererUrl) serveApp(join(import.meta.dirname, '../renderer'))
  log('info', `Avvio Fatture in Casa ${app.getVersion()} (dati in ${dataDir})`)
  try {
    const loaded = keys.load()
    // Senza un portachiavi che protegga davvero la chiave serve la password dell'app.
    const dbKey =
      'key' in loaded
        ? loaded.key
        : await askForKey(keys, loaded.need, {
            rendererUrl,
            icon: join(resources, 'icon.png'),
            log: (m) => log('info', m),
          })
    await core.start({
      dbPath: join(dataDir, 'fatture-in-casa.db'),
      dbKey,
      dataDir,
      appVersion: app.getVersion(),
      lookupsSeedDir: isDev
        ? join(import.meta.dirname, '../../../../packages/core/resources/lookups')
        : join(process.resourcesPath, 'lookups'),
      lookupDownloads: process.env['FIC_OFFLINE'] !== '1',
      fakeServices: process.env['FIC_FAKE_SERVICES'] === '1',
    })
  } catch (err) {
    log('error', `Avvio non riuscito: ${String(err)}`)
    dialog.showErrorBox(
      'Fatture in Casa non si è avviata',
      `${err instanceof Error ? err.message : String(err)}\n\nI dettagli sono nel log in ${logDir}.`,
    )
    app.exit(1)
    return
  }

  ipcMain.on('core:connect', (event) => {
    if (event.sender !== mainWindow?.webContents) return
    core.connect(event.sender)
  })

  registerFileHandlers(() => mainWindow, log)
  // Dopo un ripristino da backup: l'app si riavvia e il core sostituisce i dati prima di aprirli.
  ipcMain.on('app:relaunch', (event) => {
    if (event.sender !== mainWindow?.webContents) return
    log('info', 'Riavvio richiesto (ripristino da backup).')
    quitting = true
    core.stop()
    app.relaunch()
    app.exit(0)
  })
  // Protezione della chiave dei dati, da Impostazioni › Sistema.
  ipcMain.handle('key:status', (event) => (event.sender === mainWindow?.webContents ? keys.status() : null))
  ipcMain.handle('key:set-password', (event, current: unknown, next: unknown) =>
    keyAction(event, () => keys.setPassword(typeof current === 'string' ? current : null, String(next))),
  )
  ipcMain.handle('key:use-os', (event, current: unknown) =>
    keyAction(event, () => keys.useOs(String(current))),
  )
  ipcMain.on('app:open-logs', (event) => {
    if (event.sender !== mainWindow?.webContents) return
    void shell.openPath(logDir)
  })
  createTray(resources, showWindow, quit)
  createWindow()

  app.on('activate', () => showWindow())
}

function keyAction(event: Electron.IpcMainInvokeEvent, fn: () => void): { ok: true } | { error: string } {
  if (event.sender !== mainWindow?.webContents) return { error: 'Richiesta non valida.' }
  try {
    fn()
    log('info', `Protezione della chiave dei dati cambiata: ${keys.status().mode}`)
    return { ok: true }
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) }
  }
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: 1024,
    minHeight: 680,
    show: false,
    title: 'Fatture in Casa',
    backgroundColor: '#ffffff',
    icon: join(resources, 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: true,
    },
  })
  mainWindow.once('ready-to-show', () => {
    if (!startHidden || pendingBackup) mainWindow?.show()
  })
  mainWindow.webContents.on('did-finish-load', () => {
    if (pendingBackup) {
      mainWindow?.webContents.send('app:open-backup', pendingBackup)
      pendingBackup = null
    }
  })
  // Chiudere la finestra non chiude l'app: resta nella barra per leggere la PEC.
  mainWindow.on('close', (event) => {
    if (!quitting) {
      event.preventDefault()
      mainWindow?.hide()
      closeNotice()
    }
  })
  mainWindow.on('closed', () => (mainWindow = null))

  if (isDev && rendererUrl) void mainWindow.loadURL(rendererUrl)
  else void mainWindow.loadURL(`${APP_ORIGIN}/index.html`)
}

/**
 * Linux: su GNOME senza l'estensione AppIndicator l'icona nella barra non si vede. Alla prima chiusura si dice
 * che l'app resta attiva e come riaprirla o chiuderla. Una volta sola per installazione.
 */
function closeNotice(): void {
  if (process.platform !== 'linux' || !Notification.isSupported()) return
  const flag = join(dataDir, '.avviso-chiusura-mostrato')
  if (existsSync(flag)) return
  writeFileSync(flag, new Date().toISOString())
  new Notification({
    title: 'Fatture in Casa resta attiva',
    body: "Continua a leggere la PEC e a fare i backup. La riapri dal menu delle applicazioni; per chiuderla del tutto usa «Esci» dall'icona nella barra o dal menu File.",
  }).show()
}

function showWindow(): void {
  if (!mainWindow) return createWindow()
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
}

function quit(): void {
  quitting = true
  app.quit()
}

app.on('before-quit', () => {
  quitting = true
  core.stop()
})
// Con il tray attivo l'app resta aperta anche senza finestre, su tutti i sistemi.
app.on('window-all-closed', () => {})
