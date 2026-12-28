#!/usr/bin/env bash
# HomeHub-Paket fuer „Einstellungen › Aktualisierung“ bauen: dist/homehub-<version>.hhpkg
# (unkomprimiertes tar: manifest.json, manifest.sig, payload.tar.gz). Signatur siehe tools/sign-package.js.
set -Eeuo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
cd "$ROOT"
python tools/build-ui.py >/dev/null 2>&1 || python3 tools/build-ui.py >/dev/null
node tools/sign-package.js --keys
# gleicher Inhalt wie das Installer-Paket (tools/build-installer.sh)
tar -czf "$TMP/payload.tar.gz" --owner=0 --group=0 -C "$ROOT" $(cat tools/payload-files.txt)
node tools/sign-package.js "$TMP"
VERSION=$(node -p "require('./package.json').version")
mkdir -p "$ROOT/dist"
OUT="$ROOT/dist/homehub-$VERSION.hhpkg"
tar --force-local -cf "$OUT" --owner=0 --group=0 -C "$TMP" manifest.json manifest.sig payload.tar.gz
echo "Gebaut: dist/homehub-$VERSION.hhpkg ($(wc -c < "$OUT") Bytes)"
