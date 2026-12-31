import assert from 'node:assert/strict';
import {shouldPoll, nextPollTs, modeFor, stepSession, idleClose, segment, addSegment, median, toSample, logTick} from './src/sessions.js';
const M = 60000, T = 1e12;
// schedule
assert.equal(nextPollTs('charging', T), T + 30 * M); assert.equal(nextPollTs('awake', T), T + 30 * M); assert.equal(nextPollTs('asleep', T), T + 120 * M);
assert.ok(shouldPoll(null, T)); assert.ok(!shouldPoll({next_poll_ts: T + 20 * M}, T)); assert.ok(shouldPoll({next_poll_ts: T + 30000}, T));
assert.equal(modeFor({stale: true, charging_state: 'Charging'}), 'asleep'); assert.equal(modeFor({charging_state: 'Charging'}), 'charging'); assert.equal(modeFor({charging_state: 'Disconnected'}), 'awake');
// sample whitelist + rounding
const smp = toSample({ts: T, lat: 28.123456, lon: -81.98765, vin: 'SECRET', battery_level: 50});
assert.equal(smp.lat, 28.1235); assert.ok(!('vin' in smp));
// sessions
const S = (i, cs, soc, kw, kwh) => ({ts: T + i * 10 * M, charging_state: cs, battery_level: soc, charger_power: kw, charge_energy_added: kwh, lat: 1, lon: 2});
let r = stepSession(null, S(0, 'Disconnected', 40)); assert.equal(r.open, null); assert.equal(r.closed, null);
r = stepSession(null, S(1, 'Charging', 40, 100, 1)); assert.equal(r.open.start_soc, 40);
r = stepSession(r.open, S(2, 'Charging', 50, 150, 12)); assert.equal(r.open.max_kw, 150); assert.equal(r.open.samples.length, 2);
const idle = idleClose(r.open, T + 2 * 10 * M + 41 * M); assert.equal(idle.minutes, 10); assert.equal(idleClose(r.open, T + 2 * 10 * M + 39 * M), null);
const cl = stepSession(r.open, S(3, 'Complete', 55, 0)).closed; assert.equal(cl.kwh_added, 12); assert.equal(cl.end_soc, 50); assert.equal(cl.minutes, 10);
// consumption
const a = {ts: 1, soc: 80, odo: 1000, charging: false};
assert.equal(Math.round(segment(a, {battery_level: 77, odometer: 1010, charging_state: 'Asleep'})), 225); // 3% *75kWh /10mi
assert.equal(segment(a, {battery_level: 79, odometer: 1001}), null);   // < 2 mi
assert.equal(segment(a, {battery_level: 85, odometer: 1010}), null);   // soc rose
assert.equal(segment({...a, charging: true}, {battery_level: 70, odometer: 1010}), null);
assert.equal(segment(a, {battery_level: 70, odometer: 1010, charging_state: 'Charging'}), null);
assert.equal(median([3, 1, 2]), 2); assert.equal(median([1, 2, 3, 4]), 2.5);
let c = null; for (let i = 0; i < 120; i++) c = addSegment(c, 200 + i); assert.equal(c.n, 100); assert.equal(c.segs[0], 220);
// orchestrator with fake KV: asleep -> no sample, mode asleep, then fresh data -> sample + session; wake never exists in this path
const kv = new Map(), env = {TOKENS: {get: async k => kv.get(k) ?? null, put: async (k, v) => void kv.set(k, v),
  list: async ({prefix}) => ({keys: [...kv.keys()].filter(k => k.startsWith(prefix)).map(name => ({name})), list_complete: true})}};
let calls = 0;
r = await logTick(env, async () => (calls++, {stale: true, state: 'asleep', ts: T}), T);
assert.equal(JSON.parse(kv.get('log:state')).mode, 'asleep'); assert.equal(JSON.parse(kv.get('log:state')).next_poll_ts, T + 120 * M);
r = await logTick(env, async () => (calls++, {}), T + 10 * M); assert.equal(r.polled, false); assert.equal(calls, 1); // not due
r = await logTick(env, async () => (calls++, {state: 'online', ts: T + 121 * M, charging_state: 'Charging', battery_level: 40, charger_power: 11, odometer: 5}), T + 121 * M);
assert.equal(JSON.parse(kv.get('log:state')).mode, 'charging'); assert.ok(kv.has('log:sample:' + (T + 121 * M))); assert.ok(kv.has('log:session:' + (T + 121 * M)));
r = await logTick(env, async () => { throw new Error('boom'); }, T + 151 * M); assert.equal(r.error, true); assert.equal(JSON.parse(kv.get('log:last_error')).msg, 'boom');
// KV write diet: counting fake KV. Unchanged-state ticks -> 0 puts; each put is counted.
let puts = 0; const kv2 = new Map(), env3 = {TOKENS: {get: async k => kv2.get(k) ?? null, put: async (k, v) => (puts++, void kv2.set(k, v)), list: async () => ({keys: [], list_complete: true})}};
const asleep = async () => ({stale: true, state: 'asleep', ts: T});
await logTick(env3, asleep, T); assert.equal(puts, 1);                       // first tick: log:state
puts = 0; for (const m of [10, 20, 30, 40]) await logTick(env3, asleep, T + m * M); assert.equal(puts, 0); // not due, unchanged: 0 puts
puts = 0; await logTick(env3, async () => ({stale: true, state: 'asleep', ts: T}), T + 120 * M); assert.equal(puts, 1); // due: next_poll_ts changed -> 1 put
puts = 0; await logTick(env3, async () => ({upstream_status: 500, state: 'x'}), T + 240 * M); await logTick(env3, async () => ({upstream_status: 500, state: 'x'}), T + 270 * M);
assert.equal(puts, 3); // last_error once (same msg not rewritten) + log:state per poll
// identical consecutive sample (parked, same SoC/odo/pos) -> no new log:sample put, log:state still moves
const kv4 = new Map(), env4 = {TOKENS: {get: async k => kv4.get(k) ?? null, put: async (k, v) => void kv4.set(k, v), list: async () => ({keys: [], list_complete: true})}};
const park = ts => async () => ({state: 'online', ts, charging_state: 'Disconnected', battery_level: 50, odometer: 9, lat: 34, lon: -84});
await logTick(env4, park(T + 1), T + 1); await logTick(env4, park(T + 31 * M), T + 31 * M);
assert.equal([...kv4.keys()].filter(k => k.startsWith('log:sample:')).length, 1);
console.log('sessions_test OK');
