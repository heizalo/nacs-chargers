// MAP round e2e: LEGS (per-leg route colours, connectors, numbered pins, plan-row bars; leaflet + static mapkit check) and CCSPLAN (plan-card CCS toggle).
// Modelled on compact_test.mjs. Everything mocked: tesla-send, Nominatim, OSRM, AFDC (fixtures served from app/). Usage: node app/map_test.mjs http://localhost:8774
// (was) COMPACT / DONE / VICINITY e2e on a restored plan (plan_v1 fixture + a third stop + a synthetic corridor + a passed stop 1).
// Every tesla-send request is mocked and recorded (never a live Worker call); every AFDC/NREL fetch is counted (must stay 0).
// Usage: serve app/ then  node app/compact_test.mjs http://localhost:8771   (env NACS_CDP, NACS_PROFILE). Screenshots -> evidence/.
import {spawn, execSync} from 'node:child_process'; import fs from 'node:fs';
const BASE = (process.argv[2] || 'http://localhost:8771').replace(/\/$/, ''), port = +process.env.NACS_CDP || 9343, prof = process.env.NACS_PROFILE || '/tmp/nacs-chrome-ui';
const here = new URL('.', import.meta.url).pathname;
try { execSync('rm -rf ' + prof); } catch (e) {}
const ch = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`, '--no-first-run', 'about:blank'], {stdio: 'ignore'});
await new Promise(r => setTimeout(r, 2500));
const [{webSocketDebuggerUrl}] = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const ws = new WebSocket(webSocketDebuggerUrl); await new Promise(r => ws.onopen = r);
let id = 0; const pend = new Map(); ws.onmessage = m => { const j = JSON.parse(m.data); pend.get(j.id)?.(j.result ?? j.error); pend.delete(j.id); };
const send = (method, params = {}) => new Promise(r => { pend.set(++id, r); ws.send(JSON.stringify({id, method, params})); setTimeout(() => r({}), 20000); });
const ev = async e => { const r = await send('Runtime.evaluate', {expression: e, awaitPromise: true, returnByValue: true}); if (r.exceptionDetails) console.log('EXC', (r.exceptionDetails.exception?.description || '').slice(0, 300)); return r.result?.value; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const P0 = JSON.parse(fs.readFileSync(here + 'fixtures/plan_v1.json', 'utf8')), SAMPLE = fs.readFileSync(here + 'fixtures/afdc_route_sample.json', 'utf8');
fs.mkdirSync(here + '../evidence', {recursive: true});
const MOCK = String.raw`(()=>{const f=window.fetch;window.__afdc=[];window.__sends=[];window.__prices=[];window.__status=[];window.__sess=0;
 const J=(o,s=200)=>Promise.resolve(new Response(JSON.stringify(o),{status:s,headers:{'Content-Type':'application/json'}}));
 const st=()=>({state:'online',trusted:true,ports_total:4,ports_available:2,ports_dc:4,checked_at:new Date().toISOString(),source:'mock'});
 window.fetch=function(u,o){const s=String(u);
  if(/nominatim/.test(s)){window.__geo=(window.__geo||0)+1;return J(/Miami/i.test(s)?[{lat:'25.7741566',lon:'-80.1935973'}]:[{lat:'28.5421218',lon:'-81.379045'}]);}
  if(/router\.project-osrm/.test(s)){window.__osrm=(window.__osrm||0)+1;return f.call(window,'/fixtures/plan_v1.json').then(r=>r.json()).then(p=>J({routes:[{geometry:{coordinates:p.trip.line},distance:p.trip.miles*1609.34,duration:p.trip.secs}]}));}
  if(/nrel\.gov|nlr\.gov/.test(s)){window.__afdc.push(s);if(!localStorage.getItem('__live'))return J({},500);const ccs=!/ev_connector_type=TESLA/.test(s);
   return f.call(window,'/fixtures/afdc_route_sample.json').then(r=>r.json()).then(d=>{if(ccs){const b=JSON.parse(JSON.stringify(d.fuel_stations.find(x=>x.ev_network!=='Tesla')));b.id=950001;b.station_name='CCS Only Plaza';b.ev_network='Electrify America';b.ev_connector_types=['J1772COMBO'];b.ev_charging_units.forEach(u=>{Object.values(u.connectors).forEach(c=>{c.port_count=0});u.connectors.J1772COMBO={power_kw:150,port_count:4};});d.fuel_stations.push(b);}return J(d);});}
  if(s.includes('tesla-send')){
   if(/\/prices/.test(s)){const b=JSON.parse(o.body);window.__prices.push(...b.map(x=>String(x.id)));return J(b.map((_,i)=>({ok:true,price_kwh:0.35+i*0.001,currency:'USD',source:'posted',fetched_at:new Date().toISOString(),idle_fee:null,session_fee:null,tiers:null,status:st()})));}
   if(/\/status/.test(s)&&!/vcp/.test(s)){window.__status.push(new URL(s).searchParams.get('id')||s.slice(-160));return J({status:st()});}
   if(/\/sessions/.test(s)){window.__sess++;return J({ok:true,sessions:JSON.parse(localStorage.getItem('__sessions')||'[]')});}
   if(/\/send(\?|$)/.test(s)){window.__sends.push(JSON.parse(o.body).text);return J({ok:true,queued:false});}
   if(/\/trip(\?|$)/.test(s))return J({ok:true,active:false});
   if(/\/car(\?|$)/.test(s))return J({ok:true,stale:true,state:'asleep'});
   if(/\/selftest/.test(s))return J({ok:true,checks:[]});
   if(/vcp\/status/.test(s))return J({ok:true,paired:false});
   return J({ok:false},404);}   // nothing tesla-send ever reaches the network
  return f.apply(this,arguments)}})()`;
await send('Page.enable'); await send('Page.addScriptToEvaluateOnNewDocument', {source: MOCK});
await send('Browser.grantPermissions', {permissions: ['geolocation'], origin: new URL(BASE).origin});
let bad = 0; const chk = (tag, n, ok, info) => { console.log((ok ? tag + ' OK ' : tag + ' FAIL ') + n, info === undefined ? '' : JSON.stringify(info)); if (!ok) bad++; };
const bits = {compact: [0, 0], done: [0, 0], vic: [0, 0], addstop: [0, 0]}; const tally = (t, ok) => { bits[t][ok ? 0 : 1]++; };
const C = (t, n, ok, info) => { chk(t, n, ok, info); tally(t === 'VICINITY' ? 'vic' : t.toLowerCase(), ok); };

// plan: fixture + a third stop (clone of stop 2 slightly earlier along the route), stop 1 done, corridor around stop 2 + along the route
const SEED = `(()=>{const p=JSON.parse(${JSON.stringify(JSON.stringify(P0))}); const st=p.items.filter(x=>x.kind==='stop'), dest=p.items.find(x=>x.kind==='dest');
 const c3=JSON.parse(JSON.stringify(st[1])); c3.n=3; c3.key='0:900001'; c3.c.id=900001; c3.c.s.id=900001; {const q=p.trip.line[Math.floor(p.trip.line.length*0.8)]; c3.ll=[q[1],q[0]];} c3.c.s.latitude=c3.ll[0]; c3.c.s.longitude=c3.ll[1]; c3.c.name='Third Stop Travel Center'; c3.c.s.station_name=c3.c.name; c3.c.arriveAt=st[1].c.arriveAt+5400000; delete c3.c.backup; 
 p.items=[...st,c3,dest]; p.done=['0:167164']; p.ts=Date.now(); p.sent={};
 const line=p.trip.line, t=filterStations(${SAMPLE}.fuel_stations,false), near=(ll,k)=>{let best=[];line.forEach((pt,i)=>best.push([Math.hypot(pt[1]-ll[0],pt[0]-ll[1]),i]));best.sort((a,b)=>a[0]-b[0]);return best.slice(0,k).map(x=>line[x[1]]);};
 const nets=['IONNA','Electrify America','Rivian','EVgo','ChargePoint','Walmart'];
 const syn=[]; near(st[1].ll,14).forEach((pt,k)=>syn.push({...t[k%t.length],id:910000+k,ev_network:nets[k%nets.length],longitude:pt[0]+0.01*(k%3),latitude:pt[1]+0.008*(k%2),station_name:'Near Stop 2 · site '+k,street_address:k+' Route Rd',distance:k,ev_connector_types:['TESLA']}));
 line.filter((_,i)=>i%11===5).forEach((pt,k)=>syn.push({...t[k%t.length],id:920000+k,longitude:pt[0],latitude:pt[1],station_name:'Corridor '+k,street_address:k+' Hwy',distance:k}));
 [...st,c3].forEach(x=>syn.push({...x.c.s,id:x.c.id,longitude:x.ll[1],latitude:x.ll[0]}));
 p.corr=slimCorr(orderAlong(syn,line,5)); localStorage.setItem('plan_v1',JSON.stringify(p)); return JSON.stringify({corr:p.corr.length,near:p.corr.filter(c=>c.id>=910000&&c.id<920000).length,a:st[0].c.arriveAt,ll:st[0].ll,k:[...st.map(x=>x.key),c3.key]});})()`;
const load = async (q, W, H, mobile, extra = '') => {
  await send('Emulation.setDeviceMetricsOverride', {width: W, height: H, deviceScaleFactor: 1, mobile});
  await send('Emulation.setGeolocationOverride', {latitude: 28.5421, longitude: -81.379, accuracy: 10}); // at the start: nothing passed by position
  await send('Page.navigate', {url: BASE + '/' + q}); await sleep(2500);
  await ev(`localStorage.clear(); localStorage.setItem('use_mapkit','0'); localStorage.setItem('auto_dest','0'); localStorage.setItem('car_batt','60'); localStorage.setItem('tesla_pin','000000'); ${extra}; 0`);
  const info = JSON.parse(await ev(SEED));
  await ev(`localStorage.setItem('__sessions', JSON.stringify([{start_ts:${info.a}+600000,end_ts:${info.a}+2400000,start_soc:21,end_soc:62,kwh_added:21.4,minutes:30,lat:${info.ll[0]}+0.0008,lon:${info.ll[1]},network:'Electrify America'},{start_ts:${info.a},start_soc:9,end_soc:99,kwh_added:50,lat:10,lon:10}]))`);
  await send('Page.navigate', {url: BASE + '/' + q}); await sleep(6500);
  return info;
};
const shot = async f => { await ev(`(()=>{const p=document.getElementById('plan');let e=p.parentElement;while(e&&e.scrollHeight<=e.clientHeight+2)e=e.parentElement;if(e)e.scrollTop=e.scrollTop+p.getBoundingClientRect().top-e.getBoundingClientRect().top-8;return 0})()`); await sleep(400); fs.writeFileSync(here + '../evidence/' + f, Buffer.from((await send('Page.captureScreenshot', {format: 'png'})).data, 'base64')); console.log('shot evidence/' + f); };
const ROWS = `(()=>[...document.querySelectorAll('#plan .tl-item.pstop,#plan .tl-item.tl-dest')].map(e=>({id:e.id,cls:e.className.replace(/tl-item|tl-row/g,'').trim(),h:Math.round(e.getBoundingClientRect().height),line:(()=>{const l=e.querySelector('.tl-line');if(!l)return null;const r=l.getBoundingClientRect();return {h:Math.round(r.height),w:Math.round(r.width),clip:l.scrollWidth>l.clientWidth+1&&getComputedStyle(l).overflow!=='hidden',txt:l.textContent}})(),send:(()=>{const b=e.querySelector('button.tl-send');if(!b)return null;const r=b.getBoundingClientRect();return {h:Math.round(r.height),w:Math.round(r.width),vis:r.height>0&&getComputedStyle(b).visibility!=='hidden'}})(),txt:(e.querySelector('.tl-dl')||{}).textContent||''})))()`;

let bad2 = 0; const T = (tag, n, ok, info) => { console.log((ok ? tag + ' OK ' : tag + ' FAIL ') + n, info === undefined ? '' : JSON.stringify(info)); if (!ok) bad2++; };
const APP = fs.readFileSync(here + 'app.js', 'utf8');
const PATHS = `JSON.stringify([...document.querySelectorAll('.leaflet-overlay-pane path')].map(p=>({c:p.getAttribute('stroke'),w:+p.getAttribute('stroke-width'),o:+p.getAttribute('stroke-opacity'),d:p.getAttribute('stroke-dasharray')})))`;
// ---- LEGS ----
for (const [W, H, q, name, mobile] of [[1200, 800, '?car=1', 'car_1200x800', false], [390, 844, '', 'phone_390x844', true]]) {
  await load(q, W, H, mobile, '');
  // push the 3 stops ~0.3 mi off the route so each gets a connector
  await ev(`(()=>{const p=JSON.parse(localStorage.plan_v1);p.items.forEach(x=>{if(x.kind==='stop'){x.ll=[x.ll[0]+0.005,x.ll[1]+0.005];x.c.s.latitude=x.ll[0];x.c.s.longitude=x.ll[1];}});localStorage.setItem('plan_v1',JSON.stringify(p));0})()`);
  await send('Page.navigate', {url: BASE + '/' + q}); await sleep(6500);
  const P = JSON.parse(await ev(PATHS)), legs = P.filter(x => x.w === 5), con = P.filter(x => x.d && x.w === 2);
  const pins = JSON.parse(await ev(`JSON.stringify({pins:[...document.querySelectorAll('.stop-marker')].map(e=>e.textContent).sort(),plan:planItems.filter(x=>x.kind==='stop').map(x=>String(x.n)).sort(),order:planItems.filter(x=>x.kind==='stop').map(x=>x.n)})`));
  T('LEGS', name + ' route polyline split into 4 leg layers (3 stops + destination) in distinct colours from the cycle', legs.length === 4 && new Set(legs.map(x => x.c)).size === 4 && legs.every(x => /^#[0-9a-f]{6}$/i.test(x.c)), legs);
  T('LEGS', name + ' 3 thin dashed connectors, each in the colour of the leg that ends at its stop', con.length === 3 && con.every((c, i) => c.c === legs[i].c), con);
  T('LEGS', name + ' pin numbers 1..3 match the plan order', pins.pins.join() === '1,2,3' && pins.plan.join() === '1,2,3' && pins.order.join() === '1,2,3', pins);
  T('LEGS', name + ' done stop 1: its leg and connector are dim (.35), the others full', legs[0].o === 0.35 && con[0].o === 0.35 && legs.slice(1).every(x => x.o === 1) && con.slice(1).every(x => x.o === 1), {legs: legs.map(x => x.o), con: con.map(x => x.o)});
  const rows = JSON.parse(await ev(`JSON.stringify([...document.querySelectorAll('#plan .tl-item.pstop,#plan .tl-item.tl-dest')].map(e=>({lc:e.style.getPropertyValue('--lc'),sh:getComputedStyle(e).boxShadow,h:Math.round(e.getBoundingClientRect().height)})))`));
  T('LEGS', name + ' plan rows carry the leg colour as a 4 px inset left bar (done = dim), in leg order', rows.length === 4 && rows.every((r, i) => r.lc.slice(0, 7).toLowerCase() === legs[i].c.toLowerCase() && /inset/.test(r.sh) && /4px/.test(r.sh)) && rows[0].lc.length === 9 && rows[1].lc.length === 7, rows);
  const RECTS = `JSON.stringify([...document.querySelectorAll('#plan .tl-item')].map(e=>{const r=e.getBoundingClientRect();return [r.left,r.top,r.width,r.height]}).concat([document.querySelector('main').getBoundingClientRect().width]))`;
  const lay0 = await ev(RECTS);
  await ev(`document.querySelectorAll('#plan .tl-item').forEach(e=>e.style.removeProperty('--lc')); 0`);
  T('LEGS', name + ' no layout shift from the bar (row + panel rects identical without it)', lay0 === await ev(RECTS));
  await ev(`renderPlan(); 0`); await sleep(500);
  await ev(`(()=>{const m=document.querySelector('main');m.scrollTop=0;window.scrollTo(0,0);0})()`); await sleep(300);
  fs.writeFileSync(here + `../evidence/legs_${name}.png`, Buffer.from((await send('Page.captureScreenshot', {format: 'png'})).data, 'base64'));
}
{ // static: both engines draw through the same group().line the legs use
  const mk = APP.slice(APP.indexOf('function mapkitEngine()'), APP.indexOf('const loadMapkit')), lf = APP.slice(APP.indexOf('function leafletEngine()'), APP.indexOf('function mapkitEngine()')), lg = APP.slice(APP.indexOf('function legLines()'), APP.indexOf('const PRECONDITION_LEAD_MIN'));
  T('LEGS', 'leafletEngine + mapkitEngine both implement group().line (colour, weight, opacity, dash); legLines draws only through planLayer.line', /line: \(pts, o\) => L\.polyline\(pts, o\)/.test(lf) && /line\(pts, o\) \{ const v = new mapkit\.PolylineOverlay/.test(mk) && /strokeColor: o\.color/.test(mk) && /strokeOpacity: o\.opacity/.test(mk) && /lineDash/.test(mk) && (lg.match(/planLayer\.line\(/g) || []).length === 2 && !/L\.polyline|mapkit\./.test(lg));
}
// ---- CCSPLAN ----
for (const [W, H, q, name, mobile] of [[1200, 800, '?car=1', 'car_1200x800', false], [390, 844, '', 'phone_390x844', true]]) {
  await load(q, W, H, mobile, "localStorage.setItem('__live','1')");
  await ev(`localStorage.removeItem('plan_v1'); localStorage.removeItem('show_ccs'); 0`);
  await send('Page.navigate', {url: BASE + '/' + q}); await sleep(3500);
  await ev(`(()=>{document.getElementById('from').value='Orlando, FL';document.getElementById('dest').value='Miami, FL';window.__afdc.length=0;window.__geo=0;window.__osrm=0;0})()`);
  await ev(`runRoute('Orlando, FL','Miami, FL')`); await sleep(7000);
  const S = `JSON.stringify({pc:!!document.getElementById('planccs'),pcOn:document.getElementById('planccs')&&document.getElementById('planccs').checked,mOn:document.getElementById('ccs').checked,ls:localStorage.getItem('show_ccs'),ccsRow:cur.some(c=>c.id===950001),stops:planItems.filter(x=>x.kind==='stop').length,rows:[...document.querySelectorAll('#plan .tl-item.pstop,#plan .tl-item.tl-dest')].map(e=>e.className.replace(/tl-item|tl-row|pstop|tl-end|tl-start/g,'').trim()),afdc:window.__afdc.length,osrm:window.__osrm,ccsParam:window.__afdc.map(u=>/ev_connector_type=TESLA/.test(u)),fz:!!planFrozen,sends:window.__sends.length,trip:!!trip})`;
  const a = JSON.parse(await ev(S));
  const sz = JSON.parse(await ev(`JSON.stringify({pill:document.getElementById('planccsl').getBoundingClientRect().height,seg:document.getElementById('planmode').getBoundingClientRect().height})`));
  T('CCSPLAN', name + ' live plan: pill on the plan card beside Fastest/Balanced/Cheapest, off by default, same height as the segment control', a.pc && !a.pcOn && !a.mOn && a.ls === null && !a.ccsRow && a.stops > 0 && a.trip && Math.abs(sz.pill - sz.seg) <= 2, {a, sz});
  await ev(`window.__afdc.length=0;window.__osrm=0; document.getElementById('planccs').click(); 0`); await sleep(7500);
  const b = JSON.parse(await ev(S));
  T('CCSPLAN', name + ' plan-card toggle ON flips show_ccs, mirrors #ccs, re-plans once via the route path (1 AFDC without the TESLA filter, 1 OSRM) with CCS rows in the result', b.pcOn && b.mOn && b.ls === '1' && b.ccsRow && b.afdc === 1 && b.ccsParam[0] === false && b.osrm === 1 && b.stops > 0 && !b.fz && b.sends === 0, b);
  T('CCSPLAN', name + ' compact defaults survive the re-render (next stop open, later stops one-line)', b.rows.filter(r => /\box\b/.test(r)).length === 1 && /\box\b/.test(b.rows[0]) && b.rows.slice(1).every(r => /\bcx\b|tl-dest/.test(r)), b.rows);
  await ev(`window.__afdc.length=0;window.__osrm=0; document.getElementById('ccs').click(); 0`); await sleep(7500);
  const c = JSON.parse(await ev(S));
  T('CCSPLAN', name + ' original #ccsl toggle OFF: show_ccs 0, plan-card pill mirrors, plan re-rendered without the CCS row, again 1 AFDC (with TESLA filter)', !c.pcOn && !c.mOn && c.ls === '0' && !c.ccsRow && c.afdc === 1 && c.ccsParam[0] === true && c.stops > 0, c);
  await ev(`window.__afdc.length=0;window.__osrm=0; document.getElementById('ccs').click(); 0`); await sleep(7500);
  const d = JSON.parse(await ev(S));
  T('CCSPLAN', name + ' and vice versa: #ccs ON -> plan-card pill checked, CCS row back', d.pcOn && d.mOn && d.ls === '1' && d.ccsRow && d.afdc === 1 && d.ccsParam[0] === false, d);
  if (!mobile) { await ev(`(()=>{const e=document.getElementById('planmode');let x=e.parentElement;while(x&&x.scrollHeight<=x.clientHeight+2)x=x.parentElement;if(x)x.scrollTop+=e.getBoundingClientRect().top-x.getBoundingClientRect().top-60;0})()`); await sleep(400);
    fs.writeFileSync(here + '../evidence/ccsplan_car_1200x800.png', Buffer.from((await send('Page.captureScreenshot', {format: 'png'})).data, 'base64')); }
}
console.log(bad2 ? 'MAP FAIL' : 'LEGS OK\nCCSPLAN OK');
process.exit(0);
