// Pure charging-plan math checks. node app/plan_test.mjs  (prints PLAN OK)
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
const { hopFactor, terrainSummary, tripObserved, adaptStops, retargetPick, reachableMiles, pickStops, chargeMinutes, socAfter, planCharging, costForStop, rateNow, priceKey, scheduleStops, observedPace, paceFactor, SPEED_FACTOR, PLAN_DEFAULTS, dayMatch, parkCost, optimizePlans, evalPlan, tradeoffText, BEAM, MODE_TV, TIME_VALUE } = createRequire(import.meta.url)('./app.js');
const near = (a, b, e = 0.5) => assert.ok(Math.abs(a - b) <= e, `${a} !~ ${b}`);
const o = { whPerMi: 300, kwh: 75, reserve: 10 };            // 300 Wh/mi * 100 mi = 30 kWh = 40% of 75
near(socAfter(100, 90, 300, 75), 50);
const C = (mile, kw = 150, nacs = true) => ({ id: 'c' + mile, name: 'C' + mile, mile, kw, nacs });
// 1. no charging needed: 100 mi from 90% -> 50%
let p = planCharging(100, [C(50)], 90, o);
assert.ok(p.feasible && !p.needed && p.stops.length === 0); near(p.arriveSoc, 50);
// 2. one stop: 200 mi from 60%: cons 80% -> need a stop. farthest reachable: 60-10=50% usable -> 125 mi -> pick C120
p = planCharging(200, [C(60), C(120), C(190)], 60, o);
assert.ok(p.feasible && p.needed && p.stops.length === 1 && p.stops[0].mile === 120, JSON.stringify(p));
near(p.stops[0].arrive, 60 - 120 * .4, 0.1);                 // 12%
near(p.stops[0].chargeTo, 10 + 80 * .4, 0.1);                // reserve + 80 mi*0.4 = 42%
near(p.stops[0].minutes, (42 - 12) / 100 * 75 / (0.65 * 150) * 60, 0.1);
near(p.arriveSoc, 10);
// 3. two stops: 400 mi from 80%; reach 70% usable = 175 mi
p = planCharging(400, [C(100), C(170), C(300), C(340)], 80, o);
assert.ok(p.feasible && p.stops.length === 2, JSON.stringify(p));
assert.deepEqual(p.stops.map(s => s.mile), [170, 340]);
assert.ok(p.stops.every(s => s.chargeTo <= 90 && s.chargeTo > s.arrive && s.minutes > 0));
assert.ok(p.arriveSoc >= 10 - 0.01);
// NACS preferred over a farther CCS-only site
p = planCharging(200, [C(100, 150, true), C(120, 150, false)], 60, o);
assert.equal(p.stops[0].mile, 100);
// 4. infeasible gap: nearest charger at mile 150 but only 60% -> 125 mi range
p = planCharging(300, [C(150)], 60, o);
assert.ok(!p.feasible && p.stops.length === 0);
p = planCharging(300, [], 60, o); assert.ok(!p.feasible);
console.log('PLAN OK');

// ---- cost per stop: costForStop(kwh, priceInfo, arrivalDate, {minutes, kw}) ----
const at = (h, m = 0, dd = 21) => new Date(2026, 11, dd, h, m);          // Mon 21 Dec 2026, local time
let k = costForStop(20, { price_kwh: 0.49, source: 'live' }, at(12));      // per-kWh
assert.equal(k.kind, 'kwh'); near(k.cost, 9.8, 1e-9); near(k.rate, 0.49, 1e-9);
const TOU = { price_kwh: null, tiers: [{ days: 'all', start: '08:00', end: '22:00', price_kwh: 0.30 }, { days: 'all', start: '22:00', end: '08:00', price_kwh: 0.25 }] };
k = costForStop(40, TOU, at(12)); near(k.rate, 0.30, 1e-9); near(k.cost, 12, 1e-9); assert.equal(k.until, '10 pm'); assert.equal(k.label, 'peak');
k = costForStop(40, TOU, at(23, 30)); near(k.rate, 0.25, 1e-9); near(k.cost, 10, 1e-9);      // overnight window, before midnight
k = costForStop(40, TOU, at(1, 15, 22)); near(k.rate, 0.25, 1e-9); assert.equal(k.until, '8 am'); // after midnight, same window
near(costForStop(1, TOU, at(22, 0)).rate, 0.25, 1e-9); near(costForStop(1, TOU, at(21, 59)).rate, 0.30, 1e-9);   // boundaries: end exclusive
near(costForStop(1, TOU, at(8, 0)).rate, 0.30, 1e-9); near(costForStop(1, TOU, at(7, 59)).rate, 0.25, 1e-9);
// weekday-only overnight window: Fri 22:00-06:00 still applies Sat 02:00, but not Mon 02:00 after a Sunday
const WK = { tiers: [{ days: 'mon-fri', start: '22:00', end: '06:00', price_kwh: 0.2 }], price_kwh: 0.5 };
near(rateNow(WK, new Date(2026, 11, 26, 2)).rate, 0.2, 1e-9);            // Sat 02:00 <- Fri night
near(rateNow(WK, new Date(2026, 11, 28, 2)).rate, 0.5, 1e-9);            // Mon 02:00 <- Sun night: falls back to price_kwh
assert.ok(dayMatch(['sat', 'sun'], 6) && !dayMatch('weekdays', 0) && dayMatch(null, 3));
// per-minute (EA per-minute states): price_kwh null, tiers in $/min -> minutes estimate x per-minute rate
const EA = { price_kwh: null, tiers: [{ label: '1-90 kW', price: 0.19, unit: 'min' }, { label: '91-150 kW', price: 0.37, unit: 'min' }] };
k = costForStop(30, EA, at(12), { minutes: 25, kw: 150 }); assert.equal(k.kind, 'min'); near(k.cost, 25 * 0.37, 1e-9);   // 0.65*150 = 97.5 kW -> 91-150 tier
k = costForStop(30, EA, at(12), { minutes: 25, kw: 62 }); near(k.cost, 25 * 0.19, 1e-9);                              // 40 kW -> 1-90 tier
k = costForStop(30, { price_kwh: null, tiers: [{ price: 0.37, unit: 'min' }] }, at(12), { kw: 150 }); near(k.minutes, 30 / (0.65 * 150) * 60, 1e-6); // no minutes given: derived from kWh
// unknown
for (const i of [null, undefined, { price_kwh: null, tiers: null }, { source: 'unknown', price_kwh: null }]) { k = costForStop(30, i, at(12)); assert.equal(k.cost, null); assert.equal(k.kind, 'unknown'); }
assert.ok(priceKey({ price_kwh: 0.3 }) < priceKey(EA) && priceKey(EA) < priceKey(null) && priceKey(null) === Infinity);
// arrival times: 100 mi leg of 5400 s, stop at mile 50 with 10 min charge -> arrives +45 min; leg ends 90 + 10 min later
const pl = { stops: [{ mile: 50, minutes: 10 }, { mile: 80, minutes: 5 }] }, t0 = at(12).getTime();
const end = scheduleStops(pl, 100, 5400, t0); near(pl.stops[0].arriveAt - t0, 45 * 60000, 1); near(pl.stops[1].arriveAt - t0, (72 + 10) * 60000, 1); near(end - t0, (90 + 15) * 60000, 1);
// plan stops now carry kWh added
p = planCharging(200, [C(60), C(120), C(190)], 60, o); near(p.stops[0].kwhAdded, (p.stops[0].chargeTo - p.stops[0].arrive) / 100 * 75, 1e-9);
// ---- contract update: tiers {days:[0..6], start, end ('24:00' ok), price_kwh, price_min, parking_hr, parking_steps}; top-level parking_hr ----
const ALL = [0, 1, 2, 3, 4, 5, 6];
const T2 = { price_kwh: null, tiers: [{ days: ALL, start: '08:00', end: '22:00', price_kwh: 0.30 }, { days: ALL, start: '22:00', end: '24:00', price_kwh: 0.25 }, { days: ALL, start: '00:00', end: '08:00', price_kwh: 0.25 }] };
near(rateNow(T2, at(23, 59)).rate, 0.25, 1e-9); near(rateNow(T2, at(0, 0)).rate, 0.25, 1e-9); assert.equal(rateNow(T2, at(21, 0)).until, '10 pm'); assert.equal(rateNow(T2, at(23, 0)).until, '12 am');
// Blink Georgia: price_kwh 0 + parking_hr -> hourly only; 30 min at $0.85/hr = 0.425
k = costForStop(20, { price_kwh: 0, parking_hr: 0.85, source: 'posted' }, at(12), { minutes: 30 });
assert.equal(k.kind, 'park'); near(k.cost, 0.425, 1e-9); near(rateNow({ price_kwh: 0, parking_hr: 0.85 }, at(12)).park, 0.85, 1e-9);
// per-kWh + parking: 10 kWh x 0.40 + 1 h x 2
k = costForStop(10, { price_kwh: 0.40, parking_hr: 2 }, at(12), { minutes: 60 }); assert.equal(k.kind, 'kwh'); near(k.cost, 4 + 2, 1e-9);
// parking steps: $1/hr for the first 1 h, then $3/hr; 2.5 h = 1 + 1.5*3 = 5.5
near(parkCost(2.5, 1, [{ after_h: 1, parking_hr: 3 }]), 5.5, 1e-9); near(parkCost(0.5, 1, [{ after_h: 1, parking_hr: 3 }]), 0.5, 1e-9); near(parkCost(2, 0.85, null), 1.7, 1e-9);
k = costForStop(0, { price_kwh: 0, parking_hr: 1, parking_steps: [{ after_h: 0.5, parking_hr: 4 }] }, at(12), { minutes: 60 }); near(k.cost, 0.5 + 2, 1e-9);
// tier-level parking and per-minute tier in a window (price_min), overnight crossing midnight
const TP = { tiers: [{ days: ALL, start: '07:00', end: '19:00', price_kwh: 0, parking_hr: 1.2 }, { days: ALL, start: '19:00', end: '07:00', price_min: 0.2, price_kwh: null }] };
k = costForStop(15, TP, at(10), { minutes: 40 }); assert.equal(k.kind, 'park'); near(k.cost, 40 / 60 * 1.2, 1e-9);
k = costForStop(15, TP, at(23), { minutes: 40 }); assert.equal(k.kind, 'min'); near(k.cost, 8, 1e-9);
k = costForStop(15, TP, at(3), { minutes: 40 }); near(k.cost, 8, 1e-9);
near(costForStop(5, { price_kwh: null, parking_hr: 2 }, at(12), { minutes: 30 }).cost, 1, 1e-9);                 // parking only, no kWh price
console.log('COST OK');

// ---- planner v2: pickStops (floor/ceiling, trusted-only, convenience score) ----
const T = (mile, x = {}) => ({ id: 'c' + mile + (x.tag || ''), name: 'C' + mile, mile, kw: 150, nacs: true, trusted: true, ...x });
const S = { whPerMi: 300, kwh: 75, floor: 20, ceiling: 80 };   // 40% per 100 mi
near(reachableMiles(80, 20, 75, 300), 150, 1e-9); near(reachableMiles(15, 20, 75, 300), 0, 1e-9);
// no stop needed: 100 mi from 90% -> 50%
let q = pickStops({ miles: 100, soc: 90 }, [T(50)], S); assert.ok(q.feasible && !q.needed && q.stops.length === 0); near(q.arriveSoc, 50);
// one stop, farthest-in-sweet-spot trusted beats a nearer one: 200 mi from 80% (reach 150): 50 mi (33%) vs 130 mi (87%)
q = pickStops({ miles: 200, soc: 80 }, [T(50), T(130)], S);
assert.ok(q.feasible && q.stops.length === 1 && q.stops[0].mile === 130, JSON.stringify(q.stops.map(c => c.mile)));
near(q.stops[0].chargeTo, Math.min(80, 20 + 2 + 70 / 100 * 40), 1e-9); assert.ok(q.stops[0].range_used_pct >= 80 && q.stops[0].detour_mi === 0 && typeof q.stops[0].score === 'number');
// untrusted skipped even if farther (and never auto-picked when it is the only option -> gap)
q = pickStops({ miles: 200, soc: 80 }, [T(100), T(140, { trusted: false })], S);
assert.ok(q.feasible && q.stops.length === 1 && q.stops[0].mile === 100);
q = pickStops({ miles: 200, soc: 80 }, [T(140, { trusted: false }), T(100, { trusted: undefined })], S);
assert.ok(!q.feasible && q.stops.length === 0 && q.gapFrom === 0 && q.gapUnv === true);
// ...but allowUnverified fills that gap and flags it
q = pickStops({ miles: 200, soc: 80 }, [T(140, { trusted: false })], { ...S, allowUnverified: true });
assert.ok(q.feasible && q.stops[0].unverified === true && q.stops[0].mile === 140);
// ceiling cap -> 2 stops: 300 mi from 80% (reach 150 from 80, ceiling 80 => max hop 150)
q = pickStops({ miles: 300, soc: 80 }, [T(60), T(140), T(220), T(280)], S);
assert.ok(q.feasible && q.stops.length === 2, JSON.stringify(q.stops.map(c => c.mile)));
assert.ok(q.stops.every(c => c.chargeTo <= 80 + 1e-9 && c.chargeTo >= c.arrive)); assert.ok(q.arriveSoc >= 20 - 1e-6);
assert.ok(q.stops[0].kwhAdded > 0 && q.stops[0].minutes > 0);
// gap detection: only trusted charger is beyond the reachable distance (from 50%, reach 75 mi) -> infeasible, gapFrom 0
q = pickStops({ miles: 200, soc: 50 }, [T(90)], S); assert.ok(!q.feasible && q.gapFrom === 0 && q.stops.length === 0);
// gap after a stop: after charging to ceiling the next trusted charger is > 150 mi away
q = pickStops({ miles: 400, soc: 80 }, [T(120), T(330)], S); assert.ok(!q.feasible && q.stops.length === 1 && q.gapFrom === 120);
// excluded ids are skipped (replan)
q = pickStops({ miles: 200, soc: 80 }, [T(130), T(100)], { ...S, exclude: ['c130'] }); assert.equal(q.stops[0].mile, 100);
// price tie-break (same spot, same everything else): cheaper wins; then more free ports
q = pickStops({ miles: 200, soc: 80 }, [T(130, { tag: 'a', price: 0.55 }), T(130, { tag: 'b', price: 0.35 })], S); assert.equal(q.stops[0].id, 'c130b');
q = pickStops({ miles: 200, soc: 80 }, [T(130, { tag: 'a', ports: 1 }), T(130, { tag: 'b', ports: 4 })], S); assert.equal(q.stops[0].id, 'c130b');
// convenience: a slightly farther charger 4 mi off-route loses to a closer one 0.3 mi off-route
q = pickStops({ miles: 200, soc: 80 }, [T(125, { tag: 'near', off: 0.3 }), T(135, { tag: 'far', off: 4 })], S);
assert.equal(q.stops[0].id, 'c125near'); near(q.stops[0].detour_mi, 0.3, 1e-9);
// deterministic
assert.deepEqual(pickStops({ miles: 300, soc: 80 }, [T(60), T(140), T(220), T(280)], S), pickStops({ miles: 300, soc: 80 }, [T(280), T(220), T(140), T(60)], S));
// advanced settings: maxDetour filters, minKw filters (unknown kw allowed), priority maps to weights, buffer
q = pickStops({ miles: 200, soc: 80 }, [T(125, { tag: 'near', off: 2 }), T(135, { tag: 'far', off: 2.8 })], { ...S, maxDetour: 0.5 }); assert.ok(!q.feasible && q.stops.length === 0);
q = pickStops({ miles: 200, soc: 80 }, [T(130, { tag: 'slow', kw: 50 }), T(100, { tag: 'fast', kw: 150 })], { ...S, minKw: 100 }); assert.equal(q.stops[0].id, 'c100fast');
q = pickStops({ miles: 200, soc: 80 }, [T(130, { tag: 'a', price: 0.6 }), T(95, { tag: 'b', price: 0.2 })], { ...S, priority: 'cheap' }); assert.equal(q.stops[0].id, 'c95b');
q = pickStops({ miles: 200, soc: 80 }, [T(130, { tag: 'a', off: 0.9 }), T(100, { tag: 'b', off: 0 })], { ...S, priority: 'detour' }); assert.equal(q.stops[0].id, 'c100b');
q = pickStops({ miles: 200, soc: 80 }, [T(130)], { ...S, buffer: 5 }); near(q.stops[0].chargeTo, 20 + 5 + 70 / 100 * 40, 1e-9);
// charge curve: 20->60 at 250 kW ~12-18 min; at 50 kW ~40 min
const m250 = chargeMinutes(20, 60, 250, 75), m50 = chargeMinutes(20, 60, 50, 75); assert.ok(m250 >= 12 && m250 <= 18, m250); assert.ok(m50 >= 36 && m50 <= 45, m50);
assert.ok(chargeMinutes(60, 80, 250, 75) > chargeMinutes(20, 40, 250, 75)); near(chargeMinutes(50, 50, 150, 75), 0, 1e-9);
// destination floor separate from stop floor; inline depart override recomputes later stops
q = pickStops({ miles: 100, soc: 50 }, [T(60)], { ...S, destFloor: 5 }); assert.ok(q.feasible && !q.needed);
q = pickStops({ miles: 100, soc: 50 }, [T(60)], { ...S, destFloor: 20 }); assert.ok(q.stops.length === 1);
q = pickStops({ miles: 260, soc: 80 }, [T(100), T(140)], S); const q1 = pickStops({ miles: 260, soc: 80 }, [T(100), T(140)], { ...S, depart: { c140: 45 } });
assert.equal(q.stops[0].id, 'c140'); near(q1.stops[0].chargeTo, 45, 1e-9); assert.equal(q1.stops[0].edited, true); assert.ok(!q1.feasible || q1.stops.length > q.stops.length || q1.stops[1].arrive !== q.stops[1].arrive);
console.log('PLAN2 OK');
// round-2 #1: stop n+1 arrives with leave(n) (trimmed charge-to) minus hop consumption, not with the ceiling
{ const r = pickStops({ miles: 620, soc: 80 }, [60, 150, 240, 330, 420, 510].map(m => T(m)), { whPerMi: 280, kwh: 75 }), cons = m => m * 280 / 75000 * 100;
  assert.ok(r.feasible && r.stops.length >= 3); r.stops.forEach((s, i) => { if (i) near(s.arrive, r.stops[i - 1].chargeTo - cons(s.mile - r.stops[i - 1].mile - 0) - cons(s.off || 0), 1e-9); assert.ok(s.chargeTo >= s.arrive); });
  assert.ok(r.stops[1].chargeTo < 80); } // trimmed below the ceiling for a short next hop
// swap: pin picks the user's alternative at that stop index; alts lists up to 3 other trusted chargers; later stops re-plan
{ const L = { miles: 260, soc: 80 }, cs = [T(100), T(110, { tag: 'x' }), T(140), T(150, { tag: 'y' })], base = pickStops(L, cs, S);
  assert.ok(base.stops[0].alts.length >= 1 && base.stops[0].alts.length <= 3 && base.stops[0].alts.every(a => a.id !== base.stops[0].id && a.trusted));
  const alt = base.stops[0].alts[0], sw = pickStops(L, cs, { ...S, pin: { 0: alt.id } }); assert.equal(sw.stops[0].id, alt.id);
  const un = pickStops(L, [T(100), T(130, { tag: 'u', trusted: false })], { ...S, pin: { 0: 'c130u' } }); assert.equal(un.stops[0].unverified, true); }
console.log('PLAN3 OK');

// ---- PLAN4: terrain hop -> segment mapping + factor-aware planning ----
{ const hops = [{ dist_mi: 50, factor: 1.0 }, { dist_mi: 50, factor: 1.4 }], F = hopFactor(hops, 100);
  near(F(0, 50), 1.0, 1e-9); near(F(50, 100), 1.4, 1e-9); near(F(25, 75), 1.2, 1e-9); near(F(0, 100), 1.2, 1e-9);        // distance-weighted mean over the covered hops
  near(hopFactor(hops, 200)(0, 100), 1.0, 1e-9); near(hopFactor(hops, 200)(100, 200), 1.4, 1e-9);                          // hop miles are scaled to the routed miles
  near(F(30, 30), 1.0, 1e-9); near(F(70, 70), 1.4, 1e-9); near(hopFactor([], 100)(0, 50), 1, 1e-9); near(hopFactor([{ dist_mi: 10, factor: NaN }], 10)(0, 10), 1, 1e-9);
  const L0 = { miles: 200, soc: 80 }, cs = [T(60), T(100), T(140), T(180)], base = pickStops(L0, cs, S), hard = pickStops({ ...L0, factor: hopFactor([{ dist_mi: 200, factor: 1.3 }], 200) }, cs, S);
  assert.ok(base.feasible && hard.feasible && hard.stops.length >= base.stops.length);
  assert.ok(hard.stops[0].mile < base.stops[0].mile, JSON.stringify([base.stops[0].mile, hard.stops[0].mile]));            // 30% worse consumption = shorter first hop
  const nF = pickStops({ ...L0, factor: hopFactor([{ dist_mi: 200, factor: 1 }], 200) }, cs, S); assert.deepEqual(nF.stops.map(c => c.id), base.stops.map(c => c.id));
  // arrive uses the hop factor of the segment it drives: stop at 100 after a 1.0 hop vs a 1.4 hop
  const sh = pickStops({ miles: 150, soc: 90, factor: hopFactor([{ dist_mi: 75, factor: 1 }, { dist_mi: 75, factor: 1.4 }], 150) }, [T(70)], { ...S, floor: 40 });
  near(sh.stops[0].arrive, 90 - 70 * 0.4 * 1, 1e-6);
  const sm = terrainSummary([{ dist_mi: 50, climb_ft: 1500, descent_ft: 0, temp_f: 48, wind_head_mph: 12, precip: false, factor: 1.18 }, { dist_mi: 50, climb_ft: 0, descent_ft: 0, temp_f: 48, wind_head_mph: 12, precip: false, factor: 1.13 }]);
  assert.ok(/^Terrain and weather: \+(1\d)% \(.*\)$/.test(sm.text) && sm.terms.length === 2 && sm.terms.join() === 'headwind,climbs', sm.text);
  const fl = terrainSummary([{ dist_mi: 60, climb_ft: 0, descent_ft: 0, temp_f: 48, wind_head_mph: 8, precip: false, factor: 1.06 }]); assert.equal(fl.text, 'Terrain and weather: +6% (headwind, 48°F)'); assert.equal(terrainSummary([]), null); }
console.log('PLAN4 OK');

// ---- BACKUP: best alternative trusted charger reachable from the previous stop's leave % and from which the next stop is reachable ----
{ const L1 = { miles: 300, soc: 80 }, cs = [T(60), T(100, { tag: 'a' }), T(133, { tag: 'b' }), T(140), T(200, { tag: 'a' }), T(220, { tag: 'c' }), T(280)], r = pickStops(L1, cs, S);
  assert.ok(r.feasible && r.stops.length === 2 && r.stops.every(s => 'backup' in s), JSON.stringify(r.stops.map(s => [s.id, s.backup])));
  r.stops.forEach((s, i) => { assert.ok(s.backup && s.backup.id !== s.id && !r.stops.some(x => x.id === s.backup.id), JSON.stringify(s.backup)); assert.ok(typeof s.backup.name === 'string' && typeof s.backup.detour_mi === 'number' && 'ports_available' in s.backup); });
  // reachability: backup of stop 1 must be reachable from the start and let the car reach stop 2; backup of stop 2 must be after stop 1's leave and reach the destination
  const bk0 = cs.find(c => c.id === r.stops[0].backup.id), bk1 = cs.find(c => c.id === r.stops[1].backup.id);
  assert.ok(bk0.mile <= 150 && bk0.mile < r.stops[1].mile && bk1.mile > r.stops[0].mile && 80 - (300 - bk1.mile) * 0.4 >= 20 - 1e-9, JSON.stringify([bk0.mile, bk1.mile]));
  // untrusted never a backup; a lone trusted charger has none
  const r2 = pickStops({ miles: 200, soc: 80 }, [T(130), T(100, { tag: 'u', trusted: false })], S); assert.equal(r2.stops[0].backup, null);
  const r3 = pickStops({ miles: 200, soc: 80 }, [T(130), T(110, { tag: 'ok' })], S); assert.equal(r3.stops[0].id, 'c130'); assert.equal(r3.stops[0].backup.id, 'c110ok');
  // a backup too early to reach the next stop is rejected: next stop 200 from 130 is fine, but stop 2 at 290 is out of range of a backup at mile 60
  const r4 = pickStops({ miles: 400, soc: 80 }, [T(60), T(140), T(290), T(330)], { ...S }); assert.ok(r4.feasible); r4.stops.forEach((s, i) => { if (s.backup) { const nx = r4.stops[i + 1], nm = nx ? nx.mile : 400, b = [T(60), T(140), T(290), T(330)].find(c => c.id === s.backup.id); assert.ok(80 - (nm - b.mile) * 0.4 >= 20 - 1e-9 || nx == null); } });
  assert.equal(pickStops({ miles: 100, soc: 90 }, [T(50)], S).stops.length, 0); }
console.log('BACKUP OK');

// ---- ADAPT: observed Wh/mi from mocked /car snapshots + recompute of remaining stops ----
{ const base = { soc: 80, odo: 1000, lat: 28.5, lon: -81.4 }, kwh = 75;
  assert.equal(tripObserved(base, { battery_level: 70, odometer: 1010 }, kwh), null);                                      // < 15 mi
  assert.equal(tripObserved(base, { battery_level: 85, odometer: 1100 }, kwh), null);                                      // SoC rose: not a measurement
  near(tripObserved(base, { battery_level: 50, odometer: 1100 }, kwh).whMi, 30 / 100 * 75 * 1000 / 100, 1e-9);             // 225 Wh/mi over 100 mi
  const fb = tripObserved(base, { battery_level: 60, lat: 28.5, lon: -80.0 }, kwh); assert.ok(fb && fb.miles > 60 && fb.miles < 100);   // no odometer: straight-line fallback
  near(fb.whMi, 20 / 100 * 75 * 1000 / fb.miles, 1e-9); assert.equal(tripObserved(base, { lat: 1, lon: 1 }, kwh), null); assert.equal(tripObserved(null, { battery_level: 5, odometer: 5000 }, kwh), null);
  const cs = [T(60), T(140), T(220), T(280)], S2 = { ...S }, L1 = { miles: 300, soc: 80 }, plan = pickStops(L1, cs, S2), ids = plan.stops.map(c => c.id), a0 = plan.stops.map(c => c.arrive);
  const args = { kwh: 75, floor: 20, ceiling: 80, buffer: 2, destFloor: 20, miles: 300 };
  // same Wh/mi as planned: nothing moves (remaining stops only)
  const same = JSON.parse(JSON.stringify(plan)); adaptStops(same, { whMi: 300, pos: 0, soc: 80 }, args); same.stops.forEach((c, i) => near(c.arrive, a0[i], 1e-6)); assert.equal(same.adapt.bad, null);
  // observed 10% higher than planned (330): arrive drops, stops unchanged, still feasible
  const hi = JSON.parse(JSON.stringify(plan)); adaptStops(hi, { whMi: 330, pos: 0, soc: 80 }, args); assert.deepEqual(hi.stops.map(c => c.id), ids); hi.stops.forEach((c, i) => assert.ok(c.arrive < a0[i] + (i ? 5 : 0) + 1e-6)); assert.ok(hi.stops[0].arrive < a0[0]);
  // observed far higher: stop becomes infeasible -> bad = {n, arrive}
  const bad = JSON.parse(JSON.stringify(plan)); adaptStops(bad, { whMi: 450, pos: 0, soc: 80 }, args); assert.ok(bad.adapt.bad && bad.adapt.bad.n >= 1 && bad.adapt.bad.arrive < 20, JSON.stringify(bad.adapt)); assert.deepEqual(bad.stops.map(c => c.id), ids);
  // mid-trip: stop 1 already behind -> untouched; remaining recomputed from current position/SoC
  const mid = JSON.parse(JSON.stringify(plan)), s0 = JSON.stringify(mid.stops[0]); const pos = mid.stops[0].mile + 10; adaptStops(mid, { whMi: 330, pos, soc: 45 }, args);
  assert.equal(JSON.stringify(mid.stops[0]), s0); near(mid.stops[1].arrive, 45 - (mid.stops[1].mile - pos) * 330 / 75000 * 100, 1e-6); }
console.log('ADAPT OK');

// ---- PACE: speed factor on OSRM durations + observed pace from mocked /car snapshots (charging interval excluded) ----
{ assert.equal(SPEED_FACTOR, 1.12); assert.equal(PLAN_DEFAULTS.speed, 1.12);
  const t0 = 1e12, M = 60000, sn = (min, odo, charging = false) => ({ ts: t0 + min * M, odo, charging });
  // 0-30 min: 30 mi (60 mph) | 30-50: charging at 1030 | 50-60 parked > 5 min, no movement | 60-90: 36 mi (72 mph)
  const snaps = [sn(0, 1000), sn(30, 1030), sn(50, 1030, true), sn(60, 1030), sn(90, 1066)];
  const o = observedPace(snaps); near(o.miles, 66, 1e-9); near(o.hours, 1, 1e-9); near(o.mph, 66, 1e-9); assert.ok(o.ready);   // charging + stop intervals excluded: 66 mi / 60 min
  assert.ok(observedPace(snaps.slice(0, 2)).ready);                                                                              // 30 mi / 30 min
  assert.ok(!observedPace([sn(0, 1000), sn(10, 1010)]).ready); assert.ok(!observedPace([sn(0, 1000), sn(30, 1014)]).ready);       // < 20 min or < 15 mi
  assert.equal(observedPace([sn(0, 1000)]).mph, null);
  near(paceFactor(66, 60), 1.1, 1e-9); assert.equal(paceFactor(200, 60), 1.4); assert.equal(paceFactor(10, 60), 0.8);
  // ETAs: default factor shortens OSRM time; observed factor re-times only the remaining stops (from nowMs), tiers use arriveAt
  const mk = () => ({ stops: [{ mile: 30, minutes: 10 }, { mile: 70, minutes: 10 }] }), D = 3600 * 1.5 * 1000; // 100 mi, 5400 s
  const a = mk(), endA = scheduleStops(a, 100, 5400, t0, 1.12); near(a.stops[0].arriveAt - t0, 5400e3 * 0.3 / 1.12, 1); near(endA - t0, 5400e3 / 1.12 + 20 * M, 1); near(a.driveSecs, 5400 / 1.12, 1e-6);
  const b = mk(), endB = scheduleStops(b, 100, 5400, t0, 1.12, { pos: 40, nowMs: t0 + 50 * M, speed: 1.3 });
  assert.equal(+b.stops[0].arriveAt, +a.stops[0].arriveAt);                                                  // passed stop keeps its time
  near(b.stops[1].arriveAt - (t0 + 50 * M), 5400e3 * 0.3 / 1.3, 1); assert.notEqual(+b.stops[1].arriveAt, +a.stops[1].arriveAt);   // remaining stop re-timed
  near(endB - (t0 + 50 * M), 5400e3 * 0.6 / 1.3 + 10 * M, 1); near(b.driveSecs, 5400 * 0.4 / 1.12 + 5400 * 0.6 / 1.3, 1e-6);
  assert.ok(endB < endA + 50 * M);
  // default call (factor 1, no pace) is unchanged
  const c = mk(); near(scheduleStops(c, 100, 5400, t0) - t0, 5400e3 + 20 * M, 1); }
console.log('PACE OK');
// ---- OPT: Fastest / Balanced / Cheapest optimizer ----
{
  const mkC = (id, mile, off, price, kw) => ({ id, name: id, mile, off, kw, price, nacs: true, trusted: true, ports: 4, s: { ev_network: 'N' + id } });
  const prof = { miles: 200, soc: 80 }, S2 = { whPerMi: 300, kwh: 75, floor: 20, ceiling: 80, destFloor: 20, minKw: 100 };
  const X = { miles: 200, secs: 3 * 3600, departMs: Date.UTC(2026, 0, 6, 15), speed: 1, whPerMi: 300, priceOf: c => c.price == null ? null : { price_kwh: c.price }, pendingOf: () => false, typicalOf: () => null };
  const cs = [mkC('road', 120, 0, 0.63, 250), mkC('cheap', 120, 2, 0.39, 100)];
  const run = (chargers, tv, o = {}) => optimizePlans(prof, chargers, { ...S2, timeValue: tv, ...o }, X);
  const ids = ev => ev.plan.stops.map(s => s.id).join(',');
  let r = run(cs, 5);
  assert.equal(ids(r.cheapest), 'cheap'); assert.equal(ids(r.fastest), 'road');
  assert.equal(ids(r.balanced), 'cheap', 'Balanced at $5/h takes the cheap off-route site');
  r = run(cs, 60); assert.equal(ids(r.balanced), 'road', 'Balanced at $60/h takes the on-route site');
  assert.ok(r.cheapest.tripCost < r.fastest.tripCost && r.cheapest.tripMin > r.fastest.tripMin, JSON.stringify([r.cheapest.tripCost, r.fastest.tripCost, r.cheapest.tripMin, r.fastest.tripMin]));
  assert.ok(r.cheapest.detourMi === 4 && r.fastest.detourMi === 0);
  // unpriced stop -> typical for the network else national 0.48, flagged estimated
  const X2 = { ...X, priceOf: () => null }, un = optimizePlans(prof, [mkC('u', 120, 0, null, 150)], { ...S2 }, X2).balanced;
  assert.ok(un.est && Math.abs(un.tripCost - un.kwh * 0.48) < 1e-6, un.tripCost); const ty = optimizePlans(prof, [mkC('u', 120, 0, null, 150)], { ...S2 }, { ...X2, typicalOf: () => 0.30 }).balanced; assert.ok(Math.abs(ty.tripCost - ty.kwh * 0.30) < 1e-6);
  // trade-off line
  assert.equal(tradeoffText('balanced', { fastest: { cost: 20, min: 100 }, balanced: { cost: 18, min: 110 }, cheapest: { cost: 7, min: 119 } }), 'Cheapest saves $11 and adds 9 min');
  assert.equal(tradeoffText('cheapest', { fastest: { cost: 18, min: 100 }, balanced: { cost: 7, min: 110 }, cheapest: { cost: 7, min: 109 } }), 'Fastest saves 9 min and costs $11 more');
  assert.equal(tradeoffText('fastest', { fastest: { cost: 5, min: 100 }, cheapest: { cost: 5, min: 100 } }), 'Cheapest picks the same plan');
  // caps + feasibility + trust + detour/kW filters on a long, busy corridor
  const many = []; for (let m = 40; m < 1000; m += 25) { many.push(mkC('a' + m, m, (m / 25) % 3, 0.35 + (m % 7) / 20, 150 + (m % 4) * 50)); many.push({ ...mkC('u' + m, m + 3, 0, 0.1, 350), trusted: false }); many.push(mkC('far' + m, m + 5, 4, 0.1, 350), mkC('slow' + m, m + 6, 0, 0.1, 50)); }
  const big = optimizePlans({ miles: 700, soc: 90 }, many, { ...S2, timeValue: 15 }, { ...X, miles: 700, secs: 11 * 3600 }); let worst = 0;
  ['fastest', 'balanced', 'cheapest'].forEach(m => { const e = big[m]; assert.ok(e.plan.feasible && e.plan.stops.length <= BEAM.depth, m + ' stops ' + e.plan.stops.length); worst = Math.max(worst, e.plan.stops.length);
    e.plan.stops.forEach(c => { assert.ok(c.trusted === true && !c.id.startsWith('u') && !c.id.startsWith('far') && !c.id.startsWith('slow'), c.id); assert.ok(c.off <= 3 && c.kw >= 100); assert.ok(c.arrive >= 20 - 1e-6, 'floor ' + c.arrive); assert.ok(c.chargeTo <= 80 + 1e-6, 'ceiling'); }); });
  assert.ok(big.stats.maxCands <= BEAM.k && big.stats.runs <= 1 + BEAM.depth * 3 * BEAM.width * BEAM.k, JSON.stringify(big.stats));
  assert.ok(big.cheapest.tripCost <= big.fastest.tripCost + 1e-9 && big.fastest.tripMin <= big.cheapest.tripMin + 1e-9, 'modes ordered');
  const huge = optimizePlans({ miles: 1000, soc: 90 }, many, { ...S2, timeValue: 15 }, { ...X, miles: 1000, secs: 15 * 3600 }); assert.ok(huge.stats.plans === 1 && huge.fastest === huge.cheapest && huge.fastest.plan.stops.length > BEAM.depth, 'long trips keep the greedy plan');
  { const e = optimizePlans({ miles: 60, soc: 90 }, cs, { ...S2, timeValue: 15 }, { ...X, miles: 60, secs: 3600 }); ['fastest', 'balanced', 'cheapest'].forEach(m => assert.equal(e[m].plan.stops.length, 0, m + ' adds no needless stop')); }
  // infeasible corridor stays infeasible (no plan invented)
  assert.ok(!run([mkC('x', 190, 0, 0.4, 150)], 15).balanced.plan.feasible);
  assert.equal(MODE_TV.fastest, 60); assert.equal(MODE_TV.cheapest, 3); assert.equal(TIME_VALUE, 15);
  console.log(`OPT: stops ${worst} max, runs ${big.stats.runs}, pool ${big.stats.plans}, cands/slot ${big.stats.maxCands}`); console.log('OPT OK');
}

{ // RETARGET: pure replacement choice for a stop that fails at the observed Wh/mi
  const T = (id, mile, trusted = true) => ({ id, name: id, mile, off: 0, kw: 150, nacs: true, trusted });
  const st = (id, mile, extra = {}) => ({ id, mile, off: 0, arrive: 30, chargeTo: 80, ...extra });
  const S = { kwh: 75, floor: 20, ceiling: 80, destFloor: 10, miles: 300 }, a = { whMi: 378, pos: 10, soc: 50 }; // 378 Wh/mi = 0.504 %/mi
  // car at mile 10 with 50%: reach floor after 59 mi. bad stop at mile 90; next stop at 130.
  const mk = bk => [st('bad', 90, { backup: bk }), st('nx', 130)];
  const cs = [T('bk', 55), T('a', 30), T('b', 50), T('far', 80), T('un', 20, false), T('bad', 90), T('nx', 130)];
  assert.equal(retargetPick(mk({ id: 'bk' }), 1, a, cs, S), 'bk');                         // backup reachable -> backup
  assert.equal(retargetPick(mk({ id: 'far' }), 1, a, cs, S), 'a');                          // backup beyond reach -> nearest reachable verified ahead (unverified 'un' skipped)
  assert.equal(retargetPick(mk(null), 1, a, cs.filter(c => c.id !== 'a'), S), 'b');         // no backup: nearest of what is left
  assert.equal(retargetPick(mk(null), 1, a, [T('far', 80), T('un', 20, false)], S), null);  // nothing reachable -> null
  assert.equal(retargetPick(mk(null), 1, { ...a, soc: 22 }, cs, S), null);                 // already near the floor: nothing within reach
  console.log('RETARGET OK');
}

{ // COLLAPSE: reached rows fold to one line unless expanded / next / destination
  const {collapsedRow, namedStop, tmLine} = (await import('node:module')).createRequire(import.meta.url)('./app.js');
  assert.equal(collapsedRow(true, false, false, false), true);
  assert.equal(collapsedRow(true, true, false, false), false);   // user expanded it
  assert.equal(collapsedRow(true, false, true, false), false);   // first not-done stays full
  assert.equal(collapsedRow(true, false, false, true), false);   // destination never collapses
  assert.equal(collapsedRow(false, false, false, false), false); // not done
  console.log('COLLAPSE OK');
  assert.equal(namedStop(2, 'EVgo Walmart'), 'Stop 2 · EVgo Walmart');
  assert.equal(namedStop(3, ''), 'Stop 3');
  const d = {stops: [{name: 'a'}, {name: 'Walmart - Main St', network: 'EVgo', status: 'replan_needed'}], destination: {name: 'Home'}, current_index: 1};
  const t = tmLine(d); assert.match(t, /^Check: Stop 2 · .*Walmart.* not reachable — replan$/, t);
  assert.match(tmLine({...d, current_index: 2, destination: {name: 'Home', status: 'replan_needed'}}), /^Check: Destination · Home not reachable/);
  console.log('NAMEDCHECK OK');
}
