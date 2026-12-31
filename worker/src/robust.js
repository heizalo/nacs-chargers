// Robustness helpers: token-chain protection, alert state, self-test, trust-from-history, charge curves.
// Pure logic + KV (binding TOKENS); tested in ../robust_test.mjs. Never logs or returns token values.
import {listAll, median} from './sessions.js';

export const VERSION = '2026-12-21-robust1';
const DAY = 86400000, H3 = 3 * 3600000, HIST_TTL = 10 * 60000, CURVE_TTL = 3600000, MATCH_M = 150, TRUST_DAYS = 180, CRON_LATE = 30 * 60000;
const jget = async (env, k) => JSON.parse((await env.TOKENS.get(k)) || 'null');
const jput = (env, k, v) => env.TOKENS.put(k, JSON.stringify(v));

// Wrap the KV binding so every put in this request/cron run is counted (c.n). Only TOKENS is wrapped.
// Write only when the stored string differs (KV free tier: 1,000 writes/day). Costs one read, saves a write.
export const putIfChanged = async (env, k, v) => { const s = String(v); if ((await env.TOKENS.get(k)) === s) return false; await env.TOKENS.put(k, s); return true; };
// Per-prefix write counter (this isolate), flushed to KV `kvstats:<UTC day>` at most once per 10 min; /kvstats = flushed + unflushed.
const kvDelta = {}, isolateT0 = Date.now(); let lastFlush = isolateT0;
const prefixOf = k => String(k).split(':').slice(0, 2).join(':');
export const statsDelta = () => ({...kvDelta});
export async function flushStats(env, now = Date.now()) {
  if (now - lastFlush < 600000 || !Object.keys(kvDelta).length) return false;
  lastFlush = now;
  const d = {...kvDelta}; for (const k in d) delete kvDelta[k];
  const key = 'kvstats:' + new Date(now).toISOString().slice(0, 10), cur = await jget(env, key) || {};
  for (const k in d) cur[k] = (cur[k] || 0) + d[k];
  cur.kvstats = (cur.kvstats || 0) + 1; // this write
  await env.TOKENS.put(key, JSON.stringify(cur), {expirationTtl: 3 * 86400});
  return true;
}
export async function kvStats(env, now = Date.now()) {
  const day = new Date(now).toISOString().slice(0, 10), by = await jget(env, 'kvstats:' + day) || {};
  for (const [k, n] of Object.entries(kvDelta)) by[k] = (by[k] || 0) + n;
  return {day, writes: Object.values(by).reduce((a, b) => a + b, 0), by_prefix: by, note: 'writes made by this Worker; per-isolate counters flush to KV every 10 min'};
}
export const countKV = (env, c) => ({...env, TOKENS: {get: (...a) => env.TOKENS.get(...a), list: (...a) => env.TOKENS.list(...a), getWithMetadata: (...a) => env.TOKENS.getWithMetadata(...a),
  delete: (...a) => env.TOKENS.delete(...a), put: (k, ...a) => { c.n++; const p = prefixOf(k); kvDelta[p] = (kvDelta[p] || 0) + 1; console.log('kvput ' + p); return env.TOKENS.put(k, ...a); }}});

export function hav(a1, o1, a2, o2) {
  const R = 6371000, t = Math.PI / 180, dA = (a2 - a1) * t, dO = (o2 - o1) * t;
  const x = Math.sin(dA / 2) ** 2 + Math.cos(a1 * t) * Math.cos(a2 * t) * Math.sin(dO / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}

// ---- alert state: alert:last {ts, failed:[names]}; degraded = failed non-empty (or cron overdue, see healthDegraded) ----
// checked = names this caller is authoritative for: they are replaced by `failed`, other names are kept.
export async function alertApply(env, failed, checked, now = Date.now()) {
  const prev = (await jget(env, 'alert:last')) || {ts: 0, failed: []};
  const next = prev.failed.filter(n => !checked.includes(n)).concat(failed);
  if (next.slice().sort().join() === prev.failed.slice().sort().join()) return prev; // write only on change (KV write quota)
  const v = {ts: now, failed: next};
  await jput(env, 'alert:last', v);
  return v;
}
export async function healthDegraded(env, now = Date.now()) {
  try {
    const a = await jget(env, 'alert:last'), st = await jget(env, 'log:state');
    return !!(a && a.failed.length) || !!(st && st.next_poll_ts && now - st.next_poll_ts > CRON_LATE);
  } catch { return true; }
}

// ---- token chain ----
// Refresh with one-generation backup. Retries ONCE with tokens_backup only on 400/401 (invalid_grant); never on 408/429/5xx.
export async function refreshChain(env, t, cfg, doFetch = fetch, now = Date.now()) {
  const attempt = async rt => {
    const r = await doFetch(cfg.auth, {method: 'POST', headers: {'Content-Type': 'application/x-www-form-urlencoded'},
      body: new URLSearchParams({grant_type: 'refresh_token', client_id: cfg.client_id, refresh_token: rt})});
    const j = await r.json().catch(() => ({}));
    return {ok: r.ok && !!j.access_token, status: r.status, j};
  };
  let a = await attempt(t.refresh_token);
  if (!a.ok && (a.status === 400 || a.status === 401)) {
    const b = await jget(env, 'tokens_backup');
    if (b && b.refresh_token && b.refresh_token !== t.refresh_token) a = await attempt(b.refresh_token);
  }
  if (!a.ok) {
    const m = (await jget(env, 'tokens_meta')) || {};
    await jput(env, 'tokens_meta', {...m, fail_count: (m.fail_count || 0) + 1});
    await alertApply(env, ['token'], ['token'], now);
    throw new Error('refresh failed ' + a.status + ': ' + JSON.stringify({error: a.j.error, d: String(a.j.error_description || '').slice(0, 120)}));
  }
  const n = {access_token: a.j.access_token, refresh_token: a.j.refresh_token || t.refresh_token, expires_at: now + (a.j.expires_in || 28800) * 1000};
  await jput(env, 'tokens_backup', {...t, ts: now});          // one generation back
  await jput(env, 'tokens', n);                                 // persist BEFORE use (refresh token is single-use)
  await jput(env, 'tokens_meta', {refreshed_at: now, fail_count: 0});
  await alertApply(env, [], ['token'], now);
  return n;
}
// POST /admin/seed_tokens body -> {status, body}. Replaces KV tokens; previous blob becomes the backup.
export async function seedTokens(env, b, now = Date.now()) {
  let {access_token: at, refresh_token: rt, expires_at: ex} = b || {};
  if (typeof at !== 'string' || at.length < 20 || typeof rt !== 'string' || rt.length < 10 || typeof ex !== 'number' || !isFinite(ex))
    return {status: 400, body: {ok: false, error: 'need access_token, refresh_token (strings) and expires_at (number)'}};
  if (ex < 1e11) ex *= 1000; // seconds -> ms
  if (ex < now) return {status: 400, body: {ok: false, error: 'expires_at is in the past'}};
  const old = await jget(env, 'tokens');
  if (old && old.refresh_token) await jput(env, 'tokens_backup', {...old, ts: now});
  await jput(env, 'tokens', {access_token: at, refresh_token: rt, expires_at: ex});
  await jput(env, 'tokens_meta', {refreshed_at: now, fail_count: 0, via: 'seed'});
  await alertApply(env, [], ['token'], now);
  return {status: 200, body: {ok: true, expires_at: ex}};
}

// ---- self-test ----
// deps: {light, vcheck: () => http status of a cheap Tesla call, price: () => priceOne result (with .status), version}
export async function selftest(env, deps, now = Date.now()) {
  const checks = [], add = (name, ok, detail) => checks.push({name, ok: !!ok, detail: String(detail)});
  const safe = async (name, f) => { try { await f(); } catch (e) { add(name, false, 'error: ' + String(e.message || e).slice(0, 120)); } };
  let token_ok = false, token_refreshed_at = null;
  await safe('kv', async () => { await env.TOKENS.get('log:state'); add('kv', true, 'reachable'); });
  await safe('token', async () => {
    const t = await jget(env, 'tokens'), m = (await jget(env, 'tokens_meta')) || {};
    token_refreshed_at = m.refreshed_at ? new Date(m.refreshed_at).toISOString() : null;
    if (!t || !t.refresh_token) return add('token', false, 'no tokens in KV');
    if (m.fail_count > 0) return add('token', false, 'refresh fail_count=' + m.fail_count);
    if (deps.light) { token_ok = true; return add('token', true, 'tokens present, no refresh failures (light: no Tesla call)'); }
    const cc = await jget(env, 'car_cache');
    if (cc && cc.ts && now - cc.ts < H3) { token_ok = true; return add('token', true, 'car_cache age ' + Math.round((now - cc.ts) / 60000) + ' min < 180 (no Tesla call)'); }
    const s = await deps.vcheck();
    token_ok = s === 200; add('token', token_ok, 'GET vehicle (state) http ' + s);
  });
  await safe('cron', async () => {
    const st = await jget(env, 'log:state');
    if (!st || !st.next_poll_ts) return add('cron', false, 'no log:state next_poll_ts');
    const late = Math.round((now - st.next_poll_ts) / 60000);
    add('cron', late <= 30, 'next_poll ' + (late > 0 ? late + ' min overdue' : -late + ' min ahead'));
  });
  let p = null;
  try { p = await deps.price(); } catch (e) { p = {err: String(e.message || e).slice(0, 100)}; }
  add('prices', p && typeof p.price_kwh === 'number', p && p.err ? p.err : 'ChargePoint 20419431 price_kwh=' + (p && p.price_kwh) + ' source=' + (p && p.source));
  const sd = p && p.status;
  add('status', sd && sd.state && sd.state !== 'unknown', sd ? 'state=' + sd.state + ' source=' + sd.source : 'no status');
  add('version', true, deps.version || VERSION);
  const failed = checks.filter(c => !c.ok).map(c => c.name);
  await alertApply(env, failed, ['kv', 'token', 'cron', 'prices', 'status'], now).catch(() => {});
  return {ok: !failed.length, checks, token_ok, token_refreshed_at, ts: now, kv_writes: deps.kvw ? deps.kvw() : undefined};
}

// ---- trust from own history ----
// idx entries: [lat, lon, end_ts, kwh, max_kw]. Returns used_by_you or null.
export function matchSessions(idx, lat, lon) {
  if (lat == null || lon == null) return null;
  let n = 0, last = null;
  for (const e of idx) if (hav(lat, lon, e[0], e[1]) <= MATCH_M) { n++; if (!last || e[2] > last[2]) last = e; }
  return n ? {count: n, last_ts: last[2], last_kwh: last[3], last_max_kw: last[4]} : null;
}
// Apply trust rule to a status object (mutates + returns it).
export function applyHistory(status, used, now = Date.now()) {
  status.used_by_you = used;
  if (used && now - used.last_ts <= TRUST_DAYS * DAY && status.state !== 'offline' && !status.trusted) {
    status.trusted = true;
    status.reason = 'you-charged-here ' + new Date(used.last_ts).toISOString().slice(0, 10) + (status.source ? '; ' + status.reason : '');
  }
  return status;
}
// Closed sessions only, >= 1 kWh, with a position. One KV list (metadata) per 10 min per isolate.
let hist = null, histP = null;
export function resetHistory() { hist = null; histP = null; }
export async function history(env, now = Date.now()) {
  if (hist && now - hist.t < HIST_TTL) return hist.v;
  if (histP) return histP;
  histP = (async () => {
    const kv = await jget(env, 'log:sessions_index'), nets = (await jget(env, 'log:netmap')) || [];
    let idx;
    if (kv && now - kv.ts < HIST_TTL) idx = kv.idx;
    else {
      idx = (await listAll(env, 'log:session:')).map(k => k.metadata).filter(m => m && m.end_ts && m.lat != null && m.lon != null && m.kwh_added >= 1)
        .map(m => [m.lat, m.lon, m.end_ts, m.kwh_added, m.max_kw]);
      if (!kv || JSON.stringify(kv.idx) !== JSON.stringify(idx)) await jput(env, 'log:sessions_index', {ts: now, idx}); // unchanged index: no write (quota)
    }
    hist = {t: now, v: {idx, nets}};
    return hist.v;
  })().catch(() => ({idx: [], nets: []}));
  try { return await histP; } finally { histP = null; }
}
export const netAt = (nets, lat, lon) => { const m = nets.find(x => hav(lat, lon, x[0], x[1]) <= MATCH_M); return m ? m[2] : null; };
// Remember a station's network name near a session so charge curves can group by network (cap 200 places).
async function learnNetwork(env, h, lat, lon, network) {
  if (!network || netAt(h.nets, lat, lon)) return;
  h.nets = [...h.nets, [lat, lon, String(network).trim().slice(0, 40)]].slice(-200);
  await jput(env, 'log:netmap', h.nets);
}
// Used by statusOne: loads history once per request batch (memory), applies the rule.
export async function withHistory(env, status, q, now = Date.now()) {
  try {
    const h = await history(env, now), used = matchSessions(h.idx, q.lat, q.lon);
    if (used) await learnNetwork(env, h, q.lat, q.lon, q.network);
    return applyHistory(status, used, now);
  } catch { status.used_by_you = null; return status; }
}
// Network of the station nearest a point from learned places and cached IONNA/Blink price indexes (null if unknown).
export async function networkAt(env, lat, lon) {
  if (lat == null || lon == null) return 'unknown';
  try {
    const n = netAt((await jget(env, 'log:netmap')) || [], lat, lon); if (n) return n;
    const io = await jget(env, 'price:idx:ionna');
    if (io && (io.sites || []).some(s => hav(lat, lon, s.lat, s.lon) <= MATCH_M)) return 'IONNA';
    const bl = await jget(env, 'price:idx:blink');
    if (bl && (bl.sites || []).some(s => Math.abs(s[1] - lat) < 0.003 && Math.abs(s[2] - lon) < 0.004 && hav(lat, lon, s[1], s[2]) <= MATCH_M)) return 'Blink Network';
  } catch {}
  return 'unknown';
}

// ---- charge curves ----
// sessions: [{network, samples:[[ts, soc, kw]]}] -> {network: {buckets:[{soc_lo, kw_median, n}], sessions}}; 5% buckets, median only.
export function curvesFrom(sessions) {
  const acc = {};
  for (const s of sessions) {
    const net = s.network || 'unknown', a = acc[net] || (acc[net] = {b: {}, sessions: 0});
    let used = false;
    for (const [, soc, kw] of s.samples || []) {
      if (typeof soc !== 'number' || typeof kw !== 'number' || !(kw > 0)) continue;
      (a.b[Math.floor(soc / 5) * 5] ||= []).push(kw); used = true;
    }
    if (used) a.sessions++;
  }
  const out = {};
  for (const [net, a] of Object.entries(acc)) {
    if (!a.sessions) continue;
    out[net] = {buckets: Object.keys(a.b).map(Number).sort((x, y) => x - y).map(lo => ({soc_lo: lo, kw_median: Math.round(median(a.b[lo]) * 10) / 10, n: a.b[lo].length})), sessions: a.sessions};
  }
  return out;
}
// 1 h KV cache. Reads at most the 35 newest closed sessions (free plan: 50 subrequests per invocation).
export async function getCurves(env, now = Date.now()) {
  const c = await jget(env, 'log:curves');
  if (c && now - c.ts < CURVE_TTL) return {curves: c.data, cached: true, ts: c.ts};
  const nets = (await jget(env, 'log:netmap')) || [];
  const keys = (await listAll(env, 'log:session:')).filter(k => k.metadata && k.metadata.end_ts).slice(-35);
  const ss = [];
  for (const k of keys) {
    const v = await jget(env, k.name);
    if (v) ss.push({network: (v.network && v.network !== 'unknown' ? v.network : null) || netAt(nets, v.lat, v.lon) || 'unknown', samples: v.samples});
  }
  const data = curvesFrom(ss);
  await jput(env, 'log:curves', {ts: now, data});
  return {curves: data, cached: false, ts: now};
}
