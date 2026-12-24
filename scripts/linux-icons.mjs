// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

// Genera le icone Linux (build/icons/NxN.png, misure standard del tema hicolor) da build/icon.png, con il
// ridimensionamento di Electron. Da rilanciare quando cambia il logo:
//   xvfb-run -a node_modules/.bin/electron scripts/linux-icons.mjs   (o senza xvfb-run con un display)
import { app, nativeImage } from 'electron'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const build = join(import.meta.dirname, '../apps/desktop/build')
void app.whenReady().then(() => {
  const source = nativeImage.createFromPath(join(build, 'icon.png'))
  if (source.isEmpty()) throw new Error('build/icon.png non trovato')
  mkdirSync(join(build, 'icons'), { recursive: true })
  for (const size of [16, 24, 32, 48, 64, 128, 256, 512]) {
    const png = source.resize({ width: size, height: size, quality: 'best' }).toPNG()
    writeFileSync(join(build, 'icons', `${size}x${size}.png`), png)
  }
  app.quit()
})
