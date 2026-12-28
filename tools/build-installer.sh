#!/usr/bin/env bash
set -Eeuo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
mkdir -p "$ROOT/dist"
# Dateiliste gemeinsam mit dem Update-Paket (tools/build-package.sh)
tar -czf "$TMP/homehub-payload.tar.gz" --owner=0 --group=0 -C "$ROOT" $(cat "$ROOT/tools/payload-files.txt")
base64 -w0 "$TMP/homehub-payload.tar.gz" > "$TMP/payload.b64"
printf '\n' >> "$TMP/payload.b64"
cat "$ROOT/install/homehub-install.template.sh" "$TMP/payload.b64" > "$ROOT/homehub-install.sh"
chmod 755 "$ROOT/homehub-install.sh"
echo "Gebaut: homehub-install.sh"
