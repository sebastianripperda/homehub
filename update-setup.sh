#!/bin/bash
# Richtet im Portal-Container die Aktualisierung aus der Oberfläche ein (als root).
# Aufruf NUR durch den Installer (homehub-install.sh: Neuinstallation und --update), nie durch ein Update selbst:
# Schlüssel und root-Logik sollen sich nicht über ein hochgeladenes Paket ändern lassen.
set -euo pipefail
SRC=/opt/homehub
[ "$(id -u)" = 0 ] || { echo "Bitte als root ausfuehren." >&2; exit 1; }
# Auftragsordner: das Portal (homehub) schreibt Paket und Auftrag, root liest
install -d -o homehub -g homehub -m 0750 /var/lib/homehub/updates
# Öffentlicher Schlüssel (nur root darf ihn ändern)
install -d -o root -g root -m 0755 /etc/homehub
install -o root -g root -m 0644 "$SRC/install/update-pubkey.pem" /etc/homehub/update-pubkey.pem
# root-Logik als eigene Kopie (ein kaputtes Update kann „Zurück“ nicht mitreißen)
install -d -o root -g root -m 0755 /usr/local/lib/homehub
install -o root -g root -m 0644 "$SRC/update.js" /usr/local/lib/homehub/update.js
cat > /usr/local/sbin/homehub-update <<'EOF'
#!/bin/sh
# HomeHub-Aktualisierung aus der Oberfläche ausführen (gestartet von homehub-update.path)
exec /usr/bin/node /usr/local/lib/homehub/update.js run
EOF
chmod 755 /usr/local/sbin/homehub-update
cat > /etc/systemd/system/homehub-update.service <<'EOF'
[Unit]
Description=HomeHub aktualisieren (Auftrag aus der Oberfläche)

[Service]
Type=oneshot
ExecStart=/usr/local/sbin/homehub-update
TimeoutStartSec=300
EOF
cat > /etc/systemd/system/homehub-update.path <<'EOF'
[Unit]
Description=HomeHub: Aktualisierungsauftrag aus der Oberfläche

[Path]
PathExists=/var/lib/homehub/updates/request
Unit=homehub-update.service

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable --now homehub-update.path >/dev/null 2>&1
echo "Aktualisierung aus der Oberfläche eingerichtet (Schlüssel $(sha256sum /etc/homehub/update-pubkey.pem | cut -c1-16))"
