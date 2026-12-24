// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { WrongPasswordError } from '@fic/core/key-protection'
import { app, BrowserWindow, ipcMain } from 'electron'
import { join } from 'node:path'
import { APP_ORIGIN } from './app-url'
import type { DbKeyStore, KeyNeed } from './db-key'

/**
 * Finestra della password dell'app: prima di avviare il core, quando la chiave del database è
 * protetta da password o va protetta la prima volta. Chiuderla senza password chiude l'app.
 */
export function askForKey(
  store: DbKeyStore,
  need: KeyNeed,
  options: { rendererUrl: string | undefined; icon: string; log: (m: string) => void },
): Promise<string> {
  return new Promise((resolve) => {
    let done = false
    let failures = 0
    const win = new BrowserWindow({
      width: 480,
      height: need === 'create' ? 620 : 460,
      resizable: false,
      maximizable: false,
      fullscreenable: false,
      show: false,
      title: 'Fatture in Casa',
      backgroundColor: '#ffffff',
      icon: options.icon,
      autoHideMenuBar: true,
      webPreferences: {
        preload: join(import.meta.dirname, '../preload/unlock.cjs'),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      },
    })
    const fromWin = (e: Electron.IpcMainInvokeEvent) => e.sender === win.webContents

    ipcMain.handle('unlock:info', (e) =>
      fromWin(e) ? { need, platform: process.platform, backend: store.status().backend } : null,
    )
    ipcMain.handle('unlock:submit', async (e, password: unknown) => {
      if (!fromWin(e) || typeof password !== 'string') return { error: 'Richiesta non valida.' }
      try {
        const key = need === 'create' ? store.create(password) : store.unlock(password)
        done = true
        resolve(key)
        cleanup()
        win.close()
        return { ok: true }
      } catch (err) {
        if (err instanceof WrongPasswordError) {
          // Una pausa crescente rende inutili i tentativi a raffica.
          failures++
          await new Promise((r) => setTimeout(r, Math.min(failures, 5) * 1000))
          options.log(`Password dell'app sbagliata (tentativo ${failures}).`)
          return { error: 'Password sbagliata.' }
        }
        return { error: err instanceof Error ? err.message : String(err) }
      }
    })
    const cleanup = () => {
      ipcMain.removeHandler('unlock:info')
      ipcMain.removeHandler('unlock:submit')
    }
    win.on('closed', () => {
      if (done) return
      cleanup()
      app.exit(0)
    })
    win.once('ready-to-show', () => win.show())
    if (options.rendererUrl) void win.loadURL(`${options.rendererUrl}/unlock.html`)
    else void win.loadURL(`${APP_ORIGIN}/unlock.html`)
  })
}
