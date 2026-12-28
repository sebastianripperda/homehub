# HomeHub

HomeHub ist ein selbst gehostetes Portal für den Haushalt. Es bündelt Web-Anwendungen, KNX-Steuerung und Benutzerrechte in einer responsiven Oberfläche für PC, Tablet und Smartphone.

HomeHub läuft **eigenständig**: Ein Proxmox-Container mit Node.js genügt, zusätzliche Laufzeitpakete, Cloud-Konten oder andere Projekte sind nicht nötig. Alle Anbindungen (KNX, Proxmox, UniFi, Web-Anwendungen, Haus-KI, RetroHub) sind optional und bleiben aus, bis du sie selbst einträgst. Der Installer setzt keine Domäne, keine Hostnamen und keine Beispieldaten.

> **Projektstatus:** HomeHub wird in einem echten Haushalt mit KNX, Proxmox und Wand-Tablet betrieben. Die automatisierten Tests verwenden simulierte Gegenstellen (KNX-Gateway, Proxmox, UniFi, RetroHub). Andere KNX-Installationen, Browser und Netzwerke sind weniger erprobt. Bitte prüfe Code und Netzwerkkonfiguration vor einem produktiven Einsatz.

## Funktionen

**Portal**
- Responsive Oberfläche „Statuslicht“ für PC, Tablet und Smartphone, hell und dunkel, als App installierbar (PWA, offline-fähige Hülle)
- Anwendungen einbinden (Jellyfin, Paperless-ngx, Vaultwarden, Home Assistant oder beliebige Web-Apps), mit Kacheln für Jellyfin, Paperless und RetroHub
- Benutzer, Räume und Rechte, einschließlich Tablet-Konten; Sitzungsübersicht und Notfallcode
- **Statuslicht:** eine Ampel für das ganze Heimnetz – Erreichbarkeit der Apps, HTTPS-Zertifikate, Proxy, optional Proxmox-Sicherungen, Speicherplatz und Neustart einzelner Container
- Push-Mitteilungen (Web Push ohne Fremddienst-Bibliothek) für Störungen, Automatik und Anfragen aus Apps

**Haus (KNX)**
- Licht, Dimmer, Schalter, Rollläden und Thermostate über KNX/IP, getrennte Adressen für Befehl und Rückmeldung, Telegramm-Monitor
- **Automatik:** Szenen, Regeln nach Uhrzeit, Sonnenauf- und -untergang oder Anwesenheit, Feiertage, „Heute aussetzen“
- Heizplan je Raum, Abwesend-Modus und Urlaubsmodus mit Anwesenheitssimulation
- Verlauf je Raum: Temperaturen, geschätzte Heizzeiten, Licht und Rollläden
- Optional Anwesenheit über einen UniFi-Controller (WLAN-Geräte)

**Wand-Tablet**
- Raster aller Räume, Szenen, Diashow mit Uhr, Kalender, Wetter, Verbrauch und eigenen Fotos, Nachtmodus
- PIN zum Beenden, Sprachsteuerung über eine eigene Gegenstelle (z. B. Haus-KI)

**Betrieb**
- Proxmox-Installer für einen unprivilegierten LXC-Container, Aktualisierung ohne Datenverlust mit Rückfall bei Fehlstart
- Signierte Update-Pakete (`.hhpkg`), im Portal einspielbar
- Optionale Skripte für einen Caddy-Reverse-Proxy mit Let's-Encrypt-Zertifikaten über Cloudflare-DNS und gemeinsamer Anmeldung (`proxy/`, siehe [`docs/PROXY.md`](docs/PROXY.md))
- Node.js-Server ohne zusätzliche Laufzeitpakete

## Schnellstart auf Proxmox VE

1. Lade `homehub-install.tar.gz` aus dem GitHub-Release auf deinen Proxmox-Host. Das Archiv enthält den Installer und eine Kurzanleitung.
2. Entpacke es auf dem Proxmox-Host und starte den Installer als `root`:

   ```bash
   tar xzf homehub-install.tar.gz
   cd homehub-install
   bash homehub-install.sh
   ```

3. Beantworte die Installationsfragen und notiere den einmalig angezeigten Notfallcode sicher.
4. Rufe das Portal unter `http://<Container-IP>:8080` auf.

Der Installer setzt **keine Heimnetz-Domäne und keine Hostnamen als Standard**. Eine öffentliche Portal-Adresse ist optional. Wenn du sie nicht einträgst, erreichst du das Portal direkt über die Container-IP. Die öffentlichen Adressen der Anwendungen bleiben zunächst leer und können anschließend in der Anwendungsverwaltung eingetragen werden.

Die Installationswerte können mit `HH_*`-Umgebungsvariablen vorbelegt werden. Für den Automatikmodus ist `HH_YES=1` erforderlich. Lies vorher die verfügbaren Optionen mit:

```bash
bash homehub-install.sh --help
```

### Aktualisieren

Auf dem Proxmox-Host:

```bash
bash homehub-install.sh --update <CTID>
```

Die Portal-Konfiguration und gespeicherten Daten bleiben erhalten. Der Installer hält die vorherige Programmversion im Container für einen Rollback bereit.

## Netzwerk und Sicherheit

Das Portal lauscht intern auf HTTP-Port `8080`. TLS-Zertifikate und Reverse-Proxy sind nicht Bestandteil dieses Projekts. Wenn du einen Proxy verwendest, richte eigene DNS-Namen und Proxy-Ziele ein und hinterlege in HomeHub nur die tatsächlich vertrauenswürdige Proxy-IP. **Leite Port `8080` nicht ungeschützt ins öffentliche Internet weiter.** Verwende starke, individuelle Passwörter und bewahre den Notfallcode sicher auf.

HomeHub speichert Anmeldedaten und Tokens für angebundene Dienste. Teile niemals `secret.key`, Portal-Daten, Wiederherstellungscodes oder echte Zugangsdaten. Hinweise zur verantwortungsvollen Meldung von Sicherheitsproblemen stehen in [`SECURITY.md`](SECURITY.md).

## Voraussetzungen

- Proxmox VE und Zugriff als `root` für die Container-Installation
- Debian-LXC-Vorlage; der Installer bevorzugt Debian 13 und kann auf Debian 12 zurückfallen
- Node.js 18 oder neuer im Container
- Optional: Netzwerkzugriff des Containers auf die KNX/IP-Schnittstelle und die gewünschten Web-Anwendungen
- Push-Mitteilungen brauchen Internetzugang (Apple/Google); alles andere läuft im Heimnetz ohne Internet
- Für sicheren Zugriff von außen: separat eingerichteter Reverse-Proxy mit TLS und passende Firewall-Regeln

## Entwicklung und Tests

Die Tests starten lokale Portalserver mit simulierten Gegenstellen (KNX-Gateway, Proxmox, UniFi, RetroHub). Jeder Lauf wählt freie lokale Ports. Es werden keine Telegramme an echte KNX-Geräte gesendet.

```bash
npm test
npm run build:release
```

`npm run build:release` baut die Oberfläche und den Installer neu und erzeugt das Installationsarchiv unter `release-assets/homehub-install.tar.gz`. `npm run build:package` erzeugt ein signiertes Update-Paket; dafür brauchst du einen eigenen Signaturschlüssel (siehe [`docs/PUBLISHING.md`](docs/PUBLISHING.md)).

## Projektdateien

- `server.js`, `cli.js`, `lib.js`, `knx.js`: Server, Admin-Befehle, gemeinsame Funktionen und KNX/IP
- `auto.js`, `statuslight.js`, `push.js`, `proxmox.js`, `unifi.js`, `update.js`: Automatik, Statuslicht, Web Push, Proxmox-, UniFi-Anbindung und Aktualisierung
- `ui/`: Oberflächenquellen (Statuslicht)
- `public/neu/`: daraus erzeugte, ausgelieferte Oberfläche
- `install/` und `homehub-install.sh`: Installer-Vorlage und fertiger Installer
- `release-assets/`: Installationsarchiv für ein GitHub-Release
- `tools/`: Build- und Paketierungsskripte
- `test-*.js`: Tests mit simulierten Gegenstellen (`npm test`)
- `proxy/`: optionale Reverse-Proxy-Skripte
- `docs/`: Installations-, Architektur-, KNX- und Veröffentlichungshinweise
- `.github/`: Vorlagen für Fehlerberichte, Funktionswünsche und Pull Requests

Für die Veröffentlichung des Repositories und eines GitHub-Releases siehe [`docs/PUBLISHING.md`](docs/PUBLISHING.md). Hinweise zu Installation und KNX stehen in [`docs/INSTALLATION.md`](docs/INSTALLATION.md) und [`docs/KNX.md`](docs/KNX.md).

## Mitwirken und Lizenz

Fehlerberichte, Vorschläge und Pull Requests sind willkommen. Bitte entferne vorher Tokens, Passwörter, öffentliche IP-Adressen und persönliche Daten. Siehe [`CONTRIBUTING.md`](CONTRIBUTING.md).

HomeHub steht unter der [MIT-Lizenz](LICENSE).
