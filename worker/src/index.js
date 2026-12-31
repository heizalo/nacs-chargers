import {handleWaypoints} from './waypoints.js';
import {logTick, learned, sessionsList, samplesList, logStatus} from './sessions.js';
import {putIfChanged, refreshChain, seedTokens, selftest, healthDegraded, getCurves, countKV, flushStats, kvStats, VERSION} from './robust.js';
import {terrain} from './terrain.js';
import {mapkitToken} from './mapkit.js';
import {gapsList, ingestReceipts, ingestPosted} from './coverage.js';
import {KEY as TRIP_KEY, newTrip, sameTrip, publicTrip, tripTick, ev as tripEv} from './trip.js';
import {sendNav, status as vcpStatus, waypointString, placeIdCached, PAIRED_KEY} from './vcp.js';
import {planSync} from './plansync.js';
import {priceOne, priceBatch, statusOne, rateLimited} from './price.js';

const ORIGIN = 'https://heizalo.github.io';
const ORIGINS = new Set([ORIGIN, 'https://nacs-chargers.pages.dev']); // GitHub Pages primary + Cloudflare Pages mirror (GitHub's runner queue stalled for hours on 2026-12-30)
const allowed = o => ORIGINS.has(o);
const AUTH = 'https://fleet-auth.prd.vn.cloud.tesla.com/oauth2/v3/token';
const API = 'https://fleet-api.prd.na.vn.cloud.tesla.com';

const cors = o => ({
  'Access-Control-Allow-Origin': allowed(o) ? o : 'null',
  'Access-Control-Allow-Methods': 'POST, GET, PUT, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, x-pin',
  'Access-Control-Max-Age': '86400',
  'Vary': 'Origin',
});
const json = (o, status, origin) => new Response(JSON.stringify(o), {
  status, headers: {'Content-Type': 'application/json', ...cors(origin)},
});
function safeEq(a, b) {
  if (a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

const refresh = (env, t) => refreshChain(env, t, {auth: AUTH, client_id: env.TESLA_CLIENT_ID});

async function nav(env, tok, text) {
  const r = await fetch(`${API}/api/1/vehicles/${env.TESLA_VIN}/command/navigation_request`, {
    method: 'POST',
    headers: {'Authorization': 'Bearer ' + tok, 'Content-Type': 'application/json'},
    body: JSON.stringify({type: 'share_ext_content_raw', locale: 'en-US', timestamp_ms: Date.now(), value: {'android.intent.extra.TEXT': text}}),
  });
  const body = await r.json().catch(() => ({}));
  return {status: r.status, body};
}

async function send(env, text) {
  let t = JSON.parse((await env.TOKENS.get('tokens')) || 'null');
  if (!t || !t.refresh_token) throw new Error('no tokens in KV');
  if (!t.access_token || Date.now() > t.expires_at - 60000) t = await refresh(env, t);
  let res = await nav(env, t.access_token, text);
  if (res.status === 401) { t = await refresh(env, t); res = await nav(env, t.access_token, text); }
  return res;
}

async function getTok(env) {
  let t = JSON.parse((await env.TOKENS.get('tokens')) || 'null');
  if (!t || !t.refresh_token) throw new Error('no tokens in KV');
  if (!t.access_token || Date.now() > t.expires_at - 60000) t = await refresh(env, t);
  return t;
}
// Authenticated Fleet API call for the car (VIN never leaves the Worker). Retries once on 401.
async function vapi(env, path, method = 'GET') {
  let t = await getTok(env);
  const go = () => fetch(`${API}/api/1/vehicles/${env.TESLA_VIN}${path}`, {method, headers: {'Authorization': 'Bearer ' + t.access_token}});
  let r = await go();
  if (r.status === 401) { t = await refresh(env, t); r = await go(); }
  const body = await r.json().catch(() => ({}));
  return {status: r.status, body};
}

// Fleet API signed_command transport for the VCP signer (VIN stays in the Worker). Retries once on 401.
async function signedCommand(env, b64) {
  let t = await getTok(env);
  const go = () => fetch(`${API}/api/1/vehicles/${env.TESLA_VIN}/signed_command`, {method: 'POST', headers: {'Authorization': 'Bearer ' + t.access_token, 'Content-Type': 'application/json'}, body: JSON.stringify({routable_message: b64})});
  let r = await go();
  if (r.status === 401) { t = await refresh(env, t); r = await go(); }
  return {status: r.status, body: await r.json().catch(() => ({}))};
}
const vcpDeps = env => ({signedCommand: b => signedCommand(env, b), now: () => Date.now(), rand: n => crypto.getRandomValues(new Uint8Array(n))});
const sleep = ms => new Promise(r => setTimeout(r, ms));
const CAR_TTL = 120, WAKE_GAP = 600, CACHE_PUT_GAP = 600000;
let memCar = null; // car_cache lives here for CAR_TTL; KV gets it at most once per 10 min (a write per /car poll burned the quota)

async function car(env, wake) {
  const kvc = JSON.parse((await env.TOKENS.get('car_cache')) || 'null'), now = Date.now();
  const cache = memCar && (!kvc || memCar.ts > kvc.ts) ? memCar : kvc;
  if (cache && cache.data && now - cache.ts < CAR_TTL * 1000) return {...cache.data, ok: true, stale: false, cached: true, cache_age_s: Math.round((now - cache.ts) / 1000)};
  const read = () => vapi(env, '/vehicle_data?endpoints=charge_state%3Bdrive_state%3Blocation_data%3Bvehicle_state%3Bclimate_state');
  let state = 'unknown', res = null;
  const st = await vapi(env, '');
  if (st.status === 200 && st.body.response) state = st.body.response.state || 'unknown';
  if (state === 'asleep' && wake) {
    const lw = Number(await env.TOKENS.get('last_wake')) || 0;
    if (now - lw > WAKE_GAP * 1000) {
      await env.TOKENS.put('last_wake', String(now));
      await vapi(env, '/wake_up', 'POST');
      for (let i = 0; i < 6 && !(res && res.status === 200); i++) { await sleep(5000); res = await read(); }
    }
  }
  if (!res && state !== 'asleep' && state !== 'offline') res = await read();
  if (res && res.status === 200 && res.body.response) {
    const R = res.body.response, c = R.charge_state || {}, vs = R.vehicle_state || {}, cl = R.climate_state || {}, d = Object.assign({}, R.drive_state || {}, R.location_data || {});
    const num = v => typeof v === 'number' && isFinite(v) ? v : null;
    const gps_ts = d.gps_as_of ? d.gps_as_of * 1000 : (num(d.timestamp) || (num(d.latitude) != null ? now : null));
    const data = {state: 'online', battery_level: c.battery_level, battery_range: c.battery_range, est_battery_range: c.est_battery_range,
      charging_state: c.charging_state, charge_limit_soc: c.charge_limit_soc, charger_power: c.charger_power, time_to_full_charge: c.time_to_full_charge,
      lat: num(d.latitude), lon: num(d.longitude), heading: num(d.heading), gps_ts, speed: d.speed, ts: now,
      charger_voltage: c.charger_voltage, charger_actual_current: c.charger_actual_current, charge_energy_added: c.charge_energy_added,
      charge_miles_added_rated: c.charge_miles_added_rated, odometer: num(vs.odometer), outside_temp: num(cl.outside_temp)}; // whitelist: vehicle_state also holds the VIN
    memCar = {data, ts: now};
    if (!kvc || now - kvc.ts >= CACHE_PUT_GAP) await env.TOKENS.put('car_cache', JSON.stringify(memCar));
    return {ok: true, ...data, stale: false};
  }
  const out = {ok: true, state, stale: true, lat: null, lon: null, heading: null, gps_ts: null, ts: now, cache_age_s: cache ? Math.round((now - cache.ts) / 1000) : null};
  if (cache && cache.data) Object.assign(out, cache.data, {state, stale: true, ts: cache.ts});
  if (res && res.status !== 408 && res.status !== 200) out.upstream_status = res.status;
  return out;
}

const TRIP_CRON = '* * * * *';
let lastCron = null;   // KV puts of the last cron run seen by this isolate (not persisted: persisting would cost a write)
const runSelftest = (env, light, c) => selftest(env, {light, version: VERSION, vcheck: async () => (await vapi(env, '')).status,
  price: () => priceOne(env, {network: 'ChargePoint', id: '20419431'}, {n: 44, ro: true}),
  kvw: () => ({this_request: c ? c.n : null, last_cron: lastCron})});

export default {
  async fetch(req, env0, ctx) {
    const c = {n: 0}, env = countKV(env0, c);
    if (ctx && ctx.waitUntil) ctx.waitUntil(flushStats(env).catch(() => {}));
    const origin = req.headers.get('Origin') || '';
    const url = new URL(req.url);
    if (req.method === 'OPTIONS') return new Response(null, {status: 204, headers: cors(origin)});
    if (url.pathname === '/health') return json({ok: true, degraded: await healthDegraded(env)}, 200, origin);
    if (['/selftest', '/curves', '/admin/seed_tokens'].includes(url.pathname)) {
      if (!safeEq(req.headers.get('x-pin') || '', String(env.API_PIN))) return json({ok: false, error: 'bad pin'}, 401, origin);
      try {
        if (url.pathname === '/admin/seed_tokens') {
          if (req.method !== 'POST') return json({ok: false, error: 'POST required'}, 405, origin);
          const r = await seedTokens(env, await req.json().catch(() => null));
          return json(r.body, r.status, origin);
        }
        if (req.method !== 'GET') return json({ok: false, error: 'GET required'}, 405, origin);
        if (url.pathname === '/curves') return json({ok: true, ...await getCurves(env)}, 200, origin);
        return json(await runSelftest(env, url.searchParams.get('light') === '1', c), 200, origin);
      } catch (e) { return json({ok: false, error: String(e.message || e).slice(0, 200)}, 500, origin); }
    }
    if (url.pathname === '/kvstats') {   // PIN-gated: today's KV writes by key prefix
      if (!safeEq(req.headers.get('x-pin') || '', String(env.API_PIN))) return json({ok: false, error: 'bad pin'}, 401, origin);
      try { return json({ok: true, ...await kvStats(env)}, 200, origin); } catch (e) { return json({ok: false, error: String(e.message || e).slice(0, 200)}, 500, origin); }
    }
    if (url.pathname === '/gaps' || url.pathname === '/prices/ingest') {   // PIN-gated coverage loop
      if (!safeEq(req.headers.get('x-pin') || '', String(env.API_PIN))) return json({ok: false, error: 'bad pin'}, 401, origin);
      try {
        if (url.pathname === '/gaps') {
          if (req.method !== 'GET') return json({ok: false, error: 'GET required'}, 405, origin);
          return json(await gapsList(env, Math.min(Math.max(Number(url.searchParams.get('days')) || 7, 1), 14)), 200, origin);
        }
        if (req.method !== 'POST') return json({ok: false, error: 'POST required'}, 405, origin);
        const b = await req.json().catch(() => null);
        const r = b && !Array.isArray(b) && b.posted ? await ingestPosted(env, b) : await ingestReceipts(env, b);
        return json(r.body, r.status, origin);
      } catch (e) { return json({ok: false, error: String(e.message || e).slice(0, 200)}, 500, origin); }
    }
    if (url.pathname === '/plan') { // cross-device plan sync: PIN-gated, newest wins, writes only when the plan changed
      if (!safeEq(req.headers.get('x-pin') || '', String(env.API_PIN))) return json({ok: false, error: 'bad pin'}, 401, origin);
      try { const r = await planSync(env, req.method, req.method === 'PUT' ? await req.text() : ''); return json(r.body, r.status, origin); }
      catch (e) { return json({ok: false, error: String(e.message || e).slice(0, 200)}, 500, origin); }
    }
    if (url.pathname === '/send' && req.method === 'POST') {
      if (!safeEq(req.headers.get('x-pin') || '', String(env.API_PIN))) return json({ok: false, error: 'bad pin'}, 401, origin);
      const b = await req.json().catch(() => ({}));
      const text = typeof b.text === 'string' ? b.text.trim() : '';
      if (!text || text.length > 300) return json({ok: false, error: 'text required, max 300 chars'}, 400, origin);
      try {
        const r = await send(env, text);
        const resp = r.body && r.body.response;
        if (r.status === 200 && resp && resp.result) return json({ok: true, queued: !!resp.queued}, 200, origin);
        return json({ok: false, status: r.status, error: r.body}, 502, origin);
      } catch (e) { return json({ok: false, status: 500, error: String(e.message || e)}, 500, origin); }
    }
    if (['/trip', '/trip/start', '/trip/stop'].includes(url.pathname)) { // trip mode: PIN-gated; KV writes only on change
      if (!safeEq(req.headers.get('x-pin') || '', String(env.API_PIN))) return json({ok: false, error: 'bad pin'}, 401, origin);
      try {
        const cur = JSON.parse((await env.TOKENS.get(TRIP_KEY)) || 'null');
        if (url.pathname === '/trip') return req.method === 'GET' ? json(publicTrip(cur), 200, origin) : json({ok: false, error: 'GET required'}, 405, origin);
        if (req.method !== 'POST') return json({ok: false, error: 'POST required'}, 405, origin);
        if (url.pathname === '/trip/stop') {
          if (!cur || !cur.active) return json(publicTrip(cur), 200, origin);
          cur.active = false; cur.ended_at = Date.now(); tripEv(cur, cur.ended_at, 'Trip ended by you');
          await env.TOKENS.put(TRIP_KEY, JSON.stringify(cur)); return json(publicTrip(cur), 200, origin);
        }
        const r = newTrip(await req.json().catch(() => null), Date.now());
        if (r.error) return json({ok: false, error: r.error}, 400, origin);
        if (sameTrip(cur, r.trip)) return json({...publicTrip(cur), resumed: true}, 200, origin);
        await env.TOKENS.put(TRIP_KEY, JSON.stringify(r.trip)); return json(publicTrip(r.trip), 200, origin);
      } catch (e) { return json({ok: false, error: String(e.message || e).slice(0, 200)}, 500, origin); }
    }
    if (['/vcp/status', '/trip/send_route', '/place_id'].includes(url.pathname)) { // signed VCP path: PIN-gated; /send above is untouched
      if (!safeEq(req.headers.get('x-pin') || '', String(env.API_PIN))) return json({ok: false, error: 'bad pin'}, 401, origin);
      try {
        if (url.pathname === '/vcp/status') {
          if (req.method !== 'GET') return json({ok: false, error: 'GET required'}, 405, origin);
          let fs = null;
          if (url.searchParams.get('check') === '1') {   // the ONE read-only Fleet call: POST /vehicles/fleet_status
            let t = await getTok(env);
            const go = () => fetch(`${API}/api/1/vehicles/fleet_status`, {method: 'POST', headers: {'Authorization': 'Bearer ' + t.access_token, 'Content-Type': 'application/json'}, body: JSON.stringify({vins: [env.TESLA_VIN]})});
            let r = await go(); if (r.status === 401) { t = await refresh(env, t); r = await go(); }
            fs = r.status === 200 ? await r.json().catch(() => null) : null;
            const st0 = await vcpStatus(env, fs);
            if (st0.paired !== 'unknown') await putIfChanged(env, PAIRED_KEY, st0.paired);
            return json({ok: true, ...st0, fleet_status_http: r.status}, 200, origin);
          }
          const known = await env.TOKENS.get(PAIRED_KEY), st = await vcpStatus(env, null);
          return json({ok: true, ...st, paired: known === 'true' ? true : known === 'false' ? false : 'unknown'}, 200, origin);
        }
        if (url.pathname === '/place_id') {
          if (req.method !== 'GET') return json({ok: false, error: 'GET required'}, 405, origin);
          const r = await placeIdCached(env, url.searchParams.get('name') || '', Number(url.searchParams.get('lat')), Number(url.searchParams.get('lon')), url.searchParams.get('network'), fetch);
          return json(r, r.ok ? 200 : (r.not_configured ? 503 : 404), origin);
        }
        if (req.method !== 'POST') return json({ok: false, error: 'POST required'}, 405, origin);
        const b = await req.json().catch(() => ({}));
        if (!env.VCP_PRIVATE_KEY) return json({ok: false, error: 'VCP_PRIVATE_KEY is not set; signed routes are disabled'}, 503, origin);
        if (!b.force && await env.TOKENS.get(PAIRED_KEY) !== 'true') return json({ok: false, error: 'key not confirmed paired with the car; pair it (see spikes/vcp_pairing_steps.md) then GET /vcp/status?check=1'}, 409, origin);
        const all = [...(Array.isArray(b.stops) ? b.stops : []), b.destination];
        if (!b.destination || all.length > 11) return json({ok: false, error: 'stops (max 10) and destination required'}, 400, origin);
        for (const x of all) if (x && !x.place_id && x.name && Number.isFinite(Number(x.lat)) && Number.isFinite(Number(x.lon))) {   // resolve missing Place IDs
          const r = await placeIdCached(env, x.name, Number(x.lat), Number(x.lon), x.network, fetch);
          if (!r.ok) return json({ok: false, error: r.error}, r.not_configured ? 503 : 404, origin);
          x.place_id = r.place_id;
        }
        const wp = waypointString(b.stops, b.destination);
        if (!wp) return json({ok: false, error: 'every stop and the destination need a Google place_id'}, 400, origin);
        const soe = Number(b.arrival_soc);
        const r = await sendNav(env, {waypoints: wp, arrivalSoe: soe > 0 && soe <= 100 ? Math.round(soe) : 0}, vcpDeps(env));
        const note = 'Non-Tesla chargers appear as plain stops; the car plans no charging at them.';
        return r.ok ? json({ok: true, result: r.result, raw_status: r.raw_status, note}, 200, origin)
          : json({ok: false, error: r.error, raw_status: r.raw_status || null, note}, 502, origin);
      } catch (e) { return json({ok: false, error: String(e.message || e).slice(0, 200)}, 500, origin); }
    }
    if (url.pathname === '/send_waypoints' && req.method === 'POST') {
      const b = await req.json().catch(() => ({}));
      if (!safeEq(req.headers.get('x-pin') || String(b.pin || ''), String(env.API_PIN))) return json({ok: false, error: 'bad pin'}, 401, origin);
      try {
        const cmd = async (name, body) => {
          let t = await getTok(env);
          const go = () => fetch(`${API}/api/1/vehicles/${env.TESLA_VIN}/command/${name}`, {method: 'POST', headers: {'Authorization': 'Bearer ' + t.access_token, 'Content-Type': 'application/json'}, body: JSON.stringify(body)});
          let r = await go();
          if (r.status === 401) { t = await refresh(env, t); r = await go(); }
          return {status: r.status, body: await r.json().catch(() => ({}))};
        };
        const r = await handleWaypoints(b, cmd);
        return json(r.body, r.status, origin);
      } catch (e) { return json({ok: false, error: String(e.message || e).slice(0, 200)}, 500, origin); }
    }
    if (url.pathname === '/car' && req.method === 'GET') {
      if (!safeEq(req.headers.get('x-pin') || '', String(env.API_PIN))) return json({ok: false, error: 'bad pin'}, 401, origin);
      try { return json({...await car(env, url.searchParams.get('wake') === '1'), ...await learned(env)}, 200, origin); }
      catch (e) { return json({ok: false, error: String(e.message || e).slice(0, 200)}, 500, origin); }
    }
    if (['/sessions', '/samples', '/log_status'].includes(url.pathname) && req.method === 'GET') {
      if (!safeEq(req.headers.get('x-pin') || '', String(env.API_PIN))) return json({ok: false, error: 'bad pin'}, 401, origin);
      try {
        if (url.pathname === '/sessions') return json({ok: true, sessions: await sessionsList(env, url.searchParams.get('full') === '1')}, 200, origin);
        if (url.pathname === '/samples') return json({ok: true, samples: await samplesList(env, Math.min(Math.max(Number(url.searchParams.get('days')) || 7, 1), 60))}, 200, origin);
        return json({ok: true, ...await logStatus(env)}, 200, origin);
      } catch (e) { return json({ok: false, error: String(e.message || e).slice(0, 200)}, 500, origin); }
    }
    if (url.pathname === '/mapkit_token') { // MapKit JS JWT, no PIN; only for the Pages origin (the JWT's origin claim pins it too)
      if (req.method !== 'GET') return json({ok: false, error: 'GET required'}, 405, origin);
      if (!allowed(origin)) return json({ok: false, error: 'origin not allowed'}, 403, origin);
      try { const t = await mapkitToken(env, origin); /* token origin must match the page's origin */ return json({token: t.token, expires_at: t.expires_at}, 200, origin); }
      catch (e) { return json({ok: false, error: 'mapkit unavailable'}, 500, origin); }
    }
    if (url.pathname === '/terrain') {
      if (req.method !== 'GET') return json({ok: false, error: 'GET required'}, 405, origin);
      if (await rateLimited(env, req.headers.get('CF-Connecting-IP') || 'anon')) return json({ok: false, error: 'rate limited'}, 429, origin);
      try { const r = await terrain(env, Object.fromEntries(url.searchParams)); return json(r.body, r.status, origin); }
      catch (e) { return json({ok: false, error: String(e.message || e).slice(0, 200)}, 500, origin); }
    }
    if (url.pathname === '/price' || url.pathname === '/prices' || url.pathname === '/status') {
      // Public pricing data: no PIN. Per-IP limit ~60 req/min (per-isolate memory; protects free tier).
      if (await rateLimited(env, req.headers.get('CF-Connecting-IP') || 'anon')) return json({ok: false, error: 'rate limited'}, 429, origin);
      try {
        if (url.pathname === '/status' && req.method === 'GET') {
          const q = Object.fromEntries(url.searchParams);
          return json({ok: true, status: await statusOne(env, q, {n: 44})}, 200, origin);
        }
        if (url.pathname === '/price' && req.method === 'GET') {
          const q = Object.fromEntries(url.searchParams);
          return json(await priceOne(env, q, {n: 44}), 200, origin);
        }
        if (url.pathname === '/prices' && req.method === 'POST') {
          const b = await req.json().catch(() => null);
          const list = Array.isArray(b) ? b : b && b.stations;
          if (!Array.isArray(list) || list.length > 60) return json({ok: false, error: 'array of up to 60 stations required'}, 400, origin);
          return json(await priceBatch(env, list.map(x => x && typeof x === 'object' ? x : {})), 200, origin);
        }
      } catch (e) { return json({ok: false, error: String(e.message || e).slice(0, 200)}, 500, origin); }
      return json({ok: false, error: 'method not allowed'}, 405, origin);
    }
    return json({ok: false, error: 'not found'}, 404, origin);
  },
  async scheduled(event, env0, ctx) {
    const c = {n: 0}, env = countKV(env0, c);
    ctx.waitUntil(flushStats(env).catch(() => {}));
    if (event.cron === TRIP_CRON) { // every minute: returns at once when no trip is active (one KV read, no write, no Tesla call)
      return ctx.waitUntil(tripTick(env, {
        readCar: () => vapi(env, '/vehicle_data?endpoints=charge_state%3Bdrive_state%3Blocation_data%3Bvehicle_state'), learned: () => learned(env),
        send: async text => { const r = await send(env, text), x = r.body && r.body.response; return r.status === 200 && !!(x && x.result); },
        wake: () => vapi(env, '/wake_up', 'POST')}).catch(() => {}));
    }
    ctx.waitUntil(logTick(env, () => car(env, false)).then(() => runSelftest(env, true, c)).then(() => { lastCron = c.n; }).catch(() => {}));
  },
};
