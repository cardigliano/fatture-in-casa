// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

// Esegue uno script Node con il runtime di Electron (ELECTRON_RUN_AS_NODE), così il modulo nativo
// SQLite (better-sqlite3 → better-sqlite3-multiple-ciphers) compilato per Electron funziona anche nei test.
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const electron = require('electron')
const child = spawn(electron, process.argv.slice(2), {
  stdio: 'inherit',
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
})
child.on('exit', (code, signal) => process.exit(signal ? 1 : (code ?? 1)))
