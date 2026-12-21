// Round-2 (3) redo: offline -> Replan banner, with /status matched on the *query id* the page really sends (network station id, not AFDC id).
import { launch, state, okStatus } from './lib2.mjs';
const t = await launch(); const { ev, shot, view, geo, goto, waitFor, log, sleep, close, report } = t;
const S = n => { state.step = n; }; const J = x => JSON.stringify(x);
state.priceFn = () => ({ ok: true, price_kwh: 0.43, source: 'posted', fetched_at: new Date().toISOString(), status: okStatus() });
const route = async () => { await ev(`(()=>{document.getElementById('segr').click();document.getElementById('from').value='Atlanta, GA';document.getElementById('dest').value='Columbia, MD';document.getElementById('rf').requestSubmit()})()`); await waitFor("/mi route/.test(document.getElementById('msg').textContent)", 60000); await sleep(3500); };
const stops = () => ev(`(()=>[...document.querySelectorAll('#plan .pstop')].filter(e=>e.querySelector('.pname')).map(e=>(e.querySelector('.pname').textContent.slice(0,32)+' ['+e.querySelector('.spill')?.textContent+']')))()`);
const banner = () => ev("(()=>{const b=document.getElementById('offban');return b?b.innerText.replace(/\\n/g,' '):null})()");
const OFF = okStatus({ state: 'offline', trusted: false, ports_available: 0, reason: 'live-offline' });
try {
  await view(390, 1000, true); await geo(33.75, -84.39); state.car = 'offline';
  S('setup'); await goto('', 2500); await ev("localStorage.tesla_pin='000000';localStorage.car_batt='90';localStorage.adv_open='1';localStorage.car_open='1'"); await goto('', 3000);
  await route(); const q = await ev("planNow.map(c=>priceQuery(c.s).id)"); const ids = await ev("planNow.map(c=>c.id)"); log('query ids', J(q)); log('plan', J(await stops()));
  // (A) one offline
  S('offline1'); state.statusFn = async sp => (sp.id == q[1] ? OFF : okStatus());
  await ev("document.querySelectorAll('#plan .rck')[1].click()"); await sleep(1500);
  log('banner:', await banner(), '| list', J(await stops())); await shot('R4-offline-banner');
  log('offban role', await ev("document.getElementById('offban')?.getAttribute('role')"), 'focusable replan', await ev("document.getElementById('replan')?.tagName"));
  // auto-recheck while pending offline? re-render must keep banner
  await ev("renderPlan()"); log('banner after re-render:', await banner());
  await ev("document.getElementById('replan').click()"); await sleep(1500); log('after Replan:', J(await stops()), '| banner', await banner(), '| excluded', J(await ev("[...excluded]")));
  await shot('R5-after-replan');
  // is the dropped stop recoverable? (Re-check on an excluded station not visible in plan; check whether UI offers a way back)
  log('exclusion undo UI present?', await ev("!!document.querySelector('#plan .undo, #plan [data-undo], #plan .incl')"), '| text hints', await ev("/Excluded|Restore|Undo/.test(document.getElementById('plan').innerText)"));
  // (B) two offline at once
  S('offline2'); await route(); const q2 = await ev("planNow.map(c=>priceQuery(c.s).id)"); state.statusFn = async sp => (sp.id == q2[0] || sp.id == q2[1] ? OFF : okStatus());
  await ev("document.querySelectorAll('#plan .rck')[0].click(); document.querySelectorAll('#plan .rck')[1].click()"); await sleep(2000);
  log('two offline banner:', await banner(), '| #offban', await ev("document.querySelectorAll('#offban').length")); await shot('R6-two-offline');
  await ev("document.getElementById('replan').click()"); await sleep(1500); log('after replan:', J(await stops()), '| banner', await banner());
  // (C) planned stop offline then *online again* before Replan
  S('flap'); await route(); const q3 = await ev("planNow.map(c=>priceQuery(c.s).id)"); state.statusFn = async sp => (sp.id == q3[2] ? OFF : okStatus());
  await ev("document.querySelectorAll('#plan .rck')[2].click()"); await sleep(1500); log('flap offline banner', await banner());
  await sleep(30500); state.statusFn = async () => okStatus(); await ev("document.querySelectorAll('#plan .rck')[2]?.click()"); await sleep(1500); log('after back online: banner', await banner(), '| pill', J(await stops()));
  // (D) offline status on stop in *unplanned* row (list row pill) - no banner expected
  S('unplanned'); state.statusFn = async () => OFF; const nrows = await ev("document.querySelectorAll('#list .rck, .row .rck').length"); log('rck buttons in list rows', nrows);
  // (E) ports_available null with online / 0 ports
  S('pill'); state.priceFn = () => ({ ok: true, price_kwh: 0.43, source: 'posted', fetched_at: new Date().toISOString(), status: okStatus({ ports_available: null, ports_total: 6 }) }); await route(); log('online + ports_available null:', J(await stops()));
  state.priceFn = () => ({ ok: true, price_kwh: 0.43, source: 'posted', fetched_at: new Date().toISOString(), status: okStatus({ ports_available: 0, ports_total: 4, dc_available: 0 }) }); await route(); log('online + 0 free:', J(await stops()));
  state.priceFn = () => ({ ok: true, price_kwh: 0.43, source: 'posted', fetched_at: new Date().toISOString(), status: okStatus({ ports_available: 3, ports_total: 0 }) }); await route(); log('online + ports_total 0:', J(await stops()));
  await shot('R11-pills-ports');
} catch (e) { console.log('SCRIPT ERROR', e.stack); } finally { console.log(J(report())); console.log('live third-party fetches:', state.thirdparty.length); close(); process.exit(0); }
