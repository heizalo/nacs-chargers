// Live-GPS check: load with a fix, then move the spoofed position and verify the list re-sorts / re-searches.
// Usage: serve app/ on :8766 (python3 -m http.server 8766 -d app), then: node app/gps_test.mjs
import { spawn } from 'node:child_process';
const url = process.argv[2] || 'http://localhost:8766/', port = 9336, prof = `${process.env.TMPDIR || '/tmp'}/nacs-chrome-g${Date.now()}`;
spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`, '--no-first-run', 'about:blank'], { stdio: 'ignore' });
await new Promise(r => setTimeout(r, 2500));
const [{ webSocketDebuggerUrl }] = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const ws = new WebSocket(webSocketDebuggerUrl); await new Promise(r => ws.onopen = r);
let id = 0; const pending = new Map();
ws.onmessage = m => { const j = JSON.parse(m.data); if (pending.has(j.id)) { pending.get(j.id)(j.result ?? j.error); pending.delete(j.id); } };
const send = (method, params = {}) => new Promise(r => { pending.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
const ev = async e => (await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true })).result?.value;
const sleep = ms => new Promise(r => setTimeout(r, ms));
await send('Browser.grantPermissions', { permissions: ['geolocation'], origin: new URL(url).origin });
const go = (lat, lon) => send('Emulation.setGeolocationOverride', { latitude: lat, longitude: lon, accuracy: 10 });
await go(28.54, -81.38); await send('Page.navigate', { url }); await sleep(8000);
const state = async () => [await ev("document.getElementById('msg').textContent"), await ev("document.querySelector('.row')?.innerText.split('\\n').slice(1,3).join(' | ')")];
console.log('t0', await state());
await ev("window.__errs=[];addEventListener('error',e=>__errs.push(e.message))");
await go(28.58, -81.38); await sleep(7000); console.log('moved 2.8mi (<60s: resort only)', await state());
await sleep(50000); await go(28.70, -81.40); await sleep(9000); console.log('moved 11mi after 60s (re-search)', await state());
console.log('you-dots on map:', await ev("[...document.querySelectorAll('.leaflet-interactive')].length"), '| js errors', await ev("JSON.stringify(window.__errs)"));
process.exit(0);
