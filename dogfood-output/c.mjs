import { launch, state } from './lib.mjs';
const t = await launch(); const { ev, snap, shot, view, geo, goto, waitFor, log, sleep } = t;
const S = n => { state.step = n; };
try {
  await view(390, 844, true); await geo(28.5421, -81.3790);
  S('C0 load'); await goto('', 8000); log(JSON.stringify(await snap()));
  S('C1 CCS on(delayed 7s) then off 1s later');
  state.delay = u => (u.includes('nearest.json') && !u.includes('ev_connector_type') ? 7000 : 0);
  await ev("document.getElementById('ccs').click()"); await sleep(1000); await ev("document.getElementById('ccs').click()");
  await sleep(2000); log('t+3s', JSON.stringify(await snap())); await sleep(9000);
  log('t+12s checked=', await ev("document.getElementById('ccs').checked"), 'stored', await ev('localStorage.show_ccs'), JSON.stringify(await snap()), 'ccsBadges', await ev("document.querySelectorAll('.badge.ccs').length"), 'msg-says-CCS?', await ev("/NACS\\/CCS/.test(document.getElementById('msg').textContent)"));
  await shot('C1-ccs-race'); state.delay = null;
  S('C2 route race: Key West (OSRM delayed 8s) then Tampa');
  await ev("document.getElementById('segr').click()"); await sleep(300);
  state.delay = u => (u.includes('router.project-osrm') && u.includes(';-81.7') ? 8000 : 0);
  // prime Key West/Tampa geocode cache
  await ev("document.getElementById('from').value='Orlando, FL';document.getElementById('dest').value='Key West, FL';document.getElementById('rf').requestSubmit()");
  await sleep(12000); log('KW prime', (await snap()).msg);
  await ev("document.getElementById('dest').value='Key West, FL';document.getElementById('rf').requestSubmit()"); await sleep(2500);
  await ev("document.getElementById('dest').value='Tampa, FL';document.getElementById('rf').requestSubmit()"); await sleep(3500);
  log('t+6 (Tampa should show)', JSON.stringify(await snap())); await sleep(10000);
  log('t+16 final; dest field=', await ev("document.getElementById('dest').value"), JSON.stringify(await snap())); await shot('C2-route-race'); state.delay = null;
  S('C3 ZIP search far away then GPS nudge'); await goto('', 7000); log(JSON.stringify(await snap()));
  await ev("document.getElementById('q').value='33101';document.getElementById('f').requestSubmit()"); await sleep(7000); log('ZIP Miami', JSON.stringify(await snap()));
  await geo(28.5422, -81.3791); await sleep(3000); log('after GPS nudge', JSON.stringify(await snap())); await shot('C3-zip-then-gps');
  S('C4 You-dot duplicates'); await goto('', 8000); await geo(28.60, -81.40); await sleep(2500); await geo(28.62, -81.42); await sleep(2500);
  log('pins', await ev("document.querySelectorAll('.pin').length"), 'leaflet marker icons', await ev("document.querySelectorAll('.leaflet-marker-icon').length"));
  await ev("document.getElementById('ccs').click()"); await sleep(8000); log('after requery pins', await ev("document.querySelectorAll('.pin').length"));
  await ev("document.getElementById('ccs').click()"); await sleep(1000);
} finally { console.log(JSON.stringify({ errors: state.errors, console: state.console.filter(c=>!/favicon/.test(c.text)), bad: state.badHttp.filter(c=>!/favicon/.test(c.url)), tesla: state.tesla.length }, null, 1)); console.log('loads', state.loads); t.close(); }
