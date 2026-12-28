'use strict';
/* HomeHub – Web-Push ohne Fremdpakete (Node-crypto).
   Verschlüsselung: RFC 8291 (aes128gcm, RFC 8188) · Absender-Kennung: VAPID, RFC 8292 (ES256-JWT).
   Inhalte werden Ende-zu-Ende verschlüsselt; Apple/Google sehen nur Ziel und Größe. */
const crypto = require('crypto'), https = require('https');

const b64u = b => Buffer.from(b).toString('base64url');
const fromB64u = s => Buffer.from(String(s || ''), 'base64url');

/* VAPID-Schlüsselpaar (P-256). Öffentlich: unkomprimierter Punkt (65 Byte) als base64url. */
function newVapid() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const pub = publicKey.export({ format: 'jwk' }), prv = privateKey.export({ format: 'jwk' });
  return { publicKey: b64u(Buffer.concat([Buffer.from([4]), fromB64u(pub.x), fromB64u(pub.y)])), privateJwk: prv };
}
function vapidJwt(endpoint, vapid, subject, now) {
  const aud = new URL(endpoint).origin;
  const head = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const body = b64u(JSON.stringify({ aud, exp: Math.floor((now || Date.now()) / 1000) + 12 * 3600, sub: subject }));
  const key = crypto.createPrivateKey({ key: vapid.privateJwk, format: 'jwk' });
  const sig = crypto.sign('sha256', Buffer.from(head + '.' + body), { key, dsaEncoding: 'ieee-p1363' });
  return head + '.' + body + '.' + b64u(sig);
}

/* Nachricht für ein Abo verschlüsseln (ein Datensatz, Kennung = öffentlicher Absenderschlüssel). */
function encrypt(payload, sub, opt) {
  opt = opt || {};
  const uaPublic = fromB64u(sub.keys && sub.keys.p256dh), auth = fromB64u(sub.keys && sub.keys.auth);
  if (uaPublic.length !== 65 || auth.length < 16) throw new Error('Ungültiges Push-Abo');
  const ecdh = crypto.createECDH('prime256v1');
  if (opt.asPrivate) ecdh.setPrivateKey(opt.asPrivate); else ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey();
  const shared = ecdh.computeSecret(uaPublic);
  const salt = opt.salt || crypto.randomBytes(16);
  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic]);
  const ikm = Buffer.from(crypto.hkdfSync('sha256', shared, auth, keyInfo, 32));
  const cek = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const plain = Buffer.concat([Buffer.from(payload), Buffer.from([2])]);   /* 0x02 = letzter Datensatz, keine Auffüllung */
  const c = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const ct = Buffer.concat([c.update(plain), c.final(), c.getAuthTag()]);
  const rs = Buffer.alloc(4); rs.writeUInt32BE(4096);
  return Buffer.concat([salt, rs, Buffer.from([asPublic.length]), asPublic, ct]);
}

/* Senden. Ergebnis: { ok, status, gone } – gone: Abo existiert nicht mehr (404/410) und kann gelöscht werden. */
function send(sub, payload, vapid, subject, opt) {
  opt = opt || {};
  return new Promise(resolve => {
    let u; try { u = new URL(sub.endpoint); } catch (e) { return resolve({ ok: false, status: 0, gone: true, error: 'Ungültiger Endpunkt' }); }
    if (u.protocol !== 'https:') return resolve({ ok: false, status: 0, gone: true, error: 'Nur https' });
    let body; try { body = encrypt(JSON.stringify(payload), sub); } catch (e) { return resolve({ ok: false, status: 0, gone: true, error: e.message }); }
    const headers = { 'Content-Type': 'application/octet-stream', 'Content-Encoding': 'aes128gcm', 'Content-Length': body.length, TTL: String(opt.ttl || 86400),
      Urgency: opt.urgency || 'normal', Authorization: 'vapid t=' + vapidJwt(sub.endpoint, vapid, subject) + ', k=' + vapid.publicKey };
    if (opt.topic) headers.Topic = opt.topic;
    /* Zertifikate der Push-Dienste werden geprüft (anders als bei den internen Apps) */
    const r = https.request({ hostname: u.hostname, port: u.port || 443, path: u.pathname + u.search, method: 'POST', headers, timeout: 10000 }, res => {
      res.resume();
      res.on('end', () => resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, gone: res.statusCode === 404 || res.statusCode === 410 }));
    });
    r.on('timeout', () => r.destroy(new Error('Zeitüberschreitung')));
    r.on('error', e => resolve({ ok: false, status: 0, gone: false, error: e.message }));
    r.end(body);
  });
}

module.exports = { newVapid, vapidJwt, encrypt, send, b64u, fromB64u };
