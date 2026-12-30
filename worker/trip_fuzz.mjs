// node worker/trip_fuzz.mjs [N=1000] [seed=1]  — random telemetry sequences through trip.js (no network, fake KV). Prints TRIP FUZZ OK.
import assert from 'node:assert/strict';
import {newTrip, tripTick, parseCar, pushText, step, dueSend, applyPush} from './src/trip.js';
const N = +process.argv[2] || 1000; let seed = +process.argv[3] || 1;
const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32, pick = a => a[Math.floor(rnd() * a.length)], ri = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const CS = ['Charging', 'Complete', 'Disconnected', 'Stopped', 'NoPower', null], SHIFT = ['P', 'D', 'R', 'N', null], NUM = lo => hi => rnd() < .12 ? null : ri(lo, hi);
const stats = {runs: 0, polls: 0, sends: 0, replan: 0, done: 0, maxPuts: 0, sendFail: 0, exc: 0};
for (let run = 0; run < N; run++) {
  const n = ri(0, 4), stops = Array.from({length: n}, (_, i) => ({name: 'S' + i, address: i + ' Rd', lat: 30 + i * .5, lon: -85, id: 's' + i, key: '0:s' + i, est_kwh: pick([0, 20, 40, 120, null]), arrive: 20, charge_to: 80}));
  const dest = {name: 'D', address: '9 Dest St', lat: 30 + n * .5 + .5, lon: -85, est_kwh: pick([10, 40, 150])};
  const T = newTrip({stops, destination: dest, auto_send: rnd() < .9, usable_kwh: 75, floor: 20, dest_floor: 10, lead_min: 15}, 0).trip;
  const kv = new Map([['trip', JSON.stringify(T)]]); let puts = 0, now = 1.8e12 - (1.8e12 % 120000), lastSoc = null, sawCharging = false, sendFailRate = rnd() < .3 ? .5 : 0;
  const env = {TOKENS: {get: async k => kv.get(k) ?? null, put: async (k, v) => { puts++; kv.set(k, v); }}};
  const sentIdx = new Map(), tries = new Map(); let obs = null, lastSeenSt = null;
  const deps = {readCar: async () => obs, wake: async () => {},
    send: async text => {
      const i = JSON.parse(kv.get('trip')).current_index; // pushes are checked on the post-tick state below
      tries.set(i, (tries.get(i) || 0) + 1); assert.ok(tries.get(i) <= 3, `run ${run}: >3 push attempts`);
      const ok = rnd() >= sendFailRate; if (ok) { assert.ok(!sentIdx.has(i), `run ${run}: stop ${i} pushed twice`); sentIdx.set(i, 1); stats.sends++; } else stats.sendFail++;
      return ok;
    }};
  const polls = ri(20, 90); let ps = 0;
  for (let k = 0; k < polls; k++) {
    now += 60000 * ri(1, 3);
    const t = JSON.parse(kv.get('trip')); if (!t.active) break;
    const tg = t.current_index < t.stops.length ? t.stops[t.current_index] : t.destination, where = rnd();
    let lat, lon; if (where < .35) { lat = tg.lat + (rnd() - .5) * .0008; lon = tg.lon + (rnd() - .5) * .0008; } else if (where < .5) { const s = pick([...t.stops, t.destination]); lat = s.lat + (rnd() - .5) * .002; lon = s.lon; } else if (where < .6) { lat = null; lon = null; } else { lat = 29 + rnd() * 4; lon = -86 + rnd() * 2; }
    const cs = pick(CS); if (cs === 'Charging') sawCharging = true;
    const soc = NUM(0)(100), spd = rnd() < .5 ? 0 : ri(1, 80);
    obs = rnd() < .08 ? {status: 408, body: null} : rnd() < .03 ? {status: pick([500, 401, 429]), body: {}} : {status: 200, body: {response: {charge_state: {charging_state: cs, battery_level: soc, charge_limit_soc: NUM(50)(100), charge_port_door_open: pick([true, false, null, undefined]), fast_charger_present: pick([true, false, undefined])},
      drive_state: {shift_state: pick(SHIFT), speed: rnd() < .1 ? null : spd, latitude: lat, longitude: lon}, location_data: {}}}};
    if (soc != null) lastSoc = soc;
    const before = JSON.parse(kv.get('trip')), p0 = puts;
    let r; try { r = await tripTick(env, deps, now); } catch (e) { stats.exc++; throw new Error(`run ${run} poll ${k}: exception ${e.stack}`); }
    stats.polls++; const dp = puts - p0; stats.maxPuts = Math.max(stats.maxPuts, dp); assert.ok(dp <= 2, `run ${run}: ${dp} KV writes in one poll`);
    const a = JSON.parse(kv.get('trip'));
    [...a.stops, a.destination].forEach((x, i) => { const b = i < a.stops.length ? before.stops[i] : before.destination; if (!x.sent_at || b.sent_at) return; // newly pushed this tick
      assert.notEqual(b.status, 'replan_needed', `run ${run}: pushed #${i} while replan_needed`);
      assert.ok(a.stops.slice(0, i).every(s => s.status === 'done'), `run ${run}: pushed #${i} before earlier stops done`);
      const floor = i >= a.stops.length ? a.dest_floor : a.floor, viaDone = a.log.some(l => l.ts === x.sent_at && l.e.includes('(charge done)'));
      if (viaDone && before.current_index < i && a.car && a.car.soc != null && x.est_kwh != null) assert.ok(a.car.soc - x.est_kwh / a.usable_kwh * 100 >= floor - 1e-9, `run ${run}: pushed an unreachable leg #${i}`); });
    a.stops.forEach((s, i) => { const b = before.stops[i];
      if (s.status === 'done' && b.status !== 'done') { stats.done++;
        assert.ok(s.seen_charging || cs === 'Complete', `run ${run}: stop ${i} done without Charging seen (cs=${cs})`);
        if (cs === 'NoPower') assert.ok(sawCharging && s.seen_charging, `run ${run}: done on NoPower before Charging seen`);
        assert.equal(before.current_index, i, `run ${run}: non-current stop marked done`); }
      if (b.status === 'done') assert.equal(s.status, 'done', `run ${run}: done stop regressed`);
      if (s.status === 'replan_needed') { stats.replan++; assert.ok(!s.push_due, `run ${run}: replan_needed stop has a push due`) /* a stop already sent may later be flagged by reroute() (observed drain) */; }
      if (b.sent_at) assert.equal(s.sent_at, b.sent_at, `run ${run}: sent_at changed`); });
    assert.ok(a.current_index >= before.current_index && a.current_index <= a.stops.length, `run ${run}: index out of range`);
    a.stops.forEach((s, i) => { if (i > a.current_index) assert.ok(['pending'].includes(s.status), `run ${run}: future stop ${i} is ${s.status}`); });
    if (a.destination.sent_at) assert.ok(a.stops.every(s => s.status === 'done'), `run ${run}: destination sent before last stop`);
  }
  stats.runs++;
}
// stateless pure-step crash check with garbage cars
for (let i = 0; i < 2000; i++) { const T = newTrip({stops: [{lat: 30, lon: -85, est_kwh: 20}], destination: {lat: 31, lon: -85}}, 0).trip;
  const car = rnd() < .1 ? null : parseCar({charge_state: {charging_state: pick(CS), battery_level: NUM(0)(100)}, drive_state: {speed: pick([null, 0, 50]), latitude: pick([null, 30, 31]), longitude: -85}});
  step(T, car, i * 60000); const d = dueSend(T); if (d) applyPush(T, rnd() < .5, i * 60000); }
console.log(JSON.stringify(stats)); console.log('TRIP FUZZ OK');
