'use strict';
/* HomeHub – Automatik (seit 2.17.0, Mockup mockup/automatik.html, freigegeben 26.12.2026)
   Eigene Szenen und Regeln, die auf dem Server laufen. Sonnenzeiten und Feiertage werden offline berechnet.
   D.auto = { paused, skip:'YYYY-MM-DD', loc:{lat,lon}|null, holidays:'NI'|'', scenes:[…], rules:[…], last:{ruleId: ts}, hold:{ruleId:'YYYY-MM-DD'} }
   last = letzter echter Lauf; hold = heute nicht mehr (Zeit beim Anlegen schon vorbei, oder Bedingung zur Schaltzeit nicht erfüllt).
   Seit 2.18.0: heat = { on, eco, base: Woche, rooms: { roomId: Woche | 'off' } }, Woche = 7 × [[vonMin, bisMin], …] (Mo zuerst);
   hst = { devId: { mode:'comfort'|'eco', comfort } }; away = { on, delay, scene, back }; ast = { pending, active, since, cancel };
   vac = { from, to, sim, rooms }; sim = { day, on, off }. Regeln haben cond.vac (im Urlaub aussetzen).
   Szene:  { id, name, icon, tablet, acts:[Aktion] }
   Regel:  { id, name, on, when:{k:'time'|'sunrise'|'sunset'|'away'|'home'|'rh', at:'HH:MM', off:min, min:'HH:MM'|'', max:'HH:MM'|''},
             seit 2.22: when:{k:'rh', ev:'req'|'end'|'start', child:''|Benutzername in RetroHub, app:''|App-ID} (Kanten aus dem RetroHub-Abruf)
             days:[1..7] (Mo=1), cond:{who:'any'|'home'|'away', hol:bool}, until:'YYYY-MM-DD'|'', scene:id|'', acts:[Aktion] }
   Aktion: { dev:id, on?, level?, pos?, cmd?:'up'|'down'|'stop', target? } oder { grp:'light'|'dimmer'|'switch'|'blind'|'thermo', room:''|id, … , min? }
           oder seit 2.22 { rh:'lock', app, until:'HH:MM' } / { rh:'unlock', app } (RetroHub-Familiensperre über den Steuer-Schlüssel)
   Geändert werden darf nur von Admins (Nutzer 26.12.2026), Szenen auslösen darf jeder mit Schaltrecht (nur eigene Räume). */

const RAD = Math.PI / 180;
const ICONS = ['play', 'sun', 'moon', 'bulb', 'power', 'logout', 'star', 'speaker', 'home', 'blind', 'thermo', 'sunset'];
const GRPS = ['light', 'dimmer', 'switch', 'blind', 'thermo'];
const WHEN = ['time', 'sunrise', 'sunset', 'away', 'home', 'rh'];
const RH_EV = { req: 'neue Zeit-Anfrage', end: 'Spielzeit vorbei', start: 'beginnt zu spielen' };
const CATCH_MS = 30 * 60000;   /* verpasste Schaltungen (Neustart) bis 30 min nachholen */
const MAX_SCENES = 24, MAX_RULES = 60, MAX_ACTS = 40;

/* ---------------------------------------------------------------- Sonne (Sonnenaufgangsgleichung, ±1–2 min) */
function sunTimes(date, lat, lon) {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 12);
  const jd = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), 12) / 86400000 + 2440587.5;
  const n = Math.round(jd - 2451545.0), js = n - lon / 360;
  const M = (357.5291 + 0.98560028 * js) % 360, Mr = M * RAD;
  const C = 1.9148 * Math.sin(Mr) + 0.02 * Math.sin(2 * Mr) + 0.0003 * Math.sin(3 * Mr);
  const lam = ((M + C + 180 + 102.9372) % 360) * RAD;
  const jt = 2451545 + js + 0.0053 * Math.sin(Mr) - 0.0069 * Math.sin(2 * lam);
  const dec = Math.asin(Math.sin(lam) * Math.sin(23.4397 * RAD));
  const cw = (Math.sin(-0.833 * RAD) - Math.sin(lat * RAD) * Math.sin(dec)) / (Math.cos(lat * RAD) * Math.cos(dec));
  if (cw > 1 || cw < -1) return { rise: null, set: null };
  const w = Math.acos(cw) / RAD / 360, ms = j => Math.round((j - 2440587.5) * 86400000);
  return { rise: new Date(ms(jt - w)), set: new Date(ms(jt + w)) };
}

/* ---------------------------------------------------------------- Feiertage (Niedersachsen) */
function easter(y) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mo = Math.floor((h + l - 7 * m + 114) / 31), da = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(y, mo - 1, da);
}
const ymd = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
const holCache = new Map();
function holidays(y, region) {
  if (region !== 'NI') return new Map();
  if (holCache.has(y)) return holCache.get(y);
  const m = new Map([[y + '-01-01', 'Neujahr'], [y + '-05-01', 'Tag der Arbeit'], [y + '-10-03', 'Tag der Deutschen Einheit'], [y + '-10-31', 'Reformationstag'], [y + '-12-25', '1. Weihnachtstag'], [y + '-12-26', '2. Weihnachtstag']]);
  const e = easter(y), add = (n, name) => { const d = new Date(e); d.setDate(d.getDate() + n); m.set(ymd(d), name); };
  add(-2, 'Karfreitag'); add(1, 'Ostermontag'); add(39, 'Christi Himmelfahrt'); add(50, 'Pfingstmontag');
  holCache.set(y, m); return m;
}

/* ---------------------------------------------------------------- Modul */
module.exports = function createAuto(H) {
  const { str, clamp } = H;
  const A = () => H.D.auto;
  const hm = v => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(v || '')) ? String(v) : '';
  const isoDay = d => d.getDay() || 7;
  const fmtT = d => d ? d.getHours() + ':' + String(d.getMinutes()).padStart(2, '0') : '';
  const newId = p => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const devs = () => H.D.knx.devices || [];

  /* ---------- Prüfen und Bereinigen */
  function actClean(a) {
    if (!a || typeof a !== 'object') return null;
    if (a.rh === 'lock' || a.rh === 'unlock') {
      const app = (H.rhApps() || []).find(x => x.id === String(a.app || '')) || (H.rhApps() || [])[0]; if (!app) return null;
      return a.rh === 'lock' ? { rh: 'lock', app: app.id, until: hm(a.until) || '07:00' } : { rh: 'unlock', app: app.id };
    }
    const o = {};
    if (a.dev) { const d = devs().find(x => x.id === String(a.dev)); if (!d) return null; o.dev = d.id; }
    else if (GRPS.includes(a.grp)) { o.grp = a.grp; o.room = a.room && H.D.knx.rooms.some(r => r.id === String(a.room)) ? String(a.room) : ''; }
    else return null;
    if (typeof a.on === 'boolean') o.on = a.on;
    if (Number.isFinite(+a.level) && a.level !== '' && a.level != null) o.level = clamp(Math.round(+a.level), 0, 100);
    if (Number.isFinite(+a.pos) && a.pos !== '' && a.pos != null) o.pos = clamp(Math.round(+a.pos), 0, 100);
    if (['up', 'down', 'stop'].includes(a.cmd)) o.cmd = a.cmd;
    if (Number.isFinite(+a.target) && a.target !== '' && a.target != null) o.target = clamp(Math.round(+a.target * 2) / 2, 5, 30);
    if (Number.isFinite(+a.min) && a.min !== '' && a.min != null) o.min = clamp(Math.round(+a.min * 2) / 2, 5, 30);
    return Object.keys(o).length > (o.dev ? 1 : 2) ? o : null;
  }
  const actsClean = l => (Array.isArray(l) ? l : []).slice(0, MAX_ACTS).map(actClean).filter(Boolean);
  function sceneClean(b, id) {
    const name = str(b.name, 40); if (!name) throw H.bad('Die Szene braucht einen Namen.');
    const acts = actsClean(b.acts); if (!acts.length) throw H.bad('Die Szene braucht mindestens ein Gerät.');
    return { id, name, icon: ICONS.includes(b.icon) ? b.icon : 'play', tablet: !!b.tablet, acts };
  }
  function ruleClean(b, id) {
    const name = str(b.name, 60); if (!name) throw H.bad('Die Regel braucht einen Namen.');
    const w = b.when || {}, k = WHEN.includes(w.k) ? w.k : 'time';
    const when = { k, at: hm(w.at) || '07:00', off: clamp(Math.round(+w.off || 0), -240, 240), min: hm(w.min), max: hm(w.max) };
    if (k !== 'time') delete when.at;
    if (k !== 'sunrise' && k !== 'sunset') { delete when.off; delete when.min; delete when.max; }
    if (k === 'rh') { when.ev = RH_EV[w.ev] ? w.ev : 'end'; when.child = /^[a-z0-9._-]{1,32}$/.test(String(w.child || '')) ? String(w.child) : ''; when.app = str(w.app, 40); }
    const days = [...new Set((Array.isArray(b.days) ? b.days : []).map(Number).filter(n => n >= 1 && n <= 7))].sort();
    const c = b.cond || {};
    const scene = b.scene && (A().scenes || []).some(s => s.id === String(b.scene)) ? String(b.scene) : '';
    const acts = actsClean(b.acts);
    if (!scene && !acts.length) throw H.bad('Die Regel braucht eine Szene oder mindestens ein Gerät.');
    return { id, name, on: b.on !== false, when, days: days.length ? days : [1, 2, 3, 4, 5, 6, 7],
      cond: { who: ['any', 'home', 'away'].includes(c.who) ? c.who : 'any', hol: !!c.hol, vac: c.vac !== false }, until: /^\d{4}-\d{2}-\d{2}$/.test(b.until || '') ? b.until : '', scene, acts };
  }

  /* ---------- Erste Einrichtung: die vier bisher fest eingebauten Szenen übernehmen */
  const WEEK0 = () => [0, 1, 2, 3, 4].map(() => [[390, 480], [900, 1320]]).concat([[[450, 1350]], [[450, 1350]]]);
  function fill(a) {
    a.rules = a.rules || []; a.last = a.last || {}; a.hold = a.hold || {};
    a.heat = a.heat || { on: false, eco: 2, base: WEEK0(), rooms: {} };
    a.hst = a.hst || {};
    a.away = a.away || { on: false, delay: 15, scene: a.scenes.some(s => s.id === 'weg') ? 'weg' : '', back: '' };
    a.ast = a.ast || { pending: 0, active: false, since: 0, cancel: 0 };
    a.vac = a.vac || { from: '', to: '', sim: false, rooms: [] };
    a.sim = a.sim || { day: '', on: false, off: false };
  }
  function init() {
    const D = H.D;
    if (D.auto && Array.isArray(D.auto.scenes)) { fill(D.auto); return; }
    const film = ((D.knx.sceneRooms || {}).film || []).filter(id => D.knx.rooms.some(r => r.id === id));
    const fr = film.length ? film : [''];
    D.auto = { paused: false, skip: '', loc: null, holidays: 'NI', last: {}, hold: {}, rules: [], scenes: [
      { id: 'morgen', name: 'Guten Morgen', icon: 'sun', tablet: true, acts: [{ grp: 'blind', room: '', cmd: 'up' }, { grp: 'thermo', room: '', min: 21 }] },
      { id: 'film', name: 'Film', icon: 'play', tablet: true, acts: fr.flatMap(room => [{ grp: 'light', room, on: false }, { grp: 'dimmer', room, level: 15 }, { grp: 'blind', room, cmd: 'down' }]) },
      { id: 'aus', name: 'Alles aus', icon: 'power', tablet: true, acts: [{ grp: 'light', room: '', on: false }] },
      { id: 'weg', name: 'Abwesend', icon: 'logout', tablet: true, acts: [{ grp: 'light', room: '', on: false }, { grp: 'blind', room: '', cmd: 'down' }, { grp: 'thermo', room: '', target: 17 }] }] };
    fill(D.auto); H.save();
  }

  /* ---------- Aktionen auflösen und ausführen */
  const inGrp = (d, g) => g === 'light' ? d.type === 'light' || d.type === 'dimmer' : d.type === g;
  /* → Map dev.id → { d, ch } (spätere Aktionen überschreiben frühere); nur Räume aus rooms */
  function expand(acts, rooms) {
    const out = new Map(), st = H.knxState();
    for (const a of acts) {
      if (a.rh) continue;   /* RetroHub-Aktionen laufen in runActs */
      const list = a.dev ? devs().filter(d => d.id === a.dev) : devs().filter(d => inGrp(d, a.grp) && (!a.room || d.room === a.room));
      for (const d of list) {
        if (rooms && !rooms.includes(d.room)) continue;
        const ch = {};
        if (d.type === 'blind') { if (a.cmd) ch.cmd = a.cmd; else if (a.pos != null) ch.pos = a.pos; }
        else if (d.type === 'thermo') {
          if (a.target != null) ch.target = a.target;
          else if (a.min != null) { const cur = (st[d.id] || {}).target; if (!(Number.isFinite(cur) && cur >= a.min)) ch.target = a.min; }
        } else if (d.type === 'dimmer' && a.level != null) ch.level = a.level;
        else if (typeof a.on === 'boolean') ch.on = a.on;
        else if (a.level != null) ch.on = a.level > 0;
        if (Object.keys(ch).length) out.set(d.id, { d, ch });
      }
    }
    return out;
  }
  function describe(acts) {
    const parts = [];
    for (const a of acts.slice(0, 3)) {
      if (a.rh) { parts.push(a.rh === 'lock' ? 'RetroHub sperren bis ' + a.until : 'RetroHub-Sperre aufheben'); continue; }
      const where = a.dev ? (devs().find(d => d.id === a.dev) || {}).name || '?' : ({ light: 'Lichter', dimmer: 'Dimmer', switch: 'Steckdosen', blind: 'Rollläden', thermo: 'Heizung' })[a.grp] + (a.room ? ' ' + H.roomName(a.room).split(' /')[0] : '');
      const what = a.cmd ? ({ up: 'auf', down: 'ab', stop: 'Stopp' })[a.cmd] : a.pos != null ? a.pos + ' %' : a.target != null ? String(a.target).replace('.', ',') + ' °C' : a.min != null ? 'mind. ' + String(a.min).replace('.', ',') + ' °C' : a.level != null ? a.level + ' %' : a.on ? 'an' : 'aus';
      parts.push(where + ' ' + what);
    }
    return parts.join(', ') + (acts.length > 3 ? ' …' : '');
  }
  async function runActs(acts, rooms, meta) {
    const todo = [...expand(acts, rooms).values()], errs = [], done = [];
    for (const { d, ch } of todo) {
      try {
        if (ch.cmd) await H.blindCmd(d, ch.cmd); else await H.applyChange(d, ch);
        done.push(d);
      } catch (e) { errs.push(d.name + ': ' + e.message); if (!H.knxOk()) break; }
    }
    /* RetroHub-Familiensperre (2.22) */
    let rhDone = 0; const rhActs = acts.filter(x => x.rh);
    for (const x of rhActs) { try { await H.rhLock(x.app, x.rh === 'lock' ? x.until : null); rhDone++; } catch (e) { errs.push('RetroHub: ' + e.message); } }
    if (done.length || errs.length || rhDone) {
      const rs = [...new Set(done.map(d => d.room))];
      H.jAdd({ k: 'haus', ic: meta.ic || 'play', lv: errs.length ? 'warn' : 'on', title: meta.title, sub: (rs.length ? H.roomsText(rs) + ' · ' : '') + (done.length || !rhDone ? done.length + (done.length === 1 ? ' Gerät' : ' Geräte') : '') +
        (rhDone ? (done.length ? ' · ' : '') + 'RetroHub' : '') + (errs.length ? ' · ' + errs.length + ' Fehler' : ''),
        src: meta.src, who: meta.who, rooms: rs.length ? rs : [...new Set(todo.map(x => x.d.room))] });
    }
    H.notifyKnx();
    return { done: done.length + rhDone, total: todo.length + rhActs.length, errs };
  }
  function runScene(id, rooms, meta) {
    const s = (A().scenes || []).find(x => x.id === id);
    if (!s) throw new H.HttpErr(404, 'Szene nicht gefunden.');
    return runActs(s.acts, rooms, Object.assign({ title: 'Szene „' + s.name + '“', ic: 'play' }, meta));
  }

  /* ---------- Zeitplan */
  function sunFor(day) { const l = A().loc; return l ? sunTimes(day, l.lat, l.lon) : { rise: null, set: null }; }
  function at(day, t) { const [h, m] = t.split(':').map(Number); const d = new Date(day); d.setHours(h, m, 0, 0); return d; }
  /* Zeitpunkt einer Regel an einem Tag (Date) oder null, mit Grund */
  function fireTime(r, day) {
    const w = r.when;
    if (w.k === 'time') return { t: at(day, w.at) };
    if (w.k !== 'sunrise' && w.k !== 'sunset') return { t: null };
    if (!A().loc) return { t: null, why: 'Standort fehlt' };
    const s = sunFor(day)[w.k === 'sunrise' ? 'rise' : 'set'];
    if (!s) return { t: null, why: 'keine Sonnenzeit' };
    let t = new Date(s.getTime() + (w.off || 0) * 60000); t.setSeconds(0, 0);
    if (w.min && t < at(day, w.min)) t = at(day, w.min);
    if (w.max && t > at(day, w.max)) t = at(day, w.max);
    return { t };
  }
  function blocked(r, day) {
    const a = A(), key = ymd(day);
    if (!r.on) return 'aus';
    if (r.until && key > r.until) return 'abgelaufen';
    if (!r.days.includes(isoDay(day))) return 'nicht heute';
    if (r.cond.hol && holidays(day.getFullYear(), a.holidays).has(key)) return 'Feiertag';
    if (r.cond.vac !== false && inVac(day)) return 'Urlaub';
    return '';
  }
  const inVac = day => { const v = A().vac, k = ymd(day); return !!(v && v.from && v.to && v.from <= k && k <= v.to); };
  function presOk(r) {
    if (r.cond.who === 'any') return true;
    const p = H.presence(); if (!p) return true;   /* ohne Anwesenheit: Bedingung ignorieren */
    return r.cond.who === 'home' ? p.anyone !== false : p.anyone === false;
  }
  function actsOf(r) {
    const s = r.scene && (A().scenes || []).find(x => x.id === r.scene);
    return (s ? s.acts : []).concat(r.acts || []);
  }
  async function fire(r, why) {
    const a = A();
    a.last[r.id] = Date.now(); H.save();
    const res = await runActs(actsOf(r), null, { title: 'Automatik · ' + r.name, ic: 'timer', src: 'Automatik' + (why ? ' · ' + why : ''), who: 'auto' });
    if (res.errs.length) H.onFail(r, res.errs);
    return res;
  }
  /* ---------- Heizplan (seit 2.18.0): Komfort = Sollwert des Raums, sonst um eco °C absenken */
  const mins = d => d.getHours() * 60 + d.getMinutes();
  const inBlocks = (bl, m) => (bl || []).some(([f, t]) => m >= f && m < t);
  function weekOf(roomId) { const h = A().heat, x = h.rooms[roomId]; return x === 'off' ? null : Array.isArray(x) ? x : h.base; }
  function heatWant(d, now) {
    const a = A(), w = weekOf(d.room); if (!w) return null;
    if (a.ast.active || inVac(now)) return 'eco';
    return inBlocks(w[isoDay(now) - 1], mins(now)) ? 'comfort' : 'eco';
  }
  async function heatTick(now, force) {
    const a = A(), h = a.heat, st = H.knxState(), todo = [];
    for (const d of devs().filter(x => x.type === 'thermo')) {
      const cur = a.hst[d.id], target = (st[d.id] || {}).target;
      if (!Number.isFinite(target)) continue;
      const want = h.on && !force ? heatWant(d, now) : null;
      if (!want) {   /* Plan aus oder Raum nicht gesteuert: abgesenkte Räume zurück auf Komfort */
        if (cur && cur.mode === 'eco') todo.push({ d, ch: { target: cur.comfort }, mode: null });
        else if (cur) { delete a.hst[d.id]; H.save(); }
        continue;
      }
      if (cur && cur.mode === want) continue;
      if (want === 'eco') todo.push({ d, ch: { target: Math.max(5, Math.round((target - h.eco) * 2) / 2) }, mode: 'eco', comfort: target });
      else if (cur) todo.push({ d, ch: { target: cur.comfort }, mode: 'comfort', comfort: cur.comfort });
      else { a.hst[d.id] = { mode: 'comfort', comfort: target }; H.save(); }
    }
    if (!todo.length) return;
    const done = [], errs = [];
    for (const x of todo) {
      try { await H.applyChange(x.d, x.ch); done.push(x); if (x.mode) a.hst[x.d.id] = { mode: x.mode, comfort: x.comfort }; else delete a.hst[x.d.id]; }
      catch (e) { errs.push(x.d.name + ': ' + e.message); if (!H.knxOk()) break; }
    }
    H.save();
    if (done.length) {
      const eco = done.filter(x => x.mode === 'eco').length, rs = [...new Set(done.map(x => x.d.room))];
      H.jAdd({ k: 'haus', ic: 'thermo', lv: eco ? '' : 'on', title: 'Heizplan · ' + (eco === done.length ? 'Absenken um ' + String(h.eco).replace('.', ',') + ' °C' : eco ? 'Absenken und Komfort' : 'Komfort'),
        sub: H.roomsText(rs) + ' · ' + done.length + (done.length === 1 ? ' Raum' : ' Räume') + (a.ast.active ? ' · alle weg' : inVac(now) ? ' · Urlaub' : ''), src: 'Automatik', who: 'auto', rooms: rs });
      H.notifyKnx();
    }
    if (errs.length) H.onFail({ name: 'Heizplan' }, errs);
  }
  /* ---------- Abwesend (seit 2.18.0): alle weg → nach delay min Szene, vorher Push mit Abbrechen */
  async function awayTick(now) {
    const a = A(), s = a.ast, p = H.presence();
    if (!s.pending || now.getTime() < s.pending) return;
    s.pending = 0; H.save();
    if (!a.away.on || !p || p.anyone !== false) return;
    s.active = true; s.since = now.getTime(); H.save();
    const sc = a.scenes.find(x => x.id === a.away.scene);
    if (sc) { const res = await runActs(sc.acts, null, { title: 'Abwesend · Szene „' + sc.name + '“', ic: 'logout', src: 'Automatik · alle weg', who: 'auto' }); if (res.errs.length) H.onFail({ name: 'Abwesend' }, res.errs); }
    else H.jAdd({ k: 'haus', ic: 'logout', lv: '', title: 'Abwesend', sub: 'Alle weg · Heizung abgesenkt', src: 'Automatik', who: 'auto', rooms: [] });
    H.notifyKnx();
  }
  async function awayChange(anyone) {
    const a = A(), s = a.ast;
    if (anyone === false && a.away.on && !s.active && !s.pending) {
      s.pending = Date.now() + a.away.delay * 60000; s.cancel = 0; H.save(); H.notifyKnx();
      H.push({ title: 'HomeHub · Alle weg', body: 'In ' + a.away.delay + ' min schaltet das Haus auf „Abwesend“. Tippen zum Abbrechen.', tag: 'away', url: '/#/automatik' });
    } else if (anyone === true) {
      const was = s.active; s.pending = 0; s.active = false; H.save();
      if (was) {
        const sc = a.scenes.find(x => x.id === a.away.back);
        const after = !sc || !a.away.backDark ? true : (() => { const t = sunFor(new Date()).set; return !t || Date.now() >= t.getTime(); })();
        if (sc && after) await runActs(sc.acts, null, { title: 'Willkommen · Szene „' + sc.name + '“', ic: 'home', src: 'Automatik · jemand kommt', who: 'auto' });
        else H.jAdd({ k: 'haus', ic: 'home', lv: 'on', title: 'Jemand ist zurück', sub: 'Abwesend beendet · Heizung zurück auf Plan', src: 'Automatik', who: 'auto', rooms: [] });
      }
      H.notifyKnx();
    }
  }
  /* ---------- Urlaub (seit 2.18.0): abends Licht zu wechselnden Zeiten */
  function simTimes(day) {
    const k = ymd(day); let hsh = 0; for (const c of k) hsh = (hsh * 31 + c.charCodeAt(0)) >>> 0;
    const set = sunFor(day).set, on = new Date((set ? set.getTime() : at(day, '17:00').getTime()) + (hsh % 41) * 60000);
    const off = at(day, '22:10'); off.setMinutes(off.getMinutes() + (Math.floor(hsh / 41) % 71));
    return { on, off };
  }
  async function simTick(now) {
    const a = A(), v = a.vac;
    if (!v.sim || !inVac(now) || !v.rooms.length) return;
    const k = ymd(now); if (a.sim.day !== k) a.sim = { day: k, on: false, off: false };
    const t = simTimes(now), acts = v.rooms.map(room => ({ grp: 'light', room }));
    if (!a.sim.on && now >= t.on && now < t.off) { a.sim.on = true; H.save(); await runActs(acts.map(x => Object.assign(x, { on: true })), null, { title: 'Urlaub · Licht an', ic: 'bulb', src: 'Automatik · Urlaub', who: 'auto' }); }
    else if (a.sim.on && !a.sim.off && now >= t.off) { a.sim.off = true; H.save(); await runActs(acts.map(x => Object.assign(x, { on: false })), null, { title: 'Urlaub · Licht aus', ic: 'bulb', src: 'Automatik · Urlaub', who: 'auto' }); }
  }

  let busy = false;
  async function tick(nowMs) {
    const a = A(); if (!a || busy) return;
    const now = new Date(nowMs || Date.now()), today = ymd(now);
    if (a.skip && a.skip < today) { a.skip = ''; H.save(); }
    for (const id of Object.keys(a.hold)) if (a.hold[id] < today) { delete a.hold[id]; H.save(); }
    if (a.paused || a.skip === today || !H.knxOk()) return;
    busy = true;
    try {
      await awayTick(now);
      await heatTick(now);
      await simTick(now);
      for (const r of a.rules) {
        if (r.when.k === 'away' || r.when.k === 'home' || r.when.k === 'rh' || blocked(r, now)) continue;
        const { t } = fireTime(r, now); if (!t) continue;
        const ts = t.getTime();
        if (ts > now.getTime() || now.getTime() - ts > CATCH_MS || (a.last[r.id] || 0) >= ts || a.hold[r.id] === today) continue;
        if (!presOk(r)) { a.hold[r.id] = today; H.save(); continue; }
        await fire(r, '');
      }
    } finally { busy = false; }
  }
  /* Anwesenheit hat gewechselt (alle weg / jemand kommt) */
  async function presence(anyone) {
    const a = A(); if (!a || a.paused || a.skip === ymd(new Date())) return;
    await awayChange(anyone);
    for (const r of a.rules) {
      if ((r.when.k === 'away' && anyone === false) || (r.when.k === 'home' && anyone === true)) { if (!blocked(r, new Date())) await fire(r, anyone ? 'jemand kommt' : 'alle weg'); }
    }
  }
  /* RetroHub hat ein Ereignis gemeldet (2.22): Regeln mit passendem Auslöser, höchstens einmal je 10 min je Regel und Kind */
  const rhLast = new Map();
  async function rhEvent(app, ev, kid) {
    const a = A(), now = new Date(); if (!a || a.paused || a.skip === ymd(now)) return 0;
    let n = 0;
    for (const r of a.rules) {
      const w = r.when; if (w.k !== 'rh' || w.ev !== ev || (w.app && w.app !== app) || (w.child && w.child !== kid.name)) continue;
      if (blocked(r, now) || !presOk(r)) continue;
      const key = r.id + '|' + (kid.name || kid.display); if (Date.now() - (rhLast.get(key) || 0) < 10 * 60000) continue;
      rhLast.set(key, Date.now());
      await fire(r, (kid.display || kid.name || 'Kind') + ' – ' + RH_EV[ev]); n++;
    }
    return n;
  }
  /* Ablauf eines Tages für die Oberfläche */
  function todayList(nowMs) {
    const a = A(), now = new Date(nowMs || Date.now()), out = [];
    let next = null;
    for (const r of a.rules) {
      if (r.when.k === 'away' || r.when.k === 'home' || r.when.k === 'rh') continue;
      const b = blocked(r, now); if (b && b !== 'aus') continue;
      const { t, why } = fireTime(r, now);
      const ts = t ? t.getTime() : 0, done = ts && (a.last[r.id] || 0) >= ts, held = !done && a.hold[r.id] === ymd(now);
      const it = { id: r.id, name: r.name, at: t ? fmtT(t) : '', ts, off: !r.on, why: why || (held ? (ts > now.getTime() ? 'heute nicht' : 'ab morgen') : ''), done: !!done, text: r.scene ? 'Szene „' + ((a.scenes.find(s => s.id === r.scene) || {}).name || '?') + '“' + (r.acts.length ? ', ' + describe(r.acts) : '') : describe(r.acts),
        k: r.when.k, cond: r.cond.who };
      out.push(it);
      if (!it.off && !done && !held && ts > now.getTime() && (!next || ts < next.ts)) next = it;
    }
    if (a.heat.on && !a.ast.active && !inVac(now)) {
      const bl = a.heat.base[isoDay(now) - 1] || [], own = Object.values(a.heat.rooms).filter(x => x).length;
      const extra = own ? ' (' + own + (own === 1 ? ' Raum mit eigenem Plan' : ' Räume mit eigenem Plan') + ')' : '';
      for (const [f, t] of bl) for (const [m, comfort] of [[f, true], [t, false]]) {
        if (m >= 1440) continue;
        const d = new Date(now); d.setHours(Math.floor(m / 60), m % 60, 0, 0);
        const it = { id: 'heat', name: 'Heizplan', at: fmtT(d), ts: d.getTime(), off: false, why: '', done: d.getTime() <= now.getTime(), k: 'heat', cond: 'any',
          text: (comfort ? 'Komfort' : 'Absenken um ' + String(a.heat.eco).replace('.', ',') + ' °C') + extra };
        out.push(it);
        if (!it.done && (!next || it.ts < next.ts)) next = it;
      }
    }
    out.sort((x, y) => (x.ts || 9e15) - (y.ts || 9e15));
    if (next) next.next = true;
    return out;
  }
  function ruleOut(r) {
    const last = A().last[r.id] || 0, b = blocked(r, new Date());
    return Object.assign({}, r, { last, state: b, text: (r.scene ? 'Szene „' + ((A().scenes.find(s => s.id === r.scene) || {}).name || '?') + '“' + (r.acts.length ? ', ' : '') : '') + describe(r.acts) });
  }
  const sceneOut = s => Object.assign({}, s, { sub: describe(s.acts) });

  /* Für den Tablet-/Haus-Zustand (/api/knx/state): Szenen und die nächsten Schaltungen */
  function stateOut(u) {
    const a = A(); if (!a) return {};
    const list = todayList().filter(x => !x.off && !x.done && x.ts > Date.now() && !x.why).slice(0, 2).map(x => ({ at: x.at, name: x.name }));
    return { scenes: a.scenes.map(s => ({ id: s.id, name: s.name, icon: s.icon, tablet: s.tablet, sub: describe(s.acts) })),
      auto: { paused: !!a.paused, skip: a.skip === ymd(new Date()), next: a.paused ? [] : list, away: { pending: a.ast.pending, active: a.ast.active }, vac: inVac(new Date()) } };
  }

  /* ---------------------------------------------------------------- API */
  const R = H.route;
  const canSee = u => !!H.knxLevel(u);
  const canRun = u => H.knxLevel(u) === 'control';
  R('GET', '/api/auto', 'user', async (ctx) => {
    if (!canSee(ctx.user)) throw new H.HttpErr(403, 'Kein Zugriff auf das Haus.');
    const a = A(), adm = H.isAdmin(ctx.user), now = new Date(), s = sunFor(now), hol = holidays(now.getFullYear(), a.holidays).get(ymd(now)) || '';
    return { admin: adm, paused: !!a.paused, skip: a.skip === ymd(now), holidays: a.holidays, holiday: hol,
      loc: adm ? a.loc : (a.loc ? { set: true } : null), sun: { rise: fmtT(s.rise), set: fmtT(s.set) },
      presence: !!H.presence(), scenes: a.scenes.map(sceneOut), rules: a.rules.map(ruleOut), today: todayList(),
      heat: Object.assign({}, a.heat, { eco_rooms: Object.entries(a.hst).filter(([, x]) => x.mode === 'eco').length }), away: a.away, ast: a.ast, vac: Object.assign({}, a.vac, { now: inVac(now) }),
      thermos: devs().filter(d => d.type === 'thermo').map(d => ({ id: d.id, room: d.room })), rooms: H.D.knx.rooms.map(r => ({ id: r.id, name: r.name })),
      rh: adm ? H.rhApps() : [] };
  });
  const weekClean = w => Array.isArray(w) && w.length === 7 ? w.map(day => (Array.isArray(day) ? day : []).slice(0, 4).map(b => [clamp(Math.round(+b[0] / 15) * 15 || 0, 0, 1440), clamp(Math.round(+b[1] / 15) * 15 || 0, 0, 1440)])
    .filter(([f, t]) => t > f).sort((x, y) => x[0] - y[0])) : null;
  R('PUT', '/api/admin/auto/heat', 'admin', async (ctx) => {
    const a = A(), h = a.heat, b = ctx.body || {}, wasOn = h.on;
    if (typeof b.on === 'boolean') h.on = b.on;
    if (b.eco != null) h.eco = clamp(Math.round(+b.eco * 2) / 2 || 2, 0.5, 6);
    if (b.base) { const w = weekClean(b.base); if (!w) throw H.bad('Der Wochenplan braucht 7 Tage.'); h.base = w; }
    if (b.rooms && typeof b.rooms === 'object') {
      const r = {};
      for (const [id, x] of Object.entries(b.rooms)) { if (!H.D.knx.rooms.some(q => q.id === id)) continue; if (x === 'off') r[id] = 'off'; else { const w = weekClean(x); if (w) r[id] = w; } }
      h.rooms = r;
    }
    H.save();
    if (wasOn !== h.on) H.jSys(h.on ? 'Heizplan eingeschaltet' : 'Heizplan ausgeschaltet', '', 'thermo', '', ctx.user.id, ctx.user.name || ctx.user.username);
    if (H.knxOk() && !a.paused) await heatTick(new Date());
    return { ok: true, heat: h };
  });
  R('PUT', '/api/admin/auto/away', 'admin', async (ctx) => {
    const a = A(), b = ctx.body || {}, w = a.away, sc = id => id && a.scenes.some(s => s.id === String(id)) ? String(id) : '';
    if (typeof b.on === 'boolean') { w.on = b.on; if (!b.on) a.ast.pending = 0; }
    if (b.delay != null) w.delay = clamp(Math.round(+b.delay) || 15, 0, 120);
    if ('scene' in b) w.scene = sc(b.scene);
    if ('back' in b) w.back = sc(b.back);
    if ('backDark' in b) w.backDark = !!b.backDark;
    if (b.vac) {
      const v = b.vac, d = x => /^\d{4}-\d{2}-\d{2}$/.test(x || '') ? x : '';
      a.vac.from = d(v.from); a.vac.to = d(v.to);
      if (a.vac.from && a.vac.to && a.vac.to < a.vac.from) throw H.bad('Das Ende des Urlaubs liegt vor dem Anfang.');
      if ('sim' in v) a.vac.sim = !!v.sim;
      if (Array.isArray(v.rooms)) a.vac.rooms = v.rooms.map(String).filter(id => H.D.knx.rooms.some(r => r.id === id)).slice(0, 8);
    }
    H.save(); H.notifyKnx();
    return { ok: true, away: w, vac: a.vac };
  });
  /* „Abbrechen“ aus dem Push: jeder mit Zugriff aufs Haus */
  R('POST', '/api/auto/away/cancel', 'user', async (ctx) => {
    if (!canSee(ctx.user)) throw new H.HttpErr(403, 'Kein Zugriff auf das Haus.');
    const s = A().ast, was = s.pending;
    s.pending = 0; s.cancel = Date.now(); H.save(); H.notifyKnx();
    if (was) H.jSys('Abwesend abgebrochen', '', 'logout', '', ctx.user.id, H.actor(ctx));
    return { ok: true, was: !!was };
  });
  R('PUT', '/api/admin/auto', 'admin', async (ctx) => {
    const a = A(), b = ctx.body || {};
    if (typeof b.paused === 'boolean') { a.paused = b.paused; H.jSys(b.paused ? 'Automatik pausiert' : 'Automatik läuft wieder', '', 'timer', b.paused ? 'warn' : '', ctx.user.id, ctx.user.name || ctx.user.username); }
    if ('loc' in b) {
      if (b.loc === null) a.loc = null;
      else {
        const lat = +String((b.loc || {}).lat).replace(',', '.'), lon = +String((b.loc || {}).lon).replace(',', '.');
        if (!(Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 66 && Math.abs(lon) <= 180)) throw H.bad('Breite (−66 bis 66) und Länge (−180 bis 180) als Zahl, z. B. 52,52 und 13,40.');
        a.loc = { lat: Math.round(lat * 100) / 100, lon: Math.round(lon * 100) / 100 };   /* zwei Stellen reichen (±1 km) */
      }
    }
    if ('holidays' in b) a.holidays = b.holidays === 'NI' ? 'NI' : '';
    H.save(); H.notifyKnx();
    return { ok: true };
  });
  R('PUT', '/api/admin/auto/scenes/:id', 'admin', async (ctx) => {
    const a = A(), id = ctx.params.id === 'neu' ? newId('s') : ctx.params.id, i = a.scenes.findIndex(s => s.id === id);
    if (i < 0 && ctx.params.id !== 'neu') throw new H.HttpErr(404, 'Szene nicht gefunden.');
    if (i < 0 && a.scenes.length >= MAX_SCENES) throw H.bad('Höchstens ' + MAX_SCENES + ' Szenen.');
    const s = sceneClean(ctx.body || {}, id);
    if (s.tablet && a.scenes.filter(x => x.tablet && x.id !== id).length >= 4) throw H.bad('Am Tablet sind höchstens 4 Szenen möglich. Nimm erst eine andere heraus.');
    if (i < 0) a.scenes.push(s); else a.scenes[i] = s;
    H.save(); H.notifyKnx();
    return { ok: true, scene: sceneOut(s) };
  });
  R('PUT', '/api/admin/auto/order', 'admin', async (ctx) => {
    const a = A(), ids = Array.isArray(ctx.body.scenes) ? ctx.body.scenes.map(String) : [];
    a.scenes.sort((x, y) => (ids.indexOf(x.id) + 1 || 999) - (ids.indexOf(y.id) + 1 || 999));
    H.save(); H.notifyKnx(); return { ok: true };
  });
  R('DELETE', '/api/admin/auto/scenes/:id', 'admin', async (ctx) => {
    const a = A(), used = a.rules.filter(r => r.scene === ctx.params.id);
    if (used.length) throw H.bad('Die Szene wird in Regeln benutzt: ' + used.map(r => r.name).join(', ') + '.');
    a.scenes = a.scenes.filter(s => s.id !== ctx.params.id); H.save(); H.notifyKnx();
    return { ok: true };
  });
  R('PUT', '/api/admin/auto/rules/:id', 'admin', async (ctx) => {
    const a = A(), id = ctx.params.id === 'neu' ? newId('r') : ctx.params.id, i = a.rules.findIndex(r => r.id === id);
    if (i < 0 && ctx.params.id !== 'neu') throw new H.HttpErr(404, 'Regel nicht gefunden.');
    if (i < 0 && a.rules.length >= MAX_RULES) throw H.bad('Höchstens ' + MAX_RULES + ' Regeln.');
    const r = ruleClean(ctx.body || {}, id);
    /* Heute schon vorbei? Dann nicht sofort nachholen, sondern erst ab morgen */
    const { t } = fireTime(r, new Date());
    if (t && t.getTime() <= Date.now() && (i < 0 || JSON.stringify(a.rules[i].when) !== JSON.stringify(r.when))) a.hold[id] = ymd(new Date());
    if (i < 0) a.rules.push(r); else a.rules[i] = r;
    H.save(); H.notifyKnx();
    return { ok: true, rule: ruleOut(r) };
  });
  R('DELETE', '/api/admin/auto/rules/:id', 'admin', async (ctx) => {
    const a = A(); a.rules = a.rules.filter(r => r.id !== ctx.params.id); delete a.last[ctx.params.id]; delete a.hold[ctx.params.id]; H.save(); H.notifyKnx();
    return { ok: true };
  });
  R('POST', '/api/admin/auto/rules/:id/run', 'admin', async (ctx) => {
    const r = A().rules.find(x => x.id === ctx.params.id); if (!r) throw new H.HttpErr(404, 'Regel nicht gefunden.');
    const res = await runActs(actsOf(r), null, { title: 'Automatik · ' + r.name + ' (Test)', ic: 'timer', src: 'Test von ' + (ctx.user.name || ctx.user.username), who: ctx.user.id });
    if (res.errs.length && !res.done) throw new H.HttpErr(502, res.errs[0]);
    return { ok: true, done: res.done, errs: res.errs };
  });
  R('POST', '/api/auto/scenes/:id/run', 'user', async (ctx) => {
    if (!canRun(ctx.user)) throw new H.HttpErr(403, 'Du darfst KNX nicht schalten.');
    const res = await runScene(ctx.params.id, H.userRooms(ctx.user), { src: H.actor(ctx), who: ctx.user.id });
    if (!res.total) throw H.bad('Für diese Szene gibt es in deinen Räumen keine passenden Geräte.');
    if (res.errs.length && !res.done) throw new H.HttpErr(502, res.errs[0]);
    return { ok: true, done: res.done, total: res.total, errs: res.errs };
  });
  /* „Heute aussetzen“ am Tablet: jeder mit Schaltrecht */
  R('POST', '/api/auto/skip', 'user', async (ctx) => {
    if (!canRun(ctx.user)) throw new H.HttpErr(403, 'Du darfst KNX nicht schalten.');
    const a = A(), on = ctx.body.on !== false;
    a.skip = on ? ymd(new Date()) : '';
    H.jSys(on ? 'Automatik für heute ausgesetzt' : 'Automatik heute wieder an', '', 'timer', on ? 'warn' : '', ctx.user.id, H.actor(ctx));
    H.save(); H.notifyKnx();
    return { ok: true, skip: on };
  });

  return { init, tick, presence, rhEvent, stateOut, runScene, expand, describe, todayList, fireTime, sceneClean, ruleClean, heatTick, simTimes };
};
module.exports.sunTimes = sunTimes;
module.exports.holidays = holidays;
module.exports.easter = easter;
