'use strict';
/* Freie Portgruppe je Lauf (wie test-restart.js), damit parallele Läufe und render-ui.js nicht kollidieren; HH_TEST_PORT setzt sie fest */
const TP = Number(process.env.HH_TEST_PORT) || 20000 + Math.floor(Math.random() * 4000) * 10;
/* Tests: Aktualisierung aus der Oberfläche (update.js, /api/admin/update). Ohne Proxmox, ohne root. */
const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto'), zlib = require('zlib');
const { spawn, execSync } = require('child_process');
const U = require('./update');
let fails = 0;
const ok = (name, cond) => { console.log((cond ? 'OK   ' : 'FAIL ') + name); if (!cond) fails++; };

const T = require('./tools/test-pkg');
const kp = crypto.generateKeyPairSync('ed25519'), other = crypto.generateKeyPairSync('ed25519');
const pub = kp.publicKey.export({ type: 'spki', format: 'pem' });
const pkg = (version, opt) => T.pkg(version, kp, opt);

/* ---- Paketprüfung */
let r = U.check(pkg('2.1.0'), pub, '2.0.0');
ok('Gültiges Paket wird angenommen', r.ok && r.manifest.version === '2.1.0' && r.manifest.changes[0] === 'Neu: Test' && r.checks.every(c => c.ok));
ok('Prüfliste: Signatur, Version, Vollständigkeit, Server', r.checks.map(c => c.title).join('|') === 'Signatur gültig|Version 2.1.0 ist neuer als 2.0.0|Paket vollständig|Server lässt sich laden');
r = U.check(pkg('2.1.0', { key: other }), pub, '2.0.0'); ok('Fremder Schlüssel wird abgelehnt', !r.ok && r.checks[0].title === 'Signatur ungültig' && !r.payload);
r = U.check(pkg('2.1.0', { tamper: true }), pub, '2.0.0'); ok('Ausgetauschte Nutzdaten werden abgelehnt (Prüfsumme)', !r.ok && /beschädigt/.test(r.checks[r.checks.length - 1].title));
r = U.check(pkg('1.9.0'), pub, '2.0.0'); ok('Ältere Version wird abgelehnt', !r.ok && /älter/.test(r.checks[1].title));
r = U.check(pkg('2.0.0'), pub, '2.0.0'); ok('Gleiche Version wird abgelehnt', !r.ok && /bereits installiert/.test(r.checks[1].title));
r = U.check(pkg('2.1.0', { pkgVersion: '2.0.5' }), pub, '2.0.0'); ok('package.json muss zur Manifest-Version passen', !r.ok);
r = U.check(pkg('2.1.0', { evil: true }), pub, '2.0.0'); ok('Pfade mit .. werden abgelehnt', !r.ok && /Unzulässige Pfade/.test(r.checks[r.checks.length - 1].sub));
r = U.check(pkg('2.1.0', { server: 'function (' }), pub, '2.0.0'); ok('Syntaxfehler in server.js wird erkannt', !r.ok && r.checks[r.checks.length - 1].title === 'Server startet nicht');
r = U.check(Buffer.from('kein paket'), pub, '2.0.0'); ok('Beliebige Datei wird abgelehnt', !r.ok);
r = U.check(pkg('2.1.0'), '', '2.0.0'); ok('Ohne Schlüssel: Hinweis „nicht eingerichtet“', !r.ok && /nicht eingerichtet/.test(r.checks[0].title));
ok('Versionsvergleich', U.cmpVer('2.10.0', '2.9.9') === 1 && U.cmpVer('2.0.0', '2.0.0') === 0 && U.cmpVer('1.9.9', '2.0.0') === -1);

/* ---- Echtes Paket aus tools/build-package.sh lesbar (falls gebaut) */
const built = path.join(__dirname, 'dist', 'homehub-' + require('./package.json').version + '.hhpkg');
if (fs.existsSync(built) && fs.existsSync(path.join(__dirname, 'install', 'update-pubkey.pem'))) {
  const x = U.check(fs.readFileSync(built), fs.readFileSync(path.join(__dirname, 'install', 'update-pubkey.pem'), 'utf8'), '0.0.1');
  ok('Gebautes Paket dist/' + path.basename(built) + ' besteht die Prüfung', x.ok);
}

/* ---- Server-Schnittstellen */
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hh-upd-'));
  fs.mkdirSync(path.join(dir, 'updates'));
  fs.writeFileSync(path.join(dir, 'pub.pem'), pub);
  const PW = crypto.randomBytes(12).toString('hex');
  const env = Object.assign({}, process.env, { HOMEHUB_DATA: dir, PORT: String(TP), HOST: '127.0.0.1', HOMEHUB_NO_NETCHECK: '1', HOMEHUB_UPDATE_KEY: path.join(dir, 'pub.pem') });
  fs.writeFileSync(path.join(dir, 'init.json'), JSON.stringify({ adminUser: 'max', adminName: 'Max', adminPassword: PW }));
  execSync('node cli.js init ' + JSON.stringify(path.join(dir, 'init.json')), { env, cwd: __dirname, stdio: 'ignore' });
  const srv = spawn('node', ['server.js'], { env, cwd: __dirname, stdio: 'ignore' });
  const base = 'http://127.0.0.1:'+(TP)+'';
  for (let i = 0; i < 50; i++) { try { if ((await fetch(base + '/healthz')).ok) break; } catch (e) { /* startet */ } await new Promise(r => setTimeout(r, 100)); }
  let cookie = '';
  const call = async (m, p, body, raw) => {
    const r = await fetch(base + p, { method: m, headers: Object.assign({ 'X-Requested-With': 'HomeHub', cookie }, raw ? { 'Content-Type': 'application/octet-stream' } : { 'Content-Type': 'application/json' }), body: raw || (body ? JSON.stringify(body) : undefined) });
    const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    let j = null; try { j = await r.json(); } catch (e) { /* leer */ } return { s: r.status, j };
  };
  try {
    await call('POST', '/api/login', { username: 'max', password: PW });
    let x = await call('GET', '/api/admin/update');
    ok('Stand: Version und eingerichtet', x.s === 200 && x.j.version === require('./package.json').version && x.j.configured && /^[0-9A-F:]+$/.test(x.j.fingerprint));
    const cur = x.j.version, next = cur.replace(/\d+$/, n => String(+n + 1));
    x = await call('POST', '/api/admin/update/apply', { action: 'update' });
    ok('Einspielen ohne Paket wird abgelehnt', x.s === 400);
    x = await call('POST', '/api/admin/update/upload?name=fremd.hhpkg', null, pkg(next, { key: other }));
    ok('Upload mit fremdem Schlüssel: Prüfliste rot, nichts abgelegt', x.s === 200 && x.j.pending === null && !fs.existsSync(path.join(dir, 'updates', 'incoming.hhpkg')));
    x = await call('POST', '/api/admin/update/upload?name=homehub-' + next + '.hhpkg', null, pkg(next));
    ok('Upload gültig: geprüft und abgelegt', x.s === 200 && x.j.pending && x.j.pending.ok && x.j.pending.manifest.version === next && fs.existsSync(path.join(dir, 'updates', 'incoming.hhpkg')));
    ok('Paketdatei nur für das Portal lesbar', process.platform === 'win32' || (fs.statSync(path.join(dir, 'updates', 'incoming.hhpkg')).mode & 0o777) === 0o600);
    x = await call('POST', '/api/admin/update/apply', { action: 'update' });
    const req = JSON.parse(fs.readFileSync(path.join(dir, 'updates', 'request'), 'utf8'));
    ok('Einspielen schreibt den Auftrag für root', x.s === 200 && x.j.requested && req.action === 'update' && req.by === 'Max');
    x = await call('POST', '/api/admin/update/apply', { action: 'update' });
    ok('Doppelter Auftrag wird abgelehnt', x.s === 400 && /läuft bereits/.test(x.j.error));
    fs.rmSync(path.join(dir, 'updates', 'request'));
    x = await call('POST', '/api/admin/update/apply', { action: 'rollback' });
    ok('Zurück ohne Vorversion wird abgelehnt', x.s === 400 || x.j.previous);   /* im Repo gibt es kein src.old */
    const big = Buffer.alloc(U.MAX + 10);
    x = await call('POST', '/api/admin/update/upload', null, big);
    ok('Zu große Datei wird abgelehnt (413)', x.s === 413);
    const jr = await call('GET', '/api/journal?kind=sys');
    ok('Protokoll: Aktualisierung gestartet', jr.j.entries.some(e => e.title === 'Aktualisierung auf ' + next + ' gestartet'));
    /* root meldet das Ergebnis erst, wenn die neue Version schon läuft: Server muss es nachträglich protokollieren */
    fs.writeFileSync(path.join(dir, 'updates', 'status.json'), JSON.stringify({ state: 'ok', action: 'update', by: 'Max', from: cur, to: next, started: Date.now() - 4000, ts: Date.now(), steps: [], message: 'HomeHub ' + next + ' läuft.' }));
    await new Promise(r => setTimeout(r, 6000));
    const jr2 = await call('GET', '/api/journal?kind=sys');
    ok('Protokoll: Ergebnis der Aktualisierung (nachträglich aus status.json)', jr2.j.entries.filter(e => e.title === 'HomeHub auf ' + next + ' aktualisiert').length === 1);
    x = await call('DELETE', '/api/admin/update/upload');
    ok('Paket verwerfen', x.j.pending === null && !fs.existsSync(path.join(dir, 'updates', 'incoming.hhpkg')));
  } finally { srv.kill(); }
  console.log(fails ? fails + ' FEHLER' : 'Alle Aktualisierungs-Tests OK');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
