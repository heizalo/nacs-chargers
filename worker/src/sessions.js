import {networkAt} from './robust.js';
// Charging/consumption logger. Pure helpers (tested in ../sessions_test.mjs) + one orchestrator.
// Never wakes the car: it only calls the shared car(env,false) reader, which reads vehicle_data only when state is online.
export const USABLE_KWH = 75, IDLE_CLOSE_MS = 40 * 60000, TTL = 400 * 86400, SLACK = 60000;
// minutes between polls. Cron is */30 (KV free tier: 1k writes/day), so 'charging' is effectively 30 min too: every tick polls.
const EVERY = {charging: 30, awake: 30, asleep: 120};

export const nextPollTs = (mode, now) => now + (EVERY[mode] || 30) * 60000;
export const shouldPoll = (st, now) => !st || !st.next_poll_ts || now >= st.next_poll_ts - SLACK; // slack: cron jitter
export const modeFor = d => d.stale ? 'asleep' : d.charging_state === 'Charging' ? 'charging' : 'awake';

const r4 = v => typeof v === 'number' ? Math.round(v * 1e4) / 1e4 : null;
// Whitelist: nothing else from Tesla (VIN etc.) is ever stored.
export const toSample = d => ({ts: d.ts, state: d.state, battery_level: d.battery_level, battery_range: d.battery_range,
  charging_state: d.charging_state, charger_power: d.charger_power, charger_voltage: d.charger_voltage,
  charger_actual_current: d.charger_actual_current, charge_energy_added: d.charge_energy_added,
  charge_miles_added_rated: d.charge_miles_added_rated, time_to_full_charge: d.time_to_full_charge,
  charge_limit_soc: d.charge_limit_soc, odometer: d.odometer, lat: r4(d.lat), lon: r4(d.lon),
  outside_temp: d.outside_temp ?? null, speed: d.speed ?? null});

// Returns {open, closed}: open = session still running (or null), closed = finished session (or null).
export function stepSession(open, s) {
  const charging = s.charging_state === 'Charging';
  if (charging && !open) open = {start_ts: s.ts, start_soc: s.battery_level, lat: s.lat, lon: s.lon, last_ts: s.ts, max_kw: 0, kwh: 0, samples: []};
  if (charging) {
    const kw = s.charger_power || 0;
    return {open: {...open, last_ts: s.ts, max_kw: Math.max(open.max_kw, kw), kwh: s.charge_energy_added ?? open.kwh,
      samples: [...open.samples, [s.ts, s.battery_level, kw]]}, closed: null};
  }
  return {open: null, closed: open ? closeSession(open) : null};
}
export function closeSession(o) {
  const last = o.samples[o.samples.length - 1];
  return {...o, end_ts: o.last_ts, end_soc: last ? last[1] : o.start_soc, kwh_added: o.kwh, minutes: Math.round((o.last_ts - o.start_ts) / 60000)};
}
export const idleClose = (open, now) => open && now - open.last_ts > IDLE_CLOSE_MS ? closeSession(open) : null;

// Wh/mi between two consecutive non-charging samples; null when unusable.
export function segment(a, b) {
  if (!a || a.charging || b.charging_state === 'Charging') return null;
  const mi = b.odometer - a.odo, dsoc = a.soc - b.battery_level;
  if (!(mi >= 2) || !(dsoc > 0)) return null;
  return (dsoc / 100 * USABLE_KWH * 1000) / mi;
}
export const median = xs => { const s = [...xs].sort((p, q) => p - q), m = s.length >> 1; return !s.length ? null : s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
export function addSegment(c, v) {
  const segs = [...((c && c.segs) || []), Math.round(v)].slice(-100);
  return {segs, median: Math.round(median(segs)), n: segs.length};
}
const lastOf = s => ({ts: s.ts, soc: s.battery_level, odo: s.odometer, charging: s.charging_state === 'Charging'});

export async function learned(env) {
  const c = JSON.parse((await env.TOKENS.get('log:consumption')) || 'null');
  return {wh_per_mi_learned: c ? c.median : null, wh_per_mi_n: c ? c.n : 0};
}
async function putSession(env, o, closed) {
  const v = closed ? {...closed, network: await networkAt(env, closed.lat, closed.lon)} : o;
  const meta = {start_ts: v.start_ts, end_ts: closed ? closed.end_ts : null, start_soc: v.start_soc, end_soc: closed ? closed.end_soc : null,
    kwh_added: closed ? closed.kwh_added : v.kwh, minutes: closed ? closed.minutes : null, max_kw: v.max_kw, lat: v.lat, lon: v.lon, network: v.network};
  await env.TOKENS.put('log:session:' + v.start_ts, JSON.stringify(v), {expirationTtl: TTL, metadata: meta});
}
const dayOf = ts => new Date(ts).toISOString().slice(0, 10);

// readCar = () => shared car(env,false) result. Caller wraps in try/catch-free; errors land in log:last_error.
export async function logTick(env, readCar, now = Date.now()) {
  const put = (k, v) => env.TOKENS.put(k, JSON.stringify(v));
  const raw = await env.TOKENS.get('log:state'); let written = raw;
  const putState = async v => { const j = JSON.stringify(v); if (j !== written) { written = j; await env.TOKENS.put('log:state', j); } }; // KV write quota: only on change
  const putErr = async msg => { const o = JSON.parse((await env.TOKENS.get('log:last_error')) || 'null'); if (!o || o.msg !== msg) await put('log:last_error', {ts: now, msg}); };
  let st = JSON.parse(raw || 'null') || {mode: 'awake'};
  try {
    const openTs = st.open;
    if (openTs) { // session left dangling (car went to sleep mid-charge)
      const o = JSON.parse((await env.TOKENS.get('log:session:' + openTs)) || 'null');
      const c = o && idleClose(o, now);
      if (!o || c) { if (c) await putSession(env, o, c); st = {...st, open: null}; }
    }
    if (!shouldPoll(st, now)) { await putState(st); return {polled: false}; }
    const d = await readCar();
    const mode = d.upstream_status ? 'awake' : modeFor(d); // upstream error: don't assume asleep
    if (d.upstream_status) await putErr('vehicle_data http ' + d.upstream_status);
    st = {...st, mode, next_poll_ts: nextPollTs(mode, now)};
    if (!d.stale && d.ts !== (st.last && st.last.ts)) {
      const s = toSample(d), sk = [s.battery_level, s.charging_state, s.odometer, s.lat, s.lon, s.charger_power, s.speed].join();
      if (s.charging_state === 'Charging' || sk !== (st.last && st.last.sk)) await env.TOKENS.put('log:sample:' + s.ts, JSON.stringify(s), {expirationTtl: TTL, metadata: s}); // metadata lets list() serve /samples cheaply; a sample equal to the previous one is not written (quota)
      const seg = segment(st.last, s);
      if (seg != null) await put('log:consumption', addSegment(JSON.parse((await env.TOKENS.get('log:consumption')) || 'null'), seg));
      const o = st.open ? JSON.parse((await env.TOKENS.get('log:session:' + st.open)) || 'null') : null;
      const {open, closed} = stepSession(o, s);
      if (closed) await putSession(env, o, closed);
      else if (open) await putSession(env, open);
      const day = dayOf(s.ts);
      st = {...st, last: {...lastOf(s), sk}, open: open ? open.start_ts : null, day, day_n: (st.day === day ? st.day_n : 0) + 1};
    }
    await putState(st);
    return {polled: true, mode};
  } catch (e) {
    await putErr(String(e.message || e).slice(0, 200));
    await putState({...st, next_poll_ts: nextPollTs('awake', now)});
    return {polled: false, error: true};
  }
}

export async function listAll(env, prefix) {
  const out = []; let cursor;
  do { const r = await env.TOKENS.list({prefix, cursor}); out.push(...r.keys); cursor = r.list_complete ? null : r.cursor; } while (cursor);
  return out;
}
export async function sessionsList(env, full) {
  const ks = (await listAll(env, 'log:session:')).slice(-50).reverse();
  if (!full) return ks.map(k => k.metadata).filter(Boolean);
  return Promise.all(ks.map(async k => JSON.parse(await env.TOKENS.get(k.name))));
}
export async function samplesList(env, days) {
  const min = Date.now() - days * 86400000;
  return (await listAll(env, 'log:sample:')).map(k => k.metadata).filter(m => m && m.ts >= min);
}
export async function logStatus(env) {
  const st = JSON.parse((await env.TOKENS.get('log:state')) || 'null') || {};
  const err = JSON.parse((await env.TOKENS.get('log:last_error')) || 'null');
  const today = dayOf(Date.now());
  return {mode: st.mode || null, next_poll_ts: st.next_poll_ts || null, last_sample_ts: st.last ? st.last.ts : null,
    samples_today: st.day === today ? st.day_n : 0, sessions_count: (await listAll(env, 'log:session:')).length, last_error: err};
}
