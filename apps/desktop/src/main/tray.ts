// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { Menu, nativeImage, Tray } from 'electron'
import { loginItemEnabled, setLoginItem } from './autostart'
import { join } from 'node:path'

/** Restituisce la funzione che ridisegna il menu, da chiamare quando il blocco si attiva o si spegne. */
export function createTray(
  resources: string,
  actions: { showWindow: () => void; quit: () => void; lock: () => void; canLock: () => boolean },
): () => void {
  const { showWindow, quit, lock, canLock } = actions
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
      ...(canLock() ? [{ label: 'Blocca ora', click: lock }] : []),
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
  const refresh = () => tray.setContextMenu(build())
  refresh()
  if (process.platform === 'win32') tray.on('click', showWindow)
  return refresh
}
