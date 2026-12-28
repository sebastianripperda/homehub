'use strict';
/* HomeHub - KNX/IP-Anbindung ohne Fremdpakete.
   Modi: tunnel (KNXnet/IP Tunneling, UDP), knxd (Tunneling gegen den KNXnet/IP-Server von knxd), route (KNXnet/IP Routing, Multicast). */
const dgram = require('dgram'), os = require('os'), net = require('net'), EventEmitter = require('events');

const SVC = { CONNECT: 0x0205, CONNECT_RES: 0x0206, STATE: 0x0207, STATE_RES: 0x0208, DISC: 0x0209, DISC_RES: 0x020A, TUN: 0x0420, TUN_ACK: 0x0421, ROUTE: 0x0530 };
const MCAST = '224.0.23.12';
/* Wartezeit auf die Bestätigung eines Telegramms. Laut Norm 1 s; der Raspberry-Gateway braucht unter Last länger
   und hing nach verpassten Bestätigungen minutenlang (24.12.2026) – deshalb großzügiger, mit einer Wiederholung. */
const ACK_MS = 2000;
/* Status der Verbindungsantwort (KNXnet/IP) → verständlicher Text und Art für das Statuslicht */
const CONNECT_ERR = {
  0x22: ['busy', 'Gateway lehnt die Verbindungsart ab (Status 34) – bei diesem Gateway meist: alle Tunnelplätze belegt oder noch vom letzten Verbinden reserviert, löst sich nach etwa 2 min'],
  0x23: ['refused', 'Gateway lehnt die Verbindungsoption ab (Status 35)'],
  0x24: ['busy', 'Gateway antwortet, aber alle Tunnelplätze sind belegt (Status 36) – andere Programme (ETS, Haus-KI, Visualisierung) belegen sie'],
  0x25: ['busy', 'Gateway antwortet, aber alle Tunnelplätze sind belegt (Status 37)'],
  0x26: ['refused', 'Gateway meldet einen Fehler der Datenverbindung (Status 38)'],
  0x27: ['bus', 'Gateway antwortet, hat aber keine Verbindung zum KNX-Bus (Status 39) – Buskabel oder Busspannung prüfen'],
  0x29: ['refused', 'Gateway unterstützt diese Tunnel-Art nicht (Status 41)']
};
/* Ist der Rechner unter dieser Adresse überhaupt da? Ein TCP-Versuch auf Port 80 genügt: Antwort oder Abweisung = erreichbar */
function hostAlive(host, ms) {
  return new Promise(res => {
    let done = false;
    const fin = v => { if (done) return; done = true; try { s.destroy(); } catch (e) { /* egal */ } res(v); };
    const s = net.connect({ host, port: 80 });
    s.setTimeout(ms, () => fin(false));
    s.on('connect', () => fin(true));
    s.on('error', e => fin(e && e.code === 'ECONNREFUSED'));
  });
}

const GA_RE = /^(\d{1,2})\/(\d)\/(\d{1,3})$/;
function parseGA(s) {
  const m = GA_RE.exec(String(s || '').trim());
  if (!m) return null;
  const a = +m[1], b = +m[2], c = +m[3];
  if (a > 31 || b > 7 || c > 255) return null;
  return (a << 11) | (b << 8) | c;
}
const gaStr = n => ((n >> 11) & 31) + '/' + ((n >> 8) & 7) + '/' + (n & 255);

function localIp() {
  for (const list of Object.values(os.networkInterfaces()))
    for (const a of list || []) if (a.family === 'IPv4' && !a.internal) return a.address;
  return '0.0.0.0';
}
function frame(service, body) {
  const b = Buffer.alloc(6 + body.length);
  b[0] = 0x06; b[1] = 0x10; b.writeUInt16BE(service, 2); b.writeUInt16BE(6 + body.length, 4); body.copy(b, 6);
  return b;
}
function hpai(ip, port) {
  const b = Buffer.alloc(8); b[0] = 8; b[1] = 1;
  String(ip).split('.').forEach((x, i) => { b[2 + i] = +x; });
  b.writeUInt16BE(port, 6);
  return b;
}

/* DPT 9.001 (2-Byte-Gleitkomma) */
function f16enc(v) {
  let m = Math.round(v * 100), e = 0;
  while (m < -2048 || m > 2047) { m = Math.round(m / 2); e++; }
  const mm = m < 0 ? m + 2048 : m;
  return [((m < 0 ? 0x80 : 0) | (e << 3) | ((mm >> 8) & 0x07)), mm & 0xFF];
}
function f16dec(b0, b1) {
  let m = ((b0 & 0x07) << 8) | b1;
  if (b0 & 0x80) m -= 2048;
  return 0.01 * m * Math.pow(2, (b0 >> 3) & 0x0F);
}
/* Nutzdaten (APDU) fuer GroupValueWrite */
function apduWrite(kind, val) {
  if (kind === 'bool') return { len: 1, apdu: [0x00, 0x80 | (val ? 1 : 0)] };
  if (kind === 'u8') return { len: 2, apdu: [0x00, 0x80, Math.max(0, Math.min(255, Math.round(val)))] };
  if (kind === 'f16') { const b = f16enc(val); return { len: 3, apdu: [0x00, 0x80, b[0], b[1]] }; }
  throw new Error('Unbekannter Datentyp');
}
/* Wert aus einem empfangenen Telegramm lesen */
function decodeValue(kind, t) {
  if (kind === 'bool' && t.len === 1) return !!(t.small & 1);
  if (kind === 'u8' && t.len === 2) return t.data[0];
  if (kind === 'f16' && t.len === 3) return Math.round(f16dec(t.data[0], t.data[1]) * 10) / 10;
  return undefined;
}
/* Wert automatisch nach Telegramm-Länge deuten: 1 Bit, 1 Byte, 2 Byte (Gleitkomma) */
function decodeAuto(t) {
  if (t.len === 1) return { k: 'bool', v: !!(t.small & 1) };
  if (t.len === 2) return { k: 'u8', v: t.data[0] };
  if (t.len === 3) return { k: 'f16', v: Math.round(f16dec(t.data[0], t.data[1]) * 10) / 10 };
  return null;
}
function describeTelegram(t) {
  const a = decodeAuto(t);
  if (!a) return t.len + ' Byte';
  if (a.k === 'bool') return a.v ? '1 (Ein)' : '0 (Aus)';
  if (a.k === 'u8') return a.v + ' (' + Math.round(a.v * 100 / 255) + ' %)';
  return a.v + ' °C?';
}

class Knx extends EventEmitter {
  constructor() {
    super();
    this.cfg = null; this.state = 'off'; this.lastErr = ''; this.diag = '';   /* diag: busy | unreachable | noservice | noack | bus | refused | lost | net */
    this.sock = null; this.chan = 0; this.seqOut = 0; this.seqIn = 0;
    this.queue = []; this.waiting = null; this.backoff = 3000;
    this.timers = {}; this.hbMiss = 0; this.stopped = true;
  }
  get ok() { return this.state === 'connected'; }
  _set(s, err, diag) { const ch = s !== this.state; this.state = s; if (err !== undefined) { this.lastErr = err; this.diag = err ? (diag || this.diag || 'net') : ''; } if (ch) this.emit('state', s); }

  configure(cfg) {
    const same = this.cfg && this.cfg.gw === cfg.gw && +this.cfg.port === +cfg.port && this.cfg.mode === cfg.mode;
    this.cfg = { gw: String(cfg.gw || '').trim(), port: +cfg.port || 3671, mode: cfg.mode || 'tunnel' };
    if (same && !this.stopped) return;
    this.stop();
    if (this.cfg.gw) this.start();
  }
  start() {
    this.stopped = false;
    this._open();
  }
  _teardown() {
    for (const k of Object.keys(this.timers)) { clearTimeout(this.timers[k]); clearInterval(this.timers[k]); }
    this.timers = {};
    if (this.sock) {
      const s = this.sock;
      this.sock = null;
      const close = () => { try { s.close(); } catch (e) { /* egal */ } };
      /* Abmelden beim Gateway, Socket erst nach dem Senden schließen (sonst geht das Paket verloren und
         der Gateway hält den Tunnelplatz bis zu 2 min belegt: „keine freie Verbindung“, Status 34) */
      if (this.state === 'connected' && this.cfg && this.cfg.mode !== 'route') {
        try { s.send(frame(SVC.DISC, Buffer.concat([Buffer.from([this.chan, 0]), hpai(localIp(), s.address().port)])), this.cfg.port, this.cfg.gw, close); } catch (e) { close(); }
      } else close();
    }
    for (const it of this.queue.splice(0)) it.rej(new Error('Verbindung getrennt'));
    if (this.waiting) { clearTimeout(this.waiting.timer); this.waiting.rej(new Error('Verbindung getrennt')); this.waiting = null; }
  }
  stop() { this.stopped = true; this._teardown(); this._set('off', ''); this.diag = ''; }
  _port() { try { return this.sock.address().port; } catch (e) { return 0; } }
  _sendRaw(buf) {
    if (!this.sock) return;
    const route = this.cfg.mode === 'route';
    this.sock.send(buf, route ? 3671 : this.cfg.port, route ? MCAST : this.cfg.gw);
  }
  _open() {
    this._set('connecting', '');
    let s;
    try { s = dgram.createSocket({ type: 'udp4', reuseAddr: true }); } catch (e) { return this._fail('Socket: ' + e.message); }
    this.sock = s;
    s.on('error', e => this._fail('Netzwerkfehler: ' + e.message, 'net'));
    s.on('message', (b, r) => { try { this._onMsg(b, r); } catch (e) { /* defektes Paket ignorieren */ } });
    const route = this.cfg.mode === 'route';
    s.bind(route ? 3671 : 0, () => {
      if (route) {
        try { s.addMembership(MCAST); s.setMulticastLoopback(false); } catch (e) { return this._fail('Multicast: ' + e.message, 'net'); }
        this._up();
      } else {
        const ip = localIp(), port = this._port();
        this._sendRaw(frame(SVC.CONNECT, Buffer.concat([hpai(ip, port), hpai(ip, port), Buffer.from([4, 4, 2, 0])])));
        this.timers.conn = setTimeout(() => this._noAnswer(s), 5000);
      }
    });
  }
  _up() {
    clearTimeout(this.timers.conn);
    this.backoff = 3000; this.hbMiss = 0;
    this._set('connected', '');
    if (this.cfg.mode !== 'route') {
      this.timers.hb = setInterval(() => {
        if (this.hbMiss >= 2) return this._fail('Gateway antwortet nicht mehr auf die Verbindungsprüfung', 'lost');
        this.hbMiss++;
        this._sendRaw(frame(SVC.STATE, Buffer.concat([Buffer.from([this.chan, 0]), hpai(localIp(), this._port())])));
      }, 60000);
    }
    this._pump();
  }
  /* Keine Verbindungsantwort: unterscheiden, ob der Rechner fehlt oder nur der KNX-Dienst schweigt */
  async _noAnswer(sock) {
    const gw = this.cfg.gw;
    const alive = await hostAlive(gw, 2000);
    if (this.stopped || this.sock !== sock) return;
    if (alive) this._fail('Gateway ' + gw + ' ist im Netz erreichbar, aber sein KNX-Dienst antwortet nicht – Gateway neu starten, falls das länger als ein paar Minuten anhält', 'noservice');
    else this._fail('Gateway ' + gw + ' ist im Netz nicht erreichbar – Strom, Netzwerkkabel oder Adresse prüfen', 'unreachable');
  }
  _fail(msg, diag) {
    if (this.stopped) return;
    this._teardown();
    this._set('error', msg, diag || 'net');
    const wait = this.backoff; this.backoff = Math.min(this.backoff * 2, 60000);
    this.timers.retry = setTimeout(() => { if (!this.stopped) this._open(); }, wait);
  }
  _onMsg(b) {
    if (b.length < 6 || b[0] !== 6) return;
    const svc = b.readUInt16BE(2);
    if (svc === SVC.CONNECT_RES) {
      if (b[7] !== 0) { const e = CONNECT_ERR[b[7]]; return e ? this._fail(e[1], e[0]) : this._fail('Gateway hat die Verbindung abgelehnt (Status ' + b[7] + ')', 'refused'); }
      this.chan = b[6]; this.seqOut = 0; this.seqIn = 0;
      return this._up();
    }
    if (svc === SVC.STATE_RES) { if (b[7] === 0) this.hbMiss = 0; else this._fail(b[7] === 0x27 ? CONNECT_ERR[0x27][1] : 'Gateway kennt die Verbindung nicht mehr (Status ' + b[7] + ')', b[7] === 0x27 ? 'bus' : 'lost'); return; }
    if (svc === SVC.DISC) { this._sendRaw(frame(SVC.DISC_RES, Buffer.from([b[6], 0]))); return this._fail('Gateway hat die Verbindung beendet', 'lost'); }
    if (svc === SVC.TUN_ACK) {
      const w = this.waiting;
      if (w && b[7] === this.chan && b[8] === w.seq) {
        clearTimeout(w.timer);
        this.waiting = null;
        if (b[9] !== 0) { w.rej(new Error('Gateway meldet Fehler ' + b[9])); } else { this.seqOut = (this.seqOut + 1) & 255; w.res(); }
        this._pump();
      }
      return;
    }
    if (svc === SVC.TUN) {
      if (b[7] !== this.chan) return;
      const seq = b[8];
      this._sendRaw(frame(SVC.TUN_ACK, Buffer.from([4, this.chan, seq, 0])));
      if (seq === this.seqIn) { this.seqIn = (this.seqIn + 1) & 255; this._cemi(b.subarray(10)); }
      return;
    }
    if (svc === SVC.ROUTE) { this._cemi(b.subarray(6)); }
  }
  _cemi(c) {
    if (c.length < 11 || c[0] !== 0x29) return;               /* nur L_Data.ind */
    const off = 2 + c[1];
    if (c.length < off + 8) return;
    const ctrl2 = c[off + 1], dst = c.readUInt16BE(off + 4), len = c[off + 6];
    if (!(ctrl2 & 0x80)) return;                                 /* nur Gruppenadressen */
    const tp = c.subarray(off + 7);
    if (tp.length < 2) return;
    const apci = ((tp[0] & 0x03) << 2) | (tp[1] >> 6);
    const kind = apci === 0 ? 'read' : apci === 1 ? 'response' : apci === 2 ? 'write' : null;
    if (!kind) return;
    this.emit('telegram', { ga: gaStr(dst), kind, len, small: tp[1] & 0x3F, data: tp.subarray(2, 1 + len) });
  }
  _cemiBuf(ga, apdu, len) {
    const d = parseGA(ga);
    if (d == null) throw new Error('Ungültige Gruppenadresse ' + ga);
    return Buffer.from([0x11, 0x00, 0xBC, 0xE0, 0, 0, d >> 8, d & 255, len].concat(apdu));
  }
  _enqueue(cemi) {
    if (!this.ok) return Promise.reject(new Error('KNX-Gateway nicht verbunden'));
    if (this.cfg.mode === 'route') { const c = Buffer.from(cemi); c[0] = 0x29; this._sendRaw(frame(SVC.ROUTE, c)); return Promise.resolve(); }
    return new Promise((res, rej) => { this.queue.push({ cemi, res, rej }); this._pump(); });
  }
  _pump() {
    if (this.waiting || !this.queue.length || !this.ok || this.cfg.mode === 'route') return;
    const it = this.queue.shift();
    it.seq = this.seqOut;
    const f = frame(SVC.TUN, Buffer.concat([Buffer.from([4, this.chan, it.seq, 0]), it.cemi]));
    this.waiting = it;
    let tries = 0;
    const send = () => {
      this._sendRaw(f);
      it.timer = setTimeout(() => {
        if (++tries < 2) return send();
        this.waiting = null; it.rej(new Error('Keine Bestätigung vom KNX-Gateway'));
        this._fail('Gateway bestätigt Telegramme nicht mehr (2 × ' + (ACK_MS / 1000) + ' s gewartet)', 'noack');
      }, ACK_MS);
    };
    send();
  }
  write(ga, kind, val) { const a = apduWrite(kind, val); return this._enqueue(this._cemiBuf(ga, a.apdu, a.len)); }
  read(ga) { return this._enqueue(this._cemiBuf(ga, [0x00, 0x00], 1)); }
}

module.exports = { Knx, ACK_MS, CONNECT_ERR, parseGA, gaStr, decodeValue, decodeAuto, describeTelegram, f16enc, f16dec };
