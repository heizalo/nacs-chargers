// SENDTRIP / JUMP / PRICEFAIL e2e on a restored plan (plan_v1 fixture + a third stop). Every tesla-send request is mocked and recorded; CDP Network must see 0 requests to workers.dev.
// Usage: serve app/ then  node app/sendtrip_test.mjs http://localhost:8773   (env NACS_CDP, NACS_PROFILE). Screenshots -> evidence/.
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
const MOCK = String.raw`(()=>{const f=window.fetch;window.__afdc=[];window.__sends=[];window.__prices=[];window.__reqs=[];window.__preq=0;window.__status=[];window.__sess=0;
 const J=(o,s=200)=>Promise.resolve(new Response(JSON.stringify(o),{status:s,headers:{'Content-Type':'application/json'}}));
 const st=()=>({state:'online',trusted:true,ports_total:4,ports_available:2,ports_dc:4,checked_at:new Date().toISOString(),source:'mock'});
 window.fetch=function(u,o){const s=String(u);
  if(/nrel\.gov|nlr\.gov/.test(s)){window.__afdc.push(s);return J({},500);}
  if(s.includes('tesla-send')){
   if(/\/prices/.test(s)){const b=JSON.parse(o.body);window.__prices.push(...b.map(x=>String(x.id)));window.__preq++;window.__reqs.push({p:'prices',n:b.length});if(localStorage.getItem('__pm')==='fail')return J({ok:false},500);return J(b.map((_,i)=>({ok:true,price_kwh:0.35+i*0.001,currency:'USD',source:'posted',fetched_at:new Date().toISOString(),idle_fee:null,session_fee:null,tiers:null,status:st()})));}
   if(/\/status/.test(s)&&!/vcp/.test(s)){const q=new URL(s).searchParams;window.__status.push(q.get('id')||s.slice(-160));const u=localStorage.getItem('__unv');if(u&&Math.abs(+q.get('lat')-+u)<1e-5)return J({status:{state:'unknown',trusted:false,ports_total:null,ports_available:null,ports_dc:null,checked_at:new Date().toISOString(),source:'afdc',reason:'mock'}});return J({status:st()});}
   if(/\/sessions/.test(s)){window.__sess++;return J({ok:true,sessions:JSON.parse(localStorage.getItem('__sessions')||'[]')});}
   if(/\/send(\?|$)/.test(s)){const t=JSON.parse(o.body).text;window.__sends.push(t);window.__reqs.push({p:'send',t});return new Promise(r=>setTimeout(()=>r(J({ok:true,queued:false})),300));}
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
  await send('Page.navigate', {url: BASE + '/' + q}); await sleep(6000); if (process.env.DBG) console.log('DBG', await ev('[typeof planItems,typeof rowOpen,typeof slimCorr,typeof SLIM_C,typeof restorePlan,typeof tripSnd].join()'));
  await ev(`localStorage.clear(); localStorage.setItem('use_mapkit','0'); localStorage.setItem('auto_dest','0'); localStorage.setItem('car_batt','60'); localStorage.setItem('tesla_pin','000000'); ${extra}; 0`);
  const info = JSON.parse(await ev(SEED));
  await ev(`localStorage.setItem('__sessions', JSON.stringify([{start_ts:${info.a}+600000,end_ts:${info.a}+2400000,start_soc:21,end_soc:62,kwh_added:21.4,minutes:30,lat:${info.ll[0]}+0.0008,lon:${info.ll[1]},network:'Electrify America'},{start_ts:${info.a},start_soc:9,end_soc:99,kwh_added:50,lat:10,lon:10}]))`);
  await send('Page.navigate', {url: BASE + '/' + q}); await sleep(6500);
  return info;
};
const shot = async f => { await ev(`(()=>{const p=document.getElementById('plan');let e=p.parentElement;while(e&&e.scrollHeight<=e.clientHeight+2)e=e.parentElement;if(e)e.scrollTop=e.scrollTop+p.getBoundingClientRect().top-e.getBoundingClientRect().top-70;return 0})()`); await sleep(400); fs.writeFileSync(here + '../evidence/' + f, Buffer.from((await send('Page.captureScreenshot', {format: 'png'})).data, 'base64')); console.log('shot evidence/' + f); };

let net = 0; ws.addEventListener('message', m => { const j = JSON.parse(m.data); if (j.method === 'Network.requestWillBeSent' && /workers\.dev/.test(j.params.request.url)) net++; }); await send('Network.enable');
const N = (ok, tag, n, info) => chk(tag, n, ok, info);
const inView = id => ev(`(()=>{const e=document.getElementById('${id}');if(!e)return false;const r=e.getBoundingClientRect(),h=innerHeight;return r.height>0&&r.bottom>0&&r.top<h&&r.top>=-1})()`);
const view = async (q, W, H, mobile, extra = '') => { const info = await load(q, W, H, mobile, extra); return info; };
const planShot = async f => { await ev(`(()=>{const p=document.getElementById('plan');let e=p.parentElement;while(e&&e.scrollHeight<=e.clientHeight+2)e=e.parentElement;if(e)e.scrollTop=e.scrollTop+p.getBoundingClientRect().top-e.getBoundingClientRect().top-70;return 0})()`); await sleep(500); fs.writeFileSync(here + '../evidence/' + f, Buffer.from((await send('Page.captureScreenshot', {format: 'png'})).data, 'base64')); };
const sendsOK = async (name, shotName) => {
  const exp = JSON.parse(await ev(`JSON.stringify(planItems.filter(x=>!x.done&&(x.kind==='stop'||x.kind==='dest')).map(x=>({k:x.key,t:x.text})).reverse())`));
  await ev(`window.__sends=[];window.__reqs.length=0;0`); const n0 = net;
  const b = await ev(`(()=>{const b=document.getElementById('sendtrip');return b?{t:b.textContent,h:Math.round(b.getBoundingClientRect().height),w:Math.round(b.getBoundingClientRect().width),tri:document.querySelectorAll('#plan .tl-send,#plan .tl-sent').length}:null})()`);
  if (shotName) await planShot(shotName);
  await ev(`document.getElementById('sendtrip').click()`); await sleep(150); await ev(`document.getElementById('sendtrip')&&document.getElementById('sendtrip').click()`); // 2nd tap while in flight
  await sleep(100); const mid = await ev(`document.getElementById('sendtripst').textContent`);
  await sleep(2500); await ev(`document.getElementById('sendtrip').click()`); await sleep(1200); // 3rd tap after done, still < 10 s
  const r = JSON.parse(await ev(`JSON.stringify({sends:window.__sends,reqs:window.__reqs.filter(x=>x.p==='send').length,st:document.getElementById('sendtripst').textContent,sent:[...document.querySelectorAll('#plan .tl-sent')].length,marked:[...sentAt.keys()],first:window.__reqs[0]&&window.__reqs[0].p,txt:document.getElementById('sendtrip').textContent})`));
  const dest = exp[0];
  N(b && b.h >= (name.startsWith('car') ? 56 : 44) && /Send trip/.test(b.t) && b.tri >= 0, 'SENDTRIP', name + ' button on plan header', b);
  N(r.sends.length === exp.length && r.sends[0] === dest.t && JSON.stringify(r.sends) === JSON.stringify(exp.map(x => x.t)) && r.sends.length >= 3 && r.reqs === exp.length, 'SENDTRIP', name + ` destination request first, then ${exp.length - 1} stops; the in-flight and post-done taps sent nothing`, {sends: r.sends.map(s => s.slice(0, 30)), dest: dest.t.slice(0, 30)});
  N(exp.every(x => r.marked.includes(x.k)) && r.sent >= exp.length && /^Trip sent · 3 of 3/.test(r.st) && /Sending 1 of 3 · destination/.test(mid), 'SENDTRIP', name + ' every item marked sent, per-item progress on .sendst', {marked: r.marked, sent: r.sent, mid, st: r.st});
  N(net === n0, 'SENDTRIP', name + ' 0 live calls to workers.dev (CDP Network)', {net: net - n0});
};

// ---- SENDTRIP (car 1200x800 + phone) ----
for (const [W, H, q, name, mobile, shotName] of [[1200, 800, '?car=1', 'car', false, 'sendtrip_car_1200x800.png'], [390, 844, '', 'phone', true, 'sendtrip_phone_390x844.png']]) {
  await view(q, W, H, mobile); await sendsOK(name, shotName);
}

// ---- JUMP: the tripstatus "Check: Stop 2 ... not reachable" line names the stop; a tap expands its compact row and scrolls it into view ----
for (const [W, H, q, name, mobile] of [[1200, 800, '?car=1', 'car', false], [390, 844, '', 'phone', true]]) {
  await view(q, W, H, mobile);
  const nm = await ev(`(()=>{const it=planItems.find(x=>x.key==='0:440810');rowOpen.set('0:440810',false);tm.data={ok:true,active:true,current_index:1,mode:'driving',asleep:false,car:{soc:50},stops:[{key:'0:167164',name:'First',network:'X',status:'sent'},{key:'0:440810',name:it.c.name,network:String(it.c.s.ev_network||''),status:'replan_needed'},{key:'0:900001',name:'Third',network:'X',status:'pending'}],destination:{key:'0:dest',name:'Dest',status:'pending'}};tm.sig='';renderPlan();return it.c.name})()`); await sleep(600);
  const pre = await ev(`(()=>{const e=document.getElementById('tl_0:440810');return {cx:e.classList.contains('cx'),ln:!!e.querySelector('.tl-line')}})()`);
  const msg = await ev(`(()=>{const b=document.querySelector('#tripstatus .rdl:not(.tripend)');return b?b.textContent:null})()`);
  await ev(`(()=>{const m=document.getElementById('plan').closest('main')||document.scrollingElement;document.querySelectorAll('*').forEach(e=>{if(e.scrollTop>0)e.scrollTop=0});window.scrollTo(0,0);return 0})()`); await sleep(300);
  await ev(`document.querySelector('#tripstatus .rdl:not(.tripend)').click()`); await sleep(1400);
  const post = await ev(`(()=>{const e=document.getElementById('tl_0:440810');return {ox:e.classList.contains('ox'),det:!!e.querySelector('.tl-chip,.tl-chg'),sel:e.classList.contains('sel')}})()`);
  N(/^Check: Stop 2 · .+ not reachable — replan$/.test(msg || '') && pre.cx && pre.ln && post.ox && post.det && await inView('tl_0:440810'), 'JUMP', name + ' tap the named Check message -> Stop 2 row expanded and in view', {msg, pre, post});
  if (name === 'car') { // x of y verified: names the unverified stop and jumps to it too
    const lat = await ev(`planItems.find(x=>x.key==='0:900001').c.s.latitude`);
    await ev(`localStorage.setItem('__unv','${lat}'); tm.data=null; tm.sig=''; preSig=''; preTrip(); 0`); await sleep(2500);
    const ready = await ev(`document.getElementById('ready').innerText.replace(/\\s+/g,' ')`), pre3 = await ev(`document.getElementById('tl_0:900001').classList.contains('cx')`);
    await ev(`[...document.querySelectorAll('#ready button.rdl')].find(b=>/stops verified/.test(b.textContent)).click()`); await sleep(1400);
    const p3 = await ev(`document.getElementById('tl_0:900001').classList.contains('ox')`);
    N(/Stop 3 · .+ not verified/.test(ready) && /1 of 2 stops verified/.test(ready) && pre3 && p3 && await inView('tl_0:900001'), 'JUMP', 'car "x of y verified" names Stop 3 and jumps to its expanded row', {ready, pre3, p3});
  }
}

// ---- PRICEFAIL: /prices 500 -> quiet retry target on the collapsed line + open row; tap -> ONE request; 2nd tap < 5 min -> none ----
for (const [W, H, q, name, mobile] of [[1200, 800, '?car=1', 'car', false], [390, 844, '', 'phone', true]]) {
  await view(q, W, H, mobile, `localStorage.setItem('__pm','fail')`); await sleep(1500);
  if (process.env.DBG) console.log('DBG2', await ev(`JSON.stringify([[...priceStatus],restPriced,planFrozen&&1,planItems.map(x=>[x.key,x.done,x.c&&x.c.pending])])`));
  const a = JSON.parse(await ev(`JSON.stringify({req:window.__preq,first:(window.__reqs.find(x=>x.p==='prices')||{}).n,ids:[...new Set(window.__prices)],line3:(document.querySelector('[id="tl_0:900001"] .tl-line .tl-pretry')||{}).textContent||null,open2:(document.querySelector('[id="tl_0:440810"] .tl-price .tl-pretry')||{}).textContent||null,unk:/Price unknown/.test(document.getElementById('plan').innerText),h:Math.round((document.querySelector('[id="tl_0:900001"] .tl-line .tl-pretry')||{getBoundingClientRect:()=>({height:0})}).getBoundingClientRect().height),cx3:document.getElementById('tl_0:900001').classList.contains('cx')})`));
  N(a.req >= 1 && a.first >= 2 && a.cx3 && a.line3 === 'Price unavailable · retry' && a.open2 === 'Price unavailable · retry' && a.h >= (mobile ? 40 : 50), 'PRICEFAIL', name + ' restored plan requests prices for collapsed stops; 500 -> retry target on collapsed line and open row', a);
  const n0 = a.req;
  await ev(`document.querySelector('[id="tl_0:900001"] .tl-line .tl-pretry').click()`); await sleep(1500);
  const b1 = JSON.parse(await ev(`JSON.stringify({req:window.__preq,last:window.__reqs[window.__reqs.length-1],cx:document.getElementById('tl_0:900001').classList.contains('cx'),still:!!document.querySelector('[id="tl_0:900001"] .tl-line .tl-pretry')})`));
  await ev(`document.querySelector('[id="tl_0:900001"] .tl-line .tl-pretry').click()`); await sleep(1200); await ev(`loadPrices(planNow.map(c=>c.s))`); await sleep(800);
  const b2 = await ev(`window.__preq`);
  N(b1.req === n0 + 1 && b1.last.n === 1 && b1.cx && b1.still && b2 === n0 + 1, 'PRICEFAIL', name + ' tap -> exactly one retry (1 station); 2nd tap and auto-reload within 5 min -> no request', {n0, b1, b2});
  N(net === 0, 'PRICEFAIL', name + ' 0 live workers.dev calls', {net});
}
console.log('SUMMARY bad=' + bad);
for (const t of ['SENDTRIP', 'JUMP', 'PRICEFAIL']) console.log(t + (bad === 0 ? ' OK' : ' (see FAIL lines above)'));
ws.close(); ch.kill();
