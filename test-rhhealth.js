'use strict';
/* Tests RetroHub-Zustand und Zeit-Anfragen (Konzept mockup/konzept-retrohub-zustand.md):
   Erreichbarkeit über /api/health, Gründe aus /api/portal/health nur für Admins, Push bei neuen Anfragen.
   Startet das Portal mit Wegwerf-Daten und einen simulierten RetroHub. Push geht in eine Datei (HOMEHUB_PUSH_SINK). Aufruf: node test-rhhealth.js */
const { spawn, execSync } = require('child_process'), fs = require('fs'), os = require('os'), http = require('http'), crypto = require('crypto');
const PW = crypto.randomBytes(16).toString('hex'), KEY = 'rhk_' + crypto.randomBytes(24).toString('hex');
const PORT = 18074, RH_PORT = 18075;
const dir = fs.mkdtempSync(os.tmpdir() + '/hh-rhz-'), SINK = dir + '/push.jsonl';
const env = Object.assign({}, process.env, { HOMEHUB_DATA: dir, PORT: String(PORT), HOST: '127.0.0.1', HOMEHUB_NO_NETCHECK: '1', HOMEHUB_RH_POLL_MS: '3600000', HOMEHUB_PUSH_SINK: SINK });
fs.writeFileSync(dir + '/init.json', JSON.stringify({ adminUser: 'Max', adminName: 'Max Muster', adminPassword: PW, publicUrl: '', trustedProxy: '127.0.0.1', upstreams: {} }));
execSync('node cli.js init ' + dir + '/init.json', { env });
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* Simulierter RetroHub */
let alive = true, mode = 'ok', checks = [], requests = [];
const seen = [];
const rh = http.createServer((q, s) => {
  const u = new URL(q.url, 'http://x'); seen.push({ path: u.pathname, auth: q.headers.authorization, user: q.headers['x-portal-user'] });
  if (!alive) { s.writeHead(502, { 'Content-Type': 'text/html' }); return s.end('<html>502 Bad Gateway</html>'); }
  if (u.pathname === '/api/health') { s.writeHead(200, { 'Content-Type': 'application/json' }); return s.end('{"ok":true,"version":"10.3.0"}'); }
  if (u.pathname === '/api/portal/health') {
    if (q.headers.authorization !== 'Bearer ' + KEY || mode === '401') { s.writeHead(401); return s.end(); }
    if (mode === '404') { s.writeHead(404); return s.end(); }
    s.writeHead(200, { 'Content-Type': 'application/json' });
    const lv = checks.some(c => c.level === 'err') ? 'err' : checks.some(c => c.level === 'warn') ? 'warn' : 'ok';
    return s.end(JSON.stringify({ version: '10.3.0', status: lv, at: new Date().toISOString(), checks: [{ key: 'server', level: 'ok', text: 'Server läuft · Version 10.3.0' }].concat(checks), requests }));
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
  const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch (e) { /* kein JSON */ }
  return { s: r.status, j, text: t };
}
let failures = 0; const ok = (n, c, info) => { console.log((c ? 'OK   ' : 'FAIL ') + n + (c || info === undefined ? '' : '  → ' + info)); if (!c) failures++; };
const fresh = who => api(who, 'GET', '/api/statuslight?fresh=1').then(r => r.j);
const pushes = () => { try { return fs.readFileSync(SINK, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)); } catch (e) { return []; } };
const rhR = sl => sl.reasons.filter(r => r.kind === 'rh');
async function subscribe(who) {
  const ec = crypto.createECDH('prime256v1'); ec.generateKeys();
  const sub = { endpoint: 'https://push.example.invalid/' + who, keys: { p256dh: ec.getPublicKey().toString('base64url'), auth: crypto.randomBytes(16).toString('base64url') } };
  return api(who, 'POST', '/api/push', { subscription: sub });
}
const req = (id, parent, extra) => Object.assign({ id, child: 'u_kim', childDisplay: 'Kim', childName: 'kim', parentName: parent, color: '#5B8DEF', minutes: 15, reason: 'limit', game: 'g3', at: Date.now() - 5000, status: 'open', play: '/#anfragen' }, extra || {});

(async () => {
  for (let i = 0; i < 40; i++) { await sleep(150); try { await fetch('http://127.0.0.1:' + PORT + '/healthz'); break; } catch (e) { /* startet noch */ } }
  await api('max', 'POST', '/api/login', { username: 'Max', password: PW });
  const me = (await api('max', 'GET', '/api/me')).j;
  const cfg = extra => ({ apps: me.apps.filter(a => a.id === 'retrohub').map(a => Object.assign({}, a, { url: 'http://127.0.0.1:1', upstream: '', api: { type: 'retrohub', endpoint: 'http://127.0.0.1:' + RH_PORT } })), ...(extra || {}) });
  /* Eine alte Anfrage liegt schon beim ersten Abruf vor: wird nach dem Start nicht gemeldet */
  requests = [req('r_alt', 'papa', { at: Date.now() - 5 * 60000 })];
  let r = await api('max', 'PUT', '/api/admin/config', cfg({ tokens: { retrohub: { token: KEY } } }));
  ok('RetroHub mit Schlüssel eingerichtet', r.s === 200 && r.j.ok);
  for (const [u, n] of [['papa', 'Papa'], ['oma', 'Oma']]) await api('max', 'POST', '/api/admin/users', { name: n, username: u, password: u + 'passwort123' });
  await api('max', 'PUT', '/api/admin/config', { users: [{ id: 'papa', apps: ['retrohub'] }, { id: 'oma', apps: ['retrohub'] }] });
  for (const u of ['papa', 'oma']) await api(u, 'POST', '/api/login', { username: u, password: u + 'passwort123' });
  ok('Push-Abos angelegt', (await subscribe('max')).s === 200 && (await subscribe('papa')).s === 200);

  /* 1. Alles in Ordnung */
  seen.length = 0;
  let sl = await fresh('max');
  ok('Erreichbarkeit über /api/health statt Startseite', seen.some(x => x.path === '/api/health' && !x.auth));
  const ph = seen.find(x => x.path === '/api/portal/health');
  ok('Zustand mit Schlüssel und ohne X-Portal-User abgefragt', ph && ph.auth === 'Bearer ' + KEY && ph.user === undefined);
  ok('Admin: letzter Abruf sichtbar (Version, offene Anfragen)', sl.rh && sl.rh.length === 1 && sl.rh[0].code === 200 && sl.rh[0].version === '10.3.0' && sl.rh[0].open === 1, JSON.stringify(sl.rh));
  ok('Keine Gründe, wenn RetroHub alles in Ordnung meldet', rhR(sl).length === 0 && sl.level === 'ok');
  ok('Alte Anfrage beim ersten Abruf nach dem Start nicht gemeldet', pushes().length === 0);
  ok('Mitglied sieht keinen Zustand', !(await fresh('papa')).rh);

  /* 2. RetroHub meldet Probleme */
  checks = [{ key: 'backup', level: 'warn', text: 'Automatische Sicherung seit 2 Tagen nicht gelaufen' }, { key: 'disk', level: 'err', text: 'Datenplatte: 0,8 GB frei (3 %)' },
    { key: 'BAD KEY', level: 'err', text: 'falscher Schlüssel' }, { key: 'emu', level: 'kaputt', text: 'falsche Stufe' }, { key: 'update', level: 'warn', text: 'x'.repeat(500) + '\u0007' }];
  sl = await fresh('max');
  const rr = rhR(sl);
  ok('Admin: Gründe aus RetroHub (nur gültige Schlüssel und Stufen)', rr.length === 3 && rr.map(x => x.key).sort().join() === 'rh:retrohub:backup,rh:retrohub:disk,rh:retrohub:update', rr.map(x => x.key).join());
  ok('Fehler aus RetroHub macht das Licht für Admins rot', sl.level === 'err' && rr.find(x => x.key === 'rh:retrohub:disk').level === 'err');
  ok('Text mit App-Namen, gekürzt und ohne Steuerzeichen', rr.find(x => x.key === 'rh:retrohub:disk').text === 'RetroHub: Datenplatte: 0,8 GB frei (3 %)' && rr.find(x => x.key === 'rh:retrohub:update').text.length === 'RetroHub: '.length + 200);
  const since = rr.find(x => x.key === 'rh:retrohub:backup').since;
  await sleep(20); sl = await fresh('max');
  ok('„seit“ bleibt beim nächsten Abruf gleich', rhR(sl).find(x => x.key === 'rh:retrohub:backup').since === since);
  const ps = await fresh('papa');
  ok('Mitglied sieht keine inneren Gründe, Licht bleibt grün', rhR(ps).length === 0 && ps.level === 'ok');
  r = await api('max', 'POST', '/api/statuslight/ack', { key: 'rh:retrohub:disk', reason: 'known', duration: '1h' });
  sl = await fresh('max');
  ok('Quittieren pausiert den Grund', r.s === 200 && rhR(sl).find(x => x.key === 'rh:retrohub:disk').paused === true && sl.level === 'warn');
  const appInfo = (await api('max', 'GET', '/api/me')).j.apps.find(a => a.id === 'retrohub');
  ok('Anbindung zeigt den letzten Abruf (nur Admins)', appInfo.rh && appInfo.rh.code === 200 && appInfo.rh.warn === 3 && !(await api('papa', 'GET', '/api/me')).j.apps.find(a => a.id === 'retrohub').rh);
  checks = [];
  sl = await fresh('max');
  ok('Behoben: Gründe verschwinden', rhR(sl).length === 0 && sl.level === 'ok');

  /* 3. Zeit-Anfragen */
  requests = [req('r_1', 'papa')];
  await fresh('max');
  let p = pushes();
  ok('Neue Anfrage: genau ein Push ans Elternteil', p.length === 1 && p[0].endpoint.endsWith('/papa'), JSON.stringify(p));
  ok('Push-Inhalt: Titel, Text, Ziel RetroHub › Anfragen', p[0] && p[0].msg.title === 'RetroHub · Kim möchte mehr Zeit' && p[0].msg.body === 'Kim möchte 15 Minuten länger spielen' && p[0].msg.url === '/#/app/retrohub/anfragen' && p[0].msg.tag === 'rh-req-r_1');
  await fresh('max');
  ok('Zweiter Abruf: kein weiterer Push', pushes().length === 1);
  ok('Elternteil sieht die Anfrage in der Kachel', (await fresh('papa')).rhReq.map(x => x.id).join() === 'r_1');
  ok('Admin sieht sie auch', (await fresh('max')).rhReq.length === 1);
  ok('Anderes Mitglied sieht sie nicht', (await fresh('oma')).rhReq.length === 0);
  requests.push(req('r_2', 'niemand', { reason: 'window', minutes: 30 }));
  await fresh('max');
  p = pushes();
  ok('Kein passendes Elternteil: Push an die Admins', p.length === 2 && p[1].endpoint.endsWith('/max') && p[1].msg.body === 'Kim bittet um eine Ausnahme: 30 Minuten spielen', JSON.stringify(p[1]));
  requests.push(req('r_3', 'oma'));
  await fresh('max');
  p = pushes();
  ok('Elternteil ohne Push-Gerät: Push an die Admins', p.length === 3 && p[2].endpoint.endsWith('/max'));
  r = await api('papa', 'PUT', '/api/push/prefs', { prefs: { apps: false } });
  requests.push(req('r_4', 'papa'));
  await fresh('max');
  ok('„Anfragen aus Apps“ aus: kein Push (auch nicht an Admins)', r.s === 200 && r.j.prefs.apps === false && pushes().length === 3);
  requests.push(req('r_5', 'max', { at: Date.now() - 45 * 60000 }));
  await fresh('max');
  ok('Über 30 min alte Anfrage wird nicht gemeldet', pushes().length === 3);
  requests = [];
  ok('Entschiedene Anfrage verschwindet aus der Kachel', (await fresh('papa')).rhReq.length === 0);

  /* 4. Schlüssel abgelehnt, alte Version */
  mode = '401'; sl = await fresh('max');
  ok('Schlüssel abgelehnt: Admin-Hinweis „Schnittstelle prüfen“', rhR(sl).length === 1 && rhR(sl)[0].key === 'rh:retrohub:auth' && rhR(sl)[0].level === 'warn');
  mode = '404'; sl = await fresh('max');
  ok('RetroHub vor 10.3 (404): keine Gründe, Hinweis in der Anbindung', rhR(sl).length === 0 && sl.rh[0].code === 404);
  mode = 'ok';

  /* 5. Server hinter nginx abgestürzt: /api/health 502 */
  checks = [{ key: 'disk', level: 'err', text: 'Datenplatte voll' }];
  await fresh('max');
  alive = false;
  for (let i = 0; i < 3; i++) sl = await fresh('max');
  const down = sl.reasons.find(x => x.key === 'app:retrohub');
  ok('502 hinter nginx: RetroHub nach 3 Fehlversuchen nicht erreichbar', !!down && /\/api\/health: HTTP 502/.test(down.err), JSON.stringify(sl.reasons));
  ok('Dann keine inneren Gründe zusätzlich', rhR(sl).length === 0);
  alive = true; checks = [];
  sl = await fresh('max');
  ok('Wieder da: sofort grün', sl.level === 'ok' && !sl.reasons.some(x => x.key === 'app:retrohub'));

  /* 6. Oberfläche: Einstellung kommt zurück */
  r = await api('max', 'GET', '/api/push');
  ok('Push-Einstellung „Anfragen aus Apps“ ist standardmäßig an', r.j.prefs.apps === true);

  ok('Schlüssel nicht im Server-Protokoll und nicht in der Push-Ablage', !log.includes(KEY) && !fs.readFileSync(SINK, 'utf8').includes(KEY));
  srv.kill(); rh.close(); fs.rmSync(dir, { recursive: true, force: true }); process.exit(failures ? 1 : 0);
})().catch(e => { console.log('TESTFEHLER', e); srv.kill(); process.exit(1); });
