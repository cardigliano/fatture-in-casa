// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { contextBridge, ipcRenderer } from 'electron'
import type { FicUnlockApi, UnlockInfo } from './api'

/** Ponte della finestra della password dell'app: solo tre chiamate, nessun accesso al core. */
const api: FicUnlockApi = {
  info: () => ipcRenderer.invoke('unlock:info') as Promise<UnlockInfo>,
  submit: (password) =>
    ipcRenderer.invoke('unlock:submit', password) as Promise<{ ok: true } | { error: string }>,
  touchId: () => ipcRenderer.invoke('unlock:touch-id') as Promise<{ ok: true } | { error: string }>,
}
contextBridge.exposeInMainWorld('ficUnlock', api)
