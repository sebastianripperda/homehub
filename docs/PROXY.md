# HTTPS-Reverse-Proxy (Caddy)

Zwei Skripte im Ordner `proxy/` richten einen eigenen Caddy-Container auf Proxmox ein. Zertifikate kommen per Cloudflare-DNS-Challenge, es muss also kein Port offen sein.

## Voraussetzungen

- Proxmox-Host, Ausfuehrung als root
- Domain bei Cloudflare, API-Token mit `Zone:DNS:Bearbeiten` und `Zone:Zone:Lesen` fuer diese Domain, ohne Ablaufdatum (sonst scheitert die Zertifikatserneuerung)
- Interne IP:Port von Portal, Paperless-ngx, RetroHub und Haus-KI. Dienste, die intern selbst HTTPS sprechen, mit `https://` davor angeben (z. B. `https://192.168.1.23:443`); Caddy prueft deren (meist selbst signiertes) Zertifikat dann nicht.

## Einbettung

Fuer eingebettete Dienste entfernt Caddy `X-Frame-Options` und ersetzt in der Content-Security-Policy der App **nur** die Direktive `frame-ancestors` durch `'self' https://<portal-host>`. Alle anderen CSP-Regeln der App bleiben erhalten. Sendet die App keine CSP, setzt Caddy eine, die nur `frame-ancestors` enthaelt.

## Erstinstallation

```bash
bash proxy/homehub-proxy-install.sh
```

Alle Fragen lassen sich per `HP_<NAME>` vorbelegen, mit `HP_YES=1` laeuft das Skript ohne Nachfrage (siehe `--help`).

## Weitere Webseite hinzufuegen

```bash
bash proxy/homehub-proxy-add-site.sh
```

Das Skript validiert die neue Konfiguration, bevor es sie uebernimmt, und legt `Caddyfile.bak` an. Rueckgaengig machen:

```bash
pct exec <CTID> -- cp /etc/caddy/Caddyfile.bak /etc/caddy/Caddyfile
pct exec <CTID> -- systemctl reload caddy
```

## Danach von Hand

1. Lokale DNS-Eintraege auf der UniFi Dream Machine: jede Subdomain zeigt auf die IP des Caddy-Containers.
2. In HomeHub die oeffentliche Adresse und die vertrauenswuerdige Proxy-IP eintragen.
3. Fuer Zugriff von unterwegs: VPN auf dem Router (z. B. WireGuard auf der UDM), DNS im VPN = Router. Eine Portfreigabe von 443 ist moeglich, dann aber vorher Zwei-Faktor-Anmeldung und die Ausnahmepfade (Abschnitt Gemeinsame Anmeldung) aufs Heimnetz beschraenken.

## Tests

```bash
bash tests/proxy/run-tests.sh
```

Der Test laeuft gegen Stub-Befehle und ersetzt keinen echten Lauf auf Proxmox.

## Gemeinsame Anmeldung über das Portal

Mit `HP_AUTH=1` (Install-Skript: Paperless, RetroHub, Haus-KI; Add-Site: je Seite) sind die Anwendungen nur nach Anmeldung im HomeHub-Portal erreichbar. Caddy fragt dazu bei jeder Anfrage per `forward_auth` den Prüfpunkt `/api/auth/verify` des Portals. Ist niemand angemeldet, leitet das Portal zur Anmeldung um und danach zurück zur Anwendung.

Voraussetzungen im Portal:

```bash
homehub-admin set-public-url https://portal.beispiel.de
homehub-admin set-proxy <IP des Caddy-Containers>
homehub-admin set-auth-domain beispiel.de
```

Sicherheit:
- `Remote-User`/`Remote-Groups` von außen entfernt Caddy immer; gesetzt werden sie nur aus der Antwort des Portals.
- Das Portal-Cookie (`hh_sid`) wird nicht an die Anwendungen weitergereicht.
- Der Prüfpunkt antwortet nur der vertrauenswürdigen Proxy-IP.

Ausnahmen für Apps mit eigener Anmeldung (Handy-/TV-Apps): Anfragen mit `Authorization`- oder Jellyfin-Token-Header laufen immer am Portal vorbei, dazu die Pfade aus `HP_AUTH_BYPASS`. Empfehlungen:

| Anwendung | Portal-Anmeldung | Ausnahmen |
|---|---|---|
| Paperless-ngx | ja, plus automatische Anmeldung (`PAPERLESS_ENABLE_HTTP_REMOTE_USER=true`) | `/api/*` (Handy-App) |
| Haus-KI | ja | `/agent/*` |
| RetroHub | ja | – |
| Vaultwarden | ja (nur Weboberfläche) | `/identity/* /api/* /notifications/* /icons/* /events/* /alive` (Bitwarden-Apps) |
| Jellyfin | **nein** – TV- und Handy-Apps melden sich direkt an | – |

**Wichtig bei automatischer Anmeldung (Remote-User):** Die Anwendung muss so abgesichert sein, dass sie nur Anfragen vom Caddy-Container annimmt. Sonst kann sich jemand im Heimnetz direkt an der IP der Anwendung mit einem selbst gesetzten `Remote-User`-Header als beliebiger Benutzer ausgeben.
