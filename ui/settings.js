/* HomeHub „Statuslicht“ – Einstellungen. Übersicht mit Kacheln (Für dich / Haus / System), jeder Bereich
   eine eigene Unterseite #/einstellungen/<bereich> (seit 2.10.0). Bereiche: Konto, Darstellung, verbundene Konten,
   Benachrichtigungen und (Admin) KNX, Hinweise, Anwesenheit, Sprache, Statuslicht, Proxy, Sicherheit, Proxmox,
   Dienste, Aktualisierung. */
'use strict';
(function () {
  const H = window.HH, { S, $, $$, esc, ico, svg, api, toast, store } = H;
  const root = document.documentElement;

  async function refreshMe() { const me = await api('GET', '/api/me'); S.me = me; S.sl = me.statuslight; H.renderShell(); H.route(); }
  const setErr = (id, msg) => { const p = $('#' + id); if (p) { p.textContent = msg || ''; p.hidden = !msg; } };
  const seg = (name, cur, opts, key) => '<div class="segmented seg-full-m" role="group" aria-label="' + esc(name) + '">' +
    opts.map(o => '<button class="segmented-item" type="button" data-s="' + key + '" data-v="' + o[0] + '" aria-pressed="' + (String(cur) === String(o[0])) + '">' + o[1] + '</button>').join('') + '</div>';
  const host = u => { try { return new URL(u).host; } catch (e) { return ''; } };

  /* ---------------------------------------------------------------- Konto */
  function kontoHtml() {
    const u = S.me.user, em = S.me.emergency;
    return '<section class="card anchor" id="konto" aria-labelledby="konto-t"><div class="card-title-row"><span class="avatar avatar-lg">' + esc(u.initials) + '</span>' +
      '<div class="grow"><h4 id="konto-t">Konto</h4><p>Angemeldet als <b>' + esc(u.username) + '</b> · ' + esc(u.role === 'Admin' ? 'Admin' : u.role === 'Tablet' ? 'Tablet-Konto' : 'Mitglied') + '</p></div></div>' +
      (em ? '<div class="banner banner-err" role="alert" style="margin-bottom:14px"><span class="banner-icon">' + ico('key') + '</span><div class="banner-text"><b>Notfallmodus</b><div class="banner-sub">Setze jetzt ein neues Passwort. Danach meldest du dich normal an.</div></div></div>' : '') +
      '<form class="stack" id="konto-form" novalidate><div class="field"><label class="label" for="name">Anzeigename</label><input class="input" id="name" value="' + esc(u.name) + '" autocomplete="name" maxlength="40"><span class="hint">Erscheint in der Begrüßung und in der Seitenleiste.</span></div>' +
      '<div class="kicker" style="margin-top:6px">Passwort ändern</div>' +
      (em ? '' : '<div class="field"><label class="label" for="p0">Aktuelles Passwort</label><input class="input" id="p0" type="password" autocomplete="current-password"></div>') +
      '<div class="grid-2"><div class="field"><label class="label" for="p1">Neues Passwort</label><input class="input" id="p1" type="password" autocomplete="new-password"></div>' +
      '<div class="field"><label class="label" for="p2">Wiederholen</label><input class="input" id="p2" type="password" autocomplete="new-password"></div></div>' +
      '<span class="hint">Mindestens 8 Zeichen. Gilt auch für alle Apps mit Portal-Anmeldung.</span><p class="form-error" id="konto-err" role="alert" hidden></p>' +
      '<div class="card-foot"><button class="btn btn-primary" type="submit">Speichern</button></div></form></section>';
  }
  async function saveKonto() {
    const name = $('#name').value.trim(), p0 = $('#p0') ? $('#p0').value : null, p1 = $('#p1').value, p2 = $('#p2').value;
    setErr('konto-err');
    if (!name) return setErr('konto-err', 'Bitte gib einen Anzeigenamen ein.');
    if (p1 || p2) {
      if (p1.length < 8) return setErr('konto-err', 'Das neue Passwort braucht mindestens 8 Zeichen.');
      if (p1 !== p2) return setErr('konto-err', 'Die beiden Eingaben stimmen nicht überein.');
      if (p0 !== null && !p0) return setErr('konto-err', 'Bitte gib dein aktuelles Passwort ein.');
    }
    try {
      let changed = false;
      if (name !== S.me.user.name) { await api('POST', '/api/profile', { name }); changed = true; }
      if (p1) { const b = { password: p1 }; if (p0 !== null) b.current = p0; await api('POST', '/api/password', b); toast('Passwort geändert.'); }
      else if (changed) toast('Gespeichert.');
      if (changed || p1) await refreshMe();
    } catch (e) { setErr('konto-err', e.message); }
  }

  /* ---------------------------------------------------------------- Darstellung (nur dieses Gerät) */
  function darstHtml() {
    const theme = root.getAttribute('data-theme') || 'system', glow = root.getAttribute('data-glow') || 'strong', breathe = root.getAttribute('data-breathe') !== 'off';
    return '<section class="card anchor" id="darstellung" aria-labelledby="darst-t"><div class="card-title-row"><span class="icon-box">' + ico('sun', 'ico') + '</span>' +
      '<div class="grow"><h4 id="darst-t">Darstellung</h4><p>Gilt nur für dieses Gerät.</p></div></div>' +
      '<div class="setting-row"><div class="grow"><b>Farbschema</b><small>„System“ folgt Windows, iOS oder Android.</small></div>' + seg('Farbschema', theme, [['light', 'Hell'], ['dark', 'Dunkel'], ['system', 'System']], 'theme') + '</div>' +
      '<div class="setting-row"><div class="grow"><b>Statuslicht-Intensität</b><small>Glow oben, Leuchtlinie und Statuskugel. „Aus“: nur Kugel und Text.</small></div>' + seg('Statuslicht-Intensität', glow, [['off', 'Aus'], ['soft', 'Dezent'], ['strong', 'Kräftig']], 'glow') + '</div>' +
      '<div class="preview-light" aria-hidden="true"><span class="orb orb-sm"></span><span class="bar"></span></div>' +
      '<div class="setting-row" style="margin-top:8px"><div class="grow"><b>Kugel „atmet“</b><small>Langsames Pulsieren. Aus bei „Bewegung reduzieren“.</small></div>' +
      '<label class="switch"><input type="checkbox" data-s="breathe"' + (breathe ? ' checked' : '') + '><span class="switch-track"></span><span class="sr-only">Kugel atmet</span></label></div></section>';
  }
  function setTheme(v) {
    if (v === 'system') { root.removeAttribute('data-theme'); store.set('hh-sl-theme', null); }
    else { root.setAttribute('data-theme', v); store.set('hh-sl-theme', v); }
    const c = { light: '#F3F5F8', dark: '#0A0D12' };
    $$('meta[name="theme-color"]').forEach(m => { const media = m.getAttribute('media') || ''; m.setAttribute('content', v === 'system' ? (/light/.test(media) ? c.light : c.dark) : c[v]); });
  }

  /* ---------------------------------------------------------------- Verbundene Konten */
  function kontenHtml() {
    const mine = (S.me.conn && S.me.conn[S.me.user.id]) || {};
    const list = H.apps().filter(a => a.api && (a.api.type === 'jellyfin' || a.api.type === 'paperless'));
    const others = H.apps().filter(a => !list.includes(a)).map(a => a.name);
    return '<section class="section anchor" id="konten" aria-labelledby="konten-t"><div class="section-head"><h3 class="section-title" id="konten-t">Verbundene Konten</h3><span class="rule"></span></div><div class="card">' +
      '<p class="card-sub" style="margin-bottom:6px">Für persönliche Widgets wie „Weiterschauen“ oder „Neue Dokumente“ holt das Portal Daten mit deinem eigenen Konto. Passwörter werden nicht gespeichert, nur ein Zugriffstoken.</p>' +
      (list.length ? '<div class="list">' + list.map(a => '<div class="list-row"><span class="app-icon app-icon-sm" style="--c:' + esc(a.color) + '">' + svg(H.appIco(a)) + '</span>' +
        '<span class="row-main"><span class="row-title">' + esc(a.name) + '</span><span class="row-sub">' + (mine[a.id] ? 'Verbunden als <b>' + esc(mine[a.id]) + '</b>' : a.api.type === 'paperless' ? 'Nicht verbunden – Token aus deinem Paperless-Profil' : 'Nicht verbunden – mit deinem ' + esc(a.name) + '-Konto') + '</span></span>' +
        '<span class="row-end">' + (mine[a.id] ? '<span class="pill pill-ok hide-mobile"><i class="led"></i>Verbunden</span><button class="btn btn-secondary btn-sm" type="button" data-s="disconnect" data-v="' + esc(a.id) + '">Trennen</button>'
          : '<button class="btn btn-primary btn-sm" type="button" data-s="connect" data-v="' + esc(a.id) + '">' + svg('link') + 'Verbinden</button>') + '</span></div>').join('') + '</div>'
        : '<p class="card-sub">Für dich ist keine Anwendung mit persönlichen Widgets freigegeben.</p>') +
      (others.length ? '<p class="hint" style="margin-top:8px">' + esc(others.join(', ')) + ' brauchen kein eigenes Konto – dort meldet dich das Portal an oder es gibt keine persönlichen Daten.</p>' : '') + '</div></section>';
  }
  function connect(id) {
    const a = H.getApp(id); if (!a) return;
    const pl = a.api.type === 'paperless';
    const d = document.createElement('div'); d.className = 'modal-backdrop'; d.id = 'dlg-connect';
    d.innerHTML = '<div class="modal" role="dialog" aria-modal="true" aria-labelledby="con-t"><form novalidate><div class="modal-head"><h3 id="con-t">' + esc(a.name) + ' verbinden</h3><button class="icon-btn" type="button" data-close aria-label="Schließen">' + ico('x') + '</button></div><div class="modal-body stack">' +
      (pl ? '<div class="field"><label class="label" for="ct">API-Token</label><input class="input" id="ct" type="password" autocomplete="off"><span class="hint">In Paperless: oben rechts dein Profil → „API-Token“ erzeugen und hier einfügen.</span></div>'
        : '<div class="field"><label class="label" for="cu">Benutzername</label><input class="input" id="cu" autocomplete="off" autocapitalize="off" spellcheck="false" value="' + esc(S.me.user.username) + '"></div>' +
          '<div class="field"><label class="label" for="cp">Passwort</label><input class="input" id="cp" type="password" autocomplete="off"><span class="hint">Wird nur zum Anmelden genutzt und nicht gespeichert.</span></div>') +
      '<p class="form-error" id="con-err" role="alert" hidden></p></div><div class="modal-foot"><button class="btn btn-secondary" type="button" data-close>Abbrechen</button><button class="btn btn-primary" type="submit">' + svg('link') + 'Verbinden</button></div></form></div>';
    d.addEventListener('click', e => { if (e.target === d || e.target.closest('[data-close]')) d.remove(); });
    document.body.appendChild(d); (d.querySelector(pl ? '#ct' : '#cp')).focus();
    d.querySelector('form').addEventListener('submit', async e => {
      e.preventDefault(); const b = d.querySelector('[type=submit]'); b.disabled = true;
      try {
        const r = await api('POST', '/api/accounts/' + encodeURIComponent(id), pl ? { token: $('#ct').value.trim() } : { username: $('#cu').value.trim(), password: $('#cp').value });
        d.remove(); toast(a.name + ' verbunden als ' + r.username + '.'); await refreshMe();
      } catch (er) { b.disabled = false; setErr('con-err', er.message); }
    });
  }
  async function disconnect(id) {
    try { await api('DELETE', '/api/accounts/' + encodeURIComponent(id)); toast('Verbindung getrennt.'); await refreshMe(); } catch (e) { toast(e.message, true); }
  }

  /* ---------------------------------------------------------------- Benachrichtigungen (Phase 4) */
  /* Benachrichtigungen (Web-Push) und angemeldete Geräte. Daten: /api/push, /api/sessions */
  const P = { info: null, sessions: null, busy: false };
  const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && window.isSecureContext;
  async function loadPush() {
    try { const [i, s] = await Promise.all([api('GET', '/api/push'), api('GET', '/api/sessions')]); P.info = i; P.sessions = s; } catch (e) { P.info = P.info || { error: e.message }; }
    const el = $('#benachrichtigungen'); if (el) el.outerHTML = pushHtml();
    paintTiles();
  }
  function pushStatusHtml() {
    const i = P.info;
    if (!i) return '<div class="push-status is-info"><span class="spinner" aria-hidden="true"></span><div class="grow"><b>Prüfe …</b></div></div>';
    if (H.isIOS && !H.standalone()) return '<div class="push-status is-info"><i class="led led-info" aria-hidden="true"></i><div class="grow"><b>Nur in der installierten App möglich</b>' +
      '<small>Auf dem iPhone kommen Benachrichtigungen nur in der HomeHub-App vom Home-Bildschirm an (ab iOS 16.4) – nicht in Safari.</small></div><a class="btn btn-primary" href="#/installieren/ios">' + svg('share') + 'App installieren – so geht’s</a></div>';
    if (!pushSupported()) return '<div class="push-status is-warn"><i class="led led-warn" aria-hidden="true"></i><div class="grow"><b>Auf diesem Gerät nicht möglich</b><small>Der Browser unterstützt keine Push-Nachrichten' + (window.isSecureContext ? '' : ' über eine unverschlüsselte Adresse – öffne das Portal über https') + '.</small></div></div>';
    if (Notification.permission === 'denied') return '<div class="push-status is-warn"><i class="led led-warn" aria-hidden="true"></i><div class="grow"><b>Nicht erlaubt</b><small>Benachrichtigungen wurden für HomeHub abgelehnt. In den Einstellungen des Geräts bzw. Browsers bei „HomeHub“ erlauben, dann hier neu laden.</small></div></div>';
    const cur = P.sessions && P.sessions.sessions.find(x => x.current);
    if (i.subscribed) return '<div class="push-status"><i class="led" aria-hidden="true"></i><div class="grow"><b>Erlaubt</b><small>' + esc((cur ? cur.ua : 'Dieses Gerät') + ' · über ' + (i.endpointHost || 'Push-Dienst')) + '</small></div>' +
      '<label class="switch"><input type="checkbox" data-s="push-off" checked><span class="switch-track"></span><span class="sr-only">Benachrichtigungen auf diesem Gerät</span></label></div>';
    return '<div class="push-status is-warn"><i class="led led-warn" aria-hidden="true"></i><div class="grow"><b>Aus</b><small>Dieses Gerät bekommt keine Benachrichtigungen.</small></div>' +
      '<button class="btn btn-primary" type="button" data-s="push-on"' + (P.busy ? ' disabled' : '') + '>' + svg('bell') + 'Benachrichtigungen erlauben</button></div>';
  }
  function pushHtml() {
    const i = P.info || {}, pr = i.prefs || { red: true, amber: false, clear: true, quiet: { on: false, from: '22:00', to: '07:00', redLoud: true } }, on = !!i.subscribed;
    const sw = (key, checked, label) => '<label class="switch"><input type="checkbox" data-s="pref" data-v="' + key + '"' + (checked ? ' checked' : '') + (on ? '' : ' disabled') + '><span class="switch-track"></span><span class="sr-only">' + label + '</span></label>';
    const ss = P.sessions ? P.sessions.sessions : null;
    const devIcon = x => x.ua.indexOf('Tablet') >= 0 || x.ua.indexOf('iPad') >= 0 ? 'tablet' : /iPhone|Handy/.test(x.ua) ? 'phone' : 'monitor';
    return '<section class="section anchor" id="benachrichtigungen" aria-labelledby="push-t"><div class="section-head"><h3 class="section-title" id="push-t">Benachrichtigungen</h3><span class="rule"></span></div>' +
      '<div class="grid-2" style="align-items:start"><div class="card"><div class="card-title-row"><span class="icon-box">' + ico('bell', 'ico') + '</span><div class="grow"><h4>Auf diesem Gerät</h4><p>Push-Nachricht, wenn dein Statuslicht auf Rot springt</p></div></div>' +
      '<div class="push-variants" role="status">' + pushStatusHtml() + '</div>' +
      '<div class="form-sub">Auslöser</div>' +
      '<div class="setting-row" style="border-top:0;padding-top:0"><div class="grow"><b><i class="led led-err"></i>Statuslicht Rot</b><small>Grund in einem Satz, z. B. „KNX antwortet nicht – Schalten nicht möglich“. Tippen öffnet „Warum Rot?“.</small></div>' + sw('red', pr.red, 'Bei Rot benachrichtigen') + '</div>' +
      '<div class="setting-row"><div class="grow"><b><i class="led led-warn"></i>Statuslicht Bernstein</b><small>Auch kleinere Störungen, z. B. eine Anwendung nicht erreichbar.</small></div>' + sw('amber', pr.amber, 'Bei Bernstein benachrichtigen') + '</div>' +
      (H.hasKnx() ? '<div class="setting-row"><div class="grow"><b>' + ico('bulb') + ' Hinweise zum Haus</b><small>Etwa „Licht Keller seit 2 h an“ oder abends „Noch 5 Lichter an“. Nie zwischen 23:45 und 6:30, außer dem Abend-Hinweis.</small></div>' + sw('hints', pr.hints !== false, 'Hinweise zum Haus') + '</div>' +
        '<div class="setting-row"><div class="grow"><b>' + ico('timer') + ' Automatik</b><small>„Alle weg – in 15 min abwesend“ mit Abbrechen, und wenn eine Regel nicht schalten konnte.</small></div>' + sw('auto', pr.auto !== false, 'Automatik') + '</div>' : '') +
      '<div class="setting-row"><div class="grow"><b>' + ico('bell') + ' Anfragen aus Apps</b><small>Etwa wenn ein Kind in RetroHub um mehr Spielzeit bittet. Tippen öffnet die Anfrage, entschieden wird in der App. In der Ruhezeit still.</small></div>' + sw('apps', pr.apps !== false, 'Anfragen aus Apps') + '</div>' +
      '<div class="setting-row"><div class="grow"><b>' + ico('cal') + ' Wochenbericht aus Apps</b><small>Sonntag 19:00: Spielzeit der Kinder in RetroHub. In der Ruhezeit still.</small></div>' + sw('weekly', pr.weekly !== false, 'Wochenbericht aus Apps') + '</div>' +
      '<div class="setting-row"><div class="grow"><b><i class="led"></i>Entwarnung</b><small>„Wieder alles in Ordnung“, sobald die Störung vorbei ist.</small></div>' + sw('clear', pr.clear, 'Entwarnung senden') + '</div>' +
      '<p class="hint">Dieselbe Störung meldet sich höchstens alle 6 Stunden, quittierte gar nicht.' + (H.isAdmin() ? ' Als Admin bekommst du bei Rot auch Zertifikate und Proxy.' : '') + '</p>' +
      '<div class="form-sub">Ruhezeiten <span style="text-transform:none;letter-spacing:0;font-weight:500">(optional)</span></div>' +
      '<div class="setting-row" style="border-top:0;padding-top:0"><div class="grow"><b>Nachts stumm</b><small>Benachrichtigungen kommen ohne Ton.</small></div>' + sw('quiet', pr.quiet.on, 'Ruhezeiten') + '</div>' +
      '<div class="setting-row"><div class="time-range"><input class="input" id="q-from" value="' + esc(pr.quiet.from) + '" aria-label="Ruhezeit von" inputmode="numeric"' + (on ? '' : ' disabled') + '>bis<input class="input" id="q-to" value="' + esc(pr.quiet.to) + '" aria-label="Ruhezeit bis" inputmode="numeric"' + (on ? '' : ' disabled') + '></div>' +
      '<label class="check"><input type="checkbox" data-s="pref" data-v="redLoud"' + (pr.quiet.redLoud ? ' checked' : '') + (on ? '' : ' disabled') + '>Rot trotzdem mit Ton</label></div>' +
      '<div class="card-foot"><span class="hint">Push läuft über Apple bzw. Google – ohne Internet kommt nichts an. Das Statuslicht im Portal funktioniert trotzdem.</span>' +
      '<button class="btn btn-secondary" type="button" data-s="push-test"' + (on ? '' : ' disabled') + '>' + svg('bell') + 'Testbenachrichtigung senden</button></div></div>' +
      '<div class="card"><div class="card-title-row"><span class="icon-box">' + ico('phone', 'ico') + '</span><div class="grow"><h4>Angemeldete Geräte</h4><p>Wo du gerade angemeldet bist</p></div>' + (ss ? '<span class="badge badge-neutral">' + ss.length + '</span>' : '') + '</div>' +
      (ss ? '<div class="list device-list">' + ss.map(x => '<div class="list-row"><span class="icon-box">' + ico(devIcon(x)) + '</span><span class="row-main"><span class="row-title">' + esc(x.ua) + '</span>' +
          '<span class="row-sub">' + (x.current ? '<span class="tag tag-info" style="display:inline-flex">Dieses Gerät</span>' : '') + (x.app ? 'HomeHub-App' : 'Browser') + (x.push ? ' · Push aktiv' : '') + ' · zuletzt aktiv ' + esc(H.ago(x.last)) + '</span></span>' +
          '<span class="row-end">' + (x.push ? '<span class="pill pill-ok hide-mobile"><i class="led"></i>Push aktiv</span>' : '') + '<button class="btn btn-secondary btn-sm" type="button" data-s="sess-del" data-v="' + esc(x.id) + '">Abmelden</button></span></div>').join('') + '</div>' : '<p class="card-sub">Lade …</p>') +
      '<div class="info-note">' + svg('info') + '<span>In der App bleibst du <b>90 Tage</b> angemeldet, im Browser 14 Tage. „Abmelden“ beendet die Sitzung auf dem Gerät sofort und löscht dort die Benachrichtigungen.</span></div>' +
      '<div class="card-foot"><button class="btn btn-danger-soft" type="button" data-s="sess-others">' + svg('logout') + 'Überall sonst abmelden</button></div></div></div></section>';
  }
  async function pushOn() {
    P.busy = true; loadPush();
    try {
      if (await Notification.requestPermission() !== 'granted') { P.busy = false; return loadPush(); }
      /* Zeitgrenze: ohne erreichbaren Push-Dienst (Apple/Google, braucht Internet) hängt subscribe sonst */
      const limit = (pr, ms, msg) => Promise.race([pr, new Promise((_, rej) => setTimeout(() => rej(new Error(msg)), ms))]);
      const reg = await limit(navigator.serviceWorker.ready, 8000, 'Der Service Worker ist nicht bereit – Seite neu laden.');
      let sub = await reg.pushManager.getSubscription();
      if (!sub) sub = await limit(reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: Uint8Array.from(atob(P.info.key.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0)) }),
        20000, 'Der Push-Dienst des Browsers antwortet nicht (Internet?).');
      await api('POST', '/api/push', { subscription: sub.toJSON() });
      toast('Benachrichtigungen sind eingeschaltet.');
    } catch (e) { toast('Einschalten fehlgeschlagen: ' + e.message, true); }
    P.busy = false; loadPush();
  }
  async function pushOff() {
    try { const reg = await navigator.serviceWorker.ready; const sub = await reg.pushManager.getSubscription(); if (sub) await sub.unsubscribe(); } catch (e) { /* Server-Seite trotzdem löschen */ }
    try { await api('DELETE', '/api/push'); toast('Benachrichtigungen auf diesem Gerät aus.'); } catch (e) { toast(e.message, true); }
    loadPush();
  }
  async function savePrefs() {
    const v = k => { const el = $('[data-s="pref"][data-v="' + k + '"]'); return !!(el && el.checked); };
    const prefs = { red: v('red'), amber: v('amber'), clear: v('clear'), hints: $('[data-s="pref"][data-v="hints"]') ? v('hints') : true, auto: $('[data-s="pref"][data-v="auto"]') ? v('auto') : true, apps: v('apps'), weekly: v('weekly'), quiet: { on: v('quiet'), from: $('#q-from').value.trim(), to: $('#q-to').value.trim(), redLoud: v('redLoud') } };
    try { const r = await api('PUT', '/api/push/prefs', { prefs }); P.info.prefs = r.prefs; toast('Gespeichert.'); } catch (e) { toast(e.message, true); }
  }

  /* ---------------------------------------------------------------- Admin: Statuslicht */
  function slHtml() {
    const c = (S.me.settings && S.me.settings.statuslight) || { interval: 30, fails: 3, certWarnDays: 14, certErrDays: 3 };
    const paused = ((S.sl && S.sl.reasons) || []).filter(r => r.paused);
    const certs = (S.sl && S.sl.certs || []).filter(x => x.validTo), min = certs.length ? certs.reduce((a, b) => (a.validTo < b.validTo ? a : b)) : null;
    return '<section class="section anchor" id="statuslicht" aria-labelledby="sl-t"><div class="section-head"><h3 class="section-title" id="sl-t">Statuslicht</h3><span class="tag tag-admin">' + svg('shield') + 'Admin</span><span class="rule"></span></div>' +
      '<div class="grid-2" style="align-items:start"><form class="card" id="sl-form" novalidate><div class="card-title-row"><span class="icon-box">' + ico('refresh', 'ico') + '</span><div class="grow"><h4>Prüfung</h4><p>Wann ein Dienst als „gestört“ gilt</p></div></div>' +
      '<div class="setting-row"><div class="grow"><b>Prüfintervall</b><small>Anwendungen. KNX wird laufend überwacht, der Proxy alle 5 Minuten, Zertifikate alle 6 Stunden.</small></div>' + seg('Prüfintervall', c.interval, [[15, '15 s'], [30, '30 s'], [60, '60 s']], 'interval') + '</div>' +
      '<div class="setting-row"><div class="grow"><b>Fehlversuche bis „gestört“</b><small>Hintereinander. ' + c.fails + ' × ' + c.interval + ' s ≈ ' + (c.fails * c.interval) + ' s – ein einzelner Aussetzer ändert nichts.</small></div>' +
      '<label class="unit-input"><input class="input" id="sl-fails" value="' + c.fails + '" inputmode="numeric" aria-label="Fehlversuche bis gestört">Versuche</label></div>' +
      '<div class="setting-row"><div class="grow"><b>Zertifikat-Warnung</b><small>Restlaufzeit, ab der das Statuslicht reagiert.' + (min ? ' Aktuell: nächster Ablauf in ' + Math.floor((min.validTo - Date.now()) / 86400000) + ' Tagen.' : '') + '</small></div>' +
      '<div class="thresholds"><label class="unit-input"><i class="led led-warn"></i>Bernstein ab<input class="input" id="sl-warn" value="' + c.certWarnDays + '" inputmode="numeric" aria-label="Bernstein ab Tagen">Tagen</label>' +
      '<label class="unit-input"><i class="led led-err"></i>Rot ab<input class="input" id="sl-err" value="' + c.certErrDays + '" inputmode="numeric" aria-label="Rot ab Tagen">Tagen</label></div></div>' +
      '<div class="setting-row"><div class="grow"><b>Speicher-Warnung</b><small>Belegung der Proxmox-Speicher. Sicherungen: überfällig ab dem 1,5-Fachen ihres üblichen Abstands, Rot ab dem 3-Fachen (automatisch).</small></div>' +
      '<div class="thresholds"><label class="unit-input"><i class="led led-warn"></i>Bernstein ab<input class="input" id="sl-swarn" value="' + (c.storageWarnPct || 85) + '" inputmode="numeric" aria-label="Speicher Bernstein ab Prozent">%</label>' +
      '<label class="unit-input"><i class="led led-err"></i>Rot ab<input class="input" id="sl-serr" value="' + (c.storageErrPct || 95) + '" inputmode="numeric" aria-label="Speicher Rot ab Prozent">%</label></div></div>' +
      '<div class="setting-row"><div class="grow"><b>Besserung</b><small>Sofort nach der ersten erfolgreichen Prüfung. Eine Quittierung endet dann automatisch.</small></div><span class="tag">fest</span></div>' +
      '<p class="form-error" id="sl-msg" role="alert" hidden></p>' +
      '<div class="card-foot"><button class="btn btn-secondary" type="button" data-act="recheck">' + svg('refresh') + 'Jetzt alles prüfen</button><button class="btn btn-primary" type="submit">Speichern</button></div></form>' +
      '<div class="stack" style="gap:16px"><div class="card"><div class="card-title-row"><span class="icon-box">' + ico('check', 'ico') + '</span><div class="grow"><h4>Aktive Quittierungen</h4><p>Pausiert – zählt nicht für das Statuslicht</p></div>' +
      (paused.length ? '<span class="badge badge-neutral">' + paused.length + '</span>' : '') + '</div>' +
      (paused.length ? '<div class="list">' + paused.map(r => { const a = r.app && H.getApp(r.app);
        return '<div class="list-row">' + (a ? '<span class="app-icon app-icon-sm" style="--c:' + esc(a.color) + '">' + svg(H.appIco(a)) + '</span>' : '<span class="icon-box">' + ico('shield') + '</span>') +
          '<span class="row-main"><span class="row-title">' + esc(a ? a.name : r.text) + '</span><span class="row-sub">' + esc({ off: 'Absichtlich aus', maint: 'Wartung', known: 'Bekanntes Problem' }[r.ack.reason] || '') + ' · ' +
          esc(r.ack.until == null ? 'bis wieder erreichbar' : 'bis ' + H.when(r.ack.until)) + ' · ' + esc(r.ack.by) + ' um ' + esc(H.when(r.ack.at)) + (r.ack.note ? '<br>„' + esc(r.ack.note) + '“' : '') + '</span></span>' +
          '<span class="row-end"><span class="pill pill-paused hide-mobile"><i class="led led-paused"></i>pausiert</span><button class="btn btn-secondary btn-sm" type="button" data-act="unack" data-key="' + esc(r.key) + '">Aufheben</button></span></div>'; }).join('') + '</div>'
        : '<p class="card-sub">Keine aktiven Quittierungen. Quittieren geht im Statuslicht-Panel („Warum?“) oder direkt an der gestörten Anwendung.</p>') +
      '<p class="hint" style="margin-top:10px">Jede Quittierung steht mit Name und Zeit im Protokoll des Portals.</p></div>' +
      '<div class="card"><div class="card-title-row"><span class="icon-box">' + ico('eye', 'ico') + '</span><div class="grow"><h4>Wer sieht was?</h4><p>Jeder sieht das Statuslicht seiner Sicht</p></div></div>' +
      '<dl class="who"><dt><span class="app-dot" style="--c:var(--c-vault)">' + ico('apps') + '</span>Anwendungen</dt><dd>nur die, die für die Person freigegeben sind</dd>' +
      '<dt><span class="app-dot" style="--c:var(--c-knx)">' + ico('chip') + '</span>Haus (KNX)</dt><dd>alle mit KNX-Recht (ansehen oder steuern)</dd>' +
      '<dt><span class="icon-box">' + ico('shield') + '</span>Zertifikate, Proxy</dt><dd><b style="color:var(--text)">Admins</b> ab Bernstein · <b style="color:var(--text)">Mitglieder</b> nur bei Rot</dd>' +
      '<dt><span class="icon-box">' + ico('monitor') + '</span>Sicherungen, Speicher</dt><dd>nur <b style="color:var(--text)">Admins</b></dd>' +
      '<dt><span class="icon-box">' + ico('tablet') + '</span>Tablet-Konten</dt><dd>wie Mitglieder, mit ihren Räumen und Anwendungen</dd></dl></div></div></div></section>';
  }
  let slInterval = null;
  async function saveSl() {
    const c = (S.me.settings && S.me.settings.statuslight) || {};
    const body = { interval: slInterval || c.interval || 30, fails: $('#sl-fails').value, certWarnDays: $('#sl-warn').value, certErrDays: $('#sl-err').value, storageWarnPct: $('#sl-swarn').value, storageErrPct: $('#sl-serr').value };
    setErr('sl-msg');
    try { const r = await api('PUT', '/api/admin/statuslight', body); S.me.settings.statuslight = r.statuslight; slInterval = null; toast('Statuslicht-Regeln gespeichert.'); paint(); }
    catch (e) { setErr('sl-msg', e.message); }
  }

  /* ---------------------------------------------------------------- Admin: Proxy & Anmeldung */
  function proxyHtml() {
    const st = S.me.settings || {}, ad = st.authDomain || '';
    const rows = [];
    if (st.publicUrl) rows.push({ host: host(st.publicUrl), up: (st.directUrl || '(Portal intern)').replace(/\/notfall$/, '').replace(/^https?:\/\//, ''), tags: ['Portal'] });
    for (const a of H.apps()) if (a.url) rows.push({ host: host(a.url), up: (a.upstream || '(nicht hinterlegt)').replace(/^https?:\/\//, ''), tags: [a.embedCfg ? 'Rahmen' : '', ad && host(a.url).endsWith(ad) ? 'Anmeldung' : ''].filter(Boolean) });
    const behind = H.apps().filter(a => ad && host(a.url).endsWith('.' + ad)).length;
    return '<section class="section anchor" id="proxy" aria-labelledby="proxy-t"><div class="section-head"><h3 class="section-title" id="proxy-t">Reverse-Proxy &amp; Anmeldung</h3><span class="tag tag-admin">' + svg('shield') + 'Admin</span><span class="rule"></span></div>' +
      '<form class="card" id="proxy-form" novalidate><p class="card-sub" style="margin-bottom:14px">Das Portal läuft intern über HTTP. HTTPS und Zertifikate übernimmt der Caddy-Proxy.</p><div class="grid-2">' +
      '<div class="field"><label class="label" for="pb">Öffentliche Adresse des Portals</label><input class="input" id="pb" value="' + esc(st.publicUrl || '') + '" inputmode="url" autocapitalize="off" spellcheck="false" placeholder="https://portal.beispiel.de"><span class="hint">Für Links, Rücksprung nach der Anmeldung und die Proxy-Prüfung.</span></div>' +
      '<div class="field"><label class="label" for="pt">Vertrauenswürdige Proxy-IP</label><input class="input" id="pt" value="' + esc((st.trustedProxies || []).join(', ')) + '" inputmode="decimal" placeholder="192.168.1.18"><span class="hint">Nur von dieser Adresse übernimmt das Portal <code>X-Forwarded-*</code> und beantwortet die Anmeldeprüfung.</span></div></div>' +
      '<div class="domain-box" style="margin-top:18px"><div class="grid-2" style="align-items:end"><div class="field"><label class="label" for="ad">Anmelde-Domain</label><input class="input" id="ad" value="' + esc(ad) + '" autocapitalize="off" spellcheck="false" placeholder="leer = aus"></div>' +
      '<div class="row" style="min-height:44px">' + (ad ? '<span class="pill pill-ok" role="status"><i class="led"></i>Aktiv – ' + behind + (behind === 1 ? ' Anwendung' : ' Anwendungen') + ' unter ' + esc(ad) + '</span>' : '<span class="pill pill-neutral"><i class="led led-off"></i>Aus</span>') + '</div></div>' +
      '<p class="hint" style="margin-top:10px">Gemeinsame Anmeldung für alle Subdomains: Das Anmelde-Cookie gilt für <code>*.' + esc(ad || 'domain') + '</code>. Der Proxy fragt vor jeder App beim Portal nach (<code>/api/auth/verify</code>, nur für die vertrauenswürdige Proxy-IP).</p></div>' +
      '<div class="form-sub">Einträge für den Proxy</div><div class="table-wrap"><table class="table table-stack"><thead><tr><th>Host</th><th></th><th>Upstream</th><th>Optionen</th></tr></thead><tbody>' +
      rows.map(r => '<tr><td data-label="Host"><span class="mono">' + esc(r.host) + '</span></td><td class="arrow hide-mobile" aria-hidden="true">→</td><td data-label="Upstream"><span class="mono">' + esc(r.up) + '</span></td>' +
        '<td data-label="Optionen"><div class="tags">' + r.tags.map(t => '<span class="tag">' + esc(t) + '</span>').join('') + '</div></td></tr>').join('') + '</tbody></table></div>' +
      '<p class="hint" style="margin-top:10px">Auf der Konsole: <code>homehub-admin export-proxy</code>. Für „Rahmen“ entfernt der Proxy <code>X-Frame-Options</code> und setzt nur <code>frame-ancestors</code> auf das Portal.</p>' +
      '<p class="form-error" id="proxy-err" role="alert" hidden></p>' +
      '<div class="card-foot"><button class="btn btn-secondary" type="button" data-s="copy-proxy">' + svg('copy') + 'Liste kopieren</button><button class="btn btn-primary" type="submit">Speichern</button></div></form></section>';
  }
  async function saveProxy() {
    setErr('proxy-err');
    try {
      await api('PUT', '/api/admin/settings', { publicUrl: $('#pb').value.trim(), trustedProxies: $('#pt').value.trim(), authDomain: $('#ad').value.trim() });
      toast('Proxy-Einstellungen gespeichert.'); await refreshMe();
    } catch (e) { setErr('proxy-err', e.message); }
  }

  /* ---------------------------------------------------------------- Admin: KNX-Verbindung */
  let knxMode = null;
  function knxHtml() {
    const k = S.me.knx || {}, mode = knxMode || k.mode || 'tunnel', r = S.sl && S.sl.reasons.find(x => x.kind === 'knx'), ok = S.sl && S.sl.knx && S.sl.knx.ok;
    return '<section class="card anchor" id="knx" aria-labelledby="knx-t"><div class="card-title-row"><span class="app-icon app-icon-sm" style="--c:var(--c-knx)">' + svg('chip') + '</span>' +
      '<div class="grow"><h4 id="knx-t">KNX-Verbindung</h4><p>KNX/IP-Schnittstelle im Heimnetz</p></div><span class="tag tag-admin">' + svg('shield') + 'Admin</span></div>' +
      '<form id="knx-form" novalidate><div class="setting-row" style="padding-top:0"><div class="grow"><b>Status</b><small>' +
      (!k.gw ? 'Keine Schnittstelle eingetragen' : r ? 'Gateway antwortet nicht seit ' + esc(H.when(r.since)) : ok ? 'Verbunden · ' + ((k.devices || []).length) + ' Geräte' : 'Verbindung wird aufgebaut …' + (S.me.settings && S.me.settings.knxError ? ' (' + esc(S.me.settings.knxError) + ')' : '')) + '</small></div>' +
      (!k.gw ? '<span class="pill pill-neutral"><i class="led led-off"></i>Nicht eingerichtet</span>' : r ? '<span class="pill pill-err"><i class="led led-err"></i>Keine Antwort</span>' : ok ? '<span class="pill pill-ok"><i class="led"></i>Verbunden</span>' : '<span class="pill pill-warn"><i class="led led-warn"></i>Wartet</span>') + '</div>' +
      '<div class="grid-2" style="margin-top:6px"><div class="field"><label class="label" for="kgw">Gateway</label><input class="input" id="kgw" value="' + esc(k.gw || '') + '" inputmode="decimal" placeholder="192.168.1.40" autocapitalize="off" spellcheck="false"></div>' +
      '<div class="field"><label class="label" for="kport">Port</label><input class="input" id="kport" value="' + esc(k.port || '3671') + '" inputmode="numeric"></div></div>' +
      '<div class="field" style="margin-top:14px"><span class="label" id="kmode-l">Modus</span>' + seg('Modus', mode, [['tunnel', 'Tunnel'], ['route', 'Routing'], ['knxd', 'knxd']], 'knxmode') + '</div>' +
      '<p class="hint" style="margin-top:10px">Räume, Geräte und Gruppenadressen pflegst du unter <a class="link" href="#/knx">KNX einrichten</a>.</p>' +
      '<p class="form-error" id="knx-msg" role="status" hidden></p>' +
      '<div class="card-foot"><button class="btn btn-secondary" type="button" data-s="knx-test">' + svg('refresh') + 'Verbindung testen</button><button class="btn btn-primary" type="submit">Speichern</button></div></form></section>';
  }
  const knxBody = () => ({ gw: $('#kgw').value.trim(), port: +$('#kport').value || 3671, mode: knxMode || (S.me.knx && S.me.knx.mode) || 'tunnel' });
  async function knxTest(btn) {
    btn.disabled = true; const m = $('#knx-msg'); m.hidden = false; m.style.color = 'var(--text-2)'; m.textContent = 'Teste Verbindung …';
    try { const r = await api('POST', '/api/admin/knxtest', knxBody()); m.style.color = r.ok ? 'var(--ok-text)' : 'var(--err-text)'; m.textContent = r.message; }
    catch (e) { m.style.color = 'var(--err-text)'; m.textContent = e.message; }
    btn.disabled = false;
  }
  async function saveKnx() {
    try { const r = await api('PUT', '/api/admin/config', { knx: knxBody() }); if (r.errors && r.errors.length) return setErr('knx-msg', r.errors.join(' · ')); knxMode = null; toast('KNX-Verbindung gespeichert.'); await refreshMe(); }
    catch (e) { setErr('knx-msg', e.message); }
  }

  /* ---------------------------------------------------------------- Admin: Proxmox (Neustart gestörter Maschinen) */
  let PX = null;
  function loadPx() { api('GET', '/api/admin/proxmox').then(p => { PX = p; const el = $('#proxmox'); if (el) el.outerHTML = pxHtml(); paintTiles(); }).catch(e => { PX = { error: e.message }; paintTiles(); }); }
  const gb = b => b >= 1e12 ? (b / 1e12).toLocaleString('de-DE', { maximumFractionDigits: 1 }) + ' TB' : Math.round(b / 1e9) + ' GB';
  function hostHtml(h) {
    if (!h) return '';
    const c = (S.me.settings && S.me.settings.statuslight) || {}, w = c.storageWarnPct || 85, e = c.storageErrPct || 95;
    const ago = t => { const x = (Date.now() - t) / 3600000; return x < 48 ? 'vor ' + Math.max(0, Math.round(x)) + ' h' : 'vor ' + Math.floor(x / 24) + ' Tagen'; };
    const bars = (h.storages || []).map(s => '<div class="bar-row' + (s.active ? '' : ' is-off') + '"><span>' + esc(s.id) + '</span><span class="bar"><i style="width:' + (s.active ? Math.min(100, s.usedPct) : 0) + '%;background:var(--' + (s.usedPct >= e ? 'err' : s.usedPct >= w ? 'warn' : 'ok') + ')"></i></span><small>' +
      (s.active ? Math.round(s.usedPct) + ' %' + (s.total ? ' · ' + gb(s.used) + ' von ' + gb(s.total) : '') : 'nicht erreichbar') + '</small></div>').join('');
    const bk = (h.backups || []).slice().sort((a, b) => a.last - b.last);
    const gbars = (h.guests || []).slice(0, 5).map(g => '<div class="bar-row"><span>' + esc(g.label) + '</span><span class="bar"><i style="width:' + Math.min(100, g.usedPct) + '%;background:var(--' + (g.usedPct >= e ? 'err' : g.usedPct >= w ? 'warn' : 'ok') + ')"></i></span><small>' +
      Math.round(g.usedPct) + ' % · ' + gb(g.used) + ' von ' + gb(g.total) + '</small></div>').join('');
    return '<div class="setting-row"><div class="grow"><b>Speicher</b>' + (bars || '<small>keine sichtbar</small>') + '</div></div>' +
      (gbars ? '<div class="setting-row"><div class="grow"><b>Container-Platten</b><small>die fünf vollsten</small>' + gbars + '</div></div>' : '') +
      '<div class="setting-row"><div class="grow"><b>Sicherungen</b>' + (bk.length ? bk.map(b => '<small>' + esc(b.label + ' · ' + ago(b.last) + ' · ' + b.planText + ' · ' + b.count + (b.count === 1 ? ' Stand' : ' Stände') + (b.verify === 'ok' ? ' · verifiziert' : b.verify === 'failed' ? ' · Prüfung fehlgeschlagen' : '')) + '</small>').join('') : '<small>keine sichtbar</small>') +
      '<small class="subtle">' + (h.ok ? 'geprüft ' + esc(H.when(h.checked)) + ' · alle 15 min' : 'Fehler: ' + esc(h.err || '')) + '</small></div></div>';
  }
  function pxHtml() {
    const p = PX, assigned = H.apps().filter(a => a.vm);
    const pill = !p ? '<span class="pill pill-neutral"><i class="led led-off"></i>prüfe …</span>' : !p.configured ? '<span class="pill pill-neutral"><i class="led led-off"></i>nicht eingerichtet</span>'
      : p.ok ? '<span class="pill pill-ok"><i class="led"></i>verbunden</span>' : '<span class="pill pill-err"><i class="led led-err"></i>Fehler</span>';
    const log = (p && p.log) || [];
    const RES = { ok: 'läuft wieder', stuck: 'hing', 'svc-down': 'Dienst antwortet nicht', failed: 'fehlgeschlagen' };
    return '<section class="card anchor" id="proxmox" aria-labelledby="px-t"><div class="card-title-row"><span class="icon-box">' + ico('monitor', 'ico') + '</span>' +
      '<div class="grow"><h4 id="px-t">Proxmox</h4><p>Neustart, Sicherungen, Speicher</p></div>' + pill + '</div>' +
      (p && p.configured ? '<div class="setting-row" style="padding-top:0"><div class="grow"><b>Host</b><small><code>' + esc(p.url) + '</code> · Zertifikat gegen die Proxmox-CA geprüft</small></div></div>' +
        '<div class="setting-row"><div class="grow"><b>Token</b><small><code>' + esc(p.tokenId) + '</code> · Neustart nur freigegebener Maschinen (' + (p.machines || []).filter(m => m.power !== false).length + '), sonst nur lesen · ' + (p.machines || []).length + ' sichtbar' +
        (p.protected && p.protected.length ? ' · geschützt: ' + esc(p.protected.join(', ')) : '') + '</small>' + (p.error ? '<small style="color:var(--err-text)">' + esc(p.error) + '</small>' : '') + '</div></div>' +
        '<div class="setting-row"><div class="grow"><b>Backup-Server</b><small>' + (p.pbs && p.pbs.configured ? '<code>' + esc(p.pbs.url) + '</code> · Datastore ' + esc(p.pbs.datastore) + ' · <code>' + esc(p.pbs.tokenId) + '</code> · nur lesen' +
          (p.host && p.host.pbs && !p.host.pbs.ok ? '</small><small style="color:var(--err-text)">' + esc(p.host.pbs.err) : '')
          : 'nicht angebunden – Sicherungen sind ohne Backup-Server-Token nicht sichtbar. Einrichten: <code>homehub-admin set-pbs</code> (siehe mockup/konzept-hoststatus.md)') + '</small></div></div>' +
        hostHtml(p.host) +
        '<div class="setting-row"><div class="grow"><b>Zugeordnet</b><small>' + (assigned.length ? esc(assigned.map(a => a.name + ' → ' + a.vm.replace('qemu:', 'VM ').replace('lxc:', 'CT ')).join(' · ')) : 'Noch keine App – unter „Anwendungen verwalten“ zuordnen.') + '</small></div></div>' +
        '<div class="setting-row"><div class="grow"><b>Letzte Neustarts</b>' + (log.length ? log.slice(0, 5).map(l => '<small>' + esc(H.when(l.at) + ' · ' + l.vm.replace('qemu:', 'VM ').replace('lxc:', 'CT ') + ' ' + l.name + ' · ' + l.mode + ' · ' + l.by + ' · ' + (RES[l.result] || l.result)) + '</small>').join('') : '<small>Noch keine.</small>') + '</div></div>'
        : '<p class="card-sub">Einrichten auf dem Proxmox-Host: eigener Benutzer mit Token, der nur die zugeordneten Maschinen neu starten darf. Dann im Portal-Container:</p><div class="code-line"><code>homehub-admin set-proxmox https://&lt;proxmox&gt;:8006 homehub@pve!portal 120,121 &lt; geheimnis-und-ca</code></div>' +
          '<p class="hint" style="margin-top:8px">Details: mockup/konzept-neustart.md</p>') + '</section>';
  }


  /* ---------------------------------------------------------------- Admin: Aktualisierung (Mockup aktualisierung.html, freigegeben 24.12.2026)
     Paket hochladen → Prüfliste → „Jetzt aktualisieren“ → Schritte (status.json von root) → Seite lädt nach dem Neustart neu. */
  let UP = null, upTimer = null, upBusy = false;
  const RESULT = { ok: 'Erfolgreich', rolledback: 'Fehlgeschlagen, zurückgekehrt', error: 'Abgebrochen' };
  const running = u => !!u && (u.requested || (u.status && u.status.state === 'run' && Date.now() - u.status.ts < 5 * 60000));
  function loadUpd() {
    api('GET', '/api/admin/update').then(u => { UP = u; paintUpd(); }).catch(e => { UP = { error: e.message }; paintUpd(); });
  }
  function paintUpd() {
    const el = $('#aktualisierung'); if (el) el.outerHTML = updHtml();
    paintTiles(); clearTimeout(upTimer);
    if (running(UP) && $('#aktualisierung')) upTimer = setTimeout(loadUpd, 2000);
  }
  const fmtSize = n => n >= 1048576 ? (n / 1048576).toLocaleString('de-DE', { maximumFractionDigits: 1 }) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';
  const chkHtml = c => '<div class="chk' + (c.ok ? '' : ' bad') + '"><span class="sl-ico">' + svg(c.ok ? 'check' : 'x') + '</span><div><b>' + esc(c.title) + '</b>' + (c.sub ? '<small>' + esc(c.sub) + '</small>' : '') + '</div></div>';
  const dur = s => { const t = Math.max(0, Math.round(((s.t1 || Date.now()) - s.t0) / 1000)); return t >= 60 ? Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0') : t + ' s'; };
  function stepsHtml(st) {
    return '<div class="steps-live">' + (st.steps || []).map(x => '<div class="sl-step ' + (x.state === 'done' ? 'is-done' : x.state === 'bad' ? 'is-bad' : '') + '"><span class="sl-ico">' +
      (x.state === 'run' ? '<span class="spinner" aria-hidden="true"></span>' : svg(x.state === 'bad' ? 'x' : 'check')) + '</span><div><b>' + esc(x.title) + '</b>' + (x.sub ? '<br><small>' + esc(x.sub) + '</small>' : '') + '</div><small>' + dur(x) + '</small></div>').join('') +
      (st.state === 'run' ? '<div class="sl-step is-todo"><span class="sl-ico">' + svg('orb') + '</span><div><b>Fertig – die Seite lädt danach neu</b></div><small></small></div>' : '') + '</div>';
  }
  function updLeft(u) {
    const head = (icon, title, sub, extra) => '<div class="card-title-row"><span class="icon-box"' + (extra || '') + '>' + ico(icon, 'ico') + '</span><div class="grow"><h4 id="up-t">' + esc(title) + '</h4><p>' + sub + '</p></div></div>';
    if (!u.configured) return '<section class="card" aria-labelledby="up-t">' + head('cloud', 'Neue Version einspielen', 'Noch nicht eingerichtet') +
      '<p class="card-sub">In diesem Container fehlt die Einrichtung für Aktualisierungen aus der Oberfläche (Schlüssel und Dienst). Einmal auf dem Proxmox-Host ausführen:</p>' +
      '<div class="code-line"><code>bash homehub-install.sh --update &lt;CT-Nummer&gt;</code></div></section>';
    const st = u.status;
    if (running(u)) return '<section class="card" aria-labelledby="up-t" aria-live="polite">' + head('refresh', st && st.state === 'run' ? (st.action === 'rollback' ? 'Rückkehr zu ' + (st.to || 'der Vorversion') + ' läuft' : 'Aktualisierung auf ' + (st.to || '…') + ' läuft') : 'Auftrag übergeben',
      st && st.state === 'run' ? 'Gestartet ' + esc(H.hm(st.started)) + (st.by ? ' von ' + esc(st.by) : '') : 'Warte auf den Systemdienst …') + (st && st.state === 'run' ? stepsHtml(st) : '<div style="text-align:center;padding:20px"><span class="spinner" aria-label="Lädt"></span></div>') +
      '<div class="info-note">' + svg('info') + '<span>Das Portal ist gleich etwa 10 Sekunden nicht erreichbar. Die Seite lädt danach von selbst neu.</span></div></section>';
    /* Ergebnis der letzten Aktualisierung (bis 30 min danach) */
    const recent = st && st.state !== 'run' && Date.now() - st.ts < 30 * 60000;
    const res = recent ? '<div class="banner ' + (st.state === 'ok' ? 'banner-ok' : 'banner-warn') + '" style="box-shadow:none;margin-bottom:14px"><span class="banner-icon">' + ico(st.state === 'ok' ? 'check' : 'warn', 'ico-s') + '</span><div class="banner-text"><b>' +
      esc(st.state === 'ok' ? (st.action === 'rollback' ? 'Zurück auf ' + st.to : 'Aktualisiert auf ' + st.to) : st.state === 'rolledback' ? 'Neue Version startete nicht – zurück auf ' + st.from : 'Aktualisierung abgebrochen') + '</b><div class="banner-sub">' + esc(st.message || '') + '</div></div></div>' : '';
    const p = u.pending;
    const pick = '<input type="file" id="up-file" accept=".hhpkg" hidden>';
    if (!p) return '<section class="card" aria-labelledby="up-t">' + head('cloud', 'Neue Version einspielen', 'Paket <code>homehub-&lt;version&gt;.hhpkg</code> vom PC (<code>npm run build:package</code>)') + res +
      '<div class="up-drop" id="up-drop">' + svg('cloud') + '<b>Paket hierher ziehen</b><span class="hint">oder</span><button class="btn btn-secondary" type="button" data-s="up-pick"' + (upBusy ? ' disabled' : '') + '>' + (upBusy ? 'Wird geprüft …' : 'Paket auswählen') + '</button>' + pick + '</div>' +
      (u.lastCheck ? '<div class="kicker" style="margin-top:16px">Prüfung von ' + esc(u.lastCheck.name) + ' – nicht eingespielt</div><div>' + u.lastCheck.checks.map(chkHtml).join('') + '</div>' : '') + '</section>';
    return '<section class="card" aria-labelledby="up-t">' + head('cloud', 'Neue Version einspielen', 'Paket geprüft') + res +
      '<div class="up-file"><span class="icon-box">' + ico('doc') + '</span><div class="grow"><b>' + esc(p.name) + '</b><small>' + fmtSize(p.size) + (p.manifest && p.manifest.created ? ' · gebaut ' + esc(H.when(Date.parse(p.manifest.created))) : '') + '</small></div>' +
      '<button class="btn btn-ghost btn-sm" type="button" data-s="up-drop-pkg">Verwerfen</button></div>' +
      '<div class="kicker" style="margin-top:16px">Prüfung</div><div>' + p.checks.map(chkHtml).join('') + '</div>' +
      (p.manifest.changes.length ? '<div class="kicker" style="margin-top:16px">Änderungen in ' + esc(p.manifest.version) + '</div><ul class="notes">' + p.manifest.changes.map(c => '<li>' + esc(c) + '</li>').join('') + '</ul>' : '') +
      '<div class="info-note">' + svg('info') + '<span>Das Portal ist etwa 10 Sekunden nicht erreichbar, KNX verbindet sich danach neu. Startet die neue Version nicht, kehrt HomeHub selbst zu ' + esc(u.version) + ' zurück. Die Daten bleiben erhalten.</span></div>' +
      '<div class="card-foot"><button class="btn btn-primary" type="button" data-s="up-apply">' + svg('refresh') + 'Jetzt auf ' + esc(p.manifest.version) + ' aktualisieren</button></div></section>';
  }
  function updHtml() {
    const u = UP;
    if (!u) return '<section class="section anchor" id="aktualisierung"><div class="card"><div style="text-align:center;padding:20px"><span class="spinner" aria-label="Lädt"></span></div></div></section>';
    if (u.error) return '<section class="section anchor" id="aktualisierung"><div class="card"><h4>Aktualisierung</h4><p class="card-sub">' + esc(u.error) + '</p></div></section>';
    const RES_TXT = h => h.result === 'ok' ? (h.action === 'rollback' ? 'Zurück auf ' + h.to : h.to + ' eingespielt') : h.result === 'rolledback' ? h.to + ' fehlgeschlagen, zurück auf ' + h.from : 'Abgebrochen' + (h.to ? ' (' + h.to + ')' : '');
    return '<section class="section anchor" id="aktualisierung" aria-labelledby="akt-t"><div class="section-head"><h3 class="section-title" id="akt-t">Aktualisierung</h3><span class="rule"></span></div>' +
      '<div class="up-grid">' + updLeft(u) + '<div class="stack">' +
      '<section class="card"><div class="card-title-row"><span class="icon-box">' + ico('check', 'ico') + '</span><div class="grow"><h4>Installiert</h4><p>HomeHub' + (u.fingerprint ? ' · Schlüssel ' + esc(u.fingerprint.slice(0, 11)) + '…' : '') + '</p></div></div>' +
      '<div class="up-ver"><b>' + esc(u.version) + '</b><span class="pill pill-ok"><i class="led"></i>läuft</span></div><div class="up-meta">' + (u.since ? 'seit ' + esc(H.when(u.since)) + ' · ' : '') + 'Node.js ' + esc(String(u.node || '').replace(/^v/, '')) + '</div></section>' +
      (u.previous ? '<section class="card"><div class="card-title-row"><span class="icon-box">' + ico('back', 'ico') + '</span><div class="grow"><h4>Vorherige Version</h4><p>' + esc(u.previous.version) + ' · aufbewahrt' + (u.previous.since ? ' seit ' + esc(H.when(u.previous.since)) : '') + '</p></div></div>' +
        '<p class="card-sub">Falls mit der aktuellen Version etwas nicht stimmt: zurück auf den Stand davor. Daten bleiben erhalten.</p>' +
        '<div class="card-foot"><button class="btn btn-danger-soft btn-sm" type="button" data-s="up-rollback"' + (u.configured && !running(u) ? '' : ' disabled') + '>' + svg('back') + 'Zurück zu ' + esc(u.previous.version) + '</button></div></section>' : '') +
      '<section class="card"><h4 class="card-title" style="margin-bottom:6px">Verlauf</h4>' + ((u.history || []).length ? '<div class="list list-dense">' + u.history.map(h => '<div class="list-row"><span class="row-main"><span class="row-title">' + esc(RES_TXT(h)) + '</span><span class="row-sub">' + esc(H.when(h.at) + (h.by ? ' · ' + h.by : '')) + '</span></span><i class="' + (h.result === 'ok' ? 'led' : 'led led-warn') + '"></i></div>').join('') + '</div>'
        : '<p class="card-sub">Noch keine Aktualisierung über die Oberfläche.</p>') + '</section>' +
      '</div></div></section>';
  }
  async function uploadPkg(file) {
    if (!file) return;
    if (!/\.hhpkg$/i.test(file.name)) { toast('Bitte eine .hhpkg-Datei wählen.', true); return; }
    upBusy = true; paintUpd();
    try {
      const r = await fetch('/api/admin/update/upload?name=' + encodeURIComponent(file.name), { method: 'POST', credentials: 'same-origin', headers: { 'X-Requested-With': 'HomeHub', 'Content-Type': 'application/octet-stream' }, body: file });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'Fehler ' + r.status);
      UP = j;
    } catch (e) { toast(e.message, true); }
    upBusy = false; paintUpd();
  }
  function applyUpd(action) {
    const u = UP; if (!u) return;
    const to = action === 'rollback' ? u.previous && u.previous.version : u.pending && u.pending.manifest.version;
    if (!confirm(action === 'rollback' ? 'Zurück zu HomeHub ' + to + '? Das Portal ist kurz nicht erreichbar.' : 'HomeHub jetzt auf ' + to + ' aktualisieren? Das Portal ist kurz nicht erreichbar.')) return;
    api('POST', '/api/admin/update/apply', { action }).then(r => { UP = r; paintUpd(); }, e => toast(e.message, true));
  }


  /* ---------------------------------------------------------------- Admin: Zugänge für Dienste (Mockup dienste.html, freigegeben 24.12.2026) */
  /* ---------------------------------------------------------------- Admin: Hinweise zum Haus (seit 2.7.0) */
  let HI = null;
  function loadHints() { api('GET', '/api/admin/hints').then(r => { HI = r; paintHi(); }).catch(e => { HI = { error: e.message }; paintHi(); }); }
  function paintHi() { const el = $('#hinweise'); if (el) el.outerHTML = hiHtml(); paintTiles(); }
  function hiHtml() {
    const head = '<section class="section anchor" id="hinweise" aria-labelledby="hi-t"><div class="section-head"><h3 class="section-title" id="hi-t">Hinweise zum Haus</h3><span class="rule"></span></div>';
    if (!H.hasKnx()) return head + '<div class="card"><p class="card-sub">Erst KNX einrichten.</p></div></section>';
    if (!HI || HI.error) return head + '<div class="card"><p class="card-sub">' + esc(HI && HI.error ? HI.error : 'Lädt …') + '</p></div></section>';
    const c = HI.cfg, rooms = HI.rooms || [];
    const chk = (rule, on) => '<label class="switch"><input type="checkbox" data-hi="' + rule + '"' + (on ? ' checked' : '') + ' aria-label="Regel ein/aus"><span class="switch-track"></span></label>';
    const roomPick = (rule, sel) => '<div class="hi-rooms">' + rooms.map(r => '<label class="check"><input type="checkbox" data-hir="' + rule + '" value="' + esc(r.id) + '"' + (sel.includes(r.id) ? ' checked' : '') + '>' + esc(r.name) + '</label>').join('') + '</div>';
    const num = (id, v, w) => '<input class="input hi-num" id="' + id + '" value="' + esc(String(v)) + '" style="width:' + (w || 70) + 'px" inputmode="numeric">';
    return head + '<div class="card"><div class="card-title-row"><span class="icon-box">' + ico('bulb', 'ico') + '</span><div class="grow"><h4>Regeln</h4><p>Hinweise erscheinen auf der Übersicht und auf Wunsch als Push. Sie schalten nie selbst – Automatik gehört in die Haus-Regeln von Haus-KI.</p></div><span class="tag tag-admin">' + svg('shield') + 'Admin</span></div>' +
      '<div class="hi-rule">' + chk('long', c.long.on) + '<div class="grow"><b>Licht lange an</b><small>länger als ' + num('hi-long-h', String(c.long.hours).replace('.', ',')) + ' Stunden in diesen Räumen:</small>' + roomPick('long', c.long.rooms) + '</div></div>' +
      '<div class="hi-rule">' + chk('day', c.day.on) + '<div class="grow"><b>Außenlicht bei Tageslicht</b>' +
        (HI.lux.length ? '<small>Fühler <select class="select hi-sel" id="hi-day-dev">' + HI.lux.map(d => '<option value="' + esc(d.id) + '"' + (d.id === c.day.dev ? ' selected' : '') + '>' + esc(d.name + ' (' + d.room + ')') + '</option>').join('') + '</select> über ' + num('hi-day-lux', c.day.lux, 90) + ' lx seit ' + num('hi-day-min', c.day.mins) + ' min, Licht an in:</small>' + roomPick('day', c.day.rooms)
          : '<small>Kein Helligkeits-Fühler eingetragen. Unter KNX einrichten ein Gerät „Fühler“ mit Messgröße lx anlegen (DPT 9.004).</small>') + '</div></div>' +
      '<div class="hi-rule">' + chk('night', c.night.on) + '<div class="grow"><b>Nachts noch Lichter an</b><small>ab ' + num('hi-night-t', c.night.time, 80) + ' Uhr mindestens ' + num('hi-night-n', c.night.min) + ' Lichter (gilt bis 6 Uhr)</small></div></div>' +
      '<div class="hi-rule">' + chk('away', c.away.on) + '<div class="grow"><b>Rollläden offen oder Licht an, wenn alle weg sind</b><small>' + (HI.presence ? 'Nutzt die Anwesenheit.' : 'Braucht die Anwesenheit (Einstellungen › Anwesenheit).') + '</small></div></div>' +
      '<div class="card-foot"><span class="hint">Jede Person sieht nur Hinweise zu ihren Räumen. Push stellt jede Person unter Benachrichtigungen ein.</span><button class="btn btn-primary" type="button" data-s="hi-save">Speichern</button></div></div></section>';
  }
  function saveHints() {
    const on = r => !!($('[data-hi="' + r + '"]') || {}).checked, rs = r => $$('[data-hir="' + r + '"]').filter(i => i.checked).map(i => i.value), val = id => ($('#' + id) || {}).value;
    const body = { long: { on: on('long'), rooms: rs('long'), hours: parseFloat(String(val('hi-long-h') || '2').replace(',', '.')) }, night: { on: on('night'), time: String(val('hi-night-t') || '').trim(), min: +val('hi-night-n') }, away: { on: on('away') } };
    if (HI.lux.length) body.day = { on: on('day'), rooms: rs('day'), dev: val('hi-day-dev'), lux: +val('hi-day-lux'), mins: +val('hi-day-min') }; else body.day = { on: on('day'), rooms: HI.cfg.day.rooms };
    api('PUT', '/api/admin/hints', body).then(r => { HI.cfg = r.cfg; paintHi(); toast('Hinweise gespeichert.'); }, e => toast(e.message, true));
  }
  /* ---------------------------------------------------------------- Admin: Anwesenheit über UniFi (seit 2.8.0) */
  let PR = null, prProbe = null;
  function loadPres() { api('GET', '/api/admin/presence').then(r => { PR = r; paintPres(); }).catch(e => { PR = { error: e.message }; paintPres(); }); }
  function paintPres() { const el = $('#anwesenheit'); if (el) el.outerHTML = presHtml(); paintTiles(); }
  function presHtml() {
    const head = '<section class="section anchor" id="anwesenheit" aria-labelledby="pr-t"><div class="section-head"><h3 class="section-title" id="pr-t">Anwesenheit</h3><span class="rule"></span></div>';
    if (!PR || PR.error) return head + '<div class="card"><p class="card-sub">' + esc(PR && PR.error ? PR.error : 'Lädt …') + '</p></div></section>';
    const fp = (prProbe && prProbe.fp) || PR.fp, users = PR.users || [];
    const st = !PR.configured ? '<span class="tag">Nicht eingerichtet</span>' : PR.ok ? '<span class="tag tag-ok">Verbunden · ' + PR.clients.filter(c => c.online).length + ' Geräte im Netz</span>' : '<span class="tag tag-warn">Gestört</span>';
    const row = c => '<div class="pr-dev"><div class="grow"><b>' + esc(c.name || 'Ohne Namen') + '</b><small>' + esc(c.mac) + (c.ip ? ' · ' + esc(c.ip) : '') + (c.type ? ' · ' + esc(c.type) : '') + ' · ' + (c.online ? 'jetzt im Netz' : c.seen ? 'zuletzt ' + esc(H.when(c.seen)) : 'nicht im Netz') + '</small></div>' +
      '<select class="select pr-owner" data-prmac="' + esc(c.mac) + '" aria-label="Gerät gehört zu"><option value="">— niemand —</option>' + users.map(u => '<option value="' + esc(u.id) + '"' + (c.owner === u.id ? ' selected' : '') + '>' + esc(u.name) + '</option>').join('') + '</select></div>';
    return head + '<div class="grid-2" style="align-items:start"><div class="card"><div class="card-title-row"><span class="icon-box">' + ico('users', 'ico') + '</span><div class="grow"><h4>UniFi-Konsole</h4><p>Wer zu Hause ist, aus den WLAN-Geräten – nur lesen, nur im Heimnetz</p></div>' + st + '</div>' +
      '<div class="stack"><div class="field"><label class="label" for="pr-url">Adresse</label><input class="input" id="pr-url" value="' + esc(PR.url || 'https://192.168.1.1') + '" spellcheck="false"></div>' +
      '<div><button class="btn btn-secondary" type="button" data-s="pr-probe">' + svg('shield') + 'Verbindung prüfen</button></div>' +
      (fp ? '<p class="hint">Fingerabdruck des Zertifikats: <code style="overflow-wrap:anywhere">' + esc(fp) + '</code>' + (prProbe && PR.fp && prProbe.fp !== PR.fp ? ' <b style="color:var(--warn-text)">– anders als gespeichert!</b>' : '') + '</p>' : '') +
      '<div class="field"><label class="label" for="pr-key">API-Schlüssel' + (PR.hasKey ? ' <span class="opt">· gespeichert, leer lassen zum Behalten</span>' : '') + '</label><input class="input" id="pr-key" type="password" autocomplete="off" spellcheck="false" placeholder="' + (PR.hasKey ? '••••••••' : 'aus UniFi Network › Einstellungen › Control Plane › Integrationen') + '"></div>' +
      '<div class="field"><label class="label" for="pr-away">„Weg“ nach</label><span class="unit-input"><input class="input" id="pr-away" value="' + esc(String(PR.awayMin || 15)) + '" style="width:70px" inputmode="numeric"> Minuten ohne WLAN-Kontakt</span></div>' +
      (PR.err ? '<p class="form-error" role="alert">' + esc(PR.err) + '</p>' : '') + '</div>' +
      '<div class="card-foot">' + (PR.configured ? '<button class="btn btn-danger-soft" type="button" data-s="pr-remove">Entfernen</button><span class="grow"></span>' : '') + '<button class="btn btn-primary" type="button" data-s="pr-save">Speichern</button></div></div>' +
      '<div class="card"><div class="card-title-row"><span class="icon-box">' + ico('user', 'ico') + '</span><div class="grow"><h4>Geräte je Person</h4><p>Handy (oder Uhr) jeder Person zuordnen. Fremde Geräte bleiben bei „niemand“.</p></div></div>' +
      (PR.clients.length ? '<div class="pr-devs">' + PR.clients.map(row).join('') + '</div>' : '<p class="card-sub">' + (PR.configured ? 'Keine Geräte gemeldet.' : 'Erst die UniFi-Konsole verbinden.') + '</p>') +
      '<div class="info-note">' + svg('info') + '<span>HomeHub schlägt bei „Alle sind weg“ nur die Szene „Abwesend“ vor (Hinweise). Automatisch schalten lässt sich das über die Haus-Regeln in Haus-KI. Wer zu Hause ist, sehen alle Haushaltsmitglieder; Geräte und Adressen nur Admins.</span></div></div></div></section>';
  }
  function presOwners() { const people = {}; $$('[data-prmac]').forEach(s => { if (s.value) (people[s.value] = people[s.value] || []).push(s.dataset.prmac); }); return people; }
  function savePres() {
    const body = { url: $('#pr-url').value.trim(), awayMin: +$('#pr-away').value, people: presOwners() };
    if (prProbe && prProbe.url === body.url) body.fp = prProbe.fp;
    const k = $('#pr-key').value.trim(); if (k) body.key = k;
    api('PUT', '/api/admin/presence', body).then(r => { prProbe = null; if (r.ok === false) toast(r.error, true); else toast('Anwesenheit gespeichert.'); loadPres(); }, e => toast(e.message, true));
  }
  /* ---------------------------------------------------------------- Admin: Sprechen am Tablet (seit 2.9.0) */
  let VO = null;
  function loadVoice() { api('GET', '/api/admin/voice').then(r => { VO = r; paintVoice(); }).catch(e => { VO = { error: e.message }; paintVoice(); }); }
  function paintVoice() { const el = $('#sprache'); if (el) el.outerHTML = voiceHtml(); paintTiles(); }
  function voiceHtml() {
    const head = '<section class="section anchor" id="sprache" aria-labelledby="vo-t"><div class="section-head"><h3 class="section-title" id="vo-t">Sprechen am Tablet</h3><span class="rule"></span></div>';
    if (!VO || VO.error) return head + '<div class="card"><p class="card-sub">' + esc(VO && VO.error ? VO.error : 'Lädt …') + '</p></div></section>';
    const tabs = VO.tablets || [];
    return head + '<div class="card"><div class="card-title-row"><span class="icon-box">' + ico('mic', 'ico') + '</span><div class="grow"><h4>Haus-KI als Sprachsteuerung</h4><p>Mikrofon-Knopf auf dem Wand-Tablet: gedrückt halten, sprechen, loslassen</p></div>' +
      (VO.configured ? '<span class="tag tag-ok">Eingerichtet</span>' : '<span class="tag">Nicht eingerichtet</span>') + '</div>' +
      '<div class="grid-2"><div class="field"><label class="label" for="vo-url">Haus-KI-Endpunkt</label><input class="input" id="vo-url" value="' + esc(VO.url || '') + '" placeholder="https://ki.example.org/api/tablet/voice" spellcheck="false"></div>' +
      '<div class="field"><label class="label" for="vo-key">Schlüssel aus Haus-KI' + (VO.hasKey ? ' <span class="opt">· gespeichert, leer lassen zum Behalten</span>' : '') + '</label><input class="input" id="vo-key" type="password" autocomplete="off" spellcheck="false"></div></div>' +
      '<div class="info-note">' + svg('info') + '<span>Haus-KI schaltet mit den Rechten des Tablet-Kontos und nutzt dafür nur die Haus-Werkzeuge – keine Dokumente, Mails oder Kalender. Tablet-Konten: ' +
        (tabs.length ? tabs.map(t => esc(t.name) + (t.control ? '' : ' (ohne Schaltrecht)')).join(', ') : 'keine angelegt') + '.</span></div>' +
      '<div class="form-sub">Am Tablet (ab Haus-KI 1.20.1)</div>' +
      vflag('alerts', VO.alerts !== false, 'Meldungen von Haus-KI anzeigen', 'Abgelaufene Timer, Erinnerungen und Nachrichten („Sag am Tablet …“) erscheinen groß mit Ton. Laufende Timer stehen als Countdown in der Kopfleiste.') +
      vflag('today', VO.today !== false, 'Knopf „Heute“ in der Kopfzeile', 'Familien-Überblick aus Haus-KI: Wetter, Müll, Geburtstage, Schule, Essen, Einkaufsliste. Keine Termine, Fristen oder Dokumente.') +
      '<div class="card-foot">' + (VO.configured ? '<button class="btn btn-danger-soft" type="button" data-s="vo-remove">Entfernen</button><span class="grow"></span>' : '') + '<button class="btn btn-primary" type="button" data-s="vo-save">Speichern</button></div></div></section>';
  }
  const vflag = (k, on, title, sub) => '<div class="setting-row"><div class="grow"><b>' + title + '</b><small>' + sub + '</small></div>' +
    '<label class="switch"><input type="checkbox" data-s="vo-flag" data-v="' + k + '"' + (on ? ' checked' : '') + (VO.configured ? '' : ' disabled') + '><span class="switch-track"></span><span class="sr-only">' + title + '</span></label></div>';
  let SV = null, svNew = null;
  function loadSvc() { api('GET', '/api/admin/services').then(r => { SV = r.services; paintSvc(); }).catch(e => { SV = { error: e.message }; paintSvc(); }); }
  function paintSvc() { const el = $('#dienste'); if (el) el.outerHTML = svcHtml(); paintTiles(); }
  function svcHtml() {
    const list = Array.isArray(SV) ? SV : [];
    const row = x => '<div class="svc"><span class="icon-box">' + ico('key') + '</span><div><b>' + esc(x.name) + '</b><small>' + (x.ip ? 'nur von ' + esc(x.ip) : 'von jeder Adresse') + ' · angelegt ' + esc(H.when(x.created)) + (x.by ? ' von ' + esc(x.by) : '') + '</small>' +
      '<small>' + (x.lastUsed ? 'zuletzt benutzt ' + esc(H.when(x.lastUsed)) + (x.lastUser ? ' · im Namen von ' + esc(x.lastUser) : '') : 'noch nie benutzt') + '</small></div>' +
      '<button class="btn btn-danger-soft btn-sm" type="button" data-s="svc-del" data-v="' + esc(x.id) + '">Widerrufen</button></div>';
    return '<section class="section anchor" id="dienste" aria-labelledby="dz-t"><div class="section-head"><h3 class="section-title" id="dz-t">Dienste</h3><span class="rule"></span></div><div class="up-grid">' +
      '<section class="card"><div class="card-title-row"><span class="icon-box">' + ico('key', 'ico') + '</span><div class="grow"><h4>Zugänge für Dienste</h4><p>Andere Programme im Heimnetz, die HomeHub fragen dürfen (z. B. Haus-KI)</p></div></div>' +
      (SV && SV.error ? '<p class="card-sub">' + esc(SV.error) + '</p>' : list.length ? list.map(row).join('') : '<p class="card-sub">Noch kein Zugang.</p>') +
      '<form id="svc-form" class="stack" style="margin-top:14px"><div class="grid-2"><div class="field"><label class="label" for="svc-name">Name</label><input class="input" id="svc-name" maxlength="40" placeholder="Haus-KI"></div>' +
      '<div class="field"><label class="label" for="svc-ip">Nur von Adresse (empfohlen)</label><input class="input" id="svc-ip" maxlength="45" placeholder="192.168.1.210"></div></div>' +
      '<div><button class="btn btn-primary" type="submit">' + svg('plus') + 'Zugang anlegen</button></div></form>' +
      '<div class="info-note">' + svg('info') + '<span>Ein Dienst fragt immer im Namen eines Portal-Benutzers und hat dann genau dessen Rechte für das Haus (Räume, ansehen oder schalten). Benutzer, Einstellungen, Apps und Aktualisierung sind für Dienste gesperrt. Schaltungen stehen im Protokoll als „Dienst · Benutzer“.</span></div></section>' +
      (svNew ? '<section class="card"><div class="card-title-row"><span class="icon-box" style="color:var(--ok-text)">' + ico('check', 'ico') + '</span><div class="grow"><h4>Zugang „' + esc(svNew.name) + '“ angelegt</h4><p>Der Schlüssel wird nur jetzt angezeigt</p></div></div>' +
        '<div class="token"><code>' + esc(svNew.token) + '</code><button class="icon-btn" type="button" data-act="copy" data-text="' + esc(svNew.token) + '" aria-label="Schlüssel kopieren">' + ico('copy') + '</button></div>' +
        '<p class="card-sub" style="margin-top:10px">In Haus-KI unter <b>Administration › Quellen › Haus › Über HomeHub</b> einfügen, zusammen mit der Adresse dieses Portals.</p>' +
        '<div class="card-foot"><button class="btn btn-primary" type="button" data-s="svc-done">Ich habe ihn eingetragen</button></div></section>' : '') + '</div></section>';
  }

  /* ---------------------------------------------------------------- Admin: Sicherheit */
  /* PIN für das Wand-Tablet (seit 2.19.0): „Beenden“ und optional die Diashow-Einstellungen */
  /* Fotos fürs Tablet (seit 2.20.0): werden hier auf 1920 px verkleinert und als JPEG hochgeladen */
  let PH = null;
  let phBusy = false;
  const phLoad = () => { if (!phBusy) { phBusy = true; loadPh(); } };
  function loadPh() { api('GET', '/api/photos').then(r => { PH = r; phBusy = false; paintPh(); }).catch(e => { PH = { error: e.message, list: [] }; phBusy = false; paintPh(); }); }
  function paintPh() { const el = $('#fotos'); if (el) el.outerHTML = photoHtml(); paintTiles(); }
  function photoHtml() {
    if (!PH) phLoad();
    const p = PH || { list: [] }, mb = Math.round((p.bytes || 0) / 1048576);
    return '<section class="section anchor" id="fotos" aria-labelledby="ph-t"><div class="section-head"><h3 class="section-title" id="ph-t">Fotos fürs Tablet</h3><span class="rule"></span></div><div class="card">' +
      '<div class="card-title-row"><span class="icon-box">' + ico('star', 'ico') + '</span><div class="grow"><h4>Fotos</h4><p>Diashow-Seite „Fotos“ und nachts statt dunklem Bildschirm</p></div></div>' +
      '<div class="ph-grid">' + p.list.map(x => '<div class="ph-item"><img src="/api/photos/' + esc(x.id) + '" alt="" loading="lazy"><button class="icon-btn" type="button" data-s="ph-del" data-v="' + esc(x.id) + '" aria-label="Foto löschen">' + ico('trash') + '</button></div>').join('') +
      '<label class="ph-add">' + ico('plus', 'ico') + '<span>Hochladen</span><input type="file" accept="image/*" multiple data-s="ph-up" hidden></label></div>' +
      '<p class="hint" id="ph-info">' + p.list.length + ' Fotos · ' + mb + ' MB von 400 MB · werden beim Hochladen auf 1920 px verkleinert und im Datenordner gespeichert (in der Sicherung des Containers enthalten).</p>' +
      '<div class="setting-row"><div class="grow"><b>Nachts statt dunklem Bildschirm</b><small>Foto mit Uhr, stark gedimmt, wechselt alle 5 min</small></div><label class="switch"><input type="checkbox" data-s="ph-night"' + (p.night ? ' checked' : '') + (p.list.length ? '' : ' disabled') + '><span class="switch-track"></span><span class="sr-only">Nachts Fotos</span></label></div>' +
      '<p class="hint">Für die Diashow am Tablet das Zahnrad „Diashow“ öffnen und die Seite „Fotos“ hinzufügen.</p></div></section>';
  }
  async function shrink(file) {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const k = Math.min(1, 1920 / Math.max(bmp.width, bmp.height)), w = Math.round(bmp.width * k), h = Math.round(bmp.height * k);
    const c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d').drawImage(bmp, 0, 0, w, h); bmp.close && bmp.close();
    return { blob: await new Promise(r => c.toBlob(r, 'image/jpeg', 0.85)), w, h };
  }
  async function uploadPh(files) {
    let ok = 0, err = '';
    for (const [i, f] of [...files].entries()) {
      const info = $('#ph-info'); if (info) info.textContent = 'Lade ' + (i + 1) + ' von ' + files.length + ' hoch …';
      try {
        const x = await shrink(f);
        const r = await fetch('/api/admin/photos', { method: 'POST', headers: { 'Content-Type': 'image/jpeg', 'X-Requested-With': 'HomeHub', 'X-Photo-Size': x.w + 'x' + x.h }, body: x.blob, credentials: 'same-origin' });
        if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(j.error || 'HTTP ' + r.status); }
        ok++;
      } catch (e) { err = f.name + ': ' + e.message; }
    }
    toast(ok + (ok === 1 ? ' Foto' : ' Fotos') + ' hochgeladen.' + (err ? ' Fehler bei ' + err : ''), !!err);
    PH = null; loadPh();
  }
  function pinRowHtml() {
    const tp = (S.me.settings || {}).tabletPin;
    return '<div class="setting-row"><div class="grow"><b>' + ico('lock') + ' PIN für das Wand-Tablet</b><small>„Beenden“ am Tablet fragt sie ab · 4–8 Ziffern · nach 5 Fehlversuchen 5 min gesperrt</small></div>' + (tp ? '<span class="tag tag-ok">Gesetzt</span>' : '<span class="tag">Keine</span>') + '</div>' +
      '<div class="setting-row" style="border-top:0;padding-top:0;flex-wrap:wrap;gap:10px;align-items:flex-end"><div class="field" style="width:150px"><label class="label" for="tp-pin">Neue PIN</label><input class="input" id="tp-pin" type="password" inputmode="numeric" autocomplete="new-password" maxlength="8"></div>' +
      '<div class="field" style="width:150px"><label class="label" for="tp-pin2">PIN wiederholen</label><input class="input" id="tp-pin2" type="password" inputmode="numeric" autocomplete="new-password" maxlength="8"></div>' +
      '<button class="btn btn-secondary" type="button" data-s="tp-save">' + svg('lock') + 'PIN speichern</button>' + (tp ? '<button class="btn btn-ghost" type="button" data-s="tp-del">Entfernen</button>' : '') + '</div>' +
      (tp ? '<div class="setting-row" style="border-top:0;padding-top:0"><div class="grow"><b>Auch für die Diashow-Einstellungen</b><small>Aus: jeder darf am Tablet umstellen (Entscheidung vom 26.12.)</small></div>' +
        '<label class="switch"><input type="checkbox" data-s="tp-slides"' + (tp.slides ? ' checked' : '') + '><span class="switch-track"></span><span class="sr-only">PIN auch für die Diashow</span></label></div>' : '');
  }
  async function pinSave(body, msg) {
    try { await api('PUT', '/api/admin/tablet-pin', body); const me = await api('GET', '/api/me'); S.me = me; const el = $('#sicherheit'); if (el) el.outerHTML = secHtml(); paintTiles(); toast(msg); }
    catch (e) { toast(e.message, true); }
  }
  function secHtml() {
    const st = S.me.settings || {}, direct = st.directUrl || '';
    return '<section class="card anchor" id="sicherheit" aria-labelledby="sich-t"><div class="card-title-row"><span class="icon-box">' + ico('shield', 'ico') + '</span>' +
      '<div class="grow"><h4 id="sich-t">Sicherheit</h4><p>Notfallzugang und Sicherung</p></div><span class="tag tag-admin">' + svg('shield') + 'Admin</span></div>' +
      '<div class="setting-row" style="padding-top:0"><div class="grow"><b>Notfallcode</b><small>Wiederherstellungscode für die Anmeldung ohne Passwort · wird nur einmal angezeigt</small></div>' +
      (st.hasEmergency ? '<span class="tag tag-ok">Aktiv</span>' : '<span class="tag">Fehlt</span>') + '</div>' +
      '<div class="setting-row" style="border-top:0;padding-top:0"><button class="btn btn-secondary" type="button" data-s="newcode">' + svg('key') + 'Notfallcode neu erzeugen</button><span class="hint grow">Der alte Code wird sofort ungültig.</span></div>' +
      '<div class="setting-row"><div class="grow"><b>Passwort ohne Anmeldung zurücksetzen</b><small>Konsole des Portal-Containers in Proxmox</small><div class="code-line"><code>homehub-admin reset-password ' + esc(S.me.user.username) + '</code></div></div></div>' +
      pinRowHtml() +
      (direct ? '<div class="setting-row"><div class="grow"><b>Direkter Zugang im Heimnetz</b><small>Falls der Proxy ausfällt</small><div class="code-line"><code>' + esc(direct) + '</code></div></div></div>' : '') +
      '<div class="setting-row"><div class="grow"><b>Sicherung</b><small>Anwendungen, Benutzer, Rechte und KNX-Geräte als JSON. Server-Tokens sind nicht enthalten.</small></div>' +
      '<a class="btn btn-secondary" href="/api/admin/backup" download>' + svg('down') + 'Sicherung herunterladen</a></div></section>';
  }
  function newCode() {
    const d = document.createElement('div'); d.className = 'modal-backdrop'; d.id = 'dlg-code';
    d.innerHTML = '<div class="modal" role="dialog" aria-modal="true" aria-labelledby="code-t"><div class="modal-head"><h3 id="code-t">Notfallcode neu erzeugen?</h3><button class="icon-btn" type="button" data-close aria-label="Schließen">' + ico('x') + '</button></div>' +
      '<div class="modal-body stack" id="code-body"><p>Der bisherige Code wird sofort ungültig. Den neuen Code siehst du nur einmal – drucke ihn aus oder lege ihn in Vaultwarden ab.</p></div>' +
      '<div class="modal-foot" id="code-foot"><button class="btn btn-secondary" type="button" data-close>Abbrechen</button><button class="btn btn-primary" type="button" id="code-go">' + svg('key') + 'Neu erzeugen</button></div></div>';
    d.addEventListener('click', e => { if (e.target.closest('[data-close]')) { d.remove(); refreshMe(); } });
    document.body.appendChild(d);
    $('#code-go').addEventListener('click', async () => {
      try {
        const r = await api('POST', '/api/admin/newcode');
        $('#code-body').innerHTML = '<p>Neuer Notfallcode:</p><div class="cmd"><code style="font-size:18px;letter-spacing:.08em">' + esc(r.code) + '</code><button class="icon-btn" type="button" data-act="copy" data-text="' + esc(r.code) + '" aria-label="Code kopieren">' + ico('copy') + '</button></div><p class="hint">Jetzt sicher ablegen. Er wird nicht noch einmal angezeigt.</p>';
        $('#code-foot').innerHTML = '<button class="btn btn-primary" type="button" data-close>Ich habe ihn abgelegt</button>';
      } catch (e) { toast(e.message, true); }
    });
  }

  /* ---------------------------------------------------------------- Seite (seit 2.10.0: Kachel-Übersicht + Unterseiten,
     Mockup statuslicht/einstellungen-kacheln.html, freigegeben 25.12.2026). #/einstellungen = Übersicht, #/einstellungen/<bereich> = Unterseite. */
  const tag = (t, led, warn) => ({ t, led: led || '', warn: !!warn });
  const loading = () => tag('Lädt …');
  const SECS = [
    { g: 'me', id: 'konto', ico: 'user', title: 'Konto', sub: 'Anzeigename und Passwort', kw: 'name passwort anzeigename profil benutzername', html: () => kontoHtml(),
      st: () => S.me.emergency ? tag('Notfallmodus – neues Passwort setzen', 'led-err', true) : tag(S.me.user.name + ' · Name und Passwort') },
    { g: 'me', id: 'darstellung', ico: 'sun', title: 'Darstellung', sub: 'Farbschema und Statuslicht auf diesem Gerät', kw: 'farbschema hell dunkel theme glow kugel atmet intensität design', html: () => darstHtml(),
      st: () => { const t = root.getAttribute('data-theme'); return tag(t === 'light' ? 'Hell' : t === 'dark' ? 'Dunkel' : 'Automatisch hell/dunkel'); } },
    { g: 'me', id: 'konten', ico: 'link', title: 'Verbundene Konten', sub: 'Persönliche Widgets mit deinem eigenen Konto', kw: 'jellyfin paperless token verbinden widgets weiterschauen dokumente', html: () => kontenHtml(),
      st: () => { const mine = (S.me.conn && S.me.conn[S.me.user.id]) || {}, list = H.apps().filter(a => a.api && (a.api.type === 'jellyfin' || a.api.type === 'paperless')), n = list.filter(a => mine[a.id]).length;
        return !list.length ? tag('Keine Anwendung mit eigenem Konto') : n ? tag(n + ' von ' + list.length + ' verbunden', 'led') : tag('Nicht verbunden'); } },
    { g: 'me', id: 'benachrichtigungen', ico: 'bell', title: 'Benachrichtigungen', sub: 'Push-Nachrichten und angemeldete Geräte', kw: 'push benachrichtigung ruhezeit geräte sitzungen abmelden handy hinweise', html: () => pushHtml(),
      st: () => !P.info ? loading() : P.info.error ? tag(P.info.error, 'led-warn', true) : P.info.subscribed ? tag('Auf diesem Gerät an' + (P.sessions ? ' · ' + P.sessions.sessions.length + ' Geräte angemeldet' : ''), 'led') : tag('Auf diesem Gerät aus' + (P.sessions ? ' · ' + P.sessions.sessions.length + ' Geräte angemeldet' : '')) },
    { g: 'house', id: 'knx', ico: 'chip', title: 'KNX', sub: 'Verbindung zur KNX/IP-Schnittstelle', kw: 'gateway tunnel routing knxd port bus schnittstelle', html: () => knxHtml(),
      st: () => { const k = S.me.knx || {}, r = S.sl && S.sl.reasons.find(x => x.kind === 'knx'), ok = S.sl && S.sl.knx && S.sl.knx.ok, devs = k.devices || [], sens = devs.filter(d => d.type === 'sensor').length;
        return !k.gw ? tag('Nicht eingerichtet') : r ? tag('Gateway antwortet nicht', 'led-err', true) : ok ? tag('Verbunden · ' + (devs.length - sens) + ' Geräte' + (sens ? ', ' + sens + ' Fühler' : ''), 'led') : tag('Verbindung wird aufgebaut …', 'led-warn'); } },
    { g: 'house', id: 'hinweise', ico: 'bulb', title: 'Hinweise', sub: 'Regeln für Hinweise zum Haus', kw: 'licht lange an nachts tageslicht regeln außenlicht abwesend', html: () => hiHtml(),
      st: () => !H.hasKnx() ? tag('Erst KNX einrichten') : !HI ? loading() : HI.error ? tag(HI.error, 'led-warn', true) : (n => n ? tag(n + (n === 1 ? ' Regel aktiv' : ' Regeln aktiv')) : tag('Alle Regeln aus'))(['long', 'day', 'night', 'away'].filter(k => HI.cfg[k] && HI.cfg[k].on).length) },
    { g: 'house', id: 'anwesenheit', ico: 'users', title: 'Anwesenheit', sub: 'Wer zu Hause ist, aus den WLAN-Geräten der UniFi-Konsole', kw: 'unifi udm wlan handy zu hause weg api-schlüssel präsenz', html: () => presHtml(),
      st: () => !PR ? loading() : PR.error ? tag(PR.error, 'led-warn', true) : !PR.configured ? tag('Nicht eingerichtet') : PR.ok ? tag('Verbunden · ' + Object.keys(PR.people || {}).length + ' Personen zugeordnet', 'led') : tag('UniFi nicht erreichbar', 'led-warn', true) },
    { g: 'house', id: 'sprache', ico: 'mic', title: 'Sprechen am Tablet', sub: 'Haus-KI als Sprachsteuerung am Wand-Tablet', kw: 'mikrofon tablet haus-ki sprechen stimme sprache', html: () => voiceHtml(),
      st: () => !VO ? loading() : VO.error ? tag(VO.error, 'led-warn', true) : VO.configured ? tag('Eingerichtet', 'led') : tag('Nicht eingerichtet') },
    { g: 'house', id: 'statuslicht', ico: 'orb', title: 'Statuslicht', sub: 'Wann ein Dienst als gestört gilt, Quittierungen', kw: 'prüfintervall fehlversuche zertifikat speicher quittierung warnung', html: () => slHtml(),
      st: () => { const r = ((S.sl && S.sl.reasons) || []).filter(x => !x.paused); return r.length ? tag(r.length + (r.length === 1 ? ' Störung' : ' Störungen'), 'led-warn') : tag('Alles in Ordnung', 'led'); } },
    { g: 'sys', id: 'proxy', ico: 'cloud', title: 'Proxy & Anmeldung', sub: 'Öffentliche Adresse, Proxy und gemeinsame Anmeldung', kw: 'caddy domain anmeldung https öffentliche adresse proxy-ip reverse', html: () => proxyHtml(),
      st: () => { const st = S.me.settings || {}; return st.publicUrl ? tag(host(st.publicUrl) + (st.authDomain ? ' · Anmeldung für ' + st.authDomain : '')) : tag('Keine öffentliche Adresse'); } },
    { g: 'house', id: 'fotos', ico: 'star', title: 'Fotos fürs Tablet', sub: 'Diashow-Seite und Bild in der Nacht', kw: 'bilder foto bildschirmschoner diashow nacht hochladen', html: () => photoHtml(), admin: true,
      st: () => !PH ? (phLoad(), loading()) : PH.error ? tag(PH.error, 'led-warn', true) : tag(PH.list.length + (PH.list.length === 1 ? ' Foto' : ' Fotos') + (PH.night ? ' · nachts an' : '')) },
    { g: 'sys', id: 'sicherheit', ico: 'shield', title: 'Sicherheit', sub: 'Notfallzugang und Sicherung', kw: 'notfallcode wiederherstellung sicherung backup passwort zurücksetzen', html: () => secHtml(),
      st: () => (S.me.settings || {}).hasEmergency ? tag('Notfallcode aktiv') : tag('Notfallcode fehlt', 'led-warn', true) },
    { g: 'sys', id: 'proxmox', ico: 'monitor', title: 'Proxmox', sub: 'Neustart, Sicherungen, Speicher', kw: 'neustart backup sicherungen speicher pbs host vm container', html: () => pxHtml(),
      st: () => !PX ? loading() : PX.error && !PX.configured ? tag(PX.error, 'led-warn', true) : !PX.configured ? tag('Nicht eingerichtet') : PX.ok ? tag('Verbunden · ' + (PX.machines || []).length + ' Maschinen', 'led') : tag('Fehler', 'led-err', true) },
    { g: 'sys', id: 'dienste', ico: 'key', title: 'Dienste', sub: 'Zugänge für andere Programme im Heimnetz', kw: 'zugang token haus-ki schlüssel api dienst', html: () => svcHtml(),
      st: () => !SV ? loading() : SV.error ? tag(SV.error, 'led-warn', true) : SV.length ? tag(SV.map(x => x.name).join(', ')) : tag('Kein Zugang') },
    { g: 'sys', id: 'aktualisierung', ico: 'refresh', title: 'Aktualisierung', sub: 'Neue Version einspielen oder zurückkehren', kw: 'update version paket hhpkg rollback zurück', html: () => updHtml(),
      st: () => !UP ? loading() : UP.error ? tag(UP.error, 'led-warn', true) : running(UP) ? tag('Aktualisierung läuft …', 'led-warn') : UP.pending ? tag('Paket ' + UP.pending.manifest.version + ' bereit', 'led-warn', true) : tag('Version ' + UP.version, 'led') }
  ];
  const GROUPS = [['me', 'Für dich'], ['house', 'Haus'], ['sys', 'System']];
  const visible = () => SECS.filter(x => x.g === 'me' || H.isAdmin());
  let cur = null;   /* null = Übersicht, sonst id des Bereichs */
  const norm = t => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  function tileHtml(x) {
    let st; try { st = x.st(); } catch (e) { st = tag(''); }
    return '<a class="set-tile' + (st.warn ? ' is-warn' : '') + '" href="#/einstellungen/' + x.id + '" data-q="' + esc(norm(x.title + ' ' + x.sub + ' ' + x.kw)) + '"><span class="set-ic">' + svg(x.ico) + '</span><b>' + esc(x.title) + '</b>' +
      '<small>' + (st.led ? '<i class="led ' + (st.led === 'led' ? '' : st.led) + '"></i>' : '') + '<span>' + esc(st.t) + '</span></small><span class="set-chev">' + svg('chev') + '</span></a>';
  }
  function tilesHtml() {
    const adm = '<span class="tag tag-admin">' + svg('shield') + 'Admin</span>';
    return GROUPS.map(g => { const list = visible().filter(x => x.g === g[0]); return list.length ? '<div class="set-group" data-g="' + g[0] + '"><h3 class="set-gh">' + g[1] + (g[0] === 'me' ? '' : ' ' + adm) + '</h3><div class="set-grid">' + list.map(tileHtml).join('') + '</div></div>' : ''; }).join('') +
      '<p class="card-sub set-none" hidden>Keine Einstellung gefunden.</p>';
  }
  function filterTiles() {
    const q = $('#set-q'); if (!q) return;
    const words = norm(q.value).split(/\s+/).filter(Boolean);
    $$('.set-tile').forEach(t => { t.hidden = !words.every(w => t.dataset.q.includes(w)); });
    $$('.set-group').forEach(g => { g.hidden = !g.querySelector('.set-tile:not([hidden])'); });
    const none = $('.set-none'); if (none) none.hidden = !!$('.set-tile:not([hidden])');
  }
  /* Kacheln neu zeichnen, wenn Daten nachgeladen sind (Suchfeld bleibt) */
  function paintTiles() { const el = $('#set-tiles'); if (!el) return; el.innerHTML = tilesHtml(); filterTiles(); }
  function bodyHtml() {
    const x = cur && visible().find(y => y.id === cur);
    if (!x) return '<div class="page-head"><div><h2>Einstellungen</h2><p>Wähle einen Bereich.</p></div></div>' +
      '<input class="input set-search" id="set-q" type="search" placeholder="Einstellung suchen, z. B. Passwort, UniFi, Update" aria-label="Einstellung suchen" autocomplete="off">' +
      '<div id="set-tiles">' + tilesHtml() + '</div>' + (H.isAdmin() ? '' : '<p class="hint" style="margin-top:18px">Weitere Einstellungen für das ganze Haus nehmen Admins vor.</p>');
    return '<a class="set-back" href="#/einstellungen">' + svg('back') + 'Einstellungen</a>' +
      '<div class="set-sub-head"><span class="set-ic">' + svg(x.ico) + '</span><div><h2>' + esc(x.title) + '</h2><p>' + esc(x.sub) + (x.g === 'me' ? '' : ' · gilt für alle') + '</p></div></div>' +
      '<div class="set-page" data-sec="' + x.id + '">' + x.html() + '</div>';
  }
  function paint() { const el = $('#settings-body'); if (!el) return; const y = scrollY, q = $('#set-q') ? $('#set-q').value : ''; el.innerHTML = bodyHtml(); if ($('#set-q')) { $('#set-q').value = q; filterTiles(); } scrollTo(0, y); }
  function pageSettings(main, arg) {
    cur = arg && visible().some(y => y.id === arg) ? arg : null;
    const x = cur && visible().find(y => y.id === cur);
    main.innerHTML = H.topbar(x ? x.title : 'Einstellungen') + '<main class="content" id="settings-body">' + bodyHtml() + '</main>';
    /* Daten nur für die Übersicht (Kachel-Zeilen) oder den offenen Bereich laden */
    const need = id => !cur || cur === id;
    if (need('benachrichtigungen')) loadPush();
    if (H.isAdmin()) { if (need('proxmox')) loadPx(); if (need('aktualisierung')) loadUpd(); if (need('dienste')) loadSvc(); if (need('hinweise')) loadHints(); if (need('anwesenheit')) loadPres(); if (need('sprache')) loadVoice(); }
    /* Nur Status-abhängige Teile neu zeichnen, damit Eingaben nicht verloren gehen */
    S.onStatus = () => {
      const typing = document.activeElement && /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName);
      if (typing || $('.modal-backdrop')) return;
      const s = $('#statuslicht'); if (s) s.outerHTML = slHtml();
      paintTiles();
    };
    S.leave = () => { S.onStatus = null; $$('.modal-backdrop').forEach(m => m.remove()); knxMode = null; slInterval = null; clearTimeout(upTimer); svNew = null; cur = null; };
  }
  document.addEventListener('input', e => { if (e.target.id === 'set-q') filterTiles(); });
  document.addEventListener('keydown', e => { if (e.target.id === 'set-q' && e.key === 'Enter') { const t = $('.set-tile:not([hidden])'); if (t) { e.preventDefault(); location.hash = t.getAttribute('href'); } } });

  /* ---------------------------------------------------------------- Ereignisse */
  document.addEventListener('click', e => {
    const el = e.target.closest('[data-s]'); if (!el || el.tagName === 'INPUT') return;
    const k = el.dataset.s, v = el.dataset.v;
    const pick = () => { el.parentNode.querySelectorAll('.segmented-item').forEach(b => b.setAttribute('aria-pressed', String(b === el))); };
    if (k === 'theme') { setTheme(v); pick(); }
    else if (k === 'glow') { if (v === 'strong') root.removeAttribute('data-glow'); else root.setAttribute('data-glow', v); store.set('hh-sl-glow', v); pick(); }
    else if (k === 'interval') { slInterval = +v; pick(); }
    else if (k === 'knxmode') { knxMode = v; pick(); }
    else if (k === 'connect') connect(v);
    else if (k === 'disconnect') disconnect(v);
    else if (k === 'knx-test') knxTest(el);
    else if (k === 'newcode') newCode();
    else if (k === 'ph-del') { if (confirm('Foto löschen?')) api('DELETE', '/api/admin/photos/' + encodeURIComponent(el.dataset.v)).then(() => { PH = null; loadPh(); }).catch(e => toast(e.message, true)); }
    else if (k === 'tp-save') {
      const a = $('#tp-pin').value.trim(), b = $('#tp-pin2').value.trim();
      if (!/^\d{4,8}$/.test(a)) toast('Die PIN braucht 4 bis 8 Ziffern.', true);
      else if (a !== b) toast('Die beiden PINs sind verschieden.', true);
      else pinSave({ pin: a }, 'PIN gespeichert. „Beenden“ am Tablet fragt sie ab.');
    }
    else if (k === 'tp-del') { if (confirm('PIN entfernen? Dann kann jeder das Tablet beenden.')) pinSave({ pin: null }, 'PIN entfernt.'); }
    else if (k === 'svc-del') {
      const x = (Array.isArray(SV) ? SV : []).find(y => y.id === v);
      if (!confirm('Zugang „' + (x ? x.name : '') + '“ widerrufen? Der Dienst kann HomeHub danach nicht mehr fragen.')) return;
      api('DELETE', '/api/admin/services/' + encodeURIComponent(v)).then(r => { SV = r.services; toast('Zugang widerrufen.'); paintSvc(); }, e => toast(e.message, true));
    }
    else if (k === 'svc-done') { svNew = null; paintSvc(); }
    else if (k === 'hi-save') saveHints();
    else if (k === 'pr-probe') { const url = $('#pr-url').value.trim(); api('POST', '/api/admin/presence/probe', { url }).then(r => { prProbe = r; paintPres(); toast('Erreichbar · Zertifikat ' + (r.subject || '') + ' – Fingerabdruck wird beim Speichern übernommen.'); }, e => toast(e.message, true)); }
    else if (k === 'pr-save') savePres();
    else if (k === 'vo-save') { const b = { url: $('#vo-url').value.trim() }, key = $('#vo-key').value.trim(); if (key) b.key = key; api('PUT', '/api/admin/voice', b).then(() => { toast('Sprechen am Tablet gespeichert. Offene Tablets laden neu.'); loadVoice(); }, e => toast(e.message, true)); }
    else if (k === 'vo-remove') { if (confirm('Sprechen am Tablet entfernen?')) api('PUT', '/api/admin/voice', { remove: true }).then(() => { loadVoice(); toast('Entfernt.'); }, e => toast(e.message, true)); }
    else if (k === 'pr-remove') { if (confirm('Anwesenheit entfernen? Schlüssel und Zuordnungen werden gelöscht.')) api('PUT', '/api/admin/presence', { remove: true }).then(() => { prProbe = null; loadPres(); toast('Anwesenheit entfernt.'); }, e => toast(e.message, true)); }
    else if (k === 'up-pick') { const f = $('#up-file'); if (f) f.click(); }
    else if (k === 'up-drop-pkg') api('DELETE', '/api/admin/update/upload').then(r => { UP = r; paintUpd(); }, e => toast(e.message, true));
    else if (k === 'up-apply') applyUpd('update');
    else if (k === 'up-rollback') applyUpd('rollback');
    else if (k === 'push-on') pushOn();
    else if (k === 'push-test') { el.disabled = true; api('POST', '/api/push/test').then(() => toast('Testbenachrichtigung gesendet.'), e => toast(e.message, true)).then(() => { el.disabled = false; }); }
    else if (k === 'sess-del') {
      const x = P.sessions && P.sessions.sessions.find(y => y.id === v);
      if (x && x.current && !confirm('Dieses Gerät abmelden?')) return;
      api('DELETE', '/api/sessions/' + encodeURIComponent(v)).then(r => { if (x && x.current) { location.reload(); return; } P.sessions.sessions = r.sessions; toast('Gerät abgemeldet.'); loadPush(); }, e => toast(e.message, true));
    }
    else if (k === 'sess-others') {
      if (!confirm('Alle anderen Geräte abmelden? Dort ist eine neue Anmeldung nötig.')) return;
      api('POST', '/api/sessions/others').then(() => { toast('Alle anderen Geräte sind abgemeldet.'); loadPush(); }, e => toast(e.message, true));
    }
    else if (k === 'copy-proxy') {
      const txt = $$('#proxy tbody tr').map(tr => { const c = tr.querySelectorAll('td'); return c[0].textContent.padEnd(30) + ' -> ' + c[2].textContent.padEnd(28) + ' ' + c[3].textContent; }).join('\n');
      try { navigator.clipboard.writeText(txt); toast('Liste kopiert.'); } catch (x) { toast('Kopieren nicht möglich.', true); }
    }
  });
  document.addEventListener('change', e => {
    if (e.target.id === 'up-file') { uploadPkg(e.target.files[0]); return; }
    if (e.target.dataset && e.target.dataset.s === 'push-off' && !e.target.checked) { pushOff(); return; }
    if (e.target.dataset && e.target.dataset.s === 'pref') { savePrefs(); return; }
    if (e.target.dataset && e.target.dataset.s === 'ph-up' && e.target.files.length) { uploadPh(e.target.files); return; }
    if (e.target.dataset && e.target.dataset.s === 'ph-night') { api('PUT', '/api/admin/photos', { night: e.target.checked }).then(r => { PH.night = r.night; paintTiles(); toast(r.night ? 'Nachts zeigt das Tablet jetzt Fotos.' : 'Nachts wieder dunkel.'); }).catch(x => toast(x.message, true)); return; }
    if (e.target.dataset && e.target.dataset.s === 'tp-slides') { pinSave({ slides: e.target.checked }, e.target.checked ? 'Diashow-Einstellungen nur noch mit PIN.' : 'Diashow-Einstellungen wieder für alle.'); return; }
    if (e.target.dataset && e.target.dataset.s === 'vo-flag') { const b = { url: VO.url }; b[e.target.dataset.v] = e.target.checked; api('PUT', '/api/admin/voice', b).then(() => { toast('Gespeichert. Offene Tablets laden neu.'); loadVoice(); }, er => { toast(er.message, true); loadVoice(); }); return; }
    if (e.target.id === 'q-from' || e.target.id === 'q-to') { savePrefs(); return; }
    if (e.target.dataset && e.target.dataset.s === 'breathe') { const on = e.target.checked; if (on) root.removeAttribute('data-breathe'); else root.setAttribute('data-breathe', 'off'); store.set('hh-sl-breathe', on ? 'on' : 'off'); }
  });
  document.addEventListener('submit', e => {
    const id = e.target.id;
    if (id === 'konto-form') { e.preventDefault(); saveKonto(); }
    else if (id === 'sl-form') { e.preventDefault(); saveSl(); }
    else if (id === 'proxy-form') { e.preventDefault(); saveProxy(); }
    else if (id === 'knx-form') { e.preventDefault(); saveKnx(); }
    else if (id === 'svc-form') {
      e.preventDefault();
      api('POST', '/api/admin/services', { name: $('#svc-name').value, ip: $('#svc-ip').value }).then(r => { svNew = { name: r.service.name, token: r.token }; loadSvc(); }, x => toast(x.message, true));
    }
  });

  /* Paket per Ziehen und Ablegen */
  document.addEventListener('dragover', e => { const d = e.target.closest && e.target.closest('#up-drop'); if (d) { e.preventDefault(); d.classList.add('is-over'); } });
  document.addEventListener('dragleave', e => { const d = e.target.closest && e.target.closest('#up-drop'); if (d) d.classList.remove('is-over'); });
  document.addEventListener('drop', e => { const d = e.target.closest && e.target.closest('#up-drop'); if (d) { e.preventDefault(); d.classList.remove('is-over'); uploadPkg(e.dataTransfer.files[0]); } });

  H.PAGES.einstellungen = pageSettings;
})();
