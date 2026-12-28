// Price-coverage loop: gap logger, AFDC state-typical lookup, receipt ingest/match. See spikes/charger_pricing.md.
// KV write budget: gaps = <=1 put per network+state per UTC day (via per-isolate set + check-then-write);
// receipts = only on the PIN-gated ingest call (rows + 1 index put). /prices only READS the receipt index (60 s memory cache).
import TYPICAL from './state_typical.json' with {type: 'json'};
import {hav} from './robust.js';

const DAY = 86400000, GAP_KEEP_DAYS = 14, RCPT_DAYS = 180, RCPT_IDX = 'receipt:idx';
const nk = n => String(n || '').toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40) || 'NONE';
const stk = s => /^[A-Za-z]{2}$/.test(String(s || '')) ? String(s).toUpperCase() : '??';
const dayOf = t => new Date(t).toISOString().slice(0, 10);

// ---- (1) gap logger ----
const seen = new Set();   // `NET:ST:DAY` already recorded by this isolate
export async function logGap(env, budget, network, state, now = Date.now()) {
  if (budget.ro || budget.n < 2) return false;   // never persist self-test probes; skip when subrequest budget is nearly gone
  const day = dayOf(now), mk = nk(network) + ':' + stk(state) + ':' + day;
  if (seen.has(mk)) return false;
  if (seen.size > 5000) seen.clear();
  seen.add(mk);
  try {
    const key = 'gap:' + nk(network) + ':' + stk(state);
    budget.n--;
    const cur = await env.TOKENS.getWithMetadata(key);
    const d = Object.assign({}, cur && cur.metadata && cur.metadata.d);
    if (d[day]) return false;   // another isolate already wrote today
    for (const k of Object.keys(d)) if (k < dayOf(now - GAP_KEEP_DAYS * DAY)) delete d[k];
    d[day] = 1;
    budget.n--;
    await env.TOKENS.put(key, '1', {metadata: {d, last: new Date(now).toISOString()}, expirationTtl: GAP_KEEP_DAYS * 86400});
    return true;
  } catch { seen.delete(mk); return false; }
}
// One list() call returns metadata too, so no per-key reads. count = days in the window the gap was seen (writes are once/day).
export async function gapsList(env, days, now = Date.now()) {
  const cut = dayOf(now - (days - 1) * DAY), out = [];
  let cursor;
  for (let i = 0; i < 5; i++) {
    const r = await env.TOKENS.list({prefix: 'gap:', cursor});
    for (const k of r.keys) {
      const [, network, state] = k.name.split(':');
      const n = Object.keys((k.metadata && k.metadata.d) || {}).filter(x => x >= cut).length;
      if (n) out.push({network, state, count: n, last_seen: k.metadata.last});
    }
    if (r.list_complete) break;
    cursor = r.cursor;
  }
  return out.sort((a, b) => b.count - a.count || String(b.last_seen).localeCompare(String(a.last_seen)));
}

// ---- (2) AFDC state-level typical (worker/src/state_typical.json, built by spikes/pricing/build_state_typical.py) ----
const TYP_IDX = new Map(Object.keys(TYPICAL).map(k => [nk(k), TYPICAL[k]]));
// -> {price, n, scope:'state'|'national', state} or null. Only cells with n>=3 exist in the table.
export function afdcTypical(network, state, table = TYP_IDX) {
  const net = table.get(nk(network));
  if (!net) return null;
  const st = stk(state);
  if (net[st]) return {price: net[st].median, n: net[st].n, scope: 'state', state: st};
  if (net['*']) return {price: net['*'].median, n: net['*'].n, scope: 'national', state: null};
  return null;
}

// ---- (3) receipts ----
const B32 = '0123456789bcdefghjkmnpqrstuvwxyz';
export function geohash(lat, lon, len = 6) {
  let la = [-90, 90], lo = [-180, 180], h = '', bit = 0, ch = 0, even = true;
  while (h.length < len) {
    const r = even ? lo : la, v = even ? lon : lat, mid = (r[0] + r[1]) / 2;
    if (v >= mid) { ch = ch * 2 + 1; r[0] = mid; } else { ch = ch * 2; r[1] = mid; }
    even = !even;
    if (++bit === 5) { h += B32[ch]; bit = 0; ch = 0; }
  }
  return h;
}
const rkey = (network, lat, lon) => 'receipt:' + nk(network) + ':' + geohash(lat, lon);
const fresh = (r, now) => Date.parse(r.paid_at) >= now - RCPT_DAYS * DAY;

// Pure matcher: same network AND (same id OR within 150 m); latest paid_at wins. sameNet(a,b) lets price.js use classify().
export function matchReceipt(idx, q, now, sameNet = (a, b) => nk(a) === nk(b)) {
  let best = null;
  for (const r of idx || []) {
    if (!fresh(r, now) || !sameNet(r.network, q.network)) continue;
    const byId = q.id && r.id != null && String(r.id) === String(q.id);
    const near = q.lat != null && q.lon != null && hav(q.lat, q.lon, r.lat, r.lon) <= 150;
    if ((byId || near) && (!best || Date.parse(r.paid_at) > Date.parse(best.paid_at))) best = r;
  }
  return best;
}
export const receiptNote = r => 'You paid $' + r.price_kwh.toFixed(2) + ' per kWh on ' +
  new Date(r.paid_at).toLocaleDateString('en-US', {month: 'short', day: 'numeric', timeZone: 'UTC'});

let idxMem = null;   // {t, v}
export async function findReceipt(env, budget, q, sameNet, now = Date.now()) {
  if (!idxMem || now - idxMem.t > 60000) {
    if (budget.n <= 0) return null;
    budget.n--;
    try { idxMem = {t: now, v: JSON.parse((await env.TOKENS.get(RCPT_IDX)) || '[]')}; } catch { return null; }
  }
  return matchReceipt(idxMem.v, q, now, sameNet);
}

// rows: [{network,id?,lat,lon,price_kwh,kwh?,total?,paid_at,source:'receipt',source_url?}]; price_kwh:null deletes that network+geohash6 cell.
export async function ingestReceipts(env, rows, now = Date.now()) {
  if (!Array.isArray(rows) || !rows.length || rows.length > 100) return {status: 400, body: {ok: false, error: 'array of 1-100 rows required'}};
  let idx = JSON.parse((await env.TOKENS.get(RCPT_IDX)) || '[]');
  const before = JSON.stringify(idx), rejected = [];
  let stored = 0, deleted = 0;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i] || {}, bad = e => rejected.push({i, error: e});
    const lat = Number(r.lat), lon = Number(r.lon);
    if (!r.network || typeof r.network !== 'string') { bad('network required'); continue; }
    if (!isFinite(lat) || !isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) { bad('lat/lon required'); continue; }
    const key = rkey(r.network, lat, lon), cell = x => rkey(x.network, x.lat, x.lon) === key;
    if (r.price_kwh === null) {   // delete
      await env.TOKENS.delete(key);
      idx = idx.filter(x => !cell(x)); deleted++; continue;
    }
    const p = Number(r.price_kwh), t = Date.parse(r.paid_at);
    if (r.source !== 'receipt') { bad("source must be 'receipt'"); continue; }
    if (!(p > 0 && p <= 5)) { bad('price_kwh must be 0-5 or null'); continue; }
    if (!isFinite(t) || t > now + 36e5 * 36 || t < now - RCPT_DAYS * DAY) { bad('paid_at invalid or older than 180 days'); continue; }
    const old = idx.find(cell);
    if (old && Date.parse(old.paid_at) > t) { bad('newer receipt already stored'); continue; }
    const v = {network: r.network.slice(0, 60), id: r.id == null ? null : String(r.id).slice(0, 60), lat, lon, price_kwh: Math.round(p * 1000) / 1000,
      kwh: r.kwh == null ? null : Number(r.kwh) || null, total: r.total == null ? null : Number(r.total) || null, paid_at: new Date(t).toISOString(),
      source_url: typeof r.source_url === 'string' ? r.source_url.slice(0, 300) : null};
    await env.TOKENS.put(key, JSON.stringify(v), {expirationTtl: Math.max(60, Math.round((t + RCPT_DAYS * DAY - now) / 1000))});
    idx = idx.filter(x => !cell(x)).concat(v); stored++;
  }
  idx = idx.filter(x => fresh(x, now));
  if (JSON.stringify(idx) !== before) await env.TOKENS.put(RCPT_IDX, JSON.stringify(idx));   // write only on change
  idxMem = null;
  return {status: 200, body: {ok: true, stored, deleted, rejected}};
}

// ---- (4) posted prices from Mac-side price sources (tesla/price_sources/*). ONE KV key `posted:idx` = {sources:{NAME:{at,ttl_days,rows}}}.
// Each row's logical cell key is posted:NETWORK:GEOHASH6 (field k); a post REPLACES that source's rows (write-on-change) => <=1 KV write per source per day.
// Rows die on their own: a row is ignored once asof + ttl_days has passed (7 d for flo_map/ohio_nevi), whether or not the source posts again.
const POSTED_IDX = 'posted:idx', POSTED_MAX_ROWS = 5000;
const sstr = (v, n) => typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : null;
const snum = v => { const x = Number(v); return v != null && isFinite(x) && x > 0 && x <= 50 ? Math.round(x * 1000) / 1000 : null; };

// body: {posted:'flo_map', ttl_days:7, rows:[{network,lat,lon,price_kwh,session_fee?,idle_fee_text?,tod_text?,asof,src,source_url?}]}
export async function ingestPosted(env, body, now = Date.now()) {
  const name = body && typeof body.posted === 'string' && /^[a-z0-9_]{2,24}$/.test(body.posted) ? body.posted : null;
  const ttl = Number(body && body.ttl_days);
  if (!name || !Array.isArray(body.rows) || !body.rows.length || body.rows.length > POSTED_MAX_ROWS || !(ttl >= 1 && ttl <= 800))
    return {status: 400, body: {ok: false, error: `{posted:'name', ttl_days:1-800, rows:[1-${POSTED_MAX_ROWS}]} required`}};
  const rows = [], rejected = [], seen = new Set();
  body.rows.forEach((r0, i) => {
    const r = r0 || {}, bad = e => rejected.push({i, error: e});
    const lat = Number(r.lat), lon = Number(r.lon), p = Number(r.price_kwh), t = Date.parse(r.asof);
    if (!r.network || typeof r.network !== 'string') return bad('network required');
    if (!isFinite(lat) || !isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return bad('lat/lon required');
    if (!(p > 0 && p <= 5)) return bad('price_kwh must be 0-5');
    if (!isFinite(t) || t > now + 36e5 * 36 || t + ttl * DAY < now) return bad('asof invalid or already past ttl');
    const k = 'posted:' + nk(r.network) + ':' + geohash(lat, lon);
    if (seen.has(k)) return bad('duplicate cell ' + k);
    seen.add(k);
    rows.push({k, network: r.network.slice(0, 60), lat, lon, price_kwh: Math.round(p * 1000) / 1000, session_fee: snum(r.session_fee), idle: sstr(r.idle_fee_text, 100),
      tod: sstr(r.tod_text, 100), asof: new Date(t).toISOString(), src: sstr(r.src, 40) || name, url: sstr(r.source_url, 300)});
  });
  if (!rows.length) return {status: 400, body: {ok: false, error: 'no valid rows', rejected: rejected.slice(0, 5)}};
  const cur = JSON.parse((await env.TOKENS.get(POSTED_IDX)) || '{"sources":{}}');
  cur.sources = cur.sources || {};
  const old = (cur.sources[name] || {}).rows || [];
  const changed = rows.filter(n => JSON.stringify(old.find(o => o.k === n.k) || null) !== JSON.stringify(n)).length + old.filter(o => !seen.has(o.k)).length;
  if (changed || (cur.sources[name] || {}).ttl_days !== ttl) {
    cur.sources[name] = {at: new Date(now).toISOString(), ttl_days: ttl, rows};
    await env.TOKENS.put(POSTED_IDX, JSON.stringify(cur), {expirationTtl: 30 * 86400});   // the only KV write of a posted ingest
    postedMem = null;
  }
  return {status: 200, body: {ok: true, source: name, stored: rows.length, changed, written: !!changed, rejected: rejected.length, rejected_sample: rejected.slice(0, 3)}};
}

let postedMem = null;   // {t, v}
const alive = (r, ttl, now) => Date.parse(r.asof) + ttl * DAY >= now;
// Pure matcher: same network AND within 150 m, source tables merged. An aggregator (POSTED_LOW) never beats a first-party source, even with a newer asof; otherwise newest asof wins.
const POSTED_LOW = new Set(['dcfc_tracker']);
export function matchPosted(idx, q, now, sameNet = (a, b) => nk(a) === nk(b)) {
  let best = null, bestLow = false;
  if (q.lat == null || q.lon == null) return null;
  for (const [name, s] of Object.entries((idx && idx.sources) || {})) {
    const low = POSTED_LOW.has(name);
    for (const r of s.rows || []) {
      if (!alive(r, s.ttl_days, now) || !sameNet(r.network, q.network) || hav(q.lat, q.lon, r.lat, r.lon) > 150) continue;
      if (!best || (bestLow && !low) || (bestLow === low && Date.parse(r.asof) > Date.parse(best.asof))) { best = r; bestLow = low; }
    }
  }
  return best;
}
// 'Posted $0.45/kWh (FLO map, Dec 27) · $0.29 session fee · idle $1/min after 10 min'
export const postedNote = r => 'Posted $' + (Math.round(r.price_kwh * 1000) % 10 ? r.price_kwh.toFixed(3) : r.price_kwh.toFixed(2)) + '/kWh (' + r.src + ', ' + new Date(r.asof).toLocaleDateString('en-US', {month: 'short', day: 'numeric', timeZone: 'UTC', ...(new Date(r.asof).getUTCFullYear() !== new Date().getUTCFullYear() && {year: 'numeric'})}) + ')' +
  (r.session_fee ? ' · $' + (+r.session_fee.toFixed(2)) + ' session fee' : '') + (r.idle ? ' · idle ' + r.idle : '') + (r.tod ? ' · ' + r.tod : '');
export async function findPosted(env, budget, q, sameNet, now = Date.now()) {
  if (!postedMem || now - postedMem.t > 60000) {
    if (budget.n <= 0) return null;
    budget.n--;
    try { postedMem = {t: now, v: JSON.parse((await env.TOKENS.get(POSTED_IDX)) || '{"sources":{}}')}; } catch { return null; }
  }
  return matchPosted(postedMem.v, q, now, sameNet);
}
