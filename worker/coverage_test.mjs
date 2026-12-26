// node coverage_test.mjs : ladder order, receipt match/ingest/delete, gap once-per-day. No network (fetch is stubbed to fail).
import assert from 'node:assert/strict';
import {priceOne} from './src/price.js';
import {logGap, gapsList, matchReceipt, ingestReceipts, receiptNote, afdcTypical, geohash} from './src/coverage.js';
globalThis.fetch = async () => { throw new Error('offline'); };
const kv = new Map(), meta = new Map(), puts = [];
const env = {TOKENS: {
  get: async k => kv.get(k) ?? null,
  getWithMetadata: async k => ({value: kv.get(k) ?? null, metadata: meta.get(k) ?? null}),
  put: async (k, v, o) => { puts.push(k); kv.set(k, v); if (o && o.metadata) meta.set(k, o.metadata); },
  delete: async k => void kv.delete(k),
  list: async ({prefix}) => ({keys: [...kv.keys()].filter(k => k.startsWith(prefix)).map(name => ({name, metadata: meta.get(name)})), list_complete: true})}};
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
console.log('coverage_test ok');
