/* HomeHub „Statuslicht“ – Haus (KNX) und Tablet-Ansicht.
   Nutzt die Schnittstelle window.HH aus app.js. Daten: /api/knx/state, Schalten: /api/knx/set, /api/knx/cmd.
   Bis zu den Server-Sent Events (Phase 4) wird der Zustand auf diesen Seiten alle 4 s abgefragt. */
'use strict';
(function () {
  const H = window.HH, { S, $, $$, esc, ico, svg, api, toast } = H;

  /* ================================================================ Daten */
  const K = { devs: [], ok: false, err: '', sceneRooms: {}, local: {}, timer: null, last: {} };
  const rooms = () => (S.me && S.me.knx && S.me.knx.rooms) || [];
  const canCtl = () => !!S.me && S.me.user.knx === 'control';
  const isLight = d => d.type === 'light' || d.type === 'dimmer';
  /* Temperatur: Heizungsregler (thermo) oder Fühler (sensor, °C); veraltete Fühlerwerte zählen nicht */
  const isTemp = d => d.type === 'thermo' || (d.type === 'sensor' && d.unit !== 'lx');
  const tempOk = d => isTemp(d) && d.cur != null && !d.stale;
  const roomDevs = id => K.devs.filter(d => d.room === id);
  /* Zustand unbekannt: keine Status-Adresse oder keine Antwort vom Aktor (Server: nofb) */
  const noFb = d => d.nofb != null ? !!d.nofb : !d.status;
  const unkText = d => d.status ? 'Keine Rückmeldung vom Aktor' : 'Ohne Rückmeldung';
  const fmt = (v, n) => (v == null || isNaN(v) ? '–' : Number(v).toFixed(n == null ? 1 : n).replace('.', ','));
  const locked = () => {
    if (!K.ok) return true;
    return !!(S.sl && S.sl.reasons.some(r => r.kind === 'knx' && !r.paused));
  };

  function apply(st) {
    const now = Date.now();
    /* Gerade selbst geschaltete Geräte kurz nicht überschreiben (Rückmeldung kommt verzögert) */
    K.devs = (st.devices || []).map(d => { const l = K.local[d.id]; return l && now - l.ts < 3500 ? Object.assign(d, l.v) : d; });
    K.ok = !!st.ok; K.err = st.err || ''; K.scenes = st.scenes || []; K.auto = st.auto || null;
    K.pres = st.presence || null;
    S.knx = st;
  }
  async function load() {
    try { apply(await api('GET', '/api/knx/state')); return true; }
    catch (e) { if (e.status === 401) H.route(); return false; }
  }
  /* Live über /api/events (S.onKnx); Abfrage alle 4 s nur ohne Live-Verbindung */
  function startPoll(paint) {
    stopPoll();
    S.onKnx = st => { apply(st); if (!busy()) paint(); };
    K.timer = setInterval(async () => { if (S.live || document.hidden || busy()) return; if (await load()) paint(); }, 4000);
  }
  function stopPoll() { clearInterval(K.timer); K.timer = null; S.onKnx = null; }
  /* Während ein Regler bewegt wird, nicht neu zeichnen */
  const busy = () => { const a = document.activeElement; return !!a && a.classList && a.classList.contains('slider') && a.dataset.dragging === '1'; };

  function remember(id, v) { K.local[id] = { ts: Date.now(), v: Object.assign((K.local[id] && K.local[id].v) || {}, v) }; const d = K.devs.find(x => x.id === id); if (d) Object.assign(d, v); }
  /* Herkunft fürs Protokoll; tag fasst Sammelaktionen (Szene, „Alle aus“) zu einem Eintrag zusammen */
  const via = () => $('#tablet') ? 'Tablet' : innerWidth <= 760 ? 'Handy' : 'PC';
  const newTag = label => ({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), label });
  async function set(changes, tag) {
    for (const c of changes) { const v = Object.assign({}, c); delete v.id; remember(c.id, v); }
    try { await api('POST', '/api/knx/set', { changes, via: via(), tag }); }
    catch (e) { toast(e.message, true); K.local = {}; await load(); }
  }
  async function cmd(id, c, tag) {
    if (c !== 'stop') remember(id, { pos: c === 'down' ? 100 : 0 });
    try { await api('POST', '/api/knx/cmd', { id, cmd: c, via: via(), tag }); }
    catch (e) { toast(e.message, true); K.local = {}; await load(); }
  }

  /* ================================================================ Szenen (wie im bisherigen Portal) */
  /* Eigene Szenen vom Server (seit 2.17.0, auto.js); am Tablet und auf der Haus-Seite höchstens 4 */
  const scenes = () => K.scenes || [];
  const tabScenes = () => scenes().filter(s => s.tablet).slice(0, 4);
  async function runScene(id, btn) {
    const sc = scenes().find(s => s.id === id);
    if (!sc) {   /* „Alle aus“ ohne gleichnamige Szene: Lichter direkt ausschalten */
      const ch = K.devs.filter(d => isLight(d) && d.on).map(d => ({ id: d.id, on: false }));
      if (ch.length) await set(ch, newTag('Alle Lichter aus'));
      paintAll(); return;
    }
    if (btn) { btn.setAttribute('aria-busy', 'true'); btn.disabled = true; }
    try {
      const r = await api('POST', '/api/auto/scenes/' + encodeURIComponent(id) + '/run', { via: via() });
      toast('„' + sc.name + '“ ausgeführt (' + r.done + (r.done === 1 ? ' Gerät' : ' Geräte') + (r.errs.length ? ', ' + r.errs.length + ' Fehler: ' + r.errs[0] : '') + ').', !!r.errs.length);
      if (btn) { btn.setAttribute('aria-pressed', 'true'); setTimeout(() => btn.setAttribute('aria-pressed', 'false'), 4000); }
    } catch (e) { toast(e.message, true); }
    finally { if (btn) { btn.removeAttribute('aria-busy'); btn.disabled = false; } }
    await load(); paintAll();
  }
  /* Nächste Schaltungen der Automatik in der Tablet-Kopfzeile, „Heute aussetzen“ */
  function autoChipHtml() {
    const a = K.auto; if (!a || a.paused || !canCtl()) return '';
    if (a.skip) return '<span class="t-sum au-tsum">' + svg('timer') + '<span>Automatik heute ausgesetzt</span><button class="au-tsum-btn" type="button" data-k="auto-skip" data-id="0">Wieder an</button></span>';
    if (!a.next || !a.next.length) return '';
    return '<span class="t-sum au-tsum">' + svg('timer') + '<span>' + a.next.map(x => '<b>' + esc(x.at) + '</b> ' + esc(x.name)).join(' · ') + '</span><button class="au-tsum-btn" type="button" data-k="auto-skip" data-id="1">Heute aussetzen</button></span>';
  }
  async function autoSkip(on) {
    try { await api('POST', '/api/auto/skip', { on, via: via() }); toast(on ? 'Automatik für heute ausgesetzt. Ab morgen läuft sie wieder.' : 'Automatik läuft heute wieder.'); }
    catch (e) { toast(e.message, true); }
    await load(); paintAll();
  }
  /* Raumlicht gesammelt schalten */
  const roomName = id => (rooms().find(r => r.id === id) || { name: id }).name;
  function roomLights(id, on) { const ch = roomDevs(id).filter(isLight).map(d => ({ id: d.id, on })); if (ch.length) set(ch, ch.length > 1 ? newTag('Licht ' + roomName(id) + (on ? ' an' : ' aus')) : undefined).then(paintAll); paintAll(); }

  /* ================================================================ Kennzahlen */
  function stats(list) {
    const lights = list.filter(d => isLight(d) && d.on), litRooms = new Set(lights.map(d => d.room));
    const th = list.filter(tempOk);
    const bl = list.filter(d => d.type === 'blind' && !noFb(d));
    return { lights: lights.length, litRooms: litRooms.size, avg: th.length ? th.reduce((s, d) => s + d.cur, 0) / th.length : null,
      blinds: bl.length, open: bl.filter(d => (d.pos || 0) < 100).length };
  }
  function roomTemp(id) { const ds = roomDevs(id); return ds.find(d => d.type === 'thermo') || ds.find(tempOk) || ds.find(isTemp) || null; }
  function roomSub(id) {
    const ds = roomDevs(id), on = ds.filter(d => isLight(d) && d.on), t = roomTemp(id), parts = [];
    if (ds.some(isLight)) parts.push(on.length === 0 ? 'Licht aus' : on.length === 1 ? on[0].name + ' an' : on.length + ' Lichter an');
    const bl = ds.filter(d => d.type === 'blind' && !noFb(d)), zu = bl.filter(d => (d.pos || 0) >= 100).length;
    if (bl.length) parts.push(zu === 0 ? (bl.length > 1 ? 'Rollläden offen' : 'Rollladen offen') : zu === bl.length ? (bl.length > 1 ? 'Rollläden zu' : 'Rollladen zu') : zu + ' von ' + bl.length + ' Rollläden zu');
    if (t && t.type === 'thermo') parts.push('Soll ' + fmt(t.target) + ' °C');
    else if (t && t.setpoint != null) parts.push('Soll ' + fmt(t.setpoint) + ' °C');
    const unk = ds.filter(noFb).length;
    return esc(parts.join(' · ') || ds.length + ' Geräte') + (unk ? ' · <span class="warn-note">' + ico('warn') + unk + ' unbekannt</span>' : '');
  }

  /* ================================================================ Haus-Seite */
  const V = { room: 'all', type: 'all', open: null };
  const TYPE_OF = { light: 'light', dimmer: 'light', switch: 'light', blind: 'blind', thermo: 'thermo', sensor: 'thermo' };
  const KICK = { light: 'Licht', switch: 'Steckdosen', blind: 'Rollladen', thermo: 'Heizung', sensor: 'Fühler' };
  /* Gruppen im Raum: Steckdosen getrennt vom Licht (im Filter zählen sie weiter zu „Licht“) */
  const groupOf = d => d.type === 'switch' || d.type === 'sensor' ? d.type : TYPE_OF[d.type];
  function switchHtml(d, label) {
    return '<label class="switch switch-warm"' + (canCtl() ? '' : ' title="Kein Steuerrecht"') + '><input type="checkbox" data-k="on" data-id="' + esc(d.id) + '"' + (d.on ? ' checked' : '') +
      (canCtl() ? '' : ' disabled') + ' aria-label="' + esc(label || d.name) + '"><span class="switch-track"></span></label>';
  }
  function devHtml(d) {
    const dis = canCtl() ? '' : ' disabled';
    if (d.type === 'light' || d.type === 'switch') {
      if (noFb(d) && canCtl()) return '<div class="control-row"><span class="control-icon is-unknown" title="' + unkText(d) + '">' + ico(d.type === 'switch' ? 'power' : 'bulb') + '</span>' +
        '<span><span class="dev-name">' + esc(d.name) + '</span><span class="dev-sub dev-unk">Status unbekannt · ' + unkText(d) + '</span></span>' +
        '<span class="unknown-btns"><button class="btn btn-secondary btn-sm" type="button" data-k="set-on" data-id="' + esc(d.id) + '" aria-label="' + esc(d.name) + ' einschalten">Ein</button>' +
        '<button class="btn btn-secondary btn-sm" type="button" data-k="set-off" data-id="' + esc(d.id) + '" aria-label="' + esc(d.name) + ' ausschalten">Aus</button></span></div>';
      return '<div class="control-row"><span class="control-icon' + (d.on ? ' is-on' : '') + '">' + ico(d.type === 'switch' ? 'power' : 'bulb') + '</span>' +
        '<span><span class="dev-name">' + esc(d.name) + '</span><span class="dev-sub">' + (d.type === 'switch' ? 'Steckdose' : 'Schalter') + ' · ' + (d.on ? 'an' : 'aus') + '</span></span>' +
        '<span class="dev-end">' + switchHtml(d) + '</span></div>';
    }
    if (d.type === 'dimmer') {
      const lv = d.on ? d.level : 0;
      return '<div class="control-row"><span class="control-icon' + (d.on ? ' is-on' : '') + '">' + ico('bulb') + '</span>' +
        '<span><span class="dev-name">' + esc(d.name) + '</span><span class="dev-sub">Dimmer' + (noFb(d) ? ' · <span class="dev-unk">' + unkText(d) + '</span>' : '') + '</span></span>' +
        '<span class="dev-end"><span class="control-value" id="v-' + esc(d.id) + '">' + lv + ' %</span>' + switchHtml(d) + '</span>' +
        '<input type="range" class="slider slider-light" min="0" max="100" value="' + lv + '" style="--val:' + lv + '%" data-k="level" data-id="' + esc(d.id) + '" data-out="v-' + esc(d.id) + '"' + dis + ' aria-label="' + esc(d.name) + ' Helligkeit"></div>';
    }
    if (d.type === 'blind') {
      const p = d.pos || 0, caps = d.caps || {}, unk = noFb(d);
      return '<div class="control-row"><span class="control-icon' + (unk ? ' is-unknown' : '') + '"' + (unk ? ' title="' + unkText(d) + '"' : '') + '>' + ico('blind') + '</span>' +
        '<span><span class="dev-name">' + esc(d.name) + '</span><span class="dev-sub' + (unk ? ' dev-unk' : '') + '">' + (unk ? 'Position unbekannt · ' + unkText(d) : p >= 100 ? 'geschlossen' : p <= 0 ? 'offen' : 'zu ' + p + ' %') + '</span></span>' +
        '<span class="control-value" id="v-' + esc(d.id) + '">' + (unk ? '–' : p + ' %') + '</span>' +
        (canCtl() ? '<div class="blind-btns"><button class="btn btn-secondary btn-sm btn-up" type="button" data-k="up" data-id="' + esc(d.id) + '" aria-label="' + esc(d.name) + ' öffnen">' + svg('down') + 'Auf</button>' +
          '<button class="btn btn-secondary btn-sm" type="button" data-k="stop" data-id="' + esc(d.id) + '"' + (caps.stop ? '' : ' disabled title="Keine Stopp-Adresse eingetragen"') + ' aria-label="' + esc(d.name) + ' stoppen">Stopp</button>' +
          '<button class="btn btn-secondary btn-sm" type="button" data-k="down" data-id="' + esc(d.id) + '" aria-label="' + esc(d.name) + ' schließen">' + svg('down') + 'Ab</button></div>' : '') +
        (caps.pos ? '<input type="range" class="slider slider-shade" min="0" max="100" value="' + p + '" style="--val:' + p + '%" data-k="pos" data-id="' + esc(d.id) + '" data-out="v-' + esc(d.id) + '"' + dis + ' aria-label="' + esc(d.name) + ' Position (100 % = zu)">' : '') + '</div>';
    }
    if (d.type === 'sensor') {
      const lx = d.unit === 'lx', v = d.cur == null ? '–' : lx ? Math.round(d.cur).toLocaleString('de-DE') + ' lx' : fmt(d.cur) + ' °C';
      const sub = d.cur == null ? 'noch kein Wert' : d.stale ? 'Wert veraltet' : lx ? 'Helligkeit' : d.setpoint != null ? 'Temperatur · Soll ' + fmt(d.setpoint) + ' °C' : 'Temperatur';
      return '<div class="control-row"><span class="control-icon' + (d.cur == null || d.stale ? ' is-unknown' : '') + '">' + ico(lx ? 'sun' : 'thermo') + '</span>' +
        '<span><span class="dev-name">' + esc(d.name) + '</span><span class="dev-sub' + (d.cur == null || d.stale ? ' dev-unk' : '') + '">' + sub + '</span></span>' +
        '<span class="control-value sensor-value">' + v + '</span></div>';
    }
    if (d.type === 'thermo') {
      const heat = d.cur != null && d.target > d.cur + 0.2, lo = d.min || 12, hi = d.max || 26;
      /* Grenze: vom Aktor gekappt (limit) oder Bereich von HomeHub (12–26 °C) */
      const noUp = d.limit === 'up' || d.target >= hi, noDown = d.limit === 'down' || d.target <= lo;
      const note = d.limit === 'up' ? 'Wärmer lässt der Heizungsaktor nicht zu (größte Verschiebung erreicht).' : d.limit === 'down' ? 'Kälter lässt der Heizungsaktor nicht zu (größte Verschiebung erreicht).' : '';
      return '<div class="control-row"><span class="control-icon">' + ico('thermo') + '</span>' +
        '<span><span class="dev-name">' + esc(d.name) + '</span><span class="dev-sub' + (heat ? ' heat-state' : '') + '">' + (heat ? 'Heizt auf ' + fmt(d.target) + ' °C' : 'Soll ' + fmt(d.target) + ' °C') + '</span></span><span></span>' +
        '<div class="thermo"><div class="thermo-ist"><b>' + fmt(d.cur) + ' °C</b><small>Ist</small></div>' +
        '<div class="stepper"><button class="stepper-btn" type="button" data-k="t-" data-id="' + esc(d.id) + '"' + (dis || (noDown ? ' disabled title="' + (d.limit === 'down' ? 'Grenze des Heizungsaktors' : 'HomeHub lässt höchstens ' + lo + '–' + hi + ' °C zu') + '"' : '')) + ' aria-label="Soll 0,5 Grad kälter">' + ico('minus') + '</button>' +
        '<output class="stepper-value"><b id="t-' + esc(d.id) + '">' + fmt(d.target) + '</b><small>Soll °C</small></output>' +
        '<button class="stepper-btn" type="button" data-k="t+" data-id="' + esc(d.id) + '"' + (dis || (noUp ? ' disabled title="' + (d.limit === 'up' ? 'Grenze des Heizungsaktors' : 'HomeHub lässt höchstens ' + lo + '–' + hi + ' °C zu') + '"' : '')) + ' aria-label="Soll 0,5 Grad wärmer">' + ico('plus') + '</button></div></div>' +
        (note ? '<p class="thermo-note" role="status">' + ico('info') + note + '</p>' : '') + '</div>';
    }
    return '';
  }
  /* Sammelknöpfe je Gruppe: Licht an/aus, Rollläden auf/ab (ab zwei Geräten) */
  function groupActs(room, k, list) {
    if (!canCtl() || list.length < 2) return '';
    const b = (act, label, extra) => '<button class="btn btn-ghost btn-sm" type="button" data-k="grp" data-id="' + esc(room) + '" data-act="' + act + '"' + (extra || '') + '>' + label + '</button>';
    if (k === 'light') return '<span class="grp-acts">' + (list.some(d => d.on) ? b('light-off', 'Alle aus') : b('light-on', 'Alle an')) + '</span>';
    if (k === 'blind') return '<span class="grp-acts">' + b('up', svg('down') + 'Alle auf', ' data-up') + b('down', svg('down') + 'Alle ab') + '</span>';
    return '';
  }
  function roomHtml(r) {
    let ds = roomDevs(r.id);
    if (V.type !== 'all') ds = ds.filter(d => TYPE_OF[d.type] === V.type);
    if (!ds.length) return '';
    const all = roomDevs(r.id), lit = all.some(d => isLight(d) && d.on), t = roomTemp(r.id);
    const open = V.type !== 'all' || V.room !== 'all' || (V.open ? V.open.has(r.id) : false);
    const lights = all.filter(isLight);
    const groups = {}; for (const d of ds) (groups[groupOf(d)] = groups[groupOf(d)] || []).push(d);
    const body = Object.keys(groups).length > 1 && ds.length > 3
      ? '<div class="room-devices">' + ['light', 'switch', 'blind', 'thermo', 'sensor'].filter(k => groups[k]).map(k => '<div class="dev-group"><div class="kicker dev-kicker"><span>' + KICK[k] + '</span>' + groupActs(r.id, k, groups[k]) + '</div><div class="dev-list">' + groups[k].map(devHtml).join('') + '</div></div>').join('') + '</div>'
      : '<div class="dev-list">' + ds.map(devHtml).join('') + '</div>';
    return '<article class="card room' + (lit ? ' is-lit' : '') + (open ? ' is-open' : '') + (V.room !== 'all' ? ' room-full' : open && ds.length > 3 ? ' room-wide' : '') + '" data-room="' + esc(r.id) + '"><div class="room-head">' +
      '<div class="room-main" data-k="toggle-room" data-id="' + esc(r.id) + '"><div class="room-name"><h3>' + esc(r.name) + '</h3><div class="room-sub"><i class="lamp-dot"></i><span class="room-sub-t">' + roomSub(r.id) + '</span></div></div>' +
      (t && t.cur != null && !t.stale ? '<div class="room-temp">' + fmt(t.cur) + '<small>°C</small></div>' : '') + '</div>' +
      (lights.length && canCtl() ? '<label class="switch switch-warm room-quick"><input type="checkbox" data-k="room-on" data-id="' + esc(r.id) + '"' + (lit ? ' checked' : '') + ' aria-label="Licht ' + esc(r.name) + '"><span class="switch-track"></span></label>' : '') +
      (V.room !== 'all' ? '<button class="icon-btn room-chev" type="button" data-k="toggle-room" data-id="' + esc(r.id) + '" aria-label="Zurück zu allen Räumen">' + ico('x') + '</button>'
        : '<button class="icon-btn room-chev room-more" type="button" data-k="toggle-room" data-id="' + esc(r.id) + '" aria-haspopup="dialog" aria-label="' + esc(r.name) + ': alle Geräte">' + ico('chev') + '</button>') + '</div>' +
      '<div class="room-body">' + body + '</div></article>';
  }
  function hausHtml() {
    const rs = rooms(), st = stats(K.devs), lock = locked(), knxR = S.sl && S.sl.reasons.find(r => r.kind === 'knx');
    if (!rs.length) {
      return '<div class="empty" style="margin-top:24px"><span class="empty-icon">' + ico('chip', 'ico') + '</span><h3>Noch keine Räume eingerichtet</h3>' +
        '<p>' + (H.isAdmin() ? 'Lege unter „KNX einrichten“ die Schnittstelle, Räume und Geräte an.' : 'Ein Admin muss Räume anlegen und für dich freigeben.') + '</p>' +
        (H.isAdmin() ? '<a class="btn btn-primary" href="#/knx">' + svg('gear') + 'KNX einrichten</a>' : '') + '</div>';
    }
    const tabs = [{ id: 'all', name: 'Alle Räume' }].concat(rs).map(r => '<button class="tabs-item" role="tab" type="button" data-k="room-filter" data-id="' + esc(r.id) + '" aria-selected="' + (V.room === r.id) + '">' + esc(r.name) + '</button>').join('');
    const segs = [['all', 'Alle'], ['light', 'Licht'], ['blind', 'Rollläden'], ['thermo', K.devs.some(d => d.type === 'thermo') ? 'Heizung' : 'Temperatur']].map(x => '<button class="segmented-item" type="button" data-k="type-filter" data-id="' + x[0] + '" aria-pressed="' + (V.type === x[0]) + '">' + x[1] + '</button>').join('');
    const shown = V.room === 'all' ? rs : rs.filter(r => r.id === V.room);
    const cards = shown.map(roomHtml).join('');
    return (lock ? '<div class="banner banner-err" role="alert"><span class="banner-icon">' + ico('err', 'ico') + '</span><div class="banner-text"><b>KNX-Verbindung gestört</b>' +
        '<div class="banner-sub">' + (knxR && knxR.since ? 'Das KNX-Gateway antwortet seit ' + esc(H.when(knxR.since)) + ' nicht. ' : 'Die KNX-Schnittstelle ist nicht verbunden. ') + 'Angezeigte Werte können veraltet sein, Schalten ist gerade nicht möglich.' + (K.err ? ' (' + esc(K.err) + ')' : '') + '</div></div>' +
        '<button class="btn btn-mood" type="button" data-act="recheck">' + svg('refresh') + 'Erneut prüfen</button></div>' : '') +
      '<div class="haus-top"><div class="page-head"><div><h2>Haus ' + (lock ? '<span class="pill pill-err"><i class="led led-err"></i>Keine Antwort</span>' : '<span class="pill pill-ok"><i class="led"></i>KNX verbunden</span>') +
      (canCtl() ? '' : ' <span class="pill pill-neutral">' + ico('eye') + 'Nur ansehen</span>') + '</h2>' +
      '<p>' + rs.length + (rs.length === 1 ? ' Raum' : ' Räume') + ' · ' + K.devs.length + ' Geräte · Stand <span class="num">' + H.hm(Date.now()) + '</span></p></div></div>' +
      '<div class="haus-stats"><div class="stat-grid"><div class="stat stat-lamp"><b>' + st.lights + '</b><small>Lichter an' + (st.litRooms ? ' · ' + st.litRooms + (st.litRooms === 1 ? ' Raum' : ' Räume') : '') + '</small></div>' +
      '<div class="stat"><b>' + (st.avg == null ? '–' : fmt(st.avg) + '°') + '</b><small>Ø Temperatur</small></div><div class="stat"><b>' + (st.blinds ? st.open + '/' + st.blinds : '–') + '</b><small>Rollläden offen</small></div></div></div>' +
      (canCtl() && tabScenes().length ? '<section class="haus-scenes" aria-label="Szenen"><div class="scenes scenes-4">' + tabScenes().map(s => '<button class="scene' + (s.icon === 'play' ? ' scene-film' : '') + '" type="button" data-k="scene" data-id="' + esc(s.id) + '" aria-pressed="false">' +
        '<span class="scene-icon">' + ico(s.icon, 'ico') + '</span><span class="scene-text"><b>' + esc(s.name) + '</b><small>' + esc(s.sub) + '</small></span><span class="tag">Aktiv</span></button>').join('') + '</div></section>' : '') + '</div>' +
      '<section class="section"><div class="room-filter"><div class="tabs hide-mobile" role="tablist" aria-label="Raum">' + tabs + '</div>' +
      '<div class="segmented" role="group" aria-label="Geräteart">' + segs + '</div></div>' +
      '<div class="rooms">' + (cards || '<div class="empty" style="grid-column:1/-1"><h3>Keine passenden Geräte</h3><p>Ändere den Filter oben.</p></div>') + '</div></section>' +
      (canCtl() ? '' : '<p class="card-sub" style="margin-top:16px">Du siehst Räume und Werte, kannst aber nichts schalten. Rechte vergibt ein Admin unter „Benutzer und Rechte“.</p>');
  }
  function paintHaus() {
    const el = $('#haus-body'); if (!el) return;
    el.classList.toggle('knx-locked', locked());
    el.innerHTML = hausHtml();
    paintSheet();
  }
  function pageHaus(main) {
    if (!H.hasKnx()) { main.innerHTML = H.topbar('Haus (KNX)') + '<main class="content"><div class="empty" style="margin-top:24px"><h3>Kein Zugriff auf Haus (KNX)</h3><p>Ein Admin kann dir unter „Benutzer und Rechte“ Räume freigeben.</p></div></main>'; return; }
    /* „Alle Räume“ zeigt nur die Übersicht (kein automatisch aufgeklappter Raum, der die anderen nach unten schiebt) */
    if (!V.open) V.open = new Set();
    main.innerHTML = H.topbar('Haus (KNX)') + '<main class="content" id="haus-body"><div style="text-align:center;padding:40px"><span class="spinner" aria-label="Lädt"></span></div></main>';
    load().then(() => { paintHaus(); startPoll(paintHaus); if (V.pending) { const id = V.pending; V.pending = null; if (rooms().some(r => r.id === id)) openSheet(id); } });
    S.onStatus = paintHaus;
    S.onJournal = () => { if (T.sheet) loadLast(T.sheet); };
    S.leave = () => { closeSheet(true); stopPoll(); S.onStatus = null; S.onJournal = null; };
  }

  /* ================================================================ Tablet-Ansicht */
  const T = { view: 'haus', page: 'haus', mode: null, idle: null, clock: null, night: false, sheet: null, sheetIdle: null, drag: null, hist: false, back: null };
  const IDLE_MS = 5 * 60 * 1000;
  const tabletMode = () => {
    if (S.me.user.role === 'Tablet') return S.me.user.tabletMode === 'knx' ? 'knx' : 'all';
    return T.mode || H.store.get('hh-sl-tablet-mode', 'all');
  };
  function tRoomHtml(r) {
    const ds = roomDevs(r.id), lights = ds.filter(isLight), lit = lights.some(d => d.on), t = roomTemp(r.id);
    const dim = ds.filter(d => d.type === 'dimmer' && d.on), bl = ds.find(d => d.type === 'blind' && !noFb(d));
    const bars = [];
    if (dim.length) { const v = Math.max.apply(null, dim.map(d => d.level || 0)); bars.push(['Licht', 't-track-l', v]); }
    if (bl) bars.push(['Rollladen', 't-track-s', bl.pos || 0]);
    let info = '';
    if (bars.length || (t && t.type === 'thermo') || (t && t.setpoint != null)) {
      info = '<div class="t-bars">' + bars.map(b => '<div class="t-bar"><span>' + b[0] + '</span><span class="t-track ' + b[1] + '" style="--val:' + b[2] + '%"><i></i></span><b>' + b[2] + ' %</b></div>').join('') +
        (t && t.type === 'thermo' ? '<div class="t-bar"><span>Heizung</span><span class="subtle" style="font-size:16px">Soll ' + fmt(t.target) + ' °C' + (t.cur != null && t.target > t.cur + 0.2 ? ' · heizt' : '') + '</span><b></b></div>'
          : t && t.setpoint != null ? '<div class="t-bar"><span>Heizung</span><span class="subtle" style="font-size:16px">Soll ' + fmt(t.setpoint) + ' °C</span><b></b></div>' : '') + '</div>';
    } else info = '<div class="t-info">' + (lights.length ? lights.slice(0, 3).map(d => esc(d.name) + ' <b>' + (d.on ? 'an' : 'aus') + '</b>').join(' · ') : ds.length + ' Geräte') + '</div>';
    return '<article class="t-room' + (lit ? ' is-lit' : '') + '" data-k="t-sheet" data-id="' + esc(r.id) + '" role="button" tabindex="0" aria-label="' + esc(r.name) + ': alle Geräte"><div class="t-room-top"><div><h2>' + esc(r.name) + '</h2>' + (t && t.cur != null && !t.stale ? '<div class="t-temp">' + fmt(t.cur) + '<small>°C</small></div>' : '') + '</div>' +
      (lights.length ? '<button class="t-toggle" type="button" data-k="t-room" data-id="' + esc(r.id) + '" aria-pressed="' + lit + '"' + (canCtl() ? '' : ' disabled') + ' aria-label="Licht ' + esc(r.name) + (lit ? ' ausschalten' : ' einschalten') + '">' + svg('bulb') + (lit ? 'An' : 'Aus') + '</button>' : '') + '</div>' + info +
      '<span class="t-more">' + (ds.length === 1 ? '1 Gerät' : 'Alle ' + ds.length + ' Geräte') + svg('chev') + '</span></article>';
  }

  /* ---------------------------------------------------------------- Raum-Blatt (Mockup tablet-raum.html, freigegeben 24.12.2026)
     Tippen auf eine Raumkarte öffnet alle Geräte des Raums. Licht: tippen schaltet, waagerecht ziehen dimmt.
     Schließen: „Schließen“, Tippen daneben, Esc oder 60 s ohne Bedienung. */
  const SHEET_MS = 60 * 1000;
  /* Reihenfolge und Spaltenbreite wie im Mockup: Licht | Rollläden (breiter, drei Knöpfe) | Steckdosen (schmaler) | Heizung */
  const SHEET_GROUPS = [['light', 'Licht', 1], ['blind', 'Rollläden', 1.15], ['switch', 'Steckdosen', .8], ['thermo', 'Heizung', 1], ['sensor', 'Fühler', .8]];
  function tDevHtml(d) {
    const ro = canCtl() ? '' : ' aria-disabled="true"';
    if (d.type === 'light' || d.type === 'dimmer' || d.type === 'switch') {
      const plug = d.type === 'switch', dim = d.type === 'dimmer', lv = dim ? (d.on ? d.level : 0) : (d.on ? 100 : 0);
      const sub = plug ? 'Steckdose · ' + (d.on ? 'an' : 'aus') : dim ? 'Dimmer' : 'Schalter';
      const unk = noFb(d) ? ' <span class="t-unk">· ' + (d.status ? 'keine Rückmeldung' : 'ohne Rückmeldung') + '</span>' : '';
      return '<div class="t-dev' + (plug ? ' plug' : '') + (d.on ? ' is-on' : '') + '" data-tdev="' + esc(d.id) + '"' + (dim ? ' data-dim' : '') + ' tabindex="0"' + ro +
        (dim ? ' role="slider" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + lv + '"' : ' role="switch" aria-checked="' + !!d.on + '"') + ' aria-label="' + esc(d.name) + '" style="--val:' + lv + '%">' +
        '<i class="fill"></i><span class="di">' + svg(plug ? 'power' : 'bulb') + '</span><span class="dn">' + esc(d.name).replace(/\//g, '/<wbr>') + '<small>' + sub + unk + '</small></span>' +
        (plug ? '<span class="t-sw"></span>' : '<span class="dv">' + (d.on ? (dim ? lv + ' %' : 'an') : 'aus') + '</span>') + '</div>';
    }
    if (d.type === 'blind') {
      const p = d.pos || 0, caps = d.caps || {}, dis = canCtl() ? '' : ' disabled';
      const st = noFb(d) ? '<span class="t-unk">Position unbekannt</span>' : '<span class="pos" style="--val:' + p + '%"><i></i></span>' + (p >= 100 ? 'zu' : p <= 0 ? 'offen' : 'zu ' + p + ' %');
      return '<div class="t-blind"><span class="dn">' + esc(d.name) + '<small>' + st + '</small></span><span class="t-bb">' +
        '<button class="up" type="button" data-k="up" data-id="' + esc(d.id) + '"' + dis + ' aria-label="' + esc(d.name) + ' auf">' + svg('down') + '</button>' +
        '<button class="stop" type="button" data-k="stop" data-id="' + esc(d.id) + '"' + (caps.stop ? dis : ' disabled title="Keine Stopp-Adresse eingetragen"') + ' aria-label="' + esc(d.name) + ' stoppen">STOPP</button>' +
        '<button type="button" data-k="down" data-id="' + esc(d.id) + '"' + dis + ' aria-label="' + esc(d.name) + ' ab">' + svg('down') + '</button></span></div>';
    }
    return '<div class="t-thermo">' + devHtml(d) + '</div>';
  }
  /* Raum-Blatt auf Handy/PC: Stern neben jedem schaltbaren Gerät heftet es im Schnellzugriff der Übersicht an (seit 2.5.0) */
  const PIN_OK = new Set(['light', 'dimmer', 'switch', 'blind']);
  function pinWrap(d) {
    const on = (H.pinIds ? H.pinIds() : []).includes(d.id);
    return '<div class="rs-item">' + tDevHtml(d) + '<button class="icon-btn rs-pin' + (on ? ' star' : '') + '" type="button" data-k="pin" data-id="' + esc(d.id) + '" aria-pressed="' + on + '" aria-label="' + esc(d.name) + (on ? ' vom Schnellzugriff lösen' : ' im Schnellzugriff anheften') + '">' + ico(on ? 'star' : 'star-o') + '</button></div>';
  }
  function roomColsHtml(id, rs) {
    const ds = roomDevs(id);
    const groups = SHEET_GROUPS.map(([k, name, fr]) => [k, name, ds.filter(d => (d.type === 'dimmer' ? 'light' : d.type) === k), fr]).filter(g => g[2].length);
    const cols = groups.map(g => 'minmax(0,' + g[3] + 'fr)').join(' ');
    const acts = (k, list) => {
      if (!canCtl() || list.length < 2) return '';
      const b = (act, label, cls) => '<button class="t-mini' + (cls || '') + '" type="button" data-k="grp" data-id="' + esc(id) + '" data-act="' + act + '">' + label + '</button>';
      if (k === 'light') return '<span class="t-col-acts">' + (list.some(d => d.on) ? b('light-off', 'Alle aus') : b('light-on', 'Alle an')) + '</span>';
      if (k === 'blind') return '<span class="t-col-acts">' + b('up', svg('down') + 'Alle auf', ' up') + b('down', svg('down') + 'Alle ab') + '</span>';
      return '';
    };
    return '<div class="t-sheet-body" style="--cols:' + cols + '">' + groups.map(([k, name, list]) => '<div class="t-col"><div class="t-col-head"><span class="kicker">' + name + ' · ' + list.length + '</span>' + acts(k, list) + '</div>' +
      list.map(d => rs && PIN_OK.has(d.type) ? pinWrap(d) : tDevHtml(d)).join('') + '</div>').join('') + '</div>';
  }
  function tSheetHtml(id) {
    const r = rooms().find(x => x.id === id); if (!r) return '';
    const ds = roomDevs(id), on = ds.filter(d => isLight(d) && d.on).length, bl = ds.filter(d => d.type === 'blind' && !noFb(d)), zu = bl.filter(d => (d.pos || 0) >= 100).length;
    const unk = ds.filter(noFb).length, rs = !$('#tablet');
    const head = rs
      ? '<div class="rs-grip" aria-hidden="true"></div><div class="t-sheet-head"><h2 id="t-sheet-t">' + esc(r.name) + '</h2>' +
        '<button class="t-btn t-close" type="button" data-k="t-sheet-close" aria-label="Schließen">' + svg('x') + 'Schließen</button>' +
        '<div class="rs-sums">' + (ds.some(isLight) ? '<span><b>' + on + '</b> ' + (on === 1 ? 'Licht' : 'Lichter') + ' an</span>' : '') +
        (bl.length ? '<span><b>' + zu + '/' + bl.length + '</b> Rollläden zu</span>' : '') +
        (unk ? '<span class="t-unk">' + unk + ' ohne Rückmeldung</span>' : '') + (locked() ? '<span class="err">KNX antwortet nicht</span>' : '') + '</div></div>'
      : '<div class="t-sheet-head"><h2 id="t-sheet-t">' + esc(r.name) + '</h2>' +
        (ds.some(isLight) ? '<span class="t-sum"><i class="bulb"></i><b>' + on + '</b> ' + (on === 1 ? 'Licht' : 'Lichter') + ' an</span>' : '') +
        (bl.length ? '<span class="t-sum"><b>' + zu + '/' + bl.length + '</b> Rollläden zu</span>' : '') +
        (locked() ? '<span class="t-sum t-sum-err"><i class="led led-err"></i>KNX antwortet nicht</span>' : '') +
        '<button class="t-btn t-close" type="button" data-k="t-sheet-close">' + svg('x') + 'Schließen</button></div>';
    const last = K.last[id];
    const foot = rs ? '<div class="rs-foot">' + ico('info') + '<span>' + (last ? 'Zuletzt: ' + esc(last.title) + ' · ' + esc(last.src) + ' · ' + esc(H.hm(last.t)) : last === null ? 'Noch keine Einträge im Protokoll' : '') + '</span>' +
      '<a href="#/protokoll/' + encodeURIComponent(id) + '">Verlauf</a></div>' : '';
    const tabs = rs ? '<div class="segmented seg-full rs-tabs" role="tablist"><button class="segmented-item" type="button" role="tab" data-k="rs-tab" data-id="dev" aria-pressed="' + (T.rsTab !== 'hist') + '">Geräte</button>' +
      '<button class="segmented-item" type="button" role="tab" data-k="rs-tab" data-id="hist" aria-pressed="' + (T.rsTab === 'hist') + '">Verlauf</button></div>' : '';
    return '<div class="t-sheet-bg" data-k="t-sheet-close"></div><section class="t-sheet' + (locked() ? ' knx-locked' : '') + '" role="dialog" aria-modal="true" aria-labelledby="t-sheet-t">' + head + tabs +
      (rs && T.rsTab === 'hist' ? '<div class="t-sheet-body rs-hist" id="rs-hist">' + histHtml(id) + '</div>' : roomColsHtml(id, rs)) + foot + '</section>';
  }
  function paintSheet() {
    const f = $('#tablet');
    let el = $('#t-sheet');
    if (!T.sheet) { if (el) el.remove(); document.body.classList.remove('rs-open'); return; }
    if (!f && !$('#haus-body')) { closeSheet(true); return; }
    if (T.drag) return;                       /* während des Dimmens nicht neu zeichnen */
    if (!el) { el = document.createElement('div'); el.id = 't-sheet'; if (f) f.appendChild(el); else { el.className = 'rs'; document.body.appendChild(el); document.body.classList.add('rs-open'); } }
    const html = tSheetHtml(T.sheet);
    if (!html) { closeSheet(); return; }
    const foc = document.activeElement && document.activeElement.closest && document.activeElement.closest('#t-sheet') ? document.activeElement.getAttribute('data-tdev') : null;
    el.innerHTML = html;
    if (foc) { const x = el.querySelector('[data-tdev="' + CSS.escape(foc) + '"]'); if (x) x.focus(); }
  }
  /* Handy/PC: Zurück (Browser, Android) schließt das Blatt; dafür ein eigener Verlaufseintrag */
  function openSheet(id) {
    const was = T.sheet; T.sheet = id; if (!was) T.back = document.activeElement;
    if (!$('#tablet') && !was) { try { history.pushState({ hhSheet: 1 }, ''); T.hist = true; } catch (e) { T.hist = false; } }
    if (!$('#tablet')) loadLast(id);
    paintSheet(); sheetIdle(); const c = $('#t-sheet .t-close'); if (c) c.focus({ preventScroll: true });
  }
  function closeSheet(noHist) {
    if (!T.sheet) return;
    T.sheet = null; T.drag = null; clearTimeout(T.sheetIdle); paintSheet();
    if (T.hist) { T.hist = false; if (noHist !== true) history.back(); }
    if (T.back && T.back.isConnected) try { T.back.focus({ preventScroll: true }); } catch (e) { /* egal */ }
    T.back = null;
  }
  addEventListener('popstate', () => { if (T.sheet && T.hist) { T.hist = false; closeSheet(true); } });
  /* Tablet: schließt nach 60 s ohne Bedienung; Handy/PC nicht */
  function sheetIdle() { clearTimeout(T.sheetIdle); if (T.sheet && $('#tablet')) T.sheetIdle = setTimeout(closeSheet, SHEET_MS); }
  /* Letzter Protokolleintrag des Raums für die Fußzeile */
  async function loadLast(id) {
    try { const r = await api('GET', '/api/journal?kind=haus&limit=1&room=' + encodeURIComponent(id)); K.last[id] = r.entries[0] || null; }
    catch (e) { K.last[id] = undefined; }
    if (T.sheet === id) paintSheet();
  }
  /* Handy: am Griff/Kopf nach unten wischen schließt */
  let swipe = null;
  document.addEventListener('pointerdown', e => { const h = e.target.closest && e.target.closest('#t-sheet.rs .t-sheet-head, #t-sheet.rs .rs-grip'); swipe = h && !e.target.closest('button') && innerWidth <= 760 ? { y: e.clientY } : null; });
  document.addEventListener('pointerup', e => { if (swipe && e.clientY - swipe.y > 70) closeSheet(); swipe = null; });
  /* Licht-Zeile: Tippen = an/aus, waagerecht ziehen (Dimmer) = Helligkeit */
  function tDevToggle(d) { if (!d || !canCtl()) return; set([{ id: d.id, on: !d.on }]).then(paintAll); paintAll(); }
  function tDevShow(row, v) {
    row.style.setProperty('--val', v + '%'); row.classList.toggle('is-on', v > 0); row.setAttribute('aria-valuenow', v);
    const o = row.querySelector('.dv'); if (o) o.textContent = v > 0 ? v + ' %' : 'aus';
  }
  document.addEventListener('pointerdown', e => {
    const row = e.target.closest && e.target.closest('#t-sheet [data-tdev], #t-main [data-tdev]'); if (!row || !canCtl()) return;
    T.drag = { row, id: row.dataset.tdev, x: e.clientX, moved: false, dim: row.hasAttribute('data-dim'), v: null };
    try { row.setPointerCapture(e.pointerId); } catch (err) { /* egal */ }
  });
  document.addEventListener('pointermove', e => {
    const g = T.drag; if (!g || !g.dim) return;
    if (!g.moved && Math.abs(e.clientX - g.x) < 10) return;
    g.moved = true;
    const rc = g.row.getBoundingClientRect();
    g.v = Math.max(0, Math.min(100, Math.round((e.clientX - rc.left) / rc.width * 100 / 5) * 5));
    tDevShow(g.row, g.v);
  });
  const dragEnd = e => {
    const g = T.drag; if (!g) return;
    T.drag = null;
    const d = K.devs.find(x => x.id === g.id);
    if (e.type === 'pointercancel') { paintSheet(); if (!T.sheet && $('#tablet')) paintTablet(false); return; }
    if (g.moved && g.v != null) { set([g.v > 0 ? { id: g.id, on: true, level: g.v } : { id: g.id, on: false }]).then(paintAll); paintAll(); }
    else tDevToggle(d);
  };
  document.addEventListener('pointerup', dragEnd);
  document.addEventListener('pointercancel', dragEnd);
  document.addEventListener('keydown', e => {
    if (!T.sheet && !$('#tablet')) return;
    if (e.key === 'Escape' && T.sheet) { closeSheet(); return; }
    const row = e.target.closest && e.target.closest('#t-sheet [data-tdev], #t-main [data-tdev]'); if (!row || !canCtl()) return;
    const d = K.devs.find(x => x.id === row.dataset.tdev); if (!d) return;
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); tDevToggle(d); }
    else if (row.hasAttribute('data-dim') && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
      e.preventDefault();
      const v = Math.max(0, Math.min(100, (d.on ? d.level : 0) + (e.key === 'ArrowRight' ? 10 : -10)));
      set([v > 0 ? { id: d.id, on: true, level: v } : { id: d.id, on: false }]).then(paintAll); paintAll();
    }
  });
  /* Raumkarte mit Tastatur öffnen */
  document.addEventListener('keydown', e => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches && e.target.matches('#tablet .t-room[data-k="t-sheet"]')) { e.preventDefault(); openSheet(e.target.dataset.id); }
    else if ((e.key === 'Enter' || e.key === ' ') && e.target.matches && e.target.matches('[data-k="room-sheet"]')) { e.preventDefault(); e.target.click(); }
  });
  function tMainHtml() {
    if (T.view !== 'haus') {
      const a = H.getApp(T.view); if (!a) { T.view = 'haus'; return tMainHtml(); }
      return '<div class="t-headrow"><h1>' + esc(a.name) + '</h1><span class="t-sum"><i class="' + H.ledCls(H.appState(a.id).k) + '"></i>' + esc(H.appState(a.id).text) + '</span></div>' +
        '<div class="t-app" id="frame" style="--c:' + esc(a.color) + '">' + H.frameInner(a, H.appState(a.id)) + '</div>';
    }
    if (T.page !== 'haus') { const h = dsPageHtml(T.page); if (h) return h; T.page = 'haus'; }
    const st = stats(K.devs), lock = locked(), rs = rooms();
    return '<div class="t-headrow"><h1>Haus</h1>' +
      (lock ? '<span class="t-sum t-sum-err"><i class="led led-err"></i>KNX antwortet nicht – Schalten gerade nicht möglich</span>' + timersHtml()
        : '<span class="t-sum"><i class="bulb"></i><b>' + st.lights + '</b> Lichter an</span>' +
          (liveTimers().length ? timersHtml(presHtml() ? 2 : 3) : '<span class="t-sum"><b>' + (st.avg == null ? '–' : fmt(st.avg) + ' °C') + '</b> Ø Temperatur</span>' +
          (st.blinds && !presHtml() && !autoChipHtml() ? '<span class="t-sum"><b>' + st.open + '/' + st.blinds + '</b> Rollläden offen</span>' : '')) + presHtml() + autoChipHtml()) +
      (S.me.user.role !== 'Tablet' && H.apps().length ? '<div class="segmented t-mode" role="group" aria-label="Ansicht"><button class="segmented-item" type="button" data-k="t-mode" data-id="all" aria-pressed="' + (tabletMode() === 'all') + '">Alle Anwendungen</button>' +
        '<button class="segmented-item" type="button" data-k="t-mode" data-id="knx" aria-pressed="' + (tabletMode() === 'knx') + '">Nur KNX</button></div>' : '') + '</div>' +
      '<section class="t-rooms" aria-label="Räume">' + (rs.length ? rs.map(tRoomHtml).join('') : '<div class="t-info">Noch keine Räume eingerichtet.</div>') + '</section>' +
      (canCtl() && K.devs.length && tabScenes().length ? '<section class="t-scenes t-scenes-4" aria-label="Szenen"><span class="kicker">Szenen</span>' + tabScenes().map(s => '<button class="t-scene' + (s.icon === 'play' ? ' t-scene-film' : '') + '" type="button" data-k="scene" data-id="' + esc(s.id) + '" aria-pressed="false">' +
        '<span class="t-si">' + svg(s.icon) + '</span><span>' + esc(s.name) + '<small>' + esc(s.sub) + '</small></span></button>').join('') + '</section>' : '');
  }
  function tRailHtml() {
    return '<nav class="t-rail" aria-label="Anwendungen"><button class="t-rbtn" type="button" data-k="t-view" data-id="haus"' + (T.view === 'haus' ? ' aria-current="page"' : '') + '><span class="app-icon" style="--c:var(--c-knx)">' + svg('home') + '</span>Haus</button>' +
      H.apps().map(a => { const s = H.appState(a.id);
        return '<button class="t-rbtn' + (s.k === 'down' ? ' is-down' : '') + '" type="button" data-k="t-view" data-id="' + esc(a.id) + '"' + (T.view === a.id ? ' aria-current="page"' : '') + '><span class="app-icon" style="--c:' + esc(a.color) + '">' + svg(H.appIco(a)) + '<i class="' + H.ledCls(s.k) + '" title="' + esc(s.text) + '"></i></span>' + esc(a.name.replace(/-ngx$/, '')) + '</button>'; }).join('') + '</nav>';
  }
  function tMoodHtml() {
    const sl = S.sl || { level: 'ok' }, act = (sl.reasons || []).filter(r => !r.paused);
    return '<span class="orb" aria-hidden="true"></span><div><div class="mood-kicker">Statuslicht · ' + H.LEVEL_NAME[sl.level] + '</div><div class="mood-title">' + esc(act.length ? act[0].text + (act.length > 1 ? ' (+' + (act.length - 1) + ')' : '') : 'Alles ruhig im Haus') + '</div></div>';
  }
  function tDate() { return new Date().toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' }); }

  /* ---------------------------------------------------------------- Diashow am Tablet (seit 2.16.0, Mockup mockup/diashow.html, freigegeben 26.12.2026)
     Seiten mit eigener Dauer wechseln sich ab. Berühren hält an, nach slides.resume Sekunden geht es weiter.
     Blatt, Heute, Meldungen, Timer, Sprechen und die Einstellungen halten an, solange sie offen sind. Nachts und außerhalb der Zeiten ruht sie.
     Einstellung je Konto auf dem Server (PUT /api/me/slides), am Tablet über das Zahnrad (darf jeder, Nutzer 26.12.2026). */
  const DS_KINDS = { haus: ['Haus', 'home', 'die Startansicht'], heizung: ['Heizungen', 'thermo', 'alle Räume mit Ist und Soll'], licht: ['Lampen', 'bulb', 'die eingeschalteten'],
    rollo: ['Rollläden', 'blind', 'je Raum ein Knopf'], kalender: ['Kalender', 'cal', '14 Tage von Haus-KI'], heute: ['Heute', 'spark', 'Tagesüberblick von Haus-KI'],
    uhr: ['Uhr und Status', 'orb', 'große Uhr'], raum: ['Raum', 'home', 'ein Raum'], app: ['App', 'apps', 'Anwendung'],
    wetter: ['Wetter', 'cloud', 'jetzt, Stunden, 7 Tage von Haus-KI'], verbrauch: ['Verbrauch', 'power', 'Zählerstände von Haus-KI'], fotos: ['Fotos', 'star', 'aus HomeHub, wechselt jedes Mal'] };
  const DS_DEFAULT = { on: false, pages: [{ k: 'haus', sec: 15, on: true }, { k: 'heizung', sec: 15, on: true }, { k: 'licht', sec: 15, on: true }, { k: 'kalender', sec: 20, on: true },
    { k: 'rollo', sec: 10, on: false }, { k: 'heute', sec: 20, on: false }, { k: 'uhr', sec: 10, on: false }], resume: 60, skip: true, fx: 'fade', hours: false, from: '06:30', to: '22:00' };
  const DS_SECS = [5, 10, 15, 20, 30, 45, 60, 90, 120, 180, 300];
  const DS = { cfg: null, t0: 0, until: 0, timer: null, cal: null, calAt: 0, calBusy: false, brief: null, briefAt: 0, briefBusy: false, edit: null, wx: null, mt: null, ph: null, phAt: 0, phI: 0, busy: {}, at: {} };
  const dsCfg = () => DS.cfg || (DS.cfg = JSON.parse(JSON.stringify((S.me && S.me.user.slides) || DS_DEFAULT)));
  const hasCal = () => !!(S.me.voice && fx().calendar);
  const hasToday = () => !!(S.me.voice && fx().today);
  function dsName(p) {
    if (p.k === 'raum') return (rooms().find(r => r.id === p.id) || { name: 'Raum' }).name;
    if (p.k === 'app') return ((H.getApp(p.id) || { name: 'App' }).name).replace(/-ngx$/, '');
    return DS_KINDS[p.k][0];
  }
  /* Seite gerade sinnvoll? Fehlt etwas (Raum, App, Haus-KI), immer überspringen; „leer“ nur, wenn eingestellt */
  function dsAvail(p, c) {
    if (p.k === 'raum') return rooms().some(r => r.id === p.id);
    if (p.k === 'app') return !!H.getApp(p.id) && tabletMode() === 'all';
    if (p.k === 'kalender') return hasCal();
    if (p.k === 'heute') return hasToday();
    if (p.k === 'wetter' || p.k === 'verbrauch') return !!(S.me.voice && fx()[p.k === 'wetter' ? 'weather' : 'meters']) && !(DS[p.k === 'wetter' ? 'wx' : 'mt'] || {}).off;
    if (p.k === 'fotos') return !!(S.knx && S.knx.photos);
    if (['haus', 'heizung', 'licht', 'rollo'].includes(p.k) && !H.hasKnx()) return false;
    if (p.k === 'heizung' && !K.devs.some(isTemp)) return false;
    if (p.k === 'rollo' && !K.devs.some(d => d.type === 'blind')) return false;
    if (c.skip && p.k === 'licht' && !K.devs.some(d => isLight(d) && d.on)) return false;
    return true;
  }
  const dsList = () => { const c = dsCfg(); return c.pages.filter(p => p.on && dsAvail(p, c)); };
  function dsInHours() {
    const c = dsCfg(); if (!c.hours) return true;
    const d = new Date(), m = d.getHours() * 60 + d.getMinutes(), f = c.from.split(':'), t = c.to.split(':');
    const a = +f[0] * 60 + +f[1], b = +t[0] * 60 + +t[1];
    return a <= b ? m >= a && m < b : m >= a || m < b;
  }
  const dsActive = () => { const c = dsCfg(); return !!$('#tablet') && c.on && dsList().length > 1 && dsInHours(); };
  const dsHeld = () => !!($('#t-sheet .t-sheet') || $('#t-brief') || $('#t-alert') || $('#t-tmpop') || $('#ds-set') || VC.rec || VC.down || T.night || $('#dlg-exit'));
  function dsShow(p, anim) {
    if (!p) return;
    const c = dsCfg();
    if (p.k === 'app') { if (T.view !== p.id) { T.view = p.id; T.page = 'haus'; paintTablet(true); } }
    else { const was = T.view; T.view = 'haus'; T.page = p.k === 'raum' ? 'raum:' + p.id : p.k; paintTablet(was !== 'haus'); }
    const m = $('#t-main');
    if (m && anim && c.fx !== 'none') { m.classList.remove('ds-in-fade', 'ds-in-slide'); void m.offsetWidth; m.classList.add('ds-in-' + c.fx); }
    if (p.k === 'kalender') dsLoadCal();
    if (p.k === 'heute') dsLoadBrief();
    if (p.k === 'wetter') dsLoad('wx', '/api/voice/weather', 'wetter');
    if (p.k === 'verbrauch') dsLoad('mt', '/api/voice/meters', 'verbrauch');
    if (p.k === 'fotos') { DS.phI++; dsPhotos(); }
  }
  const dsCurIndex = list => list.findIndex(p => p.k === 'app' ? T.view === p.id : T.view === 'haus' && (p.k === 'raum' ? T.page === 'raum:' + p.id : T.page === p.k));
  function dsTick() {
    if (!$('#tablet')) return;
    const now = Date.now(), list = dsList();
    if (!dsActive()) { dsBar(); return; }
    if (dsHeld()) DS.until = Math.max(DS.until, now + dsCfg().resume * 1000);
    if (DS.until > now) { dsBar(); return; }
    if (DS.until) { DS.until = 0; DS.t0 = now; dsBar(true); return; }      /* nach der Pause: aktuelle Seite neu beginnen */
    const i = dsCurIndex(list);
    if (i < 0) { DS.t0 = now; dsShow(list[0], true); dsBar(true); return; }
    if (now - DS.t0 >= list[i].sec * 1000) { DS.t0 = now; dsShow(list[(i + 1) % list.length], true); dsBar(true); return; }
    dsBar();
  }
  function dsPause() { if (dsActive()) { DS.until = Math.max(DS.until, Date.now() + dsCfg().resume * 1000); dsBar(); } }
  function dsStart() { DS.cfg = null; DS.edit = null; DS.t0 = Date.now(); DS.until = 0; clearInterval(DS.timer); DS.timer = setInterval(dsTick, 1000); dsBar(true); }
  function dsStop() { clearInterval(DS.timer); DS.timer = null; DS.edit = null; const s = $('#ds-set'); if (s) s.remove(); }
  /* Leiste unten: Seiten mit Fortschritt (CSS-Animation, kein Neuzeichnen je Sekunde), Anhalten, Zahnrad */
  function dsBar(restart) {
    const f = $('#tablet'); if (!f) return;
    let el = $('#ds-bar');
    const c = dsCfg(), on = c.on && dsInHours(), list = on ? dsList() : [], run = on && list.length > 1;
    f.classList.add('has-ds');
    if (!el) { el = document.createElement('div'); el.id = 'ds-bar'; el.className = 'ds-bar'; f.querySelector('.t-body').appendChild(el); }
    const now = Date.now(), i = dsCurIndex(list), held = dsHeld(), paused = run && (DS.until > now || held);
    const state = !c.on ? '' : !on ? 'Diashow ruht bis ' + c.from : list.length < 2 ? 'Zu wenige Seiten für die Diashow' :
      paused ? (DS.until - now > 3600000 - 2000 || held ? 'Angehalten' : 'Angehalten · weiter in ' + Math.max(1, Math.ceil((DS.until - now) / 1000)) + ' s') : '';
    const key = list.map(p => p.k + (p.id || '')).join(',') + '|' + i + '|' + paused + '|' + run + '|' + c.on;
    if (el.dataset.key === key && !restart) { const s = el.querySelector('.ds-state'); if (s && s.textContent !== state) s.textContent = state; return; }
    el.dataset.key = key;
    el.classList.toggle('is-paused', paused);
    el.classList.toggle('is-idle', !run);
    el.innerHTML = (run ? '<button class="ds-pp" type="button" data-k="ds-pp" aria-label="' + (paused ? 'Diashow weiter' : 'Diashow anhalten') + '">' + svg(paused ? 'play' : 'pause') + '</button>' : '') +
      '<div class="ds-dots">' + (run ? list.map((p, n) => '<button class="ds-dot' + (n === i ? ' is-cur' : n < i ? ' is-done' : '') + '" type="button" data-k="ds-go" data-id="' + n + '"' + (n === i ? ' aria-current="true"' : '') + '>' +
        esc(dsName(p)) + '<i' + (n === i ? ' style="--dur:' + p.sec + 's;--delay:-' + Math.min(p.sec, (now - DS.t0) / 1000).toFixed(1) + 's"' : '') + '></i></button>').join('') : '') + '</div>' +
      '<span class="ds-state">' + esc(state) + '</span><button class="ds-gear" type="button" data-k="ds-set" aria-label="Diashow einstellen">' + svg('gear') + (run ? '' : '<span>Diashow</span>') + '</button>';
  }
  function dsGo(n) {
    const p = dsList()[n]; if (!p) return;
    DS.t0 = Date.now(); dsShow(p, true); DS.until = dsActive() ? Date.now() + dsCfg().resume * 1000 : 0; dsBar(true);
  }

  /* Daten von Haus-KI */
  async function dsLoadCal() {
    if (DS.calBusy || (DS.cal && Date.now() - DS.calAt < 5 * 60000)) return;
    DS.calBusy = true;
    try { DS.cal = await api('GET', '/api/voice/calendar?days=14'); }
    catch (e) { DS.cal = { ok: false, error: e.message, days: (DS.cal && DS.cal.days) || [] }; }
    DS.calAt = Date.now(); DS.calBusy = false;
    if (T.view === 'haus' && T.page === 'kalender' && $('#tablet')) paintTablet(false);
  }
  /* Wetter und Verbrauch von Haus-KI (seit 2.20.0), 15 min */
  async function dsLoad(key, url, page) {
    if (DS.busy[key] || (DS[key] && Date.now() - (DS.at[key] || 0) < 15 * 60000)) return;
    DS.busy[key] = true;
    try { DS[key] = await api('GET', url); } catch (e) { DS[key] = Object.assign({}, DS[key] || {}, { ok: false, error: e.message }); }
    DS.at[key] = Date.now(); DS.busy[key] = false;
    if (T.view === 'haus' && T.page === page && $('#tablet')) paintTablet(false);
  }
  async function dsPhotos() {
    if (DS.ph && Date.now() - DS.phAt < 10 * 60000) return;
    try { DS.ph = (await api('GET', '/api/photos')).list; } catch (e) { DS.ph = DS.ph || []; }
    DS.phAt = Date.now();
    if (T.view === 'haus' && T.page === 'fotos' && $('#tablet')) paintTablet(false);
  }
  const wxIco = c => c <= 1 ? 'sun' : 'cloud';
  const n1 = v => v == null ? '–' : String(Math.round(v)).replace('-', '−');
  const WDS = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
  function dsWxHtml() {
    const w = DS.wx;
    if (!w) return dsHead('Wetter') + '<div class="ds-wait"><span class="spinner" aria-hidden="true"></span>Wetter wird geladen …</div>';
    const err = w.ok === false ? '<span class="t-sum t-sum-err"><i class="led led-err"></i>' + esc(w.error || 'Haus-KI nicht erreichbar') + '</span>' : '';
    if (!w.now) return dsHead('Wetter', err) + '<div class="ds-wait">Kein Wetter von Haus-KI.</div>';
    const n = w.now, today = new Date().toISOString().slice(0, 10);
    return '<section class="ds-wx"><div class="ds-wx-now"><span class="ds-wx-ico">' + svg(wxIco(n.code)) + '</span><div><div class="ds-wx-t">' + (n.temp == null ? '–' : fmt(n.temp)) + '<small>°C</small></div><b>' + esc(n.text) + '</b>' +
      '<small>' + [n.feels != null ? 'gefühlt ' + n1(n.feels) + ' °C' : '', n.wind_kmh != null ? 'Wind ' + n1(n.wind_kmh) + ' km/h' + (n.wind_dir ? ' aus ' + esc(n.wind_dir) : '') : '', w.sun && w.sun.set ? 'Sonnenuntergang ' + esc(w.sun.set) : ''].filter(Boolean).join(' · ') + '</small></div>' + (err ? '<div class="grow"></div>' + err : '') + '</div>' +
      (w.hours.length ? '<div class="ds-wx-hours">' + w.hours.slice(0, 8).map((h, i) => '<div><small>' + (i ? esc(h.h) : 'Jetzt') + '</small>' + svg(wxIco(h.code)) + '<b>' + n1(h.temp) + '°</b><em>' + (h.rain_pct >= 10 ? h.rain_pct + ' %' : '') + '</em></div>').join('') + '</div>' : '') +
      '<div class="ds-wx-days">' + w.days.map(d => { const dt = new Date(d.date + 'T12:00:00'); return '<div class="ds-wx-day"><b>' + (d.date === today ? 'Heute' : WDS[dt.getDay()]) + '</b>' + svg(wxIco(d.code)) +
        '<span class="ds-wx-r">' + (d.rain_pct >= 10 ? d.rain_pct + ' %' : '') + '</span><span class="ds-wx-mm"><i style="--v:' + d.rain_pct + '%"></i></span><span>' + n1(d.max) + '° / ' + n1(d.min) + '°</span></div>'; }).join('') + '</div>' +
      '<p class="ds-more">' + ico('info') + 'Von Haus-KI' + (w.place ? ' · ' + esc(w.place) : '') + (w.updated ? ' · Stand ' + H.hm(w.updated * 1000) : '') + '</p></section>';
  }
  const MKIND = { power: ['Strom', 'power'], gas: ['Gas', 'thermo'], water: ['Wasser', 'cloud'], heat: ['Wärme', 'thermo'], other: ['Zähler', 'chip'] };
  const MON = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];
  const nf = v => v == null ? '–' : (Math.abs(v) >= 100 ? Math.round(v).toLocaleString('de-DE') : String(Math.round(v * 10) / 10).replace('.', ','));
  function dsMtHtml() {
    const m = DS.mt;
    if (!m) return dsHead('Verbrauch') + '<div class="ds-wait"><span class="spinner" aria-hidden="true"></span>Zählerstände werden geladen …</div>';
    const err = m.ok === false ? '<span class="t-sum t-sum-err"><i class="led led-err"></i>' + esc(m.error || 'Haus-KI nicht erreichbar') + '</span>' : '';
    if (!m.meters || !m.meters.length) return dsHead('Verbrauch', err) + '<div class="ds-wait">Keine Zähler in Haus-KI.</div>';
    const list = m.meters.slice(0, 3), last = list.map(x => x.last_read).filter(Boolean).sort().pop();
    return dsHead('Verbrauch', err + (last ? '<span class="t-sum">zuletzt abgelesen ' + last.split('-').reverse().slice(0, 2).join('.') + '.</span>' : '')) + '<section class="ds-grid ds-g' + Math.max(2, list.length) + ' ds-en">' + list.map(x => {
      const k = MKIND[x.kind] || MKIND.other, mx = Math.max(1, ...x.months.map(y => y.value)), d = x.prev_year_per_day && x.per_day != null ? Math.round((x.per_day / x.prev_year_per_day - 1) * 100) : null;
      return '<section class="ds-en-card"><div class="ds-th-top"><h3>' + svg(k[1]) + esc(x.name) + '</h3>' + (d != null ? '<span class="ds-en-d' + (d > 0 ? ' up' : '') + '">' + (d > 0 ? '+' : d < 0 ? '−' : '±') + Math.abs(d) + ' %</span>' : '') + '</div>' +
        '<div class="ds-th-ist">' + (x.month ? nf(x.month.value) : '–') + '<small>' + esc(x.unit) + ' im ' + MON[new Date().getMonth()] + '.</small></div>' +
        '<p>' + (x.month && x.month.projected ? 'hochgerechnet · ' : '') + (x.per_day != null ? 'Ø ' + nf(x.per_day) + ' ' + esc(x.unit) + '/Tag' : '') + (x.prev_year_per_day != null ? ' · Vorjahr ' + nf(x.prev_year_per_day) : '') + (x.month ? '' : ' · seit 2 Monaten nicht abgelesen') + '</p>' +
        (x.months.length ? '<div class="ds-en-bars">' + x.months.slice(-6).map((y, i, a) => '<div><i style="--v:' + Math.round(y.value / mx * 100) + '%"' + (i === a.length - 1 ? ' class="is-cur"' : '') + ' title="' + nf(y.value) + ' ' + esc(x.unit) + '"></i><small>' + MON[+y.m.slice(5) - 1] + '</small></div>').join('') + '</div>' : '') + '</section>';
    }).join('') + '</section>';
  }
  function dsFotoHtml() {
    const l = DS.ph || [];
    if (!l.length) return '<div class="ds-wait">' + (DS.ph ? 'Keine Fotos.' : '<span class="spinner" aria-hidden="true"></span>') + '</div>';
    const p = l[DS.phI % l.length];
    return '<section class="ds-photo"><img src="/api/photos/' + esc(p.id) + '" alt=""><div class="ds-photo-cap"><b class="ds-clock-t">' + H.hm(Date.now()) + '</b><span class="ds-clock-d">' + esc(tDate()) + '</span></div></section>';
  }
  async function dsLoadBrief() {
    if (DS.briefBusy || (DS.brief && Date.now() - DS.briefAt < 15 * 60000)) return;
    DS.briefBusy = true;
    try { const j = await api('GET', '/api/voice/briefing'); DS.brief = { text: j.text }; }
    catch (e) { DS.brief = { error: e.message }; }
    DS.briefAt = Date.now(); DS.briefBusy = false;
    if (T.view === 'haus' && T.page === 'heute' && $('#tablet')) paintTablet(false);
  }

  /* Seiten */
  const dsHead = (title, sums, extra) => '<div class="t-headrow"><h1>' + esc(title) + '</h1>' + (sums || '') + (extra || '') + '</div>';
  function dsThermo(d, room) {
    if (d.type !== 'thermo') return '<div class="ds-th"><div class="ds-th-top"><h3>' + esc(room) + '</h3><span class="ds-th-state">' + (d.stale ? 'veraltet' : '') + '</span></div>' +
      '<div class="ds-th-row"><div class="ds-th-ist">' + fmt(d.cur) + '<small>°C</small></div>' + (d.setpoint != null ? '<div class="ds-th-set">Soll ' + fmt(d.setpoint) + ' °C</div>' : '') + '</div></div>';
    const heat = d.cur != null && d.target > d.cur + 0.2, dis = canCtl() ? '' : ' disabled', lo = d.min || 12, hi = d.max || 26;
    const noUp = d.limit === 'up' || d.target >= hi, noDown = d.limit === 'down' || d.target <= lo;
    return '<div class="ds-th' + (heat ? ' is-heat' : '') + '"><div class="ds-th-top"><h3>' + esc(room) + '</h3><span class="ds-th-state">' + (heat ? 'heizt' : '') + '</span></div>' +
      '<div class="thermo ds-th-row"><div class="ds-th-ist">' + fmt(d.cur) + '<small>°C</small></div>' +
      '<div class="stepper"><button class="stepper-btn" type="button" data-k="t-" data-id="' + esc(d.id) + '"' + (dis || (noDown ? ' disabled' : '')) + ' aria-label="' + esc(room) + ': Soll 0,5 Grad kälter">' + ico('minus') + '</button>' +
      '<output class="stepper-value"><b id="t-' + esc(d.id) + '">' + fmt(d.target) + '</b><small>Soll °C</small></output>' +
      '<button class="stepper-btn" type="button" data-k="t+" data-id="' + esc(d.id) + '"' + (dis || (noUp ? ' disabled' : '')) + ' aria-label="' + esc(room) + ': Soll 0,5 Grad wärmer">' + ico('plus') + '</button></div></div>' +
      (d.limit ? '<p class="thermo-note">' + ico('info') + (d.limit === 'up' ? 'Wärmer' : 'Kälter') + ' lässt der Aktor nicht zu.</p>' : '') + '</div>';
  }
  const CAL_WD = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
  function calDayHtml(d) {
    const dt = new Date(d.date + 'T12:00:00'), dm = dt.getDate() + '.' + (dt.getMonth() + 1) + '.';
    const head = d.today ? 'Heute' : d.label === 'Morgen' ? 'Morgen' : (d.weekday || CAL_WD[dt.getDay()]);
    const badges = (d.holiday ? '<span class="cal-b cal-hol">' + esc(d.holiday) + '</span>' : '') + d.birthdays.map(b => '<span class="cal-b cal-bd">' + ico('star') + esc(b) + '</span>').join('') +
      d.waste.map(w => '<span class="cal-b cal-waste">Müll · ' + esc(w) + '</span>').join('');
    const key = e => e.start || (e.allday ? '' : '99');
    const evs = d.events.slice().sort((a, b) => key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0);
    const MAX = 3, shown = evs.length > MAX + 1 ? evs.slice(0, MAX) : evs;
    const rows = shown.map(e => '<div class="cal-ev' + (e.allday && !e.start ? ' cal-all' : '') + '"' + (e.color ? ' style="--cc:' + e.color + '"' : '') + ' title="' + esc(e.title + (e.location ? ' · ' + e.location : '')) + '">' +
      (e.start ? '<time>' + e.start + (e.end ? '–' + e.end : '') + '</time>' : e.end ? '<time>bis ' + e.end + '</time>' : '') + '<b>' + esc(e.title) + '</b></div>').join('') +
      (shown.length < evs.length ? '<div class="cal-more">+ ' + (evs.length - shown.length) + ' weitere</div>' : '');
    return '<article class="cal-day' + (d.today ? ' is-today' : '') + (d.weekend || d.holiday ? ' is-we' : '') + '"><header><b>' + esc(head) + '</b><span>' + esc(dm) + '</span></header>' +
      (badges ? '<div class="cal-badges">' + badges + '</div>' : '') + '<div class="cal-list">' + rows + '</div></article>';
  }
  function dsCalHtml() {
    const c = DS.cal;
    if (!c) return dsHead('Kalender') + '<div class="ds-wait"><span class="spinner" aria-hidden="true"></span>Kalender wird geladen …</div>';
    const days = c.days || [], age = c.updated ? Math.max(0, Math.round((Date.now() / 1000 - c.updated) / 60)) : null;
    const sums = (c.ok === false ? '<span class="t-sum t-sum-err"><i class="led led-err"></i>' + esc(c.error || 'Haus-KI nicht erreichbar') + '</span>' : '') +
      (age != null && days.length ? '<span class="t-sum">Stand ' + (age < 1 ? 'gerade eben' : 'vor ' + age + ' min') + '</span>' : '');
    if (!days.length) return dsHead('Kalender', sums) + '<div class="ds-wait">' + (c.ok === false ? 'Kein Kalender von Haus-KI.' : 'Haus-KI hat keine Tage geliefert.') + '</div>';
    return dsHead('Kalender', sums) + '<section class="cal" style="--rows:' + Math.ceil(days.length / 7) + '">' + days.map(calDayHtml).join('') + '</section>';
  }
  function dsPageHtml(k) {
    const rs = rooms(), st = stats(K.devs);
    const lockSum = locked() ? '<span class="t-sum t-sum-err"><i class="led led-err"></i>KNX antwortet nicht</span>' : '';
    if (k === 'heizung') {
      const list = [];
      for (const r of rs) { const ds = roomDevs(r.id), th = ds.filter(d => d.type === 'thermo'); (th.length ? th : ds.filter(isTemp).slice(0, 1)).forEach(d => list.push([d, th.length > 1 ? r.name + ' · ' + d.name : r.name])); }
      const heat = list.filter(([d]) => d.type === 'thermo' && d.cur != null && d.target > d.cur + 0.2).length;
      return dsHead('Heizungen', lockSum + '<span class="t-sum"><b>' + heat + '</b> ' + (heat === 1 ? 'Raum heizt' : 'Räume heizen') + '</span><span class="t-sum"><b>' + (st.avg == null ? '–' : fmt(st.avg) + ' °C') + '</b> Ø Ist</span>') +
        '<section class="ds-grid ds-heat ' + (list.length > 12 ? 'ds-g4' : 'ds-g3') + '">' + list.map(x => dsThermo(x[0], x[1])).join('') + '</section>';
    }
    if (k === 'licht') {
      const on = K.devs.filter(d => isLight(d) && d.on), off = K.devs.filter(d => isLight(d) && !d.on).length;
      return dsHead('Lampen', lockSum + '<span class="t-sum"><i class="bulb"></i><b>' + on.length + '</b> ' + (on.length === 1 ? 'Licht' : 'Lichter') + ' an</span>',
        canCtl() && on.length ? '<button class="t-btn ds-act" type="button" data-k="scene" data-id="aus">' + svg('power') + 'Alle aus</button>' : '') +
        '<section class="ds-grid ds-g4 ds-lamps">' + on.map(d => tDevHtml(d).replace('<small>', '<small>' + esc(roomName(d.room)) + ' · ')).join('') +
        '<p class="ds-more">' + ico('info') + (on.length ? 'Nur eingeschaltete Lampen · aus: ' + off : 'Alle Lampen sind aus.') + '</p></section>';
    }
    if (k === 'rollo') {
      const rows = rs.map(r => [r, roomDevs(r.id).filter(d => d.type === 'blind')]).filter(x => x[1].length);
      const known = K.devs.filter(d => d.type === 'blind' && !noFb(d)), zu = known.filter(d => (d.pos || 0) >= 100).length, dis = canCtl() ? '' : ' disabled';
      return dsHead('Rollläden', lockSum + '<span class="t-sum"><b>' + zu + '/' + known.length + '</b> zu</span>', canCtl() ? '<button class="t-btn ds-act" type="button" data-k="grp" data-id="*" data-act="down">' + svg('down') + 'Alle ab</button>' : '') +
        '<section class="ds-grid ds-g2 ds-blinds">' + rows.map(([r, bl]) => {
          const kn = bl.filter(d => !noFb(d)), p = kn.length ? Math.round(kn.reduce((a, d) => a + (d.pos || 0), 0) / kn.length) : null;
          const sub = p == null ? '<span class="t-unk">Position unbekannt</span>' : '<span class="pos" style="--val:' + p + '%"><i></i></span>' + (p >= 100 ? 'zu' : p <= 0 ? 'offen' : 'zu ' + p + ' %');
          return '<div class="t-blind"><span class="dn">' + esc(r.name) + (bl.length > 1 ? '<em> · ' + bl.length + ' Rollläden</em>' : '') + '<small>' + sub + '</small></span><span class="t-bb">' +
            '<button class="up" type="button" data-k="grp" data-id="' + esc(r.id) + '" data-act="up"' + dis + ' aria-label="' + esc(r.name) + ' auf">' + svg('down') + '</button>' +
            '<button class="stop" type="button" data-k="grp" data-id="' + esc(r.id) + '" data-act="stop"' + (bl.some(d => d.caps && d.caps.stop) ? dis : ' disabled') + ' aria-label="' + esc(r.name) + ' stoppen">STOPP</button>' +
            '<button type="button" data-k="grp" data-id="' + esc(r.id) + '" data-act="down"' + dis + ' aria-label="' + esc(r.name) + ' ab">' + svg('down') + '</button></span></div>';
        }).join('') + '<p class="ds-more">' + ico('info') + 'Ein Knopf fährt alle Rollläden des Raums · einzelne über „Haus“ und den Raum</p></section>';
    }
    if (k === 'kalender') return dsCalHtml();
    if (k === 'heute') {
      const b = DS.brief;
      return dsHead('Heute', '<span class="t-sum">von Haus-KI</span>') + '<section class="ds-today t-br-txt">' +
        (!b ? '<p class="ds-wait"><span class="spinner" aria-hidden="true"></span>Haus-KI stellt den Überblick zusammen …</p>' : b.error ? '<p class="ds-wait">Das hat nicht geklappt: ' + esc(b.error) + '</p>' : briefHtml(b.text)) + '</section>';
    }
    if (k === 'wetter') return dsWxHtml();
    if (k === 'verbrauch') return dsMtHtml();
    if (k === 'fotos') return dsFotoHtml();
    if (k === 'uhr') {
      const sl = S.sl || { level: 'ok' }, act = (sl.reasons || []).filter(r => !r.paused);
      return '<section class="ds-clock"><b class="ds-clock-t">' + H.hm(Date.now()) + '</b><span class="ds-clock-d">' + esc(tDate()) + '</span>' +
        '<div class="ds-clock-mood"><span class="orb" aria-hidden="true"></span>' + esc(act.length ? act[0].text : 'Alles ruhig im Haus') + '</div>' +
        (st.lights ? '<div class="ds-clock-sub"><i class="bulb"></i>' + st.lights + (st.lights === 1 ? ' Licht' : ' Lichter') + ' an</div>' : '') + '</section>';
    }
    if (k.indexOf('raum:') === 0) {
      const id = k.slice(5), r = rs.find(x => x.id === id); if (!r) return '';
      const ds = roomDevs(id), on = ds.filter(d => isLight(d) && d.on).length, t = roomTemp(id);
      return dsHead(r.name, lockSum + (ds.some(isLight) ? '<span class="t-sum"><i class="bulb"></i><b>' + on + '</b> ' + (on === 1 ? 'Licht' : 'Lichter') + ' an</span>' : '') +
        (t && t.cur != null && !t.stale ? '<span class="t-sum"><b>' + fmt(t.cur) + ' °C</b> Ist</span>' : '')) + '<div class="ds-room-page">' + roomColsHtml(id, false) + '</div>';
    }
    return '';
  }

  /* Einstellungen am Tablet (Zahnrad) */
  function dsSetRow(p, n, len) {
    const ok = dsAvail(p, Object.assign({}, DS.edit, { skip: false }));
    const sub = ok ? DS_KINDS[p.k][2] : p.k === 'kalender' || p.k === 'heute' ? 'braucht Haus-KI (Einstellungen › Sprache)' : 'gerade nicht verfügbar';
    return '<li class="ds-set-row' + (p.on ? '' : ' is-off') + '"><span class="ds-move"><button type="button" data-k="ds-up" data-id="' + n + '"' + (n ? '' : ' disabled') + ' aria-label="' + esc(dsName(p)) + ' nach oben">' + svg('down') + '</button>' +
      '<button type="button" data-k="ds-down" data-id="' + n + '"' + (n < len - 1 ? '' : ' disabled') + ' aria-label="' + esc(dsName(p)) + ' nach unten">' + svg('down') + '</button></span>' +
      '<span class="ds-set-ic">' + svg(DS_KINDS[p.k][1]) + '</span><span class="ds-set-n">' + esc(p.k === 'raum' ? 'Raum: ' + dsName(p) : dsName(p)) + '<small>' + esc(sub) + '</small></span>' +
      '<span class="stepper ds-sec"><button class="stepper-btn" type="button" data-k="ds-sec-" data-id="' + n + '"' + (p.sec <= DS_SECS[0] ? ' disabled' : '') + ' aria-label="kürzer">' + ico('minus') + '</button>' +
      '<output class="stepper-value"><b>' + p.sec + '</b><small>Sek.</small></output><button class="stepper-btn" type="button" data-k="ds-sec+" data-id="' + n + '"' + (p.sec >= 300 ? ' disabled' : '') + ' aria-label="länger">' + ico('plus') + '</button></span>' +
      '<label class="switch"><input type="checkbox" data-k="ds-on" data-id="' + n + '"' + (p.on ? ' checked' : '') + ' aria-label="' + esc(dsName(p)) + ' zeigen"><span class="switch-track"></span></label>' +
      (p.k === 'raum' || p.k === 'app' ? '<button class="ds-del" type="button" data-k="ds-del" data-id="' + n + '" aria-label="' + esc(dsName(p)) + ' entfernen">' + svg('trash') + '</button>' : '<span class="ds-del"></span>') + '</li>';
  }
  function dsSetHtml() {
    const e = DS.edit, seg = (k, v, label) => '<button class="segmented-item" type="button" data-k="ds-opt" data-id="' + k + '" data-v="' + v + '" aria-pressed="' + (String(e[k]) === String(v)) + '">' + label + '</button>';
    const add = ['haus', 'heizung', 'licht', 'rollo', 'kalender', 'heute', 'uhr'].filter(k => !e.pages.some(p => p.k === k)).map(k => '<option value="' + k + '">' + DS_KINDS[k][0] + '</option>').join('') +
      rooms().map(r => '<option value="raum:' + esc(r.id) + '">Raum: ' + esc(r.name) + '</option>').join('') +
      (tabletMode() === 'all' ? H.apps().map(a => '<option value="app:' + esc(a.id) + '">App: ' + esc(a.name) + '</option>').join('') : '');
    return '<div class="t-sheet-bg" data-k="ds-set-close"></div><section class="t-sheet ds-set-sheet" role="dialog" aria-modal="true" aria-labelledby="ds-set-t">' +
      '<div class="t-sheet-head"><h2 id="ds-set-t">Diashow</h2><label class="switch ds-master"><input type="checkbox" data-k="ds-master"' + (e.on ? ' checked' : '') + ' aria-label="Diashow an"><span class="switch-track"></span></label>' +
      '<span class="subtle">' + (e.on ? 'An' : 'Aus') + '</span><div class="grow"></div><button class="t-btn" type="button" data-k="ds-set-close">' + svg('check') + 'Fertig</button></div>' +
      '<div class="ds-set-body"><div><div class="kicker">Seiten und Reihenfolge</div><ul class="ds-set-list">' + e.pages.map((p, n) => dsSetRow(p, n, e.pages.length)).join('') + '</ul>' +
      (add && e.pages.length < 24 ? '<div class="ds-add"><select class="select" id="ds-add-sel" aria-label="Seite auswählen">' + add + '</select><button class="t-btn" type="button" data-k="ds-add">' + svg('plus') + 'Hinzufügen</button></div>' : '') + '</div>' +
      '<div class="ds-set-side"><div class="kicker">Verhalten</div>' +
      '<div class="ds-opt"><b>Nach Berührung weiter nach</b><div class="segmented">' + seg('resume', 30, '30 s') + seg('resume', 60, '60 s') + seg('resume', 120, '2 min') + seg('resume', 300, '5 min') + '</div></div>' +
      '<div class="ds-opt"><b>Leere Seiten überspringen</b><span>„Lampen“, wenn alles aus ist</span><label class="switch"><input type="checkbox" data-k="ds-skip"' + (e.skip ? ' checked' : '') + ' aria-label="Leere Seiten überspringen"><span class="switch-track"></span></label></div>' +
      '<div class="ds-opt"><b>Übergang</b><div class="segmented">' + seg('fx', 'fade', 'Blenden') + seg('fx', 'slide', 'Schieben') + seg('fx', 'none', 'Ohne') + '</div></div>' +
      '<div class="ds-opt"><b>Nur zu bestimmten Zeiten</b><span>sonst wie bisher Nachtdimmung</span><label class="switch"><input type="checkbox" data-k="ds-hours"' + (e.hours ? ' checked' : '') + ' aria-label="Nur zu bestimmten Zeiten"><span class="switch-track"></span></label>' +
      '<div class="ds-hours"><input class="input" type="time" data-k="ds-from" value="' + esc(e.from) + '"' + (e.hours ? '' : ' disabled') + ' aria-label="von"><span>bis</span><input class="input" type="time" data-k="ds-to" value="' + esc(e.to) + '"' + (e.hours ? '' : ' disabled') + ' aria-label="bis"></div></div>' +
      '<p class="hint">Gilt für dieses Konto und wird auf dem Server gespeichert. Meldungen aus Haus-KI unterbrechen die Diashow immer.</p></div></div></section>';
  }
  function dsOpenSet() {
    const f = $('#tablet'); if (!f) return;
    closeSheet();
    if (!DS.edit) DS.edit = JSON.parse(JSON.stringify(dsCfg()));
    let el = $('#ds-set'); if (!el) { el = document.createElement('div'); el.id = 'ds-set'; el.className = 'ds-set'; f.appendChild(el); }
    const sc = el.querySelector('.ds-set-body'), top = sc ? sc.scrollTop : 0;
    el.innerHTML = dsSetHtml();
    const sc2 = el.querySelector('.ds-set-body'); if (sc2) sc2.scrollTop = top;
    dsBar();
  }
  async function dsCloseSet() {
    const el = $('#ds-set'), e = DS.edit; if (el) el.remove();
    DS.edit = null; if (!e) return;
    DS.cfg = e; S.me.user.slides = e;
    try { const r = await api('PUT', '/api/me/slides', e); DS.cfg = r.slides; S.me.user.slides = r.slides; }
    catch (err) { toast(err.message, true); }
    DS.t0 = Date.now(); DS.until = 0;
    if (!DS.cfg.on && T.view === 'haus' && T.page !== 'haus') { T.page = 'haus'; paintTablet(false); }
    dsBar(true);
  }
  document.addEventListener('click', e => {
    const el = e.target.closest && e.target.closest('[data-k]'); if (!el || !$('#tablet')) return;
    const k = el.dataset.k, n = +el.dataset.id, ed = DS.edit;
    if (k === 'ds-pp') { if (DS.until > Date.now()) { DS.until = 0; DS.t0 = Date.now(); } else DS.until = Date.now() + 3600000; dsBar(true); }
    else if (k === 'ds-go') dsGo(n);
    else if (k === 'ds-set') { if (S.knx && S.knx.tpin && S.knx.tpin.slides) pinAsk('Diashow einstellen', 'Die Diashow-Einstellungen sind mit der Tablet-PIN geschützt.', dsOpenSet); else dsOpenSet(); }
    else if (k === 'ds-set-close') dsCloseSet();
    else if (!ed) return;
    else if (k === 'ds-up' && n > 0) { ed.pages.splice(n - 1, 0, ed.pages.splice(n, 1)[0]); dsOpenSet(); }
    else if (k === 'ds-down' && n < ed.pages.length - 1) { ed.pages.splice(n + 1, 0, ed.pages.splice(n, 1)[0]); dsOpenSet(); }
    else if (k === 'ds-sec-' || k === 'ds-sec+') {
      const p = ed.pages[n]; if (!p) return;
      p.sec = k === 'ds-sec+' ? (DS_SECS.find(x => x > p.sec) || 300) : (DS_SECS.slice().reverse().find(x => x < p.sec) || 5);
      dsOpenSet();
    }
    else if (k === 'ds-del') { ed.pages.splice(n, 1); dsOpenSet(); }
    else if (k === 'ds-opt') { ed[el.dataset.id] = el.dataset.id === 'resume' ? +el.dataset.v : el.dataset.v; dsOpenSet(); }
    else if (k === 'ds-add') {
      const v = ($('#ds-add-sel') || {}).value || ''; if (!v) return;
      const m = /^(raum|app):(.+)$/.exec(v); ed.pages.push(m ? { k: m[1], id: m[2], sec: 15, on: true } : { k: v, sec: 15, on: true }); dsOpenSet();
    }
  });
  document.addEventListener('change', e => {
    const el = e.target, ed = DS.edit; if (!ed || !el.dataset || !el.closest || !el.closest('#ds-set')) return;
    const k = el.dataset.k;
    if (k === 'ds-on') ed.pages[+el.dataset.id].on = el.checked;
    else if (k === 'ds-master') ed.on = el.checked;
    else if (k === 'ds-skip') ed.skip = el.checked;
    else if (k === 'ds-hours') ed.hours = el.checked;
    else if (k === 'ds-from' && el.value) ed.from = el.value;
    else if (k === 'ds-to' && el.value) ed.to = el.value;
    else return;
    if (k !== 'ds-from' && k !== 'ds-to') dsOpenSet();
  });
  /* Berühren hält an (nicht die Leiste selbst) */
  document.addEventListener('pointerdown', e => { if (e.target.closest && e.target.closest('#tablet') && !e.target.closest('.ds-bar')) dsPause(); }, true);
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && $('#ds-set')) dsCloseSet(); });

  /* ---------------------------------------------------------------- Sprechen am Tablet (seit 2.9.0)
     Knopf gedrückt halten, sprechen, loslassen. Aufnahme höchstens 10 s, HomeHub reicht sie an Haus-KI weiter. */
  const VC = { rec: null, chunks: [], stream: null, t0: 0, max: null, down: false, hide: null };
  const micHtml = () => S.me.voice ? '<button class="t-btn t-mic" type="button" data-mic aria-label="Gedrückt halten und sprechen" title="Gedrückt halten und sprechen">' + svg('mic') + 'Sprechen</button>' : '';
  const voiceBox = () => S.me.voice ? '<div class="t-voice" id="t-voice" role="status" aria-live="polite" hidden></div>' : '';
  function vShow(cls, html, ms) {
    const el = $('#t-voice'); if (!el) return;
    clearTimeout(VC.hide); el.className = 't-voice ' + cls; el.innerHTML = html; el.hidden = false;
    if (ms) VC.hide = setTimeout(() => { el.hidden = true; }, ms);
  }
  async function voiceStart() {
    if (VC.rec || !canCtl()) return;
    VC.down = true; resetIdle();
    if (!navigator.mediaDevices || !window.MediaRecorder) return vShow('is-err', '<b>Kein Mikrofon verfügbar</b><small>Der Browser erlaubt Aufnahmen nur über HTTPS.</small>', 5000);
    try { VC.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); }
    catch (e) { return vShow('is-err', '<b>Mikrofon nicht erlaubt</b><small>Bitte im Browser für diese Seite freigeben.</small>', 6000); }
    if (!VC.down) { VC.stream.getTracks().forEach(t => t.stop()); return; }   /* schon wieder losgelassen */
    const type = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'].find(t => MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(t)) || '';
    VC.chunks = []; VC.rec = new MediaRecorder(VC.stream, type ? { mimeType: type } : undefined);
    VC.rec.ondataavailable = e => { if (e.data && e.data.size) VC.chunks.push(e.data); };
    VC.rec.onstop = voiceSend;
    VC.rec.start(); VC.t0 = Date.now();
    VC.max = setTimeout(voiceStop, 10000);
    const m = $('.t-mic'); if (m) m.classList.add('is-rec');
    vShow('is-rec', '<span class="t-wave"></span><b>Ich höre zu …</b><small>Loslassen zum Senden</small>');
  }
  function voiceStop() {
    VC.down = false; clearTimeout(VC.max);
    const m = $('.t-mic'); if (m) m.classList.remove('is-rec');
    if (VC.rec && VC.rec.state !== 'inactive') VC.rec.stop();
  }
  /* Antwort vorlesen: Stimme aus Haus-KI (Piper, WAV), sonst die Stimme des Browsers */
  let vAudio = null;
  function voiceSay(j) {
    if (vAudio) { try { vAudio.pause(); URL.revokeObjectURL(vAudio.src); } catch (e) { /* egal */ } vAudio = null; }
    const browser = () => { if (j.text && window.speechSynthesis) { try { const u = new SpeechSynthesisUtterance(j.text); u.lang = 'de-DE'; speechSynthesis.cancel(); speechSynthesis.speak(u); } catch (e) { /* ohne Ton */ } } };
    if (!j.audio) return browser();
    try {
      const bin = atob(j.audio), buf = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
      const a = new Audio(URL.createObjectURL(new Blob([buf], { type: j.audioType || 'audio/wav' })));
      vAudio = a; a.onended = () => { URL.revokeObjectURL(a.src); if (vAudio === a) vAudio = null; };
      a.play().catch(browser);
    } catch (e) { browser(); }
  }
  async function voiceSend() {
    const rec = VC.rec, dur = Date.now() - VC.t0; VC.rec = null;
    if (VC.stream) { VC.stream.getTracks().forEach(t => t.stop()); VC.stream = null; }
    const blob = new Blob(VC.chunks, { type: (rec && rec.mimeType) || 'audio/webm' });
    if (dur < 600 || blob.size < 400) return vShow('is-err', '<b>Zu kurz</b><small>Knopf gedrückt halten, sprechen, dann loslassen.</small>', 4000);
    vShow('is-busy', '<span class="spinner" aria-hidden="true"></span><b>Verstehe …</b>');
    try {
      const r = await fetch('/api/voice', { method: 'POST', credentials: 'same-origin', headers: { 'X-Requested-With': 'HomeHub', 'Content-Type': blob.type || 'audio/webm' }, body: blob });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'Fehler ' + r.status);
      vShow('is-ok', (j.heard ? '<small>„' + esc(j.heard) + '“</small>' : '') + '<b>' + esc(j.text || 'Erledigt.') + '</b>', 8000);
      if (H.store.get('hh-voice-speak', true)) voiceSay(j);
      if (j.timer && j.timer.seconds > 0) addTimer(j.timer.label || 'Timer', j.timer.seconds);
      load();
    } catch (e) { vShow('is-err', '<b>Das hat nicht geklappt</b><small>' + esc(e.message) + '</small>', 7000); }
  }
  document.addEventListener('pointerdown', e => { if (e.target.closest && e.target.closest('[data-mic]')) { e.preventDefault(); voiceStart(); } });
  document.addEventListener('pointerup', () => { if (VC.down || VC.rec) voiceStop(); });
  document.addEventListener('pointercancel', () => { if (VC.down || VC.rec) voiceStop(); });
  document.addEventListener('contextmenu', e => { if (e.target.closest && e.target.closest('[data-mic]')) e.preventDefault(); });
  document.addEventListener('keydown', e => { if ((e.key === ' ' || e.key === 'Enter') && e.target.matches && e.target.matches('[data-mic]') && !e.repeat) { e.preventDefault(); voiceStart(); } });
  document.addEventListener('keyup', e => { if ((e.key === ' ' || e.key === 'Enter') && e.target.matches && e.target.matches('[data-mic]')) voiceStop(); });
  /* ---------------------------------------------------------------- Meldungen aus Haus-KI (seit 2.13.0, Konzept mockup/konzept-tablet-meldungen.md)
     Alle 15 s über HomeHub abholen (GET /api/voice/alerts). Meldung groß mit OK, Timer mit Gong alle 10 s (höchstens 2 min),
     Erinnerung/Nachricht mit kurzem Ton. OK bestätigt bei HomeHub (POST /api/voice/alerts/ack). Laufende Timer als Chips. */
  const AL = { poll: null, tick: null, items: [], done: new Set(), cur: null, timers: [], gong: null, ctx: null, brief: null };
  const fx = () => S.me.voiceFx || {};
  const liveTimers = () => { const now = Date.now(); return AL.timers.filter(t => t.end > now); };
  const mmss = s => s >= 3600 ? Math.floor(s / 3600) + ' Std. ' + String(Math.floor(s % 3600 / 60)).padStart(2, '0') + ' Min.' : Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  const ringP = t => Math.max(0, Math.min(1, (t.end - Date.now()) / 1000 / (t.total || 1))).toFixed(3);   /* Ring = verbleibender Anteil */
  /* Anwesenheit (seit 2.14.0, Entwurf 18): „3 von 4 zu Hause“, nur wenn in den Einstellungen eingerichtet */
  function presHtml() {
    const p = K.pres; if (!p || !p.people || !p.people.length) return '';
    const n = p.people.filter(x => x.home).length;
    return '<span class="t-sum" title="' + esc(p.people.map(x => x.name + (x.home ? ' zu Hause' : ' weg')).join(', ')) + '"><i class="led' + (n ? '' : ' led-off') + '"></i><b>' + n + '</b> von ' + p.people.length + ' zu Hause</span>';
  }
  function timersHtml(max) {
    return liveTimers().slice(0, max || 3).map(t => t.kind === 'reminder'
      ? '<button class="t-sum t-tm is-rem" type="button" data-k="t-timers"><span class="t-tm-ic">' + svg('bell') + '</span><span><small>' + H.hm(t.end) + ' · Erinnerung</small><b>' + esc(t.label) + '</b></span></button>'
      : '<button class="t-sum t-tm" type="button" data-k="t-timers" aria-label="Timer ' + esc(t.label) + '"><span class="t-tm-ring" data-tm="' + t.end + '" style="--p:' + ringP(t) + '"></span><span><small>' + esc(t.label) + '</small><b class="num" data-tml="' + t.end + '">' + mmss(Math.round((t.end - Date.now()) / 1000)) + '</b></span></button>').join('');
  }
  function setTimers(list) {
    const now = Date.now(), old = AL.timers;
    AL.timers = (list || []).map(t => { const o = old.find(x => x.label === t.label && x.kind === t.kind);
      return { label: t.label, kind: t.kind, end: now + t.left * 1000, total: o ? Math.max(o.total, t.left) : t.left }; });
    paintTimers();
  }
  function addTimer(label, secs) {
    AL.timers = AL.timers.filter(x => !(x.label === label && x.kind === 'timer')).concat([{ label, kind: 'timer', end: Date.now() + secs * 1000, total: secs }]);
    paintTimers();
  }
  function paintTimers() { if (T.view === 'haus' && $('#t-main')) paintTablet(false); if ($('#t-tmpop')) openTimers(); }
  function timerTick() {
    const now = Date.now(); let gone = false;
    $$('#tablet [data-tml]').forEach(e => { const s = Math.round((+e.dataset.tml - now) / 1000); if (s <= 0) gone = true; else e.textContent = mmss(s); });
    $$('#tablet [data-tm]').forEach(e => { const t = AL.timers.find(x => x.end === +e.dataset.tm); if (t) e.style.setProperty('--p', ringP(t)); });
    if (gone) { paintTimers(); setTimeout(alertPoll, 1500); }   /* Timer abgelaufen: Meldung gleich abholen */
  }
  async function alertPoll() {
    if (!$('#tablet') || !fx().alerts) return;
    let j; try { j = await api('GET', '/api/voice/alerts'); } catch (e) { return; }
    if (!$('#tablet')) return;
    setTimers(j.timers);
    for (const a of j.alerts || []) if (!AL.done.has(a.id) && !AL.items.some(x => x.id === a.id)) AL.items.push(a);
    if (j.error && H.isAdmin()) console.warn('Meldungen:', j.error);
    paintAlert();
  }
  const AL_KIND = { timer: ['timer', 'Timer'], reminder: ['bell', 'Erinnerung'], message: ['msg', 'Nachricht'] };
  function paintAlert() {
    const f = $('#tablet'); if (!f) return;
    let el = $('#t-alert'); const a = AL.items[0];
    if (!a) { stopGong(); if (el) el.remove(); AL.cur = null; return; }
    const n = AL.items.length;
    if (AL.cur === a.id && el) { const c = el.querySelector('.t-al-n'); if (c) c.textContent = n > 1 ? '1 von ' + n : ''; return; }
    stopGong(); AL.cur = a.id;
    if (T.night) wake(); else resetIdle();
    if (!el) { el = document.createElement('div'); el.id = 't-alert'; el.className = 't-al-layer'; f.appendChild(el); }
    const k = AL_KIND[a.kind] || AL_KIND.message;
    el.innerHTML = '<div class="t-al t-al-' + esc(a.kind) + '" role="alertdialog" aria-modal="true" aria-labelledby="t-al-t"><div class="t-al-top"><span class="t-al-ic">' + svg(k[0]) + '</span>' +
      '<span class="t-al-k">' + k[1] + ' · ' + H.hm((a.created || 0) * 1000 || Date.now()) + '</span><span class="t-al-n">' + (n > 1 ? '1 von ' + n : '') + '</span></div>' +
      '<h2 id="t-al-t">' + esc(a.text) + '</h2><div class="t-al-act"><button class="t-al-ok" type="button" data-k="t-al-ok">OK</button>' +
      '<button class="t-btn" type="button" data-k="t-al-say">' + svg('speaker') + 'Nochmal vorlesen</button></div></div>';
    const ok = el.querySelector('.t-al-ok'); if (ok) ok.focus();
    chime(a.kind === 'timer');
    setTimeout(() => { if (AL.cur === a.id && H.store.get('hh-voice-speak', true)) voiceSay(a); }, 1300);
    if (a.kind === 'timer') { const end = Date.now() + 120000; AL.gong = setInterval(() => { if (Date.now() > end || AL.cur !== a.id) stopGong(); else chime(true); }, 10000); }
  }
  function stopGong() { clearInterval(AL.gong); AL.gong = null; }
  function hush() {
    if (vAudio) { try { vAudio.pause(); URL.revokeObjectURL(vAudio.src); } catch (e) { /* egal */ } vAudio = null; }
    try { if (window.speechSynthesis) speechSynthesis.cancel(); } catch (e) { /* egal */ }
  }
  function alertOk() {
    const a = AL.items.shift(); stopGong(); hush();
    if (a) { AL.done.add(a.id); api('POST', '/api/voice/alerts/ack', { ids: [a.id] }).catch(() => { /* HomeHub verwirft sie nach 10 min */ }); }
    AL.cur = null; paintAlert();
  }
  /* Ton ohne Datei (offline): kurzer Zweiklang, beim Timer ein Dreiklang */
  function chime(strong) {
    try {
      const C = AL.ctx || (AL.ctx = new (window.AudioContext || window.webkitAudioContext)());
      if (C.state === 'suspended') C.resume();
      (strong ? [660, 880, 660] : [880, 1175]).forEach((hz, i) => {
        const o = C.createOscillator(), g = C.createGain(), t = C.currentTime + i * 0.3;
        o.type = 'sine'; o.frequency.value = hz;
        g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.3, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 1.2);
        o.connect(g); g.connect(C.destination); o.start(t); o.stop(t + 1.3);
      });
    } catch (e) { /* ohne Ton */ }
  }
  function openTimers() {
    const f = $('#tablet'); if (!f) return;
    let el = $('#t-tmpop'); const ts = liveTimers(), now = Date.now();
    if (!el) { el = document.createElement('div'); el.id = 't-tmpop'; el.className = 't-tm-layer'; f.appendChild(el); }
    el.innerHTML = '<section class="t-tm-pop" role="dialog" aria-labelledby="t-tm-t"><div class="t-tm-head"><h2 id="t-tm-t">Läuft an diesem Tablet</h2><button class="t-btn sq" type="button" data-k="t-tm-close" aria-label="Schließen">' + svg('x') + '</button></div>' +
      (ts.length ? ts.map(t => '<div class="t-tm-row">' + (t.kind === 'reminder' ? '<span class="t-tm-ic">' + svg('bell') + '</span>' : '<span class="t-tm-ring big" data-tm="' + t.end + '" style="--p:' + ringP(t) + '"></span>') +
        '<span class="grow"><b>' + esc(t.label) + '</b><small>' + (t.kind === 'reminder' ? 'Erinnerung · ' : 'Timer · fertig um ') + H.hm(t.end) + '</small></span>' +
        (t.kind === 'reminder' ? '<b>' + (t.end - now < 3600000 ? 'in ' + Math.max(1, Math.round((t.end - now) / 60000)) + ' Min.' : 'in ' + Math.round((t.end - now) / 3600000) + ' Std.') + '</b>' : '<b class="num" data-tml="' + t.end + '">' + mmss(Math.round((t.end - now) / 1000)) + '</b>') + '</div>').join('')
        : '<p class="t-tm-none">Gerade läuft nichts.</p>') +
      '<p class="t-tm-hint">' + svg('mic') + 'Abbrechen per Sprache: „Timer abbrechen“ · Neu: „Timer 5 Minuten für Pizza“</p></section>';
  }
  /* Heute: Familien-Überblick aus Haus-KI. Reiner Text; „Wort:“ am Zeilenanfang wird fett. */
  function briefHtml(t) {
    return t.split(/\n+/).map(x => x.trim()).filter(Boolean).map((x, i) => { const m = /^([^:]{2,24}):\s*(.+)$/.exec(x);
      return '<p' + (i === 0 && !m ? ' class="lead"' : '') + '>' + (m ? '<b>' + esc(m[1]) + ':</b> ' + esc(m[2]) : esc(x)) + '</p>'; }).join('');
  }
  async function openBrief() {
    const f = $('#tablet'); if (!f) return;
    closeSheet();
    let el = $('#t-brief');
    if (!el) { el = document.createElement('div'); el.id = 't-brief'; el.className = 't-br-layer'; f.appendChild(el); }
    const head = '<div class="t-sheet-head"><span class="t-al-ic">' + svg('cal') + '</span><h2 id="t-br-t">Heute · ' + esc(tDate()) + '</h2><div class="grow"></div>';
    const close = '<button class="t-btn" type="button" data-k="t-br-close">' + svg('x') + 'Schließen</button></div>';
    el.innerHTML = '<section class="t-br" role="dialog" aria-modal="true" aria-labelledby="t-br-t">' + head + close + '<div class="t-br-txt"><p class="t-br-wait"><span class="spinner" aria-hidden="true"></span>Haus-KI stellt den Überblick zusammen …</p></div></section>';
    try {
      const j = await api('GET', '/api/voice/briefing'); AL.brief = j;
      if (!$('#t-brief')) return;
      el.innerHTML = '<section class="t-br" role="dialog" aria-modal="true" aria-labelledby="t-br-t">' + head + '<button class="t-btn" type="button" data-k="t-br-say">' + svg('speaker') + 'Vorlesen</button>' + close +
        '<div class="t-br-txt">' + briefHtml(j.text) + '</div><p class="t-br-foot">Von Haus-KI · nur Familien-Themen, keine Termine, Fristen oder Dokumente</p></section>';
    } catch (e) {
      const t = el.querySelector('.t-br-txt'); if (t) t.innerHTML = '<p class="t-br-wait">Das hat nicht geklappt: ' + esc(e.message) + '</p>';
    }
  }
  function closeBrief() { const el = $('#t-brief'); if (el) el.remove(); hush(); AL.brief = null; }
  const todayHtml = () => S.me.voice && fx().today ? '<button class="t-btn" type="button" data-k="t-today">' + svg('cal') + 'Heute</button>' : '';
  function startAlerts() {
    AL.tick = setInterval(timerTick, 1000);
    if (fx().alerts) { alertPoll(); AL.poll = setInterval(alertPoll, 15000); }
  }
  function stopAlerts() { clearInterval(AL.tick); clearInterval(AL.poll); stopGong(); hush(); AL.items = []; AL.cur = null; AL.timers = []; }
  document.addEventListener('click', e => {
    const el = e.target.closest && e.target.closest('[data-k]');
    const k = el ? el.dataset.k : '';
    if (k === 't-al-ok') alertOk();
    else if (k === 't-al-say') { const a = AL.items[0]; if (a) { stopGong(); voiceSay(a); } }
    else if (k === 't-timers') openTimers();
    else if (k === 't-tm-close' || (e.target.id === 't-tmpop')) { const x = $('#t-tmpop'); if (x) x.remove(); }
    else if (k === 't-today') openBrief();
    else if (k === 't-br-close' || e.target.id === 't-brief') closeBrief();
    else if (k === 't-br-say' && AL.brief) voiceSay(AL.brief);
  });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || !$('#tablet')) return;
    if ($('#t-tmpop')) $('#t-tmpop').remove(); else if ($('#t-brief')) closeBrief();
  });
  function paintTablet(full) {
    const f = $('#tablet'); if (!f) return;
    f.setAttribute('data-mode', tabletMode());
    if (full) f.querySelector('.t-body').innerHTML = (tabletMode() === 'all' ? tRailHtml() : '') + '<main class="t-main" id="t-main"></main>';
    if ((T.view === 'haus' && !(T.drag && !T.sheet)) || full) { const m = $('#t-main'); m.classList.toggle('knx-locked', locked() && T.view === 'haus'); m.innerHTML = tMainHtml(); if (T.view !== 'haus') H.hookFrame(H.getApp(T.view)); }
    const rail = f.querySelector('.t-rail'); if (rail && !full) rail.outerHTML = tRailHtml();
    if (T.view !== 'haus' && T.sheet) closeSheet(); else paintSheet();
    $('#t-mood').innerHTML = tMoodHtml();
    f.setAttribute('data-ds', T.view === 'haus' ? T.page.replace(/:.*/, '') : 'app');
    dsBar();
    $('#t-night-mood').innerHTML = '<span class="orb" aria-hidden="true"></span><span>' + esc(S.sl && S.sl.level !== 'ok' ? (S.sl.reasons.find(r => !r.paused) || { text: '' }).text : 'Alles ruhig im Haus') + '</span>';
    /* Rot weckt die Anzeige */
    if (S.sl && S.sl.level === 'err' && T.night) wake();
  }
  function tick() {
    const t = H.hm(Date.now());
    $$('#tablet .t-clock b, #tablet .t-night-clock, #tablet .ds-clock-t').forEach(e => { e.textContent = t; });
    $$('#tablet .t-date span, #tablet .t-night-date, #tablet .ds-clock-d').forEach(e => { e.textContent = tDate(); });
  }
  function sleepScreen() { const f = $('#tablet'); if (!f) return; closeSheet(); T.night = true; f.setAttribute('data-view', 'night'); nightPhoto(); }
  /* Nachts Foto mit Uhr (seit 2.20.0, Einstellungen › Fotos): sehr gedimmt, wechselt alle 5 min */
  async function nightPhoto() {
    const n = $('#tablet .t-night'); if (!n) return;
    clearTimeout(T.nightPh);
    if (!T.night || !(S.knx && S.knx.photos && S.knx.photos.night)) { n.classList.remove('has-photo'); n.style.removeProperty('--ph'); return; }
    await dsPhotos(); const l = DS.ph || []; if (!l.length) return;
    DS.phI++; n.style.setProperty('--ph', 'url("/api/photos/' + l[DS.phI % l.length].id + '")'); n.classList.add('has-photo');
    T.nightPh = setTimeout(nightPhoto, 5 * 60000);
  }
  function wake() { const f = $('#tablet'); if (!f) return; T.night = false; f.removeAttribute('data-view'); resetIdle(); }
  function resetIdle() { clearTimeout(T.idle); if ($('#tablet')) T.idle = setTimeout(sleepScreen, IDLE_MS); sheetIdle(); }
  function pageTablet() {
    if (!H.hasKnx() && !H.apps().length) { location.hash = '#/'; return; }
    T.view = H.hasKnx() ? 'haus' : (H.apps()[0] || {}).id; T.page = 'haus';
    document.body.classList.add('is-tablet');
    const f = document.createElement('div'); f.className = 't-frame'; f.id = 'tablet';
    f.innerHTML = '<header class="t-top"><div class="t-clock"><b></b><div class="t-date"><span></span><strong>' + esc(S.me.user.name) + '</strong></div></div><div class="grow"></div>' +
      '<button class="t-mood" id="t-mood" type="button" data-act="why" aria-label="Hausstatus – Gründe anzeigen"></button>' + micHtml() + todayHtml() + H.themeBtn('t-btn sq').replace('icon-btn ', '') +
      '<button class="t-btn" type="button" data-k="t-exit">' + svg(S.me.user.role === 'Tablet' ? 'lock' : 'back') + (S.me.user.role === 'Tablet' ? 'Beenden' : 'Zurück') + '</button></header>' +
      '<div class="t-body"></div>' + voiceBox() + '<div class="t-night" role="button" tabindex="0" aria-label="Bildschirm aufwecken" data-k="t-wake"><div class="t-night-clock"></div><div class="t-night-date"></div>' +
      '<div class="t-night-mood" id="t-night-mood"></div><div class="t-night-hint">Nachtdimmung · Tippen zum Aufwecken</div></div>';
    document.body.appendChild(f);
    tick(); paintTablet(true);
    load().then(() => { paintTablet(T.view === 'haus'); startPoll(() => { if (T.view === 'haus') paintTablet(false); }); });
    T.clock = setInterval(tick, 15000); resetIdle(); startAlerts(); dsStart();
    S.onStatus = () => paintTablet(false);
    S.leave = () => { closeSheet(); stopPoll(); stopAlerts(); dsStop(); clearInterval(T.clock); clearTimeout(T.idle); S.onStatus = null; f.remove(); document.body.classList.remove('is-tablet'); };
  }
  /* PIN-Abfrage am Tablet (seit 2.19.0, Mockup automatik.html „pin“); geprüft wird auf dem Server */
  function pinAsk(title, text, ok) {
    if (!(S.knx && S.knx.tpin)) return ok();
    let pin = '';
    const d = document.createElement('div'); d.className = 'modal-backdrop'; d.id = 'dlg-exit';
    const dots = () => '<div class="au-pin-dots" aria-label="' + pin.length + ' Ziffern">' + [0, 1, 2, 3, 4, 5, 6, 7].slice(0, Math.max(4, pin.length)).map(i => '<i' + (i < pin.length ? ' class="on"' : '') + '></i>').join('') + '</div>';
    d.innerHTML = '<div class="modal au-pin" role="dialog" aria-modal="true" aria-labelledby="pin-t"><div class="modal-head"><h3 id="pin-t">' + ico('lock', 'ico') + ' ' + title + '</h3></div><div class="modal-body">' +
      '<p class="card-sub">' + text + '</p><div id="pin-dots">' + dots() + '</div><p class="form-error" role="alert" hidden></p>' +
      '<div class="au-pad">' + ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'x', '0', 'ok'].map(k => '<button type="button" data-pin="' + k + '"' + (k === 'x' ? ' aria-label="Löschen"' : k === 'ok' ? ' aria-label="Bestätigen" class="is-ok"' : '') + '>' + (k === 'x' ? '⌫' : k === 'ok' ? svg('check') : k) + '</button>').join('') + '</div></div>' +
      '<div class="modal-foot"><span class="grow"></span><button class="btn btn-secondary" type="button" data-close style="height:64px;padding:0 26px">Abbrechen</button></div></div>';
    const err = m => { const p = d.querySelector('.form-error'); p.textContent = m; p.hidden = !m; };
    d.addEventListener('click', async e => {
      if (e.target === d || e.target.closest('[data-close]')) { d.remove(); return; }
      const b = e.target.closest('[data-pin]'); if (!b) return;
      const k = b.dataset.pin;
      if (k === 'x') pin = pin.slice(0, -1);
      else if (k === 'ok') {
        if (pin.length < 4) return err('Mindestens 4 Ziffern.');
        try { await api('POST', '/api/tablet/pin', { pin }); d.remove(); ok(); return; }
        catch (x) { pin = ''; err(x.message); }
      } else if (pin.length < 8) { pin += k; err(''); }
      d.querySelector('#pin-dots').innerHTML = dots();
    });
    document.body.appendChild(d);
  }
  /* ---------------------------------------------------------------- Verlauf im Raum-Blatt (seit 2.19.0) */
  const HI = { room: '', days: 1, d: null, err: '' };
  async function histLoad(room, days) {
    HI.room = room; HI.days = days; HI.d = null; HI.err = ''; paintSheet();
    try { HI.d = await api('GET', '/api/history/room/' + encodeURIComponent(room) + '?days=' + days); } catch (e) { HI.err = e.message; }
    if (T.sheet === room && T.rsTab === 'hist') paintSheet();
  }
  const durTxt = ms => { const m = Math.round(ms / 60000); return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h ' + (m % 60 ? (m % 60) + ' min' : ''); };
  function histChart(x) {
    const W = 340, Hh = 180, L = 30, R = 8, T0 = 10, B = 22, span = x.now - x.from || 1;
    const t = x.temps; if (!t.length) return '<p class="card-sub">' + (x.thermo ? 'Noch keine Messwerte – der Verlauf sammelt seit HomeHub 2.19.0 alle 10 Minuten.' : 'In diesem Raum gibt es keine Heizung mit Ist-Temperatur.') + '</p>';
    const v = t.flatMap(p => p[2] != null ? [p[1], p[2]] : [p[1]]), lo = Math.floor(Math.min(...v) - 0.5), hi = Math.ceil(Math.max(...v) + 0.5);
    const xs = ts => L + (W - L - R) * (ts - x.from) / span, ys = y => T0 + (Hh - T0 - B) * (hi - y) / (hi - lo || 1);
    let g = '<svg class="au-chart" viewBox="0 0 ' + W + ' ' + Hh + '" role="img" aria-label="Temperaturverlauf">';
    for (let i = 1; i < t.length; i++) if (t[i - 1][2] != null && t[i - 1][2] > t[i - 1][1] + 0.2) g += '<rect class="au-c-heat" x="' + xs(t[i - 1][0]).toFixed(1) + '" y="' + T0 + '" width="' + Math.max(1, xs(t[i][0]) - xs(t[i - 1][0])).toFixed(1) + '" height="' + (Hh - T0 - B) + '"/>';
    const stepY = hi - lo > 6 ? 2 : 1;
    for (let y = Math.ceil(lo); y <= hi; y += stepY) g += '<line class="au-c-grid" x1="' + L + '" x2="' + (W - R) + '" y1="' + ys(y).toFixed(1) + '" y2="' + ys(y).toFixed(1) + '"/><text class="au-c-ax" x="' + (L - 6) + '" y="' + (ys(y) + 4).toFixed(1) + '">' + y + '°</text>';
    const ticks = x.days === 1 ? [0, 6, 12, 18, 24].map(h => [x.from + h * 3600000, String(h)]) : Array.from({ length: 5 }, (z, i) => { const ts = x.from + span * i / 4, d = new Date(ts); return [ts, d.getDate() + '.' + (d.getMonth() + 1) + '.']; });
    for (const [ts, l] of ticks) g += '<text class="au-c-ax au-c-x" x="' + Math.min(W - R, xs(ts)).toFixed(1) + '" y="' + (Hh - 6) + '">' + l + '</text>';
    const sp = t.filter(p => p[2] != null);
    if (sp.length) { let d = 'M' + xs(sp[0][0]).toFixed(1) + ' ' + ys(sp[0][2]).toFixed(1); for (let i = 1; i < sp.length; i++) d += ' H' + xs(sp[i][0]).toFixed(1) + ' V' + ys(sp[i][2]).toFixed(1); g += '<path class="au-c-soll" d="' + d + '"/>'; }
    g += '<path class="au-c-ist" d="M' + t.map(p => xs(p[0]).toFixed(1) + ' ' + ys(p[1]).toFixed(1)).join(' L') + '"/>';
    const lp = t[t.length - 1];
    g += '<circle class="au-c-pt" cx="' + xs(lp[0]).toFixed(1) + '" cy="' + ys(lp[1]).toFixed(1) + '" r="4.5"/>';
    return g + '</svg>';
  }
  function histHtml(room) {
    const segs = '<div class="segmented seg-full">' + [[1, 'Heute'], [7, '7 Tage'], [30, '30 Tage']].map(([n, l]) => '<button class="segmented-item" type="button" data-k="hist-days" data-id="' + n + '" aria-pressed="' + (HI.days === n) + '">' + l + '</button>').join('') + '</div>';
    if (HI.room !== room || (!HI.d && !HI.err)) return segs + '<div style="text-align:center;padding:30px"><span class="spinner" aria-label="Lädt"></span></div>';
    if (HI.err) return segs + '<p class="card-sub">' + esc(HI.err) + '</p>';
    const x = HI.d, f = x.facts, last = x.temps[x.temps.length - 1];
    return segs + '<div class="au-chart-box">' + (last ? '<div class="au-c-now-txt"><b>' + H.hm(last[0]) + '</b> Ist ' + fmt(last[1]) + ' °C' + (last[2] != null ? ' · Soll ' + fmt(last[2]) + ' °C' : '') + '</div>' : '') + histChart(x) + '</div>' +
      (x.temps.length ? '<div class="au-legend"><span><i class="au-sw-ist"></i>Ist</span><span><i class="au-sw-soll"></i>Soll</span><span><i class="au-sw-heat"></i>heizt (geschätzt)</span></div>' : '') +
      '<div class="au-facts"><div><b>' + (x.temps.length ? durTxt(f.heatMs) : '–') + '</b><small>geheizt' + (x.days === 1 ? ' heute' : '') + '</small></div><div><b>' + (f.min != null ? fmt(f.min) + ' – ' + fmt(f.max) + ' °C' : '–') + '</b><small>Spanne</small></div>' +
      '<div><b>' + (x.days === 1 ? durTxt(f.lightMs) : '–') + '</b><small>Licht an' + (x.days === 1 ? '' : ' (nur heute)') + '</small></div></div>' +
      (x.lanes.length ? '<div class="kicker">Licht und Rollläden heute</div><div class="au-lanes">' + x.lanes.map(l => '<div class="au-lane"><span title="' + esc(l.name) + '">' + esc(l.name) + '</span><div>' +
        l.spans.map(s => '<i class="' + (l.type === 'blind' ? 'au-l-down' : 'au-l-on') + '" style="left:' + ((s[0] - x.from) / 864000).toFixed(2) + '%;width:' + Math.max(0.4, (s[1] - s[0]) / 864000).toFixed(2) + '%" title="' + H.hm(s[0]) + '–' + H.hm(s[1]) + '"></i>').join('') + '</div></div>').join('') + '</div>' +
        '<p class="hint">Rollläden: grau = zu. Aus dem Protokoll (30 Tage).</p>' : '');
  }
  function exitTablet() {
    if (S.me.user.role !== 'Tablet') { location.hash = '#/'; return; }
    if (S.knx && S.knx.tpin) return pinAsk('Tablet-Ansicht beenden', 'PIN eingeben. Danach wird das Tablet-Konto abgemeldet.', () => H.logout());
    const d = document.createElement('div'); d.className = 'modal-backdrop'; d.id = 'dlg-exit';
    d.innerHTML = '<div class="modal" role="dialog" aria-modal="true" aria-labelledby="exit-t" style="width:min(440px,100%)"><div class="modal-head"><h3 id="exit-t">Tablet-Ansicht beenden</h3>' +
      '<button class="icon-btn" type="button" data-close aria-label="Schließen" style="width:64px;height:64px">' + ico('x', 'ico') + '</button></div>' +
      '<div class="modal-body"><p>Das Tablet wird abgemeldet. Zum erneuten Start ist die Anmeldung mit dem Tablet-Konto nötig.</p></div>' +
      '<div class="modal-foot"><button class="btn btn-secondary" type="button" data-close style="height:64px;padding:0 26px">Abbrechen</button>' +
      '<button class="btn btn-primary" type="button" data-k="t-logout" style="height:64px;padding:0 26px">' + svg('logout') + 'Abmelden</button></div></div>';
    d.addEventListener('click', e => { if (e.target === d || e.target.closest('[data-close]')) d.remove(); });
    document.body.appendChild(d);
  }

  /* ================================================================ Ereignisse (beide Seiten) */
  const tempTimers = {};
  document.addEventListener('click', e => {
    if ($('#tablet')) resetIdle();
    const el = e.target.closest('[data-k]'); if (!el || el.tagName === 'INPUT') return;
    const k = el.dataset.k, id = el.dataset.id, d = K.devs.find(x => x.id === id);
    if (k === 'toggle-room') {
      /* Raum antippen öffnet das Raum-Blatt (Handy von unten, PC rechts); im Raum-Reiter zurück zu „Alle Räume“ */
      if (V.room !== 'all') { V.room = 'all'; paintHaus(); }
      else openSheet(id);
    }
    else if (k === 'room-sheet') {
      /* Raum-Chip im Haus-Widget der Übersicht: zur Haus-Seite und Blatt öffnen */
      e.preventDefault();
      if ($('#haus-body')) openSheet(id); else { V.pending = id; location.hash = '#/haus'; }
    }
    else if (k === 'pin') { if (H.togglePin) H.togglePin(id).then(ok => { if (ok) paintSheet(); }); }
    else if (k === 'room-filter') { V.room = id; paintHaus(); }
    else if (k === 'type-filter') { V.type = id; paintHaus(); }
    else if (k === 'scene') runScene(id, el);
    else if (k === 'auto-skip') autoSkip(id === '1');
    else if (k === 'grp') {
      const act = el.dataset.act;
      if (act === 'light-on' || act === 'light-off') roomLights(id, act === 'light-on');
      else {
        const all = id === '*', bl = (all ? K.devs : roomDevs(id)).filter(x => x.type === 'blind' && (act !== 'stop' || (x.caps && x.caps.stop)));
        const tag = newTag('Rollläden ' + (all ? 'im Haus' : roomName(id)) + (act === 'up' ? ' auf' : act === 'stop' ? ' Stopp' : ' ab'));
        Promise.all(bl.map(x => cmd(x.id, act, tag))).then(paintAll); paintAll();
      }
    }
    else if (k === 'up' || k === 'down' || k === 'stop') { cmd(id, k).then(paintAll); paintAll(); }
    else if (k === 'set-on' || k === 'set-off') { set([{ id, on: k === 'set-on' }]); toast(d.name + (k === 'set-on' ? ' eingeschaltet.' : ' ausgeschaltet.')); }
    else if ((k === 't+' || k === 't-') && d) {
      const v = Math.min(d.max || 26, Math.max(d.min || 12, Math.round(((d.target || 21) + (k === 't+' ? 0.5 : -0.5)) * 2) / 2));
      remember(id, { target: v, limit: null }); const out = $('#t-' + CSS.escape(id)); if (out) out.textContent = fmt(v);
      const row = el.closest('.thermo'); if (row) { const bs = row.querySelectorAll('.stepper-btn'); bs[0].disabled = v <= (d.min || 12); bs[1].disabled = v >= (d.max || 26); }
      clearTimeout(tempTimers[id]); tempTimers[id] = setTimeout(() => set([{ id, target: v }]).then(paintAll), 700);
    }
    else if (k === 't-room') roomLights(id, el.getAttribute('aria-pressed') !== 'true');
    else if (k === 't-sheet') openSheet(id);
    else if (k === 't-sheet-close') { T.rsTab = 'dev'; closeSheet(); }
    else if (k === 'rs-tab') { T.rsTab = id; if (id === 'hist') histLoad(T.sheet, HI.days); else paintSheet(); }
    else if (k === 'hist-days') histLoad(T.sheet, +id);
    else if (k === 't-view') { T.view = id; T.page = 'haus'; paintTablet(true); }
    else if (k === 't-mode') { T.mode = id; H.store.set('hh-sl-tablet-mode', id); if (id === 'knx') T.view = 'haus'; paintTablet(true); }
    else if (k === 't-wake') wake();
    else if (k === 't-exit') exitTablet();
    else if (k === 't-logout') { const x = $('#dlg-exit'); if (x) x.remove(); H.logout(); }
  });
  document.addEventListener('change', e => {
    const el = e.target; if (!el.dataset || !el.dataset.k) return;
    const k = el.dataset.k, id = el.dataset.id;
    if (k === 'on') { set([{ id, on: el.checked }]).then(paintAll); }
    else if (k === 'room-on') roomLights(id, el.checked);
    else if (k === 'level') { el.dataset.dragging = ''; const v = +el.value; set([{ id, level: v }]).then(paintAll); }
    else if (k === 'pos') { el.dataset.dragging = ''; const v = +el.value; set([{ id, pos: v }]).then(paintAll); }
  });
  document.addEventListener('input', e => {
    const el = e.target; if (!el.classList || !el.classList.contains('slider') || !el.dataset.k) return;
    el.dataset.dragging = '1'; el.style.setProperty('--val', el.value + '%');
    const o = el.dataset.out && document.getElementById(el.dataset.out); if (o) o.textContent = el.value + ' %';
  });
  ['pointerdown', 'keydown', 'touchstart'].forEach(ev => document.addEventListener(ev, () => { if ($('#tablet')) resetIdle(); }, { passive: true }));
  function paintAll() { if ($('#tablet')) paintTablet(T.view === 'haus' ? false : false); else paintHaus(); }

  H.PAGES.haus = pageHaus;
  H.PAGES.tablet = pageTablet;
})();
