// Round-2 (3)(4)(5): status/trust UX, Advanced settings persistence/migration, car mode precondition banner. Tesla Worker fully mocked.
import { launch, state, okStatus, carBody } from './lib2.mjs';
import { lineOf, hav } from './util.mjs';
const t = await launch(); const { ev, shot, view, geo, goto, waitFor, log, sleep, setIn, close, report } = t;
const S = n => { state.step = n; };
const plan = () => ev("document.getElementById('plan').innerText.replace(/\\n/g,' | ')");
const J = x => JSON.stringify(x);
let mode = 'afdc'; // how /prices answers
const AFDC_ONLY = () => okStatus({ state: 'unknown', trusted: true, ports_available: null, ports_total: null, source: null, checked_at: null, reason: 'afdc-confirmed 2026-11-01' });
state.priceFn = (q) => ({ ok: true, price_kwh: 0.43, source: 'posted', fetched_at: new Date().toISOString(), status: mode === 'afdc' ? AFDC_ONLY() : okStatus() });
const route = async (wait = 3500) => { await ev(`(()=>{document.getElementById('segr').click();document.getElementById('from').value='Atlanta, GA';document.getElementById('dest').value='Columbia, MD';document.getElementById('rf').requestSubmit()})()`); await waitFor("/mi route/.test(document.getElementById('msg').textContent)", 60000); await sleep(wait); };
const stopsInfo = () => ev(`(()=>[...document.querySelectorAll('#plan .pstop')].filter(e=>e.querySelector('.pname')).map(e=>({n:e.querySelector('.pname').textContent.slice(0,40),pill:e.querySelector('.spill')?.textContent,cls:e.querySelector('.spill')?.className,rck:e.querySelector('.rck')?.disabled})))()`);
const banner = () => ev("(()=>{const b=document.getElementById('offban');return b?b.innerText.replace(/\\n/g,' '):null})()");
try {
  await view(390, 1000, true); await geo(33.75, -84.39); state.car = 'offline';
  S('setup'); await goto('', 2500); await ev("localStorage.tesla_pin='000000';localStorage.car_batt='90';localStorage.adv_open='1';localStorage.car_open='1'"); await goto('', 3000);
  await route(); log('PLAN(afdc-only trust):', (await plan()).slice(0, 700)); log('stops', J(await stopsInfo())); await shot('R1-plan-afdc-trusted');
  // ---- (3a) Re-check on an AFDC-only trusted stop (page sends no afdc_* params) ----
  S('recheck-afdc'); state.statusReqs = []; const n0 = (await stopsInfo()).length;
  await ev("document.querySelectorAll('#plan .rck')[0].click()"); await sleep(1500);
  log('statusReqs params:', J(state.statusReqs)); log('after recheck stops', J(await stopsInfo())); log('PLAN after:', (await plan()).slice(0, 500)); await shot('R2-recheck-afdc-downgrade');
  // ---- (3b) lock ----
  S('lock'); state.statusFn = async () => okStatus(); state.statusReqs = [];
  await route(); const b = "document.querySelectorAll('#plan .rck')[1]";
  await ev(`${b}.click()`); await ev(`${b}.click()`); await ev(`${b}.click()`); await sleep(800);
  log('3 rapid clicks -> /status reqs:', state.statusReqs.length, '| disabled now:', await ev(`${b}.disabled`)); const tLock = Date.now();
  let en = null; for (let i = 0; i < 45; i++) { await sleep(1000); if (!(await ev("document.querySelectorAll('#plan .rck')[1]?.disabled"))) { en = ((Date.now() - tLock) / 1000 + 0.8).toFixed(1); break; } }
  log('button re-enabled after ~s:', en); await shot('R3-lock');
  // lock survives re-render? other stop independent?
  S('lock2'); state.statusReqs = []; await ev("document.querySelectorAll('#plan .rck')[2].click()"); await sleep(600);
  log('lock after re-render (stop3 clicked, stop 2 should be enabled again, 3 disabled):', J((await stopsInfo()).map(s => s.rck)), 'reqs', state.statusReqs.length);
  // ---- (3c) one stop offline -> banner; Replan ----
  S('offline1'); mode = 'live'; await route(); const ids = await ev("planNow.map(c=>c.id)"); log('planned ids', J(ids));
  const before = (await stopsInfo()).map(s => s.n);
  state.statusFn = async sp => (sp.id == ids[1] ? okStatus({ state: 'offline', trusted: false, ports_available: 0, reason: 'live-offline' }) : okStatus());
  await sleep(31000); // let locks lapse
  await ev("document.querySelectorAll('#plan .rck')[1].click()"); await sleep(1500);
  log('offline banner:', await banner()); log('stop pills now', J((await stopsInfo()).map(s => s.pill))); await shot('R4-offline-banner'); log('plan list unchanged?', J(before) === J((await stopsInfo()).map(s => s.n)));
  await ev("document.getElementById('replan').click()"); await sleep(1200); const after = (await stopsInfo()).map(s => s.n); log('after Replan', J(after), 'banner:', await banner(), 'excluded', await ev("[...excluded]")); await shot('R5-after-replan');
  // ---- (3d) two stops offline at once ----
  S('offline2'); await route(); const ids2 = await ev("planNow.map(c=>c.id)"); log('ids2', J(ids2));
  state.statusFn = async sp => (ids2.slice(0, 2).includes(sp.id) || ids2.slice(0, 2).map(String).includes(String(sp.id)) ? okStatus({ state: 'offline', trusted: false, ports_available: 0, reason: 'live-offline' }) : okStatus());
  await ev("document.querySelectorAll('#plan .rck')[0].click(); document.querySelectorAll('#plan .rck')[1].click()"); await sleep(2000);
  log('two-offline banner:', await banner(), '| #offban count', await ev("document.querySelectorAll('#offban').length")); await shot('R6-two-offline');
  await ev("document.getElementById('replan').click()"); await sleep(1500); log('after replan(2):', J((await stopsInfo()).map(s => s.n + ' / ' + s.pill)), await banner());
  // ---- (3e) status failures: 500, hang (8 s timeout), garbage ----
  S('status-fail'); await route(); state.statusFn = async () => ({ __http: 500, body: { ok: false } }); state.statusReqs = [];
  await ev("document.querySelectorAll('#plan .rck')[0].click()"); await sleep(1500); log('500 -> pill:', J((await stopsInfo())[0]), 'btn disabled (30s lock even on failure):', await ev("document.querySelectorAll('#plan .rck')[0].disabled"));
  S('status-hang'); state.statusFn = async () => 'hang'; await ev("document.querySelectorAll('#plan .rck')[1].click()"); await sleep(9500); log('hang -> aborted after 8 s? pill', J((await stopsInfo())[1]));
  // ---- (3f) no network id / network '' ----
  S('noid'); state.statusFn = null; state.statusReqs = []; state.statusFn = async sp => { return okStatus({ reason: 'echo ' + JSON.stringify(sp) }); };
  await ev("document.querySelectorAll('#plan .rck')[2].click()"); await sleep(1500); log('status params for station w/o network id:', J(state.statusReqs.slice(-1)));
  // ---- (3g) hidden tab re-check timer ----
  S('hidden'); await ev("localStorage.__rc_ms='4000'"); await goto('', 3000); await route(); state.statusReqs = []; state.statusFn = async () => okStatus();
  await ev("window.__vis='hidden'"); await sleep(9500); const hid = state.statusReqs.length; await ev("window.__vis='visible'"); await sleep(5500);
  log('auto re-check timer (4 s): requests while hidden', hid, '| after visible (5.5s)', state.statusReqs.length, 'steps', J(state.statusReqs.map(x => x.id)));
  await ev("localStorage.removeItem('__rc_ms')");
  // ---- (4) settings ----
  S('settings'); await ev("localStorage.clear();localStorage.tesla_pin='000000';localStorage.car_open='1';localStorage.adv_open='1';localStorage.car_reserve='15'"); await goto('', 3000);
  log('migration reserve=15 ->', await ev("J=localStorage;JSON.stringify({floor:J.car_floor,res:J.car_reserve,shown:document.getElementById('car_floor')?.value})"));
  await ev("localStorage.car_reserve='150';localStorage.removeItem('car_floor')"); await goto('', 2500); log('reserve=150 ->', await ev("JSON.stringify({floor:localStorage.car_floor,res:localStorage.car_reserve,shown:document.getElementById('car_floor').value})"));
  await ev("localStorage.car_reserve='5';localStorage.car_floor='30'"); await goto('', 2500); log('reserve=5 with floor=30 ->', await ev("JSON.stringify({floor:localStorage.car_floor,res:localStorage.car_reserve})"));
  await ev("localStorage.car_reserve='abc';localStorage.removeItem('car_floor')"); await goto('', 2500); log('reserve=abc ->', await ev("JSON.stringify({floor:localStorage.car_floor,res:localStorage.car_reserve,shown:document.getElementById('car_floor').value})"));
  const adv = () => ev("JSON.stringify({ls:localStorage.plan_adv_v1,md:document.getElementById('adv_maxDetour').value,ms:document.getElementById('adv_minStalls').value,kw:document.getElementById('adv_minKw').value,buf:document.getElementById('adv_buffer').value,pri:[...document.querySelectorAll('#adv_priority .on')].map(b=>b.id),unv:document.getElementById('adv_allowUnverified').checked})");
  await ev("localStorage.clear();localStorage.tesla_pin='000000';localStorage.car_open='1';localStorage.adv_open='1'"); await goto('', 2500);
  await setIn('adv_maxDetour', 1.5); await setIn('adv_minStalls', 3); await setIn('adv_minKw', 150); await setIn('adv_buffer', 5); await ev("document.getElementById('adv_pri_cheap').click()"); await ev("document.getElementById('adv_allowUnverified').click()"); await sleep(300);
  log('adv set:', await adv()); await goto('', 2500); log('adv after reload:', await adv()); await shot('R7-advanced-persisted');
  for (const [k, v] of [['adv_maxDetour', -1], ['adv_maxDetour', 99], ['adv_maxDetour', 'abc'], ['adv_maxDetour', ''], ['adv_minKw', 5000], ['adv_buffer', 51], ['adv_buffer', 0], ['adv_minStalls', 2.5]]) { await setIn(k, v); await sleep(200); log(`  ${k}=${J(v)} -> shown/stored`, await ev(`document.getElementById('${k}').value + ' / ' + localStorage.plan_adv_v1`), '| hint?', await ev("document.querySelectorAll('#planadv .hint').length")); }
  await ev("document.getElementById('adv_reset').click()"); await sleep(300); log('after Reset:', await adv(), '| battery settings kept?', await ev("JSON.stringify({w:localStorage.car_whmi,f:localStorage.car_floor})"));
  for (const bad of ['{bad', '{"maxDetour":"3","priority":"zzz","allowUnverified":"yes","minKw":-5}', 'null', '[]', '{"maxDetour":1e999}']) { await ev(`localStorage.plan_adv_v1=${J(bad)}`); await goto('', 2200); log('corrupt plan_adv_v1', bad, '->', await adv(), 'errs', state.errors.length); }
  await ev("localStorage.removeItem('plan_adv_v1')");
  // battery settings (invalid) & floor/ceiling interplay
  for (const [k, v] of [['car_floor', 90], ['car_ceil', 10], ['car_ceil', 0], ['car_floor', 100], ['car_dest', -5], ['car_batt', 101], ['car_batt', 1e3], ['car_kwh', 0.5]]) { await setIn(k, v); await sleep(200); log(`  ${k}=${v} ->`, await ev(`document.getElementById('${k}').value + ' stored=' + localStorage.${k}`), '| hint:', await ev(`document.getElementById('hint_${k}')?.textContent||null`)); }
  await shot('R8-settings-invalid');
  // ---- (5) car mode + precondition banner ----
  S('precond'); await ev("localStorage.clear();localStorage.tesla_pin='000000';localStorage.car_mode='1';localStorage.car_open='1';localStorage.adv_open='1'"); mode = 'live'; state.statusFn = null;
  let carPos = null, gpsAge = 0; state.carFn = () => carBody({ battery_level: 90, state: 'online', stale: false, lat: carPos ? carPos[1] : null, lon: carPos ? carPos[0] : null, gps_ts: carPos ? Date.now() - gpsAge : null });
  await goto('?car=1', 4000); await route(); log('car-mode plan:', (await plan()).slice(0, 300));
  const st1 = await ev("JSON.stringify([planNow[0].s.latitude,planNow[0].s.longitude,planNow[1].s.latitude,planNow[1].s.longitude,planNow[0].name,planNow[1].name, trip.miles, trip.secs])"); const [la1, lo1, la2, lo2, n1, n2, tm, ts] = JSON.parse(st1); log('stop1/2', n1, '|', n2, 'avg mph', (tm / (ts / 3600)).toFixed(1));
  const mphMin = (mi) => mi * 1.25 / (tm / (ts / 3600)) * 60; const dest = (la, lo, mi) => [lo, la + mi / 69]; // mi north of the stop
  const check = async (label) => { await ev("fetchCar(false)"); await sleep(1500); const bn = await ev("(()=>{const b=document.getElementById('precond');return b?b.innerText.replace(/\\n/g,' '):null})()"); log(label, '| banner:', bn, '| eta1', await ev("etaToStop(planNow[0])"), '| shown', await ev("[...precondShown]")); return bn; };
  carPos = dest(la1, lo1, 40); await check('car 40mi (~' + mphMin(40).toFixed(0) + ' min) away');
  carPos = dest(la1, lo1, 12); await check('car 12mi (~' + mphMin(12).toFixed(0) + ' min) away'); await shot('R9-precond-banner');
  carPos = dest(la1, lo1, 11); await check('car closer, banner still once?'); log('banner count', await ev("document.querySelectorAll('#precond').length"));
  carPos = dest(la1, lo1, 40); await check('moving away again (banner should vanish)');
  carPos = dest(la1, lo1, 8); await check('back inside 20 min (banner reappears?)');
  // banner for stop 2 while nothing sent: what does 'Send to car' send?
  state.tesla.length = 0; carPos = dest(la2, lo2, 6); await ev("fetchCar(false)"); await sleep(1500); const bn2 = await ev("(()=>{const b=document.getElementById('precond');return b?b.innerText:null})()"); log('car near STOP 2 -> banner:', bn2);
  if (bn2) { await shot('R10-precond-stop2'); await ev("document.getElementById('precondsend').click()"); await sleep(1500); log('SENT on banner click:', J(state.tesla.filter(x => x.path === '/send' && x.method === 'POST').map(x => x.body))); }
  gpsAge = 11 * 60000; carPos = dest(la1, lo1, 3); state.tesla.length = 0; await ev("precondShown.clear()"); await check('GPS 11 min stale (no banner expected)');
  gpsAge = 0; carPos = null; await check('car GPS null');
  carPos = dest(la1, lo1, 3); state.car = 'x'; state.carFn = () => carBody({ battery_level: 90, state: 'online', lat: carPos[1], lon: carPos[0], gps_ts: 'abc' }); await check('gps_ts string');
} catch (e) { console.log('SCRIPT ERROR', e.stack); } finally { console.log(J(report())); console.log('bad http', J(state.badHttp)); console.log('errors', J(state.errors)); console.log('live third-party fetches:', state.thirdparty.length); console.log('TESLA /send+/car host calls:', J(state.tesla.reduce((a, x) => (a[x.method + ' ' + x.path] = (a[x.method + ' ' + x.path] || 0) + 1, a), {}))); close(); process.exit(0); }
