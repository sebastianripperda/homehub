# Änderungsprotokoll

## Unveröffentlicht

## 2.23.0 – 30.12.2026

- **Bedienung auf Handy, Tablet und PC überarbeitet** (UX-Prüfung in 8 Breiten). Am PC sieht alles aus wie bisher.
- Haus: Raumkarten bei 1024 px wieder mit Raumnamen (zwei Spalten bis 1279 px, eine bis 860 px); Zustandszeile endet mit „…“ statt mitten im Wort.
- Übersicht: Die Statuslicht-Karte stellt ihre Knöpfe auf Tablets unter den Text; der Hinweis „Als App installieren“ verschiebt die Seite nicht mehr nachträglich.
- Wand-Tablet hochkant: Kopfzeile zweizeilig, alle Knöpfe erreichbar, Räume scrollen; quer bleibt die Uhr frei und die Statuslicht-Pille lesbar.
- Tablets: Seitenleiste zeigt die Namen unter den Symbolen; Tippflächen auf Touch-Geräten mindestens 44 px; Eingabefelder 16 px (kein Zoom unter iOS).
- Handy: Fließtext 16 px, Beschriftung der unteren Leiste 12 px.
- Einstellungen: Kacheln vierspaltig erst bei genug Breite. Tabellen scrollen nur noch in ihrem Rahmen.
- Barrierefreiheit: sichtbare Beschriftungen für die Tablet-PIN, Feiertage-Auswahl beschriftet, Bernstein-Text im hellen Design mit 4,5 : 1 Kontrast.

## 2.22.1 – 28.12.2026

- Beispieladressen in Oberfläche, Meldungen und Konsole neutral (192.168.1.x, example.org).
- README, Architektur und Veröffentlichungsanleitung auf aktuellem Stand; HomeHub läuft eigenständig, alle Anbindungen sind optional.

## 2.22.0 – 27.12.2026
- RetroHub-Kachel zeigt Eltern die Spielzeit ihrer Kinder von heute: gespielt, Grenze, wer gerade was spielt, ob gesperrt (Admins sehen alle Kinder).
- Mit Steuer-Schlüssel aus RetroHub 10.4: Zeit-Anfragen direkt in der Kachel oder in der Push-Mitteilung mit „Ja“ oder „Nein“ beantworten (Knöpfe in der Mitteilung auf Android).
- „Jetzt sperren …“ in der Kachel und neue Automatik-Aktion „RetroHub für Kinder sperren bis …“ – z. B. in der Szene „Gute Nacht“.
- Neuer Automatik-Auslöser „RetroHub“: neue Zeit-Anfrage, Spielzeit vorbei oder Kind beginnt zu spielen.
- Wochenbericht am Sonntag um 19 Uhr als Push für Eltern (Einstellung „Wochenbericht aus Apps“).

## 2.21.0 – 26.12.2026

- **RetroHub: echte Ausfallmeldung.** Die Erreichbarkeit von RetroHub wird über `/api/health` geprüft statt über die Startseite – die lieferte nginx auch dann aus, wenn der RetroHub-Server dahinter abgestürzt war.
- **RetroHub-Zustand im Statuslicht** (nur Admins, RetroHub ab 10.3): Alle 60 s fragt HomeHub mit dem Lese-Schlüssel `/api/portal/health` ab. Hinweise wie „Automatische Sicherung seit 2 Tagen nicht gelaufen“ oder „Datenplatte fast voll“ erscheinen im Warum-Panel unter „RetroHub · Zustand“ (Quittieren, „Öffnen“ führt zu RetroHub › Administration). Meldet RetroHub einen Fehler, wird das Licht für Admins rot und pusht wie gewohnt. Die Anbindung unter Anwendungen verwalten zeigt den letzten Abruf.
- **Mehr Spielzeit erbitten:** Bittet ein Kind in RetroHub um mehr Zeit, bekommt das Elternteil (gleicher Benutzername) eine Push-Mitteilung – ohne Push-Gerät gehen sie an die Admins. Tippen öffnet RetroHub › Anfragen im Rahmen; entschieden wird dort. Die RetroHub-Kachel zeigt offene Anfragen mit „Entscheiden“. Neuer Schalter unter Benachrichtigungen: „Anfragen aus Apps“ (Standard an, in der Ruhezeit still).

## 2.20.0 – 26.12.2026

- Diashow: neue Seiten **Wetter** (jetzt, 8 Stunden, 7 Tage) und **Verbrauch** (Zählerstände als Monatsbalken, Vergleich zum Vorjahr) von Haus-KI (ab 1.24.0, `GET /api/voice/weather` und `/meters`, 15 min Zwischenspeicher, ohne Kosten und Zählernummern).
- **Fotos fürs Tablet** (Einstellungen › Fotos fürs Tablet): Hochladen im Browser, verkleinert auf 1920 px, gespeichert im Datenordner (höchstens 300 Fotos bzw. 400 MB). Als Diashow-Seite „Fotos“ und auf Wunsch nachts statt dunklem Bildschirm (stark gedimmt, Wechsel alle 5 min).

## 2.19.0 – 26.12.2026

- **PIN für das Wand-Tablet** (Einstellungen › Sicherheit, 4–8 Ziffern): „Beenden“ am Tablet fragt sie über einen Ziffernblock ab, optional auch die Diashow-Einstellungen. Geprüft wird auf dem Server, nach 5 Fehlversuchen 5 min gesperrt. Die PIN steht nicht in der Konfigurationssicherung.
- **Verlauf im Raum-Blatt** (Handy/PC, Reiter „Verlauf“): Ist- und Solltemperatur mit geschätzten Heizzeiten für heute, 7 oder 30 Tage, dazu geheizte Zeit, Spanne und Licht-Dauer. Licht und Rollläden des Tages als Bänder. Temperaturen werden ab jetzt alle 10 min in `history.json` gesammelt (30 Tage).

## 2.18.0 – 26.12.2026

- **Heizplan** auf der Automatik-Seite: Wochenplan mit Zeiten je Tag, eigener Plan oder „nicht steuern“ je Raum. Außerhalb der Zeiten wird um 1–4 °C abgesenkt (Vorschlag 2 °C). Komfort ist der eingestellte Sollwert, eine Änderung am Tablet gilt bis zum nächsten Wechsel. Die Wechsel stehen im Tagesablauf und im Protokoll („Heizplan · Absenken um 2 °C“). Abweichung vom Mockup: Zeiten werden eingetippt statt gezogen.
- **Abwesend-Modus:** Sind laut Anwesenheit alle weg, kommt ein Push „In 15 min abwesend“ mit „Abbrechen“. Danach läuft die gewählte Szene, und die Heizung bleibt abgesenkt, bis jemand kommt. Optional läuft dann eine Szene (auch „nur nach Sonnenuntergang“).
- **Urlaub:** Zeitraum mit Heizung abgesenkt. Regeln mit „nicht im Urlaub“ (Standard bei neuen Regeln) setzen aus. Abends optional Licht in gewählten Räumen zu wechselnden Zeiten.
- Benachrichtigungen: neuer Schalter „Automatik“ (Alle weg, Regel fehlgeschlagen).

## 2.17.0 – 26.12.2026

- Neue Seite **Automatik** (Mockup `automatik.html`, unter „Haus (KNX)“): Tagesablauf mit „als Nächstes“, Regeln und eigene Szenen. Alles läuft auf dem Server, auch wenn kein Gerät offen ist.
- Regeln: Uhrzeit, Sonnenauf- oder -untergang mit Versatz und frühestens/spätestens, „alle weg“ und „jemand kommt“ (mit Anwesenheit). Bedingungen: Wochentage, nur wenn jemand bzw. niemand zu Hause, nicht an Feiertagen (Niedersachsen), nur bis Datum. Verpasste Schaltungen werden bis 30 min nachgeholt. „Jetzt testen“, „Alles pausieren“.
- Eigene Szenen mit Geräten oder Gruppen (alle Lichter, Rollläden … im Haus oder in einem Raum), „Aktuellen Zustand übernehmen“. Die bisherigen vier Szenen sind übernommen. Höchstens 4 erscheinen am Tablet und auf der Haus-Seite. Auslösen nur für Geräte in den eigenen Räumen.
- Tablet: In der Kopfzeile stehen die nächsten Schaltungen mit „Heute aussetzen“.
- Standort für Sonnenzeiten (offline berechnet) und Feiertage auf der Automatik-Seite. Ändern dürfen nur Admins (Nutzer 26.12.2026).
- `test-restart.js` nimmt freie Ports, `npm test` läuft wieder ohne belegte Ports durch.

## 2.16.0 – 26.12.2026

- Diashow am Wand-Tablet (Mockup `diashow.html`): Seiten wechseln sich mit eigener Dauer ab – Haus, Heizungen, Lampen, Rollläden, Kalender, einzelne Räume, Heute, Uhr und Apps. Unten zeigt eine Leiste den Fortschritt, Tippen auf einen Namen springt dorthin. Berühren hält an, nach 30 s bis 5 min geht es weiter. Blatt, Meldungen, Sprechen und Nachtdimmung halten die Diashow an.
- Einstellen am Tablet über das Zahnrad: Seiten an/aus, Sekunden, Reihenfolge, Räume und Apps hinzufügen, leere Seiten überspringen, Übergang, nur zu bestimmten Zeiten. Gespeichert je Konto auf dem Server.
- Kalender-Seite: 14 Tage in zwei Reihen mit Terminen, Geburtstagen, Müll, Ferien und Feiertagen aus Haus-KI (ab 1.23.0, `GET /api/voice/calendar`, 5 min Zwischenspeicher).
- Neue Seiten Heizungen (alle Räume mit Plus/Minus) und Rollläden (je Raum auf/Stopp/ab, „Alle ab“).

## 2.15.0 – 26.12.2026

- Heizung über Sollwertverschiebung (Mockup `heizung.html`): Für Heizungsaktoren ohne beschreibbaren Sollwert (z. B. MDT) gibt es beim Typ Heizung die Adresse „Sollwertverschiebung“ (DPT 9.002) und „Größte Verschiebung“. HomeHub rechnet den Wunschwert in eine Verschiebung um, merkt sich jede Verschiebung vom Bus (auch vom Glastaster) über Neustarts und erkennt, wenn der Aktor kappt („Wärmer lässt der Heizungsaktor nicht zu“).
- Heizung allgemein: HomeHub lässt nur noch 12–26 °C zu (Plus/Minus sperren an den Grenzen, auch Szenen und Haus-KI).
- KNX einrichten: Heizung braucht „Solltemperatur setzen“ oder Verschiebung + Soll-Status. Import/Export mit neuer letzter Spalte „Verschiebung“.

## 2.14.1 – 26.12.2026

- Sparsamer, vor allem am Wand-Tablet: Das Atmen der Statuskugel ändert nur noch die Deckkraft einer Schein-Schicht statt den Schatten in jedem Bild neu zu zeichnen. Am Tablet entfällt die Unschärfe hinter Raumblatt, Meldungen und Dialogen (dafür etwas dunkler). In der Nachtansicht stehen alle Animationen still. Bei „Bewegung reduzieren“ im System atmet die Kugel nicht.

## 2.14.0 – 25.12.2026

- Übersicht im Aufbau von Entwurf 18: Die Statuslicht-Karte steht jetzt breit unter der Begrüßung, mit dem Zustand in einem Satz, den Knöpfen Quittieren, Neu starten, Erneut prüfen und Warum? sowie einer Kennzahlenzeile (Anwendungen, KNX, Sicherung, Speicher bzw. Lichter und Zu Hause). Das bisherige Störungsbanner entfällt dafür.
- Darunter Schnellzugriff und Haus nebeneinander, dann Anwendungen als kompakte Liste (Favoriten zuerst, Stern und Anordnen wie bisher), Temperaturen und Zu Hause. Kacheln aus den Anwendungen (Weiterschauen, Dokumente, RetroHub) stehen unter „Aus den Anwendungen“. „Zuletzt benutzt“ und die Dienste-Kachel entfallen, ihr Inhalt steht in der Liste.
- Wand-Tablet: Chip „3 von 4 zu Hause“ in der Leiste, sobald die Anwesenheit eingerichtet ist.

## 2.13.0 – 25.12.2026

- Wand-Tablet zeigt Meldungen aus Haus-KI: abgelaufene Timer, Erinnerungen und Nachrichten („Sag am Tablet …“) erscheinen groß mit OK und „Nochmal vorlesen“. Timer klingeln alle 10 Sekunden (höchstens 2 Minuten), Erinnerungen und Nachrichten mit einem kurzen Ton.
- Laufende Timer und Erinnerungen stehen als Countdown in der Kopfleiste; ein Tipp zeigt die Liste. Ein per Sprache gestellter Timer erscheint sofort.
- Neuer Knopf „Heute“ am Tablet: Familien-Überblick aus Haus-KI (Wetter, Müll, Geburtstage, Schule, Essen, Einkaufsliste) mit Vorlesen.
- Einstellungen › Sprechen am Tablet: Meldungen und Knopf „Heute“ einzeln abschaltbar. Braucht Haus-KI 1.20.1 oder neuer.

## 2.12.0 – 25.12.2026

- Neues Aussehen „Graphit Statuslicht“: ruhige Grautöne, feinere Rundungen und flache Karten. Das Statuslicht leuchtet weiter (Umgebungslicht, Leuchtlinie, Kugel, LEDs).
- Anwendungen haben neutrale Symbole, die App-Farbe färbt nur noch das Zeichen leicht ein. Gestörte Anwendungen leuchten in der Zustandsfarbe.
- Abschnittsüberschriften in normaler Schrift statt in Großbuchstaben, Logo neutral.
- Die Stärke des Leuchtens stellt jede Person weiterhin unter Einstellungen › Darstellung ein (Kräftig, Dezent, Aus).

## 2.11.0 – 25.12.2026

- RetroHub-Kachel: zeigt zusätzlich „Diese Woche häufig gespielt“ mit Spielzeit je Spiel; ein Klick startet das Spiel. Braucht RetroHub 9.7 oder neuer, ältere Versionen zeigen die Kachel wie bisher.

## 2.10.0 – 25.12.2026

- Einstellungen neu aufgeteilt: Die Seite zeigt zuerst eine Übersicht mit Kacheln in drei Gruppen (Für dich, Haus, System), jede mit dem aktuellen Stand, z. B. „Verbunden · 47 Geräte“ oder „Nicht eingerichtet“.
- Jeder Bereich ist eine eigene Seite mit „‹ Einstellungen“ zum Zurückgehen. Bestehende Links wie #/einstellungen/konto öffnen direkt den Bereich.
- Suchfeld in der Übersicht, z. B. „Passwort“, „UniFi“ oder „Update“. Enter öffnet den ersten Treffer.
- Sprechen am Tablet: Beispieladresse auf den Haus-KI-Endpunkt /api/tablet/voice angepasst.
- Sprechen am Tablet: Schickt Haus-KI (ab 1.18.1) eine Vorlese-Datei mit, spielt das Tablet diese Stimme ab, sonst wie bisher die Stimme des Browsers. HomeHub reicht nur echte WAV-Dateien bis 3 MB durch.

## 2.9.0 – 24.12.2026

- Sprechen am Wand-Tablet: Knopf „Sprechen“ gedrückt halten, sprechen, loslassen; Antwort als Einblendung und vorgelesen
- HomeHub reicht die Aufnahme an Haus-KI weiter (Einstellungen › Sprache: Endpunkt und Schlüssel); Haus-KI schaltet mit den Rechten des Tablet-Kontos
- Dienst-Zugänge dürfen im Namen von Tablet-Konten nur schalten, wenn „Sprechen am Tablet“ eingerichtet ist
## 2.8.0 – 24.12.2026

- Anwesenheit über die UniFi-Konsole: Einstellungen › Anwesenheit (Adresse, Zertifikat prüfen, Lese-API-Schlüssel, Geräte je Person)
- Kachel „Zu Hause“ in der Übersicht; „weg“ erst nach 15 min ohne WLAN-Kontakt, bei gestörter UniFi bleibt der letzte Stand
- Hinweis „Alle sind weg“ mit Knopf für die Szene „Abwesend“ (Licht aus, Rollläden ab); HomeHub schaltet nicht selbst
- Schnittstelle für Haus-KI: `presence` in /api/knx/state (nur Namen, keine Geräte)
- Konsole: `homehub-admin set-unifi <url>` (Schlüssel über die Standardeingabe)
## 2.7.0 – 24.12.2026

- Hinweise zum Haus auf der Übersicht: Licht lange an, Außenlicht bei Tageslicht (mit Helligkeits-Fühler), nachts noch Lichter an
- Knopf „Ausschalten“ bzw. „Alle ausschalten“ und „Für heute ausblenden“; HomeHub schaltet nie von selbst
- Push für neue Hinweise (abschaltbar unter Benachrichtigungen), nicht zwischen 23:45 und 6:30 außer dem Abend-Hinweis
- Einstellungen › Hinweise (Admin): Regeln, Räume und Grenzwerte
## 2.6.0 – 24.12.2026

- Protokoll › Statistik: Stunden „eingeschaltet“ je Licht und Steckdose, Rollladen-Fahrten und Nächte mit Licht um 0 Uhr, für 7 oder 30 Tage
- Grundlage sind unsichtbare Zustandswechsel im Protokoll; die Statistik füllt sich ab dieser Version
- Geräte ohne Rückmeldung sind als „geschätzt“ markiert
## 2.5.0 – 24.12.2026

- Schnellzugriff: Jede Person heftet im Raum-Blatt mit dem Stern bis zu 8 Geräte an, sie erscheinen auf der Übersicht
- Licht und Steckdosen schalten dort beim Tippen, Rollläden öffnen das Raum-Blatt
- Gespeichert auf dem Server, also auf Handy und PC gleich
## 2.4.0 – 24.12.2026

- Temperaturen: neuer Gerätetyp „Fühler (nur anzeigen)“ für Isttemperatur mit optionalem Sollwert oder Helligkeit in lx
- Neue Kachel „Temperaturen“ in der Übersicht; Raumkarten, Raum-Blatt und Tablet zeigen die Isttemperatur, veraltete Werte werden nicht angezeigt
- Zweitnamen für Geräte (KNX einrichten › Gerät), etwa „Flurlicht oben“; die Suche findet Geräte darüber und öffnet das Raum-Blatt
- Schnittstelle für Haus-KI: je Gerät `aliases`, Fühler mit `temp`, `setpoint` und `stale`
## 2.3.1 – 24.12.2026

- KNX-Gateway wird geschont: 2 s Wartezeit auf die Bestätigung eines Telegramms (vorher 1 s) und ruhigeres Auslesen aller Rückmeldungen nach dem Verbinden
- Statuslicht und Einstellungen sagen genauer, was am Gateway los ist: Tunnelplätze belegt, im Netz nicht erreichbar, erreichbar aber KNX-Dienst schweigt, keine Verbindung zum Bus oder Telegramme werden nicht bestätigt
- Mitglieder sehen eine Kurzfassung ohne Adresse, Admins den vollen Hinweis
## 2.3.0 – 24.12.2026

- Neue Kachel „RetroHub“ im Überblick: Anzahl der Spiele, wer gerade spielt, offene Netplay-Räume
- Zuletzt gespielte Spiele mit Cover; „Weiterspielen“ öffnet RetroHub eingebettet direkt am Spiel
- Bei Kinderprofilen zeigt die Kachel die Spielzeit, die heute noch übrig ist
- Jede Person sieht nur ihre eigenen RetroHub-Daten
- Anwendungen verwalten: neuer API-Typ „RetroHub (Übersicht)“ mit Lese-Schlüssel und Verbindungstest „Schlüssel gültig, Übersicht lesbar“
- Cover laufen über HomeHub, die Sicherheitsregeln des Portals bleiben unverändert

## 2.2.0 – 24.12.2026

- Zugänge für Dienste (Einstellungen › Dienste): Haus-KI schaltet das Haus über HomeHub statt mit eigener Gateway-Verbindung
- Ein Dienst fragt im Namen eines Portal-Benutzers und hat genau dessen Haus-Rechte; alles andere ist für Dienste gesperrt
- Protokoll zeigt die Herkunft als „Haus-KI · Name“
- Schalten von Geräten ohne Recht wird jetzt abgelehnt statt still übergangen
- Konsole: homehub-admin service-token <name> [ip]

## 2.1.1 – 24.12.2026

- Behoben: Das Ergebnis einer Aktualisierung erscheint jetzt im Protokoll

## 2.1.0 – 24.12.2026

- Aktualisierung aus der Oberfläche: signiertes Paket in Einstellungen › Aktualisierung hochladen, prüfen und einspielen
- Startet die neue Version nicht, kehrt HomeHub selbst zur vorherigen zurück; „Zurück zur Vorversion“ per Knopf
- Pakete baut npm run build:package (Ed25519-Signatur, Schlüssel nur auf dem PC)
- Behoben: Bei langsamem Gerät erschien beim Öffnen einer Unterseite gelegentlich die Übersicht
- Render-Prüfungen warten auf Ruhe statt fester Zeiten und laufen auch unter Volllast stabil

## 2.0.0 – 24.12.2026

Neue Oberfläche „Statuslicht“. Das bisherige Portal (`/alt`) ist entfernt, deshalb springt die Hauptversion.

**Oberfläche**
- „Statuslicht“ für PC, Handy und Tablet, hell und dunkel: Übersicht mit Hausstatus („Warum?“, Quittieren), Favoriten, Widgets, Suche, App-Rahmen, Handy-Tableiste und „Mehr“
- Seiten Haus (KNX), Tablet-Ansicht, Anwendungen verwalten, Benutzer und Rechte, Einstellungen, KNX einrichten
- Installierbar als App (PWA mit Service Worker und Offline-Seite), Rahmen zuletzt genutzter Apps bleiben geladen
- Live-Aktualisierung per Server-Sent Events. Nach einem Server-Neustart laden offene Seiten selbst neu
- Externe Seiten, die das Einbetten verbieten, öffnen sich in einem neuen Tab

**Haus (KNX)**
- Räume als Übersicht. Das Raum-Blatt mit allen Geräten öffnet sich auf dem Handy von unten, auf dem PC rechts und auf dem Tablet groß. Tippen schaltet, Ziehen dimmt, Sammelknöpfe je Gruppe
- Geräte ohne Rückmeldung (keine Status-Adresse oder stummer Aktor) werden als „unbekannt“ gekennzeichnet
- Beim Beenden meldet sich der KNX-Client sauber beim Gateway ab (kein „keine Verbindung frei“ nach einem Neustart)

**Protokoll**
- Wer hat wann was geschaltet (mit Gerät), Taster am Bus, KNX-Ausfälle, Anmeldungen, Fehlversuche, Neustarts und Einstellungsänderungen
- 30 Tage Aufbewahrung, Filter, Suche, CSV-Export. Mitglieder sehen nur ihre Räume

**Statuslicht und Betrieb**
- Zustand je Dienst (3 Fehlversuche), Farbe je Benutzersicht, Quittieren und Pausieren, Prüfung von Zertifikaten und Proxy
- Sicherungen (Proxmox Backup Server) und Speicherbelegung im Statuslicht
- Neustart gestörter Maschinen über Proxmox (nur Admins, nur bei Störung, sauber und bei Bedarf hart)
- Push-Benachrichtigung bei Rot und Liste der angemeldeten Geräte (Web-Push ohne Fremdpakete)

**Anmeldung und Proxy**
- Gemeinsame Anmeldung für alle Anwendungen über das Portal (Caddy `forward_auth`, auch für Websockets)
- Passwortwechsel nur mit dem aktuellen Passwort, Anzeigename änderbar
- Caddy-Reverse-Proxy-Skripte (`proxy/`) mit Cloudflare-DNS-Challenge und iFrame-Freigabe nur für das Portal, Zusatzskript für weitere Webseiten, simulierte Tests (`tests/proxy/`)

## 1.0.0 – erste öffentliche Paketierung

- Selbst gehostetes Portal mit Anwendungs-, Raum- und Benutzerverwaltung
- KNX-Steuerung für Licht, Dimmer, Rollläden und Thermostate
- Rückmeldungsstatus, Gruppenadressen je Funktion und Telegramm-Monitor
- Proxmox-LXC-Installer und Aktualisierung mit Erhalt der Portal-Daten
- Responsive Ansichten für PC, Tablet und Smartphone

Diese Versionsbezeichnung entspricht dem Portalstand. Sie bedeutet nicht, dass Tests mit realer Proxmox- oder KNX-Hardware erfolgt sind.
