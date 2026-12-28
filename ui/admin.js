/* HomeHub „Statuslicht“ – Verwaltung: Anwendungen verwalten, Benutzer und Rechte.
   Nutzt window.HH aus app.js. Speichern: PUT /api/admin/config, Benutzer: /api/admin/users… */
'use strict';
(function () {
  const H = window.HH, { S, $, $$, esc, ico, svg, api, toast } = H;

  /* Nach Änderungen Bootstrap neu laden und Shell + Seite neu zeichnen */
  async function refreshMe() {
    const me = await api('GET', '/api/me');
    S.me = me; S.sl = me.statuslight;
    H.renderShell(); H.route(); H.refreshStatus(false);
  }
  function modal(id, title, body, foot, wide) {
    const d = document.createElement('div'); d.className = 'modal-backdrop'; d.id = id;
    d.innerHTML = '<div class="modal" role="dialog" aria-modal="true" aria-labelledby="' + id + '-t"' + (wide ? ' style="width:min(560px,100%)"' : '') + '><form novalidate>' +
      '<div class="modal-head"><h3 id="' + id + '-t">' + title + '</h3><button class="icon-btn" type="button" data-close aria-label="Schließen">' + ico('x') + '</button></div>' +
      '<div class="modal-body stack">' + body + '<p class="form-error" role="alert" hidden></p></div><div class="modal-foot">' + foot + '</div></form></div>';
    d.addEventListener('click', e => { if (e.target === d || e.target.closest('[data-close]')) d.remove(); });
    document.body.appendChild(d);
    const f = d.querySelector('input:not([type=hidden]),button.btn-primary,button.btn-danger'); if (f) f.focus();
    return d;
  }
  const modalErr = (d, msg) => { const p = d.querySelector('.form-error'); p.textContent = msg; p.hidden = !msg; };
  const leaveModals = () => $$('.modal-backdrop').forEach(m => m.remove());

  /* ================================================================ Anwendungen verwalten */
  const COLORS = [['#8b5cf6', 'Violett'], ['#10b981', 'Grün'], ['#3b82f6', 'Blau'], ['#f59e0b', 'Orange'], ['#ef4444', 'Rot'], ['#0ea5e9', 'Cyan'], ['#ec4899', 'Pink'], ['#64748b', 'Grau']];
  const ICONS = [['globe', 'Web'], ['media', 'Medien'], ['doc', 'Dokument'], ['key', 'Schloss'], ['ai', 'KI'], ['game', 'Spiel'], ['cam', 'Kamera'], ['chart', 'Diagramm'], ['book', 'Buch'], ['cloud', 'Cloud'], ['wrench', 'Werkzeug'], ['home', 'Haus']];
  const TYPES = [['status', 'Nur Link mit Status-Check'], ['jellyfin', 'Jellyfin'], ['paperless', 'Paperless-ngx'], ['generic', 'Allgemein (REST, JSON)'], ['retrohub', 'RetroHub (Übersicht)']];
  const A = { edit: null, f: null, tests: {}, testing: {}, pve: null };
  /* Proxmox-Maschinen für die Zuordnung (einmal je Seitenaufruf) */
  function loadPve() { if (A.pve) return; A.pve = { loading: true }; api('GET', '/api/admin/proxmox').then(p => { A.pve = p; if ($('#app-form')) { readForm(); paintApps(); } }).catch(e => { A.pve = { error: e.message }; }); }
  const host = u => (u || '').replace(/^https?:\/\//, '').replace(/\/$/, '');
  const cfgOf = a => ({ id: a.id, vm: a.vm || '', name: a.name, url: a.url, upstream: a.upstream || '', role: a.role, desc: a.desc, color: a.color, icon: a.icon, embed: a.embedCfg != null ? !!a.embedCfg : !!a.embed,
    api: { type: a.api.type, endpoint: a.api.endpoint || '', path: a.api.path || '', label: a.api.label || '' } });

  function rowHtml(a) {
    const s = H.appState(a.id), t = A.testing[a.id];
    return '<tr class="' + (A.edit === a.id ? 'is-editing' : '') + (s.k === 'down' ? ' row-alert' : '') + '">' +
      '<td data-label="Anwendung"><div class="app-cell"><span class="app-icon app-icon-sm" style="--c:' + esc(a.color) + '">' + svg(H.appIco(a)) + '</span><div><b>' + esc(a.name) + '</b><small>' + esc(a.role) + '</small></div></div></td>' +
      '<td data-label="Adresse"><span class="mono">' + esc(host(a.url) || '–') + '</span></td>' +
      '<td data-label="Interne Adresse"><span class="mono">' + esc(host(a.upstream) || '–') + '</span></td>' +
      '<td data-label="Rahmen">' + (a.noFrame ? '<span class="yes" title="Die Seite verbietet die Einbettung">' + svg('ext') + 'Neuer Tab</span>' : a.embed ? '<span class="yes">' + svg('check') + 'Ja</span>' : '<span class="subtle">Nein</span>') + '</td>' +
      '<td data-label="Status"><span class="' + H.pillCls(s.k) + '"><i class="' + H.ledCls(s.k) + '"></i>' + esc(s.text) + '</span></td>' +
      '<td class="cell-actions">' +
      (s.k === 'down' ? '<button class="icon-btn" type="button" data-act="ack" data-key="app:' + esc(a.id) + '" aria-label="' + esc(a.name) + ': Störung quittieren …" title="Störung quittieren …">' + ico('check') + '</button>' : '') +
      (s.k === 'paused' ? '<button class="icon-btn is-on" type="button" data-act="unack" data-key="app:' + esc(a.id) + '" aria-label="' + esc(a.name) + ': Quittierung aufheben" title="Quittierung aufheben">' + ico('x') + '</button>' : '') +
      '<button class="icon-btn' + (t ? ' is-busy' : '') + '" type="button" data-a="test" data-id="' + esc(a.id) + '" aria-label="' + esc(a.name) + ': Verbindung testen" title="Verbindung testen">' + ico('refresh') + '</button>' +
      '<button class="icon-btn' + (A.edit === a.id ? ' is-on' : '') + '" type="button" data-a="edit" data-id="' + esc(a.id) + '" aria-pressed="' + (A.edit === a.id) + '" aria-label="' + esc(a.name) + ' bearbeiten" title="Bearbeiten">' + ico('edit') + '</button>' +
      '<button class="icon-btn" type="button" data-a="del" data-id="' + esc(a.id) + '" aria-label="' + esc(a.name) + ' löschen" title="Löschen">' + ico('trash') + '</button></td></tr>';
  }
  /* Letzter Abruf von /api/portal/health (RetroHub ab 10.3, alle 60 s) */
  function rhStateHtml(id) {
    const a = id && id !== 'new' ? H.getApp(id) : null, x = a && a.rh;
    const ago = t => { const s = Math.max(0, Math.round((Date.now() - t) / 1000)); return s < 90 ? 'vor ' + s + ' s' : 'vor ' + Math.round(s / 60) + ' min'; };
    const txt = !x ? 'Noch nicht abgefragt – Erreichbarkeit über /api/health, Zustand und Anfragen ab RetroHub 10.3 (alle 60 s).'
      : x.code === 200 ? (x.warn ? x.warn + (x.warn === 1 ? ' Hinweis' : ' Hinweise') + ' (siehe Statuslicht)' : 'Zustand: alles in Ordnung') + ' · ' + x.open + (x.open === 1 ? ' offene Anfrage' : ' offene Anfragen') +
        ' · Steuern: ' + (x.ctrl ? 'eingerichtet' : 'nicht eingerichtet') + (x.lock ? ' · Kinder gesperrt bis ' + x.lock.until : '') + (x.version ? ' · RetroHub ' + x.version : '') + ' · ' + ago(x.at)
      : x.code === 404 ? 'Zustand gibt es erst ab RetroHub 10.3 – die Übersicht funktioniert trotzdem.' : x.code === 401 || x.code === 403 ? 'Schlüssel abgelehnt (HTTP ' + x.code + ').' : 'Keine Antwort beim letzten Abruf · ' + ago(x.at);
    return '<div class="field span-2"><span class="label">Zustand und Zeit-Anfragen</span><p class="hint" id="rh-state"><i class="led' + (!x ? ' led-off' : x.code === 200 && !x.warn ? '' : ' led-warn') + '"></i> ' + esc(txt) + '</p></div>';
  }
  function formHtml() {
    const f = A.f, isNew = A.edit === 'new';
    const inp = (id, label, val, hint, attrs) => '<div class="field' + (attrs && attrs.span ? ' span-2' : '') + '"><label class="label" for="' + id + '">' + label + '</label><input class="input" id="' + id + '" value="' + esc(val) + '"' + ((attrs && attrs.extra) || '') + '>' + (hint ? '<span class="hint">' + hint + '</span>' : '') + '</div>';
    const url = ' inputmode="url" autocapitalize="off" spellcheck="false"';
    const t = A.tests[A.edit], rh = f.api.type === 'retrohub';
    return '<form class="card" id="app-form" aria-labelledby="edit-t" novalidate><div class="card-head"><span class="app-icon app-icon-sm" style="--c:' + esc(f.color) + '">' + svg(H.appIco(f)) + '</span>' +
      '<h3 class="card-title grow" id="edit-t">' + (isNew ? 'Neue Anwendung' : esc(f.name) + ' bearbeiten') + '</h3><button class="icon-btn" type="button" data-a="close" aria-label="Bearbeiten schließen">' + ico('x') + '</button></div>' +
      '<div class="form-grid">' + inp('fn', 'Name', f.name, 'Wird in Seitenleiste und Übersicht angezeigt.', { extra: ' placeholder="z. B. Home Assistant" maxlength="60"' }) +
      inp('fr', 'Rolle', f.role, 'Kurzer Untertitel unter dem Namen.', { extra: ' placeholder="z. B. Smart Home" maxlength="80"' }) +
      inp('fu', 'Adresse (URL)', f.url, 'So öffnen Browser und Rahmen die App.', { extra: url + ' placeholder="https://app.example.org"' }) +
      inp('fup', 'Interne Adresse (Upstream)', f.upstream, 'Ziel für den Reverse-Proxy und den Status-Check. Leer: externe Seite.', { extra: url + ' placeholder="http://192.168.1.20:8123"' }) +
      inp('fd', 'Beschreibung', f.desc, '', { span: true, extra: ' maxlength="160"' }) +
      '<div class="field span-2"><span class="label" id="lc">Farbe</span><div class="picks" role="group" aria-labelledby="lc">' +
      COLORS.map(c => '<button class="swatch" type="button" data-a="color" data-id="' + c[0] + '" style="--c:' + c[0] + '" aria-pressed="' + (f.color.toLowerCase() === c[0]) + '" aria-label="' + c[1] + '">' + ico('check') + '</button>').join('') + '</div></div>' +
      '<div class="field span-2"><span class="label" id="li">Symbol</span><div class="picks" role="group" aria-labelledby="li" style="--c:' + esc(f.color) + '">' +
      ICONS.map(i => '<button class="icon-pick" type="button" data-a="icon" data-id="' + i[0] + '" aria-pressed="' + (f.icon === i[0]) + '" aria-label="' + i[1] + '" title="' + i[1] + '">' + ico(H.appIco({ icon: i[0] })) + '</button>').join('') + '</div></div></div>' +
      vmFieldHtml(f) +
      '<div class="form-sub">Einbettung</div><div class="switch-row"><div class="grow"><b>Im Rahmen öffnen</b><small>Aus: öffnet sich in einem neuen Tab. Der Proxy muss die Einbettung erlauben. Externe Seiten, die sie verbieten (z. B. Google), öffnen automatisch im neuen Tab.</small></div>' +
      '<label class="switch"><input type="checkbox" id="fe"' + (f.embed ? ' checked' : '') + '><span class="switch-track"></span><span class="sr-only">Im Rahmen öffnen</span></label></div>' +
      '<div class="form-sub">Anbindung (API)</div><div class="form-grid"><div class="field"><label class="label" for="ft">API-Typ</label><select class="select" id="ft">' +
      TYPES.map(x => '<option value="' + x[0] + '"' + (f.api.type === x[0] ? ' selected' : '') + '>' + x[1] + '</option>').join('') + '</select><span class="hint">Für Widgets wie „Neue Dokumente“.</span></div>' +
      (f.api.type !== 'status' ? '<div class="field"><label class="label" for="ftok">' + (rh ? 'Schlüssel' : 'Server-Token') + '</label><div class="input-group">' + ico('key') + '<input class="input" id="ftok" type="password" autocomplete="off" placeholder="' + (f.hasToken ? '•••••• (gespeichert)' : rh ? 'PORTAL_API_KEY aus RetroHub' : 'Token eintragen') + '"></div>' +
        '<span class="hint">' + (f.hasToken ? 'Leer lassen zum Behalten. ' : '') + 'Bleibt im Backend, nie im Browser.</span></div>' : '') +
      (rh ? '<div class="field"><label class="label" for="fctl">Steuer-Schlüssel (optional)</label><div class="input-group">' + ico('key') + '<input class="input" id="fctl" type="password" autocomplete="off" placeholder="' + (f.hasCtrl ? '•••••• (gespeichert)' : 'PORTAL_CONTROL_KEY aus RetroHub') + '"></div>' +
        '<span class="hint">Erlaubt Entscheiden und Sperren aus HomeHub. Ohne ihn liest HomeHub nur.' + (f.hasCtrl ? ' Leer lassen zum Behalten.' : '') + '</span>' +
        (f.hasCtrl ? '<label class="check"><input type="checkbox" id="fctlx"> Steuer-Schlüssel entfernen</label>' : '') + '</div>' : '') +
      (rh ? inp('fep', 'Interne Adresse der Schnittstelle', f.api.endpoint, 'Direkt zu RetroHub, z. B. http://192.168.1.17. Leer: interne Adresse (Upstream). Übersicht je Person über den Lese-Schlüssel.', { extra: url + ' placeholder="http://192.168.1.17"' }) + rhStateHtml(A.edit) : '') +
      (f.api.type === 'generic' ? inp('fep', 'API-Adresse', f.api.endpoint, 'JSON-Schnittstelle, z. B. https://…/api/stats', { extra: url }) + inp('fpa', 'Wert (Pfad im JSON)', f.api.path, 'z. B. data.count', { extra: ' autocapitalize="off" spellcheck="false"' }) +
        inp('fla', 'Bezeichnung', f.api.label, 'Text unter der Zahl im Widget.', {}) : '') + '</div>' +
      '<p class="form-error" role="alert" id="app-err" hidden></p>' +
      '<div class="card-foot" style="justify-content:space-between;flex-wrap:wrap"><div class="row"><button class="btn btn-secondary" type="button" data-a="test-form">' + svg('refresh') + 'Verbindung testen</button>' +
      (t ? '<span class="pill ' + (t.ok ? 'pill-ok' : 'pill-warn') + '" role="status"><i class="led' + (t.ok ? '' : ' led-warn') + '"></i>' + esc(t.ok ? t.message : 'Fehler – Details rechts') + '</span>' : '') + '</div>' +
      '<div class="row"><button class="btn btn-ghost" type="button" data-a="close">Abbrechen</button><button class="btn btn-primary" type="submit">' + (isNew ? 'Hinzufügen' : 'Speichern') + '</button></div></div></form>';
  }
  function vmFieldHtml(f) {
    const p = A.pve || {};
    if (!p.configured && !f.vm) return '<p class="hint" style="margin-top:14px">Neustart bei Störung: Proxmox ist noch nicht eingerichtet (Einstellungen → Proxmox).</p>';
    const ms = p.machines || [], cur = f.vm && !ms.some(m => m.key === f.vm) ? [{ key: f.vm, vmid: f.vm.split(':')[1], type: f.vm.split(':')[0], name: '(nicht sichtbar)' }] : [];
    const label = m => (m.type === 'qemu' ? 'VM ' : 'CT ') + m.vmid + ' · ' + m.name + (m.power === false ? ' (nur lesen – nicht freigegeben)' : '');
    const sel = ms.find(m => m.key === f.vm);
    return '<div class="form-sub">Neustart bei Störung</div><div class="field"><label class="label" for="fvm">Proxmox-Maschine <span class="subtle">(optional)</span></label>' +
      '<select class="select" id="fvm"><option value="">– keine –</option>' + cur.concat(ms).map(m => '<option value="' + esc(m.key) + '"' + (f.vm === m.key ? ' selected' : '') + '>' + esc(label(m)) + '</option>').join('') + '</select>' +
      (sel && sel.power === false ? '<span class="hint" style="color:var(--warn-text)">' + esc(label(sel).split(' (')[0]) + ' ist für den HomeHub-Token nicht zum Neustart freigegeben – der Knopf „Neu starten“ würde scheitern. Auf dem Proxmox-Host einmalig:<br><code>' + esc(sel.grant) + '</code></span>'
        : '<span class="hint">' + (p.loading ? 'Lade Maschinen aus Proxmox …' : p.error ? esc(p.error) : 'Erlaubt Admins, die Maschine bei Störung neu zu starten. „Nur lesen“ = sichtbar, aber nicht zum Neustart freigegeben. Portal und Proxy sind ausgenommen.') + '</span>') + '</div>';
  }
  function testCardHtml(id) {
    const t = A.tests[id]; if (!t) return '';
    const a = H.getApp(id) || A.f || { name: 'Neue Anwendung', color: '#64748b', icon: 'globe' };
    return '<section class="app-card' + (t.ok ? '' : ' is-down') + '" style="--c:' + esc(a.color) + '" aria-labelledby="test-t"><div class="test-head"><span class="app-icon app-icon-sm">' + svg(H.appIco(a)) + '</span>' +
      '<div class="grow"><h3 class="card-title" id="test-t">Verbindungstest · ' + esc(a.name) + '</h3><div class="hint">' + esc(H.ago(t.ts)) + '</div></div></div>' +
      '<div class="steps">' + (t.steps || [{ title: 'Ergebnis', ok: t.ok, text: t.message }]).map(s => '<div class="step' + (s.ok === false ? ' is-bad' : '') + '"><i class="led' + (s.ok === false ? ' led-down' : s.ok == null ? ' led-off' : '') + '"></i><b>' + esc(s.title) + '</b><small>' + esc(s.text) + '</small></div>').join('') + '</div>' +
      '<div class="app-card-foot" style="position:relative;z-index:2"><button class="btn btn-mood btn-sm" type="button" data-a="test" data-id="' + esc(id) + '">' + svg('refresh') + 'Erneut testen</button>' +
      (a.upstream ? '<a class="btn btn-secondary btn-sm" href="' + esc(a.upstream) + '" target="_blank" rel="noopener">' + svg('ext') + 'Direkt öffnen</a>' : '') + '</div></section>';
  }
  function appsHtml() {
    const list = H.apps(), proxy = ((S.me.settings && S.me.settings.trustedProxies) || [])[0];
    const lastTest = A.edit && A.tests[A.edit] ? A.edit : Object.keys(A.tests).sort((x, y) => A.tests[y].ts - A.tests[x].ts)[0];
    return '<div class="page-head"><div><h2>Anwendungen verwalten</h2><p>Web-Apps einbinden, Adressen für den Proxy pflegen und die Verbindung testen.</p></div>' +
      '<button class="btn btn-primary" type="button" data-a="new">' + svg('plus') + 'Anwendung hinzufügen</button></div>' +
      (list.length ? '<div class="table-wrap"><table class="table table-stack"><thead><tr><th>Anwendung</th><th>Adresse</th><th>Interne Adresse</th><th>Rahmen</th><th>Status</th><th><span class="sr-only">Aktionen</span></th></tr></thead><tbody>' +
        list.map(rowHtml).join('') + '</tbody></table></div>' : '<div class="empty"><h3>Noch keine Anwendungen</h3><p>Füge die erste Web-App hinzu.</p></div>') +
      '<p class="hint" style="margin-top:10px">Haus (KNX) ist fest im Portal eingebaut und wird unter <a class="link" href="#/knx">KNX einrichten</a> eingerichtet.</p>' +
      '<div class="split section"><div>' + (A.edit ? formHtml() : '') + '</div><div class="stack">' + (lastTest ? testCardHtml(lastTest) : '') +
      '<div class="card"><div class="card-head"><h3 class="card-title">Neue Anwendung einbinden</h3></div><ol class="card-sub" style="padding-left:18px;display:flex;flex-direction:column;gap:6px">' +
      '<li>DNS-Eintrag auf der UniFi auf den Proxy' + (proxy ? ' <code>' + esc(proxy) + '</code>' : '') + ' zeigen lassen.</li><li>Auf dem Proxmox-Host <code>homehub-proxy-add-site.sh</code> ausführen.</li>' +
      '<li>Hier Adresse und interne Adresse eintragen, dann „Verbindung testen“.</li></ol>' +
      '<p class="hint" style="margin-top:10px">Neue Anwendungen sind zuerst nur für Admins sichtbar. Freigaben unter <a class="link" href="#/benutzer">Benutzer und Rechte</a>.</p></div></div></div>';
  }
  function paintApps() { const el = $('#apps-body'); if (el) el.innerHTML = appsHtml(); }
  function readForm() {
    const f = A.f, g = id => { const e = $('#' + id); return e ? e.value.trim() : undefined; };
    if (!$('#app-form')) return f;
    f.name = g('fn'); f.role = g('fr'); f.url = g('fu'); f.upstream = g('fup'); f.desc = g('fd'); f.embed = $('#fe').checked;
    f.api.type = $('#ft').value; if ($('#fvm')) f.vm = $('#fvm').value; if ($('#fep')) f.api.endpoint = g('fep'); if ($('#fpa')) { f.api.path = g('fpa'); f.api.label = g('fla'); }
    if ($('#ftok')) f.token = $('#ftok').value.trim();
    if ($('#fctl')) f.ctrl = $('#fctl').value.trim();
    f.ctrlClear = !!($('#fctlx') && $('#fctlx').checked);
    return f;
  }
  function slugId(name) {
    let base = (name || 'app').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'app', id = base, i = 2;
    while (H.getApp(id)) id = base + '-' + i++;
    return id;
  }
  async function saveApp() {
    const f = readForm(), err = $('#app-err');
    const show = m => { err.textContent = m; err.hidden = !m; };
    if (!f.name) return show('Bitte gib einen Namen ein.');
    if (!/^https?:\/\/\S+$/i.test(f.url)) return show('Die Adresse muss mit http:// oder https:// beginnen.');
    if (f.upstream && !/^(https?:\/\/)?[^\s/]+(:\d+)?(\/\S*)?$/i.test(f.upstream)) return show('Die interne Adresse sieht nicht gültig aus (z. B. 192.168.1.20:8123).');
    const isNew = A.edit === 'new';
    if (isNew) f.id = slugId(f.name);
    const apps = H.apps().map(cfgOf).filter(a => a.id !== f.id).concat([cfgOf(Object.assign({}, f, { embed: f.embed }))]);
    /* Reihenfolge beibehalten */
    const order = H.apps().map(a => a.id); apps.sort((x, y) => (order.indexOf(x.id) + 1 || 999) - (order.indexOf(y.id) + 1 || 999));
    const body = { apps };
    if (f.token || f.ctrl || f.ctrlClear) body.tokens = { [f.id]: Object.assign(f.token ? { token: f.token } : {}, f.ctrl ? { ctrl: f.ctrl } : {}, f.ctrlClear && !f.ctrl ? { ctrlClear: true } : {}) };
    try {
      const r = await api('PUT', '/api/admin/config', body);
      if (r.errors && r.errors.length) return show(r.errors.join(' · '));
      toast(f.name + (isNew ? ' hinzugefügt.' : ' gespeichert.'));
      A.edit = null; A.f = null; await refreshMe();
    } catch (e) { show(e.message); }
  }
  async function testApp(id, fromForm) {
    const src = fromForm ? readForm() : H.getApp(id); if (!src) return;
    A.testing[id] = true; paintApps();
    try {
      const r = await api('POST', '/api/admin/apptest', { id: src.id || '', url: src.url, upstream: src.upstream, type: src.api.type, token: src.token || '', endpoint: src.api.endpoint || '', embed: !!src.embed });
      A.tests[id] = Object.assign(r, { ts: Date.now() });
    } catch (e) { A.tests[id] = { ok: false, message: e.message, ts: Date.now() }; }
    delete A.testing[id]; paintApps();
  }
  function delApp(id) {
    const a = H.getApp(id); if (!a) return;
    const d = modal('dlg-loeschen', esc(a.name) + ' löschen?', '<p>' + esc(a.name) + ' verschwindet aus dem Portal und aus allen Freigaben. Die Anwendung selbst und ihre Daten bleiben unverändert. Den Eintrag im Proxy entfernst du bei Bedarf separat.</p>',
      '<button class="btn btn-secondary" type="button" data-close>Abbrechen</button><button class="btn btn-danger" type="submit">' + svg('trash') + 'Löschen</button>');
    d.querySelector('form').addEventListener('submit', async e => {
      e.preventDefault();
      try { const r = await api('PUT', '/api/admin/config', { apps: H.apps().filter(x => x.id !== id).map(cfgOf) }); if (r.errors && r.errors.length) return modalErr(d, r.errors.join(' · '));
        d.remove(); if (A.edit === id) { A.edit = null; A.f = null; } delete A.tests[id]; toast(a.name + ' gelöscht.'); await refreshMe(); }
      catch (er) { modalErr(d, er.message); }
    });
  }
  function pageApps(main) {
    if (!H.isAdmin()) { main.innerHTML = H.topbar('Anwendungen verwalten') + '<main class="content"><div class="empty"><h3>Nur für Admins</h3></div></main>'; return; }
    main.innerHTML = H.topbar('Anwendungen verwalten') + '<main class="content" id="apps-body">' + appsHtml() + '</main>';
    S.onStatus = () => { if (!$('#app-form')) paintApps(); else { const tb = $('#apps-body tbody'); if (tb) tb.innerHTML = H.apps().map(rowHtml).join(''); } };
    S.leave = () => { S.onStatus = null; leaveModals(); };
  }
  function openEdit(id) {
    if (id === 'new') A.f = { id: '', name: '', role: '', url: 'https://', upstream: '', desc: '', color: COLORS[2][0], icon: 'globe', embed: true, api: { type: 'status', endpoint: '', path: '', label: '' } };
    else { const a = H.getApp(id); A.f = Object.assign(cfgOf(a), { hasToken: a.api.hasToken, hasCtrl: a.api.hasCtrl }); A.f.api = Object.assign({}, A.f.api); }
    A.edit = id; loadPve(); paintApps();
    const f = $('#app-form'); if (f) { f.scrollIntoView({ behavior: 'smooth', block: 'start' }); $('#fn').focus(); }
  }

  /* ================================================================ Benutzer und Rechte */
  const ROLE = { Admin: 'Admin', Mitglied: 'Mitglied', Tablet: 'Tablet-Konto' };
  function userCardHtml(u) {
    const adm = u.role === 'Admin', me = u.id === S.me.user.id, apps = H.apps(), rooms = (S.me.knx && S.me.knx.rooms) || [];
    const conn = (S.me.conn && S.me.conn[u.id]) || {};
    const allowed = adm ? apps.map(a => a.id) : (u.apps || []);
    const knx = adm ? 'control' : (u.knx || 'none'), kr = adm ? rooms.map(r => r.id) : (u.knxRooms || []);
    const seg = (name, cur, opts, dis) => '<div class="segmented seg-full" role="group" aria-label="' + esc(name) + '">' + opts.map(o => '<button class="segmented-item" type="button" data-u="' + o[2] + '" data-id="' + esc(u.id) + '" data-v="' + o[0] + '" aria-pressed="' + (cur === o[0]) + '"' + (dis ? ' disabled' : '') + '>' + o[1] + '</button>').join('') + '</div>';
    const meta = ['<span class="tag' + (adm ? ' tag-mood' : '') + '">' + ROLE[u.role] + '</span>'];
    if (adm) meta.push('<span class="tag">Voller Zugriff</span>');
    else {
      if (u.role !== 'Tablet' || u.tabletMode !== 'knx') meta.push('<span class="tag">' + allowed.length + ' von ' + apps.length + ' Apps</span>');
      if (u.role === 'Tablet') meta.push('<span class="tag tag-info">' + (u.tabletMode === 'knx' ? 'Nur KNX' : 'Alle Anwendungen') + '</span>');
      if (knx !== 'none' && rooms.length) meta.push('<span class="tag tag-info">KNX ' + (knx === 'control' ? 'steuern' : 'ansehen') + ' · ' + kr.length + (kr.length === 1 ? ' Raum' : ' Räume') + '</span>');
    }
    const showApps = !(u.role === 'Tablet' && u.tabletMode === 'knx');
    return '<article class="card user-card' + (adm ? ' is-admin' : '') + '" aria-labelledby="u-' + esc(u.id) + '"><div class="user-head"><span class="avatar avatar-lg">' + esc(u.initials) + '</span>' +
      '<div class="grow"><b id="u-' + esc(u.id) + '">' + esc(u.name) + '</b><small>' + esc(u.username) + '</small></div>' + (me ? '<span class="tag">Du</span>' : '') + '</div>' +
      '<div class="user-meta">' + meta.join('') + '</div>' +
      (u.role === 'Tablet' ? '<div class="perm-title">Tablet-Ansicht<span class="rule"></span></div>' + seg('Modus der Tablet-Ansicht', u.tabletMode === 'knx' ? 'knx' : 'all', [['all', 'Alle Anwendungen', 'tmode'], ['knx', 'Nur KNX', 'tmode']]) +
        '<div class="muted-box">' + ico('tablet') + '<span>' + (u.tabletMode === 'knx' ? 'Im Modus „Nur KNX“ zeigt das Tablet nur Räume und Szenen – im Vollbild, ohne Seitenleiste.' : 'Das Tablet zeigt Räume, Szenen und die freigegebenen Anwendungen im Vollbild.') + '</span></div>' : '') +
      (showApps && apps.length ? '<div class="perm-title">Anwendungen<span class="rule"></span><span>' + allowed.length + ' von ' + apps.length + '</span></div><div class="list">' +
        apps.map(a => '<div class="perm-row"><span class="app-dot" style="--c:' + esc(a.color) + '">' + ico(H.appIco(a)) + '</span><span class="grow"><b>' + esc(a.name) + '</b>' + (conn[a.id] ? '<small>Konto verbunden (' + esc(conn[a.id]) + ')</small>' : '') + '</span>' +
          '<label class="switch"><input type="checkbox" data-u="app" data-id="' + esc(u.id) + '" data-v="' + esc(a.id) + '"' + (allowed.includes(a.id) ? ' checked' : '') + (adm ? ' disabled' : '') + '><span class="switch-track"></span><span class="sr-only">' + esc(a.name) + ' für ' + esc(u.name) + '</span></label></div>').join('') + '</div>' +
        (adm ? '<p class="hint" style="margin-top:6px">Admins sehen immer alle Anwendungen.</p>' : '') : '') +
      (rooms.length ? '<div class="perm-title">Haus (KNX)<span class="rule"></span><span>' + (adm || kr.length === rooms.length ? 'alle Räume' : kr.length + ' von ' + rooms.length + ' Räumen') + '</span></div>' +
        seg('KNX-Recht für ' + u.name, knx, [['none', 'Keins', 'knx'], ['view', 'Ansehen', 'knx'], ['control', 'Steuern', 'knx']], adm) +
        (adm ? '<div class="muted-box">' + ico('info') + '<span>Admins dürfen alle Räume steuern und Geräte einrichten.</span></div>'
          : knx !== 'none' ? '<div class="perm-rooms">' + rooms.map(r => '<label class="check"><input type="checkbox" data-u="room" data-id="' + esc(u.id) + '" data-v="' + esc(r.id) + '"' + (kr.includes(r.id) ? ' checked' : '') + '>' + esc(r.name) + '</label>').join('') + '</div>' : '') : '') +
      '<div class="card-foot"><button class="btn btn-secondary btn-sm" type="button" data-u="pw" data-id="' + esc(u.id) + '">' + svg('key') + (me ? 'Passwort ändern' : 'Passwort setzen') + '</button>' +
      (u.role === 'Tablet' && H.hasKnx() ? '' : '') + (!me ? '<button class="btn btn-danger-soft btn-sm" type="button" data-u="del" data-id="' + esc(u.id) + '">' + svg('trash') + 'Entfernen</button>' : '') + '</div></article>';
  }
  function usersHtml() {
    const ad = S.me.authDomain;
    return '<div class="page-head"><div><h2>Benutzer und Rechte</h2><p>Lege fest, wer welche Anwendungen sieht und wer das Haus steuern darf.</p></div>' +
      '<button class="btn btn-primary" type="button" data-u="new">' + svg('plus') + 'Benutzer hinzufügen</button></div>' +
      '<div class="banner banner-info" role="note"><span class="banner-icon">' + ico('shield', 'ico') + '</span><div class="banner-text">' +
      (ad ? '<b>Anmeldung in den Apps: über das Portal (gemeinsame Anmeldung)</b><div class="banner-sub">Apps unter ' + esc(ad) + ' übernehmen die Portal-Anmeldung, soweit der Proxy sie vorschaltet. Benutzernamen müssen in den Apps gleich heißen (z. B. Paperless-ngx).</div>'
        : '<b>Gemeinsame Anmeldung ist aus</b><div class="banner-sub">Jede Anwendung fragt selbst nach. Einschalten mit einer Anmelde-Domain in den Einstellungen.</div>') + '</div>' +
      '<a class="btn btn-secondary btn-sm" href="#/einstellungen/proxy">Anmelde-Domain</a></div>' +
      '<div class="grid-3 users section">' + S.me.users.map(userCardHtml).join('') + '</div>';
  }
  function paintUsers() { const el = $('#users-body'); if (el) el.innerHTML = usersHtml(); }
  /* Rechte eines Benutzers sofort speichern */
  let saveTimer = null;
  function saveRights(u) {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      try {
        const r = await api('PUT', '/api/admin/config', { users: [{ id: u.id, apps: u.apps || [], knx: u.knx || null, knxRooms: u.knxRooms || [], tabletMode: u.tabletMode || 'all' }] });
        if (r.errors && r.errors.length) toast(r.errors.join(' · '), true); else toast('Rechte für ' + u.name + ' gespeichert.');
      } catch (e) { toast(e.message, true); await refreshMe(); }
    }, 400);
  }
  function newUser() {
    const apps = H.apps();
    const d = modal('dlg-neu', 'Benutzer hinzufügen',
      '<div class="field"><label class="label" for="un">Name</label><input class="input" id="un" placeholder="z. B. Anna" autocomplete="off" maxlength="40"></div>' +
      '<div class="field"><label class="label" for="uu">Benutzername</label><input class="input" id="uu" placeholder="z. B. anna" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="32"><span class="hint">Gleich wie in Paperless-ngx, damit die gemeinsame Anmeldung passt.</span></div>' +
      '<div class="field"><label class="label" for="up">Startpasswort</label><input class="input" id="up" type="password" autocomplete="new-password"><span class="hint">Mindestens 8 Zeichen. Die Person ändert es nach der ersten Anmeldung.</span></div>' +
      '<div class="field"><span class="label" id="ur-l">Rolle</span><div class="segmented seg-full" role="group" aria-labelledby="ur-l">' +
      [['Mitglied', 'Mitglied'], ['Tablet', 'Tablet'], ['Admin', 'Admin']].map((r, i) => '<button class="segmented-item" type="button" data-role="' + r[0] + '" aria-pressed="' + (i === 0) + '">' + r[1] + '</button>').join('') + '</div></div>' +
      (apps.length ? '<div class="field" id="nu-apps"><span class="label">Anwendungen freigeben</span><div class="grid-2">' + apps.map(a => '<label class="check"><input type="checkbox" value="' + esc(a.id) + '">' + esc(a.name) + '</label>').join('') + '</div>' +
        '<span class="hint">KNX-Rechte und Räume legst du danach in der Karte fest.</span></div>' : ''),
      '<button class="btn btn-secondary" type="button" data-close>Abbrechen</button><button class="btn btn-primary" type="submit">Benutzer anlegen</button>', true);
    let role = 'Mitglied';
    $('#un', d).addEventListener('input', e => { const uu = $('#uu', d); if (!uu.dataset.touched) uu.value = e.target.value.toLowerCase().normalize('NFKD').replace(/[^a-z0-9._-]/g, '').slice(0, 32); });
    $('#uu', d).addEventListener('input', e => { e.target.dataset.touched = '1'; });
    d.addEventListener('click', e => { const b = e.target.closest('[data-role]'); if (!b) return; role = b.dataset.role; $$('[data-role]', d).forEach(x => x.setAttribute('aria-pressed', String(x === b))); const na = $('#nu-apps', d); if (na) na.hidden = role === 'Admin'; });
    d.querySelector('form').addEventListener('submit', async e => {
      e.preventDefault();
      const name = $('#un', d).value.trim(), username = $('#uu', d).value.trim(), password = $('#up', d).value;
      if (!name) return modalErr(d, 'Bitte gib einen Namen ein.');
      if (password.length < 8) return modalErr(d, 'Das Passwort braucht mindestens 8 Zeichen.');
      try {
        const r = await api('POST', '/api/admin/users', { name, username, password, role });
        const sel = $$('#nu-apps input:checked', d).map(x => x.value);
        if (sel.length && role !== 'Admin') await api('PUT', '/api/admin/config', { users: [{ id: r.user.id, apps: sel, knx: null, knxRooms: [], tabletMode: 'all' }] });
        d.remove(); toast(name + ' angelegt.'); await refreshMe();
      } catch (er) { modalErr(d, er.message); }
    });
  }
  function setPw(u) {
    const me = u.id === S.me.user.id;
    const d = modal('dlg-pw', (me ? 'Dein Passwort ändern' : 'Passwort für ' + esc(u.name) + ' setzen'),
      '<div class="field"><label class="label" for="pw1">Neues Passwort</label><input class="input" id="pw1" type="password" autocomplete="new-password"><span class="hint">Mindestens 8 Zeichen.</span></div>' +
      '<div class="field"><label class="label" for="pw2">Wiederholen</label><input class="input" id="pw2" type="password" autocomplete="new-password"></div>' +
      (me ? '' : '<p class="hint">Bestehende Anmeldungen von ' + esc(u.name) + ' werden beendet.</p>'),
      '<button class="btn btn-secondary" type="button" data-close>Abbrechen</button><button class="btn btn-primary" type="submit">' + svg('key') + 'Passwort setzen</button>');
    d.querySelector('form').addEventListener('submit', async e => {
      e.preventDefault();
      const p1 = $('#pw1', d).value, p2 = $('#pw2', d).value;
      if (p1.length < 8) return modalErr(d, 'Das Passwort braucht mindestens 8 Zeichen.');
      if (p1 !== p2) return modalErr(d, 'Die beiden Eingaben stimmen nicht überein.');
      try { await api('POST', '/api/admin/users/' + encodeURIComponent(u.id) + '/password', { password: p1 }); d.remove(); toast('Passwort ' + (me ? 'geändert.' : 'für ' + u.name + ' gesetzt.')); }
      catch (er) { modalErr(d, er.message); }
    });
  }
  function delUser(u) {
    const d = modal('dlg-entfernen', esc(u.name) + ' entfernen?', '<p>' + esc(u.name) + ' verliert den Zugriff auf das Portal und damit auf alle Anwendungen mit Portal-Anmeldung. Verbundene Konten werden getrennt.</p>',
      '<button class="btn btn-secondary" type="button" data-close>Abbrechen</button><button class="btn btn-danger" type="submit">' + svg('trash') + 'Entfernen</button>');
    d.querySelector('form').addEventListener('submit', async e => {
      e.preventDefault();
      try { await api('DELETE', '/api/admin/users/' + encodeURIComponent(u.id)); d.remove(); toast(u.name + ' entfernt.'); await refreshMe(); }
      catch (er) { modalErr(d, er.message); }
    });
  }
  function pageUsers(main) {
    if (!H.isAdmin()) { main.innerHTML = H.topbar('Benutzer und Rechte') + '<main class="content"><div class="empty"><h3>Nur für Admins</h3></div></main>'; return; }
    main.innerHTML = H.topbar('Benutzer und Rechte') + '<main class="content" id="users-body">' + usersHtml() + '</main>';
    S.leave = () => leaveModals();
  }

  /* ================================================================ Ereignisse */
  document.addEventListener('click', e => {
    const el = e.target.closest('[data-a],[data-u]'); if (!el || el.tagName === 'INPUT') return;
    if (el.dataset.a) {
      const k = el.dataset.a, id = el.dataset.id;
      if (k === 'new') openEdit('new');
      else if (k === 'edit') { if (A.edit === id) { A.edit = null; A.f = null; paintApps(); } else openEdit(id); }
      else if (k === 'close') { A.edit = null; A.f = null; paintApps(); }
      else if (k === 'del') delApp(id);
      else if (k === 'test') testApp(id, false);
      else if (k === 'test-form') testApp(A.edit, true);
      else if (k === 'color') { readForm(); A.f.color = id; paintApps(); }
      else if (k === 'icon') { readForm(); A.f.icon = id; paintApps(); }
      return;
    }
    const k = el.dataset.u, u = S.me && S.me.users.find(x => x.id === el.dataset.id);
    if (k === 'new') newUser();
    else if (k === 'pw' && u) setPw(u);
    else if (k === 'del' && u) delUser(u);
    else if (k === 'knx' && u && !el.disabled) { u.knx = el.dataset.v === 'none' ? null : el.dataset.v; if (u.knx && !(u.knxRooms || []).length) u.knxRooms = ((S.me.knx && S.me.knx.rooms) || []).map(r => r.id); paintUsers(); saveRights(u); }
    else if (k === 'tmode' && u) { u.tabletMode = el.dataset.v; paintUsers(); saveRights(u); }
  });
  document.addEventListener('change', e => {
    const el = e.target;
    if ((el.id === 'ft' || el.id === 'fvm') && A.f) { readForm(); paintApps(); return; }
    const k = el.dataset && el.dataset.u; if (!k) return;
    const u = S.me.users.find(x => x.id === el.dataset.id); if (!u) return;
    if (k === 'app') { const s = new Set(u.apps || []); if (el.checked) s.add(el.dataset.v); else s.delete(el.dataset.v); u.apps = [...s]; paintUsers(); saveRights(u); }
    else if (k === 'room') { const s = new Set(u.knxRooms || []); if (el.checked) s.add(el.dataset.v); else s.delete(el.dataset.v); u.knxRooms = [...s]; paintUsers(); saveRights(u); }
  });
  document.addEventListener('submit', e => { if (e.target.id === 'app-form') { e.preventDefault(); saveApp(); } });

  H.PAGES.anwendungen = pageApps;
  H.PAGES.benutzer = pageUsers;
})();
