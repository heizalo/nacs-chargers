// Pure charging-plan math checks. node app/plan_test.mjs  (prints PLAN OK)
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
const { socAfter, planCharging } = createRequire(import.meta.url)('./app.js');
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
