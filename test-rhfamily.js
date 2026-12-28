'use strict';
/* Tests RetroHub-Familienfunktionen (2.22, Konzept mockup/konzept-retrohub-familie.md):
   Spielzeit der Kinder in der Kachel, Entscheiden mit Steuer-Schlüssel (Kachel und Push-Knöpfe), Familiensperre,
   Auslöser „RetroHub“ in der Automatik und Wochenbericht. Simulierter RetroHub, Push in eine Datei. Aufruf: node test-rhfamily.js */
const { spawn, execSync } = require('child_process'), fs = require('fs'), os = require('os'), http = require('http'), crypto = require('crypto');
const PW = crypto.randomBytes(16).toString('hex'), KEY = 'rhk_' + crypto.randomBytes(24).toString('hex'), CKEY = 'rhc_' + crypto.randomBytes(24).toString('hex');
/* Freie Portgruppe je Lauf (wie test-restart.js); HH_TEST_PORT setzt sie fest */
const TP = Number(process.env.HH_TEST_PORT) || 20000 + Math.floor(Math.random() * 4000) * 10, PORT = TP, RH_PORT = TP + 1;
const dir = fs.mkdtempSync(os.tmpdir() + '/hh-rhf-'), SINK = dir + '/push.jsonl';
const env = Object.assign({}, process.env, { HOMEHUB_DATA: dir, PORT: String(PORT), HOST: '127.0.0.1', HOMEHUB_NO_NETCHECK: '1', HOMEHUB_RH_POLL_MS: '3600000', HOMEHUB_PUSH_SINK: SINK, HOMEHUB_RH_WEEK_FORCE: '1' });
fs.writeFileSync(dir + '/init.json', JSON.stringify({ adminUser: 'Max', adminName: 'Max Muster', adminPassword: PW, publicUrl: '', trustedProxy: '127.0.0.1', upstreams: {} }));
execSync('node cli.js init ' + dir + '/init.json', { env });
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* Simulierter RetroHub 10.4 */
let requests = [], kim = { name: 'kim', display: 'Kim', playing: false, allowed: true, reason: null }, lock = null, decideAnswer = 200;
const calls = [];
const kidView = () => ({ id: 'u_kim', display: 'Kim', color: '#5B8DEF', usedMin: 45, limitMin: 60, remainingMin: kim.allowed ? 15 : 0, allowed: kim.allowed, reason: kim.reason,
  windowFrom: null, windowTo: null, lockUntil: lock ? lock.until : null, playing: kim.playing ? { title: 'Super Mario World' } : null,
  week: { totalMin: 320, topTitle: 'Super Mario World', asked: 3, approved: 2 } });
const rh = http.createServer((q, s) => {
  let body = ''; q.on('data', c => { body += c; }); q.on('end', () => {
    const u = new URL(q.url, 'http://x'), j = (() => { try { return JSON.parse(body || '{}'); } catch (e) { return {}; } })();
    const send = (st, o) => { s.writeHead(st, { 'Content-Type': 'application/json' }); s.end(JSON.stringify(o || {})); };
    if (u.pathname === '/api/health') return send(200, { ok: true, version: '10.4.0' });
    const auth = q.headers.authorization, user = q.headers['x-portal-user'];
    if (u.pathname === '/api/portal/health' && q.method === 'GET') {
      if (auth !== 'Bearer ' + KEY) return send(401, { error: 'Portal-Schlüssel ungültig' });
      return send(200, { version: '10.4.0', status: 'ok', checks: [{ key: 'server', level: 'ok', text: 'ok' }], requests, kids: [kim, { name: 'BÖSE NAME', display: 'x' }], lock });
    }
    if (u.pathname === '/api/portal/summary') {
      if (auth !== 'Bearer ' + KEY) return send(401, { error: 'x' });
      const parent = user === 'papa' || user === 'max';
      return send(200, { version: '10.4.0', status: 'ok', games: 34, lastPlayed: [], playingNow: kim.playing ? 1 : 0, netplayRooms: 0, playtimeToday: null, week: { totalMin: 0, top: [] },
        children: parent ? [kidView(), { display: 'x'.repeat(80), usedMin: -5, limitMin: 'viel', allowed: 'ja', reason: '<b>', playing: 'Zelda' }] : [], lock });
    }
    /* Steuer-Schlüssel */
    if (/^\/api\/portal\/(time-requests\/|lock)/.test(u.pathname)) {
      calls.push({ method: q.method, path: u.pathname, auth, user, rhh: q.headers['x-retrohub'], body: j });
      if (auth !== 'Bearer ' + CKEY) return send(auth === 'Bearer ' + KEY ? 403 : 401, { error: 'Dafür ist der Steuer-Schlüssel nötig' });
      if (u.pathname === '/api/portal/lock') {
        if (q.method === 'PUT') { lock = { until: j.until }; return send(200, { lock: { until: j.until, by: j.by } }); }
        const had = !!lock; lock = null; return send(200, { lock: null, removed: had });
      }
      if (decideAnswer === 409) return send(409, { error: 'Schon erledigt von Anna' });
      const id = u.pathname.split('/').pop(); requests = requests.filter(r => r.id !== id);
      return send(200, { request: { id, status: j.decision === 'approve' ? 'approved' : 'denied' } });
    }
    send(404, { error: 'Nicht gefunden' });
  });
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
const poll = who => api(who || 'max', 'GET', '/api/statuslight?fresh=1').then(r => r.j);
const pushes = () => { try { return fs.readFileSync(SINK, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)); } catch (e) { return []; } };
async function subscribe(who) {
  const ec = crypto.createECDH('prime256v1'); ec.generateKeys();
  const sub = { endpoint: 'https://push.example.invalid/' + who, keys: { p256dh: ec.getPublicKey().toString('base64url'), auth: crypto.randomBytes(16).toString('base64url') } };
  return api(who, 'POST', '/api/push', { subscription: sub });
}
const req = (id, extra) => Object.assign({ id, child: 'u_kim', childDisplay: 'Kim', childName: 'kim', parentName: 'papa', minutes: 15, reason: 'limit', at: Date.now() - 3000, status: 'open', play: '/#anfragen' }, extra || {});

(async () => {
  for (let i = 0; i < 40; i++) { await sleep(150); try { await fetch('http://127.0.0.1:' + PORT + '/healthz'); break; } catch (e) { /* startet noch */ } }
  await api('max', 'POST', '/api/login', { username: 'Max', password: PW });
  const me = (await api('max', 'GET', '/api/me')).j;
  const cfg = extra => ({ apps: me.apps.filter(a => a.id === 'retrohub').map(a => Object.assign({}, a, { url: 'http://127.0.0.1:1', upstream: '', api: { type: 'retrohub', endpoint: 'http://127.0.0.1:' + RH_PORT } })), ...(extra || {}) });
  let r = await api('max', 'PUT', '/api/admin/config', cfg({ tokens: { retrohub: { token: KEY } } }));
  ok('RetroHub mit Lese-Schlüssel eingerichtet', r.s === 200 && r.j.ok);
  for (const [u, n] of [['papa', 'Papa'], ['oma', 'Oma']]) await api('max', 'POST', '/api/admin/users', { name: n, username: u, password: u + 'passwort123' });
  await api('max', 'PUT', '/api/admin/config', { users: [{ id: 'papa', apps: ['retrohub'] }, { id: 'oma', apps: ['retrohub'] }] });
  for (const u of ['papa', 'oma']) await api(u, 'POST', '/api/login', { username: u, password: u + 'passwort123' });
  ok('Push-Abos angelegt', (await subscribe('papa')).s === 200 && (await subscribe('oma')).s === 200 && (await subscribe('max')).s === 200);
  await poll(); await poll();   /* erster Abruf nach dem Start löst nichts aus */

  /* 1. Kachel: Spielzeit der Kinder */
  let w = (await api('papa', 'GET', '/api/widgets')).j.retrohub;
  const kids = w && w.rh && w.rh.kids;
  ok('Kachel: Elternteil sieht Spielzeit des Kindes', kids && kids.length === 2 && kids[0].display === 'Kim' && kids[0].usedMin === 45 && kids[0].limitMin === 60 && kids[0].week.totalMin === 320, JSON.stringify(kids));
  ok('Kachel: unsinnige Werte bereinigt', kids && kids[1].display.length === 40 && kids[1].usedMin === 0 && kids[1].limitMin === 0 && kids[1].allowed === true && kids[1].reason === null && kids[1].playing === null, JSON.stringify(kids && kids[1]));
  ok('Kachel: ohne Steuer-Schlüssel kein Steuern', w.rh.ctrl === false && w.rh.lock === null);
  w = (await api('oma', 'GET', '/api/widgets')).j.retrohub;
  ok('Kachel: Mitglied ohne Kinder bekommt leere Liste', w.rh && Array.isArray(w.rh.kids) && w.rh.kids.length === 0);

  /* 2. Ohne Steuer-Schlüssel: Push ohne Knöpfe, Entscheiden abgelehnt */
  requests = [req('r1')]; await poll();
  let p = pushes().filter(x => x.msg.tag === 'rh-req-r1');
  ok('Push ohne Steuer-Schlüssel hat keine Knöpfe', p.length === 1 && !p[0].msg.actions && !p[0].msg.rh, JSON.stringify(p.map(x => x.msg)));
  r = await api('papa', 'POST', '/api/rh/decide', { app: 'retrohub', id: 'r1', decision: 'approve', minutes: 15 });
  ok('Entscheiden ohne Steuer-Schlüssel: 409', r.s === 409 && /Steuer-Schlüssel/.test(r.j.error), r.text);
  r = await api('papa', 'POST', '/api/rh/lock', { app: 'retrohub', until: '07:00' });
  ok('Sperren ohne Steuer-Schlüssel: 409', r.s === 409, r.text);

  /* 3. Steuer-Schlüssel hinterlegen */
  r = await api('max', 'PUT', '/api/admin/config', cfg({ tokens: { retrohub: { ctrl: CKEY } } }));
  const app = (await api('max', 'GET', '/api/me')).j.apps.find(a => a.id === 'retrohub');
  ok('Steuer-Schlüssel gespeichert (nur als „vorhanden“ sichtbar)', r.s === 200 && app.api.hasCtrl === true && app.api.hasToken === true && !JSON.stringify(app).includes(CKEY));
  ok('Steuer-Schlüssel nicht in data.json im Klartext', !fs.readFileSync(dir + '/data.json', 'utf8').includes(CKEY));
  r = await api('max', 'PUT', '/api/admin/config', cfg());
  ok('Speichern ohne neuen Schlüssel behält ihn', (await api('max', 'GET', '/api/me')).j.apps.find(a => a.id === 'retrohub').api.hasCtrl === true);
  await poll();
  ok('Anbindung zeigt „Steuern eingerichtet“', ((await poll()).rh || [])[0].ctrl === true);

  /* 4. Neue Anfrage: Push mit Knöpfen; Kachel-Daten mit ctrl */
  requests = [req('r2', { minutes: 30 })]; await poll();
  p = pushes().filter(x => x.msg.tag === 'rh-req-r2');
  ok('Push mit Steuer-Schlüssel hat „Ja, 30 Min.“ und „Nein“', p.length === 1 && p[0].msg.actions && p[0].msg.actions.length === 2 && p[0].msg.actions[0].title === 'Ja, 30 Min.' && p[0].msg.actions[1].action === 'rh-no' &&
    p[0].msg.rh.app === 'retrohub' && p[0].msg.rh.id === 'r2' && p[0].msg.rh.minutes === 30, JSON.stringify(p.map(x => x.msg)));
  const sl = await poll('papa');
  ok('Statuslicht: Anfrage mit ctrl für das Elternteil', (sl.rhReq || []).some(x => x.id === 'r2' && x.ctrl === true));

  /* 5. Entscheiden */
  r = await api('oma', 'POST', '/api/rh/decide', { app: 'retrohub', id: 'r2', decision: 'approve' });
  ok('Fremdes Mitglied darf nicht entscheiden (403)', r.s === 403, r.text);
  r = await api('papa', 'POST', '/api/rh/decide', { app: 'retrohub', id: 'r2', decision: 'vielleicht' });
  ok('Ungültige Entscheidung abgelehnt', r.s === 400);
  calls.length = 0;
  r = await api('papa', 'POST', '/api/rh/decide', { app: 'retrohub', id: 'r2', decision: 'approve', minutes: 30 });
  const c0 = calls[0] || {};
  ok('Elternteil erlaubt: RetroHub bekommt Steuer-Schlüssel, Namen und Minuten', r.s === 200 && r.j.text === 'Kim hat 30 Minuten mehr' && c0.method === 'POST' && c0.path === '/api/portal/time-requests/r2' &&
    c0.auth === 'Bearer ' + CKEY && c0.user === 'papa' && c0.rhh === '1' && c0.body.decision === 'approve' && c0.body.minutes === 30, r.text + ' ' + JSON.stringify(c0));
  ok('Nach der Entscheidung ist die Anfrage weg', !((await poll('papa')).rhReq || []).some(x => x.id === 'r2'));
  r = await api('papa', 'POST', '/api/rh/decide', { app: 'retrohub', id: 'r2', decision: 'deny' });
  ok('Zweimal entscheiden: „schon erledigt“ (409)', r.s === 409, r.text);
  requests = [req('r3')]; await poll(); decideAnswer = 409;
  r = await api('max', 'POST', '/api/rh/decide', { app: 'retrohub', id: 'r3', decision: 'deny' });
  ok('Admin darf entscheiden; Meldung von RetroHub wird weitergegeben', r.s === 409 && r.j.error === 'Schon erledigt von Anna', r.text);
  decideAnswer = 200;
  r = await api('max', 'GET', '/api/journal');
  ok('Protokoll nennt die Entscheidung', r.s === 200 && JSON.stringify(r.j).includes('Zeit-Anfrage Kim: +30 Min.'));

  /* 6. Familiensperre */
  calls.length = 0;
  r = await api('oma', 'POST', '/api/rh/lock', { app: 'retrohub', until: '07:00' });
  ok('Mitglied ohne Kinder darf nicht sperren', r.s === 403, r.text);
  r = await api('papa', 'POST', '/api/rh/lock', { app: 'retrohub', until: '7 Uhr' });
  ok('Unsinnige Uhrzeit abgelehnt', r.s === 400);
  r = await api('papa', 'POST', '/api/rh/lock', { app: 'retrohub', until: '07:00' });
  ok('Elternteil sperrt bis 07:00', r.s === 200 && r.j.lock && r.j.lock.until === '07:00' && calls[0] && calls[0].method === 'PUT' && calls[0].body.until === '07:00' && calls[0].body.by === 'Papa', r.text + JSON.stringify(calls));
  w = (await api('papa', 'GET', '/api/widgets')).j.retrohub;
  ok('Kachel zeigt die Sperre', w.rh.lock && w.rh.lock.until === '07:00' && w.rh.ctrl === true);
  r = await api('papa', 'POST', '/api/rh/lock', { app: 'retrohub', until: null });
  ok('Sperre aufheben', r.s === 200 && r.j.lock === null && calls[1] && calls[1].method === 'DELETE');

  /* 7. Automatik: Auslöser „RetroHub“ und Aktion „sperren“ */
  r = await api('max', 'PUT', '/api/admin/auto/rules/neu', { name: 'Zeit vorbei', when: { k: 'rh', ev: 'end', child: 'kim' }, acts: [{ rh: 'lock', app: 'retrohub', until: '20:00' }] });
  ok('Regel mit RetroHub-Auslöser und Sperr-Aktion gespeichert', r.s === 200 && r.j.rule.when.k === 'rh' && r.j.rule.when.ev === 'end' && r.j.rule.when.child === 'kim' && r.j.rule.acts[0].rh === 'lock' && /RetroHub sperren bis 20:00/.test(r.j.rule.text), r.text);
  r = await api('max', 'PUT', '/api/admin/auto/rules/neu', { name: 'Anfrage', when: { k: 'rh', ev: 'req' }, acts: [{ rh: 'unlock', app: 'retrohub' }] });
  ok('Regel „neue Anfrage“ gespeichert', r.s === 200);
  r = await api('max', 'GET', '/api/auto');
  ok('Automatik nennt RetroHub mit Kindern für den Editor', r.j.rh && r.j.rh[0].id === 'retrohub' && r.j.rh[0].ctrl === true && r.j.rh[0].kids.some(k => k.name === 'kim') && !r.j.rh[0].kids.some(k => k.name === 'BÖSE NAME'), JSON.stringify(r.j.rh));
  ok('RetroHub-Regeln stehen nicht im Tagesablauf', !r.j.today.some(x => x.name === 'Zeit vorbei'));
  calls.length = 0;
  kim = Object.assign({}, kim, { allowed: false, reason: 'lock' }); await poll(); await sleep(300);
  ok('Sperre löst „Spielzeit vorbei“ nicht aus', !calls.some(c => c.method === 'PUT'));
  kim = Object.assign({}, kim, { allowed: true, reason: null }); await poll();
  kim = Object.assign({}, kim, { allowed: false, reason: 'limit' }); await poll(); await sleep(400);
  ok('„Spielzeit vorbei“ löst die Regel aus und sperrt bis 20:00', calls.some(c => c.method === 'PUT' && c.body.until === '20:00' && c.body.by === 'Automatik'), JSON.stringify(calls));
  kim = Object.assign({}, kim, { allowed: true, reason: null }); await poll();
  calls.length = 0; kim = Object.assign({}, kim, { allowed: false, reason: 'limit' }); await poll(); await sleep(300);
  ok('Höchstens einmal in 10 Minuten je Kind', !calls.some(c => c.method === 'PUT'));
  calls.length = 0; requests = [req('r4')]; await poll(); await sleep(400);
  ok('„Neue Zeit-Anfrage“ löst die Regel aus', calls.some(c => c.method === 'DELETE' && c.path === '/api/portal/lock'), JSON.stringify(calls));
  r = await api('max', 'GET', '/api/journal');
  ok('Protokoll: Automatik mit Auslöser', JSON.stringify(r.j).includes('Kim – Spielzeit vorbei'));

  /* 8. Wochenbericht */
  r = await api('max', 'POST', '/api/admin/rh/weekly', {});
  p = pushes().filter(x => x.msg.tag === 'rh-week');
  const pp = p.find(x => x.endpoint.endsWith('/papa'));
  ok('Wochenbericht an Elternteil und Admin', r.s === 200 && p.length === 2 && pp && /^RetroHub · Woche: Kim 5 Std\. 20 Min\./.test(pp.msg.title) && /Am meisten: Super Mario World/.test(pp.msg.body) && /3 Anfragen, 2 erlaubt/.test(pp.msg.body) && pp.msg.url === '/#/app/retrohub/profil', JSON.stringify(p.map(x => x.msg)));
  ok('Kein Wochenbericht für Mitglied ohne Kinder', !p.some(x => x.endpoint.endsWith('/oma')));
  await api('papa', 'PUT', '/api/push/prefs', { prefs: { weekly: false } });
  fs.writeFileSync(SINK, '');
  await api('max', 'POST', '/api/admin/rh/weekly', {});
  p = pushes().filter(x => x.msg.tag === 'rh-week');
  ok('Einstellung „Wochenbericht“ aus: kein Push', p.length === 1 && !p.some(x => x.endpoint.endsWith('/papa')), JSON.stringify(p.map(x => x.endpoint)));

  /* 9. Steuer-Schlüssel entfernen, Schlüssel nie im Protokoll */
  r = await api('max', 'PUT', '/api/admin/config', cfg({ tokens: { retrohub: { ctrlClear: true } } }));
  ok('Steuer-Schlüssel entfernen', (await api('max', 'GET', '/api/me')).j.apps.find(a => a.id === 'retrohub').api.hasCtrl === false);
  ok('Schlüssel nie im Server-Protokoll', !log.includes(KEY) && !log.includes(CKEY));

  console.log(failures ? '\n' + failures + ' Fehler' : '\nRetroHub-Familie: alles OK');
  if (failures) console.log(log.slice(-2500));
  srv.kill(); rh.close(); fs.rmSync(dir, { recursive: true, force: true });
  process.exit(failures ? 1 : 0);
})().catch(e => { console.error(e); console.log(log.slice(-2500)); srv.kill(); process.exit(1); });
