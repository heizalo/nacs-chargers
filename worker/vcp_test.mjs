import assert from 'node:assert/strict';
import {createHmac, createHash, createECDH} from 'node:crypto';
import * as V from './src/vcp.js';
// No network, no real key, no real VIN: everything below is synthetic. Vectors' origin is noted on each block.
const H = V.hex, U = V.unhex, enc = new TextEncoder();
const mkEnv = (extra = {}) => { const kv = new Map(), e = {puts: 0, kv, TESLA_VIN: 'TESTVIN0000000001', TOKENS: {get: async k => kv.get(k) ?? null, put: async (k, v) => { e.puts++; kv.set(k, v); }, delete: async k => { kv.delete(k); }}, ...extra}; return e; };
const pem = async () => { const k = await crypto.subtle.generateKey({name: 'ECDH', namedCurve: 'P-256'}, true, ['deriveBits']); const d = new Uint8Array(await crypto.subtle.exportKey('pkcs8', k.privateKey)); return {k, pem: `-----BEGIN PRIVATE KEY-----\n${V.b64(d)}\n-----END PRIVATE KEY-----`}; };

// ---- 1. protobuf vectors. Origin: wire format spec + car_server.proto with PR #443 hunk (VehicleAction tag 90, NavigationWaypointsRequest{waypoints=1, trip_plan_options=2{start_soe=1, arrival_soe=2}}), derived by hand.
// Action{vehicleAction(2){navigationWaypointsRequest(90){waypoints="refId:A", trip_plan_options{arrival_soe=20}}}}
assert.equal(H(V.waypointsAction('refId:A', 0, 20)), '1210d2050d0a077265664964' + '3a41' + '12021014');
assert.equal(H(V.waypointsAction('refId:A')), '120cd205090a077265664964' + '3a41');       // no options -> sub-message omitted
// parse round trip incl. multi-byte varint (300 = ac 02), fixed32, nested bytes
const rt = V.pbParse(new Uint8Array([...V.pbVar(1, 300), ...V.pbFixed32(3, 0x01020304), ...V.pbBytes(2, 'hi')]));
assert.deepEqual([rt[1][0], rt[3][0], new TextDecoder().decode(rt[2][0])], [300, 0x01020304, 'hi']);
assert.equal(H(V.pbVar(1, 300)), '08ac02'); assert.equal(H(V.pbFixed32(3, 0x01020304)), '1d04030201');
assert.throws(() => V.pbParse(U('0a05ff')), /truncated/);
assert.equal(V.pbVar(1, 0).length, 0);                                                      // proto3 zero omitted

// ---- 2. metadata checksum. Origin: Go internal/authentication/metadata_test.go TestCheckSum (vehicle-command v0.4.1): SHA-256 of the same TLV stream.
{
  const m = new V.Meta().add(0, Uint8Array.of(5)).add(1, Uint8Array.of(2)).add(2, enc.encode('testVIN'))
    .add(3, U('aada928a4f215f55f9e6e45e66b6521e')).add(4, U('00000e74')).add(5, U('0000053a'));
  assert.equal(createHash('sha256').update(m.data()).digest('hex'), 'abab04d80449981338 2efd74a06791ce2de7774396 03246dfbaa8392ca05868e'.replace(/ /g, ''));
  assert.throws(() => new V.Meta().add(1, Uint8Array.of(1)).add(0, Uint8Array.of(1)), /order/);
  assert.throws(() => new V.Meta().add(1, new Uint8Array(256)), /too long/);
}

// ---- 3. ECDH key from Go native_test.go (private scalar 3e20d8f0..., public 04c4ff45...): import + public point
const scalar = U('3e20d8f0b0caddd0970ab36342c5dc3f0a3d567788 3cb260ed6ceb3aed9320c4'.replace(/ /g, ''));
const pkcs8 = new Uint8Array([...U('308141020100301306072a8648ce3d020106082a8648ce3d030107042730250201010420'), ...scalar]);
const goKey = await V.loadKey(`-----BEGIN PRIVATE KEY-----\n${V.b64(pkcs8)}\n-----END PRIVATE KEY-----`);
assert.equal(H(goKey.pub), '04c4ff45b968e87469af648ed34c34a934d74a1d76f272d153fc81114ddfecc178f688e62bec19c9b14 4e9415361fa4fecab5ded4336336b9751c9a78ffa270fae'.replace(/ /g, ''));
await assert.rejects(V.loadKey(''), /missing/);

// ---- 4. HMAC tag = independent reproduction with node:crypto (not Web Crypto) of Go peer.go hmacTag + native.go subkey
{
  const sk = U('000102030405060708090a0b0c0d0e0f'), epoch = U('aada928a4f215f55f9e6e45e66b6521e'), payload = V.waypointsAction('refId:A,refId:B');
  const got = await V.commandTag(sk, {vin: 'testVIN', epoch, expiresAt: 3700, counter: 1338}, payload);
  const sub = createHmac('sha256', sk).update('authenticated command').digest();
  const meta = Buffer.concat([Buffer.from([0, 1, 8]), Buffer.from([1, 1, 3]), Buffer.from([2, 7]), Buffer.from('testVIN'), Buffer.from([3, 16]), Buffer.from(epoch),
    Buffer.from([4, 4, 0, 0, 0x0e, 0x74]), Buffer.from([5, 4, 0, 0, 0x05, 0x3a]), Buffer.from([255]), Buffer.from(payload)]);
  assert.equal(H(got), createHmac('sha256', sub).update(meta).digest('hex'));
  const withFlags = await V.commandTag(sk, {vin: 'testVIN', epoch, expiresAt: 3700, counter: 1338, flags: 2}, payload);
  assert.notEqual(H(withFlags), H(got));
}

// ---- 5. waypoint string + place validation
assert.equal(V.waypointString([{place_id: 'ChIJaaaaaaaaaaaa'}], {place_id: 'ChIJbbbbbbbbbbbb'}), 'refId:ChIJaaaaaaaaaaaa,refId:ChIJbbbbbbbbbbbb');
assert.equal(V.waypointString([{}], {place_id: 'ChIJbbbbbbbbbbbb'}), null);
assert.equal(V.waypointString([], {place_id: 'bad id,refId:x'}), null);

// ---- 6. full send against a mock vehicle (own key pair; derives the same session key and checks signature, counter, expiry, payload)
const vkp = await crypto.subtle.generateKey({name: 'ECDH', namedCurve: 'P-256'}, true, ['deriveBits']);
const vpub = new Uint8Array(await crypto.subtle.exportKey('raw', vkp.publicKey)), EPOCH = U('00112233445566778899aabbccddeeff');
const mkCar = (o = {}) => {
  const car = {calls: [], counter: 7, clock: 1000, ...o};
  car.fn = async b64 => {
    const m = V.pbParse(V.unb64(b64)); car.calls.push(m);
    if (o.http) return {status: o.http, body: o.httpBody || {}};
    const resp = (...x) => ({status: 200, body: {response: V.b64(new Uint8Array(x.flatMap(a => [...a])))}});
    const cpub = (m[14] ? V.pbParse(m[14][0])[1][0] : V.pbParse(V.pbParse(m[13][0])[1][0])[1][0]);
    const sk = await V.sessionKey(vkp.privateKey, cpub);
    if (m[14]) {                                                                              // handshake
      const info = new Uint8Array([...V.pbVar(1, car.counter), ...V.pbBytes(2, vpub), ...V.pbBytes(3, EPOCH), ...V.pbFixed32(4, car.clock), ...V.pbVar(5, o.unpaired ? 1 : 0)]);
      const tag = await V.sessionInfoTag(sk, 'TESTVIN0000000001', m[51][0], info);
      return resp(V.pbBytes(50, m[51][0]), V.pbBytes(15, info), V.pbMsg(13, V.pbMsg(6, V.pbBytes(1, tag))));
    }
    const sig = V.pbParse(V.pbParse(m[13][0])[8][0]), counter = sig[2][0], exp = sig[3][0];
    car.last = {counter, exp, payload: m[10][0], flags: (m[52] || [0])[0]};
    const want = await V.commandTag(sk, {vin: 'TESTVIN0000000001', epoch: EPOCH, expiresAt: exp, counter, flags: car.last.flags}, m[10][0]);
    if (H(want) !== H(sig[4][0])) return resp(V.pbMsg(12, V.pbVar(2, 5)));                    // bad signature
    if (o.fault) return resp(V.pbMsg(12, V.pbVar(2, o.fault)));
    if (counter <= car.counter) return resp(V.pbMsg(12, V.pbVar(2, 6)));
    car.counter = counter;
    return resp(V.pbBytes(10, o.refuse ? V.pbMsg(1, new Uint8Array([...V.pbVar(1, 1), ...V.pbMsg(2, V.pbBytes(1, o.refuse))])) : V.pbMsg(1, new Uint8Array(0))));
  };
  return car;
};
let T = 5_000_000;
const deps = car => ({signedCommand: car.fn, now: () => T, rand: n => crypto.getRandomValues(new Uint8Array(n))});
const nav = {waypoints: 'refId:ChIJaaaaaaaaaaaa,refId:ChIJbbbbbbbbbbbb', arrivalSoe: 20};
const {pem: PEM} = await pem();

{ // happy path: handshake (1 call) + command (1 call); counter persisted; second send reuses session
  const env = mkEnv({VCP_PRIVATE_KEY: PEM}), car = mkCar();
  let r = await V.sendNav(env, nav, deps(car));
  assert.deepEqual([r.ok, r.result, r.raw_status], [true, 'ok', 200]);
  assert.equal(car.calls.length, 2);
  assert.equal(H(car.last.payload), H(V.waypointsAction(nav.waypoints, 0, 20)));
  assert.equal(car.last.counter, 8); assert.equal(car.last.exp, 1000 + 0 + 5); assert.equal(car.last.flags, 0);
  assert.equal(JSON.parse(env.kv.get('vcp:session')).counter, 8); assert.equal(env.puts, 1);
  T += 3000; r = await V.sendNav(env, nav, deps(car));
  assert.equal(r.ok, true); assert.equal(car.calls.length, 3);                                // no second handshake
  assert.equal(car.last.counter, 9); assert.equal(car.last.exp, 1000 + 3 + 5);               // expiry tracks car clock
  assert.equal(JSON.parse(env.kv.get('vcp:session')).counter, 9); assert.equal(env.puts, 2);  // 1 KV write per command
  assert.ok(!JSON.stringify(env.kv.get('vcp:session')).includes('TESTVIN'));                  // no VIN in KV
  const st = await V.status(env, null);
  assert.deepEqual([st.paired, st.session_cached, st.key_fingerprint.length], ['unknown', true, 8]);
  assert.equal((await V.status(env, {response: {key_paired_vins: ['TESTVIN0000000001']}})).paired, true);
  assert.equal((await V.status(env, {response: {unpaired_vins: ['TESTVIN0000000001']}})).paired, false);
}
{ // stale cached session (car rebooted: counter/epoch changed) -> fault -> one resync -> success
  const env = mkEnv({VCP_PRIVATE_KEY: PEM}), car = mkCar({counter: 50});
  await env.TOKENS.put('vcp:session', JSON.stringify({vpub: H(vpub), epoch: H(EPOCH), counter: 3, clock: 1000, t0: T}));
  const r = await V.sendNav(env, nav, deps(car));
  assert.equal(r.ok, true); assert.equal(JSON.parse(env.kv.get('vcp:session')).counter, 51);
}
{ // human-readable errors
  const env = mkEnv({VCP_PRIVATE_KEY: PEM});
  let r = await V.sendNav(env, nav, deps(mkCar({unpaired: true}))); assert.match(r.error, /not paired/); assert.equal(r.unpaired, true); assert.equal(env.puts, 0);
  r = await V.sendNav(mkEnv({VCP_PRIVATE_KEY: PEM}), nav, deps(mkCar({http: 503}))); assert.match(r.error, /asleep/);
  r = await V.sendNav(mkEnv({VCP_PRIVATE_KEY: PEM}), nav, deps(mkCar({http: 422}))); assert.match(r.error, /does not support/);
  r = await V.sendNav(mkEnv({VCP_PRIVATE_KEY: PEM}), nav, deps(mkCar({fault: 9}))); assert.match(r.error, /invalid command/);
  r = await V.sendNav(mkEnv({VCP_PRIVATE_KEY: PEM}), nav, deps(mkCar({refuse: 'nope'}))); assert.match(r.error, /car refused: nope/);
  r = await V.sendNav(mkEnv({}), nav, deps(mkCar())); assert.match(r.error, /VCP_PRIVATE_KEY/);
  const car = mkCar({fault: 28}); r = await V.sendNav(mkEnv({VCP_PRIVATE_KEY: PEM}), nav, deps(car)); assert.match(r.error, /encrypted/);
  assert.equal(car.last.flags, 2);                                                            // retried once with the encrypt-response flag
}
{ // a tampered session-info tag is rejected
  const env = mkEnv({VCP_PRIVATE_KEY: PEM}), car = mkCar(), fn = car.fn;
  const bad = async b => { const r = await fn(b); const m = V.pbParse(V.unb64(r.body.response)); if (!m[13]) return r; m[13][0][m[13][0].length - 1] ^= 1; return {status: 200, body: {response: V.b64(new Uint8Array([...V.pbBytes(50, m[50][0]), ...V.pbBytes(15, m[15][0]), ...V.pbMsg(13, m[13][0])]))}}; };
  const r = await V.sendNav(env, nav, {...deps(car), signedCommand: bad}); assert.match(r.error, /authentication/); assert.equal(env.kv.size, 0);
}

// ---- 7. Places lookup (mock fetch): field mask is IDs-only, key is a header, not configured is explicit
{
  assert.equal((await V.placeId({}, 'x', 1, 1, null)).not_configured, true);
  let seen; const f = async (u, o) => { seen = {u, o}; return {status: 200, json: async () => ({places: [{id: 'ChIJxxxxxxxxxxxx'}]})}; };
  const r = await V.placeId({GOOGLE_PLACES_KEY: 'k'}, 'EVgo Macon', 32.8, -83.6, f);
  assert.deepEqual([r.ok, r.place_id], [true, 'ChIJxxxxxxxxxxxx']);
  assert.equal(seen.o.headers['X-Goog-FieldMask'], 'places.id'); assert.ok(!seen.u.includes('key='));
  assert.equal(JSON.parse(seen.o.body).locationBias.circle.center.latitude, 32.8);
}
// ---- 8. routes (no network: global fetch is replaced and must never be reached)
{
  const W = (await import('./src/index.js')).default; const realFetch = globalThis.fetch; let hit = 0; globalThis.fetch = async () => { hit++; throw new Error('network'); };
  const env = mkEnv({API_PIN: '1234'}), call = (path, o = {}, pin = '1234') => W.fetch(new Request('https://w.test' + path, {method: 'POST', ...o, headers: {...(pin ? {'x-pin': pin} : {}), 'Content-Type': 'application/json'}, body: o.method === 'GET' ? undefined : JSON.stringify(o.b || {})}), env);
  const body = {stops: [{place_id: 'ChIJaaaaaaaaaaaa', name: 'A'}], destination: {place_id: 'ChIJbbbbbbbbbbbb', name: 'B'}};
  assert.equal((await call('/trip/send_route', {b: body}, null)).status, 401);
  assert.equal((await call('/vcp/status', {method: 'GET'}, null)).status, 401);
  let r = await call('/trip/send_route', {b: body}); assert.equal(r.status, 503); assert.match((await r.json()).error, /VCP_PRIVATE_KEY/);
  env.VCP_PRIVATE_KEY = PEM;
  r = await call('/trip/send_route', {b: body}); assert.equal(r.status, 409); assert.match((await r.json()).error, /not confirmed paired/);
  env.kv.set('vcp:paired', 'true');
  r = await call('/trip/send_route', {b: {stops: [{name: 'EVgo', lat: 33, lon: -84}], destination: body.destination}}); assert.equal(r.status, 503); assert.match((await r.json()).error, /Places not configured/);
  r = await call('/trip/send_route', {b: {stops: [{}], destination: body.destination}}); assert.equal(r.status, 400);
  r = await call('/place_id?name=x&lat=1&lon=1', {method: 'GET'}); assert.equal(r.status, 503);
  r = await call('/vcp/status', {method: 'GET'}); const j = await r.json(); assert.deepEqual([j.ok, j.paired, j.key_fingerprint.length, JSON.stringify(j).includes('TESTVIN')], [true, true, 8, false]);
  assert.equal(hit, 0); globalThis.fetch = realFetch;
}

// ---- Place ID cache: one KV write per new site, hit = no Google call and works without the key
{
  const e = mkEnv({GOOGLE_PLACES_KEY: 'k'}); let calls = 0;
  const f = async () => { calls++; return {status: 200, json: async () => ({places: [{id: 'ChIJtest'}]})}; };
  const a = await V.placeIdCached(e, 'EA Test', 44.97, -93.26, 'Electrify America', f), b = await V.placeIdCached(e, 'EA Test', 44.97, -93.26, 'Electrify America', f);
  assert.deepEqual([a.place_id, b.place_id, b.cached, calls, e.puts], ['ChIJtest', 'ChIJtest', true, 1, 1]);
  assert.match(V.placeKey('Electrify America', 44.97, -93.26), /^placeid:electrifyamerica:[0-9b-z]{6}$/);
  await V.placeIdCached(e, 'Landmark', 44.97, -93.26, '', f); assert.equal(e.puts, 1);   // no network name: no cache write
  const nk = mkEnv(); const c = await V.placeIdCached(nk, 'EA Test', 44.97, -93.26, 'Electrify America', f); assert.equal(c.not_configured, true);
  nk.kv.set(V.placeKey('Electrify America', 44.97, -93.26), 'ChIJold'); assert.equal((await V.placeIdCached(nk, 'x', 44.97, -93.26, 'Electrify America', f)).place_id, 'ChIJold');
}
console.log('vcp_test ok');
