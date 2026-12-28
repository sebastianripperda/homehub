'use strict';
/* Tests für Web-Push (RFC 8291 / 8292) ohne Netz. Aufruf: node test-push.js */
const crypto = require('crypto');
const P = require('./push');
let failures = 0;
const ok = (n, c) => { console.log((c ? 'OK   ' : 'FAIL ') + n); if (!c) failures++; };
const u = P.fromB64u;

/* Entschlüsseln wie ein Browser (Gegenprobe) */
function decrypt(body, uaPrivate, uaPublic, auth) {
  const salt = body.subarray(0, 16), idlen = body[20], asPublic = body.subarray(21, 21 + idlen), ct = body.subarray(21 + idlen);
  const ecdh = crypto.createECDH('prime256v1'); ecdh.setPrivateKey(uaPrivate);
  const shared = ecdh.computeSecret(asPublic);
  const ikm = Buffer.from(crypto.hkdfSync('sha256', shared, auth, Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic]), 32));
  const cek = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const d = crypto.createDecipheriv('aes-128-gcm', cek, nonce); d.setAuthTag(ct.subarray(ct.length - 16));
  const plain = Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]);
  return { text: plain.subarray(0, plain.length - 1).toString(), delim: plain[plain.length - 1], rs: body.readUInt32BE(16) };
}

/* RFC 8291, Anhang A */
const A = {
  plain: 'When I grow up, I want to be a watermelon',
  asPrivate: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
  uaPublic: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
  uaPrivate: 'q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94',
  auth: 'BTBZMqHH6r4Tts7J_aSIgg',
  salt: 'DGv6ra1nlYgDCS1FRnbzlw',
  body: 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN'
};
const sub = { endpoint: 'https://push.example.invalid/x', keys: { p256dh: A.uaPublic, auth: A.auth } };
const body = P.encrypt(A.plain, sub, { asPrivate: u(A.asPrivate), salt: u(A.salt) });
ok('RFC 8291 Anhang A: verschlüsselte Nachricht stimmt Byte für Byte', P.b64u(body) === A.body);
const dec = decrypt(u(A.body), u(A.uaPrivate), u(A.uaPublic), u(A.auth));
ok('RFC 8291 Anhang A: Gegenprobe entschlüsselt', dec.text === A.plain && dec.delim === 2 && dec.rs === 4096);

/* Hin und zurück mit frischen Schlüsseln */
const ua = crypto.createECDH('prime256v1'); ua.generateKeys(); const auth = crypto.randomBytes(16);
const s2 = { endpoint: 'https://push.example.invalid/y', keys: { p256dh: P.b64u(ua.getPublicKey()), auth: P.b64u(auth) } };
const msg = JSON.stringify({ title: 'Statuslicht Rot', body: 'KNX antwortet nicht – Schalten nicht möglich' });
const d2 = decrypt(P.encrypt(msg, s2), ua.getPrivateKey(), ua.getPublicKey(), auth);
ok('Hin und zurück mit Umlauten', d2.text === msg);
let threw = false; try { P.encrypt('x', { endpoint: 'https://x', keys: { p256dh: 'abc', auth: 'abc' } }); } catch (e) { threw = true; }
ok('ungültiges Abo wird abgelehnt', threw);

/* VAPID */
const v = P.newVapid();
ok('VAPID: öffentlicher Schlüssel 65 Byte, unkomprimiert', u(v.publicKey).length === 65 && u(v.publicKey)[0] === 4);
const jwt = P.vapidJwt('https://fcm.googleapis.com/fcm/send/abc', v, 'https://portal.example.invalid', Date.UTC(2026, 11, 19));
const [h, b, sig] = jwt.split('.'), claims = JSON.parse(u(b).toString());
ok('VAPID: aud ist der Ursprung des Push-Dienstes', claims.aud === 'https://fcm.googleapis.com' && claims.sub === 'https://portal.example.invalid');
ok('VAPID: Ablauf 12 h', claims.exp === Date.UTC(2026, 11, 19) / 1000 + 12 * 3600);
const pk = u(v.publicKey), key = crypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: P.b64u(pk.subarray(1, 33)), y: P.b64u(pk.subarray(33)) }, format: 'jwk' });
ok('VAPID: Signatur (ES256) prüfbar', crypto.verify('sha256', Buffer.from(h + '.' + b), { key, dsaEncoding: 'ieee-p1363' }, u(sig)));
ok('VAPID: Kopf typ/alg', JSON.parse(u(h).toString()).alg === 'ES256');

console.log(failures ? failures + ' Fehler' : 'Alle Push-Tests bestanden');
process.exit(failures ? 1 : 0);
