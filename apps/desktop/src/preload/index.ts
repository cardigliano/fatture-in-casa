// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { RpcResponse } from '@fic/shared'
import type { CallResult, FicApi, SaveResult } from './api'

/**
 * Ponte fra interfaccia e core. La pagina non vede Electron né Node: solo window.fic.call().
 * Il preload chiede al processo principale una porta diretta verso il core e vi inoltra le chiamate.
 */
type Pending = { resolve: (v: CallResult) => void }
const pending = new Map<number, Pending>()
const queue: { id: number; method: string; params: unknown }[] = []
let port: MessagePort | null = null
let nextId = 1

ipcRenderer.on('core:port', (event) => {
  const p = event.ports[0]
  if (!p) return
  port = p
  port.onmessage = (e: MessageEvent<RpcResponse>) => {
    const res = e.data
    const entry = pending.get(res.id)
    if (!entry) return
    pending.delete(res.id)
    entry.resolve('error' in res ? { error: res.error } : { result: res.result })
  }
  for (const msg of queue.splice(0)) port.postMessage(msg)
})
ipcRenderer.send('core:connect')

const api: FicApi = {
  platform: process.platform,
  call(method, params) {
    return new Promise((resolve) => {
      const id = nextId++
      pending.set(id, { resolve })
      const msg = { id, method, params }
      if (port) port.postMessage(msg)
      else queue.push(msg)
    })
  },
  async saveFile(req) {
    try {
      return (await ipcRenderer.invoke('files:save', {
        kind: req.kind,
        fileName: req.fileName,
        content: req.content,
      })) as SaveResult
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) }
    }
  },
  showInFolder(path) {
    ipcRenderer.send('files:show', path)
  },
  async pickFiles(kind) {
    return (await ipcRenderer.invoke('files:pick', kind)) as string[]
  },
  async chooseSavePath(kind, defaultName) {
    return (await ipcRenderer.invoke('files:choose-save', kind, defaultName)) as string | null
  },
  relaunch() {
    ipcRenderer.send('app:relaunch')
  },
  openLogs() {
    ipcRenderer.send('app:open-logs')
  },
  keyProtection: {
    status: () => ipcRenderer.invoke('key:status'),
    setPassword: (current, next) => ipcRenderer.invoke('key:set-password', current, next),
    useOs: (current) => ipcRenderer.invoke('key:use-os', current),
    setTouchId: (enabled, password) => ipcRenderer.invoke('key:set-touch-id', enabled, password),
    setAutoLock: (minutes) => ipcRenderer.invoke('lock:set-auto', minutes),
    lockNow: () => ipcRenderer.send('lock:now'),
  },
  onOpenBackup(listener) {
    ipcRenderer.on('app:open-backup', (_e, path: unknown) => {
      if (typeof path === 'string') listener(path)
    })
  },
  pathForFile(file) {
    return webUtils.getPathForFile(file)
  },
}

contextBridge.exposeInMainWorld('fic', api)
