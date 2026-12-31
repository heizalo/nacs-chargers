// Per-site $/kWh adapters for non-Tesla DC fast chargers. Public data only, no logins.
// KV keys (binding TOKENS, shared namespace) all use the `price:` prefix; never touches `tokens`.
// See spikes/charger_pricing.md for provenance of every adapter and table row.

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const LIVE_TTL = 5 * 60 * 1000;          // per-site live results
const IDX_TTL = 24 * 3600 * 1000;        // index / bundle fetches
const MAX_SUBREQ = 44;                   // free plan allows 50 subrequests (fetch + KV ops) per invocation
const RL_MAX = 60, RL_WINDOW = 60 * 1000;

// ---- per-isolate memory (first-level cache; KV is the second level) ----
const mem = new Map();        // key -> {t, v}
const inflight = new Map();   // key -> Promise
const rl = new Map();         // ip -> {start, n}

export async function rateLimited(env, ip) {
  if (env.PRICE_RL) {   // Workers Rate Limiting binding (location-local counters)
    try { const r = await env.PRICE_RL.limit({key: ip}); if (!r.success) return true; } catch {}
  }
  const now = Date.now();
  let e = rl.get(ip);
  if (!e || now - e.start > RL_WINDOW) { e = {start: now, n: 0}; rl.set(ip, e); }
  e.n++;
  if (rl.size > 2000) for (const [k, v] of rl) if (now - v.start > RL_WINDOW) rl.delete(k);
  return e.n > RL_MAX;
}

import {hav, withHistory} from './robust.js';
import {afdcTypical, findReceipt, receiptNote, findPosted, postedNote, logGap} from './coverage.js';
// ---- helpers ----
const norm = s => String(s || '').toLowerCase();
const num = v => { const n = parseFloat(v); return isFinite(n) ? n : null; };
const r2 = n => n == null ? null : Math.round(n * 1000) / 1000;
function nearest(list, lat, lon, maxM) {
  let best = null, bd = Infinity;
  for (const s of list) { const d = hav(lat, lon, s.lat, s.lon); if (d < bd) { bd = d; best = s; } }
  return best && bd <= maxM ? {site: best, dist: Math.round(bd)} : null;
}
async function get(budget, url, opts = {}) {
  if (budget.n <= 0) throw new Error('subrequest budget exhausted');
  budget.n--;
  const r = await fetch(url, {headers: {'User-Agent': UA, 'Accept': opts.accept || '*/*', 'Accept-Language': 'en-US,en;q=0.9'}, signal: AbortSignal.timeout(10000)});
  if (!r.ok) { const e = new Error('HTTP ' + r.status); e.status = r.status; throw e; }
  return r;
}
async function kvGet(env, budget, key) {
  if (budget.n <= 0) return null;
  budget.n--;
  try { return JSON.parse((await env.TOKENS.get(key)) || 'null'); } catch { return null; }
}
async function kvPut(env, budget, key, val, ttlSec) {
  if (budget.n <= 0) return;
  budget.n--;
  if (budget.ro) return;   // self-test probes: never persist
  try {
    const s = JSON.stringify(val);
    if (key.startsWith('price:r:') && budget.n > 0) { // write-on-change: an identical live entry (ignoring _t) is not rewritten
      budget.n--;
      const old = await env.TOKENS.get(key);
      if (old) { const strip = x => { try { const o = JSON.parse(x); delete o._t; return JSON.stringify(o); } catch { return x; } }; if (strip(old) === strip(s)) return; }
    }
    await env.TOKENS.put(key, s, ttlSec ? {expirationTtl: Math.max(60, ttlSec)} : undefined);
  } catch {}
}
// Index loader: memory -> KV (fresh < 24h) -> build() -> KV; falls back to stale data if build fails.
async function loadIndex(env, budget, key, build) {
  const now = Date.now();
  const m = mem.get(key);
  if (m && now - m.t < IDX_TTL) return m.v;
  if (inflight.has(key)) return inflight.get(key);
  const p = (async () => {
    const kv = await kvGet(env, budget, 'price:idx:' + key);
    if (kv && kv.ts && now - kv.ts < IDX_TTL) { mem.set(key, {t: kv.ts, v: kv}); return kv; }
    try {
      const v = await build(budget);
      v.ts = Date.now();
      await kvPut(env, budget, 'price:idx:' + key, v, 0);   // no TTL: keep as stale fallback
      mem.set(key, {t: v.ts, v});
      return v;
    } catch (e) {
      if (kv) return Object.assign(kv, {stale: true});
      throw e;
    }
  })();
  inflight.set(key, p);
  try { return await p; } finally { inflight.delete(key); }
}

// ---- network classification ----
// Smaller AFDC networks: regex on norm(ev_network) -> TABLE key (typical row from dcfctracker network page).
const MORE_NETS = [[/^bp(pulse)?$/, 'bppulse'], [/zef/, 'zef'], [/^rede$/, 'rede'], [/universal/, 'universal'], [/applegreen/, 'applegreen'], [/swtch/, 'swtch'],
  [/evolv/, 'evolv'], [/^incharge$/, 'incharge'], [/^loop$/, 'loop'], [/dirtroad/, 'dirtroad'], [/nayax/, 'nayax'], [/autel/, 'autel'],
  [/kwikcharge/, 'kwik'], [/powerflex/, 'powerflex'], [/^jule$/, 'jule'], [/^fpl/, 'fpl'], [/walmart/, 'walmart'], [/nonnetworked/, 'nonnet']];
export function classify(network) {
  const n = norm(network);
  if (/charge\s*point/.test(n)) return 'chargepoint';
  if (/ionna/.test(n)) return 'ionna';
  if (/mercedes/.test(n)) return 'mercedes';
  if (/electrify/.test(n)) return 'ea';
  if (/ev\s*go/.test(n)) return 'evgo';
  if (/blink/.test(n)) return 'blink';
  if (/shell|greenlots/.test(n)) return 'shell';
  if (/\bbp\b|bp\s*pulse/.test(n)) return 'bppulse';
  if (/francis/.test(n)) return 'francis';
  if (/7\s*-?charge|7-?eleven/.test(n)) return '7charge';
  if (/circle[\s_]*k/.test(n)) return 'circlek';
  if (/wawa/.test(n)) return 'wawa';
  if (/rivian/.test(n)) return 'rivian';
  const sn = n.replace(/[^a-z0-9]/g, '');   // AFDC strings: RED_E, DIRT_ROAD, Non-Networked
  for (const [re, k] of MORE_NETS) if (re.test(sn)) return k;
  return 'other';
}

// ---- posted/typical table. Every row: where + when it was read. ----
// 'typical' = national average (dcfctracker.com, read 2026-12-20). 'posted' would be an official published Florida rate;
// none of these networks publishes a verified per-state number we could read, so all are 'typical'.
const DCF = 'https://dcfctracker.com/networks/';
const TABLE = {
  evgo:     {kwh: 0.63, session: 0.99, src: 'typical', url: DCF + 'evgo', asof: '2026-12-20', note: 'EVgo: app-only; typical national average; $0.99 session fee per evgo.com/pricing.'},
  blink:    {kwh: 0.64, src: 'typical', url: DCF + 'blink', asof: '2026-12-20', note: 'Blink national average (site has no public flexible-pricing schedule).'},
  shell:    {kwh: 0.48, src: 'typical', url: DCF + 'shell-recharge', asof: '2026-12-20', note: 'Shell Recharge: app-only; typical national average.'},
  bppulse:  {kwh: 0.48, src: 'typical', url: DCF + 'bp-pulse', asof: '2026-12-20', note: 'bp pulse: app-only; typical national average.'},
  francis:  {kwh: 0.58, src: 'typical', url: DCF + 'francis-energy', asof: '2026-12-20', note: 'Francis Energy: app-only; typical national average.'},
  rivian:   {kwh: 0.58, src: 'typical', url: DCF + 'rivian', asof: '2026-12-20', note: 'Rivian Adventure Network non-Rivian national average; real price shown only in Rivian app.'},
  '7charge': {kwh: null, src: 'typical', url: 'https://www.7-eleven.com/7charge', asof: '2026-12-20', note: '7Charge: app-only; no typical figure available.'},
  circlek:  {kwh: null, src: 'typical', url: 'https://www.circlek.com/', asof: '2026-12-20', note: 'Circle K publishes no price (IONNA-operated Circle K sites are matched via IONNA).'},
  wawa:     {kwh: 0.39, src: 'typical', url: 'https://www.ionna.com/rechargeries/find-a-rechargery/', asof: '2026-12-20', note: 'Wawa chargers are IONNA-operated; IONNA posts $0.39 at every Florida site seen. Not matched to a specific site.'},
  // DCFC Tracker network-page averages read 2026-12-26 (public aggregator, credit dcfctracker.com); app-only = no public per-site price.
  zef: {kwh: 0.40, src: 'typical', url: DCF + 'zef-network', asof: '2026-12-26', note: 'ZEF Energy (ZEFNET): app-only; typical national average (dcfctracker.com).'},
  rede: {kwh: 0.51, src: 'typical', url: DCF + 'red-e', asof: '2026-12-26', note: 'Red E: app-only; typical national average (dcfctracker.com).'},
  universal: {kwh: 0.49, src: 'typical', url: DCF + 'universal-ev-chargers', asof: '2026-12-26', note: 'Universal EV Chargers: app-only; typical national average (dcfctracker.com).'},
  applegreen: {kwh: 0.61, src: 'typical', url: DCF + 'applegreen-electric', asof: '2026-12-26', note: 'Applegreen Electric: app-only; typical national average (dcfctracker.com).'},
  swtch: {kwh: 0.53, src: 'typical', url: DCF + 'swtch-energy', asof: '2026-12-26', note: 'SWTCH Energy: app-only; typical national average (dcfctracker.com).'},
  evolv: {kwh: 0.62, src: 'typical', url: DCF + 'evolv-charging', asof: '2026-12-26', note: 'Evolv Charging: app-only; typical national average (dcfctracker.com).'},
  incharge: {kwh: 0.46, src: 'typical', url: DCF + 'incharge', asof: '2026-12-26', note: 'InCharge: app-only; typical national average (dcfctracker.com).'},
  loop: {kwh: 0.42, src: 'typical', url: DCF + 'loop', asof: '2026-12-26', note: 'Loop: app-only; typical national average (dcfctracker.com).'},
  dirtroad: {kwh: 0.36, src: 'typical', url: DCF + 'dirtroad', asof: '2026-12-26', note: 'DirtRoad: app-only; typical national average (dcfctracker.com).'},
  nayax: {kwh: 0.51, src: 'typical', url: DCF + 'nayax-energy', asof: '2026-12-26', note: 'Nayax Energy: app-only; typical national average (dcfctracker.com).'},
  autel: {kwh: 0.44, src: 'typical', url: DCF + 'autel-energy', asof: '2026-12-26', note: 'Autel Energy: app-only; typical national average (dcfctracker.com).'},
  kwik: {kwh: 0.49, src: 'typical', url: DCF + 'kwik-charge', asof: '2026-12-26', note: 'Kwik Charge: app-only; typical national average (dcfctracker.com).'},
  powerflex: {kwh: 0.33, src: 'typical', url: DCF + 'powerflex', asof: '2026-12-26', note: 'PowerFlex: app-only; typical national average (dcfctracker.com).'},
  jule: {kwh: 0.50, src: 'typical', url: DCF + 'jule', asof: '2026-12-26', note: 'Jule: app-only; typical national average (dcfctracker.com).'},
  fpl: {kwh: 0.33, src: 'typical', url: DCF + 'fpl-evolution', asof: '2026-12-26', note: 'FPL EVolution: app-only; typical national average (dcfctracker.com).'},
  walmart: {kwh: 0.47, src: 'typical', url: DCF + 'walmart', asof: '2026-12-26', note: 'Walmart: app-only; typical national average (dcfctracker.com).'},
  nonnet: {kwh: 0.48, src: 'typical', url: DCF + 'non-networked', asof: '2026-12-26', note: 'Non-networked sites: app-only; typical national average (dcfctracker.com).'},
  // fallbacks when a live adapter misses:
  chargepoint: {kwh: 0.51, src: 'typical', url: DCF + 'chargepoint', asof: '2026-12-20', note: 'ChargePoint national average; hosts set their own price.'},
  ea:       {kwh: 0.60, src: 'typical', url: DCF + 'electrify-america', asof: '2026-12-20', note: 'Electrify America national average.'},
  mercedes: {kwh: 0.49, src: 'typical', url: DCF + 'mercedes-benz-hpc', asof: '2026-12-20', note: 'Mercedes-Benz HPC national average (Lake Nona posted 0.44).'},
  ionna:    {kwh: 0.39, src: 'typical', url: 'https://www.ionna.com/rechargeries/find-a-rechargery/', asof: '2026-12-20', note: 'IONNA posted 0.39 at every Florida site seen; site not matched in index.'},
};

function blank(extra) {
  return Object.assign({ok: true, price_kwh: null, parking_hr: null, currency: 'USD', idle_fee: null, session_fee: null, tiers: null, members_price_kwh: null,
    source: 'unknown', source_url: null, fetched_at: new Date().toISOString(), live: null, notes: ''}, extra);
}

// ---- adapter: ChargePoint (live per-station) ----
const STATUS_TTL = 2 * 60 * 1000;        // live station status / port availability
const cpInflight = new Map();
async function cpFetch(env, budget, dev) {
  const key = 'cp:' + dev;
  const now = Date.now();
  const c = mem.get(key);
  if (c && now - c.t < STATUS_TTL) return {j: c.v, hit: true};
  if (cpInflight.has(key)) return cpInflight.get(key);
  const p = (async () => {
    let j = await kvGet(env, budget, 'price:r:' + key);
    if (j && j._t && Date.now() - j._t < STATUS_TTL) { mem.set(key, {t: j._t, v: j}); return {j, hit: true}; }
    const r = await get(budget, 'https://mc.chargepoint.com/map-prod/v3/station/info?deviceId=' + dev, {accept: 'application/json'});
    j = await r.json();
    const slim = {_t: Date.now(), stationPrice: j.stationPrice, openCloseStatus: j.openCloseStatus, stationStatus: j.stationStatusV2 || j.stationStatus,
      portsInfo: {ports: ((j.portsInfo || {}).ports || []).map(p => ({status: p.statusV2 || p.status, level: p.level, dl: p.displayLevel}))}, latitude: j.latitude, longitude: j.longitude};
    mem.set(key, {t: slim._t, v: slim});
    await kvPut(env, budget, 'price:r:' + key, slim, 1800); // long KV expiry: freshness is the _t check above; a live entry lets write-on-change skip identical results
    return {j: slim, hit: false};
  })();
  cpInflight.set(key, p);
  try { return await p; } finally { cpInflight.delete(key); }
}
async function chargepoint(env, budget, q) {
  const m = String(q.id || '').match(/(\d{4,})\s*$/);
  if (!m) return null;
  const dev = m[1];
  const {j, hit} = await cpFetch(env, budget, dev);
  const sp = j.stationPrice || {};
  const ef = sp.energyFee && sp.energyFee.fixedFee;
  const pf = sp.parkingFee && sp.parkingFee.chargingBasedFee;
  const idle = pf && pf.whileNotCharging && pf.whileNotCharging.amount > 0
    ? '$' + pf.whileNotCharging.amount.toFixed(2) + '/' + String(pf.whileNotCharging.unit || 'hour').toLowerCase() + (pf.gracePeriod ? ' after ' + Math.round(pf.gracePeriod / 60) + ' min' : '') : null;
  const ports = (j.portsInfo && j.portsInfo.ports) || [];
  const gf = sp.guestFee && sp.guestFee.amount > 0 ? sp.guestFee.amount : null;
  const sf = sp.serviceFee && sp.serviceFee.amount > 0 ? sp.serviceFee.amount : null;
  const o = blank({
    price_kwh: ef && ef.unit === 'KWH' ? r2(ef.amount) : null, idle_fee: idle, session_fee: gf != null ? gf : sf,
    source: 'live', source_url: 'https://mc.chargepoint.com/map-prod/v3/station/info?deviceId=' + dev,
    live: {ports_available: ports.filter(p => p.status === 'available').length, ports_total: ports.length},
    notes: [sp.priceSetBy ? 'Price set by ' + sp.priceSetBy + '.' : '', gf != null ? 'Includes $' + gf.toFixed(2) + '/session guest fee (non-members).' : '', 'Taxes extra.'].filter(Boolean).join(' '),
  });
  o.fetched_at = new Date(j._t).toISOString();
  o._cached = hit;
  const perMin = ef && /^MIN/i.test(String(ef.unit || '')) && ef.amount > 0 ? r2(ef.amount) : null;
  if (perMin != null) {   // per-minute billing (e.g. MOBY Atlanta $0.35/min): surface the real fee as a minute tier; the page renders $/min
    o.tiers = [{price_min: perMin, label: 'per minute'}];
    o.notes = 'Billed $' + perMin.toFixed(2) + ' per minute, not per kWh. ' + o.notes;
  } else if (o.price_kwh == null) { o.notes = 'ChargePoint reports no per-kWh energy fee (' + JSON.stringify(sp.energyFee || null).slice(0, 120) + '). ' + o.notes; o.source = 'live'; }
  return o;
}

// ---- adapter: IONNA (index of window.allLocations, 24h) ----
function extractObjectAfter(html, marker) {
  const i = html.indexOf(marker);
  if (i < 0) return null;
  let p = html.indexOf('{', i), depth = 0, inStr = false, esc = false;
  for (let k = p; k < html.length; k++) {
    const ch = html[k];
    if (inStr) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') inStr = false; continue; }
    if (ch === '"') inStr = true;
    else if (ch === '{') depth++;
    else if (ch === '}') { depth--; if (depth === 0) return html.slice(p, k + 1); }
  }
  return null;
}
async function ionnaIndex(env, budget) {
  return loadIndex(env, budget, 'ionna', async b => {
    const r = await get(b, 'https://www.ionna.com/rechargeries/find-a-rechargery/', {accept: 'text/html'});
    const html = await r.text();
    const raw = extractObjectAfter(html, 'window.allLocations');
    if (!raw) throw new Error('allLocations not found');
    const all = JSON.parse(raw), sites = [];
    for (const [id, s] of Object.entries(all)) {
      const pm = String(s.price || '').match(/\$\s*([\d.]+)/);
      const lat = num(s.lat), lon = num(s.lon);
      if (lat == null || lon == null) continue;
      sites.push({id, lat, lon, st: s.state, price: pm ? num(pm[1]) : null, title: s.title, link: s.link, status: s.status});
    }
    return {sites, src: 'https://www.ionna.com/rechargeries/find-a-rechargery/'};
  });
}
async function ionna(env, budget, q) {
  if (q.lat == null || q.lon == null) return null;
  const idx = await ionnaIndex(env, budget);
  const m = nearest(idx.sites, q.lat, q.lon, 150);
  if (!m || m.site.price == null) return null;
  const o = blank({price_kwh: m.site.price, source: 'posted', source_url: m.site.link || idx.src,
    notes: `IONNA posted price for "${m.site.title}" (${m.dist} m match), plus tax. No idle/session fee published.`});
  o.fetched_at = new Date(idx.ts).toISOString();
  return o;
}

// ---- adapter: Mercedes-Benz HPC (per-state index built from sitemap + station page JSON-LD, 24h) ----
async function mercedesIndex(env, budget, st) {
  return loadIndex(env, budget, 'mb:' + st, async b => {
    const sm = await (await get(b, 'https://mercedesbenzhpc.com/charging-station-sitemap.xml', {accept: 'application/xml'})).text();
    const urls = [...sm.matchAll(/<loc>([^<]*\/charging-station\/([a-z]{2})-[^<]*)<\/loc>/g)].filter(x => x[2] === st.toLowerCase()).map(x => x[1]).slice(0, 25);
    const sites = [];
    for (const u of urls) {
      try {
        const h = await (await get(b, u, {accept: 'text/html'})).text();
        const la = h.match(/"latitude":\s*(-?[\d.]+)/), lo = h.match(/"longitude":\s*(-?[\d.]+)/), pr = h.match(/Price per kWh","value":"\$?([\d.]+)/);
        if (la && lo) sites.push({id: u, lat: num(la[1]), lon: num(lo[1]), price: pr ? num(pr[1]) : null});
      } catch (e) { /* skip */ }
    }
    return {sites};
  });
}
async function mercedes(env, budget, q) {
  if (q.lat == null || q.lon == null || !/^[A-Za-z]{2}$/.test(q.state || '')) return null;
  const idx = await mercedesIndex(env, budget, q.state);
  const m = nearest(idx.sites, q.lat, q.lon, 300);
  if (!m || !(m.site.price > 0)) return null;   // station pages show "$0/kWh" as a placeholder when no rate is set: not free, not published
  const o = blank({price_kwh: m.site.price, source: 'posted', source_url: m.site.id, notes: `Mercedes-Benz HPC station page JSON-LD "Price per kWh" (${m.dist} m match). Taxes/idle not published.`});
  o.fetched_at = new Date(idx.ts).toISOString();
  return o;
}

// ---- adapter: Electrify America (state table from site JS bundle, 24h) ----
// Bundle: homepage <script src="/js/app.<hash>.js">. In it, object Se = {locationPrices:{<siteId>:{pass:[{level,price:"0.31/kWh",rate}]}},
//   prices:{kWh:{pass:[{price:"0.48/kWh"}],pass_plus:[{price:"0.36/kWh"}]},min:{pass:[{level:"1-90 kW",price:"0.19/min"},..],pass_plus:[..]}},
//   states:{Florida:"kWh",...,FL:"kWh",...}}. Regexes below; `pass` = non-member/guest, `pass_plus` = Pass+ member.
const EA_RE = {
  prices: /prices:\{kWh:\{pass:\[\{level:"[^"]*",price:"([\d.]+)\/kWh"[^\]]*\],pass_plus:\[\{level:"[^"]*",price:"([\d.]+)\/kWh"/,
  min: /min:\{pass:\[((?:\{[^}]*\},?)+)\],pass_plus:\[((?:\{[^}]*\},?)+)\]/,
  states: /states:\{([^}]*)\}/,
  loc: /locationPrices:\{((?:\d+:\{pass:\[\{[^}]*\}\]\},?)*)\}/,
};
function eaTiers(s) { return [...s.matchAll(/level:"([^"]*)",price:"([\d.]+)\/min"/g)].map(m => ({label: m[1], price: num(m[2]), unit: 'min'})); }
async function eaIndex(env, budget) {
  return loadIndex(env, budget, 'ea', async b => {
    const home = await (await get(b, 'https://www.electrifyamerica.com/', {accept: 'text/html'})).text();
    const sm = home.match(/src="(\/js\/app\.[0-9a-f]+\.js)"/);
    if (!sm) throw new Error('EA app bundle not found');
    const url = 'https://www.electrifyamerica.com' + sm[1];
    const js = await (await get(b, url, {accept: '*/*'})).text();
    const p = js.match(EA_RE.prices), st = js.match(EA_RE.states);
    if (!p || !st) throw new Error('EA price table not found in bundle');
    const states = {};
    for (const x of st[1].matchAll(/(?:"([^"]+)"|([A-Za-z]+)):"(kWh|min)"/g)) states[x[1] || x[2]] = x[3];
    const mn = js.match(EA_RE.min);
    const locs = {};
    const lm = js.match(EA_RE.loc);
    if (lm) for (const x of lm[1].matchAll(/(\d+):\{pass:\[\{[^}]*price:"([\d.]+)\/kWh"/g)) locs[x[1]] = num(x[2]);
    return {bundle: url, kwh: {pass: num(p[1]), pass_plus: num(p[2])}, min: mn ? {pass: eaTiers(mn[1]), pass_plus: eaTiers(mn[2])} : null, states, locs};
  });
}
async function ea(env, budget, q) {
  if (!/^[A-Za-z]{2}$/.test(q.state || '')) return null;
  const idx = await eaIndex(env, budget);
  const st = q.state.toUpperCase(), mode = idx.states[st];
  if (!mode) return null;
  const sid = String(q.id || '').replace(/\D/g, '');
  const locOverride = idx.locs && idx.locs[sid];
  const o = blank({source: 'posted', source_url: idx.bundle, notes: ''});
  o.fetched_at = new Date(idx.ts).toISOString();
  if (locOverride != null) { o.price_kwh = locOverride; o.notes = 'Site-specific EA price from site bundle (Pass/guest). '; }
  else if (mode === 'kWh') { o.price_kwh = idx.kwh.pass; o.members_price_kwh = idx.kwh.pass_plus; o.notes = `EA website state table (${st} = per-kWh): guest/Pass $${idx.kwh.pass}, Pass+ $${idx.kwh.pass_plus}. `; }
  else if (idx.min) { o.tiers = idx.min.pass; o.notes = `EA bills ${st} per minute (guest/Pass): ` + idx.min.pass.map(t => `${t.label} $${t.price}/min`).join(', ') + '; Pass+ ' + idx.min.pass_plus.map(t => `${t.label} $${t.price}/min`).join(', ') + '. '; }
  o.notes += 'Table is hardcoded in the website bundle; may lag real prices and time-of-use/idle fees apply at some sites.';
  return o;
}

// ---- adapter: Blink (public map API; flexible-pricing sites only) ----
// Index: GET chargermap.blinknetwork.com/v1/stations -> {locations:[{l_id,lat,long}]} (6.8k, ~0.4 MB trimmed; fits KV 25 MB). 24h.
// Details: GET apigw.blinknetwork.com/v3/locations/{id} -> [{level,isFlexiblePricingPlan,chargers:[{serialNumber,level,..}]}]
// Price: GET apigw.blinknetwork.com/pricing/api/index.php/flexi_pricing?serial_number=SN -> {energySlots/parkingSlots by weekday, serviceFee}
// Non-flexible sites answer {"message":"Slim Application Error"} -> negative cache 24 h. <=2 Blink fetches per station.
const BLINK_TTL = 5 * 60 * 1000, BLINK_NEG_TTL = 24 * 3600;
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];   // index = JS getDay()
const ST_TZ = {FL: 'America/New_York', GA: 'America/New_York', SC: 'America/New_York', NC: 'America/New_York', VA: 'America/New_York', MD: 'America/New_York', DC: 'America/New_York', DE: 'America/New_York', NJ: 'America/New_York', NY: 'America/New_York', PA: 'America/New_York', CT: 'America/New_York', RI: 'America/New_York', MA: 'America/New_York', VT: 'America/New_York', NH: 'America/New_York', ME: 'America/New_York', OH: 'America/New_York', MI: 'America/New_York', IN: 'America/Indiana/Indianapolis', KY: 'America/New_York', WV: 'America/New_York',
  AL: 'America/Chicago', MS: 'America/Chicago', TN: 'America/Chicago', IL: 'America/Chicago', WI: 'America/Chicago', MN: 'America/Chicago', IA: 'America/Chicago', MO: 'America/Chicago', AR: 'America/Chicago', LA: 'America/Chicago', TX: 'America/Chicago', OK: 'America/Chicago', KS: 'America/Chicago', NE: 'America/Chicago', ND: 'America/Chicago', SD: 'America/Chicago',
  CO: 'America/Denver', NM: 'America/Denver', UT: 'America/Denver', WY: 'America/Denver', MT: 'America/Denver', ID: 'America/Denver', AZ: 'America/Phoenix', CA: 'America/Los_Angeles', NV: 'America/Los_Angeles', OR: 'America/Los_Angeles', WA: 'America/Los_Angeles', AK: 'America/Anchorage', HI: 'Pacific/Honolulu'};

async function blinkIndex(env, budget) {
  return loadIndex(env, budget, 'blink', async b => {
    const j = await (await get(b, 'https://chargermap.blinknetwork.com/v1/stations', {accept: 'application/json'})).json();
    const sites = (j.locations || []).filter(x => x.l_id && isFinite(x.lat) && isFinite(x.long)).map(x => [x.l_id, +x.lat.toFixed(6), +x.long.toFixed(6), x.open === false ? 0 : 1]);
    if (sites.length < 1000) throw new Error('Blink index too small: ' + sites.length);
    return {sites};
  });
}
function blinkNearest(sites, lat, lon, maxM) {
  let best = null, bd = Infinity;
  for (const s of sites) {
    if (Math.abs(s[1] - lat) > 0.003 || Math.abs(s[2] - lon) > 0.004) continue;
    const d = hav(lat, lon, s[1], s[2]);
    if (d < bd) { bd = d; best = s; }
  }
  return best && bd <= maxM ? {id: best[0], dist: Math.round(bd)} : null;
}
const bMin = (t, isEnd) => {   // "12:00 AM" -> minutes; anything else (e.g. "3", "24 Hours") -> null
  const m = String(t || '').match(/^(\d{1,2}):(\d{2})\s*([AP]M)$/i);
  if (!m) return null;
  return ((+m[1] % 12) + (/P/i.test(m[3]) ? 12 : 0)) * 60 + +m[2];
};
const hhmm = m => m >= 1440 ? '24:00' : String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
function bCost(c) {   // "$0.25/kWh" -> {v, unit:'kwh'|'min'|'hr'|'session'}
  const m = String(c || '').match(/\$\s*([\d.]+)\s*\/\s*(\w+)/);
  if (!m) return null;
  const u = m[2].toLowerCase();
  return {v: +m[1], unit: /^kwh/.test(u) ? 'kwh' : /^min/.test(u) ? 'min' : /^h(ou)?r/.test(u) ? 'hr' : /^sess/.test(u) ? 'session' : u};
}
// Per weekday: list of {s,e,kwh,min,hr,steps} windows (minutes). Handles plain slots and "hybrid" duration-tiered parking.
function blinkDay(day) {
  const en = [], pk = [];
  for (const sl of day.energySlots || []) {
    const c = bCost(sl.cost); if (!c) continue;
    let s = bMin(sl.start), e = bMin(sl.end);
    if (s == null || e == null) { s = 0; e = 1440; }        // hybrid sites: duration-style start/end => all day
    if (e <= s) e = 1440;
    en.push({s, e, c});
  }
  for (const sl of day.parkingSlots || []) {
    const wins = sl.time || [sl];
    for (const w of wins) {
      let s = bMin(w.start_t != null ? w.start_t : w.start), e = bMin(w.end_t != null ? w.end_t : w.end);
      if (s == null || e == null) { s = 0; e = 1440; }
      if (e <= s) e = 1440;
      if (w.hours) {   // duration steps: [{start:'0',end:'5 Hours',cost:'$0.85/Hour'},...]
        const steps = w.hours.map(h => ({after_h: parseFloat(h.start) || 0, c: bCost(h.cost)})).filter(x => x.c && x.c.unit === 'hr');
        if (steps.length) pk.push({s, e, hr: steps[0].c.v, steps: steps.slice(1).map(x => ({after_h: x.after_h, parking_hr: x.c.v}))});
      } else { const c = bCost(sl.cost); if (c && c.unit === 'hr') pk.push({s, e, hr: c.v, steps: []}); }
    }
  }
  const cuts = new Set([0, 1440]);
  for (const x of [...en, ...pk]) { cuts.add(x.s); cuts.add(x.e); }
  const pts = [...cuts].sort((a, b) => a - b), segs = [];
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], z = pts[i + 1];
    const E = en.find(x => x.s <= a && x.e >= z), P = pk.find(x => x.s <= a && x.e >= z);
    if (!E && !P) continue;
    segs.push({start: hhmm(a), end: hhmm(z), price_kwh: E && E.c.unit === 'kwh' ? E.c.v : null, price_min: E && E.c.unit === 'min' ? E.c.v : null,
      parking_hr: P ? P.hr : null, ...(P && P.steps.length ? {parking_steps: P.steps} : {})});
  }
  // merge adjacent identical segments
  const out = [];
  for (const sg of segs) {
    const l = out[out.length - 1];
    if (l && l.end === sg.start && JSON.stringify({...l, end: 0}) === JSON.stringify({...sg, end: 0})) l.end = sg.end; else out.push({...sg});
  }
  return out;
}
function blinkTiers(fp) {
  const groups = new Map();
  for (const d of fp.days || []) {
    const di = DAYS.indexOf(String(d.day).toLowerCase()); if (di < 0) continue;
    for (const sg of blinkDay(d)) {
      const k = JSON.stringify(sg);
      if (!groups.has(k)) groups.set(k, {days: [], ...sg});
      groups.get(k).days.push(di);
    }
  }
  const tiers = [...groups.values()].map(t => { t.days.sort((a, b) => a - b); const {days, start, end, ...rest} = t; return {days, start, end, ...rest}; });
  tiers.sort((a, b) => a.days[0] - b.days[0] || a.start.localeCompare(b.start));
  return tiers;
}
function blinkNow(tiers, state) {
  let day, mins;
  try {
    const parts = new Intl.DateTimeFormat('en-US', {timeZone: ST_TZ[String(state).toUpperCase()] || 'America/New_York', weekday: 'long', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'}).formatToParts(new Date());
    const g = t => parts.find(p => p.type === t).value;
    day = DAYS.indexOf(g('weekday').toLowerCase()); mins = +g('hour') * 60 + +g('minute');
  } catch { return null; }
  const hm = s => { const [h, m] = s.split(':'); return +h * 60 + +m; };
  return tiers.find(t => t.days.includes(day) && hm(t.start) <= mins && mins < hm(t.end)) || null;
}
async function blinkDetails(budget, id) {   // 2-min memory cache shared by price + status; throws on API errors (e.g. rate limit)
  const key = 'bld:' + id, c = mem.get(key);
  if (c && Date.now() - c.t < STATUS_TTL) return c.v;
  const det = await blinkJson(budget, 'https://apigw.blinknetwork.com/v3/locations/' + id);
  if (!Array.isArray(det)) throw new Error('blink: ' + String((det && det.message) || 'bad response').slice(0, 60));
  mem.set(key, {t: Date.now(), v: det});
  return det;
}
async function blinkJson(budget, url) {
  const r = await get(budget, url, {accept: 'application/json'});
  return r.json();
}
async function blink(env, budget, q) {
  if (q.lat == null || q.lon == null) return null;
  const idx = await blinkIndex(env, budget);
  const m = blinkNearest(idx.sites, q.lat, q.lon, 150);
  if (!m) return null;
  const key = 'bl:' + m.id, now = Date.now();
  let r = mem.get(key) && now - mem.get(key).t < BLINK_TTL ? mem.get(key).v : null, hit = !!r;
  if (!r) {
    const kv = await kvGet(env, budget, 'price:r:' + key);
    if (kv && kv._t && now - kv._t < (kv.none ? BLINK_NEG_TTL * 1000 : BLINK_TTL)) { r = kv; hit = true; mem.set(key, {t: kv._t, v: kv}); }
  }
  if (!r) {
    hit = false;
    const groups = await blinkDetails(budget, m.id);
    const ports = groups.flatMap(g => (g.chargers || []).map(c => ({...c, _lvl: String(c.level || g.level || '')})));
    const dc = ports.find(c => c.serialNumber && /dc|level\s*3|level_3|fast/i.test(c._lvl));
    const pick = dc || ports.find(c => c.serialNumber);
    const flexi = groups.some(g => g.isFlexiblePricingPlan);
    r = {_t: Date.now(), id: m.id, none: true, dc: !!dc};
    if (pick && flexi) {
      let fp = null;
      try { fp = await blinkJson(budget, 'https://apigw.blinknetwork.com/pricing/api/index.php/flexi_pricing?serial_number=' + encodeURIComponent(pick.serialNumber)); } catch (e) { if (!e.status || e.status < 500) fp = null; else throw e; }
      if (fp && /rate limit/i.test(String(fp.message || ''))) throw new Error('blink: rate limited');
      if (fp && Array.isArray(fp.days) && fp.days.length) {
        const sf = bCost(fp.serviceFee);
        r = {_t: Date.now(), id: m.id, none: false, dc: !!dc, serial: pick.serialNumber, tiers: blinkTiers(fp), session_fee: sf && sf.v > 0 ? sf.v : null, bnotes: (fp.notes || []).slice(0, 4), ptype: fp.parkingType, etype: fp.energyType};
      }
    }
    mem.set(key, {t: r._t, v: r});
    await kvPut(env, budget, 'price:r:' + key, r, r.none ? BLINK_NEG_TTL : 1800); // see cpFetch: expiry != freshness
  }
  if (r.none) { q._neg = hit; return null; }     // no flexible plan / no price -> typical table (negative-cached 24 h)
  const cur = blinkNow(r.tiers, q.state);
  const uniq = [...new Set(r.tiers.map(t => t.price_kwh))];
  const price_kwh = cur ? cur.price_kwh : (uniq.length === 1 ? uniq[0] : null);
  const park = r.tiers.filter(t => t.parking_hr != null);
  const notes = ['Blink flexible-pricing schedule (site ' + m.dist + ' m match; ' + (r.dc ? 'DC fast port' : 'first port; no DC port listed') + ').'];
  if (park.some(t => t.parking_hr > 0)) {
    const t = cur && cur.parking_hr != null ? cur : park[0];
    notes.push('Parking $' + t.parking_hr.toFixed(2) + '/hr' + (t.parking_steps ? ', then ' + t.parking_steps.map(s => '$' + s.parking_hr.toFixed(2) + '/hr after ' + s.after_h + ' h').join(', ') : '') + ' billed in addition to energy.');
  }
  if (uniq.length > 1) notes.push('Energy rate varies by time of day; see tiers.');
  if (r.session_fee) notes.push('$' + r.session_fee.toFixed(2) + ' session fee.');
  notes.push('Taxes extra. Pricing set by site owner; days: 0=Sunday.');
  const o = blank({price_kwh, tiers: r.tiers, session_fee: r.session_fee, source: 'live',
    source_url: 'https://chargermap.blinknetwork.com/?location=' + m.id, notes: notes.join(' ')});
  o.parking_hr = cur ? cur.parking_hr : (park.length ? park[0].parking_hr : null);
  o.fetched_at = new Date(r._t).toISOString();
  o._cached = hit;
  o._weak = !r.dc;   // structured flag: no DC port found, price is from the first port
  return o;
}

// ---- Wawa / Circle K / unknown: try an IONNA geo match first ----
async function viaIonna(env, budget, q) { try { return await ionna(env, budget, q); } catch { return null; } }

function afdcParse(text) {
  const m = String(text || '').match(/\$\s*(\d*\.\d+|\d+)\s*(?:\/|per\s*)\s*kwh/i);
  return m ? num(m[1]) : null;
}

function normQ(q) {
  return {network: q.network || '', id: q.id == null ? '' : String(q.id), lat: num(q.lat), lon: num(q.lon), state: q.state || '', name: q.name || '', afdc: q.afdc || '',
    afdc_status: q.afdc_status == null ? '' : String(q.afdc_status), afdc_confirmed: q.afdc_confirmed == null ? '' : String(q.afdc_confirmed),
    afdc_open: q.afdc_open == null ? '' : String(q.afdc_open), dc_count: num(q.dc_count)};
}
export const isWeakLive = o => !!(o && (o._weak || (!o.price_kwh && o.tiers)));
export function postedOut(r, prev, weak) {   // posted row -> response; a weak adapter result keeps its live availability
  const o = blank({price_kwh: r.price_kwh, session_fee: r.session_fee, idle_fee: r.idle, source: 'posted', source_url: r.url, notes: postedNote(r) + (weak ? ' · live adapter had no DC per-kWh price' : '')});
  o.fetched_at = r.asof; o.posted_src = r.src; if (prev && prev.live) o.live = prev.live;
  return o;
}
async function priceCore(env, q, budget) {
  const key = [q.network, q.id, q.lat, q.lon].join('|');
  const c = mem.get('res:' + key);
  if (c && Date.now() - c.t < LIVE_TTL) return Object.assign({}, c.v, {cached: true});
  const cls = classify(q.network);
  let out = null;
  try {
    if (cls === 'chargepoint') out = await chargepoint(env, budget, q);
    else if (cls === 'ionna') out = await ionna(env, budget, q);
    else if (cls === 'mercedes') out = await mercedes(env, budget, q);
    else if (cls === 'ea') out = await ea(env, budget, q);
    else if (cls === 'blink') out = await blink(env, budget, q);
    else if (cls === 'wawa' || cls === 'circlek' || cls === '7charge' || cls === 'other') out = await viaIonna(env, budget, q);
  } catch (e) {
    out = null; var err = String(e.message || e).slice(0, 100);
  }
  // Ladder: live > posted (adapters above) > posted (Mac price sources, KV `posted:idx`) > afdc site figure > receipt > typical-state (AFDC median) > typical-national (TABLE) > afdc text only > AFDC national > unknown.
  // A non-null `out` from an adapter (incl. EA per-minute tiers / Blink time-of-use with null price_kwh) is never replaced below.
  const t = TABLE[cls];
  const typ = afdcTypical(q.network, q.state);
  const stateTyp = typ && typ.scope === 'state' ? typ : null;
  const typState = x => blank({price_kwh: x.price, session_fee: t && t.session || null, source: 'typical', source_url: 'https://afdc.energy.gov/stations/',
    notes: `typical for ${x.state} from ${x.n} AFDC sites (median posted $/kWh)` + (err ? ` Live lookup failed: ${err}.` : '')});
  if (out && out.live && out.price_kwh == null && !(out.tiers && out.tiers.some(x => x.price_min > 0)) && (stateTyp || (t && t.kwh != null))) {   // a real per-minute fee is an actual price: never overlay a typical $/kWh on it
    // live station without per-kWh fee: keep live ports, add typical price
    const f = stateTyp ? typState(stateTyp) : {price_kwh: t.kwh, source_url: t.url, notes: `No per-kWh fee returned; showing typical (${t.asof}).`};
    out.price_kwh = f.price_kwh; out.source = 'typical'; out.source_url = f.source_url;
    out.notes += stateTyp ? ` No per-kWh fee returned; ${f.notes}` : ' ' + f.notes;
  }
  // A weak adapter result (Blink: no DC port found; or no per-kWh price, only per-minute tiers, e.g. EA GA) yields to a dated posted per-kWh row.
  const weak = isWeakLive(out);
  if (!out || weak) {   // site-specific dated price posted by a Mac-side price source (tesla/price_sources): above afdc/typical, below any strong adapter result
    const same = (a, b) => { const ca = classify(a); return ca !== 'other' ? ca === classify(b) : norm(a).replace(/\W/g, '') === norm(b).replace(/\W/g, ''); };
    let r = null;
    try { r = await findPosted(env, budget, q, same); } catch {}
    if (r && r.price_kwh) {
      out = postedOut(r, out, weak);
    }
  }
  if (!out && q.afdc && afdcParse(q.afdc) != null) {   // a $/kWh figure the site itself reports beats an average
    out = blank({price_kwh: afdcParse(q.afdc), source: 'afdc', source_url: 'https://afdc.energy.gov/stations/', notes: 'AFDC pricing text: ' + String(q.afdc).slice(0, 300)});
  }
  if (!out) {
    const same = (a, b) => { const ca = classify(a); return ca !== 'other' ? ca === classify(b) : norm(a).replace(/\W/g, '') === norm(b).replace(/\W/g, ''); };
    let r = null;
    try { r = await findReceipt(env, budget, q, same); } catch {}
    if (r) {
      out = blank({price_kwh: r.price_kwh, source: 'receipt', source_url: r.source_url, notes: receiptNote(r)});
      out.fetched_at = r.paid_at; out.paid_at = r.paid_at;
    }
  }
  if (!out && stateTyp) out = typState(stateTyp);
  if (!out && t && t.kwh != null) {
    out = blank({price_kwh: t.kwh, session_fee: t.session || null, source: t.src, source_url: t.url, notes: `${t.note} (as of ${t.asof})` + (err ? ` Live lookup failed: ${err}.` : '')});
  }
  if (!out && q.afdc) {
    out = blank({price_kwh: afdcParse(q.afdc), source: 'afdc', source_url: 'https://afdc.energy.gov/stations/', notes: 'AFDC pricing text: ' + String(q.afdc).slice(0, 300)});
  }
  if (!out && typ) {   // national AFDC median for networks with no dcfctracker row
    out = blank({price_kwh: typ.price, source: 'typical', source_url: 'https://afdc.energy.gov/stations/', notes: `typical nationwide from ${typ.n} AFDC sites (median posted $/kWh)` + (err ? ` Live lookup failed: ${err}.` : '')});
  }
  if (!out) out = blank({source: 'unknown', notes: (t ? t.note + ' ' : '') + 'No price available for this network.' + (err ? ' Live lookup failed: ' + err + '.' : '')});
  out.cached = !!out._cached || !!q._neg; delete out._cached; delete out._weak;
  if (out.source === 'live') mem.set('res:' + key, {t: Date.now(), v: out});
  return out;
}

export async function priceOne(env, q0, budget) {
  const q = normQ(q0 && typeof q0 === 'object' ? q0 : {});
  const out = await priceCore(env, q, budget);
  out.status = await statusOne(env, q, budget);
  if (out.source === 'unknown') await logGap(env, budget, q.network, q.state);   // coverage loop: <=1 KV write per network+state per day
  out.checked_at = new Date().toISOString();   // when THIS request ran; fetched_at = when the underlying data was fetched
  return out;
}

export async function priceBatch(env, list) {
  const budget = {n: MAX_SUBREQ};
  const res = new Array(list.length);
  // fan out per-site lookups with concurrency 4; index loads are de-duplicated via `inflight`
  let next = 0;
  const worker = async () => { while (next < list.length) { const i = next++; res[i] = await priceOne(env, list[i], budget); } };
  await Promise.all([worker(), worker(), worker(), worker()]);
  return res;
}

// =====================================================================================================
// ---- station status + trust ----
// status = {state:'online'|'offline'|'unknown', ports_total, ports_available, ports_dc, dc_available, checked_at, source, trusted, reason}
// Live sources (2-min cache): ChargePoint station/info ports, Blink /v3/locations/{id} port status, IONNA station page
// ("CCS 8 of 8 Available ... Updated: 2 Minutes Ago"), Electrify America station-cache snapshot (site flag only; NOT live per-port).
// trusted: live source online + >=1 DC port available (>=1 port if types unknown) checked <=15 min ago; else AFDC E + confirmed <=90 d + open_date.
const TRUST_LIVE_MAX = 15 * 60 * 1000, AFDC_MAX = 90 * 24 * 3600 * 1000;
const OFFLINE_RE = /unavail|offline|out[_ ]?of|fault|inoperat|down|broken|error|disabled|unknown/i;
const isDcLevel = (...v) => v.some(x => /\bdc\b|level\s*3|level_3|fast/i.test(String(x || '')));

function emptyLive(source, extra) {
  return Object.assign({state: 'unknown', ports_total: null, ports_available: null, ports_dc: null, dc_available: null, checked_at: null, source, note: ''}, extra);
}
function fromPorts(source, ports, checked, extra) {   // ports: [{avail:bool, off:bool, dc:bool|null}]
  const total = ports.length, avail = ports.filter(p => p.avail).length, off = ports.filter(p => p.off).length;
  const dcKnown = ports.some(p => p.dc != null), dc = ports.filter(p => p.dc).length;
  return emptyLive(source, Object.assign({state: total === 0 ? 'unknown' : off === total ? 'offline' : 'online', ports_total: total, ports_available: avail,
    ports_dc: dcKnown ? dc : null, dc_available: dcKnown ? ports.filter(p => p.dc && p.avail).length : null, checked_at: new Date(checked).toISOString()}, extra));
}

async function liveChargepoint(env, budget, q) {
  const m = String(q.id || '').match(/(\d{4,})\s*$/);
  if (!m) return null;
  const {j} = await cpFetch(env, budget, m[1]);
  const ports = ((j.portsInfo || {}).ports || []).map(p => {
    const st = String(p.status || '').toLowerCase();
    return {avail: st === 'available', off: !st || OFFLINE_RE.test(st), dc: isDcLevel(p.level, p.dl)};
  });
  const o = fromPorts('chargepoint', ports, j._t);
  if (j.openCloseStatus && !/^open/i.test(j.openCloseStatus)) { o.state = 'offline'; o.note = 'ChargePoint openCloseStatus=' + j.openCloseStatus; }
  return o;
}

async function liveBlink(env, budget, q) {
  if (q.lat == null || q.lon == null) return null;
  const idx = await blinkIndex(env, budget);
  const m = blinkNearest(idx.sites, q.lat, q.lon, 150);
  if (!m) return null;
  const groups = await blinkDetails(budget, m.id);
  const ports = groups.flatMap(g => (g.chargers || []).map(c => {
    const st = String(c.status || '').toUpperCase();
    return {avail: st === 'AVAILABLE', off: !st || OFFLINE_RE.test(st), dc: isDcLevel(c.level, g.level, g.chargingRate) || (+c.maxPower || 0) >= 24000};
  }));
  const o = fromPorts('blink', ports, Date.now(), {note: 'Blink location ' + m.id + ' (' + m.dist + ' m match)'});
  const bi = idx.sites.find(x => x[0] === m.id);
  if (bi && bi[3] === 0) { o.state = 'offline'; o.note += '; index open=false'; }
  return o;
}

function ionnaAge(txt) {
  const t = String(txt || '').match(/Updated:\s*(just now|(\d+)\s*(second|minute|hour|day)s?\s*ago)/i);
  if (!t) return null;
  if (/just/i.test(t[1])) return 0;
  return +t[2] * {second: 1e3, minute: 6e4, hour: 36e5, day: 864e5}[t[3].toLowerCase()];
}
async function liveIonna(env, budget, q) {
  if (q.lat == null || q.lon == null) return null;
  const idx = await ionnaIndex(env, budget);
  const m = nearest(idx.sites, q.lat, q.lon, 150);
  if (!m || !m.site.link) return null;
  const r = await get(budget, m.site.link, {accept: 'text/html'});
  const html = await r.text();
  const i = html.indexOf('<strong>Connectors</strong>');
  if (i < 0) return emptyLive('ionna', {note: 'IONNA station page has no connector block', checked_at: null});
  const blk = html.slice(i, html.indexOf('</div>', i));
  const conns = [...blk.matchAll(/([A-Za-z0-9]+)\s+(\d+)\s+of\s+(\d+)\s+Available/g)].map(x => ({type: x[1], avail: +x[2], total: +x[3]}));
  const age = ionnaAge(blk);
  const open = m.site.status === 'open';
  if (!conns.length) return emptyLive('ionna', {state: open ? 'unknown' : 'offline', note: 'IONNA page: no "X of Y Available" text; site status=' + m.site.status});
  // CCS and NACS pins are usually on the same dispensers: use the larger connector group as the port count, not the sum
  const big = conns.reduce((a, b) => b.total > a.total ? b : a);
  return emptyLive('ionna', {state: !open ? 'offline' : 'online', ports_total: big.total, ports_available: big.avail, ports_dc: big.total, dc_available: big.avail,
    checked_at: age == null ? null : new Date(Date.now() - age).toISOString(), note: 'IONNA ' + conns.map(c => c.type + ' ' + c.avail + '/' + c.total).join(', ') + '; site ' + m.site.status});
}

async function liveEa(env, budget, q) {
  const sid = String(q.id || '').replace(/\D/g, '');
  if (!sid) return null;
  const r = await get(budget, 'https://api-prod.electrifyamerica.com/v2/locations/' + sid, {accept: 'application/json'});
  const j = await r.json();
  const lm = Date.parse(r.headers.get('last-modified') || '');
  const st = String(j.status || '').toUpperCase();
  const evs = Array.isArray(j.evses) ? j.evses.length : null;
  // Snapshot only (S3 station-cache; Last-Modified is hours old): site flag + EVSE count, no per-port availability.
  return emptyLive('ea', {state: st === 'UNAVAILABLE' ? 'offline' : st ? 'online' : 'unknown', ports_total: evs, ports_dc: evs, snapshot: true,
    checked_at: isFinite(lm) ? new Date(lm).toISOString() : null, note: 'EA station-cache snapshot status=' + (st || '?') + ' (no per-port availability exposed)'});
}

async function liveStatus(env, budget, q) {
  const cls = classify(q.network);
  const key = 'st:' + cls + ':' + (q.id || '') + ':' + (q.lat == null ? '' : q.lat.toFixed(4)) + ',' + (q.lon == null ? '' : q.lon.toFixed(4));
  const c = mem.get(key);
  if (c && Date.now() - c.t < STATUS_TTL) return c.v;
  let v = null;
  if (cls === 'chargepoint') v = await liveChargepoint(env, budget, q);
  else if (cls === 'blink') v = await liveBlink(env, budget, q);
  else if (cls === 'ionna' || cls === 'wawa' || cls === 'circlek') v = await liveIonna(env, budget, q);
  else if (cls === 'ea') v = await liveEa(env, budget, q);
  if (v) mem.set(key, {t: Date.now(), v});
  return v;
}

function afdcVerdict(q, now) {
  const st = String(q.afdc_status || '').trim().toUpperCase();
  if (!st) return {ok: false, why: 'no afdc fields'};
  if (st !== 'E') return {ok: false, why: 'afdc status ' + st};
  const d = Date.parse(q.afdc_confirmed);
  if (!isFinite(d)) return {ok: false, why: 'afdc never confirmed'};
  const day = new Date(d).toISOString().slice(0, 10);
  if (now - d > AFDC_MAX) return {ok: false, why: 'afdc confirmation stale ' + day};
  if (!String(q.afdc_open || '').trim()) return {ok: false, why: 'afdc no open_date'};
  return {ok: true, day};
}

export async function statusOne(env, q0, budget) {
  const q = q0._n ? q0 : Object.assign(normQ(q0 || {}), {_n: 1});
  return withHistory(env, await statusCore(env, q, budget), q);   // used_by_you + own-history trust
}
async function statusCore(env, q0, budget) {
  const q = q0._n ? q0 : Object.assign(normQ(q0 || {}), {_n: 1});
  const now = Date.now();
  let live = null, err = null;
  try { live = await liveStatus(env, budget, q); } catch (e) { err = String(e.message || e).slice(0, 80); }
  const budgetOut = !!err && /budget/.test(err);
  const out = {state: 'unknown', ports_total: null, ports_available: null, ports_dc: null, dc_available: null, checked_at: null, source: null, trusted: false, reason: ''};
  if (live) Object.assign(out, {state: live.state, ports_total: live.ports_total, ports_available: live.ports_available, ports_dc: live.ports_dc, dc_available: live.dc_available, checked_at: live.checked_at, source: live.source});
  if (out.ports_dc == null && q.dc_count != null && q.dc_count > 0) out.ports_dc = q.dc_count;
  if (live && live.snapshot) out.snapshot = true;
  const fresh = live && live.checked_at && now - Date.parse(live.checked_at) <= TRUST_LIVE_MAX;
  const perPort = live && live.ports_available != null && !live.snapshot;
  const dcKnown = live && live.dc_available != null;
  const liveAvail = perPort && (dcKnown ? live.dc_available >= 1 : live.ports_available >= 1);
  if (live && live.state === 'online' && fresh && liveAvail) {
    out.trusted = true; out.reason = 'live-available ' + (dcKnown ? live.dc_available + ' DC' : live.ports_available + ' port') + ' free via ' + live.source;
    return out;
  }
  const a = afdcVerdict(q, now);
  const why = [];
  if (budgetOut) why.push('budget');
  else if (err) why.push('live-error: ' + err);
  else if (!live) why.push('no live source for ' + (classify(q.network) || 'network'));
  else if (live.state === 'offline') why.push('live-offline' + (live.note ? ' (' + live.note + ')' : ''));
  else if (live.snapshot) why.push('ea snapshot only, no per-port availability');
  else if (live.state === 'unknown') why.push('live-unknown' + (live.note ? ' (' + live.note + ')' : ''));
  else if (!fresh) why.push('live-stale');
  else why.push(dcKnown && !live.ports_dc ? 'live-no-dc-ports' : 'live-no-free-' + (dcKnown ? 'dc' : 'port'));
  if (a.ok && !(live && live.state === 'offline')) {
    out.trusted = true;
    out.reason = 'afdc-confirmed ' + a.day + (budgetOut ? ' (budget)' : '') + (live && why[0] && !budgetOut ? '; ' + why[0] : '');
  } else out.reason = why.join('; ') + (a.ok ? '' : '; ' + a.why);
  return out;
}
