// A2 anomaly: allowUnverified with ALL chargers untrusted, 667 mi, soc 90 -> arrive/leave continuity?
import { createRequire } from 'module'; const require = createRequire(import.meta.url);
const app = require(process.env.APP || '/Users/sol/.hermes/cache/scratch/qa_app_snapshot/app.js');
const C = (id, mile, o = {}) => ({ id, name: 'S' + id, mile, off: 0, kw: 150, nacs: true, trusted: false, ports: null, price: 0.45, ...o });
const list = Array.from({ length: 8 }, (_, i) => C(i + 1, 40 + i * 80));
const base = { whPerMi: 280, kwh: 75, floor: 20, destFloor: 20, ceiling: 80, maxDetour: 3, minStalls: 1, minKw: 100, buffer: 2, priority: 'stops', depart: {}, exclude: [] };
for (const unv of [false, true]) {
  const p = app.pickStops({ miles: 667, soc: 90 }, list, { ...base, allowUnverified: unv });
  console.log('allowUnverified', unv, 'feasible', p.feasible, 'gapUnv', p.gapUnv, 'gapFrom', p.gapFrom);
  let prev = null; for (const s of p.stops) { const exp = prev ? prev.chargeTo - (s.mile - prev.mile) * 280 / 75000 * 100 : 90 - s.mile * 280 / 75000 * 100; console.log(`  mile ${s.mile} arrive ${s.arrive.toFixed(1)} (expected ${exp.toFixed(1)}) chargeTo ${s.chargeTo.toFixed(1)} min ${s.minutes?.toFixed?.(1)} kwh ${s.kwhAdded?.toFixed?.(1)} unv ${s.unverified}`); prev = s; }
}
