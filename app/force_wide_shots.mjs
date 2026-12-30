// Preview car mode at a narrow viewport (the Tesla browser reports < 900 px): FORCE_WIDE must give the two-pane layout.
// Serve app/ on :8766 first. Writes evidence/force_<name>.png and prints layout numbers. Usage: node app/force_wide_shots.mjs
import {spawn, execSync} from 'node:child_process'; import fs from 'node:fs';
try { execSync('rm -rf ' + (process.env.NACS_PROFILE || '/tmp/nacs-chrome-force-overflow')); } catch (e) {} // stale profile serves a cached index.html
const BASE = process.env.NACS_URL || 'http://127.0.0.1:8766', PROF = process.env.NACS_PROFILE || '/tmp/nacs-chrome-force-overflow'; // override to run beside another worker
const here = new URL('.', import.meta.url).pathname;
const port = +process.env.NACS_CDP || 9336; // not 9333: cdp_test.mjs owns that port; sharing it hijacks the e2e tab
const ch = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', '--remote-debugging-port=' + port, '--user-data-dir=' + PROF + '', '--no-first-run', '--window-size=800,600', 'about:blank'], {stdio: 'ignore'});
await new Promise(r => setTimeout(r, 2500));
const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const w = new WebSocket(list[0].webSocketDebuggerUrl); let id = 0; const cb = {};
w.onmessage = m => { const d = JSON.parse(m.data); if (cb[d.id]) cb[d.id](d.result); };
const send = (method, params = {}) => new Promise(r => { id++; cb[id] = r; w.send(JSON.stringify({id, method, params})); setTimeout(() => r({result: {value: 'TIMEOUT ' + method}}), 20000); }); // a hung CDP call must not stall the run
await new Promise(r => w.onopen = r);
const sizes = process.argv[2] ? [process.argv[2].split('x').map(Number).concat(['?car=1', 'car' + process.argv[2]])] : [[800, 600, '?car=1', 'car800'], [1024, 640, '?car=1', 'car1024'], [1200, 800, '?car=1', 'car1200'], [390, 844, '', 'phone']];
let fail = 0;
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
await send('Page.enable'); await send('Page.addScriptToEvaluateOnNewDocument', {source: `(()=>{const f=fetch;window.fetch=function(u,o){return String(u).includes('/vcp/status')?Promise.resolve(new Response('{"ok":true,"paired":false}',{status:200,headers:{'Content-Type':'application/json'}})):f.apply(this,arguments)}})()`}); await send('Page.addScriptToEvaluateOnNewDocument', {source: MOCK}); // vcp/status mocked: unpaired -> 'pair the virtual key' hint // /car /send /trip /prices /status /terrain /selftest mocked (copied from next_test.mjs)
for (const [W, H, q, name] of sizes) {
  await send('Emulation.setDeviceMetricsOverride', {width: W, height: H, deviceScaleFactor: 1, mobile: W < 600});
  await send('Page.navigate', {url: BASE + '/' + q}); await new Promise(r => setTimeout(r, 4000));
  const r = await send('Runtime.evaluate', {expression: `(()=>{const m=document.querySelector('main').getBoundingClientRect();const g=document.getElementById('map').getBoundingClientRect();return {w:innerWidth,main:[m.left|0,m.top|0,m.width|0,m.height|0],map:[g.left|0,g.width|0,g.height|0],tf:getComputedStyle(document.querySelector('main')).transform,foot:document.getElementById('carlink').textContent}})()`, returnByValue: true});
  const v = r.result.value, side = v.main[2] < v.w * .6 && v.main[3] > H * .8 && v.tf === 'none';
  if (q ? !side : side) fail++;
  console.log(name, side ? 'two-pane' : 'sheet', JSON.stringify(v));
  const sc = await send('Page.captureScreenshot', {format: 'png'}); fs.writeFileSync(`evidence/force_${name}.png`, Buffer.from(sc.data, 'base64'));
}
if (!process.argv[2]) {
// ---- OVERFLOW: car mode WITH a saved plan + Next-stop bar + nudge; nothing inside main may leave main ----
const PLAN = fs.readFileSync(here + 'fixtures/plan_v1.json', 'utf8'), P = JSON.parse(PLAN); if (process.env.SEED_DONE) P.done = [P.items.find(x => x.kind === 'stop').key]; // Stop 1 reached -> collapsed row
const PLANJ = JSON.stringify(P);
const CHECK = `(()=>{const M=document.querySelector('main'),m=M.getBoundingClientRect(),bad=[],d=e=>(e.id?'#'+e.id:'')+'.'+String(e.className&&e.className.baseVal!==undefined?e.className.baseVal:e.className).trim().split(/\\s+/).join('.')+'<'+e.tagName.toLowerCase()+'>'+(e.textContent||'').trim().slice(0,28);
 for(const e of M.querySelectorAll('*')){const cs=getComputedStyle(e);if(cs.display==='none'||cs.visibility==='hidden'||e.closest('[hidden]')||e.closest('.sr-only')||e.classList.contains('sr-only'))continue;const r=e.getBoundingClientRect();if(!r.width&&!r.height)continue;
  if(r.right>m.right+1||r.left<m.left-1)bad.push('out '+d(e)+' L'+Math.round(r.left)+' R'+Math.round(r.right));
  else if((cs.overflowX==='hidden'||cs.overflowX==='clip')&&e.scrollWidth>e.clientWidth+1&&cs.textOverflow!=='ellipsis'&&e.textContent.trim())bad.push('clip '+d(e)+' '+e.scrollWidth+'>'+e.clientWidth);}
 if(M.scrollWidth>M.clientWidth)bad.push('main scrollWidth '+M.scrollWidth+'>'+M.clientWidth);
 const n=document.getElementById('precond'),ov=[];if(n){const tx=n.querySelector('span'),rg=document.createRange();rg.selectNodeContents(tx);const tr=[...rg.getClientRects()];for(const b of n.querySelectorAll('button')){const br=b.getBoundingClientRect();if(tr.some(t=>t.left<br.right-1&&t.right>br.left+1&&t.top<br.bottom-1&&t.bottom>br.top+1))ov.push(b.textContent)}}
 const nb=document.getElementById('nextbar'),g=document.getElementById('map').getBoundingClientRect();
 return {bad,ov,nudge:!!n,nextbar:!!nb&&!nb.hidden,btns:[...(nb?nb.querySelectorAll('button'):[]),...document.querySelectorAll('#carrefresh,#carwake,#replanfrozen,#precondsend')].map(b=>b.textContent.trim()),hint:!!document.getElementById('wthint'),stopsRows:document.querySelectorAll('#plan .tl-row.pstop,#plan .tl-item').length,main:[Math.round(m.left),Math.round(m.width)],mapVisible:Math.round(innerWidth-m.right),iw:innerWidth}})()`;
const s1 = P.items.find(x => x.kind === 'stop').c.s;
for (const [W, H] of [[560, 800], [640, 900], [720, 1000], [800, 600], [1200, 800]]) {
  const name = W + 'x' + H;
  await send('Emulation.setDeviceMetricsOverride', {width: W, height: H, deviceScaleFactor: 1, mobile: false});
  await send('Emulation.setGeolocationOverride', {latitude: s1.latitude - 0.2, longitude: s1.longitude, accuracy: 10});
  await send('Page.navigate', {url: BASE + '/?car=1'}); await new Promise(r => setTimeout(r, 2500));
  // car ~19 min from stop 1 (straight line x1.25 at route pace) -> nudge; fresh gps_ts so etaToStop accepts it
  await send('Runtime.evaluate', {expression: `localStorage.clear(); localStorage.setItem('plan_v1', ${JSON.stringify(PLANJ)}); localStorage.tesla_pin='000000'; localStorage.car_batt='29'; localStorage.car_open='1'; localStorage.__car=JSON.stringify({lat:${s1.latitude - 0.2},lon:${s1.longitude},battery_level:29,battery_range:84,charging_state:'Disconnected',state:'online'})`});
  await send('Page.navigate', {url: BASE + '/?car=1'}); await new Promise(r => setTimeout(r, 7000));
  const r = (await send('Runtime.evaluate', {expression: CHECK, returnByValue: true})).result.value;
  const good = r && !r.bad.length && !r.ov.length && r.nudge && r.nextbar && r.btns.length >= 5 && r.hint;
  console.log((good ? 'OVERFLOW OK ' : 'OVERFLOW FAIL ') + name, JSON.stringify(r));
  if (!good) fail++;
  await send('Runtime.evaluate', {expression: process.env.SEED_DONE ? "(()=>{const m=document.querySelector('main');m.scrollTop=document.getElementById('plan').offsetTop*0.8})()" : "document.querySelector('main').scrollTop=0"}); await new Promise(r => setTimeout(r, 400));
  const sc = await send('Page.captureScreenshot', {format: 'png'}); fs.mkdirSync('evidence', {recursive: true}); fs.writeFileSync(process.env.SEED_DONE && name === '720x1000' ? 'evidence/uifixes_car720.png' : `evidence/force_${name}_plan.png`, Buffer.from(sc.data, 'base64'));
}
}
ch.kill(); console.log(fail ? 'FORCEWIDE FAIL' : 'FORCEWIDE OK'); process.exit(fail ? 1 : 0);
