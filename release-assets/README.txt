HomeHub - Installation auf Proxmox VE
=====================================

1. Dieses Archiv auf den Proxmox-Host kopieren:
     scp homehub-install.tar.gz root@<PROXMOX-IP>:/root/
2. Auf dem Proxmox-Host als root entpacken und starten:
     cd /root
     tar xzf homehub-install.tar.gz
     cd homehub-install
     bash homehub-install.sh
3. Installationsfragen beantworten. Eine oeffentliche Portal-Adresse ist optional.
   Wenn sie leer bleibt, ist das Portal direkt ueber http://<Container-IP>:8080 erreichbar.
   Es werden keine Heimnetz-Domaene und keine Hostnamen als Standard gesetzt.
4. Den einmalig angezeigten Notfall-Code sicher aufbewahren.

Aktualisieren (Daten bleiben):  bash homehub-install.sh --update <CTID>
Hilfe:                          bash homehub-install.sh --help
Protokoll bei Problemen:        /tmp/homehub-install-*.log

Der Installer bevorzugt Debian 13 und kann auf Debian 12 zurueckfallen.
Weitere Hinweise stehen im HomeHub-Repository unter docs/INSTALLATION.md.
