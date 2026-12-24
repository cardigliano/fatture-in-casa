// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import vue from '@vitejs/plugin-vue'
import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [vue()],
  resolve: { alias: { '@': resolve(import.meta.dirname, 'src/renderer/src') } },
  test: {
    environment: 'jsdom',
    include: ['src/renderer/**/*.test.ts', 'src/main/**/*.test.ts'],
  },
})
