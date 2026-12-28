/* HomeHub – Service Worker (Bereich /, Datei unter /sw.js; Gerüst-Dateien liegen unter /neu/).
   - App-Gerüst (HTML/CSS/JS/Symbole) kommt aus dem Zwischenspeicher → schneller Start.
   - Seitenaufrufe: zuerst Netz, ohne Verbindung die Offline-Seite.
   - Nie zwischengespeichert: /api/ (Daten, Anmeldung, Live-Ereignisse) und andere Ursprünge (eingebettete Apps).
   Die Version setzt tools/build-ui.py aus dem Inhalt aller Dateien – jedes Update erzeugt einen neuen Speicher. */
'use strict';
const VERSION = 'e55533124bf9';
const CACHE = 'homehub-' + VERSION;
const BASE = '/neu/';
/* Seitenaufrufe, die die neue Oberfläche liefern (alles andere, z. B. /api/, geht unverändert ans Netz) */
const PAGES = ['/', '/index.html', '/notfall', '/neu/', '/neu'];
const SHELL = ['', 'statuslicht.css', 'app.js', 'haus.js', 'admin.js', 'settings.js', 'knx.js', 'protokoll.js', 'auto.js', 'offline.html', 'manifest.webmanifest',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/favicon-32.png', 'icons/apple-touch-icon-180.png'].map(p => BASE + p);

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('homehub-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
/* Push: Statuslicht-Meldung anzeigen (Inhalt ist Ende-zu-Ende verschlüsselt, siehe push.js) */
self.addEventListener('push', e => {
  let d = {}; try { d = e.data ? e.data.json() : {}; } catch (x) { d = { body: e.data && e.data.text() }; }
  const opt = { body: d.body || '', tag: d.tag || 'homehub', renotify: true, silent: !!d.silent,
    icon: '/neu/icons/icon-192.png', badge: '/neu/icons/icon-mono.svg', data: { url: d.url || '/', rh: d.rh || null } };
  /* Zeit-Anfrage aus RetroHub mit Steuer-Schlüssel: „Ja“/„Nein“ direkt in der Mitteilung (Android; iPhone zeigt keine Knöpfe) */
  if (d.rh && Array.isArray(d.actions)) opt.actions = d.actions.slice(0, 2).map(x => ({ action: String(x.action), title: String(x.title) }));
  e.waitUntil(self.registration.showNotification(d.title || 'HomeHub', opt));
});
function rhAnswer(e) {
  const n = e.notification, rh = n.data.rh, data = { url: n.data.url };
  const show = (title, body) => self.registration.showNotification(title, { body, tag: n.tag, icon: '/neu/icons/icon-192.png', badge: '/neu/icons/icon-mono.svg', data });
  return fetch('/api/rh/decide', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'HomeHub' },
    body: JSON.stringify({ app: rh.app, id: rh.id, decision: e.action === 'rh-yes' ? 'approve' : 'deny', minutes: rh.minutes }) })
    .then(r => r.json().catch(() => ({})).then(j => r.ok ? show('RetroHub · Erledigt', j.text || 'Entschieden.')
      : r.status === 401 ? show('HomeHub · Bitte anmelden', 'Tippe, um die Anfrage zu öffnen.')
      : show(r.status === 409 ? 'RetroHub · Schon erledigt' : 'RetroHub · Hat nicht geklappt', j.error || 'Tippe, um die Anfrage zu öffnen.')))
    .catch(() => show('HomeHub · Keine Verbindung', 'Tippe, um die Anfrage zu öffnen.'));
}
self.addEventListener('notificationclick', e => {
  e.notification.close();
  if ((e.action === 'rh-yes' || e.action === 'rh-no') && e.notification.data && e.notification.data.rh) { e.waitUntil(rhAnswer(e)); return; }
  const url = new URL((e.notification.data && e.notification.data.url) || '/', self.location.origin).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    for (const c of list) if (new URL(c.url).origin === self.location.origin && 'focus' in c) { c.navigate(url).catch(() => {}); return c.focus(); }
    return self.clients.openWindow(url);
  }));
});
self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  if (req.mode === 'navigate') {
    if (!PAGES.includes(url.pathname)) return;
    e.respondWith(fetch(req).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(BASE, copy)); }
      return res;
    }).catch(() => caches.match(BASE + 'offline.html')));
    return;
  }
  /* Gerüst-Dateien unter /neu/: aus dem Speicher, sonst Netz (und dann merken). /api/ wird nie berührt. */
  if (!url.pathname.startsWith(BASE)) return;
  e.respondWith(caches.match(req, { ignoreSearch: true }).then(hit => hit || fetch(req).then(res => {
    if (res.ok && res.type === 'basic') { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
    return res;
  })));
});
