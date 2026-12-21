import { spawn } from 'node:child_process';
import fs from 'node:fs';
export const URL0 = process.env.NACS_URL || 'https://heizalo.github.io/nacs-chargers/'; // NACS_URL=http://localhost:8766/ to test local
export const sleep = ms => new Promise(r => setTimeout(r, ms));
export const state = { car: 'online', send: 'ok', loads: 0, tesla: [], thirdparty: [], errors: [], console: [], step: 'init', badHttp: [] };
const cache = new Map(); let lastNom = 0;
const carBody = (o = {}) => ({ ok: true, state: 'online', battery_level: 42, battery_range: 120, lat: 28.5421, lon: -81.3790, gps_ts: Date.now(), stale: false, ts: Date.now(), ...o });
export async function launch(port = 9444) {
  const prof = `${process.env.TMPDIR}/nacs-chrome-${Date.now()}`;
  const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`, '--no-first-run', 'about:blank'], { stdio: 'ignore' });
  await sleep(2500);
  const [{ webSocketDebuggerUrl }] = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
  const ws = new WebSocket(webSocketDebuggerUrl); await new Promise(r => ws.onopen = r);
  let id = 0; const pending = new Map(); const handlers = [];
  ws.onmessage = m => { const j = JSON.parse(m.data); if (j.id && pending.has(j.id)) { pending.get(j.id)(j.result ?? j.error); pending.delete(j.id); } else if (j.method) handlers.forEach(h => h(j.method, j.params)); };
  const send = (method, params = {}) => new Promise(r => { pending.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
  const ev = async expr => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) return 'EVAL_ERR ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result?.value; };
  const log = (...a) => console.log(`[${state.step}]`, ...a);
  const fulfill = (requestId, status, body, headers = {}) => send('Fetch.fulfillRequest', { requestId, responseCode: status, responseHeaders: Object.entries({ 'content-type': 'application/json', 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', ...headers }).map(([name, value]) => ({ name, value })), body: Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)).toString('base64') });
  handlers.push(async (m, p) => {
    if (m === 'Runtime.exceptionThrown') state.errors.push({ step: state.step, text: p.exceptionDetails.exception?.description || p.exceptionDetails.text });
    if (m === 'Runtime.consoleAPICalled' && (p.type === 'error' || p.type === 'warning')) state.console.push({ step: state.step, type: p.type, text: p.args.map(a => a.value ?? a.description).join(' ').slice(0, 300) });
    if (m === 'Log.entryAdded' && p.entry.level === 'error') state.console.push({ step: state.step, type: 'log-error', text: (p.entry.text + ' ' + (p.entry.url || '')).slice(0, 300) });
    if (m === 'Network.responseReceived' && p.response.status >= 400) state.badHttp.push({ step: state.step, status: p.response.status, url: p.response.url.slice(0, 160) });
    if (m !== 'Fetch.requestPaused') return;
    const { requestId, request } = p, u = request.url;
    if (u.includes('tesla-send.heizalo.workers.dev')) { // NEVER continued: always mocked
      let body = null; try { body = request.postData; } catch (e) {}
      state.tesla.push({ step: state.step, method: request.method, url: u, hasPin: !!(request.headers['x-pin'] || request.headers['X-Pin']), body: body?.slice(0, 200), mode: u.includes('/car') ? state.car : state.send });
      if (request.method === 'OPTIONS') return fulfill(requestId, 204, '');
      if (u.includes('/car')) {
        const m = state.car;
        if (m === 'hang') return; // never answered
        if (m === 'slow') await sleep(8000);
        if (m === 'online') return fulfill(requestId, 200, carBody());
        if (m === 'nots') { const b = carBody(); delete b.ts; return fulfill(requestId, 200, b); }
        if (m === 'low') return fulfill(requestId, 200, carBody({ battery_level: 30, battery_range: 85 }));
        if (m === 'slowonline') return fulfill(requestId, 200, carBody());
        if (m === 'offline') return fulfill(requestId, 200, carBody({ state: 'offline', stale: true, lat: null, lon: null, gps_ts: null, ts: Date.now() - 3600000 }));
        if (m === 'asleep') return fulfill(requestId, 200, carBody({ state: 'asleep', stale: true, lat: null, lon: null, gps_ts: null, ts: Date.now() - 20 * 60000 }));
        if (m === '401') return fulfill(requestId, 401, { ok: false, error: 'bad pin' });
        if (m === '500') return fulfill(requestId, 500, { ok: false, error: 'boom' });
        if (m === 'malformed') return fulfill(requestId, 200, '{"ok":tru');
        if (m === 'neterr') return send('Fetch.failRequest', { requestId, errorReason: 'Failed' });
        return fulfill(requestId, 200, carBody());
      }
      if (u.includes('/send')) {
        const m = state.send;
        if (m === 'slow') await sleep(8000);
        if (m === 'ok' || m === 'slow') return fulfill(requestId, 200, { ok: true, queued: false });
        if (m === '401') return fulfill(requestId, 401, { ok: false, error: 'bad pin' });
        if (m === '500') return fulfill(requestId, 500, { ok: false, error: { code: 'x', msg: 'upstream failed '.repeat(10) } });
        if (m === 'malformed') return fulfill(requestId, 200, '{"ok":');
        if (m === 'neterr') return send('Fetch.failRequest', { requestId, errorReason: 'Failed' });
      }
      return fulfill(requestId, 200, { ok: true });
    }
    // free third-party APIs: fetched once from node, cached, throttled
    if (/nominatim|router\.project-osrm|developer\.nlr\.gov/.test(u)) {
      const key = u.replace(/api_key=[^&]*/, '');
      let c = cache.get(key);
      if (!c) {
        if (u.includes('nominatim')) { const w = lastNom + 1200 - Date.now(); if (w > 0) await sleep(w); lastNom = Date.now(); }
        try { const r = await fetch(u, { headers: { 'User-Agent': 'nacs-dogfood-qa/1.0' } }); c = { status: r.status, body: await r.text() }; } catch (e) { c = { status: 599, body: '{}' }; }
        cache.set(key, c); state.thirdparty.push({ step: state.step, status: c.status, url: key.slice(0, 140) });
      }
      const dl = state.delay ? state.delay(u) : 0; if (dl) await sleep(dl);
      return fulfill(requestId, c.status, c.body);
    }
    return send('Fetch.continueRequest', { requestId });
  });
  await send('Page.enable'); await send('Runtime.enable'); await send('Log.enable'); await send('Network.enable');
  await send('Fetch.enable', { patterns: [{ urlPattern: '*tesla-send*' }, { urlPattern: '*nominatim*' }, { urlPattern: '*router.project-osrm*' }, { urlPattern: '*developer.nlr.gov*' }] });
  await send('Browser.grantPermissions', { permissions: ['geolocation'], origin: new URL(URL0).origin });
  const shot = async name => { fs.writeFileSync(`screenshots/${name}.png`, Buffer.from((await send('Page.captureScreenshot')).data, 'base64')); return `screenshots/${name}.png`; };
  const view = (w, h, mobile) => send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile });
  const geo = (lat, lon) => lat == null ? send('Emulation.setGeolocationOverride', {}) : send('Emulation.setGeolocationOverride', { latitude: lat, longitude: lon, accuracy: 10 });
  const goto = async (path = '', wait = 5000) => { state.loads++; await send('Page.navigate', { url: URL0 + path }); await sleep(wait); };
  const waitFor = async (expr, ms = 20000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await ev(expr) === true) return true; await sleep(300); } return false; };
  const snap = () => ev(`(()=>({msg:document.getElementById('msg').textContent,rows:document.querySelectorAll('.row').length,tesla:[...document.querySelectorAll('.row .net')].filter(e=>/tesla/i.test(e.textContent)).length,
    youDots:document.querySelectorAll('.pin').length,first:document.querySelector('.row .name')?.textContent,firstDist:document.querySelector('.row .dist')?.textContent,nan:/NaN|Infinity|undefined|null/.test(document.body.innerText),
    markers:document.querySelectorAll('.leaflet-interactive').length}))()`);
  const close = () => { try { ws.close(); } catch (e) {} chrome.kill(); };
  return { on: h => handlers.push(h), send, ev, shot, view, geo, goto, waitFor, snap, close, log, sleep, state, fulfill };
}
