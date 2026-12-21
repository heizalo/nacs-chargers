// Dry run ATL -> DC in car mode (1200x800) + phone. /car and /send mocked; /prices /status /terrain, geocode, OSRM LIVE. node >=22
import { spawn } from 'node:child_process'; import fs from 'node:fs';
const url = process.argv[2] || 'http://localhost:8766/', port = 9351, prof = `${process.env.TMPDIR || '/tmp'}/nacs-chrome-dry-${Date.now()}`;
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`, '--no-first-run', 'about:blank'], { stdio: 'ignore' });
await new Promise(r => setTimeout(r, 2500));
const t = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(x => x.type === 'page');
const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r);
let id = 0; const live = {}, pending = new Map(), hosts = {}, errs = [], mocked = [];
const CF = (process.env.TMPDIR || '/tmp') + '/dry_cache.json'; const cache = new Map(fs.existsSync(CF) ? JSON.parse(fs.readFileSync(CF, 'utf8')) : []); let hits = 0; // disk cache: re-running the script after a script bug costs zero extra Worker requests
ws.onmessage = m => { const j = JSON.parse(m.data); if (j.id && pending.has(j.id)) { pending.get(j.id)(j.result ?? j.error); pending.delete(j.id); }
  else if (j.method === 'Network.requestWillBeSent') { const h = new URL(j.params.request.url).host; hosts[h] = (hosts[h] || 0) + 1; }
  else if (j.method === 'Fetch.requestPaused') { // localhost is not CORS-allowed by the Worker: proxy /prices /status /terrain from node with the live Origin, answer with ACAO:*
    const q = j.params.request, H = [{ name: 'Access-Control-Allow-Origin', value: '*' }, { name: 'Access-Control-Allow-Headers', value: '*' }, { name: 'Access-Control-Allow-Methods', value: '*' }];
    (async () => { if (q.method === 'OPTIONS') return send('Fetch.fulfillRequest', { requestId: j.params.requestId, responseCode: 204, responseHeaders: H });
      const key = q.method + ' ' + q.url + ' ' + (q.postData || ''); // ONE live planning pass: identical Worker requests (all three modes, phone re-run) are answered from this cache
      if (!cache.has(key)) { const r = await fetch(q.url, { method: q.method, headers: { ...q.headers, Origin: 'https://heizalo.github.io' }, body: q.postData }); live[new URL(q.url).pathname] = (live[new URL(q.url).pathname] || 0) + 1; cache.set(key, { status: r.status, body: Buffer.from(await r.arrayBuffer()).toString('base64') }); fs.writeFileSync(CF, JSON.stringify([...cache])); } else hits++;
      const c = cache.get(key); send('Fetch.fulfillRequest', { requestId: j.params.requestId, responseCode: c.status, responseHeaders: [...H, { name: 'Content-Type', value: 'application/json' }], body: c.body }); })(); }
  else if (j.method === 'Runtime.exceptionThrown') errs.push(j.params.exceptionDetails.text + ' ' + (j.params.exceptionDetails.exception?.description || ''));
  else if (j.method === 'Runtime.consoleAPICalled' && j.params.type === 'error') errs.push(j.params.args.map(a => a.value ?? a.description).join(' ')); };
const send = (method, params = {}) => new Promise(r => { pending.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
const ev = async e => (await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true })).result?.value;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const pin = fs.readFileSync(process.env.HOME + '/.secrets/tesla/pin.txt', 'utf8').trim();
// /car -> asleep+stale without battery (manual 90% applies); /send -> fake ok. Both counted in window.__mock, never leave the page.
const MOCK = `(()=>{const f=window.fetch;window.__mock=[];window.fetch=function(u,o){const s=String(u);
 if(s.includes('tesla-send')&&(s.includes('/car')||s.includes('/send'))){window.__mock.push(s.split('workers.dev')[1]);const car=s.includes('/car');return Promise.resolve(new Response(JSON.stringify(car?{ok:true,state:'asleep',stale:true,lat:null,lon:null,gps_ts:null,ts:Date.now()-36e5}:{ok:true,queued:false}),{status:200,headers:{'Content-Type':'application/json'}}));}
 return f.apply(this,arguments)}})()`;
await send('Page.enable'); await send('Network.enable'); await send('Fetch.enable', { patterns: [{ urlPattern: '*tesla-send.heizalo.workers.dev/*' }] }); await send('Runtime.enable'); await send('Page.addScriptToEvaluateOnNewDocument', { source: MOCK });
const run = async (name, w, h, u, mob, shots) => {
  await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: !!mob });
  await send('Page.navigate', { url: u }); await sleep(3000);
  await ev(`localStorage.clear(); localStorage.tesla_pin=${JSON.stringify(pin)}`);
  await send('Page.navigate', { url: u }); await sleep(5000);
  // battery 90% via the Settings fields (Car card -> Battery now %)
  const set = await ev(`(()=>{const d=document.getElementById('carset');if(d)d.open=true;const i=[...document.querySelectorAll('input')].find(x=>/batt/i.test(x.id+x.name+(x.closest('label')?.textContent||'')+(x.parentNode.textContent||'')));if(!i)return 'no input';i.value='90';i.dispatchEvent(new Event('input',{bubbles:true}));i.dispatchEvent(new Event('change',{bubbles:true}));i.blur();return 'set '+i.id+' ls='+localStorage.car_batt})()`);
  console.log(name, 'battery:', set); await sleep(1000);
  const t0 = Date.now();
  await ev("document.getElementById('segr').click(); document.getElementById('from').value='Hartsfield-Jackson Atlanta International Airport'; document.getElementById('dest').value='Dupont Circle, Washington, DC'; document.getElementById('rf').requestSubmit(); document.activeElement.blur()");
  let ready = false; for (let i = 0; i < 120; i++) { await sleep(1000); if (await ev("!!document.querySelector('#plan .tl-row.pstop, #plan .tl-dest') && /Ready|Check|Total/.test(document.getElementById('plan').innerText) && !/Pricing…/.test(document.getElementById('plan').innerText) && !/Checking/i.test((document.getElementById('ready')||{}).innerText||'')")) { ready = true; break; } }
  const secs = (Date.now() - t0) / 1000; await sleep(1500);
  await ev("(()=>{const cs=document.getElementById('carset');if(cs)cs.open=false;document.documentElement.style.scrollBehavior='auto'})()");
  await shots(secs, ready);
};
const snap = async f => fs.writeFileSync('evidence/' + f, Buffer.from((await send('Page.captureScreenshot')).data, 'base64'));
const data = {};
await run('car', 1200, 800, url + '?car=1', false, async (secs, ready) => {
  data.secs = secs; data.ready = ready;
  data.plan = await ev("document.getElementById('plan').innerText");
  data.rows = await ev(`JSON.stringify([...document.querySelectorAll('#plan .tl-row.pstop')].map((r,i)=>({name:r.querySelector('.tl-name').title||r.querySelector('.tl-name').textContent,txt:r.innerText.replace(/\\n+/g,' | '),backup:!!r.querySelector('.tl-bk'),nobk:!!r.querySelector('.nobk'),net:planNow[i].s.ev_network,arrive:planNow[i].arrive,chargeTo:planNow[i].chargeTo,min:planNow[i].minutes,cost:planNow[i].cost&&planNow[i].cost.cost,unv:!!planNow[i].unverified})))`);
  data.mock = await ev('window.__mock');
  const ph = await ev("(()=>{const p=document.getElementById('plan').getBoundingClientRect();return [window.scrollY+p.top, p.height]})()");
  const H = ph[1], top = ph[0]; data.planH = H;
  const sc = y => ev(`(()=>{const l=document.querySelector('.wide2 #list, #list');const el=document.getElementById('plan');let p=el.parentElement;while(p&&p.scrollHeight<=p.clientHeight+2)p=p.parentElement;(p||document.scrollingElement).scrollTop=${y};return (p||document.scrollingElement).scrollTop})()`);
  await ev("document.getElementById('plan').scrollIntoView({block:'start'})"); await sleep(600); await snap('dryrun_atl_dc_car_1.png');
  data.sc2 = await sc(await ev("(()=>{let p=document.getElementById('plan').parentElement;while(p&&p.scrollHeight<=p.clientHeight+2)p=p.parentElement;return (p||document.scrollingElement).scrollTop+700})()")); await sleep(600); await snap('dryrun_atl_dc_car_2.png'); await snap('dryrun_atl_dc_car.png');
  // Modes: Fastest / Cheapest / Balanced from one plan (switching re-plans from the cached pool); Balanced view last, with the trade-off line
  data.modes = {}; await ev("document.documentElement.style.scrollBehavior='auto'");
  for (const m of ['fastest', 'cheapest', 'balanced']) { const t1 = Date.now(); await ev(`document.getElementById('pm_${m}').click()`); await sleep(2500); data.modes[m] = await ev(`(()=>{try{return {tot:(document.getElementById('plantotals')||{}).innerText,trade:(document.getElementById('tradeoff')||{}).innerText||'',stops:planNow.length,names:planNow.map(c=>c.name).join(' > '),rates:planNow.map(c=>c.cost&&c.cost.rate!=null?c.cost.rate.toFixed(2):'?').join(' / '),detour:planNow.reduce((a,c)=>a+(c.detour_mi||0),0).toFixed(1),est:planNow.some(c=>!c.cost||c.cost.cost==null)}}catch(e){return {err:String(e)}}})()`); data.modes[m] = data.modes[m] || {err:'undefined'}; data.modes[m].ms = Date.now() - t1; await sleep(1200); }
  await ev("document.getElementById('plan').scrollIntoView({block:'start'})"); await sleep(600); await snap('dryrun_atl_dc_modes_car.png');
});
await run('phone', 390, 844, url, true, async () => { await ev("document.getElementById('plan').scrollIntoView({block:'start'})"); await sleep(600); await snap('dryrun_atl_dc_phone.png'); data.phoneMock = await ev('window.__mock'); await ev("document.querySelector('#plan .tl-bk').click()"); await sleep(500); await snap('dryrun_backup_open_phone.png'); });
data.hosts = hosts; data.live = live; data.cacheHits = hits; data.errs = errs;
fs.writeFileSync('/tmp/dry.json', JSON.stringify(data, null, 1)); console.log(JSON.stringify(data, null, 1));
chrome.kill(); process.exit(0);
