#!/usr/bin/env bash
set -Eeuo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

# python3 fehlt unter Windows oft (nur „python“) – das erste funktionierende nehmen
PY=python3; "$PY" -c "" 2>/dev/null || PY=python
"$PY" "$ROOT/tools/build-ui.py"
bash "$ROOT/tools/build-installer.sh"
mkdir -p "$TMP/homehub-install" "$ROOT/release-assets"
cp "$ROOT/homehub-install.sh" "$TMP/homehub-install/homehub-install.sh"
cp "$ROOT/release-assets/README.txt" "$TMP/homehub-install/README.txt"
chmod 755 "$TMP/homehub-install/homehub-install.sh"
# Archiv über die Standardausgabe schreiben: GNU tar hält sonst „D:/…“ (Windows) für einen entfernten Rechner
(cd "$TMP" && tar -czf - --owner=0 --group=0 homehub-install) > "$ROOT/release-assets/homehub-install.tar.gz"
printf 'Release-Archiv erstellt: release-assets/homehub-install.tar.gz\n'
