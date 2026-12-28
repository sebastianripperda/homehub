'use strict';
/* Freie Portgruppe je Lauf (wie test-restart.js), damit parallele Läufe und render-ui.js nicht kollidieren; HH_TEST_PORT setzt sie fest */
const TP = Number(process.env.HH_TEST_PORT) || 20000 + Math.floor(Math.random() * 4000) * 10;
/* Anwesenheit über die UniFi-Konsole (2.8.0) gegen eine nachgebaute Integrations-API (HTTPS, selbst signiert).
   Braucht openssl für das Testzertifikat; ohne openssl wird der Test übersprungen. Aufruf: node test-presence.js */
const https = require('https'), { spawn, execSync } = require('child_process'), fs = require('fs'), os = require('os'), crypto = require('crypto');
const UNIFI = require('./unifi');
const dir = fs.mkdtempSync(os.tmpdir() + '/hh-pres-');
try { execSync('openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj "/CN=unifi-test" -keyout "' + dir + '/k.pem" -out "' + dir + '/c.pem"', { stdio: 'ignore' }); }
catch (e) { console.log('openssl fehlt – Anwesenheits-Tests übersprungen'); process.exit(0); }
let fails = 0;
const ok = (n, c, x) => { console.log((c ? 'OK   ' : 'FAIL ') + n + (c || x === undefined ? '' : ' → ' + x)); if (!c) fails++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const KEY = crypto.randomBytes(24).toString('base64url');
let online = ['aa:bb:cc:00:00:01', 'aa:bb:cc:00:00:02'], seenKeys = [], chunked = true;
const uni = https.createServer({ key: fs.readFileSync(dir + '/k.pem'), cert: fs.readFileSync(dir + '/c.pem') }, (q, s) => {
  seenKeys.push(q.headers['x-api-key'] || '');
  if (q.headers['x-api-key'] !== KEY) { s.writeHead(401, { 'Content-Type': 'application/json' }); return s.end('{"error":"unauthorized"}'); }
  let body;
  if (q.url.startsWith('/proxy/network/integration/v1/sites?')) body = { data: [{ id: 'site-1', internalReference: 'default', name: 'Default' }] };
  else if (q.url.startsWith('/proxy/network/integration/v1/sites/site-1/clients')) body = { offset: 0, limit: 200, count: online.length, totalCount: online.length, data: online.map((m, i) => ({ type: 'WIRELESS', id: 'c' + i, name: 'Handy ' + (i + 1), ipAddress: '192.168.1.' + (50 + i), macAddress: m.toUpperCase() })) };
  else { s.writeHead(404); return s.end(); }
  const txt = JSON.stringify(body);
  if (chunked) { s.writeHead(200, { 'Content-Type': 'application/json' }); s.write(txt.slice(0, 20)); s.end(txt.slice(20)); }
  else { s.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(txt) }); s.end(txt); }
});
const PW = crypto.randomBytes(16).toString('hex');
const env = Object.assign({}, process.env, { HOMEHUB_DATA: dir, PORT: String(TP), HOST: '127.0.0.1', HOMEHUB_NO_NETCHECK: '1', HOMEHUB_PRESENCE_MS: '700', HOMEHUB_PRESENCE_AWAY_MS: '1500' });
fs.writeFileSync(dir + '/init.json', JSON.stringify({ adminUser: 'max', adminName: 'Max', adminPassword: PW, publicUrl: 'https://portal.example.invalid' }));
execSync('node cli.js init "' + dir + '/init.json"', { env, stdio: 'ignore' });
let srv, cookie = '';
async function api(m, p, b) {
  const r = await fetch('http://127.0.0.1:'+(TP)+'' + p, { method: m, headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'HomeHub', cookie }, body: b ? JSON.stringify(b) : undefined });
  const sc = r.headers.get('set-cookie'); if (sc && sc.includes('hh_sid=') && !sc.includes('Max-Age=0')) cookie = sc.split(';')[0];
  let j = null; try { j = await r.json(); } catch (e) { /* leer */ } return { s: r.status, j };
}
(async () => {
  await new Promise(r => uni.listen(TP+3, '127.0.0.1', r));
  const url = 'https://127.0.0.1:'+(TP+3)+'';
  /* Modul direkt */
  const pr = await UNIFI.probe(url);
  ok('Fingerabdruck holen ohne Schlüssel zu senden', /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(pr.fp) && seenKeys.length === 0, JSON.stringify(pr));
  let e = null; try { await UNIFI.listClients({ url, key: KEY, fp: 'AA:BB' }); } catch (x) { e = x; }
  ok('Falscher Fingerabdruck: Abbruch, Schlüssel nicht gesendet', e && e.code === 'cert' && seenKeys.length === 0, e && e.message);
  e = null; try { await UNIFI.listClients({ url, key: 'falsch-falsch-falsch', fp: pr.fp }); } catch (x) { e = x; }
  ok('Falscher Schlüssel: verständlicher Fehler', e && e.code === 'auth' && /lehnt den API-Schlüssel ab/.test(e.message), e && e.message);
  let r = await UNIFI.listClients({ url, key: KEY, fp: pr.fp });
  ok('Geräte gelesen (chunked), MAC normalisiert', r.site === 'site-1' && r.clients.length === 2 && r.clients[0].mac === 'aa:bb:cc:00:00:01' && r.clients[0].type === 'WLAN', JSON.stringify(r));
  chunked = false; r = await UNIFI.listClients({ url, key: KEY, fp: pr.fp, site: 'site-1' }); chunked = true;
  ok('Geräte gelesen (Content-Length, Site bekannt)', r.clients.length === 2);

  /* Server */
  srv = spawn('node', ['server.js'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  srv.stderr.on('data', d => process.stdout.write('[srv-err] ' + d));
  await sleep(1500);
  await api('POST', '/api/login', { username: 'max', password: PW });
  await api('POST', '/api/admin/users', { name: 'Anna', username: 'anna', password: 'annapasswort1', role: 'Mitglied' });
  await api('PUT', '/api/admin/config', { rooms: [{ id: 'wohn', name: 'Wohnzimmer' }], devices: [{ id: 'l1', room: 'wohn', name: 'Licht', type: 'light', ga: '1/1/1' }], users: [{ id: 'anna', apps: [], knx: 'control', knxRooms: ['wohn'] }] });
  let x = await api('PUT', '/api/admin/presence', { url, key: KEY });
  ok('Speichern ohne geprüften Fingerabdruck wird abgelehnt', x.s === 400 && /Verbindung prüfen/.test(x.j.error), JSON.stringify(x.j));
  x = await api('POST', '/api/admin/presence/probe', { url });
  ok('Verbindung prüfen liefert Fingerabdruck', x.s === 200 && x.j.fp === pr.fp);
  x = await api('PUT', '/api/admin/presence', { url, key: 'falsch-falsch-falsch-1', fp: pr.fp });
  ok('Falscher Schlüssel beim Speichern gemeldet', x.j && x.j.ok === false && /lehnt/.test(x.j.error), JSON.stringify(x.j));
  x = await api('PUT', '/api/admin/presence', { key: KEY, fp: pr.fp, people: { max: ['AA-BB-CC-00-00-01'], anna: ['aa:bb:cc:00:00:02'], gibtsnicht: ['aa:bb:cc:00:00:03'] } });
  ok('Schlüssel und Zuordnung gespeichert', x.s === 200 && x.j.ok === true, JSON.stringify(x.j));
  x = await api('GET', '/api/admin/presence');
  ok('Admin-Übersicht: Geräte mit Besitzer, ohne Schlüssel', x.j.ok && x.j.clients.find(c => c.mac === 'aa:bb:cc:00:00:01').owner === 'max' && !JSON.stringify(x.j).includes(KEY) && x.j.hasKey, JSON.stringify(x.j).slice(0, 300));
  const raw = fs.readFileSync(dir + '/data.json', 'utf8');
  ok('Schlüssel nicht im Klartext gespeichert', !raw.includes(KEY));
  let st = (await api('GET', '/api/knx/state')).j;
  ok('Beide zu Hause', st.presence && st.presence.anyoneHome === true && st.presence.people.length === 2 && st.presence.people.every(p => p.home), JSON.stringify(st.presence));
  ok('Keine Geräte-Adressen für Haus-KI/Mitglieder', !JSON.stringify(st.presence).includes('aa:bb'));
  await api('PUT', '/api/admin/hints', { away: { on: true }, night: { on: false } });
  online = ['aa:bb:cc:00:00:02']; await sleep(2600);
  st = (await api('GET', '/api/knx/state')).j;
  ok('Max nach Ablauf der Frist weg, Anna zu Hause', st.presence.people.find(p => p.id === 'max').home === false && st.presence.anyoneHome === true, JSON.stringify(st.presence));
  /* UniFi gestört: Stand bleibt */
  uni.close(); await sleep(2600);
  st = (await api('GET', '/api/knx/state')).j;
  ok('Bei gestörter UniFi-Abfrage bleibt der letzte Stand (Anna nicht plötzlich weg)', st.presence.people.find(p => p.id === 'anna').home === true && st.presence.ok === false, JSON.stringify(st.presence));
  x = await api('GET', '/api/admin/presence');
  ok('Fehler wird Admins angezeigt', !x.j.ok && /nicht erreichbar|Keine Antwort/.test(x.j.err), x.j.err);
  x = await api('PUT', '/api/admin/presence', { remove: true });
  st = (await api('GET', '/api/knx/state')).j;
  ok('Entfernen: keine Anwesenheit mehr', x.j.ok && st.presence === undefined);
  srv.kill(); console.log(fails ? fails + ' Fehler' : 'Anwesenheit: alles OK'); process.exit(fails ? 1 : 0);
})().catch(e => { console.log('TESTFEHLER', e); if (srv) srv.kill(); process.exit(1); });
