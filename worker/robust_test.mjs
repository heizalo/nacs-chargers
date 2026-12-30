import assert from 'node:assert/strict';
import {refreshChain, seedTokens, alertApply, healthDegraded, selftest, matchSessions, applyHistory, curvesFrom, getCurves, history, withHistory, resetHistory} from './src/robust.js';
const kv = new Map(), env = {TOKENS: {get: async k => kv.get(k) ?? null, put: async (k, v) => void kv.set(k, v),
  list: async ({prefix}) => ({keys: [...kv.keys()].filter(k => k.startsWith(prefix)).map(name => ({name, metadata: JSON.parse(kv.get(name)).meta})), list_complete: true})}};
const J = k => JSON.parse(kv.get(k)), put = (k, v) => kv.set(k, JSON.stringify(v));
const cfg = {auth: 'x', client_id: 'cid'}, NOW = 1.8e12;
const resp = (status, j) => ({ok: status < 300, status, json: async () => j});

// --- token chain: primary ok -> backup written, meta reset
put('tokens', {access_token: 'A0', refresh_token: 'R0', expires_at: 1});
let used = [];
const fx = map => async (u, o) => { const rt = o.body.get('refresh_token'); used.push(rt); return map[rt] || resp(400, {error: 'invalid_grant'}); };
let n = await refreshChain(env, J('tokens'), cfg, fx({R0: resp(200, {access_token: 'A1', refresh_token: 'R1', expires_in: 100})}), NOW);
assert.equal(n.refresh_token, 'R1'); assert.equal(J('tokens_backup').refresh_token, 'R0'); assert.equal(J('tokens_meta').refreshed_at, NOW); assert.equal(J('tokens_meta').fail_count, 0);
assert.equal(n.expires_at, NOW + 100000);
// --- primary invalid_grant -> retry once with backup, success
put('tokens', {access_token: 'A1', refresh_token: 'R1', expires_at: 1}); put('tokens_backup', {refresh_token: 'R0b', ts: 1}); used = [];
n = await refreshChain(env, J('tokens'), cfg, fx({R0b: resp(200, {access_token: 'A2', refresh_token: 'R2'})}), NOW);
assert.deepEqual(used, ['R1', 'R0b']); assert.equal(J('tokens').refresh_token, 'R2');
// --- both fail -> throws, fail_count++, alert set; exactly 2 attempts
put('tokens_backup', {refresh_token: 'R0c', ts: 1}); used = [];
await assert.rejects(refreshChain(env, J('tokens'), cfg, fx({}), NOW), /refresh failed 400/);
assert.deepEqual(used, ['R2', 'R0c']); assert.equal(J('tokens_meta').fail_count, 1); assert.deepEqual(J('alert:last').failed, ['token']);
assert.ok(!JSON.stringify(J('alert:last')).includes('R2'));
// --- 429 / 408 do NOT use the backup
used = [];
await assert.rejects(refreshChain(env, J('tokens'), cfg, fx({R2: resp(429, {})}), NOW), /429/); assert.deepEqual(used, ['R2']); assert.equal(J('tokens_meta').fail_count, 2);
// --- success clears the token alert
await refreshChain(env, J('tokens'), cfg, fx({R2: resp(200, {access_token: 'A3'})}), NOW);
assert.deepEqual(J('alert:last').failed, []); assert.equal(J('tokens').refresh_token, 'R2'); // refresh_token omitted in reply -> keep

// --- seed_tokens validation + replace + backup
assert.equal((await seedTokens(env, {access_token: 'short'}, NOW)).status, 400);
assert.equal((await seedTokens(env, {access_token: 'a'.repeat(30), refresh_token: 'r'.repeat(20), expires_at: 5}, NOW)).status, 400); // past
const sd = await seedTokens(env, {access_token: 'a'.repeat(30), refresh_token: 'r'.repeat(20), expires_at: NOW / 1000 + 3600}, NOW);
assert.equal(sd.status, 200); assert.equal(J('tokens').refresh_token, 'r'.repeat(20)); assert.equal(J('tokens_backup').refresh_token, 'R2'); assert.equal(J('tokens_meta').via, 'seed');
assert.ok(!JSON.stringify(sd.body).includes('rrrr'));

// --- alert transitions
kv.delete('alert:last');
await alertApply(env, ['prices'], ['prices', 'status'], NOW); assert.deepEqual(J('alert:last').failed, ['prices']);
await alertApply(env, ['cron'], ['cron'], NOW + 1); assert.deepEqual(J('alert:last').failed.sort(), ['cron', 'prices']);
const ts1 = J('alert:last').ts; await alertApply(env, ['cron'], ['cron'], NOW + 99); assert.equal(J('alert:last').ts, ts1); // unchanged -> no rewrite
await alertApply(env, [], ['prices', 'cron'], NOW + 5); assert.deepEqual(J('alert:last').failed, []);
// health degraded: alert, or cron overdue > 30 min
put('log:state', {next_poll_ts: NOW}); assert.equal(await healthDegraded(env, NOW + 29 * 60000), false); assert.equal(await healthDegraded(env, NOW + 31 * 60000), true);
await alertApply(env, ['kv'], ['kv'], NOW); assert.equal(await healthDegraded(env, NOW), true); await alertApply(env, [], ['kv'], NOW);

// --- selftest: all good (light, no Tesla call), then failing price/cron, full path uses cache before vcheck
const goodPrice = async () => ({price_kwh: 0.4, source: 'live', status: {state: 'online', source: 'chargepoint'}});
let vcalls = 0; const vcheck = async () => (vcalls++, 200);
put('log:state', {next_poll_ts: NOW + 600000}); put('tokens_meta', {refreshed_at: NOW, fail_count: 0});
let r = await selftest(env, {light: true, vcheck, price: goodPrice}, NOW);
assert.equal(r.ok, true); assert.deepEqual(r.checks.map(c => c.name), ['kv', 'token', 'cron', 'prices', 'status', 'version']); assert.equal(vcalls, 0); assert.equal(r.token_ok, true);
r = await selftest(env, {light: false, vcheck, price: goodPrice}, NOW); assert.equal(vcalls, 1); // no car_cache -> one cheap call
put('car_cache', {ts: NOW - 3600000, data: {}}); r = await selftest(env, {light: false, vcheck, price: goodPrice}, NOW); assert.equal(vcalls, 1); // cache < 3h proves token
put('car_cache', {ts: NOW - 4 * 3600000, data: {}}); await selftest(env, {light: false, vcheck: async () => 401, price: goodPrice}, NOW);
assert.deepEqual(J('alert:last').failed, ['token']);
put('log:state', {next_poll_ts: NOW - 40 * 60000});
r = await selftest(env, {light: true, vcheck, price: async () => ({price_kwh: null, status: {state: 'unknown'}})}, NOW);
assert.equal(r.ok, false); assert.deepEqual(r.checks.filter(c => !c.ok).map(c => c.name), ['cron', 'prices', 'status']);
assert.deepEqual(J('alert:last').failed.sort(), ['cron', 'prices', 'status']); // light run re-checks token (ok) -> cleared
r = await selftest(env, {light: true, vcheck, price: goodPrice}, NOW - 50 * 60000 + 0); // recovery
assert.deepEqual(J('alert:last').failed, []);

// --- session <-> station matching (150 m) + trust rule
const idx = [[28.5000, -81.3000, NOW - 10 * 86400000, 40, 150], [28.5001, -81.3000, NOW - 2 * 86400000, 22.5, 120], [29.0, -81.0, NOW, 5, 50]];
let m = matchSessions(idx, 28.5002, -81.3001); // ~25 m
assert.deepEqual(m, {count: 2, last_ts: NOW - 2 * 86400000, last_kwh: 22.5, last_max_kw: 120});
assert.equal(matchSessions(idx, 28.5020, -81.3000), null); // ~222 m
assert.equal(matchSessions(idx, null, null), null);
let st = applyHistory({state: 'unknown', source: null, trusted: false, reason: 'no live source'}, m, NOW);
assert.equal(st.trusted, true); assert.match(st.reason, /^you-charged-here \d{4}-\d\d-\d\d$/);
st = applyHistory({state: 'unknown', source: 'chargepoint', trusted: false, reason: 'live-unknown'}, m, NOW); assert.equal(st.trusted, true); assert.match(st.reason, /; live-unknown$/);
st = applyHistory({state: 'offline', source: 'chargepoint', trusted: false, reason: 'live-offline'}, m, NOW); assert.equal(st.trusted, false); assert.ok(st.used_by_you);
st = applyHistory({state: 'unknown', trusted: false, reason: 'x'}, {...m, last_ts: NOW - 181 * 86400000}, NOW); assert.equal(st.trusted, false);
st = applyHistory({state: 'online', trusted: true, reason: 'live-available'}, m, NOW); assert.equal(st.reason, 'live-available');
assert.equal(applyHistory({state: 'unknown', trusted: false}, null, NOW).used_by_you, null);
// index from KV (closed, >= 1 kWh only) + network learning
for (const k of [...kv.keys()]) if (k.startsWith('log:')) kv.delete(k);
const S = (ts, o) => put('log:session:' + ts, {meta: {start_ts: ts, end_ts: ts + 1, lat: 28.5, lon: -81.3, kwh_added: 30, max_kw: 100, ...o}, lat: 28.5, lon: -81.3, samples: o.samples, network: o.network});
S(1, {}); S(2, {end_ts: null}); S(3, {kwh_added: 0.2});
resetHistory(); const h = await history(env, NOW); assert.equal(h.idx.length, 1); assert.deepEqual(h.idx[0], [28.5, -81.3, 2, 30, 100]);
const s2 = await withHistory(env, {state: 'unknown', trusted: false, reason: ''}, {lat: 28.5001, lon: -81.3, network: 'EVgo'}, 2 + 86400000);
assert.equal(s2.used_by_you.count, 1); assert.equal(s2.trusted, true); assert.deepEqual(J('log:netmap'), [[28.5001, -81.3, 'EVgo']]);

// --- curves: 5% buckets, medians, per network
const smp = (pairs) => pairs.map(([soc, kw], i) => [i, soc, kw]);
const c = curvesFrom([
  {network: 'IONNA', samples: smp([[10, 100], [12, 120], [14, 140], [20, 90], [0, 0]])},
  {network: 'IONNA', samples: smp([[11, 80], [21, 70]])},
  {network: null, samples: smp([[50, 60]])},
  {network: 'EVgo', samples: smp([[50, 0]])}]); // no kW>0 -> omitted
assert.deepEqual(c.IONNA.buckets, [{soc_lo: 10, kw_median: 110, n: 4}, {soc_lo: 20, kw_median: 80, n: 2}]); assert.equal(c.IONNA.sessions, 2);
assert.deepEqual(c.unknown, {buckets: [{soc_lo: 50, kw_median: 60, n: 1}], sessions: 1}); assert.ok(!c.EVgo);
// getCurves: reads netmap for unnamed sessions, caches 1 h
for (const k of [...kv.keys()]) if (k.startsWith('log:')) kv.delete(k);
S(10, {samples: smp([[30, 50], [31, 70]])}); put('log:netmap', [[28.5, -81.3, 'EVgo']]);
let g = await getCurves(env, NOW); assert.equal(g.cached, false); assert.equal(g.curves.EVgo.buckets[0].kw_median, 60);
S(11, {samples: smp([[30, 500]])}); g = await getCurves(env, NOW + 1000); assert.equal(g.cached, true); assert.equal(g.curves.EVgo.sessions, 1);
g = await getCurves(env, NOW + 3600001); assert.equal(g.cached, false); assert.equal(g.curves.EVgo.sessions, 2);
// KV write diet: counting fake KV
{
  const {priceOne} = await import('./src/price.js');
  let puts = 0, fetches = 0; const m = new Map();
  const e = {TOKENS: {get: async k => m.get(k) ?? null, put: async (k, v) => (puts++, void m.set(k, v)), list: async () => ({keys: [], list_complete: true})}};
  const realFetch = globalThis.fetch, realNow = Date.now;
  globalThis.fetch = async () => (fetches++, {ok: true, status: 200, json: async () => ({stationPrice: {}, openCloseStatus: 'open', stationStatusV2: 'available', portsInfo: {ports: [{statusV2: 'available', level: 3}]}, latitude: 1, longitude: 2})});
  const q = {network: 'ChargePoint', id: '20419431'};
  await priceOne(e, q, {n: 44}); const first = puts; assert.ok(first >= 1 && fetches === 1);
  await priceOne(e, q, {n: 44}); assert.equal(puts, first);          // repeated identical fetch: no further put
  // entry still in KV but stale (_t old) -> refetch, identical payload (ignoring _t) -> still no put
  Date.now = () => realNow() + 5 * 60000; await priceOne(e, q, {n: 44}); assert.equal(puts, first); assert.equal(fetches, 2);
  // self-test probe (ro) never writes, even on an empty cache
  m.clear(); puts = 0; Date.now = realNow; await priceOne(e, {network: 'ChargePoint', id: '99999999'}, {n: 44, ro: true}); assert.equal(puts, 0);
  globalThis.fetch = realFetch; Date.now = realNow;
  // light selftest with unchanged state/alert: 0 puts, kv_writes reported
  m.clear(); m.set('tokens', JSON.stringify({refresh_token: 'r'})); m.set('log:state', JSON.stringify({next_poll_ts: NOW + 60000})); m.set('alert:last', JSON.stringify({ts: 1, failed: []}));
  puts = 0; const r = await selftest(e, {light: true, price: goodPrice, kvw: () => ({this_request: puts})}, NOW);
  assert.equal(puts, 0); assert.equal(r.kv_writes.this_request, 0); assert.equal(r.ok, true);
  // countKV counts puts only
  const {countKV} = await import('./src/robust.js'); const c = {n: 0}, ce = countKV(e, c);
  await ce.TOKENS.get('x'); await ce.TOKENS.put('x', '1'); await ce.TOKENS.put('y', '1'); assert.equal(c.n, 2);
}
{ // putIfChanged: write only on change
  const {putIfChanged} = await import('./src/robust.js'); let n = 0; const m = new Map(), e = {TOKENS: {get: async k => m.get(k) ?? null, put: async (k, v) => { n++; m.set(k, v); }}};
  assert.equal(await putIfChanged(e, 'p', true), true); assert.equal(await putIfChanged(e, 'p', true), false); assert.equal(await putIfChanged(e, 'p', false), true); assert.equal(n, 2);
}
console.log('robust_test OK');
