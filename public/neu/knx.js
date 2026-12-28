/* HomeHub „Statuslicht“ – KNX einrichten (nur Admins): Verbindung, Räume, Geräte mit
   Gruppenadressen und Lesetest, Szenen-Zuordnung, Busmonitor, Import/Export als Liste.
   Speichern: PUT /api/admin/config { rooms, devices } bzw. { knx }. Jede Änderung wird sofort gespeichert. */
'use strict';
(function () {
  const H = window.HH, { S, $, $$, esc, ico, svg, api, toast } = H;

  const TYPES = { light: 'Licht (Ein/Aus)', dimmer: 'Dimmer', blind: 'Rollladen / Jalousie', thermo: 'Heizung / Thermostat', switch: 'Steckdose', sensor: 'Fühler (nur anzeigen)' };
  const TYPE_ICON = { light: 'bulb', dimmer: 'bulb', blind: 'blind', thermo: 'thermo', switch: 'power', sensor: 'thermo' };
  /* [Feld, Bezeichnung, Größe/Pflicht, Beispiel, Hinweis] – wie im bisherigen Portal und passend zur Serverprüfung */
  const FIELDS = {
    light: [['ga', 'Schalten', '1 Bit, Pflicht', '1/1/10', 'Das Schaltobjekt des Aktors.'], ['gaStatus', 'Rückmeldung Schalten', '1 Bit, empfohlen', '1/1/11', 'Statusobjekt des Aktors.']],
    dimmer: [['ga', 'Helligkeit setzen', '1 Byte, Pflicht', '1/1/20', 'Objekt „Helligkeitswert“ (0–100 %).'], ['gaSwitch', 'Schalten Ein/Aus', '1 Bit, empfohlen', '1/1/21', 'Objekt „Schalten“ des Dimmaktors.'],
      ['gaStatus', 'Status Helligkeit', '1 Byte', '1/1/22', 'Rückmeldung „Helligkeitswert“.'], ['gaSwitchStatus', 'Status Ein/Aus', '1 Bit, optional', '1/1/23', 'Viele Aktoren melden nur dieses.']],
    blind: [['ga', 'Position', '1 Byte', '2/1/1', 'Fahren auf eine Position (0–100 %).'], ['gaMove', 'Auf / Ab', '1 Bit', '2/1/2', '0 = auf, 1 = ab. Position oder Auf/Ab ist nötig.'],
      ['gaStop', 'Stopp', '1 Bit, optional', '2/1/3', 'Zeigt die Stopp-Taste.'], ['gaStatus', 'Status Position', '1 Byte, optional', '2/1/4', 'Rückmeldung der Position.']],
    thermo: [['gaStatus', 'Isttemperatur', '2 Byte, empfohlen', '3/1/2', 'Zeigt die aktuelle Raumtemperatur.'],
      ['gaTargetStatus', 'Status Solltemperatur', '2 Byte, Pflicht bei Verschiebung', '3/1/3', 'Vom Regler tatsächlich verwendeter Sollwert.'],
      ['gaShift', 'Sollwertverschiebung', '2 Byte (K), optional', '5/1/0', 'Für Aktoren ohne beschreibbaren Sollwert (z. B. MDT). HomeHub rechnet den Wunschwert in eine Verschiebung um.'],
      ['ga', 'Solltemperatur setzen', '2 Byte, leer bei Verschiebung', '3/1/1', 'Nur für Regler, die eine absolute Solltemperatur annehmen.']]
  };
  FIELDS.switch = FIELDS.light;
  FIELDS.sensor = [['ga', 'Messwert', '2 Byte, Pflicht', '5/0/0', 'Isttemperatur (9.001) oder Helligkeit (9.004). Wird nur gelesen.'],
    ['gaTargetStatus', 'Sollwert (Status)', '2 Byte, optional', '5/2/0', 'Vom Regler verwendeter Sollwert, nur zur Anzeige. Nur bei Temperatur.']];
  const ALLGA = ['ga', 'gaStatus', 'gaSwitch', 'gaSwitchStatus', 'gaMove', 'gaStop', 'gaTargetStatus', 'gaShift'];
  const gaOk = ga => { const m = /^(\d{1,2})\/(\d)\/(\d{1,3})$/.exec(ga || ''); return !!m && +m[1] <= 31 && +m[2] <= 7 && +m[3] <= 255; };
  const newId = p => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);

  const V = { q: '', room: 'all', edit: null, read: null, mon: false, monTimer: null, log: null, mode: null, test: null, impMsg: '', all: false };
  const rooms = () => (S.me.knx && S.me.knx.rooms) || [];
  const devs = () => (S.me.knx && S.me.knx.devices) || [];
  const roomName = id => (rooms().find(r => r.id === id) || { name: '?' }).name;
  const devCfg = d => { const o = { id: d.id, room: d.room, name: d.name, type: d.type, aliases: d.aliases || [] }; if (d.type === 'sensor') o.unit = d.unit || 'C'; if (d.type === 'thermo' && d.gaShift) o.shiftMax = d.shiftMax || 3; for (const f of ALLGA) o[f] = d[f] || ''; return o; };
  /* Heizung: Pflicht ist eine Solltemperatur-Adresse oder Verschiebung + Soll-Status (seit 2.15.0) */
  const thermoOk = e => !!e.ga || !!(e.gaShift && e.gaTargetStatus);

  /* Räume/Geräte speichern und Bootstrap neu laden (Seite bleibt offen) */
  async function save(body, okMsg) {
    try {
      const had = rooms().length > 0;
      const r = await api('PUT', '/api/admin/config', body);
      const me = await api('GET', '/api/me'); S.me = me; S.sl = me.statuslight;
      if (r.errors && r.errors.length) { toast(r.errors.join(' · '), true); paint(); return false; }
      if (okMsg) toast(okMsg);
      /* Shell nur neu, wenn „Haus“ in der Navigation erscheint/verschwindet; sonst Seite an Ort und Stelle */
      if ((rooms().length > 0) !== had) { const y = scrollY; H.renderShell(); H.route(); scrollTo(0, y); } else paint();
      return true;
    } catch (e) { toast(e.message, true); return false; }
  }
  const saveRooms = (rs, msg) => save({ rooms: rs, devices: devs().filter(d => rs.some(r => r.id === d.room)).map(devCfg) }, msg);
  const saveDevs = (ds, msg) => save({ devices: ds.map(devCfg) }, msg);

  /* ---------------------------------------------------------------- Verbindung */
  function connHtml() {
    const k = S.me.knx || {}, sl = S.sl || {}, r = (sl.reasons || []).find(x => x.kind === 'knx'), ok = sl.knx && sl.knx.ok, mode = V.mode || k.mode || 'tunnel';
    const t = V.test;
    return '<section class="card anchor knx-block" id="verbindung" aria-labelledby="v-t"><div class="card-title-row"><span class="app-icon app-icon-sm" style="--c:var(--c-knx)">' + svg('chip') + '</span>' +
      '<div class="grow"><h3 id="v-t">Gateway-Verbindung</h3><p>KNX/IP-Schnittstelle im Heimnetz</p></div></div>' +
      '<div class="status-row"><div class="grow"><b>' + (!k.gw ? 'Nicht eingerichtet' : r ? 'Keine Antwort seit ' + esc(H.when(r.since)) : ok ? 'Verbunden' : 'Verbindung wird aufgebaut …') + '</b>' +
      '<small>' + devs().length + ' Geräte · ' + rooms().length + ' Räume' + (S.me.settings && S.me.settings.knxError && !ok ? ' · ' + esc(S.me.settings.knxError) : '') + '</small></div>' +
      (!k.gw ? '<span class="pill pill-neutral"><i class="led led-off"></i>Aus</span>' : r ? '<span class="pill pill-err"><i class="led led-err"></i>Getrennt</span>' : ok ? '<span class="pill pill-ok"><i class="led"></i>Verbunden</span>' : '<span class="pill pill-warn"><i class="led led-warn"></i>Wartet</span>') + '</div>' +
      '<form id="kconn" novalidate><div class="ga-grid" style="margin-top:16px;grid-template-columns:minmax(0,2fr) minmax(0,1fr)"><div class="field"><label class="label" for="kgw">IP-Adresse</label><input class="input mono" id="kgw" value="' + esc(k.gw || '') + '" inputmode="decimal" spellcheck="false" placeholder="192.168.1.40"></div>' +
      '<div class="field"><label class="label" for="kport">Port</label><input class="input mono" id="kport" value="' + esc(k.port || '3671') + '" inputmode="numeric"></div></div>' +
      '<div class="field" style="margin-top:14px"><span class="label" id="kmode-l">Modus</span><div class="segmented seg-full" role="group" aria-labelledby="kmode-l">' +
      [['tunnel', 'Tunnel'], ['route', 'Routing'], ['knxd', 'knxd']].map(m => '<button class="segmented-item" type="button" data-k2="mode" data-v="' + m[0] + '" aria-pressed="' + (mode === m[0]) + '">' + m[1] + '</button>').join('') + '</div>' +
      '<span class="hint">Tunnel: direkte Verbindung zur Schnittstelle (empfohlen). Routing: Multicast an einen IP-Router. knxd: lokaler Dienst.</span></div>' +
      (t ? '<div class="result' + (t.busy ? ' result-warn' : t.ok ? '' : ' result-err') + '" role="status">' + ico(t.busy ? 'refresh' : t.ok ? 'check' : 'err') + '<div><b>' + esc(t.message) + '</b><small>Test um ' + esc(H.hm(t.ts)) + '</small></div></div>' : '') +
      '<div class="card-foot"><button class="btn btn-secondary" type="button" data-k2="test">' + svg('refresh') + 'Verbindung testen</button><button class="btn btn-primary" type="submit">Speichern</button></div></form></section>';
  }
  const connBody = () => ({ gw: $('#kgw').value.trim(), port: +$('#kport').value || 3671, mode: V.mode || (S.me.knx && S.me.knx.mode) || 'tunnel' });

  /* ---------------------------------------------------------------- Räume */
  function roomsHtml() {
    const rs = rooms();
    return '<section class="card anchor knx-block" id="raeume" aria-labelledby="r-t"><div class="card-title-row"><span class="icon-box">' + ico('home') + '</span>' +
      '<div class="grow"><h3 id="r-t">Räume</h3><p>Reihenfolge gilt für Haus, Tablet und Suche</p></div><span class="badge badge-neutral">' + rs.length + '</span></div>' +
      (rs.length ? '<div class="list">' + rs.map((r, i) => { const n = devs().filter(d => d.room === r.id).length;
        return '<div class="room-row"><input class="input grow" value="' + esc(r.name) + '" data-k2="rname" data-v="' + esc(r.id) + '" maxlength="40" aria-label="Name von ' + esc(r.name) + '">' +
          '<span class="tag" title="' + n + (n === 1 ? ' Gerät' : ' Geräte') + '">' + n + '</span>' +
          '<button class="icon-btn" type="button" data-k2="rup" data-v="' + esc(r.id) + '"' + (i ? '' : ' disabled') + ' aria-label="' + esc(r.name) + ' nach oben">' + ico('down', 'ico-s rot') + '</button>' +
          '<button class="icon-btn" type="button" data-k2="rdown" data-v="' + esc(r.id) + '"' + (i < rs.length - 1 ? '' : ' disabled') + ' aria-label="' + esc(r.name) + ' nach unten">' + ico('down') + '</button>' +
          '<button class="icon-btn" type="button" data-k2="rdel" data-v="' + esc(r.id) + '" aria-label="' + esc(r.name) + ' löschen">' + ico('trash') + '</button></div>'; }).join('') + '</div>'
        : '<p class="card-sub">Noch keine Räume. Lege den ersten Raum an.</p>') +
      '<form class="add-row" id="kroom-add" novalidate><input class="input" id="knr" placeholder="Neuer Raum, z. B. Garten" aria-label="Neuer Raum" maxlength="40"><button class="btn btn-secondary" type="submit">' + svg('plus') + 'Anlegen</button></form>' +
      '<p class="hint" style="margin-top:8px">Neue Räume gib unter <a class="link" href="#/benutzer">Benutzer und Rechte</a> für Mitglieder frei.</p></section>';
  }
  function moveRoom(id, dir) {
    const rs = rooms().slice(), i = rs.findIndex(r => r.id === id), j = i + dir;
    if (i < 0 || j < 0 || j >= rs.length) return;
    [rs[i], rs[j]] = [rs[j], rs[i]]; saveRooms(rs);
  }
  function delRoom(id) {
    const r = rooms().find(x => x.id === id), n = devs().filter(d => d.room === id).length;
    const d = document.createElement('div'); d.className = 'modal-backdrop'; d.id = 'dlg-room';
    d.innerHTML = '<div class="modal" role="dialog" aria-modal="true" aria-labelledby="dr-t"><div class="modal-head"><h3 id="dr-t">' + esc(r.name) + ' löschen?</h3><button class="icon-btn" type="button" data-close aria-label="Schließen">' + ico('x') + '</button></div>' +
      '<div class="modal-body"><p>' + (n ? 'Im Raum ' + (n === 1 ? 'ist 1 Gerät' : 'sind ' + n + ' Geräte') + ' eingetragen. ' + (n === 1 ? 'Es wird' : 'Sie werden') + ' mit gelöscht. ' : '') + 'Am KNX-Bus ändert sich nichts.</p></div>' +
      '<div class="modal-foot"><button class="btn btn-secondary" type="button" data-close>Abbrechen</button><button class="btn btn-danger" type="button" id="dr-go">' + svg('trash') + 'Löschen</button></div></div>';
    d.addEventListener('click', e => { if (e.target === d || e.target.closest('[data-close]')) d.remove(); });
    document.body.appendChild(d); $('#dr-go').focus();
    $('#dr-go').onclick = async () => { d.remove(); await saveRooms(rooms().filter(x => x.id !== id), r.name + ' gelöscht.'); };
  }

  /* ---------------------------------------------------------------- Geräte */
  function gasHtml(d) {
    const f = FIELDS[d.type] || [];
    return '<div class="gas">' + f.filter(x => d[x[0]]).map(x => '<span class="ga" title="' + esc(x[1]) + '">' + esc(x[1].split(' ')[0]) + ' <code>' + esc(d[x[0]]) + '</code></span>').join('') + '</div>';
  }
  function fbHtml(d) {
    const st = d.type === 'blind' ? !!d.gaStatus : !!(d.gaStatus || d.gaSwitchStatus || d.gaTargetStatus);
    if (!st) return '<span class="pill pill-warn"><i class="led led-warn"></i>Keine Status-Adresse</span>';
    return d.fb ? '<span class="pill pill-ok"><i class="led"></i>Antwortet</span>' : '<span class="pill pill-neutral"><i class="led led-off"></i>Noch keine Antwort</span>';
  }
  function devsHtml() {
    const q = V.q.toLowerCase(), rs = rooms();
    let list = devs().filter(d => (V.room === 'all' || d.room === V.room) && (!q || (d.name + ' ' + roomName(d.room) + ' ' + ALLGA.map(f => d[f] || '').join(' ')).toLowerCase().includes(q)));
    list.sort((a, b) => rs.findIndex(r => r.id === a.room) - rs.findIndex(r => r.id === b.room));
    const total = list.length, LIMIT = 25; if (!V.all && !q) list = list.slice(0, LIMIT);
    return '<section class="anchor section" id="geraete" aria-labelledby="g-t"><div class="section-head"><h3 class="section-title" id="g-t">Geräte</h3><span class="badge badge-neutral">' + devs().length + '</span><span class="rule"></span></div>' +
      '<div class="toolbar"><div class="input-group">' + ico('search') + '<input class="input" type="search" id="kq" value="' + esc(V.q) + '" placeholder="Name, Raum oder Adresse" aria-label="Geräte suchen"></div>' +
      '<select class="select" id="kroom" aria-label="Raum filtern"><option value="all">Alle Räume</option>' + rs.map(r => '<option value="' + esc(r.id) + '"' + (V.room === r.id ? ' selected' : '') + '>' + esc(r.name) + '</option>').join('') + '</select>' +
      '<button class="btn btn-primary" type="button" data-k2="dnew"' + (rs.length ? '' : ' disabled title="Zuerst einen Raum anlegen"') + '>' + svg('plus') + 'Gerät hinzufügen</button></div>' +
      (V.edit && !V.edit.id ? editHtml() : '') +
      (list.length ? '<div class="table-wrap"><table class="table table-stack"><thead><tr><th>Gerät</th><th>Typ</th><th>Gruppenadressen</th><th>Rückmeldung</th><th><span class="sr-only">Aktionen</span></th></tr></thead><tbody>' +
        list.map(d => '<tr class="' + (V.edit && V.edit.id === d.id ? 'is-selected' : '') + '"><td class="cell-name" data-label="Gerät"><div class="kdev-name"><span class="dev-icon' + (d.type === 'light' || d.type === 'dimmer' ? ' is-lamp' : ' is-knx') + '">' + ico(TYPE_ICON[d.type]) + '</span>' +
          '<div><b>' + esc(d.name) + '</b><small>' + esc(roomName(d.room)) + '</small></div></div></td><td data-label="Typ">' + esc(TYPES[d.type]) + '</td><td data-label="Adressen">' + gasHtml(d) + '</td>' +
          '<td data-label="Rückmeldung">' + fbHtml(d) + '</td><td class="cell-actions"><button class="btn btn-secondary btn-sm" type="button" data-k2="dedit" data-v="' + esc(d.id) + '">' + svg('edit') + 'Bearbeiten</button></td></tr>' +
          (V.edit && V.edit.id === d.id ? '<tr><td colspan="5" style="padding:0;border:0">' + editHtml() + '</td></tr>' : '')).join('') + '</tbody></table></div>'
        : '<div class="empty"><h3>' + (devs().length ? 'Keine passenden Geräte' : 'Noch keine Geräte') + '</h3><p>' + (devs().length ? 'Ändere Suche oder Raumfilter.' : 'Füge Geräte einzeln hinzu oder importiere eine Liste (unten).') + '</p></div>') +
      (total > list.length ? '<div class="table-foot"><span>' + list.length + ' von ' + total + ' Geräten · sortiert nach Raum</span><button class="btn btn-ghost btn-sm" type="button" data-k2="dall">' + svg('down') + 'Alle anzeigen</button></div>' : '') + '</section>';
  }
  function editHtml() {
    const e = V.edit, f = FIELDS[e.type].filter(x => !(e.type === 'sensor' && e.unit === 'lx' && x[0] === 'gaTargetStatus')), rd = V.read;
    const dupl = e.ga ? devs().filter(x => x.id !== e.id && x.ga === e.ga).map(x => x.name) : [];
    return '<div class="card edit-card" style="margin:16px 0" aria-labelledby="e-t"><form id="kdev-form" novalidate><div class="card-title-row"><span class="dev-icon' + (e.type === 'light' || e.type === 'dimmer' ? ' is-lamp' : ' is-knx') + '">' + ico(TYPE_ICON[e.type]) + '</span>' +
      '<div class="grow"><h3 id="e-t">' + (e.id ? 'Gerät bearbeiten' : 'Neues Gerät') + '</h3><p>' + esc((e.name || 'Ohne Namen') + ' · ' + roomName(e.room)) + '</p></div>' +
      '<button class="icon-btn" type="button" data-k2="dclose" aria-label="Bearbeiten schließen">' + ico('x') + '</button></div>' +
      '<div class="knx-form-grid"><div class="field"><label class="label" for="fname">Name</label><input class="input" id="fname" value="' + esc(e.name) + '" maxlength="60" placeholder="z. B. Deckenlicht"></div>' +
      '<div class="field"><label class="label" for="froom">Raum</label><select class="select" id="froom">' + rooms().map(r => '<option value="' + esc(r.id) + '"' + (e.room === r.id ? ' selected' : '') + '>' + esc(r.name) + '</option>').join('') + '</select></div>' +
      '<div class="field"><label class="label" for="ftype">Typ</label><select class="select" id="ftype">' + Object.keys(TYPES).map(t => '<option value="' + t + '"' + (e.type === t ? ' selected' : '') + '>' + TYPES[t] + '</option>').join('') + '</select></div>' +
      (e.type === 'sensor' ? '<div class="field"><label class="label" for="funit">Messgröße</label><select class="select" id="funit"><option value="C"' + (e.unit !== 'lx' ? ' selected' : '') + '>Temperatur (°C)</option><option value="lx"' + (e.unit === 'lx' ? ' selected' : '') + '>Helligkeit (lx)</option></select></div>' : '') +
      '<div class="field knx-alias"><label class="label" for="falias">Zweitnamen <span class="opt">· optional</span></label><input class="input" id="falias" value="' + esc((e.aliases || []).join(', ')) + '" maxlength="250" placeholder="z. B. Flurlicht oben, Licht oben">' +
      '<span class="hint">Durch Komma getrennt. Für Sprache (Haus-KI) und Suche, angezeigt wird weiter der Name.</span></div></div>' +
      '<div class="form-sub">Gruppenadressen · ' + esc(TYPES[e.type]) + '</div><div class="ga-grid">' +
      f.map(x => { const v = e[x[0]] || '', bad = v && !gaOk(v);
        return '<div class="field"><label class="label" for="ga-' + x[0] + '">' + esc(x[1]) + ' <span class="opt">· ' + esc(x[2]) + '</span></label><input class="input ga-input' + (bad ? ' is-invalid' : '') + '" id="ga-' + x[0] + '" data-ga="' + x[0] + '" value="' + esc(v) + '" placeholder="' + x[3] + '" inputmode="numeric" spellcheck="false"' + (bad ? ' aria-invalid="true"' : '') + '>' +
          (bad ? '<span class="field-error">' + ico('err') + 'Format wie 1/1/10 (Haupt 0–31, Mitte 0–7, Unter 0–255)</span>' : x[4] ? '<span class="hint">' + esc(x[4]) + '</span>' : '') + '</div>'; }).join('') + '</div>' +
      (e.type === 'thermo' ? '<div class="ga-grid" style="margin-top:12px"><div class="field"><label class="label" for="fshift">Größte Verschiebung <span class="opt">· wie im Aktor eingestellt</span></label><select class="select" id="fshift">' +
        [1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5, 6, 7, 8, 10].map(v => '<option value="' + v + '"' + ((e.shiftMax || 3) === v ? ' selected' : '') + '>± ' + String(v.toFixed(1)).replace('.', ',') + ' K</option>').join('') +
        '</select><span class="hint">Nur mit Sollwertverschiebung. Steht in der ETS beim Heizungsaktor („Max setpoint offset“).</span></div></div>' : '') +
      (dupl.length ? '<p class="hint" style="margin-top:10px;color:var(--warn-text)">Die Adresse ' + esc(e.ga) + ' nutzt auch „' + esc(dupl.join('“, „')) + '“ (erlaubt, z. B. für Gruppen).</p>' : '') +
      '<details style="margin-top:14px"><summary class="hint" style="cursor:pointer;min-height:32px;display:flex;align-items:center">Welche Adressen braucht welcher Typ?</summary><div class="types">' +
      [['light', 'power', 'Schalter', 'Schalten · Status'], ['dimmer', 'bulb', 'Dimmer', 'Helligkeit · Schalten · Status'], ['blind', 'blind', 'Rollladen', 'Position oder Auf/Ab · Stopp · Status'], ['thermo', 'thermo', 'Heizung', 'Soll setzen oder Verschiebung + Soll-Status · Ist']]
        .map(t => '<div class="type-box' + ((e.type === t[0] || (e.type === 'switch' && t[0] === 'light')) ? ' is-current' : '') + '"><b>' + svg(t[1]) + t[2] + '</b>' + t[3] + '</div>').join('') + '</div></details>' +
      (e.id ? '<div class="readtest" role="status"><div class="readtest-head"><span class="icon-box"' + (rd && !rd.busy ? ' style="background:rgba(var(--' + (rd.ok ? 'ok' : 'warn') + '-rgb),.16);color:var(--' + (rd.ok ? 'ok' : 'warn') + '-text)"' : '') + '>' + ico(rd && !rd.busy ? (rd.ok ? 'check' : 'warn') : 'refresh') + '</span>' +
        '<div class="grow"><b>' + (rd ? (rd.busy ? 'Lesetest läuft …' : esc(rd.message)) : 'Lesetest') + '</b><small>' + (rd && !rd.busy ? 'Gerade eben · Wartezeit 3 s' : 'Fragt die Status-Adressen am Bus ab (gespeicherter Stand).') + '</small></div>' +
        '<button class="btn btn-secondary" type="button" data-k2="read"' + (rd && rd.busy ? ' disabled' : '') + '>' + svg('refresh') + (rd ? 'Lesetest wiederholen' : 'Lesetest starten') + '</button></div></div>' : '') +
      '<p class="form-error" id="kdev-err" role="alert" hidden></p>' +
      '<div class="edit-foot">' + (e.id ? '<button class="btn btn-danger-soft" type="button" data-k2="ddel">' + svg('trash') + 'Entfernen</button>' : '') + '<span class="grow"></span>' +
      '<button class="btn btn-secondary" type="button" data-k2="dclose">Abbrechen</button><button class="btn btn-primary" type="submit">' + (e.id ? 'Änderungen übernehmen' : 'Hinzufügen') + '</button></div></form></div>';
  }
  function readEdit() {
    const e = V.edit; if (!e || !$('#kdev-form')) return e;
    e.name = $('#fname').value.trim(); e.room = $('#froom').value; e.type = $('#ftype').value;
    e.aliases = $('#falias') ? $('#falias').value.split(',').map(x => x.trim()).filter(Boolean) : (e.aliases || []);
    if ($('#funit')) e.unit = $('#funit').value;
    if ($('#fshift')) e.shiftMax = +$('#fshift').value || 3;
    $$('[data-ga]').forEach(i => { e[i.dataset.ga] = i.value.trim(); });
    return e;
  }
  async function saveDev() {
    const e = readEdit(), err = m => { const p = $('#kdev-err'); p.textContent = m; p.hidden = !m; };
    if (!e.name) return err('Bitte gib einen Namen ein.');
    const used = FIELDS[e.type].map(x => x[0]);
    for (const f of used) if (e[f] && !gaOk(e[f])) return err('Bitte korrigiere die markierten Adressen (Format 1/1/10).');
    if (e.type === 'thermo') { if (!thermoOk(e)) return err(e.gaShift ? 'Mit Sollwertverschiebung braucht die Heizung die Adresse „Status Solltemperatur“.' : 'Die Heizung braucht „Solltemperatur setzen“ oder eine Sollwertverschiebung mit Soll-Status.'); }
    else if (!e.ga && !(e.type === 'blind' && e.gaMove)) return err(e.type === 'blind' ? 'Ein Rollladen braucht eine Positions- oder Auf/Ab-Adresse.' : 'Die Pflicht-Adresse fehlt.');
    const d = { id: e.id || newId('d'), room: e.room, name: e.name, type: e.type, aliases: e.aliases || [] };
    if (d.type === 'sensor') d.unit = e.unit === 'lx' ? 'lx' : 'C';
    if (d.type === 'thermo' && e.gaShift) d.shiftMax = e.shiftMax || 3;
    for (const f of ALLGA) d[f] = used.includes(f) ? (e[f] || '') : '';
    if (d.type === 'sensor' && d.unit === 'lx') d.gaTargetStatus = '';
    const list = devs().filter(x => x.id !== d.id).concat([d]);
    const order = devs().map(x => x.id); list.sort((a, b) => (order.indexOf(a.id) + 1 || 1e9) - (order.indexOf(b.id) + 1 || 1e9));
    const noFb = d.type !== 'blind' && d.type !== 'sensor' && !d.gaStatus && !d.gaSwitchStatus && !d.gaTargetStatus;
    if (await saveDevs(list, '„' + d.name + '“ ' + (e.id ? 'gespeichert' : 'hinzugefügt') + '.' + (noFb ? ' Ohne Status-Adresse gibt es keine Rückmeldung.' : ''))) { V.edit = null; V.read = null; paint(); }
  }
  function delDev() {
    const e = V.edit; if (!e || !e.id) return;
    if (!confirm('„' + e.name + '“ entfernen? Am KNX-Bus ändert sich nichts.')) return;
    saveDevs(devs().filter(x => x.id !== e.id), '„' + e.name + '“ entfernt.').then(ok => { if (ok) { V.edit = null; paint(); } });
  }
  async function readTest() {
    V.read = { busy: true }; paintDevs();
    try { const r = await api('POST', '/api/admin/knxread', { id: V.edit.id }); V.read = r; } catch (e) { V.read = { ok: false, message: e.message }; }
    paintDevs();
  }

  /* ---------------------------------------------------------------- Szenen-Zuordnung */
  function scenesHtml() {   /* seit 2.17.0 eigene Szenen unter Automatik */
    return '<section class="anchor section" id="szenen" aria-labelledby="s-t"><div class="section-head"><h3 class="section-title" id="s-t">Szenen</h3><span class="rule"></span></div>' +
      '<div class="info-note">' + svg('info') + '<span>Szenen legst du jetzt selbst an: welche Geräte, welcher Wert, ob sie am Tablet erscheinen. Die bisherigen vier Szenen sind dort übernommen.</span></div>' +
      '<p style="margin-top:12px"><a class="btn btn-secondary" href="#/automatik">' + svg('timer') + 'Zur Automatik</a></p></section>';
  }

  /* ---------------------------------------------------------------- Busmonitor */
  function monHtml() {
    const l = V.log;
    const rows = l && l.log ? l.log.slice(0, 80) : [];
    return '<section class="anchor section" id="monitor" aria-labelledby="m-t"><div class="section-head"><h3 class="section-title" id="m-t">Busmonitor</h3><span class="rule"></span></div>' +
      '<div class="mon-tools"><button class="btn ' + (V.mon ? 'btn-mood' : 'btn-secondary') + '" type="button" data-k2="mon" aria-pressed="' + V.mon + '">' + svg(V.mon ? 'x' : 'play') + (V.mon ? 'Anhalten' : 'Live mitlesen') + '</button>' +
      '<button class="btn btn-ghost" type="button" data-k2="monload">' + svg('refresh') + 'Aktualisieren</button>' +
      (V.mon ? '<span class="live-dot"><i class="led"></i>live · alle 2 s</span>' : '') + '<span class="hint grow">Die letzten Telegramme, neueste oben. Schalte am Taster, um die Adresse eines Geräts zu finden.</span></div>' +
      (!l ? '<p class="card-sub">Noch nicht geladen.</p>' : !rows.length ? '<div class="empty"><h3>Noch keine Telegramme</h3><p>Schalte etwas am Taster oder im Portal.</p></div>' :
        '<div class="table-wrap kmon"><table class="table"><thead><tr><th>Zeit</th><th>Richtung</th><th>Adresse</th><th>Art</th><th>Wert</th><th>Gerät</th></tr></thead><tbody>' +
        rows.map(e => '<tr><td class="mono">' + esc(new Date(e.t).toLocaleTimeString('de-DE')) + '</td><td><span class="dir">' + (e.dir === 'out' ? svg('ext') + 'Portal' : svg('down') + 'Bus') + '</span></td>' +
          '<td class="mono">' + esc(e.ga) + '</td><td>' + (e.kind === 'read' ? 'Lesen' : e.kind === 'response' ? 'Antwort' : 'Schreiben') + '</td><td class="mono">' + esc(e.val || '') + '</td>' +
          '<td>' + (e.dev && e.dev.length ? esc(e.dev.join(', ')) : '<span class="unknown">' + svg('warn') + 'nicht zugeordnet</span>') + '</td></tr>').join('') + '</tbody></table></div>') + '</section>';
  }
  async function loadLog() { try { V.log = await api('GET', '/api/admin/knxlog'); } catch (e) { V.log = { log: [] }; } const m = $('#monitor'); if (m) m.outerHTML = monHtml(); }
  function setMon(on) { V.mon = on; clearInterval(V.monTimer); V.monTimer = on ? setInterval(() => { if (!document.hidden) loadLog(); }, 2000) : null; loadLog(); }

  /* ---------------------------------------------------------------- Import / Export */
  const COLS = ['ga', 'gaStatus', 'gaSwitch', 'gaSwitchStatus', 'gaMove', 'gaStop', 'gaTargetStatus', 'gaShift'];
  function exportText() { return devs().map(d => [roomName(d.room), d.name, d.type].concat(COLS.map(f => d[f] || '')).join(';').replace(/;+$/, '')).join('\n'); }
  function importHtml() {
    return '<section class="anchor section knx-import" id="liste" aria-labelledby="i-t"><div class="section-head"><h3 class="section-title" id="i-t">Liste importieren / exportieren</h3><span class="rule"></span></div><div class="card">' +
      '<p class="card-sub" style="margin-bottom:10px">Eine Zeile pro Gerät: <code>Raum;Name;Typ;Adresse;Status;Schalten;Schalt-Status;Auf/Ab;Stopp;Soll-Status;Verschiebung</code>. Typ: light, dimmer, blind, thermo oder switch. Unbekannte Räume werden angelegt, importierte Geräte ergänzt.</p>' +
      '<textarea class="textarea" id="kimp" aria-label="Geräteliste" spellcheck="false" placeholder="Wohnzimmer;Deckenlicht;dimmer;1/1/20;1/1/22;1/1/21;1/1/23"></textarea>' +
      '<div class="card-foot" style="justify-content:space-between;flex-wrap:wrap"><span class="hint" role="status" id="kimp-msg">' + esc(V.impMsg) + '</span><div class="row"><button class="btn btn-secondary" type="button" data-k2="exp">Aktuelle Liste einfügen</button>' +
      '<button class="btn btn-primary" type="button" data-k2="imp">Aus Liste hinzufügen</button></div></div></div></section>';
  }
  async function importList() {
    const lines = $('#kimp').value.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    const rs = rooms().slice(), ds = devs().slice(), bad = []; let added = 0;
    lines.forEach((l, n) => {
      const [rn, name, type, ...gas] = l.split(';').map(x => x.trim());
      if (!rn || !name || !TYPES[type]) return bad.push(n + 1);
      const vals = {}; COLS.forEach((f, i) => { vals[f] = gas[i] || ''; });
      if (COLS.some(f => vals[f] && !gaOk(vals[f])) || (type === 'thermo' ? !thermoOk(vals) : !vals.ga && !(type === 'blind' && vals.gaMove))) return bad.push(n + 1);
      let room = rs.find(r => r.name.toLowerCase() === rn.toLowerCase());
      if (!room) { room = { id: newId('r'), name: rn.slice(0, 40) }; rs.push(room); }
      if (ds.some(d => d.room === room.id && d.name === name && (d.ga || '') === vals.ga)) return;
      const d = { id: newId('d'), room: room.id, name: name.slice(0, 60), type };
      COLS.forEach(f => { d[f] = FIELDS[type].some(x => x[0] === f) ? vals[f] : ''; });
      ds.push(d); added++;
    });
    V.impMsg = added + (added === 1 ? ' Gerät' : ' Geräte') + ' hinzugefügt.' + (bad.length ? ' Fehlerhafte Zeilen: ' + bad.join(', ') + '.' : '');
    if (added) await save({ rooms: rs, devices: ds.map(devCfg) }, V.impMsg); else { const m = $('#kimp-msg'); if (m) m.textContent = V.impMsg; }
  }

  /* ---------------------------------------------------------------- Seite */
  function bodyHtml() {
    const t = (id, icon, text) => '<button class="tabs-item" role="tab" type="button" data-k2="tab" data-v="' + id + '" aria-selected="false">' + ico(icon) + text + '</button>';
    const r = S.sl && S.sl.reasons.find(x => x.kind === 'knx');
    return (r ? '<div class="banner banner-err" role="alert"><span class="banner-icon">' + ico('err', 'ico') + '</span><div class="banner-text"><b>KNX-Schnittstelle antwortet nicht</b><div class="banner-sub">Seit ' + esc(H.when(r.since)) + ' keine Verbindung zu <code>' + esc((S.me.knx.gw || '') + ':' + (S.me.knx.port || '')) + '</code>. Schalten im Portal ist gerade nicht möglich.</div></div>' +
        '<button class="btn btn-mood" type="button" data-k2="tab" data-v="verbindung">' + svg('refresh') + 'Verbindung prüfen</button></div>' : '') +
      '<div class="page-head"><div><h2>KNX einrichten</h2><p>Schnittstelle, Räume, Geräte und Gruppenadressen für <a class="link" href="#/haus">Haus (KNX)</a>.</p></div><span class="tag tag-admin">' + svg('shield') + 'Nur Admins</span></div>' +
      '<nav class="tabs knx-tabs" role="tablist" aria-label="Bereiche">' + t('verbindung', 'link', 'Verbindung') + t('raeume', 'home', 'Räume') + t('geraete', 'bulb', 'Geräte') + t('szenen', 'sunset', 'Szenen') + t('monitor', 'chip', 'Busmonitor') + t('liste', 'copy', 'Liste') + '</nav>' +
      '<div class="knx-top">' + connHtml() + roomsHtml() + '</div>' + devsHtml() + scenesHtml() + monHtml() + importHtml();
  }
  function paint() { const el = $('#knx-body'); if (!el) return; const y = scrollY, imp = $('#kimp') ? $('#kimp').value : ''; el.innerHTML = bodyHtml(); if ($('#kimp')) $('#kimp').value = imp; scrollTo(0, y); }
  function paintDevs(fresh) { const g = $('#geraete'); if (!g) return; if (!fresh) readEdit(); g.outerHTML = devsHtml(); }
  function goTo(id) { const el = document.getElementById(id); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); $$('.knx-tabs [data-k2="tab"]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.v === id))); }
  function pageKnx(main, arg) {
    if (!H.isAdmin()) { main.innerHTML = H.topbar('KNX einrichten') + '<main class="content"><div class="empty"><h3>Nur für Admins</h3></div></main>'; return; }
    main.innerHTML = H.topbar('KNX einrichten') + '<main class="content" id="knx-body">' + bodyHtml() + '</main>';
    if (arg) setTimeout(() => goTo(arg), 50);
    loadLog();
    S.onStatus = () => { const v = $('#verbindung'); const typing = document.activeElement && /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName); if (v && !typing) v.outerHTML = connHtml(); };
    S.leave = () => { S.onStatus = null; setMonOff(); $$('.modal-backdrop').forEach(m => m.remove()); };
  }
  function setMonOff() { V.mon = false; clearInterval(V.monTimer); V.monTimer = null; }

  /* ---------------------------------------------------------------- Ereignisse */
  document.addEventListener('click', async e => {
    const el = e.target.closest('[data-k2]'); if (!el || el.tagName === 'INPUT' || el.tagName === 'SELECT') return;
    const k = el.dataset.k2, v = el.dataset.v;
    if (k === 'tab') goTo(v);
    else if (k === 'mode') { V.mode = v; el.parentNode.querySelectorAll('.segmented-item').forEach(b => b.setAttribute('aria-pressed', String(b === el))); }
    else if (k === 'test') { V.test = { busy: true, message: 'Teste Verbindung …', ts: Date.now() }; $('#verbindung').outerHTML = connHtml(); try { const r = await api('POST', '/api/admin/knxtest', connBody()); V.test = Object.assign(r, { ts: Date.now() }); } catch (x) { V.test = { ok: false, message: x.message, ts: Date.now() }; } $('#verbindung').outerHTML = connHtml(); }
    else if (k === 'rup') moveRoom(v, -1);
    else if (k === 'rdown') moveRoom(v, 1);
    else if (k === 'rdel') delRoom(v);
    else if (k === 'dnew') { V.edit = { id: '', name: '', room: V.room !== 'all' ? V.room : (rooms()[0] || {}).id, type: 'light' }; V.read = null; paintDevs(true); $('#fname').focus(); }
    else if (k === 'dedit') { if (V.edit && V.edit.id === v) { V.edit = null; } else { V.edit = Object.assign({}, devs().find(d => d.id === v)); V.read = null; } paintDevs(true); if (V.edit) $('#fname').focus(); }
    else if (k === 'dclose') { V.edit = null; V.read = null; paintDevs(true); }
    else if (k === 'ddel') delDev();
    else if (k === 'dall') { V.all = true; paintDevs(); }
    else if (k === 'read') readTest();
    else if (k === 'mon') setMon(!V.mon);
    else if (k === 'monload') loadLog();
    else if (k === 'exp') { $('#kimp').value = exportText(); }
    else if (k === 'imp') importList();
  });
  document.addEventListener('change', e => {
    const el = e.target;
    if ((el.id === 'ftype' || el.id === 'funit') && V.edit) { readEdit(); paintDevs(); }
    else if (el.id === 'kroom') { V.room = el.value; paintDevs(); }
    else if (el.dataset && el.dataset.k2 === 'rname') {
      const name = el.value.trim(); const rs = rooms().map(r => r.id === el.dataset.v ? Object.assign({}, r, { name: name || r.name }) : r);
      if (name && name !== roomName(el.dataset.v)) saveRooms(rs, 'Raum umbenannt.');
    }
    else if (el.dataset && el.dataset.ga && V.edit) { readEdit(); }
  });
  document.addEventListener('input', e => { if (e.target.id === 'kq') { V.q = e.target.value; const pos = e.target.selectionStart; paintDevs(); const q = $('#kq'); q.focus(); q.setSelectionRange(pos, pos); } });
  document.addEventListener('submit', e => {
    const id = e.target.id;
    if (id === 'kconn') { e.preventDefault(); V.test = null; save({ knx: connBody() }, 'KNX-Verbindung gespeichert. Sie wird neu aufgebaut.').then(() => { V.mode = null; }); }
    else if (id === 'kroom-add') { e.preventDefault(); const n = $('#knr').value.trim(); if (!n) return $('#knr').focus(); saveRooms(rooms().concat([{ id: newId('r'), name: n.slice(0, 40) }]), 'Raum „' + n + '“ angelegt. Gib ihn unter „Benutzer und Rechte“ frei.'); }
    else if (id === 'kdev-form') { e.preventDefault(); saveDev(); }
  });

  H.PAGES.knx = pageKnx;
})();
