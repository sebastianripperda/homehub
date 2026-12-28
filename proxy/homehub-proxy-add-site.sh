#!/usr/bin/env bash
# =============================================================================
#  HomeHub-Proxy - Weitere Webseite bei einem bestehenden Caddy hinterlegen
#  Ergaenzt einen bereits mit homehub-proxy-install.sh eingerichteten
#  Reverse-Proxy-Container um eine zusaetzliche Subdomain. Die bestehende
#  Caddyfile und das hinterlegte Cloudflare-Token werden wiederverwendet.
#
#  Aufruf auf dem Proxmox-Host als root:   bash homehub-proxy-add-site.sh
#  Hilfe:                                  bash homehub-proxy-add-site.sh --help
#  Alle Fragen lassen sich per Umgebungsvariable HP_<NAME> vorbelegen.
#  Mit HP_YES=1 werden Vorgaben ohne Nachfrage genutzt.
# =============================================================================
set -Eeuo pipefail

LOG="/tmp/homehub-proxy-add-site-$$.log"
: > "$LOG"; chmod 600 "$LOG"
TMPD=""; DONE=0; ERRLINE=""

if [ -t 1 ]; then B=$'\e[1m'; G=$'\e[32m'; Y=$'\e[33m'; R=$'\e[31m'; N=$'\e[0m'; else B=""; G=""; Y=""; R=""; N=""; fi
msg()  { printf '%s\n' "${B}==>${N} $*"; }
ok()   { printf '%s\n' "  ${G}OK${N}  $*"; }
warn() { printf '%s\n' "  ${Y}Hinweis:${N} $*" >&2; }
die()  { printf '%s\n' "${R}Fehler:${N} $*" >&2; exit 1; }

usage() {
cat <<EOF
HomeHub-Proxy - weitere Webseite hinzufuegen

  bash homehub-proxy-add-site.sh         Neue Subdomain im bestehenden Caddy anlegen
  bash homehub-proxy-add-site.sh --help  Diese Hilfe

Vorbelegung ohne Nachfrage (Beispiele):
  HP_CTID       Container-ID des bestehenden Caddy-Reverse-Proxys
  HP_DOMAIN     Deine Domain, z. B. beispiel.de
  HP_SUB        Neue Subdomain, z. B. nextcloud
  HP_UP         Interne Adresse der Webseite, z. B. 192.168.1.30:8080 oder https://192.168.1.30:443
  HP_EMBED      1 = in HomeHub einbettbar machen (CSP-Freigabe), 0 = nicht
  HP_PORTAL_HOST  Vollstaendiger Hostname des HomeHub-Portals (nur mit HP_EMBED=1 noetig)
  HP_AUTH       1 = nur nach Anmeldung im HomeHub-Portal erreichbar (Standard im Automatikmodus: 0)
  HP_AUTH_UP    Interne Adresse des Portals (Standard: Ziel des ersten Seitenblocks der Caddyfile)
  HP_STREAM     1 = Antworten ohne Puffer weiterreichen (fuer KI-Chats/Streaming)
  HP_AUTH_BYPASS  Pfade ohne Portal-Anmeldung fuer Apps mit eigener Anmeldung,
                z. B. fuer Vaultwarden: "/identity/* /api/* /notifications/* /icons/*"
  HP_YES=1      Automatikmodus, alle oben genannten Werte sind dann erforderlich

Setzt voraus, dass der Container zuvor mit homehub-proxy-install.sh
eingerichtet wurde (vorhandene Caddyfile und Cloudflare-Zugangsdaten).
EOF
}
if [ "${1:-}" = "--help" ] || [ "${1:-}" = "-h" ]; then usage; exit 0; fi

trap 'ERRLINE=$LINENO' ERR
on_exit() {
  local code=$?
  trap - ERR EXIT
  if [ "$code" -ne 0 ] && [ "$DONE" = 0 ]; then
    if [ -n "$ERRLINE" ]; then echo >&2; echo "${R}Unerwarteter Fehler (Code $code, Zeile $ERRLINE).${N}" >&2; fi
    if [ -s "$LOG" ]; then echo "Letzte Zeilen aus dem Protokoll ($LOG):" >&2; tail -n 12 "$LOG" >&2 || true; fi
  fi
  [ -n "$TMPD" ] && rm -rf "$TMPD"
  exit "$code"
}
trap on_exit EXIT
trap 'echo; echo "Abgebrochen."; exit 130' INT TERM

INTERACTIVE=1
if [ ! -t 0 ] || [ "${HP_YES:-0}" = 1 ]; then INTERACTIVE=0; fi

# ask VAR "Frage" "Vorgabe" [pruefer] [opt]
ask() {
  local var=$1 q=$2 def=${3-} chk=${4:-} opt=${5:-} envn="HP_$1" val
  if [ -n "${!envn+x}" ]; then
    val=${!envn}
    if [ -n "$chk" ] && [ -n "$val" ] && ! "$chk" "$val" >&2; then die "Ungueltiger Wert in $envn: $val"; fi
    printf -v "$var" '%s' "$val"; return 0
  fi
  while :; do
    if [ "$INTERACTIVE" = 1 ]; then
      if [ -n "$def" ]; then read -r -p "  $q [$def]: " val || die "Eingabe abgebrochen"; val=${val:-$def}
      else read -r -p "  $q: " val || die "Eingabe abgebrochen"; fi
    else
      val=$def
      [ -n "$val" ] || [ -n "$opt" ] || die "Keine Vorgabe fuer \"$q\". Setze $envn."
    fi
    if [ -z "$val" ] && [ -n "$opt" ]; then printf -v "$var" '%s' ""; return 0; fi
    if [ -z "$val" ]; then echo "  Bitte einen Wert eingeben." >&2; continue; fi
    if [ -n "$chk" ] && ! "$chk" "$val" >&2; then
      if [ "$INTERACTIVE" = 1 ]; then continue; else die "Ungueltiger Wert fuer \"$q\": $val"; fi
    fi
    printf -v "$var" '%s' "$val"; return 0
  done
}

is_int()     { [[ $1 =~ ^[[:digit:]]+$ ]] || { echo "Bitte eine Zahl eingeben."; return 1; }; }
is_domain()  { [[ $1 =~ ^([a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,}$ ]] || { echo "Keine gueltige Domain, z. B. beispiel.de"; return 1; }; }
is_sub()     { [[ $1 =~ ^[a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$ ]] || { echo "Nur Buchstaben, Ziffern, Bindestrich."; return 1; }; }
is_up()      { [[ $1 =~ ^(https?://)?[A-Za-z0-9._-]+:[[:digit:]]{1,5}$ ]] || { echo "Erwartet wird IP:Port, z. B. 192.168.1.30:8080 (bei Diensten mit eigenem HTTPS: https://192.168.1.30:443)."; return 1; }; }

# Caddyfile-Block fuer eine Seite: site_block <host> <upstream> <embed 0|1> [portal-host]
# Bei Einbettung wird nur frame-ancestors der App-CSP ersetzt, der Rest der CSP bleibt erhalten.
# https://-Upstreams (eigenes, meist selbst signiertes Zertifikat) werden ohne Zertifikatspruefung angesprochen.
# Gleiche Funktion wie in homehub-proxy-install.sh, bei Aenderungen beide anpassen.
site_block() {
  # site_block <host> <upstream> <embed 0|1> [portal-host] [auth 0|1] [bypass-pfade] [stream 0|1]
  # auth=1: Anmeldung ueber das HomeHub-Portal (forward_auth an $AUTH_UP, Pruefpunkt /api/auth/verify).
  #   Anfragen mit eigenen Zugangsdaten (Authorization, Jellyfin-Token) und die Pfade in
  #   <bypass-pfade> laufen am Portal vorbei - die Anwendung prueft sie selbst (Handy-/TV-Apps).
  #   Remote-User/Remote-Groups von aussen werden immer entfernt; das Portal-Cookie geht nicht an die App.
  local host=$1 up=$2 embed=$3 portal=${4:-} auth=${5:-0} bypass=${6:-} stream=${7:-0} fa="" ind=$'\t' p
  local -; set -f   # Pfade wie /api/* nicht als Dateimuster aufloesen
  printf '%s {\n' "$host"
  printf '\ttls {\n\t\tdns cloudflare {env.CF_API_TOKEN}\n\t}\n'
  # Live-Ereignisse (Server-Sent Events) nicht komprimieren, sonst puffert die Kompression den Stream
  printf '\t@hh_komprimieren not header Accept *text/event-stream*\n'
  printf '\tencode @hh_komprimieren zstd gzip\n'
  if [ "$embed" = 1 ]; then
    fa="frame-ancestors 'self' https://$portal"
    printf '\theader {\n\t\t?Content-Security-Policy "%s"\n\t\tdefer\n\t}\n' "$fa"
  fi
  if [ "$auth" = 1 ]; then
    ind=$'\t\t'
    printf '\troute {\n'
    printf '\t\trequest_header -Remote-User\n\t\trequest_header -Remote-Groups\n'
    # auch Schreibweisen mit Unterstrich: manche Server machen daraus ebenfalls HTTP_REMOTE_USER
    printf '\t\trequest_header -Remote_User\n\t\trequest_header -Remote_Groups\n'
    printf '\t\t@hh_anmeldung {\n'
    printf '\t\t\tnot header Authorization *\n\t\t\tnot header X-Emby-Authorization *\n\t\t\tnot header X-Emby-Token *\n\t\t\tnot header X-MediaBrowser-Token *\n'
    # set -f: Muster wie /gast* nicht gegen Dateien auf dem Host aufloesen
    set -f; for p in $bypass; do printf '\t\t\tnot path %s\n' "$p"; done; set +f
    printf '\t\t}\n'
    printf '\t\tforward_auth @hh_anmeldung %s {\n\t\t\turi /api/auth/verify\n\t\t\tcopy_headers Remote-User Remote-Groups\n\t\t}\n' "$AUTH_UP"
  fi
  if [ "$embed" = 1 ] || [ "$auth" = 1 ] || [ "$stream" = 1 ] || [[ $up == https://* ]]; then
    printf '%sreverse_proxy %s {\n' "$ind" "$up"
    # stream=1: Antworten sofort weiterreichen (z. B. KI-Antworten, die Wort fuer Wort kommen)
    [ "$stream" = 1 ] && printf '%s\tflush_interval -1\n' "$ind"
    if [ "$auth" = 1 ]; then
      printf '%s\theader_up Cookie "(^|;\s*)hh_sid=[^;]*" ""\n' "$ind"
    fi
    if [ "$embed" = 1 ]; then
      printf '%s\theader_down -X-Frame-Options\n' "$ind"
      printf '%s\theader_down Content-Security-Policy "\s*frame-ancestors[^;]*;?" ""\n' "$ind"
      printf '%s\theader_down Content-Security-Policy "$" "; %s"\n' "$ind" "$fa"
    fi
    if [[ $up == https://* ]]; then
      printf '%s\ttransport http {\n%s\t\ttls_insecure_skip_verify\n%s\t}\n' "$ind" "$ind" "$ind"
    fi
    printf '%s}\n' "$ind"
  else
    printf '\treverse_proxy %s\n' "$up"
  fi
  [ "$auth" = 1 ] && printf '\t}\n'
  printf '}\n'
}
is_fqdn()    { [[ $1 =~ ^([a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,}$ ]] || { echo "Erwartet wird ein voller Hostname, z. B. portal.beispiel.de"; return 1; }; }
is_existing_ctid() {
  is_int "$1" || return 1
  pct status "$1" >/dev/null 2>&1 || { echo "Container $1 wurde auf diesem Host nicht gefunden."; return 1; }
}

preflight() {
  [ "$(id -u)" = 0 ] || die "Bitte als root auf dem Proxmox-Host ausfuehren."
  local c; for c in pct; do command -v "$c" >/dev/null 2>&1 || die "\"$c\" wurde nicht gefunden. Laeuft das Script auf einem Proxmox-VE-Host?"; done
  TMPD=$(mktemp -d); chmod 700 "$TMPD"
}

echo "${B}HomeHub-Proxy - weitere Webseite hinzufuegen${N}"
echo
preflight

msg "1/3  Bestehender Reverse-Proxy-Container"
ask CTID "Container-ID des Caddy-Reverse-Proxys" "" is_existing_ctid
pct exec "$CTID" -- test -f /etc/caddy/Caddyfile \
  || die "In Container $CTID liegt keine /etc/caddy/Caddyfile. Wurde homehub-proxy-install.sh darauf ausgefuehrt?"
pct exec "$CTID" -- test -f /etc/caddy/cloudflare.env \
  || die "In Container $CTID fehlt /etc/caddy/cloudflare.env (Cloudflare-Zugangsdaten)."
ok "Container $CTID hat eine bestehende Caddy-Konfiguration"

DOMAIN_GUESS=""
if pct pull "$CTID" /etc/caddy/Caddyfile "$TMPD/Caddyfile.orig" >>"$LOG" 2>&1; then
  DOMAIN_GUESS=$( { grep -oE '^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,} \{' "$TMPD/Caddyfile.orig" 2>/dev/null | head -1 | sed -E 's/^[a-zA-Z0-9-]+\.//; s/ \{$//'; } || true )
else
  die "Konnte /etc/caddy/Caddyfile nicht aus Container $CTID lesen (Protokoll: $LOG)."
fi

echo; msg "2/3  Neue Webseite"
ask DOMAIN "Deine Domain" "$DOMAIN_GUESS" is_domain
ask SUB    "Neue Subdomain (z. B. nextcloud)" "" is_sub
NEWHOST="$SUB.$DOMAIN"
if grep -qF "$NEWHOST {" "$TMPD/Caddyfile.orig"; then
  die "$NEWHOST ist in der Caddyfile bereits vorhanden. Waehle eine andere Subdomain oder bearbeite den bestehenden Block von Hand."
fi
ask UP     "Interne Adresse der Webseite (IP:Port, mit https:// falls eigenes HTTPS)" "" is_up

EMBED=0
if [ -n "${HP_EMBED+x}" ]; then
  case "$HP_EMBED" in 1|true|yes|j|J|Ja|ja) EMBED=1;; esac
elif [ "$INTERACTIVE" = 1 ]; then
  read -r -p "  In HomeHub einbetten (CSP-Freigabe fuer das Portal setzen)? [j/N] " yn
  case "${yn:-N}" in [jJyY]*) EMBED=1;; esac
else
  die "HP_EMBED ist im Automatikmodus erforderlich (0 oder 1)."
fi

PORTAL_HOST=""
if [ "$EMBED" = 1 ]; then
  # Der erste Seitenblock der Caddyfile ist das Portal (so legt es homehub-proxy-install.sh an).
  PORTAL_GUESS=$( { grep -oE '^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,} \{' "$TMPD/Caddyfile.orig" 2>/dev/null | head -1 | sed 's/ {$//'; } || true )
  [ -n "$PORTAL_GUESS" ] || PORTAL_GUESS="portal.$DOMAIN"
  ask PORTAL_HOST "Vollstaendiger Hostname des HomeHub-Portals" "$PORTAL_GUESS" is_fqdn
fi

# Gemeinsame Anmeldung ueber das Portal (Caddy forward_auth). Im Automatikmodus ohne HP_AUTH: aus.
AUTH=0
if [ -n "${HP_AUTH+x}" ]; then
  case "$HP_AUTH" in 1|true|yes|j|J|Ja|ja) AUTH=1;; esac
elif [ "$INTERACTIVE" = 1 ]; then
  read -r -p "  Nur nach Anmeldung im HomeHub-Portal erreichbar machen? [j/N] " yn
  case "${yn:-N}" in [jJyY]*) AUTH=1;; esac
fi
AUTH_UP="" AUTH_BYPASS="${HP_AUTH_BYPASS:-}"
if [ "$AUTH" = 1 ]; then
  # Interne Adresse des Portals = Ziel des ersten Seitenblocks (so legt es homehub-proxy-install.sh an).
  AUTH_GUESS=$( { sed -n '/^[a-zA-Z0-9.-]*\.[a-zA-Z][a-zA-Z]* {/,/^}/p' "$TMPD/Caddyfile.orig" | grep -m1 -E '^[[:space:]]*reverse_proxy ' | sed -E 's/^[[:space:]]*reverse_proxy ([^ {]+).*/\1/'; } || true )
  ask AUTH_UP "Interne Adresse des HomeHub-Portals (IP:Port)" "$AUTH_GUESS" is_up
fi

echo
echo "${B}Zusammenfassung${N}"
cat <<EOF
  Proxy-Container   $CTID
  Neue Adresse      https://$NEWHOST
  Ziel              $UP
  Einbettung        $([ "$EMBED" = 1 ] && echo "ja, erlaubt fuer https://$PORTAL_HOST" || echo "nein, oeffnet separat")
  Anmeldung         $([ "$AUTH" = 1 ] && echo "ueber das HomeHub-Portal ($AUTH_UP)${AUTH_BYPASS:+, ohne Portal: $AUTH_BYPASS}" || echo "nur die der Anwendung")
EOF
if [ "$INTERACTIVE" = 1 ]; then
  read -r -p "Jetzt hinzufuegen? [J/n] " a; case "${a:-J}" in [jJyY]*) ;; *) echo "Abgebrochen."; exit 0;; esac
fi

msg "3/3  Caddyfile ergaenzen und neu laden"
cp "$TMPD/Caddyfile.orig" "$TMPD/Caddyfile.new"
STREAM=0; case "${HP_STREAM:-0}" in 1|true|yes|j|J|Ja|ja) STREAM=1;; esac
{ echo; site_block "$NEWHOST" "$UP" "$EMBED" "$PORTAL_HOST" "$AUTH" "$AUTH_BYPASS" "$STREAM"; } >> "$TMPD/Caddyfile.new"

pct push "$CTID" "$TMPD/Caddyfile.new" /etc/caddy/Caddyfile.new --perms 0640 >>"$LOG" 2>&1
pct exec "$CTID" -- chown root:caddy /etc/caddy/Caddyfile.new >>"$LOG" 2>&1
if ! pct exec "$CTID" -- runuser -u caddy -- /usr/bin/caddy validate --config /etc/caddy/Caddyfile.new --envfile /etc/caddy/cloudflare.env >>"$LOG" 2>&1; then
  pct exec "$CTID" -- rm -f /etc/caddy/Caddyfile.new >>"$LOG" 2>&1 || true
  die "Die ergaenzte Caddyfile ist ungueltig. Die bestehende Konfiguration wurde NICHT veraendert (Protokoll: $LOG)."
fi
ok "Neue Caddyfile geprueft"

pct exec "$CTID" -- cp /etc/caddy/Caddyfile /etc/caddy/Caddyfile.bak >>"$LOG" 2>&1
pct exec "$CTID" -- mv /etc/caddy/Caddyfile.new /etc/caddy/Caddyfile >>"$LOG" 2>&1
pct exec "$CTID" -- systemctl reload caddy >>"$LOG" 2>&1
ok "Caddy neu geladen"

msg "Warte auf das Zertifikat fuer $NEWHOST (kann 1-2 Minuten dauern)"
up=0
for i in $(seq 1 60); do
  if pct exec "$CTID" -- journalctl -u caddy --no-pager -n 100 2>/dev/null | grep -F "$NEWHOST" | grep -qi "certificate obtained successfully\|already have certificate\|certificate is valid"; then up=1; break; fi
  sleep 2
done
if [ "$up" = 1 ]; then ok "Zertifikat fuer $NEWHOST liegt vor"
else warn "Noch kein bestaetigtes Zertifikat im Protokoll gefunden. Pruefe: pct exec $CTID -- journalctl -u caddy -n 100 --no-pager"; fi
DONE=1

echo
echo "${G}${B}$NEWHOST ist eingerichtet.${N}"
echo
cat <<EOF
${B}Noch von Hand zu erledigen${N}
1) Lokalen DNS-Eintrag auf der UniFi Dream Machine anlegen:
     $NEWHOST  ->  (IP des Caddy-Containers)
2) Falls in HomeHub eingebettet: in der Anwendungsverwaltung
     https://$NEWHOST
   als Adresse eintragen.

${B}Im Fehlerfall zurueckrollen${N}
  pct exec $CTID -- cp /etc/caddy/Caddyfile.bak /etc/caddy/Caddyfile
  pct exec $CTID -- systemctl reload caddy

${B}Verwaltung${N}
  Caddy-Protokoll     pct exec $CTID -- journalctl -u caddy -n 100 --no-pager
  Caddyfile pruefen   pct exec $CTID -- /usr/bin/caddy validate --config /etc/caddy/Caddyfile --envfile /etc/caddy/cloudflare.env
  Protokoll           $LOG
EOF
