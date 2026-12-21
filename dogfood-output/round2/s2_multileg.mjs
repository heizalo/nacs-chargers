// Round-2 (2): ATL -> Columbia MD -> Augusta GA -> Orlando FL. Real geocode/OSRM/AFDC (cached on disk after 1st run); /prices+/status+/send+/car mocked.
import { launch, state, okStatus } from './lib2.mjs';
const t = await launch(); const { ev, shot, view, geo, goto, waitFor, log, sleep, setIn, close, report, send } = t;
const S = n => { state.step = n; };
const heap = async () => { const m = (await send('Performance.getMetrics')).metrics; return Math.round(m.find(x => x.name === 'JSHeapUsedSize').value / 1e6) + ' MB heap, ' + m.find(x => x.name === 'Nodes').value + ' nodes'; };
let priceCalls = 0, untrustedEvery = +(process.env.UNTRUSTED_EVERY || 0);
state.priceFn = (q, i) => { priceCalls++; const un = untrustedEvery && (Math.round(q.lat * 1000 + q.lon * 1000) % untrustedEvery === 0); return { ok: true, price_kwh: 0.43, source: 'posted', fetched_at: new Date().toISOString(), status: un ? okStatus({ state: 'unknown', trusted: false, source: null, checked_at: null, ports_available: null, ports_total: null, reason: 'no live source' }) : okStatus() }; };
const tsum = () => ev("document.getElementById('tripsum').innerText.replace(/\\n/g,' | ')");
const plan = () => ev("document.getElementById('plan').innerText.replace(/\\n/g,' | ')");
try {
  await view(390, 1000, true); await geo(33.75, -84.39); state.car = 'offline';
  S('load'); await goto('', 2500); await ev("localStorage.tesla_pin='000000';localStorage.car_batt='90';localStorage.adv_open='1'"); await goto('', 3000);
  S('plan3'); const t0 = Date.now(); const h0 = await heap();
  await ev(`(()=>{document.getElementById('segr').click();document.getElementById('from').value='Atlanta, GA';document.getElementById('dest').value='Columbia, MD';document.getElementById('addleg').click();document.getElementById('addleg').click();const l=document.querySelectorAll('#legs input');l[0].value='Augusta, GA';l[1].value='Orlando, FL';document.getElementById('rf').requestSubmit()})()`);
  const seen = new Set(); let done = false;
  while (Date.now() - t0 < 180000) { const m = await ev("document.getElementById('msg').textContent"); if (!seen.has(m)) { seen.add(m); log(((Date.now() - t0) / 1000).toFixed(1) + 's msg:', m); } if (/-leg trip ·/.test(m)) { done = true; } if (done && priceCalls > 0 && (await ev("!/pricing…/.test(document.getElementById('tripsum').innerText)"))) break; await sleep(500); }
  log('time to plan (s):', ((Date.now() - t0) / 1000).toFixed(1), 'price POSTs', priceCalls, 'heap before/after', h0, '/', await heap());
  log('third-party calls:', JSON.stringify(state.third_log.map(x => ({ dt: +((x.t - t0) / 1000).toFixed(1), live: x.live, h: x.host.split('.')[0], p: x.path.split('/').pop(), len: x.len }))));
  await sleep(1500); log('tripsum:', await tsum()); log('plan:', (await plan()).slice(0, 1500)); await shot('M1-trip3-initial');
  // overnight toggle semantics
  S('overnight'); const before = await tsum(); log('ovn boxes', await ev("document.querySelectorAll('.ovn').length"));
  await ev("document.querySelectorAll('.ovn')[0].click()"); await sleep(1200); const after1 = await tsum(); log('after ovn#1:', after1); log('stored', await ev("localStorage.trip_v1"));
  await ev("document.querySelectorAll('.ovn')[1].click()"); await sleep(1200); log('after ovn#1+#2:', await tsum()); await shot('M2-overnight-both');
  await setIn('ovpct', 100); await sleep(800); log('ovpct 100:', await tsum()); await setIn('ovpct', 0); await sleep(500); log('ovpct 0 ->', await ev("document.getElementById('ovpct').value + ' / ' + localStorage.trip_ov")); await setIn('ovpct', 80);
  log('plan card for leg2 (click leg):'); await ev("document.getElementById('leg1').click()"); await sleep(1200); log((await plan()).slice(0, 1600)); await shot('M3-leg2-selected');
  // send-next across legs
  S('send'); const seq = []; for (let i = 0; i < 14; i++) { const lab = await ev("(document.getElementById('tripsend')||{}).textContent||'none'"), nxt = await ev("[...document.querySelectorAll('#tripsum .meta')].map(e=>e.textContent).find(x=>/^Next:/.test(x))||''"); if (/complete|none/.test(lab) || (await ev("document.getElementById('tripsend').disabled"))) { seq.push('END ' + lab); break; } const n0 = state.tesla.filter(x => x.path === '/send' && x.method === 'POST').length; await ev("document.getElementById('tripsend').click()"); await sleep(1500); const sent = state.tesla.filter(x => x.path === '/send' && x.method === 'POST'); seq.push(`${lab} | ${nxt} | posted=${sent.length > n0 ? sent[sent.length - 1].body.slice(0, 140) : 'NONE'}`); }
  log('SEND SEQ:\n' + seq.join('\n')); log('trip_v1 after sends', await ev("localStorage.trip_v1")); await shot('M4-send-sequence');
  // persistence
  S('reload'); await goto('', 3500); log('after reload tripsum:', JSON.stringify(await tsum()), 'inputs', await ev("JSON.stringify([from.value,dest.value,...[...document.querySelectorAll('#legs input')].map(i=>i.value)])"), 'clear btn hidden:', await ev("document.getElementById('cleartrip').hidden")); await shot('M5-after-reload');
  await ev("document.getElementById('segr').click()"); await shot('M5b-after-reload-route-tab');
  S('replan'); await ev("document.getElementById('rf').requestSubmit()"); await waitFor("/-leg trip ·/.test(document.getElementById('msg').textContent)", 90000); await sleep(4000); log('after replan:', await tsum()); log('sent persisted? Next label', await ev("(document.getElementById('tripsend')||{}).textContent"));
  S('clear'); await ev("document.getElementById('cleartrip').click()"); await sleep(1000); log('after clear: msg', await ev("document.getElementById('msg').textContent"), '| tripsum display', await ev("document.getElementById('tripsum').style.display"), '| plan', (await plan()).slice(0, 200), '| ls trip_v1', await ev("localStorage.trip_v1"), '| legs inputs', await ev("document.querySelectorAll('#legs input').length"), '| from', await ev("from.value"), '| dest', await ev("dest.value"), '| clear hidden', await ev("document.getElementById('cleartrip').hidden"), '| markers', await ev("document.querySelectorAll('.leaflet-marker-icon').length"));
  await shot('M6-after-clear'); await goto('', 3000); log('reload after clear: inputs', await ev("JSON.stringify([from.value,dest.value,document.querySelectorAll('#legs input').length])"));
  S('final'); log('heap end', await heap());
} catch (e) { console.log('SCRIPT ERROR', e.stack); } finally { console.log(JSON.stringify(report(), null, 1)); console.log('bad http', JSON.stringify(state.badHttp)); console.log('live third-party fetches:', state.thirdparty.length); close(); process.exit(0); }
