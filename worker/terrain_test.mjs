import assert from 'node:assert/strict';
import {headComponent, bearing, miles, factor, MODEL, chunk, parsePoints, elevations, terrain} from './src/terrain.js';
const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) < e, `${a} !~ ${b}`);
// head-wind math: wind FROM the direction of travel = full head; from behind = full tail; crosswind = 0
near(headComponent(90, 90, 20), 20); near(headComponent(90, 270, 20), -20); near(headComponent(90, 0, 20), 0, 1e-9); near(headComponent(0, 45, 10), 7.0710678, 1e-5);
near(bearing([0, 0], [0, 1]), 90, 1e-6); near(bearing([0, 0], [1, 0]), 0, 1e-6); near(miles([0, 0], [0, 1]), 69.09, 0.05);
// factor model
near(factor({}), 1);
near(factor({temp_f: 40}), 1.05); near(factor({temp_f: 95}), 1.015); near(factor({temp_f: 70}), 1);
near(factor({wind_head_mph: 10}), 1.06); near(factor({wind_head_mph: -10}), 0.97);
near(factor({precip_mm: 1}), 1.05); near(factor({precip_mm: 0.1}), 1);
near(factor({climb_ft: 1000, dist_mi: 100}), 1.035); near(factor({climb_ft: 1000, dist_mi: 50}), 1.07);
near(factor({descent_ft: 1000, dist_mi: 100}), 0.979);
near(factor({climb_ft: 5000, dist_mi: 5, temp_f: 20, wind_head_mph: 30, precip_mm: 3}), MODEL.MAX);           // clamp high
near(factor({descent_ft: 9000, dist_mi: 10, wind_head_mph: -40}), MODEL.MIN);                                   // clamp low
// batching + parsing
assert.deepEqual(chunk([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]); assert.equal(chunk([], 100).length, 0);
assert.equal(parsePoints('1,2'), null); assert.equal(parsePoints('1,2|x,3'), null); assert.equal(parsePoints('95,2|1,2'), null);
assert.equal(parsePoints(Array(61).fill('1,2').join('|')), null); assert.equal(parsePoints(Array(60).fill('1,2').join('|')).length, 60);
// elevation: 250 distinct points -> 3 calls (100/100/50) ; cache hit -> 0 calls
const kv = new Map(), env = {TOKENS: {get: async k => kv.get(k) ?? null, put: async (k, v) => void kv.set(k, v)}};
let calls = [];
const fe = async u => { calls.push(u); const n = new URL(u).searchParams.get('latitude').split(',').length; return {ok: true, json: async () => ({elevation: Array(n).fill(100)})}; };
const many = Array.from({length: 250}, (_, i) => [10 + i * 0.001, 20]);
let r = await elevations({}, many, fe); assert.equal(calls.length, 3); assert.equal(r.ft.length, 250); near(r.ft[0], 328.084, 1e-3);
calls = []; await elevations(env, many.slice(0, 10), fe); assert.equal(calls.length, 1); calls = [];
r = await elevations(env, many.slice(0, 10), fe); assert.equal(calls.length, 0); assert.equal(r.ok, true); assert.ok([...kv.keys()].every(k => k.startsWith('terrain:')));
// end to end with mocked Open-Meteo: eastbound, 20 mph wind from the east (headwind), 40F, rain, climbing
const NOW = 1.8e12, dep = Math.floor(NOW / 1000), ts = Array.from({length: 72}, (_, i) => dep - (dep % 3600) + i * 3600);
let wxCalls = 0;
const fm = async u => {
  if (u.includes('/elevation')) { const lat = new URL(u).searchParams.get('latitude').split(',').map(Number); return {ok: true, json: async () => ({elevation: lat.map((_, i) => i * 100)})}; }
  wxCalls++; const n = new URL(u).searchParams.get('latitude').split(',').length;
  const one = {hourly: {time: ts, temperature_2m: ts.map(() => 40), wind_speed_10m: ts.map(() => 20), wind_direction_10m: ts.map(() => 90), precipitation: ts.map(() => 1)}};
  return {ok: true, json: async () => n > 1 ? Array(n).fill(one) : one};
};
const pts = '35,-82.5|35,-82|35,-81.5|35,-81'; const env2 = {TOKENS: {get: async () => null, put: async () => {}}};
const out = await terrain(env2, {points: pts, depart_ts: String(dep)}, fm, NOW);
assert.equal(out.status, 200); assert.equal(out.body.hops.length, 3); assert.equal(wxCalls, 1);
for (const h of out.body.hops) { assert.equal(h.precip, true); assert.equal(h.temp_f, 40); near(h.wind_head_mph, 20, 0.2); assert.ok(h.climb_ft > 300 && h.descent_ft === 0); assert.ok(h.factor > 1.2); }
assert.ok(out.body.total_factor > 1.2 && out.body.total_factor <= MODEL.MAX); assert.equal(out.body.sources.weather, 'open-meteo');
// weather down -> still ok, elevation-only factor, no crash
const out2 = await terrain(env2, {points: pts}, async u => u.includes('/elevation') ? fm(u) : {ok: false, status: 500, json: async () => ({})}, NOW);
assert.equal(out2.status, 200); assert.equal(out2.body.sources.weather, 'unavailable'); assert.equal(out2.body.hops[0].temp_f, null);
assert.equal((await terrain(env2, {points: '1,2'}, fm)).status, 400);
// KV write diet: shard written only when it gained points; weather cell once
let puts = 0; const kv3 = new Map(), env4 = {TOKENS: {get: async k => kv3.get(k) ?? null, put: async (k, v) => (puts++, void kv3.set(k, v))}};
const ptsA = [[10.001, 20.001], [10.002, 20.001]];
await elevations(env4, ptsA, fe); assert.equal(puts, 1);
puts = 0; await elevations(env4, ptsA, fe); assert.equal(puts, 0);                              // all cached: 0 puts
puts = 0; await elevations(env4, [...ptsA, [10.003, 20.001], [50.001, 60.001]], fe); assert.equal(puts, 2); // new point in shard A + new shard B
puts = 0; await elevations(env4, [[50.001, 60.001], [10.003, 20.001]], fe); assert.equal(puts, 0);
puts = 0; await terrain(env4, {points: pts, depart_ts: String(dep)}, fm, NOW); const w1 = puts; assert.ok(w1 > 0);
puts = 0; await terrain(env4, {points: pts, depart_ts: String(dep)}, fm, NOW); assert.equal(puts, 0);   // weather + elevation cached: 0 puts
console.log('terrain_test OK');
