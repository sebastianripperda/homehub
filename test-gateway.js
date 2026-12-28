'use strict';
/* Gateway-Diagnose des KNX-Clients gegen einen simulierten Gateway (UDP auf 127.0.0.1) */
const dgram = require('dgram');
const { Knx, ACK_MS } = require('./knx.js');
let fails = 0;
const ok = (name, cond, extra) => { console.log((cond ? 'OK   ' : 'FAIL ') + name + (cond || extra === undefined ? '' : ' → ' + extra)); if (!cond) fails++; };

/* Simulierter Gateway: mode 'reject' (Status), 'silent' (nie antworten), 'noack' (verbinden, Telegramme nie bestätigen) */
function fakeGw(mode, status) {
  return new Promise(res => {
    const s = dgram.createSocket('udp4');
    s.on('message', (b, r) => {
      const svc = b.readUInt16BE(2);
      if (svc !== 0x0205 || mode === 'silent') return;
      const body = Buffer.from([1, mode === 'reject' ? status : 0, 8, 1, 127, 0, 0, 1, 0, 0, 4, 4, 0x11, 0x01]);
      const h = Buffer.from([6, 0x10, 0x02, 0x06, 0, 6 + body.length]);
      s.send(Buffer.concat([h, body]), r.port, r.address);
    });
    s.bind(0, '127.0.0.1', () => res(s));
  });
}
function waitState(k, want, ms) {
  return new Promise(res => {
    const t = setTimeout(() => { k.removeListener('state', on); res(false); }, ms);
    const on = s => { if (s === want) { clearTimeout(t); k.removeListener('state', on); res(true); } };
    k.on('state', on);
  });
}

(async () => {
  /* 1. Tunnelplätze belegt (Status 36) */
  let gw = await fakeGw('reject', 0x24), k = new Knx();
  k.configure({ gw: '127.0.0.1', port: gw.address().port, mode: 'tunnel' });
  await waitState(k, 'error', 3000);
  ok('Status 36 → Art „busy“ mit verständlichem Text', k.diag === 'busy' && /Tunnelplätze sind belegt/.test(k.lastErr), k.diag + ' / ' + k.lastErr);
  k.stop(); gw.close();

  /* 2. Status 34 (so meldete es der Raspberry-Gateway) */
  gw = await fakeGw('reject', 0x22); k = new Knx();
  k.configure({ gw: '127.0.0.1', port: gw.address().port, mode: 'tunnel' });
  await waitState(k, 'error', 3000);
  ok('Status 34 → „busy“ mit Hinweis auf etwa 2 min', k.diag === 'busy' && /Status 34/.test(k.lastErr) && /2 min/.test(k.lastErr), k.lastErr);
  k.stop(); gw.close();

  /* 3. Kein Busanschluss (Status 39) */
  gw = await fakeGw('reject', 0x27); k = new Knx();
  k.configure({ gw: '127.0.0.1', port: gw.address().port, mode: 'tunnel' });
  await waitState(k, 'error', 3000);
  ok('Status 39 → „bus“', k.diag === 'bus' && /KNX-Bus/.test(k.lastErr), k.lastErr);
  k.stop(); gw.close();

  /* 4. Rechner da, KNX-Dienst schweigt (127.0.0.1 antwortet auf Port 80 mit Abweisung oder Annahme) */
  gw = await fakeGw('silent'); k = new Knx();
  k.configure({ gw: '127.0.0.1', port: gw.address().port, mode: 'tunnel' });
  await waitState(k, 'error', 9000);
  ok('Keine Verbindungsantwort, Rechner erreichbar → „noservice“', k.diag === 'noservice' && /erreichbar, aber/.test(k.lastErr), k.diag + ' / ' + k.lastErr);
  k.stop(); gw.close();

  /* 5. Rechner fehlt ganz (Dokumentationsnetz, nie erreichbar) */
  k = new Knx();
  k.configure({ gw: '192.0.2.1', port: 3671, mode: 'tunnel' });
  await waitState(k, 'error', 9000);
  ok('Keine Antwort, Rechner nicht erreichbar → „unreachable“', k.diag === 'unreachable' && /nicht erreichbar/.test(k.lastErr), k.diag + ' / ' + k.lastErr);
  k.stop();

  /* 6. Verbunden, aber Telegramme werden nicht bestätigt: erst nach 2 × ACK_MS aufgeben */
  gw = await fakeGw('noack'); k = new Knx();
  k.configure({ gw: '127.0.0.1', port: gw.address().port, mode: 'tunnel' });
  ok('Verbindung zum simulierten Gateway steht', await waitState(k, 'connected', 3000));
  const t0 = Date.now();
  let err = '';
  await k.write('1/1/1', 'bool', true).catch(e => { err = e.message; });
  const dt = Date.now() - t0;
  ok('Unbestätigtes Telegramm: Fehler erst nach etwa 2 × ' + ACK_MS + ' ms', dt >= 2 * ACK_MS - 100 && dt < 2 * ACK_MS + 1500 && /Bestätigung/.test(err), dt + ' ms / ' + err);
  ok('… und Art „noack“', k.diag === 'noack', k.diag);
  k.stop(); gw.close();

  ok('stop() leert die Diagnose', k.diag === '' && k.lastErr === '');
  console.log(fails ? fails + ' Fehler' : 'Gateway-Diagnose: alles OK');
  process.exit(fails ? 1 : 0);
})();
