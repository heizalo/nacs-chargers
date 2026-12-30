// Preview car mode at a narrow viewport (the Tesla browser reports < 900 px): FORCE_WIDE must give the two-pane layout.
// Serve app/ on :8766 first. Writes evidence/force_<name>.png and prints layout numbers. Usage: node app/force_wide_shots.mjs
import {spawn} from 'node:child_process'; import fs from 'node:fs';
const port = 9336; // not 9333: cdp_test.mjs owns that port; sharing it hijacks the e2e tab
const ch = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', '--remote-debugging-port=' + port, '--user-data-dir=/tmp/nacs-chrome-force', '--no-first-run', '--window-size=800,600', 'about:blank'], {stdio: 'ignore'});
await new Promise(r => setTimeout(r, 2500));
const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const w = new WebSocket(list[0].webSocketDebuggerUrl); let id = 0; const cb = {};
w.onmessage = m => { const d = JSON.parse(m.data); if (cb[d.id]) cb[d.id](d.result); };
const send = (method, params = {}) => new Promise(r => { id++; cb[id] = r; w.send(JSON.stringify({id, method, params})); });
await new Promise(r => w.onopen = r);
const sizes = process.argv[2] ? [process.argv[2].split('x').map(Number).concat(['?car=1', 'car' + process.argv[2]])] : [[800, 600, '?car=1', 'car800'], [1024, 640, '?car=1', 'car1024'], [1200, 800, '?car=1', 'car1200'], [390, 844, '', 'phone']];
let fail = 0;
for (const [W, H, q, name] of sizes) {
  await send('Emulation.setDeviceMetricsOverride', {width: W, height: H, deviceScaleFactor: 1, mobile: W < 600});
  await send('Page.navigate', {url: 'http://127.0.0.1:8766/' + q}); await new Promise(r => setTimeout(r, 4000));
  const r = await send('Runtime.evaluate', {expression: `(()=>{const m=document.querySelector('main').getBoundingClientRect();const g=document.getElementById('map').getBoundingClientRect();return {w:innerWidth,main:[m.left|0,m.top|0,m.width|0,m.height|0],map:[g.left|0,g.width|0,g.height|0],tf:getComputedStyle(document.querySelector('main')).transform,foot:document.getElementById('carlink').textContent}})()`, returnByValue: true});
  const v = r.result.value, side = v.main[2] < v.w * .6 && v.main[3] > H * .8 && v.tf === 'none';
  if (q ? !side : side) fail++;
  console.log(name, side ? 'two-pane' : 'sheet', JSON.stringify(v));
  const sc = await send('Page.captureScreenshot', {format: 'png'}); fs.writeFileSync(`evidence/force_${name}.png`, Buffer.from(sc.data, 'base64'));
}
ch.kill(); console.log(fail ? 'FORCEWIDE FAIL' : 'FORCEWIDE OK'); process.exit(fail ? 1 : 0);
