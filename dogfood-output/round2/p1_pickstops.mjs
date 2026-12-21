// Round-2 (1): pure pickStops probes in node (no network). Run: node p1_pickstops.mjs
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const A = require(process.env.APP || '/Users/sol/.hermes/cache/scratch/qa_app_snapshot/app.js');
const { pickStops, chargeMinutes, costForStop, reachableMiles } = A;
const C = (id, mile, o = {}) => ({ id, name: 'S' + id, mile, off: 0, kw: 150, nacs: true, trusted: true, ports: 4, price: 0.4, ...o });
const bad = (x) => /NaN|Infinity|undefined/.test(JSON.stringify(x, (k, v) => typeof v === 'number' && !isFinite(v) ? String(v) : v)) ||
  (x.stops || []).some(s => s.minutes < 0 || s.kwhAdded < 0 || s.arrive < 0 || s.chargeTo < s.arrive - 1e-9);
const fmt = r => `feas=${r.feasible} need=${r.needed} stops=[${r.stops.map(s => `${s.id}@${s.mile}${s.unverified ? 'U' : ''} ${s.arrive.toFixed(0)}→${s.chargeTo.toFixed(0)} ${s.minutes.toFixed(0)}m`).join(', ')}] arrive=${r.arriveSoc == null ? null : r.arriveSoc.toFixed(1)} gapFrom=${r.gapFrom == null ? '-' : r.gapFrom.toFixed(0)} gapUnv=${r.gapUnv}`;
const out = []; const T = (name, leg, chs, set = {}) => { let r; try { r = pickStops(leg, chs, set); } catch (e) { out.push(`${name}: THROW ${e.message}`); return; } const orderOk = r.stops.every((s, i) => i === 0 || s.mile > r.stops[i - 1].mile), dup = new Set(r.stops.map(s => s.id)).size !== r.stops.length; out.push(`${name}: ${fmt(r)}${bad(r) ? '  <<< BAD NUMBER' : ''}${orderOk ? '' : '  <<< ORDER'}${dup ? '  <<< DUP' : ''}`); return r; };
const line = (n, mi, sp = 60) => Array.from({ length: n }, (_, i) => C(i + 1, sp * (i + 1)));
// 1 all untrusted
const un = [C(1, 100, { trusted: false }), C(2, 180, { trusted: false }), C(3, 260, { trusted: false })];
T('1a untrusted, no allow, 300mi soc90', { miles: 300, soc: 90 }, un);
T('1b untrusted, allowUnverified', { miles: 300, soc: 90 }, un, { allowUnverified: true });
// toggle fills only the gap: trusted 100, untrusted 200, 300 ; 450 mi
T('1c mix: T@100 U@230 T@330, 450mi, no allow', { miles: 450, soc: 90 }, [C(1, 100), C(2, 230, { trusted: false }), C(3, 330)]);
T('1d mix: same + allow', { miles: 450, soc: 90 }, [C(1, 100), C(2, 230, { trusted: false }), C(3, 330)], { allowUnverified: true });
T('1e trusted gap then untrusted ok: T@100, U@200 only, 330mi allow', { miles: 330, soc: 80 }, [C(1, 100), C(2, 200, { trusted: false })], { allowUnverified: true });
// trust undefined / null / "true"
T('1f trusted:"true" string / undefined', { miles: 300, soc: 90 }, [C(1, 150, { trusted: 'true' }), C(2, 200, { trusted: undefined })], { allowUnverified: true });
// 2 trusted but all > maxDetour
T('2a all > maxDetour(3)', { miles: 300, soc: 90 }, [C(1, 150, { off: 3.4 }), C(2, 200, { off: 10 })]);
T('2b detour exactly = maxDetour (3.0)', { miles: 300, soc: 90 }, [C(1, 150, { off: 3.0 })]);
T('2c maxDetour 0 and off 0.01', { miles: 300, soc: 90 }, [C(1, 150, { off: 0.01 })], { maxDetour: 0 });
T('2d detour eats reach: reach 100mi, station mile 99 off 3', { miles: 300, soc: 50 }, [C(1, 99, { off: 3 })], { floor: 20 });
// 3 ceiling too low to reach any station
T('3a ceiling 25 floor 20 (reach 13mi at 280)', { miles: 200, soc: 25 }, line(3, 200));
T('3b ceiling 21 floor 20 soc 80, stations every 60', { miles: 400, soc: 80 }, line(6, 400), { ceiling: 21 });
T('3c ceiling 30, 280Wh', { miles: 400, soc: 80 }, line(6, 400), { ceiling: 30 });
// 4 floor > ceiling
T('4a floor 90 ceiling 80', { miles: 300, soc: 95 }, line(4, 300), { floor: 90, ceiling: 80 });
T('4b floor 85 ceiling 80 soc 70 (below floor)', { miles: 300, soc: 70 }, line(4, 300), { floor: 85, ceiling: 80 });
T('4c floor=ceiling=50', { miles: 300, soc: 80 }, line(4, 300), { floor: 50, ceiling: 50 });
// 5 Wh/mi extremes
T('5a Wh/mi 100, 600mi, soc 60', { miles: 600, soc: 60 }, line(10, 600), { whPerMi: 100 });
T('5b Wh/mi 600, 300mi, soc 90', { miles: 300, soc: 90 }, line(5, 300), { whPerMi: 600 });
T('5c Wh/mi 2000 (max allowed)', { miles: 100, soc: 100 }, line(3, 100, 25), { whPerMi: 2000 });
T('5d Wh/mi 0 (direct call)', { miles: 300, soc: 50 }, line(5, 300), { whPerMi: 0 });
// 6 kWh 1
T('6a kWh 1', { miles: 100, soc: 100 }, line(3, 100, 25), { kwh: 1 });
T('6b kWh 300', { miles: 1000, soc: 100 }, line(15, 1000, 60), { kwh: 300 });
T('6c kWh 0 (direct)', { miles: 100, soc: 100 }, line(3, 100, 25), { kwh: 0 });
// 7 battery 0 / 100 / out of range
T('7a soc 0', { miles: 100, soc: 0 }, [C(1, 0.01), C(2, 50)]);
T('7b soc 0 stn at mile 0.04 (<pos+0.05 filter)', { miles: 100, soc: 0 }, [C(1, 0.04), C(2, 0.06)], { floor: 0, destFloor: 0 });
T('7c soc 100 trip 100', { miles: 100, soc: 100 }, line(2, 100, 40));
T('7d soc 100 floor 0 ceiling 100 dest 0, 280mi', { miles: 280, soc: 100 }, line(5, 280, 50), { floor: 0, destFloor: 0, ceiling: 100 });
T('7e soc 150 (clamp?)', { miles: 300, soc: 150 }, line(5, 300));
T('7f soc -10', { miles: 300, soc: -10 }, line(5, 300));
T('7g miles 0', { miles: 0, soc: 50 }, line(2, 100));
// 8 unreachable even at 100%
T('8a dest unreachable at 100%: 900mi, single station at 10', { miles: 900, soc: 100 }, [C(1, 10)]);
T('8b 900mi, stations every 150 (reach@80/20 = ~214mi)', { miles: 900, soc: 100 }, line(6, 900, 150));
T('8c 1500mi hits the 12-iteration cap?', { miles: 3000, soc: 100 }, line(60, 3000, 50), { floor: 5, ceiling: 100 });
T('8d dest floor 99', { miles: 100, soc: 100 }, line(3, 100, 25), { destFloor: 99 });
// 9 ties
T('9a identical-score tie (same mile)', { miles: 300, soc: 90 }, [C(1, 200), C(2, 200)]);
T('9b identical score diff mile? (posS plateau 70-95%) ', { miles: 300, soc: 90 }, [C(1, 160), C(2, 170)]);
T('9c duplicate ids at different miles', { miles: 450, soc: 90 }, [C(1, 150), C(1, 330)]);
// 10 ports 0 vs null; price null
const pa = T('10a ports 0 vs null', { miles: 300, soc: 90 }, [C(1, 180, { ports: 0 }), C(2, 180, { ports: null })]);
T('10b ports 0 only', { miles: 300, soc: 90 }, [C(1, 180, { ports: 0 })]);
T('10c ports 0 trusted vs ports 4 trusted far detour 2.9', { miles: 300, soc: 90 }, [C(1, 180, { ports: 0 }), C(2, 180, { ports: 4, off: 2.9 })]);
T('10d price null vs 0.9', { miles: 300, soc: 90 }, [C(1, 180, { price: null }), C(2, 180, { price: 0.9 })], { priority: 'cheap' });
T('10e price NaN', { miles: 300, soc: 90 }, [C(1, 180, { price: NaN })], { priority: 'cheap' });
T('10f price negative / 0', { miles: 300, soc: 90 }, [C(1, 180, { price: -1 })], { priority: 'cheap' });
T('10g kw 0 (unknown) / kw null', { miles: 300, soc: 90 }, [C(1, 180, { kw: 0 }), C(2, 200, { kw: null })]);
T('10h minKw 100 filter: kw 50 dropped, kw 0 kept', { miles: 300, soc: 90 }, [C(1, 180, { kw: 50 }), C(2, 190, { kw: 0 })]);
T('10i minKw 1000', { miles: 300, soc: 90 }, [C(1, 180, { kw: 350 })], { minKw: 1000 });
T('10j minStalls 50, ports 8', { miles: 300, soc: 90 }, [C(1, 180, { ports: 8 })], { minStalls: 50 });
// 11 priorities
for (const p of ['stops', 'cheap', 'detour', 'bogus']) T('11 priority ' + p, { miles: 450, soc: 90 }, [C(1, 140, { price: 0.3 }), C(2, 150, { off: 2.5, price: 0.2 }), C(3, 160, { off: 0, price: 0.9 }), C(4, 300), C(5, 310, { off: 1 })], { priority: p });
// 12 exclude, depart overrides
T('12a exclude all', { miles: 300, soc: 90 }, line(4, 300), { exclude: [1, 2, 3, 4] });
T('12b depart override 5 (<arrive)', { miles: 300, soc: 90 }, line(4, 300), { depart: { 3: 5 } });
T('12c depart override 100 on first stop', { miles: 450, soc: 90 }, [C(1, 140), C(2, 300)], { depart: { 1: 100 } });
T('12d depart override on station not picked + NaN', { miles: 450, soc: 90 }, [C(1, 140), C(2, 300)], { depart: { 1: NaN } });
// 13 chargers mile >= miles or negative; off negative
T('13a station past dest', { miles: 300, soc: 50 }, [C(1, 320), C(2, 300)]);
T('13b negative mile / off', { miles: 300, soc: 50 }, [C(1, -5), C(2, 120, { off: -2 })]);
// chargeMinutes / costForStop edges
const cm = [[0, 100, 150, 75], [50, 50, 150, 75], [80, 20, 150, 75], [0, 100, 0, 75], [0, 100, -5, 75], [0, 100, NaN, 75], [0, 100, 150, 0], [0, 100, 150, -1], [10, 100, 1, 75]];
cm.forEach(a => out.push(`chargeMinutes(${a}) = ${chargeMinutes(...a)}`));
const info = (o) => ({ ok: true, price_kwh: null, ...o });
const cf = [['kwh normal', 30, info({ price_kwh: 0.45 }), { minutes: 20, kw: 150 }], ['kwh 0 + parking', 30, info({ price_kwh: 0, parking_hr: 6 }), { minutes: 20, kw: 150 }], ['per-minute tiers', 30, info({ tiers: [{ price_min: 0.4, label: '1-90 kW' }, { price_min: 0.8, label: '151-350 kW' }] }), { minutes: 20, kw: 150 }],
  ['per-minute kw 0', 30, info({ tiers: [{ price_min: 0.4, label: '1-90 kW' }, { price_min: 0.8, label: '151-350 kW' }] }), { minutes: 0, kw: 0 }], ['null info', 30, null, {}], ['kwh NaN', NaN, info({ price_kwh: 0.45 }), { minutes: NaN }], ['kwh 0 stops no minutes', 0, info({ price_kwh: 0.45 }), {}], ['parking steps', 40, info({ price_kwh: 0, parking_hr: 5, parking_steps: [{ after_h: 0.25, parking_hr: 12 }] }), { minutes: 30 }],
  ['min tier empty label', 30, info({ tiers: [{ price: 0.5, unit: 'min' }] }), { minutes: 15, kw: 100 }]];
cf.forEach(([n, k, i, o]) => { try { out.push(`costForStop ${n}: ${JSON.stringify(costForStop(k, i, Date.now(), o))}`); } catch (e) { out.push(`costForStop ${n}: THROW ${e.message}`); } });
console.log(out.join('\n'));
