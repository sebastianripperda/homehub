/* Freie Portgruppe je Lauf (wie test-restart.js), damit parallele Läufe und render-ui.js nicht kollidieren; HH_TEST_PORT setzt sie fest */
const TP = Number(process.env.HH_TEST_PORT) || 20000 + Math.floor(Math.random() * 4000) * 10;
const dgram=require('dgram'),{spawn,execSync}=require('child_process'),fs=require('fs'),os=require('os'),crypto=require('crypto');
const TEST_PASSWORD=crypto.randomBytes(24).toString('hex');
const dir=fs.mkdtempSync(os.tmpdir()+'/hh-');
const env=Object.assign({},process.env,{HOMEHUB_DATA:dir,PORT:String(TP),HOST:'127.0.0.1',HOMEHUB_NO_NETCHECK:'1',HOMEHUB_HIST_MS:'1500'});
fs.writeFileSync(dir+'/init.json',JSON.stringify({adminUser:'Max',adminName:'Max Muster',adminPassword:TEST_PASSWORD,publicUrl:'https://portal.example.invalid',trustedProxy:'192.168.1.2',upstreams:{jellyfin:'192.168.1.20:8096'}}));
const out=execSync('node cli.js init '+dir+'/init.json',{env}).toString();
const code=/RECOVERY_CODE=(\S+)/.exec(out)[1];console.log('code',code);
// fake gateway
const got=[];const gw=dgram.createSocket('udp4');
const frame=(svc,body)=>{const b=Buffer.alloc(6+body.length);b[0]=6;b[1]=0x10;b.writeUInt16BE(svc,2);b.writeUInt16BE(6+body.length,4);Buffer.from(body).copy(b,6);return b};
let peer=null,seq=0;const answer={};const discFrom=[];
gw.on('message',(b,r)=>{const svc=b.readUInt16BE(2);peer=r;
 if(svc===0x0205)gw.send(frame(0x0206,[7,0,8,1,127,0,0,1,0x0e,0x57,4,4,0x11,0x01]),r.port,r.address);
 else if(svc===0x0420){gw.send(frame(0x0421,[4,7,b[8],0]),r.port,r.address);const c=b.subarray(10);got.push(c);const dst=c[6]<<8|c[7]; const ga=((dst>>11)&31)+'/'+((dst>>8)&7)+'/'+(dst&255);if(c[9]===0&&(c[10]&0xC0)===0&&c[8]===1&&answer[ga])setTimeout(()=>gw.send(answer[ga](),peer.port,peer.address),50);}
 else if(svc===0x0207)gw.send(frame(0x0208,[7,0]),r.port,r.address);
 else if(svc===0x0209)discFrom.push(r.port);
});
gw.bind(TP+1,'127.0.0.1');
const srv=spawn('node',['server.js'],{env,stdio:['ignore','pipe','pipe']});
srv.stdout.on('data',d=>process.stdout.write('[srv] '+d));srv.stderr.on('data',d=>process.stdout.write('[srv-err] '+d));
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
let cookie='';
async function api(m,p,b){const r=await fetch('http://127.0.0.1:'+(TP)+''+p,{method:m,headers:{'Content-Type':'application/json','X-Requested-With':'HomeHub',cookie},body:b?JSON.stringify(b):undefined});
 const sc=r.headers.get('set-cookie');if(sc&&sc.includes('hh_sid=')&&!sc.includes('Max-Age=0'))cookie=sc.split(';')[0];
 let j=null;try{j=await r.json()}catch(e){}return {s:r.status,j}}

let failures=0;const ok=(n,c)=>{console.log((c?'OK   ':'FAIL ')+n);if(!c)failures++;};
(async()=>{
 await sleep(1500);
 await api('POST','/api/login',{username:'Max',password:TEST_PASSWORD});
 const me=(await api('GET','/api/me')).j;
 ok('App-URLs ohne Domäne leer',me.apps.every(a=>a.url===''));
 ok('interne Dienstadresse bleibt erhalten',me.apps.find(a=>a.id==='jellyfin').upstream==='http://192.168.1.20:8096');
 const proxyRows=JSON.parse(execSync('node cli.js export-proxy --json',{env}).toString());
 ok('Proxy-Liste ohne leere App-Hostnamen',proxyRows.length===1&&proxyRows[0].host==='portal.example.invalid');
 const {f16enc}=require('./knx.js');
 const ind=(ga,apdu,len)=>{const [a,b2,c]=ga.split('/').map(Number);const d=(a<<11)|(b2<<8)|c;return frame(0x0420,[4,7,seq++,0,0x29,0,0xBC,0xE0,0x11,0x01,d>>8,d&255,len,...apdu])};
 const push=(ga,apdu,len)=>gw.send(ind(ga,apdu,len),peer.port,peer.address);
 answer['1/1/3']=()=>ind('1/1/3',[0,0x41],1); // Schaltstatus Dimmer: an
 const cfg={knx:{gw:'127.0.0.1',port:TP+1,mode:'tunnel',sceneRooms:{film:['wohn','nix']}},rooms:[{id:'wohn',name:'Wohnzimmer'},{id:'bad',name:'Bad'}],
  devices:[
   {id:'l1',room:'wohn',name:'Licht',type:'light',ga:'1/1/1',gaStatus:'1/1/9'},
   {id:'dm',room:'wohn',name:'Dimmer',type:'dimmer',ga:'1/1/2',gaSwitch:'1/1/4',gaStatus:'1/1/5',gaSwitchStatus:'1/1/3'},
   {id:'dn',room:'wohn',name:'Dimmer ohne Schalt',type:'dimmer',ga:'1/2/2'},
   {id:'b1',room:'wohn',name:'Rollo',type:'blind',ga:'2/1/1',gaMove:'2/1/3',gaStop:'2/1/2'},
   {id:'b2',room:'bad',name:'Rollo nur Auf/Ab',type:'blind',gaMove:'2/2/3'},
   {id:'th',room:'bad',name:'Heizung',type:'thermo',ga:'3/1/1',gaStatus:'3/1/2',gaTargetStatus:'3/1/3'},
   {id:'hz',room:'bad',name:'Heizung MDT',type:'thermo',gaStatus:'5/0/3',gaTargetStatus:'5/2/3',gaShift:'5/1/3',shiftMax:7},
   {id:'dup',room:'bad',name:'Doppelt',type:'light',ga:'1/1/1'},
   {id:'x1',room:'bad',name:'Ohne GA',type:'light'},
   {id:'x2',room:'bad',name:'Blind leer',type:'blind'}],
  apps:me.apps.map(a=>({...a,url:'http://127.0.0.1:'+(TP)+''})),users:[]};
 let r=await api('PUT','/api/admin/config',cfg);ok('config: 2 erwartete Fehler',r.j.errors.length===2);console.log(JSON.stringify(r.j.errors));
 await sleep(1200);
 let st=(await api('GET','/api/knx/state')).j;ok('verbunden',st.ok);
 const dev=id=>st.devices.find(d=>d.id===id);
 const refresh=async()=>{st=(await api('GET','/api/knx/state')).j};
 ok('8 Geraete (Doppelt erlaubt)',st.devices.length===8);
 ok('Rueckmeldung: vor dem ersten Auslesen nur Geraete ohne Status-Adresse unbekannt',dev('dn').nofb===true&&dev('l1').nofb===false);
 ok('sceneRooms gefiltert',JSON.stringify(st.sceneRooms)==='{"film":["wohn"]}');
 r=await api('PUT','/api/admin/config',{knx:{sceneRooms:{film:['wohn']}}});
 ok('nur sceneRooms speichern laesst das Gateway stehen',r.j.ok&&(await api('GET','/api/me')).j.knx.gw==='127.0.0.1');
 // ---- Live-Ereignisse (SSE) ----
 const evs=[];let sseRes=null;
 await new Promise((res,rej)=>{const q=require('http').request({host:'127.0.0.1',port:TP,path:'/api/events',headers:{cookie}},rs=>{sseRes=rs;ok('/api/events als text/event-stream',/text\/event-stream/.test(rs.headers['content-type']));let buf='';rs.on('data',c=>{buf+=c;let i;while((i=buf.indexOf('\n\n'))>=0){const blk=buf.slice(0,i);buf=buf.slice(i+2);const ev=/^event: (.*)$/m.exec(blk),da=/^data: (.*)$/m.exec(blk);if(ev&&da)evs.push({ev:ev[1],d:JSON.parse(da[1])});}});res();});q.on('error',rej);q.end();});
 await sleep(400);
 ok('SSE: Startereignisse status und knx',evs.some(e=>e.ev==='status'&&e.d.sl&&e.d.status)&&evs.some(e=>e.ev==='knx'&&Array.isArray(e.d.devices)));
 evs.length=0;
 await api('POST','/api/knx/set',{changes:[{id:'l1',on:true}]});await sleep(600);
 const kev=evs.find(e=>e.ev==='knx');ok('SSE: Schalten loest knx-Ereignis aus',!!kev&&kev.d.devices.find(d=>d.id==='l1').on===true);
 for(let i=0;i<50&&!(await api('GET','/api/knx/state')).j.devices.find(d=>d.id==='l1').nofb;i++)await sleep(100);await sleep(400); // erstes Auslesen abwarten (meldet einmal nofb, Ereignis entprellt)
 evs.length=0;await sleep(700);ok('SSE: ohne Aenderung keine Wiederholung',!evs.some(e=>e.ev==='knx'));
 await api('PUT','/api/admin/config',{knx:{sceneRooms:{film:[]}}});await sleep(800);
 ok('SSE: Konfigurationsaenderung -> reload mit Verursacher',evs.some(e=>e.ev==='reload'&&e.d.by==='max'));
 sseRes.destroy();
 // Verbindungs-Lesen: Schaltstatus kam als Antwort
 await sleep(500);await refresh();ok('Dimmer an durch Schaltstatus-Antwort',dev('dm').on===true&&dev('dm').fb===true);
 // Helligkeitsstatus als u8
 push('1/1/5',[0,0x80,128],2);await sleep(200);await refresh();ok('Dimmer Level ~50 % aus Status u8',dev('dm').level===50&&dev('dm').on);
 push('1/1/5',[0,0x80,0],2);await sleep(200);await refresh();ok('Dimmer aus bei 0 %',dev('dm').on===false);
 // Statustelegramm als bool auf Helligkeits-Status
 push('1/1/5',[0,0x81],1);await sleep(200);await refresh();ok('Dimmer an bei bool auf Status',dev('dm').on===true);
 // Dimmer ohne Status: Schaltadresse nicht vorhanden -> Rueckmeldung bool auf ga
 push('1/2/2',[0,0x80,255],2);await sleep(200);await refresh();ok('Dimmer ohne Status folgt Befehls-GA',dev('dn').on&&dev('dn').level===100);
 // Schalten
 got.length=0;
 r=await api('POST','/api/knx/set',{changes:[{id:'dm',on:false}]});await sleep(200);
 ok('Dimmer aus -> Schaltadresse 1/1/4 (0)',got.some(c=>c[6]===0x09&&c[7]===4&&c[10]===0x80)&&r.s===200);
 got.length=0;await api('POST','/api/knx/set',{changes:[{id:'dm',on:true,level:70}]});await sleep(200);
 ok('Dimmer 70 % -> Schalt Ein + Helligkeit 178',got.some(c=>c[7]===4&&c[10]===0x81)&&got.some(c=>c[7]===2&&c[11]===179));
 got.length=0;await api('POST','/api/knx/set',{changes:[{id:'dn',on:false}]});await sleep(200);
 ok('Dimmer ohne Schaltadresse aus -> Helligkeit 0',got.some(c=>c[6]===0x0A&&c[7]===2&&c[11]===0));
 // Rollladen
 got.length=0;r=await api('POST','/api/knx/cmd',{id:'b1',cmd:'down'});await sleep(150);
 ok('Rollo ab -> Auf/Ab-GA 2/1/3 = 1',r.s===200&&got.some(c=>c[6]===0x11&&c[7]===3&&c[10]===0x81));
 got.length=0;await api('POST','/api/knx/cmd',{id:'b1',cmd:'down'});await sleep(150);
 ok('Rollo ab erneut gesendet (auch wenn schon unten)',got.length===1);
 got.length=0;await api('POST','/api/knx/cmd',{id:'b1',cmd:'stop'});await sleep(150);ok('Stopp 2/1/2',got.some(c=>c[7]===2&&c[6]===0x11));
 got.length=0;r=await api('POST','/api/knx/set',{changes:[{id:'b2',pos:100},{id:'b2',pos:40}]});await sleep(150);
 ok('Rollo nur Auf/Ab: 40 % -> Fehler',r.s===502&&got.length===1);
 r=await api('POST','/api/knx/cmd',{id:'b2',cmd:'stop'});ok('Stopp ohne GA -> 400',r.s===400);
 await refresh();ok('caps',dev('b2').caps.move&&!dev('b2').caps.pos&&dev('b1').caps.stop);
 // Thermostat
 await refresh();ok('Ist unbekannt = null',dev('th').cur===null);
 const t=f16enc(20.5);push('3/1/2',[0,0x80,t[0],t[1]],3);const t2=f16enc(22);push('3/1/3',[0,0x80,t2[0],t2[1]],3);await sleep(250);await refresh();
 ok('Ist 20.5 / Soll 22',dev('th').cur===20.5&&dev('th').target===22);
 // Heizung mit Sollwertverschiebung (2.15.0): 5/1/3 = 0x29 0x03, Wert in c[11..12]
 const f16push=(ga,v)=>{const b=f16enc(v);push(ga,[0,0x80,b[0],b[1]],3)};
 const sentF16=(hi,lo)=>{const c=got.filter(c=>c[6]===hi&&c[7]===lo&&c[10]===0x80).pop();return c?require('./knx.js').f16dec(c[11],c[12]):null};
 f16push('5/2/3',21.5);f16push('5/0/3',20.8);await sleep(250);await refresh();
 const adm=async id=>(await api('GET','/api/me')).j.knx.devices.find(d=>d.id===id);
 ok('Verschiebung: Admin sieht shiftMax und unbekannte Verschiebung, Status ohne',(await adm('hz')).shiftMax===7&&(await adm('hz')).shift===null&&dev('hz').shift===undefined&&dev('hz').target===21.5&&dev('hz').cur===20.8);
 got.length=0;r=await api('POST','/api/knx/set',{changes:[{id:'hz',target:22}]});await sleep(200);
 ok('Verschiebung: Soll 22 bei 21,5 und unbekannter Verschiebung -> +0,5 K auf 5/1/3',r.s===200&&Math.abs(sentF16(0x29,3)-0.5)<0.01);
 f16push('5/2/3',22);await sleep(200);await refresh();ok('Verschiebung: Soll-Status passt -> keine Grenze',dev('hz').target===22&&dev('hz').limit===null);
 f16push('5/1/3',2);f16push('5/2/3',23.5);await sleep(250);await refresh();ok('Verschiebung vom Taster am Bus uebernommen',(await adm('hz')).shift===2&&dev('hz').target===23.5);
 got.length=0;await api('POST','/api/knx/set',{changes:[{id:'hz',target:24}]});await sleep(200);
 ok('Verschiebung: Soll 24 nach Taster +2 K -> +2,5 K',Math.abs(sentF16(0x29,3)-2.5)<0.01);
 f16push('5/2/3',24);await sleep(150);
 f16push('5/1/3',6);f16push('5/2/3',20);await sleep(250);
 got.length=0;await api('POST','/api/knx/set',{changes:[{id:'hz',target:22}]});await sleep(200);await refresh();
 ok('Verschiebung: Grenze ±7 K -> 7 K gesendet, „waermer“ gesperrt',Math.abs(sentF16(0x29,3)-7)<0.01&&dev('hz').limit==='up'&&dev('hz').target===21);
 f16push('5/2/3',21);await sleep(200);await refresh();ok('Verschiebung: Soll-Status nach Kappung bleibt Grenze',dev('hz').limit==='up');
 got.length=0;await api('POST','/api/knx/set',{changes:[{id:'hz',target:20}]});await sleep(200);await refresh();
 ok('Verschiebung: kälter hebt die Grenze auf',Math.abs(sentF16(0x29,3)-6)<0.01&&dev('hz').limit===null);
 f16push('5/2/3',19);await sleep(200);await refresh();ok('Verschiebung: Aktor kappt selbst (Soll-Status unter Wunsch) -> Grenze oben',dev('hz').limit==='up'&&dev('hz').target===19);
 got.length=0;await api('POST','/api/knx/set',{changes:[{id:'hz',target:5}]});await sleep(200);await refresh();
 ok('Heizung: HomeHub laesst nicht unter 12 °C',dev('hz').target>=12&&dev('hz').min===12&&dev('hz').max===26);
 got.length=0;await api('POST','/api/knx/set',{changes:[{id:'th',target:30}]});await sleep(200);
 ok('Heizung absolut: 30 °C -> 26 °C auf 3/1/1',sentF16(0x19,1)===26);
 await sleep(2300);ok('Verschiebung in knx-state.json gemerkt',Number.isFinite(JSON.parse(fs.readFileSync(dir+'/knx-state.json','utf8')).hz.shift));
 // Protokoll: Einzelschaltung, Sammelaktion (ein Eintrag), Taster am Bus
 let jl=(await api('GET','/api/journal?kind=haus')).j;
 ok('Protokoll: Einzelschaltung mit Person',jl.entries.some(e=>e.title==='Licht eingeschaltet'&&e.who==='max'&&/Max/.test(e.src)&&e.rooms[0]==='wohn'));
 r=await api('POST','/api/knx/set',{changes:[{id:'l1',on:false},{id:'dm',on:false}],via:'PC',tag:{id:'t1',label:'Licht Wohnzimmer aus'}});ok('Sammelaktion geschaltet',r.s===200);
 await sleep(3400);jl=(await api('GET','/api/journal?kind=haus&limit=5')).j;
 ok('Protokoll: Sammelaktion als ein Eintrag mit Geraeteanzahl und Herkunft',jl.entries[0].title==='Licht Wohnzimmer aus'&&/2 Geräte/.test(jl.entries[0].sub)&&/· PC$/.test(jl.entries[0].src)&&!jl.entries.slice(0,3).some(e=>e.title==='Licht ausgeschaltet'));
 await sleep(1500);push('1/1/9',[0,0x81],1);await sleep(4500);
 const busL=async()=>(await api('GET','/api/journal?who=bus')).j.entries.filter(e=>/^Licht (ein|aus)/.test(e.title));
 let bl=await busL();
 ok('Protokoll: Taster am Bus erkannt',bl.length===1&&bl[0].title==='Licht eingeschaltet'&&bl[0].src==='Taster am Bus');
 push('1/1/9',[0,0x81],1);await sleep(4500);bl=await busL();
 ok('Protokoll: gleicher Zustand vom Bus ergibt keinen neuen Eintrag',bl.length===1);
 jl=(await api('GET','/api/journal?q='+encodeURIComponent('licht wohnzimmer aus'))).j;ok('Protokoll: Suche',jl.entries.length===1);
 ok('Protokoll-Datei 0600',(process.platform==='win32')||((fs.statSync(dir+'/journal.jsonl').mode&0o777)===0o600));
 ok('Rueckmeldung: nach dem Auslesen ist ein stummer Aktor unbekannt, antwortende nicht',dev('l1').nofb===true&&dev('dm').nofb===false&&dev('th').nofb===false&&dev('dn').nofb===true);
 // Log + Read
 let lg=(await api('GET','/api/admin/knxlog')).j;ok('Log mit Eintraegen',lg.log.length>5&&lg.log.some(e=>e.dir==='out')&&lg.log.some(e=>e.dir==='in'&&e.dev.includes('Dimmer')));
 push('9/7/9',[0,0x81],1);await sleep(150);lg=(await api('GET','/api/admin/knxlog')).j;ok('unbekannte GA im Log',lg.log[0].ga==='9/7/9'&&lg.log[0].dev.length===0);
 r=await api('POST','/api/admin/knxread',{id:'dm'});console.log(JSON.stringify(r.j));ok('Lesetest Dimmer (nur 1 von 2 antwortet)',r.j.ok);
 r=await api('POST','/api/admin/knxread',{id:'dn'});ok('Lesetest ohne Status-GA -> Hinweis',!r.j.ok&&/Status-Adresse/.test(r.j.message));
 r=await api('POST','/api/admin/knxread',{id:'th'});console.log(JSON.stringify(r.j));ok('Lesetest Heizung ohne Antwort -> Hinweis',!r.j.ok&&/Lese-Flag/.test(r.j.message));
 // Admin sieht GAs, normaler Nutzer nicht
 const me2=(await api('GET','/api/me')).j;ok('Admin sieht gaSwitch',me2.knx.devices.find(d=>d.id==='dm').gaSwitch==='1/1/4');
 // knxtest bei bestehender Verbindung
 r=await api('POST','/api/admin/knxtest',{gw:'127.0.0.1',port:TP+1,mode:'tunnel'});ok('knxtest bei bestehender Verbindung ok',r.j.ok&&/besteht/.test(r.j.message));
 r=await api('PUT','/api/admin/config',{devices:[{id:'h1',room:'bad',name:'Mit Verschiebung',type:'thermo',gaShift:'5/1/4',gaTargetStatus:'5/2/4',shiftMax:99},{id:'h2',room:'bad',name:'Ohne Soll-Status',type:'thermo',gaShift:'5/1/4'},{id:'h3',room:'bad',name:'Ohne alles',type:'thermo',gaStatus:'5/0/4'}]});
 ok('Heizung speichern: Verschiebung ohne Soll-Status und ganz ohne Soll-Adresse abgelehnt',r.j.errors.length===2&&/Soll-Status/.test(r.j.errors.join())&&/braucht eine Gruppenadresse/.test(r.j.errors.join()));
 ok('Heizung speichern: shiftMax auf 10 K begrenzt',(await api('GET','/api/me')).j.knx.devices.find(d=>d.id==='h1').shiftMax===10);
 // alte Konfiguration (ohne neue Felder) bleibt gueltig
 r=await api('PUT','/api/admin/config',{devices:[{id:'old',room:'wohn',name:'Alt',type:'dimmer',ga:'1/1/2',gaStatus:'1/1/3'}]});ok('Altkonfiguration gueltig',r.j.ok);
 // Zweitnamen und Fuehler (2.4.0)
 r=await api('PUT','/api/admin/config',{devices:[{id:'old',room:'wohn',name:'Alt',type:'dimmer',ga:'1/1/2',gaStatus:'1/1/3'},
  {id:'fl',room:'wohn',name:'Licht',type:'light',ga:'1/1/1',aliases:'Flurlicht oben, licht ,  Licht   oben , flurlicht OBEN'},
  {id:'ts',room:'bad',name:'Temperatur Bad',type:'sensor',ga:'5/0/1',gaTargetStatus:'5/2/1',gaStatus:'5/7/9'},
  {id:'lx',room:'wohn',name:'Helligkeit',type:'sensor',unit:'lx',ga:'0/2/1',gaTargetStatus:'5/2/2'}]});
 ok('Zweitnamen und Fuehler gespeichert',r.j.ok&&r.j.errors.length===0);if(r.j.errors.length)console.log('ERR',JSON.stringify(r.j));
 await refresh();
 ok('Zweitnamen bereinigt (ohne den Namen, ohne Doppelte, Leerzeichen zusammengefasst)',JSON.stringify(dev('fl').aliases)==='["Flurlicht oben","Licht oben"]');
 ok('Fuehler ohne Wert: null und veraltet',dev('ts').temp===null&&dev('ts').stale===true&&dev('ts').unit==='C'&&dev('ts').caps.setpoint===true);
 {const a1=f16enc(21.4),a2=f16enc(21),a3=f16enc(4300);push('5/0/1',[0,0x80,a1[0],a1[1]],3);push('5/2/1',[0,0x80,a2[0],a2[1]],3);push('0/2/1',[0,0x80,a3[0],a3[1]],3);}
 await sleep(300);await refresh();
 ok('Temperatur 21,4 / Soll 21 aktuell',dev('ts').temp===21.4&&dev('ts').cur===21.4&&dev('ts').setpoint===21&&dev('ts').stale===false&&dev('ts').nofb===false);
 ok('Helligkeit in lx ohne Sollwert',Math.abs(dev('lx').lux-4300)<5&&dev('lx').unit==='lx'&&!('setpoint' in dev('lx')));
 {const cd=(await api('GET','/api/me')).j.knx.devices;ok('Konfiguration: Helligkeit ohne Soll-Adresse, Fuehler ohne gaStatus',!cd.find(d=>d.id==='lx').gaTargetStatus&&!cd.find(d=>d.id==='ts').gaStatus);}
 // Schnellzugriff (2.5.0)
 r=await api('PUT','/api/me/pins',{pins:['fl','ts','gibtsnicht','fl','old']});ok('Schnellzugriff: nur schaltbare, vorhandene Geräte, ohne Doppelte',r.s===200&&JSON.stringify(r.j.pins)==='["fl","old"]');
 ok('Schnellzugriff in /api/me',JSON.stringify((await api('GET','/api/me')).j.user.pins)==='["fl","old"]');
 // Schaltstatistik (2.6.0): unsichtbare Zustandswechsel, nicht in der Liste
 r=await api('POST','/api/knx/set',{changes:[{id:'fl',on:true}]});await sleep(2200);r=await api('POST','/api/knx/set',{changes:[{id:'fl',on:false}]});await sleep(300);
 {const stt=(await api('GET','/api/journal/stats?days=7')).j;const f=stt.lights.find(x=>x.id==='fl');
  ok('Statistik: Licht mit Einschaltdauer',!!f&&f.sec>=2&&f.sec<=4&&stt.since>0&&stt.days===7);
  ok('Statistik: Licht ohne Rueckmeldung als geschaetzt',!!f&&f.estimated===true);
  const jl2=(await api('GET','/api/journal?limit=1000')).j.entries;ok('Statistik-Eintraege erscheinen nicht in der Protokoll-Liste',jl2.every(e=>e.k==='haus'||e.k==='sys'));
  r=await api('GET','/api/journal/stats?days=30');ok('Statistik 30 Tage',r.s===200&&r.j.days===30);}
 // Hinweise zum Haus (2.7.0): Regel „nachts noch Lichter an“ mit Startzeit vor einer Minute
 {const t0=new Date(Date.now()-60000),hm=String(t0.getHours()).padStart(2,'0')+':'+String(t0.getMinutes()).padStart(2,'0');
  r=await api('PUT','/api/admin/hints',{night:{on:true,time:'25:99',min:1}});ok('Hinweise: falsche Uhrzeit abgelehnt',r.s===400);
  r=await api('PUT','/api/admin/hints',{night:{on:true,time:hm,min:1},long:{on:true,rooms:['wohn','gibtsnicht'],hours:2}});ok('Hinweise: Einstellungen gespeichert, unbekannte Räume entfernt',r.s===200&&r.j.cfg.night.time===hm&&JSON.stringify(r.j.cfg.long.rooms)==='["wohn"]');
  await api('POST','/api/knx/set',{changes:[{id:'fl',on:true}]});await sleep(2200);
  let hh=(await api('GET','/api/hints')).j.hints;const nh=hh.find(h=>h.kind==='night');
  ok('Hinweis „nachts noch Lichter an“ erscheint',!!nh&&/^Noch \d+ Lichter an$/.test(nh.title)&&nh.devs.includes('fl'));
  r=await api('POST','/api/hints/dismiss',{key:nh&&nh.key});ok('Hinweis ausblenden',r.s===200&&!r.j.hints.some(h=>h.kind==='night'));
  await api('POST','/api/knx/set',{changes:[{id:'fl',on:false}]});
  r=await api('PUT','/api/admin/hints',{night:{on:false,time:hm,min:3}});ok('Regel abschalten',r.j.cfg.night.on===false);}
 {await sleep(4500);const jb=(await api('GET','/api/journal?who=bus')).j.entries;ok('Fuehlerwerte erscheinen nicht als Taster im Protokoll',!jb.some(e=>/Temperatur|Helligkeit/.test(e.title)));}

 // ---- Gemeinsame Anmeldung (Caddy forward_auth -> /api/auth/verify) ----
 const http=require('http');
 const raw=(m,p,h,b)=>new Promise((res,rej)=>{const q=http.request({host:'127.0.0.1',port:TP,method:m,path:p,headers:h},s=>{let d='';s.on('data',c=>d+=c);s.on('end',()=>res({s:s.statusCode,h:s.headers,b:d}))});q.on('error',rej);if(b)q.write(b);q.end();});
 const V=(h)=>raw('GET','/api/auth/verify',Object.assign({'x-forwarded-proto':'https','x-forwarded-uri':'/web/'},h));
 let v=await V({'x-forwarded-host':'jellyfin.example.invalid','sec-fetch-mode':'navigate'});
 ok('verify: unvertrauter Absender -> 403',v.s===403);
 r=await api('PUT','/api/admin/settings',{publicUrl:'https://portal.example.invalid',trustedProxies:'192.168.1.2 127.0.0.1',authDomain:'anders.invalid'});
 ok('Anmelde-Domain muss zur oeffentlichen Adresse passen',r.s===400);
 r=await api('PUT','/api/admin/settings',{publicUrl:'https://portal.example.invalid',trustedProxies:'192.168.1.2 127.0.0.1',authDomain:'example.invalid'});ok('Anmelde-Domain gesetzt',r.j&&r.j.ok);
 r=await api('PUT','/api/admin/config',{apps:[{id:'jellyfin',name:'Jellyfin',url:'https://jellyfin.example.invalid',upstream:'http://192.168.1.20:8096',api:{type:'status'}}]});ok('App mit Adresse angelegt',r.j&&r.j.ok);
 v=await V({'x-forwarded-host':'jellyfin.example.invalid','sec-fetch-mode':'navigate'});
 ok('verify ohne Sitzung, Seitenaufruf -> 302 zur Anmeldung',v.s===302&&v.h.location==='https://portal.example.invalid/?next='+encodeURIComponent('https://jellyfin.example.invalid/web/'));
 v=await V({'x-forwarded-host':'jellyfin.example.invalid'});ok('verify ohne Sitzung, API-Aufruf -> 401',v.s===401);
 v=await V({'x-forwarded-host':'jellyfin.example.invalid',cookie});ok('verify mit Sitzung -> 200 + Remote-User',v.s===200&&v.h['remote-user']==='max'&&v.h['remote-groups']==='admin');
 v=await V({'x-forwarded-host':'jellyfin.example.invalid:8443',cookie});ok('verify: Port im Host wird ignoriert',v.s===200);
 v=await V({'x-forwarded-host':'fremd.example.invalid',cookie});ok('verify: unbekannter Host -> 403',v.s===403);
 v=await V({'x-forwarded-host':'jellyfin.example.invalid',cookie:'hh_sid=manipuliert.abc'});ok('verify: gefaelschtes Cookie -> 401',v.s===401);
 r=await api('POST','/api/admin/users',{name:'Kind',username:'kind',password:'kinderpasswort1'});ok('Mitglied ohne Apps angelegt',r.s===200);
 const lb=JSON.stringify({username:'kind',password:'kinderpasswort1'});
 let lr=await raw('POST','/api/login',{'content-type':'application/json','x-requested-with':'HomeHub',host:'portal.example.invalid','x-forwarded-proto':'https','x-forwarded-for':'192.168.1.50','content-length':Buffer.byteLength(lb)},lb);
 const sc=[].concat(lr.h['set-cookie']||[]);
 ok('Login ueber Portal-Host: Cookie fuer die Anmelde-Domain',sc.some(c=>/Domain=example\.invalid/.test(c)&&/Secure/.test(c)&&!/Max-Age=0/.test(c)));
 ok('Login ueber Portal-Host: altes Host-Cookie wird geloescht',sc.some(c=>/Max-Age=0/.test(c)&&!/Domain=/.test(c)));
 const kc=sc.find(c=>/Domain=/.test(c)).split(';')[0];
 v=await V({'x-forwarded-host':'jellyfin.example.invalid',cookie:kc});ok('verify: Mitglied ohne Freigabe -> 403',v.s===403);
 {const jx=await fetch('http://127.0.0.1:'+(TP)+'/api/journal',{headers:{cookie:kc,'X-Requested-With':'HomeHub'}});ok('Protokoll: Mitglied ohne Hausrechte -> 403',jx.status===403);}
 {const js=(await api('GET','/api/journal?kind=sys')).j;ok('Protokoll: Anmeldung und Benutzer angelegt (System)',js.entries.some(e=>e.title==='Anmeldung'&&/Kind/.test(e.sub))&&js.entries.some(e=>e.title==='Benutzer angelegt: Kind'));}

 // Dienst-Zugang (Haus-KI): im Namen eines Benutzers, nur Haus-Funktionen, Protokoll „Haus-KI · Kind“
 {
  const devs=(await api('GET','/api/me')).j.knx.devices.map(d=>{const o={id:d.id,room:d.room,name:d.name,type:d.type};for(const f of ['ga','gaStatus','gaSwitch','gaSwitchStatus','gaMove','gaStop','gaTargetStatus'])if(d[f])o[f]=d[f];return o});
  r=await api('PUT','/api/admin/config',{devices:devs.concat([{id:'bl',room:'bad',name:'Licht Bad',type:'light',ga:'1/1/1'}]),users:[{id:'kind',apps:[],knx:'control',knxRooms:['bad']}]});ok('Kind darf Bad schalten',r.j&&r.j.ok);
  r=await api('POST','/api/admin/services',{name:'Haus-KI',ip:'127.0.0.1'});const tok=r.j&&r.j.token;ok('Dienst-Zugang angelegt, Schlüssel einmal',/^hhs_[\w-]{40,}$/.test(tok||'')&&!JSON.stringify(r.j.service).includes(tok));
  const S=async(m,p,b,h)=>{const x=await fetch('http://127.0.0.1:'+(TP)+''+p,{method:m,headers:Object.assign({'Content-Type':'application/json','X-Requested-With':'HomeHub',Authorization:'Bearer '+tok,'X-HomeHub-User':'kind'},h||{}),body:b?JSON.stringify(b):undefined});let j=null;try{j=await x.json()}catch(e){}return{s:x.status,j}};
  let x=await S('GET','/api/knx/state');ok('Dienst sieht nur die Räume des Benutzers',x.s===200&&x.j.devices.length>0&&x.j.devices.every(d=>d.room==='bad')&&x.j.rooms.length===1&&x.j.rooms[0].name==='Bad'&&x.j.user==='kind'&&x.j.level==='control');
  x=await S('POST','/api/knx/set',{changes:[{id:devs[0].id,on:true}]});ok('Gerät außerhalb der Räume: 403',x.s===403&&/Kein Recht/.test(x.j.error));
  x=await S('POST','/api/knx/set',{changes:[{id:'bl',on:true},{id:devs[0].id,on:true}],tag:{id:'hk1',label:'Licht Bad an'}});ok('Teilweise erlaubt: geschaltet und abgelehnte gemeldet',x.s===200&&x.j.done===1&&x.j.denied[0]===devs[0].name);
  await sleep(3400);const jj=(await api('GET','/api/journal?kind=haus&limit=3')).j;ok('Protokoll: Herkunft „Haus-KI · Kind“, Person = kind',jj.entries[0].src==='Haus-KI · Kind'&&jj.entries[0].who==='kind'&&jj.entries[0].title==='Licht Bad an');
  x=await S('GET','/api/admin/services');ok('Dienst: Verwaltung gesperrt',x.s===403);
  x=await S('GET','/api/me');ok('Dienst: /api/me gesperrt',x.s===403);
  x=await S('GET','/api/knx/state',null,{'X-HomeHub-User':''});ok('Dienst ohne Benutzer: 403',x.s===403);
  x=await S('GET','/api/knx/state',null,{'X-HomeHub-User':'gibtsnicht'});ok('Dienst mit unbekanntem Benutzer: 403',x.s===403);
  x=await S('GET','/api/knx/state',null,{Authorization:'Bearer hhs_falsch'});ok('Falscher Schlüssel: 401',x.s===401);
  r=await api('POST','/api/admin/services',{name:'Fremd',ip:'10.9.9.9'});const t2=r.j.token;
  x=await S('GET','/api/knx/state',null,{Authorization:'Bearer '+t2});ok('Schlüssel von falscher Adresse: 403',x.s===403&&/10\.9\.9\.9/.test(x.j.error));
  let sv=(await api('GET','/api/admin/services')).j.services;ok('Liste: zuletzt benutzt und im Namen von',sv.find(y=>y.name==='Haus-KI').lastUser==='kind'&&sv.every(y=>!('hash' in y)));
  r=await api('DELETE','/api/admin/services/'+sv.find(y=>y.name==='Haus-KI').id);
  x=await S('GET','/api/knx/state');ok('Widerrufener Schlüssel: 401',x.s===401);
 }
 lr=await raw('POST','/api/login',{'content-type':'application/json','x-requested-with':'HomeHub','content-length':Buffer.byteLength(lb)},lb);
 ok('Login ueber IP: Cookie ohne Domain (wie bisher)',[].concat(lr.h['set-cookie']||[]).every(c=>!/Domain=/.test(c)));
 // Sprechen am Tablet (2.9.0): Aufnahme an nachgebaute Haus-KI, Tablet-Konten für Dienste nur bei eingerichteter Sprache
 {
  const http=require('http');let got=null,kiN=0;
  const WAV=Buffer.concat([Buffer.from('RIFF'),Buffer.alloc(4),Buffer.from('WAVEfmt '),Buffer.alloc(40)]).toString('base64');
  let alN=0,alGot=null,calN=0;
  const ALERTS=[{alerts:[{id:7,text:'⏰ Timer „Nudeln“ ist abgelaufen.',kind:'timer',created:1798225000,audio:WAV,audio_type:'audio/wav'},{text:'ohne id'},{id:8,text:'x'.repeat(900),kind:'boese'}],timers:[{label:'Nudeln',seconds_left:300,kind:'timer'},{label:'Müll',due:Math.round(Date.now()/1000)+3600,kind:'reminder'},{label:'vorbei',seconds_left:0}]},{alerts:[],timers:[]},{alerts:[{id:7,text:'doppelt'}],timers:[]}];
  const ki=http.createServer((q,s2)=>{
   if(q.method==='GET'){alGot={auth:q.headers.authorization,user:q.headers['x-homehub-user'],url:q.url};q.resume();
    if(q.url==='/briefing'){s2.writeHead(200,{'Content-Type':'application/json'});return s2.end(JSON.stringify({text:'Guten Abend!\nWetter: bedeckt, 4 °C.\nMüll: morgen gelbe Tonne.',audio:WAV,audio_type:'audio/wav'}));}
    if(q.url==='/weather'){s2.writeHead(200,{'Content-Type':'application/json'});return s2.end(JSON.stringify({place:'Ort',updated:1798300000,now:{temp:6.44,feels:3,code:3,text:'Bedeckt'+'x'.repeat(100),wind_kmh:18,wind_dir:'Südwest'},hours:[{h:'22',temp:6,code:3,rain_pct:250}],days:[{date:'2026-12-26',code:61,text:'Regen',max:7,min:2,rain_pct:60,rain_mm:2.1},{date:'kaputt'}],sun:{rise:'8:27',set:'<b>'}}));}
    if(q.url==='/meters'){s2.writeHead(200,{'Content-Type':'application/json'});return s2.end(JSON.stringify({updated:1798300000,meters:[{id:'m1',name:'Strom',kind:'power',unit:'kWh',last_read:'2026-12-20',month:{value:312,projected:true},per_day:12,prev_year_per_day:13.1,months:[{m:'2026-11',value:330},{m:'xx',value:1}],cost:99,number:'1APA'},{name:'Alt',kind:'atom',month:null}]}));}
    if(q.url.indexOf('/calendar')===0){calN++;s2.writeHead(200,{'Content-Type':'application/json'});return s2.end(JSON.stringify({today:'2026-12-26',updated:1798300000,days:[{date:'2026-12-26',weekday:'Samstag',label:'Heute',today:true,weekend:true,holiday:'2. Weihnachtstag',birthdays:['Oma (80)'],waste:[],events:[{id:'abc123',title:'Kaffee'+'x'.repeat(200),start:'15:00',end:'18:00',allday:false,color:'red',location:'Oldenburg',span:'',calendar:'Familie',row:5,own:true}]},{date:'kaputt'},{date:'2026-12-27',events:[{title:'Ferien',allday:true,start:'',end:'',span:'6/14',color:'#4F8FE6'},{title:''}]}]}));}
    if(q.url==='/alerts'){const k=alN++;if(k>=3){s2.writeHead(401,{'Content-Type':'application/json'});return s2.end('{"detail":"bad key"}');}s2.writeHead(200,{'Content-Type':'application/json'});return s2.end(JSON.stringify(ALERTS[k]));}
    s2.writeHead(404);return s2.end();}
   const ch=[];q.on('data',c=>ch.push(c));q.on('end',()=>{got={auth:q.headers.authorization,user:q.headers['x-homehub-user'],via:q.headers['x-homehub-via'],type:q.headers['content-type'],len:Buffer.concat(ch).length};
   s2.writeHead(200,{'Content-Type':'application/json'});kiN++;s2.end(JSON.stringify(Object.assign({heard:'Licht im Bad aus',text:'Erledigt: Licht Bad aus.',done:['Licht Bad aus']},kiN===1?{audio:WAV,audio_type:'audio/wav'}:kiN===2?{audio:Buffer.from('kein wav, nur text '.repeat(5)).toString('base64')}:kiN===3?{timer:{seconds:300.4,label:'Pizza'}}:{})));});});
  await new Promise(r=>ki.listen(TP+5,'127.0.0.1',r));
  const KEY='hk_'+crypto.randomBytes(18).toString('hex');
  await api('POST','/api/admin/users',{name:'Tablet Flur',username:'tablet-flur',password:'tabletpasswort1',role:'Tablet'});
  r=await api('PUT','/api/admin/config',{users:[{id:'tablet-flur',apps:[],knx:'control',knxRooms:['bad'],tabletMode:'knx'}]});
  r=await api('POST','/api/admin/services',{name:'Haus-KI Test',ip:'127.0.0.1'});const tk=r.j.token;
  const SV=async h=>{const x=await fetch('http://127.0.0.1:'+(TP)+'/api/knx/state',{headers:Object.assign({Authorization:'Bearer '+tk,'X-HomeHub-User':'tablet-flur'},h||{})});return x.status;};
  ok('Dienst im Namen eines Tablets ohne eingerichtete Sprache: 403',await SV()===403);
  r=await api('POST','/api/voice',null);ok('Sprechen nicht eingerichtet: 404',r.s===404);
  r=await api('PUT','/api/admin/voice',{url:'http://10.0.0.1/voice',key:KEY});ok('Sprache: http nur für localhost',r.s===400);
  r=await api('PUT','/api/admin/voice',{url:'http://127.0.0.1:'+(TP+5)+'/voice',key:KEY});ok('Sprache eingerichtet',r.s===200);
  ok('Schlüssel für Haus-KI nicht im Klartext gespeichert',!fs.readFileSync(dir+'/data.json','utf8').includes(KEY));
  ok('Dienst im Namen eines Tablets mit eingerichteter Sprache: erlaubt',await SV()===200);
  const audio=crypto.randomBytes(2000);
  let vr=await fetch('http://127.0.0.1:'+(TP)+'/api/voice',{method:'POST',headers:{'X-Requested-With':'HomeHub','Content-Type':'text/plain',cookie},body:audio});ok('Sprache: falsches Format 400',vr.status===400);
  vr=await fetch('http://127.0.0.1:'+(TP)+'/api/voice',{method:'POST',headers:{'X-Requested-With':'HomeHub','Content-Type':'audio/webm;codecs=opus',cookie},body:audio});const vj=await vr.json();
  ok('Sprache: Antwort von Haus-KI durchgereicht',vr.status===200&&vj.heard==='Licht im Bad aus'&&vj.text==='Erledigt: Licht Bad aus.'&&vj.done.length===1,JSON.stringify(vj));
  ok('Sprache: Vorlesen (WAV) durchgereicht',vj.audio===WAV&&vj.audioType==='audio/wav');
  vr=await fetch('http://127.0.0.1:'+(TP)+'/api/voice',{method:'POST',headers:{'X-Requested-With':'HomeHub','Content-Type':'audio/webm',cookie},body:audio});const vj2=await vr.json();
  ok('Sprache: Vorlesen ohne WAV-Kopf wird verworfen',vr.status===200&&!('audio' in vj2)&&vj2.text==='Erledigt: Licht Bad aus.',JSON.stringify(vj2).slice(0,200));
  ok('Sprache: Haus-KI bekommt Schlüssel, Person und Aufnahme',got&&got.auth==='Bearer '+KEY&&got.user==='max'&&got.len===2000&&/^audio\/webm/.test(got.type)&&/Tablet/.test(got.via),JSON.stringify(got));
  // Meldungen am Tablet (2.13.0)
  vr=await fetch('http://127.0.0.1:'+(TP)+'/api/voice',{method:'POST',headers:{'X-Requested-With':'HomeHub','Content-Type':'audio/webm',cookie},body:audio});const vj3=await vr.json();
  ok('Sprache: Timer aus Haus-KI durchgereicht',vj3.timer&&vj3.timer.seconds===300&&vj3.timer.label==='Pizza',JSON.stringify(vj3.timer));
  r=await api('GET','/api/me');ok('Meldungen und Heute standardmäßig an',r.j.voiceFx&&r.j.voiceFx.alerts===true&&r.j.voiceFx.today===true);
  r=await api('GET','/api/voice/alerts');
  ok('Meldungen: abgeholt, ohne id verworfen, Art und Länge geprüft',r.s===200&&r.j.ok===true&&r.j.alerts.length===2&&r.j.alerts[0].id==='7'&&r.j.alerts[0].kind==='timer'&&r.j.alerts[1].kind==='message'&&r.j.alerts[1].text.length===500,JSON.stringify(r.j).slice(0,300));
  ok('Meldungen: Vorlesen (WAV) durchgereicht',r.j.alerts[0].audio===WAV&&r.j.alerts[0].audioType==='audio/wav'&&!('at' in r.j.alerts[0]));
  ok('Meldungen: laufende Timer mit Restzeit (abgelaufene fehlen)',r.j.timers.length===2&&r.j.timers[0].left>=299&&r.j.timers[0].left<=300&&r.j.timers[1].kind==='reminder'&&Math.abs(r.j.timers[1].left-3600)<5,JSON.stringify(r.j.timers));
  ok('Meldungen: Haus-KI bekommt Schlüssel und Tablet-Konto',alGot&&alGot.auth==='Bearer '+KEY&&alGot.user==='max'&&alGot.url==='/alerts');
  r=await api('GET','/api/voice/alerts');ok('Meldungen: bis zur Bestätigung gepuffert',r.j.alerts.length===2&&r.j.timers.length===0);
  r=await api('POST','/api/voice/alerts/ack',{ids:['7']});ok('Meldung bestätigt',r.s===200&&r.j.left===1);
  r=await api('GET','/api/voice/alerts');ok('Meldungen: erneut gelieferte id steht nur einmal im Puffer',r.j.alerts.length===2&&r.j.alerts.filter(a=>a.id==='7').length===1&&r.j.alerts.find(a=>a.id==='7').text==='doppelt');
  await api('POST','/api/voice/alerts/ack',{ids:['7','8']});
  r=await api('GET','/api/voice/alerts');ok('Meldungen: falscher Schlüssel bei Haus-KI -> Hinweis, kein Fehler am Tablet',r.s===200&&r.j.ok===false&&/Tablet-Schlüssel/.test(r.j.error)&&r.j.alerts.length===0);
  r=await api('GET','/api/voice/briefing');ok('Heute: Überblick mit Vorlesen',r.s===200&&/Wetter: bedeckt/.test(r.j.text)&&r.j.audio===WAV&&alGot.url==='/briefing');
  // Automatik und eigene Szenen (2.17.0)
  r=await api('GET','/api/auto');
  ok('Automatik: vier Szenen übernommen, keine Regeln',r.s===200&&r.j.scenes.length===4&&r.j.rules.length===0&&r.j.admin===true,JSON.stringify(r.j).slice(0,200));
  r=await api('GET','/api/knx/state');ok('Szenen und Automatik im Haus-Zustand',r.j.scenes&&r.j.scenes.length===4&&r.j.auto&&r.j.auto.paused===false);
  r=await api('POST','/api/auto/scenes/aus/run',{via:'Tablet'});ok('Szene „Alles aus“ über den Server',r.s===200&&r.j.ok===true&&r.j.total>=1,JSON.stringify(r.j));
  r=await api('PUT','/api/admin/auto',{loc:{lat:'52,52',lon:'13,404'}});r=await api('GET','/api/auto');
  ok('Standort gespeichert (zwei Stellen), Sonnenzeiten berechnet',r.j.loc.lat===52.52&&r.j.loc.lon===13.4&&/^\d{1,2}:\d\d$/.test(r.j.sun.rise),JSON.stringify(r.j.loc)+' '+JSON.stringify(r.j.sun));
  r=await api('PUT','/api/admin/auto',{loc:{lat:'abc',lon:'1'}});ok('Falscher Standort abgelehnt',r.s===400);
  r=await api('POST','/api/auto/skip',{on:true});ok('Heute aussetzen',r.s===200&&r.j.skip===true);
  r=await api('POST','/api/auto/skip',{on:false});
  // Tablet-PIN und Verlauf (2.19.0)
  r=await api('PUT','/api/admin/tablet-pin',{pin:'12a'});ok('PIN: nur Ziffern',r.s===400);
  r=await api('PUT','/api/admin/tablet-pin',{pin:'4711'});ok('PIN gesetzt',r.s===200&&r.j.set===true&&r.j.slides===false);
  r=await api('GET','/api/knx/state');ok('PIN im Haus-Zustand (ohne Hash)',r.j.tpin&&r.j.tpin.slides===false&&!JSON.stringify(r.j).includes('salt'));
  r=await api('POST','/api/tablet/pin',{pin:'4711'});ok('Richtige PIN',r.s===200&&r.j.ok===true);
  for(let i=0;i<4;i++)await api('POST','/api/tablet/pin',{pin:'0000'});
  r=await api('POST','/api/tablet/pin',{pin:'0000'});r=await api('POST','/api/tablet/pin',{pin:'4711'});ok('Nach 5 Fehlversuchen gesperrt, auch für die richtige PIN',r.s===429,JSON.stringify(r));
  r=await api('GET','/api/admin/backup');ok('PIN nicht in der Sicherung',r.s===200&&!('tabletPin' in r.j),Object.keys(r.j||{}).join());
  r=await api('PUT','/api/admin/tablet-pin',{pin:null});ok('PIN entfernt',r.j.set===false);
  await new Promise(x=>setTimeout(x,3500));
  r=await api('GET','/api/knx/state');const thr=r.j.devices.find(d=>d.type==='thermo');
  if(thr){r=await api('GET','/api/history/room/'+thr.room+'?days=1');ok('Verlauf: Temperaturen gesammelt',r.s===200&&r.j.days===1&&Array.isArray(r.j.temps)&&Array.isArray(r.j.lanes),JSON.stringify(r.j).slice(0,200));
    r=await api('GET','/api/history/room/'+thr.room+'?days=7');ok('Verlauf 7 Tage',r.s===200&&r.j.days===7);}
  r=await api('GET','/api/history/room/gibtsnicht');ok('Verlauf: fremder Raum 404',r.s===404);
  // Wetter, Verbrauch, Fotos (2.20.0)
  r=await api('GET','/api/voice/weather');
  ok('Wetter: geprüft (Text gekürzt, falsche Windrichtung/Prozent/Sonnenzeit verworfen)',r.s===200&&r.j.ok&&r.j.now.temp===6.4&&r.j.now.text.length===60&&r.j.now.wind_dir===''&&r.j.hours[0].rain_pct===100&&r.j.days.length===1&&r.j.sun.rise==='8:27'&&r.j.sun.set==='',JSON.stringify(r.j).slice(0,300));
  r=await api('GET','/api/voice/meters');
  ok('Verbrauch: ohne Kosten und Zählernummer, unbekannte Art → other, Monat null bleibt null',r.s===200&&r.j.meters.length===2&&!('cost' in r.j.meters[0])&&!('number' in r.j.meters[0])&&r.j.meters[0].months.length===1&&r.j.meters[1].kind==='other'&&r.j.meters[1].month===null,JSON.stringify(r.j).slice(0,300));
  r=await api('GET','/api/me');ok('voiceFx: Wetter und Verbrauch',r.j.voiceFx.weather===true&&r.j.voiceFx.meters===true);
  {const jpg=Buffer.concat([Buffer.from([0xFF,0xD8,0xFF,0xE0]),Buffer.alloc(400,1)]);
   const up=async b=>{const x=await fetch('http://127.0.0.1:'+(TP)+'/api/admin/photos',{method:'POST',headers:{'Content-Type':'image/jpeg','X-Requested-With':'HomeHub','X-Photo-Size':'1920x1080',cookie},body:b});return {s:x.status,j:await x.json().catch(()=>null)};};
   r=await up(Buffer.from('kein bild'.repeat(40)));ok('Foto: nur JPEG',r.s===415);
   r=await up(jpg);ok('Foto hochgeladen',r.s===200&&r.j.count===1);const pid=r.j.id;
   r=await api('GET','/api/photos');ok('Fotoliste',r.j.list.length===1&&r.j.list[0].w===1920);
   const g=await fetch('http://127.0.0.1:'+(TP)+'/api/photos/'+pid,{headers:{cookie}});ok('Foto ausgeliefert',g.status===200&&g.headers.get('content-type')==='image/jpeg');
   r=await api('GET','/api/photos/..%2Fdata');ok('Foto: falsche ID',r.s===404);
   r=await api('PUT','/api/admin/photos',{night:true});ok('Nachts Fotos an',r.j.night===true);
   r=await api('GET','/api/knx/state');ok('Fotos im Haus-Zustand',r.j.photos&&r.j.photos.n===1&&r.j.photos.night===true);
   r=await api('DELETE','/api/admin/photos/'+pid);ok('Foto gelöscht',r.j.count===0);}
  // Kalender und Diashow am Tablet (2.16.0)
  r=await api('GET','/api/voice/calendar?days=99');
  ok('Kalender: von Haus-KI geholt, 14 Tage angefragt',r.s===200&&r.j.ok===true&&alGot.url==='/calendar?days=14'&&alGot.user==='max'&&alGot.auth==='Bearer '+KEY,JSON.stringify(r.j).slice(0,200));
  ok('Kalender: Tage geprüft (kaputtes Datum und leerer Titel fehlen)',r.j.days.length===2&&r.j.days[1].events.length===1&&r.j.days[1].events[0].span==='6/14'&&r.j.days[1].events[0].color==='#4F8FE6');
  const ev0=r.j.days[0].events[0];
  ok('Kalender: Titel gekürzt, falsche Farbe verworfen, interne Felder fehlen',ev0.title.length===120&&ev0.color===''&&ev0.start==='15:00'&&!('row' in ev0)&&!('own' in ev0)&&r.j.days[0].birthdays[0]==='Oma (80)'&&r.j.days[0].today===true);
  r=await api('GET','/api/voice/calendar?days=14');ok('Kalender: 5 min im Speicher',r.j.ok===true&&calN===1);
  r=await api('GET','/api/me');ok('Kalender in voiceFx, Diashow noch nicht eingestellt',r.j.voiceFx.calendar===true&&r.j.user.slides===null);
  r=await api('PUT','/api/me/slides',{on:true,resume:45,fx:'wirbel',hours:true,from:'25:00',to:'21:30',pages:[{k:'haus',sec:2},{k:'kalender',sec:999,on:false},{k:'raum',id:'bad',sec:20},{k:'raum'},{k:'boese'},{k:'app',id:'app1',sec:15}]});
  const sl=r.j.slides;
  ok('Diashow gespeichert und geprüft',r.s===200&&sl.on===true&&sl.resume===60&&sl.fx==='fade'&&sl.hours===true&&sl.from==='06:30'&&sl.to==='21:30'&&sl.pages.length===4&&sl.pages[0].sec===5&&sl.pages[1].sec===300&&sl.pages[1].on===false&&sl.pages[2].id==='bad',JSON.stringify(sl));
  r=await api('GET','/api/me');ok('Diashow in /api/me',r.j.user.slides&&r.j.user.slides.pages.length===4);
  r=await api('PUT','/api/me/slides',{on:true,pages:[{k:'wetter',sec:20},{k:'verbrauch'},{k:'fotos'}]});ok('Diashow: Wetter, Verbrauch, Fotos erlaubt',r.j.slides.pages.length===3);
  r=await api('PUT','/api/admin/voice',{url:'http://127.0.0.1:'+(TP+5)+'/voice',alerts:false});ok('Meldungen ausgeschaltet',r.s===200);
  r=await api('GET','/api/voice/alerts');const me3=(await api('GET','/api/me')).j;ok('Meldungen aus: 404 und voiceFx.alerts=false',r.s===404&&me3.voiceFx.alerts===false&&me3.voiceFx.today===true);
  r=await api('GET','/api/admin/voice');ok('Einstellung zeigt Schalter',r.j.alerts===false&&r.j.today===true);
  ki.close();await sleep(100);
  vr=await fetch('http://127.0.0.1:'+(TP)+'/api/voice',{method:'POST',headers:{'X-Requested-With':'HomeHub','Content-Type':'audio/webm',cookie},body:audio});ok('Sprache: Haus-KI weg -> 502 mit Hinweis',vr.status===502&&/Haus-KI nicht erreichbar/.test((await vr.json()).error));
  r=await api('PUT','/api/admin/voice',{remove:true});ok('Sprache entfernt, Tablet-Dienstzugriff wieder gesperrt',r.s===200&&await SV()===403);
 }
 // Websocket-Anfrage (Caddy reicht Upgrade-Header an forward_auth weiter)
 v=await V({'x-forwarded-host':'jellyfin.example.invalid',cookie,connection:'Upgrade',upgrade:'websocket','sec-websocket-version':'13','sec-websocket-key':'dGhlIHNhbXBsZSBub25jZQ=='});
 ok('verify bei Websocket-Upgrade -> 200 + Remote-User',v.s===200&&v.h['remote-user']==='max');
 v=await V({'x-forwarded-host':'jellyfin.example.invalid',connection:'Upgrade',upgrade:'websocket','sec-websocket-version':'13','sec-websocket-key':'dGhlIHNhbXBsZSBub25jZQ=='});
 ok('verify bei Websocket-Upgrade ohne Sitzung -> 401',v.s===401);
 // ---- Geschwindigkeit ----
 // Startseite: ETag + 304 bei unveraenderter Seite
 let pg=await raw('GET','/',{});ok('Startseite mit ETag',pg.s===200&&!!pg.h.etag);
 const pg2=await raw('GET','/',{'if-none-match':pg.h.etag||'"ohne"'});ok('Startseite unveraendert -> 304 ohne Inhalt',pg2.s===304&&pg2.b==='');
 const pg3=await raw('GET','/',{'if-none-match':'"veraltet"'});ok('Startseite mit altem ETag -> 200',pg3.s===200&&pg3.b.length>1000);
 // /api/me wartet nicht auf haengende Dienste: lokaler Dienst nimmt Verbindungen an, antwortet aber nie
 const hang=require('net').createServer(()=>{});await new Promise(r=>hang.listen(TP+9,'127.0.0.1',r));
 r=await api('PUT','/api/admin/config',{apps:[{id:'jellyfin',name:'Jellyfin',url:'https://jellyfin.example.invalid',upstream:'http://127.0.0.1:'+(TP+9)+'',api:{type:'status'}}]});ok('App mit haengender Adresse',r.j&&r.j.ok);
 await sleep(4600); // laufende Pruefung (Timeout 4 s) abwarten, damit /api/me eine neue anstoesst
 let t0=Date.now();await api('GET','/api/me');let dt=Date.now()-t0;ok('/api/me antwortet sofort trotz haengendem Dienst ('+dt+' ms)',dt<1500);
 t0=Date.now();await api('GET','/api/status');dt=Date.now()-t0;ok('/api/status antwortet sofort ('+dt+' ms)',dt<1500);
 r=await api('PUT','/api/admin/config',{apps:[{id:'jellyfin',name:'Jellyfin',url:'https://jellyfin.example.invalid',upstream:'http://192.168.1.20:8096',api:{type:'status'}}]});
 hang.close();
 const me3=(await api('GET','/api/me')).j;ok('Bootstrap meldet Anmelde-Domain',me3.authDomain==='example.invalid'&&me3.settings.authDomain==='example.invalid');
 // ---- Neue Oberflaeche unter /neu/ ----
 let st0=await raw('GET','/',{});ok('/ liefert die neue Oberflaeche',st0.s===200&&/statuslicht\.css/.test(st0.b));
 ok('/notfall liefert die neue Oberflaeche',/statuslicht\.css/.test((await raw('GET','/notfall',{})).b));
 ok('/alt gibt es nicht mehr',(await raw('GET','/alt',{})).s===404);
 const sw0=await raw('GET','/sw.js',{});ok('/sw.js fuer den ganzen Ursprung',sw0.s===200&&/javascript/.test(sw0.h['content-type'])&&sw0.b.includes("const PAGES"));
 let nu=await raw('GET','/neu/',{});ok('/neu/ liefert die neue Oberflaeche',nu.s===200&&/statuslicht\.css/.test(nu.b)&&/text\/html/.test(nu.h['content-type']));
 nu=await raw('GET','/neu',{});ok('/neu ohne Schraegstrich',nu.s===200);
 const js=await raw('GET','/neu/app.js',{});ok('/neu/app.js als JavaScript mit ETag',js.s===200&&/javascript/.test(js.h['content-type'])&&!!js.h.etag);
 ok('/neu/app.js unveraendert -> 304',(await raw('GET','/neu/app.js',{'if-none-match':js.h.etag})).s===304);
 const swr=await raw('GET','/neu/sw.js',{});ok('/neu/sw.js mit Version (Platzhalter ersetzt)',swr.s===200&&/javascript/.test(swr.h['content-type'])&&!swr.b.includes('__BUILD__'));
 const mf=await raw('GET','/neu/manifest.webmanifest',{});ok('Manifest als application/manifest+json, gueltiges JSON',mf.s===200&&/manifest\+json/.test(mf.h['content-type'])&&JSON.parse(mf.b).name==='HomeHub');
 ok('/neu/offline.html',(await raw('GET','/neu/offline.html',{})).s===200);
 ok('/neu/icons/icon.svg',(await raw('GET','/neu/icons/icon.svg',{})).h['content-type']==='image/svg+xml');
 for(const bad of ['/neu/../server.js','/neu/%2e%2e/server.js','/neu/..%2fserver.js','/neu/data.json','/neu/gibtsnicht.js','/neu/.hidden.js'])ok('verweigert: '+bad,(await raw('GET',bad,{})).s===404);
 ok('/neu/ ohne Anmeldung erreichbar (Anmeldung in der Seite)',(await raw('GET','/neu/',{})).s===200);
 // ---- Externe Seite verbietet Einbettung (z. B. Google: X-Frame-Options SAMEORIGIN) ----
 const xfo=require('http').createServer((q,r)=>{r.writeHead(200,{'X-Frame-Options':'SAMEORIGIN'});r.end('x')});await new Promise(r=>xfo.listen(TP+7,'127.0.0.1',r));
 const fa=require('http').createServer((q,r)=>{r.writeHead(200,{'Content-Security-Policy':"frame-ancestors 'self' https://portal.example.invalid"});r.end('x')});await new Promise(r=>fa.listen(TP+8,'127.0.0.1',r));
 r=await api('PUT','/api/admin/config',{apps:[{id:'suche',name:'Websuche',url:'http://127.0.0.1:'+(TP+7)+'',embed:true,api:{type:'status'}},{id:'ok',name:'Erlaubt',url:'http://127.0.0.1:'+(TP+8)+'',embed:true,api:{type:'status'}}]});
 await api('GET','/api/status?fresh=1');let me4=(await api('GET','/api/me')).j;
 ok('X-Frame-Options SAMEORIGIN -> nicht einbettbar',me4.apps.find(a=>a.id==='suche').embed===false&&me4.apps.find(a=>a.id==='suche').noFrame===true);
 ok('frame-ancestors mit Portal-Host -> einbettbar',me4.apps.find(a=>a.id==='ok').embed===true);
 ok('/api/status meldet noFrame',(await api('GET','/api/status')).j.suche.noFrame===true);
 // Ungueltige Adresse beim Speichern: bestehende App bleibt erhalten (statt geloescht)
 r=await api('PUT','/api/admin/config',{apps:[{id:'suche',name:'Websuche',url:'ftp://kaputt',embed:true,api:{type:'status'}},{id:'ok',name:'Erlaubt',url:'http://127.0.0.1:'+(TP+8)+'',embed:true,api:{type:'status'}}]});
 me4=(await api('GET','/api/me')).j;ok('ungueltige Adresse -> Fehler, App bleibt mit alter Adresse',r.j.errors.length===1&&me4.apps.find(a=>a.id==='suche').url==='http://127.0.0.1:'+(TP+7)+'');
 ok('Admin sieht gespeicherten Rahmen-Schalter (embedCfg)',me4.apps.find(a=>a.id==='suche').embedCfg===true);
 r=await api('PUT','/api/admin/config',{apps:[{id:'ok',name:'A',url:'http://127.0.0.1:'+(TP+8)+'',api:{type:'status'}},{id:'ok',name:'B',url:'http://127.0.0.1:'+(TP+8)+'',api:{type:'status'}}]});
 ok('doppelte App-ID wird abgelehnt',r.j.errors.some(e=>/doppelt/.test(e)));
 r=await api('POST','/api/admin/apptest',{url:'http://127.0.0.1:'+(TP+7)+'',type:'status',embed:true});
 ok('Verbindungstest liefert Schritte inkl. Einbettung',r.j.ok&&Array.isArray(r.j.steps)&&r.j.steps.some(x=>x.key==='target'&&x.ok)&&r.j.steps.some(x=>x.key==='embed'&&x.ok===false));
 r=await api('POST','/api/admin/apptest',{url:'http://127.0.0.1:1',type:'status'});
 ok('Verbindungstest: nicht erreichbar -> Schritt fehlgeschlagen',!r.j.ok&&r.j.steps.find(x=>x.key==='target').ok===false);
 xfo.close();fa.close();
 // ---- Angemeldete Geraete (Sitzungen) ----
 let ss=(await api('GET','/api/sessions')).j;ok('Sitzungen: aktuelles Geraet gelistet',ss.sessions.length>=1&&ss.sessions.some(x=>x.current)&&!ss.legacy);
 const sc1=cookie;cookie='';
 await api('POST','/api/login',{username:'Max',password:TEST_PASSWORD,app:true});const sc2=cookie;
 ss=(await api('GET','/api/sessions')).j;const app2=ss.sessions.find(x=>x.current);
 ok('zweites Geraet als App (90 Tage)',!!app2&&app2.app&&app2.exp-Date.now()>80*86400e3);
 cookie=sc1;ss=(await api('GET','/api/sessions')).j;ok('beide Geraete gelistet',ss.sessions.length>=2);
 r=await api('DELETE','/api/sessions/'+app2.id);ok('anderes Geraet abmelden',r.s===200&&!r.j.sessions.some(x=>x.id===app2.id));
 cookie=sc2;ok('abgemeldetes Geraet -> 401',(await api('GET','/api/me')).s===401);
 cookie=sc1;ok('eigenes Geraet bleibt angemeldet',(await api('GET','/api/me')).s===200);
 cookie='';await api('POST','/api/login',{username:'Max',password:TEST_PASSWORD});const me3c=cookie;cookie=sc1;
 r=await api('POST','/api/sessions/others');ok('ueberall sonst abmelden',r.s===200&&r.j.sessions.length===1&&r.j.sessions[0].current);
 const keep=cookie;cookie=me3c;ok('andere Sitzung danach ungueltig',(await api('GET','/api/me')).s===401);
 cookie=keep;ok('eigene Sitzung bleibt (neues Cookie)',(await api('GET','/api/me')).s===200);
 // ---- Web-Push ----
 r=await api('GET','/api/push');ok('Push: VAPID-Schluessel (65 Byte) und nicht abonniert',Buffer.from(r.j.key,'base64url').length===65&&!r.j.subscribed&&r.j.prefs.red===true);
 const key1=r.j.key;ok('Push: Schluessel bleibt gleich',(await api('GET','/api/push')).j.key===key1);
 r=await api('POST','/api/push',{subscription:{endpoint:'http://unsicher.example.invalid/x',keys:{p256dh:'a',auth:'b'}}});ok('Push: unsicheres/ungueltiges Abo -> 400',r.s===400);
 const ecdh=crypto.createECDH('prime256v1');ecdh.generateKeys();
 const fsub={endpoint:'https://push.example.invalid/abo1',keys:{p256dh:ecdh.getPublicKey().toString('base64url'),auth:crypto.randomBytes(16).toString('base64url')}};
 r=await api('POST','/api/push',{subscription:fsub,prefs:{amber:true}});ok('Push: Abo gespeichert, Vorgaben uebernommen',r.s===200&&r.j.prefs.amber===true&&r.j.prefs.red===true);
 r=await api('PUT','/api/push/prefs',{prefs:{red:false,quiet:{on:true,from:'23:00',to:'6:00'}}});ok('Push: Vorgaben aendern (ungueltige Zeit -> Standard)',r.j.prefs.red===false&&r.j.prefs.quiet.on&&r.j.prefs.quiet.from==='23:00'&&r.j.prefs.quiet.to==='07:00');
 ok('Push: Geraet zeigt Push aktiv',(await api('GET','/api/sessions')).j.sessions.find(x=>x.current).push===true);
 r=await api('POST','/api/push/test');ok('Push: Test an nicht erreichbaren Dienst -> 502 mit Hinweis',r.s===502&&/Push-Dienst/.test(r.j.error));
 r=await api('DELETE','/api/push');ok('Push: abbestellen',r.s===200&&!(await api('GET','/api/push')).j.subscribed);
 // ---- Einstellungen ----
 r=await api('POST','/api/profile',{name:'Max Neu'});ok('Anzeigename aendern',r.s===200&&r.j.user.name==='Max Neu'&&r.j.user.initials==='MN');
 r=await api('POST','/api/profile',{name:'  '});ok('leerer Anzeigename -> 400',r.s===400);
 r=await api('POST','/api/password',{password:'neuespasswort1'});ok('Passwort ohne aktuelles -> 400',r.s===400&&/aktuelle/.test(r.j.error));
 r=await api('POST','/api/password',{current:'falsch',password:'neuespasswort1'});ok('Passwort mit falschem aktuellen -> 400',r.s===400&&/aktuelle/.test(r.j.error));
 r=await api('POST','/api/password',{current:TEST_PASSWORD,password:'neuespasswort1'});ok('Passwort mit richtigem aktuellen',r.s===200);
 r=await api('POST','/api/password',{current:'neuespasswort1',password:TEST_PASSWORD});ok('Passwort zurueckgesetzt',r.s===200);
 r=await api('PUT','/api/admin/statuslight',{interval:15,fails:2,certWarnDays:10,certErrDays:2});ok('Statuslicht-Regeln speichern',r.s===200&&r.j.statuslight.fails===2);
 r=await api('PUT','/api/admin/statuslight',{interval:20,fails:2,certWarnDays:10,certErrDays:2});ok('ungueltiges Intervall -> 400',r.s===400);
 r=await api('PUT','/api/admin/statuslight',{interval:30,fails:3,certWarnDays:5,certErrDays:5});ok('Rot >= Bernstein -> 400',r.s===400);
 ok('Bootstrap zeigt Regeln und Intervall',(await api('GET','/api/me')).j.settings.statuslight.interval===15&&(await api('GET','/api/statuslight')).j.interval===15);
 await api('PUT','/api/admin/statuslight',{interval:30,fails:3,certWarnDays:14,certErrDays:3});
 // ---- Statuslicht ----
 ok('Statuslicht-Zusatz fuer Admin (Zertifikate, Proxy, Intervall)',Array.isArray(me3.statuslight.certs)&&me3.statuslight.interval===30);
 ok('Bootstrap enthaelt Statuslicht',me3.statuslight&&['ok','warn','err'].includes(me3.statuslight.level));
 r=await api('PUT','/api/admin/config',{apps:[{id:'jellyfin',name:'Jellyfin',url:'https://jellyfin.example.invalid',upstream:'http://127.0.0.1:1',api:{type:'status'}}]});
 let sl=(await api('GET','/api/statuslight?fresh=1')).j;ok('neue Adresse, unter 3 Fehlversuchen: Jellyfin noch nicht gestoert',!sl.reasons.some(x=>x.key==='app:jellyfin'));
 await api('GET','/api/statuslight?fresh=1');sl=(await api('GET','/api/statuslight?fresh=1')).j;
 const jr=sl.reasons.find(x=>x.key==='app:jellyfin');ok('3 Fehlversuche: Jellyfin gestoert',!!jr&&!jr.paused);
 r=await api('POST','/api/statuslight/ack',{key:'app:jellyfin',reason:'nix',duration:'1h'});ok('Quittieren ohne Grund -> 400',r.s===400);
 r=await api('POST','/api/statuslight/ack',{key:'app:gibtsnicht',reason:'maint',duration:'1h'});ok('Quittieren unbekannter Stoerung -> 400',r.s===400);
 r=await api('POST','/api/statuslight/ack',{key:'app:jellyfin',reason:'maint',duration:'up',note:'Umbau'});
 ok('Quittieren -> pausiert',r.s===200&&r.j.reasons.find(x=>x.key==='app:jellyfin').paused&&r.j.reasons.find(x=>x.key==='app:jellyfin').ack.note==='Umbau');
 r=await api('DELETE','/api/statuslight/ack/'+encodeURIComponent('app:jellyfin'));ok('Quittierung aufheben',r.s===200&&!r.j.reasons.find(x=>x.key==='app:jellyfin').paused);
 const mc=cookie;cookie='';await api('POST','/api/login',{username:'kind',password:'kinderpasswort1'});
 r=await api('POST','/api/statuslight/ack',{key:'app:jellyfin',reason:'maint',duration:'1h'});ok('Mitglied darf nicht quittieren',r.s===403);
 r=await api('GET','/api/statuslight');ok('Mitglied ohne Freigabe sieht Jellyfin nicht',r.s===200&&!r.j.reasons.some(x=>x.key==='app:jellyfin'));
 cookie=mc;
 // Beenden: Abmeldung muss beim Gateway ankommen (sonst bleibt der Tunnelplatz bis zu 2 min belegt, Status 34)
 {const {Knx}=require('./knx');const k=new Knx();k.on('error',()=>{});k.configure({gw:'127.0.0.1',port:TP+1,mode:'tunnel'});
  for(let i=0;i<20&&!k.ok;i++)await sleep(100);const port=k.sock&&k.sock.address().port;k.stop();await sleep(300);
  ok('Beim Beenden meldet sich der KNX-Client beim Gateway ab',!!port&&discFrom.includes(port));}
 srv.kill();gw.close();process.exit(failures ? 1 : 0);
})().catch(e=>{console.log('TESTFEHLER',e);srv.kill();process.exit(1)});
