// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import tailwindcss from '@tailwindcss/vite'
import vue from '@vitejs/plugin-vue'
import { defineConfig, loadEnv } from 'electron-vite'
import { resolve } from 'node:path'
import { thirdPartyNotices } from './third-party-notices'

// I pacchetti del monorepo sono sorgenti TypeScript: vanno inclusi nel bundle, non esternalizzati.
const workspace = { exclude: ['@fic/core', '@fic/shared'] }

/**
 * Affiliate Key di SumUp e identificativo a cui è associata: dall'ambiente o da apps/desktop/.env.local (fuori da
 * git). Senza, l'app chiede entrambi all'utente. Istruzioni in SVILUPPO.md.
 */
function sumUpAffiliate(mode: string): { appId: string; key: string } | null {
  const env = loadEnv(mode, import.meta.dirname, 'FIC_SUMUP_')
  const appId = env['FIC_SUMUP_APP_ID']?.trim()
  const key = env['FIC_SUMUP_AFFILIATE_KEY']?.trim()
  if (appId && key) return { appId, key }
  if (appId || key)
    throw new Error('FIC_SUMUP_APP_ID e FIC_SUMUP_AFFILIATE_KEY vanno impostate insieme (vedi SVILUPPO.md).')
  console.warn("Build senza Affiliate Key di SumUp: l'app la chiederà all'utente (vedi SVILUPPO.md).")
  return null
}

export default defineConfig(({ mode }) => ({
  main: {
    define: { __FIC_SUMUP_AFFILIATE__: JSON.stringify(sumUpAffiliate(mode)) },
    plugins: [thirdPartyNotices.collector('main')],
    build: {
      externalizeDeps: workspace,
      rollupOptions: {
        input: {
          index: resolve(import.meta.dirname, 'src/main/index.ts'),
          'core-process': resolve(import.meta.dirname, 'src/core-process/index.ts'),
        },
      },
    },
  },
  preload: {
    plugins: [thirdPartyNotices.collector('preload')],
    build: {
      externalizeDeps: workspace,
      rollupOptions: {
        // index: finestra principale; unlock: finestra della password dell'app.
        input: {
          index: resolve(import.meta.dirname, 'src/preload/index.ts'),
          unlock: resolve(import.meta.dirname, 'src/preload/unlock.ts'),
        },
        // Il preload gira in sandbox: deve essere un unico file CommonJS.
        output: { format: 'cjs', entryFileNames: '[name].cjs' },
      },
    },
  },
  renderer: {
    resolve: { alias: { '@': resolve(import.meta.dirname, 'src/renderer/src') } },
    plugins: [vue(), tailwindcss(), thirdPartyNotices.emitter()],
    build: {
      rollupOptions: {
        input: {
          index: resolve(import.meta.dirname, 'src/renderer/index.html'),
          unlock: resolve(import.meta.dirname, 'src/renderer/unlock.html'),
        },
      },
    },
  },
}))
