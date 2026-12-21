// Round-2 (1) UI-level planner scenarios: real geocode+OSRM Atlanta->Columbia MD (cached), AFDC + /prices + /status MOCKED with crafted stations.
import { launch, state, okStatus } from './lib2.mjs';
import { lineOf, mk, afdcBody } from './util.mjs';
const t = await launch(); const { ev, shot, view, geo, goto, waitFor, log, sleep, setIn, plan, close, report } = t;
const S = n => { state.step = n; };
const FROM = 'Atlanta, GA', TO = 'Columbia, MD';
let line = null, stations = [], stat = {}, nid = 5000;
state.afdcFn = () => { if (!line && state.lastOsrm) line = lineOf(state.lastOsrm); return JSON.stringify(afdcBody(stations)); };
state.priceFn = (q) => { const st = stat[q.id] || {}; return { ok: true, price_kwh: st.price === undefined ? 0.45 : st.price, ...(st.info || {}), tiers: [], source: 'posted', fetched_at: new Date().toISOString(), status: st.status || okStatus() }; };
const statuses = { trusted: okStatus(), untrusted: okStatus({ state: 'unknown', trusted: false, source: null, checked_at: null, ports_available: null, ports_total: null, reason: 'no live source' }), offline: okStatus({ state: 'offline', trusted: false, ports_available: 0, reason: 'live-offline' }), afdc: okStatus({ state: 'unknown', trusted: true, ports_available: null, ports_total: null, source: null, checked_at: null, reason: 'afdc-confirmed 2026-11-15' }) };
const submit = async () => { await ev(`(()=>{document.getElementById('segr').click();document.getElementById('from').value=${JSON.stringify(FROM)};document.getElementById('dest').value=${JSON.stringify(TO)};document.getElementById('rf').requestSubmit()})()`); await waitFor("/mi route/.test(document.getElementById('msg').textContent)", 60000); await sleep(2500); };
const dump = async () => ev(`(()=>{const p=document.getElementById('plan');return {text:p.innerText.replace(/\\n/g,' | ').slice(0,1400),stops:[...p.querySelectorAll('.pstop')].filter(e=>e.querySelector('.pname')).map(e=>({name:e.querySelector('.pname').textContent,dep:(e.querySelector('.dep')?.innerText.replace(/\\n/g,' ')||'')+' [leave='+(e.querySelector('.depin')?.value)+']',cost:e.querySelector('.pcost')?.textContent,pill:e.querySelector('.spill')?.textContent})),gap:p.querySelector('.gap')?.textContent||null,hasToggle:!!document.getElementById('allowunv'),bad:/NaN|Infinity|undefined|null|\\$-|-\\d+ min/.test(p.innerText)}})()`);
const set = (list, st = {}) => { stations = list; stat = st; };
try {
  await view(390, 900, true); await geo(33.75, -84.39); state.car = 'offline';
  S('load'); await goto('', 3000); await ev("localStorage.tesla_pin='000000';localStorage.car_open='1';localStorage.adv_open='1';localStorage.car_batt='90'"); await goto('', 3500);
  // bootstrap OSRM line (real, cached) with an empty station set
  set([]); await submit(); line = lineOf(state.lastOsrm); const miles = await ev("document.getElementById('msg').textContent"); log('route', miles);
  const L = (n, step, start = 40) => Array.from({ length: n }, (_, i) => mk(nid++, line, start + i * step));
  const T_ = { trusted: statuses.trusted };
  const run = async (name, list, st, pre) => { S(name); set(list, st); if (pre) await pre(); await submit(); const d = await dump(); log(name, JSON.stringify({ gap: d.gap, toggle: d.hasToggle, bad: d.bad, stops: d.stops })); log('  text:', d.text.slice(0, 700)); return d; };
  const allStat = (list, s) => Object.fromEntries(list.map(x => [x.id, { status: s }]));
  // A all untrusted
  let l = L(8, 80); await run('A-untrusted', l, allStat(l, statuses.untrusted)); await shot('A-untrusted-gap');
  S('A2'); await ev("document.getElementById('allowunv').click()"); await sleep(600); const a2 = await dump(); log('A2 toggle on', JSON.stringify(a2.stops), a2.gap); await shot('A2-allow-unverified');
  // B mix: trusted first and last, untrusted middle
  l = L(8, 80); const sB = Object.fromEntries(l.map((x, i) => [x.id, { status: i === 0 || i === 7 ? statuses.trusted : statuses.untrusted }])); await run('B-mix', l, sB);
  S('B2'); if (await ev("!!document.getElementById('allowunv')")) { await ev("document.getElementById('allowunv').click()"); await sleep(600); const b2 = await dump(); log('B2 allow', JSON.stringify(b2.stops.map(s => s.name + ' ' + s.pill)), b2.gap); await shot('B2-mix-allow'); }
  // C trusted but off-route 3.4 mi (> default maxDetour 3)
  l = Array.from({ length: 8 }, (_, i) => mk(nid++, line, 40 + i * 80, { off: 3.3 })); await run('C-detour', l, allStat(l, statuses.trusted)); await shot('C-all-over-detour');
  // D battery 15 (below default floor 20), charger at mile 5
  l = L(8, 60, 3); await run('D-batt15', l, allStat(l, statuses.trusted), async () => { await setIn('car_batt', 15); }); await shot('D-batt15');
  await setIn('car_batt', 90);
  // E floor 90 > ceiling 80; and dest 99
  l = L(10, 60); await run('E-floor90', l, allStat(l, statuses.trusted), async () => { await setIn('car_floor', 90); }); await shot('E-floor90');
  await setIn('car_floor', 20); await run('E2-dest99', l, allStat(l, statuses.trusted), async () => { await setIn('car_dest', 99); }); await shot('E2-dest99');
  await setIn('car_dest', 20);
  // F consistency multi-stop
  l = L(12, 60, 30); await run('F-multistop', l, allStat(l, statuses.trusted)); await shot('F-multistop');
  // G pricing variants: per-minute tiers, parking-only, null price, price 0
  l = L(12, 60, 30);
  const sG = {}; l.forEach((x, i) => { sG[x.id] = { status: statuses.trusted, price: i % 4 === 0 ? null : i % 4 === 1 ? 0 : 0.5, info: i % 4 === 0 ? { tiers: [{ label: '1-90 kW', price: 0.19, unit: 'min' }, { label: '1-350 kW', price: 0.37, unit: 'min' }] } : i % 4 === 1 ? { parking_hr: 6, price_kwh: 0 } : {} }; });
  state.priceFn = (q) => { const st = stat[q.id] || {}; return { ok: true, price_kwh: st.price === undefined ? 0.45 : st.price, ...(st.info || {}), source: 'posted', fetched_at: new Date().toISOString(), status: st.status || okStatus() }; };
  await run('G-pricing', l, sG); await shot('G-pricing');
  // H ports_available 0 vs null (trusted), all stations
  l = L(10, 60, 30); const sH = Object.fromEntries(l.map((x, i) => [x.id, { status: okStatus({ ports_available: i % 2 ? 0 : null, ports_total: 6 }) }])); await run('H-ports0', l, sH); await shot('H-ports0');
  // I Wh/mi extremes via inputs
  l = L(14, 50, 30); const sI = allStat(l, statuses.trusted); set(l, sI);
  for (const w of [100, 600, 2000, 0, -5, 'abc']) { S('I-whmi-' + w); await setIn('car_whmi', w); await sleep(500); const d = await dump(); log('whmi', w, 'stops', d.stops.length, 'bad', d.bad, 'gap', d.gap && d.gap.slice(0, 120), 'stored', await ev("localStorage.car_whmi"), 'hint', await ev("document.getElementById('hint_car_whmi')?.textContent")); }
  await setIn('car_whmi', 280);
  for (const k of [1, 300, 0, 75]) { S('I-kwh-' + k); await setIn('car_kwh', k); await sleep(500); const d = await dump(); log('kwh', k, 'stops', d.stops.length, 'bad', d.bad, 'gap', d.gap && d.gap.slice(0, 100)); }
  await setIn('car_kwh', 75);
  for (const b of [0, 100, 5]) { S('I-batt-' + b); await setIn('car_batt', b); await sleep(500); const d = await dump(); log('batt', b, 'stops', d.stops.length, 'bad', d.bad, d.text.slice(0, 260)); await shot('I-batt' + b); }
} catch (e) { console.log('SCRIPT ERROR', e.stack); } finally { console.log(JSON.stringify(report(), null, 1)); console.log('third-party live:', state.thirdparty.length, JSON.stringify(state.thirdparty.map(x => x.status + ' ' + x.url.slice(0, 70)))); close(); }
