#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
# SPDX-License-Identifier: GPL-3.0-only

# Esegue in locale, su un Mac, i passi di .github/workflows/ci.yml (tranne l'app su Windows). Si ferma al primo
# errore. Se cambia ci.yml va aggiornato anche questo script.
#   scripts/ci-local.sh            controlli: audit, lint, formato, tipi, test unitari
#   scripts/ci-local.sh mac        end-to-end, installer e prova dell'app impacchettata su macOS
#   scripts/ci-local.sh linux      gli stessi passi in un container, con i pacchetti deb e rpm
#   scripts/ci-local.sh installa   installazione dei pacchetti sulle distribuzioni supportate (dopo "linux")
#   scripts/ci-local.sh tutto      tutti i passi, in quest'ordine
# Docker serve per "linux", "installa" e i test PEC: senza Docker i controlli saltano solo questi ultimi.
set -euo pipefail
cd "$(dirname "$0")/.."
export CI=true

GREENMAIL=fic-ci-greenmail
PACCHETTI=apps/desktop/dist/ci-linux
FUSE=-c.electronFuses.enableNodeCliInspectArguments=true

passo() { printf '\n\033[1m==> %s\033[0m\n' "$*"; }
errore() { echo "Errore: $*" >&2; exit 1; }
docker_attivo() { docker info >/dev/null 2>&1; }

prepara() {
  passo 'Dipendenze'
  pnpm install --frozen-lockfile
  local i
  for i in 1 2 3; do node node_modules/electron/install.js && return; sleep 20; done
  errore 'binario di Electron non scaricato'
}

controlli() {
  prepara
  passo 'Audit'; pnpm audit --prod --audit-level high
  passo 'Lint'; pnpm lint
  passo 'Formato'; pnpm exec prettier --check .
  passo 'Tipi'; pnpm typecheck
  passo 'Test unitari'
  if docker_attivo; then
    trap 'docker rm -f "$GREENMAIL" >/dev/null 2>&1 || true' EXIT
    docker rm -f "$GREENMAIL" >/dev/null 2>&1 || true
    docker run -d --name "$GREENMAIL" \
      -p 127.0.0.1:3025:3025 -p 127.0.0.1:3465:3465 -p 127.0.0.1:3993:3993 \
      -e GREENMAIL_OPTS='-Dgreenmail.setup.test.all -Dgreenmail.hostname=0.0.0.0 -Dgreenmail.users=studio:segreta@pec.esempio.it -Dgreenmail.users.login=email' \
      greenmail/standalone:2.1.3 >/dev/null
    # Docker apre le porte prima che il server risponda: si aspetta il saluto SMTP.
    for i in $(seq 1 60); do
      if (sleep 1) | nc -w 2 127.0.0.1 3025 2>/dev/null | grep -q '^220'; then break; fi
      if [ "$i" = 60 ]; then docker logs "$GREENMAIL"; errore 'GreenMail non risponde'; fi
      sleep 1
    done
    FIC_GREENMAIL=127.0.0.1 pnpm test
    docker rm -f "$GREENMAIL" >/dev/null
  else
    pnpm test
    echo 'ATTENZIONE: Docker non è attivo, saltati i test PEC con GreenMail.'
  fi
}

mac() {
  [ "$(uname)" = Darwin ] || errore 'questo passo richiede un Mac'
  prepara
  passo 'macOS: test end-to-end'; pnpm e2e
  passo 'macOS: installer'; (cd apps/desktop && pnpm dist:mac "$FUSE")
  passo "macOS: prova dell'app impacchettata"
  (cd apps/desktop &&
    FIC_PACKAGED_APP="$PWD/dist/mac-universal/Fatture in Casa.app/Contents/MacOS/Fatture in Casa" \
      pnpm exec playwright test e2e/pacchetto.spec.ts)
}

linux() {
  docker_attivo || errore 'Docker non è attivo'
  passo 'Linux: immagine'
  docker build -t fic-ci-linux - <<'DOCKERFILE'
FROM node:22-bookworm AS node
FROM ubuntu:24.04
COPY --from=node /usr/local /usr/local
RUN echo 'Acquire::Retries "5";' > /etc/apt/apt.conf.d/80-tentativi
# Nuovi tentativi distanziati: un'interruzione di rete momentanea non deve far cadere il giro.
RUN for i in 1 2 3 4 5 6; do \
    apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y \
      ca-certificates git build-essential python3 xauth xvfb rpm \
      libgtk-3-0t64 libnss3 libasound2t64 libgbm1 && exit 0; \
    sleep 15; \
  done; exit 1
RUN corepack enable pnpm
# Non root: Chromium da root non avvia la sandbox.
RUN useradd -m ci && install -d -o ci /home/ci/.cache /lavoro
USER ci
ENV CI=true COREPACK_ENABLE_DOWNLOAD_PROMPT=0 npm_config_store_dir=/home/ci/.cache/pnpm-store
WORKDIR /lavoro
DOCKERFILE

  mkdir -p "$PACCHETTI"
  rm -rf "${PACCHETTI:?}"/*
  # Si lavora su una copia dei sorgenti (modifiche non committate comprese): i moduli nativi per Linux non
  # devono finire nel node_modules del Mac. seccomp disattivato: la sandbox di Chromium crea namespace utente.
  local id esito=0
  id=$(docker create --init --shm-size=1g --security-opt seccomp=unconfined \
    -v fic-ci-cache:/home/ci/.cache -e FUSE="$FUSE" -i fic-ci-linux bash -euo pipefail -c '
      tar xf -
      exec </dev/null
      passo() { printf "\n==> Linux: %s\n" "$*"; }
      passo dipendenze
      pnpm install --frozen-lockfile
      for i in 1 2 3; do node node_modules/electron/install.js && break; [ "$i" != 3 ] || exit 1; sleep 20; done
      passo "test end-to-end"
      xvfb-run -a pnpm e2e
      passo "pacchetti deb e rpm"
      cd apps/desktop
      pnpm dist:linux "$FUSE"
      passo "prova dell app impacchettata"
      case "$(uname -m)" in aarch64) d=linux-arm64-unpacked ;; *) d=linux-unpacked ;; esac
      FIC_PACKAGED_APP="$PWD/dist/$d/fatture-in-casa" xvfb-run -a pnpm exec playwright test e2e/pacchetto.spec.ts
      mkdir /lavoro/pacchetti && cp dist/*.deb dist/*.rpm /lavoro/pacchetti/')
  git ls-files -z --cached --others --exclude-standard |
    while IFS= read -r -d '' f; do if [ -e "$f" ] || [ -L "$f" ]; then printf '%s\0' "$f"; fi; done |
    COPYFILE_DISABLE=1 tar --null -T - -cf - | docker start -ai "$id" || esito=$?
  if [ "$esito" = 0 ]; then
    docker cp "$id:/lavoro/pacchetti/." "$PACCHETTI"
  else
    docker cp "$id:/lavoro/apps/desktop/test-results" "$PACCHETTI/" 2>/dev/null || true
  fi
  docker rm "$id" >/dev/null
  [ "$esito" = 0 ] || errore "passo Linux non riuscito (eventuali tracce in $PACCHETTI/test-results)"
  echo "Pacchetti in $PACCHETTI"
}

installa() {
  docker_attivo || errore 'Docker non è attivo'
  ls "$PACCHETTI"/*.deb "$PACCHETTI"/*.rpm >/dev/null 2>&1 || errore 'mancano i pacchetti: esegui prima "linux"'
  passo 'Installazione sulle distribuzioni (in parallelo)'
  local immagine log pid esito=0 i=0 log_dir=$PACCHETTI/log
  local immagini=(ubuntu:24.04 ubuntu:26.04 debian:12 debian:13 fedora:latest) pids=()
  mkdir -p "$log_dir"
  for immagine in "${immagini[@]}"; do
    installa_su "$immagine" >"$log_dir/${immagine/:/-}.log" 2>&1 &
    pids+=($!)
  done
  for pid in "${pids[@]}"; do
    immagine=${immagini[$i]}; i=$((i + 1)); log=$log_dir/${immagine/:/-}.log
    if wait "$pid"; then echo "ok      $immagine"; else esito=1; echo "ERRORE  $immagine ($log)"; tail -30 "$log"; fi
  done
  [ "$esito" = 0 ] || errore 'installazione non riuscita'
}

installa_su() {
  docker run --rm --init -v "$PWD/scripts:/lavoro/scripts:ro" -v "$PWD/$PACCHETTI:/lavoro/pacchetti:ro" \
    -w /lavoro "$1" bash -euo pipefail -c '
      if command -v apt-get >/dev/null; then
        echo "Acquire::Retries \"5\";" > /etc/apt/apt.conf.d/80-tentativi
        for i in 1 2 3 4 5 6; do
          apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y gnupg dpkg-dev xvfb xauth procps && break
          [ "$i" != 6 ] || exit 1
          sleep 15
        done
      else
        dnf install -y gnupg2 createrepo_c rpm-sign xorg-x11-server-Xvfb xorg-x11-xauth which procps-ng
      fi
      bash scripts/linux-repo-test.sh pacchetti
      bash scripts/linux-smoke.sh
      if command -v apt-get >/dev/null; then apt-get remove -y fatture-in-casa; else dnf remove -y fatture-in-casa; fi
      test ! -e /usr/bin/fatture-in-casa
      test -f /tmp/fic-smoke/fatture-in-casa.db'
}

case "${1:-controlli}" in
  controlli) controlli ;;
  mac) mac ;;
  linux) linux ;;
  installa) installa ;;
  tutto) controlli; mac; linux; installa ;;
  *) errore "passo sconosciuto: $1 (controlli, mac, linux, installa, tutto)" ;;
esac
passo 'Tutto a posto'
