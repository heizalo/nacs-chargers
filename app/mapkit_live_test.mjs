// LIVE MapKit check: node app/mapkit_live_test.mjs [url]. Opens the real Pages URL headless, waits for the MapKit engine, checks canvas, markers, 0 JS errors, a user drag; shots to evidence/mapkit_{car,phone}.png.
// LOCAL=1 serves app/{index.html,app.js,sw.js} over the live URL (Fetch interception) so the real Apple origin check can be exercised before deploy. /car and /send are never called (no PIN set).
import { spawn } from 'node:child_process';
const url = process.argv[2] || 'https://heizalo.github.io/nacs-chargers/';
const port = 9366, prof = `${process.env.TMPDIR || '/tmp'}/nacs-chrome-${Date.now()}`;
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`, '--no-first-run', 'about:blank'], { stdio: 'ignore' });
await new Promise(r => setTimeout(r, 2500));
const [{ webSocketDebuggerUrl }] = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const ws = new WebSocket(webSocketDebuggerUrl); await new Promise(r => ws.onopen = r);
let id = 0; const pending = new Map(), fs0 = await import('node:fs'); let onEvent = () => {};
ws.onmessage = m => { const j = JSON.parse(m.data); if (pending.has(j.id)) { pending.get(j.id)(j.result ?? j.error); pending.delete(j.id); } else onEvent(j); };
const send = (method, params = {}) => new Promise(r => { const k = ++id, t = setTimeout(() => { pending.delete(k); console.log('CDP timeout', method); r({}); }, 20000); pending.set(k, v => { clearTimeout(t); r(v); }); ws.send(JSON.stringify({ id: k, method, params })); });
const ev = async expr => (await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })).result?.value;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let fail = 0; const chk = (n, ok, info = '') => { console.log(ok ? 'ok  ' : 'FAIL', n, info); if (!ok) fail++; };
try {
  await send('Browser.grantPermissions', { permissions: ['geolocation'], origin: new URL(url).origin });
  await send('Emulation.setGeolocationOverride', { latitude: 28.54, longitude: -81.38, accuracy: 10 });
  await send('Page.enable'); await send('Runtime.enable');
  await send('Page.addScriptToEvaluateOnNewDocument', { source: "window.__errs=[];addEventListener('error',e=>__errs.push(String(e.message)));addEventListener('unhandledrejection',e=>__errs.push('rej '+String(e.reason)))" });
  if (process.env.LOCAL === '1') {
    await send('Network.enable'); await send('Network.setBypassServiceWorker', { bypass: true }); // the live SW would otherwise serve the deployed app.js on the 2nd load
    const files = { 'index.html': 'text/html', 'app.js': 'text/javascript', 'sw.js': 'text/javascript' };
    const base = new URL(url); await send('Fetch.enable', { patterns: [{ urlPattern: base.origin + base.pathname + '*' }] });
    onEvent = async j => { if (j.method !== 'Fetch.requestPaused') return; const p = new URL(j.params.request.url).pathname.split('/').pop() || 'index.html';
      if (files[p] && !j.params.request.url.includes('mapkit')) await send('Fetch.fulfillRequest', { requestId: j.params.requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: files[p] }, { name: 'Access-Control-Allow-Origin', value: '*' }], body: Buffer.from(fs0.readFileSync('app/' + p)).toString('base64') });
      else await send('Fetch.continueRequest', { requestId: j.params.requestId }); };
  }
  for (const [name, w, h, mobile, q] of [['car', 1200, 800, false, '?car=1'], ['phone', 390, 844, true, '']].filter(x => !process.env.ONLY || x[0] === process.env.ONLY)) {
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile });
    await send('Page.navigate', { url: url + q });
    let eng = null; for (let i = 0; i < 40 && !eng; i++) { await sleep(500); eng = await ev('window.__mapEngine || null'); }
    console.log(`--- ${name} ${w}x${h}`);
    chk(name + ' engine mapkit', eng === 'mapkit', String(eng));
    if (eng !== 'mapkit') { console.log('errs', await ev('JSON.stringify(window.__errs)')); }
    await sleep(9000); // nearby search + tiles
    const s = JSON.parse(await ev(`JSON.stringify((()=>{const m=document.getElementById('map'),r=m.getBoundingClientRect();return {canvas:m.querySelectorAll('canvas').length,leaf:m.querySelectorAll('.leaflet-tile').length,osm:m.classList.contains('osm'),rows:document.querySelectorAll('.row').length,
      mk:m.querySelectorAll('.np').length,errs:window.__errs,w:r.width,h:r.height}})())`));
    chk(name + ' canvas', s.canvas > 0, `canvas=${s.canvas} osm-class=${s.osm} leaflet-tiles=${s.leaf}`); chk(name + ' 0 JS errors', s.errs.length === 0, JSON.stringify(s.errs)); chk(name + ' rows', s.rows > 0, 'rows=' + s.rows);
    // every charger dot sits on its coordinate (anchor math): compare DOM centre to MapKit's own projection
    const al = JSON.parse(await ev(`JSON.stringify((()=>{if(!map||map.name!=='mapkit')return null;const m=map.raw,out=[];for(const [id,h] of markers){const ll=h.getLatLng(),p=m.convertCoordinateToPointOnPage(new mapkit.Coordinate(ll.lat,ll.lng));out.push([id,p.x,p.y]);}
      const dots=[...document.querySelectorAll('#map .np')].filter(d=>d.offsetWidth);let best=0,n=0;for(const [,x,y] of out){const d=dots.map(e=>{const r=e.getBoundingClientRect();return Math.hypot(r.left+r.width/2-x,r.top+r.height/2-y)}).sort((a,b)=>a-b)[0];if(d!=null){n++;best=Math.max(best,d);}}return {n,maxOff:best,markers:out.length,dots:dots.length};})())`));
    chk(name + ' marker anchor', al && al.n > 0 && al.maxOff < 3, JSON.stringify(al));
    { const nn = JSON.parse(await ev(`JSON.stringify({pins:[...document.querySelectorAll('#map .np')].map(e=>e.textContent).filter(Boolean).sort((a,b)=>a-b).join(),badges:[...document.querySelectorAll('.row .num')].map(e=>e.textContent).sort((a,b)=>a-b).join(),rec:(()=>{const b=document.getElementById('recentre').getBoundingClientRect();return b.width})()})`));
      chk(name + ' numbered pins == card badges', nn.pins && nn.pins === nn.badges, nn.pins.slice(0, 40)); chk(name + ' recentre button', nn.rec >= (name === 'car' ? 56 : 44), String(nn.rec)); }
    { const gl = JSON.parse(await ev(`JSON.stringify((()=>{const mn=document.querySelector('main'),cs=getComputedStyle(mn),m=document.getElementById('map').getBoundingClientRect(),r=mn.getBoundingClientRect();return {bf:/blur/.test(cs.backdropFilter||cs.webkitBackdropFilter||''),full:m.width>=innerWidth&&m.height>=innerHeight,left:r.left,snap:mn.dataset.snap||null,sheet:!!window.__sheet,ctl:document.querySelectorAll('#mapctl button').length,zi:!!document.getElementById('zoomin')}})())`));
      chk(name + ' glass panel/sheet over full-bleed map', gl.bf && gl.full && gl.ctl === 3 && (name === 'car' ? gl.left === 16 : gl.sheet && gl.snap === 'half'), JSON.stringify(gl)); }
    // user drag: Follow/userMoved flips (programmatic moves never do)
    if (name === 'car') {
      const b = JSON.parse(await ev("JSON.stringify(document.getElementById('map').getBoundingClientRect())")), cx = b.left + b.width / 2, cy = b.top + b.height / 2, z0 = await ev('map.getZoom()'), c0 = JSON.parse(await ev('JSON.stringify(map.getCenter())'));
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: cx, y: cy }); await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: cx, y: cy, button: 'left', clickCount: 1 });
      for (let i = 1; i <= 8; i++) { await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: cx + i * 25, y: cy + i * 10, button: 'left', buttons: 1 }); await sleep(40); }
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: cx + 200, y: cy + 80, button: 'left', clickCount: 1 }); await sleep(1200);
      const c1 = JSON.parse(await ev('JSON.stringify(map.getCenter())')); chk('drag pans map', Math.abs(c1.lng - c0.lng) > 1e-4, `${c0.lng} -> ${c1.lng}`);
      chk('drag sets userMoved, follow off', await ev('userMoved === true && follow === false'));
      // programmatic re-fit must not count as a user move
      await ev('refit(); render(cur); drawMap(...lastDraw);'); await sleep(800); chk('refit re-arms (userMoved false)', await ev('userMoved === false'));
    }
    await ev('window.scrollTo(0,0)'); await sleep(800);
    fs0.writeFileSync(`evidence/mapkit_${name}.png`, Buffer.from((await send('Page.captureScreenshot')).data, 'base64'));
  }
  console.log(fail ? `MAPKIT LIVE FAIL (${fail})` : 'MAPKIT LIVE OK');
} finally { ws.close(); chrome.kill(); }
process.exit(fail ? 1 : 0);
