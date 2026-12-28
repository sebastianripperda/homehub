# Mitwirken

Danke für dein Interesse an HomeHub.

## Fehler melden

Nutze die GitHub-Vorlage für Fehlerberichte. Gib möglichst an:

- HomeHub-Version und Installationsweg
- Proxmox- und Debian-Version
- Browser und Gerät, falls es um die Oberfläche geht
- Schritte, mit denen sich das Verhalten nachvollziehen lässt
- Erwartetes und tatsächlich beobachtetes Ergebnis

Entferne vor dem Anhängen von Logs oder Screenshots Zugangsdaten, Tokens, Wiederherstellungscodes, interne Hostnamen und persönliche Informationen.

## Änderungen vorschlagen

1. Erstelle einen Branch für eine klar abgegrenzte Änderung.
2. Beschreibe im Pull Request, welches Problem gelöst wird und wie du es geprüft hast.
3. Führe `npm test` aus. Bei Änderungen an der Oberfläche zusätzlich `python3 tools/build-ui.py` ausführen.
4. Erzeuge bei Änderungen an Installer oder Laufzeitquellcode mit `bash tools/build-installer.sh` den Installer neu.
5. Ändere keine persönlichen Konfigurationen oder echten Zugangsdaten.

Bitte kennzeichne offen, wenn eine Änderung nur simuliert und nicht mit echtem Proxmox oder KNX geprüft wurde.
