/* HomeHub – Oberfläche „Statuslicht“ (Parallelbetrieb unter /neu/).
   Ohne Fremdpakete und ohne Build-Schritt. Gestaltung: statuslicht.css (Klassen siehe Index dort).
   Aufbau: Hilfen · API · Zustand · Statuslicht · Anmeldung · Shell · Seiten · Dialoge · Ereignisse · Start */
'use strict';
(function () {
  /* ================================================================ Hilfen */
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ico = (id, cls) => '<svg class="' + (cls || 'ico-s') + '"><use href="#i-' + id + '"/></svg>';
  const svg = id => '<svg><use href="#i-' + id + '"/></svg>';
  const root = document.documentElement;
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* privat/blockiert */ } }
  };
  /* Server-Symbolnamen -> Sprite */
  const ICON = { globe: 'link', media: 'play', doc: 'doc', key: 'lock', ai: 'spark', game: 'game', cam: 'eye', chart: 'grid', book: 'doc', cloud: 'cloud', wrench: 'gear', home: 'home' };
  const appIco = a => ICON[a.icon] || 'link';
  const hostOf = u => { try { return new URL(u).host; } catch (e) { return ''; } };
  const two = n => String(n).padStart(2, '0');
  const hm = ts => { const d = new Date(ts); return two(d.getHours()) + ':' + two(d.getMinutes()); };
  const hms = ts => { const d = new Date(ts); return hm(ts) + ':' + two(d.getSeconds()); };
  const isToday = ts => new Date(ts).toDateString() === new Date().toDateString();
  const when = ts => !ts ? '' : isToday(ts) ? hm(ts) : new Date(ts).toLocaleDateString('de-DE', { day: 'numeric', month: 'numeric' }) + ' ' + hm(ts);
  const until = ts => ts == null ? 'bis wieder erreichbar' : 'bis ' + (isToday(ts) ? 'heute ' : '') + when(ts);
  const ago = ts => {
    const m = Math.round((Date.now() - ts) / 60000);
    if (m < 1) return 'gerade eben'; if (m < 60) return 'vor ' + m + ' Min.';
    const h = Math.round(m / 60); if (h < 24) return 'vor ' + h + ' Std.';
    return h < 48 ? 'gestern' : 'vor ' + Math.round(h / 24) + ' Tagen';
  };
  const LEVEL_NAME = { ok: 'Grün', warn: 'Bernstein', err: 'Rot' };

  /* ================================================================ API */
  async function api(method, path, body) {
    const r = await fetch(path, { method, credentials: 'same-origin', cache: 'no-store',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'HomeHub' }, body: body ? JSON.stringify(body) : undefined });
    let j = null; try { j = await r.json(); } catch (e) { /* leer */ }
    if (!r.ok) { const e = new Error((j && j.error) || ('Fehler ' + r.status)); e.status = r.status; throw e; }
    return j;
  }

  /* ================================================================ Zustand */
  const S = { me: null, sl: null, status: {}, widgets: {}, knx: null, page: '', timers: [] };
  const apps = () => (S.me ? S.me.apps : []);
  const getApp = id => apps().find(a => a.id === id);
  const isAdmin = () => !!S.me && S.me.user.role === 'Admin';
  const hasKnx = () => !!S.me && !!S.me.user.knx && S.me.knx && S.me.knx.rooms && S.me.knx.rooms.length > 0;
  const uKey = k => 'hh-sl-' + k + '-' + (S.me ? S.me.user.id : '');
  function favs() {
    const ids = apps().map(a => a.id);
    let f = store.get(uKey('favs'), null);
    if (!Array.isArray(f)) f = ids.slice(0, 2);
    return f.filter(id => ids.includes(id));
  }
  const setFavs = f => store.set(uKey('favs'), f);
  const recent = () => store.get(uKey('recent'), []).filter(r => getApp(r[0]));
  function addRecent(id) { const l = recent().filter(r => r[0] !== id); l.unshift([id, Date.now()]); store.set(uKey('recent'), l.slice(0, 6)); }

  /* Zustand einer App aus Statuslicht (gestört/pausiert) und letzter Prüfung (ms) */
  function appState(id) {
    const r = S.sl && S.sl.reasons.find(x => x.key === 'app:' + id);
    const st = S.status[id];
    if (r && r.paused) return { k: 'paused', r, text: 'pausiert · ' + until(r.ack.until) + ' · ' + r.ack.by };
    if (r) return { k: 'down', r, text: 'Nicht erreichbar' + (r.since ? ' seit ' + when(r.since) : '') };
    if (st && st.ok) return { k: 'ok', text: 'Online · ' + st.ms + ' ms' };
    if (st && st.ts) return { k: 'wait', text: 'Prüfung läuft …' };
    return { k: 'unknown', text: 'Status unbekannt' };
  }
  const ledCls = k => k === 'down' ? 'led led-down' : k === 'paused' ? 'led led-paused' : k === 'ok' ? 'led' : 'led led-off';
  const pillCls = k => k === 'down' ? 'pill pill-down' : k === 'paused' ? 'pill pill-paused' : k === 'ok' ? 'pill pill-ok' : 'pill pill-neutral';

  /* ================================================================ Hell/Dunkel, Intensität */
  const THEME_COLOR = { light: '#F3F5F8', dark: '#0A0D12' };
  const curTheme = () => root.getAttribute('data-theme') || (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
  function setTheme(t) {
    root.setAttribute('data-theme', t); store.set('hh-sl-theme', t);
    $$('meta[name="theme-color"]').forEach(m => m.setAttribute('content', THEME_COLOR[t]));
  }
  const themeBtn = cls => '<button class="icon-btn' + (cls ? ' ' + cls : '') + '" type="button" data-act="theme" aria-label="Zwischen hellem und dunklem Modus wechseln" title="Hell/Dunkel">' +
    ico('sun', 'ico theme-sun') + ico('moon', 'ico theme-moon') + '</button>';

  /* ================================================================ Toast */
  function toast(text, isErr) {
    let st = $('.toast-stack'); if (!st) { st = document.createElement('div'); st.className = 'toast-stack'; st.setAttribute('role', 'status'); document.body.appendChild(st); }
    const t = document.createElement('div'); t.className = 'toast';
    t.innerHTML = '<i class="led' + (isErr ? ' led-err' : '') + '"></i><div class="toast-text">' + esc(text) + '</div>' +
      '<button class="icon-btn" type="button" aria-label="Schließen">' + ico('x') + '</button>';
    t.querySelector('button').onclick = () => t.remove();
    st.appendChild(t); setTimeout(() => t.remove(), isErr ? 8000 : 4000);
  }

  /* ================================================================ Statuslicht */
  function applyMood() { root.setAttribute('data-mood', S.sl ? S.sl.level : 'ok'); store.set('hh-sl-last', Date.now()); }

  /* ================================================================ Installierte App (PWA) */
  const standalone = () => (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
  if (standalone()) root.setAttribute('data-standalone', 'app');
  const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  /* iPhone/iPad: Safari zoomt beim Tippen in Felder unter 16 px (auch in eingebetteten Apps) die ganze Seite heran –
     maximum-scale=1 verhindert nur dieses Heranzoomen, Zoomen mit zwei Fingern bleibt auf iOS möglich.
     Nach dem Schließen der Tastatur bleibt die Seite oft verschoben stehen → auf App-Seiten zurück nach oben. */
  if (isIOS) {
    const vm = document.querySelector('meta[name=viewport]');
    if (vm && !/maximum-scale/.test(vm.content)) vm.content += ', maximum-scale=1';
    if (window.visualViewport) visualViewport.addEventListener('resize', () => {
      if (document.body.classList.contains('is-app') && visualViewport.height > document.documentElement.clientHeight * 0.85 && (scrollX || scrollY)) scrollTo(0, 0);
    });
  }
  if ('serviceWorker' in navigator && window.isSecureContext) {
    addEventListener('load', () => { navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => { /* ohne Offline-Start weiter */ }); });
  }
  /* Installierbar merken: Beim nächsten Laden steht der Hinweis sofort da, statt die Seite nachträglich zu verschieben (CLS) */
  addEventListener('beforeinstallprompt', e => { e.preventDefault(); S.installEvt = e; store.set('hh-installable', 1); const b = $('#install-slot'); if (b) b.innerHTML = installHtml(); });
  setTimeout(() => { if (!S.installEvt && store.get('hh-installable', 0)) { store.set('hh-installable', 0); const b = $('#install-slot'); if (b && !isIOS) b.innerHTML = installHtml(); } }, 6000);
  addEventListener('appinstalled', () => { S.installEvt = null; store.set('hh-installable', 0); const b = $('#install-slot'); if (b) b.innerHTML = ''; toast('HomeHub ist installiert.'); });
  /* Hinweis nur, wenn installierbar und nicht in den letzten 30 Tagen geschlossen */
  function installHtml() {
    if (standalone() || Date.now() - (store.get('hh-sl-install-off', 0) || 0) < 30 * 86400000) return '';
    const x = '<button class="icon-btn" type="button" data-act="install-off" aria-label="Hinweis schließen">' + ico('x') + '</button>';
    if (S.installEvt || store.get('hh-installable', 0)) {
      return '<div class="banner install-banner show-mobile" role="region" aria-label="App installieren"><img class="install-icon" src="/neu/icons/icon.svg" alt="">' +
        '<div class="banner-text"><b>HomeHub als App installieren</b><div class="banner-sub">Eigenes Symbol, Vollbild und später Benachrichtigung bei Rot.</div></div>' +
        '<button class="btn btn-primary" type="button" data-act="install">' + svg('install') + 'Installieren</button>' + x + '</div>' +
        '<div class="install-hint hide-mobile" role="note"><img class="install-icon" src="/neu/icons/icon.svg" alt=""><span class="grow"><b>Auch als App:</b> HomeHub mit eigenem Fenster und Symbol installieren.</span>' +
        '<button class="btn btn-secondary btn-sm" type="button" data-act="install">' + svg('install') + 'Installieren</button>' + x + '</div>';
    }
    if (isIOS) {
      return '<div class="banner install-banner" role="region" aria-label="App installieren"><img class="install-icon" src="/neu/icons/icon.svg" alt="">' +
        '<div class="banner-text"><b>HomeHub als App installieren</b><div class="banner-sub">In Safari: Teilen → „Zum Home-Bildschirm“.</div></div>' +
        '<a class="btn btn-primary" href="#/installieren">' + svg('share') + 'So geht’s</a>' + x + '</div>';
    }
    return '';
  }
  async function doInstall() {
    const e = S.installEvt; if (!e) { location.hash = '#/installieren'; return; }
    e.prompt(); try { await e.userChoice; } catch (x) { /* egal */ }
    S.installEvt = null; const b = $('#install-slot'); if (b) b.innerHTML = '';
  }
  async function refreshStatus(fresh) {
    try {
      const [sl, st] = await Promise.all([api('GET', '/api/statuslight' + (fresh ? '?fresh=1' : '')), api('GET', '/api/status' + (fresh ? '?fresh=1' : ''))]);
      S.sl = sl; S.status = st; applyMood(); paintStatus();
    } catch (e) { if (e.status === 401) return showLogin('expired'); }
  }
  /* Nur die vom Status abhängigen Teile neu zeichnen (Fokus und Eingaben bleiben erhalten) */
  function paintStatus() {
    const nav = $('#nav-apps'); if (nav) nav.innerHTML = navAppsHtml();
    const tb = $('.tabbar'); if (tb) tb.outerHTML = tabbarHtml();
    $$('[data-slot]').forEach(el => { const f = SLOTS[el.dataset.slot]; if (f) el.innerHTML = f(); });
    const w = $('#pop-warum'); if (w && !w.hidden) { w.querySelector('.popover').outerHTML = whyHtml(); }
    if (S.onStatus) S.onStatus();
    markNav();
  }

  function moodTitle() {
    const sl = S.sl; if (!sl) return '';
    const paused = sl.reasons.filter(r => r.paused).length;
    if (!sl.total) return 'Keine Dienste eingerichtet';
    if (sl.level === 'ok') return paused ? sl.running + ' von ' + sl.total + ' – ' + paused + ' pausiert' : (sl.total === 1 ? 'Der Dienst läuft' : 'Alle ' + sl.total + ' Dienste laufen');
    return sl.summary;
  }
  function moodSub() {
    const sl = S.sl; if (!sl) return '';
    const act = sl.reasons.filter(r => !r.paused), paused = sl.reasons.filter(r => r.paused);
    if (sl.level === 'ok') return paused.length ? paused.map(r => r.text.replace(/ ist nicht erreichbar$/, '')).join(', ') + ' pausiert' : 'Alles ruhig im Haus';
    return act.length === 1 ? act[0].text : act.length + ' Gründe – ' + act[0].text;
  }
  /* Statuslicht-Karte (seit 2.14.0, Entwurf 18): Zustand in einem Satz, Aktionen, Kennzahlen. Ersetzt die Pille und das Störungsbanner. */
  function factsHtml(sl) {
    const f = [], n = apps().length;
    if (n) { const down = sl.reasons.filter(r => r.kind === 'app' && !r.paused).length; f.push(['Anwendungen', (n - down) + '/' + n, down ? 'warn' : '']); }
    if (sl.knx) f.push(['KNX', sl.knx.ok ? 'verbunden' : 'keine Antwort', sl.knx.ok ? '' : 'err']);
    const h = sl.host;
    if (h && (h.backups || []).length) {
      const last = Math.max.apply(null, h.backups.map(b => b.last || 0)), bad = sl.reasons.some(r => r.kind === 'backup' && !r.paused);
      f.push(['Sicherung', bad ? 'überfällig' : last ? (isToday(last) ? hm(last) : new Date(last).toLocaleDateString('de-DE', { day: 'numeric', month: 'numeric' }) + ' ' + hm(last)) : '–', bad ? 'warn' : '']);
    }
    const st = h && (h.storages || []).filter(x => x.active && x.usedPct != null);
    if (st && st.length) { const m = Math.max.apply(null, st.map(x => x.usedPct)); f.push(['Speicher', Math.round(m) + ' %', sl.reasons.some(r => (r.kind === 'storage' || r.kind === 'disk') && !r.paused) ? 'warn' : '']); }
    if (f.length < 4 && hasKnx() && S.knx) { const d = S.knx.devices || []; f.push(['Lichter an', String(d.filter(x => (x.type === 'light' || x.type === 'dimmer') && x.on).length), '']); }
    const pr = S.knx && S.knx.presence;
    if (f.length < 4 && pr && pr.people.length) f.push(['Zu Hause', pr.people.filter(x => x.home).length + ' von ' + pr.people.length, '']);
    return f.slice(0, 4).map(x => '<div' + (x[2] ? ' class="is-' + x[2] + '"' : '') + '><dt>' + esc(x[0]) + '</dt><dd>' + esc(x[1]) + '</dd></div>').join('');
  }
  function statusCardHtml() {
    const sl = S.sl; if (!sl) return '';
    const lv = sl.level, act = sl.reasons.filter(r => !r.paused), top = act[0];
    const app = top && top.kind === 'app' ? getApp(top.app) : null;
    const title = !top ? moodTitle() : act.length > 1 && lv === 'err' ? act.length + ' Störungen' : top.text;
    const sub = !top ? moodSub() : act.length > 1 && lv === 'err' ? act.map(r => r.text).join(' · ')
      : (top.since ? 'seit ' + when(top.since) : '') + (act.length > 1 ? ' · außerdem ' + act.slice(1).map(r => r.text).join(', ') : sl.total ? (top.since ? ' · ' : '') + sl.running + ' von ' + sl.total + ' Diensten laufen' : '');
    const facts = factsHtml(sl);
    return '<section class="status-card" aria-labelledby="sc-t"><span class="orb" aria-hidden="true"></span>' +
      '<div class="sc-text" role="status"><div class="mood-kicker">Statuslicht · ' + LEVEL_NAME[lv] + '</div><h3 class="sc-title" id="sc-t">' + esc(title) + '</h3>' +
      '<p class="sc-sub">' + esc(sub) + (app && app.upstream ? ' · direkt: <code>' + esc(app.upstream.replace(/^https?:\/\//, '')) + '</code>' : '') + '</p></div>' +
      '<div class="sc-act">' + (top && isAdmin() ? '<button class="btn btn-secondary" type="button" data-act="ack" data-key="' + esc(top.key) + '">Quittieren …</button>' : '') +
      (top && canRestart(app) ? '<button class="btn btn-secondary" type="button" data-act="restart" data-app="' + esc(app.id) + '">' + svg('power') + 'Neu starten …</button>' : '') +
      (top ? '<button class="btn btn-mood" type="button" data-act="recheck">' + svg('refresh') + 'Erneut prüfen</button>' : '') +
      '<button class="btn ' + (top ? 'btn-secondary' : 'btn-primary') + '" type="button" data-act="why" aria-expanded="false" aria-controls="pop-warum">Warum?</button></div>' +
      (facts ? '<dl class="sc-facts">' + facts + '</dl>' : '') + '</section>';
  }
  /* Banner oben auf der Übersicht: wichtigste aktive Störung + pausierte. Seit 2.14.0 steht die aktive Störung in der Statuslicht-Karte (opt.active = false). */
  function bannersHtml(opt) {
    const sl = S.sl; if (!sl) return '';
    let h = '';
    const act = sl.reasons.filter(r => !r.paused);
    if (act.length && !(opt && opt.active === false)) {
      const top = act[0], cls = sl.level === 'err' ? 'banner-err' : 'banner-warn';
      const more = act.length > 1 ? ' · ' + (act.length - 1) + ' weitere' : '';
      const app = top.kind === 'app' ? getApp(top.app) : null;
      h += '<div class="banner ' + cls + '" role="alert"><span class="banner-icon">' + ico(sl.level === 'err' ? 'err' : 'warn', 'ico') + '</span>' +
        '<div class="banner-text"><b>' + esc(act.length > 1 && sl.level === 'err' ? act.length + ' Störungen: ' + act.map(r => r.text).join(' · ') : top.text) + '</b>' +
        '<div class="banner-sub">' + (top.since ? 'seit ' + esc(when(top.since)) : '') + (app && app.upstream ? ' · direkt: <code>' + esc(app.upstream.replace(/^https?:\/\//, '')) + '</code>' : '') + esc(more) + '</div></div>' +
        (isAdmin() ? '<button class="btn btn-secondary" type="button" data-act="ack" data-key="' + esc(top.key) + '">Quittieren …</button>' : '') +
        (canRestart(app) ? '<button class="btn btn-secondary" type="button" data-act="restart" data-app="' + esc(app.id) + '">' + svg('power') + 'Neu starten …</button>' : '') +
        '<button class="btn btn-mood" type="button" data-act="recheck">' + svg('refresh') + 'Erneut prüfen</button></div>';
    }
    for (const r of sl.reasons.filter(x => x.paused)) {
      h += '<div class="banner banner-paused" role="status"><span class="banner-icon">' + ico('check', 'ico') + '</span>' +
        '<div class="banner-text"><b>' + esc(r.text.replace(/ ist nicht erreichbar$/, '')) + ' ist pausiert – ' + esc(until(r.ack.until)) + '</b>' +
        '<div class="banner-sub">' + esc(ACK_TEXT[r.ack.reason] || '') + ' · quittiert von ' + esc(r.ack.by) + ' um ' + esc(when(r.ack.at)) + (r.ack.note ? ' · „' + esc(r.ack.note) + '“' : '') + '</div></div>' +
        (isAdmin() ? '<button class="btn btn-ghost" type="button" data-act="unack" data-key="' + esc(r.key) + '">Aufheben</button>' : '') + '</div>';
    }
    return h;
  }

  /* „Warum?“-Panel */
  function whyHtml() {
    const sl = S.sl || { level: 'ok', reasons: [], running: 0, total: 0 };
    const lv = sl.level, act = sl.reasons.filter(r => !r.paused);
    const title = lv === 'ok' ? 'Alles läuft' : 'Warum ' + LEVEL_NAME[lv] + '?';
    const sub = (act.length ? act.length + (act.length === 1 ? ' Grund · ' : ' Gründe · ') : '') + (sl.total ? sl.running + ' von ' + sl.total + ' Diensten laufen' : '');
    let rows = '';
    /* Anwendungen */
    const appR = sl.reasons.filter(r => r.kind === 'app'), down = appR.filter(r => !r.paused), paused = appR.filter(r => r.paused);
    const n = apps().length, reach = n - appR.length;
    if (n) {
      const st = down.length ? '<span class="is-' + (down.some(r => r.level === 'err') ? 'err' : 'warn') + '">' + down.length + ' gestört</span>' : paused.length ? '<span class="is-paused">' + paused.length + ' pausiert</span>' : '<span class="is-ok">läuft</span>';
      rows += '<div class="why-row"><i class="' + (down.length ? 'led led-' + (down.some(r => r.level === 'err') ? 'err' : 'warn') : 'led') + '"></i>' +
        '<div><b>Anwendungen</b><small>' + reach + ' von ' + (n - paused.length) + ' erreichbar' + (paused.length ? ' · ' + paused.length + ' pausiert' : '') + '</small></div><span class="why-state">' + st + '</span>' +
        appR.map(r => { const a = getApp(r.app) || { name: r.app, color: '#64748b' };
          return '<div class="why-item"><span class="app-dot" style="--c:' + esc(a.color) + '">' + ico(appIco(a)) + '</span><div class="grow"><b>' + esc(a.name) + '</b>' +
            (r.paused ? '<small>pausiert · ' + esc(until(r.ack.until)) + ' · ' + esc(r.ack.by) + ' (' + esc(ACK_TEXT[r.ack.reason] || '') + ')</small>'
              : '<small>nicht erreichbar seit ' + esc(when(r.since)) + (r.err ? ' · ' + esc(r.err) : '') + '<br>3 Fehlversuche · alle ' + (sl.interval || 30) + ' s geprüft</small>') + '</div>' +
            (isAdmin() ? (r.paused ? '<button class="btn btn-ghost btn-sm" type="button" data-act="unack" data-key="' + esc(r.key) + '">Aufheben</button>'
              : '<button class="btn btn-secondary btn-sm" type="button" data-act="ack" data-key="' + esc(r.key) + '">Quittieren …</button>') : '') +
            (!r.paused && canRestart(getApp(r.app)) ? '<button class="btn btn-secondary btn-sm" type="button" data-act="restart" data-app="' + esc(r.app) + '">' + svg('power') + 'Neu starten</button>' : '') + '</div>';
        }).join('') + '</div>';
    }
    /* Haus (KNX) */
    if (sl.knx) {
      const r = sl.reasons.find(x => x.kind === 'knx');
      rows += '<div class="why-row"><i class="' + (r ? 'led led-err' : sl.knx.ok ? 'led' : 'led led-warn') + '"></i><div><b>Haus (KNX)</b><small>' +
        (r ? (sl.knx.err ? esc(sl.knx.err) : 'Gateway ' + esc(sl.knx.gw || '') + ' antwortet nicht') + '<br>seit ' + esc(when(r.since)) : sl.knx.ok ? 'verbunden · ' + sl.knx.devices + ' Geräte' : sl.knx.err ? esc(sl.knx.err) + '<br>neuer Versuch läuft …' : 'Verbindung wird aufgebaut …') +
        '</small></div><span class="why-state">' + (r ? '<span class="is-err">getrennt</span>' : sl.knx.ok ? '<span class="is-ok">läuft</span>' : '<span class="is-warn">wartet</span>') + '</span></div>';
    }
    /* Zertifikate und Proxy (Admins immer, Mitglieder nur bei Rot über die Gründe) */
    if (sl.certs) {
      const ok = sl.certs.filter(c => c.validTo), bad = sl.reasons.filter(r => r.kind === 'cert');
      const min = ok.length ? ok.reduce((a, b) => (a.validTo < b.validTo ? a : b)) : null;
      const days = min ? Math.floor((min.validTo - Date.now()) / 86400000) : null;
      const worst = bad.find(r => r.level === 'err') || bad[0];
      rows += '<div class="why-row"><i class="' + (worst ? 'led led-' + worst.level : ok.length ? 'led' : 'led led-off') + '"></i><div><b>Zertifikate <span class="tag tag-admin">Admin</span></b><small>' +
        (worst ? esc(worst.text) : min ? 'nächster Ablauf in ' + days + ' Tagen · ' + esc(new Date(min.validTo).toLocaleDateString('de-DE', { day: 'numeric', month: 'long' })) + ' · ' + ok.length + (ok.length === 1 ? ' Adresse' : ' Adressen') : 'noch nicht geprüft') +
        '</small></div><span class="why-state">' + (worst ? '<span class="is-' + worst.level + '">' + Math.max(0, Math.floor((worst.validTo - Date.now()) / 86400000)) + ' Tage</span>' : ok.length ? '<span class="is-ok">gültig</span>' : '<span class="is-paused">–</span>') + '</span></div>';
    } else for (const r of sl.reasons.filter(x => x.kind === 'cert')) rows += '<div class="why-row"><i class="led led-err"></i><div><b>Zertifikat</b><small>' + esc(r.text) + '</small></div><span class="why-state"><span class="is-err">läuft ab</span></span></div>';
    /* Proxmox: Sicherungen und Speicher (nur Admins) */
    rows += hostRowsHtml(sl);
    /* RetroHub meldet seinen Zustand selbst (nur Admins) */
    rows += rhRowsHtml(sl);
    if (sl.proxy !== undefined || sl.reasons.some(r => r.kind === 'proxy')) {
      const r = sl.reasons.find(x => x.kind === 'proxy'), p = sl.proxy;
      rows += '<div class="why-row"><i class="' + (r ? 'led led-err' : p ? 'led' : 'led led-off') + '"></i><div><b>Proxy' + (isAdmin() ? ' <span class="tag tag-admin">Admin</span>' : '') + '</b><small>' +
        (r ? esc(r.text) + (r.err ? ' · ' + esc(r.err) : '') + '<br>seit ' + esc(when(r.since)) : p ? esc(hostOf(S.me.settings && S.me.settings.publicUrl || '') || 'Portal') + ' über den Proxy erreichbar' : 'keine öffentliche Adresse eingetragen') +
        '</small></div><span class="why-state">' + (r ? '<span class="is-err">gestört</span>' : p ? '<span class="is-ok">läuft</span>' : '<span class="is-paused">–</span>') + '</span></div>';
    }
    return '<section class="popover why" role="dialog" aria-labelledby="pop-warum-t"><div class="popover-grab" aria-hidden="true"></div>' +
      '<div class="why-head"><span class="orb orb-xs" aria-hidden="true"></span><div class="grow"><h3 id="pop-warum-t">' + esc(title) + '</h3><small>' + esc(sub) + '</small></div>' +
      '<button class="icon-btn" type="button" data-act="why-close" aria-label="Schließen">' + ico('x') + '</button></div>' +
      '<div class="why-list">' + (rows || '<div class="why-row"><i class="led led-off"></i><div><b>Keine Dienste</b><small>Für dich ist noch nichts freigegeben.</small></div></div>') + '</div>' +
      '<div class="why-foot"><span class="why-time">' + svg('refresh') + 'Letzte Prüfung ' + esc(S.sl ? hms(S.sl.ts) : '–') + ' · alle ' + (sl.interval || 30) + ' s</span>' +
      '<button class="btn btn-mood" type="button" data-act="recheck">' + svg('refresh') + 'Erneut prüfen</button></div>' +
      '<p class="why-note">' + svg('shield') + '<span>' + (isAdmin() ? 'Als Admin siehst du auch Zertifikate, Proxy, Sicherungen und Speicher. Mitglieder sehen nur ihre Anwendungen und Haus (KNX) – Zertifikate und Proxy erst bei Rot.'
        : 'Du siehst deine Anwendungen und Haus (KNX). Zertifikate und Proxy erscheinen nur, wenn sie dich betreffen.') + '</span></p></section>';
  }
  const agoH = t => { const h = (Date.now() - t) / 3600000; return h < 1 ? 'vor ' + Math.max(1, Math.round(h * 60)) + ' min' : h < 48 ? 'vor ' + Math.round(h) + ' h' : 'vor ' + Math.floor(h / 24) + ' Tagen'; };
  function hostItemHtml(r, title, sub) {
    return '<div class="why-item"><span class="app-dot" style="--c:#64748b">' + ico(r.kind === 'storage' || r.kind === 'disk' ? 'monitor' : 'shield') + '</span><div class="grow"><b>' + esc(title) + '</b><small>' +
      (r.paused ? 'pausiert · ' + esc(until(r.ack.until)) + ' · ' + esc(r.ack.by) + ' (' + esc(ACK_TEXT[r.ack.reason] || '') + ')' : sub) + '</small></div>' +
      (r.paused ? '<button class="btn btn-ghost btn-sm" type="button" data-act="unack" data-key="' + esc(r.key) + '">Aufheben</button>'
        : '<button class="btn btn-secondary btn-sm" type="button" data-act="ack" data-key="' + esc(r.key) + '">Quittieren …</button>') + '</div>';
  }
  function rhRowsHtml(sl) {
    return (sl.rh || []).map(x => {
      const R = sl.reasons.filter(r => r.kind === 'rh' && r.app === x.app), act = R.filter(r => !r.paused), lv = act.some(r => r.level === 'err') ? 'err' : act.length ? 'warn' : '';
      const sub = x.code === 200 ? (act.length ? act.length + (act.length === 1 ? ' Hinweis' : ' Hinweise') : 'alles in Ordnung') + (x.version ? ' · Version ' + x.version : '') + ' · abgefragt ' + agoH(x.at)
        : x.code === 404 ? 'Zustand gibt es erst ab RetroHub 10.3' : x.code === 401 || x.code === 403 ? 'Schlüssel abgelehnt' : 'keine Antwort';
      const st = lv ? '<span class="is-' + lv + '">' + act.length + (act.length === 1 ? ' Problem' : ' Probleme') + '</span>' : R.length ? '<span class="is-paused">' + R.length + ' pausiert</span>'
        : x.code === 200 ? '<span class="is-ok">in Ordnung</span>' : '<span class="is-paused">–</span>';
      return '<div class="why-row"><i class="' + (lv ? 'led led-' + lv : x.code === 200 ? 'led' : 'led led-off') + '"></i><div><b>' + esc(x.name) + ' · Zustand <span class="tag tag-admin">Admin</span></b><small>' + esc(sub) + '</small></div>' +
        '<span class="why-state">' + st + '</span>' +
        R.map(r => '<div class="why-item"><span class="app-dot" style="--c:var(--c-retro)">' + ico('game') + '</span><div class="grow"><b>' + esc(r.text.replace(/^[^:]*: /, '')) + '</b><small>' +
          (r.paused ? 'pausiert · ' + esc(until(r.ack.until)) + ' · ' + esc(r.ack.by) + ' (' + esc(ACK_TEXT[r.ack.reason] || '') + ')' : 'seit ' + esc(when(r.since))) + '</small></div>' +
          (r.paused ? '<button class="btn btn-ghost btn-sm" type="button" data-act="unack" data-key="' + esc(r.key) + '">Aufheben</button>'
            : '<button class="btn btn-secondary btn-sm" type="button" data-act="ack" data-key="' + esc(r.key) + '">Quittieren …</button>') +
          (r.check !== 'auth' ? '<a class="btn btn-ghost btn-sm" href="#/app/' + esc(encodeURIComponent(x.app)) + '/admin" data-act="why-close">Öffnen</a>' : '') + '</div>').join('') + '</div>';
    }).join('');
  }
  function hostRowsHtml(sl) {
    const h = sl.host, R = k => sl.reasons.filter(r => r.kind === k);
    if (!h && !sl.reasons.some(r => /^(backup|storage|pve)$/.test(r.kind))) return '';
    const state = (bad, okTxt) => { const act = bad.filter(r => !r.paused), lv = act.some(r => r.level === 'err') ? 'err' : act.length ? 'warn' : '';
      return { led: lv ? 'led led-' + lv : 'led', st: lv ? '<span class="is-' + lv + '">' + act.length + (act.length === 1 ? ' Problem' : ' Probleme') + '</span>' : bad.length ? '<span class="is-paused">' + bad.length + ' pausiert</span>' : '<span class="is-ok">' + okTxt + '</span>' }; };
    let out = '';
    const pv = R('pve')[0];
    if (pv) out += '<div class="why-row"><i class="led led-warn"></i><div><b>Proxmox <span class="tag tag-admin">Admin</span></b><small>' + esc(pv.text) + (pv.err ? ' · ' + esc(pv.err) : '') + '</small></div><span class="why-state"><span class="is-warn">keine Daten</span></span>' + hostItemHtml(pv, 'Proxmox', 'zuletzt Daten ' + esc(agoH(pv.since))) + '</div>';
    /* Sicherungen */
    const bk = R('backup'), bl = (h && h.backups) || [], s1 = state(bk, 'aktuell');
    const newest = bl.length ? Math.max.apply(null, bl.map(b => b.last)) : 0;
    out += '<div class="why-row"><i class="' + (bl.length || bk.length ? s1.led : 'led led-off') + '"></i><div><b>Sicherungen <span class="tag tag-admin">Admin</span></b><small>' +
      (bl.length ? bl.length + ' Maschinen · letzte ' + esc(agoH(newest)) + (bk.length ? ' · ' + bk.length + ' nicht im Plan' : ' · alle im Plan') : h ? 'keine Sicherungen sichtbar' : 'noch nicht geprüft') + '</small></div><span class="why-state">' + (bl.length || bk.length ? s1.st : '<span class="is-paused">–</span>') + '</span>' +
      bk.map(r => { const b = bl.find(x => x.key === r.vm) || {};
        return hostItemHtml(r, b.label || r.vm, r.verify === 'failed' ? 'Prüfung der letzten Sicherung fehlgeschlagen · ' + esc(agoH(r.last)) : 'letzte Sicherung ' + esc(agoH(r.last)) + ' · erwartet ' + esc(r.planText) + (r.level === 'warn' && r.errAt ? '<br>Rot ab ' + esc(when(r.errAt)) : '')); }).join('') + '</div>';
    /* Speicher */
    const sk = R('storage').concat(R('disk')), sts = (h && h.storages) || [], s2 = state(sk, 'frei'), g0 = h && h.guests && h.guests[0];
    const act = sts.filter(s => s.active), top = act.length ? act.reduce((a, b) => (a.usedPct > b.usedPct ? a : b)) : null;
    out += '<div class="why-row"><i class="' + (sts.length || sk.length ? s2.led : 'led led-off') + '"></i><div><b>Speicher <span class="tag tag-admin">Admin</span></b><small>' +
      (sts.length ? (act.length < sts.length ? act.length + ' von ' + sts.length + ' erreichbar' : sts.length + ' Speicher') + (top ? ' · vollster: ' + esc(top.id) + ' ' + Math.round(top.usedPct) + ' %' : '') +
        (g0 ? '<br>Container-Platten: vollste ' + esc(g0.label) + ' ' + Math.round(g0.usedPct) + ' %' : '') : 'noch nicht geprüft') + '</small></div><span class="why-state">' + (sts.length || sk.length ? s2.st : '<span class="is-paused">–</span>') + '</span>' +
      sk.map(r => r.kind === 'disk' ? hostItemHtml(r, ((h && h.guests || []).find(g => g.key === r.vm) || {}).label || r.vm, 'Platte zu ' + Math.round(r.usedPct) + ' % belegt · in Proxmox vergrößern (Ressourcen → Laufwerk)')
        : hostItemHtml(r, r.storage, r.usedPct != null ? Math.round(r.usedPct) + ' % belegt' : 'nicht erreichbar · aktiviert, aber nicht verfügbar')).join('') + '</div>';
    return out;
  }
  function openWhy(trigger) {
    let w = $('#pop-warum');
    if (!w) { w = document.createElement('div'); w.className = 'popover-wrap'; w.id = 'pop-warum'; document.body.appendChild(w); }
    w.innerHTML = '<div class="popover-scrim" data-act="why-close"></div>' + whyHtml(); w.hidden = false; w._trigger = trigger;
    $$('[data-act="why"]').forEach(b => b.setAttribute('aria-expanded', String(b === trigger)));
    placeWhy();
  }
  function placeWhy() {
    const w = $('#pop-warum'); if (!w || w.hidden) return;
    const pop = w.querySelector('.popover'), t = w._trigger;
    if (!pop || !t || innerWidth <= 600) return;
    const r = t.getBoundingClientRect(), wd = pop.offsetWidth, docW = root.clientWidth;
    pop.style.left = (Math.max(16, Math.min(r.right - wd, docW - wd - 16)) + scrollX) + 'px';
    pop.style.right = 'auto'; pop.style.top = (r.bottom + scrollY + 10) + 'px';
  }
  function closeWhy() { const w = $('#pop-warum'); if (w) w.hidden = true; $$('[data-act="why"]').forEach(b => b.setAttribute('aria-expanded', 'false')); }

  /* Neustart-Dialog (nur Admins, App gestört, Maschine zugeordnet) – Ablauf siehe mockup/konzept-neustart.md */
  const canRestart = a => !!a && isAdmin() && !!a.vm && !!S.sl && S.sl.reasons.some(r => r.key === 'app:' + a.id) || (!!a && isAdmin() && !!a.vm && !!(S.restart && S.restart[a.id] && !S.restart[a.id].ended));
  S.restart = {};
  function rsStepHtml(s) {
    const icon = s.state === 'run' ? '<span class="spinner" aria-hidden="true"></span>' : svg(s.state === 'bad' ? 'x' : 'check');
    const dur = s.t1 ? Math.max(1, Math.round((s.t1 - s.t0) / 1000)) : Math.round((Date.now() - s.t0) / 1000);
    return '<div class="sl-step is-' + (s.state === 'run' ? 'run' : s.state === 'bad' ? 'bad' : 'done') + '"><span class="sl-ico">' + icon + '</span><div><b>' + esc(s.title) + '</b>' + (s.sub ? '<br><small>' + esc(s.sub) + '</small>' : '') + '</div>' +
      '<small>' + (dur >= 60 ? Math.floor(dur / 60) + ':' + two(dur % 60) : dur + ' s') + '</small></div>';
  }
  function restartBody(a, j, mach) {
    const vm = (a.vm || '').replace('qemu:', 'VM ').replace('lxc:', 'CT ');
    if (!j) {
      return { title: a.name + ' neu starten?', body: '<div class="vm-line"><span class="app-icon app-icon-sm" style="--c:' + esc(a.color) + '">' + svg(appIco(a)) + '</span><div class="grow"><b>' + esc(vm + (mach ? ' · ' + mach.name : '')) + '</b><small>' +
          (mach ? (mach.status === 'running' ? 'läuft laut Proxmox' : 'Status: ' + esc(mach.status)) : 'Status wird gelesen …') + '</small></div>' + (mach ? '<span class="pill ' + (mach.status === 'running' ? 'pill-ok' : 'pill-warn') + '"><i class="led' + (mach.status === 'running' ? '' : ' led-warn') + '"></i>' + esc(mach.status === 'running' ? 'läuft' : mach.status) + '</span>' : '') + '</div>' +
          '<p>Die Maschine wird <b>sauber heruntergefahren und neu gestartet</b>. ' + esc(a.name) + ' ist dabei einige Minuten nicht erreichbar.</p>' +
          '<p class="hint">Während des Neustarts ist ' + esc(a.name) + ' automatisch pausiert (kein Rot, keine Benachrichtigung). Wird mit Name und Zeit protokolliert.</p>',
        foot: '<button class="btn btn-secondary" type="button" data-rs="close">Abbrechen</button><button class="btn btn-primary" type="button" data-rs="soft">' + svg('power') + 'Sauber neu starten</button>' };
    }
    const steps = '<div class="steps-live">' + j.steps.map(rsStepHtml).join('') + '</div>';
    if (!j.ended) return { title: a.name + ' wird neu gestartet', body: steps, foot: '<span class="hint grow">Du kannst den Dialog schließen – der Neustart läuft weiter.</span><button class="btn btn-secondary" type="button" data-rs="close">Im Hintergrund</button>' };
    if (j.phase === 'stuck') return { title: 'Maschine reagiert nicht', body: steps + '<div class="banner banner-err" style="box-shadow:none;margin-top:12px"><span class="banner-icon">' + ico('err') + '</span><div class="banner-text"><b>' + esc(j.message) + '</b></div></div>' +
        '<p style="margin-top:12px"><b>Hart neu starten</b> schaltet die Maschine aus und wieder ein – wie Strom aus/an. Nicht gespeicherte Daten in der Maschine gehen verloren.</p><label class="check"><input type="checkbox" id="rs-ok">Ich habe verstanden</label>',
      foot: '<button class="btn btn-secondary" type="button" data-rs="close">Abbrechen</button><button class="btn btn-danger" type="button" data-rs="hard" disabled>' + svg('power') + 'Hart neu starten</button>' };
    if (j.phase === 'ok') return { title: a.name + ' läuft wieder', body: steps, foot: '<button class="btn btn-primary" type="button" data-rs="close">Schließen</button>' };
    return { title: j.phase === 'svc-down' ? 'Maschine läuft, ' + a.name + ' antwortet nicht' : 'Neustart fehlgeschlagen', body: steps + '<p class="hint" style="margin-top:10px">' + esc(j.message) + '</p>',
      foot: '<button class="btn btn-secondary" type="button" data-rs="hard-ask">' + svg('power') + 'Hart neu starten …</button><button class="btn btn-primary" type="button" data-rs="close">Schließen</button>' };
  }
  async function openRestart(appId) {
    closeWhy();
    const a = getApp(appId); if (!a) return;
    const old = $('#dlg-restart'); if (old) old.remove();
    const d = document.createElement('div'); d.className = 'modal-backdrop'; d.id = 'dlg-restart';
    document.body.appendChild(d);
    let job = null, mach = null, timer = null, hardAsk = false;
    try { job = (await api('GET', '/api/admin/restart/' + encodeURIComponent(appId))).job; } catch (e) { /* egal */ }
    if (job && job.ended && Date.now() - job.ended > 60000) job = null;   /* alter Lauf: neu anbieten */
    const paint = () => {
      const v = hardAsk ? restartBody(a, Object.assign({}, job, { phase: 'stuck', message: job.message || 'Neu starten ohne Herunterfahren.' }), mach) : restartBody(a, job, mach);
      d.innerHTML = '<div class="modal" role="dialog" aria-modal="true" aria-labelledby="rs-t"><div class="modal-head"><h3 id="rs-t">' + esc(v.title) + '</h3><button class="icon-btn" type="button" data-rs="close" aria-label="Schließen">' + ico('x') + '</button></div>' +
        '<div class="modal-body stack">' + v.body + '</div><div class="modal-foot">' + v.foot + '</div></div>';
    };
    const poll = async () => {
      try { job = (await api('GET', '/api/admin/restart/' + encodeURIComponent(appId))).job; S.restart[appId] = job; } catch (e) { /* weiter */ }
      if (!d.isConnected) return;
      if (job && !job.ended) { paint(); timer = setTimeout(poll, 1500); }
      else { paint(); if (job && job.phase === 'ok') { toast(a.name + ' läuft wieder.'); refreshStatus(true); } }
    };
    paint();
    if (job && !job.ended) poll();
    else if (!job) api('GET', '/api/admin/proxmox').then(p => { mach = (p.machines || []).find(m => m.key === a.vm) || { name: '', status: p.error ? 'nicht lesbar' : 'nicht sichtbar' }; if (!job && d.isConnected) paint(); }).catch(() => {});
    const start = async hard => {
      try { job = await api('POST', '/api/admin/restart', hard ? { app: appId, mode: 'hard', confirm: true } : { app: appId }); S.restart[appId] = job; hardAsk = false; paint(); poll(); }
      catch (e) { toast(e.message, true); }
    };
    d.addEventListener('change', e => { if (e.target.id === 'rs-ok') { const b = d.querySelector('[data-rs="hard"]'); if (b) b.disabled = !e.target.checked; } });
    d.addEventListener('click', e => {
      const b = e.target.closest('[data-rs]'); if (!b && e.target !== d) return;
      const k = b ? b.dataset.rs : 'close';
      if (k === 'close') { clearTimeout(timer); d.remove(); }
      else if (k === 'soft') start(false);
      else if (k === 'hard') start(true);
      else if (k === 'hard-ask') { hardAsk = true; paint(); }
    });
  }

  /* Quittieren-Dialog */
  const ACK_TEXT = { off: 'Absichtlich aus', maint: 'Wartung', known: 'Bekanntes Problem' };
  function eveningTs() { const d = new Date(); d.setHours(22, 0, 0, 0); return d.getTime() > Date.now() ? d.getTime() : Date.now() + 3600000; }
  function openAck(key) {
    closeWhy();
    const r = S.sl && S.sl.reasons.find(x => x.key === key); if (!r) return;
    const a = r.kind === 'app' ? getApp(r.app) : null, now = Date.now();
    const name = a ? a.name : r.kind === 'rh' ? ((getApp(r.app) || {}).name || 'RetroHub') + ' · Zustand' : r.kind === 'knx' ? 'Haus (KNX)' : r.kind === 'proxy' ? 'Proxy' : r.kind === 'backup' ? 'Sicherung' : r.kind === 'storage' ? 'Speicher ' + r.storage : r.kind === 'disk' ? 'Container-Platte' : r.kind === 'pve' ? 'Proxmox' : (r.host || 'Zertifikat');
    const opt = (n, v, t, s, on) => '<label class="option"><input type="radio" name="' + n + '" value="' + v + '"' + (on ? ' checked' : '') + '>' + t + '<small>' + s + '</small></label>';
    const d = document.createElement('div'); d.className = 'modal-backdrop'; d.id = 'dlg-quittieren';
    d.innerHTML = '<div class="modal" role="dialog" aria-modal="true" aria-labelledby="dlg-q-t"><form>' +
      '<div class="modal-head"><h3 id="dlg-q-t">Störung quittieren</h3><button class="icon-btn" type="button" data-close aria-label="Schließen">' + ico('x') + '</button></div>' +
      '<div class="modal-body stack"><div class="ack-target">' + (a ? '<span class="app-icon app-icon-sm" style="--c:' + esc(a.color) + '">' + svg(appIco(a)) + '</span>' : '<span class="app-icon app-icon-sm" style="--c:var(--c-knx)">' + svg(r.kind === 'knx' ? 'chip' : 'shield') + '</span>') +
      '<div class="grow"><b>' + esc(name) + '</b><small>' + esc(r.text) + (r.since ? ' · seit ' + esc(when(r.since)) : '') + '</small></div>' +
      '<span class="pill pill-' + r.level + ' hide-mobile"><i class="led led-' + r.level + '"></i>gestört</span></div>' +
      '<div class="field"><span class="label" id="ack-g-l">Grund</span><div class="options" role="radiogroup" aria-labelledby="ack-g-l">' +
      opt('reason', 'off', 'Absichtlich aus', 'bewusst abgeschaltet') + opt('reason', 'maint', 'Wartung', 'Update, Umbau', true) + opt('reason', 'known', 'Bekanntes Problem', 'Ursache ist bekannt') + '</div></div>' +
      '<div class="field"><label class="label" for="ack-note">Notiz <span class="subtle">(optional)</span></label><input class="input" id="ack-note" maxlength="200" placeholder="z. B. Update läuft"></div>' +
      '<div class="field"><span class="label" id="ack-d-l">Dauer</span><div class="options options-4" role="radiogroup" aria-labelledby="ack-d-l">' +
      opt('duration', '1h', '1 Stunde', 'bis ' + hm(now + 3600000)) + opt('duration', 'evening', 'Bis heute Abend', 'bis ' + hm(eveningTs()), true) +
      opt('duration', '7d', '7 Tage', 'bis ' + new Date(now + 7 * 86400000).toLocaleDateString('de-DE', { day: 'numeric', month: 'numeric' })) + opt('duration', 'up', 'Bis wieder erreichbar', 'ohne festes Ende') + '</div></div>' +
      '<p class="hint">Pausiert zählt nicht für das Statuslicht (LED grau). Läuft der Dienst wieder, endet die Pause sofort. Wird mit Name und Zeit im Protokoll vermerkt.</p></div>' +
      '<div class="modal-foot"><button class="btn btn-secondary" type="button" data-close>Abbrechen</button><button class="btn btn-primary" type="submit">' + svg('check') + 'Quittieren</button></div></form></div>';
    document.body.appendChild(d);
    const close = () => d.remove();
    d.addEventListener('click', e => { if (e.target === d || e.target.closest('[data-close]')) close(); });
    d.querySelector('form').addEventListener('submit', async e => {
      e.preventDefault();
      const f = e.target, b = f.querySelector('[type=submit]'); b.disabled = true;
      try {
        S.sl = await api('POST', '/api/statuslight/ack', { key, reason: f.reason.value, duration: f.duration.value, note: $('#ack-note', f).value });
        applyMood(); paintStatus(); close(); toast(name + ' ist pausiert.');
      } catch (err) { b.disabled = false; toast(err.message, true); }
    });
    d.querySelector('input[name=reason]:checked').focus();
  }
  async function unack(key) {
    try { S.sl = await api('DELETE', '/api/statuslight/ack/' + encodeURIComponent(key)); applyMood(); paintStatus(); toast('Pause aufgehoben.'); }
    catch (e) { toast(e.message, true); }
  }

  /* ================================================================ Anmeldung */
  /* Nach der Anmeldung zurück zur Anwendung, von der Caddy umgeleitet hat (?next=…).
     Nur Ziele unter der Anmelde-Domain, sonst wäre das eine offene Weiterleitung. */
  function nextTarget(domain) {
    const raw = new URLSearchParams(location.search).get('next');
    if (!raw || !domain) return null;
    try {
      const u = new URL(raw);
      if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
      const h = u.hostname.toLowerCase();
      if ((h !== domain && !h.endsWith('.' + domain)) || h === location.hostname.toLowerCase()) return null;
      return u.href;
    } catch (e) { return null; }
  }
  function nextHost() { try { return new URL(new URLSearchParams(location.search).get('next')).host; } catch (e) { return ''; } }

  function showLogin(mode, err) {
    stopTimers(); S.me = null; closeWhy(); poolClear();
    root.setAttribute('data-mood', 'ok');
    const nh = nextHost();
    const banner = (cls, icon, b, sub) => '<div class="banner ' + cls + '"' + (cls === 'banner-err' ? ' role="alert"' : '') + '><span class="banner-icon">' + ico(icon) + '</span><div class="banner-text"><b>' + b + '</b>' + (sub ? '<div class="banner-sub">' + sub + '</div>' : '') + '</div></div>';
    $('#root').innerHTML = '<div class="auth"><header class="auth-top">' + themeBtn() + '</header><main class="auth-main">' +
      '<section class="auth-view" aria-labelledby="login-t"><div class="auth-brand"><span class="brand-logo auth-logo" aria-hidden="true">' + svg('home') + '</span>' +
      '<h1 id="login-t">HomeHub</h1><p>Melde dich mit deinem Familienkonto an.</p></div>' +
      '<form class="card auth-card" id="login-form" novalidate>' +
      (nh ? banner('banner-info', 'link', 'Anmeldung für ' + esc(nh), 'Du wirst danach dorthin zurückgeleitet.') : '') +
      (mode === 'expired' ? banner('banner-info', 'lock', 'Deine Sitzung ist abgelaufen. Bitte melde dich neu an.', 'Danach geht es dort weiter, wo du warst.') : '') +
      '<div id="login-err">' + (err ? banner('banner-err', 'err', esc(err)) : '') + '</div>' +
      '<div class="field"><label class="label" for="lu">Benutzername</label><div class="input-group">' + ico('user') + '<input class="input" id="lu" autocomplete="username" autocapitalize="off" spellcheck="false" required></div></div>' +
      '<div class="field"><label class="label" for="lp">Passwort</label><div class="input-group">' + ico('key') + '<input class="input" id="lp" type="password" autocomplete="current-password" required>' +
      '<button class="icon-btn" type="button" data-act="pw-eye" aria-label="Passwort anzeigen" title="Passwort anzeigen">' + ico('eye') + '</button></div></div>' +
      '<div class="auth-row"><span class="hint">Angemeldet bleibst du 14 Tage auf diesem Gerät.</span></div>' +
      '<button class="btn btn-primary btn-lg btn-block" type="submit">Anmelden</button>' +
      '<div class="auth-alt"><button class="btn btn-ghost btn-sm" type="button" data-act="emergency">' + svg('shield') + 'Notfallzugang für Admins</button></div></form>' +
      '<p class="auth-foot">' + esc(location.host) + ' · eine Anmeldung für alle Anwendungen</p></section></main></div>';
    const f = $('#login-form'); $('#lu').focus();
    f.addEventListener('submit', async e => {
      e.preventDefault();
      const b = f.querySelector('[type=submit]'); b.disabled = true;
      try { await api('POST', '/api/login', { username: $('#lu').value.trim(), password: $('#lp').value, app: standalone() }); await enter(); }
      catch (er) {
        b.disabled = false;
        $('#login-err').innerHTML = banner('banner-err', 'err', esc(er.message), er.status === 401 ? 'Achte auf Groß- und Kleinschreibung.' : '');
        $('#lp').classList.add('is-invalid'); $('#lp').setAttribute('aria-invalid', 'true'); $('#lp').select();
      }
    });
  }
  async function showEmergency() {
    let direct = {};
    try { direct = (await api('GET', '/api/public')).direct || {}; } catch (e) { /* ohne Liste */ }
    const rows = Object.values(direct).map(d => '<div class="list-row"><span class="row-main"><span class="row-title">' + esc(d.name) + '</span></span><code>' + esc(d.addr) + '</code>' +
      '<a class="icon-btn" href="' + esc(d.url) + '" target="_blank" rel="noopener" aria-label="' + esc(d.name) + ' direkt öffnen">' + ico('ext') + '</a></div>').join('');
    $('#root').innerHTML = '<div class="auth"><header class="auth-top">' + themeBtn() + '</header><main class="auth-main"><section class="auth-view auth-view-wide" aria-labelledby="em-t">' +
      '<button class="btn btn-ghost btn-sm" type="button" data-act="login" style="margin:0 0 10px -10px">' + svg('back') + 'Zurück zur Anmeldung</button>' +
      '<div class="auth-head"><span class="banner-icon">' + ico('shield', 'ico-l') + '</span><div><h1 id="em-t">Notfallzugang</h1><p>Nur für Admins – wenn die normale Anmeldung nicht klappt.</p></div></div>' +
      '<div class="auth-grid"><form class="card" id="em-form" novalidate><h2 class="card-title" style="margin-bottom:4px">Mit Wiederherstellungscode anmelden</h2>' +
      '<p class="card-sub" style="margin-bottom:16px">Den Code hast du bei der Installation erhalten. Danach musst du sofort ein neues Passwort setzen.</p>' +
      '<div id="em-err"></div><div class="field"><label class="label" for="ec">Wiederherstellungscode</label><input class="input code-input" id="ec" placeholder="XXXX-XXXX-XXXX-XXXX" autocomplete="off" spellcheck="false">' +
      '<span class="hint">Groß- und Kleinschreibung egal, Bindestriche optional.</span></div>' +
      '<button class="btn btn-primary btn-block" type="submit" style="margin-top:16px">Als Notfall-Admin anmelden</button>' +
      '<div class="inset"><h3>Code verloren?</h3><p class="card-sub">Öffne in Proxmox die Konsole des HomeHub-Containers und setze ein neues Passwort:</p>' +
      '<div class="cmd"><code>homehub-admin reset-password &lt;name&gt;</code><button class="icon-btn" type="button" data-act="copy" data-text="homehub-admin reset-password " aria-label="Befehl kopieren" title="Kopieren">' + ico('copy') + '</button></div></div></form>' +
      '<div class="card direct"><div class="card-head" style="margin-bottom:4px"><h2 class="card-title">Direkte Adressen der Dienste</h2><span class="pill pill-neutral">Heimnetz</span></div>' +
      (rows ? '<p class="card-sub" style="margin-bottom:8px">Falls der Proxy ausfällt, erreichst du die Dienste hierüber. Ohne gemeinsame Anmeldung – jede Anwendung fragt selbst nach.</p><div class="list">' + rows + '</div>'
        : '<p class="card-sub">Die direkten Adressen werden nur im Heimnetz angezeigt.</p>') + '</div></div></section></main></div>';
    $('#ec').focus();
    $('#em-form').addEventListener('submit', async e => {
      e.preventDefault();
      try { await api('POST', '/api/emergency', { code: $('#ec').value }); await enter(); }
      catch (er) { $('#em-err').innerHTML = '<div class="banner banner-err" role="alert" style="margin-bottom:12px"><span class="banner-icon">' + ico('err') + '</span><div class="banner-text"><b>' + esc(er.message) + '</b></div></div>'; }
    });
  }

  async function enter() {
    const me = await api('GET', '/api/me');
    const nx = me.emergency ? null : nextTarget(me.authDomain);
    if (nx) {
      /* Schleifenschutz: kam derselbe Rücksprung gerade erst, nicht erneut springen */
      let last = ''; try { last = sessionStorage.getItem('hh_next') || ''; } catch (e) { /* egal */ }
      if (!last || last.split('|')[0] !== nx || Date.now() - +last.split('|')[1] > 15000) {
        try { sessionStorage.setItem('hh_next', nx + '|' + Date.now()); } catch (e) { /* egal */ }
        location.replace(nx); return;
      }
      toast('Die Anwendung hat die Anmeldung nicht übernommen. Prüfe die Anmelde-Domain in den Einstellungen.', true);
    }
    if (location.search) history.replaceState(null, '', location.pathname + location.hash);
    S.me = me; S.sl = me.statuslight; S.status = {};
    for (const a of me.apps) S.status[a.id] = { ok: false, ms: 0, ts: 0 };
    if (me.user.role === 'Tablet' && PAGES.tablet && !/^#\/tablet/.test(location.hash)) history.replaceState(null, '', location.pathname + '#/tablet');
    applyMood(); renderShell(); route(); startTimers(); preconnectFavs();
    refreshStatus(false); loadWidgets();
  }
  async function logout() { try { await api('POST', '/api/logout'); } catch (e) { /* egal */ } location.hash = ''; showLogin(); }

  /* ================================================================ Shell */
  function navAppsHtml() {
    let h = apps().map(a => { const s = appState(a.id);
      return '<a class="nav-item" data-page="app-' + esc(a.id) + '" href="#/app/' + esc(a.id) + '" title="' + esc(a.name) + '"><span class="app-dot" style="--c:' + esc(a.color) + '">' + ico(appIco(a)) + '</span>' +
        '<span class="nav-text">' + esc(a.name) + '</span><i class="' + ledCls(s.k) + '" title="' + esc(s.text) + '"></i></a>'; }).join('');
    if (hasKnx()) {
      const r = S.sl && S.sl.reasons.find(x => x.kind === 'knx'), ok = S.sl && S.sl.knx && S.sl.knx.ok;
      h += '<a class="nav-item" data-page="haus" href="#/haus" title="Haus (KNX)"><span class="app-dot" style="--c:var(--c-knx)">' + ico('chip') + '</span><span class="nav-text">Haus (KNX)</span>' +
        '<i class="' + (r ? 'led led-err' : ok ? 'led' : 'led led-off') + '" title="' + (r ? 'Keine Verbindung' : ok ? 'Verbunden' : 'Nicht verbunden') + '"></i></a>';
      h += '<a class="nav-item nav-sub" data-page="automatik" href="#/automatik" title="Automatik"><span class="nav-icon">' + ico('timer') + '</span><span class="nav-text">Automatik</span></a>';
    }
    return h;
  }
  function tabbarHtml() {
    const f = favs().slice(0, 3).map(getApp);
    const item = (page, href, icon, label, led) => '<a class="tabbar-item" data-page="' + page + '" href="' + href + '"><span class="tabbar-icon">' + svg(icon) + (led ? '<i class="' + led + '"></i>' : '') + '</span><span>' + esc(label) + '</span></a>';
    const rest = apps().filter(a => !f.includes(a)).some(a => appState(a.id).k === 'down');
    return '<nav class="tabbar" aria-label="Schnellzugriff">' + item('uebersicht', '#/', 'grid', 'Start') +
      f.map(a => item('app-' + a.id, '#/app/' + a.id, appIco(a), a.name.replace(/-ngx$/, ''), ledCls(appState(a.id).k))).join('') +
      (hasKnx() ? item('haus', '#/haus', 'chip', 'Haus', S.sl && S.sl.reasons.some(x => x.kind === 'knx') ? 'led led-err' : 'led') : '') +
      item('mehr', '#/mehr', 'dots', 'Mehr', rest ? 'led led-down' : '') + '</nav>';
  }
  function renderShell() {
    const u = S.me.user, adm = isAdmin();
    const foot = (page, icon, text) => '<a class="nav-item" data-page="' + page + '" href="#/' + page + '" title="' + text + '"><span class="nav-icon">' + ico(icon) + '</span><span class="nav-text">' + text + '</span></a>';
    $('#root').innerHTML = '<div class="app"><aside class="sidebar" aria-label="Navigation">' +
      '<a class="brand" href="#/"><span class="brand-logo"><svg width="22" height="22"><use href="#i-home"/></svg></span><span class="brand-name">HomeHub</span></a>' +
      '<a class="nav-item" data-page="uebersicht" href="#/" title="Übersicht"><span class="nav-icon">' + ico('grid') + '</span><span class="nav-text">Übersicht</span></a>' +
      '<div class="nav-label">Anwendungen</div><div id="nav-apps" style="display:contents">' + navAppsHtml() + '</div>' +
      '<div class="sidebar-foot">' + (hasKnx() ? foot('tablet', 'tablet', 'Tablet-Ansicht') : '') + (adm || hasKnx() ? foot('protokoll', 'doc', 'Protokoll') : '') +
      (adm ? foot('benutzer', 'users', 'Benutzer und Rechte') + foot('anwendungen', 'apps', 'Anwendungen verwalten') + foot('knx', 'chip', 'KNX einrichten') : '') + foot('einstellungen', 'gear', 'Einstellungen') +
      '<div class="user"><span class="avatar" title="' + esc(u.name + ' · ' + u.role) + '">' + esc(u.initials) + '</span><span class="user-text"><b>' + esc(u.name) + '</b><small>' + esc(u.role === 'Admin' ? 'Admin' : 'Mitglied') + '</small></span>' +
      '<button class="icon-btn" type="button" data-act="logout" aria-label="Abmelden" title="Abmelden">' + ico('logout', 'ico') + '</button></div></div></aside>' +
      '<div class="main" id="main"></div></div>' + tabbarHtml();
  }
  function markNav() {
    $$('.sidebar [data-page], .tabbar [data-page]').forEach(el => {
      const on = el.dataset.page === S.page; el.classList.toggle('is-active', on);
      if (on) el.setAttribute('aria-current', 'page'); else el.removeAttribute('aria-current');
    });
  }
  function topbar(title, extra) {
    return (S.me.emergency ? '<div class="banner banner-err banner-strip" role="alert"><span class="banner-icon">' + ico('key', 'ico') + '</span><div class="banner-text"><b>Notfallmodus</b>' +
      '<div class="banner-sub">Du bist mit dem Wiederherstellungscode angemeldet. Setze ein neues Passwort.</div></div><a class="btn btn-mood" href="#/einstellungen/konto">' + svg('key') + 'Passwort setzen</a></div>' : '') +
      '<header class="topbar"><h1 class="topbar-title">' + esc(title) + '</h1>' + (extra || '') +
      '<button class="search-trigger hide-mobile" type="button" data-act="search">' + ico('search') + '<span>Suchen</span><kbd>Strg K</kbd></button>' +
      '<button class="icon-btn show-mobile" type="button" data-act="search" aria-label="Suchen">' + ico('search', 'ico') + '</button>' + themeBtn() + '</header>';
  }

  /* ================================================================ Seiten */
  const SLOTS = {};   /* data-slot="name" -> Funktion, die den Inhalt bei Statusänderung neu liefert */
  const PAGES = {};   /* weitere Seiten aus haus.js/admin.js: name -> function(main, arg) */
  function route() {
    if (!S.me) return;
    if (S.leave) { const f = S.leave; S.leave = null; try { f(); } catch (e) { /* egal */ } }
    poolHide();
    closeWhy(); document.body.classList.remove('is-focus');
    const dlg = $('#dlg-quittieren'); if (dlg) dlg.remove();
    const h = location.hash.replace(/^#\/?/, '');
    const [p, arg, ...sub] = h.split('/');
    const main = $('#main'); if (!main) return;
    const isApp = p === 'app' && !!getApp(arg);
    document.body.classList.toggle('is-app', isApp); document.documentElement.classList.toggle('is-app', isApp);
    if (p === 'app' && getApp(arg)) { S.page = 'app-' + arg; pageApp(main, getApp(arg), sub.join('/')); }
    else if (p === 'mehr') { S.page = 'mehr'; pageMore(main); }
    else if (p === 'installieren') { S.page = 'installieren'; pageInstall(main, arg); }
    else if (p === 'suche') { S.page = 'uebersicht'; pageHome(main); setTimeout(focusSearch, 50); }
    else if (p === 'warum') { S.page = 'uebersicht'; pageHome(main); setTimeout(() => { const b = $('[data-act="why"]'); if (b) openWhy(b); }, 80); }
    else if (PAGES[p]) { S.page = p; PAGES[p](main, arg); }
    else { S.page = 'uebersicht'; pageHome(main); }
    markNav(); scrollTo(0, 0);
  }

  /* ---------- Übersicht */
  function greeting() { const h = new Date().getHours(); return h < 5 ? 'Gute Nacht' : h < 11 ? 'Guten Morgen' : h < 18 ? 'Guten Tag' : 'Guten Abend'; }
  function sortHtml() {
    const f = favs(), fa = f.map(getApp), rest = apps().filter(a => !f.includes(a.id));
    const sortRow = (a, on) => '<div class="sort-row' + (on ? '' : ' is-off') + '" data-id="' + esc(a.id) + '"' + (on ? ' draggable="true"' : '') + '>' +
      '<span class="drag-handle"' + (on ? ' role="button" tabindex="0" aria-label="' + esc(a.name) + ' verschieben (Pfeiltasten)" title="Ziehen oder mit Pfeiltasten verschieben"' : ' aria-disabled="true"') + '>' + ico('drag') + '</span>' +
      '<span class="app-dot" style="--c:' + esc(a.color) + '">' + ico(appIco(a)) + '</span><span class="row-main"><span class="row-title">' + esc(a.name) + '</span><span class="row-sub">' + esc(a.role) + '</span></span>' +
      '<button class="icon-btn' + (on ? ' star' : '') + '" type="button" data-act="fav" data-id="' + esc(a.id) + '" aria-pressed="' + on + '" aria-label="' + esc(a.name) + (on ? ' aus Favoriten entfernen' : ' zu Favoriten hinzufügen') + '">' + ico(on ? 'star' : 'star-o') + '</button></div>';
    return '<div data-arrange="on"><p class="arrange-hint">' + svg('drag') + 'Am Griff ziehen oder mit den Pfeiltasten verschieben. Der Stern legt fest, was oben steht.</p>' +
      '<div class="grid-2 arrange-cols"><div class="sort-list" id="sort-favs" aria-label="Favoriten, sortierbar"><div class="sort-sep">Favoriten · Reihenfolge</div>' + fa.map(a => sortRow(a, true)).join('') + '</div>' +
      '<div class="sort-list" aria-label="Weitere Anwendungen"><div class="sort-sep">Weitere · Stern antippen zum Hinzufügen</div>' + rest.map(a => sortRow(a, false)).join('') + '</div></div></div>';
  }

  /* Anwendungen als Liste (seit 2.14.0, Entwurf 18): Favoriten zuerst, Stern und Anordnen wie bisher */
  function appRowHtml(a, isFav) {
    const s = appState(a.id);
    return '<div class="app-row' + (s.k === 'down' ? ' is-down' : '') + '" style="--c:' + esc(a.color) + '"><span class="app-icon app-icon-sm">' + svg(appIco(a)) + '</span>' +
      '<a class="app-row-link" href="#/app/' + esc(a.id) + '"><b>' + esc(a.name) + '</b><small><i class="' + ledCls(s.k) + '"></i>' + esc(s.text) + '</small></a>' +
      '<button class="icon-btn' + (isFav ? ' star' : '') + '" type="button" data-act="fav" data-id="' + esc(a.id) + '" aria-pressed="' + isFav + '" aria-label="' + esc(a.name) + (isFav ? ' aus Favoriten entfernen' : ' zu Favoriten hinzufügen') + '">' + ico(isFav ? 'star' : 'star-o') + '</button>' +
      (a.url ? '<a class="icon-btn hide-mobile" href="' + esc(a.url) + '" target="_blank" rel="noopener" aria-label="' + esc(a.name) + ' in neuem Tab öffnen">' + ico('ext') + '</a>' : '') + ico('chev', 'ico-s app-row-chev') + '</div>';
  }
  function appListHtml() {
    const f = favs(), fa = f.map(getApp).filter(Boolean), rest = apps().filter(a => !f.includes(a.id));
    if (!apps().length) return '';
    const head = '<div class="card-head"><span class="card-title">Anwendungen</span><span class="card-sub">' + apps().length + '</span><span class="grow"></span>' +
      '<button class="btn btn-ghost btn-sm" type="button" data-act="arrange" data-arrange="off">' + svg('drag') + 'Anordnen</button>' +
      '<button class="btn btn-primary btn-sm" type="button" data-act="arrange" data-arrange="on">' + svg('check') + 'Fertig</button></div>';
    return '<div class="card home-apps">' + head + sortHtml() + '<div data-arrange="off" class="app-list">' + fa.map(a => appRowHtml(a, true)).join('') + rest.map(a => appRowHtml(a, false)).join('') + '</div></div>';
  }
  function knxWidget() {
    if (!hasKnx() || !S.knx) return '';
    const d = S.knx.devices || [];
    const lights = d.filter(x => (x.type === 'light' || x.type === 'dimmer') && x.on).length;
    const th = d.filter(x => (x.type === 'thermo' || (x.type === 'sensor' && x.unit !== 'lx')) && x.cur != null && !x.stale), avg = th.length ? (th.reduce((s, x) => s + x.cur, 0) / th.length).toFixed(1).replace('.', ',') + '°' : '–';
    const bl = d.filter(x => x.type === 'blind'), open = bl.filter(x => x.pos < 50).length;
    /* Raum-Chips öffnen das Raum-Blatt (haus.js, data-k="room-sheet") */
    const rooms = (S.me.knx.rooms || []).map(r => '<span class="lamp' + (d.some(x => x.room === r.id && (x.type === 'light' || x.type === 'dimmer') && x.on) ? ' is-on' : '') + '" data-k="room-sheet" data-id="' + esc(r.id) + '" role="button" tabindex="0" aria-label="' + esc(r.name) + ': alle Geräte"><i></i>' + esc(r.name) + '</span>').join('');
    return '<a class="widget" href="#/haus"><div class="widget-head"><span class="app-icon app-icon-sm" style="--c:var(--c-knx)">' + svg('chip') + '</span><h5 class="widget-title">Haus (KNX)</h5>' + ico('chev') + '</div>' +
      '<div class="stat-grid"><div class="stat"><b>' + lights + '</b><small>Lichter an</small></div><div class="stat"><b>' + avg + '</b><small>Ø Temperatur</small></div>' +
      '<div class="stat"><b>' + (bl.length ? open + '/' + bl.length : '–') + '</b><small>Rollläden offen</small></div></div><div class="lamps">' + rooms + '</div></a>';
  }
  /* ---------- Hinweise zum Haus (seit 2.7.0): vom Server je Person, schalten nie selbst – nur ein Knopf „Ausschalten“ */
  function hintsHtml() {
    const h = (S.hints || []); if (!h.length || !hasKnx()) return '';
    const ctl = S.me.user.knx === 'control';
    return '<div class="card hints-card"><div class="card-head"><span class="card-title">Hinweise</span><span class="tag">' + h.length + '</span></div>' + h.map(x =>
      '<div class="hint-row"><span class="hint-ico">' + ico(x.ic || 'bulb') + '</span><div class="grow"><b>' + esc(x.title) + '</b><small>' + esc(x.sub || '') + '</small></div>' +
      (ctl ? (x.kind === 'away' ? '<button class="btn btn-sm btn-secondary" type="button" data-act="hint-off" data-key="' + esc(x.key) + '">Szene „Abwesend“</button>'
        : '<button class="btn btn-sm btn-secondary" type="button" data-act="hint-off" data-key="' + esc(x.key) + '">' + (x.devs.length > 1 ? 'Alle ausschalten' : 'Ausschalten') + '</button>') : '') +
      '<button class="icon-btn" type="button" data-act="hint-hide" data-key="' + esc(x.key) + '" aria-label="Hinweis für heute ausblenden" title="Für heute ausblenden">' + ico('x') + '</button></div>').join('') + '</div>';
  }
  const paintHints = () => { const el = $('[data-slot="hints"]'); if (el) el.innerHTML = hintsHtml(); };
  async function hintOff(key) {
    const x = (S.hints || []).find(h => h.key === key); if (!x) return;
    const changes = x.devs.map(id => ({ id, on: false })), via = innerWidth <= 760 ? 'Handy' : 'PC';
    S.hints = S.hints.filter(h => h !== x); paintHints();
    try {
      if (x.kind === 'away') {
        /* wie die Szene „Abwesend“: Licht aus, Rollläden ab */
        const tag = { id: Date.now().toString(36), label: 'Szene „Abwesend“' };
        if (changes.length) await api('POST', '/api/knx/set', { changes, via, tag });
        for (const id of x.blinds || []) await api('POST', '/api/knx/cmd', { id, cmd: 'down', via, tag });
        toast('„Abwesend“ ausgeführt (' + (changes.length + (x.blinds || []).length) + ' Befehle).');
      } else {
        await api('POST', '/api/knx/set', { changes, via, tag: changes.length > 1 ? { id: Date.now().toString(36), label: changes.length + ' Lichter aus (Hinweis)' } : undefined });
        toast(changes.length > 1 ? changes.length + ' Lichter ausgeschaltet.' : 'Ausgeschaltet.');
      }
    } catch (e) { toast(e.message, true); loadHints(); }
  }
  async function hintHide(key) {
    S.hints = (S.hints || []).filter(h => h.key !== key); paintHints();
    try { const r = await api('POST', '/api/hints/dismiss', { key }); S.hints = r.hints; paintHints(); } catch (e) { toast(e.message, true); }
  }
  function loadHints() { if (!hasKnx()) return Promise.resolve(); return api('GET', '/api/hints').then(r => { S.hints = r.hints || []; paintHints(); }).catch(() => {}); }
  /* ---------- Schnellzugriff (seit 2.5.0): angeheftete Geräte je Person, Licht/Steckdose schalten beim Tippen,
     Rollladen öffnet das Raum-Blatt. Anheften über den Stern im Raum-Blatt (haus.js). */
  const pinIds = () => (S.me && S.me.user && S.me.user.pins) || [];
  async function togglePin(id) {
    const cur = pinIds(), on = cur.includes(id);
    if (!on && cur.length >= 8) { toast('Höchstens 8 Geräte im Schnellzugriff. Löse zuerst eines.', true); return false; }
    try { const r = await api('PUT', '/api/me/pins', { pins: on ? cur.filter(x => x !== id) : cur.concat([id]) }); S.me.user.pins = r.pins; }
    catch (e) { toast(e.message, true); return false; }
    const el = $('[data-slot="pins"]'); if (el) el.innerHTML = SLOTS.pins();
    toast(on ? 'Aus dem Schnellzugriff gelöst.' : 'Im Schnellzugriff angeheftet.');
    return true;
  }
  function pinsHtml() {
    if (!hasKnx() || !S.knx) return '';
    const all = S.knx.devices || [], ds = pinIds().map(id => all.find(d => d.id === id)).filter(Boolean);
    if (!ds.length) return '';
    const rn = id => ((S.me.knx.rooms || []).find(r => r.id === id) || {}).name || '';
    const ctl = S.me.user.knx === 'control';
    const tiles = ds.map(d => {
      const blind = d.type === 'blind', unk = !!d.nofb, on = !blind && !!d.on;
      const st = blind ? (unk ? 'Position unbekannt' : (d.pos || 0) >= 100 ? 'zu' : (d.pos || 0) <= 0 ? 'offen' : 'zu ' + d.pos + ' %')
        : unk ? 'unbekannt' : on ? (d.type === 'dimmer' ? (d.level || 0) + ' %' : 'an') : 'aus';
      const act = blind ? 'data-k="room-sheet" data-id="' + esc(d.room) + '"' : 'data-act="pin-tap" data-id="' + esc(d.id) + '"' + (ctl ? '' : ' disabled');
      return '<button class="pin' + (on ? ' is-on' : '') + '" type="button" ' + act + ' aria-label="' + esc(d.name + ', ' + rn(d.room) + ': ' + st) + (blind ? ', Bedienung öffnen' : on ? ', ausschalten' : ', einschalten') + '">' +
        '<span class="pin-ico">' + ico(blind ? 'blind' : d.type === 'switch' ? 'power' : 'bulb') + '</span><b>' + esc(d.name) + '</b><small>' + esc(rn(d.room)) + ' · ' + esc(st) + '</small></button>';
    }).join('');
    return '<div class="section-head"><h3 class="section-title">Schnellzugriff</h3><span class="rule"></span></div><div class="pins">' + tiles + '</div>';
  }
  async function pinTap(id) {
    const d = ((S.knx && S.knx.devices) || []).find(x => x.id === id); if (!d) return;
    const on = !d.on; d.on = on;
    const el = $('[data-slot="pins"]'); if (el) el.innerHTML = SLOTS.pins();
    try { await api('POST', '/api/knx/set', { changes: [{ id, on }], via: innerWidth <= 760 ? 'Handy' : 'PC' }); }
    catch (e) { d.on = !on; if (el) el.innerHTML = SLOTS.pins(); toast(e.message, true); }
  }
  /* ---------- Zu Hause (seit 2.8.0): Anwesenheit aus der UniFi-Konsole, nur Namen */
  function presenceWidget() {
    const p = S.knx && S.knx.presence; if (!hasKnx() || !p || !p.people.length) return '';
    return '<div class="widget"><div class="widget-head"><span class="app-icon app-icon-sm" style="--c:var(--c-knx)">' + svg('users') + '</span><h5 class="widget-title">Zu Hause</h5></div><div class="pres-list">' +
      p.people.map(x => '<span class="pres' + (x.home ? ' is-home' : '') + '"><i class="led' + (x.home ? '' : ' led-off') + '"></i>' + esc(x.name) + (x.home ? '' : '<small>weg seit ' + esc(hm(x.since)) + '</small>') + '</span>').join('') + '</div>' +
      (p.ok === false ? '<p class="widget-note">UniFi gerade nicht erreichbar – letzter Stand.</p>' : '') + '</div>';
  }
  /* ---------- Temperaturen (seit 2.4.0): Fühler mit °C je Raum, nur anzeigen; Klick öffnet das Raum-Blatt */
  function tempWidget() {
    if (!hasKnx() || !S.knx) return '';
    const d = (S.knx.devices || []).filter(x => x.type === 'sensor' && x.unit !== 'lx');
    if (!d.length) return '';
    const rooms = S.me.knx.rooms || [], fmt1 = v => Number(v).toFixed(1).replace('.', ',');
    const rows = rooms.map(r => [r, d.filter(x => x.room === r.id)]).filter(x => x[1].length).map(([r, ds]) => {
      const t = ds.find(x => x.cur != null && !x.stale) || ds[0];
      const ok = t.cur != null && !t.stale;
      return '<div class="temp-row" data-k="room-sheet" data-id="' + esc(r.id) + '" role="button" tabindex="0" aria-label="' + esc(r.name) + ': alle Geräte"><span class="temp-room">' + esc(r.name) + '</span>' +
        '<b class="temp-val' + (ok ? '' : ' is-stale') + '">' + (ok ? fmt1(t.cur) + ' °C' : '–') + '</b><small>' + (ok ? (t.setpoint != null ? 'Soll ' + fmt1(t.setpoint) : '') : t.cur == null ? 'keine Antwort' : 'veraltet') + '</small></div>';
    }).join('');
    return '<div class="widget widget-temps"><div class="widget-head"><span class="app-icon app-icon-sm" style="--c:var(--c-knx)">' + svg('thermo') + '</span><h5 class="widget-title">Temperaturen</h5></div><div class="temp-grid">' + rows + '</div></div>';
  }
  /* ---------- RetroHub-Kachel (Daten vom Server aus /api/portal/summary, Cover über /api/apps/<id>/cover/<spiel>) */
  const RH_GRAD = ['#2a5b9e,#5aa0d8', '#7a3e8e,#c76fa8', '#145c48,#2fa37a', '#8e4a1e,#d8913f'];
  const rhWhen = ts => {
    if (!ts) return '';
    if (isToday(ts)) return 'heute, ' + hm(ts);
    const d = new Date(ts), y = new Date(); y.setDate(y.getDate() - 1);
    if (d.toDateString() === y.toDateString()) return 'gestern';
    if (Date.now() - ts < 6 * 86400e3) return d.toLocaleDateString('de-DE', { weekday: 'short' }).replace('.', '');
    return d.toLocaleDateString('de-DE', { day: 'numeric', month: 'numeric' });
  };
  /* Offene Zeit-Anfragen (RetroHub ab 10.3) – entschieden wird in RetroHub auf der Seite „Anfragen“ */
  function rhAskBtns(a, r) {
    const more = '<a class="btn btn-' + (r.ctrl ? 'ghost' : 'primary') + ' btn-sm" href="#/app/' + esc(encodeURIComponent(a.id)) + '/anfragen">' + (r.ctrl ? 'Mehr …' : 'Entscheiden') + '</a>';
    if (!r.ctrl) return more;
    const b = (d, label, cls) => '<button class="btn ' + cls + ' btn-sm" type="button" data-act="rh-decide" data-app="' + esc(a.id) + '" data-id="' + esc(r.id) + '" data-d="' + d + '" data-m="' + (+r.minutes || 15) + '">' + label + '</button>';
    return '<div class="rh-ask-btns">' + b('approve', 'Ja, ' + (+r.minutes || 15) + ' Min.', 'btn-primary') + b('deny', 'Nein', 'btn-secondary') + more + '</div>';
  }
  function rhAskHtml(a, skip) {
    const list = ((S.sl && S.sl.rhReq) || []).filter(r => r.app === a.id && !(skip && skip.includes(r.child)));
    return list.map(r => '<div class="rh-ask"><span class="rh-ask-av" aria-hidden="true">' + esc((r.child || '?').slice(0, 1).toUpperCase()) + '</span><div class="grow"><b>' + esc(r.text) + '</b><small>' + esc(agoH(r.at)) + '</small></div>' +
      rhAskBtns(a, r) + '</div>').join('');
  }
  /* Spielzeit der Kinder (RetroHub ≥ 10.4): Eltern sehen ihre Kinder, Admins alle */
  function rhKidsHtml(a, r) {
    const asks = (S.sl && S.sl.rhReq) || [], dur = m => m < 60 ? m + ' Min.' : Math.floor(m / 60) + ' Std.' + (m % 60 ? ' ' + (m % 60) + ' Min.' : '');
    return '<div class="kicker">Spielzeit heute</div><div class="rh-kids">' + r.kids.map(k => {
      const lim = k.limitMin > 0, pct = lim ? Math.min(100, Math.round(k.usedMin / k.limitMin * 100)) : 0, q = asks.find(x => x.app === a.id && x.child === k.display);
      const st = k.reason === 'lock' ? '🌙 Schlafenszeit · gesperrt bis ' + k.lockUntil
        : k.playing ? '<i class="led" aria-hidden="true"></i>spielt gerade' + (k.playing.title ? ' ' + esc(k.playing.title) : '') + (k.remainingMin != null ? ' · noch ' + k.remainingMin + ' Min.' : '')
        : !k.allowed && k.reason === 'window' ? 'außerhalb der Spielzeit' + (k.windowFrom ? ' (' + esc(k.windowFrom) + '–' + esc(k.windowTo) + ' Uhr)' : '')
        : !k.allowed ? 'Zeit für heute vorbei' : lim ? 'noch ' + (k.remainingMin != null ? k.remainingMin : k.limitMin - k.usedMin) + ' Min.' : 'keine Grenze eingestellt';
      return '<div class="rh-kid"><span class="rh-ask-av" aria-hidden="true"' + (k.color ? ' style="background:' + esc(k.color) + '"' : '') + '>' + esc(k.display.slice(0, 1).toUpperCase()) + '</span><div class="grow">' +
        '<div class="rh-kid-name"><b>' + esc(k.display) + '</b> <small>· ' + (lim ? k.usedMin + ' / ' + k.limitMin + ' Min.' : dur(k.usedMin)) + '</small></div>' +
        (lim ? '<div class="progress' + (!k.allowed ? ' is-full' : '') + '" style="--c:var(--c-retro);--val:' + pct + '%" role="img" aria-label="' + k.usedMin + ' von ' + k.limitMin + ' Minuten"><i></i></div>' : '') +
        '<small class="rh-kid-st">' + st + '</small>' +
        (q ? '<div class="rh-ask rh-ask-in"><div class="grow"><b>' + esc(q.reason === 'window' ? 'bittet um ' + q.minutes + ' Min. Ausnahme' : 'möchte ' + q.minutes + ' Min. länger') + '</b><small>' + esc(agoH(q.at)) + '</small></div>' + rhAskBtns(a, q) + '</div>' : '') +
        '</div></div>';
    }).join('') + '</div>' + (r.ctrl ? '<div class="rh-lock-row">' + rhLockHtml(a, r) + '</div>' : '');
  }
  function rhLockHtml(a, r) {
    if (!r.ctrl || !r.kids || !r.kids.length) return '';
    if (r.lock) return '<button class="btn btn-secondary btn-sm" type="button" data-act="rh-unlock" data-app="' + esc(a.id) + '">Sperre aufheben</button>';
    const d = new Date(), now = d.getHours() * 60 + d.getMinutes(), hhmm = m => String(Math.floor(m / 60) % 24).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
    const opts = [];
    if (((420 - now + 1440) % 1440 || 1440) <= 960) opts.push([now < 420 ? 'Bis heute 07:00' : 'Bis morgen 07:00', '07:00']);
    opts.push(['Für 1 Stunde', hhmm(now + 60)]);
    if (now < 1199) opts.push(['Bis heute 20:00', '20:00']);
    return '<button class="btn btn-secondary btn-sm" type="button" data-act="rh-lock-menu" aria-expanded="false" aria-controls="rh-lm-' + esc(a.id) + '">Jetzt sperren …</button>' +
      '<div class="rh-lock-menu" id="rh-lm-' + esc(a.id) + '" hidden role="group" aria-label="RetroHub sperren">' + opts.map(o => '<button class="btn btn-ghost btn-sm" type="button" data-act="rh-lock" data-app="' + esc(a.id) + '" data-until="' + o[1] + '">' + o[0] + '</button>').join('') + '</div>';
  }
  async function rhDecide(el) {
    $$('[data-act="rh-decide"][data-id="' + el.dataset.id + '"]').forEach(b => { b.disabled = true; });
    try { const r = await api('POST', '/api/rh/decide', { app: el.dataset.app, id: el.dataset.id, decision: el.dataset.d, minutes: +el.dataset.m }); toast(r.text + '.'); }
    catch (err) { toast(err.message, true); }
    loadWidgets();
  }
  async function rhLock(app, until) {
    try { await api('POST', '/api/rh/lock', { app, until }); toast(until ? 'Gesperrt bis ' + until + ' Uhr.' : 'Sperre aufgehoben.'); }
    catch (err) { toast(err.message, true); }
    loadWidgets();
  }
  function rhWidgetHtml(a, w) {
    const id = encodeURIComponent(a.id);
    const kids = w.rh && Array.isArray(w.rh.kids) && w.rh.kids.length ? w.rh.kids : null;
    const head = '<div class="widget-head"><span class="app-icon app-icon-sm" style="--c:var(--c-retro)">' + svg('game') + '</span><h5 class="widget-title">' + esc(a.name) + '</h5>' +
'<a class="icon-btn" href="#/app/' + esc(id) + '" aria-label="' + esc(a.name) + ' öffnen">' + ico('chev') + '</a></div>' + rhAskHtml(a, kids ? kids.map(k => k.display) : null);
    if (w.error) return '<div class="widget">' + head + '<p class="subtle">' + esc(w.error) + '</p></div>';
    if (w.rhNone || !w.rh) return '<div class="widget">' + head + '<p class="subtle">Noch nicht gespielt</p><a class="link" href="#/app/' + esc(id) + '">' + esc(a.name) + ' öffnen ›</a></div>';
    const r = w.rh, games = (r.last || []).filter(g => g && /^\d{1,12}$/.test(g.id));
    const poster = (g, sm) => '<span class="poster' + (sm ? ' poster-sm' : '') + '" aria-hidden="true" style="background:linear-gradient(135deg,' + RH_GRAD[+g.id % RH_GRAD.length] + ')">' +
      (g.cover ? '<img data-cover alt="" loading="lazy" decoding="async" src="/api/apps/' + esc(id) + '/cover/' + g.id + '?v=' + esc(encodeURIComponent(g.cover)) + '">' : '') + '</span>';
    const sub = g => esc([g.system, rhWhen(g.at)].filter(Boolean).join(' · '));
    const href = g => '#/app/' + esc(id) + '/play/' + g.id;
    let h = '<div class="widget">' + head;
    const t = r.time;
    if (t) {
      const none = !t.allowed || (t.limitMin > 0 && t.remainingMin <= 0);
      const pct = t.limitMin > 0 ? Math.min(100, Math.round(t.usedMin / t.limitMin * 100)) : (none ? 100 : 0);
      h += '<div class="kicker">Spielzeit heute</div><div class="progress" style="--c:var(--c-retro);--val:' + pct + '%"><i></i></div><div class="progress-label"><span>' +
        (none ? 'Heute keine Spielzeit mehr' : 'noch ' + (+t.remainingMin || 0) + (t.remainingMin === 1 ? ' Minute' : ' Minuten')) + '</span><span>' + (+t.usedMin || 0) + (t.limitMin > 0 ? ' von ' + (+t.limitMin) : '') + ' Min.</span></div>';
    } else if (kids) {
      h += rhKidsHtml(a, r);
    } else {
      h += '<div class="stat-grid"><div class="stat"><b>' + (+r.games || 0) + '</b><small>Spiele</small></div><div class="stat"><b>' + (+r.playing || 0) + '</b><small>spielt gerade</small></div>' +
        '<div class="stat"><b>' + (+r.rooms || 0) + '</b><small>Netplay-Räume</small></div></div>';
    }
    /* RetroHub ≥ 9.7: häufig gespielte Spiele dieser Woche */
    const dur = m => m < 60 ? m + ' Min.' : Math.floor(m / 60) + ' Std.' + (m % 60 ? ' ' + (m % 60) + ' Min.' : '');
    const top = (r.week && Array.isArray(r.week.top) ? r.week.top : []).filter(g => g && /^\d{1,12}$/.test(g.id));
    const weekHtml = top.length ? '<div class="kicker" style="margin-top:12px">Diese Woche häufig gespielt</div><div class="list list-dense">' + top.map(g => '<a class="list-row media-link" href="' + href(g) + '">' + poster(g, true) +
      '<span class="row-main"><span class="row-title">' + esc(g.title) + '</span><span class="row-sub">' + esc(dur(+g.min || 0)) + '</span></span></a>').join('') + '</div>' : '';
    if (!games.length) return h + '<div class="kicker" style="margin-top:12px">Zuletzt gespielt</div><p class="subtle">Noch nicht gespielt</p>' + weekHtml + '</div>';
    const g0 = games[0];
    h += '<div class="kicker" style="margin-top:12px">Zuletzt gespielt</div><a class="media media-link" href="' + href(g0) + '">' + poster(g0) + '<div><b>' + esc(g0.title) + '</b><small>' + sub(g0) + '</small><br><small class="rh-continue">Weiterspielen ›</small></div></a>';
    if (games.length > 1) h += '<div class="list list-dense">' + games.slice(1, 3).map(g => '<a class="list-row media-link" href="' + href(g) + '">' + poster(g, true) +
      '<span class="row-main"><span class="row-title">' + esc(g.title) + '</span><span class="row-sub">' + sub(g) + '</span></span></a>').join('') + '</div>';
    return h + weekHtml + '</div>';
  }
  function appWidgets() {
    return apps().map(a => {
      const w = S.widgets[a.id]; if (!w) return '';
      if (a.api && a.api.type === 'retrohub') return rhWidgetHtml(a, w);
      const head = (t) => '<div class="widget-head"><span class="app-icon app-icon-sm" style="--c:' + esc(a.color) + '">' + svg(appIco(a)) + '</span><h5 class="widget-title">' + esc(t) + '</h5>' +
        '<a class="icon-btn" href="#/app/' + esc(a.id) + '" aria-label="' + esc(a.name) + ' öffnen">' + ico('chev') + '</a></div>';
      if (w.error) return '<div class="widget">' + head(a.name) + '<p class="subtle">' + esc(w.error) + '</p></div>';
      if (w.cont || w.latest) {
        const c = (w.cont || [])[0];
        return '<div class="widget">' + head(a.name) + (c ? '<div class="kicker">Weiterschauen</div><div class="media"><span class="poster" aria-hidden="true"></span><div><b>' + esc(c[0]) + '</b></div></div>' +
          '<div class="progress" style="--c:' + esc(a.color) + ';--val:' + (+c[1] || 0) + '%"><i></i></div><div class="progress-label"><span>Fortschritt</span><span>' + (+c[1] || 0) + ' %</span></div>' : '') +
          ((w.latest || []).length ? '<div class="kicker"' + (c ? ' style="margin-top:12px"' : '') + '>Neu hinzugefügt</div><div class="list list-dense">' + w.latest.slice(0, 3).map(n => '<div class="list-row"><span class="row-main"><span class="row-title">' + esc(n) + '</span></span></div>').join('') + '</div>' : '') + '</div>';
      }
      if (w.docs) {
        return '<div class="widget">' + head('Paperless') + (w.stat ? '<div class="stat-grid"><div class="stat"><b>' + esc(w.stat.total) + '</b><small>Dokumente</small></div><div class="stat"><b>' + esc(w.stat.inbox) + '</b><small>Posteingang</small></div><div class="stat"><b>' + esc(w.stat.week) + '</b><small>diese Woche</small></div></div>' : '') +
          '<div class="kicker" style="margin-top:12px">Neue Dokumente</div><div class="list list-dense">' + w.docs.slice(0, 3).map(d => '<div class="list-row"><span class="doc-icon"><svg width="16" height="16"><use href="#i-doc"/></svg></span><span class="row-main"><span class="row-title">' + esc(d[0]) + '</span><span class="row-sub">' + esc(d[1]) + ' · ' + esc(d[2]) + '</span></span></div>').join('') + '</div></div>';
      }
      return '';
    }).join('');
  }
  Object.assign(SLOTS, {
    banners: () => bannersHtml({ active: false }), mood: statusCardHtml, favs: appListHtml, rest: () => '', pins: pinsHtml, hints: hintsHtml,
    haus: knxWidget, temps: tempWidget, pres: presenceWidget,
    widgets: appWidgets,
    appstatus: () => { const a = getApp(S.page.slice(4)); if (!a) return ''; const s = appState(a.id); return '<span class="' + pillCls(s.k) + '"><i class="' + ledCls(s.k) + '"></i>' + esc(s.text) + '</span>'; },
    more: moreHtml
  });
  function pageHome(main) {
    const u = S.me.user, n = apps().length;
    const date = new Date().toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' });
    main.innerHTML = topbar('Übersicht') + '<main class="content">' +
      '<div data-slot="banners" style="display:contents">' + bannersHtml({ active: false }) + '</div>' +
      '<div id="install-slot" style="display:contents">' + installHtml() + '</div>' +
      '<section class="hero"><div><h2>' + greeting() + ', ' + esc(u.name.split(' ')[0]) + '</h2><p>' + esc(date) + ' · ' + hm(Date.now()) + ' · ' + n + (n === 1 ? ' Anwendung' : ' Anwendungen') + ' für dich freigegeben</p></div></section>' +
      '<div data-slot="mood">' + statusCardHtml() + '</div>' +
      '<div class="search-wrap"><label class="big-search">' + svg('search').replace('<svg>', '<svg width="20" height="20">') +
      '<input type="search" id="big-search" placeholder="Suche in Anwendungen, Dokumenten und Medien" aria-label="Suche in Anwendungen, Dokumenten und Medien" autocomplete="off" aria-controls="search-pop" aria-expanded="false">' +
      '<kbd class="hide-mobile">Strg K</kbd></label><div class="search-pop" id="search-pop" role="listbox" hidden></div></div>' +
      '<div data-slot="hints" class="hints-slot">' + hintsHtml() + '</div>' +
      '<div class="home-row home-row-1"><section class="home-pins" data-slot="pins">' + pinsHtml() + '</section><div class="home-haus" data-slot="haus">' + knxWidget() + '</div></div>' +
      '<div class="home-row home-row-2"><section id="favoriten" data-slot="favs">' + appListHtml() + '</section><div data-slot="temps">' + tempWidget() + '</div><div data-slot="pres">' + presenceWidget() + '</div></div>' +
      '<section class="section home-more"><div class="section-head"><h3 class="section-title">Aus den Anwendungen</h3><span class="rule"></span></div><div class="widgets" data-slot="widgets">' + SLOTS.widgets() + '</div></section>' +
      '</main>';
    bindSearch();
  }

  /* ---------- Geöffnete App */
  /* Unterseite der eingebetteten App: nur RetroHub-Spieldetail (#/app/<id>/play/<spiel> -> <url>#play/<spiel>) */
  const deepUrl = (a, sub) => a.api && a.api.type === 'retrohub' && /^(play\/\d{1,12}|anfragen|admin|profil)$/.test(sub || '') ? a.url.split('#')[0] + '#' + sub : '';
  function pageApp(main, a, sub) {
    addRecent(a.id);
    const s = appState(a.id), host = hostOf(a.url);
    main.innerHTML = topbar('').replace(/<header class="topbar">[\s\S]*<\/header>/, '') +
      '<header class="topbar apphead" style="--c:' + esc(a.color) + '"><span class="app-icon app-icon-sm" aria-hidden="true">' + svg(appIco(a)) + '</span>' +
      '<div class="apphead-title"><h1 class="topbar-title">' + esc(a.name) + '</h1><span data-slot="appstatus">' + SLOTS.appstatus() + '</span></div>' +
      (host ? '<span class="apphead-url">' + ico('link') + '<span>' + esc(host) + '</span></span>' : '') + '<span class="vsep hide-mobile" aria-hidden="true"></span>' +
      '<button class="icon-btn" type="button" data-act="reload" aria-label="Anwendung neu laden" title="Neu laden">' + ico('refresh', 'ico') + '</button>' +
      (a.url ? '<a class="icon-btn" href="' + esc(a.url) + '" target="_blank" rel="noopener" aria-label="In neuem Tab öffnen" title="In neuem Tab öffnen">' + ico('ext', 'ico') + '</a>' : '') +
      '<button class="icon-btn hide-mobile" type="button" data-act="focus" aria-pressed="false" aria-label="Seitenleiste ausblenden (Vollbild)" title="Vollbild – Seitenleiste ausblenden">' + ico('expand', 'ico') + '</button>' +
      themeBtn('hide-mobile') + '</header>' +
      '<main class="content content-app"><div class="frame" id="frame" style="--c:' + esc(a.color) + '" role="region" aria-label="Eingebettete Anwendung">' + frameInner(a, s, true) + '</div></main>';
    if ($('#frame .frame-slot')) poolShow(a, undefined, deepUrl(a, sub)); else poolHide();
  }
  function frameInner(a, s, pooled) {
    const icon = (badge, cls) => '<div class="state-icon ' + cls + '"><span class="app-icon app-icon-lg">' + svg(appIco(a)) + '</span><span class="badge-ico">' + svg(badge) + '</span></div>';
    const ext = a.url ? '<a class="btn btn-secondary" href="' + esc(a.url) + '" target="_blank" rel="noopener">' + svg('ext') + 'In neuem Tab öffnen</a>' : '';
    if (!a.url) return '<div class="state">' + icon('info', 'is-ext') + '<h2>Keine Adresse hinterlegt</h2><p>Ein Admin kann unter „Anwendungen verwalten“ die Adresse von ' + esc(a.name) + ' eintragen.</p></div>';
    if (s.k === 'down') {
      return '<div class="state state-down">' + icon('warn', 'is-down') + '<span class="pill pill-down"><i class="led led-down"></i>' + esc(s.text) + '</span>' +
        '<h2>' + esc(a.name) + ' antwortet nicht</h2><p>Das Portal prüft alle 30 Sekunden erneut. Hängt nur der Proxy, hilft im Heimnetz die direkte Adresse.</p>' +
        '<div class="row"><button class="btn btn-mood" type="button" data-act="recheck">' + svg('refresh') + 'Erneut prüfen</button>' +
        (canRestart(a) ? '<button class="btn btn-secondary" type="button" data-act="restart" data-app="' + esc(a.id) + '">' + svg('power') + 'Neu starten …</button>' : '') +
        '<button class="btn btn-secondary" type="button" data-act="force">Trotzdem laden</button>' + ext + '</div>' +
        '<div class="facts">' + (a.upstream ? '<span>direkt: <code>' + esc(a.upstream.replace(/^https?:\/\//, '')) + '</code></span>' : '') + '<span>' + ico('link') + esc(hostOf(a.url)) + '</span></div></div>';
    }
    const noFrame = a.noFrame || (S.status[a.id] && S.status[a.id].noFrame);
    if (!a.embed || noFrame) {
      return '<div class="state">' + icon('ext', 'is-ext') + '<h2>' + esc(a.name) + ' öffnet in einem neuen Tab</h2><p>' +
        (noFrame ? esc(hostOf(a.url)) + ' verbietet die Anzeige in anderen Seiten (X-Frame-Options). Das lässt sich nur bei Diensten im eigenen Netz über den Proxy ändern.'
          : 'Diese Anwendung ist ohne Einbettung eingetragen (z. B. wegen der Anmeldung). Du bleibst trotzdem angemeldet.') + '</p>' +
        '<div class="row"><a class="btn btn-primary" href="' + esc(a.url) + '" target="_blank" rel="noopener">' + svg('ext') + esc(a.name) + ' öffnen</a></div></div>';
    }
    if (pooled) return '<div class="frame-slot" data-app="' + esc(a.id) + '"></div>';
    return '<iframe src="' + esc(a.url) + '" title="' + esc(a.name) + '" allow="fullscreen; clipboard-read; clipboard-write; autoplay"></iframe>' +
      '<div class="load" role="status" aria-busy="true"><div class="load-msg"><span class="spinner" aria-hidden="true"></span><div><b>' + esc(a.name) + ' wird geladen …</b>' +
      '<small>Dauert es lange? <a class="link" href="' + esc(a.url) + '" target="_blank" rel="noopener">In neuem Tab öffnen</a></small></div></div></div>';
  }
  function hookFrame(a) {
    const f = $('#frame iframe'), l = $('#frame .load'); if (!f || !l) return;
    f.addEventListener('load', () => l.remove(), { once: true });
    setTimeout(() => { if (l.isConnected) l.querySelector('b').textContent = a.name + ' lädt noch …'; }, 8000);
  }
  function reloadFrame(force) {
    const a = getApp(S.page.slice(4)); if (!a) return;
    const s = force ? { k: 'ok' } : appState(a.id);
    $('#frame').innerHTML = frameInner(a, s, true);
    /* „Neu laden“: Rahmen neu erzeugen · „Trotzdem laden“ (gestört): vorhandenen Rahmen weiter nutzen */
    if ($('#frame .frame-slot')) poolShow(a, force ? undefined : false, deepUrl(a, location.hash.replace(/^#\/?/, '').split('/').slice(2).join('/'))); else poolHide();
  }

  /* ---------- Rahmen offen halten: zuletzt genutzte Apps bleiben geladen (PC 3, Handy 2).
     Ein iFrame lädt neu, sobald er im Dokument verschoben wird. Deshalb liegen alle Rahmen in einer
     festen Ebene (#frame-pool) über dem Platzhalter der App-Seite und werden nur ein-/ausgeblendet. */
  const POOL = { el: null, load: null, frames: new Map(), cur: null, ro: null };
  const poolMax = () => (innerWidth <= 600 ? 2 : 3);
  function poolEl() {
    if (!POOL.el) {
      const d = document.createElement('div'); d.id = 'frame-pool'; d.className = 'frame-pool'; d.hidden = true;
      d.innerHTML = '<div class="load" role="status" aria-busy="true" hidden><div class="load-msg"><span class="spinner" aria-hidden="true"></span><div><b></b><small>Dauert es lange? <a class="link" target="_blank" rel="noopener">In neuem Tab öffnen</a></small></div></div></div>';
      document.body.appendChild(d); POOL.el = d; POOL.load = d.querySelector('.load');
      addEventListener('resize', placePool);
    }
    return POOL.el;
  }
  function poolLoading(e, a) {
    const l = POOL.load; l.hidden = e.loaded;
    if (!e.loaded) { l.querySelector('b').textContent = a.name + ' wird geladen …'; l.querySelector('a').href = a.url; clearTimeout(e.slow); e.slow = setTimeout(() => { if (!e.loaded && POOL.cur === a.id) l.querySelector('b').textContent = a.name + ' lädt noch …'; }, 8000); }
  }
  function poolShow(a, keep, deep) {
    poolEl();
    let e = POOL.frames.get(a.id);
    if (e && (e.url !== a.url || keep === false)) { e.f.remove(); POOL.frames.delete(a.id); e = null; }
    /* Sprungziel (z. B. #play/21) im offenen Rahmen: nur der Hash wechselt, die App lädt nicht neu */
    if (e && deep) e.f.src = deep;
    if (!e) {
      const f = document.createElement('iframe');
      f.title = a.name; f.allow = 'fullscreen; clipboard-read; clipboard-write; autoplay';
      e = { f, url: a.url, loaded: false };
      f.addEventListener('load', () => { e.loaded = true; if (POOL.cur === a.id) POOL.load.hidden = true; });
      f.src = deep || a.url; POOL.el.appendChild(f); POOL.frames.set(a.id, e);
    }
    e.ts = Date.now(); POOL.cur = a.id;
    for (const [id, x] of POOL.frames) x.f.hidden = id !== a.id;
    /* älteste über der Grenze entfernen */
    [...POOL.frames.entries()].sort((x, y) => y[1].ts - x[1].ts).slice(poolMax()).forEach(([id, x]) => { x.f.remove(); POOL.frames.delete(id); });
    poolLoading(e, a);
    POOL.el.hidden = false; placePool();
    const slot = $('#frame');
    if (POOL.ro) POOL.ro.disconnect();
    if (slot && window.ResizeObserver) { POOL.ro = new ResizeObserver(placePool); POOL.ro.observe(slot); }
  }
  function placePool() {
    if (!POOL.el || POOL.el.hidden) return;
    const slot = $('#frame'); if (!slot) { poolHide(); return; }
    /* Ebene liegt absolut im Dokument (nicht fixed): scrollt iOS beim Öffnen der Tastatur die Seite, wandert sie mit, statt zu springen */
    const r = slot.getBoundingClientRect();
    Object.assign(POOL.el.style, { left: r.left + scrollX + 'px', top: r.top + scrollY + 'px', width: r.width + 'px', height: r.height + 'px' });
  }
  function poolHide() { if (POOL.el) POOL.el.hidden = true; POOL.cur = null; if (POOL.ro) { POOL.ro.disconnect(); POOL.ro = null; } }
  function poolClear() { poolHide(); for (const x of POOL.frames.values()) x.f.remove(); POOL.frames.clear(); }
  /* Vorab verbinden zu den Favoriten (schnellerer erster Aufruf) */
  function preconnectFavs() {
    for (const id of favs()) { const a = getApp(id); if (!a || !a.url || !a.embed) continue;
      let o; try { o = new URL(a.url).origin; } catch (e) { continue; }
      if (!document.querySelector('link[rel=preconnect][href="' + o + '"]')) { const l = document.createElement('link'); l.rel = 'preconnect'; l.href = o; l.crossOrigin = ''; document.head.appendChild(l); } }
  }

  /* ---------- Mehr (Handy) */
  function moreHtml() {
    const f = favs().slice(0, 3);
    const row = (href, dot, title, sub, led) => '<a class="list-row" href="' + href + '">' + dot + '<span class="row-main"><span class="row-title">' + esc(title) + '</span>' + (sub ? '<span class="row-sub">' + esc(sub) + '</span>' : '') + '</span>' + (led ? '<i class="' + led + '"></i>' : '') + ico('chev') + '</a>';
    const rest = apps().filter(a => !f.includes(a.id));
    const adm = [['tablet', 'tablet', 'Tablet-Ansicht', hasKnx()], ['automatik', 'timer', 'Automatik', hasKnx()], ['protokoll', 'doc', 'Protokoll', isAdmin() || hasKnx()], ['benutzer', 'users', 'Benutzer und Rechte', isAdmin()], ['anwendungen', 'apps', 'Anwendungen verwalten', isAdmin()], ['knx', 'chip', 'KNX einrichten', isAdmin()], ['einstellungen', 'gear', 'Einstellungen', true]].filter(x => x[3]);
    return (rest.length ? '<section class="section"><div class="section-head"><h3 class="section-title">Weitere Anwendungen</h3><span class="rule"></span></div><div class="card"><div class="list">' +
      rest.map(a => { const s = appState(a.id); return row('#/app/' + a.id, '<span class="app-dot" style="--c:' + esc(a.color) + '">' + ico(appIco(a)) + '</span>', a.name, s.text, ledCls(s.k)); }).join('') + '</div></div></section>' : '') +
      '<section class="section"><div class="section-head"><h3 class="section-title">Verwaltung</h3><span class="rule"></span></div><div class="card"><div class="list">' +
      adm.map(x => row('#/' + x[0], '<span class="nav-icon">' + ico(x[1]) + '</span>', x[2])).join('') +
      (standalone() ? '' : row('#/installieren', '<span class="nav-icon">' + ico('install') + '</span>', 'App installieren', 'Symbol auf dem Home-Bildschirm')) +
      '<button class="list-row" type="button" data-act="logout" style="width:100%;text-align:left">' + '<span class="nav-icon">' + ico('logout') + '</span><span class="row-main"><span class="row-title">Abmelden</span><span class="row-sub">' + esc(S.me.user.name) + '</span></span></button></div></div></section>';
  }
  function pageInstall(main, arg) {
    const tab = ['ios', 'android', 'pc'].includes(arg) ? arg : (isIOS ? 'ios' : /Android/.test(navigator.userAgent) ? 'android' : 'pc');
    const h = esc(location.host);
    const steps = {
      ios: ['In <b>Safari</b> ' + h + ' öffnen und unten auf <b>Teilen</b> tippen (Quadrat mit Pfeil).', 'Im Teilen-Menü nach unten wischen und <b>Zum Home-Bildschirm</b> wählen.',
        'Name <b>HomeHub</b> lassen und oben rechts auf <b>Hinzufügen</b> tippen.', 'Ab jetzt über das Symbol starten – im Vollbild, ohne Safari-Leiste.',
        'Die App hat einen eigenen Speicher: <b>einmal neu anmelden</b>.'],
      android: ['In <b>Chrome</b> ' + h + ' öffnen.', 'Auf <b>Installieren</b> im Hinweis der Übersicht tippen – oder oben rechts ⋮ → <b>App installieren</b>.',
        'Bestätigen. Das Symbol erscheint auf dem Startbildschirm.', 'Über das Symbol starten und einmal anmelden.'],
      pc: ['In <b>Chrome</b> oder <b>Edge</b> ' + h + ' öffnen.', 'In der Adressleiste rechts auf das Installieren-Symbol klicken – oder im Menü <b>App installieren</b>.',
        'HomeHub öffnet sich im eigenen Fenster und erscheint im Startmenü.']
    };
    const t = (id, icon, text) => '<a class="tabs-item" role="tab" href="#/installieren/' + id + '" aria-selected="' + (tab === id) + '">' + ico(icon) + text + '</a>';
    main.innerHTML = topbar('App installieren') + '<main class="content"><div class="page-head"><div><h2>HomeHub als App</h2><p>Eigenes Symbol, Vollbild ohne Browserleiste und schneller Start.</p></div></div>' +
      (standalone() ? '<div class="banner banner-ok" role="status"><span class="banner-icon">' + ico('check', 'ico') + '</span><div class="banner-text"><b>Du nutzt HomeHub bereits als App.</b></div></div>' : '') +
      '<nav class="tabs settings-tabs" role="tablist" aria-label="Gerät">' + t('ios', 'phone', 'iPhone') + t('android', 'phone', 'Android') + t('pc', 'monitor', 'PC (Chrome/Edge)') + '</nav>' +
      '<div class="card section"><ol class="stack" style="padding-left:20px">' + steps[tab].map(x => '<li>' + x + '</li>').join('') + '</ol>' +
      (S.installEvt && tab !== 'ios' ? '<div class="card-foot"><button class="btn btn-primary" type="button" data-act="install">' + svg('install') + 'Jetzt installieren</button></div>' : '') + '</div>' +
      '<div class="banner banner-info" role="note"><span class="banner-icon">' + ico('shield', 'ico') + '</span><div class="banner-text"><b>Unterwegs nur mit VPN</b><div class="banner-sub">HomeHub ist nur im Heimnetz erreichbar. Unterwegs vorher WireGuard einschalten. Ohne Verbindung zeigt die App eine Hinweisseite.</div></div></div></main>';
  }
  function pageMore(main) { main.innerHTML = topbar('Mehr') + '<main class="content" data-slot="more">' + moreHtml() + '</main>'; }

  /* ================================================================ Suche */
  let searchSeq = 0, searchTimer = null;
  function bindSearch() {
    const inp = $('#big-search'), pop = $('#search-pop'); if (!inp) return;
    let sel = -1;
    const items = () => $$('.list-row', pop);
    const mark = () => items().forEach((el, i) => el.setAttribute('aria-selected', String(i === sel)));
    const close = () => { pop.hidden = true; inp.setAttribute('aria-expanded', 'false'); sel = -1; };
    const render = (q, live) => {
      const ql = q.toLowerCase();
      const ap = apps().filter(a => (a.name + ' ' + a.role + ' ' + (a.desc || '')).toLowerCase().includes(ql));
      const row = (attrs, dot, t, sub) => '<div class="list-row" role="option" ' + attrs + '>' + dot + '<span class="row-main"><span class="row-title">' + esc(t) + '</span>' + (sub ? '<span class="row-sub">' + esc(sub) + '</span>' : '') + '</span></div>';
      let h = ap.length ? '<div class="kicker">Anwendungen</div>' + ap.map(a => row('data-go="#/app/' + esc(a.id) + '"', '<span class="app-dot" style="--c:' + esc(a.color) + '">' + ico(appIco(a)) + '</span>', a.name, a.role)).join('') : '';
      if (hasKnx() && S.knx && ql.length >= 2) {
        const rn = id => ((S.me.knx.rooms || []).find(r => r.id === id) || {}).name || '';
        const hit = (S.knx.devices || []).filter(d => (d.name + ' ' + (d.aliases || []).join(' ') + ' ' + rn(d.room)).toLowerCase().includes(ql)).slice(0, 6);
        if (hit.length) h += '<div class="kicker">Geräte</div>' + hit.map(d => { const al = (d.aliases || []).find(a => a.toLowerCase().includes(ql));
          return row('data-k="room-sheet" data-id="' + esc(d.room) + '"', '<span class="doc-icon">' + ico(d.type === 'blind' ? 'blind' : d.type === 'sensor' || d.type === 'thermo' ? 'thermo' : d.type === 'switch' ? 'power' : 'bulb') + '</span>', d.name, rn(d.room) + (al ? ' · „' + al + '“' : '')); }).join('');
      }
      const pl = apps().find(a => a.api && a.api.type === 'paperless'), jf = apps().find(a => a.api && a.api.type === 'jellyfin');
      if (live && live.docs.length) h += '<div class="kicker">Dokumente</div>' + live.docs.map(d => row(pl && pl.url ? 'data-href="' + esc(pl.url + '/documents?query=' + encodeURIComponent(q)) + '"' : '', '<span class="doc-icon">' + ico('doc') + '</span>', d[0], d[1] + ' · ' + d[2])).join('');
      if (live && live.lib.length) h += '<div class="kicker">Medien</div>' + live.lib.map(m => row(jf && jf.url ? 'data-href="' + esc(jf.url + '/web/#/search.html?query=' + encodeURIComponent(q)) + '"' : '', '<span class="doc-icon">' + ico('play') + '</span>', m[0], m[1])).join('');
      if (!h) h = '<div class="empty-line">' + (live ? 'Nichts gefunden für „' + esc(q) + '“.' : 'Suche …') + '</div>';
      pop.innerHTML = h; pop.hidden = false; inp.setAttribute('aria-expanded', 'true'); sel = -1;
    };
    inp.addEventListener('input', () => {
      const q = inp.value.trim(); clearTimeout(searchTimer);
      if (!q) return close();
      render(q, null);
      if (q.length < 2) return;
      const my = ++searchSeq;
      searchTimer = setTimeout(async () => {
        try { const r = await api('GET', '/api/search?q=' + encodeURIComponent(q)); if (my === searchSeq && inp.value.trim() === q) render(q, r); }
        catch (e) { if (my === searchSeq) render(q, { docs: [], lib: [] }); }
      }, 250);
    });
    inp.addEventListener('keydown', e => {
      const it = items();
      if (e.key === 'ArrowDown' && it.length) { sel = (sel + 1) % it.length; mark(); e.preventDefault(); }
      else if (e.key === 'ArrowUp' && it.length) { sel = (sel - 1 + it.length) % it.length; mark(); e.preventDefault(); }
      else if (e.key === 'Enter') { const el = it[sel < 0 ? 0 : sel]; if (el) { if (el.dataset.k) el.click(); else pick(el); e.preventDefault(); } }
      else if (e.key === 'Escape') { inp.value = ''; close(); }
    });
    const pick = el => { close(); if (el.dataset.go) location.hash = el.dataset.go; else if (el.dataset.href) open(el.dataset.href, '_blank', 'noopener'); };
    pop.addEventListener('click', e => { const el = e.target.closest('.list-row'); if (el) pick(el); });
    document.addEventListener('click', e => { if (!e.target.closest('.search-wrap')) close(); });
  }
  function focusSearch() {
    if (S.page !== 'uebersicht') { location.hash = '#/'; setTimeout(focusSearch, 50); return; }
    const i = $('#big-search'); if (i) { i.focus(); i.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
  }

  /* ================================================================ Favoriten anordnen */
  function toggleFav(id) {
    const f = favs(), i = f.indexOf(id);
    if (i >= 0) f.splice(i, 1); else f.push(id);
    setFavs(f); repaintFavs();
  }
  function repaintFavs() {
    const sec = $('#favoriten'), arr = sec && sec.classList.contains('is-arranging');
    $$('[data-slot]').forEach(el => { if (el.dataset.slot === 'favs' || el.dataset.slot === 'rest') el.innerHTML = SLOTS[el.dataset.slot](); });
    const t = $('.tabbar'); if (t) t.outerHTML = tabbarHtml();
    if (sec && arr) sec.classList.add('is-arranging');
    markNav();
  }
  function moveFav(id, delta) {
    const f = favs(), i = f.indexOf(id), j = i + delta;
    if (i < 0 || j < 0 || j >= f.length) return;
    f.splice(j, 0, f.splice(i, 1)[0]); setFavs(f); repaintFavs();
    const h = $('#sort-favs .sort-row[data-id="' + id + '"] .drag-handle'); if (h) h.focus();
  }
  let dragId = null;
  document.addEventListener('dragstart', e => { const r = e.target.closest && e.target.closest('#sort-favs .sort-row'); if (r) { dragId = r.dataset.id; e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', dragId); } catch (x) { /* egal */ } } });
  document.addEventListener('dragover', e => { const r = e.target.closest && e.target.closest('#sort-favs .sort-row'); if (r && dragId) { e.preventDefault(); $$('#sort-favs .is-over').forEach(x => x.classList.remove('is-over')); r.classList.add('is-over'); } });
  document.addEventListener('drop', e => {
    const r = e.target.closest && e.target.closest('#sort-favs .sort-row'); if (!r || !dragId) return;
    e.preventDefault(); const f = favs(), from = f.indexOf(dragId), to = f.indexOf(r.dataset.id);
    if (from >= 0 && to >= 0 && from !== to) { f.splice(to, 0, f.splice(from, 1)[0]); setFavs(f); }
    dragId = null; repaintFavs();
  });
  document.addEventListener('dragend', () => { dragId = null; $$('.is-over').forEach(x => x.classList.remove('is-over')); });

  /* ================================================================ Ereignisse */
  document.addEventListener('click', e => {
    const w = $('#pop-warum');
    if (w && !w.hidden && !e.target.closest('.popover') && !e.target.closest('[data-act="why"]') && !e.target.closest('.modal-backdrop')) closeWhy();
    const el = e.target.closest('[data-act]'); if (!el) return;
    const act = el.dataset.act;
    if (act === 'theme') setTheme(curTheme() === 'dark' ? 'light' : 'dark');
    else if (act === 'why') { if (w && !w.hidden) closeWhy(); else openWhy(el); }
    else if (act === 'why-close') closeWhy();
    else if (act === 'rh-decide') rhDecide(el);
    else if (act === 'rh-lock-menu') { const m = el.parentElement.querySelector('.rh-lock-menu'); if (m) { m.hidden = !m.hidden; el.setAttribute('aria-expanded', String(!m.hidden)); if (!m.hidden) m.querySelector('button').focus(); } }
    else if (act === 'rh-lock') rhLock(el.dataset.app, el.dataset.until);
    else if (act === 'rh-unlock') rhLock(el.dataset.app, null);
    else if (act === 'recheck') recheck(el);
    else if (act === 'ack') openAck(el.dataset.key);
    else if (act === 'unack') unack(el.dataset.key);
    else if (act === 'logout') logout();
    else if (act === 'search') focusSearch();
    else if (act === 'fav') toggleFav(el.dataset.id);
    else if (act === 'pin-tap') pinTap(el.dataset.id);
    else if (act === 'hint-off') hintOff(el.dataset.key);
    else if (act === 'hint-hide') hintHide(el.dataset.key);
    else if (act === 'arrange') { const s = $('#favoriten'); s.classList.toggle('is-arranging'); const h = $('#sort-favs .drag-handle'); if (h && s.classList.contains('is-arranging')) h.focus(); }
    else if (act === 'reload') reloadFrame(false);
    else if (act === 'force') reloadFrame(true);
    else if (act === 'focus') { const on = document.body.classList.toggle('is-focus'); el.setAttribute('aria-pressed', String(on)); el.querySelector('use').setAttribute('href', on ? '#i-collapse' : '#i-expand'); requestAnimationFrame(placePool); }
    else if (act === 'pw-eye') { const p = $('#lp'), show = p.type === 'password'; p.type = show ? 'text' : 'password'; el.setAttribute('aria-label', show ? 'Passwort verbergen' : 'Passwort anzeigen'); }
    else if (act === 'emergency') showEmergency();
    else if (act === 'install') doInstall();
    else if (act === 'restart') openRestart(el.dataset.app);
    else if (act === 'install-off') { store.set('hh-sl-install-off', Date.now()); const b = $('#install-slot'); if (b) b.innerHTML = ''; }
    else if (act === 'login') showLogin();
    else if (act === 'copy') { try { navigator.clipboard.writeText(el.dataset.text); toast('Befehl kopiert.'); } catch (x) { toast('Kopieren nicht möglich.', true); } }
  });
  async function recheck(btn) {
    btn.disabled = true; const old = btn.innerHTML;
    if (btn.classList.contains('btn')) btn.innerHTML = '<span class="spinner" style="width:16px;height:16px;border-width:2px" aria-hidden="true"></span>Prüfe …';
    await refreshStatus(true);
    if (btn.isConnected) { btn.disabled = false; btn.innerHTML = old; }
    if (S.page.startsWith('app-')) { const a = getApp(S.page.slice(4)); if (a && appState(a.id).k !== 'down' && !$('#frame .frame-slot')) reloadFrame(true); }
    toast('Status geprüft: ' + LEVEL_NAME[S.sl ? S.sl.level : 'ok'] + '.');
  }
  document.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && S.me) { e.preventDefault(); focusSearch(); }
    if (e.key === 'Escape') { closeWhy(); const d = $('#dlg-quittieren'); if (d) d.remove(); }
    const h = e.target.closest && e.target.closest('#sort-favs .drag-handle');
    if (h && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) { e.preventDefault(); moveFav(h.closest('.sort-row').dataset.id, e.key === 'ArrowUp' ? -1 : 1); }
  });
  addEventListener('hashchange', route);
  /* Cover, das nicht lädt: Bild entfernen, der Verlauf dahinter bleibt sichtbar */
  document.addEventListener('error', e => { const t = e.target; if (t && t.tagName === 'IMG' && t.hasAttribute('data-cover')) t.remove(); }, true);
  addEventListener('resize', placeWhy);

  /* ================================================================ Aktualisierung */
  async function loadWidgets() {
    const jobs = [api('GET', '/api/widgets').then(w => { S.widgets = w || {}; }).catch(() => {})];
    if (hasKnx()) jobs.push(api('GET', '/api/knx/state').then(k => { S.knx = k; }).catch(() => {}), loadHints());
    await Promise.all(jobs);
    paintHome();
  }
  /* Kacheln der Übersicht neu zeichnen, die von Haus- oder Anwendungsdaten abhängen */
  function paintHome() { ['widgets', 'pins', 'haus', 'temps', 'pres', 'mood'].forEach(k => { const el = $('[data-slot="' + k + '"]'); if (el && SLOTS[k]) el.innerHTML = SLOTS[k](); }); }
  function stopTimers() { S.timers.forEach(clearInterval); S.timers = []; stopEvents(); }
  function startTimers() {
    stopTimers();
    /* Live über Server-Sent Events; Abfrage nur als Rückfall, solange keine Verbindung besteht */
    S.timers.push(setInterval(() => { if (!document.hidden && !S.live) refreshStatus(false); }, 15000));
    S.timers.push(setInterval(() => { if (!document.hidden) loadWidgets(); }, 60000));
    startEvents();
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden && S.me && !S.live) refreshStatus(false); });

  /* ================================================================ Live-Ereignisse (/api/events) */
  /* Wächter: 45 s ohne Ereignis (Server pingt alle 25 s) -> neu verbinden, bis dahin abfragen */
  setInterval(() => { if (S.es && S.live && Date.now() - (S.esLast || 0) > 45000) { S.live = false; startEvents(); } }, 10000);
  function stopEvents() { if (S.es) { S.es.close(); S.es = null; } S.live = false; clearTimeout(S.esRetry); }
  function startEvents() {
    if (!window.EventSource || !S.me || S.me.emergency) return;
    if (S.es) S.es.close();
    const es = S.es = new EventSource('/api/events');
    /* „live“ erst nach dem ersten Ereignis (puffert ein Proxy, bleibt die Abfrage aktiv) */
    const seen = () => { S.esLast = Date.now(); S.live = true; };
    es.addEventListener('ping', seen);
    es.onerror = () => {
      S.live = false;
      /* Endgültig geschlossen (z. B. 401): nach einer Pause prüfen, ob die Sitzung noch gilt */
      if (es.readyState === 2 && S.es === es) { S.es = null; S.esRetry = setTimeout(checkSession, 10000); }
    };
    es.addEventListener('status', e => { seen(); const d = JSON.parse(e.data); S.sl = d.sl; S.status = d.status; applyMood(); paintStatus();
      const rq = JSON.stringify((d.sl && d.sl.rhReq) || []); if (rq !== S.rqKey) { const had = S.rqKey !== undefined; S.rqKey = rq; if (had && $('[data-slot="widgets"]')) paintHome(); } });
    es.addEventListener('knx', e => {
      seen(); const d = JSON.parse(e.data); S.knx = d;
      if (S.onKnx) S.onKnx(d); else paintHome();
    });
    /* Neuer Server-Start (andere Kennung): Räume, Geräte und Rechte können sich geändert haben */
    es.addEventListener('hello', e => { seen(); const b = JSON.parse(e.data).boot; if (S.boot && S.boot !== b) reloadMe(); S.boot = b; });
    es.addEventListener('journal', () => { seen(); if (S.onJournal) S.onJournal(); });
    es.addEventListener('hints', e => { seen(); S.hints = JSON.parse(e.data).hints || []; paintHints(); });
    es.addEventListener('reload', e => { const d = JSON.parse(e.data); if (!S.me || d.by === S.me.user.id) return; reloadMe(); });
    es.addEventListener('logout', () => { es.close(); if (S.es === es) S.es = null; S.live = false; checkSession(); });
  }
  /* Seite verlassen (auch in den Zurück-Cache): Verbindung freigeben – bei HTTP/1.1 sind nur 6 Verbindungen je Host erlaubt */
  addEventListener('pagehide', () => { if (S.es) { S.es.close(); S.es = null; S.live = false; } });
  addEventListener('pageshow', e => { if (e.persisted && S.me && !S.es) { refreshStatus(false); startEvents(); } });
  /* Nach „logout“ oder Verbindungsabbruch: Sitzung noch gültig? Dann neu verbinden, sonst Anmeldung */
  async function checkSession() {
    if (!S.me) return;
    try { S.me = await api('GET', '/api/me'); startEvents(); }
    catch (e) { if (e.status === 401) showLogin('expired'); else S.esRetry = setTimeout(checkSession, 15000); }
  }
  /* Ein anderer Admin hat etwas geändert: Daten neu laden, ohne laufende Eingaben zu zerstören */
  let reloadPending = false;
  async function reloadMe() {
    const busy = (document.activeElement && /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)) || $('.modal-backdrop');
    if (busy) { if (!reloadPending) { reloadPending = true; setTimeout(() => { reloadPending = false; reloadMe(); }, 5000); } return; }
    try {
      const me = await api('GET', '/api/me'); S.me = me; S.sl = me.statuslight;
      const y = scrollY; renderShell(); route(); scrollTo(0, y);
    } catch (e) { if (e.status === 401) showLogin('expired'); }
  }

  /* ================================================================ Start */
  /* ================================================================ Schnittstelle für die Seiten-Skripte */
  window.HH = { S, PAGES, SLOTS, $, $$, esc, ico, svg, store, api, toast, topbar, themeBtn, apps, getApp, appIco, appState, ledCls, pillCls, pinIds, togglePin,
    isAdmin, hasKnx, hm, when, ago, hostOf, LEVEL_NAME, logout, standalone, isIOS, paintStatus, refreshStatus, renderShell, route, openWhy, frameInner, hookFrame };

  async function start() {
    try { await enter(); }
    catch (e) { if (e.status === 401) { if (location.pathname === '/notfall') showEmergency(); else showLogin(); } else showLogin(null, 'Das Portal antwortet nicht: ' + e.message); }
  }
  /* Erst starten, wenn alle defer-Skripte (haus.js, admin.js, settings.js …) ihre Seiten angemeldet haben.
     Während app.js selbst läuft, ist readyState schon „interactive“, DOMContentLoaded aber noch nicht gefeuert –
     ein sofortiger Start konnte unter Last die Übersicht statt der verlinkten Seite zeigen. */
  let started = false;
  const go = () => { if (!started) { started = true; start(); } };
  if (document.readyState === 'complete') go(); else { document.addEventListener('DOMContentLoaded', go); addEventListener('load', go); }
})();
