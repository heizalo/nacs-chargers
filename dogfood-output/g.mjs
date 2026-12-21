import { launch, state, URL0 } from './lib.mjs';
const t = await launch(); const { ev, snap, shot, view, geo, goto, waitFor, log, sleep, send, on } = t;
const S = n => { state.step = n; };
let dlg = { accept: true, text: '' };
on(async (m, p) => { if (m === 'Page.javascriptDialogOpening') await send('Page.handleJavaScriptDialog', { accept: dlg.accept, promptText: dlg.text }); });
const nT = () => state.tesla.filter(x => x.method !== 'OPTIONS' && x.url.includes('/car')).length;
const card = () => ev("document.getElementById('carcard').innerText.replace(/\\n/g,' | ')");
try {
  // timer simulation script: 30s interval -> 400ms, Date.now offset controllable
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `(()=>{window.__off=0;const rn=Date.now.bind(Date);Date.now=()=>rn()+window.__off;const si=window.setInterval;window.setInterval=(f,ms,...a)=>si(f,ms>=30000?400:ms,...a)})()` });
  await view(1200, 800, false); await geo(25.7617, -80.1918); // browser GPS = Miami, car GPS (mock) = Orlando
  S('G1 car mode no PIN'); state.car = 'online'; await goto('?car=1', 8000);
  log(JSON.stringify(await snap()), 'pinbtn h', await ev("Math.round(document.getElementById('pinbtn').getBoundingClientRect().height)")); await shot('G1-car-nopin');
  dlg = { accept: true, text: '000000' }; await ev("document.getElementById('pinbtn').click()"); await sleep(9000);
  S('G2 car mode PIN set'); log(JSON.stringify(await snap()), '|', await card()); await shot('G2-car-pin-online-carpos');
  S('G3 auto-refresh timer sim'); let n0 = nT(); await sleep(2500); log('no time jump: /car reqs+', nT() - n0);
  await ev('window.__off=301000'); await sleep(2500); log('after +301s: /car reqs+', nT() - n0, '|', await card());
  await ev('window.__off=700000'); await sleep(2500); log('after +700s (car gps_ts>10min old): reqs+', nT() - n0, JSON.stringify(await snap()));
  S('G4 car hidden tab'); n0 = nT(); await ev("Object.defineProperty(document,'visibilityState',{get:()=>'hidden',configurable:true})"); await ev('window.__off=1400000'); await sleep(2500); log('hidden: reqs+', nT() - n0);
  await ev("delete document.visibilityState"); 
  S('G5 car mode slow /car 8s'); state.car = 'slow'; const t0 = Date.now(); await send('Page.navigate', { url: URL0 + '?car=1' }); state.loads++;
  await waitFor("document.querySelectorAll('.row').length>0", 40000); log('rows appeared after ms', Date.now() - t0);
  S('G6 car mode hang /car'); state.car = 'hang'; await send('Page.navigate', { url: URL0 + '?car=1' }); state.loads++; await sleep(25000);
  log('after 25s:', JSON.stringify(await snap()), '|', await card()); await shot('G6-car-hang');
  S('G7 car offline -> browser pos'); state.car = 'offline'; await goto('?car=1', 14000); log(JSON.stringify(await snap())); await shot('G7-car-offline-browserpos');
  S('G8 car 401 / 500 / malformed'); for (const m of ['401', '500', 'malformed']) { state.car = m; await goto('?car=1', 14000); log(m, JSON.stringify(await snap()), '|', await card()); }
  await shot('G8-car-malformed');
  S('G9 PIN clear in car mode'); dlg = { accept: true, text: '' }; state.car = 'online'; await goto('?car=1', 8000); await ev("document.getElementById('pinlink').click()"); await sleep(6000);
  log('pin after clear', await ev('localStorage.tesla_pin'), 'pinbtn visible', await ev("document.getElementById('pinbtn').offsetHeight>0"), JSON.stringify(await snap()));
  S('G10 1920x1200 normal and car'); await view(1920, 1200, false); await ev("localStorage.tesla_pin='000000'"); await goto('', 9000); log(JSON.stringify(await snap())); await shot('G10-1920-normal');
  await goto('?car=1', 9000); log(JSON.stringify(await snap())); await shot('G10-1920-car');
  S('G11 car route mode plan 1200'); await view(1200, 800, false); state.car = 'low'; await goto('?car=1', 9000);
  await ev("document.getElementById('segr').click();document.getElementById('from').value='';document.getElementById('dest').value='Tampa, FL';document.getElementById('rf').requestSubmit()");
  await waitFor("/mi route/.test(document.getElementById('msg').textContent)", 60000); await sleep(1500); log(JSON.stringify(await snap()), await ev("document.getElementById('plan').innerText.replace(/\\n/g,' | ').slice(0,300)")); await shot('G11-car-route-plan');
  await ev("[...document.querySelectorAll('#list .row button')].filter(b=>b.textContent==='Add stop').slice(0,3).forEach(b=>b.click())"); await sleep(2500); await shot('G11-car-trip-3stops');
  log('car layout: overflow', await ev("document.documentElement.scrollWidth>innerWidth"), 'trip rect', JSON.stringify(await ev("(()=>{const r=document.getElementById('trip').getBoundingClientRect();return [r.top,r.bottom,innerHeight]})()")));
} finally { console.log(JSON.stringify({ errors: state.errors, console: state.console.filter(c => !/favicon/.test(c.text)).map(c => c.text.slice(0, 110)), tesla: state.tesla.length, nonOptions: state.tesla.filter(x => x.method !== 'OPTIONS').length }, null, 1)); console.log('loads', state.loads); t.close(); }
