// Round-2 (1b): follow-up pickStops probes. node p1b_pickstops.mjs
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { pickStops } = require(process.env.APP || '/Users/sol/.hermes/cache/scratch/qa_app_snapshot/app.js');
const C = (id, mile, o = {}) => ({ id, name: 'S' + id, mile, off: 0, kw: 150, nacs: true, trusted: true, ports: 4, price: 0.4, ...o });
const fmt = r => `feas=${r.feasible} stops=[${r.stops.map(s => `${s.id}@${s.mile} off${s.off} arr ${s.arrive.toFixed(1)}→${s.chargeTo.toFixed(1)} ${s.minutes.toFixed(0)}m sc${s.score}`).join(', ')}] arrive=${r.arriveSoc == null ? null : r.arriveSoc.toFixed(1)} gapFrom=${r.gapFrom} gapUnv=${r.gapUnv}`;
const T = (n, leg, chs, set) => console.log(n + ': ' + fmt(pickStops(leg, chs, set)));
T('A start soc 15 (<floor 20), charger @5mi', { miles: 200, soc: 15 }, [C(1, 5), C(2, 100)]);
T('A2 start soc 19, charger @1mi', { miles: 200, soc: 19 }, [C(1, 1), C(2, 100)]);
T('A3 start soc 8 charger @3 + floor 5', { miles: 200, soc: 8 }, [C(1, 3), C(2, 100)], { floor: 5 });
T('B same mile, same everything (tie on identical score)', { miles: 300, soc: 90 }, [C(1, 150), C(2, 150)]);
T('B2 tie reversed order input', { miles: 300, soc: 90 }, [C(2, 150), C(1, 150)]);
T('C large detour 10mi arrival below floor', { miles: 300, soc: 90 }, [C(1, 100), C(2, 200, { off: 10 })], { maxDetour: 50, buffer: 2 });
T('C2 same, buffer 0', { miles: 300, soc: 90 }, [C(1, 100), C(2, 200, { off: 3 })], { buffer: 0 });
const set = (priority) => ({ priority });
for (const p of ['stops', 'cheap', 'detour']) T('D priority ' + p, { miles: 400, soc: 90 }, [C(1, 100, { off: 0, price: 0.9 }), C(2, 110, { off: 2.8, price: 0.2 }), C(3, 140, { off: 0.2, price: 0.6 }), C(4, 175, { off: 1.5, price: 0.3 })], set(p));
T('E station ports null all, price null all (fresh unpriced)', { miles: 300, soc: 90 }, [C(1, 100, { ports: null, price: null }), C(2, 170, { ports: null, price: null })]);
T('F ceiling 100 floor 0 buffer 0 dest 0', { miles: 280, soc: 100 }, [C(1, 130)], { floor: 0, destFloor: 0, ceiling: 100, buffer: 0 });
T('G destFloor 90 ceiling 80, 150mi, soc 100, stn@75', { miles: 150, soc: 100 }, [C(1, 75)], { destFloor: 90 });
T('H floor 50 (UI allowed up to 99) default ceiling 80, 300mi', { miles: 300, soc: 100 }, [C(1, 60), C(2, 120), C(3, 180), C(4, 240)], { floor: 50 });
T('I floor 99 ceil 100', { miles: 300, soc: 100 }, [C(1, 60), C(2, 120), C(3, 180), C(4, 240)], { floor: 99, ceiling: 100 });
for (const p of ['stops', 'cheap', 'detour']) T('J priority ' + p + ' (same mile 150: A price .9 off0 | B price .2 off2.5 | C price .5 off1.2)', { miles: 300, soc: 90 }, [C(1, 150, { price: 0.9 }), C(2, 150, { price: 0.2, off: 2.5 }), C(3, 150, { price: 0.5, off: 1.2 })], set(p));
// consistency: arrive_{k+1} vs chargeTo_k - consumption (the bug probe)
{ const r = pickStops({ miles: 620, soc: 80 }, [60, 150, 240, 330, 420, 510].map((m, i) => C(i + 1, m)), {}); const cons = m => m * 280 / 75000 * 100; console.log('K consistency (620mi):'); r.stops.forEach((s, i) => { const p = r.stops[i - 1]; console.log(`  stop${s.id} mile ${s.mile} arrive ${s.arrive.toFixed(1)} leave ${s.chargeTo.toFixed(1)} ${s.minutes.toFixed(1)}min` + (p ? ` | true arrive = ${(p.chargeTo - cons(s.mile - p.mile)).toFixed(1)}` : '')); }); }
