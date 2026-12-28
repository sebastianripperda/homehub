'use strict';
/* Testpakete für die Aktualisierung (test-update.js, tools/render-ui.js) – nicht für echte Pakete (tools/build-package.sh). */
const crypto = require('crypto'), zlib = require('zlib');
function tar(files) {
  const parts = [];
  for (const [name, data, type] of files) {
    const h = Buffer.alloc(512), d = Buffer.isBuffer(data) ? data : Buffer.from(data || '');
    h.write(name, 0, 100); h.write((type === '5' ? '0000755' : '0000644') + '\0', 100); h.write('0000000\0', 108); h.write('0000000\0', 116);
    h.write(d.length.toString(8).padStart(11, '0') + '\0', 124); h.write('00000000000\0', 136); h.write('        ', 148); h.write(type || '0', 156); h.write('ustar\0' + '00', 257);
    let sum = 0; for (const b of h) sum += b; h.write(sum.toString(8).padStart(6, '0') + '\0 ', 148);
    parts.push(h, d, Buffer.alloc((512 - d.length % 512) % 512));
  }
  parts.push(Buffer.alloc(1024));
  return Buffer.concat(parts);
}
/* opt: key (Schlüsselpaar), pkgVersion, server, evil, wrongSum, tamper, changes */
function pkg(version, kp, opt) {
  opt = opt || {};
  const files = [['./', '', '5'], ['./package.json', JSON.stringify({ name: 'homehub-portal', version: opt.pkgVersion || version })], ['./server.js', opt.server || "console.log('hallo');"]];
  if (opt.evil) files.push(['./../evil.js', 'x']);
  const payload = zlib.gzipSync(tar(files));
  const manifest = Buffer.from(JSON.stringify({ name: 'homehub', version, created: new Date().toISOString(), payload: { file: 'payload.tar.gz', size: payload.length, sha256: crypto.createHash('sha256').update(opt.wrongSum ? 'x' : payload).digest('hex') }, changes: opt.changes || ['Neu: Test'] }));
  const sig = crypto.sign(null, manifest, (opt.key || kp).privateKey).toString('base64');
  return tar([['manifest.json', manifest], ['manifest.sig', sig], ['payload.tar.gz', opt.tamper ? zlib.gzipSync(tar([['./server.js', 'boese()']])) : payload]]);
}
module.exports = { tar, pkg };
