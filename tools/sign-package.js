'use strict';
/* Signiert ein HomeHub-Paket (Aufruf aus tools/build-package.sh).
   node tools/sign-package.js --keys                        (nur Schlüssel anlegen/prüfen)
   node tools/sign-package.js <arbeitsordner mit payload.tar.gz>
   - Privater Schlüssel: ~/.homehub/signing-key.pem (wird beim ersten Mal angelegt, 0600, nie ins Repo).
   - Öffentlicher Schlüssel: install/update-pubkey.pem im Repo (kommt über den Installer nach /etc/homehub/).
   - Schreibt manifest.json (Version, Datum, Prüfsumme, Änderungen aus CHANGELOG.md) und manifest.sig. */
const fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto');
const SRC = path.resolve(__dirname, '..'), dir = path.resolve(process.argv[2] || '.');
const keyDir = path.join(os.homedir(), '.homehub'), keyF = path.join(keyDir, 'signing-key.pem'), pubF = path.join(SRC, 'install', 'update-pubkey.pem');
const die = m => { console.error('FEHLER: ' + m); process.exit(1); };

let priv;
if (fs.existsSync(keyF)) priv = crypto.createPrivateKey(fs.readFileSync(keyF, 'utf8'));
else {
  if (fs.existsSync(pubF)) die('Im Repo liegt schon ein öffentlicher Schlüssel (' + pubF + '), aber der private fehlt (' + keyF + '). ' +
    'Den privaten Schlüssel zurückkopieren – oder bewusst neu anfangen: install/update-pubkey.pem löschen, neu bauen und den Installer (--update) einmal auf dem Proxmox-Host ausführen.');
  const kp = crypto.generateKeyPairSync('ed25519');
  fs.mkdirSync(keyDir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(keyF, kp.privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
  priv = kp.privateKey;
  console.log('Neuer Signaturschlüssel angelegt: ' + keyF + ' (sicher aufbewahren, z. B. in Vaultwarden)');
}
const pubPem = crypto.createPublicKey(priv).export({ type: 'spki', format: 'pem' });
if (!fs.existsSync(pubF)) { fs.writeFileSync(pubF, pubPem); console.log('Öffentlicher Schlüssel geschrieben: install/update-pubkey.pem (bitte committen)'); }
else if (fs.readFileSync(pubF, 'utf8').trim() !== pubPem.trim()) die('Der private Schlüssel passt nicht zu install/update-pubkey.pem.');

if (process.argv[2] === '--keys') process.exit(0);   /* nur Schlüssel sicherstellen (vor dem Packen, der öffentliche gehört ins Paket) */
const pkg = JSON.parse(fs.readFileSync(path.join(SRC, 'package.json'), 'utf8'));
const payload = fs.readFileSync(path.join(dir, 'payload.tar.gz'));
/* Änderungen: Abschnitt „## <version>“ aus CHANGELOG.md (Aufzählungspunkte) */
const cl = fs.readFileSync(path.join(SRC, 'CHANGELOG.md'), 'utf8').split(/\r?\n/);
const i = cl.findIndex(l => l.startsWith('## ' + pkg.version + ' ') || l.trim() === '## ' + pkg.version);
const changes = [];
if (i >= 0) for (let j = i + 1; j < cl.length && !cl[j].startsWith('## '); j++) { const m = /^- (.*)$/.exec(cl[j]); if (m) changes.push(m[1].replace(/`/g, '')); }
else console.log('Hinweis: CHANGELOG.md hat keinen Abschnitt „## ' + pkg.version + '“ – das Paket enthält keine Änderungsliste.');
const manifest = Buffer.from(JSON.stringify({ name: 'homehub', version: pkg.version, created: new Date().toISOString(),
  payload: { file: 'payload.tar.gz', size: payload.length, sha256: crypto.createHash('sha256').update(payload).digest('hex') }, changes }, null, 1));
fs.writeFileSync(path.join(dir, 'manifest.json'), manifest);
fs.writeFileSync(path.join(dir, 'manifest.sig'), crypto.sign(null, manifest, priv).toString('base64') + '\n');
console.log('Signiert: HomeHub ' + pkg.version + ' (' + changes.length + ' Änderungen)');
