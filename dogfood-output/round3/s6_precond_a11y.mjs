// (7) precondition banner, (8) round-2 mediums, (9) a11y, leak w/ forced GC
import { boot, state, okStatus, carBody, finish } from './h3.mjs';
const t = await boot();
const { ev, sleep, log, S, J, waitFor } = t;
const h = s => { let x = 0; for (const ch of String(s)) x = (x * 31 + ch.charCodeAt(0)) >>> 0; return x; };
state.priceFn = q => ({ ok: true, price_kwh: 0.30 + (h(q.id) % 30) / 100, source: 'posted', fetched_at: new Date().toISOString(), status: okStatus({ ports_available: 3, ports_total: 6 }) });
const pb = () => ev("(()=>{const b=document.getElementById('precond');return b?b.innerText.replace(/\\n/g,' ')+' | role='+b.getAttribute('role')+' | pos first='+(b.parentElement.firstElementChild===b):null})()");
const setCar = async (stopIdx, miles) => { state.carFn = () => carBody({ battery_level: 90, gps_ts: Date.now() }); await ev("document.querySelector('#carcard button')?.click()"); await sleep(1500);
  const ll = JSON.parse(await ev(`JSON.stringify([planNow[${stopIdx}].s.latitude,planNow[${stopIdx}].s.longitude,planNow[${stopIdx}].name])`)); const dLat = miles / 69; state.carFn = () => carBody({ lat: ll[0] - dLat, lon: ll[1], gps_ts: Date.now(), battery_level: 90 }); await ev("document.querySelector('#carcard button')?.click()"); await sleep(1500); log('car placed', miles, 'mi south of planNow[' + stopIdx + ']', ll[2]); return ll; };
try {
  S('plan'); await t.route();
  const avg = await ev("trip.miles/(trip.secs/3600)"); log('avg mph', avg);
  // ETA 20 min at avg ~ 52 mph => ~14 mi straight line. Put car 8 mi south of stop 3.
  S('pc'); await setCar(2, 8); await ev("renderPlan()"); await sleep(400);
  log('carData', await ev("JSON.stringify({lat:carData.lat,lon:carData.lon})"), '| banner', await pb()); await t.shot('Q1-precond-stop3');
  log('rows 1-2 unsent, stop 3 is NOT the "next" row; highlight is on', await ev("document.getElementById('plansend')?.dataset.key"));
  const n0 = t.sends().length; await ev("document.getElementById('precondsend').click()"); await sleep(1200);
  log('Send to car: POSTs +', t.sends().length - n0, J(t.sendBodyRaw().at(-1)), '| banner after', await pb(), '| rows', J((await t.rows()).map(r => r.dot + ':' + (r.sent ? 'S' : '-'))), '| next', await ev("document.getElementById('plansend')?.dataset.key"));
  await t.shot('Q2-after-precond-send');
  // is banner one-shot: re-render
  await ev("renderPlan()"); log('banner after re-render', await pb());
  // dismiss path on next stop: car at 8mi of stop 4 and stop 2 both < 20 min? nearest wins? 
  S('pc2'); const gps = await setCar(0, 3); await ev("renderPlan()"); log('car 3mi from stop 1 (but car GPS far from stops 2-4): banner', await pb()); 
  await ev("document.getElementById('precondsend')?.click()"); await sleep(1000); log('after send: sent', J((await t.rows()).map(r => r.dot + ':' + (r.sent ? 'S' : '-'))));
  // a stop ALREADY sent: does banner re-offer? stop 1 now sent; precondShown has it. Another: car near stop 3 (already sent) -> new session reload
  S('pc3'); await t.send('Page.reload'); await sleep(3500); await t.route(); await setCar(1, 8); await ev("renderPlan()"); log('after reload, stop2 near: banner', await pb());
  await ev("document.getElementById('precondsend').click()"); await sleep(1000); const n1 = t.sends().length; await ev("renderPlan()"); log('re-render after send: banner', await pb(), 'POSTs total this phase', t.sends().length);
  // banner vs trust-loss banner both present: DOM ids
  // slow send from banner then dismiss
  S('pc4'); state.send = 'slow'; await t.send('Page.reload'); await sleep(3500); await t.route(); await setCar(3, 8); await ev("renderPlan()"); const nb = t.sends().length; await ev("document.getElementById('precondsend').click()"); await sleep(600); log('slow send: banner removed immediately?', await pb(), '| row4 button', await ev("document.querySelector('.tl-send[data-sid]')?.disabled"), '| POSTs', t.sends().length - nb); await sleep(7000); log('after slow completes: rows', J((await t.rows()).map(r => r.dot + ':' + (r.sent ? 'S' : '-')))); state.send = 'ok';
  // precond banner a11y
  log('precond role=status (not alert); focus', await ev("document.activeElement.tagName"));
} catch (e) { console.log('ERR', e.stack); }
await finish(t);
