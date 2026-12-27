// PWA / NEXTSTOP / RESUME / OFFLINE2 e2e. node app/next_test.mjs [baseUrl] ; GEN=1 regenerates app/fixtures/plan_v1.json (one live AFDC/Nominatim/OSRM route).
// Own Chrome (port 9345, profile nacs-chrome-next-*); kills only its own process. /car /send /trip /prices /status /terrain /selftest are ALWAYS mocked.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
const base = (process.argv[2] || 'http://localhost:8766/').replace(/\/?$/, '/'), here = new URL('.', import.meta.url).pathname;
const outDir = process.env.OUT || `${here}../evidence/nextstop/`; fs.mkdirSync(outDir, { recursive: true });
const port = 9345, prof = `${process.env.TMPDIR || '/tmp'}/nacs-chrome-next-${Date.now()}`;
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`, '--no-first-run', 'about:blank'], { stdio: 'ignore' });
await new Promise(r => setTimeout(r, 2500));
const [{ webSocketDebuggerUrl }] = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const ws = new WebSocket(webSocketDebuggerUrl); await new Promise(r => ws.onopen = r);
let id = 0; const pending = new Map();
ws.onmessage = m => { const j = JSON.parse(m.data); if (pending.has(j.id)) { pending.get(j.id)(j.result ?? j.error); pending.delete(j.id); } };
const send = (method, params = {}) => new Promise(r => { pending.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
const ev = async expr => { const r = await Promise.race([send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }), new Promise(r => setTimeout(() => r({ result: { value: 'EVTIMEOUT' } }), 40000))]); if (r.exceptionDetails) return 'EXC ' + JSON.stringify(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result?.value; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
let fails = 0; const ok = (name, good, info) => { console.log(`${name}: ${info !== undefined ? JSON.stringify(info) + ' | ' : ''}${good ? name + ' OK' : name + ' FAIL'}`); if (!good) fails++; };
const MOCK = String.raw`(()=>{const f=window.fetch;window.__sends=[];window.__reqs=[];
 const J=(o,s=200)=>Promise.resolve(new Response(JSON.stringify(o),{status:s,headers:{'Content-Type':'application/json'}}));
 const st=()=>({state:'online',trusted:true,ports_total:4,ports_available:3,ports_dc:4,checked_at:new Date().toISOString(),source:'chargepoint'});
 window.fetch=function(u,o){const s=String(u),w=s.includes('tesla-send'),net=localStorage.getItem('__net');
  if(net==='fail'&&(w||/nrel\.gov|nlr\.gov|nominatim|osrm/.test(s)))return Promise.reject(new TypeError('Failed to fetch'));
  if(w){window.__reqs.push(s);
   if(s.includes('/mapkit_token'))return J({},503);
   if(s.includes('/terrain'))return J({},500);
   if(s.includes('/selftest'))return J({ok:true,checks:[]});
   if(/\/send(\?|$)/.test(s)){window.__sends.push(JSON.parse(o.body).text);return new Promise(r=>setTimeout(()=>r(J({ok:true,queued:false})),400));}
   if(/\/trip(\?|$)/.test(s))return J(JSON.parse(localStorage.getItem('__trip')||'{"ok":true,"active":false}'));
   if(/\/car(\?|$)/.test(s)){const c=localStorage.getItem('__car');return c?J(Object.assign({ok:true,gps_ts:Date.now(),ts:Date.now()},JSON.parse(c))):J({ok:true,stale:true,state:'asleep'});}
   if(s.includes('/status'))return J({status:st()});
   if(s.includes('/prices')){const b=JSON.parse(o.body);return J(b.map((_,i)=>({ok:true,price_kwh:0.35+i*0.01,currency:'USD',source:'posted',fetched_at:new Date().toISOString(),idle_fee:null,session_fee:null,tiers:null,status:st()})));}
  }
  return f.apply(this,arguments)}})()`;
await send('Page.enable'); await send('Page.addScriptToEvaluateOnNewDocument', { source: MOCK });
const goto = async (u, ms = 6000) => { await send('Page.navigate', { url: u }); await sleep(ms); };
const geo = (lat, lon) => send('Emulation.setGeolocationOverride', { latitude: lat, longitude: lon, accuracy: 10 });
await send('Browser.grantPermissions', { permissions: ['geolocation'], origin: new URL(base).origin });
const view = (w, h, mobile) => send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: mobile ? 2 : 1, mobile: !!mobile });
const shot = async f => { await ev('document.querySelector("main").scrollTop=0'); await sleep(300); fs.writeFileSync(outDir + f, Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64')); };
try {
  await view(1200, 800); await geo(28.54, -81.38);
  if (process.env.GEN) { // one live route -> plan_v1 fixture (no /car, /send)
    await goto(base); await ev("localStorage.car_batt='25'"); await goto(base);
    await ev("document.getElementById('segr').click(); document.getElementById('from').value='Orlando, FL'; document.getElementById('dest').value='Miami, FL'; document.getElementById('rf').requestSubmit(); document.activeElement.blur()"); await sleep(25000);
    const pv = await ev("localStorage.getItem('plan_v1')"); console.log('plan_v1 bytes', pv && pv.length);
    if (pv) fs.writeFileSync(`${here}fixtures/plan_v1.json`, pv); try { chrome.kill(); } catch (e) {} process.exit(pv ? 0 : 1);
  }
  const PLAN = fs.readFileSync(`${here}fixtures/plan_v1.json`, 'utf8'), P = JSON.parse(PLAN);
  const its = P.items.filter(x => x.kind === 'stop' || x.kind === 'dest'), stops = its.filter(x => x.kind === 'stop');
  console.log('fixture:', its.length, 'items,', stops.length, 'stops;', stops.map(x => x.c.name).join(' | '));
  const seed = async (extra = '') => { await ev(`localStorage.clear(); localStorage.setItem('plan_v1', ${JSON.stringify(PLAN)}); ${extra}`); };
  const nm = x => x.kind === 'stop' ? x.c.name : x.name;

  { // ---- PWA ----
    await goto(base, 2500);
    const pwaEv = async () => ev(`(async()=>{const o={};const L=s=>document.querySelector(s);
      o.link=!!L('link[rel=manifest]');o.apple=!!L('link[rel=apple-touch-icon]');o.cap=(L('meta[name=apple-mobile-web-app-capable]')||{}).content;o.bar=(L('meta[name=apple-mobile-web-app-status-bar-style]')||{}).content;o.theme=(L('meta[name=theme-color]')||{}).content;
      const mr=await fetch(L('link[rel=manifest]').href);o.mstatus=mr.status;const m=await mr.json();o.m={name:m.name,display:m.display,start:m.start_url,bg:m.background_color,th:m.theme_color};
      o.icons=[];for(const i of m.icons){const u=new URL(i.src,L('link[rel=manifest]').href).href,x=await fetch(u);const b=await createImageBitmap(await x.blob());o.icons.push([i.sizes,x.status,b.width+'x'+b.height,x.headers.get('content-type')]);}
      const at=await fetch(L('link[rel=apple-touch-icon]').href);o.atStatus=at.status;
      await navigator.serviceWorker.register('sw.js');const rd=await Promise.race([navigator.serviceWorker.ready.then(()=>'ready'),new Promise(r=>setTimeout(()=>r('timeout'),8000))]);o.ready=rd;
      await new Promise(r=>setTimeout(r,1500));const ks=await caches.keys();o.cache=ks;const c=await caches.open(ks.find(k=>/nacs-shell/.test(k)));o.cached=(await c.keys()).map(k=>new URL(k.url).pathname.replace(/^\\//,''));return o;})()`);
    let r = await pwaEv(); if (r === 'EVTIMEOUT') { await goto(base, 4000); r = await pwaEv(); } // first load can stall while the SW installs
    const pwa = r && r.m && r.mstatus === 200 && r.m.name === 'NACS Chargers' && r.m.display === 'standalone' && r.m.start === './index.html' && r.m.bg === '#000000' && r.m.th === '#000000' && r.icons.length === 2 && r.icons.every(i => i[1] === 200 && i[2] === i[0] && i[3] === 'image/png') && r.atStatus === 200 && r.link && r.apple && r.cap === 'yes' && r.bar === 'black-translucent' && r.theme === '#000000' && r.ready === 'ready' && ['manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png'].every(p => (r.cached || []).some(c => c.endsWith(p)));
    ok('PWA', pwa, r);
    await ev(`navigator.serviceWorker.getRegistrations().then(a=>a.forEach(x=>x.unregister()))`);
  }

  { // ---- NEXTSTOP (car 1200x800, then phone 390x844) ----
    const s1 = stops[0].c.s; await seed(`localStorage.tesla_pin='000000'; localStorage.__car=JSON.stringify({lat:${P.trip.start[1]},lon:${P.trip.start[0]},battery_level:60,state:'online'});`);
    await geo(P.trip.start[1], P.trip.start[0]); await goto(base + '?car=1', 7000);
    const q = `(()=>{const b=document.getElementById('nextbar'),r=b.getBoundingClientRect(),s=document.getElementById('nextsend'),sr=s&&s.getBoundingClientRect(),f=document.querySelector('footer').getBoundingClientRect(),mc=document.getElementById('mapctl'),mr=mc&&mc.getBoundingClientRect();
      const hit=(a,c)=>!!c&&a.left<c.right&&a.right>c.left&&a.top<c.bottom&&a.bottom>c.top;
      const nmE=document.getElementById('nextmeta'),clip=nmE?Math.round((nmE.getBoundingClientRect().bottom-r.bottom)*10)/10:null;
      return {hidden:b.hidden,h:Math.round(r.height),clip,sh:b.scrollHeight-b.clientHeight,btnH:sr&&Math.round(sr.height),name:(document.getElementById('nextname')||{}).textContent,meta:(document.getElementById('nextmeta')||{}).textContent,top:Math.round(r.top),hitFooter:hit(r,f),hitMapctl:hit(r,mr),sends:window.__sends.length}})()`;
    let a = await ev(q), n0 = nm(stops[0]);
    const goodA = a && !a.hidden && a.h >= 56 && a.clip <= -4 && a.sh <= 0 && a.btnH >= 56 && a.name.includes('Stop 1') && /\d+(\.\d)? mi · \d+ min|\d+ h/.test(a.meta) && !a.hitFooter && !a.hitMapctl;
    await shot('car_nextstop.png');
    await ev(`(()=>{const b=document.getElementById('nextsend');b.click();b.click();b.click();})()`); await sleep(1500);
    const b2 = await ev(`({sends:window.__sends.slice(),sent:/Sent/.test(document.getElementById('nextbar').innerText),done:!!document.getElementById('nextdone'),status:(document.querySelector('#nextbar .sendst')||{}).textContent,row:/Sent/.test((document.getElementById('tl_${stops[0].key}')||{innerText:''}).innerText)})`);
    await shot('car_nextstop_sent.png');
    await ev(`document.getElementById('nextdone').click()`); await sleep(500);
    const c2 = await ev(q);
    ok('NEXTSTOP', goodA && b2.sends.length === 1 && b2.sends[0].startsWith(n0) && b2.sent && b2.done && b2.row && !/Stop 1/.test(c2.name), { car: a, afterSend: b2, afterDone: c2.name });
    await view(390, 844, true); await ev(`localStorage.removeItem('tesla_pin'); localStorage.removeItem('__car')`); await goto(base, 6000);
    const ph = await ev(`(()=>{const b=document.getElementById('nextbar'),r=b.getBoundingClientRect(),g=document.getElementById('grab').getBoundingClientRect();return {hidden:b.hidden,h:Math.round(r.height),below:r.top>=g.bottom-1,name:(document.getElementById('nextname')||{}).textContent,sw:document.documentElement.scrollWidth,iw:innerWidth}})()`);
    await ev(`window.__sheet&&window.__sheet.snap('half')`); await sleep(600); await shot('phone_nextstop.png');
    ok('NEXTSTOP PHONE', ph && !ph.hidden && ph.h >= 48 && ph.below && ph.sw <= ph.iw, ph);
    await view(1200, 800);
  }

  { // ---- RESUME ----
    const run = async (lat, lon, extra = '') => { await seed(extra); await geo(lat, lon); await goto(base + '?car=1', 7000);
      return ev(`({done:[...planDone],next:(document.getElementById('nextname')||{}).textContent,isdone:document.querySelectorAll('#plan .tl-item.isdone').length,saved:(JSON.parse(localStorage.plan_v1).done||[]).length,top:Math.round((document.getElementById('tl_'+planItems.find(x=>!x.done).key)||document.body).getBoundingClientRect().top),sc:document.querySelector('main').scrollTop})`); };
    const s2 = stops[1] ? stops[1].c.s : stops[0].c.s, last = its[its.length - 1];
    const near = await run(P.trip.start[1] + 0.01, P.trip.start[0]);
    const mid = await run(s2.latitude + 0.002, s2.longitude);
    const far = await run(last.ll[0] - 0.05, last.ll[1]);
    const tm = await run(P.trip.start[1], P.trip.start[0], `localStorage.tesla_pin='000000'; localStorage.trip_on='1'; localStorage.__trip=JSON.stringify({ok:true,active:true,current_index:1,mode:'driving',asleep:false,auto_send:true,stops:${JSON.stringify(stops.map(x => ({ key: x.key, status: 'pending' })))},destination:{key:'${last.key}',status:'pending'}})`);
    await shot('car_resume.png');
    ok('RESUME', near.done.length === 0 && /Stop 1/.test(near.next) && mid.done.length === 1 && /Stop 2/.test(mid.next) && mid.isdone === 1 && mid.saved === 1 && far.done.length === stops.length && !/Stop/.test(far.next) && tm.done.length === 0 && /Stop 2/.test(tm.next) && tm.isdone === 1 && mid.top < 400 && mid.top >= 0, { near, mid, far, tm });
  }

  { // ---- OFFLINE2 ----
    await view(1200, 800); await ev(`localStorage.clear()`); await geo(28.54, -81.38); await goto(base + '?car=1', 9000);
    const on = await ev(`({rows:document.querySelectorAll('.row').length,off:!document.getElementById('offline2').hidden,saved:!!localStorage.stations_v1,prices:!!localStorage.prices_v1,stale:document.querySelectorAll('.prc.stale').length})`);
    await ev(`localStorage.setItem('plan_v1', ${JSON.stringify(PLAN)}); localStorage.__net='fail'`); await goto(base + '?car=1', 9000);
    const off = await ev(`({rows:document.querySelectorAll('.row').length,line:document.getElementById('offline2').hidden?'':document.getElementById('offline2').textContent,msg:document.getElementById('msg').textContent,stale:document.querySelectorAll('.prc.stale').length,seen:[...document.querySelectorAll('.row .prc')].filter(e=>/last seen/.test(e.textContent)).length,rck:document.querySelectorAll('.row button.rck').length,plan:document.querySelectorAll('#plan .tl-row.pstop').length,err:/Error/.test(document.getElementById('msg').textContent),rc0:(document.querySelector('.row button.rck')||{}).disabled})`);
    await shot('car_offline.png');
    await ev(`localStorage.removeItem('__net'); document.querySelector('.row button.rck').click()`); await sleep(1500);
    const back = await ev(`({hidden:document.getElementById('offline2').hidden,reqs:window.__reqs.filter(x=>/status/.test(x)).length})`);
    ok('OFFLINE2', on.rows > 0 && on.saved && on.prices && !on.off && /^Offline — showing last saved data from \d{1,2}:\d{2} [ap]m$/.test(off.line) && off.rows > 0 && !off.err && off.stale > 0 && off.seen > 0 && off.rck === off.rows && off.rc0 === false && off.plan >= 1 && back.hidden && back.reqs >= 1, { on, off, back });
  }
} catch (e) { console.log('EXC', e && e.stack || e); fails++; }
console.log(fails ? `NEXT TEST FAIL (${fails})` : 'NEXT TEST ALL OK');
try { chrome.kill(); } catch (e) {} process.exit(fails ? 1 : 0);
