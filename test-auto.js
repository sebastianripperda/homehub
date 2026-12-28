'use strict';
/* Tests der Automatik (auto.js, seit 2.17.0): Sonnenzeiten, Feiertage, Szenen auflösen, Zeitplan mit Nachholen */
const A = require('./auto');
let fails = 0;
const ok = (name, cond, info) => { console.log((cond ? 'OK   ' : 'FAIL ') + name + (cond || info === undefined ? '' : ' → ' + info)); if (!cond) fails++; };
const hm = d => d.getHours() * 60 + d.getMinutes();

/* Sonnenzeiten Berlin (52,52 / 13,40), Sollwerte aus Tabellen ±3 min */
let s = A.sunTimes(new Date(2026, 11, 26), 52.52, 13.40);
ok('Sonne 26.12. Berlin: Aufgang 8:16, Untergang 15:57', Math.abs(hm(s.rise) - 496) <= 3 && Math.abs(hm(s.set) - 957) <= 3 && s.rise.getDate() === 26, s.rise + ' ' + s.set);
s = A.sunTimes(new Date(2026, 5, 21), 52.52, 13.40);
ok('Sonne 21.6. Berlin (Sommerzeit): 4:43 und 21:33', Math.abs(hm(s.rise) - 283) <= 3 && Math.abs(hm(s.set) - 1293) <= 3, s.rise + ' ' + s.set);
ok('Polarnacht: keine Sonnenzeit', A.sunTimes(new Date(2026, 11, 21), 78, 15).rise === null);
const h27 = A.holidays(2027, 'NI');
ok('Feiertage NI 2027: Karfreitag 26.3., Pfingstmontag 17.5., Reformationstag', h27.get('2027-03-26') === 'Karfreitag' && h27.get('2027-05-17') === 'Pfingstmontag' && h27.has('2027-10-31') && h27.size === 10);
ok('Ohne Bundesland keine Feiertage', A.holidays(2027, '').size === 0);

/* Nachgebautes Umfeld */
class HttpErr extends Error { constructor(c, m) { super(m); this.code = c; } }
const routes = {}, journal = [], calls = [], pushes = [];
const D = { knx: { rooms: [{ id: 'wohn', name: 'Wohnen / Essen / Küche' }, { id: 'bad', name: 'Bad' }], sceneRooms: { film: ['wohn'] }, devices: [
  { id: 'l1', room: 'wohn', type: 'light', name: 'Esstisch' }, { id: 'd1', room: 'wohn', type: 'dimmer', name: 'Spots' }, { id: 'b1', room: 'wohn', type: 'blind', name: 'Rollo Wohnen' },
  { id: 't1', room: 'wohn', type: 'thermo', name: 'Heizung' }, { id: 'l2', room: 'bad', type: 'light', name: 'Spiegel' }, { id: 't2', room: 'bad', type: 'thermo', name: 'Heizung Bad' }] } };
const state = { t1: { target: 22 }, t2: { target: 19 } };
let pres = null, knxUp = true;
const H = {
  D, save: () => {}, route: (m, p, a, fn) => { routes[m + ' ' + p] = fn; }, HttpErr, bad: m => new HttpErr(400, m),
  str: (v, n) => String(v == null ? '' : v).trim().slice(0, n), clamp: (v, a, b) => Math.max(a, Math.min(b, v)),
  isAdmin: u => u.role === 'Admin', knxLevel: u => u.level || null, userRooms: u => u.rooms, actor: ctx => ctx.user.name,
  applyChange: async (d, ch) => { if (!knxUp) throw new Error('KNX weg'); calls.push([d.id, ch]); if (ch.target != null) state[d.id] = Object.assign(state[d.id] || {}, { target: ch.target }); }, blindCmd: async (d, c) => { if (!knxUp) throw new Error('KNX weg'); calls.push([d.id, { cmd: c }]); },
  jAdd: e => journal.push(e), jSys: () => {}, roomName: id => (D.knx.rooms.find(r => r.id === id) || {}).name || id, roomsText: ids => ids.join(', '),
  knxState: () => state, knxOk: () => knxUp, notifyKnx: () => {}, presence: () => pres, onFail: (r, e) => journal.push({ fail: r.name, e }), push: m => pushes.push(m)
};
const auto = A(H);
auto.init();
ok('Erste Einrichtung: vier Szenen übernommen, Film nur im Wohnzimmer', D.auto.scenes.map(x => x.id).join() === 'morgen,film,aus,weg' && D.auto.scenes[1].acts.every(a => a.room === 'wohn'));

(async () => {
  const admin = { id: 'u1', name: 'Admin', role: 'Admin', level: 'control', rooms: ['wohn', 'bad'] }, kid = { id: 'u2', name: 'Kind', role: 'Mitglied', level: 'control', rooms: ['bad'] };
  const call = (k, user, body, params) => routes[k]({ user, body: body || {}, params: params || {} });
  /* Szene auflösen: Film = Licht aus, Dimmer 15 %, Rollladen ab – nur Wohnzimmer */
  let ex = auto.expand(D.auto.scenes[1].acts);
  ok('Film: Esstisch aus, Spots 15 %, Rollo ab, nichts im Bad', ex.get('l1').ch.on === false && ex.get('d1').ch.level === 15 && ex.get('b1').ch.cmd === 'down' && !ex.has('l2') && ex.size === 3, JSON.stringify([...ex.keys()]));
  ex = auto.expand(D.auto.scenes[0].acts);
  ok('Guten Morgen: Heizung mind. 21 °C nur wo kälter', !ex.has('t1') && ex.get('t2').ch.target === 21);
  /* Auslösen mit Rechten: Kind nur Bad */
  calls.length = 0;
  let r = await call('POST /api/auto/scenes/:id/run', kid, {}, { id: 'aus' });
  ok('Szene „Alles aus“ als Kind: nur Licht im eigenen Raum', r.done === 1 && calls.length === 1 && calls[0][0] === 'l2' && journal.at(-1).title === 'Szene „Alles aus“' && journal.at(-1).who === 'u2');
  let err = ''; try { await call('POST /api/auto/scenes/:id/run', kid, {}, { id: 'film' }); } catch (e) { err = e.message; }
  ok('Szene ohne passende Geräte in eigenen Räumen → Meldung', /keine passenden Geräte/.test(err), err);
  err = ''; try { await call('POST /api/auto/scenes/:id/run', { level: 'view', rooms: ['bad'] }, {}, { id: 'aus' }); } catch (e) { err = e.code; }
  ok('Nur ansehen: Szene verboten', err === 403);
  /* Szene anlegen, prüfen */
  r = await call('PUT /api/admin/auto/scenes/:id', admin, { name: '  Essen ', icon: 'quatsch', tablet: false, acts: [{ dev: 'd1', level: 170 }, { dev: 'gibtsnicht', on: true }, { grp: 'light', room: 'xx', on: true }, { grp: 'falsch' }] }, { id: 'neu' });
  ok('Szene anlegen: Name gekürzt, Symbol ersetzt, Werte begrenzt, Unbekanntes verworfen', r.scene.name === 'Essen' && r.scene.icon === 'play' && r.scene.acts.length === 2 && r.scene.acts[0].level === 100 && r.scene.acts[1].room === '', JSON.stringify(r.scene));
  err = ''; try { await call('PUT /api/admin/auto/scenes/:id', admin, { name: 'Fünfte', tablet: true, acts: [{ dev: 'l1', on: true }] }, { id: 'neu' }); } catch (e) { err = e.message; }
  ok('Höchstens 4 Szenen am Tablet', /höchstens 4/.test(err), err);
  /* Regel: Zeit, Wochentage, Nachholen */
  D.auto.loc = { lat: 52.52, lon: 13.40 };
  const sat = new Date(2026, 11, 26, 7, 0);   /* Samstag */
  r = await call('PUT /api/admin/auto/rules/:id', admin, { name: 'Morgens', when: { k: 'time', at: '07:30' }, days: [6, 7], scene: 'morgen' }, { id: 'neu' });
  const rid = r.rule.id;
  ok('Regel angelegt mit Szene', r.rule.scene === 'morgen' && r.rule.days.join() === '6,7' && r.rule.when.at === '07:30');
  D.auto.last[rid] = 0; D.auto.hold = {}; calls.length = 0;
  await auto.tick(sat.getTime());
  ok('Vor der Zeit: nichts', calls.length === 0);
  await auto.tick(new Date(2026, 11, 26, 7, 31).getTime());
  ok('Zur Zeit: ausgeführt, Protokoll „Automatik · Morgens“', calls.length > 0 && journal.at(-1).title === 'Automatik · Morgens' && journal.at(-1).who === 'auto');
  calls.length = 0; await auto.tick(new Date(2026, 11, 26, 7, 40).getTime());
  ok('Nur einmal am Tag', calls.length === 0);
  D.auto.last[rid] = 0; calls.length = 0; await auto.tick(new Date(2026, 11, 26, 8, 15).getTime());
  ok('Mehr als 30 min verpasst: nicht nachholen', calls.length === 0);
  D.auto.last[rid] = 0; await auto.tick(new Date(2026, 11, 28, 7, 31).getTime());
  ok('Montag nicht in den Wochentagen: nichts', calls.length === 0);
  /* Sonnenuntergang mit Versatz und Grenze, Anwesenheit, Feiertag */
  r = await call('PUT /api/admin/auto/rules/:id', admin, { name: 'Abends', when: { k: 'sunset', off: 20, max: '16:10' }, cond: { who: 'home', hol: true }, acts: [{ grp: 'blind', cmd: 'down' }] }, { id: 'neu' });
  const r2 = r.rule.id, ft = auto.fireTime(D.auto.rules.find(x => x.id === r2), new Date(2026, 11, 22, 12)).t;
  ok('Sonnenuntergang + 20 min, spätestens 16:10', ft.getHours() === 16 && ft.getMinutes() === 10, String(ft));
  D.auto.last[r2] = 0; calls.length = 0; pres = { anyone: false };
  await auto.tick(new Date(2026, 11, 22, 16, 11).getTime());
  ok('Nur wenn jemand zu Hause: alle weg → nichts, für heute zurückgestellt, kein „zuletzt“', calls.length === 0 && D.auto.hold[r2] === '2026-12-22' && !D.auto.last[r2]);
  delete D.auto.hold[r2]; pres = { anyone: true };
  await auto.tick(new Date(2026, 11, 25, 16, 11).getTime());
  ok('Nicht an Feiertagen: 25.12. nichts', calls.length === 0);
  await auto.tick(new Date(2026, 11, 22, 16, 11).getTime());
  ok('Jemand zu Hause, kein Feiertag: Rollladen ab', calls.some(c => c[0] === 'b1' && c[1].cmd === 'down'));
  /* Pausiert und „heute aussetzen“ */
  D.auto.last[rid] = 0; calls.length = 0; D.auto.paused = true;
  await auto.tick(new Date(2026, 11, 26, 7, 31).getTime());
  ok('Pausiert: nichts', calls.length === 0);
  D.auto.paused = false; D.auto.skip = '2026-12-26';
  await auto.tick(new Date(2026, 11, 26, 7, 31).getTime());
  ok('Heute ausgesetzt: nichts', calls.length === 0);
  await auto.tick(new Date(2026, 11, 27, 7, 31).getTime());
  ok('Am nächsten Tag wieder an', D.auto.skip === '' && calls.length > 0);
  /* Anwesenheit als Auslöser */
  r = await call('PUT /api/admin/auto/rules/:id', admin, { name: 'Alle weg', when: { k: 'away' }, scene: 'weg' }, { id: 'neu' });
  calls.length = 0; await auto.presence(false);
  ok('Auslöser „alle weg“: Szene Abwesend', calls.some(c => c[0] === 't1' && c[1].target === 17));
  calls.length = 0; await auto.presence(true);
  ok('Jemand kommt: Regel „alle weg“ nicht', calls.length === 0);
  /* Fehler beim Schalten → onFail */
  knxUp = false; err = '';
  try { await call('POST /api/admin/auto/rules/:id/run', admin, {}, { id: r2 }); } catch (e) { err = e.code; }
  ok('Test einer Regel bei KNX-Ausfall: 502 und Warnung im Protokoll', err === 502 && journal.at(-1).lv === 'warn', err + ' ' + JSON.stringify(journal.at(-1)));
  knxUp = true;
  /* Szene in Regel benutzt: nicht löschbar */
  err = ''; try { await call('DELETE /api/admin/auto/scenes/:id', admin, {}, { id: 'morgen' }); } catch (e) { err = e.message; }
  ok('Szene in Regel benutzt: Löschen abgelehnt', /Morgens/.test(err), err);
  /* Tagesablauf */
  const list = auto.todayList(new Date(2026, 12 - 1, 26, 12).getTime());
  ok('Tagesablauf sortiert, ohne Anwesenheits-Regeln', list.length >= 1 && list.every(x => x.k !== 'away') && list.every((x, i) => !i || (list[i - 1].ts || 0) <= (x.ts || 9e15)));
  const so = auto.stateOut({});
  ok('Zustand fürs Tablet: Szenen mit Beschreibung', so.scenes.length === 5 && so.scenes[1].sub.indexOf('Lichter') === 0, JSON.stringify(so.scenes[1]));
  /* ---- Heizplan (2.18.0) */
  D.auto.rules = []; D.auto.skip = ''; pres = null; state.t1 = { target: 22 }; state.t2 = { target: 19 };
  r = await call('PUT /api/admin/auto/heat', admin, { on: true, eco: 2 });
  ok('Heizplan gespeichert, Standardplan Mo–Fr 6:30–8 und 15–22', r.heat.on && r.heat.base[0].length === 2 && r.heat.base[0][1][1] === 1320);
  calls.length = 0; await auto.tick(new Date(2026, 11, 28, 10, 0).getTime());   /* Montag 10 Uhr: Absenken */
  ok('Montag 10 Uhr: beide Räume 2 °C weniger, Komfort gemerkt', state.t1.target === 20 && state.t2.target === 17 && D.auto.hst.t1.comfort === 22 && D.auto.hst.t2.mode === 'eco', JSON.stringify(state));
  ok('Protokoll „Heizplan · Absenken um 2 °C“', /Heizplan · Absenken um 2 °C/.test(journal.at(-1).title), journal.at(-1).title);
  calls.length = 0; await auto.tick(new Date(2026, 11, 28, 10, 1).getTime());
  ok('Kein zweites Absenken', calls.length === 0);
  await auto.tick(new Date(2026, 11, 28, 15, 0).getTime());
  ok('15 Uhr: zurück auf Komfort (gemerkter Wert)', state.t1.target === 22 && state.t2.target === 19 && D.auto.hst.t1.mode === 'comfort');
  state.t1.target = 23;   /* jemand stellt am Tablet höher */
  await call('PUT /api/admin/auto/heat', admin, { rooms: { bad: 'off' } });
  await auto.tick(new Date(2026, 11, 28, 22, 0).getTime());
  ok('22 Uhr: Wohnzimmer von 23 auf 21 (Änderung am Tablet zählt), Bad nicht gesteuert', state.t1.target === 21 && D.auto.hst.t1.comfort === 23 && state.t2.target === 19 && !D.auto.hst.t2, JSON.stringify(state));
  const tl = auto.todayList(new Date(2026, 11, 28, 12, 0).getTime());
  ok('Tagesablauf zeigt Heizplan-Wechsel (Komfort/Absenken)', tl.filter(x => x.k === 'heat').length === 4 && tl.some(x => x.k === 'heat' && x.next && x.at === '15:00'), JSON.stringify(tl.map(x => x.at + ' ' + x.k)));
  await call('PUT /api/admin/auto/heat', admin, { on: false });
  ok('Plan aus: abgesenkter Raum zurück auf Komfort', state.t1.target === 23 && !D.auto.hst.t1);
  /* ---- Abwesend */
  await call('PUT /api/admin/auto/heat', admin, { on: true, rooms: {} });
  await auto.tick(new Date(2026, 11, 28, 16, 0).getTime());   /* Komfortzeit */
  await call('PUT /api/admin/auto/away', admin, { on: true, delay: 15, scene: 'weg' });
  pres = { anyone: false }; pushes.length = 0;
  await auto.presence(false);
  ok('Alle weg: Push mit Abbrechen, noch nichts geschaltet', pushes.length === 1 && /15 min/.test(pushes[0].body) && D.auto.ast.pending > Date.now() && !D.auto.ast.active);
  r = await call('POST /api/auto/away/cancel', kid);
  ok('Abbrechen (jeder mit Zugriff)', r.was === true && D.auto.ast.pending === 0);
  await auto.presence(true); await auto.presence(false);
  calls.length = 0; await auto.tick(Date.now() + 16 * 60000);
  ok('Nach 15 min: Szene Abwesend, Modus aktiv', D.auto.ast.active === true && calls.some(c => c[0] === 'l1' && c[1].on === false), JSON.stringify(calls));
  state.t1.target = 22; state.t2.target = 19; D.auto.hst = {};
  await auto.tick(new Date(2026, 11, 28, 16, 5).getTime());
  ok('Abwesend: Heizung auch in der Komfortzeit abgesenkt', state.t1.target === 20 && state.t2.target === 17, JSON.stringify(state));
  pres = { anyone: true }; await auto.presence(true);
  await auto.tick(new Date(2026, 11, 28, 16, 6).getTime());
  ok('Jemand kommt: Abwesend aus, Heizung zurück', !D.auto.ast.active && state.t1.target === 22 && state.t2.target === 19 && journal.some(e => e.title === 'Jemand ist zurück'));
  /* ---- Urlaub */
  await call('PUT /api/admin/auto/away', admin, { vac: { from: '2027-01-02', to: '2027-01-09', sim: true, rooms: ['wohn'] } });
  r = await call('PUT /api/admin/auto/rules/:id', admin, { name: 'Werktags', when: { k: 'time', at: '07:00' }, acts: [{ dev: 'l1', on: true }] }, { id: 'neu' });
  const rv = D.auto.rules.find(x => x.id === r.rule.id); delete D.auto.hold[rv.id];
  ok('Neue Regeln setzen im Urlaub aus (Standard)', rv.cond.vac === true);
  calls.length = 0; await auto.tick(new Date(2027, 0, 4, 7, 1).getTime());
  ok('Im Urlaub: Regel nicht, Heizung abgesenkt', !calls.some(c => c[0] === 'l1' && c[1].on === true) && state.t1.target === 20, JSON.stringify(calls));
  const stt = auto.simTimes(new Date(2027, 0, 4));
  ok('Urlaubslicht: an nach Sonnenuntergang, aus zwischen 22:10 und 23:20', stt.on.getHours() >= 16 && stt.on.getHours() <= 17 && stt.off.getHours() >= 22 && stt.off.getHours() <= 23, stt.on + ' ' + stt.off);
  calls.length = 0; await auto.tick(stt.on.getTime() + 60000);
  ok('Urlaubslicht geht an (nur Wohnzimmer)', calls.some(c => c[0] === 'l1' && c[1].on === true) && !calls.some(c => c[0] === 'l2'));
  calls.length = 0; await auto.tick(stt.off.getTime() + 60000);
  ok('Urlaubslicht geht aus', calls.some(c => c[0] === 'l1' && c[1].on === false));
  let e2 = ''; try { await call('PUT /api/admin/auto/away', admin, { vac: { from: '2027-02-02', to: '2027-01-09' } }); } catch (x) { e2 = x.message; }
  ok('Urlaub: Ende vor Anfang abgelehnt', /vor dem Anfang/.test(e2));
  console.log(fails ? fails + ' Fehler' : 'Automatik: alles OK');
  process.exit(fails ? 1 : 0);
})();
