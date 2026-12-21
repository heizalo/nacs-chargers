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
const fs0 = await import('node:fs');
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
  // CCS toggle: nearby rows with it on must be >= NACS-only, 0 Tesla, at least one CCS badge. Then reset it.
  await send('Page.navigate', { url }); await sleep(7000);
  const nOff = await ev("document.querySelectorAll('.row').length");
  await ev("document.getElementById('ccs').click()"); await sleep(8000);
  const nOn = await ev("document.querySelectorAll('.row').length"), tOn = await ev("[...document.querySelectorAll('.row .net')].filter(e=>/tesla/i.test(e.textContent)).length");
  const ccsB = await ev("document.querySelectorAll('.badge.ccs').length"), nacsB = await ev("document.querySelectorAll('.badge.nacs').length");
  console.log(`CCS toggle: rows off=${nOff} on=${nOn} | tesla rows=${tOn} | CCS badges=${ccsB} NACS badges=${nacsB} | stored=${await ev("localStorage.getItem('show_ccs')")} | ${nOn >= nOff && tOn === 0 && ccsB > 0 ? 'CCS OK' : 'CCS FAIL'}`);
  console.log('ccs first row:\n' + await ev("document.querySelector('.row')?.innerText"));
  await ev("window.scrollTo(0,0)"); await sleep(500);
  fs0.writeFileSync('evidence/app_ccs.png', Buffer.from((await send('Page.captureScreenshot')).data, 'base64'));
  await ev("document.getElementById('ccs').click()"); await sleep(6000);
  console.log('toggle off again rows:', await ev("document.querySelectorAll('.row').length"), '| badges:', await ev("document.querySelectorAll('.badge').length"), '| stored:', await ev("localStorage.getItem('show_ccs')"));
  // Wide (car) layout: two panes side by side, map tall, tiles render, >=3 cards visible; PIN + CCS on; screenshots.
  await ev("localStorage.tesla_pin='000000'; localStorage.show_ccs='1'");
  await send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 800, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url }); await sleep(9000);
  await ev("window.scrollTo(0,0)");
  const wide = await ev(`(()=>{const m=document.getElementById('map').getBoundingClientRect(),l=document.querySelector('main').getBoundingClientRect();
    const vis=[...document.querySelectorAll('.row')].filter(r=>{const b=r.getBoundingClientRect();return b.top>=0&&b.bottom<=innerHeight}).length;
    return {mapLeft:m.left,listRight:l.right,mapH:m.height,mapW:m.width,tiles:document.querySelectorAll('.leaflet-tile').length,vis,rows:document.querySelectorAll('.row').length}})()`);
  console.log('wide layout:', JSON.stringify(wide), '|', wide.mapLeft >= wide.listRight && wide.mapH >= 600 && wide.tiles > 0 && wide.vis >= 3 ? 'WIDE OK' : 'WIDE FAIL');
  fs0.writeFileSync('evidence/redesign_car.png', Buffer.from((await send('Page.captureScreenshot')).data, 'base64'));
  await ev("localStorage.removeItem('tesla_pin'); localStorage.removeItem('show_ccs')");
  await send('Emulation.clearDeviceMetricsOverride');
  // Route mode: Orlando -> Tampa, then Add stop, Share fallback, screenshots at phone and car sizes.
  const fs = await import('node:fs');
  const shot = async (f, w, h, mobile) => { await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile });
    await sleep(1500); fs.writeFileSync(f, Buffer.from((await send('Page.captureScreenshot')).data, 'base64')); };
  await send('Page.navigate', { url }); await sleep(6000);
  await ev("document.getElementById('from').value='Orlando, FL'; document.getElementById('dest').value='Tampa, FL'; document.getElementById('rf').requestSubmit()");
  await sleep(15000);
  console.log('route msg:', await ev("document.getElementById('msg').textContent"));
  const along = await ev("[...document.querySelectorAll('.row .dist')].map(e=>parseFloat(e.textContent.match(/mile ([0-9.]+)/)[1]))");
  console.log('route rows:', along.length, '| miles-from-start:', along.join(','));
  console.log('route ascending:', along.every((v, i) => !i || v >= along[i - 1]), '| tesla rows:', await ev("[...document.querySelectorAll('.row .net')].filter(e=>/tesla/i.test(e.textContent)).length"));
  console.log('map markers:', await ev("document.querySelectorAll('.leaflet-interactive').length"), '| tiles:', await ev("document.querySelectorAll('.leaflet-tile').length"));
  await ev("[...document.querySelectorAll('.row button')].find(b=>b.textContent==='Add stop').click()"); await sleep(3000);
  console.log('trip panel:', JSON.stringify(await ev("document.getElementById('trip').innerText")));
  console.log('google link:', await ev("document.querySelector('#trip a').href"));
  console.log('apple link:', await ev("document.querySelectorAll('#trip a')[1].href"));
  await ev("[...document.querySelectorAll('.row button')].find(b=>b.textContent==='Share').click()"); await sleep(1000);
  console.log('share fallback:', JSON.stringify(await ev("document.getElementById('fallback').innerText")), await ev("document.querySelectorAll('#fallback a').length + ' links'"));
  await shot('evidence/app_car.png', 1200, 900, false);
  await shot('evidence/app_phone.png', 390, 844, true); fs.writeFileSync('evidence/redesign_phone.png', fs.readFileSync('evidence/app_phone.png'));
  console.log('phone overflow-x:', await ev("document.documentElement.scrollWidth > innerWidth"), '| min button height:', await ev("Math.min(...[...document.querySelectorAll('.row button')].filter(b=>b.offsetHeight).map(b=>b.getBoundingClientRect().height))"));
} finally { ws.close(); chrome.kill(); }
