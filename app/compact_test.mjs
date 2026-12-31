// COMPACT / DONE / VICINITY e2e on a restored plan (plan_v1 fixture + a third stop + a synthetic corridor + a passed stop 1).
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
  if(/nrel\.gov|nlr\.gov/.test(s)){window.__afdc.push(s);return J({},500);}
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

for (const [W, H, q, name, mobile, minH] of [[1200, 800, '?car=1', 'car_1200x800', false, 56], [390, 844, '', 'phone_390x844', true, 44]]) {
  const info = await load(q, W, H, mobile); console.log(name, JSON.stringify(info));
  const rows = JSON.parse(JSON.stringify(await ev(ROWS))), by = k => rows.find(r => r.id === 'tl_' + k) || {};
  console.log(name, 'rows', JSON.stringify(rows));
  if (process.env.DBG) console.log('DBG', await ev(`JSON.stringify([...document.getElementById('tl_0:900001').children].map(e=>[e.className,e.tagName,Math.round(e.getBoundingClientRect().top),Math.round(e.getBoundingClientRect().height),getComputedStyle(e).display]))+getComputedStyle(document.getElementById('tl_0:900001')).gridTemplateRows+' '+getComputedStyle(document.getElementById('tl_0:900001')).padding`));
  const [d1, n2, n3, dst] = [by('0:167164'), by('0:440810'), by('0:900001'), rows.find(r => /dest/.test(r.id))];
  C('COMPACT', name + ' default state: done one-line, next stop open, others collapsed', /collapsed/.test(d1.cls) && /ox/.test(n2.cls) && /cx/.test(n3.cls) && /cx/.test(dst.cls) && !n2.line, {d1: d1.cls, n2: n2.cls, n3: n3.cls, dst: dst.cls});
  C('COMPACT', name + ' collapsed line: one line, ellipsis, >= ' + minH + ' px, has name+22→54% style summary', n3.line && n3.line.h >= minH && n3.h <= minH + 8 && !n3.line.clip && /Third Stop/.test(n3.line.txt) && /\d+→\d+% · \d+ min · (\$\d+\.\d\d|—)/.test(n3.line.txt), {line: n3.line, rowH: n3.h});
  C('COMPACT', name + ' Send on the collapsed line (visible, >= ' + minH + ' px)', n3.send && n3.send.vis && n3.send.h >= minH && dst.send && dst.send.vis, {n3: n3.send, dst: dst.send});
  if (name.startsWith('car')) { await shot('compact_car_1200x800.png'); await ev(`(()=>{const v=document.querySelector('.tl-vic');let e=v.parentElement;while(e&&e.scrollHeight<=e.clientHeight+2)e=e.parentElement;e.scrollTop+=v.getBoundingClientRect().bottom-e.getBoundingClientRect().bottom+16;return 0})()`); await sleep(400); fs.writeFileSync(here + '../evidence/vicinity_car_1200x800.png', Buffer.from((await send('Page.captureScreenshot', {format: 'png'})).data, 'base64')); console.log('shot evidence/vicinity_car_1200x800.png'); }
  else await shot('compact_phone_390x844.png');
  const map0 = await ev(`JSON.stringify(document.getElementById('map').getBoundingClientRect())`);
  await ev(`document.querySelector('#tl_0\\\\:900001 .tl-line').click()`); await sleep(500);
  const a1 = await ev(`(()=>{const e=document.getElementById('tl_0:900001');return {ox:e.classList.contains('ox'),chip:!!e.querySelector('.tl-chip')&&e.querySelector('.tl-chip').getBoundingClientRect().height>0,less:!!e.querySelector('.tl-less')&&e.querySelector('.tl-less').getBoundingClientRect().height>=${minH === 56 ? 56 : 44},send:!!e.querySelector('button.tl-send')&&e.querySelector('button.tl-send').getBoundingClientRect().height>0,alt:!!e.querySelector('button.tl-alt')&&e.querySelector('button.tl-alt').getBoundingClientRect().height>0}})()`);
  await ev(`document.querySelector('#tl_0\\\\:900001 .tl-less').click()`); await sleep(500);
  const a2 = await ev(`document.getElementById('tl_0:900001').classList.contains('cx')`), map1 = await ev(`JSON.stringify(document.getElementById('map').getBoundingClientRect())`);
  C('COMPACT', name + ' tap expands (full card: chip, Send, ⋯ reachable), Collapse button collapses; map rect unchanged', a1.ox && a1.chip && a1.less && a1.send && a1.alt && a2 && map0 === map1, {a1, a2});
  await ev(`document.querySelector('#tl_0\\\\:440810 .tl-less').click()`); await sleep(500);
  const nx = await ev(`document.getElementById('tl_0:440810').classList.contains('cx')`);
  await ev(`document.querySelector('#tl_0\\\\:440810 button.tl-send').click()`); await sleep(1200);
  const sent = JSON.parse(await ev(`JSON.stringify({n:window.__sends.length,txt:document.querySelector('#tl_0\\\\:440810').textContent})`));
  C('COMPACT', name + ' next stop can be collapsed (memory) and its Send on the line sends once (mocked)', nx && sent.n === 1 && /Sent|sent/.test(sent.txt), sent);
  const lay = JSON.parse(await ev(`JSON.stringify((()=>{const m=document.querySelector('main').getBoundingClientRect(),mp=document.getElementById('map').getBoundingClientRect(),h=document.querySelector('#plan').getBoundingClientRect(),r=document.querySelector('.tl-restored').getBoundingClientRect();return {mainW:Math.round(m.width),mapW:Math.round(mp.width),vw:innerWidth,planH:Math.round(h.height),restoredH:Math.round(r.height),overflowX:document.querySelector('main').scrollWidth>document.querySelector('main').clientWidth+1}})())`));
  C('COMPACT', name + ' panel layout: restored row one line, no horizontal overflow' + (mobile ? '' : ', map dominant (panel <= 45 % wide)'), lay.restoredH <= (mobile ? 48 : 60) && !lay.overflowX && (mobile || lay.mainW <= lay.vw * 0.45), lay);
  await ev(`document.querySelector('#tl_0\\\\:440810 .tl-line')&&0`);
  // reset the tap (re-open next stop) for the screenshots
  await ev(`rowOpen.delete('0:440810'); renderPlan(); 0`); await sleep(500);

  // ---- DONE ----
  const dn = JSON.parse(await ev(`JSON.stringify({sess:window.__sess,prices:window.__prices,status:window.__status,afdc:window.__afdc,d:(()=>{const e=document.getElementById('tl_0:167164');const l=e.querySelector('.tl-dl');return {txt:l.textContent,op:+getComputedStyle(e).opacity,send:!!e.querySelector('button.tl-send,.tl-sent,.rck'),h:Math.round(e.getBoundingClientRect().height)}})()})`));
  console.log(name, 'done', JSON.stringify(dn));
  const s1 = '100255', s2 = 'd5096206-398a-4137-be0f-5443dc1b4316';
  C('DONE', name + ' passed stop is a dim one-line done row with the session (SoC, kWh, ≈ paid), no Send/Re-check', /done/.test(dn.d.txt) && /21→62%/.test(dn.d.txt) && /21\.4 kWh/.test(dn.d.txt) && /≈\$\d+\.\d\d paid/.test(dn.d.txt) && dn.d.op < 1 && !dn.d.send && dn.d.h <= (mobile ? 64 : 72) && dn.sess >= 1, dn.d);
  await ev(`window.__prices.length=0; priceStatus.clear(); loadPrices(planItems.filter(x=>x.kind==='stop').map(x=>x.c.s)); 0`); await sleep(1500); dn.prices = await ev(`window.__prices`);
  C('DONE', name + ' /prices NOT asked for the done stop, asked for the upcoming one', !dn.prices.includes(s1) && dn.prices.includes(s2) && dn.prices.length > 0, {n: dn.prices.length, done: dn.prices.includes(s1), next: dn.prices.includes(s2)});
  C('DONE', name + ' /status (pre-trip check) NOT asked for the done stop, asked for the upcoming one', !dn.status.includes(s1) && dn.status.includes(s2) && true, {status: dn.status});
  await ev(`window.__status.length=0; window.__prices.length=0; recheckPlanned(); loadPrices(cur); 0`); await sleep(1500);
  const rr = JSON.parse(await ev(`JSON.stringify({status:window.__status,prices:window.__prices})`));
  C('DONE', name + ' Re-check sweep and price refresh skip it too', !rr.status.includes(s1) && !rr.prices.includes(s1) && rr.status.includes(s2), rr);

  // ---- VICINITY ----
  const vc = JSON.parse(await ev(`JSON.stringify((()=>{const e=document.getElementById('tl_0:440810'),v=e.querySelector('.tl-vic');const o=v?[...v.querySelectorAll('.tl-vo')].map(b=>({t:b.textContent,h:Math.round(b.getBoundingClientRect().height)})):[];return {ox:e.classList.contains('ox'),n:o.length,o,pins:document.querySelectorAll('.swap-pin.vic').length,other:!!document.querySelector('#tl_0\\\\:900001 .tl-vic')}})())`));
  console.log(name, 'vicinity', JSON.stringify(vc));
  C('VICINITY', name + ' next stop lists >= 3 alternatives (network · mi · price · status), tap targets ok, other rows none, pins on the map', vc.ox && vc.n >= 3 && vc.o.every(x => /\d\.\d mi/.test(x.t) && /(\$\d|price \?)/.test(x.t) && /(online|verified|unverified|offline)/.test(x.t) && x.h >= (mobile ? 44 : 56)) && !vc.other && vc.pins >= 3, vc);
}

// vicinity tap on the car layout: swaps (thaws the restored plan on the saved corridor), 0 AFDC; a sent stop is re-sent through its own Send
{
  await load('?car=1', 1200, 800, false);
  const b = JSON.parse(await ev(`JSON.stringify({ids:planItems.filter(x=>x.kind==='stop').map(x=>x.c.id),first:document.querySelector('#tl_0\\\\:440810 .tl-vo').dataset.id,fz:!!planFrozen})`));
  const AF0 = await ev(`window.__afdc.length`); // the app's own nearby search on geolocation is not part of the plan path
  await ev(`document.querySelector('#tl_0\\\\:440810 .tl-vo').click()`); await sleep(2500);
  const a = JSON.parse(await ev(`JSON.stringify({ids:planItems.filter(x=>x.kind==='stop').map(x=>x.c.id),fz:!!planFrozen,afdc:window.__afdc.length-${AF0},sends:window.__sends.length,done:[...planDone]})`));
  C('VICINITY', 'tap swaps the stop into the plan via the swap path (thawed, 0 AFDC, done stop kept, nothing sent: it was not sent before)', b.fz && !a.fz && a.ids.includes(+b.first) && !a.ids.includes(440810) && a.afdc === 0 && a.sends === 0 && a.done.includes('0:167164'), {b, a});
  await load('?car=1', 1200, 800, false);
  await ev(`(()=>{const p=JSON.parse(localStorage.plan_v1);p.sent={'0:440810':'3:12 PM'};localStorage.setItem('plan_v1',JSON.stringify(p))})()`);
  await send('Page.navigate', {url: BASE + '/?car=1'}); await sleep(6500);
  const AF1 = await ev(`window.__afdc.length`);
  await ev(`document.querySelector('#tl_0\\\\:440810 .tl-vo').click()`); await sleep(3000);
  const r = JSON.parse(await ev(`JSON.stringify({sends:window.__sends.length,afdc:window.__afdc.length-${AF1}})`));
  C('VICINITY', 'swapping an already-sent stop re-sends the new one through the Send button (mocked)', r.sends === 1 && r.afdc === 0, r);
}

// ---- MAP PIN -> "Use as Stop N" / "Add as extra stop" (leaflet engine, restored plan, mocked; 0 AFDC, 0 sends until Send is tapped) ----
const clickAt = async (x, y) => { for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', {type, x, y, button: 'left', clickCount: 1}); };
const pinXY = id => ev(`JSON.stringify((()=>{const c=swapPool().find(x=>x.id==${JSON.stringify('__ID__')}||String(x.id)===${JSON.stringify('__ID__')});const p=map.px([c.latitude,c.longitude]),r=document.getElementById('map').getBoundingClientRect();return {x:r.left+p.x,y:r.top+p.y}})())`.replace(/__ID__/g, id));
const stopIds = () => ev(`JSON.stringify(planItems.filter(x=>x.kind==='stop').map(x=>String(x.c.id)))`).then(JSON.parse);
const PIN = {};
{
  await send('Emulation.setGeolocationOverride', {latitude: 27.40, longitude: -80.40, accuracy: 10}).catch(() => {});
  await load('?car=1', 1200, 800, false);
  const pick = JSON.parse(await ev(`JSON.stringify((()=>{const nx=planItems.find(x=>x.kind==='stop'&&!x.done),vic=new Set(vicCands(nx).map(x=>x.s.id)),R=document.getElementById('map').getBoundingClientRect(),I=insets(),anchors=planItems.filter(x=>x.ll).map(x=>map.px(x.ll)),free=c=>{const q=map.px([c.latitude,c.longitude]);if(hav([c.longitude,c.latitude],[nx.ll[1],nx.ll[0]])>12)return false;return q.x>I.l+30&&q.x<R.width-30&&q.y>80&&q.y<R.height-30&&anchors.every(a=>Math.hypot(a.x-q.x,a.y-q.y)>26)},pool=swapPool().filter(c=>!planNow.some(p=>p.id===c.id)&&c.id>=910000&&c.id<920000&&free(c));return {engine:window.__mapEngine,eng:map&&map.name,n:pool.length,ids:pool.slice(0,6).map(c=>String(c.id)),next:nx.n}})())`));
  console.log('pin pool', JSON.stringify(pick));
  const before = await stopIds(), AF = await ev(`window.__afdc.length`), SD = await ev(`window.__sends.length`);
  PIN.before = before; let opened = false, id0 = null;
  for (const id of pick.ids) { const xy = JSON.parse(await pinXY(id)); await clickAt(xy.x, xy.y); await sleep(500); if (await ev(`!!document.querySelector('#swapui .swap-card')`)) { opened = true; id0 = String(await ev(`swapMode.pick`)); break; } }
  const cd = JSON.parse(await ev(`JSON.stringify((()=>{const c=document.querySelector('#swapui .swap-card');if(!c)return null;const g=[...c.querySelectorAll('button')].map(b=>({t:b.textContent,h:Math.round(b.getBoundingClientRect().height)}));return {txt:c.innerText.slice(0,200),g}})())`));
  C('VICINITY', 'map pin tap (leaflet) opens a card with "Use as Stop N" + "Add as extra stop" (>= 56 px in car mode)', opened && cd && cd.g.some(b => /^Use as Stop \d/.test(b.t) && b.h >= 56) && cd.g.some(b => /Add as extra stop/.test(b.t) && b.h >= 56), cd);
  await ev(`[...document.querySelectorAll('#swapui .swap-go')].find(b=>/Use as Stop/.test(b.textContent)).click()`); await sleep(2500);
  const after = await stopIds(), a2 = JSON.parse(await ev(`JSON.stringify({afdc:window.__afdc.length-${AF},sends:window.__sends.length-${SD},fz:!!planFrozen,alts:(()=>{const it=planItems.find(x=>x.kind==='stop'&&String(x.c.id)==='${id0}');return it?vicCands(it).map(x=>String(x.s.id)):null})()})`));
  const replaced = before.filter(x => !after.includes(x));
  C('VICINITY', 'pin "Use as Stop N" replaces the stop via doSwap (stop replaced, 0 AFDC, 0 sends until Send)', opened && after.includes(String(id0)) && !after.includes(replaced[0]) && replaced.length >= 1 && a2.afdc === 0 && a2.sends === 0 && !a2.fz, {before, after, a2});
  const ob = JSON.parse(await ev(`JSON.stringify((()=>{const it=planItems.find(x=>x.kind==='stop'&&String(x.c.id)==='${id0}');planAlt=it.key;renderPlan();const o=[...document.getElementById('tl_'+it.key).querySelectorAll('.tl-opt')].map(b=>({id:String(b.dataset.id),h:Math.round(b.getBoundingClientRect().height),w:Math.round(b.getBoundingClientRect().width)}));return {o,pw:document.getElementById('tl_'+it.key).getBoundingClientRect().width}})())`));
  C('VICINITY', 'ALTERNATIVES list of the new stop contains the previous stop as a whole-row (>= 56 px) tap target', replaced.some(r => ob.o.some(x => x.id === r && x.h >= 56 && x.w > 150)), ob);
  C('VICINITY', 'after the swap the new stop lists the previous stop among its alternatives (undo path)', a2.alts && replaced.some(r => a2.alts.includes(r)), {alts: a2.alts, replaced});
  PIN.replaced = replaced;
}
// static check: BOTH engines route a marker tap to the same click handler (mapkit via annotation 'select'), and drawMap's handler opens the card
{
  const src = fs.readFileSync(here + 'app.js', 'utf8'), mk = src.slice(src.indexOf('function mapkitEngine()'), src.indexOf('const loadMapkit')), lf = src.slice(src.indexOf('function leafletEngine()'), src.indexOf('function mapkitEngine()'));
  C('VICINITY', 'mapkitEngine + leafletEngine both register the marker click handler that drawMap/drawPlan pass (-> openPinCard / "Use as Stop N")', /addEventListener\('select'.{0,80}o\.click\(\)/.test(mk) && /l\.on\('click', o\.click\)/.test(lf) && /openPinCard\(s\.id\)/.test(src) && /'Use as Stop \$\{it\.n\}'|`Use as Stop \$\{it\.n\}`/.test(src), {mk: /o\.click\(\)/.test(mk), lf: /on\('click', o\.click\)/.test(lf)});
}
{
  await load('?car=1', 1200, 800, false);
  const pool = JSON.parse(await ev(`JSON.stringify(swapPool().filter(c=>!planNow.some(p=>p.id===c.id)&&c.along!=null).map(c=>({id:String(c.id),along:c.along})))`));
  const before = await stopIds(), AF = await ev(`window.__afdc.length`), SD = await ev(`window.__sends.length`);
  const rowBtn = await ev(`!![...document.querySelectorAll('#list .row button')].find(b=>b.textContent==='Add stop')`);
  const r0 = JSON.parse(await ev(`JSON.stringify({frozen:!!planFrozen,rows:document.querySelectorAll('#list .row').length})`));
  let added = null, after = [], flips = null, back = [], viaPin = false;
  const showCards = `(()=>{const nx=planItems.find(x=>x.kind==='stop'&&!x.done);mode='route';render(swapPool().filter(c=>!planNow.some(p=>p.id===c.id)&&c.along>(nx.c.mile||0)+3).slice(0,12));0})()`;
  await ev(showCards);
  const cands = JSON.parse(await ev(`JSON.stringify(swapPool().filter(c=>!planNow.some(p=>p.id===c.id)&&c.along>(planItems.find(x=>x.kind==='stop'&&!x.done).c.mile||0)+3&&document.getElementById('st'+c.id)).map(c=>({id:String(c.id),along:c.along})))`));
  console.log('add-stop candidates with a list card', cands.length, 'rows on restored plan', r0.rows);
  for (const c of cands.slice(0, 8)) {
    await load('?car=1', 1200, 800, false); await ev(showCards); await sleep(300);
    await ev(`[...document.querySelectorAll('#st${c.id} button')].find(b=>b.textContent==='Add stop').click()`); await sleep(1800);
    console.log('try', c.id, c.along, await ev(`JSON.stringify({f:!!planFrozen,ex:[...extras],n:planItems.length,sw:[...swaps],miles:planItems.filter(x=>x.kind==='stop').map(x=>x.c.mile),msg:document.getElementById('msg').textContent,dbg:window.__dbg})`));
    after = await Promise.race([stopIds(), sleep(8000).then(() => null)]);
    if (!after) break;
    if (after.includes(c.id)) { added = c; break; }
  }
  const mil = JSON.parse(await ev(`JSON.stringify(planItems.filter(x=>x.kind==='stop').map(x=>x.c.mile))`));
  const a3 = JSON.parse(await ev(`JSON.stringify({afdc:window.__afdc.length-${AF},sends:window.__sends.length-${SD},fz:!!planFrozen,extras:[...extras]})`));
  C('ADDSTOP', `restored plan + tap "Add stop" on a corridor charger card: ${before.length} -> ${after.length} planned stops, new one in route order, 0 AFDC, 0 sends`, added && after.length === before.length + 1 && mil.every((m, i) => !i || m >= mil[i - 1]) && a3.afdc === 0 && a3.sends === 0 && !a3.fz, {before, after, mil, a3, added});
  flips = JSON.parse(await ev(`JSON.stringify({t:[...document.querySelectorAll('#st${added && added.id} button')].map(b=>b.textContent).filter(t=>/stop/i.test(t))})`));
  await ev(`[...document.querySelectorAll('#st${added && added.id} button')].find(b=>b.textContent==='Remove stop')?.click()`); await sleep(1800);
  back = await stopIds();
  C('ADDSTOP', `button flips to "Remove stop" and removing goes back: ${after.length} -> ${back.length}`, flips.t.includes('Remove stop') && back.length === before.length && !back.includes(added && added.id), {flips, back});
  // pin popup path: "Add as extra stop"
  await load('?car=1', 1200, 800, false);
  const ids = JSON.parse(await ev(`JSON.stringify((()=>{const nx=planItems.find(x=>x.kind==='stop'&&!x.done),R=document.getElementById('map').getBoundingClientRect(),I=insets(),anchors=planItems.filter(x=>x.ll).map(x=>map.px(x.ll)),free=c=>{const q=map.px([c.latitude,c.longitude]);if(hav([c.longitude,c.latitude],[nx.ll[1],nx.ll[0]])>12)return false;return q.x>I.l+30&&q.x<R.width-30&&q.y>80&&q.y<R.height-30&&anchors.every(a=>Math.hypot(a.x-q.x,a.y-q.y)>26)};return swapPool().filter(c=>!planNow.some(p=>p.id===c.id)&&c.id>=910000&&c.id<920000&&free(c)).map(c=>String(c.id))})())`)); let n2 = null;
  for (const id of ids) { const xy = JSON.parse(await pinXY(id)); await clickAt(xy.x, xy.y); await sleep(500); if (!(await ev(`!!document.querySelector('#swapui .swap-add')`))) continue;
    await ev(`document.querySelector('#swapui .swap-add').click()`); await sleep(1800); n2 = await stopIds(); if (n2.length === before.length + 1) { viaPin = id; break; } await load('?car=1', 1200, 800, false); }
  C('ADDSTOP', `pin card "Add as extra stop": ${before.length} -> ${n2 && n2.length}, 0 AFDC, 0 sends`, !!viaPin && (await ev(`window.__sends.length`)) === 0 && (await ev(`window.__afdc.length`)) === AF, {viaPin, n2});
  console.log('ADDSTOP counts before/after:', before.length, '->', after.length, '(remove ->', back.length + ')');
}
// passed by position: car near stop 2 on a restored plan with nothing marked done -> stop 1 becomes done and is not re-verified
{
  await send('Emulation.setDeviceMetricsOverride', {width: 1200, height: 800, deviceScaleFactor: 1, mobile: false});
  await load('?car=1', 1200, 800, false);
  await ev(`(()=>{const p=JSON.parse(localStorage.plan_v1);p.done=[];localStorage.setItem('plan_v1',JSON.stringify(p))})()`);
  await send('Emulation.setGeolocationOverride', {latitude: 27.40, longitude: -80.40, accuracy: 10});
  await send('Page.navigate', {url: BASE + '/?car=1'}); await sleep(6500);
  const q = JSON.parse(await ev(`JSON.stringify({done:[...planDone],status:window.__status,prices:window.__prices,row:document.getElementById('tl_0:167164').className})`));
  C('DONE', 'car beyond stop 1 along the route (position): stop 1 marked done, its status/price never requested', q.done.includes('0:167164') && /isdone/.test(q.row) && !q.status.includes('100255') && !q.prices.includes('100255') && q.status.includes('d5096206-398a-4137-be0f-5443dc1b4316'), q);
}
console.log('SUMMARY', JSON.stringify(bits));
for (const t of ['compact', 'done', 'vic', 'addstop']) console.log(bits[t][1] === 0 && bits[t][0] ? (t === 'vic' ? 'VICINITY OK' : t.toUpperCase() + ' OK') : (t === 'vic' ? 'VICINITY FAIL' : t.toUpperCase() + ' FAIL'));
ch.kill(); process.exit(bad ? 1 : 0);
