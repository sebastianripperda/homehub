'use strict';
/* HomeHub - Statuslicht: Zustand je Dienst und Farbe je Benutzersicht.
   Regeln: mockup/konzept-statuslicht.md (vom Nutzer bestaetigt 11.12.2026).
   Die Regeln sind reine Funktionen (testbar ohne Netz), die Pruefungen von
   Zertifikaten und Proxy liegen unten und werden vom Server angestossen. */
const tls = require('tls');

const DEFAULTS = { interval: 30, fails: 3, certWarnDays: 14, certErrDays: 3, knxGraceMs: 90000, storageWarnPct: 85, storageErrPct: 95 };
const DAY = 86400000;
const RANK = { ok: 0, warn: 1, err: 2 };

/* Einen Pruefausgang in den laufenden Zustand eines Dienstes einrechnen.
   Verschlechterung erst nach `fails` Fehlversuchen hintereinander, Besserung sofort. */
function track(prev, ok, now, fails) {
  const s = Object.assign({ fails: 0, down: false, since: 0 }, prev || {});
  if (ok) { if (s.down) s.since = now; s.fails = 0; s.down = false; if (!s.since) s.since = now; return s; }
  s.fails++;
  if (!s.down && s.fails >= (fails || DEFAULTS.fails)) { s.down = true; s.since = now; }
  return s;
}

/* Ende einer Quittierung als Zeitstempel (null = bis wieder erreichbar). */
function ackUntil(duration, now) {
  const d = new Date(now);
  if (duration === '1h') return now + 3600000;
  if (duration === '7d') return now + 7 * DAY;
  if (duration === 'evening') { d.setHours(22, 0, 0, 0); return d.getTime() > now ? d.getTime() : now + 3600000; }
  if (duration === 'up') return null;
  return undefined;
}
const ackActive = (ack, now) => !!ack && (ack.until == null || ack.until > now);

/* Statuslicht fuer einen Betrachter berechnen.
   in = { now, admin, apps:[{id,name}], appState:{id:{down,since,fails,err}},
          knx:{configured, ok, downSince} | null, certs:[{host, validTo, err}],
          proxy:{down, since, err} | null, acks:{key:{...}}, cfg } */
function evaluate(input) {
  const now = input.now, cfg = Object.assign({}, DEFAULTS, input.cfg || {}), acks = input.acks || {};
  const reasons = [];
  const add = (key, level, text, since, extra) => {
    const ack = acks[key];
    const r = Object.assign({ key, level, text, since: since || 0 }, extra || {});
    if (ackActive(ack, now)) { r.paused = true; r.ack = { by: ack.by, reason: ack.reason, note: ack.note || '', until: ack.until == null ? null : ack.until, at: ack.at }; }
    reasons.push(r);
  };

  /* Anwendungen */
  const apps = input.apps || [];
  let up = 0;
  for (const a of apps) {
    const s = (input.appState || {})[a.id];
    if (s && s.down) add('app:' + a.id, 'warn', a.name + ' ist nicht erreichbar', s.since, { kind: 'app', app: a.id, err: s.err || '' });
    else up++;
  }
  const appDown = reasons.filter(r => r.kind === 'app' && !r.paused);
  if (appDown.length >= 2) for (const r of appDown) r.level = 'err';

  /* KNX: Verbindung weg = Rot (mit Schonfrist wie die Fehlversuche) */
  const k = input.knx;
  if (k && k.configured && !k.ok && k.downSince && now - k.downSince >= cfg.knxGraceMs)
    add('knx', 'err', 'KNX antwortet nicht – Schalten nicht möglich', k.downSince, { kind: 'knx', err: k.err || '', diag: k.diag || '' });

  /* Zertifikate: Admins ab Bernstein, Mitglieder nur bei Rot */
  for (const c of input.certs || []) {
    if (!c.validTo) continue;
    const days = Math.floor((c.validTo - now) / DAY);
    let level = null;
    if (days <= cfg.certErrDays) level = 'err'; else if (days <= cfg.certWarnDays) level = 'warn';
    if (!level || (level === 'warn' && !input.admin)) continue;
    const text = days < 0 ? 'Zertifikat für ' + c.host + ' ist abgelaufen' : 'Zertifikat für ' + c.host + ' läuft in ' + days + (days === 1 ? ' Tag' : ' Tagen') + ' ab';
    add('cert:' + c.host, level, text, c.checked || 0, { kind: 'cert', host: c.host, validTo: c.validTo });
  }

  /* Proxmox: Sicherungen und Speicher (nur Admins) */
  if (input.admin) for (const r of hostReasons(input.host, now, cfg)) add(r.key, r.level, r.text, r.since, r.extra);

  /* RetroHub meldet seinen Zustand selbst (Konzept mockup/konzept-retrohub-zustand.md, nur Admins) */
  if (input.admin) for (const r of rhReasons(input.rh, input.appState, now)) add(r.key, r.level, r.text, r.since, r.extra);

  /* Portal ueber den Proxy */
  const p = input.proxy;
  if (p && p.down) add('proxy', 'err', 'Portal ist über den Proxy nicht erreichbar', p.since, { kind: 'proxy', err: input.admin ? (p.err || '') : '' });

  let level = 'ok';
  for (const r of reasons) if (!r.paused && RANK[r.level] > RANK[level]) level = r.level;
  const total = apps.length + (k && k.configured ? 1 : 0);
  const running = up + (k && k.configured && !reasons.some(r => r.kind === 'knx') ? 1 : 0);
  let text;
  if (level === 'ok') text = reasons.some(r => r.paused) ? 'Alles in Ordnung (Störung pausiert)' : total ? 'Alles läuft' : 'Keine Dienste eingerichtet';
  /* gleiche Farbe: was die Nutzung betrifft (Apps, KNX, Proxy, Zertifikate) vor Sicherungen/Speicher */
  const hostK = r => (/^(backup|storage|disk|pve|rh)$/.test(r.kind) ? 1 : 0);
  const cmp = (a, b) => (a.paused - b.paused) || (RANK[b.level] - RANK[a.level]) || (hostK(a) - hostK(b)) || (a.since - b.since);
  if (level !== 'ok') text = reasons.filter(r => !r.paused).sort(cmp)[0].text;
  reasons.sort(cmp);
  return { level, text, running, total, summary: total ? running + ' von ' + total + ' Diensten laufen' : '', reasons, ts: now };
}

/* Erwarteter Sicherungsabstand aus den Zeitpunkten der vorhandenen Sicherungen (Median der Abstände, ms).
   Eine einzelne Sicherung: 7 Tage angenommen. Siehe mockup/konzept-hoststatus.md */
function backupPlan(times) {
  const t = (times || []).filter(Number.isFinite).sort((a, b) => a - b).slice(-9);
  if (t.length < 2) return 7 * DAY;
  const gaps = []; for (let i = 1; i < t.length; i++) gaps.push(t[i] - t[i - 1]);
  gaps.sort((a, b) => a - b);
  const m = gaps.length % 2 ? gaps[(gaps.length - 1) / 2] : (gaps[gaps.length / 2 - 1] + gaps[gaps.length / 2]) / 2;
  return Math.max(DAY, Math.round(m / 3600000) * 3600000);   /* auf Stunden runden, mindestens 1 Tag */
}
const planText = ms => { const d = ms / DAY; return Math.abs(d - 1) < 0.2 ? 'täglich' : Math.abs(d - 7) < 1 ? 'wöchentlich' : d < 1 ? 'alle ' + Math.round(ms / 3600000) + ' h' : 'alle ' + Math.round(d) + ' Tage'; };
const ageText = ms => { const h = ms / 3600000; return h < 48 ? Math.max(0, Math.round(h)) + ' h' : Math.floor(h / 24) + ' Tagen'; };

/* Gründe aus Proxmox (Sicherungen, Speicher) – nur für Admins.
   host = { ok, checked, err, storages:[{id,type,active,usedPct}], backups:[{key,label,last,plan,verify}] } */
function hostReasons(host, now, cfg) {
  const out = [];
  if (!host) return out;
  if (!host.ok) {
    if (host.lastOk && now - host.lastOk > 3600000) out.push({ key: 'pve', level: 'warn', text: 'Proxmox liefert keine Daten (Sicherungen/Speicher)', since: host.lastOk, extra: { kind: 'pve', err: host.err || '' } });
    if (!host.storages) return out;
  }
  if (host.pbs && !host.pbs.ok && now - host.pbs.lastOk > 3600000)
    out.push({ key: 'pbs', level: 'warn', text: 'Backup-Server liefert keine Daten', since: host.pbs.lastOk, extra: { kind: 'pve', err: host.pbs.err || '' } });
  for (const b of host.backups || []) {
    const age = now - b.last, warnAt = b.plan * 1.5, errAt = b.plan * 3;
    if (age > warnAt) out.push({ key: 'backup:' + b.key, level: age > errAt ? 'err' : 'warn', text: 'Sicherung von ' + b.label + ' ist ' + ageText(age) + ' alt', since: b.last + warnAt,
      extra: { kind: 'backup', vm: b.key, last: b.last, plan: b.plan, planText: planText(b.plan), errAt: b.last + errAt } });
    else if (b.verify === 'failed') out.push({ key: 'backup:' + b.key, level: 'warn', text: 'Letzte Sicherung von ' + b.label + ' ist bei der Prüfung durchgefallen', since: b.last,
      extra: { kind: 'backup', vm: b.key, last: b.last, plan: b.plan, planText: planText(b.plan), verify: 'failed' } });
  }
  /* Platten der Container (Proxmox meldet den Füllstand nur für laufende Container) */
  for (const g of host.guests || []) {
    const lv = g.usedPct >= cfg.storageErrPct ? 'err' : g.usedPct >= cfg.storageWarnPct ? 'warn' : null;
    if (lv) out.push({ key: 'disk:' + g.key, level: lv, text: 'Platte von ' + g.label + ' ist zu ' + Math.round(g.usedPct) + ' % voll', since: g.since || host.checked || now, extra: { kind: 'disk', vm: g.key, usedPct: g.usedPct } });
  }
  for (const s of host.storages || []) {
    if (!s.active) { out.push({ key: 'storage:' + s.id, level: 'warn', text: 'Speicher ' + s.id + ' ist nicht erreichbar', since: s.since || host.checked || now, extra: { kind: 'storage', storage: s.id } }); continue; }
    const lv = s.usedPct >= cfg.storageErrPct ? 'err' : s.usedPct >= cfg.storageWarnPct ? 'warn' : null;
    if (lv) out.push({ key: 'storage:' + s.id, level: lv, text: 'Speicher ' + s.id + ' ist zu ' + Math.round(s.usedPct) + ' % voll', since: s.since || host.checked || now, extra: { kind: 'storage', storage: s.id, usedPct: s.usedPct } });
  }
  return out;
}

/* Gründe aus dem Zustand von RetroHub (GET /api/portal/health, ab RetroHub 10.3).
   rh = [{ app, name, checks:[{key, level, text, since}], auth:false|undefined, since }]. Ist die App selbst gestört,
   meldet das schon „nicht erreichbar“ – dann keine inneren Gründe. */
function rhReasons(rh, appState, now) {
  const out = [];
  for (const x of rh || []) {
    const s = (appState || {})[x.app]; if (s && s.down) continue;
    for (const c of x.checks || []) if (c.level === 'warn' || c.level === 'err')
      out.push({ key: 'rh:' + x.app + ':' + c.key, level: c.level, text: x.name + ': ' + c.text, since: c.since || now, extra: { kind: 'rh', app: x.app, check: c.key } });
    if (x.auth === false) out.push({ key: 'rh:' + x.app + ':auth', level: 'warn', text: x.name + ': Schnittstelle prüfen (Schlüssel abgelehnt)', since: x.since || now, extra: { kind: 'rh', app: x.app, check: 'auth' } });
  }
  return out;
}

/* Abgelaufene Quittierungen und solche fuer wieder laufende Dienste entfernen. Gibt true zurueck, wenn sich etwas geaendert hat. */
function pruneAcks(acks, activeKeys, now) {
  let changed = false;
  for (const [key, a] of Object.entries(acks || {})) {
    if (!ackActive(a, now) || !activeKeys.has(key)) { delete acks[key]; changed = true; }
  }
  return changed;
}

/* ------------------------------------------------------------ Pruefungen mit Netz */

/* Restlaufzeit eines HTTPS-Zertifikats abfragen (ueber DNS -> Proxy, so wie der Browser es sieht). */
function certInfo(host, port, timeout) {
  return new Promise(resolve => {
    let done = false;
    const fin = v => { if (!done) { done = true; try { sock.destroy(); } catch (e) { /* egal */ } resolve(v); } };
    const sock = tls.connect({ host, port: port || 443, servername: host, rejectUnauthorized: false, timeout: timeout || 5000 }, () => {
      const c = sock.getPeerCertificate();
      fin(c && c.valid_to ? { host, validTo: Date.parse(c.valid_to), checked: Date.now(), err: '' } : { host, validTo: 0, checked: Date.now(), err: 'Kein Zertifikat' });
    });
    sock.on('timeout', () => fin({ host, validTo: 0, checked: Date.now(), err: 'Zeitüberschreitung' }));
    sock.on('error', e => fin({ host, validTo: 0, checked: Date.now(), err: e.code || e.message }));
  });
}

module.exports = { DEFAULTS, track, ackUntil, ackActive, evaluate, pruneAcks, certInfo, backupPlan, planText, ageText, hostReasons, rhReasons };
