'use strict';
/* HomeHub - Portal-Server (ohne Fremdpakete, Node.js >= 18) */
const http = require('http'), fs = require('fs'), path = require('path');
const L = require('./lib'), { Knx, parseGA, decodeAuto, describeTelegram } = require('./knx');
const SL = require('./statuslight');
const PUSH = require('./push');
const PVE = require('./proxmox');

const dec = L.dec;
const PORT = +process.env.PORT || 8080, HOST = process.env.HOST || '0.0.0.0';
const PUB = path.join(__dirname, 'public');
const VERSION = require('./package.json').version;   /* einzige Quelle: package.json */
let D = L.load();
const save = () => L.save(D);

/* ------------------------------------------------------------ Hilfen */
const ICONS = ['globe', 'media', 'doc', 'key', 'ai', 'game', 'cam', 'chart', 'book', 'cloud', 'wrench', 'home'];
const TYPES = ['light', 'dimmer', 'blind', 'thermo', 'switch', 'sensor'];   /* sensor: Temperatur oder Helligkeit, nur lesen (seit 2.4.0) */
const API_TYPES = ['status', 'jellyfin', 'paperless', 'generic', 'retrohub'];
const ID_RE = /^[a-z0-9_-]{1,40}$/;
const str = (v, n) => String(v == null ? '' : v).trim().slice(0, n);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
class HttpErr extends Error { constructor(code, msg) { super(msg); this.code = code; } }
const bad = m => new HttpErr(400, m);
const isAdmin = u => u && u.role === 'Admin';
const getUser = id => D.users.find(u => u.id === id);
const getApp = id => D.apps.find(a => a.id === id);
const knxLevel = u => !u ? null : isAdmin(u) ? 'control' : (u.knx === 'view' || u.knx === 'control' ? u.knx : null);
const userRooms = u => isAdmin(u) ? D.knx.rooms.map(r => r.id) : (u.knxRooms || []);
const userApps = u => isAdmin(u) ? D.apps : D.apps.filter(a => (u.apps || []).includes(a.id));
const normUrl = (v, keepEmpty) => {
  v = str(v, 300);
  if (!v) return keepEmpty ? '' : null;
  if (!/^[a-z]+:\/\//i.test(v)) v = 'http://' + v;
  try { const u = new URL(v); if (u.protocol !== 'http:' && u.protocol !== 'https:') return null; return u.href.replace(/\/$/, ''); } catch (e) { return null; }
};
const baseOf = a => a.upstream || a.url;

/* ------------------------------------------------------------ Netz, Sitzungen */
const priv = ip => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|127\.|::1|fe80:|fc|fd)/i.test(ip || '');
const stripV6 = ip => String(ip || '').replace(/^::ffff:/, '');
const peer = req => stripV6(req.socket.remoteAddress);
const trusted = req => (D.settings.trustedProxies || []).includes(peer(req));
const clientIp = req => { if (trusted(req) && req.headers['x-forwarded-for']) return stripV6(String(req.headers['x-forwarded-for']).split(',')[0].trim()); return peer(req); };
const secure = req => D.settings.cookieSecure === true || (D.settings.cookieSecure === 'auto' && trusted(req) && req.headers['x-forwarded-proto'] === 'https');
const isDirect = req => !req.headers['x-forwarded-for'] && priv(peer(req));

const fails = new Map();
function locked(ip) { const f = fails.get(ip); return f && f.until > Date.now(); }
function fail(ip) {
  const f = fails.get(ip) || { n: 0, until: 0, t: Date.now() };
  if (Date.now() - f.t > 600000) { f.n = 0; f.t = Date.now(); }
  f.n++; if (f.n >= 8) { f.until = Date.now() + 600000; f.n = 0; }
  fails.set(ip, f);
}
const ok = ip => fails.delete(ip);

function cookies(req) {
  const o = {};
  for (const p of String(req.headers.cookie || '').split(';')) { const i = p.indexOf('='); if (i > 0) o[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim()); }
  return o;
}
/* Sitzungen: signiertes Cookie (uid|notfall|ablauf|sv|sid) + Eintrag in D.sessions (Gerät, zuletzt aktiv).
   Ein Gerät abmelden = Eintrag löschen. Cookies ohne sid (vor 19.12.2026) gelten bis zum Ablauf, /api/me stellt sie um. */
const SESSION_DAYS = { em: 2 / 24, app: 90, web: 14 };
let sessTimer = null;
const sessDirty = () => { clearTimeout(sessTimer); sessTimer = setTimeout(save, 5000); };
function uaLabel(req) {
  const ua = String(req.headers['user-agent'] || '');
  const dev = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? (/Mobile/.test(ua) ? 'Android-Handy' : 'Android-Tablet') :
    /Windows/.test(ua) ? 'Windows-PC' : /Macintosh/.test(ua) ? 'Mac' : /CrOS/.test(ua) ? 'Chromebook' : /Linux/.test(ua) ? 'Linux-PC' : 'Gerät';
  const br = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /(Chrome|CriOS)\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  return dev + ' · ' + br;
}
function makeSession(u, em, opt) {
  opt = opt || {};
  D.sessions = D.sessions || {};
  const sid = opt.sid || L.crypto.randomBytes(12).toString('base64url');
  const prev = D.sessions[sid];
  const app = opt.app != null ? !!opt.app : !!(prev && prev.app);
  const days = em ? SESSION_DAYS.em : app ? SESSION_DAYS.app : SESSION_DAYS.web;
  const exp = Date.now() + days * 86400e3;
  D.sessions[sid] = Object.assign(prev || { created: Date.now(), ua: opt.ua || '', em: !!em }, { uid: u.id, sv: u.sv || 0, exp, last: Date.now(), app });
  sessDirty();
  const p = [u.id, em ? 1 : 0, exp, u.sv || 0, sid].join('|');
  return { token: Buffer.from(p).toString('base64url') + '.' + L.sign(p), maxAge: Math.round(days * 86400) };
}
function issue(ctx, u, em, opt) { const t = makeSession(u, em, opt); setCookie(ctx.res, ctx.req, t.token, t.maxAge); return t; }
const sessId = sid => L.crypto.createHash('sha256').update('s:' + sid).digest('base64url').slice(0, 16);
function dropSession(sid) { if (D.sessions) delete D.sessions[sid]; if (D.pushSubs) delete D.pushSubs[sid]; }
function pruneSessions() {
  const now = Date.now(); let n = 0;
  for (const [sid, r] of Object.entries(D.sessions || {})) { const u = getUser(r.uid); if (r.exp < now || !u || (u.sv || 0) !== r.sv) { dropSession(sid); n++; } }
  for (const sid of Object.keys(D.pushSubs || {})) if (!(D.sessions || {})[sid]) { delete D.pushSubs[sid]; n++; }
  if (n) save();
}
setInterval(pruneSessions, 6 * 3600e3).unref();
function readSession(req) {
  const c = cookies(req).hh_sid; if (!c) return null;
  const [b, sig] = c.split('.'); if (!b || !sig) return null;
  const p = Buffer.from(b, 'base64url').toString();
  const good = L.sign(p);
  if (good.length !== sig.length || !L.crypto.timingSafeEqual(Buffer.from(good), Buffer.from(sig))) return null;
  const [uid, em, exp, sv, sid] = p.split('|');
  if (+exp < Date.now()) return null;
  const u = getUser(uid);
  if (!u || (u.sv || 0) !== +sv) return null;
  if (em === '1' && !isAdmin(u)) return null;
  if (sid) {
    const r = D.sessions && D.sessions[sid];
    if (!r || r.uid !== uid) return null;   /* abgemeldet (Gerät entfernt) */
    if (Date.now() - (r.last || 0) > 300000) { r.last = Date.now(); sessDirty(); }
  }
  return { user: u, em: em === '1', sid: sid || '' };
}
/* Anmelde-Domain (z. B. "beispiel.de"): Ist sie gesetzt und laeuft die Anfrage ueber einen Host dieser
   Domain, gilt das Sitzungs-Cookie fuer alle Subdomains. Caddy fragt dann per forward_auth bei
   /api/auth/verify nach, ob jemand angemeldet ist (gemeinsame Anmeldung fuer alle Anwendungen). */
const authDomain = () => D.settings.authDomain || '';
const reqHost = req => String(req.headers.host || '').toLowerCase().replace(/:\d+$/, '');
const underDomain = (host, d) => !!d && (host === d || host.endsWith('.' + d));
const isDomainName = d => /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/.test(d);
function setCookie(res, req, val, maxAge) {
  const base = ['hh_sid=' + encodeURIComponent(val), 'Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=' + maxAge];
  if (secure(req)) base.push('Secure');
  const d = authDomain();
  if (!underDomain(reqHost(req), d)) { res.setHeader('Set-Cookie', base.join('; ')); return; }
  /* Domain-Cookie setzen und ein evtl. altes Host-Cookie gleichen Namens loeschen,
     sonst schickt der Browser zwei hh_sid und die Pruefung ist nicht eindeutig. */
  const old = ['hh_sid=', 'Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=0'];
  if (secure(req)) old.push('Secure');
  res.setHeader('Set-Cookie', [base.concat('Domain=' + d).join('; '), old.join('; ')]);
}

/* ------------------------------------------------------------ Status der Dienste */
const status = {};
async function checkApp(a) {
  const base = baseOf(a);
  if (!base) { status[a.id] = { ok: false, ms: 0, ts: Date.now(), err: 'Keine Adresse' }; return; }
  /* RetroHub: nginx liefert die Startseite auch, wenn der Server dahinter abgestürzt ist – deshalb /api/health (öffentlich, ohne Schlüssel) */
  const probe = rhProbe(a) || base;
  const r = await L.request(probe, { timeout: 4000, headers: { Accept: '*/*' } });
  const cur = getApp(a.id); if (!cur || baseOf(cur) !== base) return; /* Adresse inzwischen geaendert: Ergebnis verwerfen */
  const ok = r.status > 0 && r.status < 500, now = Date.now();
  status[a.id] = { ok, ms: r.ms, ts: now, err: r.error || (ok ? '' : (probe !== base ? '/api/health: ' : '') + 'HTTP ' + r.status), noFrame: ok && !a.upstream && probe === base && frameBlocked(r.headers) };
  const prev = appState[a.id] && appState[a.id].base === base ? appState[a.id] : null; /* neue Adresse: Zaehler neu */
  appState[a.id] = Object.assign(SL.track(prev, ok, now, slCfg().fails), { err: status[a.id].err, base });
  notifyStatus();
}
/* Je App hoechstens eine Pruefung gleichzeitig (je Adresse). Eine haengende App blockiert so
   nicht die Pruefung der anderen, und nach einer Adressaenderung wird sofort neu geprueft. */
/* Externe Seiten (ohne interne Adresse, nicht hinter dem eigenen Proxy) verbieten oft die Einbettung,
   z. B. Google mit X-Frame-Options: SAMEORIGIN. Dann oeffnet die Oberflaeche sie im neuen Tab statt
   einen leeren Rahmen zu zeigen. (Bei Apps hinter dem Proxy entfernt Caddy diese Header.) */
function frameBlocked(h) {
  if (!h) return false;
  if (/^\s*(deny|sameorigin)/i.test(String(h['x-frame-options'] || ''))) return true;
  const fa = /frame-ancestors([^;]*)/i.exec(String(h['content-security-policy'] || ''));
  if (!fa) return false;
  const src = fa[1].trim().split(/\s+/);
  const portal = (() => { try { return new URL(D.settings.publicUrl).host; } catch (e) { return ''; } })();
  return !src.some(x => x === '*' || (portal && x.replace(/^https?:\/\//, '').replace(/\/$/, '') === portal));
}
let lastCheck = 0;
const inflight = new Map();
function checkOne(a) {
  const k = a.id + ' ' + baseOf(a);
  if (!inflight.has(k)) inflight.set(k, checkApp(a).catch(() => {}).finally(() => inflight.delete(k)));
  return inflight.get(k);
}
function checkAll(force) {
  if (!force && Date.now() - lastCheck < 3000) return Promise.all([...inflight.values()]);
  lastCheck = Date.now();
  return Promise.all(D.apps.map(checkOne));
}
let checkTimer = null;
function scheduleChecks() { clearInterval(checkTimer); checkTimer = setInterval(() => checkAll(true), slCfg().interval * 1000); checkTimer.unref(); }

/* ------------------------------------------------------------ Statuslicht */
const appState = {};            /* id -> { fails, down, since, err } (3 Fehlversuche bis gestoert) */
let knxDownSince = 0, certs = [], proxyState = null;
const slCfg = () => Object.assign({}, SL.DEFAULTS, D.settings.statuslight || {});
scheduleChecks();
const knxConfigured = () => !!D.knx.gw;
function slTick() {
  if (!knxConfigured() || knx.ok) knxDownSince = 0; else if (!knxDownSince) knxDownSince = Date.now();
  notifyStatus(); notifyKnx();
}
setInterval(slTick, 5000).unref();
const slHosts = () => {
  const h = new Set();
  for (const u of [D.settings.publicUrl].concat(D.apps.map(a => a.url))) { try { const x = new URL(u); if (x.protocol === 'https:') h.add(x.host); } catch (e) { /* leer */ } }
  return [...h];
};
async function checkCerts() {
  certs = await Promise.all(slHosts().map(h => { const [host, port] = h.split(':'); return SL.certInfo(host, +port || 443, 5000).then(c => Object.assign(c, { host: h })); }));
}
async function checkProxy() {
  if (!D.settings.publicUrl) { proxyState = null; return; }
  const r = await L.request(D.settings.publicUrl + '/healthz', { timeout: 5000 });
  proxyState = Object.assign(SL.track(proxyState, r.status === 200, Date.now(), slCfg().fails), { err: r.error || (r.status === 200 ? '' : 'HTTP ' + r.status) });
}
if (!process.env.HOMEHUB_NO_NETCHECK) {
  setTimeout(() => { checkCerts().catch(() => {}); checkProxy().catch(() => {}); }, 3000).unref();
  setInterval(() => checkCerts().catch(() => {}), 6 * 3600000).unref();
  setInterval(() => checkProxy().catch(() => {}), 300000).unref();
}
/* Proxmox: Sicherungen und Speicher (alle 15 min, nur wenn eingerichtet) – mockup/konzept-hoststatus.md */
let hostState = null;
/* /access/permissions: Wert 1 = vererbt, 0 = nur genau dieser Pfad (Recht vorhanden!) */
const canPower = (perms, vmid) => { const has = (p, inherit) => !!perms[p] && 'VM.PowerMgmt' in perms[p] && (!inherit || perms[p]['VM.PowerMgmt'] === 1);
  return has('/vms/' + vmid, false) || has('/vms', true) || has('/', true); };
async function checkHost() {
  const c = pveClient(); if (!c) { hostState = null; return; }
  const now = Date.now(), prev = hostState || {};
  try {
    const [ms, sts] = await Promise.all([c.machines(), c.storages()]);
    const seen = new Map(), storages = [];
    for (const s of sts) {
      if (seen.has(s.id)) continue; seen.set(s.id, 1);
      const old = (prev.storages || []).find(x => x.id === s.id);
      const bad = !s.active || s.usedPct >= slCfg().storageWarnPct;
      storages.push(Object.assign(s, { since: bad ? (old && old.since) || now : 0 }));
    }
    /* Sicherungen: bevorzugt vom Backup-Server (lesender Token); sonst aus den Proxmox-Speichern
       (dort nur sichtbar, wenn der Token Sicherungen auch anlegen/löschen dürfte – absichtlich nicht vergeben) */
    const all = [], pb = pbsClient();
    let pbs = null;
    if (pb) {
      try {
        for (const x of await pb.snapshots()) all.push({ key: x.type === 'ct' ? 'lxc:' + x.id : x.type === 'vm' ? 'qemu:' + x.id : 'host:' + x.id, ctime: x.time, verify: x.verify });
        pbs = { ok: true, lastOk: now, err: '' };
      } catch (e) { pbs = { ok: false, lastOk: (prev.pbs && prev.pbs.lastOk) || now, err: e.message }; }
    } else {
      for (const s of storages.filter(x => x.active && /backup/.test(x.content))) {
        try { for (const b of await c.backups(s.node, s.id)) all.push({ key: null, vmid: b.vmid, ctime: b.ctime, verify: b.verify }); } catch (e) { s.err = e.message; }
      }
      for (const b of all) { const m = ms.find(x => x.vmid === b.vmid); b.key = m ? m.key : null; }
    }
    const groups = new Map();
    for (const b of all) if (b.key) (groups.get(b.key) || groups.set(b.key, []).get(b.key)).push(b);
    let backups = [];
    for (const [key, list] of groups) {
      const [type, id] = key.split(':'), m = ms.find(x => x.key === key);
      if (type !== 'host' && !m) continue;            /* Sicherungen gelöschter Maschinen zählen nicht */
      list.sort((a, b) => a.ctime - b.ctime);
      const last = list[list.length - 1];
      backups.push({ key, vmid: m ? m.vmid : 0, type, name: m ? m.name : id, label: type === 'host' ? 'Host ' + id : (type === 'qemu' ? 'VM ' : 'CT ') + id + ' ' + m.name,
        last: last.ctime, count: list.length, plan: SL.backupPlan(list.map(b => b.ctime)), verify: last.verify });
    }
    if (pbs && !pbs.ok) backups = prev.backups || [];     /* Backup-Server kurz weg: letzten Stand behalten */
    backups.sort((a, b) => (a.type === 'host') - (b.type === 'host') || a.vmid - b.vmid);
    const guests = ms.filter(m => m.type === 'lxc' && m.status === 'running' && m.maxdisk > 0).map(m => {
      const usedPct = 100 * m.disk / m.maxdisk, old = (prev.guests || []).find(x => x.key === m.key);
      return { key: m.key, label: 'CT ' + m.vmid + ' ' + m.name, usedPct, used: m.disk, total: m.maxdisk, since: usedPct >= slCfg().storageWarnPct ? (old && old.since) || now : 0 };
    }).sort((a, b) => b.usedPct - a.usedPct);
    hostState = { ok: true, checked: now, lastOk: now, err: '', storages, backups, pbs, guests };
  } catch (e) {
    hostState = Object.assign({}, prev, { ok: false, checked: now, err: e.message, lastOk: prev.lastOk || now });
  }
  notifyStatus();
}
if (!process.env.HOMEHUB_NO_NETCHECK || process.env.HOMEHUB_HOSTCHECK) {
  setTimeout(() => checkHost().catch(() => {}), +process.env.HOMEHUB_HOSTCHECK || 5000).unref();
  setInterval(() => checkHost().catch(() => {}), 15 * 60000).unref();
}
/* Kurzfassung der Gateway-Störung für Mitglieder (ohne Adresse); Admins sehen knx.lastErr mit Hinweis */
const KNX_DIAG = { busy: 'alle Tunnelplätze des Gateways belegt', unreachable: 'Gateway im Netz nicht erreichbar', noservice: 'Gateway erreichbar, KNX-Dienst antwortet nicht',
  noack: 'Gateway bestätigt keine Telegramme', bus: 'Gateway ohne Verbindung zum KNX-Bus', lost: 'Verbindung zum Gateway abgebrochen', refused: 'Gateway lehnt die Verbindung ab', net: 'Netzwerkfehler' };
const knxErrFor = admin => knx.ok || !knx.diag ? '' : admin ? knx.lastErr : (KNX_DIAG[knx.diag] || '');
function statuslightFor(u) {
  const now = Date.now(), admin = isAdmin(u);
  D.acks = D.acks || {};
  const all = SL.evaluate({ now, admin: true, apps: D.apps, appState, knx: { configured: knxConfigured(), ok: knx.ok, downSince: knxDownSince }, certs, proxy: proxyState, host: hostState, rh: rhSlInput(D.apps), acks: D.acks, cfg: slCfg() });
  if (SL.pruneAcks(D.acks, new Set(all.reasons.map(r => r.key)), now)) save();
  const r = SL.evaluate({ now, admin, apps: userApps(u), appState, knx: knxLevel(u) ? { configured: knxConfigured(), ok: knx.ok, downSince: knxDownSince, err: knxErrFor(admin), diag: knx.ok ? '' : knx.diag } : null,
    certs, proxy: admin ? proxyState : (proxyState && proxyState.down ? proxyState : null), host: admin ? hostState : null, rh: admin ? rhSlInput(userApps(u)) : null, acks: D.acks, cfg: slCfg() });
  /* Zusatzangaben fuer das „Warum?“-Panel (auch wenn alles laeuft) */
  r.interval = slCfg().interval;
  /* RetroHub: offene Zeit-Anfragen für dieses Elternteil (Admins: alle), Admins zusätzlich den letzten Abruf */
  r.rhReq = rhReqFor(u);
  if (admin) r.rh = rhInfo(userApps(u));
  r.knx = knxLevel(u) && knxConfigured() ? { ok: knx.ok, since: knxDownSince, devices: D.knx.devices.length, gw: admin ? D.knx.gw : '', err: knxErrFor(admin), diag: knx.ok ? '' : knx.diag } : null;
  if (admin) {
    r.certs = certs.map(c => ({ host: c.host, validTo: c.validTo, err: c.err }));
    r.proxy = proxyState ? { down: proxyState.down, err: proxyState.err, since: proxyState.since } : null;
    if (hostState) r.host = { ok: hostState.ok, checked: hostState.checked, err: hostState.err, pbs: hostState.pbs ? { ok: hostState.pbs.ok, err: hostState.pbs.err } : null,
      storages: (hostState.storages || []).map(s => ({ id: s.id, type: s.type, active: s.active, usedPct: Math.round(s.usedPct * 10) / 10, used: s.used, total: s.total })),
      guests: (hostState.guests || []).map(g => ({ key: g.key, label: g.label, usedPct: Math.round(g.usedPct * 10) / 10, used: g.used, total: g.total })),
      backups: (hostState.backups || []).map(b => ({ key: b.key, label: b.label, last: b.last, count: b.count, plan: b.plan, planText: SL.planText(b.plan), verify: b.verify })) };
  }
  return r;
}

/* ------------------------------------------------------------ KNX */
const knx = new Knx();
let knxState = {};
try { knxState = JSON.parse(fs.readFileSync(L.STATE_FILE, 'utf8')); } catch (e) { knxState = {}; }
for (const s of Object.values(knxState)) if (s && typeof s === 'object') delete s.fb;
let stTimer = null;
function saveState() { noteStates(); hintEvalSoon(); notifyKnx(); clearTimeout(stTimer); stTimer = setTimeout(() => { try { fs.writeFileSync(L.STATE_FILE, JSON.stringify(knxState), { mode: 0o600 }); } catch (e) { /* ignorieren */ } }, 2000); }
const knxLog = [];
const logAdd = e => { e.t = Date.now(); knxLog.push(e); if (knxLog.length > 200) knxLog.shift(); };
/* ------------------------------------------------------------ Protokoll (Mockup protokoll.html, freigegeben 24.12.2026)
   Eine Zeile JSON je Eintrag in journal.jsonl (0600), 30 Tage bzw. höchstens 50.000 Einträge.
   k: 'haus' (Schalten, für Mitglieder ihrer Räume sichtbar) | 'sys' (nur Admins). who: Benutzer-ID | 'bus' | 'system'.
   Keine Passwörter, Tokens oder Sitzungsdaten; IP nur bei Fehlversuchen. */
const JOURNAL_FILE = path.join(L.DATA_DIR, 'journal.jsonl');
const J_DAYS = 30, J_MAX = 50000;
let journal = [];
function journalLoad() {
  try {
    journal = fs.readFileSync(JOURNAL_FILE, 'utf8').split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch (e) { return null; } }).filter(e => e && e.t);
  } catch (e) { journal = []; }
  journalPrune();
}
function journalPrune() {
  const min = Date.now() - J_DAYS * 86400000, n = journal.length;
  journal = journal.filter(e => e.t >= min);
  if (journal.length > J_MAX) journal = journal.slice(-J_MAX);
  if (journal.length === n && n) return;
  try { const tmp = JOURNAL_FILE + '.tmp'; fs.writeFileSync(tmp, journal.map(e => JSON.stringify(e)).join('\n') + (journal.length ? '\n' : ''), { mode: 0o600 }); fs.renameSync(tmp, JOURNAL_FILE); } catch (e) { /* ignorieren */ }
}
function jAdd(e) {
  e.t = e.t || Date.now();
  for (const f of ['title', 'sub', 'src']) e[f] = str(e[f], 200);
  journal.push(e);
  if (journal.length > J_MAX + 1000) journalPrune();
  try { fs.appendFileSync(JOURNAL_FILE, JSON.stringify(e) + '\n', { mode: 0o600 }); } catch (err) { /* ignorieren */ }
  notifyJournal();
}
const roomName = id => (D.knx.rooms.find(r => r.id === id) || { name: id }).name;
const roomsText = ids => ids.map(roomName).join(', ');
const VIA = ['Handy', 'PC', 'Tablet'];
const viaOf = ctx => VIA.includes(ctx.body.via) ? ctx.body.via : '';
const actor = ctx => ctx.sess && ctx.sess.svc ? ctx.sess.svc + ' · ' + (ctx.user.name || ctx.user.username) : (ctx.user.name || ctx.user.username) + (viaOf(ctx) ? ' · ' + viaOf(ctx) : '');
const ICO = { light: 'bulb', dimmer: 'bulb', switch: 'power', blind: 'blind', thermo: 'thermo' };
/* Text für eine Änderung: ch = Änderung wie bei /api/knx/set oder { cmd } */
function changeText(d, ch) {
  if (ch.cmd) return ch.cmd === 'up' ? 'fährt auf' : ch.cmd === 'down' ? 'fährt ab' : 'gestoppt';
  if (d.type === 'thermo' && Number.isFinite(ch.target)) return 'Soll ' + String(ch.target).replace('.', ',') + ' °C';
  if (d.type === 'blind' && Number.isFinite(ch.pos)) return ch.pos >= 100 ? 'geschlossen' : ch.pos <= 0 ? 'geöffnet' : 'auf ' + Math.round(ch.pos) + ' % gefahren';
  if (d.type === 'dimmer' && Number.isFinite(ch.level)) return ch.level > 0 ? 'eingeschaltet · ' + Math.round(ch.level) + ' %' : 'ausgeschaltet';
  if (typeof ch.on === 'boolean') return ch.on ? 'eingeschaltet' : 'ausgeschaltet';
  return 'geändert';
}
const isOnText = t => /eingeschaltet|fährt auf|geöffnet/.test(t);
/* Sammelaktionen (Szene, „Alle aus“) mit gleichem tag werden 3 s gesammelt und als ein Eintrag geschrieben */
const jTags = new Map();
/* ---- Unsichtbare Zustandswechsel für die Schaltstatistik (seit 2.6.0)
   k:'st' {d, on} bzw. {d, pos} bei jeder Änderung; k:'snap' {on:[ids], pos:{id:pos}} nach jedem vollständigen Auslesen.
   Stehen in journal.jsonl (gleiche Aufbewahrung), erscheinen aber nicht in der Protokoll-Liste. */
const STAT_TYPES = new Set(['light', 'dimmer', 'switch', 'blind']);
const lastNoted = new Map();
function jHidden(e) {
  e.t = Date.now(); journal.push(e);
  if (journal.length > J_MAX + 1000) journalPrune();
  try { fs.appendFileSync(JOURNAL_FILE, JSON.stringify(e) + '\n', { mode: 0o600 }); } catch (err) { /* ignorieren */ }
}
const statOf = (d, s) => d.type === 'blind' ? 'p' + Math.round(s.pos || 0) : s.on ? '1' : '0';
function noteStates() {
  if (!knxPolled) return;   /* vor dem ersten vollständigen Auslesen ist der Zustand geraten */
  for (const d of D.knx.devices) {
    if (!STAT_TYPES.has(d.type)) continue;
    const s = knxState[d.id]; if (!s) continue;
    trackOn(d, s);
    const v = statOf(d, s), was = lastNoted.get(d.id);
    if (was === v) continue;
    lastNoted.set(d.id, v);
    jHidden(d.type === 'blind' ? { k: 'st', d: d.id, pos: Math.round(s.pos || 0) } : { k: 'st', d: d.id, on: !!s.on });
  }
}
function noteSnapshot() {
  const on = [], pos = {};
  for (const d of D.knx.devices) {
    if (!STAT_TYPES.has(d.type)) continue;
    const s = knxState[d.id] || {};
    if (d.type === 'blind') pos[d.id] = Math.round(s.pos || 0); else if (s.on) on.push(d.id);
    trackOn(d, s);
    lastNoted.set(d.id, statOf(d, s));
  }
  jHidden({ k: 'snap', on, pos });
}
function jAction(ctx, d, ch) {
  const tag = ctx.body.tag && typeof ctx.body.tag === 'object' ? { id: str(ctx.body.tag.id, 40), label: str(ctx.body.tag.label, 80) } : null;
  if (!tag || !tag.id || !tag.label) {
    const txt = changeText(d, ch);
    return jAdd({ k: 'haus', ic: ICO[d.type] || 'chip', lv: isOnText(txt) ? 'on' : '', title: d.name + ' ' + txt, sub: roomName(d.room), src: actor(ctx), who: ctx.user.id, rooms: [d.room], dev: d.id });
  }
  const key = ctx.user.id + '|' + tag.id;
  let p = jTags.get(key);
  if (!p) { p = { tag, devs: new Set(), rooms: new Set(), src: actor(ctx), who: ctx.user.id, t: Date.now(), timer: null }; jTags.set(key, p); }
  p.devs.add(d.id); p.rooms.add(d.room);
  clearTimeout(p.timer);
  p.timer = setTimeout(() => {
    jTags.delete(key);
    const rooms = [...p.rooms], n = p.devs.size;
    jAdd({ t: p.t, k: 'haus', ic: /Szene/.test(p.tag.label) ? 'play' : /Rollläden|Rollladen/.test(p.tag.label) ? 'blind' : 'bulb', lv: /an\b|auf\b|Szene/.test(p.tag.label) ? 'on' : '',
      title: p.tag.label, sub: roomsText(rooms) + ' · ' + n + (n === 1 ? ' Gerät' : ' Geräte'), src: p.src, who: p.who, rooms });
  }, 3000);
  p.timer.unref();
}
/* Änderungen vom Bus (Taster, Zentralfunktionen): nur echte Zustandswechsel, nicht kurz nach eigenem Befehl;
   gesammelt 4 s nach der letzten Änderung (Rollläden: Endstellung) */
const ownT = new Map(), busPend = new Set();
let busTimer = null;
const OWN_MS = { blind: 120000 };
function busChanged(d) {
  if (!knxPolled || Date.now() - (ownT.get(d.id) || 0) < (OWN_MS[d.type] || 4000)) return;
  busPend.add(d.id); clearTimeout(busTimer);
  busTimer = setTimeout(busFlush, 4000); busTimer.unref();
}
function stateText(d) {
  const s = knxState[d.id] || {};
  if (d.type === 'blind') return changeText(d, { pos: s.pos || 0 });
  if (d.type === 'dimmer') return s.on ? 'eingeschaltet · ' + (s.level || 0) + ' %' : 'ausgeschaltet';
  if (d.type === 'thermo') return changeText(d, { target: s.target });
  return s.on ? 'eingeschaltet' : 'ausgeschaltet';
}
function busFlush() {
  const ds = [...busPend].map(id => D.knx.devices.find(x => x.id === id)).filter(Boolean); busPend.clear();
  if (!ds.length) return;
  if (ds.length <= 3) {
    for (const d of ds) { const txt = stateText(d); jAdd({ k: 'haus', ic: ICO[d.type] || 'chip', lv: isOnText(txt) ? 'on' : '', title: d.name + ' ' + txt, sub: roomName(d.room), src: 'Taster am Bus', who: 'bus', rooms: [d.room], dev: d.id }); }
    return;
  }
  const rooms = [...new Set(ds.map(d => d.room))];
  jAdd({ k: 'haus', ic: 'chip', lv: '', title: ds.length + ' Geräte am Bus geändert', sub: roomsText(rooms) + ' · ' + ds.slice(0, 3).map(d => d.name + ' ' + stateText(d)).join(', ') + (ds.length > 3 ? ' …' : ''), src: 'Taster am Bus', who: 'bus', rooms });
}
/* System */
const jSys = (title, sub, ic, lv, who, src) => jAdd({ k: 'sys', ic, lv: lv || '', title, sub: sub || '', src: src || 'System', who: who || 'system', rooms: [] });
const jFails = new Map();
function jLoginFail(name, ip) {
  const key = name + '|' + ip; let p = jFails.get(key);
  if (!p) { p = { n: 0, t: Date.now(), timer: null }; jFails.set(key, p); }
  p.n++; clearTimeout(p.timer);
  p.timer = setTimeout(() => { jFails.delete(key); jSys('Anmeldung fehlgeschlagen' + (p.n > 1 ? ' (' + p.n + '×)' : ''), 'Benutzer „' + (name || '?') + '“ · ' + ip, 'shield', 'warn'); }, 60000);
  p.timer.unref();
}
journalLoad();
setInterval(journalPrune, 86400000).unref();
const pct = v => Math.round(v * 100 / 255);
const GA_FIELDS = ['ga', 'gaSwitch', 'gaStatus', 'gaSwitchStatus', 'gaTargetStatus', 'gaMove', 'gaStop', 'gaShift'];
const ROLE_FIELDS = { ga: 'ga', switch: 'gaSwitch', status: 'gaStatus', swstatus: 'gaSwitchStatus', tstatus: 'gaTargetStatus', shift: 'gaShift' };
/* Heizung: HomeHub lässt nur 12–26 °C zu (Nutzer 26.12.2026). Sollwertverschiebung (gaShift, DPT 9.002) für Aktoren ohne
   beschreibbaren Sollwert (MDT): Die Verschiebung ist nicht lesbar, deshalb merkt sich HomeHub jede gesendete (s.shift). */
const TH_MIN = 12, TH_MAX = 26, TH_WANT_MS = 120000;
const statusGas = d => [d.gaStatus, d.gaSwitchStatus, d.gaTargetStatus].filter(Boolean);
function initState(d) {
  const s = knxState[d.id] || (knxState[d.id] = {});
  if (d.type === 'light' || d.type === 'switch') { if (typeof s.on !== 'boolean') s.on = false; }
  if (d.type === 'dimmer') { if (typeof s.on !== 'boolean') s.on = false; if (!Number.isFinite(s.level)) s.level = 50; }
  if (d.type === 'blind') { if (!Number.isFinite(s.pos)) s.pos = 0; }
  if (d.type === 'thermo') { if (!Number.isFinite(s.target)) s.target = 21; if (!Number.isFinite(s.cur)) s.cur = null; }
  if (d.type === 'sensor') { if (!Number.isFinite(s.val)) s.val = null; if (!Number.isFinite(s.set)) s.set = null; }
  return s;
}
let gaMap = new Map();
function rebuildKnx() {
  gaMap = new Map();
  for (const d of D.knx.devices) {
    initState(d);
    for (const [role, f] of Object.entries(ROLE_FIELDS)) {
      const ga = d[f]; if (!ga) continue;
      if (!gaMap.has(ga)) gaMap.set(ga, []);
      gaMap.get(ga).push({ d, role });
    }
  }
  for (const id of Object.keys(knxState)) if (!D.knx.devices.some(d => d.id === id)) delete knxState[id];
  knx.configure({ gw: D.knx.gw, port: D.knx.port, mode: D.knx.mode });
}
/* Telegramm auf ein Gerät anwenden; true, wenn es verstanden wurde */
function applyTelegram(d, role, t) {
  const s = initState(d), a = decodeAuto(t);
  if (!a) return false;
  if (d.type === 'light' || d.type === 'switch') {
    if (a.k === 'bool') s.on = a.v; else if (a.k === 'u8') s.on = a.v > 0; else return false;
  } else if (d.type === 'dimmer') {
    if (role === 'switch' || role === 'swstatus') {
      if (a.k === 'bool') { s.on = a.v; if (a.v && !s.level) s.level = 50; } else if (a.k === 'u8') s.on = a.v > 0; else return false;
    } else if (a.k === 'u8') { const p = pct(a.v); s.on = p > 0; if (p > 0) s.level = p; }
    else if (a.k === 'bool') { s.on = a.v; if (a.v && !s.level) s.level = 50; }
    else return false;
  } else if (d.type === 'blind') {
    if (a.k === 'u8') s.pos = pct(a.v); else return false;
  } else if (d.type === 'thermo') {
    if (a.k !== 'f16') return false;
    if (role === 'shift') { s.shift = a.v; return true; }   /* vom Glastaster oder einem anderen Gerät */
    if (role === 'status') s.cur = a.v;
    else {
      /* Nach eigenem Wunschwert: kommt der Soll-Status gekappt zurück, ist die Grenze des Aktors erreicht */
      if (role === 'tstatus' && s.want != null) { if (Date.now() - (s.wantTs || 0) < TH_WANT_MS) s.limit = a.v < s.want - 0.25 ? 'up' : a.v > s.want + 0.25 ? 'down' : null; s.want = null; }
      else if (a.v !== s.target) s.limit = null;
      s.target = a.v;
    }
  } else if (d.type === 'sensor') {
    if (a.k !== 'f16') return false;
    if (role === 'tstatus') { s.set = a.v; s.setTs = Date.now(); } else { s.val = a.v; s.valTs = Date.now(); }
  }
  return true;
}
knx.on('telegram', t => {
  const hits = gaMap.get(t.ga) || [];
  let changed = false;
  if (t.kind !== 'read') {
    for (const { d, role } of hits) {
      const before = JSON.stringify([knxState[d.id] && knxState[d.id].on, knxState[d.id] && knxState[d.id].level, knxState[d.id] && knxState[d.id].pos, knxState[d.id] && knxState[d.id].target]);
      if (!applyTelegram(d, role, t)) continue;
      const s = knxState[d.id]; s.fb = true; s.ts = Date.now(); changed = true;
      if (t.kind === 'write' && JSON.stringify([s.on, s.level, s.pos, s.target]) !== before) busChanged(d);
    }
  }
  logAdd({ dir: 'in', ga: t.ga, kind: t.kind, val: t.kind === 'read' ? '' : describeTelegram(t), dev: [...new Set(hits.map(h => h.d.name))] });
  if (changed) saveState();
});
async function kwrite(ga, kind, val, d, unit) {
  await knx.write(ga, kind, val);
  logAdd({ dir: 'out', ga, kind: 'write', val: kind === 'bool' ? (val ? '1 (Ein)' : '0 (Aus)') : kind === 'u8' ? Math.round(val) + ' (' + pct(val) + ' %)' : unit === 'K' ? (val > 0 ? '+' : '') + val + ' K' : val + ' °C', dev: [d.name] });
}
const readGas = d => { const g = statusGas(d); if (!g.length && d.ga) g.push(d.ga); if ((d.type === 'thermo' || d.type === 'sensor') && d.ga && !g.includes(d.ga)) g.push(d.ga); return g; };
/* Abstand zwischen zwei Leseanfragen beim Auslesen aller Status-Adressen. Der Raspberry-Gateway verschluckte bei 60 ms
   nach dem ersten Verbinden die Bestätigung und hing danach etwa 3 min (24.12.2026). Rund 80 Adressen → etwa 12 s. */
const READ_GAP_MS = 150, READ_START_MS = 1500;
let knxPolled = false;   /* true, sobald nach dem Verbinden einmal alle Status-Adressen abgefragt wurden */
async function readAll() {
  const seen = new Set();
  for (const d of D.knx.devices) for (const ga of readGas(d)) {
    if (seen.has(ga)) continue; seen.add(ga);
    try { await knx.read(ga); } catch (e) { return; }
    await new Promise(r => setTimeout(r, READ_GAP_MS));
  }
  /* Antworten kommen verzögert; danach gilt „keine Rückmeldung“ als gesichert */
  await new Promise(r => setTimeout(r, 2000));
  if (knx.ok && !knxPolled) { knxPolled = true; noteSnapshot(); notifyKnx(); }
}
let rdTimer = null;
let knxUp = false, knxDown = 0, stopping = false;
knx.on('state', st => {
  console.log('KNX:', st, knx.lastErr || '');
  if (!stopping) {
    if (st === 'connected') { if (knxDown) jSys('KNX-Verbindung wiederhergestellt', 'Gateway ' + D.knx.gw + ' · nach ' + Math.max(1, Math.round((Date.now() - knxDown) / 60000)) + ' min', 'chip', 'ok'); knxUp = true; knxDown = 0; }
    else if (knxUp) { knxUp = false; knxDown = Date.now(); jSys('KNX-Verbindung getrennt', knx.lastErr || 'Gateway antwortet nicht', 'chip', 'err'); }
  }
  clearInterval(rdTimer); rdTimer = null;
  if (st !== 'connected') { knxPolled = false; return; }
  /* kurz durchatmen lassen, bevor alles ausgelesen wird */
  setTimeout(() => { if (knx.ok) readAll(); }, READ_START_MS).unref();
  rdTimer = setInterval(readAll, 10 * 60 * 1000); rdTimer.unref();
});
const confirmT = new Map();
function confirmLater(d) {   /* nach dem Schalten den Status des Aktors erfragen */
  const g = statusGas(d); if (!g.length) return;
  clearTimeout(confirmT.get(d.id));
  const t = setTimeout(async () => { confirmT.delete(d.id); for (const ga of g) { try { await knx.read(ga); } catch (e) { return; } } }, 1500);
  t.unref(); confirmT.set(d.id, t);
}
async function applyChange(d, ch) {
  const s = initState(d), t = d.type;
  ownT.set(d.id, Date.now());
  if (t === 'light' || t === 'switch') {
    if (typeof ch.on === 'boolean') { await kwrite(d.ga, 'bool', ch.on, d); s.on = ch.on; }
  } else if (t === 'dimmer') {
    const lvl = Number.isFinite(ch.level) ? clamp(Math.round(ch.level), 0, 100) : null;
    if (lvl != null) {   /* Helligkeit setzen */
      const on = lvl > 0;
      if (on && d.gaSwitch && !s.on) await kwrite(d.gaSwitch, 'bool', true, d);
      await kwrite(d.ga, 'u8', lvl * 255 / 100, d);
      if (!on && d.gaSwitch) await kwrite(d.gaSwitch, 'bool', false, d);
      s.on = on; if (on) s.level = lvl;
    } else if (typeof ch.on === 'boolean') {   /* nur Ein/Aus */
      if (d.gaSwitch) { await kwrite(d.gaSwitch, 'bool', ch.on, d); s.on = ch.on; if (ch.on && !s.level) s.level = 50; }
      else { const v = ch.on ? (s.level || 50) : 0; await kwrite(d.ga, 'u8', v * 255 / 100, d); s.on = ch.on; if (ch.on) s.level = v; }
    }
  } else if (t === 'blind') {
    if (Number.isFinite(ch.pos)) {
      const p = clamp(Math.round(ch.pos), 0, 100);
      if (d.ga) await kwrite(d.ga, 'u8', p * 255 / 100, d);
      else if (d.gaMove && (p === 0 || p === 100)) await kwrite(d.gaMove, 'bool', p === 100, d);
      else throw new Error('Für diesen Rollladen ist keine Positions-Adresse eingetragen (nur Auf/Ab).');
      s.pos = p;
    }
  } else if (t === 'thermo') {
    if (Number.isFinite(ch.target)) {
      const v = clamp(Math.round(ch.target * 2) / 2, TH_MIN, TH_MAX);
      if (d.gaShift) {
        /* neue Verschiebung = bekannte + (Wunsch − aktueller Sollwert), begrenzt auf ± shiftMax */
        const max = d.shiftMax || 3, known = Number.isFinite(s.shift) ? s.shift : 0, cur = Number.isFinite(s.target) ? s.target : v;
        const want = Math.round((known + v - cur) * 10) / 10, sh = clamp(want, -max, max);
        await kwrite(d.gaShift, 'f16', sh, d, 'K');
        s.shift = sh; s.want = v; s.wantTs = Date.now();
        s.limit = sh !== want ? (want > sh ? 'up' : 'down') : null;
        s.target = sh !== want ? Math.round((cur + sh - known) * 2) / 2 : v;
      } else { await kwrite(d.ga, 'f16', v, d); s.target = v; s.limit = null; }
    }
  }
  s.ts = Date.now(); saveState(); confirmLater(d);
}
async function blindCmd(d, cmd) {
  const s = initState(d);
  ownT.set(d.id, Date.now());
  if (d.type !== 'blind') throw bad('Das ist kein Rollladen.');
  if (cmd === 'stop') {
    if (!d.gaStop) throw bad('Für diesen Rollladen ist keine Stopp-Adresse eingetragen.');
    await kwrite(d.gaStop, 'bool', true, d); return;
  }
  if (cmd !== 'up' && cmd !== 'down') throw bad('Unbekannter Befehl.');
  if (d.gaMove) { await kwrite(d.gaMove, 'bool', cmd === 'down', d); s.pos = cmd === 'down' ? 100 : 0; }
  else if (d.ga) { await kwrite(d.ga, 'u8', cmd === 'down' ? 255 : 0, d); s.pos = cmd === 'down' ? 100 : 0; }
  else throw bad('Für diesen Rollladen ist keine Adresse eingetragen.');
  s.ts = Date.now(); saveState(); confirmLater(d);
}
const SENSOR_STALE_MS = 30 * 60 * 1000;
const devOut = (d, admin) => {
  const s = knxState[d.id] || {};
  const st = d.type === 'sensor' ? !!d.ga : statusGas(d).length > 0;
  /* nofb: kein Zustand bekannt – keine Status-Adresse, oder der Aktor hat nach dem Auslesen nicht geantwortet */
  const o = { id: d.id, room: d.room, name: d.name, type: d.type, status: st, fb: !!s.fb, ts: s.ts || 0, nofb: !st || (knxPolled && !s.fb), aliases: d.aliases || [] };
  if (admin) { for (const f of GA_FIELDS) o[f] = d[f] || ''; } else o.ga = '';
  if (d.type === 'light' || d.type === 'switch') o.on = !!s.on;
  if (d.type === 'dimmer') { o.on = !!s.on; o.level = s.level || 50; }
  if (d.type === 'blind') { o.pos = s.pos || 0; o.caps = { pos: !!d.ga, move: !!d.gaMove, stop: !!d.gaStop }; }
  if (d.type === 'thermo') {
    o.target = s.target == null ? 21 : s.target; o.cur = s.cur == null ? null : s.cur; o.limit = s.limit || null; o.min = TH_MIN; o.max = TH_MAX;
    if (admin && d.gaShift) { o.shiftMax = d.shiftMax || 3; o.shift = Number.isFinite(s.shift) ? s.shift : null; }
  }
  if (d.type === 'sensor') {
    /* veraltet: länger als 30 min kein Wert (gelesen wird alle 10 min, viele Fühler senden zusätzlich zyklisch) */
    const now = Date.now();
    o.unit = d.unit === 'lx' ? 'lx' : 'C';
    o.cur = s.val == null ? null : Math.round(s.val * 10) / 10;
    o.stale = o.cur == null || now - (s.valTs || 0) > SENSOR_STALE_MS;
    if (o.unit === 'C') {
      o.temp = o.cur;
      o.setpoint = s.set == null || now - (s.setTs || 0) > SENSOR_STALE_MS ? null : Math.round(s.set * 10) / 10;
      o.caps = { setpoint: !!d.gaTargetStatus };
    } else o.lux = o.cur;
  }
  return o;
};

/* ------------------------------------------------------------ Anbindungen (Jellyfin, Paperless, REST) */
const conn = (uid, appId) => (D.conn[uid] || {})[appId];
const JF_AUTH = 'MediaBrowser Client="HomeHub", Device="HomeHub", DeviceId="homehub-portal", Version="' + VERSION + '"';
const jfHeaders = tok => tok ? { 'X-Emby-Token': tok, Authorization: JF_AUTH + ', Token="' + tok + '"' } : { Authorization: JF_AUTH };
const plHeaders = tok => ({ Authorization: 'Token ' + tok, Accept: 'application/json; version=5' });
const JF_TYPE = { Movie: 'Film', Series: 'Serie', Episode: 'Folge', Audio: 'Musik', MusicAlbum: 'Album', MusicArtist: 'Künstler', BoxSet: 'Sammlung', Season: 'Staffel' };

async function jfAuth(a, user, pw) {
  const r = await L.request(baseOf(a) + '/Users/AuthenticateByName', { method: 'POST', headers: jfHeaders(), body: { Username: user, Pw: pw }, timeout: 8000 });
  if (r.status === 401 || r.status === 400) throw bad('Benutzername oder Passwort in ' + a.name + ' stimmt nicht.');
  if (!r.json || !r.json.AccessToken) throw new HttpErr(502, a.name + ' ist nicht erreichbar' + (r.error ? ' (' + r.error + ')' : '') + '.');
  return { username: r.json.User && r.json.User.Name || user, token: r.json.AccessToken, uid: r.json.User && r.json.User.Id };
}
async function plVerify(a, tok) {
  const r = await L.request(baseOf(a) + '/api/statistics/', { headers: plHeaders(tok), timeout: 8000 });
  if (r.status === 401 || r.status === 403) throw bad('Das Token wird von ' + a.name + ' nicht akzeptiert.');
  if (r.status === 404) { const r2 = await L.request(baseOf(a) + '/api/documents/?page_size=1', { headers: plHeaders(tok), timeout: 8000 }); if (r2.status === 200) return; throw bad('Dokumente konnten nicht gelesen werden.'); }
  if (r.status !== 200) throw new HttpErr(502, a.name + ' ist nicht erreichbar' + (r.error ? ' (' + r.error + ')' : '') + '.');
}
async function plNames(a, tok, kind) {
  const r = await L.request(baseOf(a) + '/api/' + kind + '/?page_size=1000', { headers: plHeaders(tok) });
  const m = {}; if (r.json && Array.isArray(r.json.results)) for (const x of r.json.results) m[x.id] = x.name; return m;
}
/* RetroHub (Konzept mockup/konzept-retrohub-kachel.md): Lese-Schlüssel nur für Übersicht und Cover.
   Anfragen mit Authorization: Bearer <Schlüssel> und X-Portal-User: <Portal-Benutzername>. Der Schlüssel erscheint nie in Logs oder Antworten. */
const rhBase = a => a.api.endpoint || a.upstream || '';
const rhHeaders = (a, u) => ({ Authorization: 'Bearer ' + dec(a.api.tokenEnc), 'X-Portal-User': u.username, Accept: 'application/json' });
const RH_ID = /^\d{1,12}$/;
/* Antwort von /api/portal/summary prüfen: alle Felder gelten als nicht vertrauenswürdig */
function rhWidget(j) {
  const n = v => typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.min(Math.floor(v), 1e9) : 0;
  const s = (v, max) => typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max) : '';
  const ver = c => { const m = typeof c === 'string' ? /[?&]v=([A-Za-z0-9._-]{1,40})(?:&|$)/.exec(c) : null; return typeof c === 'string' && c ? (m ? m[1] : '1') : ''; };
  const last = (Array.isArray(j.lastPlayed) ? j.lastPlayed : []).filter(g => g && typeof g === 'object' && (typeof g.id === 'number' || typeof g.id === 'string') && RH_ID.test(String(g.id))).slice(0, 4)
    .map(g => ({ id: String(g.id), title: s(g.title, 120) || 'Ohne Titel', system: s(g.system, 60), at: (typeof g.at === 'string' && Date.parse(g.at)) || 0, cover: ver(g.cover) }));
  const p = j.playtimeToday;
  const time = p && typeof p === 'object' ? { usedMin: n(p.usedMin), limitMin: n(p.limitMin), remainingMin: n(p.remainingMin), allowed: p.allowed !== false, reason: s(p.reason, 160) } : null;
  /* RetroHub ≥ 9.7: häufig gespielte Spiele dieser Woche */
  const wk = j.week && typeof j.week === 'object' ? j.week : null;
  const top = (wk && Array.isArray(wk.top) ? wk.top : []).filter(g => g && typeof g === 'object' && (typeof g.id === 'number' || typeof g.id === 'string') && RH_ID.test(String(g.id))).slice(0, 3)
    .map(g => ({ id: String(g.id), title: s(g.title, 120) || 'Ohne Titel', min: n(g.min), cover: ver(g.cover) })).filter(g => g.min > 0);
  const week = wk ? { totalMin: n(wk.totalMin), top } : null;
  /* RetroHub ≥ 10.4: Kinder des Erwachsenen (heute, gerade gespielt, Woche) und Familiensperre */
  const kids = Array.isArray(j.children) ? j.children.filter(c => c && typeof c === 'object').slice(0, 12).map(rhKid) : null;
  return { rh: { games: n(j.games), playing: n(j.playingNow), rooms: n(j.netplayRooms), last, time, week, kids, lock: rhLockOf(j.lock) } };
}
const rhHm = v => typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : '';
const rhMin = v => typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.min(Math.floor(v), 100000) : 0;
const rhLockOf = l => l && typeof l === 'object' && rhHm(l.until) ? { until: l.until } : null;
function rhKid(c) {
  const w = c.week && typeof c.week === 'object' ? c.week : null;
  return { display: rhStr(c.display, 40) || 'Kind', color: /^#[0-9a-f]{6}$/i.test(c.color || '') ? c.color : '', usedMin: rhMin(c.usedMin), limitMin: c.limitMin == null ? null : rhMin(c.limitMin),
    remainingMin: c.remainingMin == null ? null : rhMin(c.remainingMin), allowed: c.allowed !== false, reason: ['limit', 'window', 'lock'].includes(c.reason) ? c.reason : null,
    windowFrom: rhHm(c.windowFrom), windowTo: rhHm(c.windowTo), lockUntil: rhHm(c.lockUntil),
    playing: c.playing && typeof c.playing === 'object' ? { title: rhStr(c.playing.title, 120) } : null,
    week: w ? { totalMin: rhMin(w.totalMin), topTitle: rhStr(w.topTitle, 120), asked: rhMin(w.asked), approved: rhMin(w.approved) } : null };
}
async function rhSummary(a, u) {
  const base = rhBase(a);
  const r = await L.request(base + '/api/portal/summary', { headers: rhHeaders(a, u), timeout: 6000 });
  if (!r.status) return { error: 'Nicht erreichbar' };
  if (r.status === 401 || r.status === 403) return { error: 'Schnittstelle prüfen' };
  if (r.status === 404) return { rhNone: true };
  if (r.status >= 500) return { error: 'Nicht erreichbar' };
  if (r.status !== 200 || !r.json || typeof r.json !== 'object' || r.json.status !== 'ok') return { error: 'Schnittstelle prüfen' };
  const w = rhWidget(r.json); w.rh.ctrl = !!a.api.ctrlEnc; return w;
}
/* ------------------------------------------------------------ RetroHub-Zustand und Zeit-Anfragen (Konzept mockup/konzept-retrohub-zustand.md, freigegeben 26.12.2026)
   Alle 60 s je RetroHub-App mit Schlüssel: GET /api/portal/health (ohne X-Portal-User, nur lesend, ab RetroHub 10.3).
   Innere Gründe nur für Admins; neue Zeit-Anfragen als Push an das Elternteil mit gleichem Benutzernamen, hat es kein Push-Gerät,
   an die Admins mit RetroHub-Freigabe. Entschieden wird in RetroHub. Nichts davon wird gespeichert. */
const rhState = {}, rhSeen = new Map(), rhFirst = new Set();
const RH_POLL_MS = Math.max(200, +process.env.HOMEHUB_RH_POLL_MS || 60000);
const RH_CHECK = /^[a-z]{2,12}$/, RH_LEVEL = { ok: 1, warn: 1, err: 1 }, RH_REQ = /^[A-Za-z0-9_-]{1,64}$/, RH_KID = /^[a-z0-9._-]{1,32}$/;
const rhStr = (v, max) => typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max) : '';
function rhProbe(a) {
  if (!a.api || a.api.type !== 'retrohub') return '';
  const b = a.api.endpoint || a.upstream; return b ? b.replace(/\/+$/, '') + '/api/health' : '';
}
/* Antwort von /api/portal/health prüfen: alle Felder gelten als nicht vertrauenswürdig */
function rhHealth(j, prev) {
  const now = Date.now(), old = new Map(((prev && prev.checks) || []).map(c => [c.key + '|' + c.level, c.since]));
  const checks = (Array.isArray(j.checks) ? j.checks : []).filter(c => c && typeof c === 'object' && RH_CHECK.test(c.key) && RH_LEVEL[c.level] === 1).slice(0, 20)
    .map(c => ({ key: c.key, level: c.level, text: rhStr(c.text, 200) || c.key, since: old.get(c.key + '|' + c.level) || now }));
  const requests = (Array.isArray(j.requests) ? j.requests : []).filter(r => r && typeof r === 'object' && RH_REQ.test(String(r.id || '')) && r.status === 'open').slice(0, 20)
    .map(r => ({ id: String(r.id), child: rhStr(r.childDisplay, 40) || 'Ein Kind', parent: rhStr(r.parentName, 64).toLowerCase(), minutes: [15, 30, 60].includes(+r.minutes) ? +r.minutes : 15,
      reason: r.reason === 'window' ? 'window' : 'limit', at: Number.isFinite(+r.at) && +r.at > 0 ? Math.min(+r.at, now) : now, name: RH_KID.test(String(r.childName || '')) ? String(r.childName) : '' }));
  /* RetroHub ≥ 10.4: Kinder (für die Automatik-Auslöser) und Familiensperre */
  const kids = (Array.isArray(j.kids) ? j.kids : []).filter(k => k && typeof k === 'object' && RH_KID.test(String(k.name || ''))).slice(0, 20)
    .map(k => ({ name: String(k.name), display: rhStr(k.display, 40) || String(k.name), playing: k.playing === true, allowed: k.allowed !== false, reason: ['limit', 'window', 'lock'].includes(k.reason) ? k.reason : null }));
  return { code: 200, version: rhStr(j.version, 20), level: RH_LEVEL[j.status] === 1 ? j.status : 'ok', checks, requests, kids, lock: rhLockOf(j.lock) };
}
async function rhPoll(a) {
  const r = await L.request(rhBase(a) + '/api/portal/health', { headers: { Authorization: 'Bearer ' + dec(a.api.tokenEnc), Accept: 'application/json' }, timeout: 6000 });
  const cur = getApp(a.id); if (!cur || cur.api.type !== 'retrohub' || !cur.api.tokenEnc) { delete rhState[a.id]; return; }
  const prev = rhState[a.id], now = Date.now();
  let st;
  if (r.status === 200 && r.json && typeof r.json === 'object' && Array.isArray(r.json.checks)) st = rhHealth(r.json, prev);
  else st = { code: r.status || 0, err: r.error || '', checks: [], requests: [], kids: [], lock: null };
  /* 401/403: Schlüssel abgelehnt (Admin-Hinweis). 404: RetroHub älter als 10.3. Keine Antwort/5xx: meldet schon die Erreichbarkeit. */
  if (st.code === 401 || st.code === 403) { st.auth = false; st.since = prev && prev.auth === false ? prev.since : now; }
  st.at = now;
  rhState[cur.id] = st;
  if (st.code === 200) { const first = !rhFirst.has(cur.id); rhFirst.add(cur.id); rhNotify(cur, st.requests, first); rhEvents(cur, prev, st, first); }
  notifyStatus();
}
/* Ereignisse für die Automatik (2.22): Kanten zwischen zwei Abrufen; nach dem Start erst ab dem zweiten Abruf */
function rhEvents(a, prev, st, first) {
  if (first || !prev || prev.code !== 200 || !Array.isArray(prev.kids)) return;
  const fire = (ev, k) => { AUTO.rhEvent(a.id, ev, k).catch(e => console.error('Automatik:', e.message)); };
  const old = new Map(prev.kids.map(k => [k.name, k]));
  for (const k of st.kids) {
    const o = old.get(k.name); if (!o) continue;
    if (!o.playing && k.playing) fire('start', k);
    if (o.allowed && !k.allowed && (k.reason === 'limit' || k.reason === 'window')) fire('end', k);
  }
  const seen = new Set((prev.requests || []).map(r => r.id));
  for (const r of st.requests) if (!seen.has(r.id)) fire('req', st.kids.find(k => k.name === r.name) || { name: r.name, display: r.child });
}
/* Steuer-Schlüssel (RetroHub ≥ 10.4, optional): Zeit-Anfragen beantworten und Familiensperre. Nie im Browser oder Protokoll. */
async function rhCtrl(a, method, p, user, body) {
  const h = { Authorization: 'Bearer ' + dec(a.api.ctrlEnc), Accept: 'application/json', 'X-RetroHub': '1' };
  if (user) h['X-Portal-User'] = user.username;
  const r = await L.request(rhBase(a) + p, { method, headers: h, body: body || {}, timeout: 8000 });
  if (!r.status) throw new HttpErr(502, a.name + ' ist nicht erreichbar.');
  if (r.status === 401 || r.status === 403) throw new HttpErr(502, a.name + ' hat den Steuer-Schlüssel abgelehnt.');
  if (r.status === 404 && /^\/api\/portal\/time/.test(p)) throw new HttpErr(404, a.name + ' kennt die Anfrage nicht, oder Du darfst sie nicht entscheiden.');
  if (r.status === 409 || r.status === 400) throw new HttpErr(409, rhStr(r.json && r.json.error, 160) || 'Das ging nicht.');
  if (r.status !== 200 || !r.json || typeof r.json !== 'object') throw new HttpErr(502, a.name + ' hat unerwartet geantwortet (HTTP ' + r.status + ').');
  return r.json;
}
function rhFresh(a) { for (const k of [...cache.keys()]) if (k.startsWith('rh:') && k.endsWith(':' + a.id)) cache.delete(k); return rhPoll(a).catch(() => {}); }
const rhApp = id => { const a = getApp(id); return a && a.api && a.api.type === 'retrohub' && a.api.tokenEnc && rhBase(a) ? a : null; };
/* Familiensperre setzen (until 'HH:MM') oder aufheben (until null); by = Anzeigename */
async function rhLockSet(a, until, by, who, src) {
  if (!a.api.ctrlEnc) throw new HttpErr(409, 'Für ' + a.name + ' ist kein Steuer-Schlüssel eingerichtet.');
  const j = until ? await rhCtrl(a, 'PUT', '/api/portal/lock', null, { until, by }) : await rhCtrl(a, 'DELETE', '/api/portal/lock', null, { by });
  jSys(until ? a.name + ': Kinder gesperrt bis ' + until : a.name + ': Sperre aufgehoben', by, 'game', '', who || 'system', src || by);
  await rhFresh(a);
  return { ok: true, lock: until ? rhLockOf(j.lock) : null };
}
/* Wochenbericht (2.22): Sonntag 19:00 je Elternteil/Admin mit Kindern und Push-Gerät; nach einem Neustart höchstens 2 h nachholen */
const fmtMin = m => m >= 60 ? Math.floor(m / 60) + ' Std.' + (m % 60 ? ' ' + (m % 60) + ' Min.' : '') : m + ' Min.';
async function rhWeekly(now) {
  now = now || new Date();
  const m = now.getHours() * 60 + now.getMinutes(), day = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0') + '-' + String(now.getDate()).padStart(2, '0');
  if (!process.env.HOMEHUB_RH_WEEK_FORCE && (now.getDay() !== 0 || m < 19 * 60 || m >= 21 * 60)) return 0;
  if (D.rhWeekly === day) return 0;
  D.rhWeekly = day; save();
  let n = 0;
  for (const a of D.apps.filter(x => rhApp(x.id))) {
    for (const u of D.users.filter(x => x.role !== 'Tablet' && userApps(x).includes(a))) {
      const subs = pushSubsOf([u]).filter(([, e]) => (e.prefs || PREFS0).weekly !== false); if (!subs.length) continue;
      const w = await rhSummary(a, u).catch(() => null), kids = w && w.rh && w.rh.kids; if (!kids || !kids.length) continue;
      const tops = kids.filter(k => k.week && k.week.topTitle).map(k => k.week.topTitle + (kids.length > 1 ? ' (' + k.display + ')' : ''));
      const asked = kids.reduce((s, k) => s + ((k.week && k.week.asked) || 0), 0), ok = kids.reduce((s, k) => s + ((k.week && k.week.approved) || 0), 0);
      const body = (tops.length ? 'Am meisten: ' + tops.join(', ') : 'Diese Woche nicht gespielt') + (asked ? ' · ' + asked + (asked === 1 ? ' Anfrage' : ' Anfragen') + ', ' + ok + ' erlaubt' : '');
      for (const [sid, e] of subs) {
        pushOut(sid, e, { title: a.name + ' · Woche: ' + kids.map(k => k.display + ' ' + fmtMin((k.week && k.week.totalMin) || 0)).join(', '), body, tag: 'rh-week', url: '/#/app/' + a.id + '/profil', silent: inQuiet((e.prefs || PREFS0).quiet, now) },
          { urgency: 'low', topic: 'rh-week', ttl: 6 * 3600 });
        n++;
      }
    }
  }
  console.log('Push: Wochenbericht an ' + n + (n === 1 ? ' Gerät' : ' Geräte'));
  return n;
}
if (!process.env.HOMEHUB_NO_NETCHECK || process.env.HOMEHUB_RH_WEEK_MS) setInterval(() => { rhWeekly().catch(e => console.error('Wochenbericht:', e.message)); }, +process.env.HOMEHUB_RH_WEEK_MS || 60000).unref();
/* Nur im Test (HOMEHUB_RH_WEEK_FORCE): Wochenbericht sofort auslösen; die Route ist route() erst unten bekannt */
const rhWeeklyTestRoute = () => { if (process.env.HOMEHUB_RH_WEEK_FORCE) route('POST', '/api/admin/rh/weekly', 'admin', async () => { D.rhWeekly = ''; return { sent: await rhWeekly() }; }); };
let rhRun = null;
function rhPollAll() {
  if (!rhRun) rhRun = Promise.all(D.apps.filter(a => a.api && a.api.type === 'retrohub' && a.api.tokenEnc && rhBase(a)).map(a => rhPoll(a).catch(() => {})))
    .then(() => { for (const id of Object.keys(rhState)) { const a = getApp(id); if (!a || a.api.type !== 'retrohub' || !a.api.tokenEnc) delete rhState[id]; } })
    .finally(() => { rhRun = null; });
  return rhRun;
}
if (!process.env.HOMEHUB_NO_NETCHECK || process.env.HOMEHUB_RH_POLL_MS) {
  setTimeout(() => rhPollAll(), Math.min(4000, RH_POLL_MS)).unref();
  setInterval(() => rhPollAll(), RH_POLL_MS).unref();
}
/* Für das Statuslicht (nur Admins) und die Anbindung */
const rhSlInput = list => list.filter(a => rhState[a.id]).map(a => { const s = rhState[a.id]; return { app: a.id, name: a.name, checks: s.checks, auth: s.auth, since: s.since }; });
const rhInfo = list => list.filter(a => a.api && a.api.type === 'retrohub' && rhState[a.id]).map(a => { const s = rhState[a.id];
  return { app: a.id, name: a.name, code: s.code, version: s.version || '', at: s.at, open: s.requests.length, warn: s.checks.filter(c => c.level !== 'ok').length, ctrl: !!a.api.ctrlEnc, lock: s.lock || null, kids: (s.kids || []).length }; });
function rhReqFor(u) {
  if (!u || u.role === 'Tablet') return [];
  const me = String(u.username || '').toLowerCase(), out = [];
  for (const a of userApps(u)) {
    const s = rhState[a.id]; if (!s || !s.requests) continue;
    for (const r of s.requests) if (isAdmin(u) || r.parent === me) out.push({ app: a.id, id: r.id, child: r.child, minutes: r.minutes, reason: r.reason, at: r.at, text: rhReqText(r), ctrl: !!a.api.ctrlEnc });
  }
  return out.slice(0, 6);
}
const rhReqText = r => r.reason === 'window' ? r.child + ' bittet um eine Ausnahme: ' + r.minutes + ' Minuten spielen' : r.child + ' möchte ' + r.minutes + ' Minuten länger spielen';
const pushSubsOf = users => { const ids = new Set(users.map(u => u.id));
  return Object.entries(D.pushSubs || {}).filter(([sid]) => { const s = D.sessions && D.sessions[sid]; return s && ids.has(s.uid); }); };
/* Neue Anfragen einmal melden. Nach dem Start des Portals nur ganz frische (2 min), sonst bis 30 min alt. */
function rhNotify(a, list, first) {
  const now = Date.now();
  for (const [k, t] of rhSeen) if (now - t > 2 * 3600e3) rhSeen.delete(k);
  for (const r of list) {
    const k = a.id + '|' + r.id; if (rhSeen.has(k)) continue;
    rhSeen.set(k, now);
    if (now - r.at > (first ? 120e3 : 30 * 60e3)) continue;
    const may = u => u.role !== 'Tablet' && userApps(u).includes(a);
    let subs = pushSubsOf(D.users.filter(u => may(u) && String(u.username || '').toLowerCase() === r.parent));
    if (!subs.length) subs = pushSubsOf(D.users.filter(u => may(u) && isAdmin(u)));
    let n = 0;
    for (const [sid, e] of subs) {
      const p = e.prefs || PREFS0; if (p.apps === false) continue;
      const msg = { title: a.name + ' · ' + r.child + ' möchte mehr Zeit', body: rhReqText(r), tag: 'rh-req-' + r.id, url: '/#/app/' + a.id + '/anfragen', silent: inQuiet(p.quiet, new Date()) };
      /* Mit Steuer-Schlüssel: direkt in der Mitteilung entscheiden (Android; iPhone zeigt keine Knöpfe) */
      if (a.api.ctrlEnc) Object.assign(msg, { actions: [{ action: 'rh-yes', title: 'Ja, ' + r.minutes + ' Min.' }, { action: 'rh-no', title: 'Nein' }], rh: { app: a.id, id: r.id, minutes: r.minutes } });
      pushOut(sid, e, msg,
        { urgency: 'normal', topic: 'rh-req', ttl: 1800 });
      n++;
    }
    console.log('Push: Zeit-Anfrage aus ' + a.name + ' an ' + n + (n === 1 ? ' Gerät' : ' Geräte'));
  }
}
/* Push senden; im Test (HOMEHUB_PUSH_SINK) stattdessen in eine Datei schreiben */
function pushOut(sid, e, msg, opt) {
  if (process.env.HOMEHUB_PUSH_SINK) { fs.appendFileSync(process.env.HOMEHUB_PUSH_SINK, JSON.stringify({ sid, endpoint: e.sub.endpoint, msg, opt }) + '\n'); return; }
  PUSH.send(e.sub, msg, vapid(), pushSubject(), opt)
    .then(x => { if (x.gone && D.pushSubs[sid]) { delete D.pushSubs[sid]; save(); } else if (!x.ok) console.log('Push fehlgeschlagen: ' + (x.status || x.error)); }).catch(() => {});
}

/* Cover-Zwischenspeicher: 1 h, höchstens 300 Bilder bzw. 48 MB (älteste fliegen zuerst raus) */
const rhCovers = new Map(); let rhCoverBytes = 0;
const RH_COVER_MAX = 2 * 1024 * 1024, RH_COVER_TTL = 3600e3;
const RH_IMG = { 'image/png': b => b.length > 8 && b.readUInt32BE(0) === 0x89504e47, 'image/jpeg': b => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  'image/webp': b => b.length > 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP' };
function rhCoverPut(k, v) {
  const old = rhCovers.get(k); if (old) { rhCoverBytes -= old.buf ? old.buf.length : 0; rhCovers.delete(k); }
  rhCovers.set(k, v); rhCoverBytes += v.buf ? v.buf.length : 0;
  for (const [key, x] of rhCovers) { if (rhCovers.size <= 300 && rhCoverBytes <= 48 * 1024 * 1024) break; rhCovers.delete(key); rhCoverBytes -= x.buf ? x.buf.length : 0; }
}
async function rhCover(a, u, id, v) {
  const k = a.id + '|' + u.username + '|' + id + '|' + v, c = rhCovers.get(k);
  if (c && Date.now() - c.t < (c.buf ? RH_COVER_TTL : 300e3)) return c;
  const r = await L.request(rhBase(a) + '/api/library/' + id + '/cover' + (v ? '?v=' + encodeURIComponent(v) : ''), { headers: Object.assign(rhHeaders(a, u), { Accept: 'image/webp,image/png,image/jpeg' }), raw: true, max: RH_COVER_MAX, timeout: 8000 });
  if (!r.status) return { code: 502 };   /* nicht erreichbar: nicht zwischenspeichern */
  let out = { t: Date.now(), code: 404 };
  const type = String((r.headers || {})['content-type'] || '').split(';')[0].trim().toLowerCase();
  if (r.status === 200 && !r.tooBig && RH_IMG[type] && RH_IMG[type](r.buf)) out = { t: Date.now(), code: 200, type, buf: r.buf };
  else if (r.status === 200) out.code = 415;
  rhCoverPut(k, out);
  return out;
}
const jsonPath = (o, p) => { for (const k of String(p || '').split('.').filter(Boolean)) { if (o == null) return undefined; o = o[k]; } return o; };

const cache = new Map();
async function cached(key, ttl, fn) {
  const c = cache.get(key); if (c && Date.now() - c.t < ttl) return c.v;
  const v = await fn(); cache.set(key, { t: Date.now(), v }); return v;
}
async function widgetsFor(u) {
  const out = {};
  for (const a of userApps(u)) {
    if (a.api.type === 'retrohub') {
      /* je Benutzer 30 s zwischenspeichern; Fehler werden als Widget-Text gemeldet */
      if (a.api.tokenEnc && rhBase(a)) out[a.id] = cached('rh:' + u.id + ':' + a.id, 30000, () => rhSummary(a, u).catch(() => ({ error: 'Nicht erreichbar' })));
      continue;
    }
    const base = baseOf(a); if (!base) continue;
    const c = conn(u.id, a.id);
    if (a.api.type === 'jellyfin' && c) {
      out[a.id] = cached('jf:' + u.id + a.id, 20000, async () => {
        try {
          const h = jfHeaders(dec(c.tokenEnc));
          const [r1, r2] = await Promise.all([
            L.request(base + '/Users/' + c.uid + '/Items/Resume?Limit=6&MediaTypes=Video&Recursive=true', { headers: h }),
            L.request(base + '/Users/' + c.uid + '/Items/Latest?Limit=6', { headers: h })]);
          if (r1.status === 401) return { error: 'Konto in ' + a.name + ' nicht mehr gültig. Bitte neu verbinden.' };
          const cont = ((r1.json && r1.json.Items) || []).map(i => [i.Type === 'Episode' && i.SeriesName ? i.SeriesName + ' S' + (i.ParentIndexNumber || 0) + 'E' + (i.IndexNumber || 0) : i.Name, Math.round((i.UserData && i.UserData.PlayedPercentage) || 0)]);
          const latest = (Array.isArray(r2.json) ? r2.json : []).map(i => i.Name).filter(Boolean);
          if (!r1.status && !r2.status) return { error: a.name + ' ist nicht erreichbar.' };
          return { cont, latest };
        } catch (e) { return { error: e.message }; }
      });
    } else if (a.api.type === 'paperless' && c) {
      out[a.id] = cached('pl:' + u.id + a.id, 20000, async () => {
        try {
          const tok = dec(c.tokenEnc), h = plHeaders(tok);
          const week = new Date(Date.now() - 7 * 86400e3).toISOString().slice(0, 10);
          const [st, rec, wk, cor, typ] = await Promise.all([
            L.request(base + '/api/statistics/', { headers: h }),
            L.request(base + '/api/documents/?ordering=-added&page_size=5', { headers: h }),
            L.request(base + '/api/documents/?added__date__gt=' + week + '&page_size=1', { headers: h }),
            plNames(a, tok, 'correspondents'), plNames(a, tok, 'document_types')]);
          if (st.status === 401 || st.status === 403) return { error: 'Token in ' + a.name + ' nicht mehr gültig. Bitte neu verbinden.' };
          if (!st.status && !rec.status) return { error: a.name + ' ist nicht erreichbar.' };
          const total = st.json && st.json.documents_total != null ? st.json.documents_total : (rec.json && rec.json.count) || 0;
          const docs = ((rec.json && rec.json.results) || []).map(d => [d.title || 'Ohne Titel', cor[d.correspondent] || '–', typ[d.document_type] || 'Dokument']);
          return { stat: { total: String(total), inbox: (st.json && st.json.documents_inbox) || 0, week: (wk.json && wk.json.count) || 0 }, docs };
        } catch (e) { return { error: e.message }; }
      });
    } else if (a.api.type === 'generic' && a.api.endpoint) {
      out[a.id] = cached('gn:' + a.id, 30000, async () => {
        const h = a.api.tokenEnc ? { Authorization: 'Bearer ' + dec(a.api.tokenEnc) } : {};
        const r = await L.request(a.api.endpoint, { headers: h });
        if (!r.json) return { error: r.error || 'Keine JSON-Antwort' };
        const v = jsonPath(r.json, a.api.path);
        return v === undefined ? { error: 'Kennzahl nicht gefunden' } : { value: typeof v === 'object' ? JSON.stringify(v).slice(0, 40) : v };
      });
    }
  }
  /* Alle Anwendungen gleichzeitig abfragen statt nacheinander */
  await Promise.all(Object.keys(out).map(async k => { out[k] = await out[k]; }));
  return out;
}
async function searchFor(u, q) {
  const out = { docs: [], lib: [] };
  for (const a of userApps(u)) {
    const c = conn(u.id, a.id), base = baseOf(a); if (!c || !base) continue;
    if (a.api.type === 'paperless') {
      const tok = dec(c.tokenEnc);
      const [r, cor, typ] = await Promise.all([L.request(base + '/api/documents/?page_size=8&query=' + encodeURIComponent(q), { headers: plHeaders(tok) }), plNames(a, tok, 'correspondents'), plNames(a, tok, 'document_types')]);
      for (const d of (r.json && r.json.results) || []) out.docs.push([d.title || 'Ohne Titel', cor[d.correspondent] || '–', typ[d.document_type] || 'Dokument', q]);
    } else if (a.api.type === 'jellyfin') {
      const r = await L.request(base + '/Items?userId=' + c.uid + '&searchTerm=' + encodeURIComponent(q) + '&Recursive=true&Limit=8&IncludeItemTypes=Movie,Series,Episode,Audio,MusicAlbum', { headers: jfHeaders(dec(c.tokenEnc)) });
      for (const i of (r.json && r.json.Items) || []) out.lib.push([i.Name, (JF_TYPE[i.Type] || i.Type) + (i.ProductionYear ? ' · ' + i.ProductionYear : ''), q]);
    }
  }
  return out;
}

/* ------------------------------------------------------------ Antworten aufbauen */
function appOut(a, admin) {
  const s = status[a.id] || { ok: false, ms: 0, ts: 0 };
  const o = { id: a.id, name: a.name, role: a.role, desc: a.desc || a.role, color: a.color, icon: a.icon, url: a.url, embed: !!a.embed && !s.noFrame, noFrame: !!s.noFrame, ok: s.ok, st: { ms: s.ms, ts: s.ts },
    api: { type: a.api.type, hasToken: !!a.api.tokenEnc, hasCtrl: !!a.api.ctrlEnc, endpoint: a.api.type === 'retrohub' && !admin ? '' : a.api.endpoint || '', path: a.api.path || '', label: a.api.label || '' } };
  if (admin) { o.upstream = a.upstream || ''; o.embedCfg = !!a.embed; o.vm = a.vm || ''; }
  if (admin && a.api.type === 'retrohub') o.rh = rhInfo([a])[0] || null;
  return o;
}
const userOut = u => ({ id: u.id, name: u.name, username: u.username, initials: u.initials, role: u.role, apps: u.apps || [], knx: isAdmin(u) ? 'control' : (u.knx || null), knxRooms: isAdmin(u) ? D.knx.rooms.map(r => r.id) : (u.knxRooms || []), tabletMode: u.tabletMode || 'all',
  pins: (u.pins || []).filter(id => D.knx.devices.some(d => d.id === id)), slides: u.slides || null });
function connOut(viewer) {
  const o = {};
  const list = isAdmin(viewer) ? D.users : [viewer];
  for (const u of list) { o[u.id] = {}; for (const [k, c] of Object.entries(D.conn[u.id] || {})) if (getApp(k)) o[u.id][k] = c.username; }
  return o;
}
function knxOut(u) {
  const lvl = knxLevel(u), admin = isAdmin(u);
  if (!lvl) return { gw: '', port: '3671', mode: 'tunnel', ok: false, rooms: [], devices: [] };
  const rooms = userRooms(u);
  return { gw: admin ? D.knx.gw : '', port: String(D.knx.port), mode: D.knx.mode, ok: knx.ok, err: admin ? knx.lastErr : '',
    sceneRooms: D.knx.sceneRooms || {}, rooms: D.knx.rooms.filter(r => rooms.includes(r.id)), devices: D.knx.devices.filter(d => rooms.includes(d.room)).map(d => devOut(d, admin)) };
}
function bootstrap(sess) {
  const u = sess.user, admin = isAdmin(u);
  const o = {
    version: VERSION, emergency: sess.em, user: userOut(u),
    apps: userApps(u).map(a => appOut(a, admin)),
    users: admin ? D.users.map(userOut) : [userOut(u)],
    conn: connOut(u), knx: knxOut(u), authDomain: authDomain(), statuslight: statuslightFor(u), voice: voiceAllowed(u),
    voiceFx: voiceAllowed(u) ? { alerts: D.voice.alerts !== false, today: D.voice.today !== false, calendar: D.voice.calendar !== false, weather: true, meters: true } : null
  };
  if (admin) {
    const c = slCfg();
    o.settings = { publicUrl: D.settings.publicUrl, trustedProxies: D.settings.trustedProxies, authDomain: authDomain(), directUrl: D.settings.directUrl, hasEmergency: !!D.emergency, tabletPin: D.tabletPin ? { slides: !!D.tabletPin.slides } : null, knxError: knx.lastErr,
      statuslight: { interval: c.interval, fails: c.fails, certWarnDays: c.certWarnDays, certErrDays: c.certErrDays } };
  }
  return o;
}

/* ------------------------------------------------------------ Admin: Konfiguration prüfen und übernehmen */
/* Zweitnamen (seit 2.4.0): Komma-Liste oder Array, je höchstens 40 Zeichen, höchstens 6, ohne Doppelte und ohne den Namen selbst */
function cleanAliases(v, name) {
  const list = Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : [];
  const out = [], seen = new Set([String(name || '').trim().toLowerCase()]);
  for (const a of list) {
    const t = String(a == null ? '' : a).replace(/\s+/g, ' ').trim().slice(0, 40);
    if (!t || seen.has(t.toLowerCase())) continue;
    seen.add(t.toLowerCase()); out.push(t);
    if (out.length >= 6) break;
  }
  return out;
}
function applyConfig(c) {
  const errors = [];
  /* Anwendungen */
  if (Array.isArray(c.apps)) {
    const old = new Map(D.apps.map(a => [a.id, a])), next = [];
    for (const x of c.apps) {
      const id = str(x.id, 40);
      if (!ID_RE.test(id)) { errors.push('Ungültige App-ID'); continue; }
      /* Ungueltige Eingaben: bestehende App unveraendert behalten statt sie zu loeschen */
      const keep = msg => { errors.push(msg); const prev = old.get(id); if (prev && !next.includes(prev)) next.push(prev); };
      const name = str(x.name, 60), url = normUrl(x.url, false);
      if (!name) { keep('Name fehlt'); continue; }
      if (!url) { keep('Adresse von „' + name + '“ ist ungültig'); continue; }
      const up = normUrl(x.upstream, true);
      if (up === null) { keep('Interne Adresse von „' + name + '“ ist ungültig'); continue; }
      if (next.some(a => a.id === id)) { errors.push('App-ID „' + id + '“ doppelt'); continue; }
      const o = old.get(id);
      const type = API_TYPES.includes(x.api && x.api.type) ? x.api.type : 'status';
      const api = { type };
      if (o && o.api.tokenEnc && type !== 'status') api.tokenEnc = o.api.tokenEnc;
      if (o && o.api.ctrlEnc && type === 'retrohub') api.ctrlEnc = o.api.ctrlEnc;
      if (type === 'retrohub') { const ep = normUrl(x.api.endpoint, true); if (ep === null) errors.push('Interne Adresse der Schnittstelle von „' + name + '“ ist ungültig'); api.endpoint = ep || ''; }
      if (type === 'generic') { const ep = normUrl(x.api.endpoint, true); if (ep === null) errors.push('API-Adresse von „' + name + '“ ist ungültig'); api.endpoint = ep || ''; api.path = str(x.api.path, 80); api.label = str(x.api.label, 40); }
      const tk = c.tokens && c.tokens[id];
      if (tk && typeof tk.token === 'string' && tk.token.trim() && type !== 'status') api.tokenEnc = L.enc(tk.token.trim());
      if (tk && typeof tk.ctrl === 'string' && tk.ctrl.trim() && type === 'retrohub') api.ctrlEnc = L.enc(tk.ctrl.trim());
      if (tk && tk.ctrlClear === true) delete api.ctrlEnc;
      const vm = /^(qemu|lxc):\d{1,9}$/.test(String(x.vm || '')) ? String(x.vm) : '';
      next.push({ id, vm, name, url, upstream: up || '', role: str(x.role, 80) || 'Webanwendung', desc: str(x.desc, 160) || str(x.role, 80), color: /^#[0-9a-f]{6}$/i.test(x.color) ? x.color : '#64748b', icon: ICONS.includes(x.icon) ? x.icon : 'globe', embed: !!x.embed, api });
    }
    const ids = new Set(next.map(a => a.id));
    D.apps = next;
    /* RetroHub: Adresse oder Schlüssel können sich geändert haben */
    rhCovers.clear(); rhCoverBytes = 0; for (const k of [...cache.keys()]) if (k.startsWith('rh:')) cache.delete(k);
    for (const u of D.users) u.apps = (u.apps || []).filter(i => ids.has(i));
    for (const uid of Object.keys(D.conn)) for (const k of Object.keys(D.conn[uid])) if (!ids.has(k)) delete D.conn[uid][k];
    for (const k of Object.keys(status)) if (!ids.has(k)) delete status[k];
  }
  /* KNX */
  if (c.knx && typeof c.knx === 'object') {
    /* Nur mitgeschickte Felder uebernehmen (z. B. nur sceneRooms darf das Gateway nicht leeren) */
    if ('gw' in c.knx) { const gw = str(c.knx.gw, 80); if (gw && !/^[a-z0-9.\-]+$/i.test(gw)) errors.push('KNX-Adresse ist ungültig'); else D.knx.gw = gw; }
    if ('port' in c.knx) { const port = +c.knx.port || 3671; if (port > 0 && port < 65536) D.knx.port = port; }
    if (['tunnel', 'route', 'knxd'].includes(c.knx.mode)) D.knx.mode = c.knx.mode;
  }
  if (Array.isArray(c.rooms)) {
    const rooms = [], seen = new Set();
    for (const r of c.rooms) { const id = str(r.id, 30), name = str(r.name, 40); if (!ID_RE.test(id) || !name || seen.has(id)) continue; seen.add(id); rooms.push({ id, name }); }
    D.knx.rooms = rooms;
  }
  if (Array.isArray(c.devices)) {
    const devs = [], roomIds = new Set(D.knx.rooms.map(r => r.id)), seenId = new Set();
    const OPT = { dimmer: ['gaSwitch', 'gaSwitchStatus'], blind: ['gaMove', 'gaStop'], thermo: ['gaTargetStatus', 'gaShift'], sensor: ['gaTargetStatus'] };
    const LBL = { ga: 'Adresse', gaStatus: 'Status-Adresse', gaSwitch: 'Schalt-Adresse', gaSwitchStatus: 'Schalt-Status-Adresse', gaMove: 'Auf/Ab-Adresse', gaStop: 'Stopp-Adresse', gaTargetStatus: 'Soll-Status-Adresse', gaShift: 'Verschiebungs-Adresse' };
    for (const x of c.devices) {
      const id = str(x.id, 40), name = str(x.name, 60);
      if (!ID_RE.test(id) || !name || !TYPES.includes(x.type) || !roomIds.has(x.room) || seenId.has(id)) { errors.push('Gerät „' + name + '“ ist unvollständig'); continue; }
      const d = { id, room: x.room, name, type: x.type };
      let ok = true;
      const main = str(x.ga, 12);
      if (main) { if (parseGA(main) == null) { errors.push('Gruppenadresse von „' + name + '“ ist ungültig (Format 1/1/10)'); continue; } d.ga = main; }
      else if (!(x.type === 'blind' && str(x.gaMove, 12)) && !(x.type === 'thermo' && str(x.gaShift, 12))) { errors.push('„' + name + '“ braucht eine Gruppenadresse' + (x.type === 'blind' ? ' (Position oder Auf/Ab)' : '')); continue; }
      for (const f of ['gaStatus', ...(OPT[x.type] || [])]) {
        const v = str(x[f], 12); if (!v) continue;
        if (parseGA(v) == null) { errors.push(LBL[f] + ' von „' + name + '“ ist ungültig'); ok = false; break; }
        d[f] = v;
      }
      if (!ok) continue;
      if (x.type === 'thermo' && d.gaShift) {
        if (!d.gaTargetStatus) { errors.push('„' + name + '“ braucht bei Sollwertverschiebung die Soll-Status-Adresse'); continue; }
        d.shiftMax = clamp(Math.round((+x.shiftMax || 3) * 2) / 2, 0.5, 10);
      }
      if (!d.ga) d.ga = '';
      if (x.type === 'sensor') { delete d.gaStatus; d.unit = x.unit === 'lx' ? 'lx' : 'C'; if (d.unit === 'lx') delete d.gaTargetStatus; }
      const al = cleanAliases(x.aliases, name);
      if (al.length) d.aliases = al;
      seenId.add(id); devs.push(d);
    }
    D.knx.devices = devs;
  }
  if (c.knx && c.knx.sceneRooms && typeof c.knx.sceneRooms === 'object') {
    D.knx.sceneRooms = { film: Array.isArray(c.knx.sceneRooms.film) ? c.knx.sceneRooms.film.map(String) : [] };
  }
  if (D.knx.sceneRooms && Array.isArray(D.knx.sceneRooms.film)) D.knx.sceneRooms.film = D.knx.sceneRooms.film.filter(i => D.knx.rooms.some(r => r.id === i));
  /* Benutzerrechte */
  if (Array.isArray(c.users)) {
    const appIds = new Set(D.apps.map(a => a.id)), roomIds = new Set(D.knx.rooms.map(r => r.id));
    for (const x of c.users) {
      const u = getUser(x.id); if (!u || isAdmin(u)) continue;
      u.apps = (Array.isArray(x.apps) ? x.apps : []).filter(i => appIds.has(i));
      u.knx = x.knx === 'view' || x.knx === 'control' ? x.knx : null;
      u.knxRooms = (Array.isArray(x.knxRooms) ? x.knxRooms : []).filter(i => roomIds.has(i));
      if (u.role === 'Tablet') u.tabletMode = x.tabletMode === 'knx' ? 'knx' : 'all';
    }
  }
  for (const u of D.users) u.knxRooms = (u.knxRooms || []).filter(i => D.knx.rooms.some(r => r.id === i));
  save(); rebuildKnx(); checkAll(true); notifyReload();
  return errors;
}

/* ------------------------------------------------------------ HTTP */
function send(res, code, obj, headers) {
  const b = Buffer.from(JSON.stringify(obj));
  res.writeHead(code, Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': b.length, 'Cache-Control': 'no-store' }, headers || {}));
  res.end(b);
}
function readRaw(req, max) {
  return new Promise((resolve, reject) => {
    let n = 0; const ch = [];
    /* Zu groß: Rest verwerfen (damit die Meldung beim Browser ankommt), bei mehr als 3 × max hart trennen */
    let over = false;
    req.on('data', c => { n += c.length; if (over) { if (n > max * 3) req.destroy(); return; } if (n > max) { over = true; ch.length = 0; reject(new HttpErr(413, 'Datei zu groß (höchstens ' + Math.round(max / 1048576) + ' MB).')); } else ch.push(c); });
    req.on('end', () => { if (!over) resolve(Buffer.concat(ch)); });
    req.on('error', reject);
  });
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let n = 0; const ch = [];
    req.on('data', c => { n += c.length; if (n > 262144) { reject(new HttpErr(413, 'Anfrage zu groß')); req.destroy(); } else ch.push(c); });
    req.on('end', () => { if (!ch.length) return resolve({}); try { resolve(JSON.parse(Buffer.concat(ch).toString('utf8'))); } catch (e) { reject(bad('Ungültige Daten')); } });
    req.on('error', reject);
  });
}
const SEC = {
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'X-Frame-Options': 'DENY',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' blob:; connect-src 'self'; frame-src http: https:; manifest-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
};
/* Neue Oberflaeche „Statuslicht“ (Parallelbetrieb unter /neu/, erzeugt aus ui/ nach public/neu/) */
const UI_DIR = path.join(PUB, 'neu');
const UI_TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const uiCache = new Map();
function serveUi(req, res, p) {
  const rel = p === '/neu' || p === '/neu/' ? 'index.html' : p.slice(5);
  const type = UI_TYPES[path.extname(rel)];
  if (!type || !/^[a-z0-9][a-z0-9._-]*(\/[a-z0-9][a-z0-9._-]*)*$/i.test(rel) || rel.includes('..')) return false;
  let f = uiCache.get(rel);
  if (!f) {
    let b; try { b = fs.readFileSync(path.join(UI_DIR, rel)); } catch (e) { return false; }
    f = { b, tag: '"' + L.crypto.createHash('sha256').update(b).digest('base64url').slice(0, 22) + '"' };
    uiCache.set(rel, f);
  }
  if (req.headers['if-none-match'] === f.tag) { res.writeHead(304, { ETag: f.tag, 'Cache-Control': 'no-cache' }); res.end(); return true; }
  res.writeHead(200, { 'Content-Type': type, 'Content-Length': f.b.length, 'Cache-Control': 'no-cache', ETag: f.tag });
  res.end(req.method === 'HEAD' ? undefined : f.b);
  return true;
}

const R = []; /* Routen: [Methode, Muster, Rechte, Handler] */
const route = (m, p, auth, fn, opt) => R.push([m, new RegExp('^' + p.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$'), auth, fn, opt || {}]);

route('GET', '/healthz', 'none', async () => ({ ok: true, version: VERSION }));
route('GET', '/api/public', 'none', async (ctx) => {
  const o = { setup: D.users.length === 0 };
  if (isDirect(ctx.req)) { o.direct = {}; for (const a of D.apps) if (a.upstream) o.direct[a.id] = { name: a.name, addr: a.upstream.replace(/^https?:\/\//, ''), url: a.upstream }; }
  return o;
});
route('POST', '/api/login', 'none', async (ctx) => {
  const ip = clientIp(ctx.req);
  if (locked(ip)) throw new HttpErr(429, 'Zu viele Versuche. Bitte warte zehn Minuten.');
  const name = L.slug(ctx.body.username), u = D.users.find(x => x.username === name);
  const good = u && u.pass && L.checkPw(String(ctx.body.password || ''), u.pass);
  if (!good) { if (!u) L.hashPw('x'); fail(ip); jLoginFail(str(name, 40), ip); throw new HttpErr(401, 'Benutzername oder Passwort stimmt nicht.'); }
  ok(ip); issue(ctx, u, false, { app: !!ctx.body.app, ua: uaLabel(ctx.req) + (ctx.body.app ? ' · App' : '') });
  jSys('Anmeldung', (u.name || u.username) + ' · ' + uaLabel(ctx.req) + (ctx.body.app ? ' · App' : ''), 'user', '', u.id, u.name || u.username);
  return { ok: true };
});
route('POST', '/api/emergency', 'none', async (ctx) => {
  const ip = clientIp(ctx.req);
  if (locked(ip)) throw new HttpErr(429, 'Zu viele Versuche. Bitte warte zehn Minuten.');
  const code = String(ctx.body.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const adm = D.users.find(isAdmin);
  if (!D.emergency || !adm || code.length < 16 || !L.checkPw(code, D.emergency)) { fail(ip); jLoginFail('Notfallzugang', ip); throw new HttpErr(401, 'Der Wiederherstellungscode stimmt nicht.'); }
  ok(ip); issue(ctx, adm, true, { ua: uaLabel(ctx.req) + ' · Notfallzugang' });
  jSys('Notfallzugang verwendet', uaLabel(ctx.req) + ' · ' + ip, 'shield', 'warn');
  return { ok: true };
});
route('POST', '/api/logout', 'none', async (ctx) => {
  const se = readSession(ctx.req); if (se && se.sid) { dropSession(se.sid); save(); }
  setCookie(ctx.res, ctx.req, '', 0); return { ok: true };
});
route('GET', '/api/me', 'user', async (ctx) => {
  /* Bestehende Sitzung auf die Anmelde-Domain heben (z. B. nach dem Einschalten der gemeinsamen Anmeldung). */
  /* … und ältere Cookies ohne Sitzungs-Eintrag umstellen (erscheinen dann unter „Angemeldete Geräte“). */
  if (!ctx.sess.em && (!ctx.sess.sid || underDomain(reqHost(ctx.req), authDomain()))) issue(ctx, ctx.user, false, { sid: ctx.sess.sid || undefined, ua: uaLabel(ctx.req) });
  /* Nicht auf die Dienstpruefung warten (haengt ein Dienst, dauerte der Start bis zu 4 s):
     zuletzt bekannter Status sofort, Pruefung laeuft im Hintergrund weiter. */
  checkAll(false); return bootstrap(ctx.sess);
});
/* Pruefpunkt fuer Caddy forward_auth. Antwortet nur dem vertrauenswuerdigen Proxy.
   200 + Remote-User: angemeldet und freigegeben · 302: zur Anmeldung (Seitenaufruf) · 401/403: sonst. */
function verifyAnswer(req) {
  if (!trusted(req)) return [403, {}, 'Nur für den Reverse-Proxy.'];
  const fwdHost = String(req.headers['x-forwarded-host'] || '');
  const host = fwdHost.toLowerCase().replace(/:\d+$/, '');
  const proto = req.headers['x-forwarded-proto'] === 'http' ? 'http' : 'https';
  const uri = String(req.headers['x-forwarded-uri'] || '/');
  const sess = readSession(req);
  if (!sess || sess.em) {
    const nav = req.headers['sec-fetch-mode'] === 'navigate' || /text\/html/.test(String(req.headers.accept || ''));
    if (nav && D.settings.publicUrl && host) return [302, { Location: D.settings.publicUrl + '/?next=' + encodeURIComponent(proto + '://' + fwdHost + uri) }, ''];
    return [401, {}, 'Bitte im HomeHub-Portal anmelden.'];
  }
  const app = D.apps.find(a => { try { return a.url && new URL(a.url).hostname.toLowerCase() === host; } catch (e) { return false; } });
  if (!app) return [403, {}, 'Diese Adresse ist im HomeHub-Portal keiner Anwendung zugeordnet.'];
  if (!userApps(sess.user).includes(app)) return [403, {}, 'Kein Zugriff auf ' + app.name + '. Ein Admin kann die Anwendung unter „Benutzer und Rechte“ freigeben.'];
  return [200, { 'Remote-User': sess.user.username, 'Remote-Groups': isAdmin(sess.user) ? 'admin' : 'user' }, ''];
}
route('GET', '/api/auth/verify', 'none', async (ctx) => {
  ctx.done = true;
  const [code, hdr, body] = verifyAnswer(ctx.req);
  ctx.res.writeHead(code, Object.assign({ 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }, hdr)); ctx.res.end(body);
});
function statusFor(u) {
  const o = {}; for (const a of userApps(u)) { const s = status[a.id] || { ok: false, ms: 0, ts: 0 }; o[a.id] = { ok: s.ok, ms: s.ms, ts: s.ts, noFrame: !!s.noFrame }; }
  return o;
}
function knxStateFor(u) {
  if (!knxLevel(u)) return { ok: false, devices: [] };
  const rooms = userRooms(u);
  return { ok: knx.ok, err: isAdmin(u) ? knx.lastErr : '', version: VERSION, user: u.username, level: knxLevel(u), sceneRooms: D.knx.sceneRooms || {},
    rooms: D.knx.rooms.filter(r => rooms.includes(r.id)).map(r => ({ id: r.id, name: r.name })), devices: D.knx.devices.filter(d => rooms.includes(d.room)).map(d => devOut(d, false)), presence: presenceOut(), tpin: D.tabletPin ? { slides: !!D.tabletPin.slides } : null, photos: D.photos && D.photos.list.length ? { n: D.photos.list.length, night: !!D.photos.night } : null, ...AUTO.stateOut(u) };
}
route('GET', '/api/status', 'user', async (ctx) => {
  if (ctx.url.searchParams.get('fresh')) await checkAll(true); else checkAll(false); /* nur „Erneut pruefen“ wartet */
  return statusFor(ctx.user);
});

/* ------------------------------------------------------------ Live-Ereignisse (Server-Sent Events)
   Je Verbindung wird gemerkt, was zuletzt gesendet wurde; gesendet wird nur bei echter Aenderung.
   Ereignisse: status (Statuslicht + Dienststatus), knx (Zustand der eigenen Raeume), reload (Konfiguration geaendert). */
const sse = new Set();
const BOOT_ID = Date.now().toString(36) + '-' + process.pid;
function sseSend(c, ev, data) {
  try { c.res.write('event: ' + ev + '\ndata: ' + JSON.stringify(data) + '\n\n'); } catch (e) { sse.delete(c); }
}
function sseUser(c) {
  const u = getUser(c.uid);
  if (!u || (u.sv || 0) !== c.sv) { sseSend(c, 'logout', {}); try { c.res.end(); } catch (e) { /* zu */ } sse.delete(c); return null; }
  return u;
}
function pushStatus(c, force) {
  const u = sseUser(c); if (!u) return;
  const sl = statuslightFor(u), st = statusFor(u);
  const key = JSON.stringify([Object.assign({}, sl, { ts: 0 }), st]);
  if (!force && key === c.lastStatus) return;
  c.lastStatus = key; sseSend(c, 'status', { sl, status: st });
}
function pushKnx(c, force) {
  const u = sseUser(c); if (!u || !knxLevel(u)) return;
  const k = knxStateFor(u), key = JSON.stringify(k);
  if (!force && key === c.lastKnx) return;
  c.lastKnx = key; sseSend(c, 'knx', k);
}
const debounce = (fn, ms) => { let t = null; return () => { if (!t) t = setTimeout(() => { t = null; fn(); }, ms); }; };
const notifyStatus = debounce(() => { for (const c of sse) pushStatus(c, false); pushCheck(); }, 300);
const notifyKnx = debounce(() => { for (const c of sse) pushKnx(c, false); }, 120);
/* Protokoll: nur der Hinweis „neue Einträge“; Inhalte holt die Oberfläche mit Rechteprüfung über /api/journal */
const notifyJournal = debounce(() => { for (const c of sse) sseSend(c, 'journal', { t: Date.now() }); }, 500);
let reloadBy = '';
const notifyReloadNow = debounce(() => { for (const c of sse) sseSend(c, 'reload', { by: reloadBy }); reloadBy = ''; notifyStatus(); notifyKnx(); }, 300);
const notifyReload = by => { if (by) reloadBy = by; notifyReloadNow(); };
setInterval(() => { for (const c of sse) { try { c.res.write('event: ping\ndata: {}\n\n'); } catch (e) { sse.delete(c); } } }, 25000).unref();
route('GET', '/api/events', 'user', async (ctx) => {
  ctx.done = true;
  if (ctx.sess.em) { ctx.res.writeHead(204); ctx.res.end(); return; }
  ctx.res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no', Connection: 'keep-alive' });
  ctx.res.write('retry: 5000\n\n');
  const c = { res: ctx.res, uid: ctx.user.id, sv: ctx.user.sv || 0, lastStatus: '', lastKnx: '' };
  sse.add(c);
  /* Server-Start-Kennung: Nach einem Neustart (z. B. Daten außerhalb der Oberfläche geändert) lädt die Oberfläche neu */
  sseSend(c, 'hello', { boot: BOOT_ID });
  ctx.req.on('close', () => sse.delete(c));
  pushStatus(c, true); pushKnx(c, true); pushHints(c, true);
});
route('GET', '/api/statuslight', 'user', async (ctx) => {
  if (ctx.url.searchParams.get('fresh')) { await Promise.all([checkAll(true), rhPollAll()]); if (isAdmin(ctx.user)) await Promise.all((process.env.HOMEHUB_NO_NETCHECK ? [] : [checkCerts(), checkProxy()]).concat(hostState || pveClient() ? [checkHost()] : [])).catch(() => {}); slTick(); }
  return statuslightFor(ctx.user);
});
const ACK_REASONS = { off: 'absichtlich aus', maint: 'Wartung', known: 'bekanntes Problem' };
route('POST', '/api/statuslight/ack', 'admin', async (ctx) => {
  const key = str(ctx.body.key, 120), now = Date.now();
  const cur = statuslightFor(ctx.user).reasons.find(r => r.key === key);
  if (!cur) throw bad('Diese Störung besteht nicht (mehr).');
  if (!ACK_REASONS[ctx.body.reason]) throw bad('Bitte einen Grund wählen.');
  const until = SL.ackUntil(ctx.body.duration, now);
  if (until === undefined) throw bad('Bitte eine Dauer wählen.');
  D.acks = D.acks || {};
  D.acks[key] = { by: ctx.user.name || ctx.user.username, reason: ctx.body.reason, note: str(ctx.body.note, 200), until, at: now };
  save(); notifyStatus(); console.log('Statuslicht: ' + key + ' quittiert von ' + ctx.user.username + ' (' + ACK_REASONS[ctx.body.reason] + ')');
  return statuslightFor(ctx.user);
});
route('DELETE', '/api/statuslight/ack/:key', 'admin', async (ctx) => {
  const key = decodeURIComponent(ctx.params.key);
  if (D.acks && D.acks[key]) { delete D.acks[key]; save(); notifyStatus(); console.log('Statuslicht: Quittierung ' + key + ' aufgehoben von ' + ctx.user.username); }
  return statuslightFor(ctx.user);
});
/* Angemeldete Geräte (eigene Sitzungen) */
function sessionsOf(u, cur) {
  const now = Date.now();
  return Object.entries(D.sessions || {}).filter(([, r]) => r.uid === u.id && r.sv === (u.sv || 0) && r.exp > now)
    .map(([sid, r]) => ({ id: sessId(sid), current: sid === cur, ua: r.ua || 'Gerät', app: !!r.app, em: !!r.em, created: r.created, last: r.last, exp: r.exp, push: !!(D.pushSubs && D.pushSubs[sid]) }))
    .sort((a, b) => (b.current - a.current) || (b.last - a.last));
}
route('GET', '/api/sessions', 'user', async (ctx) => ({ sessions: sessionsOf(ctx.user, ctx.sess.sid), legacy: !ctx.sess.sid }));
route('DELETE', '/api/sessions/:id', 'user', async (ctx) => {
  const sid = Object.keys(D.sessions || {}).find(k => sessId(k) === ctx.params.id && D.sessions[k].uid === ctx.user.id);
  if (!sid) throw new HttpErr(404, 'Dieses Gerät ist nicht (mehr) angemeldet.');
  dropSession(sid); save();
  if (sid === ctx.sess.sid) setCookie(ctx.res, ctx.req, '', 0);
  return { ok: true, sessions: sessionsOf(ctx.user, ctx.sess.sid) };
});
route('POST', '/api/sessions/others', 'user', async (ctx) => {
  if (ctx.sess.em) throw bad('Im Notfallmodus nicht möglich.');
  for (const [sid, r] of Object.entries(D.sessions || {})) if (r.uid === ctx.user.id && sid !== ctx.sess.sid) dropSession(sid);
  ctx.user.sv = (ctx.user.sv || 0) + 1;   /* macht auch ältere Cookies ohne Sitzungs-Eintrag ungültig */
  issue(ctx, ctx.user, false, { sid: ctx.sess.sid || undefined, ua: uaLabel(ctx.req) });
  save();
  return { ok: true, sessions: sessionsOf(ctx.user, (readSessionFromSet(ctx) || {}).sid || ctx.sess.sid) };
});
function readSessionFromSet(ctx) { const sc = [].concat(ctx.res.getHeader('Set-Cookie') || [])[0] || ''; const m = /hh_sid=([^;]*)/.exec(sc); if (!m) return null; const p = Buffer.from(decodeURIComponent(m[1]).split('.')[0], 'base64url').toString(); return { sid: p.split('|')[4] }; }

/* ---------- Web-Push: Abo je Sitzung (Gerät), Auslöser = Wechsel des eigenen Statuslichts */
function vapid() {
  if (!D.vapid) { const v = PUSH.newVapid(); D.vapid = { publicKey: v.publicKey, privEnc: L.enc(JSON.stringify(v.privateJwk)) }; save(); }
  return { publicKey: D.vapid.publicKey, privateJwk: JSON.parse(dec(D.vapid.privEnc)) };
}
const pushSubject = () => D.settings.publicUrl || 'https://homehub.invalid';
const PREFS0 = { red: true, amber: false, clear: true, hints: true, auto: true, apps: true, weekly: true, quiet: { on: false, from: '22:00', to: '07:00', redLoud: true } };
const hhmm = v => (/^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : null);
function cleanPrefs(p, base) {
  p = p || {}; const b = Object.assign({}, PREFS0, base || {}); const q = Object.assign({}, PREFS0.quiet, b.quiet || {}, p.quiet || {});
  return { red: 'red' in p ? !!p.red : b.red, amber: 'amber' in p ? !!p.amber : b.amber, clear: 'clear' in p ? !!p.clear : b.clear, hints: 'hints' in p ? !!p.hints : b.hints !== false, auto: 'auto' in p ? !!p.auto : b.auto !== false,
    apps: 'apps' in p ? !!p.apps : b.apps !== false, weekly: 'weekly' in p ? !!p.weekly : b.weekly !== false,
    quiet: { on: !!q.on, from: hhmm(q.from) || '22:00', to: hhmm(q.to) || '07:00', redLoud: q.redLoud !== false } };
}
function pushSid(ctx) { if (!ctx.sess.sid) throw bad('Bitte einmal neu laden – diese Anmeldung kennt das Gerät noch nicht.'); return ctx.sess.sid; }
route('GET', '/api/push', 'user', async (ctx) => {
  const e = ctx.sess.sid && D.pushSubs && D.pushSubs[ctx.sess.sid];
  return { key: vapid().publicKey, subscribed: !!e, prefs: e ? e.prefs : PREFS0, endpointHost: e ? new URL(e.sub.endpoint).host : '' };
});
route('POST', '/api/push', 'user', async (ctx) => {
  const sid = pushSid(ctx), sub = ctx.body.subscription || {};
  let u; try { u = new URL(String(sub.endpoint || '')); } catch (e) { throw bad('Ungültiges Push-Abo.'); }
  if (u.protocol !== 'https:' || !sub.keys || PUSH.fromB64u(sub.keys.p256dh).length !== 65 || PUSH.fromB64u(sub.keys.auth).length < 16) throw bad('Ungültiges Push-Abo.');
  D.pushSubs = D.pushSubs || {};
  for (const [k, v] of Object.entries(D.pushSubs)) if (v.sub.endpoint === sub.endpoint && k !== sid) delete D.pushSubs[k];
  const old = D.pushSubs[sid];
  D.pushSubs[sid] = { sub: { endpoint: u.href, keys: { p256dh: String(sub.keys.p256dh), auth: String(sub.keys.auth) } }, prefs: cleanPrefs(ctx.body.prefs, old && old.prefs), created: Date.now() };
  save();
  return { ok: true, prefs: D.pushSubs[sid].prefs };
});
route('PUT', '/api/push/prefs', 'user', async (ctx) => {
  const e = D.pushSubs && D.pushSubs[pushSid(ctx)]; if (!e) throw bad('Auf diesem Gerät sind Benachrichtigungen nicht eingeschaltet.');
  e.prefs = cleanPrefs(ctx.body.prefs, e.prefs); save();
  return { ok: true, prefs: e.prefs };
});
route('DELETE', '/api/push', 'user', async (ctx) => { if (ctx.sess.sid && D.pushSubs) { delete D.pushSubs[ctx.sess.sid]; save(); } return { ok: true }; });
route('POST', '/api/push/test', 'user', async (ctx) => {
  const e = D.pushSubs && D.pushSubs[pushSid(ctx)]; if (!e) throw bad('Auf diesem Gerät sind Benachrichtigungen nicht eingeschaltet.');
  const r = await PUSH.send(e.sub, { title: 'HomeHub', body: 'Testbenachrichtigung – so sieht eine Meldung bei Rot aus.', tag: 'test', url: '/#/warum' }, vapid(), pushSubject(), { ttl: 600 });
  if (r.gone) { delete D.pushSubs[ctx.sess.sid]; save(); throw bad('Das Abo ist abgelaufen. Bitte Benachrichtigungen neu erlauben.'); }
  if (!r.ok) throw new HttpErr(502, 'Der Push-Dienst hat nicht angenommen' + (r.status ? ' (HTTP ' + r.status + ')' : r.error ? ': ' + r.error : '') + '. Hat das Portal Internet?');
  return { ok: true };
});
function inQuiet(q, d) {
  if (!q || !q.on) return false;
  const m = d.getHours() * 60 + d.getMinutes(), t = v => +v.slice(0, 2) * 60 + +v.slice(3);
  const a = t(q.from), b = t(q.to);
  return a <= b ? m >= a && m < b : m >= a || m < b;
}
/* Statuslicht-Wechsel je Benutzer erkennen und an die abonnierten Geräte melden.
   Rot (Standard an), Bernstein (optional), Entwarnung (Standard an); dieselbe Meldung höchstens alle 6 h; Quittiertes zählt nicht. */
const pushState = new Map();
let pushBusy = false;
async function pushCheck() {
  if (pushBusy || !D.pushSubs || !Object.keys(D.pushSubs).length) return;
  pushBusy = true;
  try {
    const now = Date.now(), byUser = new Map();
    for (const [sid, e] of Object.entries(D.pushSubs)) { const r = D.sessions && D.sessions[sid]; if (r) (byUser.get(r.uid) || byUser.set(r.uid, []).get(r.uid)).push([sid, e]); }
    for (const [uid, subs] of byUser) {
      const u = getUser(uid); if (!u) continue;
      const sl = statuslightFor(u), st = pushState.get(uid);
      if (!st) { pushState.set(uid, { level: sl.level, sent: {} }); continue; }   /* erster Stand nach dem Start: nur merken */
      if (st.level === sl.level) continue;
      const prev = st.level; st.level = sl.level;
      const act = sl.reasons.filter(r => !r.paused), top = act[0];
      let kind = null;
      if (sl.level === 'err') kind = 'red'; else if (sl.level === 'warn' && prev === 'ok') kind = 'amber'; else if (prev === 'err' || (prev === 'warn' && sl.level === 'ok')) kind = 'clear';
      if (!kind) continue;
      const key = kind + ':' + (top ? top.key : '');
      if (kind !== 'clear' && st.sent[key] && now - st.sent[key] < 6 * 3600e3) continue;
      st.sent[key] = now;
      const more = act.length > 1 ? ' (+' + (act.length - 1) + ' weitere)' : '';
      const msg = kind === 'red' ? { title: 'Statuslicht Rot', body: (top ? top.text : 'Störung') + more }
        : kind === 'amber' ? { title: 'Statuslicht Bernstein', body: (top ? top.text : 'Störung') + more }
        : sl.level === 'ok' ? { title: 'Wieder alles in Ordnung', body: sl.summary || 'Das Statuslicht ist grün.' } : { title: 'Entwarnung', body: 'Nur noch: ' + (top ? top.text : '') };
      for (const [sid, e] of subs) {
        const p = e.prefs || PREFS0;
        if ((kind === 'red' && !p.red) || (kind === 'amber' && !p.amber) || (kind === 'clear' && !p.clear)) continue;
        const silent = inQuiet(p.quiet, new Date()) && !(kind === 'red' && p.quiet && p.quiet.redLoud);
        PUSH.send(e.sub, Object.assign(msg, { tag: 'statuslicht', url: '/#/warum', silent }), vapid(), pushSubject(), { urgency: kind === 'red' ? 'high' : 'normal', topic: 'statuslicht' })
          .then(r => { if (r.gone && D.pushSubs[sid]) { delete D.pushSubs[sid]; save(); } else if (!r.ok) console.log('Push an ' + uid + ' fehlgeschlagen: ' + (r.status || r.error)); });
      }
      console.log('Push: ' + kind + ' an ' + uid + ' (' + msg.body + ')');
    }
  } catch (e) { console.error('Push-Pruefung:', e && e.message); }
  pushBusy = false;
}

/* ------------------------------------------------------------ Hinweise zum Haus (seit 2.7.0, Konzept mockup/konzept-haus-erweiterungen.md)
   Feste Regeln, die nur hinweisen und nie selbst schalten: Licht lange an, Außenlicht bei Tageslicht, nachts noch Lichter an.
   Ergebnis je Person (nur ihre Räume) per SSE „hints“, Push für neue Hinweise (nicht 23:45–6:30, außer „nachts“). */
const HINT_ROOMS_LONG = /keller|dachboden|hauswirtschaft|hwr|abstell|garage/i, HINT_ROOMS_DAY = /außen|aussen|garten|terrasse|carport|einfahrt/i;
function hintCfg() {
  const h = D.settings.hints || {}, rooms = D.knx.rooms, ids = new Set(rooms.map(r => r.id));
  const pick = (v, re) => Array.isArray(v) ? v.filter(i => ids.has(i)) : rooms.filter(r => re.test(r.name) || re.test(r.id)).map(r => r.id);
  const lux = D.knx.devices.filter(d => d.type === 'sensor' && d.unit === 'lx');
  const l = h.long || {}, dy = h.day || {}, n = h.night || {}, a = h.away || {};
  return {
    long: { on: l.on !== false, rooms: pick(l.rooms, HINT_ROOMS_LONG), hours: clamp(+l.hours || 2, 0.5, 24) },
    day: { on: dy.on !== false, rooms: pick(dy.rooms, HINT_ROOMS_DAY), dev: lux.some(d => d.id === dy.dev) ? dy.dev : (lux[0] ? lux[0].id : ''), lux: clamp(+dy.lux || 2000, 10, 100000), mins: clamp(+dy.mins || 30, 5, 240) },
    night: { on: n.on !== false, time: hhmm(n.time) || '23:30', min: clamp(Math.round(+n.min || 3), 1, 50) },
    away: { on: !!a.on }
  };
}
const onSince = new Map();
let luxSince = 0, hints = [], hintTimer = null;
const hintFirst = new Map();   /* Schlüssel → erstes Auftreten (Push höchstens einmal je 12 h) */
const durText = ms => { const m = Math.round(ms / 60000), h = Math.floor(m / 60); return h ? h + ' h' + (m % 60 ? ' ' + (m % 60) + ' min' : '') : m + ' min'; };
const devLabel = d => d.name === 'Licht' ? 'Licht ' + roomName(d.room) : d.name;
const hmOf = t => { const d = new Date(t); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };
function trackOn(d, s) { if (d.type === 'blind') return; if (s.on) { if (!onSince.has(d.id)) onSince.set(d.id, Date.now()); } else onSince.delete(d.id); }
function hintEval() {
  clearTimeout(hintTimer); hintTimer = null;
  const out = [], now = Date.now();
  if (knxPolled && knx.ok) {
    const c = hintCfg(), st = id => knxState[id] || {};
    const lights = D.knx.devices.filter(d => d.type === 'light' || d.type === 'dimmer');
    if (c.long.on) for (const d of lights) {
      if (!c.long.rooms.includes(d.room) || !st(d.id).on || !onSince.has(d.id)) continue;
      const t = onSince.get(d.id); if (now - t < c.long.hours * 3600e3) continue;
      out.push({ key: 'long:' + d.id + ':' + t, kind: 'long', ic: 'bulb', title: devLabel(d) + ' seit ' + durText(now - t) + ' an', sub: roomName(d.room) + ' · eingeschaltet ' + hmOf(t), rooms: [d.room], devs: [d.id] });
    }
    if (c.day.on && c.day.dev) {
      const s = st(c.day.dev), fresh = s.val != null && now - (s.valTs || 0) < SENSOR_STALE_MS;
      if (fresh && s.val >= c.day.lux) { if (!luxSince) luxSince = now; } else luxSince = 0;
      if (luxSince && now - luxSince >= c.day.mins * 60000) for (const d of D.knx.devices) {
        if ((d.type !== 'light' && d.type !== 'dimmer') || !c.day.rooms.includes(d.room) || !st(d.id).on) continue;
        out.push({ key: 'day:' + d.id + ':' + new Date(now).toDateString(), kind: 'day', ic: 'sun', title: devLabel(d) + ' bei Tageslicht an', sub: 'Helligkeit ' + Math.round(s.val).toLocaleString('de-DE') + ' lx · seit ' + durText(now - luxSince) + ' über ' + c.day.lux.toLocaleString('de-DE') + ' lx', rooms: [d.room], devs: [d.id] });
      }
    }
    if (c.away.on && presConfigured() && presState.anyone === false) {
      const on = lights.filter(d => st(d.id).on), open = D.knx.devices.filter(d => d.type === 'blind' && (knxPolled && (knxState[d.id] || {}).fb) && (st(d.id).pos || 0) < 100);
      if (on.length || open.length) out.push({ key: 'away:' + presState.since, kind: 'away', ic: 'logout', title: '', sub: '', rooms: [...new Set(on.concat(open).map(d => d.room))], devs: on.map(d => d.id), blinds: open.map(d => d.id) });
    }
    if (c.night.on) {
      const d0 = new Date(now), [hh, mm] = c.night.time.split(':').map(Number);
      const start = new Date(d0); start.setHours(hh, mm, 0, 0);
      if (now < start.getTime()) start.setDate(start.getDate() - 1);
      const end = new Date(start); end.setDate(end.getDate() + (hh >= 6 ? 1 : 0)); end.setHours(6, 0, 0, 0);
      if (now >= start.getTime() && now < end.getTime()) {
        const on = lights.filter(d => st(d.id).on);
        if (on.length) out.push({ key: 'night:' + start.toDateString(), kind: 'night', ic: 'moon', min: c.night.min, title: '', sub: '', rooms: [...new Set(on.map(d => d.room))], devs: on.map(d => d.id) });
      }
    }
  }
  const before = hints.map(h => h.key).join('|');
  hints = out;
  if (hints.map(h => h.key).join('|') !== before) { for (const c of sse) pushHints(c, false); hintPush(); }
}
const hintEvalSoon = () => { if (!hintTimer) { hintTimer = setTimeout(hintEval, 1500); hintTimer.unref(); } };
setInterval(hintEval, 60000).unref();
/* Hinweise für eine Person: nur Geräte ihrer Räume, ohne ausgeblendete; „nachts“ zählt nur ihre Lichter */
function hintsFor(u) {
  if (!knxLevel(u)) return [];
  const allowed = new Set(isAdmin(u) ? D.knx.rooms.map(r => r.id) : userRooms(u)), now = Date.now(), off = u.hintOff || {};
  const out = [];
  for (const h of hints) {
    if (off[h.key] && off[h.key] > now) continue;
    const mineOf = l => (l || []).filter(id => { const d = D.knx.devices.find(x => x.id === id); return d && allowed.has(d.room); });
    const devs = mineOf(h.devs), blinds = mineOf(h.blinds);
    if (!devs.length && !blinds.length) continue;
    const o = { key: h.key, kind: h.kind, ic: h.ic, title: h.title, sub: h.sub, devs, rooms: h.rooms.filter(r => allowed.has(r)) };
    if (h.kind === 'away') {
      o.blinds = blinds;
      o.title = 'Alle sind weg';
      o.sub = [devs.length ? 'noch ' + devs.length + (devs.length === 1 ? ' Licht' : ' Lichter') + ' an' : '', blinds.length ? blinds.length + (blinds.length === 1 ? ' Rollladen' : ' Rollläden') + ' offen' : ''].filter(Boolean).join(', ') + ' – Szene „Abwesend“?';
    }
    if (h.kind === 'night') {
      if (devs.length < h.min) continue;
      const byRoom = new Map(); for (const id of devs) { const d = D.knx.devices.find(x => x.id === id); byRoom.set(d.room, (byRoom.get(d.room) || 0) + 1); }
      o.title = 'Noch ' + devs.length + ' Lichter an';
      o.sub = [...byRoom].map(([r, n]) => roomName(r) + (n > 1 ? ' (' + n + ')' : '')).join(', ');
    }
    out.push(o);
  }
  return out;
}
function pushHints(c, force) {
  const u = sseUser(c); if (!u || !knxLevel(u)) return;
  const h = hintsFor(u), key = JSON.stringify(h.map(x => [x.key, x.title]));
  if (!force && key === c.lastHints) return;
  c.lastHints = key; sseSend(c, 'hints', { hints: h });
}
function hintPush() {
  if (!D.pushSubs || !Object.keys(D.pushSubs).length) return;
  const now = Date.now(), d = new Date(now), m = d.getHours() * 60 + d.getMinutes(), quiet = m >= 23 * 60 + 45 || m < 6 * 60 + 30;
  for (const [k, t] of hintFirst) if (now - t > 12 * 3600e3) hintFirst.delete(k);
  const fresh = hints.filter(h => !hintFirst.has(h.key));
  for (const h of fresh) hintFirst.set(h.key, now);
  if (!fresh.length) return;
  for (const [sid, e] of Object.entries(D.pushSubs)) {
    const r = D.sessions && D.sessions[sid], u = r && getUser(r.uid); if (!u) continue;
    const p = e.prefs || PREFS0; if (p.hints === false) continue;
    const mine = hintsFor(u).filter(h => fresh.some(f => f.key === h.key) && (!quiet || h.kind === 'night'));
    for (const h of mine) {
      PUSH.send(e.sub, { title: 'HomeHub · Hinweis', body: h.title + (h.sub ? ' – ' + h.sub : ''), tag: 'hint-' + h.kind, url: '/#/', silent: inQuiet(p.quiet, d) }, vapid(), pushSubject(), { urgency: 'normal', topic: 'hint-' + h.kind })
        .then(x => { if (x.gone && D.pushSubs[sid]) { delete D.pushSubs[sid]; save(); } });
    }
  }
}
route('GET', '/api/hints', 'user', async (ctx) => ({ hints: hintsFor(ctx.user) }));
route('POST', '/api/hints/dismiss', 'user', async (ctx) => {
  const key = str(ctx.body.key, 120); if (!key) throw bad('Welcher Hinweis?');
  /* „Für heute“: bis Mitternacht, abends und nachts bis 6 Uhr am nächsten Morgen */
  const d = new Date(), until = new Date(d);
  if (d.getHours() >= 18) { until.setDate(until.getDate() + 1); until.setHours(6, 0, 0, 0); } else if (d.getHours() < 6) until.setHours(6, 0, 0, 0); else until.setHours(24, 0, 0, 0);
  const u = ctx.user, now = Date.now(); u.hintOff = Object.fromEntries(Object.entries(u.hintOff || {}).filter(([, t]) => t > now)); u.hintOff[key] = until.getTime(); save();
  for (const c of sse) if (c.uid === u.id) pushHints(c, false);
  return { ok: true, hints: hintsFor(u) };
});
route('GET', '/api/admin/hints', 'admin', async () => ({ cfg: hintCfg(), rooms: D.knx.rooms, lux: D.knx.devices.filter(d => d.type === 'sensor' && d.unit === 'lx').map(d => ({ id: d.id, name: d.name, room: roomName(d.room) })), presence: presConfigured() }));
route('PUT', '/api/admin/hints', 'admin', async (ctx) => {
  const b = ctx.body || {}, ids = new Set(D.knx.rooms.map(r => r.id)), rl = v => Array.isArray(v) ? v.map(String).filter(i => ids.has(i)) : undefined;
  const cur = D.settings.hints || {};
  D.settings.hints = {
    long: Object.assign({}, cur.long, b.long ? { on: !!b.long.on, rooms: rl(b.long.rooms), hours: clamp(+b.long.hours || 2, 0.5, 24) } : {}),
    day: Object.assign({}, cur.day, b.day ? { on: !!b.day.on, rooms: rl(b.day.rooms), dev: str(b.day.dev, 40), lux: clamp(+b.day.lux || 2000, 10, 100000), mins: clamp(Math.round(+b.day.mins) || 30, 5, 240) } : {}),
    night: Object.assign({}, cur.night, b.night ? { on: !!b.night.on, time: hhmm(String(b.night.time || '')) || '23:30', min: clamp(Math.round(+b.night.min) || 3, 1, 50) } : {}),
    away: Object.assign({}, cur.away, b.away ? { on: !!b.away.on } : {})
  };
  if (b.night && b.night.time && !hhmm(String(b.night.time))) throw bad('Uhrzeit bitte als HH:MM, z. B. 23:30.');
  save(); hintEval();
  return { ok: true, cfg: hintCfg() };
});

/* ------------------------------------------------------------ Anwesenheit über die UniFi-Konsole (seit 2.8.0)
   D.presence = { url, keyEnc, fp, site, awayMin, people: { <uid>: [mac, …] } }. Jede Minute die verbundenen Geräte holen.
   „Weg“ erst nach awayMin ohne Kontakt (Handys geben im Schlaf das WLAN kurz ab). HomeHub schlägt nur vor (Hinweis „away“). */
const UNIFI = require('./unifi');
const PRES_POLL_MS = +process.env.HOMEHUB_PRESENCE_MS || 60000;
const presState = { ok: false, err: '', lastPoll: 0, seen: new Map(), clients: [], people: {}, anyone: null, since: 0 };
const presCfg = () => { const p = D.presence; return p && p.url && p.keyEnc && p.fp ? p : null; };
const presConfigured = () => !!(presCfg() && Object.values(presCfg().people || {}).some(l => l.length));
async function presPoll() {
  const p = presCfg(); if (!p) { presState.ok = false; return; }
  try {
    const r = await UNIFI.listClients({ url: p.url, key: dec(p.keyEnc), fp: p.fp, site: p.site });
    if (r.site !== p.site) { p.site = r.site; save(); }
    const now = Date.now();
    for (const c of r.clients) presState.seen.set(c.mac, now);
    presState.clients = r.clients; presState.ok = true; presState.err = ''; presState.lastPoll = now;
  } catch (e) { presState.ok = false; presState.err = e.message; presState.lastPoll = Date.now(); }
  presEval();
}
function presEval() {
  const p = presCfg(); if (!p) return;
  /* Abfrage gestört: letzten Stand behalten, sonst wären nach awayMin alle „weg“ */
  if (presState.lastPoll && !presState.ok && Object.keys(presState.people).length) return;
  const now = Date.now(), away = +process.env.HOMEHUB_PRESENCE_AWAY_MS || clamp(+p.awayMin || 15, 3, 120) * 60000, before = JSON.stringify(presState.people);
  for (const [uid, macs] of Object.entries(p.people || {})) {
    if (!macs.length || !getUser(uid)) { delete presState.people[uid]; continue; }
    const last = Math.max(0, ...macs.map(m => presState.seen.get(m) || 0));
    /* Vor der ersten erfolgreichen Abfrage nach dem Start: als zu Hause annehmen (kein falscher „alle weg“-Hinweis) */
    const home = !presState.lastPoll || !presState.ok ? true : now - last < away;
    const cur = presState.people[uid];
    if (!cur || cur.home !== home) presState.people[uid] = { home, since: cur ? now : (home ? (last || now) : (last ? last + away : now)) };
  }
  const anyone = Object.values(presState.people).some(x => x.home);
  if (presState.anyone !== anyone) { const was = presState.anyone; presState.since = now; presState.anyone = anyone; if (was !== null) AUTO.presence(anyone).catch(e => console.error('Automatik:', e.message)); }
  if (JSON.stringify(presState.people) !== before) { notifyKnx(); hintEval(); }
}
if (PRES_POLL_MS > 0) { setTimeout(presPoll, 3000).unref(); setInterval(presPoll, PRES_POLL_MS).unref(); }
/* Für /api/knx/state: wer ist zu Hause (Namen, keine Geräte) */
function presenceOut() {
  if (!presConfigured()) return undefined;
  const people = Object.entries(presState.people).map(([uid, x]) => { const u = getUser(uid); return u ? { id: uid, name: u.name || u.username, home: x.home, since: x.since } : null; }).filter(Boolean);
  return { anyoneHome: people.some(x => x.home), since: presState.since, ok: presState.ok, people };
}
route('POST', '/api/admin/presence/probe', 'admin', async (ctx) => {
  const url = str(ctx.body.url, 200).replace(/\/$/, '');
  try { return Object.assign({ ok: true, url }, await UNIFI.probe(url)); } catch (e) { throw bad(e.message); }
});
route('GET', '/api/admin/presence', 'admin', async () => {
  const p = D.presence || {}, now = Date.now();
  const known = new Map(presState.clients.map(c => [c.mac, c]));
  for (const macs of Object.values(p.people || {})) for (const m of macs) if (!known.has(m)) known.set(m, { mac: m, name: '', ip: '', type: '' });
  const owner = {}; for (const [uid, macs] of Object.entries(p.people || {})) for (const m of macs) owner[m] = uid;
  return { configured: !!presCfg(), url: p.url || '', fp: p.fp || '', hasKey: !!p.keyEnc, awayMin: p.awayMin || 15, ok: presState.ok, err: presState.err, lastPoll: presState.lastPoll,
    clients: [...known.values()].map(c => ({ mac: c.mac, name: c.name, ip: c.ip, type: c.type, online: presState.clients.some(x => x.mac === c.mac), seen: presState.seen.get(c.mac) || 0, owner: owner[c.mac] || '' }))
      .sort((a, b) => (b.owner ? 1 : 0) - (a.owner ? 1 : 0) || (a.name || 'zzz').localeCompare(b.name || 'zzz')),
    users: D.users.filter(u => u.role !== 'Tablet').map(u => ({ id: u.id, name: u.name || u.username })), presence: presenceOut() || null, now };
});
route('PUT', '/api/admin/presence', 'admin', async (ctx) => {
  const b = ctx.body || {}, cur = D.presence || {};
  if (b.remove) { delete D.presence; presState.people = {}; presState.ok = false; presState.clients = []; save(); notifyKnx(); hintEval(); return { ok: true }; }
  const url = b.url != null ? str(b.url, 200).replace(/\/$/, '') : cur.url;
  if (url) { try { UNIFI.probe && new URL(url); if (!/^https:\/\//.test(url)) throw 0; } catch (e) { throw bad('Bitte die Adresse mit https:// angeben, z. B. https://192.168.1.1'); } }
  const next = Object.assign({}, cur, { url });
  if (b.fp) next.fp = UNIFI.fpText(b.fp);
  if (url !== cur.url && !b.fp) throw bad('Bitte zuerst „Verbindung prüfen“, damit der Fingerabdruck des Zertifikats gespeichert wird.');
  if (typeof b.key === 'string' && b.key.trim()) { if (!/^[\w.~+/=-]{16,200}$/.test(b.key.trim())) throw bad('Der API-Schlüssel hat ein unbekanntes Format.'); next.keyEnc = L.enc(b.key.trim()); }
  if (b.awayMin != null) next.awayMin = clamp(Math.round(+b.awayMin) || 15, 3, 120);
  if (b.people && typeof b.people === 'object') {
    const ids = new Set(D.users.filter(u => u.role !== 'Tablet').map(u => u.id)), people = {};
    for (const [uid, macs] of Object.entries(b.people)) if (ids.has(uid) && Array.isArray(macs)) { const l = [...new Set(macs.map(UNIFI.normMac).filter(m => m.length === 17))].slice(0, 5); if (l.length) people[uid] = l; }
    next.people = people;
  }
  if (url !== cur.url) next.site = '';
  D.presence = next; save();
  if (b.key || b.fp || b.url != null) await presPoll(); else presEval();
  if (!presState.ok && presState.err && (b.key || b.fp)) return { ok: false, error: presState.err };
  return { ok: true };
});

/* ------------------------------------------------------------ Sprechen am Wand-Tablet (seit 2.9.0)
   Tablet nimmt auf (höchstens 10 s), HomeHub reicht die Aufnahme mit eigenem Schlüssel an Haus-KI weiter.
   Haus-KI erkennt den Text, nutzt Schnellbefehle und das Sprachmodell nur mit Haus-Werkzeugen und schaltet
   über HomeHub im Namen des Tablet-Kontos (X-HomeHub-User). D.voice = { url, keyEnc }. */
const voiceCfg = () => D.voice && D.voice.url && D.voice.keyEnc ? D.voice : null;
const VOICE_TYPES = /^audio\/(webm|ogg|mp4|mpeg|wav|x-wav|aac)(;[\w =.,/-]*)?$/i;
const voiceAllowed = u => !!voiceCfg() && (u.role === 'Tablet' || isAdmin(u)) && knxLevel(u) === 'control';
route('POST', '/api/voice', 'user', async (ctx) => {
  const v = voiceCfg(), u = ctx.user;
  if (!v) throw new HttpErr(404, 'Sprechen am Tablet ist nicht eingerichtet.');
  if (ctx.sess.em || ctx.sess.svc || !voiceAllowed(u)) throw new HttpErr(403, 'Sprechen ist für Tablet-Konten mit Schaltrecht gedacht.');
  const type = String(ctx.req.headers['content-type'] || '');
  if (!VOICE_TYPES.test(type)) throw bad('Unbekanntes Audioformat.');
  const buf = await readRaw(ctx.req, 2 * 1024 * 1024);
  if (buf.length < 400) throw bad('Die Aufnahme ist zu kurz.');
  let r, j = null;
  try { r = await fetch(v.url, { method: 'POST', headers: { 'Content-Type': type, Authorization: 'Bearer ' + dec(v.keyEnc), 'X-HomeHub-User': u.username, 'X-HomeHub-Via': 'Tablet · Sprache' }, body: buf, signal: AbortSignal.timeout(45000) }); }
  catch (e) { throw new HttpErr(502, 'Haus-KI nicht erreichbar: ' + (e.name === 'TimeoutError' ? 'keine Antwort in 45 s' : (e.cause && e.cause.code) || e.message)); }
  try { j = await r.json(); } catch (e) { /* keine JSON-Antwort */ }
  if (!r.ok) throw new HttpErr(502, j && (j.error || j.detail) ? 'Haus-KI: ' + str(String(j.error || j.detail), 200) : 'Haus-KI antwortet mit HTTP ' + r.status + '.');
  const out = { heard: str(j && j.heard, 300), text: str(j && j.text, 1000), done: Array.isArray(j && j.done) ? j.done.slice(0, 20).map(x => str(String(x), 120)) : [] };
  /* Vorlesen (Haus-KI ab 1.18.1, optional): WAV als Base64. Nur echte WAV-Dateien bis 3 MB, sonst ohne Ton weiter. */
  if (wavOk(j && j.audio)) { out.audio = j.audio; out.audioType = 'audio/wav'; }
  /* Timer gestellt (Haus-KI ab 1.20.1): sofort als Chip anzeigen */
  const tm = j && j.timer;
  if (tm && typeof tm === 'object' && +tm.seconds > 0) out.timer = { seconds: Math.min(Math.round(+tm.seconds), 7 * 86400), label: str(tm.label, 60) };
  return out;
}, { bin: true });
function wavOk(a) {
  if (typeof a !== 'string' || a.length > 4 * 1024 * 1024 || !/^[A-Za-z0-9+/]+={0,2}$/.test(a)) return false;
  const wav = Buffer.from(a, 'base64');
  return wav.length > 44 && wav.toString('latin1', 0, 4) === 'RIFF' && wav.toString('latin1', 8, 12) === 'WAVE';
}

/* ------------------------------------------------------------ Meldungen am Wand-Tablet (seit 2.13.0, Konzept mockup/konzept-tablet-meldungen.md)
   Das Tablet fragt alle 15 s; HomeHub holt bei Haus-KI (GET <Basis>/alerts) ab. Haus-KI liefert jede Meldung genau einmal,
   deshalb hält HomeHub sie je Tablet-Konto bis zur Bestätigung (höchstens 10 min, 20 Stück). Kein Abruf ohne fragendes Tablet. */
const ALERT_KEEP_MS = 10 * 60000, ALERT_MAX = 20, ALERT_KINDS = ['timer', 'reminder', 'message'];
const alertBuf = new Map();   // username -> { items: [], timers: [], at }
const voiceSub = (v, name) => new URL(name, v.url).href;   // …/api/tablet/voice -> …/api/tablet/alerts
async function kiGet(v, u, name, ms) {
  let r, j = null;
  try { r = await fetch(voiceSub(v, name), { headers: { Authorization: 'Bearer ' + dec(v.keyEnc), 'X-HomeHub-User': u.username, 'X-HomeHub-Via': 'Tablet' }, signal: AbortSignal.timeout(ms) }); }
  catch (e) { throw new HttpErr(502, 'Haus-KI nicht erreichbar: ' + (e.name === 'TimeoutError' ? 'keine Antwort' : (e.cause && e.cause.code) || e.message)); }
  try { j = await r.json(); } catch (e) { /* keine JSON-Antwort */ }
  if (r.status === 401) throw new HttpErr(502, 'Tablet-Schlüssel in Haus-KI prüfen.');
  if (r.status === 403) throw new HttpErr(502, 'Das Tablet ist in Haus-KI ausgeschaltet.');
  if (r.status === 404) throw new HttpErr(502, 'Haus-KI kennt diese Funktion noch nicht (ab 1.20.1).');
  if (!r.ok || !j || typeof j !== 'object') throw new HttpErr(502, j && (j.error || j.detail) ? 'Haus-KI: ' + str(String(j.error || j.detail), 200) : 'Haus-KI antwortet mit HTTP ' + r.status + '.');
  return j;
}
function voiceTablet(ctx, what) {
  const v = voiceCfg(), u = ctx.user;
  if (!v) throw new HttpErr(404, 'Sprechen am Tablet ist nicht eingerichtet.');
  if (ctx.sess.em || ctx.sess.svc || !voiceAllowed(u)) throw new HttpErr(403, 'Nur für Tablet-Konten mit Schaltrecht.');
  if (v[what] === false) throw new HttpErr(404, 'In den Einstellungen ausgeschaltet.');
  return v;
}
function alertOut(b) {
  const now = Date.now();
  b.items = b.items.filter(x => now - x.at < ALERT_KEEP_MS).slice(-ALERT_MAX);
  return { alerts: b.items.map(x => Object.assign({}, x, { at: undefined })),
    timers: b.timers.map(t => ({ label: t.label, kind: t.kind, left: Math.max(0, Math.round((t.end - now) / 1000)) })).filter(t => t.left > 0) };
}
route('GET', '/api/voice/alerts', 'user', async (ctx) => {
  const v = voiceTablet(ctx, 'alerts'), u = ctx.user;
  const b = alertBuf.get(u.username) || { items: [], timers: [] };
  alertBuf.set(u.username, b);
  let err = '';
  try {
    const j = await kiGet(v, u, 'alerts', 8000), now = Date.now();
    for (const a of Array.isArray(j.alerts) ? j.alerts.slice(0, ALERT_MAX) : []) {
      if (!a || typeof a !== 'object' || a.id == null) continue;
      const id = str(a.id, 40);
      if (!id || b.items.some(x => x.id === id)) continue;
      const it = { id, text: str(a.text, 500), kind: ALERT_KINDS.includes(a.kind) ? a.kind : 'message', created: +a.created > 0 ? Math.round(+a.created) : Math.round(now / 1000), at: now };
      if (!it.text) continue;
      if (wavOk(a.audio)) { it.audio = a.audio; it.audioType = 'audio/wav'; }
      b.items.push(it);
    }
    b.timers = (Array.isArray(j.timers) ? j.timers.slice(0, 10) : []).map(t => {
      if (!t || typeof t !== 'object') return null;
      const left = +t.seconds_left > 0 ? +t.seconds_left : (+t.due > 0 ? +t.due - now / 1000 : 0);
      return left > 0 ? { label: str(t.label, 60) || 'Timer', kind: t.kind === 'reminder' ? 'reminder' : 'timer', end: now + Math.min(left, 7 * 86400) * 1000 } : null;
    }).filter(Boolean);
  } catch (e) { err = e.message; }
  const out = alertOut(b);
  if (err) { out.ok = false; out.error = err; } else out.ok = true;
  ctx.res.setHeader('Cache-Control', 'no-store');
  return out;
});
route('POST', '/api/voice/alerts/ack', 'user', async (ctx) => {
  voiceTablet(ctx, 'alerts');
  const ids = Array.isArray(ctx.body && ctx.body.ids) ? ctx.body.ids.slice(0, 50).map(x => str(x, 40)) : [];
  const b = alertBuf.get(ctx.user.username);
  if (b) b.items = b.items.filter(x => !ids.includes(x.id));
  return { ok: true, left: b ? b.items.length : 0 };
});
route('GET', '/api/voice/briefing', 'user', async (ctx) => {
  const v = voiceTablet(ctx, 'today');
  const j = await kiGet(v, ctx.user, 'briefing', 30000);
  const out = { text: str(j.text, 4000) };
  if (!out.text) throw new HttpErr(502, 'Haus-KI hat keinen Überblick geschickt.');
  if (wavOk(j.audio)) { out.audio = j.audio; out.audioType = 'audio/wav'; }
  ctx.res.setHeader('Cache-Control', 'no-store');
  return out;
});
/* ------------------------------------------------------------ Kalender am Wand-Tablet (seit 2.16.0, Mockup mockup/diashow.html)
   HomeHub holt GET <Basis>/calendar?days=N bei Haus-KI (ab 1.23.0) vom Server aus, je Konto 5 min im Speicher.
   Fehler kommen als {ok:false,error} (200), der letzte gute Stand bleibt sichtbar. */
const CAL_MS = 5 * 60000, calBuf = new Map();   // username -> { at, days, out }
const calStr = (a, n, max) => (Array.isArray(a) ? a : []).slice(0, max).map(x => str(x, n)).filter(Boolean);
function calClean(j) {
  const hm = v => /^\d{2}:\d{2}$/.test(String(v || '')) ? String(v) : '';
  return { today: /^\d{4}-\d{2}-\d{2}$/.test(String(j.today || '')) ? j.today : '', updated: +j.updated > 0 ? Math.round(+j.updated) : Math.round(Date.now() / 1000),
    days: (Array.isArray(j.days) ? j.days : []).slice(0, 14).filter(d => d && typeof d === 'object' && /^\d{4}-\d{2}-\d{2}$/.test(String(d.date || ''))).map(d => ({
      date: d.date, weekday: str(d.weekday, 20), label: str(d.label, 30), today: !!d.today, weekend: !!d.weekend, holiday: str(d.holiday, 60),
      birthdays: calStr(d.birthdays, 60, 10), waste: calStr(d.waste, 40, 6),
      events: (Array.isArray(d.events) ? d.events : []).slice(0, 30).filter(e => e && typeof e === 'object' && str(e.title, 120)).map(e => ({
        id: str(e.id, 24), title: str(e.title, 120), location: str(e.location, 120), allday: !!e.allday, start: hm(e.start), end: hm(e.end),
        span: /^\d{1,3}\/\d{1,3}$/.test(String(e.span || '')) ? e.span : '', calendar: str(e.calendar, 40), color: /^#[0-9a-fA-F]{6}$/.test(String(e.color || '')) ? e.color : '' })) })) };
}
route('GET', '/api/voice/calendar', 'user', async (ctx) => {
  const v = voiceTablet(ctx, 'calendar'), u = ctx.user;
  const days = Math.max(1, Math.min(14, parseInt(ctx.url.searchParams.get('days'), 10) || 14));
  const c = calBuf.get(u.username), now = Date.now();
  ctx.res.setHeader('Cache-Control', 'no-store');
  if (c && c.days === days && now - c.at < CAL_MS) return Object.assign({ ok: true }, c.out);
  try {
    const out = calClean(await kiGet(v, u, 'calendar?days=' + days, 10000));
    calBuf.set(u.username, { at: now, days, out });
    return Object.assign({ ok: true }, out);
  } catch (e) {
    const msg = /kennt diese Funktion/.test(e.message) ? 'Haus-KI kennt den Kalender noch nicht (ab 1.23.0).' : e.message;
    return Object.assign({ ok: false, error: msg }, c && c.days === days ? c.out : { today: '', updated: 0, days: [] });
  }
});

/* ------------------------------------------------------------ Wetter und Verbrauch von Haus-KI (seit 2.20.0, Haus-KI ab 1.24.0)
   Format mit Haus-KI abgestimmt 26.12.2026; alles wird geprüft und gekürzt, 15 min je Konto zwischengespeichert. */
const WX_MS = 15 * 60000, wxBuf = new Map(), mtBuf = new Map();
const numOr = (v, d) => v !== null && v !== '' && v !== undefined && Number.isFinite(+v) ? Math.round(+v * 10) / 10 : d;
const DIRS = ['N', 'NO', 'O', 'SO', 'S', 'SW', 'W', 'NW'];
const pctOf = v => Math.max(0, Math.min(100, Math.round(+v) || 0));
function wxClean(j) {
  if (j && j.off) return { off: true, now: null, hours: [], days: [] };
  const n = j.now || {}, sn = j.sun || {}, hm = v => /^\d{1,2}:\d{2}$/.test(String(v || '')) ? String(v) : '';
  return { place: str(j.place, 60), updated: +j.updated > 0 ? Math.round(+j.updated) : Math.round(Date.now() / 1000),
    now: { temp: numOr(n.temp, null), feels: numOr(n.feels, null), code: Math.round(+n.code) || 0, text: str(n.text, 60), wind_kmh: numOr(n.wind_kmh, null), wind_dir: DIRS.includes(n.wind_dir) ? n.wind_dir : '' },
    hours: (Array.isArray(j.hours) ? j.hours : []).slice(0, 12).filter(h => h && typeof h === 'object').map(h => ({ h: str(h.h, 5), temp: numOr(h.temp, null), code: Math.round(+h.code) || 0, rain_pct: pctOf(h.rain_pct) })),
    days: (Array.isArray(j.days) ? j.days : []).slice(0, 7).filter(d => d && /^\d{4}-\d{2}-\d{2}$/.test(String(d.date || ''))).map(d => ({ date: d.date, code: Math.round(+d.code) || 0, text: str(d.text, 60),
      max: numOr(d.max, null), min: numOr(d.min, null), rain_pct: pctOf(d.rain_pct), rain_mm: numOr(d.rain_mm, 0) })),
    sun: { rise: hm(sn.rise), set: hm(sn.set) } };
}
function mtClean(j) {
  return { updated: +j.updated > 0 ? Math.round(+j.updated) : Math.round(Date.now() / 1000),
    meters: (Array.isArray(j.meters) ? j.meters : []).slice(0, 8).filter(m => m && typeof m === 'object' && str(m.name, 40)).map(m => ({ id: str(m.id, 24), name: str(m.name, 40),
      kind: ['power', 'gas', 'water', 'heat', 'other'].includes(m.kind) ? m.kind : 'other', unit: str(m.unit, 10),
      last_read: /^\d{4}-\d{2}-\d{2}$/.test(String(m.last_read || '')) ? m.last_read : '',
      month: m.month && typeof m.month === 'object' && Number.isFinite(+m.month.value) ? { value: numOr(m.month.value, 0), projected: !!m.month.projected } : null,
      per_day: numOr(m.per_day, null), prev_year_per_day: numOr(m.prev_year_per_day, null),
      months: (Array.isArray(m.months) ? m.months : []).slice(-12).filter(x => x && /^\d{4}-\d{2}$/.test(String(x.m || ''))).map(x => ({ m: x.m, value: numOr(x.value, 0) })) })) };
}
for (const [name, buf, clean, empty, what] of [['weather', wxBuf, wxClean, { now: null, hours: [], days: [] }, 'das Wetter'], ['meters', mtBuf, mtClean, { meters: [] }, 'die Zählerstände']]) {
  route('GET', '/api/voice/' + name, 'user', async (ctx) => {
    const v = voiceTablet(ctx, name), u = ctx.user, c = buf.get(u.username), now = Date.now();
    ctx.res.setHeader('Cache-Control', 'no-store');
    if (c && now - c.at < WX_MS) return Object.assign({ ok: true }, c.out);
    try { const out = clean(await kiGet(v, u, name, 10000)); buf.set(u.username, { at: now, out }); return Object.assign({ ok: true }, out); }
    catch (e) {
      const msg = /kennt diese Funktion/.test(e.message) ? 'Haus-KI liefert ' + what + ' noch nicht (ab 1.24.0).' : e.message;
      return Object.assign({ ok: false, error: msg }, c ? c.out : empty);
    }
  });
}

/* ------------------------------------------------------------ Fotos für das Wand-Tablet (seit 2.20.0, Nutzer: in HomeHub hochladen)
   Datenordner/photos/<id>.jpg (0600), D.photos = { list:[{ id, w, h, size, t }], night }. Die Oberfläche verkleinert vorher auf 1920 px. */
const PHOTO_DIR = path.join(L.DATA_DIR, 'photos'), PHOTO_MAX = 300, PHOTO_BYTES = 400 * 1024 * 1024;
const photos = () => { D.photos = D.photos || { list: [], night: false }; return D.photos; };
const photoOk = id => /^p[a-z0-9]{6,24}$/.test(id);
route('GET', '/api/photos', 'user', async (ctx) => {
  if (!knxLevel(ctx.user) && !isAdmin(ctx.user)) throw new HttpErr(403, 'Kein Zugriff.');
  const p = photos(); return { list: p.list.map(x => ({ id: x.id, w: x.w, h: x.h })), night: !!p.night, bytes: p.list.reduce((n, x) => n + x.size, 0) };
});
route('GET', '/api/photos/:id', 'user', async (ctx) => {
  if (!knxLevel(ctx.user) && !isAdmin(ctx.user)) throw new HttpErr(403, 'Kein Zugriff.');
  const id = ctx.params.id; if (!photoOk(id) || !photos().list.some(x => x.id === id)) throw new HttpErr(404, 'Nicht gefunden.');
  let buf; try { buf = fs.readFileSync(path.join(PHOTO_DIR, id + '.jpg')); } catch (e) { throw new HttpErr(404, 'Nicht gefunden.'); }
  ctx.done = true;
  ctx.res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': buf.length, 'Cache-Control': 'private, max-age=604800, immutable' });
  ctx.res.end(buf);
});
route('POST', '/api/admin/photos', 'admin', async (ctx) => {
  const p = photos();
  if (p.list.length >= PHOTO_MAX) throw bad('Höchstens ' + PHOTO_MAX + ' Fotos.');
  const buf = await readRaw(ctx.req, 4 * 1024 * 1024);
  if (buf.length < 200 || buf[0] !== 0xFF || buf[1] !== 0xD8 || buf[2] !== 0xFF) throw new HttpErr(415, 'Nur JPEG-Bilder (die Oberfläche wandelt Fotos vorher um).');
  if (p.list.reduce((n, x) => n + x.size, 0) + buf.length > PHOTO_BYTES) throw bad('Der Platz für Fotos (400 MB) ist voll.');
  const m = /^(\d{2,5})x(\d{2,5})$/.exec(String(ctx.req.headers['x-photo-size'] || ''));
  const id = 'p' + Date.now().toString(36) + L.crypto.randomBytes(3).toString('hex');
  fs.mkdirSync(PHOTO_DIR, { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(PHOTO_DIR, id + '.jpg'), buf, { mode: 0o600 });
  p.list.push({ id, w: m ? +m[1] : 0, h: m ? +m[2] : 0, size: buf.length, t: Date.now() }); save(); notifyKnx();
  return { ok: true, id, count: p.list.length };
}, { bin: true });
route('DELETE', '/api/admin/photos/:id', 'admin', async (ctx) => {
  const p = photos(), id = ctx.params.id; if (!photoOk(id)) throw bad('Ungültig.');
  p.list = p.list.filter(x => x.id !== id); save(); notifyKnx();
  try { fs.unlinkSync(path.join(PHOTO_DIR, id + '.jpg')); } catch (e) { /* schon weg */ }
  return { ok: true, count: p.list.length };
});
route('PUT', '/api/admin/photos', 'admin', async (ctx) => { const p = photos(); if (typeof ctx.body.night === 'boolean') p.night = ctx.body.night; save(); notifyKnx(); return { ok: true, night: p.night }; });

/* ------------------------------------------------------------ Diashow am Tablet (seit 2.16.0): je Konto, am Tablet einstellbar */
const SLIDE_KINDS = ['haus', 'heizung', 'licht', 'rollo', 'kalender', 'heute', 'uhr', 'raum', 'app', 'wetter', 'verbrauch', 'fotos'], SLIDE_MAX = 24;
const SLIDE_RESUME = [30, 60, 120, 300], SLIDE_FX = ['fade', 'slide', 'none'];
function slidesClean(b) {
  b = b && typeof b === 'object' ? b : {};
  const hm = (v, d) => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(v || '')) ? String(v) : d;
  const pages = [];
  for (const p of Array.isArray(b.pages) ? b.pages.slice(0, SLIDE_MAX) : []) {
    if (!p || !SLIDE_KINDS.includes(p.k)) continue;
    const o = { k: p.k, sec: Math.max(5, Math.min(300, Math.round(+p.sec || 15))), on: p.on !== false };
    if (p.k === 'raum' || p.k === 'app') { o.id = str(p.id, 60); if (!o.id) continue; }
    pages.push(o);
  }
  return { on: !!b.on, pages, resume: SLIDE_RESUME.includes(+b.resume) ? +b.resume : 60, skip: b.skip !== false,
    fx: SLIDE_FX.includes(b.fx) ? b.fx : 'fade', hours: !!b.hours, from: hm(b.from, '06:30'), to: hm(b.to, '22:00') };
}
route('PUT', '/api/me/slides', 'user', async (ctx) => {
  if (ctx.sess.em || ctx.sess.svc) throw new HttpErr(403, 'Hier nicht möglich.');
  ctx.user.slides = slidesClean(ctx.body); save();
  return { ok: true, slides: ctx.user.slides };
});
route('GET', '/api/admin/voice', 'admin', async () => ({ configured: !!voiceCfg(), url: (D.voice && D.voice.url) || '', hasKey: !!(D.voice && D.voice.keyEnc),
  alerts: !D.voice || D.voice.alerts !== false, today: !D.voice || D.voice.today !== false,
  tablets: D.users.filter(u => u.role === 'Tablet').map(u => ({ name: u.name || u.username, username: u.username, control: knxLevel(u) === 'control' })) }));
route('PUT', '/api/admin/voice', 'admin', async (ctx) => {
  const b = ctx.body || {};
  if (b.remove) { delete D.voice; save(); notifyReload(''); return { ok: true }; }
  const url = str(b.url, 300).trim();
  let u; try { u = new URL(url); } catch (e) { throw bad('Bitte die vollständige Adresse des Haus-KI-Endpunkts angeben, z. B. https://ki.example.org/api/tablet/voice'); }
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && /^(127\.0\.0\.1|localhost)$/.test(u.hostname))) throw bad('Bitte https:// verwenden.');
  const next = Object.assign({}, D.voice || {}, { url: u.href });
  if (typeof b.key === 'string' && b.key.trim()) { if (!/^[\w.~+/=-]{16,300}$/.test(b.key.trim())) throw bad('Der Schlüssel hat ein unbekanntes Format.'); next.keyEnc = L.enc(b.key.trim()); }
  if (!next.keyEnc) throw bad('Bitte den Schlüssel aus Haus-KI eintragen.');
  for (const k of ['alerts', 'today']) if (typeof b[k] === 'boolean') next[k] = b[k];
  if (next.url !== (D.voice && D.voice.url) || b.key) alertBuf.clear();
  D.voice = next; save(); notifyReload('');
  return { ok: true };
});

/* ------------------------------------------------------------ Neustart gestörter Maschinen (Proxmox)
   Nur Admins, nur bei gestörter App (Statuslicht), Ablauf: sauber neu starten -> (falls hängend, nach
   Bestätigung) hart: aus + ein -> auf den Dienst warten. Während des Neustarts ist die App pausiert. */
const T = process.env.HOMEHUB_RESTART_FAST ? 0.02 : 1;   /* Tests: Wartezeiten verkürzen */
const RESTART = { softMs: 180000 * T, taskMs: 120000 * T, svcMs: 300000 * T, pollMs: 3000 * T, svcPollMs: 10000 * T, coolMs: 120000 * T };
const restartJobs = new Map();
function pbsClient() {
  const p = D.pbs; if (!p || !p.url || !p.secretEnc) return null;
  return PVE.pbsClient({ url: p.url, tokenId: p.tokenId, secret: dec(p.secretEnc), ca: p.ca, datastore: p.datastore });
}
function pveClient() {
  const p = D.proxmox; if (!p || !p.url || !p.secretEnc) return null;
  return PVE.client({ url: p.url, tokenId: p.tokenId, secret: dec(p.secretEnc), ca: p.ca });
}
const pveGrant = id => "pveum acl modify /vms/" + id + " --users homehub@pve --tokens 'homehub@pve!portal' --roles HomeHubPower --propagate 0";
const pveProtected = vmid => ((D.proxmox && D.proxmox.protected) || []).includes(+vmid);
async function pveMachine(key) {
  const c = pveClient(); if (!c) throw bad('Proxmox ist nicht eingerichtet.');
  const [type, id] = String(key || '').split(':');
  if (pveProtected(id)) throw bad('Diese Maschine ist geschützt (Portal/Proxy).');
  const m = (await c.machines()).find(x => x.type === type && x.vmid === +id);
  if (!m) throw bad('Maschine ' + key + ' ist für den HomeHub-Token nicht sichtbar.');
  if (!canPower(await c.perms(), m.vmid)) throw bad((type === 'qemu' ? 'VM ' : 'CT ') + id + ' ist für den HomeHub-Token nicht zum Neustart freigegeben. Auf dem Proxmox-Host: ' + pveGrant(id));
  return { c, m };
}
const sleepMs = ms => new Promise(r => setTimeout(r, ms));
function jobOut(j) { return j ? { app: j.app, vm: j.vm, name: j.name, mode: j.mode, phase: j.phase, by: j.by, started: j.started, ended: j.ended || 0, steps: j.steps, message: j.message || '' } : null; }
function jobStep(j, key, title, sub) { const s = { key, title, sub: sub || '', state: 'run', t0: Date.now(), t1: 0 }; j.steps.push(s); notifyStatus(); return s; }
const stepDone = (s, state, sub) => { s.state = state || 'done'; s.t1 = Date.now(); if (sub != null) s.sub = sub; notifyStatus(); };
async function waitTask(j, c, m, upid, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    await sleepMs(RESTART.pollMs);
    const t = await c.task(m.node, upid).catch(() => null);
    if (t && t.status === 'stopped') return t.exitstatus === 'OK' ? 'ok' : (t.exitstatus || 'Fehler');
  }
  return 'timeout';
}
async function waitService(j, a) {
  const s = jobStep(j, 'svc', 'Warte auf ' + a.name, 'Prüfung alle ' + Math.round(RESTART.svcPollMs / 1000) + ' s');
  const end = Date.now() + RESTART.svcMs;
  while (Date.now() < end) {
    await sleepMs(RESTART.svcPollMs);
    const cur = getApp(a.id); if (!cur) break;
    await checkOne(cur);
    if (status[a.id] && status[a.id].ok) { stepDone(s, 'done', a.name + ' antwortet'); return true; }
  }
  stepDone(s, 'bad', a.name + ' antwortet nach ' + Math.round(RESTART.svcMs / 60000) + ' Minuten nicht');
  return false;
}
function finishJob(j, phase, msg) {
  j.phase = phase; j.ended = Date.now(); j.message = msg || '';
  D.restartLog = [{ app: j.app, name: j.name, vm: j.vm, by: j.by, mode: j.mode, at: j.started, result: phase }].concat(D.restartLog || []).slice(0, 20);
  save(); notifyStatus();
  console.log('Neustart ' + j.vm + ' (' + j.name + ') von ' + j.by + ': ' + j.mode + ' -> ' + phase);
  const an = (getApp(j.app) || { name: j.name }).name;
  jSys(phase === 'ok' ? an + ' neu gestartet' : an + ': Neustart ' + (phase === 'stuck' ? 'hängt' : phase === 'svc-down' ? 'ohne Antwort des Dienstes' : 'fehlgeschlagen'), (j.mode ? j.mode + ' · ' : '') + (j.message || '') + ' (' + Math.round((j.ended - j.started) / 1000) + ' s)', 'refresh', phase === 'ok' ? 'ok' : 'warn', '', j.by);
}
async function runRestart(j, a, hard) {
  try {
    const { c, m } = await pveMachine(a.vm);
    if (!hard) {
      j.mode = 'sauber';
      const s1 = jobStep(j, 'req', 'Neustart angefordert', 'sauber · ' + new Date().toLocaleTimeString('de-DE') + ' · von ' + j.by);
      const upid = await c.action(m, 'reboot', { timeout: Math.round(RESTART.softMs / 1000) || 1 });
      stepDone(s1);
      const s2 = jobStep(j, 'boot', 'Maschine startet neu', 'Proxmox: Herunterfahren und Start');
      const r = await waitTask(j, c, m, upid, RESTART.softMs + 20000 * T);
      if (r !== 'ok') { stepDone(s2, 'bad', r === 'timeout' ? 'Maschine hat sich nicht heruntergefahren' : 'Proxmox: ' + r); return finishJob(j, 'stuck', 'Die Maschine reagiert nicht auf das Herunterfahren. Das Betriebssystem hängt vermutlich.'); }
      stepDone(s2, 'done', 'Proxmox meldet „läuft“');
    } else {
      j.mode = j.mode === 'sauber' ? 'sauber → hart' : 'hart';
      const s1 = jobStep(j, 'stop', 'Maschine ausgeschaltet', 'hart · von ' + j.by);
      const up1 = await c.action(m, 'stop', {});
      const r1 = await waitTask(j, c, m, up1, RESTART.taskMs);
      if (r1 !== 'ok') { stepDone(s1, 'bad', 'Proxmox: ' + r1); return finishJob(j, 'failed', 'Ausschalten fehlgeschlagen. Bitte in Proxmox prüfen.'); }
      stepDone(s1);
      const s2 = jobStep(j, 'start', 'Maschine eingeschaltet');
      const up2 = await c.action(m, 'start', {});
      const r2 = await waitTask(j, c, m, up2, RESTART.taskMs);
      if (r2 !== 'ok') { stepDone(s2, 'bad', 'Proxmox: ' + r2); return finishJob(j, 'failed', 'Einschalten fehlgeschlagen. Bitte in Proxmox prüfen.'); }
      stepDone(s2, 'done', 'Proxmox meldet „läuft“');
    }
    j.phase = 'svc';
    const ok = await waitService(j, a);
    finishJob(j, ok ? 'ok' : 'svc-down', ok ? a.name + ' läuft wieder.' : 'Die Maschine läuft, aber ' + a.name + ' antwortet nicht. Startet der Dienst erst nach einer Anmeldung in der Maschine? Bitte die Konsole in Proxmox prüfen.');
  } catch (e) {
    const s = j.steps[j.steps.length - 1]; if (s && s.state === 'run') stepDone(s, 'bad', e.message);
    finishJob(j, 'failed', e.message);
  }
}
route('GET', '/api/admin/proxmox', 'admin', async (ctx) => {
  const p = D.proxmox;
  const o = { configured: !!(p && p.secretEnc), url: p ? p.url : '', tokenId: p ? p.tokenId : '', protected: (p && p.protected) || [], machines: [], log: D.restartLog || [] };
  if (o.configured) {
    try {
      const c = pveClient(), [ms, perms] = await Promise.all([c.machines(), c.perms().catch(() => null)]);
      o.machines = ms.filter(m => !pveProtected(m.vmid)).map(m => Object.assign(m, { power: perms ? canPower(perms, m.vmid) : true, grant: pveGrant(m.vmid) }));
      o.ok = true;
    }
    catch (e) { o.ok = false; o.error = e.message; }
  }
  if (hostState) o.host = statuslightFor(ctx.user).host;
  o.pbs = D.pbs ? { configured: true, url: D.pbs.url, tokenId: D.pbs.tokenId, datastore: D.pbs.datastore } : { configured: false };
  return o;
});
route('POST', '/api/admin/restart', 'admin', async (ctx) => {
  const a = getApp(str(ctx.body.app, 40)); if (!a) throw new HttpErr(404, 'Anwendung nicht gefunden.');
  if (!a.vm) throw bad('Für ' + a.name + ' ist keine Proxmox-Maschine zugeordnet (Anwendungen verwalten).');
  if (!pveClient()) throw bad('Proxmox ist nicht eingerichtet.');
  const hard = ctx.body.mode === 'hard', prev = restartJobs.get(a.id), now = Date.now();
  if (prev && !prev.ended) throw bad('Für ' + a.name + ' läuft bereits ein Neustart.');
  if (hard) {
    /* hart nur als Eskalation (sauber hing) oder wenn die App weiter gestört ist */
    if (ctx.body.confirm !== true) throw bad('Bitte den harten Neustart bestätigen.');
  } else if (prev && prev.ended && now - prev.ended < RESTART.coolMs && prev.phase !== 'stuck') throw bad('Bitte warte kurz – ' + a.name + ' wurde gerade erst neu gestartet.');
  const st = appState[a.id];
  if (!(st && st.down) && !(hard && prev && prev.phase === 'stuck')) throw bad(a.name + ' ist nicht gestört – Neustart nur bei Störung.');
  const { m } = await pveMachine(a.vm);
  const j = { app: a.id, vm: a.vm, name: m.name || a.name, mode: hard && prev && prev.phase === 'stuck' ? 'sauber' : '', phase: 'run', by: ctx.user.name || ctx.user.username, started: now, steps: hard && prev && prev.phase === 'stuck' ? prev.steps.slice() : [] };
  restartJobs.set(a.id, j);
  /* Während des Neustarts pausieren: kein Rot, keine Benachrichtigung (endet automatisch, sobald die App läuft) */
  D.acks = D.acks || {}; D.acks['app:' + a.id] = { by: j.by, reason: 'maint', note: 'Neustart über HomeHub', until: now + (RESTART.softMs + RESTART.taskMs * 2 + RESTART.svcMs + 60000), at: now };
  save(); notifyStatus();
  runRestart(j, a, hard);
  return jobOut(j);
});
/* ------------------------------------------------------------ Aktualisierung aus der Oberfläche (update.js, Konzept mockup/konzept-aktualisierung.md)
   Das Portal prüft und legt nur ab; den Austausch macht root (homehub-update.path) nach erneuter Signaturprüfung. */
const UPD = require('./update');
const UPD_DIR = path.join(L.DATA_DIR, 'updates'), UPD_PKG = path.join(UPD_DIR, 'incoming.hhpkg');
const UPD_KEY = process.env.HOMEHUB_UPDATE_KEY || UPD.P.key;
const OLD_DIR = path.join(path.dirname(__dirname), path.basename(__dirname) + '.old');
let updCheck = null;
const updRead = f => { try { return JSON.parse(fs.readFileSync(path.join(UPD_DIR, f), 'utf8')); } catch (e) { return null; } };
const mtime = f => { try { return fs.statSync(f).mtimeMs; } catch (e) { return 0; } };
const updKey = () => { try { return fs.readFileSync(UPD_KEY, 'utf8'); } catch (e) { return ''; } };
function updState() {
  const prev = UPD.versionAt(OLD_DIR), key = updKey();
  return { version: VERSION, since: mtime(path.join(__dirname, 'package.json')), node: process.version,
    previous: prev ? { version: prev, since: mtime(path.join(OLD_DIR, 'package.json')) } : null,
    configured: !!key && fs.existsSync(UPD_DIR), fingerprint: key ? UPD.fingerprint(key) : '',
    pending: updCheck && updCheck.ok && fs.existsSync(UPD_PKG) ? updCheck : null, lastCheck: updCheck && !updCheck.ok ? updCheck : null, requested: fs.existsSync(path.join(UPD_DIR, 'request')),
    status: updRead('status.json'), history: (updRead('history.json') || []).slice(0, 10) };
}
const noEmergency = ctx => { if (ctx.sess.em) throw new HttpErr(403, 'Im Notfallmodus ist keine Aktualisierung möglich. Bitte zuerst ein Passwort setzen.'); };
route('GET', '/api/admin/update', 'admin', async () => updState());
route('POST', '/api/admin/update/upload', 'admin', async (ctx) => {
  noEmergency(ctx);
  if (!fs.existsSync(UPD_DIR)) throw bad('Die Aktualisierung ist in diesem Container noch nicht eingerichtet. Einmal homehub-install.sh --update auf dem Proxmox-Host ausführen.');
  const buf = await readRaw(ctx.req, UPD.MAX);
  const r = UPD.check(buf, updKey(), VERSION);
  updCheck = { ok: r.ok, checks: r.checks, manifest: r.manifest, name: str(ctx.url.searchParams.get('name'), 80) || 'Paket', size: buf.length, at: Date.now() };
  try { fs.rmSync(UPD_PKG, { force: true }); if (r.ok) fs.writeFileSync(UPD_PKG, buf, { mode: 0o600 }); } catch (e) { throw new HttpErr(500, 'Paket konnte nicht gespeichert werden: ' + e.message); }
  return updState();
}, { bin: true });
route('DELETE', '/api/admin/update/upload', 'admin', async () => { updCheck = null; try { fs.rmSync(UPD_PKG, { force: true }); } catch (e) { /* egal */ } return updState(); });
route('POST', '/api/admin/update/apply', 'admin', async (ctx) => {
  noEmergency(ctx);
  const action = ctx.body.action === 'rollback' ? 'rollback' : 'update';
  if (!updState().configured) throw bad('Die Aktualisierung ist in diesem Container noch nicht eingerichtet.');
  const st = updRead('status.json');
  if (fs.existsSync(path.join(UPD_DIR, 'request')) || (st && st.state === 'run' && Date.now() - st.ts < 5 * 60000)) throw bad('Es läuft bereits eine Aktualisierung.');
  if (action === 'update' && !(updCheck && updCheck.ok && fs.existsSync(UPD_PKG))) throw bad('Bitte zuerst ein geprüftes Paket hochladen.');
  if (action === 'rollback' && !UPD.versionAt(OLD_DIR)) throw bad('Es gibt keine vorherige Version.');
  const by = ctx.user.name || ctx.user.username, to = action === 'update' ? updCheck.manifest.version : UPD.versionAt(OLD_DIR);
  fs.writeFileSync(path.join(UPD_DIR, 'request'), JSON.stringify({ action, by, at: Date.now() }), { mode: 0o640 });
  jSys(action === 'update' ? 'Aktualisierung auf ' + to + ' gestartet' : 'Rückkehr zu ' + to + ' gestartet', 'von ' + VERSION, 'refresh', '', ctx.user.id, by);
  return updState();
});
/* Ergebnis der letzten Aktualisierung einmal ins Protokoll. root schreibt nur status.json – „ok“ erst, nachdem
   die neue Version schon läuft. Deshalb beim Start UND alle 5 s nachsehen (nur Dateidatum, sehr billig). */
let updSeen = 0;
function updLog() {
  const f = path.join(UPD_DIR, 'status.json'), m = mtime(f);
  if (!m || m === updSeen) return; updSeen = m;
  const st = updRead('status.json');
  if (!st || st.state === 'run' || !st.ts || st.ts <= (D.updateLogged || 0)) return;
  const ok = st.state === 'ok';
  jSys(ok ? (st.action === 'rollback' ? 'Zurück auf HomeHub ' + st.to : 'HomeHub auf ' + st.to + ' aktualisiert') : st.state === 'rolledback' ? 'Aktualisierung fehlgeschlagen, zurück auf ' + st.from : 'Aktualisierung abgebrochen',
    st.message || '', 'refresh', ok ? 'ok' : 'warn', '', st.by || 'System');
  D.updateLogged = st.ts; save();
}
updLog(); setInterval(updLog, 5000).unref();
route('GET', '/api/admin/restart/:app', 'admin', async (ctx) => ({ job: jobOut(restartJobs.get(ctx.params.app)) }));

route('GET', '/api/widgets', 'user', async (ctx) => widgetsFor(ctx.user));
/* RetroHub-Cover über HomeHub (CSP img-src 'self' bleibt), nur PNG/JPEG/WebP bis 2 MB, 1 h zwischengespeichert */
route('GET', '/api/apps/:app/cover/:id', 'user', async (ctx) => {
  const a = getApp(ctx.params.app);
  if (!a || a.api.type !== 'retrohub' || !userApps(ctx.user).includes(a) || !a.api.tokenEnc || !rhBase(a)) throw new HttpErr(404, 'Nicht gefunden.');
  if (!RH_ID.test(ctx.params.id)) throw bad('Ungültige Spiel-ID.');
  const v = ctx.url.searchParams.get('v') || '';
  const c = await rhCover(a, ctx.user, ctx.params.id, /^[A-Za-z0-9._-]{1,40}$/.test(v) ? v : '');
  if (c.code !== 200) throw new HttpErr(c.code, c.code === 502 ? 'Nicht erreichbar.' : c.code === 415 ? 'Kein gültiges Bild.' : 'Kein Cover.');
  ctx.done = true;
  ctx.res.writeHead(200, { 'Content-Type': c.type, 'Content-Length': c.buf.length, 'Cache-Control': 'private, max-age=3600' });
  ctx.res.end(c.buf);
});
route('GET', '/api/search', 'user', async (ctx) => {
  const q = str(ctx.url.searchParams.get('q'), 80); if (q.length < 2) return { docs: [], lib: [] };
  return searchFor(ctx.user, q);
});
route('POST', '/api/profile', 'user', async (ctx) => {
  const name = str(ctx.body.name, 40);
  if (!name) throw bad('Bitte gib einen Namen ein.');
  ctx.user.name = name; ctx.user.initials = L.initials(name); save(); notifyReload(ctx.user.id);
  return { user: userOut(ctx.user) };
});
/* Schnellzugriff (seit 2.5.0): bis zu 8 Geräte je Person, nur schaltbare Geräte in den eigenen Räumen */
const PIN_TYPES = new Set(['light', 'dimmer', 'switch', 'blind']), PIN_MAX = 8;
route('PUT', '/api/me/pins', 'user', async (ctx) => {
  if (ctx.sess.em) throw new HttpErr(403, 'Im Notfallzugang nicht möglich.');
  const rooms = userRooms(ctx.user), out = [];
  for (const id of Array.isArray(ctx.body.pins) ? ctx.body.pins : []) {
    const d = D.knx.devices.find(x => x.id === String(id));
    if (!d || !PIN_TYPES.has(d.type) || !rooms.includes(d.room) || out.includes(d.id)) continue;
    out.push(d.id);
  }
  if (out.length > PIN_MAX) throw bad('Höchstens ' + PIN_MAX + ' Geräte im Schnellzugriff.');
  ctx.user.pins = out; save();
  return { ok: true, pins: out };
});
route('POST', '/api/password', 'user', async (ctx) => {
  const pw = String(ctx.body.password || '');
  /* Aktuelles Passwort ist Pflicht (nicht im Notfallmodus – dort ist es ja vergessen) */
  if (!ctx.sess.em) {
    const ip = clientIp(ctx.req);
    if (locked(ip)) throw new HttpErr(429, 'Zu viele Versuche. Bitte warte zehn Minuten.');
    if (!ctx.user.pass || !L.checkPw(String(ctx.body.current || ''), ctx.user.pass)) { fail(ip); throw bad('Das aktuelle Passwort stimmt nicht.'); }
  }
  if (pw.length < 8) throw bad('Das Passwort braucht mindestens 8 Zeichen.');
  ctx.user.pass = L.hashPw(pw); ctx.user.sv = (ctx.user.sv || 0) + 1; save();
  issue(ctx, ctx.user, false, { sid: ctx.sess.sid || undefined, ua: uaLabel(ctx.req) });
  return { ok: true };
});
route('POST', '/api/accounts/:app', 'user', async (ctx) => {
  const a = getApp(ctx.params.app);
  if (!a || !userApps(ctx.user).includes(a)) throw new HttpErr(404, 'Anwendung nicht gefunden.');
  if (!baseOf(a)) throw bad('Für ' + a.name + ' ist keine Adresse hinterlegt.');
  let rec;
  if (a.api.type === 'jellyfin') {
    const un = str(ctx.body.username, 80), pw = String(ctx.body.password || '');
    if (!un || !pw) throw bad('Bitte fülle alle Felder aus.');
    const r = await jfAuth(a, un, pw); rec = { username: r.username, tokenEnc: L.enc(r.token), uid: r.uid };
  } else if (a.api.type === 'paperless') {
    const tok = str(ctx.body.token, 200); if (!tok) throw bad('Bitte fülle alle Felder aus.');
    await plVerify(a, tok);
    const r = await L.request(baseOf(a) + '/api/ui_settings/', { headers: plHeaders(tok) });
    rec = { username: (r.json && r.json.user && r.json.user.username) || ctx.user.username, tokenEnc: L.enc(tok) };
  } else throw bad('Diese Anwendung braucht kein persönliches Konto.');
  (D.conn[ctx.user.id] = D.conn[ctx.user.id] || {})[a.id] = rec; save();
  for (const k of [...cache.keys()]) if (k.includes(ctx.user.id + a.id)) cache.delete(k);
  return { username: rec.username };
});
route('DELETE', '/api/accounts/:app', 'user', async (ctx) => {
  if (D.conn[ctx.user.id]) delete D.conn[ctx.user.id][ctx.params.app]; save(); return { ok: true };
});
/* KNX */
/* ------------------------------------------------------------ Zugänge für Dienste (z. B. Haus-KI)
   Schlüssel hhs_… nur als SHA-256 gespeichert; Anfragen mit Authorization: Bearer und X-HomeHub-User: <benutzername>.
   Rechte = die des genannten Benutzers, aber nur für SVC_ROUTES. */
const SVC_ROUTES = new Set(['GET /api/knx/state', 'POST /api/knx/set', 'POST /api/knx/cmd']);
const tokHash = t => L.crypto.createHash('sha256').update(String(t)).digest('hex');
let svcSaveT = null;
function svcAuth(req) {
  const ip = clientIp(req), tok = String(req.headers.authorization).slice(7).trim(), h = tokHash(tok);
  if (locked(ip)) throw new HttpErr(429, 'Zu viele Versuche. Bitte warte zehn Minuten.');
  const svc = (D.services || []).find(x => x.hash.length === h.length && L.crypto.timingSafeEqual(Buffer.from(x.hash), Buffer.from(h)));
  if (!svc) { fail(ip); jLoginFail('Dienst-Zugang', ip); throw new HttpErr(401, 'Zugang ungültig oder widerrufen.'); }
  if (svc.ip && svc.ip !== ip) { fail(ip); jSys('Dienst-Zugang von falscher Adresse', svc.name + ' · ' + ip + ' (erlaubt: ' + svc.ip + ')', 'shield', 'warn'); throw new HttpErr(403, 'Dieser Zugang ist nur von ' + svc.ip + ' erlaubt.'); }
  const un = L.slug(String(req.headers['x-homehub-user'] || '')), u = un && D.users.find(x => x.username === un);
  /* Tablet-Konten nur, wenn „Sprechen am Tablet“ eingerichtet ist (Haus-KI schaltet dann in ihrem Namen) */
  if (!u || (u.role === 'Tablet' && !voiceCfg())) throw new HttpErr(403, un ? 'Kein Portal-Konto „' + un + '“ (oder ein Tablet-Konto).' : 'X-HomeHub-User fehlt: in wessen Namen?');
  svc.lastUsed = Date.now(); svc.lastIp = ip; svc.lastUser = u.username;
  clearTimeout(svcSaveT); svcSaveT = setTimeout(save, 30000); svcSaveT.unref();
  return { svc, user: u };
}
const svcOut = x => ({ id: x.id, name: x.name, ip: x.ip || '', created: x.created, by: x.by || '', lastUsed: x.lastUsed || 0, lastIp: x.lastIp || '', lastUser: x.lastUser || '' });
route('GET', '/api/admin/services', 'admin', async () => ({ services: (D.services || []).map(svcOut) }));
route('POST', '/api/admin/services', 'admin', async (ctx) => {
  const name = str(ctx.body.name, 40), ip = str(ctx.body.ip, 45);
  if (!name) throw bad('Bitte gib einen Namen ein (z. B. Haus-KI).');
  if (ip && !/^[0-9a-f.:]+$/i.test(ip)) throw bad('Die erlaubte Adresse muss eine IP sein (oder leer).');
  const token = 'hhs_' + L.crypto.randomBytes(32).toString('base64url');
  const svc = { id: L.crypto.randomBytes(6).toString('hex'), name, ip, hash: tokHash(token), created: Date.now(), by: ctx.user.name || ctx.user.username };
  D.services = (D.services || []).concat([svc]); save();
  jSys('Dienst-Zugang angelegt: ' + name, ip ? 'nur von ' + ip : 'von jeder Adresse', 'key', '', ctx.user.id, svc.by);
  return { token, service: svcOut(svc) };
});
route('DELETE', '/api/admin/services/:id', 'admin', async (ctx) => {
  const svc = (D.services || []).find(x => x.id === ctx.params.id); if (!svc) throw new HttpErr(404, 'Zugang nicht gefunden.');
  D.services = D.services.filter(x => x !== svc); save();
  jSys('Dienst-Zugang widerrufen: ' + svc.name, '', 'key', 'warn', ctx.user.id, ctx.user.name || ctx.user.username);
  return { services: D.services.map(svcOut) };
});
/* Schaltstatistik (seit 2.6.0): Stunden „an“ je Licht/Steckdose, Rollladen-Fahrten, Nächte mit Licht nach 0 Uhr.
   Grundlage sind die unsichtbaren Einträge st/snap. Vor dem ersten Eintrag ist der Zustand unbekannt (zählt nicht). */
function journalStats(u, days) {
  const now = Date.now(), from = now - days * 86400000, admin = isAdmin(u);
  const allowed = new Set(admin ? D.knx.rooms.map(r => r.id) : userRooms(u));
  const devs = D.knx.devices.filter(d => STAT_TYPES.has(d.type) && allowed.has(d.room));
  const byId = new Map(devs.map(d => [d.id, d]));
  const evs = journal.filter(e => e.k === 'st' || e.k === 'snap');
  const first = evs.length ? evs[0].t : 0;
  const on = new Map(), since = new Map(), hours = new Map(), moves = new Map(), lastMove = new Map();
  const nightsLit = new Set();
  /* Mitternächte im Zeitraum (Ortszeit des Servers) */
  const mids = []; { const m = new Date(from); m.setHours(24, 0, 0, 0); for (let t = m.getTime(); t <= now; ) { mids.push(t); const n = new Date(t); n.setDate(n.getDate() + 1); t = n.getTime(); } }
  let mi = 0;
  const lightOn = () => [...on.entries()].some(([id, v]) => v && byId.has(id) && byId.get(id).type !== 'switch');
  const addOn = (id, until) => { if (on.get(id) && since.has(id)) { const a = Math.max(since.get(id), from), b = Math.min(until, now); if (b > a) hours.set(id, (hours.get(id) || 0) + (b - a)); } };
  const setOn = (id, v, t) => { addOn(id, t); on.set(id, v); since.set(id, t); };
  for (const e of evs) {
    while (mi < mids.length && mids[mi] < e.t) { if (lightOn()) nightsLit.add(mids[mi]); mi++; }
    if (e.k === 'snap') {
      const set = new Set(e.on || []);
      for (const d of devs) if (d.type !== 'blind') setOn(d.id, set.has(d.id), e.t);
      continue;
    }
    const d = byId.get(e.d); if (!d) continue;
    if (d.type === 'blind') {
      /* Positionsmeldungen während der Fahrt: neue Fahrt erst nach 60 s Ruhe */
      if (e.t >= from && e.t - (lastMove.get(d.id) || 0) > 60000) moves.set(d.id, (moves.get(d.id) || 0) + 1);
      lastMove.set(d.id, e.t);
    } else setOn(d.id, !!e.on, e.t);
  }
  while (mi < mids.length) { if (lightOn()) nightsLit.add(mids[mi]); mi++; }
  for (const d of devs) if (d.type !== 'blind') addOn(d.id, now);
  const nofb = d => !statusGas(d).length || (knxPolled && !(knxState[d.id] || {}).fb);
  const lights = devs.filter(d => d.type !== 'blind').map(d => ({ id: d.id, name: d.name, room: d.room, roomName: roomName(d.room), type: d.type,
    hours: Math.round((hours.get(d.id) || 0) / 360000) / 10, sec: Math.round((hours.get(d.id) || 0) / 1000), estimated: nofb(d) })).filter(x => x.sec > 0).sort((a, b) => b.hours - a.hours);
  const bl = devs.filter(d => d.type === 'blind').map(d => ({ id: d.id, name: d.name, roomName: roomName(d.room), count: moves.get(d.id) || 0 })).filter(x => x.count).sort((a, b) => b.count - a.count);
  return { days, from, now, since: first, covered: first ? Math.min(days, Math.max(0, (now - Math.max(first, from)) / 86400000)) : 0,
    lights, blinds: { total: bl.reduce((s, x) => s + x.count, 0), list: bl.slice(0, 10) }, nights: nightsLit.size };
}
route('GET', '/api/journal/stats', 'user', async (ctx) => {
  const u = ctx.user;
  if (!isAdmin(u) && !(knxLevel(u) && userRooms(u).length)) throw new HttpErr(403, 'Kein Zugriff auf das Protokoll.');
  const days = +ctx.url.searchParams.get('days') === 30 ? 30 : 7;
  return journalStats(u, days);
});
route('GET', '/api/journal', 'user', async (ctx) => {
  const u = ctx.user, admin = isAdmin(u), q = ctx.url.searchParams, allowed = new Set(knxLevel(u) ? userRooms(u) : []);
  if (!admin && !allowed.size) throw new HttpErr(403, 'Kein Zugriff auf das Protokoll.');
  const kind = q.get('kind') || 'all', room = q.get('room') || '', who = q.get('who') || '', text = str(q.get('q'), 80).toLowerCase();
  const before = +q.get('before') || Infinity, limit = clamp(+q.get('limit') || 200, 1, admin ? J_MAX : 1000);
  const out = [];
  for (let i = journal.length - 1; i >= 0 && out.length <= limit; i--) {
    const e = journal[i];
    if (e.t >= before || e.k === 'st' || e.k === 'snap') continue;
    if (e.k === 'sys' ? !admin : !(admin || (e.rooms.length && e.rooms.every(r => allowed.has(r))))) continue;
    if (kind !== 'all' && e.k !== kind) continue;
    if (room && !e.rooms.includes(room)) continue;
    if (who && e.who !== who) continue;
    if (text && !(e.title + ' ' + e.sub + ' ' + e.src).toLowerCase().includes(text)) continue;
    out.push(e);
  }
  const more = out.length > limit; if (more) out.pop();
  return { entries: out.map(e => ({ t: e.t, k: e.k, ic: e.ic, lv: e.lv, title: e.title, sub: e.sub, src: e.src, who: e.who, rooms: e.rooms })), more, days: J_DAYS,
    people: D.users.filter(x => x.role !== 'Tablet' || admin).map(x => ({ id: x.id, name: x.name || x.username })),
    rooms: D.knx.rooms.filter(r => admin || allowed.has(r.id)).map(r => ({ id: r.id, name: r.name })) };
});
route('GET', '/api/knx/state', 'user', async (ctx) => knxStateFor(ctx.user));
route('POST', '/api/knx/set', 'user', async (ctx) => {
  if (knxLevel(ctx.user) !== 'control') throw new HttpErr(403, 'Du darfst KNX nicht schalten.');
  const rooms = userRooms(ctx.user), errs = [], denied = [];
  let done = 0;
  for (const ch of (Array.isArray(ctx.body.changes) ? ctx.body.changes : []).slice(0, 60)) {
    const d = D.knx.devices.find(x => x.id === ch.id);
    if (!d || !rooms.includes(d.room)) { denied.push(d ? d.name : String(ch.id || '').slice(0, 40)); continue; }
    try { await applyChange(d, ch); jAction(ctx, d, ch); done++; } catch (e) { errs.push(d.name + ': ' + e.message); if (!knx.ok) break; }
  }
  if (errs.length) throw new HttpErr(502, errs[0]);
  if (!done && denied.length) throw new HttpErr(403, 'Kein Recht oder unbekannt: ' + denied.join(', '));
  return { ok: true, done, denied };
});
route('POST', '/api/knx/cmd', 'user', async (ctx) => {
  if (knxLevel(ctx.user) !== 'control') throw new HttpErr(403, 'Du darfst KNX nicht schalten.');
  const d = D.knx.devices.find(x => x.id === ctx.body.id);
  if (!d || !userRooms(ctx.user).includes(d.room)) throw new HttpErr(404, 'Gerät nicht gefunden.');
  try { await blindCmd(d, String(ctx.body.cmd)); } catch (e) { if (e instanceof HttpErr) throw e; throw new HttpErr(e.code || 502, e.message); }
  jAction(ctx, d, { cmd: String(ctx.body.cmd) });
  return { ok: true };
});
route('POST', '/api/knx/stop', 'user', async (ctx) => {
  if (knxLevel(ctx.user) !== 'control') throw new HttpErr(403, 'Du darfst KNX nicht schalten.');
  const d = D.knx.devices.find(x => x.id === ctx.body.id);
  if (!d || !userRooms(ctx.user).includes(d.room)) throw new HttpErr(404, 'Gerät nicht gefunden.');
  if (!d.gaStop) throw bad('Für diesen Rollladen ist keine Stopp-Adresse hinterlegt.');
  try { await knx.write(d.gaStop, 'bool', true); } catch (e) { throw new HttpErr(502, e.message); }
  jAction(ctx, d, { cmd: 'stop' });
  return { ok: true };
});
/* Admin */
route('PUT', '/api/admin/config', 'admin', async (ctx) => {
  reloadBy = ctx.user.id;
  const errors = applyConfig(ctx.body || {});
  const CFG = { knx: 'KNX-Verbindung', rooms: 'Räume', devices: 'Geräte', apps: 'Anwendungen', users: 'Benutzerrechte' }, parts = Object.keys(ctx.body || {}).map(k => CFG[k]).filter(Boolean);
  if (parts.length) jSys('Einstellungen geändert: ' + parts.join(', '), errors.length ? errors.length + ' Fehler gemeldet' : '', 'gear', '', ctx.user.id, ctx.user.name || ctx.user.username);
  return { ok: !errors.length, errors };
});
route('POST', '/api/admin/apptest', 'admin', async (ctx) => {
  const url = normUrl(ctx.body.upstream, true) || normUrl(ctx.body.url, false);
  if (!url) return { ok: false, message: 'Bitte trage zuerst eine gültige Adresse ein.' };
  const type = ctx.body.type; let tok = str(ctx.body.token, 300);
  const ex = getApp(str(ctx.body.id, 40)); if (!tok && ex && ex.api.tokenEnc) tok = dec(ex.api.tokenEnc);
  if ((type === 'jellyfin' || type === 'paperless') && !tok) return { ok: false, message: 'Es fehlt ein Server-Token.' };
  if (type === 'retrohub') return rhTest(ctx, url, tok);
  let r;
  if (type === 'jellyfin') r = await L.request(url + '/System/Info', { headers: jfHeaders(tok) });
  else if (type === 'paperless') r = await L.request(url + '/api/statistics/', { headers: plHeaders(tok) });
  else if (type === 'generic') { const ep = normUrl(ctx.body.endpoint, false); if (!ep) return { ok: false, message: 'Bitte trage eine gültige API-Adresse ein.' }; r = await L.request(ep, { headers: tok ? { Authorization: 'Bearer ' + tok } : {} }); }
  else r = await L.request(url, { headers: { Accept: '*/*' } });
  let res;
  if (!r.status) res = { ok: false, message: 'Nicht erreichbar: ' + (r.error || 'keine Antwort') + '. Prüfe Adresse und Container.' };
  else if (r.status === 401 || r.status === 403) res = { ok: false, message: 'Erreichbar, aber das Token wird abgelehnt (HTTP ' + r.status + ').' };
  else if (r.status >= 500) res = { ok: false, message: 'Der Dienst meldet einen Fehler (HTTP ' + r.status + ').' };
  else res = { ok: true, message: 'Verbindung erfolgreich · ' + r.ms + ' ms' };
  res.steps = await testSteps(normUrl(ctx.body.url, false), url, !!ctx.body.embed, res, type);
  return res;
});
/* Verbindungstest RetroHub: interne Adresse erreichbar, dann „Schlüssel gültig, Übersicht lesbar“ (als angemeldeter Admin) */
async function rhTest(ctx, url, tok) {
  const ep = normUrl(ctx.body.endpoint, true);
  if (ep === null) return { ok: false, message: 'Die interne Adresse der Schnittstelle ist ungültig.' };
  const base = ep || url;
  if (!tok) return { ok: false, message: 'Es fehlt der Schlüssel (PORTAL_API_KEY aus RetroHub).' };
  const r = await L.request(base + '/api/portal/summary', { headers: { Authorization: 'Bearer ' + tok, 'X-Portal-User': ctx.user.username, Accept: 'application/json' }, timeout: 6000 });
  let res, key;
  if (!r.status) { res = { ok: false, message: 'Nicht erreichbar: ' + (r.error || 'keine Antwort') + '. Prüfe Adresse und Container.' }; key = { ok: null, text: 'nicht geprüft' }; }
  else if (r.status === 401 || r.status === 403) { res = { ok: false, message: 'Erreichbar, aber der Schlüssel wird abgelehnt (HTTP ' + r.status + ').' }; key = { ok: false, text: 'Schlüssel abgelehnt – PORTAL_API_KEY in RetroHub und hier vergleichen (ggf. PORTAL_API_FROM).' }; }
  else if (r.status === 404) { res = { ok: true, message: 'Verbindung erfolgreich · ' + r.ms + ' ms' }; key = { ok: true, text: 'Schlüssel angenommen, aber kein RetroHub-Konto „' + ctx.user.username + '“ (oder RetroHub älter als 9.5.1).' }; }
  else if (r.status === 200 && r.json && r.json.status === 'ok') { const w = rhWidget(r.json).rh; res = { ok: true, message: 'Verbindung erfolgreich · ' + r.ms + ' ms' }; key = { ok: true, text: 'Übersicht für „' + ctx.user.username + '“ gelesen: ' + w.games + ' Spiele' + (r.json.version ? ' · RetroHub ' + String(r.json.version).slice(0, 20) : '') }; }
  else { res = { ok: false, message: 'Unerwartete Antwort (HTTP ' + r.status + ').' }; key = { ok: false, text: 'Keine gültige Übersicht – RetroHub ab 9.5.1 nötig.' }; }
  res.steps = await testSteps(normUrl(ctx.body.url, false), base, !!ctx.body.embed, { ok: !!r.status, message: r.status ? 'erreichbar · ' + r.ms + ' ms' : res.message }, 'status');
  const i = res.steps.findIndex(x => x.key === 'target');
  res.steps.splice(i + 1, 0, Object.assign({ key: 'rhkey', title: 'Schlüssel gültig, Übersicht lesbar' }, key));
  return res;
}
/* Schritte des Verbindungstests: DNS -> Proxy/Zertifikat -> interne Adresse/API -> Einbettung */
async function testSteps(pub, target, embed, res, type) {
  const steps = [];
  let host = ''; try { host = pub ? new URL(pub).hostname : ''; } catch (e) { /* leer */ }
  if (host) {
    const ip = await new Promise(r => require('dns').lookup(host, (e, a) => r(e ? '' : a)));
    const proxy = (D.settings.trustedProxies || [])[0];
    steps.push({ key: 'dns', title: 'DNS', ok: !!ip, text: ip ? host + ' → ' + ip + (proxy && ip === proxy ? ' (Proxy)' : '') : host + ' lässt sich nicht auflösen (DNS-Eintrag auf der UniFi?)' });
    if (ip && /^https:/i.test(pub)) {
      const c = await SL.certInfo(host, +new URL(pub).port || 443, 5000);
      const days = c.validTo ? Math.floor((c.validTo - Date.now()) / 86400000) : null;
      steps.push({ key: 'cert', title: 'Proxy und Zertifikat', ok: days != null && days > 3, text: days == null ? 'Kein Zertifikat: ' + (c.err || 'keine Antwort') : 'Zertifikat läuft ab in ' + days + ' Tagen (' + new Date(c.validTo).toLocaleDateString('de-DE') + ')' });
    }
  }
  steps.push({ key: 'target', title: type && type !== 'status' ? 'Anbindung (API)' : (target === pub ? 'Adresse' : 'Interne Adresse'), ok: res.ok, text: target.replace(/^https?:\/\//, '') + ' – ' + res.message });
  if (embed && pub) {
    const r = await L.request(pub, { timeout: 5000, headers: { Accept: 'text/html' } });
    if (!r.status) steps.push({ key: 'embed', title: 'Einbettung', ok: null, text: 'nicht geprüft (öffentliche Adresse nicht erreichbar)' });
    else {
      const blocked = frameBlocked(r.headers);
      let ph = ''; try { ph = new URL(D.settings.publicUrl).host; } catch (e) { /* leer */ }
      steps.push({ key: 'embed', title: 'Einbettung', ok: !blocked, text: blocked ? 'Die Seite verbietet die Anzeige im Portal (X-Frame-Options/frame-ancestors). Proxy-Regel prüfen oder „Im Rahmen öffnen“ ausschalten.' : 'erlaubt' + (ph ? ' für ' + ph : '') });
    }
  }
  return steps;
}
route('GET', '/api/admin/knxlog', 'admin', async () => ({ ok: knx.ok, err: knx.lastErr, log: knxLog.slice(-120).reverse() }));
route('POST', '/api/admin/knxread', 'admin', async (ctx) => {
  const d = D.knx.devices.find(x => x.id === ctx.body.id);
  if (!d) throw new HttpErr(404, 'Gerät nicht gefunden.');
  const gas = statusGas(d);
  if (!gas.length) return { ok: false, message: 'Keine Status-Adresse eingetragen. Ohne sie erfährt das Portal nicht, wenn jemand am Schalter dreht oder der Aktor anders reagiert. Trage die Rückmelde-Adresse des Aktors ein (in der ETS am Aktor-Kanal).' };
  if (!knx.ok) return { ok: false, message: 'Die KNX-Schnittstelle ist nicht verbunden.' + (knx.lastErr ? ' (' + knx.lastErr + ')' : '') };
  const got = new Set();
  const waiter = new Promise(res => {
    const h = t => { if (gas.includes(t.ga) && t.kind !== 'read') { got.add(t.ga); if (got.size === gas.length) { knx.off('telegram', h); clearTimeout(to); res(); } } };
    const to = setTimeout(() => { knx.off('telegram', h); res(); }, 3000);
    knx.on('telegram', h);
  });
  try { for (const ga of gas) await knx.read(ga); } catch (e) { return { ok: false, message: e.message }; }
  await waiter;
  const missing = gas.filter(g => !got.has(g));
  if (missing.length === gas.length) return { ok: false, message: 'Keine Antwort auf ' + missing.join(', ') + '. Der Aktor beantwortet Leseanfragen nicht: in der ETS am Status-Objekt das Lese-Flag (L) setzen, oder die Adresse stimmt nicht. Schalte das Gerät am Taster und prüfe im Telegramm-Monitor, welche Adresse dabei sendet.' };
  const s = knxState[d.id] || {};
  const v = d.type === 'thermo' ? 'Ist ' + (s.cur == null ? '–' : s.cur) + ' °C, Soll ' + s.target + ' °C' : d.type === 'blind' ? 'Position ' + s.pos + ' %' : d.type === 'dimmer' ? (s.on ? 'an, ' + s.level + ' %' : 'aus') : (s.on ? 'an' : 'aus');
  return { ok: true, message: 'Rückmeldung empfangen: ' + v + (missing.length ? ' (keine Antwort auf ' + missing.join(', ') + ')' : '') };
});
route('POST', '/api/admin/knxtest', 'admin', async (ctx) => {
  const gw = str(ctx.body.gw, 80), port = +ctx.body.port || 3671, mode = ctx.body.mode;
  if (knx.ok && knx.cfg && knx.cfg.gw === gw && +knx.cfg.port === port && knx.cfg.mode === mode) return { ok: true, message: 'Verbindung besteht bereits · Schnittstelle antwortet' };
  if (!gw && mode !== 'route') return { ok: false, message: 'Bitte trage die Adresse der Schnittstelle ein.' };
  const k = new Knx();
  const res = await new Promise(resolve => {
    const t = setTimeout(() => resolve({ ok: false, message: 'Keine Antwort von ' + gw + ':' + port + '. Prüfe Adresse, Port und ob die Schnittstelle einen freien Tunnel hat.' }), 7000);
    k.on('state', s => { if (s === 'connected') { clearTimeout(t); resolve({ ok: true, message: 'Verbindung erfolgreich · Schnittstelle antwortet' }); } else if (s === 'error') { clearTimeout(t); resolve({ ok: false, message: k.lastErr || 'Verbindung fehlgeschlagen' }); } });
    k.configure({ gw, port, mode: ['tunnel', 'route', 'knxd'].includes(mode) ? mode : 'tunnel' });
  });
  k.stop();
  return res;
});
route('POST', '/api/admin/users', 'admin', async (ctx) => {
  const name = str(ctx.body.name, 40), un = L.slug(ctx.body.username || name), pw = String(ctx.body.password || '');
  const role = ['Mitglied', 'Tablet', 'Admin'].includes(ctx.body.role) ? ctx.body.role : 'Mitglied';
  if (!name) throw bad('Bitte gib einen Namen ein.');
  if (!un) throw bad('Bitte gib einen Benutzernamen ein (Buchstaben und Ziffern).');
  if (D.users.some(u => u.username === un || u.id === un)) throw bad('Diesen Benutzernamen gibt es schon.');
  if (pw.length < 8) throw bad('Das Passwort braucht mindestens 8 Zeichen.');
  const u = { id: un, username: un, name, initials: L.initials(name), role, pass: L.hashPw(pw), sv: 0, apps: [], knx: null, knxRooms: [], tabletMode: 'all' };
  D.users.push(u); save(); notifyReload(ctx.user.id);
  jSys('Benutzer angelegt: ' + name, role, 'users', '', ctx.user.id, ctx.user.name || ctx.user.username);
  return { user: userOut(u) };
});
route('POST', '/api/admin/users/:id/password', 'admin', async (ctx) => {
  const u = getUser(ctx.params.id); if (!u) throw new HttpErr(404, 'Benutzer nicht gefunden.');
  const pw = String(ctx.body.password || ''); if (pw.length < 8) throw bad('Das Passwort braucht mindestens 8 Zeichen.');
  u.pass = L.hashPw(pw); u.sv = (u.sv || 0) + 1; save();
  jSys('Passwort neu gesetzt: ' + (u.name || u.username), 'Alle Sitzungen abgemeldet', 'key', '', ctx.user.id, ctx.user.name || ctx.user.username);
  if (u.id === ctx.user.id) issue(ctx, u, ctx.sess.em, { sid: ctx.sess.sid || undefined, ua: uaLabel(ctx.req) });
  return { ok: true };
});
route('DELETE', '/api/admin/users/:id', 'admin', async (ctx) => {
  const u = getUser(ctx.params.id); if (!u) throw new HttpErr(404, 'Benutzer nicht gefunden.');
  if (u.id === ctx.user.id) throw bad('Du kannst dich nicht selbst löschen.');
  if (isAdmin(u) && D.users.filter(isAdmin).length < 2) throw bad('Es muss mindestens ein Admin bleiben.');
  D.users = D.users.filter(x => x !== u); delete D.conn[u.id]; save(); notifyReload(ctx.user.id); notifyStatus();
  jSys('Benutzer gelöscht: ' + (u.name || u.username), '', 'users', 'warn', ctx.user.id, ctx.user.name || ctx.user.username);
  return { ok: true };
});
route('PUT', '/api/admin/settings', 'admin', async (ctx) => {
  const pu = str(ctx.body.publicUrl, 200);
  if (pu && !/^https?:\/\/[^\s/]+(\/\S*)?$/i.test(pu)) throw bad('Die öffentliche Adresse muss mit http:// oder https:// beginnen.');
  const ips = String(ctx.body.trustedProxies || '').split(/[\s,;]+/).filter(Boolean);
  for (const ip of ips) if (!/^(\d{1,3}\.){3}\d{1,3}$/.test(ip) && !/^[0-9a-f:]+$/i.test(ip)) throw bad('„' + ip + '“ ist keine gültige IP-Adresse.');
  if ('authDomain' in ctx.body) {
    const ad = String(ctx.body.authDomain || '').trim().toLowerCase().replace(/^\./, '');
    if (ad && !isDomainName(ad)) throw bad('„' + ad + '“ ist keine gültige Domain.');
    let puHost = ''; try { puHost = pu ? new URL(pu).hostname.toLowerCase() : ''; } catch (e) { /* oben geprueft */ }
    if (ad && !underDomain(puHost, ad)) throw bad('Die Anmelde-Domain muss zur öffentlichen Adresse passen (z. B. Adresse portal.' + ad + ').');
    D.settings.authDomain = ad;
  }
  D.settings.publicUrl = pu.replace(/\/$/, ''); D.settings.trustedProxies = ips; save(); notifyReload(ctx.user.id);
  return { ok: true };
});
route('PUT', '/api/admin/statuslight', 'admin', async (ctx) => {
  const b = ctx.body, n = (v, lo, hi, name) => { const x = Math.round(+v); if (!Number.isFinite(x) || x < lo || x > hi) throw bad(name + ' muss zwischen ' + lo + ' und ' + hi + ' liegen.'); return x; };
  const interval = [15, 30, 60].includes(+b.interval) ? +b.interval : null; if (!interval) throw bad('Prüfintervall: 15, 30 oder 60 Sekunden.');
  const fails = n(b.fails, 1, 10, 'Fehlversuche'), warn = n(b.certWarnDays, 1, 60, 'Bernstein ab'), err = n(b.certErrDays, 0, 30, 'Rot ab');
  if (err >= warn) throw bad('„Rot ab“ muss kleiner sein als „Bernstein ab“.');
  const old = slCfg(), sw = b.storageWarnPct == null ? old.storageWarnPct : n(b.storageWarnPct, 50, 99, 'Speicher Bernstein ab'), se = b.storageErrPct == null ? old.storageErrPct : n(b.storageErrPct, 51, 100, 'Speicher Rot ab');
  if (se <= sw) throw bad('Speicher: „Rot ab“ muss größer sein als „Bernstein ab“.');
  D.settings.statuslight = { interval, fails, certWarnDays: warn, certErrDays: err, storageWarnPct: sw, storageErrPct: se }; save(); scheduleChecks(); notifyReload(ctx.user.id); notifyStatus();
  return { ok: true, statuslight: D.settings.statuslight };
});
route('POST', '/api/admin/newcode', 'admin', async () => { const c = L.newCode(); D.emergency = L.hashPw(c.replace(/-/g, '')); save(); return { code: c }; });
route('GET', '/api/admin/backup', 'admin', async (ctx) => {
  const b = JSON.parse(JSON.stringify(D));
  for (const a of b.apps) { delete a.api.tokenEnc; delete a.api.ctrlEnc; }
  delete b.tabletPin;   /* 4–8 Ziffern wären offline schnell erraten */
  for (const uid of Object.keys(b.conn)) for (const k of Object.keys(b.conn[uid])) delete b.conn[uid][k].tokenEnc;
  ctx.raw = { type: 'application/json', name: 'homehub-konfiguration.json', body: JSON.stringify(b, null, 1) };
});

async function handle(req, res) {
  for (const [k, v] of Object.entries(SEC)) res.setHeader(k, v);
  const url = new URL(req.url, 'http://x');
  try {
    if (!url.pathname.startsWith('/api/') && url.pathname !== '/healthz') {
      if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpErr(405, 'Nicht erlaubt');
      /* Oberfläche „Statuslicht“ (Dateien unter /neu/, /neu/ bleibt als Alias für Lesezeichen) */
      if (url.pathname === '/' || url.pathname === '/index.html' || url.pathname === '/notfall') { if (serveUi(req, res, '/neu/')) return; }
      if (url.pathname === '/sw.js' && serveUi(req, res, '/neu/sw.js')) return;
      if ((url.pathname === '/neu' || url.pathname.startsWith('/neu/')) && serveUi(req, res, url.pathname)) return;
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Nicht gefunden');
    }
    let hit = null, params = {};
    for (const [m, re, auth, fn, opt] of R) { if (m !== req.method) continue; const x = re.exec(url.pathname); if (x) { hit = { auth, fn, opt }; params = x.groups || {}; break; } }
    if (!hit) throw new HttpErr(404, 'Unbekannte Adresse');
    const ctx = { req, res, url, params, body: {}, sess: null, user: null };
    if (req.method !== 'GET') {
      if (req.headers['x-requested-with'] !== 'HomeHub') throw new HttpErr(403, 'Anfrage abgelehnt');
      /* bin: Rohdaten liest die Route selbst – erst nach der Anmeldeprüfung (readRaw) */
      if (!hit.opt.bin) ctx.body = await readBody(req);
    }
    if (hit.auth !== 'none' && /^Bearer hhs_/.test(String(req.headers.authorization || ''))) {
      /* Dienst-Zugang (Konzept mockup/konzept-hauski-haus.md): nur Haus-Funktionen, im Namen eines Portal-Benutzers */
      if (!SVC_ROUTES.has(req.method + ' ' + url.pathname)) throw new HttpErr(403, 'Für Dienste nicht freigegeben.');
      const r = svcAuth(req);
      ctx.sess = { sid: '', em: false, svc: r.svc.name, user: r.user }; ctx.user = r.user;
    } else if (hit.auth !== 'none') {
      ctx.sess = readSession(req);
      if (!ctx.sess) throw new HttpErr(401, 'Bitte melde dich an.');
      ctx.user = ctx.sess.user;
      if (hit.auth === 'admin' && !isAdmin(ctx.user)) throw new HttpErr(403, 'Nur für Admins.');
    }
    const out = await hit.fn(ctx);
    if (ctx.done) return;
    if (ctx.raw) { res.writeHead(200, { 'Content-Type': ctx.raw.type, 'Content-Disposition': 'attachment; filename="' + ctx.raw.name + '"', 'Cache-Control': 'no-store' }); return res.end(ctx.raw.body); }
    send(res, 200, out);
  } catch (e) {
    if (e instanceof HttpErr) return send(res, e.code, { error: e.message });
    console.error('Fehler:', e && e.stack || e);
    send(res, 500, { error: 'Interner Fehler' });
  }
}


/* ------------------------------------------------------------ PIN am Wand-Tablet (seit 2.19.0)
   D.tabletPin = { salt, hash, slides } (scrypt wie Passwörter). „Beenden“ und – wenn slides – die Diashow-Einstellungen
   fragen die PIN; geprüft wird auf dem Server, nach 5 Fehlversuchen 5 min gesperrt (je Gerät und insgesamt). */
const pinTry = { n: 0, until: 0 };
route('PUT', '/api/admin/tablet-pin', 'admin', async (ctx) => {
  const b = ctx.body || {};
  if (b.pin === null) { delete D.tabletPin; save(); jSys('Tablet-PIN entfernt', '', 'lock', '', ctx.user.id, ctx.user.name || ctx.user.username); notifyKnx(); return { ok: true, set: false }; }
  if (b.pin != null) {
    if (!/^\d{4,8}$/.test(String(b.pin))) throw bad('Die PIN braucht 4 bis 8 Ziffern.');
    D.tabletPin = Object.assign(L.hashPw(String(b.pin)), { slides: D.tabletPin ? !!D.tabletPin.slides : false });
    jSys('Tablet-PIN gesetzt', '', 'lock', '', ctx.user.id, ctx.user.name || ctx.user.username);
  }
  if (typeof b.slides === 'boolean') { if (!D.tabletPin) throw bad('Erst eine PIN festlegen.'); D.tabletPin.slides = b.slides; }
  save(); notifyKnx();
  return { ok: true, set: !!D.tabletPin, slides: !!(D.tabletPin && D.tabletPin.slides) };
});
route('GET', '/api/admin/tablet-pin', 'admin', async () => ({ set: !!D.tabletPin, slides: !!(D.tabletPin && D.tabletPin.slides) }));
route('POST', '/api/tablet/pin', 'user', async (ctx) => {
  if (!D.tabletPin) return { ok: true };
  const now = Date.now();
  if (pinTry.until > now) throw new HttpErr(429, 'Zu viele Versuche. Noch ' + Math.ceil((pinTry.until - now) / 60000) + ' min gesperrt.');
  if (L.checkPw(String((ctx.body || {}).pin || ''), D.tabletPin)) { pinTry.n = 0; return { ok: true }; }
  pinTry.n++;
  if (pinTry.n >= 5) { pinTry.until = now + 5 * 60000; pinTry.n = 0; jSys('Tablet-PIN 5× falsch', 'für 5 min gesperrt · ' + (ctx.user.name || ctx.user.username), 'lock', 'warn'); }
  throw new HttpErr(403, 'PIN falsch.');
});

/* ------------------------------------------------------------ Verlauf je Raum (seit 2.19.0)
   history.json im Datenordner (0600): { devId: [[ts, ist, soll], …] } alle 10 min für Heizungen, 30 Tage.
   Licht und Rollläden kommen aus den unsichtbaren Protokolleinträgen (k:'st', k:'snap'). */
const HIST_FILE = path.join(L.DATA_DIR, 'history.json'), HIST_MS = +process.env.HOMEHUB_HIST_MS || 600000;
let hist = {};
try { hist = JSON.parse(fs.readFileSync(HIST_FILE, 'utf8')) || {}; } catch (e) { hist = {}; }
function histSample() {
  if (!knxPolled) return;
  const now = Date.now(), min = now - 30 * 86400000;
  for (const d of D.knx.devices) {
    if (d.type !== 'thermo') continue;
    const s = knxState[d.id] || {}; if (!Number.isFinite(s.cur)) continue;
    const l = hist[d.id] = (hist[d.id] || []).filter(x => x[0] >= min);
    l.push([now, Math.round(s.cur * 10) / 10, Number.isFinite(s.target) ? s.target : null]);
  }
  for (const id of Object.keys(hist)) if (!D.knx.devices.some(d => d.id === id)) delete hist[id];
  try { const tmp = HIST_FILE + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(hist), { mode: 0o600 }); fs.renameSync(tmp, HIST_FILE); } catch (e) { /* egal */ }
}
setInterval(histSample, HIST_MS).unref();
route('GET', '/api/history/room/:id', 'user', async (ctx) => {
  if (!knxLevel(ctx.user)) throw new HttpErr(403, 'Kein Zugriff auf das Haus.');
  const id = ctx.params.id; if (!userRooms(ctx.user).includes(id)) throw new HttpErr(404, 'Raum nicht gefunden.');
  const days = [1, 7, 30].includes(+ctx.url.searchParams.get('days')) ? +ctx.url.searchParams.get('days') : 1;
  const now = Date.now(), d0 = new Date(); d0.setHours(0, 0, 0, 0);
  const from = days === 1 ? d0.getTime() : now - days * 86400000;
  const th = D.knx.devices.find(d => d.room === id && d.type === 'thermo');
  let temps = th ? (hist[th.id] || []).filter(x => x[0] >= from) : [];
  if (days > 1) {   /* stündlich (7 Tage) bzw. alle 6 h (30 Tage) mitteln */
    const step = days === 7 ? 3600000 : 6 * 3600000, b = new Map();
    for (const x of temps) { const k = Math.floor(x[0] / step) * step, e = b.get(k) || [0, 0, 0, 0]; e[0] += x[1]; e[1]++; if (x[2] != null) { e[2] += x[2]; e[3]++; } b.set(k, e); }
    temps = [...b.entries()].map(([k, e]) => [k + step / 2, Math.round(e[0] / e[1] * 10) / 10, e[3] ? Math.round(e[2] / e[3] * 10) / 10 : null]);
  }
  /* geheizt: Soll mehr als 0,2 °C über Ist (geschätzt, die Aktoren melden das Ventil nicht) */
  let heatMs = 0;
  for (let i = 1; i < temps.length; i++) if (temps[i - 1][2] != null && temps[i - 1][2] > temps[i - 1][1] + 0.2) heatMs += Math.min(temps[i][0] - temps[i - 1][0], 3 * 3600000);
  const lanes = [];
  if (days === 1) {
    const devs = D.knx.devices.filter(d => d.room === id && STAT_TYPES.has(d.type));
    for (const d of devs) {
      let on = null, start = null; const spans = [];
      const val = e => d.type === 'blind' ? (e.pos || 0) >= 50 : !!e.on;
      for (const e of journal) {
        if (e.t > now) break;
        let v = null;
        if (e.k === 'st' && e.d === d.id) v = val(e);
        else if (e.k === 'snap') v = d.type === 'blind' ? ((e.pos || {})[d.id] || 0) >= 50 : (e.on || []).includes(d.id);
        if (v === null) continue;
        if (e.t < from) { on = v; continue; }
        if (on === null) on = false;
        if (v && !on) start = e.t; else if (!v && on) spans.push([start == null ? from : start, e.t]);
        if (v !== on) { on = v; if (!v) start = null; }
      }
      if (on) spans.push([start == null ? from : start, now]);
      lanes.push({ id: d.id, name: d.name, type: d.type, spans });
    }
  }
  const lightMs = lanes.filter(l => l.type !== 'blind').reduce((n, l) => n + l.spans.reduce((m, s) => m + s[1] - s[0], 0), 0);
  const vals = temps.map(x => x[1]);
  return { days, from, now, thermo: th ? th.name : '', temps, lanes, facts: { heatMs, lightMs, min: vals.length ? Math.min(...vals) : null, max: vals.length ? Math.max(...vals) : null } };
});

/* ------------------------------------------------------------ Automatik (seit 2.17.0, Modul auto.js) */
/* Push an alle mit Zugriff aufs Haus, die „Automatik“ nicht abgeschaltet haben (seit 2.18.0) */
function autoPush(msg) {
  for (const [sid, e] of Object.entries(D.pushSubs || {})) {
    const r = D.sessions && D.sessions[sid], u = r && getUser(r.uid); if (!u || !knxLevel(u) || u.role === 'Tablet') continue;
    const p = e.prefs || PREFS0; if (p.auto === false) continue;
    PUSH.send(e.sub, Object.assign({ silent: inQuiet(p.quiet, new Date()) }, msg), vapid(), pushSubject(), { urgency: 'normal', topic: msg.tag || 'auto' })
      .then(x => { if (x.gone && D.pushSubs[sid]) { delete D.pushSubs[sid]; save(); } }).catch(() => {});
  }
}
/* ------------------------------------------------------------ RetroHub: entscheiden und sperren (2.22, Konzept mockup/konzept-retrohub-familie.md) */
route('POST', '/api/rh/decide', 'user', async (ctx) => {
  const a = rhApp(str(ctx.body.app, 40)), id = str(ctx.body.id, 64);
  if (!a || !userApps(ctx.user).includes(a)) throw new HttpErr(404, 'Nicht gefunden.');
  if (!a.api.ctrlEnc) throw new HttpErr(409, 'Für ' + a.name + ' ist kein Steuer-Schlüssel eingerichtet – bitte in ' + a.name + ' entscheiden.');
  const decision = ctx.body.decision === 'approve' ? 'approve' : ctx.body.decision === 'deny' ? 'deny' : null;
  if (!decision) throw bad('Entscheidung fehlt.');
  let req = rhReqFor(ctx.user).find(r => r.app === a.id && r.id === id);
  if (!req) { await rhPoll(a).catch(() => {}); req = rhReqFor(ctx.user).find(r => r.app === a.id && r.id === id); }
  if (!req && ((rhState[a.id] || {}).requests || []).some(r => r.id === id)) throw new HttpErr(403, 'Diese Anfrage darfst Du nicht entscheiden.');
  if (!req) throw new HttpErr(409, 'Diese Anfrage ist schon erledigt.');
  const minutes = [15, 30, 60].includes(+ctx.body.minutes) ? +ctx.body.minutes : req.minutes;
  await rhCtrl(a, 'POST', '/api/portal/time-requests/' + encodeURIComponent(id), ctx.user, decision === 'approve' ? { decision, minutes } : { decision });
  jSys('Zeit-Anfrage ' + req.child + ': ' + (decision === 'approve' ? '+' + minutes + ' Min.' : 'abgelehnt'), a.name, 'game', '', ctx.user.id, actor(ctx));
  await rhFresh(a);
  return { ok: true, text: decision === 'approve' ? req.child + ' hat ' + minutes + ' Minuten mehr' : req.child + ' bekommt keine zusätzliche Zeit' };
});
route('POST', '/api/rh/lock', 'user', async (ctx) => {
  const a = rhApp(str(ctx.body.app, 40));
  if (!a || !userApps(ctx.user).includes(a) || ctx.user.role === 'Tablet') throw new HttpErr(404, 'Nicht gefunden.');
  if (!isAdmin(ctx.user)) {   /* Eltern: nur wer in RetroHub Kinder hat */
    const w = await cached('rh:' + ctx.user.id + ':' + a.id, 30000, () => rhSummary(a, ctx.user).catch(() => ({ error: 'Nicht erreichbar' })));
    if (!(w && w.rh && w.rh.kids && w.rh.kids.length)) throw new HttpErr(403, 'Sperren dürfen Eltern und Admins.');
  }
  const until = ctx.body.until == null || ctx.body.until === '' ? null : (/^([01]\d|2[0-3]):[0-5]\d$/.test(ctx.body.until) ? ctx.body.until : null);
  if (ctx.body.until && !until) throw bad('Uhrzeit als HH:MM angeben.');
  return rhLockSet(a, until, ctx.user.name, ctx.user.id, actor(ctx));
});
rhWeeklyTestRoute();
const AUTO = require('./auto')({
  get D() { return D; }, save, route, HttpErr, bad, str, clamp, isAdmin, knxLevel, userRooms, actor, applyChange, blindCmd, jAdd, jSys, roomName, roomsText,
  knxState: () => knxState, knxOk: () => knx.ok && knxPolled, notifyKnx: () => notifyKnx(),
  presence: () => presConfigured() && presState.lastPoll ? { anyone: presState.anyone } : null,
  /* RetroHub (2.22): Apps mit Steuer-Schlüssel, bekannte Kinder, Familiensperre als Aktion */
  rhApps: () => D.apps.filter(a => rhApp(a.id)).map(a => ({ id: a.id, name: a.name, ctrl: !!a.api.ctrlEnc, kids: ((rhState[a.id] || {}).kids || []).map(k => ({ name: k.name, display: k.display })) })),
  rhLock: (id, until) => { const a = rhApp(id); if (!a) throw new HttpErr(404, 'RetroHub nicht gefunden.'); return rhLockSet(a, until, 'Automatik', 'auto', 'Automatik'); },
  push: msg => autoPush(msg),
  onFail: (r, errs) => { jSys('Automatik: „' + r.name + '“ nicht vollständig', errs.slice(0, 3).join(' · '), 'timer', 'warn', 'auto', 'Automatik'); autoPush({ title: 'HomeHub · Automatik', body: '„' + r.name + '“ konnte nicht vollständig schalten: ' + errs[0], tag: 'auto-fail', url: '/#/automatik' }); }
});
AUTO.init();
setInterval(() => { AUTO.tick().catch(e => console.error('Automatik:', e.message)); }, +process.env.HOMEHUB_AUTO_MS || 20000).unref();

async function main() {
  pruneSessions();
  rebuildKnx();
  checkAll(true);
  const srv = http.createServer((req, res) => { handle(req, res); });
  /* Websocket-Anfragen fragt Caddy per forward_auth ebenfalls mit Upgrade-Headern ab. Node liefert
     sie nicht an den normalen Handler, deshalb hier direkt beantworten (kein Upgrade, nur Pruefergebnis). */
  srv.on('upgrade', (req, sock) => {
    if (new URL(req.url, 'http://x').pathname !== '/api/auth/verify') { sock.destroy(); return; }
    const [code, hdr, body] = verifyAnswer(req), b = Buffer.from(body);
    const head = ['HTTP/1.1 ' + code + ' ' + (http.STATUS_CODES[code] || ''), 'Content-Type: text/plain; charset=utf-8', 'Cache-Control: no-store', 'Content-Length: ' + b.length, 'Connection: close']
      .concat(Object.entries(hdr).map(([k, v]) => k + ': ' + v));
    const CRLF = '\r\n';
    sock.end(Buffer.concat([Buffer.from(head.join(CRLF) + CRLF + CRLF, 'latin1'), b]));
  });
  srv.keepAliveTimeout = 30000; srv.headersTimeout = 20000; srv.requestTimeout = 30000;
  srv.listen(PORT, HOST, () => console.log('HomeHub ' + VERSION + ' läuft auf http://' + HOST + ':' + PORT));
  const bye = () => { stopping = true; try { knx.stop(); } catch (e) { /* egal */ } try { fs.writeFileSync(L.STATE_FILE, JSON.stringify(knxState), { mode: 0o600 }); } catch (e) { /* egal */ } setTimeout(() => process.exit(0), 300); };
  process.on('SIGTERM', bye); process.on('SIGINT', bye);
}
if (require.main === module) main();
module.exports = { handle };
