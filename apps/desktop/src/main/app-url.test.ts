// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { isAppPage, resolveAppFile } from './app-url'

const root = join('/opt', 'app', 'renderer')

describe('resolveAppFile', () => {
  it('serve i file della cartella, anche nelle sottocartelle', () => {
    expect(resolveAppFile(root, 'app://fic/index.html')).toBe(join(root, 'index.html'))
    expect(resolveAppFile(root, 'app://fic/assets/index-abc.js')).toBe(join(root, 'assets', 'index-abc.js'))
    expect(resolveAppFile(root, 'app://fic/index.html#/fatture?x=1')).toBe(join(root, 'index.html'))
    expect(resolveAppFile(root, 'app://fic/assets/inter%20var.woff2')).toBe(
      join(root, 'assets', 'inter var.woff2'),
    )
  })

  it('non esce dalla cartella', () => {
    // Il parser degli URL toglie già i ".." in chiaro o codificati come %2e: si resta nella cartella.
    expect(resolveAppFile(root, 'app://fic/../main/index.js')).toBe(join(root, 'main', 'index.js'))
    expect(resolveAppFile(root, 'app://fic/%2e%2e/main/index.js')).toBe(join(root, 'main', 'index.js'))
    expect(resolveAppFile(root, 'app://fic/assets/..%2F..%2F..%2Fetc%2Fpasswd')).toBeNull()
    expect(resolveAppFile(root, 'app://fic/..%5C..%5Cmain%5Cindex.js')).toBe(
      // Su Linux e macOS la barra rovesciata è un carattere del nome; su Windows separa le cartelle ed esce.
      process.platform === 'win32' ? null : join(root, '..\\..\\main\\index.js'),
    )
    expect(resolveAppFile(root, 'app://fic/')).toBeNull()
    expect(resolveAppFile(root, 'app://fic/%E0%A4%A')).toBeNull()
  })

  it('solo app://fic', () => {
    expect(resolveAppFile(root, 'app://altro/index.html')).toBeNull()
    expect(resolveAppFile(root, 'file:///opt/app/renderer/index.html')).toBeNull()
    expect(resolveAppFile(root, 'non è un indirizzo')).toBeNull()
  })
})

describe('isAppPage', () => {
  it('riconosce le pagine dell’app e nient’altro', () => {
    expect(isAppPage('app://fic/index.html#/impostazioni')).toBe(true)
    expect(isAppPage('app://fic.esempio.it/index.html')).toBe(false)
    expect(isAppPage('file:///home/utente/pagina.html')).toBe(false)
    expect(isAppPage('https://esempio.it/')).toBe(false)
  })
})
