// Corridor chargers on a restored plan. Seeds plan_v1 (+ corr built by spreading AFDC sample rows along the route), reloads (= restore) and checks:
// pins along the route, swap mode on the restored plan with ZERO AFDC calls, the /trip/start body (ceiling 70 + candidates), the 70 % default.
// Screenshots car 1200x800 + phone 390x844 into evidence/. Every tesla-send + AFDC fetch is mocked and counted, nothing goes live.
// Usage: serve app/ then  node app/corridor_test.mjs [http://localhost:PORT]   (env NACS_URL, NACS_CDP, NACS_PROFILE; default :8766)
import {spawn, execSync} from 'node:child_process'; import fs from 'node:fs';
const BASE = (process.argv[2] || process.env.NACS_URL || 'http://localhost:8766').replace(/\/(index\.html)?$/, ''), port = +process.env.NACS_CDP || 9342, prof = process.env.NACS_PROFILE || '/tmp/nacs-chrome-corridor';
const here = new URL('.', import.meta.url).pathname;
try { execSync('rm -rf ' + prof); } catch (e) {}
const ch = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`, '--no-first-run', 'about:blank'], {stdio: 'ignore'});
await new Promise(r => setTimeout(r, 2500));
const [{webSocketDebuggerUrl}] = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const ws = new WebSocket(webSocketDebuggerUrl); await new Promise(r => ws.onopen = r);
let id = 0; const pend = new Map(); ws.onmessage = m => { const j = JSON.parse(m.data); pend.get(j.id)?.(j.result ?? j.error); pend.delete(j.id); };
const send = (method, params = {}) => new Promise(r => { pend.set(++id, r); ws.send(JSON.stringify({id, method, params})); });
const ev = async e => { const r = await send('Runtime.evaluate', {expression: e, awaitPromise: true, returnByValue: true}); if (r.exceptionDetails) console.log('EXC', (r.exceptionDetails.exception?.description || '').slice(0, 300)); return r.result?.value; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const P = fs.readFileSync(here + 'fixtures/plan_v1.json', 'utf8'), SAMPLE = fs.readFileSync(here + 'fixtures/afdc_route_sample.json', 'utf8');
fs.mkdirSync('evidence', {recursive: true});
await send('Page.enable');
await send('Page.addScriptToEvaluateOnNewDocument', {source: `(()=>{const f=fetch;window.__afdc=[];window.fetch=function(u,o){const s=String(u);if(/nrel\\.gov|nlr\\.gov/.test(s))window.__afdc.push(s);if(/tesla-send.*\\/prices/.test(s)){const b=JSON.parse(o.body);return Promise.resolve(new Response(JSON.stringify(b.map(()=>({ok:true,price_kwh:0.35,currency:'USD',source:'posted',fetched_at:new Date().toISOString(),idle_fee:null,session_fee:null,tiers:null,status:{state:'online',trusted:true,ports_total:4,ports_available:2,ports_dc:4,checked_at:new Date().toISOString(),source:'mock'}}))),{status:200,headers:{'Content-Type':'application/json'}}))}if(/tesla-send|nrel\\.gov|nlr\\.gov/.test(s))return Promise.resolve(new Response('{}',{status:500}));return f.apply(this,arguments)}})()`});
let bad = 0; const chk = (n, ok, info) => { console.log((ok ? 'CORRIDOR OK ' : 'CORRIDOR FAIL ') + n, info === undefined ? '' : JSON.stringify(info)); if (!ok) bad++; };
for (const [W, H, q, name, mobile] of [[1200, 800, '?car=1', 'car_1200x800', false], [390, 844, '', 'phone_390x844', true]]) {
  await send('Emulation.setDeviceMetricsOverride', {width: W, height: H, deviceScaleFactor: 1, mobile});
  await send('Page.navigate', {url: BASE + '/' + q}); await sleep(2500);
  await ev(`localStorage.clear(); localStorage.setItem('use_mapkit','0'); localStorage.setItem('auto_dest','0'); localStorage.setItem('car_batt','60'); localStorage.setItem('plan_v1', ${JSON.stringify(P)}); 0`);
  await send('Page.navigate', {url: BASE + '/' + q}); await sleep(4000);
  const pins0 = await ev(`document.querySelectorAll('.leaflet-marker-icon').length`);   // plan without corridor: only the saved nearby list
  await ev(`(()=>{const p=JSON.parse(localStorage.plan_v1); const t=filterStations(${SAMPLE}.fuel_stations,false),syn=p.trip.line.filter((_,i)=>i%9===4).map((pt,k)=>({...t[k%t.length],id:900000+k,longitude:pt[0],latitude:pt[1],station_name:'Corridor '+k,street_address:k+' Route Rd',distance:k})); p.corr=slimCorr(orderAlong(syn,p.trip.line,5)); localStorage.setItem('plan_v1',JSON.stringify(p)); return p.corr.length})()`);
  await send('Page.navigate', {url: BASE + '/' + q}); await sleep(5000);
  const r = JSON.parse(await ev(`JSON.stringify({restored:/restored/i.test(document.body.innerText), corr:(JSON.parse(localStorage.plan_v1).corr||[]).length, fz:!!planFrozen, set:corrSet?corrSet.length:0, pins:document.querySelectorAll('.leaflet-marker-icon').length, afdc:window.__afdc.length, def:setting('car_ceil'), rp:(()=>{const e=document.getElementById('replanfrozen'),s=getComputedStyle(e);return [Math.round(e.getBoundingClientRect().height),s.fontSize,s.borderRadius]})()})`));
  console.log(name, JSON.stringify({pins0, ...r}));
  chk(name + ' restored with corridor', r.restored && r.fz && r.corr >= 5 && r.set === r.corr);
  chk(name + ' more pins than nearby-only', r.pins > pins0, {pins0, pins: r.pins});
  chk(name + ' no AFDC call', r.afdc === 0);
  chk(name + ' default ceiling 70', r.def === 70);
  fs.writeFileSync(`evidence/restored_${name}.png`, Buffer.from((await send('Page.captureScreenshot', {format: 'png'})).data, 'base64'));
  if (name.startsWith('car')) {   // swap on the restored plan: candidates from the saved corridor, no AFDC, then the live plan (POST body)
    const S = JSON.parse(await ev(`(()=>{const it=planFrozen.items.find(x=>x.kind==='stop'),pool=swapPool();enterSwap(it);const n=swapMode?swapCandidates(pool,it.ll,new Set([it.c.id]),swapMode.scope).length:-1;const pick=swapCandidates(pool,it.ll,new Set(planFrozen.items.filter(x=>x.kind==='stop').map(x=>x.c.id)),'all')[0];return JSON.stringify({n,pool:pool.length,mode:!!swapMode,pick:pick&&pick.s.id,old:it.c.id})})()`));
    chk('swap mode on restored plan', S.mode && S.n > 0 && S.pool === r.corr, S);
    await ev(`doSwap(planFrozen.items.find(x=>x.kind==="stop"), ${S.pick}, true)`); await sleep(2000);
    const B = JSON.parse(await ev(`JSON.stringify({dbg:[planItems.map(x=>x.kind).join(),!!planStart(),mode,cur.length],thawed:!planFrozen,afdc:window.__afdc.length,body:(()=>{try{const b=tmBody();return b&&{ceiling:b.ceiling,nc:b.candidates.length,c0:b.candidates[0]&&Object.keys(b.candidates[0]).sort().join(),stops:b.stops.map(s=>s.id)}}catch(e){return String(e)}})()})`));
    chk('doSwap thaws the restored plan, no AFDC', B.thawed && B.afdc === 0, B);
    chk('POST body has ceiling + candidates', B.body && B.body.ceiling === 70 && B.body.nc > 0 && /address,id,lat,lon,mile,name,net,network/.test(B.body.c0 || ''), B.body);
  }
}
ch.kill(); console.log(bad ? 'CORRIDOR FAIL' : 'CORRIDOR E2E OK'); process.exit(bad ? 1 : 0);
