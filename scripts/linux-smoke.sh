#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
# SPDX-License-Identifier: GPL-3.0-only

# Prova di avvio dell'app installata da un pacchetto deb o rpm (CI, job linux-install). Nel container gira come
# root senza portachiavi: --no-sandbox (Chromium non usa la sandbox da root) e FIC_UNPROTECTED_KEY=1.
set -euo pipefail

test -x /usr/bin/fatture-in-casa
test -f /usr/share/applications/fatture-in-casa.desktop
test -f /usr/share/icons/hicolor/512x512/apps/fatture-in-casa.png
grep -q 'StartupWMClass=fatture-in-casa' /usr/share/applications/fatture-in-casa.desktop

export FIC_DATA_DIR=/tmp/fic-smoke FIC_UNPROTECTED_KEY=1 FIC_FAKE_SERVICES=1 FIC_OFFLINE=1
rm -rf "$FIC_DATA_DIR"
xvfb-run -a timeout 60 /usr/bin/fatture-in-casa --no-sandbox > /tmp/fic-smoke.out 2>&1 &
for _ in $(seq 1 45); do
  if grep -q 'Avvio non riuscito' "$FIC_DATA_DIR/logs/main.log" 2>/dev/null; then break; fi
  # Il core ha aperto il database e caricato i dati pubblici inclusi: l'app è partita davvero.
  if grep -q 'caricata la copia inclusa' "$FIC_DATA_DIR/logs/main.log" 2>/dev/null; then
    echo "App avviata:"; cat "$FIC_DATA_DIR/logs/main.log"
    pkill -f /opt/ || true
    exit 0
  fi
  sleep 1
done
echo "L'app non si è avviata. Log:"
cat "$FIC_DATA_DIR/logs/main.log" 2>/dev/null || true
cat /tmp/fic-smoke.out
exit 1
