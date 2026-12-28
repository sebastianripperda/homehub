'use strict';
/* HomeHub – Proxmox-API (nur Status lesen und Neustart) mit eigenem API-Token.
   Der Token hat nur VM.PowerMgmt + VM.Audit auf den zugeordneten Maschinen (siehe mockup/konzept-neustart.md),
   dazu nur lesend Datastore.Audit + VM.Audit auf /storage und /vms (Sicherungen, Speicher; mockup/konzept-hoststatus.md).
   TLS: Zertifikatskette wird gegen die Proxmox-Root-CA (pve-root-ca.pem) geprüft; der Hostname nicht,
   weil Proxmox per IP angesprochen wird. Ohne passende CA wird nicht verbunden (Token bleibt geheim). */
const https = require('https');

/* Eine API-Anfrage an Proxmox VE oder den Backup-Server (gleiches JSON-Format { data }). */
function request(cfg, auth, defPort, method, path, params) {
  const u = new URL(cfg.url);
  return new Promise((resolve, reject) => {
    const body = params ? new URLSearchParams(params).toString() : '';
    const headers = { Authorization: auth, Accept: 'application/json' };
    if (method !== 'GET') { headers['Content-Type'] = 'application/x-www-form-urlencoded'; headers['Content-Length'] = Buffer.byteLength(body); }
    const r = https.request({ hostname: u.hostname, port: u.port || defPort, path: '/api2/json' + path, method, headers, ca: cfg.ca, rejectUnauthorized: true,
      checkServerIdentity: () => undefined, timeout: cfg.timeout || 10000 }, res => {
      const ch = []; res.on('data', c => ch.push(c));
      res.on('end', () => {
        let j = null; try { j = JSON.parse(Buffer.concat(ch).toString('utf8')); } catch (e) { /* kein JSON */ }
        if (res.statusCode === 401) return reject(new Error(u.host + ' lehnt den Token ab (401).'));
        if (res.statusCode === 403) return reject(new Error('Keine Berechtigung (403) – ist die Maschine bzw. der Datastore für den HomeHub-Token freigegeben?'));
        if (res.statusCode >= 400) return reject(new Error('Proxmox meldet HTTP ' + res.statusCode + (j && j.errors ? ': ' + JSON.stringify(j.errors) : res.statusMessage ? ': ' + res.statusMessage : '')));
        resolve(j ? j.data : null);
      });
    });
    r.on('timeout', () => r.destroy(new Error(u.host + ' antwortet nicht (Zeitüberschreitung).')));
    r.on('error', e => reject(/self.signed|unable to verify|certificate/i.test(e.message) ? new Error('Zertifikat von ' + u.host + ' passt nicht zum hinterlegten.') : e));
    r.end(body);
  });
}

function client(cfg) {
  const req = (method, path, params) => request(cfg, 'PVEAPIToken=' + cfg.tokenId + '=' + cfg.secret, 8006, method, path, params);
  const base = m => '/nodes/' + encodeURIComponent(m.node) + '/' + m.type + '/' + m.vmid;
  return {
    /* Maschinen, die der Token sehen darf */
    machines: async () => ((await req('GET', '/cluster/resources?type=vm')) || [])
      .filter(x => x.type === 'qemu' || x.type === 'lxc').map(x => ({ key: x.type + ':' + x.vmid, vmid: x.vmid, type: x.type, name: x.name || '', node: x.node, status: x.status, uptime: x.uptime || 0, cpu: x.cpu || 0, disk: x.disk || 0, maxdisk: x.maxdisk || 0 })),
    status: m => req('GET', base(m) + '/status/current'),
    /* eigene Rechte: { '/vms/100': { 'VM.PowerMgmt': 1, ... }, ... } */
    perms: async () => (await req('GET', '/access/permissions')) || {},
    storages: async () => ((await req('GET', '/cluster/resources?type=storage')) || []).map(x => ({ id: x.storage, node: x.node, type: x.plugintype || '', content: x.content || '',
      active: x.status === 'available', used: x.disk || 0, total: x.maxdisk || 0, usedPct: x.maxdisk ? 100 * (x.disk || 0) / x.maxdisk : 0, shared: !!x.shared })),
    backups: async (node, storage) => ((await req('GET', '/nodes/' + encodeURIComponent(node) + '/storage/' + encodeURIComponent(storage) + '/content?content=backup')) || [])
      .map(x => ({ vmid: +x.vmid, ctime: (x.ctime || 0) * 1000, verify: x.verification && x.verification.state || '', size: x.size || 0 })),
    action: (m, a, p) => req('POST', base(m) + '/status/' + a, p),
    task: (node, upid) => req('GET', '/nodes/' + encodeURIComponent(node) + '/tasks/' + encodeURIComponent(upid) + '/status')
  };
}

/* Proxmox Backup Server: nur lesen (Token mit Rolle DatastoreAudit auf dem Datastore).
   cfg.ca = Zertifikat des Backup-Servers (selbst signiert, dient als Vertrauensanker). */
function pbsClient(cfg) {
  const req = (method, path) => request(cfg, 'PBSAPIToken=' + cfg.tokenId + ':' + cfg.secret, 8007, method, path);
  return {
    /* Sicherungen: [{ type: 'ct'|'vm'|'host', id, time(ms), verify }] */
    snapshots: async () => ((await req('GET', '/admin/datastore/' + encodeURIComponent(cfg.datastore) + '/snapshots')) || [])
      .map(x => ({ type: x['backup-type'], id: String(x['backup-id']), time: (x['backup-time'] || 0) * 1000, verify: x.verification && x.verification.state || '', size: x.size || 0 }))
  };
}

module.exports = { client, pbsClient };
