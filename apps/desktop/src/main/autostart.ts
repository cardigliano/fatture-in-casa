// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { app } from 'electron'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/**
 * Avvio al login, nascosto nella barra. macOS e Windows: le impostazioni di login del sistema.
 * Linux: `setLoginItemSettings` non funziona; si scrive un file .desktop in ~/.config/autostart (specifica XDG
 * Autostart, rispettata da GNOME, KDE, XFCE, Cinnamon).
 */

const linuxFile = () =>
  join(process.env['XDG_CONFIG_HOME'] || join(homedir(), '.config'), 'autostart', 'fatture-in-casa.desktop')

/** Riga Exec di un file .desktop: argomenti con spazi tra virgolette (specifica Desktop Entry). */
function execLine(): string {
  const q = (s: string) => (/[\s"\\$`]/.test(s) ? `"${s.replace(/(["\\$`])/g, '\\$1')}"` : s)
  // Il pacchetto deb e rpm crea /usr/bin/fatture-in-casa: resta valido anche se cambia la cartella di installazione.
  const bin =
    app.isPackaged && existsSync('/usr/bin/fatture-in-casa') ? '/usr/bin/fatture-in-casa' : process.execPath
  const args = app.isPackaged ? [] : [app.getAppPath()]
  return [bin, ...args, '--hidden'].map(q).join(' ')
}

export function loginItemEnabled(): boolean {
  if (process.platform === 'linux') return existsSync(linuxFile())
  return app.getLoginItemSettings().openAtLogin
}

export function setLoginItem(enabled: boolean): void {
  if (process.platform !== 'linux') {
    // macOS: all'avvio da login lo dice wasOpenedAtLogin; Windows: l'argomento --hidden.
    app.setLoginItemSettings({ openAtLogin: enabled, args: ['--hidden'] })
    return
  }
  const file = linuxFile()
  if (!enabled) {
    rmSync(file, { force: true })
    return
  }
  mkdirSync(join(file, '..'), { recursive: true })
  writeFileSync(
    file,
    [
      '[Desktop Entry]',
      'Type=Application',
      'Name=Fatture in Casa',
      'Comment=Legge la PEC e fa i backup anche a finestra chiusa',
      `Exec=${execLine()}`,
      'Icon=fatture-in-casa',
      'Terminal=false',
      'X-GNOME-Autostart-enabled=true',
      '',
    ].join('\n'),
  )
}
