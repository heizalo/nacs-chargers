// Minimal CDP driver (node >=22, no deps). Launches a fresh headless Chrome (temp profile),
// loads URL, records XHR/fetch responses (trimmed), optionally evals JS in page, screenshots.
// usage: node cdp_probe.mjs <url> <name> [evalFile.js] [waitMs] [lat,lon]
import { spawn } from 'node:child_process';
import fs from 'node:fs';
const [url, name, evalFile, waitMs = '12000', geo] = process.argv.slice(2);
const OUT = new URL('.', import.meta.url).pathname;
const port = 9300 + Math.floor(Math.random() * 400);
const prof = `/Users/sol/.hermes/cache/scratch/prof_${port}`;
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`, '--window-size=1280,1800', 'about:blank'], { stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));
let targets;
for (let i = 0; i < 40; i++) { try { targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); if (targets.find(t => t.type === 'page')) break; } catch {} await sleep(300); }
const ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
await new Promise(r => ws.onopen = r);
let id = 0; const pend = new Map(); const reqs = new Map(); const log = [];
ws.onmessage = async ev => {
  const m = JSON.parse(ev.data);
  if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); return; }
  if (m.method === 'Network.requestWillBeSent') reqs.set(m.params.requestId, { url: m.params.request.url, method: m.params.request.method, type: m.params.type, post: m.params.request.postData });
  if (m.method === 'Network.loadingFinished') {
    const r = reqs.get(m.params.requestId);
    if (r && ['XHR', 'Fetch'].includes(r.type)) {
      const b = await send('Network.getResponseBody', { requestId: m.params.requestId }).catch(() => null);
      log.push({ ...r, body: (b?.result?.body || '').slice(0, 6000) });
    }
  }
};
const send = (method, params = {}) => new Promise(res => { const i = ++id; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
await send('Network.enable'); await send('Page.enable');
if (geo) { const [la, lo] = geo.split(',').map(Number); await send('Emulation.setGeolocationOverride', { latitude: la, longitude: lo, accuracy: 50 }); }
await send('Page.navigate', { url });
await sleep(Number(waitMs));
let evalOut = null;
if (evalFile) {
  const r = await send('Runtime.evaluate', { expression: fs.readFileSync(evalFile, 'utf8'), awaitPromise: true, returnByValue: true });
  evalOut = r.result?.result?.value ?? r.result;
  await sleep(2500);
}
const shot = await send('Page.captureScreenshot', { format: 'png' });
fs.mkdirSync(OUT + 'shots', { recursive: true });
fs.writeFileSync(`${OUT}shots/${name}.png`, Buffer.from(shot.result.data, 'base64'));
const text = (await send('Runtime.evaluate', { expression: 'document.body.innerText.slice(0,4000)', returnByValue: true })).result?.result?.value;
fs.writeFileSync(`${OUT}browser_${name}.json`, JSON.stringify({ url, scraped_at: new Date().toISOString(), xhr: log, evalOut, text }, null, 1));
console.log(name, 'xhr:', log.map(l => l.method + ' ' + l.url.slice(0, 140) + ' [' + l.body.length + 'b]').join('\n  '), '\neval:', JSON.stringify(evalOut)?.slice(0, 1500), '\ntext:', (text || '').slice(0, 500));
ws.close(); chrome.kill();
