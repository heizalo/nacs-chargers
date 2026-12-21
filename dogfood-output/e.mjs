import { launch, state } from './lib.mjs';
const t = await launch(); const { ev, snap, shot, view, geo, goto, waitFor, log, sleep, send, on } = t;
const S = n => { state.step = n; };
let dlg = { accept: true, text: '' }, dlgSeen = [];
on(async (m, p) => { if (m === 'Page.javascriptDialogOpening') { dlgSeen.push({ type: p.type, msg: p.message, def: p.defaultPrompt }); await send('Page.handleJavaScriptDialog', { accept: dlg.accept, promptText: dlg.text }); } });
const card = () => ev("document.getElementById('carcard').innerText.replace(/\\n/g,' | ')");
const nT = () => state.tesla.length;
try {
  await view(390, 844, true); await geo(28.5421, -81.3790); state.car = 'online';
  S('E1 PIN flows'); await goto('', 8000);
  dlg = { accept: false, text: '' }; await ev("document.getElementById('pinlink').click()"); await sleep(500);
  log('cancel -> pin', await ev('localStorage.tesla_pin'), 'carcard', await ev("document.getElementById('carcard').style.display"), 'tesla reqs', nT());
  dlg = { accept: true, text: '' }; await ev("document.getElementById('pinlink').click()"); await sleep(500); log('empty OK (no pin) -> pin', await ev('localStorage.tesla_pin'), 'reqs', nT());
  dlg = { accept: true, text: '   ' }; await ev("document.getElementById('pinlink').click()"); await sleep(500); log('whitespace -> pin', await ev('localStorage.tesla_pin'));
  dlg = { accept: true, text: '000000' }; await ev("document.getElementById('pinlink').click()"); await sleep(2500);
  log('set -> pin', await ev('localStorage.tesla_pin'), 'haspin', await ev("document.body.classList.contains('haspin')"), 'reqs', nT(), 'card:', await card()); await shot('E1-pin-set-card-online');
  log('send btns visible', await ev("[...document.querySelectorAll('.send')].filter(e=>e.offsetHeight).length"), 'dialogs', JSON.stringify(dlgSeen));
  dlg = { accept: false, text: '' }; await ev("document.getElementById('pinlink').click()"); await sleep(500); log('cancel while set -> pin kept?', await ev('localStorage.tesla_pin'));
  S('E2 car states via Refresh');
  for (const m of ['nots', 'asleep', 'offline', '401', '500', 'malformed', 'neterr', 'online']) { state.car = m; const n0 = nT(); await ev("document.getElementById('carrefresh').click()"); await sleep(1200); log(m, 'reqs+', nT() - n0, '|', await card()); if (['asleep','401','malformed','nots'].includes(m)) await shot('E2-car-' + m); }
  S('E2b slow 8s + refresh spam'); state.car = 'slow'; let n0 = nT();
  await ev("(()=>{const b=document.getElementById('carrefresh');for(let i=0;i<10;i++)b.click()})()"); await sleep(1000);
  log('after 10 clicks reqs+', nT() - n0, '| during slow:', await card(), '| refresh btn disabled?', await ev("document.getElementById('carrefresh').disabled")); await shot('E2b-refreshing');
  await sleep(8500); log('after slow:', await card(), 'reqs+', nT() - n0);
  S('E2c wake'); state.car = 'asleep'; dlgSeen.length = 0; dlg = { accept: false, text: '' }; n0 = nT();
  await ev("document.getElementById('carwake').click()"); await sleep(800); log('wake cancel reqs+', nT() - n0, 'dialog:', JSON.stringify(dlgSeen));
  dlg = { accept: true, text: '' }; await ev("document.getElementById('carwake').click()"); await sleep(1000); log('wake confirm reqs+', nT() - n0, JSON.stringify(state.tesla.slice(-1)), '|', await card());
  S('E2d hang'); state.car = 'hang'; await ev("document.getElementById('carrefresh').click()"); await sleep(15000); log('after 15s hang:', await card()); state.car = 'online'; await ev("document.getElementById('carrefresh').click()"); await sleep(1500); log('refresh after hang (stuck?):', await card(), 'reqs', nT());
} finally { console.log(JSON.stringify({ errors: state.errors, console: state.console.filter(c => !/favicon/.test(c.text)), bad: state.badHttp.filter(c => !/favicon/.test(c.url)), tesla: state.tesla.length, teslaUrls: [...new Set(state.tesla.map(x => x.method + ' ' + x.url))] }, null, 1)); console.log('loads', state.loads); t.close(); }
