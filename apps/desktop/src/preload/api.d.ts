// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import type { RpcError } from '@fic/shared'

/** Esito di una chiamata al core: un oggetto semplice, perché passa per contextBridge. */
export type CallResult = { result: unknown } | { error: RpcError }

/** API esposta dal preload su window.fic. */
/** original: file binario così com'è arrivato, content in base64. */
export type SaveRequest = { kind: 'xml' | 'pdf' | 'original'; fileName: string; content: string }
/** path null: l'utente ha annullato il salvataggio. */
export type SaveResult = { path: string | null } | { error: string }

/** Finestra della password dell'app: window.ficUnlock. */
export interface UnlockInfo {
  need: 'create' | 'unlock'
  platform: string
  backend: string | null
  /** L'app è già avviata e si è bloccata (inattività o "Blocca ora"). */
  locked: boolean
  touchId: boolean
  /** Chiedere subito l'impronta, senza aspettare un clic. */
  touchIdNow: boolean
}
export interface FicUnlockApi {
  info(): Promise<UnlockInfo>
  submit(password: string): Promise<{ ok: true } | { error: string }>
  touchId(): Promise<{ ok: true } | { error: string }>
}

export interface KeyProtectionStatus {
  mode: 'os' | 'password' | 'none' | null
  osAvailable: boolean
  backend: string | null
  touchId: { available: boolean; enabled: boolean }
  /** Minuti di inattività dopo i quali l'app si blocca; null = mai. */
  autoLockMinutes: number | null
}

export interface FicApi {
  platform: string
  call(method: string, params: unknown): Promise<CallResult>
  /** Chiede dove salvare e scrive il file. Per i PDF content è la pagina HTML da stampare. */
  saveFile(req: SaveRequest): Promise<SaveResult>
  /** Mostra nella cartella un file salvato o scelto in questa sessione, o un file di backup. */
  showInFolder(path: string): void
  /** Dialogo di sistema per scegliere file (o una cartella, con 'folder'); [] se annullato. */
  pickFiles(
    kind: 'invoices' | 'contacts' | 'receipt' | 'certificate' | 'backup' | 'folder' | 'invoice-folder',
  ): Promise<string[]>
  /** Dialogo "Salva con nome" per un file che scriverà il core; null se annullato. */
  chooseSavePath(kind: 'transfer' | 'accountant', defaultName: string): Promise<string | null>
  /** Riavvia l'app (dopo aver preparato un ripristino). */
  relaunch(): void
  /** Apre la cartella dei log nel Finder o in Esplora risorse. */
  openLogs(): void
  /** Protezione della chiave dei dati: portachiavi del sistema o password dell'app. */
  keyProtection: {
    status(): Promise<KeyProtectionStatus>
    setPassword(current: string | null, next: string): Promise<{ ok: true } | { error: string }>
    useOs(current: string): Promise<{ ok: true } | { error: string }>
    setTouchId(enabled: boolean, password: string): Promise<{ ok: true } | { error: string }>
    setAutoLock(minutes: number | null): Promise<{ ok: true } | { error: string }>
    lockNow(): void
  }
  /** Un file di backup aperto con un doppio clic: la pagina propone il ripristino. */
  onOpenBackup(listener: (path: string) => void): void
  /** Percorso sul disco di un file trascinato nella finestra. */
  pathForFile(file: File): string
}

declare global {
  interface Window {
    fic: FicApi
  }
}
