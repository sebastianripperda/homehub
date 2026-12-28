'use strict';
/* HomeHub - gemeinsame Funktionen: Speicher, Verschluesselung, Passwoerter, HTTP-Client */
const fs = require('fs'), path = require('path'), crypto = require('crypto'), http = require('http'), https = require('https');

const DATA_DIR = process.env.HOMEHUB_DATA || '/var/lib/homehub';
const FILE = path.join(DATA_DIR, 'data.json');
const STATE_FILE = path.join(DATA_DIR, 'knx-state.json');
const KEYF = path.join(DATA_DIR, 'secret.key');

function ensureDir() { fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o750 }); }
function loadKey() {
  ensureDir();
  try { const k = Buffer.from(fs.readFileSync(KEYF, 'utf8').trim(), 'hex'); if (k.length === 32) return k; } catch (e) { /* neu anlegen */ }
  const k = crypto.randomBytes(32);
  fs.writeFileSync(KEYF, k.toString('hex'), { mode: 0o600 });
  return k;
}
const KEY = loadKey();

/* Geheimnisse (Tokens) verschluesselt ablegen: AES-256-GCM */
function enc(txt) {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', KEY, iv);
  const b = Buffer.concat([c.update(String(txt), 'utf8'), c.final()]);
  return 'v1:' + Buffer.concat([iv, c.getAuthTag(), b]).toString('base64');
}
function dec(s) {
  if (!s) return '';
  try {
    const b = Buffer.from(String(s).slice(3), 'base64');
    const d = crypto.createDecipheriv('aes-256-gcm', KEY, b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
  } catch (e) { return ''; }
}

/* Passwoerter: scrypt */
function hashPw(pw) {
  const salt = crypto.randomBytes(16);
  return { salt: salt.toString('hex'), hash: crypto.scryptSync(String(pw), salt, 64).toString('hex') };
}
function checkPw(pw, rec) {
  if (!rec || !rec.salt) return false;
  const h = crypto.scryptSync(String(pw), Buffer.from(rec.salt, 'hex'), 64);
  const x = Buffer.from(rec.hash, 'hex');
  return h.length === x.length && crypto.timingSafeEqual(h, x);
}
function newCode() {
  const a = crypto.randomBytes(8).toString('hex').toUpperCase();
  return a.match(/.{4}/g).join('-');
}

/* Daten laden/speichern (atomar) */
function defaults() {
  return {
    version: 1,
    settings: { publicUrl: '', trustedProxies: [], authDomain: '', directUrl: '', cookieSecure: 'auto' },
    users: [],
    apps: [
      { id: 'jellyfin', name: 'Jellyfin', role: 'Mediaserver', desc: 'Filme, Serien und Musik streamen.', color: '#8b5cf6', icon: 'media', url: '', upstream: '', embed: true, api: { type: 'jellyfin' } },
      { id: 'paperless', name: 'Paperless-ngx', role: 'Dokumentenverwaltung', desc: 'Dokumente scannen, ablegen und finden.', color: '#10b981', icon: 'doc', url: '', upstream: '', embed: true, api: { type: 'paperless' } },
      { id: 'vaultwarden', name: 'Vaultwarden', role: 'Passwortmanager', desc: 'Zugangsdaten sicher speichern.', color: '#3b82f6', icon: 'key', url: '', upstream: '', embed: false, api: { type: 'status' } },
      { id: 'hausai', name: 'Haus-KI', role: 'KI-Assistent', desc: 'Fragen stellen, Haus und Dokumente verstehen.', color: '#f59e0b', icon: 'ai', url: '', upstream: '', embed: true, api: { type: 'status' } },
      { id: 'retrohub', name: 'RetroHub', role: 'Spielehub', desc: 'Retro-Spiele direkt im Browser spielen.', color: '#ef4444', icon: 'game', url: '', upstream: '', embed: true, api: { type: 'status' } }
    ],
    conn: {},
    knx: { gw: '', port: 3671, mode: 'tunnel', rooms: [], devices: [] },
    emergency: null
  };
}
function load() {
  ensureDir();
  try {
    const d = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    const def = defaults();
    for (const k of Object.keys(def)) if (d[k] === undefined) d[k] = def[k];
    return d;
  } catch (e) {
    if (e.code !== 'ENOENT') console.error('data.json nicht lesbar:', e.message);
    return defaults();
  }
}
function save(data) {
  ensureDir();
  const tmp = FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 1), { mode: 0o600 });
  fs.renameSync(tmp, FILE);
}

const slug = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9._-]/g, '').slice(0, 32);
const initials = n => { const p = String(n || '?').trim().split(/\s+/); return ((p[0] || '?')[0] + (p.length > 1 ? p[p.length - 1][0] : (p[0][1] || ''))).toUpperCase(); };

/* Einfacher HTTP(S)-Client. Interne Zertifikate werden akzeptiert, weil die Adressen vom Admin kommen. */
function request(url, opt) {
  opt = opt || {};
  return new Promise(resolve => {
    let u;
    try { u = new URL(url); } catch (e) { return resolve({ status: 0, error: 'Ungültige Adresse', ms: 0 }); }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return resolve({ status: 0, error: 'Nur http und https', ms: 0 });
    const t0 = Date.now(), lib = u.protocol === 'https:' ? https : http;
    const body = opt.body == null ? null : (typeof opt.body === 'string' ? opt.body : JSON.stringify(opt.body));
    const headers = Object.assign({ 'User-Agent': 'HomeHub/1.0', 'Accept': 'application/json' }, opt.headers || {});
    if (body != null) { headers['Content-Length'] = Buffer.byteLength(body); if (!headers['Content-Type']) headers['Content-Type'] = 'application/json'; }
    const r = lib.request({ protocol: u.protocol, hostname: u.hostname, port: u.port, path: u.pathname + u.search, method: opt.method || 'GET', headers, rejectUnauthorized: false, timeout: opt.timeout || 5000 }, res => {
      const chunks = []; let size = 0;
      /* opt.raw: Rohdaten als Buffer (z. B. Bilder); opt.max: größere Antworten abbrechen (tooBig) */
      res.on('data', c => {
        size += c.length;
        if (opt.max && size > opt.max) { resolve({ status: res.statusCode, headers: res.headers, tooBig: true, ms: Date.now() - t0 }); res.destroy(); return; }
        if (size < 2e6 || opt.raw) chunks.push(c);
      });
      res.on('end', () => {
        if (opt.raw) return resolve({ status: res.statusCode, headers: res.headers, buf: Buffer.concat(chunks), ms: Date.now() - t0 });
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null; try { json = JSON.parse(text); } catch (e) { /* kein JSON */ }
        resolve({ status: res.statusCode, headers: res.headers, text, json, ms: Date.now() - t0 });
      });
    });
    r.on('timeout', () => { r.destroy(new Error('Zeitüberschreitung')); });
    r.on('error', e => resolve({ status: 0, error: e.code === 'ECONNREFUSED' ? 'Verbindung abgelehnt' : e.code === 'ENOTFOUND' ? 'Name nicht aufgelöst' : (e.message || 'Fehler'), ms: Date.now() - t0 }));
    if (body != null) r.write(body);
    r.end();
  });
}

const sign = s => crypto.createHmac('sha256', KEY).update('sess:' + s).digest('base64url');

module.exports = { sign, DATA_DIR, FILE, STATE_FILE, enc, dec, hashPw, checkPw, newCode, defaults, load, save, slug, initials, request, crypto };
