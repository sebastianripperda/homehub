/* HomeHub „Statuslicht“ – Protokoll (Mockup protokoll.html, freigegeben 24.12.2026).
   Wer hat wann was geschaltet, dazu Verbindungen, Anmeldungen und Neustarts (nur Admins).
   Daten: /api/journal (Server filtert nach Rechten), neue Einträge meldet /api/events („journal“). */
'use strict';
(function () {
  const H = window.HH, { S, $, esc, ico, svg, api, toast } = H;
  const P = { kind: 'all', room: '', who: '', q: '', entries: [], more: false, people: [], rooms: [], days: 30, busy: false, qt: null, stats: null, sdays: 7 };
  const WEEK = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
  function dayLabel(t) {
    const d = new Date(t), today = new Date(); today.setHours(0, 0, 0, 0);
    const d0 = new Date(d); d0.setHours(0, 0, 0, 0);
    const diff = Math.round((today - d0) / 86400000);
    const s = WEEK[d.getDay()] + ' ' + d.getDate() + '.' + (d.getMonth() + 1) + '.';
    return diff === 0 ? 'Heute · ' + s : diff === 1 ? 'Gestern · ' + s : s;
  }
  function rowHtml(e) {
    return '<div class="pr-row"><span class="pr-time">' + esc(H.hm(e.t)) + '</span><span class="pr-ico' + (e.lv ? ' ' + esc(e.lv) : '') + '">' + svg(e.ic || 'info') + '</span>' +
      '<span class="pr-main"><b>' + esc(e.title) + '</b>' + (e.sub ? '<small>' + esc(e.sub) + '</small>' : '') + '</span>' +
      '<span class="pr-src' + (e.who === 'bus' ? ' bus' : '') + '">' + esc(e.src) + '</span></div>';
  }
  function listHtml() {
    if (P.loading) return '<div style="text-align:center;padding:40px"><span class="spinner" aria-label="Lädt"></span></div>';
    if (!P.entries.length) return '<div class="empty" style="margin-top:12px"><span class="empty-icon">' + ico('doc', 'ico') + '</span><h3>Keine Einträge</h3><p>' +
      (P.kind !== 'all' || P.room || P.who || P.q ? 'Für diesen Filter gibt es keine Einträge.' : 'Sobald jemand schaltet oder sich anmeldet, steht es hier.') + '</p></div>';
    let h = '', day = '';
    for (const e of P.entries) {
      const d = dayLabel(e.t);
      if (d !== day) { h += (day ? '</div>' : '') + '<div class="pr-day">' + esc(d) + '</div><div class="pr-list">'; day = d; }
      h += rowHtml(e);
    }
    return h + '</div>' + (P.more ? '<div class="pr-more"><button class="btn btn-secondary" type="button" data-pr="more">Ältere Einträge laden</button></div>' : '');
  }
  /* ---- Statistik (seit 2.6.0): Stunden „an“, Rollladen-Fahrten, Nächte mit Licht nach 0 Uhr; aus /api/journal/stats */
  const hrs = x => x.sec < 60 ? 'unter 1 min' : x.sec < 3600 ? Math.round(x.sec / 60) + ' min' : x.hours >= 10 ? Math.round(x.hours) + ' h' : String(x.hours).replace('.', ',') + ' h';
  function statsHtml() {
    const s = P.stats;
    if (P.loading || !s) return '<div style="text-align:center;padding:40px"><span class="spinner" aria-label="Lädt"></span></div>';
    if (!s.since) return '<div class="empty" style="margin-top:12px"><span class="empty-icon">' + ico('chip', 'ico') + '</span><h3>Noch keine Daten</h3><p>Die Statistik sammelt seit dem Einspielen von HomeHub 2.6.0. Nach dem nächsten Verbinden mit KNX und den ersten Schaltvorgängen stehen hier Werte.</p></div>';
    const max = Math.max.apply(null, s.lights.map(x => x.sec).concat([1]));
    const partial = s.covered < s.days - 0.05;
    const bars = s.lights.slice(0, 15).map(x => '<div class="st-bar" role="row" title="' + esc(x.name + ' (' + x.roomName + '): ' + hrs(x) + ' eingeschaltet' + (x.estimated ? ', geschätzt – keine Rückmeldung vom Aktor' : '')) + '">' +
      '<span class="st-name" role="cell">' + esc(x.name) + '<small>' + esc(x.roomName) + (x.estimated ? ' · geschätzt' : '') + '</small></span>' +
      '<span class="st-track"><i style="width:' + Math.max(1.5, x.sec / max * 100).toFixed(1) + '%"></i></span><b role="cell">' + hrs(x) + '</b></div>').join('');
    const top = s.blinds.list[0];
    return '<div class="st-grid"><div class="card"><div class="card-head"><span class="card-title">Eingeschaltet, Stunden in ' + s.days + ' Tagen</span></div>' +
      (bars ? '<div class="st-bars" role="table" aria-label="Eingeschaltet in Stunden">' + bars + '</div>' + (s.lights.length > 15 ? '<p class="pr-note">' + (s.lights.length - 15) + ' weitere Geräte mit kürzerer Zeit.</p>' : '')
        : '<p class="pr-note">In diesem Zeitraum war kein Licht und keine Steckdose eingeschaltet.</p>') + '</div>' +
      '<div class="stack"><div class="st-tiles"><div class="card st-tile"><small>Rollladen-Fahrten</small><b>' + s.blinds.total + '</b><span>' + (top ? 'am meisten: ' + esc(top.name) + ' (' + esc(top.roomName) + '), ' + top.count + '×' : 'keine in diesem Zeitraum') + '</span></div>' +
      '<div class="card st-tile"><small>Nachts vergessen</small><b>' + s.nights + '×</b><span>' + (s.nights === 1 ? 'Nacht' : 'Nächte') + ' mit Licht um 0 Uhr</span></div></div>' +
      '<p class="pr-note">' + (partial ? 'Daten seit ' + esc(new Date(s.since).toLocaleDateString('de-DE')) + ' ' + esc(H.hm(s.since)) + ', also erst ' + String(Math.round(s.covered * 10) / 10).replace('.', ',') + ' von ' + s.days + ' Tagen. ' : '') +
      'Berechnet aus dem Protokoll. „Geschätzt“ heißt: Der Aktor meldet seinen Zustand nicht zurück, HomeHub kennt nur die eigenen Befehle. Ohne Strommessung gibt es Stunden, keine kWh.</p>' +
      (H.isAdmin() ? '' : '<p class="pr-note">Du siehst nur Geräte deiner eigenen Räume.</p>') + '</div></div>';
  }
  async function loadStats() {
    try { P.stats = await api('GET', '/api/journal/stats?days=' + P.sdays); }
    catch (e) { P.stats = null; const l = $('#pr-list'); if (l) l.innerHTML = '<div class="empty" style="margin-top:12px"><h3>Statistik nicht verfügbar</h3><p>' + esc(e.message) + '</p></div>'; return; }
    finally { P.loading = false; }
    const l = $('#pr-list'); if (l) l.innerHTML = statsHtml();
  }
  function filterHtml() {
    const seg = [['all', 'Alle'], ['haus', 'Haus']].concat(H.isAdmin() ? [['sys', 'System']] : [], [['stats', 'Statistik']]);
    if (P.kind === 'stats') return '<div class="pr-filter"><div class="segmented" role="group" aria-label="Art">' + seg.map(x => '<button class="segmented-item" type="button" data-pr="kind" data-id="' + x[0] + '" aria-pressed="' + (P.kind === x[0]) + '">' + x[1] + '</button>').join('') + '</div>' +
      '<div class="segmented" role="group" aria-label="Zeitraum">' + [[7, '7 Tage'], [30, '30 Tage']].map(x => '<button class="segmented-item" type="button" data-pr="sdays" data-id="' + x[0] + '" aria-pressed="' + (P.sdays === x[0]) + '">' + x[1] + '</button>').join('') + '</div></div>';
    const opt = (v, t, sel) => '<option value="' + esc(v) + '"' + (sel ? ' selected' : '') + '>' + esc(t) + '</option>';
    return '<div class="pr-filter"><div class="segmented" role="group" aria-label="Art">' + seg.map(x => '<button class="segmented-item" type="button" data-pr="kind" data-id="' + x[0] + '" aria-pressed="' + (P.kind === x[0]) + '">' + x[1] + '</button>').join('') + '</div>' +
      '<select class="select" data-pr="room" aria-label="Raum">' + opt('', 'Alle Räume', !P.room) + P.rooms.map(r => opt(r.id, r.name, P.room === r.id)).join('') + '</select>' +
      '<select class="select" data-pr="who" aria-label="Person">' + opt('', 'Alle Personen', !P.who) + P.people.map(u => opt(u.id, u.name, P.who === u.id)).join('') +
      opt('bus', 'Taster am Bus', P.who === 'bus') + (H.isAdmin() ? opt('system', 'System', P.who === 'system') : '') + '</select>' +
      '<input class="input pr-search" type="search" data-pr="q" placeholder="Gerät oder Text suchen" aria-label="Suchen" value="' + esc(P.q) + '"></div>';
  }
  function paint() {
    const el = $('#pr-body'); if (!el) return;
    const f = $('#pr-filter'), l = $('#pr-list');
    if (!f) {
      el.innerHTML = '<div class="page-head"><div><h2>Protokoll</h2><p>' + (H.isAdmin() ? 'Wer hat wann was geschaltet, dazu Verbindungen und Anmeldungen.' : 'Wer hat wann in deinen Räumen was geschaltet.') + ' Einträge der letzten ' + P.days + ' Tage.</p></div>' +
        (H.isAdmin() ? '<button class="btn btn-secondary" type="button" data-pr="csv">' + svg('copy') + 'Als CSV exportieren</button>' : '') + '</div>' +
        '<div id="pr-filter">' + filterHtml() + '</div><div id="pr-list">' + (P.kind === 'stats' ? statsHtml() : listHtml()) + '</div>' +
        (H.isAdmin() ? '' : '<p class="pr-note">Du siehst nur Einträge deiner eigenen Räume.</p>');
      return;
    }
    l.innerHTML = P.kind === 'stats' ? statsHtml() : listHtml();
  }
  function query(extra) {
    const u = new URLSearchParams({ kind: P.kind, limit: '200' });
    if (P.room) u.set('room', P.room); if (P.who) u.set('who', P.who); if (P.q) u.set('q', P.q);
    for (const k in extra || {}) u.set(k, extra[k]);
    return '/api/journal?' + u.toString();
  }
  async function load(append) {
    if (P.busy) return; P.busy = true;
    try {
      const r = await api('GET', query(append && P.entries.length ? { before: String(P.entries[P.entries.length - 1].t) } : null));
      P.loading = false;
      P.entries = append ? P.entries.concat(r.entries) : r.entries; P.more = r.more; P.days = r.days || 30;
      const first = !P.people.length && !P.rooms.length;
      P.people = r.people || []; P.rooms = r.rooms || [];
      if (first) { const f = $('#pr-filter'); if (f) f.innerHTML = filterHtml(); }
      paint();
    } catch (e) {
      P.loading = false;
      const el = $('#pr-list') || $('#pr-body');
      if (el) el.innerHTML = '<div class="empty" style="margin-top:12px"><h3>Protokoll nicht verfügbar</h3><p>' + esc(e.message) + '</p></div>';
    } finally { P.busy = false; P.loading = false; }
  }
  async function exportCsv() {
    try {
      const r = await api('GET', query({ limit: '50000' }));
      const q = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
      const lines = [['Zeit', 'Art', 'Ereignis', 'Details', 'Von'].map(q).join(';')].concat(r.entries.map(e => [new Date(e.t).toLocaleString('de-DE'), e.k === 'sys' ? 'System' : 'Haus', e.title, e.sub, e.src].map(q).join(';')));
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }));
      a.download = 'homehub-protokoll-' + new Date().toISOString().slice(0, 10) + '.csv';
      document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
      toast(r.entries.length + ' Einträge exportiert.');
    } catch (e) { toast(e.message, true); }
  }
  function pageProtokoll(main, arg) {
    if (!H.isAdmin() && !H.hasKnx()) { main.innerHTML = H.topbar('Protokoll') + '<main class="content"><div class="empty" style="margin-top:24px"><h3>Kein Zugriff auf das Protokoll</h3><p>Das Protokoll zeigt Schaltvorgänge in deinen Räumen. Ein Admin kann dir Räume freigeben.</p></div></main>'; return; }
    Object.assign(P, { kind: 'all', room: arg ? decodeURIComponent(arg) : '', who: '', q: '', entries: [], more: false, people: [], rooms: [] });
    P.loading = true;
    main.innerHTML = H.topbar('Protokoll') + '<main class="content" id="pr-body"></main>';
    paint(); load(false);
    /* Neue Einträge: erste Seite neu laden (nur wenn nicht weiter zurückgeblättert) */
    S.onJournal = () => { if (P.kind !== 'stats' && P.entries.length <= 200) load(false); };
    S.leave = () => { S.onJournal = null; clearTimeout(P.qt); };
  }
  document.addEventListener('click', e => {
    const el = e.target.closest('[data-pr]'); if (!el || !$('#pr-body')) return;
    const k = el.dataset.pr;
    if (k === 'kind') { P.kind = el.dataset.id; $('#pr-filter').innerHTML = filterHtml(); if (P.kind === 'stats') { P.stats = null; $('#pr-list').innerHTML = statsHtml(); loadStats(); } else load(false); }
    else if (k === 'sdays') { P.sdays = +el.dataset.id === 30 ? 30 : 7; $('#pr-filter').innerHTML = filterHtml(); P.stats = null; $('#pr-list').innerHTML = statsHtml(); loadStats(); }
    else if (k === 'more') load(true);
    else if (k === 'csv') exportCsv();
  });
  document.addEventListener('change', e => {
    const el = e.target; if (!el.dataset || !el.dataset.pr || !$('#pr-body')) return;
    if (el.dataset.pr === 'room') { P.room = el.value; load(false); }
    else if (el.dataset.pr === 'who') { P.who = el.value; load(false); }
  });
  document.addEventListener('input', e => {
    const el = e.target; if (!el.dataset || el.dataset.pr !== 'q') return;
    clearTimeout(P.qt); P.qt = setTimeout(() => { P.q = el.value.trim(); load(false); }, 300);
  });
  H.PAGES.protokoll = pageProtokoll;
})();
