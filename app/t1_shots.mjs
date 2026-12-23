// Clean scroll-0 shots (phone 390x844@2x, car 1200x800@2x). usage: node app/aesthetic_shots.mjs <url> <outdir> <prefix> [live]
// Mocks /car /send /prices /status /terrain /selftest; never reaches the real Worker command endpoints.
import { spawn } from 'node:child_process'; import fs from 'node:fs';
const [url, outdir, prefix, live] = process.argv.slice(2);
const port = 9355, prof = `${process.env.TMPDIR || '/tmp'}/nacs-chrome-${Date.now()}`;
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`, '--no-first-run', 'about:blank'], { stdio: 'ignore' });
await new Promise(r => setTimeout(r, 2500));
const [{ webSocketDebuggerUrl }] = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const ws = new WebSocket(webSocketDebuggerUrl); await new Promise(r => ws.onopen = r);
let id = 0; const pend = new Map();
ws.onmessage = m => { const j = JSON.parse(m.data); if (pend.has(j.id)) { pend.get(j.id)(j.result ?? j.error); pend.delete(j.id); } };
const send = (method, params = {}) => new Promise(r => { pend.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
const ev = async e => (await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true })).result?.value;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let pm = fs.readFileSync(new URL('./cdp_test.mjs', import.meta.url), 'utf8').split('const PRICE_MOCK = String.raw`')[1].split('`;\ntry {')[0].replace('${process.env.MAPKIT===\'0\'}', 'false');
if (live) pm = pm.replace(/\n  if\(s\.includes\('tesla-send'\)&&s\.includes\('\/mapkit_token'\)\).*\n/, '\n');
const CAR = `(()=>{const f=window.fetch,J=o=>new Response(JSON.stringify(o),{status:200,headers:{'Content-Type':'application/json'}});window.fetch=function(u,o){const s=String(u);
 if(s.includes('tesla-send')&&s.includes('/car'))return Promise.resolve(J({ok:true,state:'online',battery_level:55,battery_range:150,lat:45.11,lon:-93.35,heading:90,gps_ts:Date.now(),stale:false,ts:Date.now()}));
 if(s.includes('tesla-send')&&s.includes('/send'))return Promise.resolve(J({ok:true,queued:true}));
 return f.apply(this,arguments)}})()`;
await send('Page.enable'); await send('Page.addScriptToEvaluateOnNewDocument', { source: pm });
const TYP = `(()=>{const f=window.fetch;window.fetch=function(u,o){const p=f.apply(this,arguments);if(!String(u).includes('/prices'))return p;return p.then(async r=>{try{const j=await r.clone().json();j.forEach((x,i)=>{if(x&&i%5===1)Object.assign(x,{source:'typical',price_kwh:0.63,notes:'EVgo: app-only; typical national average.'})});return new Response(JSON.stringify(j),{status:200,headers:{'Content-Type':'application/json'}})}catch(e){return r}})}})()`;
await send('Page.addScriptToEvaluateOnNewDocument', { source: TYP }); await send('Page.addScriptToEvaluateOnNewDocument', { source: CAR });
await send('Browser.grantPermissions', { permissions: ['geolocation'], origin: new URL(url).origin });
await send('Emulation.setGeolocationOverride', { latitude: 45.11, longitude: -93.35, accuracy: 10 });
const DIAG = `(()=>{const W=innerWidth,o=[];document.querySelectorAll('body *').forEach(e=>{const r=e.getBoundingClientRect();if(r.width&&(r.right>W+1||r.left<-1)&&!e.closest('#map'))o.push((e.tagName+'.'+(e.className&&e.className.baseVal===undefined?e.className:'')+'#'+e.id).slice(0,60)+' L'+Math.round(r.left)+' R'+Math.round(r.right))});const m=document.querySelector('main');return JSON.stringify({W,doc:document.documentElement.scrollWidth,body:document.body.scrollWidth,main:[m.scrollWidth,m.clientWidth],o:o.slice(0,15)})})()`;
const shot = async (name, w, h, u, mob) => {
  await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile: !!mob });
  if (mob) await send('Emulation.setTouchEmulationEnabled', { enabled: true });
  await send('Page.navigate', { url: u }); await sleep(2500);
  await ev("localStorage.tesla_pin='000000'; localStorage.__carmock='online'; localStorage.__pm='mock'; localStorage.removeItem('plan_v1')");
  await send('Page.navigate', { url: u }); await sleep(7000);
  await ev("(()=>{const q=document.getElementById('q');q.value='55443';document.getElementById('f').requestSubmit();q.blur()})()"); await sleep(9000);
  await ev("document.querySelector('main').scrollTop=0;window.scrollTo(0,0)"); await sleep(500);
  console.log(name, await ev("document.getElementById('msg').textContent"), await ev("document.querySelectorAll('.row').length"), 'rows', await ev("window.__sheet?window.__sheet.state():'-'"));
  if (process.env.DIAG) console.log('DIAG', name, await ev(DIAG));
  fs.writeFileSync(`${outdir}/${prefix}_${name}.png`, Buffer.from((await send('Page.captureScreenshot')).data, 'base64'));
};

const rowShot = async (name, re) => {
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }); await send('Emulation.setTouchEmulationEnabled', { enabled: true });
  await send('Page.navigate', { url }); await sleep(2500);
  await ev("localStorage.tesla_pin='000000'; localStorage.__carmock='online'; localStorage.__pm='mock'; localStorage.removeItem('plan_v1')");
  await send('Page.navigate', { url }); await sleep(7000);
  await ev("(()=>{const q=document.getElementById('q');q.value='55443';document.getElementById('f').requestSubmit();q.blur()})()"); await sleep(9000);
  await ev("window.__sheet&&window.__sheet.snap('full',true)"); await sleep(800);
  console.log(name, await ev(`(()=>{const r=[...document.querySelectorAll('.row')].find(r=>${re}.test(r.querySelector('.prc').textContent));if(!r)return 'NOROW';r.scrollIntoView({block:'start'});return r.querySelector('.prc').textContent})()`));
  await sleep(600);
  fs.writeFileSync(`${outdir}/${prefix}_${name}.png`, Buffer.from((await send('Page.captureScreenshot')).data, 'base64'));
};
await rowShot('card_typical', '/typical · price in app/'); await rowShot('card_unposted', '/Price not posted/');
for (const [name, w, h, u, mob] of [['plan_phone', 390, 844, url, true], ['plan_car', 1200, 800, url + '?car=1', false]]) {
  await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile: mob }); await send('Emulation.setTouchEmulationEnabled', { enabled: mob });
  await send('Page.navigate', { url: u }); await sleep(7000);
  await ev("document.getElementById('segr').click(); document.getElementById('from').value='Minneapolis, MN'; document.getElementById('dest').value='Chicago, IL'; document.getElementById('rf').requestSubmit(); document.activeElement.blur()"); await sleep(28000);
  await ev("document.querySelector('main').scrollTop=0;window.scrollTo(0,0);window.__sheet&&window.__sheet.snap('full',true)"); await sleep(800);
  await ev("(document.getElementById('plan').scrollIntoView({block:'start'}))"); await sleep(500);
  console.log(name, await ev("document.getElementById('plantotals')?document.getElementById('plantotals').innerText:'NOTOTALS'"));
  fs.writeFileSync(`${outdir}/${prefix}_${name}.png`, Buffer.from((await send('Page.captureScreenshot')).data, 'base64'));
}
chrome.kill(); process.exit(0);
