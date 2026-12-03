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
  await send('Page.captureScreenshot').then(r => import('node:fs').then(fs => fs.writeFileSync('evidence/app_live.png', Buffer.from(r.data, 'base64'))));
} finally { ws.close(); chrome.kill(); }
