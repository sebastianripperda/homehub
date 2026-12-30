/* HomeHub „Statuslicht“ – Automatik (seit 2.17.0, Mockup mockup/automatik.html, freigegeben 26.12.2026).
   Tagesablauf, Regeln (Uhrzeit, Sonne, Anwesenheit), eigene Szenen, Standort für Sonnenzeiten.
   Daten: /api/auto; ändern nur Admins (/api/admin/auto…), Szenen auslösen jeder mit Schaltrecht. */
'use strict';
(function () {
  const H = window.HH, { S, $, $$, esc, ico, svg, api, toast } = H;
  const AU = { d: null, err: '', devs: [], rooms: [], ed: null };
  const DAYS = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
  const WHEN = [['time', 'Uhrzeit'], ['sunrise', 'Sonnenaufgang'], ['sunset', 'Sonnenuntergang'], ['away', 'Alle weg'], ['home', 'Jemand kommt'], ['rh', 'RetroHub']];
  const WICO = { time: 'timer', sunrise: 'sun', sunset: 'sunset', away: 'logout', home: 'home', heat: 'thermo', rh: 'game' };
  const RH_EV = [['req', 'Neue Zeit-Anfrage'], ['end', 'Spielzeit vorbei'], ['start', 'Beginnt zu spielen']];
  const rhApps = () => (AU.d && AU.d.rh) || [];
  const rhKidName = (w) => { for (const a of rhApps()) { const k = a.kids.find(x => x.name === w.child); if (k) return k.display; } return w.child; };
  const ICONS = ['play', 'sun', 'moon', 'bulb', 'power', 'logout', 'star', 'speaker', 'home', 'blind', 'thermo', 'sunset'];
  const GRPS = [['light', 'Lichter'], ['dimmer', 'Dimmer'], ['switch', 'Steckdosen'], ['blind', 'Rollläden'], ['thermo', 'Heizungen']];
  const adm = () => !!(AU.d && AU.d.admin);
  const ctl = () => AU.level === 'control';
  const num = v => String(v).replace('.', ',');

  /* ---------------------------------------------------------------- Laden */
  async function load() {
    try {
      AU.d = await api('GET', '/api/auto'); AU.err = '';
      if (!AU.devs.length) { const k = await api('GET', '/api/knx/state'); AU.devs = k.devices || []; AU.rooms = k.rooms || []; AU.level = k.level || null; }
    } catch (e) { AU.err = e.message; }
    paint();
  }
  function paint() { const el = $('#au-body'); if (el) el.innerHTML = bodyHtml(); }

  /* ---------------------------------------------------------------- Texte */
  function whenText(r) {
    const w = r.when, days = r.days.length === 7 ? 'täglich' : r.days.join() === '1,2,3,4,5' ? 'Mo–Fr' : r.days.join() === '6,7' ? 'Sa, So' : r.days.map(d => DAYS[d - 1]).join(', ');
    let t = w.k === 'rh' ? 'RetroHub: ' + (RH_EV.find(x => x[0] === w.ev) || RH_EV[1])[1] + (w.child ? ' (' + rhKidName(w) + ')' : '') : w.k === 'time' ? w.at : w.k === 'away' ? 'Wenn alle weg sind' : w.k === 'home' ? 'Wenn jemand kommt' : (w.k === 'sunrise' ? 'Sonnenaufgang' : 'Sonnenuntergang') + (w.off ? (w.off > 0 ? ' + ' : ' − ') + Math.abs(w.off) + ' min' : '');
    if (w.min) t += ', frühestens ' + w.min; if (w.max) t += ', spätestens ' + w.max;
    t += ' · ' + days;
    if (r.cond.who === 'home') t += ' · nur wenn jemand zu Hause'; else if (r.cond.who === 'away') t += ' · nur wenn niemand zu Hause';
    if (r.cond.hol) t += ' · nicht an Feiertagen';
    if (r.cond.vac === false) t += ' · auch im Urlaub';
    if (r.until) t += ' · bis ' + r.until.split('-').reverse().join('.');
    return t;
  }
  function ago(ts) {
    if (!ts) return '';
    const d = new Date(ts), t0 = new Date(); t0.setHours(0, 0, 0, 0);
    const day = d >= t0 ? 'heute' : d >= t0 - 86400000 ? 'gestern' : d.getDate() + '.' + (d.getMonth() + 1) + '.';
    return 'zuletzt ' + day + ' ' + H.hm(ts);
  }
  function inText(ts) { const m = Math.max(1, Math.round((ts - Date.now()) / 60000)); return 'in ' + (m >= 60 ? Math.floor(m / 60) + ' h ' + (m % 60) + ' min' : m + ' min'); }

  /* ---------------------------------------------------------------- Seite */
  function timelineHtml() {
    const l = AU.d.today;
    if (!l.length) return '<p class="card-sub">Heute ist nichts geplant.' + (adm() ? ' Lege mit „Neue Regel“ fest, was das Haus von selbst tun soll.' : '') + '</p>';
    return '<ol class="au-line">' + l.map(x => '<li class="' + (x.done ? 'done' : x.next ? 'next' : '') + (x.off ? ' is-off' : '') + '"><time>' + esc(x.at || '–') + '</time><span class="au-dot">' + ico(WICO[x.k] || 'timer') + '</span>' +
      '<div><b>' + esc(x.name) + '</b><small>' + esc(x.text) + (x.cond === 'home' ? ' · nur wenn jemand zu Hause' : x.cond === 'away' ? ' · nur wenn niemand zu Hause' : '') + '</small></div>' +
      (x.off ? '<span class="tag">aus</span>' : x.done ? '<span class="tag">erledigt</span>' : x.next ? '<span class="tag tag-ok">als Nächstes · ' + inText(x.ts) + '</span>' : x.why ? '<span class="tag tag-warn">' + esc(x.why) + '</span>' : '') + '</li>').join('') + '</ol>';
  }
  function ruleRow(r) {
    const st = r.state === 'abgelaufen' ? 'abgelaufen' : r.state === 'Standort fehlt' ? 'Standort fehlt' : '';
    return '<div class="list-row au-rule"><span class="icon-box">' + ico(WICO[r.when.k] || 'timer', 'ico') + '</span><div class="row-main"><div class="row-title">' + esc(r.name) + (st ? ' <span class="tag">' + esc(st) + '</span>' : '') + '</div>' +
      '<div class="row-sub">' + esc(whenText(r)) + ' → ' + esc(r.text) + '</div>' + (r.last ? '<div class="row-sub au-last">' + esc(ago(r.last)) + '</div>' : '') + '</div>' +
      (adm() ? '<label class="switch"><input type="checkbox" data-au="rule-on" data-id="' + esc(r.id) + '"' + (r.on ? ' checked' : '') + '><span class="switch-track"></span><span class="sr-only">' + esc(r.name) + ' an</span></label>' +
        '<button class="icon-btn" type="button" data-au="rule-edit" data-id="' + esc(r.id) + '" aria-label="' + esc(r.name) + ' bearbeiten">' + ico('edit') + '</button>' : (r.on ? '' : '<span class="tag">aus</span>')) + '</div>';
  }
  function sceneTile(s) {
    return '<div class="au-scene-wrap"><button class="scene au-scene' + (s.icon === 'play' ? ' scene-film' : '') + '" type="button" data-au="scene-run" data-id="' + esc(s.id) + '"' + (ctl() ? '' : ' disabled') + '><span class="scene-icon">' + ico(s.icon, 'ico') + '</span>' +
      '<span><b>' + esc(s.name) + (s.tablet ? ' <span class="au-tab" title="am Tablet">' + ico('tablet') + '</span>' : '') + '</b><small>' + esc(s.sub) + '</small></span></button>' +
      (adm() ? '<button class="icon-btn au-scene-edit" type="button" data-au="scene-edit" data-id="' + esc(s.id) + '" aria-label="' + esc(s.name) + ' bearbeiten">' + ico('edit') + '</button>' : '') + '</div>';
  }
  function locHtml() {
    const l = AU.d.loc || {};
    return '<section class="section"><div class="section-head"><h3 class="section-title">Standort und Feiertage</h3><span class="rule"></span></div><div class="card" id="au-loc">' +
      '<div class="card-title-row"><span class="icon-box">' + ico('sun', 'ico') + '</span><div class="grow"><h4>Standort für Sonnenzeiten</h4><p>Wird nur im HomeHub gerechnet, nichts geht hinaus</p></div>' +
      (AU.d.loc ? '<span class="tag tag-ok">gesetzt</span>' : '<span class="tag tag-warn">fehlt</span>') + '</div>' +
      '<div class="grid-2"><div class="field"><label class="label" for="au-lat">Breite</label><input class="input" id="au-lat" inputmode="decimal" placeholder="z. B. 52,52" value="' + (l.lat != null ? num(l.lat) : '') + '"></div>' +
      '<div class="field"><label class="label" for="au-lon">Länge</label><input class="input" id="au-lon" inputmode="decimal" placeholder="z. B. 13,40" value="' + (l.lon != null ? num(l.lon) : '') + '"></div></div>' +
      '<p class="hint">' + (AU.d.sun.rise ? 'Heute: Sonnenaufgang ' + esc(AU.d.sun.rise) + ', Sonnenuntergang ' + esc(AU.d.sun.set) + ' · ' : '') + 'Zwei Nachkommastellen reichen (±1 km). Breite und Länge findest du z. B. in einer Karten-App.</p>' +
      '<div class="setting-row"><div class="grow"><b>Feiertage</b><small>für „nicht an Feiertagen“' + (AU.d.holiday ? ' · heute: ' + esc(AU.d.holiday) : '') + '</small></div><select class="input" id="au-hol" style="width:auto" aria-label="Feiertage"><option value="NI"' + (AU.d.holidays === 'NI' ? ' selected' : '') + '>Niedersachsen</option><option value=""' + (AU.d.holidays ? '' : ' selected') + '>keine</option></select></div>' +
      '<div class="card-foot"><span class="grow"></span><button class="btn btn-primary" type="button" data-au="loc-save">Speichern</button></div></div></section>';
  }
  /* ---------------------------------------------------------------- Heizplan, Anwesenheit, Urlaub (seit 2.18.0) */
  const hhmm = m => Math.floor(m / 60) + ':' + String(m % 60).padStart(2, '0');
  const toMin = v => { const m = /^(\d{1,2}):(\d\d)$/.exec(v || ''); return m ? Math.min(1440, +m[1] * 60 + +m[2]) : null; };
  const WD = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'];
  const bar = (bl, big) => '<div class="au-plan-bar' + (big ? ' au-plan-big' : '') + '">' + (bl || []).map(([f, t]) => '<i style="left:' + (f / 14.4).toFixed(2) + '%;width:' + ((t - f) / 14.4).toFixed(2) + '%" title="' + hhmm(f) + '–' + hhmm(t) + '">' + (big && t - f >= 120 ? '<em>' + hhmm(f) + '–' + hhmm(t) + '</em>' : '') + '</i>').join('') + '</div>';
  const axis = step => '<div class="au-plan-row au-plan-axis"><span></span><div>' + Array.from({ length: 24 / step + 1 }, (x, i) => '<b style="left:' + (i * step / 24 * 100).toFixed(2) + '%">' + i * step + '</b>').join('') + '</div></div>';
  function sameRows(w) {   /* Mo–Fr gleich und Sa/So gleich → zwei Zeilen */
    const j = x => JSON.stringify(x), wk = w.slice(0, 5).every(d => j(d) === j(w[0])), we = j(w[5]) === j(w[6]);
    return wk && we ? [['Mo–Fr', w[0]], ['Sa, So', w[5]]] : w.map((d, i) => [DAYS[i], d]);
  }
  function heatCardHtml() {
    const h = AU.d.heat, own = Object.entries(h.rooms).filter(([, x]) => x !== 'off').length, off = Object.values(h.rooms).filter(x => x === 'off').length;
    return '<section class="section"><div class="section-head"><h3 class="section-title">Heizplan</h3><span class="rule"></span></div><div class="card"><div class="card-title-row"><span class="icon-box">' + ico('thermo', 'ico') + '</span>' +
      '<div class="grow"><h4>Wochenplan</h4><p>' + AU.d.thermos.length + ' Heizungen · außerhalb der Zeiten ' + num(h.eco) + ' °C weniger' + (own ? ' · ' + own + ' mit eigenem Plan' : '') + (off ? ' · ' + off + ' nicht gesteuert' : '') + '</p></div>' +
      '<label class="switch"><input type="checkbox" data-au="heat-on"' + (h.on ? ' checked' : '') + '><span class="switch-track"></span><span class="sr-only">Heizplan an</span></label></div>' +
      '<div class="au-plan au-plan-mini">' + sameRows(h.base).map(([n, bl]) => '<div class="au-plan-row"><span>' + n + '</span>' + bar(bl) + '</div>').join('') + axis(6) + '</div>' +
      (h.on && h.eco_rooms ? '<p class="hint">Gerade abgesenkt: ' + h.eco_rooms + (h.eco_rooms === 1 ? ' Heizung' : ' Heizungen') + (AU.d.ast.active ? ' (alle weg)' : AU.d.vac.now ? ' (Urlaub)' : '') + '</p>' : '') +
      '<div class="card-foot"><span class="hint grow">Komfort = Sollwert des Raums, wie am Tablet eingestellt</span><button class="btn btn-secondary btn-sm" type="button" data-au="heat-edit">' + svg('edit') + 'Plan bearbeiten</button></div></div></section>';
  }
  function sceneSel(id, cur, none) {
    return '<select class="input" data-au="' + id + '" style="width:auto"><option value="">' + none + '</option>' + AU.d.scenes.map(x => '<option value="' + esc(x.id) + '"' + (x.id === cur ? ' selected' : '') + '>' + esc(x.name) + '</option>').join('') + '</select>';
  }
  function awayCardHtml() {
    const w = AU.d.away, st = AU.d.ast, pres = AU.d.presence;
    const state = !pres ? '<span class="tag">Anwesenheit fehlt</span>' : st.active ? '<span class="tag tag-warn">abwesend</span>' : st.pending ? '<span class="tag tag-warn">gleich abwesend</span>' : w.on ? '<span class="tag tag-ok">bereit</span>' : '<span class="tag">aus</span>';
    return '<section class="section"><div class="section-head"><h3 class="section-title">Anwesenheit</h3><span class="rule"></span></div><div class="card"><div class="card-title-row"><span class="icon-box">' + ico('users', 'ico') + '</span>' +
      '<div class="grow"><h4>Abwesend-Modus</h4><p>' + (pres ? (st.active ? 'Seit ' + H.hm(st.since) + ' ist niemand zu Hause' : 'Schaltet, wenn laut Anwesenheit alle weg sind') : 'Erst die Anwesenheit einrichten: Einstellungen › Anwesenheit') + '</p></div>' + state + '</div>' +
      '<div class="setting-row"><div class="grow"><b>Wenn alle weg sind</b><small>nach ' + w.delay + ' min ' + (w.scene ? 'Szene „' + esc((AU.d.scenes.find(x => x.id === w.scene) || {}).name || '?') + '“' : 'nur Heizung absenken') + ', Heizung bleibt abgesenkt. Vorher Push mit „Abbrechen“.</small></div>' +
      '<label class="switch"><input type="checkbox" data-au="away-on"' + (w.on ? ' checked' : '') + (pres ? '' : ' disabled') + '><span class="switch-track"></span><span class="sr-only">Abwesend-Modus</span></label></div>' +
      '<div class="au-opts"><label class="au-opt"><span>Warten</span><select class="input" data-au="away-delay" style="width:auto">' + [5, 10, 15, 30, 60].map(n => '<option value="' + n + '"' + (n === w.delay ? ' selected' : '') + '>' + n + ' min</option>').join('') + '</select></label>' +
      '<label class="au-opt"><span>Szene</span>' + sceneSel('away-scene', w.scene, 'keine (nur Heizung)') + '</label>' +
      '<label class="au-opt"><span>Wenn jemand kommt</span>' + sceneSel('away-back', w.back, 'nur Heizung zurück') + '</label>' +
      (w.back ? '<label class="au-opt au-opt-check"><input type="checkbox" data-au="away-dark"' + (w.backDark ? ' checked' : '') + '><span>nur nach Sonnenuntergang</span></label>' : '') + '</div></div></section>';
  }
  function vacCardHtml() {
    const v = AU.d.vac;
    return '<section class="section"><div class="section-head"><h3 class="section-title">Urlaub</h3><span class="rule"></span></div><div class="card" id="au-vac"><div class="card-title-row"><span class="icon-box">' + ico('cal', 'ico') + '</span>' +
      '<div class="grow"><h4>Urlaub</h4><p>Heizung abgesenkt, Regeln mit „nicht im Urlaub“ setzen aus</p></div>' + (v.now ? '<span class="tag tag-warn">jetzt</span>' : v.from ? '<span class="tag">geplant</span>' : '') + '</div>' +
      '<div class="grid-2"><div class="field"><label class="label" for="au-vf">Von</label><input class="input au-date" id="au-vf" type="date" value="' + esc(v.from) + '"></div><div class="field"><label class="label" for="au-vt">Bis</label><input class="input au-date" id="au-vt" type="date" value="' + esc(v.to) + '"></div></div>' +
      '<div class="setting-row"><div class="grow"><b>Abends Licht zu wechselnden Zeiten</b><small>an nach Sonnenuntergang, aus zwischen 22:10 und 23:20 – jeden Tag etwas anders</small></div><label class="switch"><input type="checkbox" id="au-vsim"' + (v.sim ? ' checked' : '') + '><span class="switch-track"></span><span class="sr-only">Urlaubslicht</span></label></div>' +
      '<div class="au-days" id="au-vrooms">' + AU.d.rooms.map(r => '<button class="au-chip" type="button" data-au="vac-room" data-v="' + esc(r.id) + '"' + (v.rooms.includes(r.id) ? ' aria-pressed="true"' : '') + '>' + esc(r.name.split(' /')[0]) + '</button>').join('') + '</div>' +
      '<div class="card-foot">' + (v.from ? '<button class="btn btn-ghost btn-sm" type="button" data-au="vac-clear">Urlaub löschen</button>' : '') + '<span class="grow"></span><button class="btn btn-primary" type="button" data-au="vac-save">Speichern</button></div></div></section>';
  }
  function awayBanner() {
    const st = AU.d.ast; if (!st.pending) return '';
    const m = Math.max(1, Math.round((st.pending - Date.now()) / 60000));
    return '<div class="banner banner-warn" role="status"><span class="banner-icon">' + ico('logout', 'ico') + '</span><div class="banner-text"><b>Alle weg – in ' + m + ' min abwesend</b><div class="banner-sub">Dann ' + (AU.d.away.scene ? 'Szene „' + esc((AU.d.scenes.find(x => x.id === AU.d.away.scene) || {}).name || '') + '“ und ' : '') + 'Heizung absenken.</div></div><button class="btn btn-secondary" type="button" data-au="away-cancel">Abbrechen</button></div>';
  }
  /* Heizplan bearbeiten */
  function heatBody() {
    const o = AU.ed.o, sel = o.sel, x = sel ? o.rooms[sel] : null, mode = !sel ? 'base' : x === 'off' ? 'off' : Array.isArray(x) ? 'own' : 'same';
    const w = !sel ? o.base : mode === 'own' ? x : null;
    const roomsWith = AU.d.rooms.filter(r => AU.d.thermos.some(t => t.room === r.id));
    return '<div class="grid-2"><div class="field"><label class="label" for="au-hsel">Plan für</label><select class="input" id="au-hsel" data-au="h-sel"><option value="">Alle Räume (Grundplan)</option>' +
      roomsWith.map(r => { const y = o.rooms[r.id]; return '<option value="' + esc(r.id) + '"' + (r.id === sel ? ' selected' : '') + '>' + esc(r.name) + (y === 'off' ? ' · nicht gesteuert' : Array.isArray(y) ? ' · eigener Plan' : '') + '</option>'; }).join('') + '</select></div>' +
      '<div class="field"><label class="label" for="au-eco">Absenken um</label><select class="input" id="au-eco" data-au="h-eco">' + [1, 1.5, 2, 2.5, 3, 4].map(n => '<option value="' + n + '"' + (n === o.eco ? ' selected' : '') + '>' + num(n) + ' °C</option>').join('') + '</select></div></div>' +
      (sel ? '<div class="segmented seg-wrap">' + [['same', 'wie alle Räume'], ['own', 'eigener Plan'], ['off', 'nicht steuern']].map(m => '<button class="segmented-item" type="button" data-au="h-mode" data-v="' + m[0] + '"' + (m[0] === mode ? ' aria-pressed="true"' : '') + '>' + m[1] + '</button>').join('') + '</div>' : '') +
      (w ? '<div class="au-plan au-week">' + w.map((bl, i) => '<div class="au-wrow"><div class="au-plan-row"><span>' + WD[i] + '</span>' + bar(bl, true) + '</div><div class="au-blocks">' +
        bl.map((b, j) => '<span class="au-block"><input class="input au-time" type="time" step="900" data-au="h-t" data-d="' + i + '" data-j="' + j + '" data-e="0" value="' + String(Math.floor(b[0] / 60)).padStart(2, '0') + ':' + String(b[0] % 60).padStart(2, '0') + '" aria-label="' + WD[i] + ' von">' +
          '<span>–</span><input class="input au-time" type="time" step="900" data-au="h-t" data-d="' + i + '" data-j="' + j + '" data-e="1" value="' + (b[1] >= 1440 ? '23:59' : String(Math.floor(b[1] / 60)).padStart(2, '0') + ':' + String(b[1] % 60).padStart(2, '0')) + '" aria-label="' + WD[i] + ' bis">' +
          '<button class="icon-btn" type="button" data-au="h-del" data-d="' + i + '" data-j="' + j + '" aria-label="Zeit entfernen">' + ico('x') + '</button></span>').join('') +
        (bl.length < 4 ? '<button class="btn btn-ghost btn-sm" type="button" data-au="h-add" data-d="' + i + '">' + svg('plus') + 'Zeit</button>' : '') + (i === 0 ? '<button class="btn btn-ghost btn-sm" type="button" data-au="h-copy">Auf Di–Fr übertragen</button>' : '') + '</div></div>').join('') + axis(3) + '</div>' +
        '<div class="au-legend"><span><i class="au-sw-on"></i>Komfort (Sollwert des Raums)</span><span><i class="au-sw-off"></i>Absenken</span></div>' : '') +
      (mode === 'same' ? '<p class="card-sub">Dieser Raum folgt dem Grundplan.</p>' : mode === 'off' ? '<p class="card-sub">Der Heizplan lässt diesen Raum in Ruhe (z. B. Bad mit eigener Regelung). Abwesend und Urlaub senken ihn auch nicht ab.</p>' : '') +
      '<div class="info-note">' + svg('info') + '<span>Die Aktoren bekommen eine Sollwertverschiebung. Stellt jemand am Tablet um, gilt das bis zum nächsten Wechsel im Plan.</span></div>';
  }
  function openHeat() {
    const h = AU.d.heat;
    AU.ed = { kind: 'heat', o: { sel: '', eco: h.eco, base: JSON.parse(JSON.stringify(h.base)), rooms: JSON.parse(JSON.stringify(h.rooms)) } };
    dlg('Heizplan', heatBody(), '<span class="grow"></span><button class="btn btn-secondary" type="button" data-au="close">Abbrechen</button><button class="btn btn-primary" type="button" data-au="h-save">Speichern</button>');
  }
  const heatWeek = () => { const o = AU.ed.o; return o.sel ? o.rooms[o.sel] : o.base; };

  function bodyHtml() {
    if (AU.err) return '<div class="empty" style="margin-top:24px"><h3>Automatik nicht verfügbar</h3><p>' + esc(AU.err) + '</p></div>';
    if (!AU.d) return '<div style="text-align:center;padding:40px"><span class="spinner" aria-label="Lädt"></span></div>';
    const d = AU.d;
    return '<div class="page-head"><div><h2>Automatik</h2><p>Was das Haus von selbst macht. Alles läuft auf dem HomeHub-Server, auch wenn kein Gerät offen ist.' + (adm() ? '' : ' Ändern können Admins.') + '</p></div>' +
      (adm() ? '<div class="page-head-actions"><button class="btn btn-secondary" type="button" data-au="pause">' + svg(d.paused ? 'play' : 'pause') + (d.paused ? 'Wieder starten' : 'Alles pausieren') + '</button>' +
        '<button class="btn btn-primary" type="button" data-au="rule-new">' + svg('plus') + 'Neue Regel</button></div>' : '') + '</div>' +
      (d.paused ? '<div class="banner banner-warn" role="status"><span class="banner-icon">' + ico('pause', 'ico') + '</span><div class="banner-text"><b>Automatik pausiert</b><div class="banner-sub">Keine Regel schaltet, bis ein Admin sie wieder startet. Szenen gehen weiter.</div></div></div>' : '') +
      (d.skip && !d.paused ? '<div class="banner banner-warn" role="status"><span class="banner-icon">' + ico('timer', 'ico') + '</span><div class="banner-text"><b>Heute ausgesetzt</b><div class="banner-sub">Ab morgen läuft die Automatik wieder.</div></div>' + (ctl() ? '<button class="btn btn-secondary" type="button" data-au="unskip">Heute wieder an</button>' : '') + '</div>' : '') +
      awayBanner() +
      (adm() && !d.loc ? '<div class="banner banner-info" role="status"><span class="banner-icon">' + ico('sun', 'ico') + '</span><div class="banner-text"><b>Standort fehlt</b><div class="banner-sub">Für Regeln mit Sonnenauf- oder -untergang trage unten Breite und Länge ein.</div></div></div>' : '') +
      '<div class="au-grid"><div class="stack">' +
      '<section class="section"><div class="section-head"><h3 class="section-title">Heute' + (d.sun.rise ? ' · Sonnenaufgang ' + esc(d.sun.rise) + ' · Sonnenuntergang ' + esc(d.sun.set) : '') + '</h3><span class="rule"></span></div><div class="card">' + timelineHtml() + '</div></section>' +
      '<section class="section"><div class="section-head"><h3 class="section-title">Regeln</h3><span class="rule"></span></div>' +
      (d.rules.length ? '<div class="card list">' + d.rules.map(ruleRow).join('') + '</div>' : '<div class="card"><p class="card-sub">Noch keine Regeln.' + (adm() ? ' Beispiele: Rollläden bei Sonnenuntergang ab, Kinderzimmer werktags um 7 Uhr auf, „Gute Nacht“ um 23 Uhr.' : '') + '</p></div>') + '</section>' +
      '</div><div class="stack">' +
      '<section class="section"><div class="section-head"><h3 class="section-title">Szenen</h3><span class="rule"></span>' + (adm() ? '<button class="btn btn-ghost btn-sm" type="button" data-au="scene-new">' + svg('plus') + 'Szene</button>' : '') + '</div>' +
      '<div class="au-scenes">' + d.scenes.map(sceneTile).join('') + '</div><p class="hint" style="margin-top:8px">Szenen mit Tablet-Zeichen erscheinen am Tablet und auf der Haus-Seite (höchstens 4). Szenen schalten nur Geräte in den Räumen dessen, der sie auslöst.</p></section>' +
      (adm() ? heatCardHtml() + awayCardHtml() + vacCardHtml() + locHtml() : '') + '</div></div>';
  }

  /* ---------------------------------------------------------------- Bearbeiten: Aktionen */
  const devById = id => AU.devs.find(d => d.id === id);
  const typeOf = a => a.dev ? (devById(a.dev) || {}).type : a.grp;
  function valHtml(a, i) {
    const t = typeOf(a), b = (k, v, label, on) => '<button class="segmented-item" type="button" data-au="act-set" data-i="' + i + '" data-k="' + k + '" data-v="' + v + '"' + (on ? ' aria-pressed="true"' : '') + '>' + label + '</button>';
    if (t === 'blind') return '<div class="segmented">' + b('cmd', 'up', 'auf', a.cmd === 'up') + b('cmd', 'down', 'ab', a.cmd === 'down') + b('cmd', 'pos', 'Position', a.pos != null && !a.cmd) + '</div>' +
      (a.pos != null && !a.cmd ? '<span class="unit-input au-num"><input class="input" type="number" min="0" max="100" step="5" data-au="act-num" data-i="' + i + '" data-k="pos" value="' + a.pos + '"><span>% zu</span></span>' : '');
    if (t === 'thermo') return '<div class="segmented">' + b('tmode', 'target', 'Soll', a.min == null) + b('tmode', 'min', 'mindestens', a.min != null) + '</div>' +
      '<span class="unit-input au-num"><input class="input" type="number" min="5" max="30" step="0.5" data-au="act-num" data-i="' + i + '" data-k="' + (a.min != null ? 'min' : 'target') + '" value="' + (a.min != null ? a.min : a.target != null ? a.target : 20) + '"><span>°C</span></span>';
    if (t === 'dimmer') return '<div class="segmented">' + b('on', '0', 'aus', a.level === 0 || a.on === false) + b('on', 'lvl', 'Helligkeit', a.level > 0 || a.on === true) + '</div>' +
      (a.level > 0 || a.on === true ? '<span class="unit-input au-num"><input class="input" type="number" min="1" max="100" step="5" data-au="act-num" data-i="' + i + '" data-k="level" value="' + (a.level || 100) + '"><span>%</span></span>' : '');
    if (t === 'light' && a.grp) return '<div class="segmented">' + b('on', '1', 'an', a.on === true) + b('on', '0', 'aus', a.on === false) + '</div>' +
      '<span class="unit-input au-num" title="nur Dimmer"><input class="input" type="number" min="1" max="100" step="5" placeholder="–" data-au="act-num" data-i="' + i + '" data-k="level" value="' + (a.level > 0 ? a.level : '') + '"><span>% Dimmer</span></span>';
    return '<div class="segmented">' + b('on', '1', 'an', a.on === true) + b('on', '0', 'aus', a.on === false) + '</div>';
  }
  function actRow(a, i) {
    if (a.rh) return '<div class="au-act"><span class="icon-box">' + ico('game') + '</span><div class="grow"><b>' + (a.rh === 'lock' ? 'RetroHub für Kinder sperren' : 'RetroHub-Sperre aufheben') + '</b><small>' + esc((rhApps().find(x => x.id === a.app) || {}).name || 'RetroHub') + '</small></div>' +
      (a.rh === 'lock' ? '<div class="au-val"><span class="unit-input"><span>bis</span><input class="input au-time" type="time" data-au="act-rh-until" data-i="' + i + '" value="' + esc(a.until || '07:00') + '" aria-label="gesperrt bis"></span></div>' : '<div class="au-val"></div>') +
      '<button class="icon-btn" type="button" data-au="act-del" data-i="' + i + '" aria-label="Entfernen">' + ico('trash') + '</button></div>';
    let head;
    if (a.dev) { const d = devById(a.dev) || { name: '?', room: '' }; head = '<b>' + esc(d.name) + '</b><small>' + esc((AU.rooms.find(r => r.id === d.room) || {}).name || '') + '</small>'; }
    else head = '<div class="au-grp"><select class="input" data-au="act-grp" data-i="' + i + '">' + GRPS.map(g => '<option value="' + g[0] + '"' + (g[0] === a.grp ? ' selected' : '') + '>' + g[1] + '</option>').join('') + '</select>' +
      '<select class="input" data-au="act-room" data-i="' + i + '"><option value="">im ganzen Haus</option>' + AU.rooms.map(r => '<option value="' + esc(r.id) + '"' + (r.id === a.room ? ' selected' : '') + '>' + esc(r.name) + '</option>').join('') + '</select></div>';
    return '<div class="au-act"><span class="icon-box">' + ico(({ light: 'bulb', dimmer: 'bulb', switch: 'power', blind: 'blind', thermo: 'thermo' })[typeOf(a)] || 'chip') + '</span><div class="grow">' + head + '</div>' +
      '<div class="au-val">' + valHtml(a, i) + '</div><button class="icon-btn" type="button" data-au="act-del" data-i="' + i + '" aria-label="Entfernen">' + ico('trash') + '</button></div>';
  }
  function addHtml() {
    const used = new Set(AU.ed.o.acts.map(a => a.dev).filter(Boolean));
    const byRoom = AU.rooms.map(r => { const ds = AU.devs.filter(d => d.room === r.id && d.type !== 'sensor' && !used.has(d.id)); return ds.length ? '<optgroup label="' + esc(r.name) + '">' + ds.map(d => '<option value="' + esc(d.id) + '">' + esc(d.name) + '</option>').join('') + '</optgroup>' : ''; }).join('');
    return '<div class="au-add"><select class="input" data-au="act-add-dev" aria-label="Gerät hinzufügen"><option value="">+ Gerät …</option>' + byRoom + '</select>' +
      '<button class="btn btn-ghost btn-sm" type="button" data-au="act-add-grp">' + svg('plus') + 'Gruppe (alle Lichter, Rollläden …)</button>' +
      (rhApps().some(x => x.ctrl) ? '<button class="btn btn-ghost btn-sm" type="button" data-au="act-add-rh" data-v="lock">' + svg('plus') + 'RetroHub sperren</button>' +
        '<button class="btn btn-ghost btn-sm" type="button" data-au="act-add-rh" data-v="unlock">' + svg('plus') + 'RetroHub-Sperre aufheben</button>' : '') + '</div>';
  }
  function newAct(d) {
    if (d.type === 'blind') return { dev: d.id, cmd: 'down' };
    if (d.type === 'thermo') return { dev: d.id, target: d.target || 20 };
    if (d.type === 'dimmer') return { dev: d.id, level: d.on ? d.level || 50 : 0 };
    return { dev: d.id, on: !d.on };
  }
  function setAct(a, k, v) {
    if (k === 'cmd') { delete a.cmd; delete a.pos; if (v === 'pos') a.pos = 50; else a.cmd = v; }
    else if (k === 'tmode') { const val = a.min != null ? a.min : a.target != null ? a.target : 20; delete a.min; delete a.target; a[v] = val; }
    else if (k === 'on') {
      if (typeOf(a) === 'dimmer') { delete a.on; a.level = v === '0' ? 0 : (a.level > 0 ? a.level : 100); }
      else { a.on = v === '1'; if (!a.on) delete a.level; }
    }
  }

  /* ---------------------------------------------------------------- Bearbeiten: Fenster */
  function dlg(title, body, foot) {
    $$('#au-dlg').forEach(m => m.remove());
    const d = document.createElement('div'); d.className = 'modal-backdrop'; d.id = 'au-dlg';
    d.innerHTML = '<div class="modal au-modal" role="dialog" aria-modal="true" aria-labelledby="au-dlg-t"><div class="modal-head"><h3 id="au-dlg-t">' + title + '</h3><button class="icon-btn" type="button" data-au="close" aria-label="Schließen">' + ico('x') + '</button></div>' +
      '<div class="modal-body stack" id="au-dlg-b">' + body + '</div><p class="form-error" role="alert" hidden style="margin:0 24px"></p><div class="modal-foot">' + foot + '</div></div>';
    d.addEventListener('click', e => { if (e.target === d) close(); });
    document.body.appendChild(d);
    const f = d.querySelector('input'); if (f) f.focus();
  }
  function close() { $$('#au-dlg').forEach(m => m.remove()); AU.ed = null; }
  const dlgErr = m => { const p = $('#au-dlg .form-error'); if (p) { p.textContent = m; p.hidden = !m; } };
  function redraw() { const b = $('#au-dlg-b'); if (!b) return; const y = b.scrollTop; b.innerHTML = AU.ed.kind === 'rule' ? ruleBody() : AU.ed.kind === 'heat' ? heatBody() : sceneBody(); b.scrollTop = y; }

  function ruleBody() {
    const o = AU.ed.o, w = o.when, sun = w.k === 'sunrise' || w.k === 'sunset', pres = AU.d.presence;
    const seg = (key, list, cur) => '<div class="segmented seg-wrap">' + list.map(x => '<button class="segmented-item" type="button" data-au="r-set" data-k="' + key + '" data-v="' + x[0] + '"' + (x[0] === cur ? ' aria-pressed="true"' : '') + '>' + x[1] + '</button>').join('') + '</div>';
    return '<div class="field"><label class="label" for="au-name">Name</label><input class="input" id="au-name" data-au="r-name" maxlength="60" value="' + esc(o.name) + '" placeholder="z. B. Rollläden abends"></div>' +
      '<div class="au-step"><span class="au-n">1</span><div class="grow stack"><b>Wann</b>' + seg('k', WHEN.filter(x => (x[0] === 'rh' ? rhApps().length > 0 : pres || (x[0] !== 'away' && x[0] !== 'home')) || x[0] === w.k), w.k) +
      (w.k === 'rh' ? '<div class="grid-2"><div class="field"><label class="label" for="au-rhev">Ereignis</label><select class="input" id="au-rhev" data-au="r-rhev">' + RH_EV.map(x => '<option value="' + x[0] + '"' + (x[0] === (w.ev || 'end') ? ' selected' : '') + '>' + x[1] + '</option>').join('') + '</select></div>' +
        '<div class="field"><label class="label" for="au-rhkid">Kind</label><select class="input" id="au-rhkid" data-au="r-rhkid"><option value="">alle Kinder</option>' +
        rhApps().flatMap(a => a.kids.map(k => '<option value="' + esc(k.name) + '"' + (k.name === w.child ? ' selected' : '') + '>' + esc(k.display) + (rhApps().length > 1 ? ' (' + esc(a.name) + ')' : '') + '</option>')).join('') +
        (w.child && !rhApps().some(a => a.kids.some(k => k.name === w.child)) ? '<option value="' + esc(w.child) + '" selected>' + esc(w.child) + '</option>' : '') + '</select></div></div>' +
        '<p class="hint">' + ({ req: 'Löst aus, sobald ein Kind in RetroHub um mehr Zeit bittet.', start: 'Löst aus, sobald ein Kind ein Spiel startet.' }[w.ev] || 'Löst aus, wenn die Spielzeit erreicht oder das Zeitfenster vorbei ist – nicht bei einer Sperre aus HomeHub.') + ' Höchstens einmal in 10 Minuten je Kind; HomeHub fragt RetroHub jede Minute.</p>' : '') +
      (w.k === 'time' ? '<div class="field"><label class="label" for="au-at">Uhrzeit</label><input class="input au-time" id="au-at" type="time" data-au="r-at" value="' + esc(w.at || '07:00') + '"></div>' : '') +
      (sun ? '<div class="grid-2"><div class="field"><label class="label" for="au-off">Versatz in Minuten (− vorher, + nachher)</label><input class="input" id="au-off" type="number" min="-240" max="240" step="5" data-au="r-off" value="' + (w.off || 0) + '"></div>' +
        '<div class="field"><label class="label">frühestens · spätestens</label><div class="au-pair"><input class="input au-time" type="time" data-au="r-min" value="' + esc(w.min || '') + '" aria-label="frühestens"><span>–</span><input class="input au-time" type="time" data-au="r-max" value="' + esc(w.max || '') + '" aria-label="spätestens"></div></div></div>' +
        (AU.d.loc ? '' : '<p class="hint" style="color:var(--warn-text,inherit)">Standort fehlt noch – ohne ihn läuft diese Regel nicht.</p>') : '') +
      (w.k === 'away' || w.k === 'home' ? '<p class="hint">Löst aus, sobald laut Anwesenheit ' + (w.k === 'away' ? 'niemand mehr zu Hause ist' : 'wieder jemand nach Hause kommt') + '.</p>' : '') +
      '<div class="au-days">' + DAYS.map((d, i) => '<button class="au-chip" type="button" data-au="r-day" data-v="' + (i + 1) + '"' + (o.days.includes(i + 1) ? ' aria-pressed="true"' : '') + '>' + d + '</button>').join('') + '</div></div></div>' +
      '<div class="au-step"><span class="au-n">2</span><div class="grow stack"><b>Was</b>' +
      '<div class="field"><label class="label" for="au-scene">Szene</label><select class="input" id="au-scene" data-au="r-scene"><option value="">keine – nur die Geräte unten</option>' + AU.d.scenes.map(s => '<option value="' + esc(s.id) + '"' + (s.id === o.scene ? ' selected' : '') + '>' + esc(s.name) + '</option>').join('') + '</select></div>' +
      o.acts.map(actRow).join('') + addHtml() + '</div></div>' +
      '<div class="au-step"><span class="au-n">3</span><div class="grow stack"><b>Nur wenn</b>' +
      (pres ? seg('who', [['any', 'immer'], ['home', 'jemand zu Hause'], ['away', 'niemand zu Hause']], o.cond.who) : '<p class="hint">Bedingungen zur Anwesenheit gibt es, sobald die Anwesenheit eingerichtet ist (Einstellungen › Anwesenheit).</p>') +
      '<div class="setting-row"><div class="grow"><b>Nicht an Feiertagen</b><small>' + (AU.d.holidays ? 'Feiertage Niedersachsen' : 'Feiertage sind ausgeschaltet') + '</small></div><label class="switch"><input type="checkbox" data-au="r-hol"' + (o.cond.hol ? ' checked' : '') + '><span class="switch-track"></span><span class="sr-only">Nicht an Feiertagen</span></label></div>' +
      '<div class="setting-row"><div class="grow"><b>Nicht im Urlaub</b><small>im Urlaubszeitraum aussetzen</small></div><label class="switch"><input type="checkbox" data-au="r-vac"' + (o.cond.vac !== false ? ' checked' : '') + '><span class="switch-track"></span><span class="sr-only">Nicht im Urlaub</span></label></div>' +
      '<div class="field"><label class="label" for="au-until">Nur bis (leer = immer)</label><input class="input au-date" id="au-until" type="date" data-au="r-until" value="' + esc(o.until || '') + '"></div></div></div>';
  }
  function sceneBody() {
    const o = AU.ed.o;
    return '<div class="grid-2"><div class="field"><label class="label" for="au-name">Name</label><input class="input" id="au-name" data-au="s-name" maxlength="40" value="' + esc(o.name) + '" placeholder="z. B. Filmabend"></div>' +
      '<div class="field"><span class="label">Symbol</span><div class="au-icons">' + ICONS.map(i => '<button class="icon-btn" type="button" data-au="s-icon" data-v="' + i + '"' + (o.icon === i ? ' aria-pressed="true"' : '') + ' aria-label="Symbol ' + i + '">' + ico(i) + '</button>').join('') + '</div></div></div>' +
      '<div class="kicker">Geräte</div>' + (o.acts.length ? o.acts.map(actRow).join('') : '<p class="card-sub">Noch keine Geräte.</p>') + addHtml() +
      (o.acts.some(a => a.dev) ? '<div><button class="btn btn-ghost btn-sm" type="button" data-au="s-capture">' + svg('refresh') + 'Aktuellen Zustand übernehmen</button></div>' : '') +
      '<div class="setting-row"><div class="grow"><b>Am Tablet und auf der Haus-Seite zeigen</b><small>höchstens 4 Szenen</small></div><label class="switch"><input type="checkbox" data-au="s-tablet"' + (o.tablet ? ' checked' : '') + '><span class="switch-track"></span><span class="sr-only">Am Tablet zeigen</span></label></div>' +
      '<p class="hint">Auslösen darf jeder mit Schaltrecht – geschaltet werden nur Geräte in den eigenen Räumen.</p>';
  }
  function openRule(id) {
    const r = id && AU.d.rules.find(x => x.id === id);
    AU.ed = { kind: 'rule', id: r ? r.id : 'neu', o: r ? JSON.parse(JSON.stringify({ name: r.name, on: r.on, when: r.when, days: r.days, cond: r.cond, until: r.until, scene: r.scene, acts: r.acts })) :
      { name: '', on: true, when: { k: 'time', at: '07:00', off: 0, min: '', max: '' }, days: [1, 2, 3, 4, 5, 6, 7], cond: { who: 'any', hol: false, vac: true }, until: '', scene: '', acts: [] } };
    dlg(r ? 'Regel bearbeiten' : 'Neue Regel', ruleBody(), (r ? '<button class="btn btn-danger-soft" type="button" data-au="r-del">Löschen</button>' : '') + '<span class="grow"></span>' +
      (r ? '<button class="btn btn-secondary" type="button" data-au="r-test">' + svg('play') + 'Jetzt testen</button>' : '') + '<button class="btn btn-primary" type="button" data-au="r-save">Speichern</button>');
  }
  function openScene(id) {
    const s = id && AU.d.scenes.find(x => x.id === id);
    AU.ed = { kind: 'scene', id: s ? s.id : 'neu', o: s ? JSON.parse(JSON.stringify({ name: s.name, icon: s.icon, tablet: s.tablet, acts: s.acts })) : { name: '', icon: 'play', tablet: false, acts: [] } };
    dlg(s ? 'Szene „' + esc(s.name) + '“' : 'Neue Szene', sceneBody(), (s ? '<button class="btn btn-danger-soft" type="button" data-au="s-del">Löschen</button>' : '') + '<span class="grow"></span>' +
      '<button class="btn btn-secondary" type="button" data-au="s-try">' + svg('play') + 'Speichern und ausprobieren</button><button class="btn btn-primary" type="button" data-au="s-save">Speichern</button>');
  }
  async function saveEd(run) {
    const e = AU.ed; if (!e) return;
    dlgErr('');
    try {
      const path = e.kind === 'rule' ? '/api/admin/auto/rules/' : '/api/admin/auto/scenes/';
      const r = await api('PUT', path + encodeURIComponent(e.id), e.o);
      const id = e.kind === 'rule' ? r.rule.id : r.scene.id, name = e.o.name;
      close();
      if (run) { const x = await api('POST', '/api/auto/scenes/' + encodeURIComponent(id) + '/run', { via: innerWidth <= 760 ? 'Handy' : 'PC' }); toast('„' + name + '“ gespeichert und ausgeführt (' + x.done + ' Geräte).'); }
      else toast('„' + name + '“ gespeichert.');
      await load();
    } catch (err) { dlgErr(err.message); }
  }
  async function delEd() {
    const e = AU.ed; if (!e) return;
    if (!confirm('„' + (e.o.name || 'Ohne Namen') + '“ wirklich löschen?')) return;
    try { await api('DELETE', (e.kind === 'rule' ? '/api/admin/auto/rules/' : '/api/admin/auto/scenes/') + encodeURIComponent(e.id)); close(); toast('Gelöscht.'); await load(); }
    catch (err) { dlgErr(err.message); }
  }

  /* ---------------------------------------------------------------- Ereignisse */
  document.addEventListener('click', async e => {
    const el = e.target.closest('[data-au]'); if (!el) return;
    const k = el.dataset.au, id = el.dataset.id, ed = AU.ed, i = +el.dataset.i;
    if (k === 'close') close();
    else if (k === 'rule-new') openRule('');
    else if (k === 'rule-edit') openRule(id);
    else if (k === 'scene-new') openScene('');
    else if (k === 'scene-edit') openScene(id);
    else if (k === 'scene-run') {
      const s = AU.d.scenes.find(x => x.id === id); el.setAttribute('aria-busy', 'true'); el.disabled = true;
      try { const r = await api('POST', '/api/auto/scenes/' + encodeURIComponent(id) + '/run', { via: innerWidth <= 760 ? 'Handy' : 'PC' }); toast('„' + s.name + '“ ausgeführt (' + r.done + (r.done === 1 ? ' Gerät' : ' Geräte') + (r.errs.length ? ', ' + r.errs.length + ' Fehler' : '') + ').', !!r.errs.length); }
      catch (err) { toast(err.message, true); }
      el.removeAttribute('aria-busy'); el.disabled = false;
    }
    else if (k === 'pause') { try { await api('PUT', '/api/admin/auto', { paused: !AU.d.paused }); await load(); } catch (err) { toast(err.message, true); } }
    else if (k === 'unskip') { try { await api('POST', '/api/auto/skip', { on: false }); await load(); } catch (err) { toast(err.message, true); } }
    else if (k === 'heat-edit') openHeat();
    else if (k === 'away-cancel') { try { await api('POST', '/api/auto/away/cancel', {}); toast('Abgebrochen – es bleibt alles, wie es ist.'); await load(); } catch (err) { toast(err.message, true); } }
    else if (k === 'vac-room') el.setAttribute('aria-pressed', el.getAttribute('aria-pressed') === 'true' ? 'false' : 'true');
    else if (k === 'vac-save' || k === 'vac-clear') {
      const clr = k === 'vac-clear', vac = clr ? { from: '', to: '', sim: false, rooms: [] } : { from: $('#au-vf').value, to: $('#au-vt').value, sim: $('#au-vsim').checked, rooms: $$('#au-vrooms [aria-pressed=true]').map(b => b.dataset.v) };
      if (!clr && (!vac.from) !== (!vac.to)) return toast('Bitte Anfang und Ende angeben.', true);
      try { await api('PUT', '/api/admin/auto/away', { vac }); toast(clr ? 'Urlaub gelöscht.' : 'Urlaub gespeichert.'); await load(); } catch (err) { toast(err.message, true); }
    }
    else if (k === 'loc-save') {
      const lat = $('#au-lat').value.trim(), lon = $('#au-lon').value.trim();
      try { await api('PUT', '/api/admin/auto', Object.assign({ holidays: $('#au-hol').value }, lat || lon ? { loc: { lat, lon } } : { loc: null })); toast('Standort gespeichert.'); await load(); }
      catch (err) { toast(err.message, true); }
    }
    else if (!ed) return;
    else if (k === 'h-mode') { const o = ed.o; o.rooms[o.sel] = el.dataset.v === 'off' ? 'off' : el.dataset.v === 'own' ? JSON.parse(JSON.stringify(o.base)) : undefined; if (o.rooms[o.sel] === undefined) delete o.rooms[o.sel]; redraw(); }
    else if (k === 'h-add') { const w = heatWeek(), d = w[+el.dataset.d], last = d.length ? d[d.length - 1][1] : 360; const f = Math.min(last + 60, 1380); d.push([f, Math.min(f + 120, 1440)]); redraw(); }
    else if (k === 'h-del') { heatWeek()[+el.dataset.d].splice(+el.dataset.j, 1); redraw(); }
    else if (k === 'h-copy') { const w = heatWeek(); for (let n = 1; n < 5; n++) w[n] = JSON.parse(JSON.stringify(w[0])); redraw(); }
    else if (k === 'h-save') {
      try { await api('PUT', '/api/admin/auto/heat', { eco: ed.o.eco, base: ed.o.base, rooms: ed.o.rooms }); close(); toast('Heizplan gespeichert.'); await load(); } catch (err) { dlgErr(err.message); }
    }
    else if (k === 'act-del') { ed.o.acts.splice(i, 1); redraw(); }
    else if (k === 'act-add-grp') { ed.o.acts.push({ grp: 'light', room: '', on: false }); redraw(); }
    else if (k === 'act-add-rh') { const app = rhApps().find(x => x.ctrl); if (app) ed.o.acts.push(el.dataset.v === 'lock' ? { rh: 'lock', app: app.id, until: '07:00' } : { rh: 'unlock', app: app.id }); redraw(); }
    else if (k === 'act-set') { setAct(ed.o.acts[i], el.dataset.k, el.dataset.v); redraw(); }
    else if (k === 'r-set') { if (el.dataset.k === 'k') { ed.o.when.k = el.dataset.v; if (el.dataset.v === 'time' && !ed.o.when.at) ed.o.when.at = '07:00'; } else ed.o.cond.who = el.dataset.v; redraw(); }
    else if (k === 'r-day') { const v = +el.dataset.v, l = ed.o.days; if (l.includes(v)) { if (l.length > 1) l.splice(l.indexOf(v), 1); } else l.push(v); l.sort(); redraw(); }
    else if (k === 's-icon') { ed.o.icon = el.dataset.v; redraw(); }
    else if (k === 's-capture') {
      try { const st = await api('GET', '/api/knx/state'); AU.devs = st.devices || AU.devs; } catch (err) { /* letzter Stand */ }
      ed.o.acts = ed.o.acts.map(a => { if (!a.dev) return a; const d = devById(a.dev); if (!d) return a; const n = newAct(d); if (d.type === 'light' || d.type === 'switch') n.on = !!d.on; if (d.type === 'blind') { delete n.cmd; n.pos = d.pos || 0; if (n.pos === 0) { delete n.pos; n.cmd = 'up'; } else if (n.pos === 100) { delete n.pos; n.cmd = 'down'; } } return n; });
      redraw(); toast('Zustand übernommen – Speichern nicht vergessen.');
    }
    else if (k === 'r-save' || k === 's-save') saveEd(false);
    else if (k === 's-try') saveEd(true);
    else if (k === 'r-del' || k === 's-del') delEd();
    else if (k === 'r-test') {
      try { const r = await api('POST', '/api/admin/auto/rules/' + encodeURIComponent(ed.id) + '/run', {}); toast('Test: ' + r.done + ' Geräte geschaltet' + (r.errs.length ? ', ' + r.errs.length + ' Fehler' : '') + '. Gespeichert wird erst mit „Speichern“.', !!r.errs.length); }
      catch (err) { dlgErr(err.message); }
    }
  });
  document.addEventListener('change', async e => {
    const el = e.target; if (!el.dataset || !el.dataset.au) return;
    const k = el.dataset.au, ed = AU.ed, i = +el.dataset.i;
    if (k === 'rule-on') {
      const r = AU.d.rules.find(x => x.id === el.dataset.id); if (!r) return;
      try { await api('PUT', '/api/admin/auto/rules/' + encodeURIComponent(r.id), Object.assign({}, r, { on: el.checked })); toast('„' + r.name + '“ ' + (el.checked ? 'an.' : 'aus.')); await load(); }
      catch (err) { el.checked = !el.checked; toast(err.message, true); }
      return;
    }
    if (k === 'heat-on') { try { await api('PUT', '/api/admin/auto/heat', { on: el.checked }); toast(el.checked ? 'Heizplan an.' : 'Heizplan aus – abgesenkte Räume gehen zurück auf Komfort.'); await load(); } catch (err) { el.checked = !el.checked; toast(err.message, true); } return; }
    if (k === 'away-on' || k === 'away-delay' || k === 'away-scene' || k === 'away-back' || k === 'away-dark') {
      const b = k === 'away-on' ? { on: el.checked } : k === 'away-delay' ? { delay: +el.value } : k === 'away-scene' ? { scene: el.value } : k === 'away-back' ? { back: el.value } : { backDark: el.checked };
      try { await api('PUT', '/api/admin/auto/away', b); toast('Gespeichert.'); await load(); } catch (err) { toast(err.message, true); }
      return;
    }
    if (!ed) return;
    if (k === 'h-sel') { ed.o.sel = el.value; redraw(); return; }
    if (k === 'h-eco') { ed.o.eco = +el.value; return; }
    if (k === 'h-t') { const v = toMin(el.value); if (v == null) return; const b = heatWeek()[+el.dataset.d][+el.dataset.j]; b[+el.dataset.e] = el.dataset.e === '1' && el.value === '23:59' ? 1440 : v; if (b[1] <= b[0]) b[1] = Math.min(b[0] + 15, 1440); heatWeek()[+el.dataset.d].sort((x, y) => x[0] - y[0]); redraw(); return; }
    if (k === 'r-vac') { ed.o.cond.vac = el.checked; return; }
    if (k === 'act-add-dev' && el.value) { const d = devById(el.value); if (d) ed.o.acts.push(newAct(d)); redraw(); }
    else if (k === 'act-grp') { const a = ed.o.acts[i]; ed.o.acts[i] = Object.assign({ grp: el.value, room: a.room }, el.value === 'blind' ? { cmd: 'down' } : el.value === 'thermo' ? { target: 20 } : el.value === 'dimmer' ? { level: 50 } : { on: false }); redraw(); }
    else if (k === 'act-room') ed.o.acts[i].room = el.value;
    else if (k === 'r-scene') { ed.o.scene = el.value; }
    else if (k === 'r-hol') ed.o.cond.hol = el.checked;
    else if (k === 's-tablet') ed.o.tablet = el.checked;
    else if (k === 'r-until') ed.o.until = el.value;
    else if (k === 'r-rhev') { ed.o.when.ev = el.value; redraw(); }
    else if (k === 'r-rhkid') ed.o.when.child = el.value;
    else if (k === 'act-rh-until') ed.o.acts[i].until = el.value;
  });
  document.addEventListener('input', e => {
    const el = e.target, ed = AU.ed; if (!el.dataset || !el.dataset.au || !ed) return;
    const k = el.dataset.au, i = +el.dataset.i;
    if (k === 'r-name' || k === 's-name') ed.o.name = el.value;
    else if (k === 'r-at') ed.o.when.at = el.value;
    else if (k === 'r-off') ed.o.when.off = +el.value || 0;
    else if (k === 'r-min') ed.o.when.min = el.value;
    else if (k === 'r-max') ed.o.when.max = el.value;
    else if (k === 'act-num') { const a = ed.o.acts[i], v = el.value === '' ? null : +el.value; if (v == null) delete a[el.dataset.k]; else a[el.dataset.k] = v; }
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && $('#au-dlg')) close(); });

  function pageAuto(main) {
    if (!H.hasKnx()) { main.innerHTML = H.topbar('Automatik') + '<main class="content"><div class="empty" style="margin-top:24px"><h3>Kein Zugriff auf das Haus</h3><p>Ein Admin kann dir Räume freigeben.</p></div></main>'; return; }
    AU.d = null; AU.err = ''; AU.devs = []; AU.ed = null;
    main.innerHTML = H.topbar('Automatik') + '<main class="content" id="au-body"></main>';
    paint(); load();
    /* Nach jeder Schaltung oder Regeländerung meldet der Server „knx“: Ablauf neu holen (höchstens alle 5 s) */
    let t = 0;
    S.onKnx = () => { if (Date.now() - t > 5000 && !AU.ed) { t = Date.now(); api('GET', '/api/auto').then(d => { AU.d = d; paint(); }).catch(() => {}); } };
    const iv = setInterval(() => { if (!document.hidden && !AU.ed) paint(); }, 60000);
    S.leave = () => { S.onKnx = null; clearInterval(iv); close(); };
  }
  H.PAGES.automatik = pageAuto;
})();
