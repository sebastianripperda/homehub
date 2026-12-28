#!/usr/bin/env bash
# Simulierte Tests der Proxy-Skripte ohne Proxmox. Aufruf: bash tests/proxy/run-tests.sh
# Hinweis: ersetzt keinen echten Lauf auf einem Proxmox-Host.
set -u
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
export PATH="$HERE/stubs:$PATH"
export HP_STUB_STATE; HP_STUB_STATE="$(mktemp -d)"
export HP_STUB_LOG="$HP_STUB_STATE/pct.log"
export PVEAM_LOCAL="debian-13-standard_13.6-1_amd64.tar.zst"
trap 'rm -rf "$HP_STUB_STATE"' EXIT
# Manche Minimal-Umgebungen haben kein "awk": notfalls auf gawk/mawk verweisen.
if ! command -v awk >/dev/null 2>&1; then
  for a in gawk mawk busybox; do
    if command -v "$a" >/dev/null 2>&1; then mkdir -p "$HP_STUB_STATE/bin"; ln -s "$(command -v "$a")" "$HP_STUB_STATE/bin/awk"; export PATH="$HP_STUB_STATE/bin:$PATH"; break; fi
  done
fi
PASS=0; FAIL=0; SKIP=0

# check "Name" erwarteter_exitcode  Befehl...   (Ausgabe in $OUT)
check() {
  local name=$1 want=$2; shift 2
  OUT=$("$@" 2>&1); local rc=$?
  if [ "$rc" = "$want" ]; then PASS=$((PASS+1)); echo "OK   $name"
  else FAIL=$((FAIL+1)); echo "FAIL $name (Exit $rc, erwartet $want)"; echo "$OUT" | tail -n 8 | sed 's/^/     /'; fi
}
contains() { # contains "Name" "Text"
  if printf '%s' "$OUT" | grep -qF -- "$2"; then PASS=$((PASS+1)); echo "OK   $1"
  else FAIL=$((FAIL+1)); echo "FAIL $1 (Text fehlt: $2)"; fi
}
reset_ct() { rm -f "$HP_STUB_STATE"/ct-* "$HP_STUB_STATE"/pushed-*; [ -z "${1:-}" ] || touch "$HP_STUB_STATE/ct-$1"; : > "$HP_STUB_LOG"; }
# file_has "Name" Datei "Text"  /  file_lacks "Name" Datei "Text"   (Dateien, die per pct push uebertragen wurden)
file_has() {
  if grep -qF -- "$3" "$HP_STUB_STATE/pushed-$2" 2>/dev/null; then PASS=$((PASS+1)); echo "OK   $1"
  else FAIL=$((FAIL+1)); echo "FAIL $1 (in $2 fehlt: $3)"; fi
}
file_lacks() {
  if [ ! -f "$HP_STUB_STATE/pushed-$2" ]; then FAIL=$((FAIL+1)); echo "FAIL $1 ($2 wurde nicht uebertragen)"
  elif grep -qF -- "$3" "$HP_STUB_STATE/pushed-$2"; then FAIL=$((FAIL+1)); echo "FAIL $1 (in $2 unerwartet: $3)"
  else PASS=$((PASS+1)); echo "OK   $1"; fi
}

echo "== Syntax und Regex-Stil =="
for f in "$ROOT"/proxy/*.sh; do
  check "bash -n $(basename "$f")" 0 bash -n "$f"
  if grep -q '\[0-9\]' "$f"; then FAIL=$((FAIL+1)); echo "FAIL $(basename "$f"): [0-9] gefunden, nutze [[:digit:]]"; else PASS=$((PASS+1)); echo "OK   $(basename "$f"): kein [0-9]"; fi
done

echo "== homehub-proxy-install.sh =="
# Nachgebildete Netzwerk-Bridge, damit der Test auch ohne /sys/class/net (Windows) laeuft.
export HP_SYS_NET="$HP_STUB_STATE/sysnet"; mkdir -p "$HP_SYS_NET/vmbr0"
INST=(env HP_YES=1 HP_BRIDGE=vmbr0 HP_STORAGE=local-lvm HP_CTID=150 HP_IP=192.168.1.10 HP_GW=192.168.1.1 HP_DNS=192.168.1.1
  HP_DOMAIN=example.invalid HP_CF_TOKEN=abcdefghijklmnopqrstuvwxyz0123456789ABCD
  HP_UP_PORTAL=192.168.1.50:8080 HP_UP_PAPERLESS=192.168.1.21:8000 HP_UP_RETROHUB=192.168.1.24:8080 HP_UP_HAUSAI=https://192.168.1.23:443)
log_has() { # log_has "Name" "Text" (im pct/pveam-Protokoll)
  if grep -qF -- "$2" "$HP_STUB_LOG"; then PASS=$((PASS+1)); echo "OK   $1"; else FAIL=$((FAIL+1)); echo "FAIL $1 (Protokoll ohne: $2)"; fi
}
reset_ct
check "Installation (simuliert)" 0 "${INST[@]}" bash "$ROOT/proxy/homehub-proxy-install.sh"
contains "Install: Abschlussausgabe" "UniFi"
log_has    "Install: Vorlage von local, Festplatte auf local-lvm" "pct create 150 local:vztmpl/debian-13-standard_13.6-1_amd64.tar.zst"
log_has    "Install: rootfs auf Container-Storage" "--rootfs local-lvm:2"
log_has    "Install: nesting=1 (systemd 257 in Debian 13)" "--features nesting=1"
file_has   "Install: Portal ohne CSP-Eingriff" Caddyfile "reverse_proxy 192.168.1.50:8080"
file_has   "Install: frame-ancestors fuer Portal" Caddyfile "frame-ancestors 'self' https://portal.example.invalid"
file_has   "Install: https-Upstream ohne Zertifikatspruefung" Caddyfile "tls_insecure_skip_verify"
file_lacks "Install: App-CSP wird nicht komplett ersetzt" Caddyfile "	header Content-Security-Policy"
file_lacks "Install: ohne HP_AUTH keine Portal-Anmeldung" Caddyfile "forward_auth"
reset_ct
check "Install mit HP_AUTH=1" 0 env HP_AUTH=1 "${INST[@]}" bash "$ROOT/proxy/homehub-proxy-install.sh"
n=$(grep -c "forward_auth @hh_anmeldung 192.168.1.50:8080 {" "$HP_STUB_STATE/pushed-Caddyfile" 2>/dev/null || true)
if [ "$n" = 3 ]; then PASS=$((PASS+1)); echo "OK   Install: drei Apps hinter dem Portal, Portal selbst frei"; else FAIL=$((FAIL+1)); echo "FAIL Install: forward_auth $n-mal statt 3-mal"; fi
file_has   "Install: Paperless-Handy-App (/api/*) ohne Portal" Caddyfile "not path /api/*"
file_has   "Install: Haus-KI-Agenten (/agent/*) ohne Portal" Caddyfile "not path /agent/*"
file_has   "Install: Haus-KI-Gaeste-Links (/gast*) ohne Portal" Caddyfile "not path /gast*"
file_has   "Install: Haus-KI-Gaeste-API (/api/guest*) ohne Portal" Caddyfile "not path /api/guest*"
file_has   "Install: Haus-KI-Antworten ungepuffert (Streaming)" Caddyfile "flush_interval -1"
file_has   "Install: Kompression zstd + gzip" Caddyfile "encode @hh_komprimieren zstd gzip"
file_has   "Install: Live-Ereignisse ohne Kompression" Caddyfile "@hh_komprimieren not header Accept *text/event-stream*"
file_lacks "Install: Token nicht ins Journal (kein run --environ)" hp-setup.sh "run --environ"
log_has    "Install: validate als caddy mit --envfile" "runuser -u caddy -- /usr/bin/caddy validate --config /etc/caddy/Caddyfile --envfile"
file_has   "Install: caddy darf /etc/caddy betreten" hp-setup.sh "chown root:caddy /etc/caddy"
reset_ct
check "Install: Vorlage fehlt -> Download" 0 env PVEAM_LOCAL= PVEAM_AVAIL=debian-13-standard_13.6-1_amd64.tar.zst "${INST[@]}" bash "$ROOT/proxy/homehub-proxy-install.sh"
log_has    "Install: Download auf Vorlagen-Storage" "pveam download local debian-13-standard_13.6-1_amd64.tar.zst"
reset_ct
check "Install: falsches Vorlagen-Storage" 1 env HP_TEMPLATE_STORAGE=local-lvm "${INST[@]}" bash "$ROOT/proxy/homehub-proxy-install.sh"
contains "Install: klare Meldung bei falschem Vorlagen-Storage" "kann keine Container-Vorlagen aufnehmen"
if printf '%s' "$OUT" | grep -qF "bleibt zur Fehlersuche bestehen"; then FAIL=$((FAIL+1)); echo "FAIL Hinweis auf nicht existierenden Container"; else PASS=$((PASS+1)); echo "OK   Kein Hinweis auf nicht existierenden Container"; fi

echo "== homehub-proxy-add-site.sh =="
ADD="$ROOT/proxy/homehub-proxy-add-site.sh"
BASE=(env HP_YES=1 HP_CTID=150 HP_DOMAIN=example.invalid HP_UP=192.168.1.30:8080)
reset_ct 150
check "Neue Seite mit Einbettung" 0 "${BASE[@]}" HP_SUB=nextcloud HP_EMBED=1 HP_PORTAL_HOST=portal.example.invalid bash "$ADD"
contains "Ergebnis genannt" "nextcloud.example.invalid"
log_has    "Add-Site: validate als caddy" "runuser -u caddy -- /usr/bin/caddy validate --config /etc/caddy/Caddyfile.new"
file_has   "Einbettung: X-Frame-Options entfernt" Caddyfile.new "header_down -X-Frame-Options"
file_has   "Einbettung: nur frame-ancestors ersetzt" Caddyfile.new "header_down Content-Security-Policy \"\s*frame-ancestors"
file_has   "Einbettung: CSP ergaenzt, falls keine da" Caddyfile.new "?Content-Security-Policy \"frame-ancestors 'self' https://portal.example.invalid\""
file_lacks "Einbettung: kein https-Transport bei http" Caddyfile.new "tls_insecure_skip_verify"
reset_ct 150
check "HTTPS-Upstream, Portal geraten" 0 env HP_YES=1 HP_CTID=150 HP_DOMAIN=example.invalid HP_UP=https://192.168.1.71:8000 HP_SUB=vault HP_EMBED=1 bash "$ADD"
file_has   "HTTPS: Upstream mit https" Caddyfile.new "reverse_proxy https://192.168.1.71:8000 {"
file_has   "HTTPS: ohne Zertifikatspruefung" Caddyfile.new "tls_insecure_skip_verify"
file_has   "Portal-Host aus Caddyfile geraten" Caddyfile.new "https://portal.example.invalid"
reset_ct 150
check "Anmeldung ueber Portal (forward_auth)" 0 env HP_YES=1 HP_CTID=150 HP_DOMAIN=example.invalid HP_UP=https://192.168.1.71:8000 HP_SUB=vault HP_EMBED=0 HP_AUTH=1 HP_AUTH_BYPASS="/identity/* /api/*" bash "$ADD"
contains   "Anmeldung: Zusammenfassung nennt Portal" "ueber das HomeHub-Portal (192.168.1.50:8080)"
file_has   "Anmeldung: Portal-Adresse aus Caddyfile geraten" Caddyfile.new "forward_auth @hh_anmeldung 192.168.1.50:8080 {"
file_has   "Anmeldung: Pruefpunkt /api/auth/verify" Caddyfile.new "uri /api/auth/verify"
file_has   "Anmeldung: gefaelschter Remote-User wird entfernt" Caddyfile.new "request_header -Remote-User"
file_has   "Anmeldung: auch Remote_User mit Unterstrich entfernt" Caddyfile.new "request_header -Remote_User"
file_has   "Anmeldung: Remote-User vom Portal uebernommen" Caddyfile.new "copy_headers Remote-User Remote-Groups"
file_has   "Anmeldung: Handy-Apps mit Token ohne Portal" Caddyfile.new "not header Authorization *"
file_has   "Anmeldung: Ausnahmepfade" Caddyfile.new "not path /identity/*"
file_has   "Anmeldung: Ausnahmepfade nicht als Dateimuster aufgeloest" Caddyfile.new "not path /api/*"
file_has   "Anmeldung: Portal-Cookie geht nicht an die App" Caddyfile.new 'header_up Cookie "(^|;\s*)hh_sid=[^;]*" ""'
file_has   "Anmeldung: https-Upstream bleibt" Caddyfile.new "tls_insecure_skip_verify"
reset_ct 150
check "Anmeldung: eigene Portal-Adresse (HP_AUTH_UP)" 0 env HP_YES=1 HP_CTID=150 HP_DOMAIN=example.invalid HP_UP=192.168.1.30:8080 HP_SUB=wiki2 HP_EMBED=1 HP_PORTAL_HOST=portal.example.invalid HP_AUTH=1 HP_AUTH_UP=10.0.0.5:8080 bash "$ADD"
file_has   "Anmeldung: HP_AUTH_UP wird genutzt" Caddyfile.new "forward_auth @hh_anmeldung 10.0.0.5:8080 {"
file_has   "Anmeldung + Einbettung kombinierbar" Caddyfile.new "header_down -X-Frame-Options"
reset_ct 150
check "Neue Seite ohne Einbettung" 0 "${BASE[@]}" HP_SUB=wiki HP_EMBED=0 bash "$ADD"
file_has   "Ohne Einbettung: einfacher reverse_proxy" Caddyfile.new "	reverse_proxy 192.168.1.30:8080"
file_lacks "Ohne Einbettung: keine Header-Aenderung" Caddyfile.new "header_down"
file_lacks "Ohne HP_AUTH: keine Portal-Anmeldung" Caddyfile.new "forward_auth"
file_lacks "Ohne HP_STREAM: kein flush_interval" Caddyfile.new "flush_interval"
reset_ct 150
check "Add-Site mit HP_STREAM=1" 0 env HP_YES=1 HP_CTID=150 HP_DOMAIN=example.invalid HP_UP=192.168.1.30:8080 HP_SUB=chat HP_EMBED=0 HP_STREAM=1 bash "$ADD"
file_has   "HP_STREAM: Antworten ungepuffert" Caddyfile.new "flush_interval -1"
reset_ct 150
check "Ungueltiges Schema (ftp)" 1 env HP_YES=1 HP_CTID=150 HP_DOMAIN=example.invalid HP_SUB=foo HP_UP=ftp://192.168.1.1:21 HP_EMBED=0 bash "$ADD"
reset_ct
check "Unbekannte Container-ID" 1 "${BASE[@]}" HP_SUB=foo HP_EMBED=0 bash "$ADD"
contains "Meldung: Container fehlt" "wurde auf diesem Host nicht gefunden"
reset_ct 150
check "Doppelte Subdomain" 1 "${BASE[@]}" HP_SUB=portal HP_EMBED=0 bash "$ADD"
contains "Duplikat-Meldung" "bereits vorhanden"
reset_ct 150
check "Ungueltiges IP:Port" 1 env HP_YES=1 HP_CTID=150 HP_DOMAIN=example.invalid HP_SUB=foo HP_UP=192.168.1.1 HP_EMBED=0 bash "$ADD"
contains "Meldung: IP:Port" "Ungueltiger Wert"
reset_ct 150
check "Caddyfile nicht lesbar" 1 env STUB_PULL_FAIL=150 "${BASE[@]}" HP_SUB=foo HP_EMBED=0 bash "$ADD"
contains "Meldung: nicht lesbar" "nicht aus Container"
reset_ct 150
check "Validierung schlaegt fehl" 1 env STUB_VALIDATE_FAIL=1 "${BASE[@]}" HP_SUB=foo HP_EMBED=0 bash "$ADD"
contains "Meldung: Validierung" "NICHT veraendert"
if grep -q 'mv /etc/caddy/Caddyfile.new' "$HP_STUB_LOG"; then FAIL=$((FAIL+1)); echo "FAIL Original wurde trotz Fehler ersetzt"; else PASS=$((PASS+1)); echo "OK   Original blieb unveraendert"; fi

echo; echo "Ergebnis: $PASS ok, $FAIL fehlgeschlagen, $SKIP uebersprungen"
[ "$FAIL" = 0 ]
