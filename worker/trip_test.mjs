import assert from 'node:assert/strict';
import {newTrip, step, dueSend, applyPush, tripTick, publicTrip, parseCar, sameTrip, pushText} from './src/trip.js';
// Fake payloads, fake KV, fake Tesla: no network anywhere.
const mkEnv = () => { const kv = new Map(), e = {puts: 0, kv, TOKENS: {get: async k => kv.get(k) ?? null, put: async (k, v) => { e.puts++; kv.set(k, v); }}}; return e; };
const body = (o = {}) => ({stops: [
  {name: 'EVgo Alpha', address: '1 Main St, Macon, GA', lat: 33.0, lon: -84.0, network: 'EVGO', id: 'a', key: '0:a', arrive: 20, charge_to: 80, distance_mi: 100, est_kwh: 30},
  {name: 'EA Beta', address: '2 Oak Ave, Athens, GA', lat: 34.0, lon: -83.0, network: 'EA', id: 'b', key: '0:b', arrive: 20, charge_to: 70, distance_mi: 100, est_kwh: 30}],
  destination: {name: 'Home', address: '3 Elm St, Atlanta, GA', lat: 35.0, lon: -82.0, key: '0:dest', distance_mi: 70, est_kwh: 20}, usable_kwh: 75, floor: 20, dest_floor: 10, lead_min: 15, ...o});
const payload = ({cs = 'Disconnected', soc = 60, limit = 90, door = true, fast = false, shift = null, speed = 0, lat = 32.0, lon = -85.0} = {}) =>
  ({status: 200, body: {response: {charge_state: {charging_state: cs, battery_level: soc, charge_limit_soc: limit, charge_port_door_open: door, fast_charger_present: fast, vin: 'SECRET'},
    drive_state: {shift_state: shift, speed: speed || null, latitude: lat, longitude: lon}, location_data: {}}}});
const R = (o) => async () => payload(o);
const T = {t: 1.8e12 - (1.8e12 % 120000)}; // an even minute: every cadence passes
const tick = (env, readCar, extra = {}) => { T.t += 120000; const calls = {sent: [], wake: 0}; return tripTick(env, {readCar, send: async x => (calls.sent.push(x), extra.fail ? false : true), wake: async () => { calls.wake++; }}, T.t).then(r => ({...r, calls})); };
const trip = env => JSON.parse(env.kv.get('trip'));

// parseCar keeps only what it needs (no VIN)
assert.ok(!JSON.stringify(parseCar(payload().body.response)).includes('SECRET'));
assert.deepEqual(newTrip({stops: [], destination: {name: 'x', lat: 999, lon: 0}}, 1).error, 'every stop and the destination need lat/lon');
assert.ok(newTrip({}, 1).error);

// ---- no trip: nothing read, nothing written
let env = mkEnv(), reads = 0;
let r = await tick(env, async () => { reads++; return payload(); });
assert.equal(r.skip, 'no trip'); assert.equal(reads, 0); assert.equal(env.puts, 0);

// ---- full 2-stop trip
env.TOKENS.put('trip', JSON.stringify(newTrip(body(), T.t).trip)); env.puts = 0;
assert.equal(sameTrip(trip(env), newTrip(body(), 1).trip), true);
r = await tick(env, R({shift: 'D', speed: 65, lat: 32.5, lon: -84.5}));            // driving, far
assert.equal(r.mode, 'driving'); assert.equal(r.calls.sent.length, 0);
const w1 = env.puts; r = await tick(env, R({shift: 'D', speed: 65, lat: 32.51, lon: -84.5}));
assert.equal(env.puts, w1, 'no KV write when only position/last_poll moved');
// driving tick cadence: odd minute -> skipped without a Tesla read
let odd = 0; T.t += 60000; assert.equal((await tripTick(env, {readCar: async () => (odd++, payload()), send: async () => true, wake: async () => {}}, T.t)).skip, 'cadence'); assert.equal(odd, 0); T.t += 60000 - 120000;
// precondition lead: ~10 mi out at 60 mph -> 13 min < 15 -> push once
r = await tick(env, R({shift: 'D', speed: 60, lat: 32.85, lon: -84.0}));
assert.equal(r.calls.sent.length, 1); assert.equal(r.calls.sent[0], 'EVgo Alpha, 1 Main St, Macon, GA');
assert.equal(trip(env).stops[0].status, 'sent');
r = await tick(env, R({shift: 'D', speed: 60, lat: 32.9, lon: -84.0})); assert.equal(r.calls.sent.length, 0, 'lead push is once-only');
// arrive; NoPower BEFORE charging must not fire
r = await tick(env, R({cs: 'NoPower', soc: 20, lat: 33.0005, lon: -84.0})); assert.equal(trip(env).stops[0].status, 'arrived'); assert.equal(r.calls.sent.length, 0);
r = await tick(env, R({cs: 'NoPower', soc: 90, limit: 90, door: false, lat: 33.0005, lon: -84.0})); assert.equal(trip(env).stops[0].status, 'arrived', 'NoPower alone before Charging never fires'); assert.equal(r.calls.sent.length, 0);
r = await tick(env, R({cs: 'Charging', soc: 30, fast: true, lat: 33.0005, lon: -84.0})); assert.equal(trip(env).stops[0].status, 'charging'); assert.equal(r.mode, 'charging');
// Disconnected after Charging but port still open, low soc, parked: charger hiccup, not done
r = await tick(env, R({cs: 'Disconnected', soc: 50, limit: 90, door: true, lat: 33.0005, lon: -84.0})); assert.equal(trip(env).stops[0].status, 'charging'); assert.equal(r.calls.sent.length, 0);
// door closed -> done; battery 85 - 40 % = 45 >= 20 -> push stop 2
r = await tick(env, R({cs: 'Disconnected', soc: 85, limit: 90, door: false, lat: 33.0005, lon: -84.0}));
assert.equal(trip(env).stops[0].status, 'done'); assert.equal(trip(env).current_index, 1);
assert.deepEqual(r.calls.sent, ['EA Beta, 2 Oak Ave, Athens, GA']); assert.equal(trip(env).stops[1].status, 'sent');
// idempotent: more ticks at stop 1 / driving never resend stop 2
for (const o of [{cs: 'Disconnected', soc: 85, shift: 'D', speed: 40, lat: 33.05, lon: -84.0}, {cs: 'Disconnected', soc: 80, shift: 'D', speed: 60, lat: 33.3, lon: -83.8}])
  assert.equal((await tick(env, R(o))).calls.sent.length, 0);
// stop 2: arrive, charging, Complete -> destination (63 % >= 10)
await tick(env, R({cs: 'Charging', soc: 22, fast: true, lat: 34.0, lon: -83.0}));
r = await tick(env, R({cs: 'Complete', soc: 70, limit: 70, lat: 34.0, lon: -83.0}));
assert.equal(trip(env).stops[1].status, 'done'); assert.deepEqual(r.calls.sent, ['3 Elm St, Atlanta, GA']); assert.equal(trip(env).destination.status, 'sent');
r = await tick(env, R({cs: 'Complete', soc: 70, limit: 70, lat: 34.0, lon: -83.0})); assert.equal(r.calls.sent.length, 0);
// destination: parked P within 300 m -> trip ends
r = await tick(env, R({shift: 'P', soc: 30, lat: 35.0005, lon: -82.0}));
assert.equal(trip(env).active, false); assert.match(trip(env).last_event, /Arrived at destination/);
assert.ok(trip(env).log.length <= 20); assert.equal((await tick(env, R())).skip, 'inactive');
assert.equal(publicTrip(trip(env)).active, false); assert.ok(!JSON.stringify(publicTrip(trip(env))).includes('SECRET'));

// ---- replan_needed: stop 1 done at 50 % -> stop 2 needs 40 % -> 10 % < 20 floor: no push
env = mkEnv(); env.TOKENS.put('trip', JSON.stringify(newTrip(body(), T.t).trip));
await tick(env, R({cs: 'Charging', soc: 40, fast: true, lat: 33.0, lon: -84.0}));
r = await tick(env, R({cs: 'Complete', soc: 50, limit: 50, lat: 33.0, lon: -84.0}));
assert.equal(r.calls.sent.length, 0); assert.equal(trip(env).stops[1].status, 'replan_needed'); assert.match(trip(env).last_event, /Stop 2 not reachable/);
assert.equal(dueSend(trip(env)), null); assert.equal((await tick(env, R({cs: 'Complete', soc: 50, lat: 33.0, lon: -84.0}))).calls.sent.length, 0);
assert.equal(publicTrip(trip(env)).stops[1].status, 'replan_needed');
// manual path still possible: car arrives at stop 2 anyway -> tracked normally
await tick(env, R({cs: 'Charging', soc: 15, lat: 34.0, lon: -83.0})); assert.equal(trip(env).stops[1].status, 'charging');

// ---- send failure retries then stops (3 tries), never marks sent
env = mkEnv(); env.TOKENS.put('trip', JSON.stringify(newTrip(body(), T.t).trip));
await tick(env, R({cs: 'Charging', soc: 40, fast: true, lat: 33.0, lon: -84.0}));
for (let i = 0; i < 5; i++) r = await tick(env, R({cs: 'Complete', soc: 90, lat: 33.0, lon: -84.0}), {fail: true});
assert.equal(trip(env).stops[1].sent_at, undefined); assert.equal(trip(env).stops[1].tries, 3);

// ---- auto_send off: tracks, never pushes
env = mkEnv(); env.TOKENS.put('trip', JSON.stringify(newTrip(body({auto_send: false}), T.t).trip));
await tick(env, R({cs: 'Charging', soc: 40, fast: true, lat: 33.0, lon: -84.0}));
r = await tick(env, R({cs: 'Complete', soc: 90, lat: 33.0, lon: -84.0})); assert.equal(r.calls.sent.length, 0); assert.equal(trip(env).stops[0].status, 'done');

// ---- asleep (408): skip, wake only if last known mode was driving, at most once per 10 min
env = mkEnv(); env.TOKENS.put('trip', JSON.stringify(newTrip(body(), T.t).trip));
const asleep = async () => ({status: 408, body: {}});
r = await tick(env, asleep); assert.equal(r.calls.wake, 0, 'parked: never wake');
env = mkEnv(); env.TOKENS.put('trip', JSON.stringify(newTrip(body(), T.t).trip));
await tick(env, R({shift: 'D', speed: 60, lat: 32.0, lon: -85.0}));
r = await tick(env, asleep); assert.equal(r.calls.wake, 1); assert.equal(trip(env).asleep, true);
T.t += 3 * 60000 * 5; r = await tick(env, asleep); assert.equal(r.calls.wake, 0, 'no second wake inside 10 min');
T.t += 600000; T.t -= T.t % 600000 + 120000; assert.equal((await tick(env, async () => ({status: 500, body: {}}))).skip, 'tesla 500');
// ---- auto-end: asleep/parked away from every stop for 90 min
env = mkEnv(); env.TOKENS.put('trip', JSON.stringify(newTrip(body(), T.t).trip));
await tick(env, R({lat: 32.0, lon: -85.0}));
for (let i = 0; i < 12; i++) await tick(env, i % 2 ? R({lat: 32.0, lon: -85.0}) : asleep);
assert.equal(trip(env).active, true);
T.t += 95 * 60000; T.t -= T.t % 600000 + 120000; await tick(env, asleep);
assert.equal(trip(env).active, false); assert.match(trip(env).last_event, /parked away/);
// parked AT a stop does not end the trip
env = mkEnv(); env.TOKENS.put('trip', JSON.stringify(newTrip(body(), T.t).trip));
await tick(env, R({lat: 33.0, lon: -84.0})); T.t += 100 * 60000; T.t -= T.t % 600000 + 120000; await tick(env, R({lat: 33.0, lon: -84.0})); assert.equal(trip(env).active, true);

assert.equal(pushText({name: '', address: 'X'}), 'X');
// ---- HTTP surface (index.js fetch handler, fake env)
const W = (await import('./src/index.js')).default; env = mkEnv(); env.API_PIN = '1234';
const call = (path, method = 'GET', b, pin = '1234') => W.fetch(new Request('https://x.test' + path, {method, headers: {'x-pin': pin, ...(b ? {'content-type': 'application/json'} : {})}, body: b ? JSON.stringify(b) : undefined}), env);
assert.equal((await call('/trip', 'GET', null, '')).status, 401); assert.equal((await call('/trip/start', 'POST', body(), 'bad')).status, 401);
let j = await (await call('/trip')).json(); assert.equal(j.active, false); assert.equal(env.puts, 0);
assert.equal((await call('/trip/start', 'POST', {stops: 'x'})).status, 400);
j = await (await call('/trip/start', 'POST', body())).json(); assert.equal(j.active, true); assert.equal(j.stops.length, 2); assert.equal(env.puts, 1);
j = await (await call('/trip/start', 'POST', body())).json(); assert.equal(j.resumed, true); assert.equal(env.puts, 1, 'same plan again: no write');
j = await (await call('/trip/stop', 'POST')).json(); assert.equal(j.active, false); assert.equal(env.puts, 2);
j = await (await call('/trip/stop', 'POST')).json(); assert.equal(env.puts, 2, 'stop twice: no write');
// scheduled handler: the every-minute cron with no trip makes no KV write and no Tesla call
const env2 = mkEnv(); let fetched = 0; const f0 = globalThis.fetch; globalThis.fetch = async () => { fetched++; throw new Error('network'); };
let wp; await W.scheduled({cron: '* * * * *'}, env2, {waitUntil: p => { wp = p; }}); await wp; globalThis.fetch = f0; assert.equal(env2.puts, 0); assert.equal(fetched, 0);
console.log('trip_test ok');
