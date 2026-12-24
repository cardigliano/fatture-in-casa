// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    // I runner Windows della CI sono lenti (validazione XSD in WebAssembly, SQLite cifrato su disco): un test
    // che in locale dura un secondo lì può superare i 5 secondi predefiniti.
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
})
