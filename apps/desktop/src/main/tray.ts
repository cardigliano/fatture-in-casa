// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { Menu, nativeImage, Tray } from 'electron'
import { loginItemEnabled, setLoginItem } from './autostart'
import { join } from 'node:path'

export function createTray(resources: string, showWindow: () => void, quit: () => void): Tray {
  // Su macOS un'immagine "Template" si adatta da sola a barra chiara e scura.
  const file = process.platform === 'darwin' ? 'trayTemplate.png' : 'tray.png'
  const image = nativeImage.createFromPath(join(resources, file))
  if (process.platform === 'darwin') image.setTemplateImage(true)
  const tray = new Tray(image)
  tray.setToolTip('Fatture in Casa')

  // Avvio al login su tutti i sistemi; su Linux con un file di autostart XDG.
  const build = () =>
    Menu.buildFromTemplate([
      { label: 'Apri Fatture in Casa', click: showWindow },
      { type: 'separator' },
      {
        label: 'Avvia al login',
        type: 'checkbox',
        checked: loginItemEnabled(),
        click: (item: Electron.MenuItem) => {
          setLoginItem(item.checked)
          tray.setContextMenu(build())
        },
      },
      { type: 'separator' },
      { label: 'Esci', click: quit },
    ])
  tray.setContextMenu(build())
  if (process.platform === 'win32') tray.on('click', showWindow)
  return tray
}
