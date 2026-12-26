// Screenshots of the plan card with trip status (car 1200x800 ?car=1, phone 390x844). /trip mocked; nothing reaches the Worker's Tesla routes. node >=22.
import { spawn } from 'node:child_process'; import fs from 'node:fs';
const base = process.argv[2] || 'http://localhost:8766/index.html', port = 9366, prof = `${process.env.TMPDIR || '/tmp'}/nacs-chrome-${Date.now()}`;
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`, '--no-first-run', 'about:blank'], { stdio: 'ignore' });
await new Promise(r => setTimeout(r, 2500));
const [{ webSocketDebuggerUrl }] = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const ws = new WebSocket(webSocketDebuggerUrl); await new Promise(r => ws.onopen = r);
let id = 0; const pending = new Map(); ws.onmessage = m => { const j = JSON.parse(m.data); if (pending.has(j.id)) { pending.get(j.id)(j.result ?? j.error); pending.delete(j.id); } };
const send = (method, params = {}) => new Promise(r => { pending.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
const ev = async e => (await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true })).result?.value, sleep = ms => new Promise(r => setTimeout(r, ms));
fs.mkdirSync('evidence/tripmode', { recursive: true });
try {
  await send('Page.enable'); await send('Page.addScriptToEvaluateOnNewDocument', { source: `(()=>{const f=window.fetch;window.__tmSt=null;window.fetch=function(u,o){const s=String(u);
    if(/workers\\.dev\\/trip/.test(s)){const b=o&&o.body?JSON.parse(o.body):null;if(/\\/start$/.test(s)&&b)window.__tmSt={ok:true,active:true,current_index:1,mode:'charging',asleep:false,auto_send:true,car:{soc:68,charging_state:'Charging'},stops:b.stops.map((x,i)=>({...x,status:i===0?'done':i===1?'charging':'pending',sent_at:i===0?Date.now():null})),destination:{...b.destination,status:'pending'}};
      return Promise.resolve(new Response(JSON.stringify(window.__tmSt||{ok:true,active:false}),{status:200,headers:{'content-type':'application/json'}}))}
    return f.apply(this,arguments)}})()` });
  await send('Emulation.setGeolocationOverride', { latitude: 28.5421, longitude: -81.379, accuracy: 20 });
  for (const [tag, w, h, mob, url] of [['car_1200x800', 1200, 800, false, base + '?car=1'], ['phone_390x844', 390, 844, true, base]]) {
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: mob ? 2 : 1, mobile: mob });
    await send('Page.navigate', { url: 'about:blank' }); await send('Page.navigate', { url }); await sleep(3000);
    await ev("localStorage.tesla_pin='000000'; localStorage.car_batt='25'; localStorage.plan_adv_v1=JSON.stringify({allowUnverified:true}); localStorage.removeItem('plan_v1')"); await send('Page.navigate', { url }); await sleep(6000);
    await ev("document.getElementById('segr').click(); document.getElementById('from').value='Orlando, FL'; document.getElementById('dest').value='Miami, FL'; document.getElementById('rf').requestSubmit(); document.activeElement.blur()"); await sleep(22000);
    const pre = await ev("!!document.getElementById('tripstart')"); const h0 = await ev("Math.round(document.getElementById('tripstart').getBoundingClientRect().height)");
    await ev("document.getElementById('tripstart').click()"); await sleep(1500);
    // charging at Stop 2 sample state
    const st = await ev("document.getElementById('tripstatus').innerText.replace(/\\s+/g,' ')");
    await ev("document.documentElement.style.scrollBehavior='auto';document.getElementById('tripmode').scrollIntoView({block:'center'})"); await sleep(600);
    fs.writeFileSync(`evidence/tripmode/${tag}.png`, Buffer.from((await send('Page.captureScreenshot')).data, 'base64'));
    console.log(tag, 'startBtn', pre, 'h', h0, '|', st);
  }
} finally { ws.close(); chrome.kill(); }
