import assert from 'node:assert/strict';
import fs from 'node:fs';
import {newTrip, tripTick} from './src/trip.js';
// Replay of REAL recorded /car samples (2026-12-30 drive: 39->29->21 %, Charging 62 %, Disconnected 80 %) plus synthetic 1-minute ticks
// through the real tripTick (fake KV, fake Tesla: no network). Fixture copy: worker/fixtures/real_samples_2026-12-30.json.
const real = JSON.parse(fs.readFileSync(new URL('./fixtures/real_samples_2026-12-30.json', import.meta.url))).samples;
assert.equal(real.length, 5);
let ok = 0; const pass = m => { ok++; console.log('OK  ' + m); };

// flat /car sample -> Fleet vehicle_data shape (what parseCar reads). Real samples carry no door/shift: shift D only while speed > 0.
const raw = (s, o = {}) => ({status: 200, body: {response: {
  charge_state: {charging_state: s.charging_state, battery_level: s.battery_level, charge_limit_soc: s.charge_limit_soc, charge_port_door_open: o.door ?? null, fast_charger_present: s.charging_state === 'Charging'},
  drive_state: {shift_state: s.speed > 0 ? 'D' : null, speed: s.speed || null, latitude: s.lat, longitude: s.lon}, location_data: {}, vehicle_state: {odometer: s.odometer}}}});
const smp = (cs, soc, o = {}) => ({charging_state: cs, battery_level: soc, charge_limit_soc: o.limit ?? 80, speed: o.speed ?? null, lat: o.lat ?? STOP1.lat, lon: o.lon ?? STOP1.lon, odometer: 1000});

const STOP1 = {lat: real[3].lat, lon: real[3].lon};                 // where the real charge happened
const body = (o = {}) => ({stops: [
  {name: 'Real Charger 1', address: '1 Real Rd, Cumming, GA', ...STOP1, network: 'EVGO', id: 'a', key: '0:a', arrive: 21, charge_to: 80, distance_mi: 40, est_kwh: 12.7},
  {name: 'Stop Two', address: '2 Oak Ave, Spartanburg, SC', lat: 35.0, lon: -82.0, network: 'EA', id: 'b', key: '0:b', arrive: 20, charge_to: 70, distance_mi: 110, est_kwh: 33}],
  destination: {name: 'Home', address: '3 Elm St, Charlotte, NC', lat: 35.2, lon: -80.8, key: '0:dest', distance_mi: 80, est_kwh: 25}, usable_kwh: 75, floor: 15, dest_floor: 10, lead_min: 15, ...o});
// the page's current POST body shape (app.js tmBody): no `candidates`, auto_send: tmAuto() = true
const PAGE = body({auto_send: true});

const world = (b = PAGE, t0 = 1.8e12) => { // fake KV + clock; every tick re-reads KV (= Worker restart between ticks)
  const kv = new Map(), env = {puts: 0, TOKENS: {get: async k => kv.get(k) ?? null, put: async (k, v) => { env.puts++; kv.set(k, v); }}};
  let now = t0 - (t0 % 120000);
  kv.set('trip', JSON.stringify(newTrip(b, now).trip));
  const sent = [];
  const w = {env, sent, kv, get now() { return now; }, trip: () => JSON.parse(kv.get('trip')),
    // advance `min` minutes then run ONE cron fire with this reading; returns tripTick result
    async at(min, resp) { now += min * 60000; const n0 = sent.length;
      const r = await tripTick(env, {readCar: async () => resp, send: async x => { sent.push(x); return true; }, wake: async () => {}}, now); r.pushed_now = sent.length - n0; return r; },
    stop: i => w.trip().stops[i]};
  return w;
};
const REAL_TEXT = 'Stop Two, 2 Oak Ave, Spartanburg, SC';

// ===== 1. REAL samples, as recorded, at their own spacing (each rounded to an even minute) =====
{
  const w = world(PAGE, real[0].ts);
  const res = [];
  let prev = real[0].ts;
  for (const [k, s] of real.entries()) { const gap = Math.round((s.ts - prev) / 60000 / 2) * 2; prev = s.ts; res.push(await w.at(k ? gap : 0, raw(s, {door: null}))); if (process.env.DBG) console.log(k, res[k], w.trip().stops[0].status, w.trip().last_event, w.trip().stops[0].projected_arrive); }
  const t = w.trip();
  assert.deepEqual(w.sent, ['Real Charger 1, 1 Real Rd, Cumming, GA', REAL_TEXT]); // lead-time push of stop 1 while driving in, then ONE push of stop 2
  pass('real replay: exactly one push to the next stop; stop 1 got its lead-time push (2 sends total)');
  assert.equal(res[3].pushed_now, 0); assert.equal(res[4].pushed_now, 1);
  pass('real replay: no push at the Charging sample (62 %), push at the Disconnected sample (80 %)');
  assert.ok(t.log.some(l => /Stop 2 sent to car \(charge done\)/.test(l.e)) && /Charging done at Stop 1 · Disconnected · 80 %/.test(t.log.map(l => l.e).join('|')));
  pass("real replay: event text 'charge done' (Stop 2 sent to car (charge done))");
  assert.equal(t.current_index, 1); assert.equal(t.stops[0].status, 'done'); assert.equal(t.stops[1].status, 'sent');
  pass('real replay: Stop 1 done, current_index 1, Stop 2 sent');
  for (const [m, s] of [[1, smp('Disconnected', 80, {speed: 40, lat: 34.0, lon: -84.0})], [2, smp('Disconnected', 79, {speed: 60, lat: 34.2, lon: -83.8})]]) await w.at(2, raw(s));
  assert.equal(w.sent.length, 2); pass('real replay: more ticks after the push never resend');
}

// ===== 2. synthetic 1-minute ticks around the transition (the 30-min sample spacing hid it) =====
const arrive = async w => { await w.at(2, raw(smp('Charging', 21, {limit: 80}))); assert.equal(w.stop(0).status, 'charging'); w.sent.length = 0; };
{ // 2a no push while Charging, any length
  const w = world(); await arrive(w);
  for (let m = 0; m < 45; m++) await w.at(1, raw(smp('Charging', Math.min(79, 21 + m), {limit: 80})));
  assert.equal(w.sent.length, 0); assert.equal(w.stop(0).status, 'charging'); pass('no push while still Charging (45 one-minute ticks, 21 -> 66 %)');
}
{ // 2b NoPower blip before Charging never counts, and a NoPower blip while charging with the port open at low SoC is not done
  const w = world(); await w.at(2, raw(smp('NoPower', 21)));
  assert.equal(w.stop(0).status, 'arrived'); await w.at(1, raw(smp('NoPower', 21))); await w.at(1, raw(smp('NoPower', 21)));
  assert.equal(w.sent.length, 0); assert.equal(w.stop(0).status, 'arrived');
  await w.at(1, raw(smp('Charging', 21))); await w.at(1, raw(smp('NoPower', 40), {door: true})); await w.at(1, raw(smp('NoPower', 40), {door: true}));
  assert.equal(w.sent.length, 0); assert.equal(w.stop(0).status, 'charging');
  pass('no push on a brief NoPower blip (before Charging, or mid-charge with port open)');
}
{ // 2c full-charge unplug, port closed: pushes on the FIRST Disconnected reading
  const w = world(); await arrive(w); await w.at(1, raw(smp('Charging', 79)));
  const r = await w.at(1, raw(smp('Disconnected', 80), {door: false}));
  assert.equal(r.pushed_now, 1); assert.deepEqual(w.sent, [REAL_TEXT]); assert.ok(/Stop 2 sent to car \(charge done\)/.test(w.trip().log.at(-1).e));
  pass('unplug at limit (SoC 80, port closed): one push at the first Disconnected reading, text ' + JSON.stringify(REAL_TEXT));
}
{ // 2d early unplug, port still open: second Disconnected reading pushes (reachable above floor: 60 - 40/75*100 = 6.7 -> use est 20 kWh stop)
  const b = body(); b.stops[1].est_kwh = 20; const w = world(b); await arrive(w); await w.at(1, raw(smp('Charging', 60)));
  let r = await w.at(1, raw(smp('Disconnected', 62), {door: true})); assert.equal(r.pushed_now, 0); assert.equal(w.stop(0).status, 'charging');
  r = await w.at(1, raw(smp('Disconnected', 62), {door: true})); assert.equal(r.pushed_now, 1); assert.deepEqual(w.sent, [REAL_TEXT]);
  pass('early unplug at 62 % (limit 80, port open, reachable): push on 2nd consecutive Disconnected = 1 minute later');
}
{ // 2e double push: disconnect, reconnect, charge, disconnect again
  const b = body(); b.stops[1].est_kwh = 20; const w = world(b); await arrive(w); await w.at(1, raw(smp('Charging', 60)));
  await w.at(1, raw(smp('Disconnected', 62), {door: false}));
  assert.equal(w.sent.length, 1);
  for (const x of [raw(smp('Charging', 62)), raw(smp('Charging', 70)), raw(smp('Disconnected', 71), {door: false}), raw(smp('Disconnected', 71), {door: false}), raw(smp('Charging', 72)), raw(smp('Disconnected', 75), {door: true})]) await w.at(1, x);
  assert.equal(w.sent.length, 1); assert.equal(w.trip().stops[1].sent_at > 0, true);
  pass('no double push when the cable is disconnected and reconnected');
}
{ // 2f flicker: a single Disconnected reading with port open and low SoC, then Charging again -> not done
  const w = world(); await arrive(w); await w.at(1, raw(smp('Charging', 40)));
  await w.at(1, raw(smp('Disconnected', 40), {door: true})); await w.at(1, raw(smp('Charging', 41), {door: true}));
  await w.at(1, raw(smp('Disconnected', 41), {door: true}));
  assert.equal(w.sent.length, 0); assert.equal(w.stop(0).status, 'charging'); pass('single-reading Disconnected glitch (port open) does not push');
}
{ // 2g early unplug, next stop NOT reachable, no candidates -> replan_needed, no push
  const w = world(); await arrive(w); await w.at(1, raw(smp('Charging', 40)));              // 40 % - 40 kWh/75*100 = -13 % < floor 20
  await w.at(1, raw(smp('Disconnected', 42), {door: false}));
  assert.equal(w.sent.length, 0); assert.equal(w.stop(1).status, 'replan_needed'); assert.ok(/not reachable/.test(w.trip().last_event));
  pass('early unplug, next stop unreachable, no candidates: replan_needed, nothing pushed');
}
{ // 2h early unplug, unreachable, a candidate closer than stop 2 that is reachable -> rerouted and THAT is pushed
  const cand = {name: 'Closer Charger', address: '9 Near St, Greenville, SC', lat: 34.4, lon: -83.1, key: '0:c', net: 'EA'};
  const b = body({candidates: [cand], ceiling: 80}); b.stops[1].est_kwh = 60; b.stops[1].distance_mi = 200; const w = world(b); await arrive(w); await w.at(1, raw(smp('Charging', 50)));
  await w.at(1, raw(smp('Disconnected', 52), {door: false}));
  assert.deepEqual(w.sent, ['Closer Charger, 9 Near St, Greenville, SC']); assert.equal(w.stop(1).name, 'Closer Charger'); assert.equal(w.stop(1).status, 'sent');
  pass('early unplug, unreachable: rerouted to the closest reachable candidate and that one is pushed');
}

// ===== 3. latency: cron fires every minute; unplug -> push within one poll =====
{
  for (const [label, door, want] of [['port closed / at limit', false, 1], ['port still open (early unplug)', true, 2]]) {
    const b = body(); b.stops[1].est_kwh = 20; const w = world(b); await arrive(w); await w.at(1, raw(smp('Charging', 60)));
    let n = 0, t0 = w.now; // unplug happens right after the last Charging poll; the following cron fires are 1 min apart
    while (!w.sent.length && n < 6) { n++; await w.at(1, raw(smp('Disconnected', 62), {door})); }
    assert.equal(n, want); console.log(`    latency (${label}): push on cron fire #${n} after unplug = <= ${n} min + poll jitter`);
  }
  pass('latency: first Disconnected poll pushes when the port closed / limit reached; 2nd poll (1 min later) for an early unplug with the port open');
}

// ===== 4. idempotence across Worker restarts / KV staleness =====
{
  const b = body(); b.stops[1].est_kwh = 20; const w = world(b); await arrive(w); await w.at(1, raw(smp('Charging', 60)));
  const pre = w.kv.get('trip'); await w.at(1, raw(smp('Disconnected', 62), {door: false})); assert.equal(w.sent.length, 1);
  for (let i = 0; i < 5; i++) await w.at(1, raw(smp('Disconnected', 62), {door: false}));   // every tick is a fresh read of KV = restart each minute
  assert.equal(w.sent.length, 1); pass('restart-safe: fresh KV read every minute, still exactly one push');
  w.kv.set('trip', pre); await w.at(1, raw(smp('Disconnected', 62), {door: false}));       // a stale replica serving the pre-push snapshot
  assert.ok(w.sent.length <= 2 && w.sent.every(x => x === REAL_TEXT));
  console.log('    note: a STALE KV read (pre-push snapshot) re-sends the SAME text once (' + w.sent.length + ' sends); KV is eventually consistent but the cron reads and writes in one colo; resend of the same destination is harmless.');
  pass('KV staleness: worst case one duplicate of the identical destination, never a different or wrong stop');
}
// a failed send is retried on the next poll (max 3), then stops
{
  const b = body(); b.stops[1].est_kwh = 20; const w = world(b); await arrive(w); await w.at(1, raw(smp('Charging', 60)));
  let n = 0; w.now; const env = w.env; let now = w.now;
  for (let i = 0; i < 6; i++) { now += 60000; await tripTick(env, {readCar: async () => raw(smp('Disconnected', 62), {door: false}), send: async () => { n++; return false; }, wake: async () => {}}, now); }
  assert.equal(n, 3); pass('failed pushes retry on the next poll, capped at 3 attempts');
}

// ===== 5. turn-on / off + page body =====
{
  assert.equal(newTrip(PAGE, 1).trip.auto_send, true); assert.equal(newTrip({...PAGE, auto_send: undefined}, 1).trip.auto_send, true); assert.equal(newTrip({...PAGE, auto_send: false}, 1).trip.auto_send, false);
  const t = newTrip(PAGE, 1).trip; assert.equal(t.candidates.length, 0);
  pass('auto_send defaults true; the page body (no candidates) starts a trip; only auto_send:false (Advanced toggle) turns it off');
  const w = world(body({auto_send: false})); await arrive(w); await w.at(1, raw(smp('Charging', 60))); await w.at(1, raw(smp('Disconnected', 80), {door: false}));
  assert.equal(w.sent.length, 0); pass('auto_send:false: charge end pushes nothing');
}
// ===== 6. KV writes of the trip key: a driving hour (2-min polls) stays at the 5-min snapshot rate, a charging hour too =====
{
  const w = world(); let moved = 0;
  for (let m = 0; m < 60; m += 2) await w.at(2, raw(smp('Disconnected', 70 - m / 10, {speed: 65, lat: 33.6 + m * 0.005, lon: -84.2}))); // far from every stop, soc falling, position moving
  const dr = w.env.puts;
  assert.ok(dr <= 14, 'driving hour trip writes ' + dr); console.log('    trip KV writes, 1 driving hour (30 polls): ' + dr);
  const w2 = world(); await arrive(w2); const p0 = w2.env.puts;
  for (let m = 0; m < 60; m++) await w2.at(1, raw(smp('Charging', 30 + m / 2, {limit: 90})));
  console.log('    trip KV writes, 1 charging hour (60 polls): ' + (w2.env.puts - p0)); assert.ok(w2.env.puts - p0 <= 14);
  pass('trip KV writes <= 14/hour while driving or charging (5-min snapshot only; position/SoC moves never write)');
}
// ===== 7. fake-asleep car: a forgotten trip costs <= 1 KV write and <= 1 wake per 10 min, then auto-ends =====
{
  const w = world(PAGE, 1.8e12); const t = w.trip(); t.mode = 'driving'; t.car = {soc: 50, ...STOP1, ts: w.now}; t.anchor = {...STOP1, ts: w.now}; w.kv.set('trip', JSON.stringify(t)); // parked AT a stop: the 90-min idle rule does not apply, only the 3 h rule
  let wakes = 0; const asleep = {status: 408};
  const dep = {readCar: async () => asleep, send: async () => true, wake: async () => { wakes++; }};
  const {tripTick: tt} = await import('./src/trip.js');
  const p0 = w.env.puts; let now = w.now;
  for (let m = 1; m <= 60; m++) { now += 60000; await tt(w.env, dep, now); }
  console.log('    asleep trip, 60 one-minute cron ticks: KV writes ' + (w.env.puts - p0) + ', wakes ' + wakes);
  assert.ok(w.env.puts - p0 <= 6 && wakes <= 6 && wakes >= 1); pass('asleep car: <= 1 KV write and <= 1 wake per 10 min (60 ticks)');
  for (let m = 61; m <= 200; m++) { now += 60000; await tt(w.env, dep, now); }
  assert.equal(w.trip().active, false); assert.equal(w.trip().last_event, 'Trip ended: no movement for 3 h'); pass('asleep/unmoved 3 h: trip auto-ends (no movement for 3 h)');
  const x = world(PAGE, 1.8e12); const t2 = x.trip(); t2.mode = 'parked'; t2.car = {soc: 50, lat: 35.2, lon: -80.8, ts: x.now}; x.kv.set('trip', JSON.stringify(t2));
  await x.at(2, raw(smp('Disconnected', 50, {lat: 35.21, lon: -80.8}))); assert.equal(x.trip().active, false); assert.match(x.trip().last_event, /destination reached/);
  pass('parked within 1 mi of the destination: trip auto-ends (destination reached)');
  assert.equal(newTrip(PAGE, 1).trip.ceiling, 70); assert.equal(newTrip({...PAGE, ceiling: 85}, 1).trip.ceiling, 85); assert.equal(newTrip(PAGE, 1).trip.floor, 15);
  pass('ceiling defaults to 70, honours body.ceiling; floor untouched');
}
console.log(`REPLAY OK (${ok} checks)`);
