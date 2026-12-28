'use strict';
/* Tests der Statuslicht-Regeln (ohne Netz). Aufruf: node test-statuslight.js */
const SL = require('./statuslight');
let failures = 0;
const ok = (n, c) => { console.log((c ? 'OK   ' : 'FAIL ') + n); if (!c) failures++; };
const DAY = 86400000, now = Date.UTC(2026, 11, 19, 12);
const apps = [{ id: 'a', name: 'Paperless' }, { id: 'b', name: 'RetroHub' }, { id: 'c', name: 'Jellyfin' }];
const down = { down: true, since: now - 60000 };
const ev = o => SL.evaluate(Object.assign({ now, admin: true, apps, appState: {}, knx: null, certs: [], proxy: null, acks: {} }, o));

/* Fehlversuche */
let s = SL.track(null, false, 1, 3); ok('1 Fehlversuch: noch nicht gestört', !s.down && s.fails === 1);
s = SL.track(s, false, 2, 3); ok('2 Fehlversuche: noch nicht gestört', !s.down);
s = SL.track(s, false, 3, 3); ok('3 Fehlversuche: gestört seit Versuch 3', s.down && s.since === 3);
s = SL.track(s, false, 4, 3); ok('weiterer Fehlversuch: since bleibt', s.since === 3);
s = SL.track(s, true, 5, 3); ok('Besserung sofort', !s.down && s.fails === 0 && s.since === 5);
s = SL.track(SL.track(SL.track(s, false, 6, 3), false, 7, 3), true, 8, 3); ok('Aussetzer unter Schwelle setzen Zähler zurück', !s.down && s.fails === 0);

/* Farben */
let r = ev({}); ok('alles läuft: Grün', r.level === 'ok' && r.summary === '3 von 3 Diensten laufen');
r = ev({ appState: { b: down } }); ok('1 App gestört: Bernstein', r.level === 'warn' && r.text === 'RetroHub ist nicht erreichbar' && r.summary === '2 von 3 Diensten laufen');
r = ev({ appState: { a: down, b: down } }); ok('2 Apps gestört: Rot', r.level === 'err' && r.reasons.every(x => x.level === 'err'));
r = ev({ knx: { configured: true, ok: false, downSince: now - 120000 } }); ok('KNX weg (>90 s): Rot', r.level === 'err' && r.reasons[0].kind === 'knx');
r = ev({ knx: { configured: true, ok: false, downSince: now - 30000 } }); ok('KNX kurz weg (<90 s): noch Grün', r.level === 'ok');
r = ev({ knx: { configured: false, ok: false, downSince: now - 999999 } }); ok('KNX nicht eingerichtet: zählt nicht', r.level === 'ok' && r.total === 3);
r = ev({ knx: { configured: true, ok: true, downSince: 0 } }); ok('KNX zählt als Dienst', r.total === 4 && r.running === 4);
r = ev({ proxy: { down: true, since: now } }); ok('Proxy nicht erreichbar: Rot', r.level === 'err');

/* Zertifikate */
const cert = d => [{ host: 'portal.x', validTo: now + d * DAY + 3600000 }];
ok('Zertifikat 30 Tage: Grün', ev({ certs: cert(30) }).level === 'ok');
ok('Zertifikat 14 Tage, Admin: Bernstein', ev({ certs: cert(14) }).level === 'warn');
ok('Zertifikat 14 Tage, Mitglied: Grün', ev({ admin: false, certs: cert(14) }).level === 'ok');
ok('Zertifikat 3 Tage, Mitglied: Rot', ev({ admin: false, certs: cert(3) }).level === 'err');
r = ev({ certs: [{ host: 'portal.x', validTo: now - DAY }] }); ok('Zertifikat abgelaufen: Rot mit Text', r.level === 'err' && /abgelaufen/.test(r.text));
ok('Zertifikat nicht lesbar: kein Grund', ev({ certs: [{ host: 'x', validTo: 0, err: 'Zeit' }] }).level === 'ok');

/* Quittieren */
const ack = until => ({ 'app:b': { by: 'Max', reason: 'maint', until, at: now - 1000 } });
r = ev({ appState: { b: down }, acks: ack(now + 3600000) }); ok('quittiert: Grün, Grund pausiert', r.level === 'ok' && r.reasons[0].paused && /pausiert/.test(r.text));
r = ev({ appState: { b: down }, acks: ack(null) }); ok('quittiert bis wieder erreichbar', r.level === 'ok');
r = ev({ appState: { b: down }, acks: ack(now - 1) }); ok('Quittierung abgelaufen: wieder Bernstein', r.level === 'warn');
r = ev({ appState: { a: down, b: down }, acks: ack(null) }); ok('2 gestört, 1 quittiert: Bernstein', r.level === 'warn');
const acks = Object.assign(ack(null), { 'app:c': { until: now - 5 } });
ok('pruneAcks entfernt Abgelaufene und Erledigte', SL.pruneAcks(acks, new Set(['app:b']), now) && Object.keys(acks).join() === 'app:b');
ok('ackUntil 1h', SL.ackUntil('1h', now) === now + 3600000);
ok('ackUntil bis wieder erreichbar = null', SL.ackUntil('up', now) === null);
ok('ackUntil heute Abend liegt in der Zukunft', SL.ackUntil('evening', now) > now);
ok('ackUntil unbekannt = undefined', SL.ackUntil('xx', now) === undefined);

/* Proxmox: Sicherungen und Speicher (mockup/konzept-hoststatus.md) */
const H = 3600000;
ok('backupPlan täglich', SL.backupPlan([now - 3 * DAY, now - 2 * DAY, now - DAY]) === DAY);
ok('backupPlan wöchentlich', SL.backupPlan([now - 14 * DAY, now - 7 * DAY, now]) === 7 * DAY);
ok('backupPlan eine Sicherung: 7 Tage', SL.backupPlan([now]) === 7 * DAY);
ok('backupPlan Ausreißer (Median)', SL.backupPlan([0, DAY, 2 * DAY, 3 * DAY, 10 * DAY].map(x => now - 10 * DAY + x)) === DAY);
ok('planText', SL.planText(DAY) === 'täglich' && SL.planText(7 * DAY) === 'wöchentlich' && SL.planText(3 * DAY) === 'alle 3 Tage');
const host = (backups, storages, extra) => Object.assign({ ok: true, checked: now, lastOk: now, backups: backups || [], storages: storages || [] }, extra || {});
const bk = (last, plan, verify) => ({ key: 'lxc:101', label: 'CT 101 paperless', last, plan, verify: verify || '' });
ok('Sicherung im Plan: Grün', ev({ host: host([bk(now - 30 * H, DAY)]) }).level === 'ok');
r = ev({ host: host([bk(now - 40 * H, DAY)]) }); ok('Sicherung täglich, 40 h alt: Bernstein', r.level === 'warn' && r.reasons[0].key === 'backup:lxc:101' && /40 h alt/.test(r.text));
ok('Sicherung täglich, 4 Tage alt: Rot', ev({ host: host([bk(now - 4 * DAY, DAY)]) }).level === 'err');
ok('Sicherung wöchentlich, 9 Tage alt: Grün', ev({ host: host([bk(now - 9 * DAY, 7 * DAY)]) }).level === 'ok');
r = ev({ host: host([bk(now - H, DAY, 'failed')]) }); ok('Prüfung fehlgeschlagen: Bernstein', r.level === 'warn' && /Prüfung/.test(r.text));
ok('Mitglied sieht keine Sicherungen', ev({ admin: false, host: host([bk(now - 9 * DAY, DAY)]) }).level === 'ok');
const st = (usedPct, active) => ({ id: 'local-lvm', type: 'lvmthin', active: active !== false, usedPct });
ok('Speicher 80 %: Grün', ev({ host: host([], [st(80)]) }).level === 'ok');
ok('Speicher 85 %: Bernstein', ev({ host: host([], [st(85)]) }).level === 'warn');
r = ev({ host: host([], [st(96)]) }); ok('Speicher 96 %: Rot mit Text', r.level === 'err' && /zu 96 % voll/.test(r.text));
ok('Speicher-Schwelle aus den Einstellungen', ev({ host: host([], [st(85)]), cfg: { storageWarnPct: 90 } }).level === 'ok');
r = ev({ host: host([], [st(0, false)]) }); ok('Speicher nicht erreichbar: Bernstein', r.level === 'warn' && /nicht erreichbar/.test(r.text));
r = ev({ host: host([], [st(0, false)]), acks: { 'storage:local-lvm': { by: 'Max', reason: 'off', until: null, at: now } } });
ok('Speicher quittiert (absichtlich aus): Grün', r.level === 'ok' && r.reasons[0].paused);
ok('Proxmox kurz ohne Daten: kein Grund', ev({ host: host([], [], { ok: false, lastOk: now - 10 * 60000 }) }).level === 'ok');
r = ev({ host: { ok: false, lastOk: now - 2 * H, err: 'Zeitüberschreitung' } }); ok('Proxmox 2 h ohne Daten: Bernstein', r.level === 'warn' && r.reasons[0].key === 'pve');
ok('keine Proxmox-Daten: kein Grund', ev({ host: null }).level === 'ok');
const gd = pct => host([], [], { guests: [{ key: 'lxc:105', label: 'CT 105 ollama', usedPct: pct }] });
ok('Container-Platte 70 %: Grün', ev({ host: gd(70) }).level === 'ok');
r = ev({ host: gd(88) }); ok('Container-Platte 88 %: Bernstein mit Text', r.level === 'warn' && r.reasons[0].key === 'disk:lxc:105' && /CT 105 ollama ist zu 88 % voll/.test(r.text));
ok('Container-Platte 100 %: Rot', ev({ host: gd(100) }).level === 'err');
ok('Mitglied sieht keine Container-Platten', ev({ admin: false, host: gd(100) }).level === 'ok');

r = ev({ appState: { b: down }, host: host([bk(now - 40 * H, DAY)]) });
ok('gleiche Farbe: App vor Sicherung (Banner, Text)', r.reasons[0].key === 'app:b' && /nicht erreichbar/.test(r.text));
/* Reihenfolge: aktive vor pausierten, Rot vor Bernstein */
r = ev({ appState: { a: down }, proxy: { down: true, since: now }, acks: { 'app:a': { until: null } } });
ok('Gründe sortiert (aktiv/Rot zuerst)', r.reasons[0].key === 'proxy' && r.reasons[1].paused);

console.log(failures ? failures + ' Fehler' : 'Alle Statuslicht-Tests bestanden');
process.exit(failures ? 1 : 0);
