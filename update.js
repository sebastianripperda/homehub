'use strict';
/* HomeHub aus der Oberfläche aktualisieren (Konzept mockup/konzept-aktualisierung.md, freigegeben 24.12.2026).
   Ohne Fremdpakete.
   - Portal (Benutzer homehub): check() prüft ein hochgeladenes Paket und zeigt das Ergebnis an.
   - root (homehub-update.service, Kopie unter /usr/local/lib/homehub/update.js, nur vom Installer erneuert):
     `node update.js run` liest den Auftrag aus /var/lib/homehub/updates/request, prüft das Paket ERNEUT mit dem
     Schlüssel aus /etc/homehub/update-pubkey.pem, tauscht /opt/homehub aus und kehrt bei einem Fehlstart zurück.
   Paket (.hhpkg): unkomprimiertes tar mit manifest.json, manifest.sig (Ed25519, base64) und payload.tar.gz. */
const fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto'), zlib = require('zlib');
const { execFileSync } = require('child_process');

const MAX = 20 * 1024 * 1024;
const P = {
  upd: '/var/lib/homehub/updates', app: '/opt/homehub', old: '/opt/homehub.old', neu: '/opt/homehub.new', tmp: '/opt/homehub.swap',
  key: '/etc/homehub/update-pubkey.pem'
};

/* ---------------------------------------------------------------- tar lesen (ustar, GNU-Langnamen, pax-Pfade) */
function untar(buf) {
  const out = []; let o = 0, longName = null;
  while (o + 512 <= buf.length) {
    const h = buf.subarray(o, o + 512);
    if (h.every(b => b === 0)) break;
    const str = (a, l) => { const s = h.subarray(a, a + l).toString('utf8'); const z = s.indexOf('\0'); return z >= 0 ? s.slice(0, z) : s; };
    let name = str(0, 100); const prefix = str(345, 155); if (prefix) name = prefix + '/' + name;
    const size = parseInt(str(124, 12).trim() || '0', 8);
    if (!Number.isFinite(size) || size < 0) throw new Error('Ungültiger tar-Kopf');
    const type = h[156] ? String.fromCharCode(h[156]) : '0';
    o += 512;
    const data = buf.subarray(o, o + size);
    o += Math.ceil(size / 512) * 512;
    if (type === 'L') { longName = data.toString('utf8').replace(/\0.*$/s, ''); continue; }
    if (type === 'x') { const m = /\d+ path=([^\n]*)\n/.exec(data.toString('utf8')); if (m) longName = m[1]; continue; }
    if (type === 'g') continue;
    out.push({ name: (longName || name).replace(/^\.\//, ''), type, data });
    longName = null;
  }
  return out;
}

/* ---------------------------------------------------------------- Versionen */
const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;
function cmpVer(a, b) {
  const x = SEMVER.exec(a), y = SEMVER.exec(b); if (!x || !y) return NaN;
  for (let i = 1; i <= 3; i++) { const d = +x[i] - +y[i]; if (d) return d > 0 ? 1 : -1; }
  return 0;
}
const versionAt = dir => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).version || ''; } catch (e) { return ''; } };
const sha256 = b => crypto.createHash('sha256').update(b).digest('hex');
const fingerprint = pem => { try { const der = crypto.createPublicKey(pem).export({ type: 'spki', format: 'der' }); return sha256(der).slice(0, 16).match(/../g).join(':').toUpperCase(); } catch (e) { return ''; } };

/* ---------------------------------------------------------------- Paket prüfen
   Liefert { ok, checks: [{ ok, title, sub }], manifest, payload } – payload nur bei ok. */
function check(buf, pubPem, current) {
  const checks = [], add = (ok, title, sub) => { checks.push({ ok, title, sub: sub || '' }); return ok; };
  const fail = () => ({ ok: false, checks, manifest: null, payload: null });
  if (!buf || buf.length > MAX) { add(false, 'Paket zu groß oder leer', 'Höchstens 20 MB.'); return fail(); }
  let entries;
  try { entries = untar(buf); } catch (e) { add(false, 'Kein gültiges Paket', 'Die Datei ist kein HomeHub-Paket (.hhpkg).'); return fail(); }
  const get = n => entries.find(e => e.name === n && (e.type === '0' || e.type === '\0'));
  const mf = get('manifest.json'), sig = get('manifest.sig'), pl = get('payload.tar.gz');
  if (!mf || !sig || !pl) { add(false, 'Kein gültiges Paket', 'Es fehlen manifest.json, manifest.sig oder payload.tar.gz.'); return fail(); }
  if (!pubPem) { add(false, 'Aktualisierung nicht eingerichtet', 'Der öffentliche Schlüssel fehlt (/etc/homehub/update-pubkey.pem). Einmal homehub-install.sh --update auf dem Proxmox-Host ausführen.'); return fail(); }
  let sigOk = false;
  try { sigOk = crypto.verify(null, mf.data, crypto.createPublicKey(pubPem), Buffer.from(sig.data.toString('utf8').trim(), 'base64')); } catch (e) { sigOk = false; }
  if (!add(sigOk, sigOk ? 'Signatur gültig' : 'Signatur ungültig', sigOk ? 'Schlüssel ' + fingerprint(pubPem) : 'Das Paket stammt nicht vom eingetragenen Schlüssel und wird nicht eingespielt.')) return fail();
  let m;
  try { m = JSON.parse(mf.data.toString('utf8')); } catch (e) { add(false, 'Manifest unlesbar', ''); return fail(); }
  if (m.name !== 'homehub' || !SEMVER.test(m.version || '') || !m.payload || typeof m.payload.sha256 !== 'string') { add(false, 'Manifest unvollständig', 'Name, Version oder Prüfsumme fehlen.'); return fail(); }
  const c = cmpVer(m.version, current);
  if (!add(c > 0, c > 0 ? 'Version ' + m.version + ' ist neuer als ' + current : 'Version ' + m.version + (c === 0 ? ' ist bereits installiert' : ' ist älter als ' + current),
    c > 0 ? (+SEMVER.exec(m.version)[1] > +(SEMVER.exec(current) || [0, 0])[1] ? 'Hauptversion: kann Bisheriges ändern' : 'Neue Funktionen und Fehlerbehebungen') : 'Zurück geht nur über „Vorherige Version“.')) return fail();
  const plOk = sha256(pl.data) === m.payload.sha256 && pl.data.length === m.payload.size;
  let files = [];
  if (plOk) { try { files = untar(zlib.gunzipSync(pl.data)); } catch (e) { files = []; } }
  const srv = files.find(e => e.name === 'server.js'), pkg = files.find(e => e.name === 'package.json');
  let pkgVer = ''; try { pkgVer = JSON.parse(pkg.data.toString('utf8')).version; } catch (e) { /* leer */ }
  const regular = files.filter(e => e.type === '0' || e.type === '\0');
  const bad = files.some(e => e.name.startsWith('/') || e.name.split('/').includes('..') || !['0', '\0', '5'].includes(e.type));
  if (!add(plOk && !!srv && pkgVer === m.version && !bad, plOk && srv && pkgVer === m.version && !bad ? 'Paket vollständig' : 'Paket beschädigt',
    plOk ? (srv ? (pkgVer === m.version ? (bad ? 'Unzulässige Pfade oder Dateiarten im Paket' : regular.length + ' Dateien, Prüfsumme stimmt') : 'package.json nennt ' + (pkgVer || 'keine Version')) : 'server.js fehlt') : 'Prüfsumme stimmt nicht')) return fail();
  /* Syntax von server.js prüfen (ohne es auszuführen) */
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hh-upd-'));
  let syn = '';
  try { fs.writeFileSync(path.join(dir, 'server.js'), srv.data); execFileSync(process.execPath, ['--check', path.join(dir, 'server.js')], { stdio: 'pipe', timeout: 20000 }); }
  catch (e) { syn = String((e.stderr || e.message || '')).split('\n').filter(Boolean).slice(0, 2).join(' '); }
  finally { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { /* egal */ } }
  if (!add(!syn, syn ? 'Server startet nicht' : 'Server lässt sich laden', syn || 'server.js ohne Syntaxfehler')) return fail();
  return { ok: true, checks, manifest: { version: m.version, created: m.created || '', changes: Array.isArray(m.changes) ? m.changes.slice(0, 40).map(x => String(x).slice(0, 300)) : [] }, payload: pl.data };
}

/* ---------------------------------------------------------------- Einspielen (root) */
function readJson(f, def) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return def; } }
function writeJson(f, v) { const t = f + '.tmp'; fs.writeFileSync(t, JSON.stringify(v, null, 1), { mode: 0o644 }); fs.renameSync(t, f); }
const sh = (cmd, args, opt) => execFileSync(cmd, args, Object.assign({ stdio: 'pipe', timeout: 120000 }, opt || {}));
const sleep = ms => new Promise(r => setTimeout(r, ms));
function port() {
  try { const m = /(?:^|\s)PORT=(\d+)/.exec(sh('systemctl', ['show', 'homehub', '-p', 'Environment', '--value']).toString()); if (m) return +m[1]; } catch (e) { /* Standard */ }
  return 8080;
}
async function waitFor(version, ms) {
  const url = 'http://127.0.0.1:' + port() + '/healthz', end = Date.now() + ms;
  while (Date.now() < end) {
    try { const r = await fetch(url, { signal: AbortSignal.timeout(3000) }); const j = await r.json(); if (j && j.ok && j.version === version) return true; } catch (e) { /* startet noch */ }
    await sleep(2000);
  }
  return false;
}
function rmrf(p) { fs.rmSync(p, { recursive: true, force: true }); }

async function run() {
  const reqF = path.join(P.upd, 'request'), stF = path.join(P.upd, 'status.json'), histF = path.join(P.upd, 'history.json'), pkgF = path.join(P.upd, 'incoming.hhpkg');
  if (!fs.existsSync(reqF)) return;
  const req = readJson(reqF, {}); rmrf(reqF);
  const action = req.action === 'rollback' ? 'rollback' : req.action === 'update' ? 'update' : '';
  const by = String(req.by || '').replace(/[^\p{L}\p{N} ._-]/gu, '').slice(0, 40);
  const from = versionAt(P.app);
  const st = { state: 'run', action, by, from, to: '', started: Date.now(), ts: Date.now(), steps: [], message: '' };
  const save = () => { st.ts = Date.now(); writeJson(stF, st); };
  const step = (title, sub) => { st.steps.push({ title, sub: sub || '', state: 'run', t0: Date.now(), t1: 0 }); save(); };
  const done = (state, sub) => { const s = st.steps[st.steps.length - 1]; s.state = state || 'done'; s.t1 = Date.now(); if (sub != null) s.sub = sub; save(); };
  const finish = (state, message) => {
    st.state = state; st.message = message; save();
    const h = readJson(histF, []); h.unshift({ at: st.started, action, from, to: st.to, result: state, by, message }); writeJson(histF, h.slice(0, 10));
    console.log('HomeHub-Aktualisierung: ' + action + ' ' + from + ' -> ' + st.to + ': ' + state + ' ' + message);
  };
  if (!action) { finish('error', 'Unbekannter Auftrag.'); return; }
  try {
    if (action === 'update') {
      step('Paket erneut geprüft', 'Signatur und Prüfsummen (als root)');
      let pub = ''; try { pub = fs.readFileSync(P.key, 'utf8'); } catch (e) { /* fehlt */ }
      let buf = null; try { const s = fs.lstatSync(pkgF); if (s.isFile() && s.size <= MAX) buf = fs.readFileSync(pkgF); } catch (e) { /* fehlt */ }
      const r = check(buf, pub, from);
      if (!r.ok) { const f = r.checks.find(x => !x.ok) || { title: 'Kein Paket gefunden', sub: '' }; done('bad', f.title + (f.sub ? ': ' + f.sub : '')); finish('error', 'Paket abgelehnt: ' + f.title); return; }
      st.to = r.manifest.version; done('done');
      step('Neue Dateien vorbereitet');
      rmrf(P.neu); fs.mkdirSync(P.neu, { mode: 0o755 });
      const tgz = path.join(P.upd, 'payload.verified.tar.gz'); fs.writeFileSync(tgz, r.payload, { mode: 0o600 });
      try { sh('tar', ['-xzf', tgz, '-C', P.neu, '--no-same-owner', '--no-same-permissions']); } finally { rmrf(tgz); }
      sh('chown', ['-R', 'root:root', P.neu]); sh('chmod', ['-R', 'u+rwX,go+rX,go-w', P.neu]);
      sh(process.execPath, ['--check', path.join(P.neu, 'server.js')]);
      if (versionAt(P.neu) !== st.to) throw new Error('Version nach dem Entpacken stimmt nicht');
      done('done', (r.checks.find(x => x.title === 'Paket vollständig') || {}).sub || '');
      step('Alte Version gesichert', from + ' als Vorversion aufbewahrt');
      rmrf(P.old); fs.renameSync(P.app, P.old); fs.renameSync(P.neu, P.app); done('done');
      step('Warte auf HomeHub ' + st.to, 'Neustart, Prüfung alle 2 s');
      sh('systemctl', ['restart', 'homehub']);
      if (await waitFor(st.to, 60000)) { done('done'); rmrf(pkgF); finish('ok', 'HomeHub ' + st.to + ' läuft.'); return; }
      done('bad', 'Keine Antwort mit Version ' + st.to + ' innerhalb von 60 s');
      step('Zurück auf ' + from);
      rmrf(P.neu); fs.renameSync(P.app, P.neu); fs.renameSync(P.old, P.app);
      sh('systemctl', ['restart', 'homehub']);
      const back = await waitFor(from, 60000);
      rmrf(P.neu);
      done(back ? 'done' : 'bad'); finish('rolledback', back ? 'HomeHub ' + st.to + ' startete nicht – zurück auf ' + from + '.' : 'HomeHub ' + st.to + ' startete nicht, und ' + from + ' antwortet ebenfalls nicht. Bitte journalctl -u homehub prüfen.');
      return;
    }
    /* Zurück zur Vorversion: aktuelle und vorherige tauschen */
    const prev = versionAt(P.old);
    if (!prev) { finish('error', 'Es gibt keine vorherige Version.'); return; }
    st.to = prev;
    step('Versionen getauscht', from + ' wird Vorversion, ' + prev + ' wird aktiv');
    rmrf(P.tmp); fs.renameSync(P.app, P.tmp); fs.renameSync(P.old, P.app); fs.renameSync(P.tmp, P.old); done('done');
    step('Warte auf HomeHub ' + prev, 'Neustart, Prüfung alle 2 s');
    sh('systemctl', ['restart', 'homehub']);
    if (await waitFor(prev, 60000)) { done('done'); finish('ok', 'HomeHub ' + prev + ' läuft wieder.'); return; }
    done('bad', 'Keine Antwort innerhalb von 60 s');
    step('Zurück auf ' + from);
    rmrf(P.tmp); fs.renameSync(P.app, P.tmp); fs.renameSync(P.old, P.app); fs.renameSync(P.tmp, P.old);
    sh('systemctl', ['restart', 'homehub']);
    const back = await waitFor(from, 60000); done(back ? 'done' : 'bad');
    finish('rolledback', 'HomeHub ' + prev + ' startete nicht – ' + from + ' bleibt aktiv.');
  } catch (e) {
    const s = st.steps[st.steps.length - 1]; if (s && s.state === 'run') { s.state = 'bad'; s.sub = String(e.message || e).slice(0, 300); }
    /* Halb getauscht? Dann die alte Version wiederherstellen */
    if (!fs.existsSync(path.join(P.app, 'server.js')) && fs.existsSync(path.join(P.old, 'server.js'))) { try { rmrf(P.app); fs.renameSync(P.old, P.app); sh('systemctl', ['restart', 'homehub']); } catch (x) { /* weiter melden */ } }
    rmrf(P.neu);
    finish('error', 'Aktualisierung abgebrochen: ' + String(e.message || e).slice(0, 300));
  }
}

module.exports = { untar, check, cmpVer, versionAt, fingerprint, MAX, P };
if (require.main === module && process.argv[2] === 'run') run().catch(e => { console.error(e); process.exit(1); });
