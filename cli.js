#!/usr/bin/env node
'use strict';
/* HomeHub - Verwaltung auf der Konsole (aufgerufen ueber "homehub-admin") */
const fs = require('fs'), readline = require('readline');
const L = require('./lib');

const cmd = process.argv[2], args = process.argv.slice(3);
const touchRestart = () => { try { fs.writeFileSync(L.DATA_DIR + '/.restart', '1'); } catch (e) { /* egal */ } };
const die = m => { console.error('Fehler: ' + m); process.exit(1); };

function ask(q, hidden) {
  return new Promise(resolve => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) { rl._writeToOutput = s => { if (s.includes(q)) process.stdout.write(s); }; }
    rl.question(q, a => { rl.close(); if (hidden) process.stdout.write('\n'); resolve(a); });
  });
}
const normUrl = v => { v = String(v || '').trim(); if (!v) return ''; if (!/^[a-z]+:\/\//i.test(v)) v = 'http://' + v; return v.replace(/\/$/, ''); };
const hostOf = u => { try { return new URL(u).host; } catch (e) { return u; } };

async function main() {
  const D = L.load();
  switch (cmd) {
    case 'init': {
      const f = args[0]; if (!f) die('init <datei.json>');
      const c = JSON.parse(fs.readFileSync(f, 'utf8')); fs.unlinkSync(f);
      if (D.users.length) die('Das Portal ist bereits eingerichtet.');
      const un = L.slug(c.adminUser); if (!un) die('Ungültiger Benutzername');
      if (String(c.adminPassword || '').length < 8) die('Passwort zu kurz');
      D.users.push({ id: un, username: un, name: c.adminName || c.adminUser, initials: L.initials(c.adminName || un), role: 'Admin', pass: L.hashPw(c.adminPassword), sv: 0, apps: [], knx: 'control', knxRooms: [], tabletMode: 'all' });
      D.settings.publicUrl = String(c.publicUrl || '').replace(/\/$/, '');
      D.settings.trustedProxies = String(c.trustedProxy || '').split(/[\s,]+/).filter(Boolean);
      D.settings.directUrl = String(c.directUrl || '');
      const dom = String(c.domain || '').trim();
      const host = { jellyfin: 'jellyfin', paperless: 'paperless', vaultwarden: 'vault', hausai: 'ki', retrohub: 'retro' };
      for (const a of D.apps) {
        a.url = dom ? (c.scheme || 'https') + '://' + (host[a.id] || a.id) + '.' + dom : '';
        if (c.upstreams && c.upstreams[a.id]) a.upstream = normUrl(c.upstreams[a.id]);
      }
      if (c.knxGateway) { D.knx.gw = String(c.knxGateway); D.knx.port = +c.knxPort || 3671; D.knx.mode = c.knxMode || 'tunnel'; }
      const code = L.newCode(); D.emergency = L.hashPw(code.replace(/-/g, ''));
      L.save(D);
      console.log('RECOVERY_CODE=' + code);
      break;
    }
    case 'list-users':
      for (const u of D.users) console.log(u.username.padEnd(20), u.role.padEnd(10), u.name);
      break;
    case 'reset-password': {
      const un = L.slug(args[0]); const u = D.users.find(x => x.username === un);
      if (!u) die('Benutzer „' + (args[0] || '') + '“ gibt es nicht. Vorhandene Benutzer: homehub-admin list-users');
      let pw = args[1];
      if (!pw) {
        if (process.stdin.isTTY) { pw = await ask('Neues Passwort (leer = zufällig): ', true); }
        if (!pw) { pw = L.crypto.randomBytes(9).toString('base64url'); console.log('Neues Passwort: ' + pw); }
      }
      if (pw.length < 8) die('Das Passwort braucht mindestens 8 Zeichen.');
      u.pass = L.hashPw(pw); u.sv = (u.sv || 0) + 1; L.save(D); touchRestart();
      console.log('Passwort für „' + u.username + '“ wurde gesetzt. Bestehende Anmeldungen sind beendet.');
      break;
    }
    case 'add-admin': {
      const un = L.slug(args[0]); if (!un) die('add-admin <benutzername> [passwort]');
      if (D.users.some(x => x.username === un)) die('Diesen Benutzer gibt es schon.');
      let pw = args[1] || L.crypto.randomBytes(9).toString('base64url');
      D.users.push({ id: un, username: un, name: args[0], initials: L.initials(args[0]), role: 'Admin', pass: L.hashPw(pw), sv: 0, apps: [], knx: 'control', knxRooms: [], tabletMode: 'all' });
      L.save(D); touchRestart(); console.log('Admin „' + un + '“ angelegt. Passwort: ' + pw);
      break;
    }
    case 'new-code': {
      const c = L.newCode(); D.emergency = L.hashPw(c.replace(/-/g, '')); L.save(D); touchRestart();
      console.log('Neuer Wiederherstellungscode (wird nur jetzt angezeigt):\n\n  ' + c + '\n');
      break;
    }
    case 'set-public-url': {
      if (!args[0]) die('set-public-url https://portal.example.invalid');
      D.settings.publicUrl = args[0].replace(/\/$/, ''); L.save(D); touchRestart(); console.log('Öffentliche Adresse: ' + D.settings.publicUrl);
      break;
    }
    case 'set-vm': {
      /* set-vm <app-id> <qemu:100|lxc:101|->  Proxmox-Maschine einer App zuordnen (Neustart bei Störung) */
      const a = D.apps.find(x => x.id === args[0]); if (!a) die('set-vm <app-id> <qemu:ID|lxc:ID|->  (Apps: ' + D.apps.map(x => x.id).join(', ') + ')');
      const v = String(args[1] || '');
      if (v !== '-' && !/^(qemu|lxc):\d{1,9}$/.test(v)) die('Maschine als qemu:100 oder lxc:101 angeben (oder - zum Entfernen).');
      if (v !== '-' && D.proxmox && (D.proxmox.protected || []).includes(+v.split(':')[1])) die('Diese Maschine ist geschützt (Portal/Proxy).');
      a.vm = v === '-' ? '' : v; L.save(D); touchRestart();
      console.log(a.name + ': ' + (a.vm || 'keine Maschine'));
      break;
    }
    case 'set-proxmox': {
      /* set-proxmox <https://host:8006> <benutzer@pve!token> [geschuetzte-ids]
         Standardeingabe: 1. Zeile Token-Geheimnis, danach pve-root-ca.pem (Geheimnis nie als Argument -> nicht in ps/Logs) */
      if (args[0] === 'aus' || args[0] === '-') { delete D.proxmox; L.save(D); touchRestart(); console.log('Proxmox-Anbindung entfernt.'); break; }
      const url = String(args[0] || '').replace(/\/$/, ''), tokenId = String(args[1] || '');
      if (!/^https:\/\/[^\s/]+$/.test(url) || !/^[\w.-]+@[\w.-]+![\w.-]+$/.test(tokenId)) die('set-proxmox https://192.168.1.2:8006 homehub@pve!portal [120,121] < geheimnis-und-ca');
      const input = fs.readFileSync(0, 'utf8'), nl = input.indexOf('\n');
      const secret = (nl < 0 ? input : input.slice(0, nl)).trim(), ca = nl < 0 ? '' : input.slice(nl + 1).trim();
      if (!/^[0-9a-f-]{36}$/i.test(secret)) die('Token-Geheimnis fehlt oder hat ein unbekanntes Format (erste Zeile der Eingabe).');
      if (!/-----BEGIN CERTIFICATE-----/.test(ca)) die('pve-root-ca.pem fehlt (ab der zweiten Zeile der Eingabe).');
      const prot = String(args[2] || '').split(/[\s,]+/).filter(Boolean).map(Number).filter(n => n > 0);
      D.proxmox = { url, tokenId, secretEnc: L.enc(secret), ca: ca + '\n', protected: prot };
      L.save(D); touchRestart();
      console.log('Proxmox-Anbindung gespeichert: ' + url + ' · ' + tokenId + (prot.length ? ' · geschützt: ' + prot.join(', ') : ''));
      break;
    }
    case 'set-app-key': {
      /* set-app-key <app-id> [ctrl] – Schlüssel einer App über die Standardeingabe (nie als Argument, nie ausgegeben).
         ctrl = Steuer-Schlüssel für RetroHub (ab 10.4). Dienst vorher stoppen, danach starten. */
      const a = (D.apps || []).find(x => x.id === String(args[0] || ''));
      if (!a) die('set-app-key <app-id> [ctrl] < schlüssel  (App nicht gefunden)');
      const key = fs.readFileSync(0, 'utf8').trim();
      if (key.length < 16 || key.length > 400 || /\s/.test(key)) die('Schlüssel fehlt oder hat ein unbekanntes Format (Standardeingabe).');
      if (args[1] === 'ctrl') { if (!a.api || a.api.type !== 'retrohub') die('Einen Steuer-Schlüssel gibt es nur für RetroHub.'); a.api.ctrlEnc = L.enc(key); }
      else { if (!a.api || a.api.type === 'status') die('Diese App hat keine Anbindung mit Schlüssel.'); a.api.tokenEnc = L.enc(key); }
      L.save(D); touchRestart();
      console.log((args[1] === 'ctrl' ? 'Steuer-Schlüssel' : 'Schlüssel') + ' für „' + a.name + '“ gespeichert.');
      break;
    }
    case 'set-pbs': {
      /* set-pbs <https://host:8007> <benutzer@pbs!token> <datastore>  Sicherungen im Statuslicht (nur lesen)
         Standardeingabe: 1. Zeile Token-Geheimnis, danach das Zertifikat des Backup-Servers (PEM) */
      if (args[0] === 'aus' || args[0] === '-') { delete D.pbs; L.save(D); touchRestart(); console.log('Backup-Server-Anbindung entfernt.'); break; }
      const url = String(args[0] || '').replace(/\/$/, ''), tokenId = String(args[1] || ''), datastore = String(args[2] || '');
      if (!/^https:\/\/[^\s/]+$/.test(url) || !/^[\w.-]+@[\w.-]+![\w.-]+$/.test(tokenId) || !/^[\w.-]+$/.test(datastore)) die('set-pbs https://192.168.1.20:8007 homehub@pbs!statuslicht datastore1 < geheimnis-und-zertifikat');
      const input = fs.readFileSync(0, 'utf8'), nl = input.indexOf('\n');
      const secret = (nl < 0 ? input : input.slice(0, nl)).trim(), ca = nl < 0 ? '' : input.slice(nl + 1).trim();
      if (!/^[0-9a-f-]{36}$/i.test(secret)) die('Token-Geheimnis fehlt oder hat ein unbekanntes Format (erste Zeile der Eingabe).');
      if (!/-----BEGIN CERTIFICATE-----/.test(ca)) die('Zertifikat des Backup-Servers fehlt (ab der zweiten Zeile der Eingabe).');
      D.pbs = { url, tokenId, secretEnc: L.enc(secret), ca: ca + '\n', datastore };
      L.save(D); touchRestart();
      console.log('Backup-Server gespeichert: ' + url + ' · ' + tokenId + ' · Datastore ' + datastore);
      break;
    }
    case 'set-unifi': {
      /* set-unifi <https://192.168.1.1>  Anwesenheit (seit 2.8.0); API-Schlüssel über die Standardeingabe.
         Der Fingerabdruck des UDM-Zertifikats wird dabei gespeichert und ausgegeben. Geräte ordnet man in der Oberfläche zu. */
      if (args[0] === 'aus' || args[0] === '-') { delete D.presence; L.save(D); touchRestart(); console.log('Anwesenheit entfernt.'); break; }
      const url = String(args[0] || '').replace(/\/$/, '');
      if (!/^https:\/\/[^\s/]+$/.test(url)) die('set-unifi https://192.168.1.1 < api-schluessel');
      const key = fs.readFileSync(0, 'utf8').trim();
      if (!/^[\w.~+/=-]{16,200}$/.test(key)) die('API-Schlüssel fehlt oder hat ein unbekanntes Format (über die Standardeingabe).');
      const pr = await require('./unifi').probe(url);
      D.presence = Object.assign({}, D.presence || {}, { url, keyEnc: L.enc(key), fp: pr.fp, site: '' });
      L.save(D); touchRestart();
      console.log('UniFi-Konsole gespeichert: ' + url);
      console.log('Fingerabdruck: ' + pr.fp + (pr.subject ? ' (' + pr.subject + ')' : ''));
      console.log('Geräte je Person: Einstellungen › Anwesenheit.');
      break;
    }
    case 'set-proxy': {
      D.settings.trustedProxies = args.join(',').split(/[\s,]+/).filter(Boolean); L.save(D); touchRestart(); console.log('Vertrauenswürdige Proxys: ' + (D.settings.trustedProxies.join(', ') || '(keine)'));
      break;
    }
    case 'set-auth-domain': {
      /* Gemeinsame Anmeldung: Sitzungs-Cookie gilt fuer alle Subdomains dieser Domain. Leer = aus. */
      const d = String(args[0] || '').trim().toLowerCase().replace(/^\./, '');
      if (d === '-' || d === 'aus' || d === 'off') { D.settings.authDomain = ''; }
      else {
        if (!/^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/.test(d)) die('set-auth-domain beispiel.de   (oder: set-auth-domain aus)');
        const pu = hostOf(D.settings.publicUrl || '');
        if (!pu || !(pu === d || pu.endsWith('.' + d))) die('Die öffentliche Adresse (' + (D.settings.publicUrl || 'nicht gesetzt') + ') liegt nicht unter ' + d + '. Erst set-public-url setzen.');
        D.settings.authDomain = d;
      }
      L.save(D); touchRestart(); console.log('Anmelde-Domain: ' + (D.settings.authDomain || '(aus)'));
      break;
    }
    case 'export-proxy': {
      const json = args.includes('--json');
      const portal = D.settings.directUrl || 'http://127.0.0.1:8080';
      const rows = [];
      if (D.settings.publicUrl) rows.push({ name: 'HomeHub', host: hostOf(D.settings.publicUrl), upstream: portal.replace(/\/notfall$/, ''), embed: false });
      for (const a of D.apps) if (a.url) rows.push({ name: a.name, host: hostOf(a.url), upstream: a.upstream || '(nicht hinterlegt)', embed: !!a.embed });
      if (json) { console.log(JSON.stringify(rows, null, 2)); break; }
      console.log('# Host -> Upstream (für das separate Proxy-Script)');
      console.log('# [Rahmen] = Der Proxy muss X-Frame-Options und frame-ancestors entfernen, damit die Seite im Portal eingebettet werden kann.\n');
      if (!rows.length) console.log('# Noch keine oeffentlichen Portal- oder App-Adressen eingetragen.');
      for (const r of rows) console.log(r.host.padEnd(30), '->', r.upstream.padEnd(28), r.embed ? '[Rahmen]' : '');
      break;
    }
    case 'service-token': {
      /* service-token <name> [ip]  Zugang für einen Dienst (z. B. Haus-KI) anlegen. Der Schlüssel erscheint NUR auf der
         Standardausgabe (zum direkten Weiterreichen), Hinweise auf stderr. Rechte: die des Benutzers, in dessen Namen der Dienst fragt. */
      const name = String(args[0] || '').trim().slice(0, 40), ip = String(args[1] || '').trim();
      if (!name) die('service-token <name> [erlaubte-ip]');
      if (ip && !/^[0-9a-f.:]+$/i.test(ip)) die('Die erlaubte Adresse muss eine IP sein.');
      const token = 'hhs_' + L.crypto.randomBytes(32).toString('base64url');
      D.services = (D.services || []).concat([{ id: L.crypto.randomBytes(6).toString('hex'), name, ip, hash: L.crypto.createHash('sha256').update(token).digest('hex'), created: Date.now(), by: 'Konsole' }]);
      L.save(D); touchRestart();
      process.stdout.write(token + String.fromCharCode(10));
      console.error('Zugang „' + name + '“ angelegt' + (ip ? ' (nur von ' + ip + ')' : '') + '. Widerrufen: Einstellungen › Dienste.');
      break;
    }
    case 'status': {
      console.log('Benutzer: ' + D.users.length + ' · Anwendungen: ' + D.apps.length + ' · KNX-Geräte: ' + D.knx.devices.length);
      console.log('Öffentliche Adresse: ' + (D.settings.publicUrl || '(nicht gesetzt)'));
      console.log('Vertrauenswürdiger Proxy: ' + (D.settings.trustedProxies.join(', ') || '(keiner)'));
      console.log('Anmelde-Domain: ' + (D.settings.authDomain || '(aus)'));
      console.log('Wiederherstellungscode: ' + (D.emergency ? 'vorhanden' : 'fehlt'));
      break;
    }
    default:
      console.log([
        'homehub-admin <Befehl>',
        '',
        '  list-users                      Benutzer anzeigen',
        '  reset-password <benutzer> [pw]  Passwort setzen (ohne pw: Eingabe oder zufällig)',
        '  add-admin <benutzer> [pw]       Weiteren Admin anlegen',
        '  new-code                        Neuen Wiederherstellungscode erzeugen',
        '  set-public-url <url>            Öffentliche Adresse des Portals setzen',
        '  set-proxy <ip[,ip]>             Vertrauenswürdige Proxy-IP(s) setzen',
        '  set-auth-domain <domain|aus>    Gemeinsame Anmeldung für alle Subdomains (z. B. beispiel.de)',
        '  export-proxy [--json]           Host -> Upstream für das Proxy-Script ausgeben',
        '  set-proxmox <url> <token-id> [ids]  Proxmox-Neustart einrichten (Geheimnis + CA über Standardeingabe)',
        '  set-app-key <app-id> [ctrl]     Schlüssel einer App setzen (über Standardeingabe; ctrl = RetroHub-Steuer-Schlüssel)',
        '  set-vm <app-id> <qemu:ID|lxc:ID|->  Proxmox-Maschine einer App zuordnen',
        '  set-pbs <url> <token-id> <datastore>  Backup-Server lesend anbinden (Geheimnis + Zertifikat über Standardeingabe)',
        '  service-token <name> [ip]       Zugang für einen Dienst anlegen (Schlüssel nur auf stdout)',
        '  set-unifi <url>                 Anwesenheit über die UniFi-Konsole (API-Schlüssel über Standardeingabe)',
        '  status                          Kurzüberblick'
      ].join('\n'));
  }
}
main().catch(e => die(e.message));
