'use strict';
/* HomeHub – Anwesenheit über die UniFi-Konsole (UDM), nur lesen (seit 2.8.0).
   UniFi Network Integration API: GET /proxy/network/integration/v1/sites[/{id}/clients], Kopf X-API-KEY.
   Die UDM hat ein selbst signiertes Zertifikat: Beim Einrichten wird dessen SHA-256-Fingerabdruck gespeichert
   (Vertrauen beim ersten Mal, im Heimnetz). Der API-Schlüssel wird erst gesendet, wenn der Fingerabdruck passt –
   deshalb eine eigene kleine HTTP-Anfrage über tls.connect statt https.request. */
const tls = require('tls'), net = require('net');

const normFp = s => String(s || '').replace(/[^0-9a-f]/gi, '').toUpperCase();
const fpText = s => (normFp(s).match(/.{2}/g) || []).join(':');
const normMac = s => String(s || '').toLowerCase().replace(/[^0-9a-f]/g, '').replace(/(..)(?!$)/g, '$1:');

function target(url) {
  const u = new URL(url);
  if (u.protocol !== 'https:') throw new Error('Bitte die Adresse mit https:// angeben, z. B. https://192.168.1.1');
  return { host: u.hostname, port: +u.port || 443, hostHeader: u.host, servername: net.isIP(u.hostname) ? undefined : u.hostname };
}
function connect(url, timeout) {
  const t = target(url);
  return { t, s: tls.connect({ host: t.host, port: t.port, servername: t.servername, rejectUnauthorized: false, timeout: timeout || 8000 }) };
}
/* Fingerabdruck des Zertifikats holen, ohne etwas zu senden */
function probe(url) {
  return new Promise((res, rej) => {
    let c; try { c = connect(url, 6000); } catch (e) { return rej(e); }
    const { s } = c;
    s.once('secureConnect', () => { const cert = s.getPeerCertificate() || {}; s.destroy(); res({ fp: fpText(cert.fingerprint256), subject: (cert.subject && cert.subject.CN) || '', validTo: cert.valid_to || '' }); });
    s.once('timeout', () => { s.destroy(); rej(new Error('Keine Antwort von ' + url)); });
    s.once('error', e => rej(new Error('Nicht erreichbar: ' + e.message)));
  });
}
function dechunk(b) {
  const out = []; let i = 0;
  while (i < b.length) {
    const e = b.indexOf('\r\n', i); if (e < 0) break;
    const n = parseInt(b.slice(i, e).toString(), 16); if (!n) break;
    out.push(b.slice(e + 2, e + 2 + n)); i = e + 2 + n + 2;
  }
  return Buffer.concat(out);
}
/* GET mit API-Schlüssel; cfg: { url, key, fp } */
function get(cfg, path) {
  return new Promise((res, rej) => {
    let c; try { c = connect(cfg.url); } catch (e) { return rej(e); }
    const { s, t } = c, chunks = []; let size = 0, done = false;
    const fail = e => { if (done) return; done = true; s.destroy(); rej(e); };
    s.once('secureConnect', () => {
      const fp = normFp((s.getPeerCertificate() || {}).fingerprint256);
      if (!cfg.fp || fp !== normFp(cfg.fp)) return fail(Object.assign(new Error('Das Zertifikat der UniFi-Konsole passt nicht zum gespeicherten Fingerabdruck (' + fpText(fp) + '). Bitte in den Einstellungen neu prüfen.'), { code: 'cert' }));
      s.write('GET ' + path + ' HTTP/1.1\r\nHost: ' + t.hostHeader + '\r\nX-API-KEY: ' + String(cfg.key || '').replace(/[\r\n]/g, '') + '\r\nAccept: application/json\r\nUser-Agent: HomeHub\r\nConnection: close\r\n\r\n');
    });
    s.on('data', b => { size += b.length; if (size > 8e6) fail(new Error('Antwort der UniFi-Konsole zu groß')); else chunks.push(b); });
    s.once('timeout', () => fail(new Error('Keine Antwort von der UniFi-Konsole')));
    s.once('error', e => fail(new Error('UniFi-Konsole nicht erreichbar: ' + e.message)));
    s.once('end', () => {
      if (done) return; done = true;
      const buf = Buffer.concat(chunks), i = buf.indexOf('\r\n\r\n');
      if (i < 0) return rej(new Error('Unvollständige Antwort der UniFi-Konsole'));
      const head = buf.slice(0, i).toString(), m = /^HTTP\/1\.[01] (\d{3})/.exec(head), st = m ? +m[1] : 0;
      let body = buf.slice(i + 4); if (/\r\ntransfer-encoding:\s*chunked/i.test(head)) body = dechunk(body);
      if (st === 401 || st === 403) return rej(Object.assign(new Error('Die UniFi-Konsole lehnt den API-Schlüssel ab (HTTP ' + st + ').'), { code: 'auth' }));
      if (st !== 200) return rej(new Error('UniFi-Konsole antwortet mit HTTP ' + st + (st === 404 ? ' – UniFi Network 9 oder neuer nötig (Integrations-API)' : '')));
      try { res(JSON.parse(body.toString())); } catch (e) { rej(new Error('Antwort der UniFi-Konsole ist kein JSON')); }
    });
  });
}
const BASE = '/proxy/network/integration/v1/sites';
/* Alle gerade verbundenen Geräte: [{ mac, name, ip, type }] */
async function listClients(cfg) {
  let site = cfg.site;
  if (!site) {
    const r = await get(cfg, BASE + '?limit=50'), d = (r && r.data) || [];
    const s = d.find(x => /^default$/i.test(x.internalReference || '') || /^default$/i.test(x.name || '')) || d[0];
    if (!s || !s.id) throw new Error('Die UniFi-Konsole meldet keine Site.');
    site = s.id;
  }
  const out = [];
  for (let off = 0; off < 3000; off += 200) {
    const r = await get(cfg, BASE + '/' + encodeURIComponent(site) + '/clients?offset=' + off + '&limit=200'), d = (r && r.data) || [];
    out.push(...d);
    if (d.length < 200 || (r.totalCount && out.length >= r.totalCount)) break;
  }
  return { site, clients: out.map(c => ({ mac: normMac(c.macAddress), name: String(c.name || c.hostname || '').slice(0, 60), ip: String(c.ipAddress || ''), type: c.type === 'WIRED' ? 'LAN' : c.type === 'WIRELESS' ? 'WLAN' : String(c.type || '') })).filter(c => c.mac.length === 17) };
}
module.exports = { probe, get, listClients, normFp, fpText, normMac };
