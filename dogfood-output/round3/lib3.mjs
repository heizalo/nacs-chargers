// Round-2 harness: headless Chrome + CDP Fetch. EVERY request to tesla-send.heizalo.workers.dev (/car /send /prices /status, incl. OPTIONS) is
// fulfilled from a mock; no continueRequest path exists for that host. Free APIs (AFDC/Nominatim/OSRM) are fetched once from node, cached on disk, throttled.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
export const URL0 = process.env.NACS_URL || 'http://localhost:8768/';
export const sleep = ms => new Promise(r => setTimeout(r, ms));
const HERE = path.dirname(new URL(import.meta.url).pathname);
export const state = { car: 'online', carFn: null, send: 'ok', prices: 'default', priceFn: null, statusFn: null, status: 'worker', afdcFn: null, osrmFn: null, loads: 0, tesla: [], thirdparty: [], third_log: [], errors: [], console: [], step: 'init', badHttp: [] };
const CF = path.join(HERE, 'free_api_cache.json'); let disk = {}; try { disk = JSON.parse(fs.readFileSync(CF, 'utf8')); } catch (e) {}
const cache = new Map(Object.entries(disk)); let lastNom = 0, lastOsrm = 0;
const save = () => fs.writeFileSync(CF, JSON.stringify(Object.fromEntries(cache)));
const carBody = (o = {}) => ({ ok: true, state: 'online', battery_level: 42, battery_range: 120, lat: 28.5421, lon: -81.3790, gps_ts: Date.now(), stale: false, ts: Date.now(), ...o });
export { carBody };
const okStatus = (o = {}) => ({ state: 'online', ports_total: 6, ports_available: 3, ports_dc: 6, dc_available: 3, checked_at: new Date().toISOString(), source: 'mock', trusted: true, reason: 'live-available 3 DC free via mock', ...o });
export { okStatus };
export async function launch(port = 9666) {
  const prof = `${process.env.TMPDIR || '/tmp'}/qa2r-${Date.now()}`;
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
    if (m === 'Network.requestWillBeSent' && p.request.url.includes('tesla-send')) state.netTesla = (state.netTesla||[]).concat([{m:p.request.method,u:p.request.url.slice(0,120)}]);
    if (m === 'Network.responseReceived' && p.response.status >= 400) state.badHttp.push({ step: state.step, status: p.response.status, url: p.response.url.slice(0, 160) });
    if (m !== 'Fetch.requestPaused') return;
    const { requestId, request } = p, u = request.url;
    if (u.includes('tesla-send.heizalo.workers.dev')) { // NEVER continued: always mocked
      let body = null; try { body = request.postData; } catch (e) {}
      const path_ = new URL(u).pathname;
      state.tesla.push({ t: Date.now(), step: state.step, method: request.method, path: path_, url: u.slice(0, 200), body: body?.slice(0, 200) });
      if (request.method === 'OPTIONS') return fulfill(requestId, 204, '');
      if (path_ === '/car') {
        const m = state.car; if (state.carFn) return fulfill(requestId, 200, state.carFn(u));
        if (m === 'hang') return; if (m === 'online') return fulfill(requestId, 200, carBody());
        if (m === 'offline') return fulfill(requestId, 200, carBody({ state: 'offline', stale: true, lat: null, lon: null, gps_ts: null, ts: Date.now() - 3600000 }));
        return fulfill(requestId, 200, carBody());
      }
      if (path_ === '/send') { const m = state.send; if (m === 'slow') await sleep(6000); if (m === '401') return fulfill(requestId, 401, { ok: false, error: 'bad pin' }); return fulfill(requestId, 200, { ok: true, queued: false }); }
      if (path_ === '/prices') {
        let qs = []; try { qs = JSON.parse(body); } catch (e) {}
        if (state.prices === 'fail') return fulfill(requestId, 500, { ok: false });
        if (state.prices === 'hang') return;
        return fulfill(requestId, 200, qs.map((q, i) => state.priceFn ? state.priceFn(q, i) : { ok: true, price_kwh: 0.45, parking_hr: null, tiers: [], source: 'posted', fetched_at: new Date().toISOString(), live: null, status: okStatus() }));
      }
      if (path_ === '/status') {
        const sp = Object.fromEntries(new URL(u).searchParams); state.statusReqs = (state.statusReqs || []).concat([{ t: Date.now(), step: state.step, ...sp }]);
        if (state.statusFn) { const r = await state.statusFn(sp); if (r === 'hang') return; if (r && r.__http) return fulfill(requestId, r.__http, r.body || {}); return fulfill(requestId, 200, { ok: true, status: r }); }
        // default = mirrors the real Worker (verified live): AFDC trust needs afdc_confirmed/afdc_status params, which the page does not send
        return fulfill(requestId, 200, { ok: true, status: sp.afdc_confirmed ? okStatus({ state: 'unknown', source: null, checked_at: null, trusted: true, reason: 'afdc-confirmed' }) : okStatus({ state: 'unknown', trusted: false, source: null, checked_at: null, reason: 'no live source; no afdc fields' }) });
      }
      return fulfill(requestId, 404, { ok: false });
    }
    if (/nominatim|router\.project-osrm|developer\.nlr\.gov/.test(u)) {
      const key = u.replace(/api_key=[^&]*/, '');
      if (state.afdcFn && /developer\.nlr\.gov/.test(u)) { const r = state.afdcFn(u); if (r) return fulfill(requestId, 200, r); }
      if (state.osrmFn && /router\.project-osrm/.test(u)) { const r = state.osrmFn(u); if (r) return fulfill(requestId, 200, r); }
      let c = cache.get(key), live = false;
      if (!c) {
        live = true;
        if (u.includes('nominatim')) { const w = lastNom + 1300 - Date.now(); if (w > 0) await sleep(w); lastNom = Date.now(); }
        if (u.includes('osrm')) { const w = lastOsrm + 1200 - Date.now(); if (w > 0) await sleep(w); lastOsrm = Date.now(); }
        try { const r = await fetch(u, { headers: { 'User-Agent': 'nacs-dogfood-qa/1.0' } }); c = { status: r.status, body: await r.text() }; } catch (e) { c = { status: 599, body: '{}' }; }
        if (c.status === 200) { cache.set(key, c); save(); }
        state.thirdparty.push({ t: Date.now(), step: state.step, status: c.status, url: key.slice(0, 160) });
      }
      if (/osrm/.test(u)) state.lastOsrm = c.body;
      state.third_log.push({ t: Date.now(), live, host: new URL(u).host, path: new URL(u).pathname, len: u.length, step: state.step });
      return fulfill(requestId, c.status, c.body);
    }
    return send('Fetch.continueRequest', { requestId });
  });
  await send('Page.enable'); await send('Runtime.enable'); await send('Log.enable'); await send('Network.enable'); await send('Performance.enable');
  await send('Fetch.enable', { patterns: [{ urlPattern: '*tesla-send*' }, { urlPattern: '*nominatim*' }, { urlPattern: '*router.project-osrm*' }, { urlPattern: '*developer.nlr.gov*' }] });
  await send('Browser.grantPermissions', { permissions: ['geolocation'], origin: new URL(URL0).origin });
  fs.mkdirSync(path.join(HERE, 'screenshots'), { recursive: true });
  const shot = async name => { const p = path.join(HERE, 'screenshots', name + '.png'); fs.writeFileSync(p, Buffer.from((await send('Page.captureScreenshot')).data, 'base64')); return p; };
  const view = (w, h, mobile) => send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile });
  const geo = (lat, lon) => lat == null ? send('Emulation.setGeolocationOverride', {}) : send('Emulation.setGeolocationOverride', { latitude: lat, longitude: lon, accuracy: 10 });
  // test hook: virtual clock offset (window.__off ms) + forced visibility; installed before every page script
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `(()=>{const R=Date.now.bind(Date);window.__off=0;Date.now=()=>R()+window.__off;const _D=Date;window.__vis='visible';Object.defineProperty(document,'visibilityState',{get:()=>window.__vis});Object.defineProperty(document,'hidden',{get:()=>window.__vis!=='visible'});})()` });
  const goto = async (p = '', wait = 4000) => { state.loads++; await send('Page.navigate', { url: URL0 + p }); await sleep(wait); };
  const waitFor = async (expr, ms = 20000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await ev(expr) === true) return true; await sleep(300); } return false; };
  const close = () => { try { ws.close(); } catch (e) {} chrome.kill(); };
  const setIn = (id, v) => ev(`(()=>{const i=document.getElementById(${JSON.stringify(id)});if(!i)return 'NOINPUT';i.value=${JSON.stringify(String(v))};i.dispatchEvent(new Event('change'));return i.value})()`);
  const plan = () => ev("document.getElementById('plan').innerText.replace(/\\n/g,' | ')");
  const report = () => ({ errors: state.errors, console: state.console.filter(c => !/favicon/.test(c.text)).map(c => `[${c.step}] ${c.type}: ${c.text.slice(0, 160)}`), tesla_total: state.tesla.length, net_tesla_seen: (state.netTesla||[]).length, tesla_by_path: state.tesla.reduce((a, x) => (a[x.method + ' ' + x.path] = (a[x.method + ' ' + x.path] || 0) + 1, a), {}), loads: state.loads });
  return { send, ev, shot, view, geo, goto, waitFor, close, log, sleep, state, fulfill, setIn, plan, report };
}
