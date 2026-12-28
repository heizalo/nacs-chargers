// node coverage_test.mjs : ladder order, receipt match/ingest/delete, gap once-per-day. No network (fetch is stubbed to fail).
import assert from 'node:assert/strict';
import {priceOne, isWeakLive, postedOut} from './src/price.js';
import {ingestPosted, matchPosted, logGap, gapsList, matchReceipt, ingestReceipts, receiptNote, afdcTypical, geohash} from './src/coverage.js';
globalThis.fetch = async () => { throw new Error('offline'); };
const kv = new Map(), meta = new Map(), puts = [];
const env = {TOKENS: {
  get: async k => kv.get(k) ?? null,
  getWithMetadata: async k => ({value: kv.get(k) ?? null, metadata: meta.get(k) ?? null}),
  put: async (k, v, o) => { puts.push(k); kv.set(k, v); if (o && o.metadata) meta.set(k, o.metadata); },
  delete: async k => void kv.delete(k),
  list: async ({prefix}) => ({keys: [...kv.keys()].filter(k => k.startsWith(prefix)).map(name => ({name, metadata: meta.get(name)})), list_complete: true})}};
const DAY_MS = 86400000;
const B = () => ({n: 44});
const P = q => priceOne(env, q, B());
const now = Date.now(), iso = new Date(now).toISOString();

// ladder: typical-state beats national table (Non-Networked MN has 3 AFDC figures; TABLE nonnet is 0.48)
let r = await P({network: 'Non-Networked', id: 'a', lat: 44.9, lon: -93.2, state: 'MN'});
assert.equal(r.source, 'typical'); assert.equal(r.price_kwh, 0.45); assert.match(r.notes, /^typical for MN from 3 AFDC sites/);
// typical-national (dcfctracker TABLE) when no state cell
r = await P({network: 'ZEFNET', id: 'z', lat: 44.9876, lon: -93.22, state: 'MN'});
assert.equal(r.source, 'typical'); assert.equal(r.price_kwh, 0.40); assert.match(r.notes, /dcfctracker/);
// afdc site figure beats receipt and typical
await ingestReceipts(env, [{network: 'ZEFNET', lat: 44.9876, lon: -93.22, price_kwh: 0.41, paid_at: iso, source: 'receipt'}]);
r = await P({network: 'ZEFNET', id: 'z', lat: 44.9876, lon: -93.22, state: 'MN', afdc: '$0.30 per kWh'});
assert.equal(r.source, 'afdc'); assert.equal(r.price_kwh, 0.3);
// receipt beats state typical + national table
r = await P({network: 'ZEFNET', id: 'z', lat: 44.9877, lon: -93.2201, state: 'MN'});
assert.equal(r.source, 'receipt'); assert.equal(r.price_kwh, 0.41); assert.match(r.notes, /^You paid \$0\.41 per kWh on [A-Z][a-z]{2} \d+$/);
// receipt does NOT apply to other network, or 1 km away
assert.notEqual((await P({network: 'RED_E', lat: 44.9876, lon: -93.22, state: 'MN'})).source, 'receipt');
assert.notEqual((await P({network: 'ZEFNET', lat: 44.9976, lon: -93.22, state: 'MN'})).source, 'receipt');
// delete via price_kwh:null
const d = await ingestReceipts(env, [{network: 'ZEFNET', lat: 44.9876, lon: -93.22, price_kwh: null}]);
assert.equal(d.body.deleted, 1);
assert.equal((await ingestReceipts(env, [])).status, 400);
assert.equal(kv.get('receipt:idx'), '[]'); assert.ok(![...kv.keys()].some(k => k.startsWith('receipt:ZEFNET')));
// AFDC national fallback (network with no TABLE row, only a '*' cell for this state)
assert.equal(afdcTypical('AMPUP', 'ZZ').scope, 'national');
// unknown + gap logging: unknown network, no cells -> unknown, exactly one KV put per network+state+day
puts.length = 0;
r = await P({network: 'Nowhere Charge', id: 'q', lat: 30, lon: -90, state: 'LA'}); assert.equal(r.source, 'unknown');
await P({network: 'Nowhere Charge', id: 'q2', lat: 30.1, lon: -90, state: 'LA'});
await P({network: 'Nowhere Charge', id: 'q3', lat: 30.2, lon: -90, state: 'la'});
assert.deepEqual(puts, ['gap:NOWHERE_CHARGE:LA']);
// another isolate (cleared memory) sees today's marker -> no second write
assert.equal(await logGap(env, B(), 'Nowhere Charge', 'LA', now + 1000), false);
assert.equal(puts.length, 1);
const g = await gapsList(env, 7);
assert.deepEqual(g.map(x => [x.network, x.state, x.count]), [['NOWHERE_CHARGE', 'LA', 1]]);
// next day: one more write, count 2; window of 1 day sees only the newest
assert.equal(await logGap(env, B(), 'Nowhere Charge', 'LA', now + 86400000), true);
assert.equal((await gapsList(env, 7, now + 86400000))[0].count, 2);
assert.equal((await gapsList(env, 1, now + 86400000))[0].count, 1);
// matcher: id match without coordinates, latest wins, >180 d dropped
const old = {network: 'X', id: '9', lat: 1, lon: 1, price_kwh: 0.2, paid_at: new Date(now - 200 * 864e5).toISOString()};
const a = {network: 'X', id: '9', lat: 1, lon: 1, price_kwh: 0.3, paid_at: new Date(now - 5 * 864e5).toISOString()};
const b = {network: 'X', id: '8', lat: 1, lon: 1.0001, price_kwh: 0.4, paid_at: new Date(now - 1 * 864e5).toISOString()};
assert.equal(matchReceipt([old, a, b], {network: 'x', id: '9', lat: null, lon: null}, now).price_kwh, 0.3);
assert.equal(matchReceipt([old, a, b], {network: 'X', id: '', lat: 1, lon: 1}, now).price_kwh, 0.4);
assert.equal(matchReceipt([old], {network: 'X', id: '9'}, now), null);
assert.equal(geohash(57.64911, 10.40744, 11), 'u4pruydqqvj');
assert.equal(receiptNote({price_kwh: 0.5, paid_at: '2026-12-26T12:00:00Z'}), 'You paid $0.50 per kWh on Dec 26');

// ---- posted prices (Mac price sources): ingest, ladder, label, ttl, write-on-change ----
{
  const asof = iso.slice(0, 10), mk = (o = {}) => ({network: 'Shell Recharge', lat: 28.4, lon: -81.5, price_kwh: 0.45, idle_fee_text: '$1/min after 10 min', asof, src: 'FLO map', source_url: 'https://x.test/1', ...o});
  puts.length = 0;
  let a = await ingestPosted(env, {posted: 'flo_map', ttl_days: 7, rows: [mk(), mk({network: 'EV Connect', lat: 28.5, price_kwh: 0.42, session_fee: 0.29, idle_fee_text: null}), mk({price_kwh: 9, lat: 1})]});
  assert.equal(a.status, 200); assert.equal(a.body.stored, 2); assert.equal(a.body.rejected, 1); assert.deepEqual(puts, ['posted:idx']);
  // ladder: posted beats afdc site figure + typical, label is exact
  r = await P({network: 'SHELL_RECHARGE', id: 's', lat: 28.40005, lon: -81.5, state: 'FL', afdc: '$0.30 per kWh'});
  assert.equal(r.source, 'posted'); assert.equal(r.price_kwh, 0.45); assert.equal(r.idle_fee, '$1/min after 10 min');
  assert.equal(r.notes, 'Posted $0.45/kWh (FLO map, ' + new Date(asof).toLocaleDateString('en-US', {month: 'short', day: 'numeric', timeZone: 'UTC'}) + ') · idle $1/min after 10 min');
  r = await P({network: 'EV Connect', id: 'e', lat: 28.5, lon: -81.5, state: 'FL'});
  assert.match(r.notes, /^Posted \$0\.42\/kWh \(FLO map, [A-Z][a-z]{2} \d+\) · \$0\.29 session fee$/); assert.equal(r.session_fee, 0.29);
  // other network / 1 km away: not posted
  assert.notEqual((await P({network: 'Blink Network', lat: 28.4, lon: -81.5, state: 'FL'})).source, 'posted');
  assert.notEqual((await P({network: 'Shell Recharge', lat: 28.41, lon: -81.5, state: 'FL'})).source, 'posted');
  // identical re-post = no KV write; changed price = one write
  puts.length = 0;
  a = await ingestPosted(env, {posted: 'flo_map', ttl_days: 7, rows: [mk(), mk({network: 'EV Connect', lat: 28.5, price_kwh: 0.42, session_fee: 0.29, idle_fee_text: null})]});
  assert.equal(a.body.changed, 0); assert.equal(puts.length, 0);
  a = await ingestPosted(env, {posted: 'flo_map', ttl_days: 7, rows: [mk({price_kwh: 0.5})]});
  assert.equal(a.body.changed, 2); assert.equal(puts.length, 1);   // 1 changed + 1 dropped, still ONE put
  // ttl: a row older than ttl_days is rejected at ingest and ignored at read
  assert.equal((await ingestPosted(env, {posted: 'x_old', ttl_days: 7, rows: [mk({asof: '2020-01-01'})]})).status, 400);
  assert.equal(matchPosted(JSON.parse(kv.get('posted:idx')), {network: 'Shell Recharge', lat: 28.4, lon: -81.5}, now + 8 * DAY_MS), null);
  assert.equal((await ingestPosted(env, {posted: 'Bad Name', ttl_days: 7, rows: [mk()]})).status, 400);
  assert.equal((await ingestPosted(env, {posted: 'flo_map', ttl_days: 7, rows: []})).status, 400);
  // precedence: aggregator (dcfc_tracker) never beats flo_map/ohio_nevi, even when its asof is newer; two first-party sources: newest asof wins
  const day = n => new Date(now - n * DAY_MS).toISOString().slice(0, 10), Q = {network: 'Shell Recharge', lat: 28.4, lon: -81.5};
  const ix = (a, b, c) => ({sources: {dcfc_tracker: {ttl_days: 7, rows: [{...mk({asof: day(0), price_kwh: 0.99, src: 'DCFC Tracker'}), network: 'Shell Recharge'}]}, flo_map: {ttl_days: 7, rows: [{...mk({asof: day(1), price_kwh: 0.45}), network: 'Shell Recharge'}]}, ...(c ? {ohio_nevi: {ttl_days: 7, rows: [{...mk({asof: day(0), price_kwh: 0.5, src: 'Ohio NEVI'}), network: 'Shell Recharge'}]}} : {})}});
  assert.equal(matchPosted(ix(), Q, now).src, 'FLO map');
  assert.equal(matchPosted(ix(0, 0, 1), Q, now).src, 'Ohio NEVI');
  assert.equal(matchPosted({sources: {dcfc_tracker: ix().sources.dcfc_tracker}}, Q, now).src, 'DCFC Tracker');
}
// weak live (Blink no DC port; per-minute-only EA) yields to a posted per-kWh row; strong live does not
{
  const row = {price_kwh: 0.29, session_fee: null, idle: null, url: 'https://x.test', asof: '2026-12-28', src: 'DCFC Tracker'};
  const blinkWeak = {source: 'live', price_kwh: 0.19, _weak: true, live: {ports_available: 2, ports_total: 4}};
  const eaMin = {source: 'posted', price_kwh: null, tiers: [{label: 'x', price: 0.37}]};
  const cp = {source: 'live', price_kwh: 0.35, live: {ports_available: 1, ports_total: 2}};
  assert.ok(isWeakLive(blinkWeak)); assert.ok(isWeakLive(eaMin)); assert.ok(!isWeakLive(cp)); assert.ok(!isWeakLive(null));
  assert.ok(!isWeakLive({source: 'live', price_kwh: 0.19, _weak: false}));
  const o = postedOut(row, blinkWeak, true);
  assert.equal(o.source, 'posted'); assert.equal(o.price_kwh, 0.29); assert.deepEqual(o.live, blinkWeak.live);
  assert.match(o.notes, /^Posted \$0\.29\/kWh \(DCFC Tracker, .*\) · live adapter had no DC per-kWh price$/);
  assert.equal(postedOut(row, null, false).notes.includes('live adapter'), false);
}
console.log('coverage_test ok');
