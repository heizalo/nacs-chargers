import { launch, state } from './lib.mjs';
const t = await launch(); const { ev, snap, shot, view, geo, goto, waitFor, log, sleep } = t;
const S = n => { state.step = n; };
try {
  await view(390, 844, true);
  S('A1 phone nearby Orlando, no PIN'); await geo(28.5421, -81.3790); await goto('', 9000);
  log(JSON.stringify(await snap())); log('shot', await shot('A1-phone-nearby-orlando'));
  log('body class', await ev('document.body.className'), 'send visible', await ev("[...document.querySelectorAll('.send')].filter(e=>e.offsetHeight).length"), 'carcard display', await ev("document.getElementById('carcard').style.display"));
  S('A2 teleport Miami (within 60s)'); await geo(25.7617, -80.1918); await sleep(3000);
  const a2 = await snap(); log(JSON.stringify(a2)); log('shot', await shot('A2-after-teleport-miami-3s'));
  const mdist = await ev("[...document.querySelectorAll('.row .dist')].slice(0,3).map(e=>e.textContent)"); log('dists', JSON.stringify(mdist));
  log('leaflet You-dot count in DOM (.pin)', await ev("document.querySelectorAll('.pin').length"));
  S('A3 wait 62s then teleport nudge Miami'); await sleep(62000); await geo(25.7618, -80.1919); await sleep(10000);
  log(JSON.stringify(await snap())); log('shot', await shot('A3-miami-requery'));
  S('A4 teleport Jacksonville'); await geo(30.3322, -81.6557); await sleep(3000); log('3s', JSON.stringify(await snap()));
  await sleep(60000); await geo(30.3323, -81.6558); await sleep(10000);
  log('after 60s+nudge', JSON.stringify(await snap())); log('shot', await shot('A4-jacksonville'));
  log('markers center', await ev("(()=>{const m=document.querySelector('.leaflet-container');return m?_leaf():0})".replace('_leaf()','0')));
  S('A5 GPS unavailable -> ZIP'); await geo(null); await goto('', 17000);
  log(JSON.stringify(await snap())); log('shot', await shot('A5-gps-unavailable'));
  await ev("document.getElementById('q').value='32801';document.getElementById('f').requestSubmit()"); await sleep(9000); log('zip32801', JSON.stringify(await snap()));
  await ev("document.getElementById('q').value='00000';document.getElementById('f').requestSubmit()"); await sleep(5000); log('zip00000', JSON.stringify(await snap())); log('shot', await shot('A6-bad-zip'));
  await ev("document.getElementById('q').value='Paris, France';document.getElementById('f').requestSubmit()"); await sleep(5000); log('paris', JSON.stringify(await snap()));
  await ev("document.getElementById('q').value='   ';document.getElementById('f').requestSubmit()"); await sleep(1000); log('blank', JSON.stringify(await snap()));
  await ev("document.getElementById('q').value='<img src=x onerror=alert(1)> 😀 ' + 'x'.repeat(500);document.getElementById('f').requestSubmit()"); await sleep(5000); log('xss/long', JSON.stringify(await snap()));
  S('A7 GPS denied'); await t.send('Browser.setPermission', { permission: { name: 'geolocation' }, setting: 'denied', origin: 'https://heizalo.github.io' }); await geo(28.54, -81.38); await goto('', 6000);
  log(JSON.stringify(await snap())); log('shot', await shot('A7-gps-denied'));
} finally { console.log(JSON.stringify({ errors: state.errors, console: state.console, bad: state.badHttp, tesla: state.tesla.length, third: state.thirdparty.map(x => x.status + ' ' + x.url.slice(0, 80)) }, null, 1)); console.log('loads', state.loads); t.close(); }
