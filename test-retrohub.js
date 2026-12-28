'use strict';
/* Tests der RetroHub-Kachel (Konzept mockup/konzept-retrohub-kachel.md): Schnittstelle, Zwischenspeicher, Fehler, Cover-Route.
   Startet das Portal mit Wegwerf-Daten und einen simulierten RetroHub. Aufruf: node test-retrohub.js */
const { spawn, execSync } = require('child_process'), fs = require('fs'), os = require('os'), http = require('http'), crypto = require('crypto');
const PW = crypto.randomBytes(16).toString('hex'), KEY = 'rhk_' + crypto.randomBytes(24).toString('hex');
const PORT = 18070, RH_PORT = 18071;
const dir = fs.mkdtempSync(os.tmpdir() + '/hh-rh-');
const env = Object.assign({}, process.env, { HOMEHUB_DATA: dir, PORT: String(PORT), HOST: '127.0.0.1', HOMEHUB_NO_NETCHECK: '1' });
fs.writeFileSync(dir + '/init.json', JSON.stringify({ adminUser: 'Max', adminName: 'Max Muster', adminPassword: PW, publicUrl: '', trustedProxy: '127.0.0.1', upstreams: {} }));
execSync('node cli.js init ' + dir + '/init.json', { env });
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* Simulierter RetroHub */
const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), crypto.randomBytes(200)]);
const seen = []; let mode = 'ok';
const rh = http.createServer((q, s) => {
  const u = new URL(q.url, 'http://x'); seen.push({ path: u.pathname, search: u.search, auth: q.headers.authorization, user: q.headers['x-portal-user'] });
  if (mode === '500') { s.writeHead(500); return s.end(); }
  if (q.headers.authorization !== 'Bearer ' + KEY || mode === '401') { s.writeHead(401); return s.end(); }
  const who = q.headers['x-portal-user'];
  if (u.pathname === '/api/portal/summary') {
    if (mode === 'junk') { s.writeHead(200, { 'Content-Type': 'text/html' }); return s.end('<html>'); }
    if (who !== 'max' && who !== 'kind') { s.writeHead(404); return s.end(); }
    s.writeHead(200, { 'Content-Type': 'application/json' });
    return s.end(JSON.stringify({ version: '9.5.1', status: 'ok', games: who === 'kind' ? 12 : 40, playingNow: '7', netplayRooms: -3, couchSessions: 0,
      lastPlayed: [
        { id: 21, title: '<img src=x onerror=alert(1)>Clonk\u0007', system: 'MS-DOS', at: '2026-12-24T18:42:00Z', cover: '/api/library/21/cover?v=abc', play: '/#play/21' },
        { id: '../../etc', title: 'Pfad' }, { id: '1e3', title: 'Exponent' }, { id: { x: 1 }, title: 'Objekt' }, null,
        { id: '32', title: 'x'.repeat(500), system: 42, at: 'kein Datum', cover: '/api/library/32/cover?v="><script>' }],
      week: { from: '2026-12-21', to: '2026-12-27', totalMin: 185, top: [{ id: 21, title: 'Clonk', min: 93, cover: '/api/library/21/cover?s=t&v=abc', play: '/#play/21' }, { id: '../x', title: 'Pfad', min: 5 }, { id: 33, title: 'Null', min: 0 }, { id: 34, title: 'Text', min: '7' }] },
      playtimeToday: who === 'kind' ? { usedMin: 35, limitMin: 60, remainingMin: 25, windowFrom: '14:00', windowTo: '19:00', bonusMin: 0, allowed: true, reason: '' } : null }));
  }
  const m = /^\/api\/library\/(\d+)\/cover$/.exec(u.pathname);
  if (m && who === 'max') {
    if (m[1] === '21') { s.writeHead(200, { 'Content-Type': 'image/png' }); return s.end(PNG); }
    if (m[1] === '44') { s.writeHead(200, { 'Content-Type': 'text/html' }); return s.end('<script>alert(1)</script>'); }
    if (m[1] === '45') { s.writeHead(200, { 'Content-Type': 'image/png' }); return s.end(Buffer.concat([PNG, Buffer.alloc(3 * 1024 * 1024)])); }
    if (m[1] === '46') { s.writeHead(200, { 'Content-Type': 'image/jpeg' }); return s.end('<svg onload=alert(1)>'); }
  }
  s.writeHead(404); s.end();
});
rh.listen(RH_PORT, '127.0.0.1');

const srv = spawn('node', ['server.js'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
let log = ''; srv.stdout.on('data', d => { log += d; }); srv.stderr.on('data', d => { log += d; });
const jars = {};
async function api(who, m, p, b) {
  const r = await fetch('http://127.0.0.1:' + PORT + p, { method: m, headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'HomeHub', cookie: jars[who] || '' }, body: b ? JSON.stringify(b) : undefined });
  const sc = r.headers.get('set-cookie'); if (sc && sc.includes('hh_sid=') && !sc.includes('Max-Age=0')) jars[who] = sc.split(';')[0];
  const buf = Buffer.from(await r.arrayBuffer()); let j = null; try { j = JSON.parse(buf.toString('utf8')); } catch (e) { /* kein JSON */ }
  return { s: r.status, j, h: r.headers, buf, text: buf.toString('utf8') };
}
let failures = 0; const ok = (n, c) => { console.log((c ? 'OK   ' : 'FAIL ') + n); if (!c) failures++; };
const summaries = () => seen.filter(x => x.path === '/api/portal/summary').length;

(async () => {
  for (let i = 0; i < 40; i++) { await sleep(150); try { await fetch('http://127.0.0.1:' + PORT + '/healthz'); break; } catch (e) { /* startet noch */ } }
  await api('max', 'POST', '/api/login', { username: 'Max', password: PW });
  const me = (await api('max', 'GET', '/api/me')).j;
  /* nur RetroHub und Jellyfin (die übrigen Standard-Apps haben ohne Domäne keine Adresse) */
  const cfg = (endpoint, extra) => ({ apps: me.apps.filter(a => a.id === 'retrohub' || a.id === 'jellyfin').map(a => Object.assign({}, a, { url: 'http://127.0.0.1:1', upstream: '' },
    a.id === 'retrohub' ? { api: { type: 'retrohub', endpoint } } : { api: { type: 'status' } })), ...(extra || {}) });
  let r = await api('max', 'PUT', '/api/admin/config', cfg('http://127.0.0.1:' + RH_PORT + '/', { tokens: { retrohub: { token: KEY } } }));
  ok('API-Typ retrohub speichern', r.s === 200 && r.j.ok);
  r = await api('max', 'PUT', '/api/admin/config', cfg('ftp://kaputt'));
  ok('ungültige Schnittstellen-Adresse wird gemeldet', r.j.errors.some(e => /Schnittstelle/.test(e)));
  await api('max', 'PUT', '/api/admin/config', cfg('http://127.0.0.1:' + RH_PORT));
  let m2 = await api('max', 'GET', '/api/me');
  const ra = m2.j.apps.find(a => a.id === 'retrohub');
  ok('Schlüssel bleibt beim Speichern ohne Token erhalten, nur hasToken', ra.api.type === 'retrohub' && ra.api.hasToken === true && ra.api.endpoint === 'http://127.0.0.1:' + RH_PORT);
  ok('Schlüssel nicht in /api/me', !m2.text.includes(KEY));
  ok('Schlüssel verschlüsselt in data.json', !fs.readFileSync(dir + '/data.json', 'utf8').includes(KEY));

  /* Widget für den Admin */
  seen.length = 0;
  let w = await api('max', 'GET', '/api/widgets');
  const x = w.j.retrohub && w.j.retrohub.rh;
  ok('Widget liefert Übersicht', !!x && x.games === 40);
  ok('Kopfzeilen: Bearer-Schlüssel und X-Portal-User', seen.length === 1 && seen[0].path === '/api/portal/summary' && seen[0].auth === 'Bearer ' + KEY && seen[0].user === 'max');
  ok('Schlüssel nicht in /api/widgets', !w.text.includes(KEY));
  ok('Zahlen geprüft (Text und negative Werte -> 0)', x.playing === 0 && x.rooms === 0 && x.time === null);
  ok('nur Spiele mit Ziffern-ID', x.last.map(g => g.id).join(',') === '21,32');
  ok('Texte ohne Steuerzeichen, gekürzt, ohne Fremdtypen', x.last[0].title === '<img src=x onerror=alert(1)>Clonk' && x.last[1].title.length === 120 && x.last[1].system === '' && x.last[1].at === 0);
  ok('Datum als Zeitstempel', x.last[0].at === Date.parse('2026-12-24T18:42:00Z'));
  ok('Woche: nur gültige Spiele mit Minuten, Cover-Version auch aus ?s=t&v=', x.week && x.week.totalMin === 185 && x.week.top.length === 1 && x.week.top[0].id === '21' && x.week.top[0].title === 'Clonk' && x.week.top[0].min === 93 && x.week.top[0].cover === 'abc', JSON.stringify(x.week));
  ok('Cover-Version nur aus sicheren Zeichen', x.last[0].cover === 'abc' && x.last[1].cover === '1');
  w = await api('max', 'GET', '/api/widgets');
  ok('Zwischenspeicher: zweiter Aufruf ohne neue Anfrage', summaries() === 1 && w.j.retrohub.rh.games === 40);

  /* Kind mit Freigabe, Gast ohne RetroHub-Konto, Mitglied ohne Freigabe */
  for (const [u, n] of [['kind', 'Kind'], ['gast', 'Gast'], ['ohne', 'Ohne']]) await api('max', 'POST', '/api/admin/users', { name: n, username: u, password: u + 'passwort123' });
  r = await api('max', 'PUT', '/api/admin/config', { users: [{ id: 'kind', apps: ['retrohub'] }, { id: 'gast', apps: ['retrohub'] }, { id: 'ohne', apps: [] }] });
  ok('Benutzer freigegeben', r.j.ok);
  for (const u of ['kind', 'gast', 'ohne']) await api(u, 'POST', '/api/login', { username: u, password: u + 'passwort123' });
  seen.length = 0;
  w = await api('kind', 'GET', '/api/widgets');
  ok('Kind: eigene Anfrage mit X-Portal-User kind', seen.length === 1 && seen[0].user === 'kind');
  ok('Kind: Spielzeit und eigene Zahlen', w.j.retrohub.rh.games === 12 && w.j.retrohub.rh.time.remainingMin === 25 && w.j.retrohub.rh.time.limitMin === 60 && w.j.retrohub.rh.time.allowed === true);
  w = await api('kind', 'GET', '/api/widgets');
  ok('Kind: Zwischenspeicher je Benutzer', seen.length === 1);
  w = await api('max', 'GET', '/api/widgets');
  ok('Admin-Eintrag bleibt getrennt zwischengespeichert', seen.length === 1 && w.j.retrohub.rh.games === 40);
  w = await api('gast', 'GET', '/api/widgets');
  ok('Kein RetroHub-Konto (404) -> Noch nicht gespielt', w.j.retrohub && w.j.retrohub.rhNone === true);
  w = await api('ohne', 'GET', '/api/widgets');
  ok('Ohne Freigabe keine Kachel und keine Anfrage', !w.j.retrohub && !seen.some(s => s.user === 'ohne'));
  m2 = await api('kind', 'GET', '/api/me');
  ok('Mitglied sieht keine interne Schnittstellen-Adresse', m2.j.apps.find(a => a.id === 'retrohub').api.endpoint === '');

  /* Fehler (Konfiguration speichern leert den Zwischenspeicher) */
  const fresh = async () => { await api('max', 'PUT', '/api/admin/config', cfg('http://127.0.0.1:' + RH_PORT)); return (await api('max', 'GET', '/api/widgets')).j.retrohub; };
  mode = '401'; ok('401 -> Schnittstelle prüfen', (await fresh()).error === 'Schnittstelle prüfen');
  mode = '500'; ok('500 -> Nicht erreichbar', (await fresh()).error === 'Nicht erreichbar');
  mode = 'junk'; ok('keine JSON-Antwort -> Schnittstelle prüfen', (await fresh()).error === 'Schnittstelle prüfen');
  mode = 'ok';
  await api('max', 'PUT', '/api/admin/config', cfg('http://127.0.0.1:1'));
  ok('nicht erreichbar -> Nicht erreichbar', (await api('max', 'GET', '/api/widgets')).j.retrohub.error === 'Nicht erreichbar');
  await api('max', 'PUT', '/api/admin/config', cfg('http://127.0.0.1:' + RH_PORT));

  /* Verbindungstest */
  r = await api('max', 'POST', '/api/admin/apptest', { id: 'retrohub', url: 'http://127.0.0.1:1', upstream: '', type: 'retrohub', token: '', endpoint: 'http://127.0.0.1:' + RH_PORT });
  let st = r.j.steps && r.j.steps.find(s => s.key === 'rhkey');
  ok('Verbindungstest mit gespeichertem Schlüssel: Schritt „Schlüssel gültig, Übersicht lesbar“', r.j.ok && st && st.title === 'Schlüssel gültig, Übersicht lesbar' && st.ok === true && /40 Spiele/.test(st.text));
  ok('Schlüssel nicht in der Testantwort', !r.text.includes(KEY));
  r = await api('max', 'POST', '/api/admin/apptest', { id: 'retrohub', url: 'http://127.0.0.1:1', type: 'retrohub', token: 'falsch', endpoint: 'http://127.0.0.1:' + RH_PORT });
  st = r.j.steps.find(s => s.key === 'rhkey');
  ok('Verbindungstest mit falschem Schlüssel schlägt fehl', !r.j.ok && st.ok === false);
  r = await api('kind', 'POST', '/api/admin/apptest', { id: 'retrohub', url: 'http://127.0.0.1:1', type: 'retrohub' });
  ok('Verbindungstest nur für Admins', r.s === 403);

  /* Cover-Route */
  seen.length = 0;
  let c = await fetch('http://127.0.0.1:' + PORT + '/api/apps/retrohub/cover/21');
  ok('Cover ohne Sitzung -> 401', c.status === 401);
  c = await api('max', 'GET', '/api/apps/retrohub/cover/21?v=abc');
  ok('Cover: PNG durchgereicht', c.s === 200 && c.h.get('content-type') === 'image/png' && Buffer.compare(c.buf, PNG) === 0);
  ok('Cover: Cache-Control private', /private/.test(c.h.get('cache-control') || ''));
  ok('Cover: CSP unverändert (img-src self)', /img-src 'self' data:;/.test(c.h.get('content-security-policy') || ''));
  ok('Cover: Anfrage mit Schlüssel, Benutzer und Version', seen.length === 1 && seen[0].path === '/api/library/21/cover' && seen[0].search === '?v=abc' && seen[0].auth === 'Bearer ' + KEY && seen[0].user === 'max');
  await api('max', 'GET', '/api/apps/retrohub/cover/21?v=abc');
  ok('Cover: 1 h zwischengespeichert', seen.length === 1);
  ok('Cover: falscher Typ (text/html) abgelehnt', (await api('max', 'GET', '/api/apps/retrohub/cover/44')).s === 415);
  ok('Cover: über 2 MB abgelehnt', (await api('max', 'GET', '/api/apps/retrohub/cover/45')).s === 415);
  ok('Cover: Inhalt passt nicht zum Typ -> abgelehnt', (await api('max', 'GET', '/api/apps/retrohub/cover/46')).s === 415);
  ok('Cover: unbekanntes Spiel -> 404', (await api('max', 'GET', '/api/apps/retrohub/cover/99')).s === 404);
  ok('Cover: ID nur Ziffern', (await api('max', 'GET', '/api/apps/retrohub/cover/abc')).s === 400 && (await api('max', 'GET', '/api/apps/retrohub/cover/..%2F1')).s === 400);
  ok('Cover: ohne Freigabe -> 404', (await api('ohne', 'GET', '/api/apps/retrohub/cover/21')).s === 404);
  ok('Cover: andere App -> 404', (await api('max', 'GET', '/api/apps/jellyfin/cover/21')).s === 404);
  seen.length = 0;
  c = await api('gast', 'GET', '/api/apps/retrohub/cover/21');
  ok('Cover je Benutzer: Gast bekommt Max’ Bild nicht aus dem Zwischenspeicher', c.s === 404 && seen.length === 1 && seen[0].user === 'gast');

  ok('Schlüssel erscheint nicht im Server-Protokoll', !log.includes(KEY));
  srv.kill(); rh.close(); process.exit(failures ? 1 : 0);
})().catch(e => { console.log('TESTFEHLER', e); srv.kill(); process.exit(1); });
