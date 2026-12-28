# Überblick

HomeHub besteht aus einem Node.js-HTTP-Server, einer browserseitigen Oberfläche und dem KNX/IP-Client. Der Server verwendet Node.js-Bordmittel; zusätzliche Laufzeitpakete werden nicht benötigt.

## Daten und Laufzeit

- Portal-Daten und KNX-Zustände werden im Datenverzeichnis des Containers abgelegt.
- Der Verschlüsselungsschlüssel für gespeicherte Dienst-Tokens gehört ausschließlich in dieses Verzeichnis.
- Der Installer richtet einen Systemdienst für den Portalserver ein und legt den Verwaltungsbefehl `homehub-admin` an.
- Die eingebundenen Web-Anwendungen werden separat betrieben.

## Quellaufteilung

- `server.js`: HTTP-Routen, Authentifizierung, Anwendungs- und KNX-Logik
- `auto.js`: Automatik (Szenen, Regeln, Sonnenzeiten, Feiertage, Heizplan, Abwesend, Urlaub)
- `push.js`, `proxmox.js`, `unifi.js`, `update.js`: Web Push, Proxmox-/PBS-Abfrage, UniFi-Anwesenheit, signierte Update-Pakete
- `statuslight.js`: Regeln des Statuslichts (Fehlversuche, Farbe je Benutzersicht, Quittieren) und Zertifikatsabfrage
- `lib.js`: Datenhaltung, Verschlüsselung und gemeinsam verwendete Funktionen
- `knx.js`: KNX/IP-Verbindung und Telegrammbehandlung
- `cli.js`: Verwaltungsbefehle im Container
- `ui/`: Oberfläche „Statuslicht“ (`index.html`, `statuslicht.css`, `app.js`, `haus.js`, `admin.js`, `settings.js`, `knx.js`, `sw.js`, `offline.html`, `manifest.webmanifest`, `icons/`), ohne Build-Schritt; `tools/build-ui.py` prüft und kopiert sie nach `public/neu/`. Startseite `/`, Service Worker `/sw.js`
- `tools/render-ui.js`: rendert die neue Oberfläche mit Testdaten in Chrome/Edge headless (Bildschirmfotos zur Sichtprüfung)
- `install/homehub-install.template.sh`: Installer ohne eingebettete Nutzdaten

## Oberfläche und Installer bauen

Aus dem Repository-Hauptverzeichnis:

```bash
python3 tools/build-ui.py
bash tools/build-installer.sh
```

Der Installer enthält ein komprimiertes Laufzeitpaket. Wenn du Serverdateien oder `ui/` änderst, baue den Installer erneut.

## Statuslicht

Der Server prüft jede Anwendung alle 30 s, das Portal über den Proxy alle 5 min und die HTTPS-Zertifikate alle 6 h. Eine Anwendung gilt erst nach 3 Fehlversuchen hintereinander als gestört, Besserung wirkt sofort. Die Farbe wird je Benutzer aus seiner Sicht berechnet (nur freigegebene Apps; Zertifikate für Mitglieder erst bei Rot).

| Route | Rechte | Zweck |
|---|---|---|
| `GET /api/statuslight[?fresh=1]` | Benutzer | Farbe, Satz und Gründe; `fresh` prüft sofort neu |
| `POST /api/statuslight/ack` | Admin | Störung quittieren: `{ key, reason: off\|maint\|known, duration: 1h\|evening\|7d\|up, note }` |
| `DELETE /api/statuslight/ack/:key` | Admin | Quittierung aufheben |

Quittierungen liegen in `data.json` (`acks`) und enden automatisch, wenn der Dienst wieder läuft. Schwellen lassen sich über `settings.statuslight` (`fails`, `certWarnDays`, `certErrDays`) ändern. `HOMEHUB_NO_NETCHECK=1` schaltet Zertifikats- und Proxyprüfung ab (Tests).

## Sitzungen, Live-Ereignisse und Push

- **Sitzungen:** signiertes Cookie `hh_sid` (Benutzer, Notfall, Ablauf, Passwortstand `sv`, Sitzungs-ID) plus Eintrag in `data.json` (`sessions`: Gerät, zuletzt aktiv, App ja/nein). Browser 14 Tage, installierte App 90 Tage, Notfall 2 Stunden. `GET/DELETE /api/sessions`, `POST /api/sessions/others`.
- **Live-Ereignisse:** `GET /api/events` (Server-Sent Events): `status`, `knx`, `reload`, `logout`, `ping`. Der Proxy komprimiert Anfragen mit `Accept: text/event-stream` nicht.
- **Push:** `push.js` (RFC 8291/8292, nur Node-`crypto`), VAPID-Schlüssel verschlüsselt in `data.json`, Abo je Sitzung (`pushSubs`). Auslöser: Wechsel des Statuslichts eines Benutzers (Rot, optional Bernstein, Entwarnung), dieselbe Meldung höchstens alle 6 h. `GET/POST/DELETE /api/push`, `PUT /api/push/prefs`, `POST /api/push/test`. Braucht Internet (Apple/Google).
