// Headless end-to-end check: spoof GPS, load the page, count rows, verify Navigate link. node >=22.
import { spawn } from 'node:child_process';
const url = process.argv[2] || 'https://heizalo.github.io/nacs-chargers/';
const port = +process.env.NACS_CDP || 9333, prof = process.env.NACS_PROFILE || `${process.env.TMPDIR || '/tmp'}/nacs-chrome-${Date.now()}`; // env: run beside another worker
if (process.env.NACS_PROFILE) (await import('node:fs')).rmSync(process.env.NACS_PROFILE, {recursive: true, force: true}); // stale profile = stale plan_v1/stations
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`, '--no-first-run', 'about:blank'], { stdio: 'ignore' });
await new Promise(r => setTimeout(r, 2500));
const [{ webSocketDebuggerUrl }] = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const ws = new WebSocket(webSocketDebuggerUrl); await new Promise(r => ws.onopen = r);
let id = 0; const pending = new Map();
ws.onmessage = m => { const j = JSON.parse(m.data); if (pending.has(j.id)) { pending.get(j.id)(j.result ?? j.error); pending.delete(j.id); } };
const send = (method, params = {}) => new Promise(r => { pending.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
const ev = async expr => (await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })).result?.value;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const fs0 = await import('node:fs');

// POST /prices mock (innermost fetch wrapper). localStorage.__pm: unset = pass through, 'mock' | 'slow' (3 s) | 'fail' (500).
// Deterministic by position i in the request: i%5 -> 0 live ChargePoint 0.49 + stalls (1/1 free if i%10==0 else 0/2), 1 posted 0.39,
// 2 tiered 0.30 08:00-22:00 / 0.25 22:00-08:00, 3 EA per-minute 0.37/min (price_kwh null), 4 unknown. localStorage.__fixdate='H:MM' pins Date.now to 21 Dec 2026 at that time.
const PRICE_MOCK = String.raw`(()=>{if(localStorage.getItem('__autodest'))localStorage.removeItem('auto_dest');else localStorage.setItem('auto_dest','0');if(${process.env.MAPKIT==='0'})localStorage.setItem('use_mapkit','0');const f=window.fetch;window.__pbodies=[];
 const fd=localStorage.getItem('__fixdate');
 if(fd){const p=fd.split(':'),real=Date.now.bind(Date),off=new Date(2026,11,21,+p[0],+p[1]).getTime()-real();Date.now=()=>real()+off;}
 const mi0=i=>{const t=i%5,b={ok:true,price_kwh:null,currency:'USD',idle_fee:null,session_fee:null,tiers:null,members_price_kwh:null,source:'unknown',source_url:null,fetched_at:new Date(Date.now()-2*60000).toISOString(),live:null,notes:'',cached:false};
  if(t===0)return Object.assign(b,{price_kwh:0.49,source:'live',idle_fee:'$0.40/min after 10 min',session_fee:0.5,live:i%10===0?{ports_available:1,ports_total:1}:{ports_available:0,ports_total:2}});
  if(t===1)return Object.assign(b,{price_kwh:0.39,source:'posted'});
  if(t===2)return Object.assign(b,{source:'posted',tiers:[{days:[0,1,2,3,4,5,6],start:'08:00',end:'22:00',price_kwh:0.30},{days:[0,1,2,3,4,5,6],start:'22:00',end:'08:00',price_kwh:0.25}]});
  if(t===3)return Object.assign(b,{source:'posted',tiers:[{days:[0,1,2,3,4,5,6],start:'00:00',end:'24:00',price_min:0.37,label:'1-90 kW'}]});
  return b;};
 const stt=i=>localStorage.getItem('__st')==='none'?undefined:(i%7===3?{state:'unknown',trusted:false,ports_total:null,ports_available:null,ports_dc:null,checked_at:null,source:'afdc',reason:'AFDC only, never confirmed'}:{state:'online',trusted:true,ports_total:4,ports_available:2,ports_dc:4,checked_at:new Date().toISOString(),source:'mock',reason:'mock'});
 const mi=i=>{const b=mi0(i),st=stt(i);if(st)b.status=st;return b;};
 window.fetch=function(u,o){const s=String(u);
  if(s.includes('tesla-send')&&s.includes('/plan')){const m=(o&&o.method)||'GET',g=localStorage.getItem('__psget');(window.__pslog=window.__pslog||[]).push({m,pin:o&&o.headers&&o.headers['x-pin'],body:m==='PUT'?JSON.parse(o.body):null});if(m==='PUT')return Promise.resolve(new Response('{"ok":true}',{status:200}));return Promise.resolve(g?new Response(g,{status:200}):new Response('{}',{status:404}));} // plan sync never reaches the real Worker; GET answers localStorage.__psget
  if(s.includes('tesla-send')&&s.includes('/mapkit_token'))return Promise.resolve(new Response('{}',{status:503})); // localhost is not an allowed MapKit origin: exercise the Leaflet fallback, never hit the Worker
  if(s.includes('tesla-send')&&s.includes('/terrain'))return Promise.resolve(new Response('{}',{status:500}));
  if(s.includes('tesla-send')&&s.includes('/selftest')){window.__streq=(window.__streq||0)+1;return Promise.resolve(new Response(JSON.stringify({ok:localStorage.getItem('__stest')!=='fail',checks:[]}),{status:200,headers:{'Content-Type':'application/json'}}));}
  if(s.includes('tesla-send')&&s.includes('/status')){window.__sreq=(window.__sreq||[]).concat(s);const sm=localStorage.getItem('__stm')||'',off=sm==='offline'||(sm.startsWith('offline:')&&s.includes('id='+sm.slice(8)+'&')),un=sm==='untrusted';
   return Promise.resolve(new Response(JSON.stringify({status:{state:off?'offline':un?'unknown':'online',trusted:!un,ports_total:4,ports_available:off?0:un?null:3,ports_dc:4,checked_at:new Date().toISOString(),source:'mock',reason:'mock re-check'}}),{status:200,headers:{'Content-Type':'application/json'}}));}
  if(s.includes('tesla-send')&&s.includes('/prices')){const body=JSON.parse(o.body);window.__pbodies.push(body);const m=localStorage.getItem('__pm')||'mock';
   if(m==='fail')return Promise.resolve(new Response('{}',{status:500}));
   if(m==='mock'||m==='slow'){const r=new Response(JSON.stringify(body.map((_,i)=>mi(i))),{status:200,headers:{'Content-Type':'application/json'}});return m==='slow'?new Promise(res=>setTimeout(()=>res(r),3000)):Promise.resolve(r);}
   return f.apply(this,arguments).then(async r=>{if(!r.ok)return r;try{const j=await r.clone().json();if(Array.isArray(j)&&localStorage.getItem('__st')!=='none'){j.forEach((x,i)=>{if(x)x.status=stt(i)});return new Response(JSON.stringify(j),{status:200,headers:{'Content-Type':'application/json'}});}}catch(e){}return r;});}
  return f.apply(this,arguments)}})()`;
try {
  await send('Browser.grantPermissions', { permissions: ['geolocation'], origin: new URL(url).origin });
  await send('Emulation.setGeolocationOverride', { latitude: 28.54, longitude: -81.38, accuracy: 10 });
  await send('Page.enable'); await send('Page.addScriptToEvaluateOnNewDocument', { source: PRICE_MOCK });   // pass-through + records /prices bodies until __pm is set
  await send('Page.navigate', { url }); await sleep(8000);
  console.log('msg:', await ev("document.getElementById('msg').textContent"));
  const rows = await ev("document.querySelectorAll('.row').length"); console.log('rows:', rows);
  console.log('tesla rows:', await ev("[...document.querySelectorAll('.row .net')].filter(e=>/tesla/i.test(e.textContent)).length"));
  console.log('first row:\n' + await ev("document.querySelector('.row')?.innerText"));
  { const bodies = JSON.parse(await ev("JSON.stringify(window.__pbodies||[])")); let ok = false, info = 'no /prices request recorded';  // ONE real call: first nearby result set body, sent from node with the live Origin (localhost is not CORS-allowed)
    if (bodies.length) { const r = await fetch('https://tesla-send.heizalo.workers.dev/prices', { method: 'POST', headers: { 'content-type': 'application/json', Origin: 'https://heizalo.github.io' }, body: JSON.stringify(bodies[0]) });
      const j = await r.json().catch(() => null); ok = r.status === 200 && Array.isArray(j) && j.length === bodies[0].length;
      const by = {}; (j || []).forEach(x => by[x.source] = (by[x.source] || 0) + 1);
      info = `HTTP ${r.status}, ${bodies[0].length} stations -> ${Array.isArray(j) ? j.length : '?'} results, sources ${JSON.stringify(by)}, live ${(j || []).filter(x => x.live).length}`; }
    console.log('real /prices:', info, '|', ok ? 'PRICES REAL OK' : 'PRICES REAL FAIL'); }
  console.log('missing addr/hours/price:', await ev("[...document.querySelectorAll('.row')].filter(r=>!/Hours:/.test(r.innerText)||!/, FL /.test(r.querySelector('.addr').textContent)).length"));
  // Navigate: intercept location change
  await ev("window.__nav=null; const b=document.querySelector('.row button'); b.onclick=((o)=>()=>{try{o()}catch(e){}})(b.onclick); Object.defineProperty(window,'__x',{value:1}); b.click();"); await sleep(3000);
  console.log('after Navigate url:', (await send('Runtime.evaluate', { expression: 'location.href', returnByValue: true })).result.value);
  // Fallback path: ZIP search
  await send('Page.navigate', { url: url + '?nogeo' }); await sleep(2000);
  await ev("document.getElementById('q').value='32801'; document.getElementById('f').requestSubmit()"); await sleep(8000);
  console.log('zip msg:', await ev("document.getElementById('msg').textContent"), '| rows:', await ev("document.querySelectorAll('.row').length"));
  // CCS toggle: nearby rows with it on must be >= NACS-only, 0 Tesla, at least one CCS badge. Then reset it.
  await send('Page.navigate', { url }); await sleep(7000);
  const nOff = await ev("document.querySelectorAll('.row').length");
  await ev("document.getElementById('ccs').click()"); await sleep(8000);
  const nOn = await ev("document.querySelectorAll('.row').length"), tOn = await ev("[...document.querySelectorAll('.row .net')].filter(e=>/tesla/i.test(e.textContent)).length");
  const ccsB = await ev("document.querySelectorAll('.badge.ccs').length"), nacsB = await ev("document.querySelectorAll('.badge.nacs').length");
  console.log(`CCS toggle: rows off=${nOff} on=${nOn} | tesla rows=${tOn} | CCS badges=${ccsB} NACS badges=${nacsB} | stored=${await ev("localStorage.getItem('show_ccs')")} | ${nOn >= nOff && tOn === 0 && ccsB > 0 ? 'CCS OK' : 'CCS FAIL'}`);
  console.log('ccs first row:\n' + await ev("document.querySelector('.row')?.innerText"));
  await ev("window.scrollTo(0,0)"); await sleep(500);
  fs0.writeFileSync('evidence/app_ccs.png', Buffer.from((await send('Page.captureScreenshot')).data, 'base64'));
  await ev("document.getElementById('ccs').click()"); await sleep(6000);
  console.log('toggle off again rows:', await ev("document.querySelectorAll('.row').length"), '| badges:', await ev("document.querySelectorAll('.badge').length"), '| stored:', await ev("localStorage.getItem('show_ccs')"));
  // Wide (car) layout: two panes side by side, map tall, tiles render, >=3 cards visible; PIN + CCS on; screenshots.
  await ev("localStorage.show_ccs='1'");
  await send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 800, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url }); await sleep(9000);
  await ev("window.scrollTo(0,0)");
  const wide = await ev(`(()=>{const m=document.getElementById('map').getBoundingClientRect(),mn=document.querySelector('main'),l=mn.getBoundingClientRect();
    const vis=[...document.querySelectorAll('.row')].filter(r=>{const b=r.getBoundingClientRect();return b.top>=0&&b.bottom<=innerHeight}).length;
    const hit=document.elementFromPoint(l.left+l.width/2,l.top+l.height/2);
    return {mapLeft:m.left,mapTop:m.top,panelLeft:l.left,listRight:l.right,mapH:m.height,mapW:m.width,over:!!(hit&&mn.contains(hit)),tiles:document.querySelectorAll('.leaflet-tile').length,vis,rows:document.querySelectorAll('.row').length}})()`);
  // re-targeted from 'mapLeft == listRight': the map is full-bleed and the frosted panel floats over it (16 px inset)
  console.log('wide layout:', JSON.stringify(wide), '|', wide.mapLeft === 0 && wide.mapTop === 0 && wide.mapW >= 1200 && wide.mapH >= 800 && wide.panelLeft === 16 && wide.listRight > wide.panelLeft + 400 && wide.over && wide.tiles > 0 && wide.vis >= 2 ? 'WIDE OK' : 'WIDE FAIL');
  await ev("localStorage.tesla_pin='000000'"); await send('Page.navigate', { url }); await sleep(8000); await ev("window.scrollTo(0,0)");
  const wc = await ev(`(()=>{const c=document.getElementById('carcard').getBoundingClientRect();return {cardH:Math.round(c.height),rr:[...document.querySelectorAll('.row')].slice(0,3).map(r=>{const b=r.getBoundingClientRect();return [Math.round(b.top),Math.round(b.bottom)]}),vis:[...document.querySelectorAll('.row')].filter(r=>{const b=r.getBoundingClientRect();return b.top>=0&&b.bottom<=innerHeight}).length}})()`);
  console.log('wide + car card (PIN set):', JSON.stringify(wc), '|', wc.cardH > 0 && wc.cardH <= 150 && wc.vis >= 2 ? 'WIDE CARD OK' : 'WIDE CARD FAIL');
  fs0.writeFileSync('evidence/redesign_car.png', Buffer.from((await send('Page.captureScreenshot')).data, 'base64'));
  { // GLASS: car = frosted panel over a full-bleed map; phone = frosted bottom sheet, 3 snaps, drag handle + list gesture, list scrolls at half
    const gc = await ev(`(()=>{const mn=document.querySelector('main'),cs=getComputedStyle(mn),l=mn.getBoundingClientRect(),under=[...document.querySelectorAll('.leaflet-tile')].filter(t=>{const r=t.getBoundingClientRect();return r.left<l.right-40&&r.right>l.left+40&&r.top<l.bottom&&r.bottom>l.top}).length;
      const bf=cs.backdropFilter||cs.webkitBackdropFilter||'';return {bf,under,radius:cs.borderRadius,vis:[...document.querySelectorAll('.row')].filter(r=>{const b=r.getBoundingClientRect();return b.top>=0&&b.bottom<=innerHeight}).length,ctl:document.getElementById('mapctl').getBoundingClientRect().right}})()`);
    const gcOk = /blur/.test(gc.bf) && gc.under > 0 && gc.vis >= 2 && gc.ctl > 1100;
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true }); await send('Emulation.setTouchEmulationEnabled', { enabled: true });
    await ev("localStorage.removeItem('tesla_pin')"); await send('Page.navigate', { url }); await sleep(9000);
    const touch = async (x, y0, y1) => { await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: y0 }] }); for (let i = 1; i <= 10; i++) { await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y0 + (y1 - y0) * i / 10 }] }); await sleep(25); } await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await sleep(500); };
    const gy = () => ev("(()=>{const r=document.getElementById('grab').getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2]})()");
    const ph = { snaps: await ev("(()=>{const m=document.querySelector('main'),cs=getComputedStyle(m);return {sheet:!!window.__sheet&&!!document.getElementById('grab'),bf:/blur/.test(cs.backdropFilter||cs.webkitBackdropFilter||''),state:window.__sheet.state()}})()") };
    let [gx, gyy] = await gy(); await touch(gx, gyy, gyy - 400); ph.full = await ev("window.__sheet.state()"); ph.fullTop = await ev("Math.round(document.querySelector('main').getBoundingClientRect().top)");
    [gx, gyy] = await gy(); await touch(gx, gyy, gyy + 900); ph.peek = await ev("window.__sheet.state()");
    ph.peekHidden = await ev("(()=>{return getComputedStyle(document.getElementById('list')).opacity==='0'})()");
    await touch(gx, (await gy())[1], (await gy())[1] - 180); ph.half = await ev("window.__sheet.state()");
    ph.scroll = await ev("(()=>{const m=document.querySelector('main');m.scrollTop=300;return m.scrollTop>0&&m.scrollHeight>m.clientHeight})()");
    await ev("document.querySelector('main').scrollTop=0"); const rr = await ev("(()=>{const r=document.querySelector('.row').getBoundingClientRect();return [r.left+r.width/2,r.top+30]})()");
    await touch(rr[0], rr[1], rr[1] + 500); ph.listDrag = await ev("window.__sheet.state()");
    const gOk = gcOk && ph.snaps.sheet && ph.snaps.bf && ph.full === 'full' && ph.fullTop < 80 && ph.peek === 'peek' && ph.peekHidden && ph.half === 'half' && ph.scroll && ph.listDrag === 'peek';
    console.log('glass:', JSON.stringify({ gc, ph }), '|', gOk ? 'GLASS OK' : 'GLASS FAIL');
    await send('Emulation.setTouchEmulationEnabled', { enabled: false }); await send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 800, deviceScaleFactor: 1, mobile: false });
    await send('Page.navigate', { url }); await sleep(8000);
  }
  await ev("localStorage.removeItem('tesla_pin'); localStorage.removeItem('show_ccs')");
  await send('Emulation.clearDeviceMetricsOverride');
  // Route mode: Orlando -> Tampa, then Add stop, Share fallback, screenshots at phone and car sizes.
  const fs = await import('node:fs');
  const shot = async (f, w, h, mobile) => { await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile });
    await sleep(1500); fs.writeFileSync(f, Buffer.from((await send('Page.captureScreenshot')).data, 'base64')); };
  await send('Page.navigate', { url }); await sleep(6000);
  await ev("document.getElementById('from').value='Orlando, FL'; document.getElementById('dest').value='Tampa, FL'; document.getElementById('rf').requestSubmit()");
  await sleep(15000);
  console.log('route msg:', await ev("document.getElementById('msg').textContent"));
  const along = await ev("[...document.querySelectorAll('.row .dist')].map(e=>parseFloat(e.textContent.match(/mile ([0-9.]+)/)[1]))");
  console.log('route rows:', along.length, '| miles-from-start:', along.join(','));
  console.log('route ascending:', along.every((v, i) => !i || v >= along[i - 1]), '| tesla rows:', await ev("[...document.querySelectorAll('.row .net')].filter(e=>/tesla/i.test(e.textContent)).length"));
  console.log('map markers:', await ev("document.querySelectorAll('.leaflet-interactive').length"), '| tiles:', await ev("document.querySelectorAll('.leaflet-tile').length"));
  await ev("[...document.querySelectorAll('.row button')].find(b=>b.textContent==='Add stop').click()"); await sleep(3000);
  console.log('trip panel:', JSON.stringify(await ev("document.getElementById('trip').innerText")));
  console.log('google link:', await ev("document.querySelector('#trip a').href"));
  console.log('apple link:', await ev("document.querySelectorAll('#trip a')[1].href"));
  await ev("[...document.querySelectorAll('.row button')].find(b=>b.textContent==='Share').click()"); await sleep(1000);
  console.log('share fallback:', JSON.stringify(await ev("document.getElementById('fallback').innerText")), await ev("document.querySelectorAll('#fallback a').length + ' links'"));
  await shot('evidence/app_car.png', 1200, 900, false);
  await shot('evidence/app_phone.png', 390, 844, true); fs.writeFileSync('evidence/redesign_phone.png', fs.readFileSync('evidence/app_phone.png'));
  console.log('phone overflow-x:', await ev("document.documentElement.scrollWidth > innerWidth"), '| min button height:', await ev("Math.min(...[...document.querySelectorAll('.row button')].filter(b=>b.offsetHeight).map(b=>b.getBoundingClientRect().height))"));

  // ---- Car card + charging plan (pin set, /car mocked as offline, manual battery) ----
  await send('Page.enable'); await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `(()=>{const f=window.fetch;window.fetch=function(u,o){const s=String(u);
    if(s.includes('tesla-send')&&s.includes('/car'))return Promise.resolve(new Response(JSON.stringify({ok:true,state:'offline',stale:true,ts:Date.now()-7*60000,battery_level:41,est_battery_range:120}),{status:200,headers:{'Content-Type':'application/json'}}));
    if(s.includes('tesla-send')&&s.includes('/send')){window.__sent=(window.__sent||[]).concat(JSON.parse(o.body).text);return Promise.resolve(new Response(JSON.stringify({ok:true,queued:true}),{status:200}));}
    return f.apply(this,arguments)}})()` });
  const planShot = async (f, w, h, mobile) => { await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile });
    await sleep(1500); await ev("document.documentElement.style.scrollBehavior='auto'; window.scrollTo(0,0); document.scrollingElement.scrollTop=0; document.querySelector('main').scrollTop=0"); await sleep(1200);
    fs.writeFileSync(f, Buffer.from((await send('Page.captureScreenshot')).data, 'base64')); };
  await send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 800, deviceScaleFactor: 1, mobile: false });
  await ev("localStorage.tesla_pin='000000'; localStorage.car_batt='30'; localStorage.car_open='1'; localStorage.__pm='mock'"); await send('Page.navigate', { url }); await sleep(7000);
  console.log('car card:', JSON.stringify(await ev("document.getElementById('carcard').innerText")));
  await ev("document.getElementById('segr').click(); document.getElementById('from').value='Orlando, FL'; document.getElementById('dest').value='Tampa, FL'; document.getElementById('rf').requestSubmit()");
  await sleep(16000);
  const p30 = await ev("document.getElementById('plan').innerText"), n30 = await ev("document.querySelectorAll('#plan .pstop .pname').length");
  console.log('plan @30%:', JSON.stringify(p30));
  const lastKnown = await ev("document.getElementById('carcard').innerText.includes('last known')");
  console.log(`PLAN E2E 30%: stops=${n30} offline-last-known=${lastKnown} |`, n30 >= 1 && /Trip plan/.test(p30) && /estimates/.test(p30) && lastKnown ? 'PLAN30 OK' : 'PLAN30 FAIL');
  await ev("document.getElementById('carset').open=false");
  await planShot('evidence/plan_car.png', 1200, 800, false);
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await send('Page.navigate', { url }); await sleep(6000);  // fresh load at phone size (resizing the live page leaves Leaflet at the wide size)
  await ev("document.getElementById('segr').click(); document.getElementById('from').value='Orlando, FL'; document.getElementById('dest').value='Tampa, FL'; document.getElementById('rf').requestSubmit(); document.activeElement.blur()"); await sleep(16000);
  await planShot('evidence/plan_phone.png', 390, 844, true);
  await ev("document.getElementById('plansend').click()"); await sleep(1500);
  console.log('sent texts:', JSON.stringify(await ev("window.__sent")), '| sent marks:', await ev("[...document.querySelectorAll('#plan .tl-sent')].map(e=>e.textContent).join('|')"));
  await ev("[...document.querySelectorAll('#list .row button')].find(b=>b.textContent==='Add stop').click()"); await sleep(1500);
  console.log('trip after plan Add stop:', JSON.stringify(await ev("document.getElementById('trip').innerText.slice(0,60)")));
  await ev("const i=document.getElementById('car_batt'); i.value='90'; i.dispatchEvent(new Event('change'))"); await sleep(1500);
  const p90 = await ev("document.getElementById('plan').innerText");
  console.log('plan @90%:', JSON.stringify(p90), '|', /No charging needed/.test(p90) && /Arrives \d{1,2}:\d\d (am|pm)/.test(p90) && /Arrive with \d+%/.test(p90) ? 'PLAN90 OK' : 'PLAN90 FAIL');
  await ev("localStorage.removeItem('tesla_pin'); localStorage.removeItem('car_batt'); localStorage.removeItem('car_open'); localStorage.removeItem('__pm')");

  // ---- CAR mode: ?car=1 at 1200x800, /car mocked via localStorage.__carmock (online | low | offline) ----
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `(()=>{const f=window.fetch;window.fetch=function(u,o){const s=String(u);
    if(s.includes('tesla-send')&&s.includes('/car')){const m=localStorage.__carmock;if(m==='online'||m==='low')return Promise.resolve(new Response(JSON.stringify({ok:true,state:'online',battery_level:m==='low'?30:55,battery_range:m==='low'?85:150,lat:localStorage.__cp?+localStorage.__cp.split(',')[0]:28.5421,lon:localStorage.__cp?+localStorage.__cp.split(',')[1]:-81.3790,heading:localStorage.__cp?+localStorage.__cp.split(',')[2]:null,gps_ts:Date.now(),stale:false,ts:Date.now()}),{status:200,headers:{'Content-Type':'application/json'}}));
      if(m==='offline')return Promise.resolve(new Response(JSON.stringify({ok:true,state:'asleep',stale:true,lat:null,lon:null,heading:null,gps_ts:null,ts:Date.now()-(+localStorage.__carage||7)*3600000,battery_level:55}),{status:200,headers:{'Content-Type':'application/json'}}));}
    return f.apply(this,arguments)}})()` });
  await send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 800, deviceScaleFactor: 1, mobile: false });
  const carUrl = url + '?car=1';
  const nearbyCheck = async () => ({ msg: await ev("document.getElementById('msg').textContent"), rows: await ev("document.querySelectorAll('.row').length"), tesla: await ev("[...document.querySelectorAll('.row .net')].filter(e=>/tesla/i.test(e.textContent)).length") });
  await ev("localStorage.removeItem('tesla_pin'); localStorage.__carmock='online'"); await send('Page.navigate', { url: carUrl }); await sleep(7000);
  const nopin = await ev(`(()=>{const b=document.getElementById('pinbtn');const r=b.getBoundingClientRect();return {vis:r.height>0,h:Math.round(r.height),w:Math.round(r.width)}})()`);
  console.log('no-PIN pill:', JSON.stringify(nopin), nopin.vis && nopin.h >= 56 ? 'PINBTN OK' : 'PINBTN FAIL');
  await ev("localStorage.tesla_pin='000000'; localStorage.__carmock='online'"); await send('Page.navigate', { url: carUrl }); await sleep(9000);
  const on = await nearbyCheck();
  const ui = await ev(`(()=>{const vis=e=>e.getClientRects().length>0&&getComputedStyle(e).visibility!=='hidden';
    const t=document.querySelector('.row .name');const bs=[...document.querySelectorAll('button')].filter(vis);
    return {car:document.body.classList.contains('car'),title:parseFloat(getComputedStyle(t).fontSize),minBtn:Math.min(...bs.map(b=>b.getBoundingClientRect().height)),nBtn:bs.length,small:bs.filter(b=>b.getBoundingClientRect().height<44).map(b=>Math.round(b.getBoundingClientRect().height)+':'+b.className+':'+b.textContent.trim().slice(0,20)+'@'+(b.parentElement.id||b.parentElement.className)),
      share:bs.filter(b=>/^share/i.test(b.textContent)).length,send:bs.filter(b=>b.textContent==='Send to car').length,pct:parseFloat(getComputedStyle(document.querySelector('.cpct')).fontSize),
      base:parseFloat(getComputedStyle(document.body).fontSize),inp:Math.min(...[...document.querySelectorAll('input[type=text],input:not([type])')].filter(vis).map(i=>i.getBoundingClientRect().height)),
      panelRight:document.querySelector('main').getBoundingClientRect().right,mapLeft:document.getElementById('map').getBoundingClientRect().left,mapH:document.getElementById('map').getBoundingClientRect().height,tiles:document.querySelectorAll('.leaflet-tile').length,
      card:document.getElementById('carcard').innerText.replace(/\\n/g,' | ')}})()`);
  console.log('CAR online:', JSON.stringify(on), JSON.stringify(ui));
  const onOk = ui.car && ui.title >= 24 && ui.minBtn >= 44 && ui.share === 0 && ui.send > 0 && ui.pct >= 40 && ui.base >= 20 && ui.inp >= 56 && ui.panelRight >= 520 && ui.tiles > 0 && /Position: car/.test(on.msg) && on.rows > 0 && on.tesla === 0;
  await ev("window.scrollTo(0,0); document.querySelector('main').scrollTop=0"); await sleep(800);
  fs.writeFileSync('evidence/car_mode_nearby.png', Buffer.from((await send('Page.captureScreenshot')).data, 'base64'));
  await ev("localStorage.__carmock='offline'"); await send('Page.navigate', { url: carUrl }); await sleep(9000);
  const off = await nearbyCheck(); console.log('CAR offline:', JSON.stringify(off));
  const offOk = /Position: browser/.test(off.msg) && off.rows > 0 && off.tesla === 0;
  await send('Page.navigate', { url }); await sleep(3000);
  const plain = await ev("document.body.classList.contains('car')");
  await ev("localStorage.__carmock='low'"); await send('Page.navigate', { url: carUrl }); await sleep(8000);
  await ev("document.getElementById('segr').click(); document.getElementById('from').value='Orlando, FL'; document.getElementById('dest').value='Tampa, FL'; document.getElementById('rf').requestSubmit(); document.activeElement.blur()"); await sleep(16000);
  const cp = await ev("document.getElementById('plan').innerText"); console.log('CAR plan:', JSON.stringify(cp.slice(0, 160)));
  const planOk = /Trip plan/.test(cp) && /%\s*Car/.test(cp);
  await ev("document.documentElement.style.scrollBehavior='auto'; window.scrollTo(0,0); document.querySelector('main').scrollTop=0"); await sleep(1200);
  fs.writeFileSync('evidence/car_mode_plan.png', Buffer.from((await send('Page.captureScreenshot')).data, 'base64'));
  console.log(`CAR flags: online=${onOk} offline=${offOk} plainNotCar=${!plain} plan=${planOk} |`, onOk && offOk && !plain && planOk ? 'CAR OK' : 'CAR FAIL');
  await ev("localStorage.removeItem('tesla_pin'); localStorage.removeItem('__carmock')");

  // ---- FOLLOW + MAPLOCK (car mode, /car mocked by __carmock/__cp): car marker follows fixes; user zoom survives refresh/re-render; Re-centre restores ----
  { await ev("localStorage.tesla_pin='000000'; localStorage.__carmock='online'; localStorage.__cp='28.5421,-81.3790,90'"); await send('Page.navigate', { url: carUrl }); await sleep(9000);
    const st = () => ev(`(()=>{try{const c=map.getCenter();return {z:map.getZoom(),lat:c.lat,lng:c.lng,car:carMk?[carMk.getLatLng().lat,carMk.getLatLng().lng]:null,arrow:!!document.querySelector('.carpin .arr'),follow,rec:getComputedStyle(document.getElementById('recentre')).display,on:document.getElementById('recentre').classList.contains('on'),recH:document.getElementById('recentre').getBoundingClientRect().height}}catch(e){return {err:String(e.stack||e)}}})()`);
    const near = (a, b) => Math.abs(a - b) < 1e-4;
    const a0 = await st(); console.log('follow start:', JSON.stringify(a0));
    await ev("localStorage.__cp='28.60,-81.30,180'; fetchCar(false)"); await sleep(1500);
    const a1 = await st(); console.log('follow after 2nd fix:', JSON.stringify(a1));
    const fOk = a0.car && a1.car && near(a0.car[0], 28.5421) && near(a1.car[0], 28.60) && Math.abs(a1.lat - 28.60) < 3e-3 && Math.abs(a1.lng + 81.30) < 3e-3 && a1.arrow && a1.follow && a1.rec === 'flex' && a1.on && near(a1.z, a0.z);
    console.log(fOk ? 'FOLLOW OK' : 'FOLLOW FAIL');
    // a user gesture (zoomstart outside mv) turns Follow off and shows Re-centre; zoom 14 + centre must survive a /car refresh and list re-renders
    await ev("map.setView([28.50,-81.20],14)"); await sleep(1200); const z1 = await st();
    await ev("localStorage.__cp='28.70,-81.10,10'; fetchCar(false)"); await sleep(1500);
    await ev("render(cur); setSort(sortMode==='price'?'distance':'price'); setSort('distance'); dispatchEvent(new Event('resize'))"); await sleep(1500);
    const z2 = await st(); console.log('maplock before/after:', JSON.stringify(z1), JSON.stringify(z2));
    const lOk = z2.z === 14 && near(z2.lat, z1.lat) && near(z2.lng, z1.lng) && !z2.follow && z2.rec === 'flex' && !z2.on && z2.recH >= 56 && near(z2.car[0], 28.70);
    await ev("document.getElementById('recentre').click()"); await sleep(1000); const z3 = await st(); console.log('after Re-centre:', JSON.stringify(z3));
    console.log(lOk && near(z3.lat, 28.70) && near(z3.lng, -81.10) && z3.follow && z3.z === 14 && z3.rec === 'flex' && z3.on ? 'MAPLOCK OK' : 'MAPLOCK FAIL');
    await ev("localStorage.removeItem('__cp'); localStorage.removeItem('tesla_pin'); localStorage.removeItem('__carmock')"); }

  // ---- NUMBERS + RECENTRE (Leaflet fallback on localhost; the live MapKit page is checked by mapkit_live_test.mjs) ----
  { await ev("localStorage.removeItem('tesla_pin'); localStorage.removeItem('__carmock'); localStorage.removeItem('__cp'); localStorage.setItem('sort_mode','distance'); localStorage.removeItem('plan_v1'); localStorage.removeItem('trip_v1')"); // a restored plan would swap its stops' pins for stop markers
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await send('Page.navigate', { url }); await sleep(10000);
    const chk = () => ev(`(()=>{const rows=[...document.querySelectorAll('.row')],pins={};
      map.raw.eachLayer(l=>{const h=l.options&&l.options.icon&&l.options.icon.options.html;const m=h&&/class="np"[^>]*>(\\d+)</.exec(h);if(m)pins[m[1]]=[l.getLatLng().lat,l.getLatLng().lng]});
      let ok=rows.length>0,why='';rows.forEach((r,k)=>{const n=r.querySelector('.num'),s=cur.find(x=>'st'+x.id===r.id),p=pins[k+1];
        if(!n||n.textContent!=String(k+1)){ok=false;why+=' badge'+k}else if(!p||!s||Math.abs(p[0]-s.latitude)>1e-6||Math.abs(p[1]-s.longitude)>1e-6){ok=false;why+=' pin'+k}});
      return {rows:rows.length,pins:Object.keys(pins).length,ok,why,tesla:rows.filter(r=>/tesla/i.test(r.querySelector('.net').textContent)).length,bw:rows[0]&&rows[0].querySelector('.num').getBoundingClientRect().width,order:rows.map(r=>r.id).join()}})()`);
    const n1 = await chk(); await ev("setSort('price')"); await sleep(2500); const n2 = await chk(); await ev("setSort('distance')"); await sleep(1500); const n3 = await chk();
    console.log('numbers phone:', JSON.stringify(n1), '| after price sort:', JSON.stringify({ ...n2, order: n2.order !== n1.order }), '| back:', n3.ok);
    console.log(n1.ok && n2.ok && n3.ok && n1.rows > 2 && n1.pins === n1.rows && n2.pins === n2.rows && n1.tesla === 0 && n2.tesla === 0 && n1.bw >= 24 && n2.order !== n1.order ? 'NUMBERS OK' : 'NUMBERS FAIL');
    const rc = async tag => { const r = await ev(`(()=>{const b=document.getElementById('recentre'),q=b.getBoundingClientRect();return {vis:getComputedStyle(b).display!=='none'&&q.width>0,w:q.width,h:q.height,label:b.getAttribute('aria-label')}})()`);
      await ev("map.raw.setView([29.3,-80.4], map.getZoom(), {animate:false})"); await sleep(600);
      const far = await ev("map.getCenter().lat"); await ev("document.getElementById('recentre').click()"); await sleep(1200);
      const o = await ev("({lat:map.getCenter().lat,lng:map.getCenter().lng,me:[me.latitude,me.longitude],follow,on:document.getElementById('recentre').classList.contains('on')})");
      const ok = r.vis && r.w >= (tag === 'car' ? 56 : 44) && r.h >= (tag === 'car' ? 56 : 44) && r.label === 'Re-centre on my location' && far > 29 && Math.abs(o.lat - o.me[0]) < .01 && Math.abs(o.lng - o.me[1]) < .01 && (tag !== 'car' || (o.follow && o.on));
      console.log('recentre', tag, JSON.stringify({ ...r, far, ...o })); return ok; };
    const rp = await rc('phone');
    await send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 800, deviceScaleFactor: 1, mobile: false });
    await send('Page.navigate', { url: carUrl }); await sleep(9000); const rcar = await rc('car');
    console.log(rp && rcar ? 'RECENTRE OK' : 'RECENTRE FAIL'); }
  // ---- REGRESSION (QA fixes): /car hang, send guard, route race, trip/plan layout, plan settings. /car and /send are fully mocked. ----
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `(()=>{const f=window.fetch;let osrmN=0;window.__rgSends=0;window.fetch=function(u,o){const s=String(u);
    const J=(b,st)=>new Response(JSON.stringify(b),{status:st||200,headers:{'Content-Type':'application/json'}});
    if(s.includes('tesla-send')&&s.includes('/car')){const m=localStorage.__rg;
      if(m==='hang')return new Promise((_,rej)=>{const sg=o&&o.signal;if(sg)sg.addEventListener('abort',()=>rej(new DOMException('aborted','AbortError')))});
      if(m==='low')return Promise.resolve(J({ok:true,state:'online',battery_level:30,battery_range:85,lat:28.5421,lon:-81.3790,gps_ts:Date.now(),stale:false,ts:Date.now()}));}
    if(s.includes('tesla-send')&&s.includes('/send')){window.__rgSends++;(window.__rgBodies=window.__rgBodies||[]).push(JSON.parse(o.body).text);return new Promise(r=>setTimeout(()=>r(J({ok:true,queued:false})),1500));}
    if(s.includes('router.project-osrm')&&localStorage.__rgdelay==='1'&&osrmN++===0)return new Promise((res,rej)=>setTimeout(()=>f.apply(window,[u,o]).then(res,rej),8000));
    return f.apply(this,arguments)}})()` });
  await ev("localStorage.tesla_pin='000000'; localStorage.removeItem('car_batt'); localStorage.removeItem('__rgdelay'); localStorage.__rg='hang'");
  const t0 = Date.now(); await send('Page.navigate', { url: carUrl });
  let hangMs = -1; while (Date.now() - t0 < 12000) { await sleep(250); if (await ev("document.querySelectorAll('.row').length>0 && /Position: browser/.test(document.getElementById('msg').textContent)")) { hangMs = Date.now() - t0; break; } }
  const hangRefresh = await ev("(async()=>{await new Promise(r=>setTimeout(r,4500));document.getElementById('carrefresh').click();await new Promise(r=>setTimeout(r,200));return document.getElementById('carcard').innerText.includes('Refreshing')})()"); // carBusy cleared by the timeout
  console.log(`regress /car hang: list+Position: browser after ${hangMs} ms | refresh works after timeout=${hangRefresh}`);
  const rgHang = hangMs > 0 && hangMs <= 6000 && hangRefresh;
  await ev("localStorage.__rg='low'"); await send('Page.navigate', { url: carUrl }); await sleep(8000);
  await ev("(()=>{const b=document.querySelector('.row .send button');b.click();b.click();b.click()})()"); await sleep(2800);
  const sends = await ev("window.__rgSends"), sendTxt = await ev("document.querySelector('.row .sendst').textContent");
  console.log(`regress triple-click send: POSTs=${sends} status=${sendTxt}`);
  const rgSend = sends === 1 && sendTxt === 'Sent to car';
  await ev("localStorage.__rgdelay='1'"); await send('Page.navigate', { url: carUrl }); await sleep(8000);
  await ev("document.getElementById('segr').click(); document.getElementById('from').value=''; document.getElementById('dest').value='Miami, FL'; document.getElementById('rf').requestSubmit()"); await sleep(1500);
  await ev("document.getElementById('dest').value='Tampa, FL'; document.getElementById('rf').requestSubmit()");
  await sleep(18000);
  const rmsg = await ev("document.getElementById('msg').textContent"), rmi = parseInt((rmsg.match(/(\d+) mi route/) || [])[1]);
  console.log(`regress route race: msg=${JSON.stringify(rmsg)} (Tampa ~85 mi, Miami ~235)`);
  const rgRoute = rmi > 40 && rmi < 130;
  await ev("[...document.querySelectorAll('#list .row button')].filter(b=>b.textContent==='Add stop').slice(0,3).forEach(b=>b.click())"); await sleep(2500);
  await ev("document.querySelector('main').scrollTop=0"); await sleep(500);
  const bb = await ev(`(()=>{const r=id=>{const e=document.getElementById(id),b=e.getBoundingClientRect();return {vis:getComputedStyle(e).display!=='none'&&b.height>0,t:b.top,b:b.bottom,l:b.left,r:b.right}};return {plan:r('plan'),trip:r('trip')}})()`);
  const ovl = bb.plan.t < bb.trip.b && bb.trip.t < bb.plan.b && bb.plan.l < bb.trip.r && bb.trip.l < bb.plan.r;
  console.log('regress layout 1200x800:', JSON.stringify(bb), '| overlap:', ovl);
  fs.writeFileSync('evidence/regress_car_trip.png', Buffer.from((await send('Page.captureScreenshot')).data, 'base64'));
  const rgLayout = bb.plan.vis && bb.trip.vis && !ovl;
  await ev("document.getElementById('carset').open=true"); 
  const setIn = async (k, v) => ev(`(()=>{const i=document.getElementById('${k}');i.value=${JSON.stringify(v)};i.dispatchEvent(new Event('change'))})()`);
  await setIn('car_floor', '0'); await sleep(300);
  const r0 = await ev("localStorage.car_floor + '|' + /at least 0% at each stop/.test(document.getElementById('plan').innerText)");
  await setIn('car_batt', '150'); await sleep(300);
  const hint = await ev("(document.getElementById('hint_car_batt')||{}).textContent + '|' + localStorage.getItem('car_batt')");
  await setIn('car_whmi', '-50'); await sleep(300);
  const hint2 = await ev("!!document.getElementById('hint_car_whmi') + '|' + localStorage.getItem('car_whmi')");
  console.log(`regress settings: reserve0=${r0} batt150 hint=${hint} whmi-50 hint=${hint2}`);
  const rgSet = r0 === 'true' || r0 === '0|true'; 
  const nanOk = !(await ev("/NaN/.test(document.body.innerText)"));
  const setOk = r0 === '0|true' && /enter 0–100/.test(hint) && /\|null$/.test(hint) && hint2 === 'true|null';
  console.log('REGRESS flags: hang=' + rgHang, 'send=' + rgSend, 'route=' + rgRoute, 'layout=' + rgLayout, 'settings=' + setOk, 'noNaN=' + nanOk, '|', rgHang && rgSend && rgRoute && rgLayout && setOk && nanOk ? 'REGRESS OK' : 'REGRESS FAIL');
  await ev("localStorage.removeItem('tesla_pin'); localStorage.removeItem('__rg'); localStorage.removeItem('__rgdelay'); localStorage.removeItem('car_floor'); localStorage.removeItem('car_open')");

  // ---- PRICE: mocked /prices (deterministic) + fixed clock (Mon 21 Dec 2026 12:00). /car and /send stay mocked by the scripts above. ----
  const rowsInfo = () => ev(`[...document.querySelectorAll('.row')].map(r=>({price:r.querySelector('.prc').innerText.replace(/\\n/g,' '),pm:r.querySelector('.pmeta').textContent,ok:r.querySelectorAll('.free.ok').length,bad:r.querySelectorAll('.free.bad').length,ld:r.querySelectorAll('.prc .skel').length}))`);
  await ev("for (const k of ['tesla_pin','show_ccs','sort_mode','car_batt','trip_v1']) localStorage.removeItem(k); localStorage.__pm='slow'; localStorage.__fixdate='12:00'");
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await send('Page.navigate', { url });
  let skel = 0; for (let i = 0; i < 60 && !skel; i++) { await sleep(250); skel = await ev("document.querySelectorAll('.row .prc.ld .skel').length"); }
  console.log('skeleton while /prices pending:', skel);
  await sleep(6000);
  let R = await rowsInfo();
  const live1 = R.find(r => /\$0\.49\/kWh/.test(r.price) && r.ok === 1), live0 = R.find(r => /\$0\.49\/kWh/.test(r.price) && r.bad === 1);
  const posted = R.find(r => /\$0\.39\/kWh/.test(r.price)), tier = R.find(r => /\$0\.30\/kWh/.test(r.price)), permin = R.find(r => /\$0\.37\/min/.test(r.price)), unk = R.find(r => /Price not posted/.test(r.price));
  console.log('price rows:', R.length, '| live:', live1?.price, '|', live0?.price, '| posted:', posted?.price, '| tier:', tier?.price, '| permin:', permin?.price, permin?.pm, '| unknown:', unk?.price);
  const priceFlags = {
    skeleton: skel > 0, rows: R.length > 4,
    live: !!live1 && /live/.test(live1.price) && /checked just now/.test(live1.price) && /1\/1 free/.test(live1.price) && /\$0\.40\/min after 10 min/.test(live1.pm) && /\$0\.50 session fee/.test(live1.pm),
    red: !!live0 && /0\/2 free/.test(live0.price), posted: !!posted && /posted/.test(posted.price) && /checked just now/.test(posted.price),
    tier: !!tier && /peak until 10 pm/.test(tier.price) && /Rates by time of day/.test(tier.pm) && /10 pm–8 am: \$0\.25\/kWh/.test(tier.pm),
    permin: !!permin && /per-minute state/.test(permin.pm), unknown: !!unk && !R.some(r => r.ld),
  };
  const extra = await ev(`(()=>{const mk=(info)=>{const d=document.createElement('div');d.innerHTML='<div class="prc"></div><div class="pmeta"></div>';priceCache.set('zz',info);priceStatus.set('zz','done');paintRow(d,{id:'zz'});return d.querySelector('.prc').textContent+' | '+d.querySelector('.pmeta').textContent};
    const base={ok:true,currency:'USD',idle_fee:null,session_fee:null,fetched_at:new Date().toISOString(),live:null};
    return [mk({...base,source:'posted',price_kwh:0,parking_hr:0.85,tiers:null}),mk({...base,source:'typical',price_kwh:0.56,notes:'app-only; typical national average'})]})()`);
  console.log('parking/typical rows:', JSON.stringify(extra));
  priceFlags.parking = /\$0\.85\/hr parking/.test(extra[0]) && !/0\.00\/kWh/.test(extra[0]); priceFlags.typicalAppOnly = /^~\$0\.56\/kWh typical · price in app$/.test(extra[1].split(' | ')[0].replace(/checked.*$/, ''));
  await ev("window.scrollTo(0,0)"); await sleep(500);
  fs0.writeFileSync('evidence/price_phone.png', Buffer.from((await send('Page.captureScreenshot')).data, 'base64'));
  { // PRICE CHECKED dot: open => POST /prices (mocked); every card = dot checked-real|typical + 'checked' age; summary line; failed mock => red dots + 'N failed'
    const CK = `(()=>{const rs=[...document.querySelectorAll('.row')];return {n:rs.length,posts:(window.__pbodies||[]).length,dots:rs.filter(r=>r.querySelector('.prc > .pd.ok,.prc > .pd.typ')).length,ok:rs.filter(r=>r.querySelector('.prc > .pd.ok')).length,typ:rs.filter(r=>r.querySelector('.prc > .pd.typ')).length,red:rs.filter(r=>r.querySelector('.prc > .pd.fail')).length,age:rs.filter(r=>/^checked (just now|\\d+ min ago)/.test((r.querySelector('.prc > .age')||{}).textContent||'')).length,titled:rs.filter(r=>/^Price checked/.test((r.querySelector('.prc > .pd')||{}).title||'')).length,w:(()=>{const d=document.querySelector('.row .prc > .pd');return d?getComputedStyle(d).width+'/'+getComputedStyle(d).height:''})(),sum:(document.getElementById('psum')||{}).textContent||''}})()`;
    const A = await ev(CK); console.log('checked dots:', JSON.stringify(A));
    priceFlags.chkOpen = A.posts >= 1 && A.n > 4 && A.dots === A.n && A.age === A.n && A.titled === A.n && A.w === '7px/7px' && A.ok > 0 && A.typ > 0
      && A.sum === `Prices checked just now · ${A.ok} live · ${A.typ} typical`;
    await ev("localStorage.__pm='fail'"); await send('Page.navigate', { url }); await sleep(4000);
    const B = await ev(CK); console.log('failed dots:', JSON.stringify(B));
    priceFlags.chkFail = B.posts >= 1 && B.n > 4 && B.red === B.n && B.dots === 0 && B.sum === `Prices not checked · ${B.n} failed`;
    await ev("localStorage.__pm='slow'");
  }
  await ev("localStorage.__fixdate='23:30'"); await send('Page.navigate', { url }); await sleep(9500);
  R = await rowsInfo(); const tier2 = R.find(r => /Rates by time of day/.test(r.pm));
  console.log('tier @23:30:', tier2?.price); priceFlags.tier2330 = !!tier2 && /\$0\.25\/kWh/.test(tier2.price) && /off-peak until 8 am/.test(tier2.price);
  await ev("localStorage.__fixdate='12:00'");
  await send('Page.navigate', { url }); await sleep(9500);
  await ev("document.getElementById('sortp').click()"); await sleep(800);
  R = await rowsInfo(); const key = r => { const m = r.price.match(/\$(\d\.\d\d)\/(kWh|min)/); return m ? (m[2] === 'min' ? 1000 : 0) + +m[1] : Infinity; };
  const keys = R.map(key), sortedOk = keys.every((k, i) => !i || k >= keys[i - 1]), lastUnk = /Price not posted/.test(R[R.length - 1].price) && /\$0\.30/.test(R[0].price);
  console.log('sort by price:', R.slice(0, 3).map(r => r.price.split(' ')[0]).join(' '), '...', R.slice(-2).map(r => r.price.split(' ')[0]).join(' '), '| stored:', await ev("localStorage.sort_mode"));
  priceFlags.sort = sortedOk && lastUnk && (await ev("localStorage.sort_mode")) === 'price';
  await send('Page.navigate', { url }); await sleep(9500);
  priceFlags.sortPersist = (await ev("document.getElementById('sortp').classList.contains('on')")) && key((await rowsInfo())[0]) === 0.30;
  await ev("document.getElementById('sortd').click()"); await sleep(500);
  priceFlags.sortBack = (await ev("localStorage.sort_mode")) === 'distance';
  await ev("localStorage.__pm='fail'"); await send('Page.navigate', { url }); await sleep(9500);
  R = await rowsInfo(); priceFlags.fail = R.length > 4 && R.every(r => /Price unknown/.test(r.price)) && !/rror/.test(await ev("document.getElementById('msg').textContent"));
  await ev("localStorage.__pm='mock'");
  console.log('PRICE flags:', JSON.stringify(priceFlags));
  console.log(Object.values(priceFlags).every(Boolean) ? 'PRICE OK' : 'PRICE FAIL ' + Object.entries(priceFlags).filter(([, v]) => !v).map(([k]) => k).join(','));

  // ---- plan cost (single route) + 2-leg trip Orlando -> Tampa -> Orlando ----
  await ev("localStorage.tesla_pin='000000'; localStorage.car_batt='30'; localStorage.car_open='0'");
  await send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 800, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url }); await sleep(7000);
  await ev("document.getElementById('segr').click(); document.getElementById('from').value='Orlando, FL'; document.getElementById('dest').value='Tampa, FL'; document.getElementById('rf').requestSubmit()");
  await sleep(17000);
  const pc = await ev("document.getElementById('plan').innerText"), nst = await ev("document.querySelectorAll('#plan .pstop .pname').length");
  console.log('plan cost text:', JSON.stringify(pc.slice(0, 700)));
  const costFlags = { stops: nst >= 1, arrive: /Arrives \d{1,2}:\d\d (am|pm)/.test(pc) && /Arrive \d+% → Charge to \d+%/.test(pc), perStop: /Charge to \d+% · \d+ min/.test(pc) && !/\d+ min → \d+%/.test(pc) && /\$\d+\.\d\d\/(kWh|min)|Price (not posted|unknown)|Pricing…/.test(pc) && /\$\d+\.\d\d\/(kWh|min) · \$\d+\.\d\d|Recommended · —|Recommended · \$\d+\.\d\d/.test(pc), total: /Total (\d+ h \d\d min|\d+ min) · \d+ mi · \d+ charging stops? · \d+ kWh · (\$\d+\+?|Cost unknown)/.test(await ev("document.getElementById('plantotals').innerText")), single: (await ev("document.getElementById('tripsum').style.display")) === 'none' };
  console.log('plan cost flags:', JSON.stringify(costFlags));
  await ev("document.getElementById('addleg').click(); document.querySelector('#legs input').value='Orlando, FL'; document.getElementById('rf').requestSubmit()");
  let tripUp = false; for (let i = 0; i < 70 && !tripUp; i++) { await sleep(1000); tripUp = await ev("document.querySelectorAll('#tripsum .tleg').length===2"); }
  await sleep(5000);
  await ev("document.querySelector('#tripsum .ovn').click()"); await sleep(800);   // overnight in Tampa: leg 2 starts at 80%
  const ts = await ev("document.getElementById('tripsum').innerText"), pl2 = await ev("document.getElementById('plan').innerText");
  console.log('trip summary:', JSON.stringify(ts)); console.log('trip plan:', JSON.stringify(pl2.slice(0, 600)));
  const tm = parseInt((ts.match(/Total: (\d+) mi/) || [])[1]);
  const tripFlags = { twoLegs: tripUp, miles: tm >= 140 && tm <= 210, names: /1\. Orlando → Tampa/.test(ts) && /2\. Tampa → Orlando/.test(ts), cost: /Charging cost \$\d+ \(\d+ stops?, \d+ kWh\)/.test(ts) && /\d+ charge stops?/.test(ts) && /\d+h \d\dm drive/.test(ts),
    planLegs: /Leg 1 destination\s+Tampa/i.test(pl2) && /Destination\s+Orlando/i.test(pl2), saved: (await ev("localStorage.getItem('trip_v1')")) !== null, rows: (await ev("document.querySelectorAll('.row').length")) > 0 };
  await ev("window.__sent=[]"); const sn0 = await ev("window.__rgSends"); const lab0 = await ev("document.getElementById('tripsend').textContent");
  await ev("document.getElementById('tripsend').click()"); await sleep(3000);
  const sent1 = Array(await ev("window.__rgSends") - sn0).fill(1),   // outermost REGRESS mock swallows /send and counts it (never reaches the network)
     lab1 = await ev("document.getElementById('tripsend').textContent");
  console.log('trip send:', lab0, '->', JSON.stringify(sent1), '| now:', lab1);
  tripFlags.send = sent1.length === 1 && /Send (next stop|destination) to car/.test(lab0);
  tripFlags.overnight = (await ev("JSON.parse(localStorage.trip_v1).ov[0]")) === true && /Tampa → Orlando\n\d+ mi · [^\n]*(no stops|\d+ stops?)/.test(ts) && !/no feasible plan/.test(ts) && !/NaN/.test(await ev("document.getElementById('tripsum').innerText"));
  await send('Page.navigate', { url }); await sleep(3500);
  tripFlags.restored = (await ev("document.getElementById('dest').value + '|' + document.querySelector('#legs input')?.value")) === 'Tampa, FL|Orlando, FL';
  await ev("document.getElementById('cleartrip').click()"); await sleep(500);
  tripFlags.cleared = (await ev("localStorage.getItem('trip_v1')")) === null && (await ev("document.querySelectorAll('#legs input').length")) === 0;
  await send('Page.navigate', { url: url + '?car=1' }); await sleep(6000);
  await ev("document.getElementById('segr').click(); document.getElementById('from').value='Orlando, FL'; document.getElementById('dest').value='Tampa, FL'; document.getElementById('addleg').click(); document.querySelector('#legs input').value='Orlando, FL'; document.getElementById('rf').requestSubmit(); document.activeElement.blur()");
  let up2 = false; for (let i = 0; i < 70 && !up2; i++) { await sleep(1000); up2 = await ev("document.querySelectorAll('#tripsum .tleg').length===2"); } await sleep(5000); await ev("document.querySelector('#tripsum .ovn').click()"); await sleep(800);
  await ev("document.documentElement.style.scrollBehavior='auto'; window.scrollTo(0,0); document.scrollingElement.scrollTop=0; document.querySelector('main').scrollTop=0"); await sleep(1200);
  fs0.writeFileSync('evidence/trip_car.png', Buffer.from((await send('Page.captureScreenshot')).data, 'base64'));
  tripFlags.carMode = up2 && (await ev("document.body.classList.contains('car')"));
  console.log('TRIP flags:', JSON.stringify(tripFlags), '| plan-cost flags ok:', Object.values(costFlags).every(Boolean));
  console.log(Object.values(tripFlags).every(Boolean) && Object.values(costFlags).every(Boolean) ? 'TRIP OK' : 'TRIP FAIL ' + [...Object.entries(tripFlags), ...Object.entries(costFlags).map(([k, v]) => ['cost.' + k, v])].filter(([, v]) => !v).map(([k]) => k).join(','));
  // ---- TRUST: planner v2 with mocked /prices status + mocked /status (every i%7==3 station is unverified) ----
  await ev("localStorage.tesla_pin='000000'; localStorage.car_batt='30'; localStorage.car_open='1'; localStorage.__pm='mock'; localStorage.__fixdate='12:00'; localStorage.removeItem('__stm')");
  await send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 800, deviceScaleFactor: 1, mobile: false });
  const goRoute = async (u) => { await send('Page.navigate', { url: u }); await sleep(6500);
    await ev("document.getElementById('segr').click(); document.getElementById('from').value='Orlando, FL'; document.getElementById('dest').value='Tampa, FL'; document.getElementById('rf').requestSubmit(); document.activeElement.blur()"); await sleep(17000); };
  await goRoute(url);
  const tr = await ev(`(()=>({stops:[...document.querySelectorAll('#plan .pstop:not(.verif):not(.gap) .pname')].length, planPills:[...document.querySelectorAll('#plan .pstop .spill')].map(e=>e.className+'|'+e.textContent),
    listUnv:[...document.querySelectorAll('.row .spill.unv')].length, listPills:[...document.querySelectorAll('.row .spill')].length, gap:!!document.querySelector('#plan .gap'),
    detour:/detour \\d+\\.\\d mi|on route/.test(document.getElementById('plan').innerText), unvStops:[...document.querySelectorAll('#plan .unvstop')].length}))()`);
  console.log('TRUST plan:', JSON.stringify(tr));
  const trustOnly = tr.stops >= 1 && tr.unvStops === 0 && tr.planPills.length >= 1 && tr.planPills.every(x => !/unv/.test(x.split('|')[0])) && tr.planPills.every(x => /Online|Verified/.test(x.split('|')[1])) && tr.detour;
  const unvTag = tr.listUnv >= 1 && await ev("[...document.querySelectorAll('.row .spill.unv')].every(e=>e.textContent==='unverified')");
  // Re-check on a plan stop: pill updates to the mocked 3/4 free, button disabled for 30 s
  await ev("window.__sreq=[]; document.querySelector('#plan .pstop .rck').click()"); await sleep(1500);
  const rc = await ev(`(()=>{const p=document.querySelector('#plan .pstop .spill'),b=document.querySelector('#plan .pstop .rck');return {req:(window.__sreq||[]).length,url:(window.__sreq||[])[0]||'',pill:p&&p.textContent,dis:b&&b.disabled}})()`);
  console.log('TRUST re-check:', JSON.stringify(rc));
  const rcOk = rc.req === 1 && /network=/.test(rc.url) && /id=/.test(rc.url) && /afdc_status=/.test(rc.url) && /dc_count=/.test(rc.url) && /Online · 3 free/.test(rc.pill) && rc.dis === true;
  // Offline re-check -> banner + Replan removes the stop
  await goRoute(url);
  const before = await ev("[...document.querySelectorAll('#plan .pstop:not(.verif):not(.gap) .pname')].map(e=>e.textContent).join('|')");
  await ev("localStorage.__stm='offline'; document.querySelector('#plan .pstop .rck').click()"); await sleep(1800);
  const ban = await ev(`(()=>{const b=document.getElementById('offban');return b?b.innerText:''})()`);
  console.log('TRUST banner:', JSON.stringify(ban), '| before:', before);
  const banOk = /Stop 1 went offline/.test(ban) && !!(await ev("document.getElementById('replan')"));
  await ev("document.getElementById('replan').click()"); await sleep(1500);
  const after = await ev("[...document.querySelectorAll('#plan .pstop:not(.verif):not(.gap) .pname')].map(e=>e.textContent).join('|')");
  const gone = !(await ev("document.getElementById('offban')")), replanOk = gone && after !== before;
  console.log('TRUST replan:', JSON.stringify(after), gone);
  console.log(`TRUST flags: trustOnly=${trustOnly} unvTag=${unvTag} recheck=${rcOk} banner=${banOk} replan=${replanOk} |`, trustOnly && unvTag && rcOk && banOk && replanOk ? 'TRUST OK' : 'TRUST FAIL');
  { // round-2 #2: a stop that loses trust on re-check is NOT silently swapped: banner + Replan, stop stays until the user decides
    await goRoute(url); const b4 = await ev("[...document.querySelectorAll('#plan .pstop .pname')].map(e=>e.textContent).join('|')");
    await ev("localStorage.__stm='untrusted'; document.querySelector('#plan .pstop .rck').click()"); await sleep(1800);
    const bn2 = await ev("(document.getElementById('offban')||{innerText:''}).innerText"), kept = await ev("[...document.querySelectorAll('#plan .pstop .pname')].map(e=>e.textContent).join('|')");
    console.log('TRUST2:', JSON.stringify(bn2), b4 === kept ? 'stop kept' : 'STOP CHANGED');
    console.log(/Stop 1 is no longer verified/.test(bn2) && b4 === kept ? 'TRUST2 OK' : 'TRUST2 FAIL');
  }
  await ev("localStorage.removeItem('__stm')");
  { // precondition hint + one-shot banner: put the (mock) car ~8 mi from stop 1 -> ETA <= 20 min
    await goRoute(url);
    const hint = await ev("/about 15 minutes before arrival/.test(document.getElementById('plan').innerText)");
    const far = await ev("document.getElementById('precond')===null");
    await ev("(()=>{const c=planNow[0],s=c.s;carData={lat:s.latitude+0.1,lon:s.longitude,gps_ts:Date.now(),ok:true};renderPlan()})()"); await sleep(500);
    const bt = await ev("(document.getElementById('precond')||{innerText:''}).innerText");
    await ev("document.getElementById('precond').querySelector('.sec').click()"); await sleep(400);
    const once = await ev("document.getElementById('precond')===null");
    console.log('PRECOND:', hint, far, JSON.stringify(bt), once, '|', hint && /Stop 1 is about \d+ min away\. Send it to the car now\./.test(bt) && once ? 'PRECOND OK' : 'PRECOND FAIL');
    await ev("carData=null");
  }

  // ---- ADV: Advanced disclosure, plan_adv_v1 persistence, Max detour 0.5 drops the off-route candidates ----
  await send('Page.navigate', { url: url + '?car=1' }); await sleep(6000);
  await ev("document.getElementById('carset').open=true; document.getElementById('planadv').open=true"); await sleep(500);
  const closedDefault = !(await ev("(()=>{localStorage.removeItem('adv_open');return false})()"));
  const cands = "[{id:'near',mile:125,off:2,kw:150,trusted:true},{id:'far',mile:135,off:4,kw:150,trusted:true}]";
  const dflt = await ev(`(()=>{const q=pickStops({miles:200,soc:80},${cands},{...planOpts(),whPerMi:300,kwh:75});return q.stops.map(s=>s.id).join(',')+'|'+q.feasible})()`);
  await ev("(()=>{const i=document.getElementById('adv_maxDetour');i.value='0.5';i.dispatchEvent(new Event('change'))})()"); await sleep(600);
  await ev("document.getElementById('planadv').open=true"); 
  const adv = await ev(`(()=>{const q=pickStops({miles:200,soc:80},${cands},{...planOpts(),whPerMi:300,kwh:75});return {stops:q.stops.map(s=>s.id).join(','),feasible:q.feasible,ls:JSON.parse(localStorage.plan_adv_v1||'{}'),inp:document.getElementById('adv_maxDetour').value,
    h:Math.min(...[...document.querySelectorAll('#planadv input,#planadv button,#planadv label')].filter(e=>e.getClientRects().length).map(e=>e.getBoundingClientRect().height)),tv:+document.getElementById('adv_timeValue').value,pri:document.querySelectorAll('#adv_priority').length}})()`);
  console.log('ADV default:', dflt, '| 0.5:', JSON.stringify(adv));
  await ev("document.getElementById('adv_reset').click()"); await sleep(500);
  const reset = await ev("(localStorage.plan_adv_v1||'null')+'|'+planOpts().maxDetour");
  console.log('ADV reset:', reset);
  console.log(`ADV flags: dflt=${dflt.startsWith('near')} removed=${adv.stops === '' && adv.feasible === false} stored=${adv.ls.maxDetour === 0.5} reset=${/^null\|3$/.test(reset)} carH=${adv.h} tv=${adv.tv} pri=${adv.pri} |`,
    dflt.startsWith('near') && adv.stops === '' && adv.feasible === false && adv.ls.maxDetour === 0.5 && /^null\|3$/.test(reset) && adv.h >= 56 && adv.tv === 15 && adv.pri === 0 ? 'ADV OK' : 'ADV FAIL');
  // evidence screenshots: 2-stop route (phone), car mode
  await ev("localStorage.car_batt='45'; localStorage.removeItem('plan_adv_v1'); localStorage.removeItem('trip_v1')"); // TRIP leaves a saved Orlando->Tampa->Orlando trip whose extra leg would turn Orlando->Miami into a 2-leg trip
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await send('Page.navigate', { url }); await sleep(6000);
  await ev("document.getElementById('segr').click(); document.getElementById('from').value='Orlando, FL'; document.getElementById('dest').value='Miami, FL'; document.getElementById('rf').requestSubmit(); document.activeElement.blur()"); await sleep(18000);
  console.log('plan2 phone stops:', await ev("document.querySelectorAll('#plan .pstop:not(.verif):not(.gap) .pname').length"));
  await ev("document.getElementById('carset').open=false; document.getElementById('plan').scrollIntoView()"); await sleep(1200);
  { const b = Buffer.from((await send('Page.captureScreenshot')).data, 'base64'); fs0.writeFileSync('evidence/timeline_phone.png', b); fs0.writeFileSync('evidence/polish_phone.png', b); }
  await send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 800, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: url + '?car=1' }); await sleep(6000);
  await ev("document.getElementById('segr').click(); document.getElementById('from').value='Orlando, FL'; document.getElementById('dest').value='Miami, FL'; document.getElementById('rf').requestSubmit(); document.activeElement.blur()"); await sleep(18000);
  await ev("document.documentElement.style.scrollBehavior='auto'; window.scrollTo(0,0); document.querySelector('main').scrollTop=0"); await sleep(1000);
  { const b = Buffer.from((await send('Page.captureScreenshot')).data, 'base64'); fs0.writeFileSync('evidence/timeline_car.png', b); fs0.writeFileSync('evidence/polish_car.png', b); }
  // ---- TL: timeline structure, one pill per stop, per-row Send posts once (mocked), numbered map markers, tap a row -> map moves ----
  const tl = await ev(`(()=>({stops:document.querySelectorAll('#plan .tl-row.pstop').length,rows:document.querySelectorAll('#plan .tl-row').length,dest:document.querySelectorAll('#plan .tl-row.tl-dest').length,
    pills:[...document.querySelectorAll('#plan .tl-row.pstop')].map(r=>r.querySelectorAll('.spill:not(.nobk)').length).join(''),chips:document.querySelectorAll('#plan .tl-chip').length,sends:document.querySelectorAll('#plan .tl-send').length,
    totals:(document.getElementById('plantotals')||{}).innerText||'',markers:document.querySelectorAll('.stop-marker').length,dpin:document.querySelectorAll('.dest-pin').length,carBig:document.querySelector('.stop-marker')&&document.querySelector('.stop-marker').getBoundingClientRect().width,
    odd:/@|~/.test([...document.querySelectorAll('#plan .tl-sub,#plan .tl-note,#plan .tl-chip,#plan .tl-cost,#plan #plantotals')].map(e=>e.innerText).join(' ')),notes:document.querySelectorAll('#plan .tl-note').length,perStopNote:(document.getElementById('plan').innerText.match(/Send to car/g)||[]).length}))()`);
  console.log('TL:', JSON.stringify(tl));
  const c0 = JSON.parse(await ev("JSON.stringify(map.getCenter())")); await ev("document.querySelectorAll('#plan .tl-row.pstop')[0].click()"); await sleep(1500);
  const c1 = JSON.parse(await ev("JSON.stringify(map.getCenter())")), onMk = await ev("document.querySelectorAll('.stop-marker.on').length");
  const sn = await ev("window.__rgSends||0"); await ev("document.querySelector('#plan .tl-send.next').click()"); await sleep(3000);
  const sn2 = await ev("window.__rgSends||0"), sentTxt = await ev("[...document.querySelectorAll('#plan .tl-sent')].map(e=>e.textContent).join('|')"), nextKey = await ev("(document.querySelector('#plan .tl-send.next')||{dataset:{}}).dataset.key");
  await ev("document.querySelector('#plan .tl-row.tl-dest .tl-send').click()"); await sleep(3000);
  const sn3 = await ev("window.__rgSends||0"), sent2 = await ev("document.querySelectorAll('#plan .tl-sent').length");
  const tlFlags = { rows: tl.stops >= 1 && tl.dest >= 1 && tl.rows === tl.stops + tl.dest, pill1: tl.pills === '1'.repeat(tl.stops), chips: tl.chips === tl.stops, sends: tl.sends === tl.rows, totals: /^Total .* · \d+ mi · \d+ charging stops? · \d+ kWh · /.test(tl.totals),
    markers: tl.markers === tl.stops && tl.dpin === tl.dest, copy: !tl.odd && tl.perStopNote === 0 && tl.notes === 3, pan: c0.lat !== c1.lat || c0.lng !== c1.lng, hl: onMk === 1, send1: sn2 - sn === 1 && /^✓ Sent \d{1,2}:\d\d (am|pm)$/.test(sentTxt) && !!nextKey && nextKey !== '0:' + (await ev("planNow[0].id")), sendDest: sn3 - sn2 === 1 && sent2 === 2 };
  console.log('TL flags:', JSON.stringify(tlFlags), '| center', JSON.stringify(c0), '->', JSON.stringify(c1), '| sent:', sentTxt, '| next:', nextKey);
  console.log(Object.values(tlFlags).every(Boolean) ? 'TL OK' : 'TL FAIL ' + Object.entries(tlFlags).filter(([, v]) => !v).map(([k]) => k).join(','));

  // ---- SWAP: row overflow lists up to 3 alternatives; choosing one replaces that stop and re-plans the rest ----
  await ev("window.confirm=()=>true"); // stop 1 was sent in TL: swapping it now asks first
  const id0 = await ev("planNow[0].id"); await ev("document.querySelector('#plan .tl-row.pstop .tl-alt').click()"); await sleep(600);
  const opts = await ev("[...document.querySelectorAll('#plan .tl-opt')].map(o=>o.dataset.id+'|'+o.innerText.replace(/\\n/g,' / '))"), nOpt = opts.length;
  if (nOpt) await ev("document.querySelector('#plan .tl-opt').click()"); await sleep(1200);
  const id1 = await ev("planNow[0].id"), nAfter = await ev("document.querySelectorAll('#plan .tl-row').length"), rowsOk = await ev("document.querySelectorAll('#plan .tl-row.pstop').length+document.querySelectorAll('#plan .tl-row.tl-dest').length===document.querySelectorAll('#plan .tl-row').length&&document.querySelectorAll('.stop-marker').length===document.querySelectorAll('#plan .tl-row.pstop').length");
  const swapFlags = { opts: nOpt >= 1 && nOpt <= 3 && opts.every(o => /detour|on route/.test(o) && /free/.test(o) && /\$|price unknown/.test(o)), replaced: nOpt >= 1 && String(id1) === opts[0].split('|')[0] && id1 !== id0, consistent: rowsOk, closed: (await ev("document.querySelectorAll('#plan .tl-opt').length")) === 0 };
  console.log('SWAP:', JSON.stringify(opts), id0, '->', id1, JSON.stringify(swapFlags));
  console.log(Object.values(swapFlags).every(Boolean) ? 'SWAP OK' : 'SWAP FAIL ' + Object.entries(swapFlags).filter(([, v]) => !v).map(([k]) => k).join(','));

  // ---- ROUND-3 fixes + READY + LEARN + OFFLINE (all mocked; /car and /send never leave the page) ----
  await ev("['plan_v1','__stm','__stest','trip_v1'].forEach(k=>localStorage.removeItem(k)); localStorage.car_batt='30'"); // the TRIP test leaves a saved 2-leg trip: start from a single route
  const r3 = {};
  { // 1 precondition banner Send posts exactly once with that stop; 2 no double send across a re-render
    await goRoute(url); await ev("window.__rgBodies=[]; window.__rgSends=0");
    await ev("(()=>{const s=planNow[0].s;carData={lat:s.latitude+0.1,lon:s.longitude,gps_ts:Date.now(),ok:true};precondShown.clear();renderPlan()})()"); await sleep(500);
    await ev("document.getElementById('precondsend').click()"); await sleep(300);
    await ev("renderPlan(); document.querySelector('#plan .tl-send[data-sid]').click(); renderPlan(); document.querySelector('#plan .tl-send[data-sid]').click()"); await sleep(2300);
    const nm = await ev("planNow[0].name"), bodies = await ev("window.__rgBodies");
    r3.precondSend = bodies.length === 1 && bodies[0].startsWith(nm); r3.noDouble = (await ev("window.__rgSends")) === 1;
    r3.focus = await ev("(document.activeElement.id||'').startsWith('tl_')"); r3.live = /Sent to car/.test(await ev("document.getElementById('live').textContent"));
    r3.labels = await ev("new Set([...document.querySelectorAll('#plan .rck')].map(b=>b.getAttribute('aria-label'))).size === document.querySelectorAll('#plan .rck').length && /^Re-check stop 1$/.test(document.querySelector('#plan .rck').getAttribute('aria-label'))");
    await ev("carData=null");
  }
  { // 3 stepper floor keeps later stops + destination; 8 swapping a sent stop confirms
    await goRoute(url); const b4 = await ev("({n:planNow.length,dest:!!document.querySelector('#plan .tl-dest'),tot:(document.getElementById('plantotals')||{}).innerText})");
    await ev("document.querySelector('#plan .tl-chip').click()"); await sleep(300);
    for (let i = 0; i < 40; i++) await ev("(()=>{const b=document.querySelector('#plan .tl-step button');if(b&&!b.disabled)b.click()})()"), await sleep(60);
    const af = await ev("({n:planNow.length,dest:!!document.querySelector('#plan .tl-dest'),tot:document.getElementById('plantotals')&&document.getElementById('plantotals').innerText,hint:/Minimum for the next stop/.test(document.getElementById('plan').innerText),gap:!!document.querySelector('#plan .gap')})");
    console.log('STEPPER:', JSON.stringify(b4), JSON.stringify(af), await ev("Object.keys(localStorage).join(',')+'|'+document.getElementById('plan').innerText.replace(/\\n/g,' / ').slice(0,700)"));
    r3.stepper = af.n === b4.n && af.dest && !af.gap && !!af.tot && af.hint;
    await goRoute(url); await ev("window.__confirms=[]; window.confirm=m=>{window.__confirms.push(m);return false}; localStorage.__x=1");
    await ev("document.querySelector('#plan .tl-send[data-sid]').click()"); await sleep(2000);
    const idS = await ev("planNow[0].id"); await ev("document.querySelector('#plan .tl-row.pstop .tl-alt').click()"); await sleep(400);
    if (await ev("!!document.querySelector('#plan .tl-opt')")) await ev("document.querySelector('#plan .tl-opt').click()"); await sleep(600);
    r3.swapConfirm = (await ev("window.__confirms.length")) === 1 && /already sent\. Replace it\?/.test(await ev("window.__confirms[0]")) && (await ev("planNow[0].id")) === idS;
  }
  { // 4 reload restores the saved plan (pill, sent marks) | 5 offline then online re-check clears the banner | 6 Advanced inline hint
    await goRoute(url); await ev("document.querySelector('#plan .tl-send[data-sid]').click()"); await sleep(2000);
    const key = await ev("Object.keys(JSON.parse(localStorage.plan_v1).sent)[0]"), saved = await ev("JSON.parse(localStorage.plan_v1).items.filter(x=>x.kind==='stop').length");
    await send('Page.navigate', { url }); await sleep(4000);
    const rs = await ev("({pill:/Plan restored · re-verify/.test(document.getElementById('plan').innerText),n:document.querySelectorAll('#plan .tl-row.pstop').length,sent:document.querySelectorAll('#plan .tl-sent').length,dest:!!document.querySelector('#plan .tl-dest')})");
    console.log('RESTORE:', key, saved, JSON.stringify(rs));
    r3.restore = !!key && rs.pill && rs.n === saved && rs.sent >= 1 && rs.dest;
    await goRoute(url); await ev("localStorage.__stm='offline'; document.querySelector('#plan .rck').click()"); await sleep(1800);
    const banUp = await ev("!!document.getElementById('offban')"); await ev("localStorage.removeItem('__stm'); document.querySelector('#plan .rck').click()"); await sleep(1800);
    const rcLk = await ev("rcUntil.clear(); renderPlan(); 1"); await ev("document.querySelector('#plan .rck').click()"); await sleep(1500);
    r3.stickyOffline = banUp && !(await ev("!!document.getElementById('offban')")); console.log('STICKY:', banUp);
    await ev("document.getElementById('planadv').open=true; renderPlan()"); await sleep(300);
    await ev("(()=>{const i=document.querySelector('#planadv input');i.value='999';i.dispatchEvent(new Event('change'))})()"); await sleep(400);
    r3.advHint = await ev("/enter .*0.*50|enter .*0.*1000/.test((document.querySelector('#planadv .hint')||{textContent:''}).textContent) && document.querySelector('#planadv input').getAttribute('aria-invalid')==='true'");
    await ev("localStorage.removeItem('plan_adv_v1')");
  }
  console.log('ROUND3 flags:', JSON.stringify(r3)); console.log(Object.values(r3).every(Boolean) ? 'ROUND3 OK' : 'ROUND3 FAIL ' + Object.entries(r3).filter(([, v]) => !v).map(([k]) => k).join(','));
  { // READY: pre-trip line = selftest + status of every planned stop (one stop offline -> n-1 of n + its name); Orlando -> Miami needs several stops
    await ev("localStorage.removeItem('plan_v1'); localStorage.car_batt='25'");
    await send('Page.navigate', { url }); await sleep(6500);
    await ev("document.getElementById('segr').click(); document.getElementById('from').value='Orlando, FL'; document.getElementById('dest').value='Miami, FL'; document.getElementById('rf').requestSubmit(); document.activeElement.blur()"); await sleep(20000);
    const n = await ev("planNow.length"), id1 = await ev("planNow[Math.min(1,planNow.length-1)].id"), nm1 = await ev("displayName(planNow[Math.min(1,planNow.length-1)].name, String(planNow[Math.min(1,planNow.length-1)].s.ev_network||'').replace(/ network$/i,''))");
    const good = await ev("document.getElementById('ready')&&document.getElementById('ready').innerText");
    await ev("localStorage.__stm='offline:" + "'+priceQuery(planNow[Math.min(1,planNow.length-1)].s).id; preSig=''; renderPlan()"); await sleep(3000);
    const bad = await ev("(document.getElementById('ready')||{innerText:''}).innerText"), dot = await ev("document.querySelector('#ready .rdot').className");
    let pill2 = await ev("(()=>{const r=document.querySelectorAll('#plan .tl-row.pstop')[1];return r?r.querySelector('.spill:not(.nobk)').textContent:''})()");
    await ev("(()=>{const cs=document.getElementById('carset');if(cs)cs.open=false;document.documentElement.style.scrollBehavior='auto';document.getElementById('plan').scrollIntoView({block:'start'})})()"); await sleep(800);
    fs0.writeFileSync('evidence/ready_car.png', Buffer.from((await send('Page.captureScreenshot')).data, 'base64'));
    await ev("document.querySelector('#ready .rdl').click()"); await sleep(500);
    const fk = await ev("document.activeElement.id");
    console.log('READY:', n, JSON.stringify(good), '->', JSON.stringify(bad), dot, fk);
    await ev("localStorage.__stest='fail'; localStorage.removeItem('__stm'); preSig=''; renderPlan()"); await sleep(2500);
    const carBad = await ev("(document.getElementById('ready')||{innerText:''}).innerText + '|' + (document.querySelector('#ready a')||{}).href");
    await ev("localStorage.removeItem('__stest')");
    const clean = s => !/^\W*·/.test(s) && !/·\s*$/.test(s) && !/·\s*·/.test(s) && !/Check:/.test(s);   // no stray / doubled separators
    const okR = n >= 2 && /^(Ready|Check)\b/.test(good || '') && clean(good) && /car link OK/.test(good) && new RegExp(`${n} of ${n} stops verified`).test(good) && new RegExp(`Stop 2 · .* not verified.*${n - 1} of ${n} stops verified`, 's').test(bad) && clean(bad) && bad.includes(nm1.slice(0, 12)) && /warn|bad/.test(dot) && /^tl_/.test(fk) && /car link needs attention/.test(carBad) && /RUNBOOK\.md/.test(carBad) && /Offline/.test(pill2) && !/Online/.test(pill2);   // pill and readiness agree (single source of truth)
    console.log(okR ? 'READY OK' : 'READY FAIL ' + JSON.stringify({n, good, bad, dot, fk, carBad, pill2}));
  }
  { // TRIPMODE: /trip mocked by a fetch override (never reaches the Worker); /car and /send are not called by trip mode at all
    await ev(`(()=>{if(window.__tmWrapped)return;window.__tmWrapped=1;window.__tmReq=[];window.__tmSt=null;window.__tmReal=0;const f=window.fetch;window.fetch=function(u,o){const s=String(u);
      if(/workers\\.dev\\/trip/.test(s)){const m=(o&&o.method)||'GET',b=o&&o.body?JSON.parse(o.body):null;window.__tmReq.push({u:s.replace(/^.*workers\\.dev/,''),m,pin:!!(o&&o.headers&&o.headers['x-pin']),b});
        if(/\\/trip\\/start$/.test(s)&&b){window.__tmSt={ok:true,active:true,started_at:1,current_index:0,mode:'parked',asleep:false,auto_send:b.auto_send,car:null,last_event:'Trip started',stops:b.stops.map(x=>({...x,status:'pending',sent_at:null})),destination:{...b.destination,status:'pending',sent_at:null},log:[]}}
        if(/\\/trip\\/stop$/.test(s)&&window.__tmSt){window.__tmSt={...window.__tmSt,active:false,last_event:'Trip ended by you',ended_at:2}}
        return Promise.resolve(new Response(JSON.stringify(window.__tmSt||{ok:true,active:false}),{status:200,headers:{'content-type':'application/json'}}))}
      if(/workers\\.dev\\/(car|send)/.test(s))window.__tmReal++;return f.apply(this,arguments)}})()`);
    fs0.mkdirSync('evidence/tripmode', { recursive: true });
    const shots = async (tag) => { const pl = "document.documentElement.style.scrollBehavior='auto';(document.getElementById('tripmode')||document.getElementById('plan')).scrollIntoView({block:'center'})";
      await ev(pl); await sleep(500); fs0.writeFileSync(`evidence/tripmode/${tag}.png`, Buffer.from((await send('Page.captureScreenshot')).data, 'base64')); };
    const T = {};
    await ev("localStorage.removeItem('trip_on'); localStorage.tesla_pin='000000'; localStorage.car_batt='25'; tm.data=null; tm.sig=''; preSig=''; renderPlan()"); await sleep(1500);
    T.btn = await ev(`(()=>{const b=document.getElementById('tripstart');return b?{t:b.textContent,dis:b.disabled,h:Math.round(b.getBoundingClientRect().height),w:Math.round(b.getBoundingClientRect().width)}:null})()`);
    T.manual = await ev(`({send:document.querySelectorAll('#plan .tl-send, #plan .tl-sent').length,replan:!!document.getElementById('plansend')||document.querySelectorAll('#plan .tl-send').length>0,rck:document.querySelectorAll('#plan .rck').length>0,adjust:!!document.getElementById('planadjust')})`);
    await ev("localStorage.removeItem('tesla_pin'); syncPin(); preSig=''; renderPlan()"); await sleep(600);
    T.nopin = await ev(`(()=>{const b=document.getElementById('tripstart');return {dis:b&&b.disabled,hint:(document.getElementById('triphint')||{}).textContent}})()`);
    await ev("localStorage.tesla_pin='000000'; syncPin(); preSig=''; renderPlan()"); await sleep(600);
    await ev("document.getElementById('tripstart').click()"); await sleep(1200);
    T.req = await ev("window.__tmReq.map(r=>({u:r.u,m:r.m,pin:r.pin,n:r.b&&r.b.stops&&r.b.stops.length,d:r.b&&!!r.b.destination,e:r.b&&r.b.stops&&r.b.stops.every(x=>typeof x.est_kwh==='number'&&typeof x.distance_mi==='number'&&x.lat&&x.name),dl:r.b&&r.b.destination&&typeof r.b.destination.est_kwh==='number'}))");
    const line = () => ev("(document.getElementById('tripstatus')||{innerText:''}).innerText.replace(/\\s+/g,' ').trim()");
    T.l0 = await line(); T.end = await ev("!!document.getElementById('tripend')");
    T.manual2 = await ev(`document.querySelectorAll('#plan .tl-send').length>0`);
    const setSt = async (patch) => { await ev(`window.__tmSt=Object.assign({},window.__tmSt,${JSON.stringify(patch)});tmPoll()`); await sleep(900); return line(); };
    const stp = async (i, status, extra = {}) => ev(`window.__tmSt.stops[${i}]=Object.assign({},window.__tmSt.stops[${i}],${JSON.stringify({status, ...extra})})`);
    await ev("window.__tmSt.stops[0].status='pending'");
    T.drive = await setSt({mode: 'driving', car: {soc: 71}});
    await stp(0, 'charging'); T.chg = await setSt({mode: 'charging', car: {soc: 68, charging_state: 'Charging'}});
    await stp(0, 'sent', {sent_at: Date.now()}); T.sent = await setSt({mode: 'driving', current_index: 0});
    T.sentMark = await ev("document.querySelectorAll('#plan .tl-sent').length>0");
    await stp(0, 'replan_needed'); T.replan = await setSt({mode: 'driving'});
    await stp(0, 'pending'); T.asleep = await setSt({mode: 'driving', asleep: true});
    await shots('car_or_phone_' + (await ev("innerWidth")));
    const n = await ev("window.__tmReq.length"); await ev("document.dispatchEvent(new Event('visibilitychange'))"); await sleep(300);
    await ev("document.getElementById('tripend').click()"); await sleep(1200);
    T.after = await ev(`({start:!!document.getElementById('tripstart'),status:!!document.getElementById('tripstatus'),stopReq:window.__tmReq.some(r=>/\\/trip\\/stop$/.test(r.u)&&r.m==='POST')})`);
    T.real = await ev("window.__tmReal"); T.adv = await ev("(()=>{const c=document.getElementById('adv_autosend');return c?{on:c.checked,poll:/every 2 min/.test(document.getElementById('adv_pollinfo').textContent)}:null})()");
    console.log('TRIPMODE:', JSON.stringify(T));
    const okT = T.btn && /Start trip/.test(T.btn.t) && !T.btn.dis && T.btn.h >= 44 && T.manual.send && T.manual.rck && T.manual.adjust && T.nopin.dis && /PIN/.test(T.nopin.hint || '')
      && T.req.length >= 1 && T.req[0].u === '/trip/start' && T.req[0].m === 'POST' && T.req[0].pin && T.req[0].n >= 1 && T.req[0].d && T.req[0].e && T.req[0].dl
      && /^Trip on · /.test(T.l0) && /End trip/.test(T.l0) && T.manual2 && /driving to Stop 1/.test(T.drive) && /Charging at Stop 1 · 68 %/.test(T.chg) && /sends when done/.test(T.chg)
      && /Stop 1 sent to car/.test(T.sent) && T.sentMark && /Check: Stop 1 · .+ not reachable — replan/.test(T.replan) && /car asleep/.test(T.asleep)
      && T.after.start && !T.after.status && T.after.stopReq && T.real === 0 && T.adv && T.adv.on && T.adv.poll;
    console.log(okT ? 'TRIPMODE OK' : 'TRIPMODE FAIL');
    await ev("localStorage.removeItem('trip_on'); tm.data=null; tm.sig=''; window.__tmSt=null");
  }
  const installWT = () => ev(`(()=>{if(window.__wtWrapped)return;window.__wtWrapped=1;window.__wtM={paired:false,places:'ok'};window.__wtReq=[];const f=window.fetch;window.fetch=function(u,o){const s=String(u);
      if(/workers\\.dev\\/(vcp\\/status|place_id|trip\\/send_route)/.test(s)){const M=window.__wtM,j=(b,st)=>Promise.resolve(new Response(JSON.stringify(b),{status:st||200,headers:{'content-type':'application/json'}}));
        window.__wtReq.push({u:s.replace(/^.*workers\\.dev/,''),m:(o&&o.method)||'GET',pin:!!(o&&o.headers&&o.headers['x-pin']),b:o&&o.body?JSON.parse(o.body):null});
        if(/vcp\\/status/.test(s))return j({ok:true,paired:M.paired});
        if(/place_id/.test(s))return M.places==='ok'?j({ok:true,place_id:'ChIJmock'+window.__wtReq.length}):j({ok:false,error:'Places not configured'},503);
        return j({ok:true,result:{},note:'Non-Tesla chargers appear as plain stops; the car plans no charging at them.'})}
      return f.apply(this,arguments)}})()`);
  { // WHOLETRIP: /vcp/status, /place_id, /trip/send_route mocked by a fetch override (never reaches the Worker); Start trip stays alongside
    fs0.mkdirSync('evidence/wholetrip', { recursive: true });
    await installWT();
    const reset = async (paired, places) => { await ev(`window.__wtM={paired:${paired},places:'${places}'};window.__wtReq=[];wt={paired:null,ts:0,loading:false,busy:false,msg:''};localStorage.tesla_pin='000000';tm.data=null;tm.sig='';preSig='';renderPlan()`); await sleep(1500); };
    const st = () => ev(`({btn:(()=>{const b=document.getElementById('wtsend');return b?{t:b.textContent,h:Math.round(b.getBoundingClientRect().height),dis:b.disabled,w:Math.round(b.getBoundingClientRect().width)}:null})(),hint:(document.getElementById('wthint')||{}).textContent||null,msg:(document.getElementById('wtmsg')||{}).textContent||null,start:!!document.getElementById('tripstart'),startFirst:!!(document.getElementById('tripstart')&&document.getElementById('wholetrip')&&(document.getElementById('tripstart').compareDocumentPosition(document.getElementById('wholetrip'))&4)),sends:document.querySelectorAll('#plan .tl-send, #plan .tl-sent').length,send_route:window.__wtReq.filter(r=>/send_route/.test(r.u)).length,places:window.__wtReq.filter(r=>/place_id/.test(r.u)).length,n:planItems.length})`);
    const W = {};
    await reset('false', 'ok'); W.A = await st();
    await reset('true', 'ok'); W.B0 = await st();
    await ev("document.getElementById('wtsend').click(); document.getElementById('wtsend')&&document.getElementById('wtsend').click()"); await sleep(1800);   // second click = triple-tap guard
    W.B = await st(); W.Bq = await ev(`(()=>{const r=window.__wtReq.filter(x=>/send_route/.test(x.u));const b=r[0]&&r[0].b;return {n:r.length,pin:r[0]&&r[0].pin,stops:b&&b.stops.length,ids:b&&[...b.stops,b.destination].every(x=>/^ChIJ/.test(x.place_id)),dest:b&&b.destination.name,planDest:planItems.find(x=>x.kind==='dest').name,last:b&&Object.keys(b)}})()`);
    await ev("window.__wtReq=[]; wt.msg=''; planNow[0].s.place_id='ChIJpre'; renderPlan()"); await sleep(600);   // plan already carries a place_id for stop 1: no lookup for it
    await ev("document.getElementById('wtsend').click()"); await sleep(1800);
    W.pre = await ev(`(()=>{const b=window.__wtReq.find(x=>/send_route/.test(x.u)).b;return {first:b.stops[0].place_id,lookups:window.__wtReq.filter(x=>/place_id/.test(x.u)).length,total:b.stops.length+1}})()`);
    await ev("delete planNow[0].s.place_id");
    await reset('true', '503'); await ev("document.getElementById('wtsend').click()"); await sleep(1800); W.C = await st();
    await ev(`window.__wtM.places='ok';window.__wtReq=[];wt.msg='';renderPlan()`); await sleep(500);
    for (const [w, h, tag, mob] of [[390, 844, 'phone_390x844', true]]) {   // paired:true state; send once so the result line is in the picture
      await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: mob ? 2 : 1, mobile: mob }); await sleep(800);
      await ev("window.__wtReq=[];wt.msg='';renderPlan()"); await sleep(500);
      await ev("document.getElementById('wtsend').click()"); await sleep(1500);
      await ev("document.documentElement.style.scrollBehavior='auto';document.getElementById('wholetrip').scrollIntoView({block:'center'})"); await sleep(500);
      fs0.writeFileSync(`evidence/wholetrip/${tag}.png`, Buffer.from((await send('Page.captureScreenshot')).data, 'base64'));
      W[tag] = await ev("(()=>{const b=document.getElementById('wtsend');return {h:Math.round(b.getBoundingClientRect().height),ov:document.documentElement.scrollWidth<=innerWidth}})()");
    }
    await send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 800, deviceScaleFactor: 1, mobile: false }); await sleep(600);
    console.log('WHOLETRIP:', JSON.stringify(W));
    const okW = !W.A.btn && /^Whole-trip send: pair the virtual key first$/.test(W.A.hint) && W.A.send_route === 0 && W.A.start && W.A.sends > 0
      && W.B0.btn && W.B0.btn.t === 'Send whole trip to car' && W.B0.btn.h >= 44 && !W.B0.hint && W.B0.start && W.B0.startFirst && W.B0.sends > 0
      && W.B.places === W.B.n && W.B.send_route === 1 && W.Bq.pin && W.Bq.stops === W.B.n - 1 && W.Bq.ids && W.Bq.dest === W.Bq.planDest && /plain stops/.test(W.B.msg || '') && /^Whole trip sent to car/.test(W.B.msg)
      && W.pre.first === 'ChIJpre' && W.pre.lookups === W.pre.total - 1
      && W.C.msg === 'Whole-trip send needs the Google key — per-stop send still works' && W.C.send_route === 0 && W.C.btn && !W.C.btn.dis && W.C.start
      && W.phone_390x844.h >= 44 && W.phone_390x844.ov;
    console.log(okW ? 'WHOLETRIP OK' : 'WHOLETRIP FAIL');
    await ev("localStorage.removeItem('trip_on'); tm.data=null; tm.sig=''; window.__wtM.paired=false");
  }
  { // LEARN: /car learned value drives the planner only when n >= 10 and no manual Wh/mi
    const t = await ev("(()=>{const p=k=>{carData={wh_per_mi_learned:262,wh_per_mi_n:k};return effWhMi()};const a=p(38),b=p(9);localStorage.setItem('car_whmi','300');localStorage.setItem('wh_manual','1');const c=p(38);localStorage.removeItem('car_whmi');localStorage.removeItem('wh_manual');carData=null;return [a.v+a.src,b.src,c.v+c.src]})()");
    console.log('LEARN (page):', JSON.stringify(t), t.join() === '262learned,default,300manual' ? 'LEARN PAGE OK' : 'LEARN PAGE FAIL');
  }
  { // OFFLINE (local, no service worker on http): restored plan + navigator.onLine=false -> banner. The real offline reload is checked against the live https page.
    await goRoute(url); await send('Page.navigate', { url }); await sleep(4000);
    await ev("Object.defineProperty(navigator,'onLine',{get:()=>false,configurable:true}); window.dispatchEvent(new Event('offline'))"); await sleep(600);
    const off = await ev("({ban:/Offline — showing saved plan/.test(document.getElementById('plan').innerText),n:document.querySelectorAll('#plan .tl-row.pstop').length,pill:/Plan restored/.test(document.getElementById('plan').innerText),swHttp:!navigator.serviceWorker.controller})");
    console.log('OFFLINE local:', JSON.stringify(off), off.ban && off.n >= 1 && off.pill ? 'OFFLINE PLAN OK' : 'OFFLINE PLAN FAIL');
  }

  { // SYNC: /plan is mocked in the page (never the Worker). plan -> exactly one debounced PUT with the PIN header; newer remote on load -> adopted; older remote -> ignored
    await ev("localStorage.tesla_pin='000000'; localStorage.car_batt='80'; localStorage.removeItem('plan_v1'); localStorage.removeItem('__psget')");
    await send('Page.navigate', { url }); await sleep(3000);
    await ev("document.getElementById('segr').click(); document.getElementById('from').value='Orlando, FL'; document.getElementById('dest').value='Tampa, FL'; document.getElementById('rf').requestSubmit(); document.activeElement.blur()"); await sleep(20000);
    const puts = await ev("window.__pslog.filter(x=>x.m==='PUT').map(x=>({pin:x.pin,v:x.body.plan.v,n:x.body.plan.items.length,upd:x.body.updated===x.body.plan.ts,set:!!x.body.plan.settings}))");
    await sleep(4000); const again = await ev("window.__pslog.filter(x=>x.m==='PUT').length"); // nothing changed -> still one
    const gets0 = await ev("window.__pslog.filter(x=>x.m==='GET').map(x=>x.pin)");
    const before = await ev("document.getElementById('plan').innerText");
    // newer remote plan, served on the next page load
    await ev("(()=>{const sv=JSON.parse(localStorage.plan_v1);sv.totals='REMOTE-NEWER';sv.items=sv.items.filter(x=>x.kind!=='stop');localStorage.__psget=JSON.stringify({ok:true,plan:sv,updated:Date.now()+60000})})()");
    await send('Page.navigate', { url }); await sleep(4000);
    const adopted = await ev("({txt:document.getElementById('plan').innerText,pill:(document.getElementById('syncpill')||{}).textContent,pin:window.__pslog.filter(x=>x.m==='GET').map(x=>x.pin)})");
    // older remote plan + visibilitychange (>60 s rule bypassed by resetting the timer): ignored
    const mid = adopted.txt;
    await ev("(()=>{const sv=JSON.parse(localStorage.plan_v1);sv.totals='REMOTE-OLDER';localStorage.__psget=JSON.stringify({ok:true,plan:sv,updated:1});planPulledAt=0;Object.defineProperty(document,'visibilityState',{get:()=>'visible',configurable:true});document.dispatchEvent(new Event('visibilitychange'))})()"); await sleep(2000);
    const old = await ev("({txt:document.getElementById('plan').innerText,gets:window.__pslog.filter(x=>x.m==='GET').length})");
    console.log('SYNC page:', JSON.stringify({ puts, again, gets0, adoptedPill: adopted.pill, adoptedPin: adopted.pin, changed: adopted.txt !== before, oldIgnored: old.txt === mid, oldGets: old.gets }));
    console.log(puts.length === 1 && puts[0].pin === '000000' && puts[0].v === 1 && puts[0].n >= 1 && puts[0].upd && puts[0].set && again === 1 && gets0.length >= 1 && gets0.every(x => x === '000000') && adopted.pill === 'Plan updated from your other device' && adopted.txt !== before && adopted.pin.every(x => x === '000000') && old.txt === mid && old.gets >= 2 ? 'SYNC OK' : 'SYNC FAIL');
    await ev("localStorage.removeItem('tesla_pin'); localStorage.removeItem('plan_v1'); localStorage.removeItem('car_batt'); localStorage.removeItem('__psget')");
  }
  // ---- TERRAIN / BACKUP / ADAPT (all mocked: /terrain by localStorage.__terr = factor | 'fail'; /car never leaves the page) ----
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `(()=>{const f=window.fetch;window.__trq=[];window.fetch=function(u,o){const s=String(u);
    if(s.includes('tesla-send')&&s.includes('/terrain')&&localStorage.__terr){window.__trq.push(s);const m=localStorage.__terr;if(m==='fail')return Promise.resolve(new Response('{}',{status:500}));
      const pts=new URL(s).searchParams.get('points').split('|'),fac=parseFloat(m),R=3958.8,hops=[];
      for(let i=0;i<pts.length-1;i++){const a=pts[i].split(',').map(Number),b=pts[i+1].split(',').map(Number),dl=(b[0]-a[0])*Math.PI/180,dn=(b[1]-a[1])*Math.PI/180*Math.cos(a[0]*Math.PI/180);hops.push({i,dist_mi:Math.hypot(dl,dn)*R,climb_ft:0,descent_ft:0,temp_f:48,wind_head_mph:fac>1?10:0,precip:false,factor:fac});}
      return Promise.resolve(new Response(JSON.stringify({ok:true,hops,total_factor:fac}),{status:200,headers:{'Content-Type':'application/json'}}));}
    return f.apply(this,arguments)}})()` });
  const goMiami = async (fac) => { await ev(`localStorage.__terr='${fac}'; localStorage.removeItem('plan_v1'); localStorage.car_batt='25'`);
    await send('Page.navigate', { url }); await sleep(6500);
    await ev("document.getElementById('segr').click(); document.getElementById('from').value='Orlando, FL'; document.getElementById('dest').value='Miami, FL'; document.getElementById('rf').requestSubmit(); document.activeElement.blur()"); await sleep(21000);
    return ev(`({kwh:+((document.getElementById('plantotals')||{innerText:''}).innerText.match(/(\\d+) kWh/)||[])[1],stops:planNow.length,line:(document.getElementById('terrainline')||{innerText:''}).innerText,req:(window.__trq||[]).map(u=>{const q=new URL(u).searchParams;return {n:q.get('points').split('|').length,ts:+q.get('depart_ts')}}),ready:(document.getElementById('ready')||{innerText:''}).innerText})`); };
  const t1 = await goMiami(1.0), t13 = await goMiami(1.3), tf = await goMiami('fail');
  console.log('TERRAIN:', JSON.stringify({ t1, t13, tf }));
  const terrOk = t1.stops >= 2 && t13.kwh > t1.kwh && t13.stops >= t1.stops && /^Terrain and weather: \+30% \(.+\)$/.test(t13.line) && /^Terrain and weather: [+−]0% ?/.test(t1.line) && tf.line === 'No terrain data' && tf.kwh === t1.kwh && t13.req.length === 1 && t13.req[0].n >= 2 && t13.req[0].n <= 60 && t13.req[0].ts > 1.7e9 && Math.abs(t13.req[0].ts - (await ev('Date.now()')) / 1000) < 86400; // the page's own clock (the fixture pins Date.now to 21 Dec 2026, which drifts >24h from node's clock)
  console.log(terrOk ? 'TERRAIN OK' : 'TERRAIN FAIL');
  { // BACKUP: every stop shows 'Backup: … (+x.x mi)' or an amber 'No backup'; the readiness line counts missing ones; tapping a backup swaps it in
    await goMiami(1.0); await ev("window.confirm=()=>true");
    const R = i => `document.querySelectorAll('#plan .tl-row.pstop')[${i}]`;
    const n0 = await ev(`document.querySelectorAll('#plan .tl-row.pstop').length`), hidden = await ev(`!document.querySelector('#plan .tl-bkd')`), bk = [];
    for (let i = 0; i < n0; i++) { // expand, read the disclosure, collapse again (re-render replaces the row, so re-query each time)
      if (!(await ev(`!!${R(i)}.querySelector('.tl-bk')`))) { bk.push((await ev(`!!${R(i)}.querySelector('.nobk')`)) ? 'NOBK' : 'MISSING'); continue; }
      await ev(`${R(i)}.querySelector('.tl-bk').click()`); await sleep(300);
      const t = await ev(`(${R(i)}.querySelector('.tl-bkd')||{}).textContent||'CLOSED'`), ex = await ev(`${R(i)}.querySelector('.tl-bk').getAttribute('aria-expanded')`);
      await ev(`${R(i)}.querySelector('.tl-bk').click()`); await sleep(300);
      bk.push(ex === 'true' && !(await ev(`!!${R(i)}.querySelector('.tl-bkd')`)) ? t : 'BADTOGGLE');
    }
    const ready = await ev("document.getElementById('ready').innerText"), nNo = bk.filter(x => x === 'NOBK').length;
    const lineOk = hidden && bk.length >= 2 && bk.every(x => x !== 'MISSING' && x !== 'BADTOGGLE' && (x === 'NOBK' || /^Backup · .+ · (\+\d+\.\d mi|on route)( · \d+ free)?Use this stop$/.test(x))) && (nNo ? /Stop \d+ has no backup/.test(ready) : /^Ready/.test(ready) && !/no backup/.test(ready));
    let swapOk = true; const i0 = bk.findIndex(x => x !== 'NOBK' && x !== 'MISSING');
    if (i0 >= 0) { const bid = await ev(`planNow[${i0}].backup.id`); await ev(`${R(i0)}.querySelector('.tl-bk').click()`); await sleep(300); await ev(`${R(i0)}.querySelector('.tl-bku').click()`); await sleep(1500); swapOk = (await ev(`planNow[${i0}].id`)) === bid; }
    console.log('BACKUP:', JSON.stringify(bk), '|', JSON.stringify(ready), '| swap', swapOk);
    console.log(lineOk && swapOk ? 'BACKUP E2E OK' : 'BACKUP E2E FAIL');
  }
  { // MAPSWAP: tap Stop 1's marker -> candidate pins near it; tap one -> 'Use instead of Stop 1' card; Switch -> stop id + Next-stop bar change
    await goMiami(1.0); await ev("localStorage.tesla_pin='000000'; window.confirm=()=>true");
    const id0 = await ev(`planNow[0].id`), nb0 = await ev(`(document.getElementById('nextbar')||{innerText:''}).innerText`);
    await ev(`document.querySelector('.stop-marker').click()`); await sleep(500);
    const n = await ev(`document.querySelectorAll('.swap-pin').length`), bar = await ev(`(document.querySelector('.swap-bar')||{innerText:''}).innerText`);
    await ev(`document.querySelectorAll('.swap-pin')[0].click()`); await sleep(400);
    const card = await ev(`(document.querySelector('.swap-card')||{innerText:''}).innerText`), inMap = await ev(`!document.querySelector('main #swapui')&&!!document.querySelector('body > #swapui .swap-card')`);
    await ev(`[...document.querySelectorAll('.swap-go')].map(b=>b.click())`); await sleep(2500);
    const id1 = await ev(`planNow[0].id`), nb1 = await ev(`(document.getElementById('nextbar')||{innerText:''}).innerText`), left = await ev(`!document.getElementById('swapui')`);
    console.log('MAPSWAP:', JSON.stringify({n, bar, card, id0, id1, left}));
    console.log(n > 0 && /Near Stop 1/.test(bar) && /Use instead of Stop 1/.test(card) && /unverified|verified/.test(card) && id1 !== id0 && nb1 !== nb0 && left && inMap ? 'MAPSWAP E2E OK' : 'MAPSWAP E2E FAIL');
  }
  { // ADAPT (car mode, /car mocked by setting carData in the page): 'Trip so far' line, >10% deviation recomputes, infeasible shows the Replan banner
    await ev("localStorage.removeItem('__terr'); localStorage.tesla_pin='000000'; localStorage.removeItem('car_batt'); localStorage.removeItem('plan_v1')");
    await send('Page.navigate', { url: carUrl }); await sleep(6500);
    await ev("document.getElementById('segr').click(); document.getElementById('from').value='Orlando, FL'; document.getElementById('dest').value='Tampa, FL'; document.getElementById('rf').requestSubmit(); document.activeElement.blur()"); await sleep(3000);
    for (let k = 0; k < 40 && /Routing|Finding|Planning|Looking/.test(await ev("document.getElementById('msg').textContent")); k++) await sleep(1000);   // route must finish before the car snapshots (its completion clears swaps)
    const snap = (b, o) => `carData={ok:true,state:'online',stale:false,battery_level:${b},odometer:${o},lat:28.54,lon:-81.38,gps_ts:Date.now(),ts:Date.now()};renderCar();renderPlan();`;
    await ev("carBusy=true;" + snap(45, 1000)); await sleep(14000); await ev(snap(45, 1000)); await sleep(500);   // base = 45% @ 1000 mi (carBusy blocks any real refresh)
    const A = await ev(snap(34, 1030) + "[document.getElementById('tripsofar')?.innerText||'', !!document.getElementById('adaptban')]");
    const B = await ev(snap(30, 1030) + "[document.getElementById('tripsofar')?.innerText||'', !!document.getElementById('adaptban'), planNow.map(c=>c.id).join()]");
    const ids0 = B[2], C = await ev(snap(12, 1030) + "[document.getElementById('tripsofar')?.innerText||'', document.getElementById('adaptban')?.innerText||'', planNow.map(c=>c.id).join()]");
    await ev("document.getElementById('adaptreplan')?.click()"); await sleep(800);
    const D = await ev("[!!document.getElementById('adaptban'), document.getElementById('tripsofar')?.innerText||'']");
    console.log('ADAPT e2e:', JSON.stringify({ A, B, C, D }));
    const adOk = /^Trip so far: 2\d\d Wh\/mi \(plan 280\)$/.test(A[0]) && A[1] === false && /^Trip so far: 375 Wh\/mi \(plan 280\)$/.test(B[0]) && C[2] === ids0 && /Consumption higher than planned — (Stop \d+|Destination) arrival -?\d+%/.test(C[1]) && D[0] === false && /plan 825/.test(D[1]);
    console.log(adOk ? 'ADAPT E2E OK' : 'ADAPT E2E FAIL');
  }
  { // RETARGET E2E (car mode, /car mocked by setting carData in the page; never leaves the page): ~+43% observed consumption makes Stop 1 unreachable -> auto swap + 'Rerouted:' banner + Undo
    await ev("localStorage.removeItem('__terr'); localStorage.tesla_pin='000000'; localStorage.removeItem('car_batt'); localStorage.removeItem('plan_v1'); localStorage.car_dest='10'");
    await send('Page.navigate', { url: carUrl }); await sleep(6500);
    await ev("document.getElementById('segr').click(); document.getElementById('from').value='Orlando, FL'; document.getElementById('dest').value='Miami, FL'; document.getElementById('rf').requestSubmit(); document.activeElement.blur()"); await sleep(3000);
    const snap = (b, o) => `carData={ok:true,state:'online',stale:false,battery_level:${b},odometer:${o},lat:28.54,lon:-81.38,gps_ts:Date.now(),ts:Date.now()};renderCar();renderPlan();`;
    await ev("carBusy=true;" + snap(90, 1000)); await sleep(20000); await ev(snap(90, 1000)); await sleep(500);   // base = 90% @ 1000 mi
    const ids0 = await ev("planNow.map(c=>c.id).join()");
    await ev(snap(80, 1020)); await sleep(1500);   // 10% over 20 mi = 375 Wh/mi (the old 79% = 412 Wh/mi left the nearest verified charger 0.4% below the 20% floor: no swap, data-dependent)
    const R = await ev("[document.getElementById('reroutedban')?.innerText||'', planNow.map(c=>c.id).join(), (document.getElementById('nextbar')||{textContent:''}).textContent, planNow[0]&&planNow[0].name, !!document.getElementById('adaptreplan')]");
    await ev("document.getElementById('reroutedundo')?.click()"); await sleep(1500);
    const U = await ev("[!!document.getElementById('reroutedban'), planNow.map(c=>c.id).join(), !!document.getElementById('adaptreplan')]");
    await ev(snap(80, 1020)); await sleep(1500);   // once per stop: the same bad stop is not swapped again
    const A = await ev("[!!document.getElementById('reroutedban'), planNow.map(c=>c.id).join()]");
    console.log('RETARGET e2e:', JSON.stringify({ ids0, R, U, A }));
    const rtOk = /^Rerouted: Stop 1 → .+ — .+ would have arrived at \d+%\nUndo$/.test(R[0]) && R[1] !== ids0 && R[1].split(',').length === ids0.split(',').length && R[2].includes((R[0].match(/→ (.+?) — /) || [])[1] || '\u0000')
      && U[0] === false && U[1] !== R[1] && U[1].split(',').length === R[1].split(',').length && U[2] === true && A[0] === false && A[1] === U[1];  // undo restores the pre-swap plan (ids0 is the plan at the 90% base, a different car position)
    console.log(rtOk ? 'RETARGET E2E OK' : 'RETARGET E2E FAIL');
    await ev("localStorage.removeItem('car_dest')");
  }
  { // PACE E2E + RATE (car mode, /car mocked by setting carData + trackBase in the page; snapshot ts are synthetic and never leave the page)
    await ev("localStorage.removeItem('__terr'); localStorage.tesla_pin='000000'; localStorage.removeItem('car_batt'); localStorage.removeItem('plan_v1')");
    await send('Page.navigate', { url: carUrl }); await sleep(6500);
    await ev("document.getElementById('segr').click(); document.getElementById('from').value='Orlando, FL'; document.getElementById('dest').value='Tampa, FL'; document.getElementById('rf').requestSubmit(); document.activeElement.blur()"); await sleep(3000);
    const t0 = await ev('Date.now()'), M = 60000, S = (b, o, ts, ch) => `{ok:true,state:'online',stale:false,battery_level:${b},odometer:${o},charging_state:'${ch || 'Disconnected'}',lat:28.54,lon:-81.38,gps_ts:${ts},ts:${ts}}`;
    const push = (b, o, ts, ch) => `(()=>{const j=${S(b, o, ts, ch)};trackBase(carData,j);carData=j;renderCar();renderPlan();})()`;
    await ev(`carBusy=true;carData=${S(45, 1000, t0)};renderCar();renderPlan();`); await sleep(14000); await ev(`carData=${S(45, 1000, t0)};renderPlan();`); await sleep(500);
    const info = () => `(()=>{const c=planNow[planNow.length-1],pi=paceInfo(),T=document.getElementById('plantotals');return [pi?pi.f:null,pi?pi.mph:null,+c.arriveAt,T.innerText,T.title,document.getElementById('tripsofar')?.innerText||'',planNow.length,c.mile,pi?pi.pos:null,pi?pi.nowMs:null,planNow.slice(0,-1).reduce((a,x)=>a+x.minutes,0),trip.secs,trip.miles]})()`;
    const B = await ev(info());                                                                 // default factor, no snapshots
    await ev(push(41, 1015, t0 + 20 * M)); await ev(push(41, 1015, t0 + 30 * M, 'Charging')); await ev(push(41, 1015, t0 + 40 * M)); await ev(push(41, 1015, t0 + 50 * M));   // 15 mi/20 min, then a charging interval and a parked gap (excluded) before the first stop at mile ~21
    const A = await ev(info());
    const [f, mph, eta, , title, sofar, , mile, pos, nowMs, minsBefore] = A, secs = await ev('tripLegs?tripLegs.reduce((a,L)=>a+L.secs,0):trip.secs'), miles = await ev('tripLegs?tripLegs.reduce((a,L)=>a+L.miles,0):trip.miles'), exp = nowMs + secs * 1000 * (mile - pos) / miles / f + minsBefore * M;
    const paceOk = B[0] === null && /^Total /.test(B[3]) && f !== null && Math.abs(mph - 45) < 0.01 && f >= 0.8 && f <= 1.4 && /observed pace ×\d\.\d\d/.test(title) && /route estimate ×1\.12/.test(B[4]) && /^Trip so far: .* · 45 mph$/.test(sofar) && pos > 0 && mile > pos + 0.5 && Math.abs(eta - exp) < 60000 && eta !== B[2] && A[3] !== B[3];
    console.log('PACE e2e:', JSON.stringify({ B: [B[0], B[3], B[4]], A: [f, mph, A[3], title, sofar], eta: eta - exp}));
    console.log(paceOk ? 'PACE E2E OK' : 'PACE E2E FAIL');
    // RATE: price every stop but the last (when there are >= 2), then chips show '$x/kWh · $y' and the summary line = sum($)/sum(kWh) of the priced stops
    await ev(`localStorage.removeItem('__terr');carData=null;localStorage.car_batt='30';renderPlan();const pl0=planNow.slice();cur.forEach(c=>{priceCache.set(c.id,{status:(priceCache.get(c.id)||{}).status,price_kwh:0.80,source:'posted'});priceStatus.set(c.id,'done')});pl0.forEach((c,i)=>{if(pl0.length<2||i<planNow.length-1){priceCache.set(c.id,{status:(priceCache.get(c.id)||{}).status,price_kwh:0.37+0.04*i,source:'posted'});priceStatus.set(c.id,'done')}else{priceCache.delete(c.id);priceStatus.set(c.id,'fail')}});renderPlan();`); await sleep(500); // every other candidate is priced so the optimizer keeps the planned stops (an unpriced stop would otherwise be swapped for a priced one)
    const R = await ev("(()=>{const pr=planNow.filter(c=>c.cost&&c.cost.cost!=null),kwh=pr.reduce((a,c)=>a+c.kwhAdded,0),sum=pr.reduce((a,c)=>a+c.cost.cost,0);return [[...document.querySelectorAll('#plan .pstop')].map(r=>(r.querySelector('.tl-price')||{innerText:''}).innerText.split('\\n')[0].split(' · ')[0]+' · '+r.querySelector('.tl-c2').innerText.replace('Recommended · ','')),(document.getElementById('avgrate')||{}).innerText||'',sum/kwh,pr.length,planNow.length,[...document.querySelectorAll('#plan .tl-c2')].every(e=>e.scrollWidth<=e.clientWidth+1)]})()");
    const nU = R[4] - R[3], want = `Average $${R[2].toFixed(2)}/kWh across ${R[3]} priced stop${R[3] === 1 ? '' : 's'}` + (nU ? ` · ${nU} stop${nU === 1 ? '' : 's'} unpriced` : '');
    const rateOk = R[3] >= 1 && R[0].slice(0, R[3]).every(t => /\$\d\.\d\d\/kWh · \$\d+\.\d\d$/.test(t)) && R[1] === want && R[5];
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true }); await sleep(800);
    const Rp = await ev("(()=>{const l=[...document.querySelectorAll('#plan .tl-c2')];return [l.map(e=>e.innerText),l.every(e=>e.scrollWidth<=e.clientWidth+1)]})()");
    console.log('RATE e2e:', JSON.stringify({ R, want, phone: Rp }));
    console.log(rateOk && Rp[1] && Rp[0].length === R[0].length ? 'RATE OK' : 'RATE FAIL');
  }
  { // OPT E2E (car mode): Fastest | Balanced | Cheapest control, trade-off line, sent flags survive a mode switch (same Orlando -> Tampa plan as RATE; /send never called)
    await send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 800, deviceScaleFactor: 1, mobile: false }); await sleep(800);
    await ev("localStorage.removeItem('plan_adv_v1'); cur.forEach((c,i)=>{priceCache.set(c.id,{status:(priceCache.get(c.id)||{}).status,price_kwh:i%2?0.31:0.62,source:'posted'});priceStatus.set(c.id,'done')}); renderPlan();"); await sleep(800);
    const snapO = () => ev("(()=>{const T=document.getElementById('plantotals'),X=document.getElementById('tradeoff');return {mode:[...document.querySelectorAll('#planmode button')].filter(b=>b.getAttribute('aria-pressed')==='true').map(b=>b.id).join(),tot:T?T.innerText:'',trade:X?X.innerText:'',ids:planNow.map(c=>c.id).join(),sentDest:!!document.querySelector('#plan .tl-dest .tl-sent'),sentStop:!!document.querySelector('#plan .pstop .tl-sent')}})()");
    const hs = await ev("[...document.querySelectorAll('#planmode button')].map(b=>[b.textContent,Math.round(b.getBoundingClientRect().height),Math.round(b.getBoundingClientRect().width)])");
    const O1 = await snapO();
    await ev("(()=>{const dk=planItems.find(x=>x.kind==='dest').key,sk=planItems.find(x=>x.kind==='stop');markSent(dk);if(sk)markSent(sk.key);renderPlan();})()"); await sleep(400);
    const O2 = await snapO(); await ev("document.getElementById('pm_cheapest').click()"); await sleep(600);
    const O3 = await snapO(); await ev("document.getElementById('pm_fastest').click()"); await sleep(600);
    const O4 = await snapO(); await ev("document.getElementById('pm_balanced').click()"); await sleep(600);
    const O5 = await snapO(), store = await ev("JSON.parse(localStorage.plan_adv_v1||'{}').mode");
    const sentKept = await ev("planItems.filter(x=>x.kind==='stop').every(x=>sentAt.has(x.key)===(x.sent===true)) && sentAt.size>=1");
    console.log('OPT e2e:', JSON.stringify({ hs, O1, O3, O4, O5, store, sentKept }));
    const optOk = hs.length === 3 && hs.every(([, h]) => h >= 56) && O1.mode === 'pm_balanced' && /^Cheapest .*(saves|costs|same plan)/.test(O1.trade) && O3.mode === 'pm_cheapest' && /^Fastest .*(saves|costs|same plan)/.test(O3.trade)
      && O4.mode === 'pm_fastest' && /^Cheapest /.test(O4.trade) && O5.mode === 'pm_balanced' && O5.trade === O1.trade && O5.tot === O1.tot && store === 'balanced' && O2.sentDest && O3.sentDest && O4.sentDest && O5.sentDest && sentKept
      && (O3.tot !== O4.tot || /same plan/.test(O3.trade)) && /Total/.test(O3.tot) && /Total/.test(O4.tot);
    console.log(optOk ? 'OPT E2E OK' : 'OPT E2E FAIL');
    await ev("for (const k of ['plan_adv_v1']) localStorage.removeItem(k)");
  }
  { // CAR PLAN OVERFLOW (T1 carry-over 3): in car mode no text element in the plan card may stick out of it or clip its own text (ellipsised names excepted for the scroll check)
    await send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 800, deviceScaleFactor: 1, mobile: false }); await sleep(800);
    await ev("localStorage.removeItem('plan_adv_v1'); renderPlan();"); await sleep(600);
    const OV = await ev(`(()=>{const pl=document.getElementById('plan'),box=pl.getBoundingClientRect(),bad=[];let n=0;
      pl.querySelectorAll('*').forEach(e=>{const t=[...e.childNodes].some(x=>x.nodeType===3&&x.textContent.trim());if(!t)return;const r=e.getBoundingClientRect();if(!r.width)return;n++;
        const cs=getComputedStyle(e),ell=cs.textOverflow==='ellipsis'||getComputedStyle(e.parentElement).textOverflow==='ellipsis';
        if(r.right>box.right+1||r.left<box.left-1)bad.push('out '+e.className+' '+Math.round(r.right)+'>'+Math.round(box.right));
        if(!ell&&e.scrollWidth>e.clientWidth+1&&cs.display!=='inline')bad.push('clip '+e.className+' '+e.scrollWidth+'>'+e.clientWidth);});
      const T=document.getElementById('plantotals');return {n,bad,car:document.body.classList.contains('car'),tot:T?T.innerText:'',totOk:!!T&&T.scrollWidth<=T.clientWidth+1}})()`);
    console.log('CAR OVERFLOW:', JSON.stringify(OV));
    console.log(OV.car && OV.n > 10 && OV.totOk && !OV.bad.length ? 'CAR OVERFLOW OK' : 'CAR OVERFLOW FAIL');
  }
  { // TELEM (Sol 2027-01-01): the car's own reading drives the plan — a 1 h-old asleep reading (55%) beats the typed 30%; a 7 h-old one does not
    await ev("for (const k of ['plan_v1','trip_v1']) localStorage.removeItem(k); localStorage.tesla_pin='000000'; localStorage.car_batt='30'; localStorage.__pm='mock'; localStorage.__carmock='offline'; localStorage.__carage='1'");
    await send('Page.navigate', { url }); await sleep(8000);
    await ev("document.getElementById('segr').click(); document.getElementById('from').value='Orlando, FL'; document.getElementById('dest').value='Tampa, FL'; document.getElementById('rf').requestSubmit(); document.activeElement.blur()"); await sleep(16000);
    const T1 = await ev("document.getElementById('plan').innerText.match(/Depart[^\\n]*/)?.[0]||''");
    await ev("localStorage.removeItem('__carage'); for (const k of ['plan_v1','trip_v1']) localStorage.removeItem(k)"); await send('Page.navigate', { url }); await sleep(8000);
    await ev("document.getElementById('segr').click(); document.getElementById('from').value='Orlando, FL'; document.getElementById('dest').value='Tampa, FL'; document.getElementById('rf').requestSubmit(); document.activeElement.blur()"); await sleep(16000);
    const T2 = await ev("document.getElementById('plan').innerText.match(/Depart[^\\n]*/)?.[0]||''");
    console.log('TELEM:', JSON.stringify({ T1, T2 }));
    console.log(/55%\s*\(car \d+ min ago|car 1 h ago\)/.test(T1) && /30%\s*\(?manual/i.test(T2) ? 'TELEM OK' : 'TELEM FAIL');
  }
  { // DESTFIRST E2E (car mode, PIN): planning a NEW route sends the destination once, first; a restored plan does not; /send is mocked here (never the Worker)
    await send('Page.addScriptToEvaluateOnNewDocument', { source: `(()=>{if(!localStorage.__dfmock)return;const f=window.fetch;window.__dfSends=[];window.fetch=function(u,o){const s=String(u);if(s.includes('tesla-send')&&s.includes('/send')){window.__dfSends.push(JSON.parse(o.body).text);return Promise.resolve(new Response(JSON.stringify({ok:true,queued:false}),{status:200}));}return f.apply(this,arguments)}})()` });
    await send('Emulation.setDeviceMetricsOverride', { width: 720, height: 1000, deviceScaleFactor: 1, mobile: false });
    await ev("for (const k of ['plan_v1','trip_v1']) localStorage.removeItem(k); localStorage.tesla_pin='000000'; localStorage.car_batt='30'; localStorage.__pm='mock'; localStorage.__carmock='offline'; localStorage.__autodest='1'; localStorage.__dfmock='1'; localStorage.setItem('car_mode','1')");
    await send('Page.navigate', { url: carUrl }); await sleep(8000);
    await ev("document.getElementById('segr').click(); document.getElementById('from').value='Orlando, FL'; document.getElementById('dest').value='Tampa, FL'; document.getElementById('rf').requestSubmit(); document.activeElement.blur()"); await sleep(16000);
    const D1 = await ev("({sends:window.__dfSends.slice(),sent:(document.querySelector('#plan .tl-dest .tl-sent')||{}).textContent||'',resend:!!document.querySelector('#plan .tl-dest .tl-resend'),hint:(document.getElementById('desthint')||{}).textContent||''})");
    await sleep(4000); await ev("renderPlan()"); await sleep(1000);
    const D2 = await ev("window.__dfSends.length");
    await ev("document.documentElement.style.scrollBehavior='auto'; document.getElementById('tl_'+planItems.find(x=>x.kind==='dest').key).scrollIntoView({block:'center'})"); await sleep(500);
    fs0.writeFileSync('evidence/destfirst_car720.png', Buffer.from((await send('Page.captureScreenshot')).data, 'base64'));
    await ev("document.querySelector('#plan .tl-send.next').click()"); await sleep(1500);
    const D3 = await ev("window.__dfSends.slice()");
    await send('Page.navigate', { url: carUrl }); await sleep(9000);
    const D4 = await ev("({sends:window.__dfSends.length,restored:/Plan restored/.test(document.getElementById('plan').innerText),sent:(document.querySelector('#plan .tl-dest .tl-sent')||{}).textContent||''})");
    console.log('DESTFIRST e2e:', JSON.stringify({ D1, D2, D3, D4 }));
    console.log(D1.sends.length === 1 && /Tampa/.test(D1.sends[0]) && /^✓ Destination sent \d{1,2}:\d\d/.test(D1.sent) && D1.resend && /^Destination is in the car\./.test(D1.hint) && D2 === 1
      && D3.length === 2 && D3[0] === D1.sends[0] && D3[1] !== D3[0] && D4.restored && D4.sends === 0 && /Destination sent/.test(D4.sent) ? 'DESTFIRST E2E OK' : 'DESTFIRST E2E FAIL');
    await ev("for (const k of ['plan_v1','trip_v1','__autodest','__dfmock','__carmock','__pm','car_batt','tesla_pin','car_mode']) localStorage.removeItem(k)");
    await send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 800, deviceScaleFactor: 1, mobile: false });
  }
  { // WHOLETRIP car mode (same Orlando -> Tampa car-mode page as CAR OVERFLOW): paired:true shows a >= 56 px pill below Start trip; screenshot
    // DESTFIRST left a page loaded at 720 px (FORCE_WIDE zoom .8: a 56 px pill measures 45); FORCE_WIDE is decided at load, so reload at 1200 px and re-plan
    await send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 800, deviceScaleFactor: 1, mobile: false });
    await ev("localStorage.tesla_pin='000000'; localStorage.car_batt='30'; localStorage.__pm='mock'; localStorage.__carmock='offline'"); await send('Page.navigate', { url: carUrl }); await sleep(8000);
    await ev("document.getElementById('segr').click(); document.getElementById('from').value='Orlando, FL'; document.getElementById('dest').value='Tampa, FL'; document.getElementById('rf').requestSubmit(); document.activeElement.blur()"); await sleep(16000);
    await installWT(); await ev(`window.__wtM={paired:true,places:'ok'};window.__wtReq=[];wt={paired:null,ts:0,loading:false,busy:false,msg:''};localStorage.tesla_pin='000000';tm.data=null;tm.sig='';preSig='';renderPlan()`); await sleep(1500);
    await ev("document.getElementById('wtsend').click()"); await sleep(1500);
    await ev("document.documentElement.style.scrollBehavior='auto';document.getElementById('wholetrip').scrollIntoView({block:'center'})"); await sleep(500);
    fs0.writeFileSync('evidence/wholetrip/car_1200x800.png', Buffer.from((await send('Page.captureScreenshot')).data, 'base64'));
    const WC = await ev(`(()=>{const b=document.getElementById('wtsend'),s=document.getElementById('tripstart');return {car:document.body.classList.contains('car'),h:b&&Math.round(b.getBoundingClientRect().height),below:!!(s&&s.compareDocumentPosition(b)&4),start:!!s,msg:(document.getElementById('wtmsg')||{}).textContent,ov:document.documentElement.scrollWidth<=innerWidth,w:innerWidth}})()`);
    console.log('WHOLETRIP car:', JSON.stringify(WC));
    console.log(WC.car && WC.h >= 56 && WC.below && WC.start && /^Whole trip sent to car/.test(WC.msg || '') && WC.ov ? 'WHOLETRIP OK (car)' : 'WHOLETRIP FAIL (car)');
    await ev("window.__wtM.paired=false;wt.paired=null;wt.msg=''");
  }
  { // ROUND2 (phone feedback): A no horizontal scroll, B one fixed card layout, C sheet label under the handle, D My-location glyph, E charge targets visible. /car and /send never called (no PIN).
    const r2 = async (tag, w, h, mob, u) => {
      await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: mob }); await send('Emulation.setTouchEmulationEnabled', { enabled: mob });
      await ev("for (const k of ['tesla_pin','car_batt','trip_v1','plan_v1','car_open']) localStorage.removeItem(k); localStorage.__pm='mock'; localStorage.__carmock='offline'");
      await send('Page.navigate', { url: u }); await sleep(9000);
      const R = {tag};
      R.dflt = await ev("document.getElementById('from').value + '|' + (document.getElementById('from').dataset.loc || '')");   // D: first-open default once a GPS fix exists
      await ev("document.getElementById('segr').click()");
      R.glyph = await ev(`(()=>{const f=document.getElementById('from'),b=document.getElementById('locbtn'),r=b.getBoundingClientRect(),fr=f.getBoundingClientRect();f.value='Kissimmee, FL';f.dispatchEvent(new Event('input'));const typed=!f.dataset.loc;b.click();return {typed,after:f.value,loc:!!f.dataset.loc,inside:r.left>=fr.left&&r.right<=fr.right&&r.top>=fr.top&&r.bottom<=fr.bottom,sz:Math.round(r.width)}})()`);
      R.clear = await ev(`(()=>{const f=document.getElementById('from');f.value='';f.dispatchEvent(new Event('input'));const c={v:f.value,loc:!!f.dataset.loc};document.getElementById('locbtn').click();return c})()`);
      await ev("document.getElementById('dest').value='Tampa, FL'; document.getElementById('rf').requestSubmit(); document.activeElement.blur()"); await sleep(16000);
      R.start = await ev("JSON.stringify({from:trip&&trip.from,s:trip&&trip.start})");      // D: route starts from the spoofed GPS (Orlando 28.54,-81.38)
      R.nobatt = await ev("(()=>{const n=document.getElementById('nobatt'),i=document.getElementById('planbatt');return {t:n?n.innerText.trim():'',input:!!i}})()");   // E: unknown battery -> one quiet line + input
      await ev("(()=>{const i=document.getElementById('planbatt');i.value='30';i.dispatchEvent(new Event('change'))})()"); await sleep(1500);
      // stress: longest names + an unbroken address, then render the list again
      await ev("(()=>{cur[0].station_name='Chargery Relay at Hy-Vee · Zane Avenue North Extended Charging Plaza Name';cur[0].street_address='9409'+'ZaneAvenueNorthBrooklynParkMinnesotaX'.repeat(2);render(cur);})()"); await sleep(1500);
      R.plan = await ev(`(()=>{const rows=[...document.querySelectorAll('#plan .pstop.tl-row')].map(r=>({sub:(r.querySelector('.pname').nextElementSibling||{}).className+'|'+(r.querySelector('.pname').nextElementSibling||{}).textContent})),d=document.querySelector('#plan .tl-dest .tl-chg');
        return {rows,dest:d?d.textContent:'',n:rows.length}})()`);
      R.cardNums = await ev(`(()=>{const o=[];planNow.forEach(c=>{const r=document.getElementById('st'+c.id),a=r&&r.querySelector('.srow .arr');o.push([Math.round(c.arrive),Math.round(c.chargeTo),a?a.textContent:null])});return o})()`);
      R.lift = await ev("(()=>{const p=document.getElementById('plan').getBoundingClientRect(),g=document.getElementById('grab').getBoundingClientRect();return {snap:window.__sheet?window.__sheet.state():'-',top:Math.round(p.top),grabBottom:Math.round(g.bottom)}})()");
      const ovf = () => ev(`(()=>{const m=document.querySelector('main'),d=document.documentElement;return {doc:d.scrollWidth,w:innerWidth,main:m.scrollWidth,mainC:m.clientWidth,list:document.getElementById('list').scrollWidth,listC:document.getElementById('list').clientWidth}})()`);
      R.ovfRoute = await ovf(); await ev("document.getElementById('segn').click()"); R.ovfNearby = await ovf(); await ev("document.getElementById('segr').click()");
      await ev("document.querySelectorAll('#list .row.cx').forEach(e=>e.classList.remove('cx'))"); // this check measures the expanded card; rows are one compact line until tapped
      R.cards = await ev(`(()=>{const rows=[...document.querySelectorAll('#list .row')],out=rows.map(r=>{const bs=[...r.querySelectorAll('.bar>button')].filter(b=>b.offsetWidth>0),sig=[...r.children].filter(c=>c.offsetHeight>0&&!/num|pmeta|badges/.test(c.className)).map(c=>c.className.split(' ')[0]).join(',');
        return {tops:[...new Set(bs.map(b=>b.offsetTop))].length,n:bs.length,ws:Math.max(...bs.map(b=>b.offsetWidth))-Math.min(...bs.map(b=>b.offsetWidth)),maxH:Math.max(...bs.map(b=>b.offsetHeight)),clip:bs.filter(b=>b.scrollWidth>b.clientWidth+1).length,sig,over:r.scrollWidth>r.clientWidth+1,dist:r.querySelector('.dist').offsetHeight,net:r.querySelector('.net').offsetTop===r.querySelector('.dist').offsetTop}});
        return {n:rows.length,oneTop:out.every(o=>o.tops===1),sameN:new Set(out.map(o=>o.n)).size===1&&out[0].n>=2,eqW:out.every(o=>o.ws<=1),maxH:Math.max(...out.map(o=>o.maxH)),clip:out.reduce((a,o)=>a+o.clip,0),sigs:[...new Set(out.map(o=>o.sig))],over:out.some(o=>o.over),hdr:out.every(o=>o.net)}})()`);
      return R;
    };
    const P = await r2('phone', 390, 844, true, url);
    // C: sheet label vs handle at every snap (scrollTop 0 and scrolled)
    P.head = [];
    for (const sn of ['peek', 'half', 'full']) for (const st of [0, 400]) { await ev(`window.__sheet.snap('${sn}',true); document.querySelector('main').scrollTop=${st}`); await sleep(450);
      P.head.push(await ev(`(()=>{const l=document.querySelector('h1').getBoundingClientRect(),g=document.getElementById('grab').getBoundingClientRect();return ['${sn}',${st},Math.round(l.top),Math.round(g.bottom),l.height>0]})()`)); }
    const okTop = o => o && o.tops === undefined;
    const sub = P.plan.rows.map(r => r.sub);
    const A = ob => ob.doc <= ob.w && ob.main <= ob.mainC && ob.list <= ob.listC;
    const d = P.start && JSON.parse(P.start);
    const okA = A(P.ovfRoute) && A(P.ovfNearby) && !P.cards.over;
    const okB = P.cards.n >= 5 && P.cards.oneTop && P.cards.sameN && P.cards.eqW && P.cards.maxH <= 56 && P.cards.clip === 0 && P.cards.sigs.length === 1 && P.cards.hdr;
    const okC = P.head.every(([, , top, gb, vis]) => vis && top >= gb);
    const okD = P.dflt === 'My location|1' && P.glyph.typed && P.glyph.after === 'My location' && P.glyph.loc && P.glyph.inside && P.glyph.sz >= 30 && P.clear.v === '' && !P.clear.loc && d && d.from === '' && /28\.5\d*/.test(JSON.stringify(d.s)) && /-81\.3\d*/.test(JSON.stringify(d.s));
    const okE = /Set your battery % to see charge targets/.test(P.nobatt.t) && P.nobatt.input && P.plan.n >= 1 && sub.every(x => /^tl-sub tl-chg\|Arrive \d+% → Charge to \d+% · \d+ min$/.test(x)) && /^Arrive with \d+%$/.test(P.plan.dest)
      && P.cardNums.length === P.plan.n && P.cardNums.every(([a, c, t]) => t === `Arrive ${a}% → charge to ${c}%`) && P.lift.snap === 'full' && P.lift.top >= P.lift.grabBottom - 1 && P.lift.top < 120;
    console.log('ROUND2 phone:', JSON.stringify(P));
    console.log(okA ? 'ROUND2 A OK' : 'ROUND2 A FAIL', okB ? 'ROUND2 B OK' : 'ROUND2 B FAIL', okC ? 'ROUND2 C OK' : 'ROUND2 C FAIL', okD ? 'ROUND2 D OK' : 'ROUND2 D FAIL', okE ? 'ROUND2 E OK' : 'ROUND2 E FAIL');
    const C = await r2('car', 1200, 800, false, url + '?car=1');
    const dc = C.start && JSON.parse(C.start);
    const okCar = A(C.ovfRoute) && A(C.ovfNearby) && C.cards.n >= 5 && C.cards.oneTop && C.cards.sameN && C.cards.eqW && C.cards.clip === 0 && C.cards.sigs.length === 1 && C.glyph.inside && C.glyph.sz >= 44 && C.glyph.after === 'My location'
      && C.dflt === 'My location|1' && dc && dc.from === '' && /28\.5\d*/.test(JSON.stringify(dc.s)) && C.plan.rows.every(r => /tl-chg\|Arrive \d+% → Charge to \d+% · \d+ min$/.test(r.sub)) && C.cardNums.every(([a, c, t]) => t === `Arrive ${a}% → charge to ${c}%`);
    console.log('ROUND2 car:', JSON.stringify(C));
    console.log(okCar ? 'ROUND2 CAR OK' : 'ROUND2 CAR FAIL');
    await send('Emulation.setTouchEmulationEnabled', { enabled: false }); await send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 800, deviceScaleFactor: 1, mobile: false });
  }
  await ev("for (const k of ['car_batt','plan_adv_v1','adv_open','__stm']) localStorage.removeItem(k)");
  await ev("for (const k of ['tesla_pin','car_batt','car_open','trip_v1','plan_v1','wh_manual','__pm','__fixdate','sort_mode','__stest','__terr']) localStorage.removeItem(k)");
} finally { ws.close(); chrome.kill(); }
