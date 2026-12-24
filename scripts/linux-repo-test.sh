#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
# SPDX-License-Identifier: GPL-3.0-only

# Prova dei repository (CI, job linux-install): costruisce i repository APT e DNF con una chiave GPG di prova e
# installa Fatture in Casa da lì con apt o dnf, come farà un utente. Gira come root in un container.
#   scripts/linux-repo-test.sh <cartella dei pacchetti>
set -euo pipefail
IN=${1:?cartella dei pacchetti}
REPO=/tmp/fic-repo
export GNUPGHOME=/tmp/fic-gnupg
rm -rf "$GNUPGHOME" && mkdir -m 700 "$GNUPGHOME"
gpg --batch --passphrase '' --quick-gen-key 'Prova Fatture in Casa <prova@invalid>' rsa3072 sign 1d
export GPG_KEY_ID=$(gpg --list-keys --with-colons | awk -F: '/^fpr/{print $10; exit}')
bash "$(dirname "$0")/linux-repo.sh" "$IN" "$REPO" "file://$REPO"

if command -v apt-get >/dev/null; then
  install -m 644 "$REPO/fatture-in-casa.asc" /usr/share/keyrings/fatture-in-casa.asc
  install -m 644 "$REPO/fatture-in-casa.sources" /etc/apt/sources.list.d/fatture-in-casa.sources
  apt-get update
  DEBIAN_FRONTEND=noninteractive apt-get install -y fatture-in-casa
else
  test -f "$REPO/fatture-in-casa.repo"
  install -m 644 "$REPO/fatture-in-casa.repo" /etc/yum.repos.d/fatture-in-casa.repo
  # gpgcheck=1 e repo_gpgcheck=1: dnf rifiuta pacchetti o metadati non firmati con la chiave del repository.
  dnf install -y fatture-in-casa
fi
