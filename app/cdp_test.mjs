// Headless end-to-end check: spoof GPS, load the page, count rows, verify Navigate link. node >=22.
import { spawn } from 'node:child_process';
const url = process.argv[2] || 'https://heizalo.github.io/nacs-chargers/';
const port = 9333, prof = `${process.env.TMPDIR || '/tmp'}/nacs-chrome-${Date.now()}`;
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
try {
  await send('Browser.grantPermissions', { permissions: ['geolocation'], origin: new URL(url).origin });
  await send('Emulation.setGeolocationOverride', { latitude: 28.54, longitude: -81.38, accuracy: 10 });
  await send('Page.navigate', { url }); await sleep(8000);
  console.log('msg:', await ev("document.getElementById('msg').textContent"));
  const rows = await ev("document.querySelectorAll('.row').length"); console.log('rows:', rows);
  console.log('tesla rows:', await ev("[...document.querySelectorAll('.row .net')].filter(e=>/tesla/i.test(e.textContent)).length"));
  console.log('first row:\n' + await ev("document.querySelector('.row')?.innerText"));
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
  const wide = await ev(`(()=>{const m=document.getElementById('map').getBoundingClientRect(),l=document.querySelector('main').getBoundingClientRect();
    const vis=[...document.querySelectorAll('.row')].filter(r=>{const b=r.getBoundingClientRect();return b.top>=0&&b.bottom<=innerHeight}).length;
    return {mapLeft:m.left,listRight:l.right,mapH:m.height,mapW:m.width,tiles:document.querySelectorAll('.leaflet-tile').length,vis,rows:document.querySelectorAll('.row').length}})()`);
  console.log('wide layout:', JSON.stringify(wide), '|', wide.mapLeft >= wide.listRight && wide.mapH >= 600 && wide.tiles > 0 && wide.vis >= 3 ? 'WIDE OK' : 'WIDE FAIL');
  await ev("localStorage.tesla_pin='000000'"); await send('Page.navigate', { url }); await sleep(8000); await ev("window.scrollTo(0,0)");
  const wc = await ev(`(()=>{const c=document.getElementById('carcard').getBoundingClientRect();return {cardH:Math.round(c.height),vis:[...document.querySelectorAll('.row')].filter(r=>{const b=r.getBoundingClientRect();return b.top>=0&&b.bottom<=innerHeight}).length}})()`);
  console.log('wide + car card (PIN set):', JSON.stringify(wc), '|', wc.cardH > 0 && wc.cardH <= 110 && wc.vis >= 2 ? 'WIDE CARD OK' : 'WIDE CARD FAIL');
  fs0.writeFileSync('evidence/redesign_car.png', Buffer.from((await send('Page.captureScreenshot')).data, 'base64'));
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
  await ev("localStorage.tesla_pin='000000'; localStorage.car_batt='30'; localStorage.car_open='1'"); await send('Page.navigate', { url }); await sleep(7000);
  console.log('car card:', JSON.stringify(await ev("document.getElementById('carcard').innerText")));
  await ev("document.getElementById('segr').click(); document.getElementById('from').value='Orlando, FL'; document.getElementById('dest').value='Tampa, FL'; document.getElementById('rf').requestSubmit()");
  await sleep(16000);
  const p30 = await ev("document.getElementById('plan').innerText"), n30 = await ev("document.querySelectorAll('#plan .pstop .pname').length");
  console.log('plan @30%:', JSON.stringify(p30));
  const lastKnown = await ev("document.getElementById('carcard').innerText.includes('last known')");
  console.log(`PLAN E2E 30%: stops=${n30} offline-last-known=${lastKnown} |`, n30 >= 1 && /Charging plan/.test(p30) && /estimates/.test(p30) && lastKnown ? 'PLAN30 OK' : 'PLAN30 FAIL');
  await ev("document.getElementById('carset').open=false");
  await planShot('evidence/plan_car.png', 1200, 800, false);
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await send('Page.navigate', { url }); await sleep(6000);  // fresh load at phone size (resizing the live page leaves Leaflet at the wide size)
  await ev("document.getElementById('segr').click(); document.getElementById('from').value='Orlando, FL'; document.getElementById('dest').value='Tampa, FL'; document.getElementById('rf').requestSubmit(); document.activeElement.blur()"); await sleep(16000);
  await planShot('evidence/plan_phone.png', 390, 844, true);
  await ev("document.getElementById('plansend').click()"); await sleep(1500);
  console.log('sent texts:', JSON.stringify(await ev("window.__sent")), '| button now:', await ev("document.getElementById('plansend').textContent"));
  await ev("[...document.querySelectorAll('#plan button')].find(b=>b.textContent==='Add stop').click()"); await sleep(1500);
  console.log('trip after plan Add stop:', JSON.stringify(await ev("document.getElementById('trip').innerText.slice(0,60)")));
  await ev("const i=document.getElementById('car_batt'); i.value='90'; i.dispatchEvent(new Event('change'))"); await sleep(1500);
  const p90 = await ev("document.getElementById('plan').innerText");
  console.log('plan @90%:', JSON.stringify(p90), '|', /No charging needed — arrive ~\d+%/.test(p90) ? 'PLAN90 OK' : 'PLAN90 FAIL');
  await ev("localStorage.removeItem('tesla_pin'); localStorage.removeItem('car_batt'); localStorage.removeItem('car_open')");

  // ---- CAR mode: ?car=1 at 1200x800, /car mocked via localStorage.__carmock (online | low | offline) ----
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `(()=>{const f=window.fetch;window.fetch=function(u,o){const s=String(u);
    if(s.includes('tesla-send')&&s.includes('/car')){const m=localStorage.__carmock;if(m==='online'||m==='low')return Promise.resolve(new Response(JSON.stringify({ok:true,state:'online',battery_level:m==='low'?30:55,battery_range:m==='low'?85:150,lat:28.5421,lon:-81.3790,gps_ts:Date.now(),stale:false,ts:Date.now()}),{status:200,headers:{'Content-Type':'application/json'}}));
      if(m==='offline')return Promise.resolve(new Response(JSON.stringify({ok:true,state:'asleep',stale:true,lat:null,lon:null,heading:null,gps_ts:null,ts:Date.now()-3600000,battery_level:55}),{status:200,headers:{'Content-Type':'application/json'}}));}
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
    return {car:document.body.classList.contains('car'),title:parseFloat(getComputedStyle(t).fontSize),minBtn:Math.min(...bs.map(b=>b.getBoundingClientRect().height)),nBtn:bs.length,
      share:bs.filter(b=>/^share/i.test(b.textContent)).length,send:bs.filter(b=>b.textContent==='Send to car').length,pct:parseFloat(getComputedStyle(document.querySelector('.cpct')).fontSize),
      base:parseFloat(getComputedStyle(document.body).fontSize),inp:Math.min(...[...document.querySelectorAll('input[type=text],input:not([type])')].filter(vis).map(i=>i.getBoundingClientRect().height)),
      mapLeft:document.getElementById('map').getBoundingClientRect().left,mapH:document.getElementById('map').getBoundingClientRect().height,tiles:document.querySelectorAll('.leaflet-tile').length,
      card:document.getElementById('carcard').innerText.replace(/\\n/g,' | ')}})()`);
  console.log('CAR online:', JSON.stringify(on), JSON.stringify(ui));
  const onOk = ui.car && ui.title >= 24 && ui.minBtn >= 56 && ui.share === 0 && ui.send > 0 && ui.pct >= 40 && ui.base >= 20 && ui.inp >= 56 && ui.mapLeft >= 520 && ui.tiles > 0 && /Position: car/.test(on.msg) && on.rows > 0 && on.tesla === 0;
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
  const planOk = /Charging plan/.test(cp) && /\(car\)/.test(cp);
  await ev("document.documentElement.style.scrollBehavior='auto'; window.scrollTo(0,0); document.querySelector('main').scrollTop=0"); await sleep(1200);
  fs.writeFileSync('evidence/car_mode_plan.png', Buffer.from((await send('Page.captureScreenshot')).data, 'base64'));
  console.log(`CAR flags: online=${onOk} offline=${offOk} plainNotCar=${!plain} plan=${planOk} |`, onOk && offOk && !plain && planOk ? 'CAR OK' : 'CAR FAIL');
  await ev("localStorage.removeItem('tesla_pin'); localStorage.removeItem('__carmock')");

  // ---- REGRESSION (QA fixes): /car hang, send guard, route race, trip/plan layout, plan settings. /car and /send are fully mocked. ----
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `(()=>{const f=window.fetch;let osrmN=0;window.__rgSends=0;window.fetch=function(u,o){const s=String(u);
    const J=(b,st)=>new Response(JSON.stringify(b),{status:st||200,headers:{'Content-Type':'application/json'}});
    if(s.includes('tesla-send')&&s.includes('/car')){const m=localStorage.__rg;
      if(m==='hang')return new Promise((_,rej)=>{const sg=o&&o.signal;if(sg)sg.addEventListener('abort',()=>rej(new DOMException('aborted','AbortError')))});
      if(m==='low')return Promise.resolve(J({ok:true,state:'online',battery_level:30,battery_range:85,lat:28.5421,lon:-81.3790,gps_ts:Date.now(),stale:false,ts:Date.now()}));}
    if(s.includes('tesla-send')&&s.includes('/send')){window.__rgSends++;return new Promise(r=>setTimeout(()=>r(J({ok:true,queued:false})),1500));}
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
  await setIn('car_reserve', '0'); await sleep(300);
  const r0 = await ev("localStorage.car_reserve + '|' + /0% reserve/.test(document.getElementById('plan').innerText)");
  await setIn('car_batt', '150'); await sleep(300);
  const hint = await ev("(document.getElementById('hint_car_batt')||{}).textContent + '|' + localStorage.getItem('car_batt')");
  await setIn('car_whmi', '-50'); await sleep(300);
  const hint2 = await ev("!!document.getElementById('hint_car_whmi') + '|' + localStorage.getItem('car_whmi')");
  console.log(`regress settings: reserve0=${r0} batt150 hint=${hint} whmi-50 hint=${hint2}`);
  const rgSet = r0 === 'true' || r0 === '0|true'; 
  const nanOk = !(await ev("/NaN/.test(document.body.innerText)"));
  const setOk = r0 === '0|true' && /enter 0–100/.test(hint) && /\|null$/.test(hint) && hint2 === 'true|null';
  console.log('REGRESS flags: hang=' + rgHang, 'send=' + rgSend, 'route=' + rgRoute, 'layout=' + rgLayout, 'settings=' + setOk, 'noNaN=' + nanOk, '|', rgHang && rgSend && rgRoute && rgLayout && setOk && nanOk ? 'REGRESS OK' : 'REGRESS FAIL');
  await ev("localStorage.removeItem('tesla_pin'); localStorage.removeItem('__rg'); localStorage.removeItem('__rgdelay'); localStorage.removeItem('car_reserve'); localStorage.removeItem('car_open')");
} finally { ws.close(); chrome.kill(); }
