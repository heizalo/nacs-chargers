// Live Orlando->Miami car-mode plan: swap-mode screenshots + checks. NACS_URL/NACS_CDP/NACS_PROFILE override. Writes evidence/mapswap_*.png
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
const CHECKJS = `(()=>{const M=document.querySelector('main').getBoundingClientRect(),P=document.querySelector('.swap-card'),B=document.querySelector('.swap-bar'),map=document.getElementById('map').getBoundingClientRect(),bad=[];if(document.querySelector('main #swapui'))bad.push('swap UI inside panel');for(const [n,e] of [['card',P],['bar',B]]){if(!e){bad.push(n+' missing');continue}const r=e.getBoundingClientRect();if(r.left<map.left-1||r.right>map.right+1||r.top<map.top-1||r.bottom>map.bottom+1)bad.push(n+' outside map');if(innerWidth>=900||document.body.classList.contains('narrow')){if(r.left<M.right-1&&r.right>M.left&&r.top<M.bottom&&r.bottom>M.top)bad.push(n+' overlaps panel')}}const bs=[...document.querySelectorAll('.swap-go,.swap-no,.swap-cx')].filter(b=>b.getBoundingClientRect().height<44);if(bs.length)bad.push('small buttons');return bad})()`;
const sleep = ms => new Promise(r => setTimeout(r, ms)), ev = async e => (await send('Runtime.evaluate', {expression: e, awaitPromise: true, returnByValue: true})).result.value;
fs.mkdirSync('evidence', {recursive: true});
for (const [W, H, name] of [[720, 1000, 'car720'], [1200, 800, 'car1200']]) {
  await send('Emulation.setDeviceMetricsOverride', {width: W, height: H, deviceScaleFactor: 1, mobile: false});
  await send('Page.navigate', {url: BASE + '/?car=1'}); await sleep(3000);
  await ev(`localStorage.clear(); localStorage.tesla_pin='000000'; localStorage.car_batt='25'`);
  await send('Page.navigate', {url: BASE + '/?car=1'}); await sleep(6500);
  await ev("document.getElementById('segr').click(); document.getElementById('from').value='Orlando, FL'; document.getElementById('dest').value='Miami, FL'; document.getElementById('rf').requestSubmit(); document.activeElement.blur()"); await sleep(22000);
  const id0 = await ev(`planNow[0].id`), nb0 = await ev(`(document.getElementById('nextbar')||{innerText:''}).innerText`);
  await ev(`document.querySelector('.stop-marker').click()`); await sleep(600);
  const n = await ev(`document.querySelectorAll('.swap-pin').length`);
  await ev(`document.querySelectorAll('.swap-pin')[0].click()`); await sleep(500);
  const card = await ev(`(document.querySelector('.swap-card')||{innerText:''}).innerText`);
  await ev(`document.querySelector('main').scrollTop=0`); await sleep(300);
  const sc = await send('Page.captureScreenshot', {format: 'png'}); fs.writeFileSync('evidence/mappop_' + name.replace('car1200','1200') + '.png', Buffer.from(sc.data, 'base64')); fs.writeFileSync('evidence/mapswap_' + name + '.png', Buffer.from(sc.data, 'base64'));
  const chk = await ev(CHECKJS);
  await ev(`[...document.querySelectorAll('.swap-go')].map(b=>b.click())`); await sleep(2500);
  const id1 = await ev(`planNow[0].id`), nb1 = await ev(`(document.getElementById('nextbar')||{innerText:''}).innerText`), left = await ev(`!document.getElementById('swapui')`);
  console.log(name, JSON.stringify({n, card, id0, id1, nb0: nb0.slice(0, 60), nb1: nb1.slice(0, 60), left, bad: chk}));
  if (!(n > 0 && /Use instead of Stop 1/.test(card) && id1 !== id0 && left && !chk.length)) fail++;
}
ch.kill(); console.log(fail ? 'MAPSWAP SHOTS FAIL' : 'MAPSWAP SHOTS OK'); process.exit(fail ? 1 : 0);
