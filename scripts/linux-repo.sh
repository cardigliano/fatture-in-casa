#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
# SPDX-License-Identifier: GPL-3.0-only

# Costruisce e firma i repository APT e DNF di Fatture in Casa dai pacchetti deb e rpm.
#
#   scripts/linux-repo.sh <cartella dei pacchetti> <cartella di uscita> <indirizzo pubblico>
#
# Serve una chiave GPG già importata, indicata da GPG_KEY_ID (in CI: segreto importato prima di lanciare lo
# script). La cartella di uscita si pubblica così com'è sul sito statico degli aggiornamenti:
#   apt/            repository APT (dists/stable/main, pool/), Release firmato (InRelease e Release.gpg)
#   rpm/            repository DNF (x86_64, aarch64, repodata/ con repomd.xml.asc), pacchetti firmati
#   fatture-in-casa.asc      chiave pubblica
#   fatture-in-casa.sources  configurazione APT (formato deb822) da copiare in /etc/apt/sources.list.d/
#   fatture-in-casa.repo     configurazione DNF da copiare in /etc/yum.repos.d/
# La parte APT richiede dpkg-scanpackages (dpkg-dev), la DNF createrepo_c e rpmsign (createrepo_c e rpm-sign su
# Fedora): senza i loro strumenti, ciascuna si salta.
set -euo pipefail

IN=${1:?cartella dei pacchetti}
OUT=${2:?cartella di uscita}
BASE_URL=${3:?indirizzo pubblico, es. https://download.esempio.it/linux}
KEY=${GPG_KEY_ID:?serve GPG_KEY_ID}
SUITE=stable

rm -rf "$OUT"
mkdir -p "$OUT"
gpg --armor --export "$KEY" > "$OUT/fatture-in-casa.asc"

# --- APT ---
# Richiede dpkg-scanpackages (pacchetto dpkg-dev): senza, si salta (per esempio su Fedora).
if command -v dpkg-scanpackages >/dev/null && ls "$IN"/*.deb >/dev/null 2>&1; then
APT="$OUT/apt"
mkdir -p "$APT/pool/main/f/fatture-in-casa"
cp "$IN"/*.deb "$APT/pool/main/f/fatture-in-casa/"
ARCHES=()
for arch in amd64 arm64; do
  ls "$APT"/pool/main/f/fatture-in-casa/*_"$arch".deb >/dev/null 2>&1 || continue
  ARCHES+=("$arch")
  dir="$APT/dists/$SUITE/main/binary-$arch"
  mkdir -p "$dir"
  (cd "$APT" && dpkg-scanpackages --arch "$arch" pool/ /dev/null) > "$dir/Packages"
  gzip -9 -k -n "$dir/Packages"
done

{
  echo "Origin: Fatture in Casa"
  echo "Label: Fatture in Casa"
  echo "Suite: $SUITE"
  echo "Codename: $SUITE"
  echo "Date: $(LC_ALL=C date -u '+%a, %d %b %Y %H:%M:%S UTC')"
  echo "Architectures: ${ARCHES[*]}"
  echo "Components: main"
  echo "Description: Fatture in Casa, fatturazione elettronica"
  for sum in MD5Sum:md5sum SHA256:sha256sum SHA512:sha512sum; do
    echo "${sum%%:*}:"
    (cd "$APT/dists/$SUITE" && find main -type f | sort | while read -r f; do
      printf ' %s %16d %s\n' "$(${sum##*:} "$f" | cut -d' ' -f1)" "$(stat -c %s "$f")" "$f"
    done)
  done
} > "$APT/dists/$SUITE/Release"
gpg --batch --yes --local-user "$KEY" --clearsign -o "$APT/dists/$SUITE/InRelease" "$APT/dists/$SUITE/Release"
gpg --batch --yes --local-user "$KEY" --armor --detach-sign -o "$APT/dists/$SUITE/Release.gpg" "$APT/dists/$SUITE/Release"

cat > "$OUT/fatture-in-casa.sources" <<SOURCES
Types: deb
URIs: $BASE_URL/apt
Suites: $SUITE
Components: main
Signed-By: /usr/share/keyrings/fatture-in-casa.asc
SOURCES
else
  echo "dpkg-scanpackages non trovato (o nessun deb): repository APT saltato."
fi

# --- DNF ---
if command -v createrepo_c >/dev/null && command -v rpmsign >/dev/null && ls "$IN"/*.rpm >/dev/null 2>&1; then
  RPM="$OUT/rpm"
  for pair in x86_64 aarch64; do
    ls "$IN"/*."$pair".rpm >/dev/null 2>&1 || continue
    mkdir -p "$RPM/$pair"
    cp "$IN"/*."$pair".rpm "$RPM/$pair/"
  done
  rpmsign --define "_gpg_name $KEY" --addsign "$RPM"/*/*.rpm
  createrepo_c "$RPM"
  gpg --batch --yes --local-user "$KEY" --armor --detach-sign -o "$RPM/repodata/repomd.xml.asc" "$RPM/repodata/repomd.xml"
  cat > "$OUT/fatture-in-casa.repo" <<REPO
[fatture-in-casa]
name=Fatture in Casa
baseurl=$BASE_URL/rpm
enabled=1
gpgcheck=1
repo_gpgcheck=1
gpgkey=$BASE_URL/fatture-in-casa.asc
REPO
else
  echo "createrepo_c o rpmsign non trovati (o nessun rpm): repository DNF saltato."
fi

echo "Repository pronti in $OUT"
