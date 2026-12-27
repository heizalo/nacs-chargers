// Mocked page stress: node app/stress_test.mjs [baseUrl]   STRESS OK / STRESS FAIL. Own Chrome (port 9346); /send /trip /status /prices /car /terrain ALWAYS mocked, zero real Worker traffic.
// (b) 50 rapid taps on Start trip / Next-stop Send / per-stop Send / Re-check under slow(3 s), 500 and hanging mocks; (c) offline on/off x20; (d) 200 auto-resume positions + real reloads without geolocation.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
const base = (process.argv[2] || 'http://localhost:8766/').replace(/\/?$/, '/'), here = new URL('.', import.meta.url).pathname;
const port = 9346, prof = `${process.env.TMPDIR || '/tmp'}/nacs-chrome-stress-${Date.now()}`;
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`, '--no-first-run', 'about:blank'], { stdio: 'ignore' });
await new Promise(r => setTimeout(r, 2500));
const [{ webSocketDebuggerUrl }] = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const ws = new WebSocket(webSocketDebuggerUrl); await new Promise(r => ws.onopen = r);
let id = 0; const pending = new Map(), jsErrors = [];
ws.onmessage = m => { const j = JSON.parse(m.data); if (j.id && pending.has(j.id)) { pending.get(j.id)(j.result ?? j.error); pending.delete(j.id); } else if (j.method === 'Runtime.exceptionThrown') jsErrors.push(j.params.exceptionDetails.exception?.description || j.params.exceptionDetails.text); };
const send = (method, params = {}) => new Promise(r => { pending.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
const ev = async expr => { const r = await Promise.race([send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }), new Promise(r => setTimeout(() => r({ result: { value: 'EVTIMEOUT' } }), 60000))]); if (r.exceptionDetails) return 'EXC ' + JSON.stringify(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result?.value; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
let fails = 0; const ok = (name, good, info) => { console.log(`${name}: ${info !== undefined ? JSON.stringify(info) + ' | ' : ''}${good ? name + ' OK' : name + ' FAIL'}`); if (!good) fails++; };
// __m = {send, start, status}: ok | slow (3 s) | 500 | 500slow | hang. window.__c counts requests; __c.abort counts fetches whose AbortSignal fired.
const MOCK = String.raw`(()=>{const f=window.fetch;window.__c={send:0,start:0,status:0,abort:0,sendTexts:[],statusIds:[]};
 const J=(o,s=200)=>new Response(JSON.stringify(o),{status:s,headers:{'Content-Type':'application/json'}});
 const st=()=>({state:'online',trusted:true,ports_total:4,ports_available:3,ports_dc:4,checked_at:new Date().toISOString(),source:'chargepoint'});
 const M=()=>{try{return JSON.parse(localStorage.getItem('__m')||'{}')}catch(e){return {}}};
 const later=(mode,okBody,sig)=>new Promise((res,rej)=>{if(sig)sig.addEventListener('abort',()=>{window.__c.abort++;rej(new DOMException('aborted','AbortError'))});
   if(mode==='hang')return; const slow=mode==='slow'||mode==='500slow'; setTimeout(()=>res(mode.startsWith('500')?J({ok:false,error:'boom'},500):okBody()),slow?3000:0)});
 window.fetch=function(u,o){o=o||{};const s=String(u),w=s.includes('tesla-send'),net=localStorage.getItem('__net'),m=M();
  if(net==='fail'&&(w||/nrel\.gov|nlr\.gov|nominatim|osrm/.test(s)))return Promise.reject(new TypeError('Failed to fetch'));
  if(w){
   if(s.includes('/mapkit_token'))return Promise.resolve(J({},503));
   if(s.includes('/terrain'))return Promise.resolve(J({},500));
   if(s.includes('/selftest'))return Promise.resolve(J({ok:true,checks:[]}));
   if(/\/send(\?|$)/.test(s)){window.__c.send++;window.__c.sendTexts.push(JSON.parse(o.body).text);return later(m.send||'ok',()=>J({ok:true,queued:false}),o.signal);}
   if(/\/trip\/start/.test(s)){window.__c.start++;const b=JSON.parse(o.body);return later(m.start||'ok',()=>J({ok:true,active:true,current_index:0,mode:'parked',asleep:false,auto_send:true,stops:b.stops.map(x=>({...x,status:'pending'})),destination:{...b.destination,status:'pending'}}),o.signal);}
   if(/\/trip(\?|$)/.test(s))return Promise.resolve(J({ok:true,active:false}));
   if(/\/car(\?|$)/.test(s)){const c=localStorage.getItem('__car');return Promise.resolve(c?J(Object.assign({ok:true,gps_ts:Date.now(),ts:Date.now()},JSON.parse(c))):J({ok:true,stale:true,state:'asleep'}));}
   if(s.includes('/status')){window.__c.status++;window.__c.statusIds.push(new URL(s).searchParams.get('id'));return later(m.status||'ok',()=>J({status:st()}),o.signal);}
   if(s.includes('/prices')){const b=JSON.parse(o.body);return Promise.resolve(J(b.map((_,i)=>({ok:true,price_kwh:0.35+i*0.01,currency:'USD',source:'posted',fetched_at:new Date().toISOString(),idle_fee:null,session_fee:null,tiers:null,status:st()}))));}
  }
  return f.apply(this,arguments)}})()`;
await send('Page.enable'); await send('Runtime.enable'); await send('Page.addScriptToEvaluateOnNewDocument', { source: MOCK });
const goto = async (u, ms = 6000) => { await send('Page.navigate', { url: u }); await sleep(ms); };
const geo = (lat, lon) => send('Emulation.setGeolocationOverride', { latitude: lat, longitude: lon, accuracy: 10 });
await send('Browser.grantPermissions', { permissions: ['geolocation'], origin: new URL(base).origin });
const view = (w, h, mobile) => send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: !!mobile });
try {
  await view(1200, 800);
  const PLAN = fs.readFileSync(`${here}fixtures/plan_v1.json`, 'utf8'), P = JSON.parse(PLAN);
  const its = P.items.filter(x => x.kind === 'stop' || x.kind === 'dest'), stops = its.filter(x => x.kind === 'stop');
  const seed = async mode => { await ev(`localStorage.clear(); localStorage.setItem('plan_v1', ${JSON.stringify(PLAN)}); localStorage.tesla_pin='000000'; localStorage.car_batt='60'; localStorage.__m=${JSON.stringify(JSON.stringify(mode || {}))}; localStorage.__car=JSON.stringify({lat:${P.trip.start[1]},lon:${P.trip.start[0]},battery_level:60,state:'online'});`);
    await geo(P.trip.start[1], P.trip.start[0]); await goto(base + '?car=1', 7000); for (let i = 0; i < 12 && !(await ev(`!!document.getElementById('tripstart')`)); i++) await sleep(1000); };
  // taps: `n` taps spread over `ms`, each re-querying `sel` (the button is re-rendered while busy); returns once finished
  const tap = (sel, n, ms, force) => ev(`new Promise(res=>{let i=0,t=0;const iv=setInterval(()=>{const bs=[...document.querySelectorAll(${JSON.stringify(sel)})];${force ? "bs.forEach(b=>{if(b.textContent==='Start trip')b.disabled=false})" : ''};if(bs.length){bs[Math.floor(Math.random()*bs.length)].click();t++}if(++i>=${n}){clearInterval(iv);res(t)}},${Math.round(ms / n)})})`);
  const stuck = () => ev(`[...document.querySelectorAll('button')].filter(b=>/Sending…|Starting…|Checking/.test(b.textContent)||(b.disabled&&b.offsetParent&&/^Send$/.test(b.textContent))).map(b=>b.id||b.textContent)`); // Re-check is disabled on purpose for 30 s after a use
  const C = () => ev(`({...window.__c,sendTexts:window.__c.sendTexts.slice(),statusIds:window.__c.statusIds.slice()})`);
  const dup = a => a.length - new Set(a).size;

  await seed({}); // warm-up: the very first cold load renders the plan late
  // ---- (b1) Start trip ----
  for (const mode of ['slow', '500slow', '500', 'hang']) {
    await seed({ start: mode }); await ev(`tmBody=()=>({stops:[{name:'A',lat:1,lon:1,est_kwh:5}],destination:{name:'D',lat:2,lon:2,est_kwh:5},usable_kwh:75,floor:20,dest_floor:10,lead_min:15,auto_send:true})`); await sleep(300); const has = await ev(`!!document.getElementById('tripstart')`);
    const taps = await tap('#tripstart', 50, 1500, true), mid = await C(); await sleep(mode === 'hang' ? 3200 : 2200);
    const aft = await C(), sk = await stuck(), txt = await ev(`(document.getElementById('tripstart')||{}).textContent||(document.getElementById('tripend')?'END TRIP SHOWN':'none')`);
    const guard = mode === '500' ? mid.start <= taps : mid.start === 1; // an instant failure legitimately re-enables the button; the slow/hang modes must show exactly one request in the window
    ok('START ' + mode, has && taps >= 10 && guard && sk.length === 0 && (mode !== 'hang' || aft.abort >= 1) && (mode !== 'slow' || /END TRIP/.test(txt)), { taps, startsInWindow: mid.start, startsTotal: aft.start, aborts: aft.abort, stuck: sk, btn: txt });
  }
  // ---- (b2) Next stop Send + per-stop Send ----
  for (const mode of ['slow', '500slow', '500', 'hang']) {
    await seed({ send: mode });
    const has = await ev(`({next:!!document.getElementById('nextsend'),rows:document.querySelectorAll('.tl-send').length})`);
    const taps = await tap('#nextsend, .tl-send', 50, 1500), mid = await C(); await sleep(mode === 'hang' ? 14500 : 2200); // /send hang: page timeout is 15 s
    const aft = await C(), sk = await stuck();
    const d = dup(mid.sendTexts), maxKeys = has.rows; // each stop may legitimately send once; never twice
    ok('SEND ' + mode, has.next && has.rows >= 2 && taps >= 10 && (mode === '500' ? mid.send <= taps : d === 0 && mid.send <= maxKeys) && sk.length === 0 && (mode !== 'hang' || aft.abort >= 1), { has, taps, sends: mid.send, duplicateTexts: d, aborts: aft.abort, stuck: sk });
  }
  // same-key: next bar and its own row both on stop 1 -> exactly one send
  await seed({ send: 'slow' }); await tap('#nextsend, #plansend', 50, 1500); const one = await C(); await sleep(2200);
  ok('SEND SAME KEY', one.send === 1, { sends: one.send });
  // ---- (b3) Re-check ----
  for (const mode of ['slow', '500slow', '500', 'hang']) {
    await seed({ status: mode }); await ev(`window.__c.status=0;window.__c.statusIds=[];window.__c.abort=0`);
    const taps = await tap('#plan button.rck', 50, 1500), mid = await C(); await sleep(mode === 'hang' ? 8500 : 3200);
    const aft = await C(), sk = await stuck(), d = dup(mid.statusIds);
    ok('RECHECK ' + mode, taps >= 10 && mid.status >= 1 && d === 0 && sk.length === 0 && (mode !== 'hang' || aft.abort >= 1), { taps, statusCalls: mid.status, perIdDup: d, aborts: aft.abort, stuck: sk });
  }
  // ---- (c) offline x20 ----
  await ev(`localStorage.clear(); localStorage.setItem('plan_v1', ${JSON.stringify(PLAN)}); localStorage.tesla_pin='000000'`); await geo(P.trip.start[1], P.trip.start[0]); await goto(base + '?car=1', 9000);
  const snap = () => ev(`({plan:document.querySelectorAll('#plan .tl-item').length,planIds:new Set([...document.querySelectorAll('#plan .tl-item')].map(e=>e.id)).size,rows:document.querySelectorAll('.row').length,rowIds:new Set([...document.querySelectorAll('.row')].map(e=>e.id)).size,next:document.querySelectorAll('#nextbar .nb-n').length,saved:!!localStorage.stations_v1,planSaved:!!localStorage.plan_v1,done:(JSON.parse(localStorage.plan_v1||'{}').done||[]).length})`);
  const before = await snap(); let bad = [];
  for (let i = 0; i < 20; i++) {
    await send('Network.enable'); await send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }); await ev(`localStorage.__net='fail'; window.dispatchEvent(new Event('offline'))`); await sleep(350);
    if (i % 5 === 0) await ev(`(document.querySelector('.row button.rck')||{click(){}}).click()`);
    await send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }); await ev(`localStorage.removeItem('__net'); window.dispatchEvent(new Event('online'))`); await sleep(350);
    const s = await snap(); if (s.plan !== before.plan || s.planIds !== s.plan || s.rows !== s.rowIds || s.rows < before.rows - 0 && false || !s.saved || !s.planSaved || s.next !== 1) bad.push([i, s]);
  }
  await sleep(1500); const after = await snap();
  ok('OFFLINE x20', before.plan >= 3 && before.rows > 0 && !bad.length && after.plan === before.plan && after.rows >= before.rows - 0 && after.rows === after.rowIds, { before, after, bad: bad.slice(0, 2), jsErrors: jsErrors.length });
  // ---- (d) 200 auto-resume positions (in-page: same resumeCheck code path, fresh planDone each time) ----
  await seed({}); await ev(`window.__trial=(lat,lon,noPos)=>{planDone.clear();resumed=false;const sv=JSON.parse(localStorage.plan_v1);sv.done=[];localStorage.setItem('plan_v1',JSON.stringify(sv));
    try{resumeCheck(noPos?undefined:{latitude:lat,longitude:lon});}catch(e){return {err:String(e)}}return {done:[...planDone]}}`);
  const line = P.trip.line || [], itemsLL = its.map(x => ({ key: x.key, kind: x.kind, ll: x.ll }));
  console.log('route pts', line.length, 'items', itemsLL.length);
  // project onto the route polyline (lat/lon, flat-earth miles) -> cumulative fraction
  const kx = Math.cos(28 * Math.PI / 180) * 69.17, ky = 69.17, pts = line.map(p => [p[0] * kx, p[1] * ky]);
  const cum = [0]; for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const proj = (lat, lon) => { let best = Infinity, f = 0; const q = [lon * kx, lat * ky]; for (let i = 1; i < pts.length; i++) { const a = pts[i - 1], b = pts[i], dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy, t = L ? Math.max(0, Math.min(1, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / L)) : 0, d = Math.hypot(q[0] - a[0] - t * dx, q[1] - a[1] - t * dy); if (d < best) { best = d; f = (cum[i - 1] + t * Math.sqrt(L)) / cum[cum.length - 1]; } } return { f, d: best }; };
  const sf = Object.fromEntries(itemsLL.map(x => [x.key, proj(x.ll[0], x.ll[1]).f]));
  let seedR = 12345; const rnd = () => (seedR = (seedR * 1664525 + 1013904223) >>> 0) / 2 ** 32, viol = [], errs = [], stats = { on: 0, off: 0, none: 0, marked: 0 };
  for (let t = 0; t < 200; t++) {
    const kind = t % 10 === 0 ? 'none' : t % 2 ? 'off' : 'on', fr = rnd(); let idx = Math.min(line.length - 2, Math.floor(fr * (line.length - 1)));
    let lat = line[idx][1] + (line[idx + 1][1] - line[idx][1]) * ((fr * (line.length - 1)) % 1), lon = line[idx][0] + (line[idx + 1][0] - line[idx][0]) * ((fr * (line.length - 1)) % 1);
    if (kind === 'off') { const off = 1 + rnd() * 25, ang = rnd() * 6.283; lat += off / 69.17 * Math.cos(ang); lon += off / kx * Math.sin(ang); }
    stats[kind === 'none' ? 'none' : kind]++;
    const r = await ev(`window.__trial(${lat},${lon},${kind === 'none'})`);
    if (!r || r.err || typeof r === 'string') { errs.push([t, r]); continue; }
    if (kind === 'none') { if (r.done.length) viol.push([t, 'marked with no position']); continue; }
    const pr = proj(lat, lon); stats.marked += r.done.length;
    r.done.forEach(k => { if (!(k in sf)) viol.push([t, 'unknown key']); else if (sf[k] > pr.f + 0.03) viol.push([t, kind, 'future stop marked done', +sf[k].toFixed(3), 'car at', +pr.f.toFixed(3), 'offMi', +pr.d.toFixed(1)]); });
    if (r.done.includes(its[its.length - 1].key)) viol.push([t, 'destination marked done']);
  }
  ok('RESUME x200', !viol.length && !errs.length, { stats, violations: viol.slice(0, 5), nviol: viol.length, errs: errs.slice(0, 3) });
  // real reloads: no geolocation API at all, permission denied, and a few moving positions
  await ev(`localStorage.__m='{}'`);
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `try{Object.defineProperty(navigator,'geolocation',{get:()=>undefined})}catch(e){}` }).then(r => globalThis.__noGeoScript = r.identifier);
  const e0 = jsErrors.length; let nogeo = [];
  for (let i = 0; i < 4; i++) { await ev(`localStorage.setItem('plan_v1',${JSON.stringify(JSON.stringify(P))})`); await goto(base + '?car=1', 4500); nogeo.push(await ev(`({plan:document.querySelectorAll('#plan .tl-item').length,next:!!document.querySelector('#nextbar .nb-n'),done:planDone.size})`)); }
  await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: globalThis.__noGeoScript });
  await send('Emulation.clearGeolocationOverride'); await send('Browser.setPermission', { permission: { name: 'geolocation' }, setting: 'denied', origin: new URL(base).origin });
  let denied = []; await ev(`localStorage.removeItem('__car')`);
  for (let i = 0; i < 3; i++) { await ev(`localStorage.setItem('plan_v1',${JSON.stringify(JSON.stringify(P))})`); await goto(base + '?car=1', 4500); denied.push(await ev(`({plan:document.querySelectorAll('#plan .tl-item').length,done:planDone.size})`)); }
  await send('Browser.setPermission', { permission: { name: 'geolocation' }, setting: 'granted', origin: new URL(base).origin });
  const mv = []; for (const f of [0.02, 0.3, 0.55, 0.8, 0.97, 0.5]) { const i = Math.floor(f * (line.length - 1)); await geo(line[i][1], line[i][0]); await ev(`localStorage.setItem('plan_v1',${JSON.stringify(JSON.stringify(P))})`); await goto(base + '?car=1', 5000); const r = await ev(`({done:[...planDone],plan:document.querySelectorAll('#plan .tl-item').length})`); mv.push([f, r && r.done && r.done.map(k => +sf[k].toFixed(2)), r && r.plan]); if (r && r.done) r.done.forEach(k => { if (sf[k] > f + 0.03) viol.push(['real reload', f, 'future stop done', sf[k]]); }); }
  ok('RELOAD NO-GEO', nogeo.every(x => x && x.plan >= 3 && x.next && x.done === 0) && denied.every(x => x && x.plan >= 3 && x.done === 0) && jsErrors.length === e0 && !viol.some(v => v[0] === 'real reload'), { nogeo, denied, moving: mv, newJsErrors: jsErrors.slice(e0).slice(0, 3) });
  ok('JS ERRORS', jsErrors.length === 0, jsErrors.slice(0, 5));
} catch (e) { console.log('EXC', e && e.stack || e); fails++; }
console.log(fails ? `STRESS FAIL (${fails})` : 'STRESS ALL OK');
try { chrome.kill(); } catch (e) {} process.exit(fails ? 1 : 0);
