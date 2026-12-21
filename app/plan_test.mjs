// Pure charging-plan math checks. node app/plan_test.mjs  (prints PLAN OK)
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
const { socAfter, planCharging, costForStop, rateNow, priceKey, scheduleStops, dayMatch, parkCost } = createRequire(import.meta.url)('./app.js');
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
