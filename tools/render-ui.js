'use strict';
/* Neue Oberflaeche mit Testdaten rendern (Sichtpruefung ohne Proxmox).
   Startet das Portal mit einem Wegwerf-Datenverzeichnis, eine Test-App und Chrome/Edge headless,
   meldet sich an und speichert Bildschirmfotos.
   Aufruf (im Ordner src/):  node tools/render-ui.js [Ausgabeordner]
   Browser: Umgebungsvariable BROWSER, sonst Chrome/Edge an den ueblichen Windows-/Linux-Pfaden. */
const { spawn, execSync } = require('child_process'), fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), crypto = require('crypto');
const net = require('net');
const SRC = path.resolve(__dirname, '..');
const OUT = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'homehub-render'));
const PORT = 18090, APP_PORT = 18091;
const PW = crypto.randomBytes(12).toString('hex');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const BROWSERS = [process.env.BROWSER, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/chromium', '/usr/bin/google-chrome'].filter(Boolean);
const browser = BROWSERS.find(p => fs.existsSync(p));
if (!browser) { console.error('Kein Browser gefunden (BROWSER setzen).'); process.exit(1); }
fs.mkdirSync(OUT, { recursive: true });

const kids = [];
const cleanup = () => { for (const k of kids) try { k.kill(); } catch (e) { /* egal */ } };
process.on('exit', cleanup);

async function main() {
  execSync('python ' + JSON.stringify(path.join(SRC, 'tools/build-ui.py')), { stdio: 'inherit' });
  /* Test-App: liefert eine schlichte Seite */
  const app = http.createServer((q, s) => { s.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); s.end('<body style="font:16px sans-serif;padding:40px;background:#f6f7f9"><h1>Test-Anwendung</h1><p>Eingebettet im Portal.</p></body>'); });
  await new Promise(r => app.listen(APP_PORT, '127.0.0.1', r));
  /* RetroHub-Stub (Konzept mockup/konzept-retrohub-kachel.md): /api/portal/summary je X-Portal-User und Cover; RH.kid schaltet auf Kinderprofil */
  const RH = { kid: false, key: 'rh-render-key', ctrl: 'rh-render-ctrl-key', port: 18094, fam: false, lock: null, req: true, calls: [] };
  const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const rh = http.createServer((q, s2) => {
    /* Steuer-Schlüssel (RetroHub ab 10.4, Konzept mockup/konzept-retrohub-familie.md) */
    if (/^\/api\/portal\/(time-requests\/|lock)/.test(q.url)) {
      let b = ''; q.on('data', c => { b += c; }); q.on('end', () => {
        const j = (() => { try { return JSON.parse(b || '{}'); } catch (e) { return {}; } })(); RH.calls.push({ m: q.method, url: q.url, user: q.headers['x-portal-user'], j });
        s2.writeHead(q.headers.authorization === 'Bearer ' + RH.ctrl ? 200 : 401, { 'Content-Type': 'application/json' });
        if (q.url === '/api/portal/lock') { RH.lock = q.method === 'PUT' ? { until: j.until } : null; return s2.end(JSON.stringify({ lock: RH.lock })); }
        RH.req = false; s2.end(JSON.stringify({ request: { status: 'approved' } }));
      });
      return;
    }
    if (q.url === '/api/health') { s2.writeHead(200, { 'Content-Type': 'application/json' }); return s2.end('{"ok":true,"version":"10.3.0"}'); }
    if (q.headers.authorization !== 'Bearer ' + RH.key) { s2.writeHead(401); return s2.end(); }
    const u = new URL(q.url, 'http://x'), who = q.headers['x-portal-user'];
    /* Zustand und Zeit-Anfragen (RetroHub ab 10.3, Konzept mockup/konzept-retrohub-zustand.md) */
    if (u.pathname === '/api/portal/health' && !who) {
      s2.writeHead(200, { 'Content-Type': 'application/json' });
      return s2.end(JSON.stringify({ version: '10.3.0', status: 'warn', checks: [{ key: 'server', level: 'ok', text: 'Server läuft · Version 10.3.0' }, { key: 'backup', level: 'warn', text: 'Automatische Sicherung seit 2 Tagen nicht gelaufen' }],
        requests: RH.req ? [{ id: 'r_render', childDisplay: 'Kim', childName: 'kim', parentName: 'max', minutes: 15, reason: 'limit', at: Date.now() - 60e3, status: 'open' }] : [],
        kids: RH.fam ? [{ name: 'kim', display: 'Kim', playing: false, allowed: false, reason: RH.lock ? 'lock' : 'limit' }, { name: 'ben', display: 'Ben', playing: true, allowed: true, reason: null }] : undefined, lock: RH.lock }));
    }
    if (u.pathname === '/api/portal/summary') {
      if (who !== 'max') { s2.writeHead(404); return s2.end(); }
      const T = Date.now(), H = 3600e3;
      s2.writeHead(200, { 'Content-Type': 'application/json' });
      return s2.end(JSON.stringify({ version: '9.5.1', status: 'ok', games: 40, playingNow: 1, netplayRooms: 0, couchSessions: 0,
        lastPlayed: [{ id: 21, title: 'Clonk 3 Radikal', system: 'MS-DOS', at: new Date(T - 600e3).toISOString(), cover: '/api/library/21/cover?v=3', play: '/#play/21' },
          { id: 32, title: '<img src=x onerror=alert(1)>Amanda Wolkenkorb', system: 'Game Boy Advance', at: new Date(T - 26 * H).toISOString(), cover: null, play: '/#play/32' },
          { id: '44', title: 'Lawn Mower', system: 'NES', at: new Date(T - 80 * H).toISOString(), cover: '/api/library/44/cover?v=1', play: '/#play/44' }, { id: '../x', title: 'Böse' }],
        week: { totalMin: 185, top: [{ id: 21, title: 'Clonk 3 Radikal', min: 93, cover: '/api/library/21/cover?s=t&v=3' }, { id: 44, title: 'Lawn Mower', min: 52, cover: null }] },
        playtimeToday: RH.kid ? { usedMin: 35, limitMin: 60, remainingMin: 25, windowFrom: '14:00', windowTo: '19:00', bonusMin: 0, allowed: true, reason: '' } : null,
        children: RH.fam && !RH.kid ? [
          { id: 'u_kim', display: 'Kim', color: '#5B8DEF', usedMin: 60, limitMin: 60, remainingMin: 0, allowed: false, reason: RH.lock ? 'lock' : 'limit', lockUntil: RH.lock ? RH.lock.until : null, playing: null, week: { totalMin: 320, topTitle: 'Clonk 3 Radikal', asked: 3, approved: 2 } },
          { id: 'u_ben', display: 'Ben', color: '#E0864A', usedMin: 25, limitMin: 45, remainingMin: 20, allowed: !RH.lock, reason: RH.lock ? 'lock' : null, lockUntil: RH.lock ? RH.lock.until : null, playing: RH.lock ? null : { title: 'Lawn Mower' }, week: { totalMin: 185, topTitle: 'Lawn Mower', asked: 0, approved: 0 } }] : undefined,
        lock: RH.lock }));
    }
    if (u.pathname === '/api/library/21/cover') { s2.writeHead(200, { 'Content-Type': 'image/png' }); return s2.end(PNG); }
    if (u.pathname === '/api/library/44/cover') { s2.writeHead(200, { 'Content-Type': 'text/html' }); return s2.end('<script>alert(1)</script>'); }
    s2.writeHead(404); s2.end();
  });
  await new Promise(r => rh.listen(RH.port, '127.0.0.1', r)); kids.push({ kill: () => rh.close() });

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hh-render-'));
  /* Aktualisierung: eigener Test-Schlüssel, Auftragsordner wie nach update-setup.sh */
  const updKp = crypto.generateKeyPairSync('ed25519');
  fs.mkdirSync(path.join(dir, 'updates'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'upd-pub.pem'), updKp.publicKey.export({ type: 'spki', format: 'pem' }));
  const env = Object.assign({}, process.env, { HOMEHUB_DATA: dir, PORT: String(PORT), HOST: '127.0.0.1', HOMEHUB_NO_NETCHECK: '1', HOMEHUB_HIST_MS: '1000', HOMEHUB_RESTART_FAST: '1', HOMEHUB_HOSTCHECK: '400', HOMEHUB_UPDATE_KEY: path.join(dir, 'upd-pub.pem') });
  fs.writeFileSync(path.join(dir, 'init.json'), JSON.stringify({ adminUser: 'max', adminName: 'Max Muster', adminPassword: PW, publicUrl: '', trustedProxy: '127.0.0.1', upstreams: {} }));
  execSync('node cli.js init ' + JSON.stringify(path.join(dir, 'init.json')), { env, cwd: SRC });
  /* Simulierter Proxmox (HTTPS, eigene CA über openssl) für den Neustart-Dialog; ohne openssl übersprungen */
  let pveOk = false;
  try {
    execSync('openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj "/CN=pve-render" -keyout "' + dir + '/pk.pem" -out "' + dir + '/pc.pem"', { stdio: 'ignore' });
    const SECRET = crypto.randomUUID(), tasks = {};
    const pve = require('https').createServer({ key: fs.readFileSync(dir + '/pk.pem'), cert: fs.readFileSync(dir + '/pc.pem') }, (q, s2) => {
      const send = d => { s2.writeHead(200, { 'Content-Type': 'application/json' }); s2.end(JSON.stringify({ data: d })); };
      const u = new URL(q.url, 'https://x');
      const H = 3600000, T = Date.now();
      if (u.pathname.endsWith('/access/permissions')) return send({ '/vms/107': { 'VM.PowerMgmt': 0, 'VM.Audit': 0 }, '/vms': { 'VM.Audit': 1 } });
      if (u.pathname.endsWith('/cluster/resources') && u.searchParams.get('type') === 'storage') return send([
        { storage: 'local-lvm', node: 'pve', status: 'available', disk: 2.1e12, maxdisk: 7e12, content: 'images,rootdir' }, { storage: 'local', node: 'pve', status: 'available', disk: 27e9, maxdisk: 100e9, content: 'iso,backup' },
        { storage: 'pbs-synology', node: 'pve', status: 'available', disk: 2.2e12, maxdisk: 10e12, content: 'backup' }, { storage: 'Synology', node: 'pve', status: 'unknown', content: 'backup' }]);
      if (u.pathname.endsWith('/storage/pbs-synology/content')) return send([[107, 72], [107, 48], [107, 40], [100, 12 * 24], [100, 5 * 24]].map(([vmid, h]) => ({ vmid, ctime: Math.floor((T - h * H) / 1000), verification: { state: 'ok' } })));
      if (u.pathname.endsWith('/cluster/resources')) return send([{ vmid: 107, type: 'lxc', name: 'retrohub', node: 'pve', status: 'running', uptime: 99 }, { vmid: 100, type: 'qemu', name: 'Jellyfin', node: 'pve', status: 'running', uptime: 99 }]);
      if (/\/status\/(reboot|stop|start)$/.test(u.pathname)) { const id = 'UPID:' + Math.random(); tasks[id] = Date.now(); return send(id); }
      const m = /\/tasks\/([^/]+)\/status$/.exec(u.pathname); if (m) return send({ status: Date.now() - tasks[decodeURIComponent(m[1])] > 400 ? 'stopped' : 'running', exitstatus: 'OK' });
      send(null);
    });
    await new Promise(r => pve.listen(18093, '127.0.0.1', r)); kids.push({ kill: () => pve.close() });
    execSync('node cli.js set-proxmox https://127.0.0.1:18093 homehub@pve!portal 120,121', { env, cwd: SRC, input: SECRET + '\n' + fs.readFileSync(dir + '/pc.pem', 'utf8') });
    pveOk = true;
  } catch (e) { console.log('Proxmox-Simulation übersprungen: ' + e.message.split('\n')[0]); }
  /* Fehlerausgabe des Servers in OUT/server.log, damit ein Absturz während der Prüfungen sichtbar wird */
  const srvLog = () => fs.openSync(path.join(OUT, 'server.log'), 'a');
  let srv = spawn('node', ['server.js'], { env, cwd: SRC, stdio: ['ignore', 'ignore', srvLog()] }); kids.push(srv);
  const watch = ch => ch.on('exit', (c, sig) => { if (!ch.killed) console.log('Server unerwartet beendet: ' + (sig || 'Code ' + c) + ' (siehe server.log)'); });
  watch(srv);
  await sleep(1200);

  /* Anmelden und Testkonfiguration setzen (RetroHub zeigt auf einen geschlossenen Port -> gestoert) */
  let cookie = '';
  const api = async (m, p, b) => {
    const r = await fetch('http://127.0.0.1:' + PORT + p, { method: m, headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'HomeHub', cookie }, body: b ? JSON.stringify(b) : undefined });
    const sc = r.headers.get('set-cookie'); if (sc && sc.includes('hh_sid=')) cookie = sc.split(';')[0];
    return r.json().catch(() => null);
  };
  await api('POST', '/api/login', { username: 'max', password: PW });
  const me = await api('GET', '/api/me');
  const up = 'http://127.0.0.1:' + APP_PORT;
  await api('PUT', '/api/admin/config', { apps: me.apps.map(a => Object.assign({}, a, { url: a.id === 'retrohub' ? 'http://127.0.0.1:1' : up, upstream: a.id === 'retrohub' ? 'http://127.0.0.1:1' : '', vm: a.id === 'retrohub' && pveOk ? 'lxc:107' : '', api: { type: 'status' } })) });
  for (let i = 0; i < 3; i++) await api('GET', '/api/statuslight?fresh=1');

  /* KNX: kleines simuliertes Gateway (Tunnel) mit Raeumen, Geraeten und Ist-Temperaturen */
  const dgram = require('dgram'), { f16enc } = require(path.join(SRC, 'knx.js'));
  const frame = (svc, body) => { const b = Buffer.alloc(6 + body.length); b[0] = 6; b[1] = 0x10; b.writeUInt16BE(svc, 2); b.writeUInt16BE(6 + body.length, 4); Buffer.from(body).copy(b, 6); return b; };
  const gw = dgram.createSocket('udp4'); let peer = null, seq = 0;
  gw.on('message', (b, r) => { const svc = b.readUInt16BE(2); peer = r;
    if (svc === 0x0205) gw.send(frame(0x0206, [7, 0, 8, 1, 127, 0, 0, 1, 0x0e, 0x57, 4, 4, 0x11, 0x01]), r.port, r.address);
    else if (svc === 0x0420) gw.send(frame(0x0421, [4, 7, b[8], 0]), r.port, r.address);
    else if (svc === 0x0207) gw.send(frame(0x0208, [7, 0]), r.port, r.address); });
  await new Promise(r => gw.bind(13672, '127.0.0.1', r)); kids.push({ kill: () => gw.close() });
  const ind = (ga, apdu, len) => { const [a, b2, c] = ga.split('/').map(Number); const d = (a << 11) | (b2 << 8) | c; return frame(0x0420, [4, 7, seq++, 0, 0x29, 0, 0xBC, 0xE0, 0x11, 0x01, d >> 8, d & 255, len, ...apdu]); };
  const R = [['wohn', 'Wohnzimmer'], ['kueche', 'Küche'], ['buero', 'Büro'], ['schlaf', 'Schlafzimmer'], ['bad', 'Bad'], ['flur', 'Flur']].map(([id, name]) => ({ id, name }));
  const devices = [
    { id: 'decke', room: 'wohn', name: 'Deckenlicht', type: 'dimmer', ga: '1/1/1', gaStatus: '1/1/2' }, { id: 'lese', room: 'wohn', name: 'Leselampe', type: 'dimmer', ga: '1/1/3', gaStatus: '1/1/4' },
    { id: 'sued', room: 'wohn', name: 'Rollladen Süd', type: 'blind', ga: '2/1/1', gaMove: '2/1/2', gaStop: '2/1/3' }, { id: 'hz-wohn', room: 'wohn', name: 'Heizung', type: 'thermo', ga: '3/1/1', gaStatus: '3/1/2' },
    { id: 'arbeit', room: 'kueche', name: 'Arbeitslicht', type: 'light', ga: '1/2/1', gaStatus: '1/2/2' }, { id: 'hz-kue', room: 'kueche', name: 'Heizung', type: 'thermo', ga: '3/2/1', gaStatus: '3/2/2' },
    { id: 'buero-l', room: 'buero', name: 'Licht', type: 'light', ga: '1/3/1', gaStatus: '1/3/2' }, { id: 'buero-r', room: 'buero', name: 'Rollladen', type: 'blind', gaMove: '2/3/2' },
    { id: 'drucker', room: 'buero', name: 'Steckdose Drucker', type: 'switch', ga: '1/3/5' }, { id: 'hz-buero', room: 'buero', name: 'Heizung', type: 'thermo', ga: '3/3/1', gaStatus: '3/3/2' },
    { id: 'schlaf-l', room: 'schlaf', name: 'Licht', type: 'light', ga: '1/4/1', gaStatus: '1/4/2' }, { id: 'hz-schlaf', room: 'schlaf', name: 'Heizung', type: 'thermo', ga: '3/4/1', gaStatus: '3/4/2' },
    { id: 'spiegel', room: 'bad', name: 'Spiegelleuchte', type: 'light', ga: '1/5/1', gaStatus: '1/5/2' }, { id: 'hz-bad', room: 'bad', name: 'Heizung', type: 'thermo', gaStatus: '3/5/2', gaTargetStatus: '3/5/3', gaShift: '3/5/4', shiftMax: 7 },
    { id: 'flur-l', room: 'flur', name: 'Licht', type: 'light', ga: '1/6/1', gaStatus: '1/6/2', aliases: ['Flurlicht'] },
    /* Fühler (2.4.0): Temperatur mit Sollwert, Temperatur ohne Antwort, Helligkeit */
    { id: 't-flur', room: 'flur', name: 'Temperatur', type: 'sensor', ga: '5/0/0', gaTargetStatus: '5/2/0' }, { id: 't-schlaf', room: 'schlaf', name: 'Temperatur', type: 'sensor', ga: '5/0/4' },
    { id: 'lux', room: 'flur', name: 'Helligkeit außen', type: 'sensor', unit: 'lx', ga: '0/2/1' }];
  await api('PUT', '/api/admin/config', { knx: { gw: '127.0.0.1', port: 13672, mode: 'tunnel' }, rooms: R, devices });
  await sleep(1500);
  await api('POST', '/api/knx/set', { changes: [{ id: 'decke', level: 70 }, { id: 'lese', level: 45 }, { id: 'sued', pos: 40 }, { id: 'arbeit', on: true }, { id: 'spiegel', on: true },
    { id: 'hz-wohn', target: 22 }, { id: 'hz-kue', target: 20.5 }, { id: 'hz-buero', target: 20 }, { id: 'hz-schlaf', target: 18 }, { id: 'hz-bad', target: 23 }] });
  await api('POST', '/api/knx/cmd', { id: 'buero-r', cmd: 'down' });
  for (const [ga, t] of [['3/1/2', 21.5], ['3/2/2', 20.8], ['3/3/2', 20.1], ['3/4/2', 18.5], ['3/5/2', 23.0], ['5/0/0', 19.6], ['5/2/0', 20], ['0/2/1', 4300]]) { if (peer) gw.send(ind(ga, [0, 0x80, ...f16enc(t)], 3), peer.port, peer.address); await sleep(60); }
  /* Hinweise (2.7.0): Regel „nachts noch Lichter an“ ab einer Minute vor jetzt, damit ein Hinweis da ist */
  { const t0 = new Date(Date.now() - 60000); await api('PUT', '/api/admin/hints', { night: { on: true, time: String(t0.getHours()).padStart(2, '0') + ':' + String(t0.getMinutes()).padStart(2, '0'), min: 1 } }); }
  /* Sprechen am Tablet (2.9.0) und Meldungen (2.13.0): nachgebaute Haus-KI. KI.alert wird beim nächsten Abruf genau einmal ausgeliefert. */
  const KI = { alert: null, timers: [] };
  { const ki = http.createServer((q, s2) => { q.resume(); q.on('end', () => { s2.writeHead(200, { 'Content-Type': 'application/json' });
      if (q.url === '/alerts') { const a = KI.alert; KI.alert = null; return s2.end(JSON.stringify({ alerts: a ? [a] : [], timers: KI.timers })); }
      if (q.url === '/weather') {   /* Wetter (2.20.0, Haus-KI ab 1.24.0) */
        const t0 = new Date(), day = i => { const d = new Date(t0.getFullYear(), t0.getMonth(), t0.getDate() + i); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
        return s2.end(JSON.stringify({ place: 'Musterstadt', updated: Math.round(Date.now() / 1000) - 600, now: { temp: 6.4, feels: 3, code: 3, text: 'Bedeckt, später Regen', wind_kmh: 18, wind_dir: 'SW' },
          hours: [6, 6, 5, 5, 4, 4, 3, 2].map((t, i) => ({ h: String((t0.getHours() + i) % 24), temp: t, code: i > 5 ? 0 : 3, rain_pct: [0, 20, 60, 70, 60, 30, 0, 0][i] })),
          days: [[7, 2, 61, 60], [6, -1, 1, 10], [5, -2, 0, 0], [8, 3, 3, 40], [9, 5, 63, 80], [7, 4, 61, 70], [4, -1, 1, 20]].map((x, i) => ({ date: day(i), max: x[0], min: x[1], code: x[2], rain_pct: x[3], rain_mm: x[3] / 20, text: '' })),
          sun: { rise: '8:16', set: '15:57' } }));
      }
      if (q.url === '/meters') {
        const ms = (a) => ['2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12'].map((m, i) => ({ m, value: a[i] }));
        return s2.end(JSON.stringify({ updated: Math.round(Date.now() / 1000), meters: [
          { id: 'm1', name: 'Strom', kind: 'power', unit: 'kWh', last_read: '2026-12-20', month: { value: 312, projected: true }, per_day: 12, prev_year_per_day: 13.1, months: ms([260, 250, 270, 300, 330, 312]) },
          { id: 'm2', name: 'Gas', kind: 'gas', unit: 'kWh', last_read: '2026-12-20', month: { value: 1480, projected: true }, per_day: 57, prev_year_per_day: 61, months: ms([120, 110, 380, 820, 1310, 1480]) },
          { id: 'm3', name: 'Wasser', kind: 'water', unit: 'm³', last_read: '2026-10-01', month: null, per_day: 0.38, prev_year_per_day: null, months: ms([11, 12, 10, 10, 0, 0]) }] }));
      }
      if (q.url.indexOf('/calendar') === 0) {   /* Kalender (2.16.0): 14 Tage ab heute */
        const EV = [[[0, '', '', 'Weihnachtsferien', '#4F8FE6', '5/14'], [0, '15:00', '18:00', 'Kaffee bei Oma', '#22AA60']], [[0, '', '', 'Weihnachtsferien', '#4F8FE6', '6/14'], [0, '11:00', '12:30', 'Brunch bei Familie Meyer', '#22AA60']],
          [[0, '09:30', '10:00', 'Kinderarzt Ben', '#22AA60'], [0, '16:00', '17:30', 'Fußball Kim', '#E89614']], [], [[0, '19:00', '', 'Kino', '']], [[0, '19:30', '', 'Silvester bei Schmidts', '#22AA60']], [], [], [[0, '08:00', '09:00', 'Elternabend', '#E89614'], [0, '14:00', '15:00', 'Zahnarzt', '#22AA60'], [0, '16:00', '17:00', 'Turnen', '#E89614'], [0, '18:00', '19:00', 'Chor', '#4F8FE6'], [0, '20:00', '', 'Spieleabend', '']]];
        const WD = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'], t0 = new Date();
        const days = Array.from({ length: 14 }, (x, i) => { const d = new Date(t0.getFullYear(), t0.getMonth(), t0.getDate() + i), iso = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
          return { date: iso, weekday: WD[d.getDay()], label: i === 0 ? 'Heute' : i === 1 ? 'Morgen' : WD[d.getDay()], today: i === 0, weekend: d.getDay() % 6 === 0, holiday: i === 5 ? 'Neujahr' : '', birthdays: i === 1 ? ['Oma (80)'] : [], waste: i === 2 ? ['Papier'] : i === 9 ? ['Gelbe Tonne'] : [],
            events: (EV[i] || []).map((e, n) => ({ id: 'e' + i + n, title: e[3], start: e[1], end: e[2], allday: !e[1], span: e[5] || '', color: e[4], location: '', calendar: 'Familie' })) }; });
        return s2.end(JSON.stringify({ today: days[0].date, updated: Math.round(Date.now() / 1000) - 120, days }));
      }
      if (q.url === '/briefing') return s2.end(JSON.stringify({ text: 'Guten Abend! Heute ist der erste Weihnachtstag.\nWetter: bedeckt, 4 °C, nachts leichter Frost.\nMüll: Morgen früh kommt die gelbe Tonne.\nGeburtstage: Oma wird am Sonntag 80.\nEssen: Heute Abend Raclette.\nEinkaufsliste: Milch, Brötchen, Butter.' }));
      s2.end('{"heard":"Licht im Bad an","text":"Erledigt: Spiegelleuchte an.","done":["Spiegelleuchte an"]}'); }); });
    await new Promise(r => ki.listen(18097, '127.0.0.1', r)); kids.push({ kill: () => ki.close() });
    await api('PUT', '/api/admin/voice', { url: 'http://127.0.0.1:18097/voice', key: 'renderschluessel-1234567890' }); }
  /* Externe Seite, die Einbettung verbietet (wie Google) */
  const xfo = http.createServer((q, s2) => { s2.writeHead(200, { 'X-Frame-Options': 'SAMEORIGIN' }); s2.end('x'); });
  await new Promise(r => xfo.listen(APP_PORT + 1, '127.0.0.1', r)); kids.push({ kill: () => xfo.close() });
  const me2 = await api('GET', '/api/me');
  await api('PUT', '/api/admin/config', { apps: me2.apps.map(a => Object.assign({}, a, { upstream: a.upstream || '' })).concat([{ id: 'suche', name: 'Websuche', url: 'http://127.0.0.1:' + (APP_PORT + 1), embed: true, icon: 'globe', color: '#4285f4', role: 'Suche', api: { type: 'status' } }]) });
  for (let i = 0; i < 3; i++) await api('GET', '/api/statuslight?fresh=1');
  /* Benutzer: Mitglied mit Rechten, Tablet-Konto */
  await api('POST', '/api/admin/users', { name: 'Anna', username: 'anna', password: 'annapasswort1', role: 'Mitglied' });
  await api('POST', '/api/admin/users', { name: 'Tablet Flur', username: 'tablet-flur', password: 'tabletpasswort1', role: 'Tablet' });
  await api('PUT', '/api/admin/config', { users: [{ id: 'anna', apps: ['jellyfin', 'paperless', 'hausai'], knx: 'control', knxRooms: ['wohn', 'kueche'] }, { id: 'tablet-flur', apps: [], knx: 'control', knxRooms: ['wohn', 'kueche', 'bad', 'flur'], tabletMode: 'knx' }] });

  /* Browser */
  const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'hh-chrome-'));
  /* Freier Debug-Port je Lauf (ein noch beendender Chrome des vorigen Laufs kann einen festen Port blockieren) */
  const CDP = await new Promise(r => { const t = net.createServer(); t.listen(0, '127.0.0.1', () => { const p = t.address().port; t.close(() => r(p)); }); });
  const br = spawn(browser, ['--headless=new', '--remote-debugging-port=' + CDP, '--user-data-dir=' + prof, '--no-first-run', '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' }); kids.push(br);
  let target;
  for (let i = 0; i < 120 && !target; i++) { await sleep(250);   /* bis 30 s: unter Last startet Chrome langsam */ try { target = (await (await fetch('http://127.0.0.1:' + CDP + '/json/list')).json()).find(t => t.type === 'page'); } catch (e) { /* startet noch */ } }
  if (!target) throw new Error('Chrome hat sich nicht innerhalb von 30 s gemeldet (' + browser + ', Port ' + CDP + ')');
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise(r => ws.addEventListener('open', r));
  let id = 0; const wait = new Map();
  const jsErrors = [];
  ws.addEventListener('message', ev => { const m = JSON.parse(ev.data); if (m.id && wait.has(m.id)) { wait.get(m.id)(m); wait.delete(m.id); }
    if (m.method === 'Runtime.exceptionThrown') jsErrors.push(m.params.exceptionDetails.exception ? m.params.exceptionDetails.exception.description : m.params.exceptionDetails.text); });
  const cdp = (method, params) => new Promise(r => { const i = ++id; wait.set(i, r); ws.send(JSON.stringify({ id: i, method, params: params || {} })); });
  const evalJs = async expr => (await cdp('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })).result;
  const base = 'http://127.0.0.1:' + PORT + '/';

  /* Warten auf Ruhe statt fester Zeiten (sonst sporadische Fehler, wenn der Rechner ausgelastet ist):
     Die Seite zählt fetch-Aufrufe; __quiet() löst aus, wenn mindestens einer lief und seit 300 ms keiner läuft (höchstens 10 s).
     Fehlt in einem Prüfschritt ein Element (Seite unter Last noch nicht fertig), wird die Seite neu geladen und der Schritt
     bis zu zweimal wiederholt; das steht als „Wiederholt“ in der Ausgabe.
     In den Prüfschritten wird jedes „setTimeout-Warten“ automatisch zu „warten, dann auf Ruhe warten“ (__settle). */
  const QUIET_JS = "(()=>{if(window.__quiet)return;let n=0,total=0,last=Date.now();const f=window.fetch;window.fetch=function(){n++;total++;return f.apply(this,arguments).finally(()=>{n--;last=Date.now()})};" +
    "window.__quiet=(max)=>new Promise(res=>{const t0=Date.now();max=max||10000;(function chk(){if((total>0&&n===0&&Date.now()-last>=300&&document.readyState==='complete')||Date.now()-t0>max)requestAnimationFrame(()=>requestAnimationFrame(()=>res(n)));else setTimeout(chk,40)})()});" +
    "window.__settle=ms=>new Promise(r=>setTimeout(r,ms)).then(()=>window.__quiet())})()";
  const settleSteps = js => js.replace(/new Promise\(r=>setTimeout\(r,(\w+)\)\)/g, 'window.__settle($1)');
  async function quiet(max) { await evalJs('window.__quiet?window.__quiet(' + (max || 10000) + '):0'); }
  async function shot(name, { url, w, h, mobile, theme, before }) {
    await cdp('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: mobile ? 2 : 1, mobile: !!mobile });
    await cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }, { name: 'prefers-reduced-motion', value: 'reduce' }] });
    await cdp('Page.navigate', { url: 'about:blank' }); await sleep(100);
    await cdp('Page.navigate', { url: url || base }); await sleep(600); await quiet(); await sleep(150);
    if (before) {
      for (let attempt = 1; ; attempt++) {
        const x = (await cdp('Runtime.evaluate', { expression: settleSteps(before), awaitPromise: true, returnByValue: true })).result;
        const err = x.exceptionDetails ? (x.exceptionDetails.exception ? x.exceptionDetails.exception.description : x.exceptionDetails.text) : '';
        if (err && attempt < 3 && /of null|is null|not found|fehlt/i.test(err)) {
          console.log('Wiederholt (' + name + ', Versuch ' + (attempt + 1) + '): ' + err.split(String.fromCharCode(10))[0]);
          await cdp('Page.navigate', { url: url || base }); await sleep(1500 * attempt); await quiet(); await sleep(300);
          continue;
        }
        if (err) console.log('Fehler im Testschritt (' + name + '): ' + err);
        break;
      }
      await sleep(300); await quiet();
    }
    const r = await cdp('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    fs.writeFileSync(path.join(OUT, name + '.png'), Buffer.from(r.result.data, 'base64'));
    console.log('Bild: ' + path.join(OUT, name + '.png'));
  }
  await cdp('Page.enable'); await cdp('Runtime.enable');
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: QUIET_JS });
  const PC = { w: 1440, h: 960 }, HANDY = { w: 390, h: 844, mobile: true };
  await shot('anmeldung-pc-dunkel', Object.assign({ theme: 'dark' }, PC));
  await evalJs(`fetch('/api/login',{method:'POST',headers:{'Content-Type':'application/json','X-Requested-With':'HomeHub'},body:JSON.stringify({username:'max',password:'${PW}'})}).then(r=>r.status)`);
  await shot('uebersicht-pc-dunkel', Object.assign({ theme: 'dark' }, PC));
  await shot('uebersicht-pc-hell', Object.assign({ theme: 'light' }, PC));
  await shot('warum-pc-dunkel', Object.assign({ theme: 'dark', before: "document.querySelector('[data-act=why]').click()" }, PC));
  await shot('quittieren-pc-hell', Object.assign({ theme: 'light', before: "document.querySelector('[data-act=ack]').click()" }, PC));
  await shot('app-pc-dunkel', Object.assign({ theme: 'dark', url: base + '#/app/paperless' }, PC));
  await shot('app-gestoert-pc-dunkel', Object.assign({ theme: 'dark', url: base + '#/app/retrohub' }, PC));
  await shot('uebersicht-handy-dunkel', Object.assign({ theme: 'dark' }, HANDY));
  await shot('mehr-handy-hell', Object.assign({ theme: 'light', url: base + '#/mehr' }, HANDY));
  /* Raum-Blatt Handy/PC (Mockup raum-blatt.html): Klick auf einen Raum öffnet die Leiste rechts, × / Zurück schließen */
  await shot('haus-pc-dunkel', Object.assign({ theme: 'dark', url: base + '#/haus', before: "(async()=>{const w=ms=>new Promise(r=>setTimeout(r,ms));if(document.querySelector('.room.is-open'))throw new Error('Alle Räume: ein Raum ist aufgeklappt');" +
    "document.querySelector('.room-main[data-id=kueche]').click();await w(300);const sh=document.querySelector('#t-sheet.rs .t-sheet');if(!sh)throw new Error('Klick auf Raum öffnet kein Raum-Blatt');" +
    "const rc=sh.getBoundingClientRect();if(rc.left<innerWidth-480||rc.right>innerWidth+1)throw new Error('PC: Blatt nicht als Leiste rechts: '+rc.left+'/'+rc.right);" +
    "sh.querySelector('.t-close').click();await w(300);if(document.querySelector('#t-sheet'))throw new Error('× schließt das Blatt nicht');" +
    "document.querySelector('.room-main[data-id=kueche]').click();await w(300);history.back();await w(400);if(document.querySelector('#t-sheet'))throw new Error('Zurück schließt das Blatt nicht');if(location.hash!=='#/haus')throw new Error('Zurück hat die Seite verlassen: '+location.hash);" +
    "document.querySelector('.room-main[data-id=wohn]').click();await w(600);if(!/Zuletzt|Noch keine/.test(document.querySelector('#t-sheet .rs-foot').textContent))throw new Error('Fußzeile ohne Protokoll-Stand')})()" }, PC));
  await shot('haus-handy-raum-dunkel', Object.assign({ theme: 'dark', url: base + '#/haus', before: "(async()=>{const w=ms=>new Promise(r=>setTimeout(r,ms));document.querySelector('.room-main[data-id=wohn]').click();await w(400);" +
    "const sh=document.querySelector('#t-sheet.rs .t-sheet');if(!sh)throw new Error('Handy: kein Raum-Blatt');const rc=sh.getBoundingClientRect();if(rc.left!==0||rc.top<30||rc.bottom<innerHeight-1)throw new Error('Handy: Blatt nicht von unten: '+JSON.stringify(rc));" +
    "if(document.documentElement.scrollWidth>innerWidth||sh.scrollWidth>sh.clientWidth+1)throw new Error('Handy: Blatt ragt seitlich heraus');" +
    "const row=sh.querySelector('[data-tdev=decke]');const was=row.classList.contains('is-on');const r=row.getBoundingClientRect(),o={bubbles:true,clientX:r.left+20,clientY:r.top+20,pointerId:5};row.dispatchEvent(new PointerEvent('pointerdown',o));row.dispatchEvent(new PointerEvent('pointerup',o));await w(900);" +
    "const st=await (await fetch('/api/knx/state')).json();if(st.devices.find(x=>x.id==='decke').on===was)throw new Error('Handy: Tippen schaltet nicht')})()" }, HANDY));
  await shot('uebersicht-raumchip-pc-dunkel', Object.assign({ theme: 'dark', before: "(async()=>{const w=ms=>new Promise(r=>setTimeout(r,ms));const c=document.querySelector('[data-k=room-sheet][data-id=bad]');if(!c)throw new Error('Raum-Chip fehlt im Haus-Widget');c.click();await w(1800);" +
    "if(location.hash!=='#/haus')throw new Error('Raum-Chip führt nicht zur Haus-Seite');if(!document.querySelector('#t-sheet.rs #t-sheet-t')||!/Bad/.test(document.querySelector('#t-sheet-t').textContent))throw new Error('Raum-Chip öffnet nicht das Blatt des Raums')})()" }, PC));
  await shot('haus-pc-hell', Object.assign({ theme: 'light', url: base + '#/haus', before: "document.querySelector('[data-k=type-filter][data-id=thermo]').click()" }, PC));
  await shot('haus-handy-dunkel', Object.assign({ theme: 'dark', url: base + '#/haus' }, HANDY));
  await shot('tablet-dunkel', Object.assign({ theme: 'dark', url: base + '#/tablet', w: 1280, h: 800 }));
  await shot('tablet-mikrofon-dunkel', Object.assign({ theme: 'dark', url: base + '#/tablet', w: 1280, h: 800, before: "(async()=>{const w=ms=>new Promise(r=>setTimeout(r,ms));await w(600);const m=document.querySelector('.t-mic');if(!m)throw new Error('Mikrofon-Knopf fehlt');" +
    "const o={bubbles:true,pointerId:3};m.dispatchEvent(new PointerEvent('pointerdown',o));await w(700);document.dispatchEvent(new PointerEvent('pointerup',o));await w(500);const v=document.getElementById('t-voice');if(!v||v.hidden)throw new Error('Keine Rückmeldung nach Drücken');" +
    "const r=await fetch('/api/voice',{method:'POST',headers:{'X-Requested-With':'HomeHub','Content-Type':'audio/webm'},body:new Uint8Array(1200)});const j=await r.json();if(j.text!=='Erledigt: Spiegelleuchte an.')throw new Error('Weiterleitung an Haus-KI: '+JSON.stringify(j))})()" }));
  await shot('tablet-hell', Object.assign({ theme: 'light', url: base + '#/tablet', w: 1280, h: 800 }));
  /* Raum-Blatt: Tippen auf die Raumkarte öffnet alle Geräte, Tippen auf eine Licht-Zeile schaltet, Schließen entfernt das Blatt */
  await shot('tablet-raum-dunkel', Object.assign({ theme: 'dark', url: base + '#/tablet', w: 1280, h: 800, before: "(async()=>{const w=ms=>new Promise(r=>setTimeout(r,ms));await w(600);" +
    "const card=document.querySelector('.t-room[data-k=t-sheet][data-id=wohn]');if(!card)throw new Error('Raumkarte fehlt');card.click();await w(300);" +
    "const sh=document.querySelector('#t-sheet .t-sheet');if(!sh)throw new Error('Raum-Blatt nicht geöffnet');" +
    "const row=sh.querySelector('[data-tdev=decke]');if(!row)throw new Error('Deckenlicht fehlt im Blatt');const was=row.classList.contains('is-on');" +
    "const r=row.getBoundingClientRect(),o={bubbles:true,clientX:r.left+20,clientY:r.top+20,pointerId:1};row.dispatchEvent(new PointerEvent('pointerdown',o));row.dispatchEvent(new PointerEvent('pointerup',o));await w(900);" +
    "const st=await (await fetch('/api/knx/state')).json(),d=st.devices.find(x=>x.id==='decke');if(!d||d.on===was)throw new Error('Tippen auf die Licht-Zeile hat nicht geschaltet');" +
    "const r2=document.querySelector('#t-sheet [data-tdev=lese]').getBoundingClientRect(),m=(x)=>({bubbles:true,clientX:x,clientY:r2.top+20,pointerId:2});const lese=document.querySelector('#t-sheet [data-tdev=lese]');" +
    "lese.dispatchEvent(new PointerEvent('pointerdown',m(r2.left+10)));document.dispatchEvent(new PointerEvent('pointermove',m(r2.left+r2.width*0.3)));document.dispatchEvent(new PointerEvent('pointermove',m(r2.left+r2.width*0.4)));lese.dispatchEvent(new PointerEvent('pointerup',m(r2.left+r2.width*0.4)));await w(900);" +
    "const st2=await (await fetch('/api/knx/state')).json(),l=st2.devices.find(x=>x.id==='lese');if(!l||!l.on||Math.abs(l.level-40)>5)throw new Error('Ziehen hat nicht auf ca. 40 % gedimmt: '+JSON.stringify(l));" +
    "if(document.querySelector('#t-sheet .t-sheet').getBoundingClientRect().right>innerWidth)throw new Error('Blatt ragt über den Rand')})()" }));
  await shot('tablet-raum-zu', Object.assign({ theme: 'light', url: base + '#/tablet', w: 1280, h: 800, before: "(async()=>{const w=ms=>new Promise(r=>setTimeout(r,ms));await w(600);document.querySelector('.t-room[data-id=wohn]').click();await w(300);" +
    "document.querySelector('#t-sheet .t-close').click();await w(200);if(document.querySelector('#t-sheet .t-sheet'))throw new Error('Blatt nach Schließen noch offen');" +
    "document.querySelector('.t-room[data-id=wohn]').click();await w(200);document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));await w(200);if(document.querySelector('#t-sheet .t-sheet'))throw new Error('Esc schließt das Blatt nicht')})()" }));
  /* Meldungen aus Haus-KI (2.13.0, Mockup design-18-tablet-meldungen.html): Meldung groß mit OK, Timer-Chips, Liste, Heute */
  KI.alert = { id: 41, text: 'Timer „Nudeln“ ist abgelaufen.', kind: 'timer', created: Math.round(Date.now() / 1000) };
  KI.timers = [{ label: 'Pizza', seconds_left: 540, kind: 'timer' }, { label: 'Müll rausstellen', seconds_left: 3900, kind: 'reminder' }];
  await shot('tablet-meldung-dunkel', Object.assign({ theme: 'dark', url: base + '#/tablet', w: 1280, h: 800, before: "(async()=>{const w=ms=>new Promise(r=>setTimeout(r,ms));for(let i=0;i<30&&!document.querySelector('#t-alert .t-al');i++)await w(200);" +
    "const a=document.querySelector('#t-alert .t-al');if(!a)throw new Error('Keine Meldung angezeigt');if(!/Nudeln/.test(a.textContent))throw new Error('Falscher Meldungstext: '+a.textContent);" +
    "if(document.querySelectorAll('.t-tm').length!==2)throw new Error('Timer-Chips fehlen');if(!document.querySelector('[data-k=t-today]'))throw new Error('Knopf Heute fehlt');const tf=document.getElementById('tablet');if(tf.scrollWidth>innerWidth||document.querySelector('.t-top').scrollWidth>innerWidth)throw new Error('Tablet ragt seitlich heraus: '+tf.scrollWidth)})()" }));
  await shot('tablet-timer-hell', Object.assign({ theme: 'light', url: base + '#/tablet', w: 1280, h: 800, before: "(async()=>{const w=ms=>new Promise(r=>setTimeout(r,ms));for(let i=0;i<30&&!document.querySelector('#t-alert .t-al-ok');i++)await w(200);" +
    "const ok=document.querySelector('#t-alert .t-al-ok');if(!ok)throw new Error('Gepufferte Meldung kommt nach Neuladen nicht wieder');ok.click();await w(400);if(document.querySelector('#t-alert'))throw new Error('OK schließt die Meldung nicht');" +
    "const j=await (await fetch('/api/voice/alerts',{headers:{'X-Requested-With':'HomeHub'}})).json();if(j.alerts.length)throw new Error('Meldung nach OK nicht bestätigt');" +
    "document.querySelector('.t-tm').click();await w(300);const p=document.querySelector('#t-tmpop .t-tm-pop');if(!p||p.querySelectorAll('.t-tm-row').length!==2)throw new Error('Liste der laufenden Timer fehlt')})()" }));
  await shot('tablet-heute-dunkel', Object.assign({ theme: 'dark', url: base + '#/tablet', w: 1280, h: 800, before: "(async()=>{const w=ms=>new Promise(r=>setTimeout(r,ms));await w(600);document.querySelector('[data-k=t-today]').click();" +
    "for(let i=0;i<30&&!document.querySelector('#t-brief [data-k=t-br-say]');i++)await w(200);const b=document.querySelector('#t-brief .t-br-txt');if(!b||!/gelbe Tonne/.test(b.textContent))throw new Error('Überblick fehlt');" +
    "if(!b.querySelector('b'))throw new Error('Überschriften nicht fett')})()" }));
  KI.timers = [];
  /* Diashow und Kalender (2.16.0, Mockup diashow.html): Seiten per Leiste anspringen, Einstellungen am Tablet */
  await api('PUT', '/api/me/slides', { on: true, resume: 60, pages: [{ k: 'haus', sec: 15 }, { k: 'heizung', sec: 15 }, { k: 'licht', sec: 15 }, { k: 'kalender', sec: 20 }, { k: 'rollo', sec: 10 }, { k: 'raum', id: 'wohn', sec: 15 }, { k: 'heute', sec: 20 }, { k: 'uhr', sec: 10 }] });
  const dsGo = (name, chk) => "(async()=>{const w=ms=>new Promise(r=>setTimeout(r,ms));for(let i=0;i<20&&!document.querySelector('.ds-dot');i++)await w(200);" +
    "const d=[...document.querySelectorAll('.ds-dot')].find(x=>x.textContent==='" + name + "');if(!d)throw new Error('Seite " + name + " fehlt in der Leiste');d.click();await w(900);" + chk +
    "const tf=document.getElementById('tablet');if(tf.scrollWidth>innerWidth)throw new Error('Tablet ragt seitlich heraus')})()";
  await shot('tablet-ds-heizungen-dunkel', { theme: 'dark', url: base + '#/tablet', w: 1280, h: 800, before: dsGo('Heizungen', "if(document.querySelectorAll('.ds-th').length<5)throw new Error('Heizungen fehlen');if(!document.querySelector('.ds-bar.is-paused'))throw new Error('Leiste nicht angehalten');") });
  await shot('tablet-ds-kalender-dunkel', { theme: 'dark', url: base + '#/tablet', w: 1280, h: 800, before: dsGo('Kalender', "for(let i=0;i<20&&!document.querySelector('.cal-day');i++)await w(200);if(document.querySelectorAll('.cal-day').length!==14)throw new Error('Nicht 14 Tage: '+document.querySelectorAll('.cal-day').length);" +
    "if(!document.querySelector('.cal-day.is-today .cal-ev'))throw new Error('Termin heute fehlt');if(!document.querySelector('.cal-more'))throw new Error('+ weitere fehlt');if(!document.querySelector('.cal-bd'))throw new Error('Geburtstag fehlt');") });
  await shot('tablet-ds-kalender-hell', { theme: 'light', url: base + '#/tablet', w: 1280, h: 800, before: dsGo('Kalender', "for(let i=0;i<20&&!document.querySelector('.cal-day');i++)await w(200);") });
  await shot('tablet-ds-lampen-hell', { theme: 'light', url: base + '#/tablet', w: 1280, h: 800, before: dsGo('Lampen', "if(!document.querySelector('#t-main .t-dev.is-on'))throw new Error('Keine Lampe an');") });
  await shot('tablet-ds-rolllaeden-dunkel', { theme: 'dark', url: base + '#/tablet', w: 1280, h: 800, before: dsGo('Rollläden', "if(!document.querySelector('.ds-blinds .t-blind'))throw new Error('Rollläden fehlen');") });
  await shot('tablet-ds-raum-dunkel', { theme: 'dark', url: base + '#/tablet', w: 1280, h: 800, before: dsGo('Wohnzimmer', "if(!document.querySelector('.ds-room-page .t-col'))throw new Error('Raumseite fehlt');") });
  await shot('tablet-ds-heute-dunkel', { theme: 'dark', url: base + '#/tablet', w: 1280, h: 800, before: dsGo('Heute', "for(let i=0;i<20&&!/gelbe Tonne/.test(document.querySelector('.ds-today').textContent);i++)await w(200);if(!/gelbe Tonne/.test(document.querySelector('.ds-today').textContent))throw new Error('Überblick fehlt');") });
  await shot('tablet-ds-uhr-dunkel', { theme: 'dark', url: base + '#/tablet', w: 1280, h: 800, before: dsGo('Uhr und Status', "if(!document.querySelector('.ds-clock-t'))throw new Error('Uhr fehlt');") });
  await shot('tablet-ds-einstellungen-dunkel', { theme: 'dark', url: base + '#/tablet', w: 1280, h: 800, before: "(async()=>{const w=ms=>new Promise(r=>setTimeout(r,ms));for(let i=0;i<20&&!document.querySelector('[data-k=ds-set]');i++)await w(200);document.querySelector('[data-k=ds-set]').click();await w(300);" +
    "const rows=document.querySelectorAll('.ds-set-row');if(rows.length!==8)throw new Error('Nicht 8 Seiten: '+rows.length);document.querySelector('[data-k=\"ds-sec+\"][data-id=\"1\"]').click();await w(200);" +
    "if(document.querySelectorAll('.ds-set-row')[1].querySelector('.stepper-value b').textContent!=='20')throw new Error('Sekunden nicht erhöht');document.querySelector('[data-k=ds-down][data-id=\"0\"]').click();await w(200);" +
    "if(!/Heizungen/.test(document.querySelectorAll('.ds-set-row')[0].textContent))throw new Error('Reihenfolge nicht geändert');await w(100)})()" });
  await shot('tablet-ds-gespeichert', { theme: 'dark', url: base + '#/tablet', w: 1280, h: 800, before: "(async()=>{const w=ms=>new Promise(r=>setTimeout(r,ms));for(let i=0;i<20&&!document.querySelector('[data-k=ds-set]');i++)await w(200);document.querySelector('[data-k=ds-set]').click();await w(300);" +
    "document.querySelector('[data-k=\"ds-sec+\"][data-id=\"1\"]').click();await w(200);document.querySelector('.ds-set-sheet [data-k=ds-set-close]').click();await w(600);" +
    "const j=await (await fetch('/api/me',{headers:{'X-Requested-With':'HomeHub'}})).json();if(j.user.slides.pages[1].sec!==20)throw new Error('Diashow nicht gespeichert: '+JSON.stringify(j.user.slides.pages[1]))})()" });
  await api('PUT', '/api/me/slides', { on: false, pages: [] });
  /* Automatik und eigene Szenen (2.17.0, Mockup automatik.html) */
  {
    const pad = n => String(n).padStart(2, '0'), soon = new Date(Date.now() + 2 * 3600e3), at = soon.getDate() !== new Date().getDate() ? '23:59' : pad(soon.getHours()) + ':' + pad(soon.getMinutes());   /* nicht über Mitternacht */
    await api('PUT', '/api/admin/auto', { loc: { lat: '52,52', lon: '13,40' }, holidays: 'NI' });
    const R = [];
    R.push((await api('PUT', '/api/admin/auto/rules/neu', { name: 'Rollläden Wohnen abends', when: { k: 'sunset', off: 20 }, acts: [{ grp: 'blind', room: 'wohn', cmd: 'down' }] })).rule.id);
    R.push((await api('PUT', '/api/admin/auto/rules/neu', { name: 'Kinderzimmer morgens', when: { k: 'sunrise', off: 0, min: '07:00' }, days: [1, 2, 3, 4, 5], cond: { hol: true }, acts: [{ grp: 'blind', room: '', cmd: 'up' }] })).rule.id);
    R.push((await api('PUT', '/api/admin/auto/rules/neu', { name: 'Gute Nacht', when: { k: 'time', at }, scene: 'aus', cond: { who: 'home' } })).rule.id);
    R.push((await api('PUT', '/api/admin/auto/rules/neu', { name: 'Lichterkette', on: false, when: { k: 'time', at: '16:30' }, until: '2027-01-06', acts: [{ grp: 'switch', room: '', on: true }] })).rule.id);
    const chk = "if(document.querySelectorAll('.au-rule').length!==4)throw new Error('Nicht 4 Regeln: '+document.querySelectorAll('.au-rule').length);if(document.querySelectorAll('.au-line li').length<3)throw new Error('Tagesablauf fehlt');" +
      "if(document.querySelectorAll('.au-scene').length!==4)throw new Error('Nicht 4 Szenen');if(!document.querySelector('.au-line li.next'))throw new Error('Nächste Schaltung fehlt');const m=document.querySelector('.main')||document.body;if(document.documentElement.scrollWidth>innerWidth)throw new Error('Seite ragt seitlich heraus');";
    const wait = "const w=ms=>new Promise(r=>setTimeout(r,ms));for(let i=0;i<25&&!document.querySelector('.au-rule');i++)await w(200);";
    await shot('automatik-pc-dunkel', { theme: 'dark', url: base + '#/automatik', w: 1400, h: 1000, before: '(async()=>{' + wait + chk + '})()' });
    await shot('automatik-pc-hell', { theme: 'light', url: base + '#/automatik', w: 1400, h: 1000, before: '(async()=>{' + wait + chk + '})()' });
    await shot('automatik-handy-dunkel', { theme: 'dark', url: base + '#/automatik', w: 390, h: 844, mobile: true, before: '(async()=>{' + wait + chk + '})()' });
    await shot('automatik-regel-dunkel', { theme: 'dark', url: base + '#/automatik', w: 1400, h: 1000, before: '(async()=>{' + wait + "document.querySelector('[data-au=rule-edit]').click();await w(300);if(document.querySelectorAll('#au-dlg .au-step').length!==3)throw new Error('Regel-Fenster unvollständig');" +
      "if(document.querySelector('#au-off').value!=='20')throw new Error('Versatz fehlt');const was=document.querySelector('[data-au=r-day][data-v=\"6\"]').getAttribute('aria-pressed');document.querySelector('[data-au=r-day][data-v=\"6\"]').click();await w(200);if(document.querySelector('[data-au=r-day][data-v=\"6\"]').getAttribute('aria-pressed')===was)throw new Error('Wochentag nicht umgeschaltet')})()" });
    await shot('automatik-szene-dunkel', { theme: 'dark', url: base + '#/automatik', w: 1400, h: 1000, before: '(async()=>{' + wait + "document.querySelectorAll('[data-au=scene-edit]')[1].click();await w(300);if(document.querySelectorAll('#au-dlg .au-act').length<3)throw new Error('Szene Film ohne Geräte');" +
      "if(!document.querySelector('#au-dlg .au-icons [aria-pressed=true]'))throw new Error('Symbol fehlt')})()" });
    await shot('automatik-szene-neu', { theme: 'dark', url: base + '#/automatik', w: 1400, h: 1000, before: '(async()=>{' + wait + "document.querySelector('[data-au=scene-new]').click();await w(300);const n=document.querySelector('#au-name');n.value='Essen';n.dispatchEvent(new Event('input',{bubbles:true}));" +
      "const sel=document.querySelector('[data-au=act-add-dev]');sel.value=sel.querySelector('optgroup option').value;sel.dispatchEvent(new Event('change',{bubbles:true}));await w(200);document.querySelector('[data-au=act-add-grp]').click();await w(200);" +
      "if(document.querySelectorAll('#au-dlg .au-act').length!==2)throw new Error('Geräte nicht hinzugefügt');document.querySelector('[data-au=s-save]').click();await w(900);" +
      "const j=await (await fetch('/api/auto',{headers:{'X-Requested-With':'HomeHub'}})).json();if(j.scenes.length!==5||j.scenes[4].name!=='Essen')throw new Error('Szene nicht gespeichert: '+j.scenes.length);if(document.querySelectorAll('.au-scene').length!==5)throw new Error('Liste nicht neu')})()" });
    await shot('automatik-heizplan-dunkel', { theme: 'dark', url: base + '#/automatik', w: 1400, h: 1000, before: '(async()=>{' + wait + "if(!document.querySelector('[data-au=heat-edit]'))throw new Error('Heizplan-Karte fehlt');if(!document.querySelector('#au-vac'))throw new Error('Urlaub fehlt');" +
      "document.querySelector('[data-au=heat-edit]').click();await w(300);if(document.querySelectorAll('#au-dlg .au-wrow').length!==7)throw new Error('Nicht 7 Tage');" +
      "const sel=document.querySelector('#au-hsel');sel.value=sel.options[1].value;sel.dispatchEvent(new Event('change',{bubbles:true}));await w(200);document.querySelector('[data-au=h-mode][data-v=own]').click();await w(200);" +
      "document.querySelectorAll('[data-au=h-add]')[5].click();await w(200);if(document.querySelectorAll('#au-dlg .au-wrow')[5].querySelectorAll('.au-block').length!==2)throw new Error('Zeit nicht hinzugefügt');document.querySelector('#au-dlg-b').scrollTop=0})()" });
    await shot('raum-verlauf-handy-dunkel', Object.assign({ theme: 'dark', url: base + '#/haus', before: "(async()=>{const w=ms=>new Promise(r=>setTimeout(r,ms));document.querySelector('.room-main[data-id=wohn]').click();await w(400);" +
      "const t=document.querySelector('[data-k=rs-tab][data-id=hist]');if(!t)throw new Error('Reiter Verlauf fehlt');t.click();for(let i=0;i<25&&!document.querySelector('#rs-hist .au-facts');i++)await w(200);" +
      "if(!document.querySelector('#rs-hist .au-c-ist'))throw new Error('Temperaturlinie fehlt: '+document.querySelector('#rs-hist').textContent.slice(0,120));if(!document.querySelector('#rs-hist .au-lanes'))throw new Error('Bänder fehlen');" +
      "document.querySelector('[data-k=hist-days][data-id=\"7\"]').click();for(let i=0;i<25&&!(document.querySelector('[data-k=hist-days][data-id=\"7\"][aria-pressed=true]')&&document.querySelector('#rs-hist .au-facts'));i++)await w(200);" +
      "document.querySelector('[data-k=hist-days][data-id=\"1\"]').click();for(let i=0;i<25&&!document.querySelector('#rs-hist .au-lanes');i++)await w(200);if(document.documentElement.scrollWidth>innerWidth)throw new Error('ragt seitlich heraus')})()" }, HANDY));
    /* Wetter, Verbrauch, Fotos (2.20.0) */
    await shot('einstellungen-fotos-dunkel', { theme: 'dark', url: base + '#/einstellungen/fotos', w: 1400, h: 1000, before: "(async()=>{const w=ms=>new Promise(r=>setTimeout(r,ms));for(let i=0;i<25&&!document.querySelector('[data-s=ph-up]');i++)await w(200);" +
      "const mk=async(c1,c2)=>{const c=document.createElement('canvas');c.width=2400;c.height=1600;const g=c.getContext('2d');const gr=g.createLinearGradient(0,0,2400,1600);gr.addColorStop(0,c1);gr.addColorStop(1,c2);g.fillStyle=gr;g.fillRect(0,0,2400,1600);return new Promise(r=>c.toBlob(b=>r(new File([b],'foto.png',{type:'image/png'})),'image/png'));};" +
      "const dt=new DataTransfer();dt.items.add(await mk('#f3c98b','#1d2a3d'));dt.items.add(await mk('#4F8FE6','#22AA60'));const inp=document.querySelector('[data-s=ph-up]');inp.files=dt.files;inp.dispatchEvent(new Event('change',{bubbles:true}));" +
      "for(let i=0;i<40&&document.querySelectorAll('.ph-item').length<2;i++)await w(250);if(document.querySelectorAll('.ph-item').length!==2)throw new Error('Fotos nicht hochgeladen');" +
      "const j=await (await fetch('/api/photos',{headers:{'X-Requested-With':'HomeHub'}})).json();if(j.list[0].w!==1920||j.list[0].h!==1280)throw new Error('Nicht auf 1920 px verkleinert: '+j.list[0].w+'x'+j.list[0].h);" +
      "await w(400)})()" });
    await api('PUT', '/api/me/slides', { on: true, resume: 60, pages: [{ k: 'haus', sec: 15 }, { k: 'wetter', sec: 20 }, { k: 'verbrauch', sec: 20 }, { k: 'fotos', sec: 20 }] });
    const dsGo2 = (name, chk) => "(async()=>{const w=ms=>new Promise(r=>setTimeout(r,ms));for(let i=0;i<20&&!document.querySelector('.ds-dot');i++)await w(200);" +
      "const d=[...document.querySelectorAll('.ds-dot')].find(x=>x.textContent==='" + name + "');if(!d)throw new Error('Seite " + name + " fehlt in der Leiste');d.click();await w(900);" + chk + "})()";
    await shot('tablet-ds-wetter-dunkel', { theme: 'dark', url: base + '#/tablet', w: 1280, h: 800, before: dsGo2('Wetter', "for(let i=0;i<20&&!document.querySelector('.ds-wx-day');i++)await w(200);if(document.querySelectorAll('.ds-wx-day').length!==7)throw new Error('Nicht 7 Tage');if(!/aus SW/.test(document.querySelector('.ds-wx-now').textContent))throw new Error('Wind fehlt');") });
    await shot('tablet-ds-verbrauch-hell', { theme: 'light', url: base + '#/tablet', w: 1280, h: 800, before: dsGo2('Verbrauch', "for(let i=0;i<20&&!document.querySelector('.ds-en-card');i++)await w(200);if(document.querySelectorAll('.ds-en-card').length!==3)throw new Error('Nicht 3 Zähler');if(!/nicht abgelesen/.test(document.querySelectorAll('.ds-en-card')[2].textContent))throw new Error('Hinweis Ablesung fehlt');") });
    await shot('tablet-ds-fotos', { theme: 'dark', url: base + '#/tablet', w: 1280, h: 800, before: dsGo2('Fotos', "for(let i=0;i<20&&!(document.querySelector('.ds-photo img')&&document.querySelector('.ds-photo img').complete);i++)await w(200);if(!document.querySelector('.ds-photo img').naturalWidth)throw new Error('Foto lädt nicht');") });
    await api('PUT', '/api/me/slides', { on: false, pages: [] });
    { const pl = await api('GET', '/api/photos'); for (const x of pl.list) await api('DELETE', '/api/admin/photos/' + x.id); }
    await api('PUT', '/api/admin/tablet-pin', { pin: '4711' }); await api('PUT', '/api/admin/tablet-pin', { slides: true });
    await shot('tablet-pin-dunkel', { theme: 'dark', url: base + '#/tablet', w: 1280, h: 800, before: "(async()=>{const w=ms=>new Promise(r=>setTimeout(r,ms));for(let i=0;i<25&&!document.querySelector('[data-k=ds-set]');i++)await w(200);document.querySelector('[data-k=ds-set]').click();await w(300);" +
      "if(document.querySelector('#ds-set'))throw new Error('Diashow ohne PIN geöffnet');if(document.querySelectorAll('.au-pad button').length!==12)throw new Error('Ziffernblock fehlt');" +
      "for(const k of ['1','2','3','4'])document.querySelector('[data-pin=\"'+k+'\"]').click();document.querySelector('[data-pin=ok]').click();await w(600);if(!/falsch/.test(document.querySelector('#dlg-exit .form-error').textContent))throw new Error('Falsche PIN nicht gemeldet');" +
      "for(const k of ['4','7','1'])document.querySelector('[data-pin=\"'+k+'\"]').click();await w(100)})()" });
    await api('PUT', '/api/admin/tablet-pin', { pin: null });
    await shot('tablet-automatik-dunkel', { theme: 'dark', url: base + '#/tablet', w: 1280, h: 800, before: "(async()=>{const w=ms=>new Promise(r=>setTimeout(r,ms));for(let i=0;i<25&&!document.querySelector('.t-scene');i++)await w(200);" +
      "if(!document.querySelector('.au-tsum'))throw new Error('Automatik-Hinweis fehlt');if(document.querySelectorAll('.t-scene').length!==4)throw new Error('Nicht 4 Tablet-Szenen');if(!/Gute Nacht/.test(document.querySelector('.au-tsum').textContent))throw new Error('Nächste Regel fehlt')})()" });
    for (const id of R) await api('DELETE', '/api/admin/auto/rules/' + id);
    const sc = (await api('GET', '/api/auto')).scenes; for (const x of sc.slice(4)) await api('DELETE', '/api/admin/auto/scenes/' + x.id);
  }
  /* Protokoll (Mockup protokoll.html): Einträge vorhanden (Schalten aus den Schritten oben), Filter, Handy ohne seitlichen Überstand */
  await shot('protokoll-pc-dunkel', Object.assign({ theme: 'dark', url: base + '#/protokoll', before: "(async()=>{const w=ms=>new Promise(r=>setTimeout(r,ms));await w(500);const n=document.querySelectorAll('.pr-row').length;if(!n)throw new Error('Protokoll leer');" +
    "if(!document.querySelector('[data-pr=kind][data-id=sys]'))throw new Error('Admin sieht den Filter System nicht');document.querySelector('[data-pr=kind][data-id=haus]').click();await w(500);" +
    "if([...document.querySelectorAll('.pr-src')].some(x=>x.textContent==='System'))throw new Error('Filter Haus zeigt System-Einträge')})()" }, PC));
  /* Schaltstatistik (2.6.0) */
  await shot('statistik-pc-hell', Object.assign({ theme: 'light', url: base + '#/protokoll', before: "(async()=>{const w=ms=>new Promise(r=>setTimeout(r,ms));await w(400);document.querySelector('[data-pr=kind][data-id=stats]').click();await w(900);" +
    "const b=document.querySelectorAll('.st-bar');if(!b.length)throw new Error('Statistik ohne Balken: '+document.getElementById('pr-list').textContent.slice(0,200));if(!document.querySelector('.st-tile'))throw new Error('Kacheln fehlen');" +
    "if(document.querySelector('.pr-row'))throw new Error('Liste und Statistik gemischt');document.querySelectorAll('[data-pr=sdays]')[1].click();await w(900);if(!/30 Tagen/.test(document.querySelector('.st-grid').textContent))throw new Error('30 Tage nicht umgeschaltet')})()" }, PC));
  await shot('statistik-handy-dunkel', Object.assign({ theme: 'dark', url: base + '#/protokoll', before: "(async()=>{const w=ms=>new Promise(r=>setTimeout(r,ms));await w(400);document.querySelector('[data-pr=kind][data-id=stats]').click();await w(900);if(document.documentElement.scrollWidth>innerWidth)throw new Error('Statistik ragt seitlich heraus')})()" }, HANDY));
  await shot('protokoll-handy-hell', Object.assign({ theme: 'light', url: base + '#/protokoll', before: "(async()=>{await new Promise(r=>setTimeout(r,500));if(document.documentElement.scrollWidth>innerWidth)throw new Error('Protokoll ragt seitlich heraus')})()" }, HANDY));
  /* Einstellungen › Dienste (Mockup dienste.html): Zugang anlegen, Schlüssel einmal sichtbar, Liste */
  await shot('dienste-pc-dunkel', Object.assign({ theme: 'dark', url: base + '#/einstellungen/dienste', before: "(async()=>{await new Promise(r=>setTimeout(r,900));document.getElementById('svc-name').value='Haus-KI';document.getElementById('svc-ip').value='192.168.1.210';" +
    "document.getElementById('svc-form').requestSubmit();await new Promise(r=>setTimeout(r,900));const e=document.getElementById('dienste');const t=e.querySelector('.token code');if(!t||!/^hhs_/.test(t.textContent))throw new Error('Schlüssel wird nicht angezeigt');" +
    "if(!/nur von 192\.168\.10\.210/.test(e.textContent))throw new Error('Zugang fehlt in der Liste');e.scrollIntoView()})()" }, PC, { h: 1000 }));
  await shot('dienste-handy-hell', Object.assign({ theme: 'light', url: base + '#/einstellungen/dienste', before: "(async()=>{await new Promise(r=>setTimeout(r,900));document.getElementById('dienste').scrollIntoView();if(document.documentElement.scrollWidth>innerWidth)throw new Error('Dienste ragt seitlich heraus');if(document.querySelector('#dienste .token'))throw new Error('Schlüssel nach Neuladen noch sichtbar')})()" }, HANDY));
  /* Einstellungen › Aktualisierung (Mockup aktualisierung.html): abgelehntes Paket, geprüftes Paket, laufende Aktualisierung */
  {
    const TP = require('./test-pkg'), cur = require('../package.json').version, next = cur.replace(/^(\d+)\.(\d+)\.\d+$/, (m, a, b) => a + '.' + (+b + 1) + '.0');
    const up = async (buf, name) => (await fetch('http://127.0.0.1:' + PORT + '/api/admin/update/upload?name=' + name, { method: 'POST', headers: { 'X-Requested-With': 'HomeHub', 'Content-Type': 'application/octet-stream', cookie }, body: buf })).json();
    await up(TP.pkg(next, crypto.generateKeyPairSync('ed25519')), 'homehub-' + next + '-fremd.hhpkg');
    await shot('aktualisierung-abgelehnt-pc-dunkel', Object.assign({ theme: 'dark', url: base + '#/einstellungen/aktualisierung', before: "(async()=>{await new Promise(r=>setTimeout(r,900));const e=document.getElementById('aktualisierung');if(!e)throw new Error('Bereich Aktualisierung fehlt');" +
      "if(!/Signatur ungültig/.test(e.textContent))throw new Error('Abgelehntes Paket: Prüfliste fehlt');if(e.querySelector('[data-s=up-apply]'))throw new Error('Abgelehntes Paket lässt sich einspielen');e.scrollIntoView()})()" }, PC, { h: 1100 }));
    const r = await up(TP.pkg(next, updKp, { changes: ['Szenen selbst anlegen', 'Zeitpläne mit Sonnenstand'] }), 'homehub-' + next + '.hhpkg');
    if (!r.pending || !r.pending.ok) console.log('Fehler im Testschritt (aktualisierung-vorbereiten): gültiges Testpaket abgelehnt: ' + JSON.stringify(r.pending || r.lastCheck));
    await shot('aktualisierung-pc-dunkel', Object.assign({ theme: 'dark', url: base + '#/einstellungen/aktualisierung', before: "(async()=>{await new Promise(r=>setTimeout(r,900));const e=document.getElementById('aktualisierung');" +
      "if(!e.querySelector('[data-s=up-apply]'))throw new Error('Geprüftes Paket: Knopf Jetzt aktualisieren fehlt');if(!/Szenen selbst anlegen/.test(e.textContent))throw new Error('Änderungsliste fehlt');e.scrollIntoView()})()" }, PC, { h: 1100 }));
    await shot('aktualisierung-handy-hell', Object.assign({ theme: 'light', url: base + '#/einstellungen/aktualisierung', before: "(async()=>{await new Promise(r=>setTimeout(r,900));document.getElementById('aktualisierung').scrollIntoView();if(document.documentElement.scrollWidth>innerWidth)throw new Error('Aktualisierung ragt seitlich heraus')})()" }, HANDY));
    /* laufend: Auftrag abschicken (ohne root bleibt er liegen), Fortschritt wie von root geschrieben */
    await api('POST', '/api/admin/update/apply', { action: 'update' });
    const t = Date.now();
    fs.writeFileSync(path.join(dir, 'updates', 'status.json'), JSON.stringify({ state: 'run', action: 'update', by: 'Max', from: cur, to: next, started: t - 9000, ts: t, steps: [
      { title: 'Paket erneut geprüft', sub: 'Signatur und Prüfsummen (als root)', state: 'done', t0: t - 9000, t1: t - 8000 }, { title: 'Neue Dateien vorbereitet', sub: '27 Dateien', state: 'done', t0: t - 8000, t1: t - 7000 },
      { title: 'Alte Version gesichert', sub: cur + ' als Vorversion aufbewahrt', state: 'done', t0: t - 7000, t1: t - 6500 }, { title: 'Warte auf HomeHub ' + next, sub: 'Neustart, Prüfung alle 2 s', state: 'run', t0: t - 6000, t1: 0 }] }));
    await shot('aktualisierung-laeuft-pc-hell', Object.assign({ theme: 'light', url: base + '#/einstellungen/aktualisierung', before: "(async()=>{await new Promise(r=>setTimeout(r,900));const e=document.getElementById('aktualisierung');if(!/Aktualisierung auf .* läuft/.test(e.textContent)||!e.querySelector('.sl-step .spinner'))throw new Error('Laufende Aktualisierung: Schritte fehlen');e.scrollIntoView()})()" }, PC, { h: 1100 }));
    try { fs.rmSync(path.join(dir, 'updates', 'request')); fs.rmSync(path.join(dir, 'updates', 'status.json')); } catch (e) { /* egal */ }
  }
  await shot('anwendungen-pc-dunkel', Object.assign({ theme: 'dark', url: base + '#/anwendungen', before: "document.querySelector('[data-a=edit][data-id=paperless]').click();document.querySelector('[data-a=test][data-id=retrohub]').click()" }, PC, { h: 1500 }));
  await shot('anwendungen-gespeichert-pc-dunkel', Object.assign({ theme: 'dark', url: base + '#/anwendungen', before: "(async()=>{document.querySelector('[data-a=edit][data-id=paperless]').click();await new Promise(r=>setTimeout(r,200));document.getElementById('fn').value='Paperless Test';document.querySelector('[data-a=color][aria-label=Pink]').click();await new Promise(r=>setTimeout(r,100));document.getElementById('app-form').requestSubmit()})()" }, PC));
  await shot('benutzer-recht-pc-hell', Object.assign({ theme: 'light', url: base + '#/benutzer', before: "document.querySelector('input[data-u=app][data-id=anna][data-v=retrohub]').click()" }, PC));
  await shot('anwendungen-handy-hell', Object.assign({ theme: 'light', url: base + '#/anwendungen' }, HANDY));
  await shot('benutzer-pc-hell', Object.assign({ theme: 'light', url: base + '#/benutzer' }, PC, { h: 1200 }));
  await shot('benutzer-neu-pc-dunkel', Object.assign({ theme: 'dark', url: base + '#/benutzer', before: "document.querySelector('[data-u=new]').click()" }, PC));
  if (pveOk) {
    await shot('neustart-banner-pc-hell', Object.assign({ theme: 'light', before: "(()=>{if(!document.querySelector('.status-card [data-act=restart]'))throw new Error('Neu-starten-Knopf fehlt in der Statuslicht-Karte')})()" }, PC));
    await shot('neustart-dialog-pc-dunkel', Object.assign({ theme: 'dark', before: "(async()=>{document.querySelector('.status-card [data-act=restart]').click();await new Promise(r=>setTimeout(r,900));if(!/neu starten\\?/.test(document.getElementById('rs-t').textContent))throw new Error('Dialog fehlt')})()" }, PC));
    await shot('neustart-ablauf-pc-dunkel', Object.assign({ theme: 'dark', before: "(async()=>{document.querySelector('.status-card [data-act=restart]').click();await new Promise(r=>setTimeout(r,700));document.querySelector('[data-rs=soft]').click();await new Promise(r=>setTimeout(r,9000));const t=document.getElementById('rs-t').textContent;if(!/antwortet nicht/.test(t))throw new Error('Endzustand unerwartet: '+t)})()" }, PC));
  }
  await shot('einstellungen-pc-dunkel', Object.assign({ theme: 'dark', url: base + '#/einstellungen', before: "(async()=>{await new Promise(r=>setTimeout(r,900));const t=document.querySelectorAll('.set-tile');if(t.length!==15)throw new Error('Kacheln: '+t.length);if(document.querySelector('.set-tile b').textContent!=='Konto')throw new Error('Erste Kachel nicht Konto');if(/Lädt/.test(document.getElementById('set-tiles').textContent))throw new Error('Kachel-Zeilen laden noch')})()" }, PC, { h: 1100 }));
  await shot('einstellungen-handy-hell', Object.assign({ theme: 'light', url: base + '#/einstellungen', before: "(async()=>{await new Promise(r=>setTimeout(r,600));if(document.documentElement.scrollWidth>innerWidth)throw new Error('Kacheln ragen seitlich heraus')})()" }, HANDY, { h: 1400 }));
  await shot('einstellungen-suche-pc-hell', Object.assign({ theme: 'light', url: base + '#/einstellungen', before: "(async()=>{const w=ms=>new Promise(r=>setTimeout(r,ms));await w(600);const q=document.getElementById('set-q');q.value='unifi';q.dispatchEvent(new Event('input',{bubbles:true}));const v=[...document.querySelectorAll('.set-tile')].filter(t=>!t.hidden).map(t=>t.querySelector('b').textContent);if(v.join()!=='Anwesenheit')throw new Error('Suche unifi: '+v.join());q.value='xyzzy';q.dispatchEvent(new Event('input',{bubbles:true}));if(document.querySelector('.set-none').hidden)throw new Error('Kein Treffer-Hinweis fehlt');q.value='passwort';q.dispatchEvent(new Event('input',{bubbles:true}));q.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));await w(800);if(location.hash!=='#/einstellungen/konto'||!document.getElementById('konto-form'))throw new Error('Enter öffnet nicht Konto: '+location.hash);document.querySelector('.set-back').click();await w(600);if(!document.getElementById('set-q'))throw new Error('Zurück führt nicht zur Übersicht');const q2=document.getElementById('set-q');q2.value='update';q2.dispatchEvent(new Event('input',{bubbles:true}))})()" }, PC, { h: 700 }));
  await evalJs("fetch('/api/statuslight/ack',{method:'POST',headers:{'Content-Type':'application/json','X-Requested-With':'HomeHub'},body:JSON.stringify({key:'app:retrohub',reason:'maint',duration:'evening',note:'Container wird umgezogen'})}).then(r=>r.status)");
  await shot('warum-host-pc-hell', Object.assign({ theme: 'light', before: "(async()=>{await new Promise(r=>setTimeout(r,600));document.querySelector('[data-act=why]').click();await new Promise(r=>setTimeout(r,300));const t=document.querySelector('.why-list').textContent;if(!/Sicherungen/.test(t)||!/Synology/.test(t))throw new Error('Sicherungen/Speicher fehlen im Warum-Panel')})()" }, PC, { h: 1300 }));
  await shot('einstellungen-proxmox-pc-dunkel', Object.assign({ theme: 'dark', url: base + '#/einstellungen/proxmox', before: "(async()=>{await new Promise(r=>setTimeout(r,1200));const e=document.getElementById('proxmox');if(!e||!/pbs-synology/.test(e.textContent))throw new Error('Speicher fehlen in der Proxmox-Karte');e.scrollIntoView()})()" }, PC, { h: 1100 }));
  await shot('einstellungen-statuslicht-pc-hell', Object.assign({ theme: 'light', url: base + '#/einstellungen/statuslicht' }, PC));
  await shot('einstellungen-konto-gespeichert', Object.assign({ theme: 'dark', url: base + '#/einstellungen/konto', before: "(async()=>{document.getElementById('name').value='Max Test';document.getElementById('konto-form').requestSubmit();await new Promise(r=>setTimeout(r,800));if(document.querySelector('.user-text b').textContent!=='Max Test')throw new Error('Name nicht uebernommen: '+document.querySelector('.user-text b').textContent)})()" }, PC));
  await shot('knx-pc-dunkel', Object.assign({ theme: 'dark', url: base + '#/knx', before: "document.querySelector('[data-k2=mon]').click()" }, PC, { h: 3000 }));
  await shot('knx-geraet-pc-hell', Object.assign({ theme: 'light', url: base + '#/knx/geraete', before: "(async()=>{document.querySelector('[data-k2=dedit][data-v=decke]').click();await new Promise(r=>setTimeout(r,600));document.querySelector('[data-k2=read]').click();await new Promise(r=>setTimeout(r,3600));document.getElementById('kdev-form').scrollIntoView()})()" }, PC));
  await shot('knx-neu-gespeichert', Object.assign({ theme: 'dark', url: base + '#/knx', before: "(async()=>{const w=ms=>new Promise(r=>setTimeout(r,ms));document.getElementById('knr').value='Garten';document.getElementById('kroom-add').requestSubmit();await w(900);document.querySelector('[data-k2=dnew]').click();await w(200);document.getElementById('fname').value='Gartenlicht';const fr=document.getElementById('froom');const og=[...fr.options].find(o=>o.text==='Garten');if(!og)throw new Error('Optionen: '+[...fr.options].map(o=>o.text).join(',')+' | Raeume: '+(await (await fetch('/api/me')).json()).knx.rooms.map(r=>r.name).join(',')+' | toast: '+[...document.querySelectorAll('.toast-text')].map(t=>t.textContent).join('/'));fr.value=og.value;document.getElementById('ga-ga').value='1/7/1';document.getElementById('kdev-form').requestSubmit();await w(900);const me=await (await fetch('/api/me')).json();if(!me.knx.devices.some(d=>d.name==='Gartenlicht'&&d.ga==='1/7/1'))throw new Error('Gartenlicht nicht gespeichert');if(!me.knx.rooms.some(r=>r.name==='Garten'))throw new Error('Garten fehlt');if(me.knx.gw!=='127.0.0.1')throw new Error('Gateway verloren')})()" }, PC));
  await shot('knx-fuehler-pc-hell', Object.assign({ theme: 'light', url: base + '#/knx/geraete', before: "(async()=>{const w=ms=>new Promise(r=>setTimeout(r,ms));document.querySelector('[data-k2=dedit][data-v=lux]').click();await w(500);" +
    "if(!document.getElementById('funit')||document.getElementById('funit').value!=='lx')throw new Error('Messgröße lx fehlt');if(document.getElementById('ga-gaTargetStatus'))throw new Error('Helligkeit zeigt Soll-Feld');" +
    "document.getElementById('falias').value='Außenlicht-Sensor, Lux';document.getElementById('kdev-form').requestSubmit();await w(900);const me=await (await fetch('/api/me')).json();" +
    "const d=me.knx.devices.find(x=>x.id==='lux'),f=me.knx.devices.find(x=>x.id==='flur-l');if(!d||d.unit!=='lx'||d.aliases.join('|')!=='Außenlicht-Sensor|Lux')throw new Error('Zweitnamen/Messgröße nicht gespeichert: '+JSON.stringify(d));" +
    "if(!f||f.aliases[0]!=='Flurlicht')throw new Error('Speichern eines anderen Geräts hat Zweitnamen gelöscht');document.querySelector('[data-k2=dedit][data-v=t-flur]').click();await w(500);if(!document.getElementById('ga-gaTargetStatus'))throw new Error('Temperatur ohne Soll-Feld');document.getElementById('kdev-form').scrollIntoView()})()" }, PC));
  await shot('knx-heizung-pc-hell', Object.assign({ theme: 'light', url: base + '#/knx/geraete', before: "(async()=>{const w=ms=>new Promise(r=>setTimeout(r,ms));document.querySelector('[data-k2=dedit][data-v=hz-bad]').click();await w(500);" +
    "const f=document.getElementById('fshift');if(!f||f.value!=='7')throw new Error('Groesste Verschiebung fehlt: '+(f&&f.value));if(document.getElementById('ga-gaShift').value!=='3/5/4')throw new Error('gaShift fehlt');" +
    "document.getElementById('kdev-form').scrollIntoView();await w(200);document.getElementById('kdev-form').requestSubmit();await w(900);const me=await (await fetch('/api/me')).json();const d=me.knx.devices.find(x=>x.id==='hz-bad');" +
    "if(!d||d.gaShift!=='3/5/4'||d.shiftMax!==7||d.ga)throw new Error('Heizung nach Speichern: '+JSON.stringify(d));document.querySelector('[data-k2=dedit][data-v=hz-bad]').click();await w(500);document.getElementById('kdev-form').scrollIntoView()})()" }, PC));
  await shot('knx-handy-hell', Object.assign({ theme: 'light', url: base + '#/knx' }, HANDY, { h: 1600 }));
  await shot('haus-live', Object.assign({ theme: 'dark', url: base + '#/haus', before: "(async()=>{const w=ms=>new Promise(r=>setTimeout(r,ms));const lit=()=>document.querySelector('[data-room=flur]').classList.contains('is-lit');if(lit())throw new Error('Flur schon an');await fetch('/api/knx/set',{method:'POST',headers:{'Content-Type':'application/json','X-Requested-With':'HomeHub'},body:JSON.stringify({changes:[{id:'flur-l',on:true}]})});await w(1200);if(!lit())throw new Error('Flur nach 1,2 s nicht live aktualisiert')})()" }, PC));
  /* Installierbare App: Service Worker, Speicher, Installierbarkeit, Offline-Seite */
  await shot('pwa-sw', Object.assign({ theme: 'dark', before: "(async()=>{const r=await Promise.race([navigator.serviceWorker.ready,new Promise(x=>setTimeout(x,5000))]);if(!r)throw new Error('Service Worker nicht bereit');await new Promise(x=>setTimeout(x,800));const k=await caches.keys();const c=await caches.open(k[0]);const n=(await c.keys()).length;if(n<10)throw new Error('Speicher: nur '+n+' Eintraege in '+k.join(','))})()" }, PC));
  const inst = await cdp('Page.getInstallabilityErrors');
  const ie = (inst.result && inst.result.installabilityErrors) || [];
  console.log('Installierbarkeit: ' + (ie.length ? ie.map(x => x.errorId).join(', ') : 'ok'));
  await shot('rahmen-offen', Object.assign({ theme: 'dark', url: base + '#/app/paperless', before: "(async()=>{const w=ms=>new Promise(r=>setTimeout(r,ms));await w(800);const f=document.querySelector('#frame-pool iframe:not([hidden])');if(!f)throw new Error('kein Rahmen');f._mark=42;location.hash='#/';await w(500);if(!document.getElementById('frame-pool').hidden)throw new Error('Rahmen auf der Uebersicht sichtbar');location.hash='#/app/jellyfin';await w(800);location.hash='#/app/paperless';await w(400);const g=document.querySelector('#frame-pool iframe:not([hidden])');if(!g||g._mark!==42)throw new Error('Rahmen wurde neu geladen');if(!document.getElementById('frame-pool').querySelector('.load').hidden)throw new Error('Ladeanzeige noch sichtbar');if(document.querySelectorAll('#frame-pool iframe').length!==2)throw new Error('erwartet 2 offene Rahmen')})()" }, PC));
  await shot('rahmen-fokus', Object.assign({ theme: 'light', url: base + '#/app/paperless', before: "(async()=>{await new Promise(r=>setTimeout(r,600));document.querySelector('[data-act=focus]').click();await new Promise(r=>setTimeout(r,300));const a=document.getElementById('frame').getBoundingClientRect(),b=document.getElementById('frame-pool').getBoundingClientRect();if(Math.abs(a.left-b.left)>1||Math.abs(a.width-b.width)>1)throw new Error('Rahmen nicht am Platzhalter: '+a.left+'/'+b.left)})()" }, PC));
  await cdp('Browser.grantPermissions', { permissions: ['notifications'] }).catch(() => {});
  await shot('benachrichtigungen-pc-dunkel', Object.assign({ theme: 'dark', url: base + '#/einstellungen/benachrichtigungen', before: "(async()=>{const w=ms=>new Promise(r=>setTimeout(r,ms));await w(800);const b=document.querySelector('[data-s=push-on]');if(b){b.click();await w(4000);}const t=[...document.querySelectorAll('.toast-text')].map(x=>x.textContent).join(' / ');window.__pushInfo=t;console.log('PUSH '+t);document.getElementById('benachrichtigungen').scrollIntoView()})()" }, PC, { h: 1100 }));
  const pi = await evalJs('window.__pushInfo || ""'); console.log('Push im Browser: ' + (pi && pi.value || '(kein Hinweis)'));
  /* iPhone (Notch simuliert: --safe-top 50px): Rahmen endet genau an der Tableiste, Seite scrollt nicht; verschiebt iOS die Seite (Tastatur), bleibt die Rahmen-Ebene am Platzhalter */
  await shot('app-handy-dunkel', Object.assign({ theme: 'dark', url: base + '#/app/paperless', before: "(async()=>{const w=ms=>new Promise(r=>setTimeout(r,ms));document.documentElement.style.setProperty('--safe-top','50px');await w(800);const fr=document.getElementById('frame'),pl=document.getElementById('frame-pool'),tb=document.querySelector('.tabbar');const chk=t=>{const a=fr.getBoundingClientRect(),b=pl.getBoundingClientRect();if(Math.abs(a.top-b.top)>1||Math.abs(a.height-b.height)>1||Math.abs(a.width-b.width)>1)throw new Error(t+': Rahmen nicht am Platzhalter '+a.top+'/'+b.top+' '+a.height+'/'+b.height)};chk('Start');const a=fr.getBoundingClientRect(),t=tb.getBoundingClientRect();if(Math.abs(a.bottom-t.top)>1)throw new Error('Rahmen endet bei '+a.bottom+', Tableiste beginnt bei '+t.top);if(a.right>innerWidth+0.5)throw new Error('Rahmen breiter als Bildschirm');if(document.documentElement.scrollHeight>innerHeight+1)throw new Error('App-Seite scrollt: '+document.documentElement.scrollHeight+' > '+innerHeight);document.documentElement.style.overflow='visible';document.body.style.overflow='visible';document.body.style.height='200vh';scrollTo(0,150);chk('verschoben (sofort, wie iOS ohne Scroll-Ereignis)');document.body.style.height='';document.body.style.overflow='';document.documentElement.style.overflow='';scrollTo(0,0);location.hash='#/';await w(300);if(document.body.classList.contains('is-app'))throw new Error('is-app bleibt auf der Uebersicht');location.hash='#/app/paperless';await w(600)})()" }, HANDY));
  await shot('websuche-pc-dunkel', Object.assign({ theme: 'dark', url: base + '#/app/suche' }, PC));
  /* Temperaturen (2.4.0): Kachel in der Übersicht, Klick öffnet das Raum-Blatt; Suche findet Geräte über Zweitnamen */
  await shot('uebersicht-temperaturen-pc-hell', Object.assign({ theme: 'light', before: "(async()=>{const w=ms=>new Promise(r=>setTimeout(r,ms));const k=document.querySelector('.widget-temps');if(!k)throw new Error('Kachel Temperaturen fehlt');" +
    "if(!/19,6 °C/.test(k.textContent)||!/Soll 20,0/.test(k.textContent))throw new Error('Flur 19,6 / Soll 20 fehlt: '+k.textContent);if(!/keine Antwort/.test(k.textContent))throw new Error('Schlafzimmer ohne Wert nicht als „keine Antwort“');" +
    "if(/lx/.test(k.textContent))throw new Error('Helligkeit gehört nicht in die Temperaturen');k.scrollIntoView({block:'center'})})()" }, PC));
  /* Hinweise (2.7.0): Karte auf der Übersicht, Ausblenden; Admin-Einstellungen */
  await shot('hinweise-pc-hell', Object.assign({ theme: 'light', before: "(async()=>{const w=ms=>new Promise(r=>setTimeout(r,ms));await w(2500);const c=document.querySelector('.hints-card');if(!c)throw new Error('Hinweis-Karte fehlt: '+JSON.stringify(await (await fetch('/api/hints')).json()));" +
    "if(!/Noch \\d+ Lichter an/.test(c.textContent)||!c.querySelector('[data-act=hint-off]'))throw new Error('Hinweis ohne Text oder Knopf: '+c.textContent);c.scrollIntoView({block:'center'})})()" }, PC));
  await shot('hinweise-ausblenden-handy-dunkel', Object.assign({ theme: 'dark', before: "(async()=>{const w=ms=>new Promise(r=>setTimeout(r,ms));await w(2500);const b=document.querySelector('.hints-card [data-act=hint-hide]');if(!b)throw new Error('Ausblenden fehlt');b.click();await w(900);" +
    "if(document.querySelector('.hints-card'))throw new Error('Hinweis nach Ausblenden noch da');const h=(await (await fetch('/api/hints')).json()).hints;if(h.length)throw new Error('Server zeigt Hinweis weiter');if(document.documentElement.scrollWidth>innerWidth)throw new Error('ragt seitlich heraus')})()" }, HANDY));
  await shot('einstellungen-hinweise-pc-hell', Object.assign({ theme: 'light', url: base + '#/einstellungen/hinweise', before: "(async()=>{const w=ms=>new Promise(r=>setTimeout(r,ms));await w(1200);const s=document.getElementById('hinweise');if(!s||!s.querySelector('[data-hi=long]'))throw new Error('Einstellungen Hinweise fehlen');" +
    "if(!/Helligkeit außen/.test(s.textContent))throw new Error('Lux-Fühler nicht zur Auswahl');document.getElementById('hi-long-h').value='3';s.querySelector('[data-s=hi-save]').click();await w(900);const r=await (await fetch('/api/admin/hints')).json();if(r.cfg.long.hours!==3)throw new Error('Stunden nicht gespeichert: '+r.cfg.long.hours);document.getElementById('hinweise').scrollIntoView()})()" }, PC));
  await shot('einstellungen-anwesenheit-pc-dunkel', Object.assign({ theme: 'dark', url: base + '#/einstellungen/anwesenheit', before: "(async()=>{const w=ms=>new Promise(r=>setTimeout(r,ms));await w(1200);const s=document.getElementById('anwesenheit');if(!s||!s.querySelector('[data-s=pr-probe]')||!/Nicht eingerichtet/.test(s.textContent))throw new Error('Einstellungen Anwesenheit fehlen');" +
    "document.getElementById('pr-key').value='x';s.querySelector('[data-s=pr-save]').click();await w(800);if(!/Verbindung prüfen/.test([...document.querySelectorAll('.toast-text,.toast')].map(t=>t.textContent).join(' ')))throw new Error('Speichern ohne Prüfung nicht abgelehnt');s.scrollIntoView()})()" }, PC));
  /* Schnellzugriff (2.5.0): Stern im Raum-Blatt heftet an, Kachel auf der Übersicht schaltet */
  await shot('schnellzugriff-pc-hell', Object.assign({ theme: 'light', url: base + '#/haus', before: "(async()=>{const w=ms=>new Promise(r=>setTimeout(r,ms));document.querySelector('.room-main[data-id=wohn]').click();await w(500);" +
    "for(const id of ['decke','sued']){const b=document.querySelector('#t-sheet [data-k=pin][data-id='+id+']');if(!b)throw new Error('Stern fehlt bei '+id);b.click();await w(700);}" +
    "if(document.querySelector('#t-sheet [data-k=pin][data-id=decke]').getAttribute('aria-pressed')!=='true')throw new Error('Stern zeigt nicht angeheftet');" +
    "history.back();await w(300);location.hash='#/';await w(900);const p=document.querySelector('[data-slot=pins] .pins');if(!p||!/Deckenlicht/.test(p.textContent)||!/Rollladen Süd/.test(p.textContent))throw new Error('Schnellzugriff fehlt auf der Übersicht');" +
    "const t=p.querySelector('[data-act=pin-tap][data-id=decke]');const was=t.classList.contains('is-on');t.click();await w(900);const st=await (await fetch('/api/knx/state')).json();if(st.devices.find(x=>x.id==='decke').on===was)throw new Error('Tippen im Schnellzugriff schaltet nicht');" +
    "p.scrollIntoView({block:'center'})})()" }, PC));
  await shot('suche-zweitname-pc-dunkel', Object.assign({ theme: 'dark', before: "(async()=>{const w=ms=>new Promise(r=>setTimeout(r,ms));const i=document.getElementById('big-search');i.value='flurlicht';i.dispatchEvent(new Event('input'));await w(500);" +
    "const p=document.getElementById('search-pop');if(!/Geräte/.test(p.textContent)||!/Flurlicht/.test(p.textContent))throw new Error('Suche findet Gerät über Zweitnamen nicht: '+p.textContent);" +
    "p.querySelector('[data-k=room-sheet]').click();await w(800);if(!document.querySelector('#t-sheet-t')||!/Flur/.test(document.querySelector('#t-sheet-t').textContent))throw new Error('Treffer öffnet nicht das Raum-Blatt Flur');" +
    "const sh=document.querySelector('#t-sheet');if(!/19,6 °C/.test(sh.textContent)||!/4\\.30\\d lx/.test(sh.textContent))throw new Error('Raum-Blatt ohne Fühlerwerte: '+sh.textContent)})()" }, PC));
  await shot('suche-pc-dunkel', Object.assign({ theme: 'dark', before: "(()=>{const i=document.getElementById('big-search');i.value='pa';i.dispatchEvent(new Event('input'))})()" }, PC));
  /* RetroHub-Kachel (Mockup retrohub-kachel.html): ab hier RetroHub erreichbar (Test-App) und mit Schnittstelle zum Stub */
  {
    const rhCfg = async (extra) => { const m = await api('GET', '/api/me');
      return api('PUT', '/api/admin/config', { apps: m.apps.map(a => a.id === 'retrohub' ? Object.assign({}, a, { url: up, upstream: '', vm: '', api: { type: 'retrohub', endpoint: 'http://127.0.0.1:' + RH.port } }) : Object.assign({}, a, { upstream: a.upstream || '' })),
        tokens: { retrohub: Object.assign({ token: RH.key }, extra || {}) } }); };
    const cr = await rhCfg(); if (!cr || !cr.ok) console.log('Fehler im Testschritt (retrohub-einrichten): ' + JSON.stringify(cr));
    for (let i = 0; i < 2; i++) await api('GET', '/api/statuslight?fresh=1');
    const me5 = await api('GET', '/api/me'), ra = me5.apps.find(a => a.id === 'retrohub');
    if (JSON.stringify(me5).includes(RH.key) || !ra.api.hasToken || ra.api.type !== 'retrohub') console.log('Fehler im Testschritt (retrohub-me): Schlüssel sichtbar oder Typ fehlt');
    const W = "const w=ms=>new Promise(r=>setTimeout(r,ms));const card=()=>[...document.querySelectorAll('.widget')].find(x=>{const t=x.querySelector('.widget-title');return t&&t.textContent==='RetroHub'});";
    await shot('retrohub-kachel-pc-dunkel', Object.assign({ theme: 'dark', before: "(async()=>{" + W + "await w(600);const c=card();if(!c)throw new Error('RetroHub-Kachel fehlt');" +
      "const st=[...c.querySelectorAll('.stat')].map(x=>x.textContent).join('|');if(st!=='40Spiele|1spielt gerade|0Netplay-Räume')throw new Error('Kennzahlen: '+st);" +
      "const m=c.querySelector('a.media');if(!m||m.getAttribute('href')!=='#/app/retrohub/play/21'||!/Weiterspielen/.test(m.textContent)||!/MS-DOS · heute, /.test(m.textContent))throw new Error('Erstes Spiel falsch: '+(m&&m.outerHTML));" +
      "const rows=c.querySelector('.list-dense').querySelectorAll('a.list-row');if(rows.length!==2||rows[1].getAttribute('href')!=='#/app/retrohub/play/44')throw new Error('Weitere Spiele: '+rows.length);" +
      "if(!/<img src=x/.test(rows[0].textContent)||c.querySelectorAll('img:not([data-cover])').length)throw new Error('Titel nicht maskiert');if(/Böse/.test(c.textContent))throw new Error('ungültige ID angezeigt');" +
      "const wk=c.querySelectorAll('.list-dense')[1];if(!/Diese Woche häufig gespielt/.test(c.textContent)||!wk||wk.querySelectorAll('a.list-row').length!==2||!/1 Std\. 33 Min\./.test(wk.textContent)||wk.querySelector('a').getAttribute('href')!=='#/app/retrohub/play/21')throw new Error('Woche: '+(wk&&wk.textContent));" +
      "await w(800);const im=m.querySelector('img[data-cover]');if(!im||!im.complete||!im.naturalWidth)throw new Error('Cover 21 nicht geladen');if(rows[1].querySelector('img'))throw new Error('falsches Cover (text/html) nicht entfernt');" +
      "const r=await fetch(im.src);if(r.headers.get('content-type')!=='image/png'||!/private/.test(r.headers.get('cache-control')))throw new Error('Cover-Antwort: '+r.headers.get('content-type')+' '+r.headers.get('cache-control'));" +
      "c.scrollIntoView({block:'center'})})()" }, PC));
    await shot('retrohub-weiterspielen-pc-dunkel', Object.assign({ theme: 'dark', before: "(async()=>{" + W + "await w(600);card().querySelector('a.media').click();await w(1200);if(location.hash!=='#/app/retrohub/play/21')throw new Error('Hash: '+location.hash);" +
      "const f=document.querySelector('#frame-pool iframe:not([hidden])');if(!f||!/#play\\/21$/.test(f.src))throw new Error('Rahmen nicht am Spiel: '+(f&&f.src));f._mark=7;" +
      "location.hash='#/';await w(800);card().querySelectorAll('.list-dense a.list-row')[0].click();await w(800);const g=document.querySelector('#frame-pool iframe:not([hidden])');if(!/#play\\/32$/.test(g.src)||g._mark!==7)throw new Error('Zweites Spiel: Rahmen neu geladen oder falscher Hash: '+g.src)})()" }, PC));
    /* Zeit-Anfrage in der Kachel und RetroHub-Zustand im Warum-Panel */
    await shot('retrohub-anfrage-pc-dunkel', Object.assign({ theme: 'dark', url: base + '#/', before: "(async()=>{" + W + "await w(600);const c=card();const q=c&&c.querySelector('.rh-ask');" +
      "if(!q||!/Kim möchte 15 Minuten länger spielen/.test(q.textContent))throw new Error('Anfrage fehlt in der Kachel: '+(c&&c.textContent.slice(0,200)));const b=q.querySelector('a.btn');" +
      "if(!b||b.textContent!=='Entscheiden'||b.getAttribute('href')!=='#/app/retrohub/anfragen')throw new Error('Knopf Entscheiden: '+(b&&b.outerHTML));c.scrollIntoView({block:'center'})})()" }, PC));
    await shot('retrohub-anfrage-rahmen-pc-dunkel', Object.assign({ theme: 'dark', url: base + '#/', before: "(async()=>{" + W + "await w(600);card().querySelector('.rh-ask a.btn').click();await w(1200);" +
      "if(location.hash!=='#/app/retrohub/anfragen')throw new Error('Hash: '+location.hash);const f=document.querySelector('#frame-pool iframe:not([hidden])');if(!f||!/#anfragen$/.test(f.src))throw new Error('Rahmen nicht auf Anfragen: '+(f&&f.src))})()" }, PC));
    await shot('retrohub-zustand-warum-pc-dunkel', Object.assign({ theme: 'dark', url: base + '#/', before: "(async()=>{const w=ms=>new Promise(r=>setTimeout(r,ms));await w(600);document.querySelector('[data-act=why]').click();await w(400);" +
      "const p=document.querySelector('#pop-warum');const row=[...p.querySelectorAll('.why-row')].find(x=>/RetroHub · Zustand/.test(x.textContent));" +
      "if(!row||!/Automatische Sicherung seit 2 Tagen nicht gelaufen/.test(row.textContent)||!/Version 10\.3\.0/.test(row.textContent))throw new Error('Zustand fehlt im Warum-Panel: '+(row?row.textContent:p.textContent.slice(0,300)));" +
      "if(!row.querySelector('[data-act=ack][data-key=\x22rh:retrohub:backup\x22]')||!row.querySelector('a[href=\x22#/app/retrohub/admin\x22]'))throw new Error('Quittieren/Öffnen fehlt');row.scrollIntoView({block:'center'})})()" }, PC, { h: 1300 }));
    /* 2.22: Spielzeit der Kinder, Entscheiden und Sperren mit Steuer-Schlüssel, Auslöser in der Automatik */
    RH.fam = true; await rhCfg({ ctrl: RH.ctrl }); for (let i = 0; i < 2; i++) await api('GET', '/api/statuslight?fresh=1');
    await shot('retrohub-familie-kachel-pc-dunkel', Object.assign({ theme: 'dark', url: base + '#/', before: "(async()=>{" + W + "await w(700);const c=card();if(!c)throw new Error('RetroHub-Kachel fehlt');" +
      "const k=c.querySelectorAll('.rh-kid');if(k.length!==2)throw new Error('Kinder: '+k.length);if(!/60 \\/ 60 Min\\./.test(k[0].textContent)||!/Zeit für heute vorbei/.test(k[0].textContent))throw new Error('Kim: '+k[0].textContent);" +
      "if(!/spielt gerade Lawn Mower · noch 20 Min\\./.test(k[1].textContent))throw new Error('Ben: '+k[1].textContent);if(c.querySelector('.widget-head + .rh-ask'))throw new Error('Anfrage doppelt (oben und beim Kind)');" +
      "const q=k[0].querySelector('.rh-ask-in');if(!q||!/möchte 15 Min\\. länger/.test(q.textContent))throw new Error('Anfrage beim Kind fehlt');const bs=[...q.querySelectorAll('.btn')].map(b=>b.textContent).join('|');if(bs!=='Ja, 15 Min.|Nein|Mehr …')throw new Error('Knöpfe: '+bs);" +
      "if(!c.querySelector('[data-act=rh-lock-menu]'))throw new Error('Jetzt sperren fehlt');if(c.querySelector('.stat-grid'))throw new Error('Kennzahlen statt Kinder');c.scrollIntoView({block:'center'});if(document.documentElement.scrollWidth>innerWidth)throw new Error('ragt heraus')})()" }, PC));
    await shot('retrohub-familie-kachel-handy-hell', Object.assign({ theme: 'light', url: base + '#/', before: "(async()=>{" + W + "await w(700);const c=card();c.querySelector('[data-act=rh-lock-menu]').click();await w(200);const m=c.querySelector('.rh-lock-menu');" +
      "if(!m||m.hidden||m.querySelectorAll('button').length<1||!/Für 1 Stunde/.test(m.textContent))throw new Error('Sperr-Menü: '+(m&&m.outerHTML));c.scrollIntoView({block:'center'});if(document.documentElement.scrollWidth>innerWidth)throw new Error('Kachel ragt seitlich heraus')})()" }, HANDY));
    RH.calls.length = 0;
    await shot('retrohub-familie-entschieden-pc-dunkel', Object.assign({ theme: 'dark', url: base + '#/', before: "(async()=>{" + W + "await w(700);card().querySelector('.rh-ask-in [data-d=approve]').click();await w(1500);" +
      "const t=document.querySelector('.toast');if(!t||!/Kim hat 15 Minuten mehr/.test(t.textContent))throw new Error('Rückmeldung: '+(t&&t.textContent));if(card().querySelector('.rh-ask-in'))throw new Error('Anfrage noch sichtbar');card().scrollIntoView({block:'center'})})()" }, PC));
    if (!RH.calls.some(c => c.m === 'POST' && c.url === '/api/portal/time-requests/r_render' && c.user === 'max' && c.j.decision === 'approve' && c.j.minutes === 15)) console.log('Fehler im Testschritt (retrohub-entscheiden): ' + JSON.stringify(RH.calls));
    await shot('retrohub-familie-gesperrt-pc-dunkel', Object.assign({ theme: 'dark', url: base + '#/', before: "(async()=>{" + W + "await w(700);const c=card();c.querySelector('[data-act=rh-lock-menu]').click();await w(200);c.querySelector('[data-act=rh-lock][data-until=\x22'+c.querySelector('[data-act=rh-lock]').dataset.until+'\x22]').click();await w(1500);" +
      "const c2=card();if(!c2.querySelector('[data-act=rh-unlock]'))throw new Error('Sperre aufheben fehlt');if(!/Schlafenszeit · gesperrt bis/.test(c2.textContent))throw new Error('Sperre nicht beim Kind: '+c2.textContent.slice(0,300));c2.scrollIntoView({block:'center'})})()" }, PC));
    if (!RH.calls.some(c => c.m === 'PUT' && c.url === '/api/portal/lock' && /^\d\d:\d\d$/.test(c.j.until) && c.j.by === me5.user.name)) console.log('Fehler im Testschritt (retrohub-sperren): ' + JSON.stringify(RH.calls));
    await shot('automatik-retrohub-regel-dunkel', { theme: 'dark', url: base + '#/automatik', w: 1400, h: 1000, before: "(async()=>{const w=ms=>new Promise(r=>setTimeout(r,ms));for(let i=0;i<25&&!document.querySelector('[data-au=rule-new]');i++)await w(200);" +
      "document.querySelector('[data-au=rule-new]').click();await w(300);const rb=document.querySelector('#au-dlg [data-au=r-set][data-k=k][data-v=rh]');if(!rb)throw new Error('Auslöser RetroHub fehlt');rb.click();await w(200);" +
      "const ev=document.getElementById('au-rhev'),kid=document.getElementById('au-rhkid');if(!ev||!kid||![...kid.options].some(o=>o.value==='kim'))throw new Error('Ereignis/Kind fehlt');" +
      "const add=document.querySelector('#au-dlg [data-au=act-add-rh][data-v=lock]');if(!add)throw new Error('Aktion RetroHub sperren fehlt');add.click();await w(200);if(!document.querySelector('#au-dlg [data-au=act-rh-until]'))throw new Error('Sperr-Aktion ohne Uhrzeit')})()" });
    RH.fam = false; RH.lock = null; RH.req = true; for (let i = 0; i < 2; i++) await api('GET', '/api/statuslight?fresh=1');
    RH.kid = true; await rhCfg();   /* Konfiguration speichern leert den Zwischenspeicher */
    await shot('retrohub-kachel-kind-handy-hell', Object.assign({ theme: 'light', before: "(async()=>{" + W + "await w(600);const c=card();if(!c)throw new Error('RetroHub-Kachel fehlt');if(c.querySelector('.stat-grid'))throw new Error('Kinderprofil zeigt Kennzahlen');" +
      "const l=c.querySelector('.progress-label');if(!l||!/noch 25 Minuten/.test(l.textContent)||!/35 von 60 Min\\./.test(l.textContent))throw new Error('Spielzeit: '+(l&&l.textContent));" +
      "if(c.querySelector('.progress').style.getPropertyValue('--val')!=='58%')throw new Error('Balken: '+c.querySelector('.progress').getAttribute('style'));c.scrollIntoView({block:'center'});if(document.documentElement.scrollWidth>innerWidth)throw new Error('Kachel ragt seitlich heraus')})()" }, HANDY));
    await shot('retrohub-anwendung-pc-dunkel', Object.assign({ theme: 'dark', url: base + '#/anwendungen', before: "(async()=>{const w=ms=>new Promise(r=>setTimeout(r,ms));document.querySelector('[data-a=edit][data-id=retrohub]').click();await w(300);" +
      "if(document.getElementById('ft').value!=='retrohub'||!document.getElementById('fep')||document.querySelector('label[for=ftok]').textContent!=='Schlüssel')throw new Error('Formular RetroHub unvollständig');" +
      "const rs=document.getElementById('rh-state');if(!rs||!/1 Hinweis/.test(rs.textContent)||!/1 offene Anfrage/.test(rs.textContent))throw new Error('Zustand in der Anbindung: '+(rs&&rs.textContent));" +
      "document.querySelector('[data-a=test-form]').click();await w(1500);const s=[...document.querySelectorAll('.step')].find(x=>/Schlüssel gültig, Übersicht lesbar/.test(x.textContent));if(!s||s.classList.contains('is-bad')||!/40 Spiele/.test(s.textContent))throw new Error('Testschritt Schlüssel: '+(s&&s.textContent))})()" }, PC, { h: 1300 }));
  }
  /* Optional: echte Räume/Geräte (JSON mit rooms, devices) ansehen, z. B. HH_KNX_FILE=haus.json */
  if (process.env.HH_KNX_FILE) {
    const k = JSON.parse(fs.readFileSync(process.env.HH_KNX_FILE, 'utf8'));
    await api('PUT', '/api/admin/config', { rooms: k.rooms, devices: k.devices, knx: { sceneRooms: k.sceneRooms || { film: [] } } });
    await sleep(800);
    await shot('haus-echt-pc', Object.assign({ theme: 'light', url: base + '#/haus', before: "(async()=>{document.querySelector('[data-k=room-filter][data-id=wohnen]').click();await new Promise(r=>setTimeout(r,300));const c=document.querySelector('[data-room=wohnen]'),g=document.querySelector('.rooms');if(Math.abs(c.offsetWidth-g.offsetWidth)>1)throw new Error('Einzelner Raum nicht volle Breite: '+c.offsetWidth+'/'+g.offsetWidth);if(!document.querySelector('[data-k=grp][data-act=down]'))throw new Error('Sammelknopf Rollläden fehlt')})()" }, PC, { h: 1500 }));
    await shot('haus-echt-alle-pc', Object.assign({ theme: 'dark', url: base + '#/haus' }, PC, { h: 1300 }));
    await shot('tablet-echt-raum', Object.assign({ theme: 'dark', url: base + '#/tablet', w: 1280, h: 800, before: "(async()=>{await new Promise(r=>setTimeout(r,600));document.querySelector('.t-room[data-id=wohnen]').click()})()" }));
    await shot('haus-echt-handy', Object.assign({ theme: 'dark', url: base + '#/haus', before: "document.querySelector('.room-chev[data-id=wohnen]').click()" }, HANDY, { h: 2400 }));
  }
  /* Neustart mit außerhalb geänderten Daten (wie homehub-admin oder ein Import): offene Seite lädt Räume selbst neu */
  await cdp('Page.navigate', { url: base }); await sleep(1500);
  srv.kill(); await sleep(500);
  const df = path.join(dir, 'data.json'), dd = JSON.parse(fs.readFileSync(df, 'utf8'));
  dd.knx.rooms.push({ id: 'neustart', name: 'Raum nach Neustart' }); fs.writeFileSync(df, JSON.stringify(dd));
  srv = spawn('node', ['server.js'], { env, cwd: SRC, stdio: ['ignore', 'ignore', srvLog()] }); kids.push(srv); watch(srv);
  let seenRoom = false;
  for (let i = 0; i < 30 && !seenRoom; i++) { await sleep(500); seenRoom = !!(await evalJs("document.body.innerText.includes('Raum nach Neustart')")).result.value; }
  console.log(seenRoom ? 'Neustart: offene Seite zeigt den neuen Raum' : 'FEHLER: Nach dem Neustart fehlt der neue Raum (Seite nicht neu geladen)');
  /* Zum Schluss: Portal beenden -> Service Worker muss die Offline-Seite liefern */
  srv.kill(); await sleep(500);
  await shot('offline-handy-dunkel', Object.assign({ theme: 'dark', before: "(()=>{if(!/Keine Verbindung/.test(document.body.innerText))throw new Error('Offline-Seite nicht angezeigt: '+document.title)})()" }, HANDY));
  ws.close(); app.close(); cleanup();
  console.log('Fertig. JS-Fehler: ' + (jsErrors.length ? jsErrors.join(' | ') : 'keine'));
  process.exit(0);
}
main().catch(e => { console.error(e); cleanup(); process.exit(1); });
