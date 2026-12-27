// Load public map pages in Obscura (CDP) and list the network calls they make. Read-only, 1 load per URL.
// usage: node obscura_capture.mjs out.json waitMs url1 url2 ...   (needs `obscura serve --port 9477` running)
// Records: CDP Network events (if Obscura emits them) + performance resource entries (fallback) + fetch/XHR hook.
import fs from 'node:fs';
const [out, waitMs, ...urls] = process.argv.slice(2);
const PORT = process.env.OBS_PORT || 9477;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ver = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json().catch(() => null);
const ws = new WebSocket(ver?.webSocketDebuggerUrl || `ws://127.0.0.1:${PORT}/devtools/browser`);
await new Promise(r => ws.onopen = r);
let id = 0; const pend = new Map(); const ev = [];
ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } else ev.push(m); };
const send = (method, params = {}, sessionId) => new Promise(res => { const i = ++id; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params, sessionId })); setTimeout(() => res({ error: 'timeout' }), 20000); });
const hook = `(()=>{window.__x=[];const f=window.fetch;window.fetch=function(a,b){try{window.__x.push({k:'fetch',u:String(a&&a.url||a),m:(b&&b.method)||'GET',b:b&&typeof b.body==='string'?b.body.slice(0,600):null,h:b&&b.headers?Object.keys(b.headers.entries?Object.fromEntries(b.headers.entries()):b.headers):null})}catch(e){};return f.apply(this,arguments)};const o=XMLHttpRequest.prototype.open;XMLHttpRequest.prototype.open=function(m,u){try{window.__x.push({k:'xhr',u:String(u),m})}catch(e){};return o.apply(this,arguments)}})()`;
const results = [];
const lastHit = {};
for (const url of urls) {
  const host = new URL(url).host;
  const wait = 3200 - (Date.now() - (lastHit[host] || 0)); if (wait > 0) await sleep(wait);
  lastHit[host] = Date.now();
  ev.length = 0;
  const t = await send('Target.createTarget', { url: 'about:blank' });
  const targetId = t.result?.targetId;
  const a = await send('Target.attachToTarget', { targetId, flatten: true });
  const sid = a.result?.sessionId;
  const r = { url, at: new Date().toISOString() };
  r.net_enable = JSON.stringify((await send('Network.enable', {}, sid)).error || 'ok');
  await send('Page.enable', {}, sid);
  await send('Page.addScriptToEvaluateOnNewDocument', { source: hook }, sid);
  await send('Page.navigate', { url }, sid);
  await sleep(Number(waitMs));
  const ev1 = async expr => (await send('Runtime.evaluate', { expression: expr, returnByValue: true }, sid)).result?.result?.value;
  r.title = await ev1('document.title');
  r.final_url = await ev1('location.href');
  r.text = (await ev1('document.body ? document.body.innerText.slice(0,400) : ""')) || '';
  r.hooked = await ev1('JSON.stringify(window.__x||[])');
  r.resources = await ev1('JSON.stringify(performance.getEntriesByType("resource").map(e=>[e.initiatorType,e.name]))');
  r.net_events = ev.filter(m => m.method === 'Network.requestWillBeSent').map(m => [m.params.type, m.params.request.method, m.params.request.url, m.params.request.postData || null, Object.keys(m.params.request.headers||{}).filter(k=>/key|auth|token|x-/i.test(k))]);
  r.responses = ev.filter(m => m.method === 'Network.responseReceived').map(m => [m.params.response.status, m.params.type, m.params.response.url]);
  results.push(r);
  console.log(url, '|', r.title, '| net', r.net_events.length, 'res', (JSON.parse(r.resources || '[]')).length, 'hook', (JSON.parse(r.hooked || '[]')).length);
  await send('Target.closeTarget', { targetId });
}
fs.writeFileSync(out, JSON.stringify(results, null, 1));
ws.close();
