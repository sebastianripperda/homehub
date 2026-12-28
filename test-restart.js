'use strict';
/* Tests: Neustart gestörter Maschinen über einen simulierten Proxmox-Server (HTTPS mit eigener CA).
   Braucht openssl (für das Testzertifikat); ohne openssl werden die Tests übersprungen. Aufruf: node test-restart.js */
const { spawn, execSync } = require('child_process'), fs = require('fs'), os = require('os'), path = require('path'), https = require('https'), http = require('http'), crypto = require('crypto');
let failures = 0;
const ok = (n, c, info) => { console.log((c ? 'OK   ' : 'FAIL ') + n + (!c && info ? ' – ' + info : '')); if (!c) failures++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hh-rs-'));
try { execSync('openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj "/CN=pve-test" -keyout "' + dir + '/k.pem" -out "' + dir + '/c.pem"', { stdio: 'ignore' }); }
catch (e) { console.log('openssl fehlt – Neustart-Tests übersprungen'); process.exit(0); }
const KEY = fs.readFileSync(dir + '/k.pem'), CERT = fs.readFileSync(dir + '/c.pem');
const SECRET = crypto.randomUUID(), TOKEN = 'homehub@pve!portal';

/* ---- simulierter Proxmox ---- */
const vms = { 100: { type: 'qemu', name: 'Jellyfin', status: 'running' }, 101: { type: 'lxc', name: 'paperless', status: 'running', disk: 97, maxdisk: 100 }, 108: { type: 'lxc', name: 'homehub', status: 'running', disk: 10, maxdisk: 100 } };
const NOW = Date.now(), Hh = 3600000;
/* Rechte wie echt: Neustart nur 100, lesen alles; Sicherungen: 100 wöchentlich (aktuell), 101 täglich (2 Tage alt) */
/* Format wie echt (pvesh get /access/permissions): 0 = Recht nur auf genau diesem Pfad, 1 = vererbt */
const PERMS = { '/vms/100': { 'VM.PowerMgmt': 0, 'VM.Audit': 0 }, '/vms/108': { 'VM.PowerMgmt': 0, 'VM.Audit': 0 }, '/vms': { 'VM.Audit': 1, 'Datastore.Audit': 1 }, '/storage': { 'VM.Audit': 1, 'Datastore.Audit': 1 }, '/vms/101': { 'VM.Audit': 0 } };
const STORAGES = [{ storage: 'local-lvm', node: 'pve', status: 'available', disk: 30, maxdisk: 100, content: 'images,rootdir', plugintype: 'lvmthin' },
  { storage: 'pbs', node: 'pve', status: 'available', disk: 96, maxdisk: 100, content: 'backup', plugintype: 'pbs' },
  { storage: 'nfs', node: 'pve', status: 'unknown', content: 'backup', plugintype: 'nfs' }];
const BACKUPS = [[100, NOW - 8 * 24 * Hh], [100, NOW - 24 * Hh], [101, NOW - 4 * 24 * Hh], [101, NOW - 3 * 24 * Hh], [101, NOW - 2 * 24 * Hh], [999, NOW - 90 * 24 * Hh]]
  .map(([vmid, t]) => ({ vmid, ctime: Math.floor(t / 1000), volid: 'pbs:backup/x', verification: { state: 'ok' } }));
let mode = 'ok';           /* ok: reboot klappt · hang: reboot hängt · */
const tasks = {}, calls = [];
const pve = https.createServer({ key: KEY, cert: CERT }, (q, s) => {
  const send = (code, data) => { s.writeHead(code, { 'Content-Type': 'application/json' }); s.end(JSON.stringify({ data })); };
  if (q.headers.authorization !== 'PVEAPIToken=' + TOKEN + '=' + SECRET) return send(401, null);
  const u = new URL(q.url, 'https://x'); calls.push(q.method + ' ' + u.pathname);
  if (u.pathname === '/api2/json/access/permissions') return send(200, PERMS);
  if (u.pathname === '/api2/json/cluster/resources' && u.searchParams.get('type') === 'storage') return send(200, STORAGES);
  if (u.pathname === '/api2/json/nodes/pve/storage/pbs/content') return send(200, BACKUPS);
  if (u.pathname === '/api2/json/cluster/resources') return send(200, Object.entries(vms).map(([id, v]) => ({ vmid: +id, type: v.type, name: v.name, node: 'pve', status: v.status, uptime: 100, disk: v.disk || 0, maxdisk: v.maxdisk || 0 })));
  let m = /\/nodes\/pve\/(qemu|lxc)\/(\d+)\/status\/(reboot|stop|start)$/.exec(u.pathname);
  if (m && q.method === 'POST') {
    const upid = 'UPID:pve:' + m[3] + ':' + Date.now() + Math.random();
    tasks[upid] = { act: m[3], t: Date.now(), hang: m[3] === 'reboot' && mode === 'hang' };
    if (m[3] === 'start') setTimeout(() => { if (mode !== 'svcdown') appUp(); }, 150);
    if (m[3] === 'reboot' && mode === 'ok') setTimeout(appUp, 150);
    return send(200, upid);
  }
  m = /\/nodes\/pve\/tasks\/([^/]+)\/status$/.exec(u.pathname);
  if (m) { const t = tasks[decodeURIComponent(m[1])]; if (!t) return send(404, null); const done = !t.hang && Date.now() - t.t > 100; return send(200, { status: done ? 'stopped' : 'running', exitstatus: done ? 'OK' : undefined }); }
  send(404, null);
});
/* ---- simulierter Backup-Server (PBS): Sicherungen nur lesen ---- */
const PBS_SECRET = crypto.randomUUID(), PBS_TOKEN = 'homehub@pbs!statuslicht', pbsCalls = [];
const SNAPS = [['vm', '100', NOW - 8 * 24 * Hh], ['vm', '100', NOW - 24 * Hh], ['ct', '101', NOW - 4 * 24 * Hh], ['ct', '101', NOW - 3 * 24 * Hh], ['ct', '101', NOW - 2 * 24 * Hh],
  ['ct', '999', NOW - 90 * 24 * Hh], ['host', 'homeserver-config', NOW - 30 * Hh], ['host', 'homeserver-config', NOW - 6 * Hh]]
  .map(([t, id, ts]) => ({ 'backup-type': t, 'backup-id': id, 'backup-time': Math.floor(ts / 1000), verification: { state: 'ok' }, size: 1 }));
const pbsSrv = https.createServer({ key: KEY, cert: CERT }, (q, s) => {
  const send = (code, data) => { s.writeHead(code, { 'Content-Type': 'application/json' }); s.end(JSON.stringify({ data })); };
  pbsCalls.push(q.headers.authorization);
  if (q.headers.authorization !== 'PBSAPIToken=' + PBS_TOKEN + ':' + PBS_SECRET) return send(401, null);
  if (q.url === '/api2/json/admin/datastore/synology/snapshots') return send(200, SNAPS);
  send(404, null);
});
/* simulierte App: zuerst aus, nach dem Neustart an */
let appSrv = null;
/* Freie Portgruppe je Lauf, damit belegte Ports (z. B. 18190 vom Haus-KI-Entwicklungsserver) nicht stören */
const BASE = Number(process.env.HH_TEST_PORT) || 20000 + Math.floor(Math.random() * 4000) * 10;
const appUp = () => { if (appSrv) return; appSrv = http.createServer((q, s) => { s.writeHead(200); s.end('ok'); }); appSrv.listen(BASE + 7, '127.0.0.1'); };
const appDown = () => new Promise(r => { if (!appSrv) return r(); appSrv.close(() => { appSrv = null; r(); }); appSrv.closeAllConnections && appSrv.closeAllConnections(); });

(async () => {
  await new Promise(r => pve.listen(BASE + 6, '127.0.0.1', r));
  await new Promise(r => pbsSrv.listen(BASE + 5, '127.0.0.1', r));
  const PW = crypto.randomBytes(12).toString('hex');
  const env = Object.assign({}, process.env, { HOMEHUB_DATA: dir, PORT: String(BASE), HOST: '127.0.0.1', HOMEHUB_NO_NETCHECK: '1', HOMEHUB_RESTART_FAST: '1', HOMEHUB_HOSTCHECK: '300' });
  fs.writeFileSync(dir + '/init.json', JSON.stringify({ adminUser: 'max', adminName: 'Max', adminPassword: PW, publicUrl: '', trustedProxy: '', upstreams: {} }));
  execSync('node cli.js init "' + dir + '/init.json"', { env, cwd: __dirname });
  /* Einrichtung wie auf dem Host: Geheimnis + CA über die Standardeingabe */
  let out = execSync('node cli.js set-proxmox https://127.0.0.1:' + (BASE + 6) + ' ' + TOKEN + ' 108,109', { env, cwd: __dirname, input: SECRET + '\n' + CERT }).toString();
  ok('CLI set-proxmox speichert die Anbindung', /gespeichert/.test(out) && /108, 109/.test(out));
  const stored = JSON.parse(fs.readFileSync(dir + '/data.json', 'utf8'));
  ok('Geheimnis nicht im Klartext in data.json', !JSON.stringify(stored).includes(SECRET));
  out = execSync('node cli.js set-pbs https://127.0.0.1:' + (BASE + 5) + ' ' + PBS_TOKEN + ' synology', { env, cwd: __dirname, input: PBS_SECRET + '\n' + CERT }).toString();
  ok('CLI set-pbs speichert den Backup-Server', /Datastore synology/.test(out) && !fs.readFileSync(dir + '/data.json', 'utf8').includes(PBS_SECRET));
  let badPbs = false; try { execSync('node cli.js set-pbs https://127.0.0.1:' + (BASE + 5) + ' ' + PBS_TOKEN + ' synology', { env, cwd: __dirname, input: 'kein-geheimnis\n', stdio: 'pipe' }); } catch (e) { badPbs = true; }
  ok('CLI set-pbs lehnt Eingabe ohne Geheimnis/Zertifikat ab', badPbs);
  out = execSync('node cli.js set-vm jellyfin qemu:100', { env, cwd: __dirname }).toString();
  ok('CLI set-vm ordnet zu', /Jellyfin: qemu:100/.test(out));
  let prot = false; try { execSync('node cli.js set-vm jellyfin lxc:108', { env, cwd: __dirname, stdio: 'pipe' }); } catch (e) { prot = true; }
  ok('CLI set-vm lehnt geschützte Maschine ab', prot);
  let bad = false; try { execSync('node cli.js set-proxmox https://127.0.0.1:' + (BASE + 6) + ' ' + TOKEN, { env, cwd: __dirname, input: 'kein-geheimnis\n', stdio: 'pipe' }); } catch (e) { bad = true; }
  ok('CLI lehnt fehlendes Geheimnis/CA ab', bad);

  const srv = spawn('node', ['server.js'], { env, cwd: __dirname, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; srv.stdout.on('data', d => { log += d; }); srv.stderr.on('data', d => { log += d; });
  await sleep(1200);
  let cookie = '';
  const api = async (m, p, b) => { const r = await fetch('http://127.0.0.1:' + (BASE + 0) + p, { method: m, headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'HomeHub', cookie }, body: b ? JSON.stringify(b) : undefined });
    const sc = r.headers.get('set-cookie'); if (sc && sc.includes('hh_sid=')) cookie = sc.split(';')[0]; let j = null; try { j = await r.json(); } catch (e) { /* leer */ } return { s: r.status, j }; };
  try {
    await api('POST', '/api/login', { username: 'max', password: PW });
    let r = await api('GET', '/api/admin/proxmox');
    ok('Proxmox: verbunden, geschützte Maschine ausgeblendet', r.j.ok === true && r.j.machines.length === 2 && !r.j.machines.some(m => m.vmid === 108));
    const m100 = r.j.machines.find(m => m.key === 'qemu:100'), m101 = r.j.machines.find(m => m.key === 'lxc:101');
    ok('Maschinenliste: Neustart-Freigabe erkannt', m100.power === true && m101.power === false && /acl modify \/vms\/101 .*HomeHubPower/.test(m101.grant));
    /* Sicherungen und Speicher */
    let hsl = (await api('GET', '/api/statuslight')).j;
    const keys = hsl.reasons.map(x => x.key + '=' + x.level).sort().join(' ');
    ok('Statuslicht: Sicherung 101 überfällig, pbs voll (Rot), nfs weg, Platte CT 101 voll', keys === 'backup:lxc:101=warn disk:lxc:101=err storage:nfs=warn storage:pbs=err', keys);
    ok('Container-Platten im Warum-Panel (vollste zuerst)', hsl.host.guests.length === 2 && hsl.host.guests[0].key === 'lxc:101');
    ok('Sicherungen kommen vom Backup-Server (PBS-Token-Format)', pbsCalls.length > 0 && pbsCalls.every(a => a === 'PBSAPIToken=' + PBS_TOKEN + ':' + PBS_SECRET) && !calls.some(c => /\/content$/.test(c)));
    ok('Statuslicht: Sicherungen im Warum-Panel (ohne gelöschte Maschine, mit Host)', hsl.host && hsl.host.backups.length === 3 && hsl.host.backups.find(b => b.key === 'qemu:100').planText === 'wöchentlich' &&
      hsl.host.backups.find(b => b.key === 'host:homeserver-config').label === 'Host homeserver-config', hsl.host && JSON.stringify(hsl.host.backups.map(b => b.key)));
    ok('Proxmox-Seite: Speicher und Sicherungen', (r.j.host && r.j.host.storages.length === 3) || ((await api('GET', '/api/admin/proxmox')).j.host || {}).storages.length === 3);
    r = await api('PUT', '/api/admin/statuslight', { interval: 30, fails: 3, certWarnDays: 14, certErrDays: 3, storageWarnPct: 90, storageErrPct: 80 });
    ok('Speicher-Schwellen werden geprüft', r.s === 400 && /Speicher/.test(r.j.error));
    r = await api('PUT', '/api/admin/statuslight', { interval: 30, fails: 3, certWarnDays: 14, certErrDays: 3, storageWarnPct: 90, storageErrPct: 97 });
    hsl = (await api('GET', '/api/statuslight')).j;
    ok('Speicher-Schwelle 97 %: pbs (96 %) nur noch Bernstein', r.s === 200 && hsl.reasons.find(x => x.key === 'storage:pbs').level === 'warn');
    await api('POST', '/api/statuslight/ack', { key: 'storage:nfs', reason: 'off', duration: 'up' });
    ok('Speicher quittierbar', (await api('GET', '/api/statuslight')).j.reasons.find(x => x.key === 'storage:nfs').paused === true);
    const me = (await api('GET', '/api/me')).j;
    await api('PUT', '/api/admin/config', { apps: me.apps.filter(a => a.id === 'jellyfin').map(a => Object.assign({}, a, { url: 'http://127.0.0.1:' + (BASE + 7), upstream: '', vm: 'qemu:100', api: { type: 'status' } })) });
    ok('Zuordnung gespeichert', (await api('GET', '/api/me')).j.apps[0].vm === 'qemu:100');
    r = await api('POST', '/api/admin/restart', { app: 'jellyfin' });
    ok('Neustart nur bei Störung', r.s === 400 && /nicht gestört/.test(r.j.error));
    for (let i = 0; i < 3; i++) await api('GET', '/api/statuslight?fresh=1');
    ok('App ist gestört', (await api('GET', '/api/statuslight')).j.reasons.some(x => x.key === 'app:jellyfin'));

    /* 1) sauber -> Dienst kommt zurück */
    r = await api('POST', '/api/admin/restart', { app: 'jellyfin' });
    ok('Neustart gestartet', r.s === 200 && r.j.phase === 'run');
    const sl = (await api('GET', '/api/statuslight')).j;
    ok('während des Neustarts pausiert (kein Rot/Push)', sl.reasons.find(x => x.key === 'app:jellyfin').paused === true && !sl.reasons.some(x => x.kind === 'app' && !x.paused));
    r = await api('POST', '/api/admin/restart', { app: 'jellyfin' }); ok('kein zweiter Neustart gleichzeitig', r.s === 400);
    let job; for (let i = 0; i < 60; i++) { await sleep(150); job = (await api('GET', '/api/admin/restart/jellyfin')).j.job; if (job.ended) break; }
    ok('sauberer Neustart: Dienst läuft wieder', job.phase === 'ok' && job.mode === 'sauber' && job.steps.map(s => s.key).join() === 'req,boot,svc' && job.steps.every(s => s.state === 'done'));
    ok('Proxmox-Aufruf reboot', calls.some(c => /POST .*qemu\/100\/status\/reboot/.test(c)));
    ok('Protokoll geschrieben', (await api('GET', '/api/admin/proxmox')).j.log[0].result === 'ok');

    /* 2) sauber hängt -> hart (mit Bestätigung) */
    await appDown(); mode = 'hang';
    for (let i = 0; i < 3; i++) await api('GET', '/api/statuslight?fresh=1');
    await sleep(2600);   /* Abkühlzeit (verkürzt) */
    r = await api('POST', '/api/admin/restart', { app: 'jellyfin' }); ok('zweiter Neustart gestartet', r.s === 200);
    for (let i = 0; i < 80; i++) { await sleep(150); job = (await api('GET', '/api/admin/restart/jellyfin')).j.job; if (job.ended) break; }
    ok('hängt: Phase stuck mit Hinweis', job.phase === 'stuck' && /reagiert nicht/.test(job.message));
    r = await api('POST', '/api/admin/restart', { app: 'jellyfin', mode: 'hard' }); ok('hart ohne Bestätigung -> 400', r.s === 400);
    mode = 'ok-hard';
    r = await api('POST', '/api/admin/restart', { app: 'jellyfin', mode: 'hard', confirm: true }); ok('hart mit Bestätigung gestartet', r.s === 200);
    for (let i = 0; i < 80; i++) { await sleep(150); job = (await api('GET', '/api/admin/restart/jellyfin')).j.job; if (job.ended) break; }
    ok('hart: aus + ein, Dienst läuft', job.phase === 'ok' && job.mode === 'sauber → hart' && ['stop', 'start', 'svc'].every(k => job.steps.some(s => s.key === k)));

    /* 3) Dienst kommt nicht zurück */
    await appDown(); mode = 'svcdown';
    for (let i = 0; i < 3; i++) await api('GET', '/api/statuslight?fresh=1');
    await sleep(2600);
    r = await api('POST', '/api/admin/restart', { app: 'jellyfin', mode: 'hard', confirm: true });
    for (let i = 0; i < 120; i++) { await sleep(150); job = (await api('GET', '/api/admin/restart/jellyfin')).j.job; if (job.ended) break; }
    ok('Maschine läuft, Dienst nicht: Hinweis auf Anmeldung/Konsole', job.phase === 'svc-down' && /Anmeldung/.test(job.message));

    /* Rechte und Schutz */
    r = await api('PUT', '/api/admin/config', { apps: [{ id: 'jellyfin', name: 'Jellyfin', url: 'http://127.0.0.1:' + (BASE + 7), vm: 'lxc:108', api: { type: 'status' } }] });
    await sleep(2600);
    r = await api('POST', '/api/admin/restart', { app: 'jellyfin', mode: 'hard', confirm: true });
    ok('geschützte Maschine (Portal) wird abgelehnt', r.s === 400 && /geschützt/.test(r.j.error));
    await api('POST', '/api/admin/users', { name: 'Kind', username: 'kind', password: 'kinderpasswort1' });
    const adm = cookie; cookie = ''; await api('POST', '/api/login', { username: 'kind', password: 'kinderpasswort1' });
    ok('Mitglied darf nicht neu starten', (await api('POST', '/api/admin/restart', { app: 'jellyfin' })).s === 403);
    ok('Mitglied sieht keine Sicherungen/Speicher', !(await api('GET', '/api/statuslight')).j.reasons.some(x => /^(backup|storage)/.test(x.key)));
    cookie = adm;
    /* sichtbar, aber nicht freigegeben -> klare Meldung mit Befehl */
    await api('PUT', '/api/admin/config', { apps: [{ id: 'jellyfin', name: 'Jellyfin', url: 'http://127.0.0.1:' + (BASE + 7), vm: 'lxc:101', api: { type: 'status' } }] });
    r = await api('POST', '/api/admin/restart', { app: 'jellyfin', mode: 'hard', confirm: true });
    ok('nicht freigegebene Maschine: Meldung mit Freigabe-Befehl', r.s === 400 && /nicht zum Neustart freigegeben.*pveum acl modify \/vms\/101/.test(r.j.error), r.j && r.j.error);
    /* falsche CA -> keine Verbindung (Token wird nicht gesendet) */
    execSync('openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj "/CN=fremd" -keyout "' + dir + '/k2.pem" -out "' + dir + '/c2.pem"', { stdio: 'ignore' });
    const other = fs.readFileSync(dir + '/c2.pem', 'utf8');
    const PVEc = require('./proxmox').client({ url: 'https://127.0.0.1:' + (BASE + 6), tokenId: TOKEN, secret: SECRET, ca: other });
    const before = calls.length; let err = '';
    try { await PVEc.machines(); } catch (e) { err = e.message; }
    ok('fremde CA: Verbindung abgelehnt, kein Aufruf erreicht Proxmox', /Zertifikat/.test(err) && calls.length === before);
  } catch (e) { console.log('TESTFEHLER', e); failures++; }
  srv.kill(); pve.close(); pbsSrv.close(); await appDown();
  if (failures) console.log(log.split('\n').slice(-15).join('\n'));
  console.log(failures ? failures + ' Fehler' : 'Alle Neustart-Tests bestanden');
  process.exit(failures ? 1 : 0);
})();
