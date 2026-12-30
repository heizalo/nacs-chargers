// Leg lines render check: restores fixtures/plan_v1.json (all Worker calls mocked) and counts map polylines. Serve app/ on :8767 first (PORT=n overrides).
// Usage: node app/leglines_shot.mjs  -> evidence/leglines_1200.png, evidence/leglines_car720.png, prints LEGLINES RENDER OK
import {spawn, execSync} from 'node:child_process'; import fs from 'node:fs';
try { execSync('rm -rf /tmp/nacs-chrome-leglines'); } catch (e) {}
const here = new URL('.', import.meta.url).pathname, port = 9337, URL0 = 'http://127.0.0.1:' + (process.env.PORT || 8767) + '/';
const ch = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', '--remote-debugging-port=' + port, '--user-data-dir=/tmp/nacs-chrome-leglines', '--no-first-run', '--window-size=800,600', 'about:blank'], {stdio: 'ignore'});
await new Promise(r => setTimeout(r, 2500));
const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const w = new WebSocket(list[0].webSocketDebuggerUrl); let id = 0; const cb = {};
w.onmessage = m => { const d = JSON.parse(m.data); if (cb[d.id]) cb[d.id](d.result); };
const send = (method, params = {}) => new Promise(r => { id++; cb[id] = r; w.send(JSON.stringify({id, method, params})); setTimeout(() => r({result: {value: 'TIMEOUT ' + method}}), 20000); });
await new Promise(r => w.onopen = r);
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
await send('Page.enable'); await send('Page.addScriptToEvaluateOnNewDocument', {source: `(()=>{const f=fetch;window.fetch=function(u,o){return String(u).includes('/vcp/status')?Promise.resolve(new Response('{"ok":true,"paired":false}',{status:200,headers:{'Content-Type':'application/json'}})):f.apply(this,arguments)}})()`}); await send('Page.addScriptToEvaluateOnNewDocument', {source: MOCK});
const PLAN = fs.readFileSync(here + 'fixtures/plan_v1.json', 'utf8'), P = JSON.parse(PLAN), nStops = P.items.filter(x => x.kind === 'stop').length;
const COUNT = `(()=>{const ps=[...document.querySelectorAll('.leaflet-overlay-pane path')];return {n:ps.length,dash:ps.filter(p=>p.getAttribute('stroke-dasharray')).length,cols:[...new Set(ps.map(p=>p.getAttribute('stroke')))],ops:ps.map(p=>p.getAttribute('stroke-opacity')).join(',')}})()`;
let fail = 0; fs.mkdirSync('evidence', {recursive: true});
for (const [W, H, q, name, done] of [[1200, 800, '?car=1', 'leglines_1200', []], [720, 1000, '?car=1', 'leglines_car720', ['0:' + P.items[0].c.id]]]) {
  await send('Emulation.setDeviceMetricsOverride', {width: W, height: H, deviceScaleFactor: 1, mobile: false});
  await send('Page.navigate', {url: URL0 + q}); await send('Runtime.evaluate', {expression: 'localStorage.clear()'}); await send('Page.navigate', {url: URL0 + q}); await new Promise(r => setTimeout(r, 2500));
  const before = (await send('Runtime.evaluate', {expression: COUNT, returnByValue: true})).result.value;
  const pl = JSON.stringify(Object.assign({}, P, {done}));
  await send('Runtime.evaluate', {expression: `localStorage.clear(); localStorage.setItem('plan_v1', ${JSON.stringify(pl)}); localStorage.tesla_pin='000000'; localStorage.car_batt='29'`});
  await send('Page.navigate', {url: URL0 + q}); await new Promise(r => setTimeout(r, 7000));
  const after = (await send('Runtime.evaluate', {expression: COUNT, returnByValue: true})).result.value;
  // base route (halo + line) is drawn only after a live search, not on a restored plan; legs = stops+1 (destination); connectors = dashed
  const base = after.ops.includes('0.2') ? 2 : 0, legs = after.n - base - after.dash, ok = legs === nStops + 1 && after.dash >= 1 && (!done.length || after.ops.includes('0.35'));
  console.log((ok ? 'ok ' : 'FAIL ') + name, 'before', JSON.stringify(before), 'after', JSON.stringify(after), 'legs', legs, 'stops', nStops); if (!ok) fail++;
  await send('Runtime.evaluate', {expression: "document.querySelector('main').scrollTop=0"}); await new Promise(r => setTimeout(r, 400));
  const sc = await send('Page.captureScreenshot', {format: 'png'}); fs.writeFileSync(`evidence/${name}.png`, Buffer.from(sc.data, 'base64'));
}
ch.kill(); console.log(fail ? 'LEGLINES RENDER FAIL' : 'LEGLINES RENDER OK'); process.exit(fail ? 1 : 0);
