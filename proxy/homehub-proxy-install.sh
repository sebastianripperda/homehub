#!/usr/bin/env bash
# =============================================================================
#  HomeHub-Proxy - Caddy-Reverse-Proxy fuer Proxmox VE (unprivilegierter LXC)
#  Richtet HTTPS fuer das HomeHub-Portal sowie Paperless-ngx, RetroHub und
#  Haus-KI ein. Zertifikate werden per DNS-01-Challenge ueber Cloudflare
#  ausgestellt - es muss dafuer kein Port aus dem Internet erreichbar sein.
#
#  Aufruf auf dem Proxmox-Host als root:   bash homehub-proxy-install.sh
#  Hilfe:                                  bash homehub-proxy-install.sh --help
#  Alle Fragen lassen sich per Umgebungsvariable HP_<NAME> vorbelegen
#  (z. B. HP_CTID, HP_IP). Mit HP_YES=1 werden Vorgaben ohne Nachfrage genutzt.
#
#  Vor dem Start noetig:
#  - Eine Domain, deren DNS bei Cloudflare liegt.
#  - Ein Cloudflare-API-Token mit den Berechtigungen "Zone:DNS:Bearbeiten" und "Zone:Zone:Lesen" fuer
#    genau diese Domain (Cloudflare-Dashboard -> Mein Profil -> API-Token ->
#    Token erstellen -> Vorlage "Zone-DNS bearbeiten", "Zone:Zone:Lesen" ergaenzen, kein Ablaufdatum).
# =============================================================================
set -Eeuo pipefail

PORT=443
LOG="/tmp/homehub-proxy-install-$$.log"
: > "$LOG"; chmod 600 "$LOG"
CREATED=0; DONE=0; CTID=""; TMPD=""; ERRLINE=""
PVE_CFG_DIR="${PVE_CFG_DIR:-/etc/pve/nodes}"

if [ -t 1 ]; then B=$'\e[1m'; G=$'\e[32m'; Y=$'\e[33m'; R=$'\e[31m'; N=$'\e[0m'; else B=""; G=""; Y=""; R=""; N=""; fi
msg()  { printf '%s\n' "${B}==>${N} $*"; }
ok()   { printf '%s\n' "  ${G}OK${N}  $*"; }
warn() { printf '%s\n' "  ${Y}Hinweis:${N} $*" >&2; }
die()  { printf '%s\n' "${R}Fehler:${N} $*" >&2; exit 1; }

usage() {
cat <<EOF
HomeHub-Proxy-Installer fuer Proxmox VE

  bash homehub-proxy-install.sh          Neuen Caddy-Reverse-Proxy-Container anlegen
  bash homehub-proxy-install.sh --help   Diese Hilfe

Vorbelegung ohne Nachfrage (Beispiele):
  HP_CTID HP_CT_HOSTNAME HP_STORAGE HP_DISK HP_RAM HP_CORES HP_BRIDGE HP_VLAN
  HP_IP HP_NETMASK HP_GW HP_DNS
  HP_DOMAIN HP_CF_TOKEN
  HP_SUB_PORTAL HP_SUB_PAPERLESS HP_SUB_RETROHUB HP_SUB_HAUSAI
  HP_UP_PORTAL HP_UP_PAPERLESS HP_UP_RETROHUB HP_UP_HAUSAI
  HP_AUTH=1 (Apps nur nach Anmeldung im HomeHub-Portal; vorher im Portal set-auth-domain setzen)
  HP_TEMPLATE (z. B. debian-13-standard_13.6-1_amd64.tar.zst) HP_TEMPLATE_STORAGE (Standard: erstes Storage fuer Vorlagen, meist local) HP_YES=1

Dieses Skript richtet nur den Reverse-Proxy-Container ein. Lokale DNS-
Eintraege auf der UniFi Dream Machine und die Einstellungen im HomeHub-
Portal selbst werden am Ende als naechste Schritte angezeigt, aber nicht
automatisch vorgenommen.
EOF
}
if [ "${1:-}" = "--help" ] || [ "${1:-}" = "-h" ]; then usage; exit 0; fi

trap 'ERRLINE=$LINENO' ERR
on_exit() {
  local code=$?
  trap - ERR EXIT
  if [ "$code" -ne 0 ] && [ "$DONE" = 0 ]; then
    if [ -n "$ERRLINE" ]; then echo >&2; echo "${R}Unerwarteter Fehler (Code $code, Zeile $ERRLINE).${N}" >&2; fi
    if [ -s "$LOG" ] && { [ -n "$ERRLINE" ] || [ "$CREATED" = 1 ]; }; then echo "Letzte Zeilen aus dem Protokoll ($LOG):" >&2; tail -n 12 "$LOG" >&2 || true; fi
    if [ "$CREATED" = 1 ] && [ -n "$CTID" ] && pct status "$CTID" >/dev/null 2>&1; then
      if [ -t 0 ] && [ "${HP_YES:-0}" != 1 ]; then
        read -r -p "Den halb fertigen Container $CTID jetzt entfernen? [J/n] " a || a=n
        case "${a:-J}" in
          [jJyY]*|"") pct stop "$CTID" >/dev/null 2>&1 || true
                     if pct destroy "$CTID" --purge >/dev/null 2>&1; then echo "Container $CTID entfernt." >&2; else echo "Entfernen fehlgeschlagen: pct destroy $CTID --purge" >&2; fi;;
        esac
      else
        echo "Container $CTID bleibt zur Fehlersuche bestehen (Entfernen: pct destroy $CTID --purge)." >&2
      fi
    fi
  fi
  [ -n "$TMPD" ] && rm -rf "$TMPD"
  exit "$code"
}
trap on_exit EXIT
trap 'echo; echo "Abgebrochen."; exit 130' INT TERM

# ---------- Eingabe -----------------------------------------------------------
INTERACTIVE=1
if [ ! -t 0 ] || [ "${HP_YES:-0}" = 1 ]; then INTERACTIVE=0; fi

# ask VAR "Frage" "Vorgabe" [pruefer] [opt] [hidden]
ask() {
  local var=$1 q=$2 def=${3-} chk=${4:-} opt=${5:-} hidden=${6:-} envn="HP_$1" val
  if [ -n "${!envn+x}" ]; then
    val=${!envn}
    if [ -n "$chk" ] && [ -n "$val" ] && ! "$chk" "$val" >&2; then die "Ungueltiger Wert in $envn: $val"; fi
    printf -v "$var" '%s' "$val"; return 0
  fi
  while :; do
    if [ "$INTERACTIVE" = 1 ]; then
      if [ "$hidden" = 1 ]; then read -r -s -p "  $q: " val; echo
      elif [ -n "$def" ]; then read -r -p "  $q [$def]: " val || die "Eingabe abgebrochen"; val=${val:-$def}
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

# ---------- Pruefer -----------------------------------------------------------
is_int()  { [[ $1 =~ ^[[:digit:]]+$ ]] || { echo "Bitte eine Zahl eingeben."; return 1; }; }
ip2int()  { local IFS=.; set -- $1; echo $(( ($1<<24) + ($2<<16) + ($3<<8) + $4 )); }
is_ip()   { local o IFS=.; [[ $1 =~ ^[[:digit:]]+\.[[:digit:]]+\.[[:digit:]]+\.[[:digit:]]+$ ]] || { echo "Keine gueltige IPv4-Adresse."; return 1; }
            for o in $1; do { [ "$o" -le 255 ] && [[ ! $o =~ ^0[[:digit:]] ]]; } || { echo "Keine gueltige IPv4-Adresse (keine fuehrenden Nullen)."; return 1; }; done; }
is_ctid() { is_int "$1" || return 1; [ "$1" -ge 100 ] || { echo "Die ID muss mindestens 100 sein."; return 1; }
            if pct status "$1" >/dev/null 2>&1 || { command -v qm >/dev/null 2>&1 && qm status "$1" >/dev/null 2>&1; }; then echo "ID $1 ist bereits vergeben."; return 1; fi; }
is_host() { [[ $1 =~ ^[a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$ ]] || { echo "Hostname: nur Buchstaben, Ziffern, Bindestrich."; return 1; }; }
SYS_NET="${HP_SYS_NET:-/sys/class/net}"   # nur fuer Tests umlenkbar
is_bridge() { [ -d "$SYS_NET/$1" ] || { echo "Bridge $1 existiert auf diesem Host nicht."; return 1; }; }
is_vlan() { is_int "$1" || return 1; if [ "$1" -ge 1 ] && [ "$1" -le 4094 ]; then return 0; fi; echo "VLAN 1-4094."; return 1; }
is_mask() {
  if [[ $1 =~ ^[[:digit:]]+$ ]]; then if [ "$1" -ge 8 ] && [ "$1" -le 30 ]; then return 0; fi; echo "Praefix 8-30 erwartet."; return 1; fi
  is_ip "$1" || return 1
  mask2pfx "$1" >/dev/null || { echo "Keine gueltige Netzmaske."; return 1; }
}
mask2pfx() {
  if [[ $1 =~ ^[[:digit:]]+$ ]]; then echo "$1"; return 0; fi
  local m n=0 i back; m=$(ip2int "$1")
  for i in $(seq 31 -1 0); do if (( (m>>i)&1 )); then n=$((n+1)); else break; fi; done
  back=$(( n==0 ? 0 : (0xFFFFFFFF << (32-n)) & 0xFFFFFFFF ))
  if [ "$back" -eq "$m" ] && [ "$n" -ge 8 ] && [ "$n" -le 30 ]; then echo "$n"; else return 1; fi
}
same_net() { local mask=$(( (0xFFFFFFFF << (32-$3)) & 0xFFFFFFFF )); [ $(( $(ip2int "$1") & mask )) -eq $(( $(ip2int "$2") & mask )) ]; }
ip_in_configs() { grep -rqsF -e "ip=$1/" -e "ip=$1," "$PVE_CFG_DIR" 2>/dev/null; }
is_domain()  { [[ $1 =~ ^([a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,}$ ]] || { echo "Keine gueltige Domain, z. B. beispiel.de"; return 1; }; }
is_sub()     { [[ $1 =~ ^[a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$ ]] || { echo "Nur Buchstaben, Ziffern, Bindestrich."; return 1; }; }
is_up()      { [[ $1 =~ ^(https?://)?[A-Za-z0-9._-]+:[[:digit:]]{1,5}$ ]] || { echo "Erwartet wird IP:Port, z. B. 192.168.1.20:8096 (bei Diensten mit eigenem HTTPS: https://192.168.1.20:443)."; return 1; }; }

# Caddyfile-Block fuer eine Seite: site_block <host> <upstream> <embed 0|1> [portal-host]
# Bei Einbettung wird nur frame-ancestors der App-CSP ersetzt, der Rest der CSP bleibt erhalten.
# https://-Upstreams (eigenes, meist selbst signiertes Zertifikat) werden ohne Zertifikatspruefung angesprochen.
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
is_cftoken() { [[ $1 =~ ^[A-Za-z0-9_-]{30,}$ ]] || { echo "Das sieht nicht wie ein Cloudflare-API-Token aus."; return 1; }; }

preflight() {
  [ "$(id -u)" = 0 ] || die "Bitte als root auf dem Proxmox-Host ausfuehren."
  local c; for c in pct pvesm pveam curl openssl; do command -v "$c" >/dev/null 2>&1 || die "\"$c\" wurde nicht gefunden. Laeuft das Script auf einem Proxmox-VE-Host?"; done
  TMPD=$(mktemp -d); chmod 700 "$TMPD"
}

echo "${B}HomeHub-Proxy - Caddy-Reverse-Proxy fuer Proxmox VE${N}"
echo "Richtet HTTPS fuer das HomeHub-Portal, Paperless-ngx, RetroHub und Haus-KI ein."
echo
preflight

echo; msg "1/4  Proxmox-Container"
ask CTID     "Neue Container-ID" "" is_ctid
ask CT_HOSTNAME "Hostname des Containers" "caddy" is_host
ask STORAGE  "Storage fuer den Container" "local-lvm"
ask DISK     "Laufwerksgroesse in GB" "2" is_int
ask RAM      "Arbeitsspeicher in MB" "512" is_int
ask CORES    "CPU-Kerne" "1" is_int
BR_DEF=""
if command -v ip >/dev/null 2>&1 && command -v awk >/dev/null 2>&1; then BR_DEF=$(ip route 2>/dev/null | awk '/^default/{print $5; exit}' || true); fi
BR_DEF=${BR_DEF:-vmbr0}
ask BRIDGE   "Netzwerk-Bridge" "$BR_DEF" is_bridge
ask VLAN     "VLAN-Tag (leer = keins)" "" is_vlan opt
ask IP       "IP-Adresse des Proxy-Containers" "" is_ip
ask NETMASK  "Netzmaske (z. B. 255.255.255.0 oder 24)" "255.255.255.0" is_mask
PFX=$(mask2pfx "$NETMASK")
GW_DEF=""; if [[ $IP =~ ^([[:digit:]]+\.[[:digit:]]+\.[[:digit:]]+)\. ]]; then GW_DEF="${BASH_REMATCH[1]}.1"; fi
ask GW       "Gateway (UniFi Dream Machine)" "$GW_DEF" is_ip
same_net "$IP" "$GW" "$PFX" || die "Das Gateway $GW liegt nicht im Netz von $IP/$PFX."
ask DNS      "DNS-Server (UniFi Dream Machine)" "$GW" is_ip

msg "Pruefe Netzwerk ..."
[ "$IP" != "$GW" ] || die "IP-Adresse und Gateway sind identisch."
if ip_in_configs "$IP"; then die "Die IP $IP ist bereits in einer Proxmox-Gast-Konfiguration eingetragen."; fi
if ping -c1 -W2 "$IP" >/dev/null 2>&1; then die "Die IP $IP antwortet bereits im Netz. Waehle eine freie Adresse."; fi
ok "$IP ist frei"

echo; msg "2/4  Domain und Cloudflare"
ask DOMAIN   "Deine Domain (DNS bei Cloudflare)" "" is_domain
ask CF_TOKEN "Cloudflare-API-Token (Zone:DNS:Bearbeiten + Zone:Zone:Lesen fuer $DOMAIN)" "" is_cftoken "" 1
ask SUB_PORTAL    "Subdomain fuer das HomeHub-Portal" "portal" is_sub
ask SUB_PAPERLESS "Subdomain fuer Paperless-ngx" "paperless" is_sub
ask SUB_RETROHUB  "Subdomain fuer RetroHub" "retro" is_sub
ask SUB_HAUSAI    "Subdomain fuer Haus-KI" "ki" is_sub

echo; msg "3/4  Interne Adressen der Dienste (IP:Port)"
echo "  Das sind die Adressen, unter denen HomeHub und die Dienste JETZT im Heimnetz erreichbar sind."
echo "  Dienste mit eigenem HTTPS mit https:// davor angeben, z. B. https://192.168.1.23:443."
ask UP_PORTAL     "HomeHub-Portal"  "" is_up
ask UP_PAPERLESS  "Paperless-ngx"   "" is_up
ask UP_RETROHUB   "RetroHub"        "" is_up
ask UP_HAUSAI     "Haus-KI"         "" is_up

echo; msg "4/4  Debian-Vorlage vorbereiten"
# Vorlagen liegen auf einem Storage mit Inhaltstyp "vztmpl" (meist "local"), nicht auf dem
# Container-Storage (z. B. local-lvm kann keine Vorlagen aufnehmen).
TSTOR="${HP_TEMPLATE_STORAGE:-}"
[ -n "$TSTOR" ] || TSTOR=$( { pvesm status -content vztmpl 2>/dev/null | awk 'NR>1 && $3=="active" {print $1}' | head -n 1; } || true )
[ -n "$TSTOR" ] || die "Kein Storage fuer Container-Vorlagen gefunden (pvesm status -content vztmpl). Setze HP_TEMPLATE_STORAGE."
pvesm status -content vztmpl 2>/dev/null | awk -v s="$TSTOR" 'NR>1 && $1==s {f=1} END {exit !f}' \
  || die "Storage \"$TSTOR\" kann keine Container-Vorlagen aufnehmen (Inhaltstyp vztmpl fehlt). Meist ist es \"local\"."
tpl_local() { { pveam list "$TSTOR" 2>/dev/null | awk -v p="$1" '$1 ~ p {print $1}' | sed 's#.*/##' | sort -V | tail -n 1; } || true; }
TPL="${HP_TEMPLATE:-}"
[ -n "$TPL" ] || TPL=$(tpl_local debian-13-standard)
if [ -z "$TPL" ]; then
  pveam update >>"$LOG" 2>&1 || true
  TPL=$( { pveam available --section system 2>/dev/null | awk '/debian-13-standard/{print $2}' | sort -V | tail -n 1; } || true )
  if [ -z "$TPL" ]; then
    warn "Keine Debian-13-Vorlage gefunden, weiche auf Debian 12 aus."
    TPL=$( { pveam available --section system 2>/dev/null | awk '/debian-12-standard/{print $2}' | sort -V | tail -n 1; } || true )
  fi
fi
[ -n "$TPL" ] || die "Keine Debian-Vorlage gefunden (pveam available)."
TPL_DL=0
[ -n "$(tpl_local "$TPL")" ] || TPL_DL=1
ok "Vorlage $TPL auf Storage $TSTOR$([ "$TPL_DL" = 1 ] && echo " (wird heruntergeladen)")"

echo
echo "${B}Zusammenfassung${N}"
cat <<EOF
  Container   $CTID ($CT_HOSTNAME), $CORES Kern(e), $RAM MB RAM, $DISK GB auf $STORAGE
  Netzwerk    $IP/$PFX, Gateway $GW, DNS $DNS, Bridge $BRIDGE${VLAN:+, VLAN $VLAN}
  Domain      $DOMAIN (Zertifikate ueber Cloudflare-DNS, kein offener Port noetig)
  Portal      https://$SUB_PORTAL.$DOMAIN      -> $UP_PORTAL
  Paperless   https://$SUB_PAPERLESS.$DOMAIN   -> $UP_PAPERLESS
  RetroHub    https://$SUB_RETROHUB.$DOMAIN    -> $UP_RETROHUB
  Haus-KI     https://$SUB_HAUSAI.$DOMAIN      -> $UP_HAUSAI
EOF
if [ "$INTERACTIVE" = 1 ]; then
  read -r -p "Jetzt installieren? [J/n] " a; case "${a:-J}" in [jJyY]*) ;; *) echo "Abgebrochen."; exit 0;; esac
fi

# ---------- Container -------------------------------------------------------------
if [ "$TPL_DL" = 1 ]; then
  msg "Vorlage $TPL herunterladen"
  pveam download "$TSTOR" "$TPL" >>"$LOG" 2>&1 || die "Download der Vorlage $TPL fehlgeschlagen (Protokoll: $LOG)."
fi
msg "Container $CTID anlegen"
NET0="name=eth0,bridge=$BRIDGE,ip=$IP/$PFX,gw=$GW${VLAN:+,tag=$VLAN}"
CREATED=1
pct create "$CTID" "$TSTOR:vztmpl/$TPL" \
  --hostname "$CT_HOSTNAME" --unprivileged 1 --features nesting=1 --onboot 1 \
  --cores "$CORES" --memory "$RAM" --swap 256 --rootfs "$STORAGE:$DISK" \
  --net0 "$NET0" --nameserver "$DNS" --timezone host \
  --description "HomeHub-Proxy (Caddy, installiert mit homehub-proxy-install.sh)" >>"$LOG" 2>&1
ok "Container angelegt (unprivilegiert)"
pct start "$CTID" >>"$LOG" 2>&1

msg "Warte auf das Netzwerk im Container"
for i in $(seq 1 30); do pct exec "$CTID" -- getent hosts deb.debian.org >/dev/null 2>&1 && break; sleep 1; done
ok "Netzwerk bereit"

cexec() { pct exec "$CTID" -- "$@"; }
cexec_log() { pct exec "$CTID" -- "$@" >>"$LOG" 2>&1; }

msg "Installiere Caddy mit Cloudflare-DNS-Modul (dauert etwa eine Minute)"
cat > "$TMPD/setup.sh" <<'SETUP_EOF'
set -Eeuo pipefail
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq ca-certificates curl >/dev/null

id caddy >/dev/null 2>&1 || useradd --system --home /var/lib/caddy --shell /usr/sbin/nologin caddy
mkdir -p /etc/caddy /var/lib/caddy /var/log/caddy
chown -R caddy:caddy /var/lib/caddy /var/log/caddy
chown root:caddy /etc/caddy   # caddy muss den Ordner betreten koennen
chmod 750 /etc/caddy

# Vorgefertigter Caddy-Build inkl. Cloudflare-DNS-Modul ueber die offizielle
# Caddy-Download-API - kein lokaler Go-Compiler noetig.
curl -fsSL "https://caddyserver.com/api/download?os=linux&arch=amd64&p=github.com%2Fcaddy-dns%2Fcloudflare" -o /usr/bin/caddy
chmod 755 /usr/bin/caddy
/usr/bin/caddy version >/dev/null

cat > /etc/systemd/system/caddy.service <<'UNIT_EOF'
[Unit]
Description=HomeHub-Proxy (Caddy)
After=network-online.target
Wants=network-online.target

[Service]
User=caddy
Group=caddy
EnvironmentFile=/etc/caddy/cloudflare.env
ExecStart=/usr/bin/caddy run --config /etc/caddy/Caddyfile
ExecReload=/usr/bin/caddy reload --config /etc/caddy/Caddyfile --force
Restart=on-failure
RestartSec=3
AmbientCapabilities=CAP_NET_BIND_SERVICE
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=/var/lib/caddy /var/log/caddy
PrivateTmp=true

[Install]
WantedBy=multi-user.target
UNIT_EOF

systemctl daemon-reload
systemctl enable caddy >/dev/null 2>&1
SETUP_EOF
pct push "$CTID" "$TMPD/setup.sh" /root/hp-setup.sh --perms 0700 >>"$LOG" 2>&1
cexec_log bash /root/hp-setup.sh
cexec_log rm -f /root/hp-setup.sh
ok "Caddy installiert"

msg "Richte Caddyfile und Zugangsdaten ein"
printf 'CF_API_TOKEN=%s\n' "$CF_TOKEN" > "$TMPD/cloudflare.env"
pct push "$CTID" "$TMPD/cloudflare.env" /etc/caddy/cloudflare.env --perms 0600 >>"$LOG" 2>&1
cexec_log chown caddy:caddy /etc/caddy/cloudflare.env

PORTAL_HOST="$SUB_PORTAL.$DOMAIN"
# HP_AUTH=1: Paperless, RetroHub und Haus-KI nur nach Anmeldung im Portal (Caddy forward_auth).
# Voraussetzung im Portal: homehub-admin set-auth-domain <domain>.
# Ausnahmen fuer Apps/Geraete mit eigener Anmeldung: Paperless /api/* (Handy-App), Haus-KI /agent/* und
# Gaeste-Links /gast*, /api/guest* (Haus-KI ab 1.21.0 prueft dort selbst: Token mit Ablauf, Cookie hk_guest).
AUTH=0; case "${HP_AUTH:-0}" in 1|true|yes|j|J|Ja|ja) AUTH=1;; esac
AUTH_UP="$UP_PORTAL"
{
  printf '{\n\temail admin@%s\n}\n' "$DOMAIN"
  echo; site_block "$PORTAL_HOST" "$UP_PORTAL" 0
  echo; site_block "$SUB_PAPERLESS.$DOMAIN" "$UP_PAPERLESS" 1 "$PORTAL_HOST" "$AUTH" "/api/*"
  echo; site_block "$SUB_RETROHUB.$DOMAIN" "$UP_RETROHUB" 1 "$PORTAL_HOST" "$AUTH"
  echo; site_block "$SUB_HAUSAI.$DOMAIN" "$UP_HAUSAI" 1 "$PORTAL_HOST" "$AUTH" "/agent/* /gast* /api/guest*" 1
} > "$TMPD/Caddyfile"
pct push "$CTID" "$TMPD/Caddyfile" /etc/caddy/Caddyfile --perms 0640 >>"$LOG" 2>&1
cexec_log chown root:caddy /etc/caddy/Caddyfile
cexec_log runuser -u caddy -- /usr/bin/caddy validate --config /etc/caddy/Caddyfile --envfile /etc/caddy/cloudflare.env || die "Die erzeugte Caddyfile ist ungueltig (Protokoll: $LOG)."
ok "Caddyfile geprueft"

msg "Starte Caddy und fordere Zertifikate an (kann 1-2 Minuten dauern)"
cexec_log systemctl restart caddy
up=0
for i in $(seq 1 60); do
  if cexec journalctl -u caddy --no-pager -n 50 2>/dev/null | grep -q "certificate obtained successfully"; then up=1; break; fi
  if ! cexec systemctl is-active --quiet caddy; then break; fi
  sleep 2
done
if [ "$up" = 1 ]; then ok "Mindestens ein Zertifikat wurde ausgestellt"
else warn "Noch kein bestaetigtes Zertifikat im Protokoll gefunden. Pruefe: pct exec $CTID -- journalctl -u caddy -n 80 --no-pager"; fi
DONE=1

echo
echo "${G}${B}HomeHub-Proxy ist installiert.${N}"
echo
cat <<EOF
${B}Adressen${N}
  https://$SUB_PORTAL.$DOMAIN      -> $UP_PORTAL
  https://$SUB_PAPERLESS.$DOMAIN   -> $UP_PAPERLESS
  https://$SUB_RETROHUB.$DOMAIN    -> $UP_RETROHUB
  https://$SUB_HAUSAI.$DOMAIN      -> $UP_HAUSAI

${B}Noch von Hand zu erledigen${N}

1) Lokale DNS-Eintraege auf der UniFi Dream Machine anlegen
   (UniFi-Network-App -> Einstellungen -> Netzwerke -> lokale DNS-Eintraege),
   jeweils als A-Eintrag auf die Proxy-IP $IP:
     $SUB_PORTAL.$DOMAIN
     $SUB_PAPERLESS.$DOMAIN
     $SUB_RETROHUB.$DOMAIN
     $SUB_HAUSAI.$DOMAIN

2) Im HomeHub-Portal unter Einstellungen -> Reverse-Proxy:
   - Oeffentliche Adresse: https://$SUB_PORTAL.$DOMAIN
   - Vertrauenswuerdige Proxy-IP: $IP
   Danach fuer jede Anwendung in der Anwendungsverwaltung die jeweilige
   https-Adresse eintragen (z. B. https://$SUB_PAPERLESS.$DOMAIN).

3) Dieser Proxy ist aktuell nur im Heimnetz erreichbar, da kein Port auf der
   Dream Machine weitergeleitet ist. Fuer spaeteren Zugriff von aussen genuegt
   eine Portweiterleitung von Port 443 auf $IP:443 - die Zertifikate bleiben
   dabei gueltig und muessen nicht neu eingerichtet werden.

${B}Verwaltung${N}
  Konsole im Container      pct enter $CTID
  Caddy-Protokoll           pct exec $CTID -- journalctl -u caddy -n 100 --no-pager
  Caddyfile pruefen         pct exec $CTID -- /usr/bin/caddy validate --config /etc/caddy/Caddyfile --envfile /etc/caddy/cloudflare.env
  Caddy neu laden           pct exec $CTID -- systemctl reload caddy
  Installationsprotokoll    $LOG
EOF
