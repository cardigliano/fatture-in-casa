// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { WrongPasswordError } from '@fic/core/key-protection'
import { BrowserWindow, ipcMain, systemPreferences } from 'electron'
import { join } from 'node:path'
import { APP_ORIGIN } from './app-url'
import type { DbKeyStore, KeyNeed } from './db-key'

/**
 * Finestra della password dell'app: prima di avviare il core, quando la chiave del database è protetta da password
 * o va protetta la prima volta, e quando l'app si blocca. Ce n'è al massimo una aperta.
 */
export interface UnlockWindow {
  /** La chiave del database; null se la finestra si chiude senza sbloccare. */
  key: Promise<string | null>
  focus(): void
}

export function openUnlockWindow(
  store: DbKeyStore,
  need: KeyNeed,
  options: {
    rendererUrl: string | undefined
    icon: string
    log: (m: string) => void
    /** L'app è già avviata e si è bloccata. */
    locked: boolean
    /** Chiedere l'impronta appena la finestra si apre (l'utente è davanti al computer). */
    touchIdNow: boolean
  },
): UnlockWindow {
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
  const fromWin = (e: Electron.IpcMainInvokeEvent) => !win.isDestroyed() && e.sender === win.webContents
  const touchId = () => {
    const s = store.status().touchId
    return need === 'unlock' && s.available && s.enabled
  }

  const key = new Promise<string | null>((resolve) => {
    let failures = 0
    const finish = (value: string) => {
      resolve(value)
      // Prima la risposta alla pagina, poi la chiusura.
      setImmediate(() => win.close())
      return { ok: true }
    }

    ipcMain.handle('unlock:info', (e) =>
      fromWin(e)
        ? {
            need,
            platform: process.platform,
            backend: store.status().backend,
            locked: options.locked,
            touchId: touchId(),
            touchIdNow: options.touchIdNow && touchId(),
          }
        : null,
    )
    ipcMain.handle('unlock:submit', async (e, password: unknown) => {
      if (!fromWin(e) || typeof password !== 'string') return { error: 'Richiesta non valida.' }
      try {
        return finish(need === 'create' ? store.create(password) : store.unlock(password))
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
    ipcMain.handle('unlock:touch-id', async (e) => {
      if (!fromWin(e) || !touchId()) return { error: 'Touch ID non è disponibile: usa la password.' }
      try {
        // macOS scrive: "Fatture in Casa" sta cercando di…
        await systemPreferences.promptTouchID('sbloccare i tuoi dati')
      } catch {
        return { error: 'Impronta non riconosciuta o richiesta annullata: riprova o usa la password.' }
      }
      // Finestra chiusa mentre macOS chiedeva l'impronta: l'app resta bloccata.
      if (win.isDestroyed()) return { error: 'Richiesta annullata.' }
      try {
        return finish(store.unlockAfterTouchId())
      } catch (err) {
        options.log(`Sblocco con Touch ID non riuscito: ${String(err)}`)
        return { error: 'Il portachiavi non ha restituito la chiave: usa la password.' }
      }
    })
    win.on('closed', () => {
      for (const channel of ['unlock:info', 'unlock:submit', 'unlock:touch-id'])
        ipcMain.removeHandler(channel)
      resolve(null)
    })
  })
  // Blocco per inattività: la finestra compare senza rubare il fuoco ad altre app.
  win.once('ready-to-show', () => (options.locked && !options.touchIdNow ? win.showInactive() : win.show()))
  if (options.rendererUrl) void win.loadURL(`${options.rendererUrl}/unlock.html`)
  else void win.loadURL(`${APP_ORIGIN}/unlock.html`)

  return {
    key,
    focus: () => {
      if (win.isDestroyed()) return
      if (win.isMinimized()) win.restore()
      win.show()
      win.focus()
    },
  }
}
