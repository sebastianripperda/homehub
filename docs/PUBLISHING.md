# HomeHub veröffentlichen

Diese Anleitung beschreibt, wie eine neue HomeHub-Version auf GitHub erscheint und wie du HomeHub mit einem eigenen Signaturschlüssel baust.

## Inhalt des Repositorys

- `README.md`: Projektübersicht und Schnellstart
- `server.js`, `cli.js`, `lib.js`, `knx.js`, `auto.js` und weitere Module: Server und Laufzeitcode
- `ui/` und `public/neu/`: Oberflächenquellen und die daraus erzeugte Auslieferung
- `install/` und `homehub-install.sh`: Installer-Vorlage und fertiger Proxmox-Installer
- `proxy/`: optionale Reverse-Proxy-Skripte
- `release-assets/`: Installationsarchiv mit Kurzanleitung
- `docs/`: Installation, Architektur, KNX, Proxy und Veröffentlichung
- `.github/`: Vorlagen für Fehlerberichte, Wünsche und Pull Requests
- `LICENSE`, `SECURITY.md`, `CONTRIBUTING.md`, `CHANGELOG.md`: Lizenz und Projektregeln

## Vor jeder Veröffentlichung

1. Keine persönlichen Daten: keine echten IP-Adressen, Hostnamen, Domänen, Namen, Zugangsdaten oder Produktionskonfigurationen. Beispieladressen stammen aus `192.168.1.x` und `example.org`. `secret.key`, `data.json`, `history.json`, Fotos, `.env` und Protokolle gehören nie ins Repository.
2. Version in `package.json` und `CHANGELOG.md` erhöhen.
3. Tests und Builds ausführen:

   ```bash
   npm test
   npm run build:release
   npm run build:package
   bash -n homehub-install.sh
   ```

4. `git status` und die gestagten Änderungen durchlesen.

`npm test` verwendet simulierte Gegenstellen. Ein erfolgreicher Lauf ersetzt keinen Test auf echtem Proxmox oder mit echter KNX-Hardware.

## Release auf GitHub

```bash
git tag -a vX.Y.Z -m "HomeHub X.Y.Z"
git push origin main vX.Y.Z
```

Lege danach unter **Releases** ein Release zum Tag an, übernimm die Einträge aus `CHANGELOG.md` und hänge an:

- `release-assets/homehub-install.tar.gz` (Installer mit Kurzanleitung)
- `dist/homehub-X.Y.Z.hhpkg` (signiertes Update-Paket für Einstellungen › Aktualisierung)

## Signierte Update-Pakete

Der Container nimmt nur Update-Pakete an, deren Signatur zum öffentlichen Schlüssel in `/etc/homehub/update-pubkey.pem` passt. Der Installer bringt dafür `install/update-pubkey.pem` mit.

- Mit dem Installer aus einem GitHub-Release kannst du die Pakete aus späteren GitHub-Releases einspielen.
- Baust du HomeHub selbst, legt `npm run build:package` beim ersten Mal einen eigenen Schlüssel unter `~/.homehub/signing-key.pem` an (nie ins Repository). Lösche vorher `install/update-pubkey.pem`, damit der passende öffentliche Schlüssel neu geschrieben wird, baue den Installer neu und führe ihn einmal mit `--update <CTID>` aus.
- Ohne passendes Paket funktioniert die Aktualisierung immer auch über `bash homehub-install.sh --update <CTID>` auf dem Proxmox-Host.

Teile niemals `secret.key`, den privaten Signaturschlüssel, Portal-Daten, Wiederherstellungscodes oder echte Zugangsdaten.
