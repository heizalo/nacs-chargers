import {hav} from './robust.js';
// Trip mode: KV `trip` follows the car through the planned stops and pushes the NEXT stop (or the destination) when charging at a stop is done.
// Pure step function (tested in ../trip_test.mjs, no network) + tripTick orchestrator. Never writes KV unless something that matters changed.
export const KEY = 'trip', ARRIVE_M = 300, ARRIVE_CHG_M = 500, END_IDLE_MS = 90 * 60000, WAKE_GAP_MS = 600000, SNAP_MS = 300000, MAX_TRIES = 3, ROAD = 1.25, ROAD_RR = 1.15, MIN_OBS_MI = 15, RR_LOCK_MS = 600000, RR_NEAR_M = 1609, CEILING = 70, NOMOVE_MS = 3 * 3600000, NOMOVE_M = 805, DEST_M = 1609, SLEEP_EVERY = 10, MI = 1609.34;
const num = v => typeof v === 'number' && isFinite(v) ? v : null;
const clip = (s, n) => String(s == null ? '' : s).slice(0, n);

export function parseCar(R) { // whitelist: nothing else from Tesla is kept
  const c = R.charge_state || {}, d = Object.assign({}, R.drive_state || {}, R.location_data || {});
  return {cs: c.charging_state || null, soc: num(c.battery_level), limit: num(c.charge_limit_soc), door: typeof c.charge_port_door_open === 'boolean' ? c.charge_port_door_open : null,
    fast: !!c.fast_charger_present, shift: d.shift_state || null, speed: num(d.speed) || 0, lat: num(d.latitude), lon: num(d.longitude), odo: num((R.vehicle_state || {}).odometer)};
}

// body = the page's computed plan. Returns {trip} or {error}.
export function newTrip(b, now) {
  if (!b || !Array.isArray(b.stops) || b.stops.length > 12 || !b.destination) return {error: 'stops[] and destination required'};
  const pt = (p, i) => {
    const lat = num(p && p.lat), lon = num(p && p.lon);
    if (lat == null || lon == null || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
    return {name: clip(p.name, 120), address: clip(p.address, 160), lat, lon, key: clip(p.key, 60), distance_mi: num(p.distance_mi), est_kwh: num(p.est_kwh)};
  };
  const stops = b.stops.map((s, i) => { const p = pt(s, i); return p && {...p, network: clip(s.network, 40), id: clip(s.id, 60), status: 'pending', arrive: num(s.arrive), charge_to: num(s.charge_to)}; });
  const dest = pt(b.destination);
  if (!dest || stops.some(s => !s)) return {error: 'every stop and the destination need lat/lon'};
  const candidates = (Array.isArray(b.candidates) ? b.candidates : []).slice(0, 40).map(c => { const p = pt(c); return p && {...p, mile: num(c.mile), net: clip(c.net, 40)}; }).filter(Boolean);
  const lim = (v, d, lo, hi) => num(v) != null && v >= lo && v <= hi ? v : d;
  return {trip: {active: true, started_at: now, stops, destination: {...dest, status: 'pending'}, candidates, current_index: 0, last_poll: null, last_event: 'Trip started', log: [{ts: now, e: 'Trip started'}],
    auto_send: b.auto_send !== false, ceiling: lim(b.ceiling, CEILING, 50, 100), usable_kwh: lim(b.usable_kwh, 75, 30, 200), floor: lim(b.floor, 20, 0, 90), dest_floor: lim(b.dest_floor, 10, 0, 90), lead_min: lim(b.lead_min, 15, 1, 60),
    mode: 'parked', asleep: false, car: null, idle_since: null, last_wake: 0}};
}
export const sameTrip = (a, b) => a && b && a.active && JSON.stringify([a.stops.map(s => s.id + s.lat), a.destination.lat, a.destination.lon]) === JSON.stringify([b.stops.map(s => s.id + s.lat), b.destination.lat, b.destination.lon]);

const target = t => t.current_index < t.stops.length ? t.stops[t.current_index] : t.destination;
const tname = (t, i) => i < t.stops.length ? `Stop ${i + 1}` : 'the destination';
export function ev(t, now, e) { t.log = [...t.log, {ts: now, e}].slice(-20); t.last_event = e; }
export const pushText = x => (x.name && x.address ? x.name + ', ' + x.address : x.address || x.name).slice(0, 300); // name first so the car can snap to the charger POI

// One observation. car=null means asleep/unreachable (408). Mutates and returns t; flags: t.wake_now (caller wakes once).
export function step(t, car, now, L) { // L = {wh_per_mi_learned, wh_per_mi_n} from sessions.js, optional
  t.wake_now = false;
  if (!car) {
    t.asleep = true;
    if (t.mode === 'driving' && now - t.last_wake >= WAKE_GAP_MS) { t.last_wake = now; t.wake_now = true; ev(t, now, 'Car asleep while driving · wake requested'); }
    const c0 = t.car, d0 = c0 && c0.lat != null ? p => hav(c0.lat, c0.lon, p.lat, p.lon) : null;
    return autoEnd(t, now, d0 && d0(t.destination)) || idle(t, now, d0);
  }
  t.asleep = false;
  const moving = car.speed > 0;
  t.mode = car.cs === 'Charging' ? 'charging' : moving ? 'driving' : 'parked';
  if (car.lat != null && car.lon != null && (t.mode === 'charging' || !t.anchor || hav(t.anchor.lat, t.anchor.lon, car.lat, car.lon) > NOMOVE_M)) t.anchor = {lat: car.lat, lon: car.lon, ts: now}; // last place the car was seen to move from (charging = alive)
  t.car = {soc: car.soc, cs: car.cs, lat: car.lat, lon: car.lon, speed: car.speed, spd: moving ? Math.round(((t.car && t.car.spd) || car.speed) * 0.7 + car.speed * 0.3) : (t.car && t.car.spd) || 0, ts: now};
  if (t.mode === 'charging') t.base = null; // consumption baseline restarts after every charge
  const dist = p => car.lat != null && car.lon != null ? hav(car.lat, car.lon, p.lat, p.lon) : Infinity;
  const i = t.current_index, tg = target(t);
  if (i < t.stops.length) {
    const s = tg, d = dist(s), near = d <= ARRIVE_M || (d <= ARRIVE_CHG_M && (car.fast || car.cs === 'Charging'));
    if (['pending', 'sent', 'replan_needed'].includes(s.status) && near) { s.status = 'arrived'; delete s.push_due; ev(t, now, `Arrived at Stop ${i + 1}`); }
    if (s.status === 'arrived' && car.cs === 'Charging') { s.status = 'charging'; s.seen_charging = true; ev(t, now, `Charging at Stop ${i + 1}`); }
    const gone = car.door === false || car.soc != null && car.limit != null && car.soc >= car.limit - 2 || (['D', 'R'].includes(car.shift) && car.speed > 0);
    const complete = car.cs === 'Complete' && (s.status === 'arrived' || s.status === 'charging');
    // Disconnected after Charging = cable pulled: done at once if the port closed / limit reached / driving, else on the 2nd consecutive reading (one-poll glitch guard, early unplug).
    // Stopped/NoPower can be a charger fault: those still need `gone`. NoPower alone before Charging never counts.
    const cable = car.cs === 'Disconnected' && s.status === 'charging' && s.seen_charging;
    if (cable) s.disc = (s.disc || 0) + 1; else if (s.disc) delete s.disc;
    const ended = s.status === 'charging' && s.seen_charging && (cable ? gone || s.disc >= 2 : ['Stopped', 'NoPower'].includes(car.cs) && gone);
    if (complete || ended) {
      s.status = 'done'; ev(t, now, `Charging done at Stop ${i + 1} · ${car.cs}${car.soc != null ? ' · ' + car.soc + ' %' : ''}`);
      t.current_index = i + 1; const nx = target(t), isD = t.current_index >= t.stops.length;
      if (t.auto_send && nx.status === 'pending' && !nx.sent_at) {
        const kwh = num(nx.est_kwh), arrive = kwh != null && car.soc != null ? car.soc - kwh / t.usable_kwh * 100 : null, floor = isD ? t.dest_floor : t.floor;
        if (arrive == null || arrive >= floor) nx.push_due = 'charge done';
        else { // early unplug: try the candidates path first (swaps the stop + push_due 'reroute'), else flag replan
          if (!isD) reroute(t, car, now, L);
          if (t.stops[i + 1] === nx || isD) { nx.status = 'replan_needed'; ev(t, now, `Check: ${isD ? 'Destination' : 'Stop ' + (i + 2)} not reachable (${Math.round(arrive)} % arrival, floor ${floor} %) · replan`); }
        }
      }
    }
  }
  const cur = target(t);
  if (t.mode === 'driving') reroute(t, car, now, L);
  if (t.auto_send && cur.status === 'pending' && !cur.sent_at && !cur.push_due && t.mode === 'driving') { // precondition lead: push when the ETA is inside lead_min
    const eta = dist(cur) * ROAD / 1609.34 / Math.max((t.car && t.car.spd) || 0, 25) * 60;
    if (eta <= t.lead_min) { cur.push_due = 'lead time'; ev(t, now, `${tname(t, t.current_index)} is about ${Math.max(1, Math.round(eta))} min away · sending`); }
  }
  const dd = dist(t.destination);
  if (dd <= ARRIVE_M && !moving && (car.shift == null || car.shift === 'P') && car.cs !== 'Charging') return end(t, now, 'Arrived at destination');
  return autoEnd(t, now, dd) || idle(t, now, dist);
}
// AUTO-END: parked within 1 mi of the destination, or no movement > 0.5 mi for 3 h (asleep counts as parked). Returns t when it ended the trip.
function autoEnd(t, now, dd) {
  if (dd != null && dd <= DEST_M && (t.asleep || t.mode === 'parked')) return end(t, now, 'Trip ended: destination reached');
  if (now - (t.anchor ? t.anchor.ts : t.started_at) >= NOMOVE_MS) return end(t, now, 'Trip ended: no movement for 3 h');
  return null;
}
// Observed consumption -> projected arrival at the next stop -> re-target to the nearest reachable candidate when it falls below the floor.
// shortcut: remaining miles = straight line x 1.15, `mile` along the route is not used (car's route position unknown); upgrade when the page sends it.
function reroute(t, car, now, L) {
  const i = t.current_index, s = i < t.stops.length ? t.stops[i] : null;
  if (!s || car.soc == null || car.lat == null || !['pending', 'sent', 'replan_needed'].includes(s.status)) return;
  const b = t.base || (t.base = {soc: car.soc, odo: car.odo, lat: car.lat, lon: car.lon, mi: 0});
  if (car.odo == null) { const d = hav(b.lat, b.lon, car.lat, car.lon) / MI; if (d >= 2) { b.mi += d; b.lat = car.lat; b.lon = car.lon; } }
  const mi = car.odo != null && b.odo != null ? car.odo - b.odo : b.mi, dsoc = b.soc - car.soc;
  let w = null, src;
  if (mi >= MIN_OBS_MI && dsoc > 0) { w = dsoc / 100 * t.usable_kwh * 1000 / mi; src = 'trip'; }
  else if (L && L.wh_per_mi_n >= 10 && L.wh_per_mi_learned > 0) { w = L.wh_per_mi_learned; src = 'learned'; }
  else { const m = num(s.distance_mi), k = num(s.est_kwh); w = m > 0 && k != null ? k * 1000 / m : 280; src = 'plan'; }
  const arr = (p, from, to) => from - hav(p.lat, p.lon, to.lat, to.lon) / MI * ROAD_RR * w / 1000 / t.usable_kwh * 100;
  const proj = arr(car, car.soc, s);
  s.projected_arrive = Math.round(proj * 10) / 10; s.whmi_used = Math.round(w); s.whmi_source = src;
  const dOld = hav(car.lat, car.lon, s.lat, s.lon);
  if (proj >= t.floor && s.status === 'replan_needed') { s.status = s.sent_at ? 'sent' : 'pending'; ev(t, now, `Stop ${i + 1} reachable again (${Math.round(proj)} % arrival) · replan cleared`); } // flag was sticky: a stop flagged early never got its lead-time push
  if (proj >= t.floor || dOld < RR_NEAR_M || now - (t.rerouted_at || 0) < RR_LOCK_MS) return;
  const nx = i + 1 < t.stops.length ? t.stops[i + 1] : t.destination, nxFloor = i + 1 < t.stops.length ? t.floor : t.dest_floor;
  const best = (t.candidates || []).filter(c => (c.lat !== s.lat || c.lon !== s.lon) && hav(car.lat, car.lon, c.lat, c.lon) < dOld && hav(c.lat, c.lon, s.lat, s.lon) < dOld
      && arr(car, car.soc, c) >= t.floor && arr(c, t.ceiling || CEILING, nx) >= nxFloor).sort((a, c) => hav(car.lat, car.lon, a.lat, a.lon) - hav(car.lat, car.lon, c.lat, c.lon))[0];
  if (!best) { if (s.status !== 'replan_needed') { s.status = 'replan_needed'; delete s.push_due; ev(t, now, `Check: Stop ${i + 1} not reachable (${Math.round(proj)} % arrival, floor ${t.floor} %) · replan`); } return; }
  const kwh = d => Math.round(d / MI * ROAD_RR * w) / 1000;
  const old = {name: s.name, address: s.address, arrive_pct: Math.round(proj)};
  const n = {name: best.name, address: best.address, lat: best.lat, lon: best.lon, key: best.key, distance_mi: null, est_kwh: kwh(hav(car.lat, car.lon, best.lat, best.lon)), network: best.net || '', id: best.key || '', status: 'pending', arrive: null, charge_to: t.ceiling || CEILING, replaced: old, projected_arrive: Math.round(arr(car, car.soc, best) * 10) / 10, whmi_used: Math.round(w), whmi_source: src};
  t.stops[i] = n; if (num(nx.est_kwh) != null) nx.est_kwh = kwh(hav(best.lat, best.lon, nx.lat, nx.lon));
  t.rerouted_at = now; if (t.auto_send) n.push_due = 'reroute';
  ev(t, now, `Rerouted: Stop ${i + 1} → ${best.name} (${old.name} would arrive at ${old.arrive_pct} %)`);
}
function idle(t, now, dist) { // 90 min parked/asleep away from every stop -> auto-end
  const away = !dist || t.stops.every(s => dist(s) > ARRIVE_M);
  if ((t.asleep || t.mode === 'parked') && away) {
    if (!t.idle_since) t.idle_since = now;
    else if (now - t.idle_since >= END_IDLE_MS) return end(t, now, 'Trip ended: parked away from every stop for 90 min');
  } else t.idle_since = null;
  return t;
}
function end(t, now, why) { t.active = false; t.ended_at = now; ev(t, now, why); return t; }

// The push that is due (at most one), or null. Idempotent: a stop with sent_at is never pushed again.
export function dueSend(t) {
  const x = target(t); if (!t.active || !x.push_due || x.sent_at || (x.tries || 0) >= MAX_TRIES) return null;
  return {text: t.current_index < t.stops.length ? pushText(x) : (x.address || x.name).slice(0, 300), index: t.current_index}; // destination: the typed address only
}
export function applyPush(t, ok, now) {
  const x = target(t), what = tname(t, t.current_index), why = x.push_due;
  if (ok) { x.sent_at = now; x.status = 'sent'; delete x.push_due; ev(t, now, `${what} sent to car (${why})`); }
  else { x.tries = (x.tries || 0) + 1; ev(t, now, `${what} send failed (${x.tries}/${MAX_TRIES})`); }
  return t;
}

// ---- orchestrator: deps = {readCar: () => {status, body}, send: text => ok, wake: () => void} ----
const sig = t => JSON.stringify({...t, last_poll: 0, car: 0, anchor: 0, wake_now: 0, base: t.base && [t.base.soc, t.base.odo, Math.floor(t.base.mi)], stops: t.stops.map(s => ({...s, projected_arrive: 0, whmi_used: 0}))}); // live estimates alone never cost a KV write
export async function tripTick(env, deps, now = Date.now()) {
  const raw = await env.TOKENS.get(KEY); if (!raw) return {skip: 'no trip'};
  const t0 = JSON.parse(raw); if (!t0.active) return {skip: 'inactive'};
  const tg0 = t0.current_index < t0.stops.length ? t0.stops[t0.current_index] : null;
  const every = t0.asleep ? SLEEP_EVERY : t0.mode === 'charging' || (tg0 && (tg0.status === 'charging' || tg0.status === 'arrived')) ? 1 : 2; // minutes between polls: stateless (cron fires every minute, parity decides); 1 min from arrival until the stop is done (covers the unplug)

  if (Math.floor(now / 60000) % every) return {skip: 'cadence'};
  let car = null, t = JSON.parse(raw);
  try {
    const r = await deps.readCar();
    if (r.status === 200 && r.body && r.body.response) car = parseCar(r.body.response); else if (r.status !== 408) return {skip: 'tesla ' + r.status};
  } catch (e) { return {skip: 'error'}; }
  const L = car && t0.mode === 'driving' && deps.learned ? await deps.learned().catch(() => null) : null;
  step(t, car, now, L); t.last_poll = now;
  if (t.wake_now) await deps.wake().catch(() => {});
  const due = dueSend(t);
  if (due) applyPush(t, await deps.send(due.text).catch(() => false), now);
  delete t.wake_now;
  if (sig(t) !== sig(t0) || now - (t0.last_poll || 0) >= (t.asleep ? SLEEP_EVERY * 60000 : SNAP_MS) || !t.active) await env.TOKENS.put(KEY, JSON.stringify(t));
  return {polled: true, mode: t.mode, active: t.active, pushed: !!due};
}

// page-facing view: no secrets exist in the trip, but keep the shape explicit
export const publicTrip = t => !t ? {ok: true, active: false} : {ok: true, active: !!t.active, started_at: t.started_at, ended_at: t.ended_at || null, current_index: t.current_index, mode: t.mode, asleep: !!t.asleep,
  last_poll: t.last_poll, last_event: t.last_event, auto_send: t.auto_send, car: t.car ? {soc: t.car.soc, charging_state: t.car.cs, ts: t.car.ts} : null,
  stops: t.stops.map(s => ({name: s.name, address: s.address, lat: s.lat, lon: s.lon, network: s.network, id: s.id, key: s.key, status: s.status, sent_at: s.sent_at || null, projected_arrive: s.projected_arrive ?? null, whmi_used: s.whmi_used ?? null, whmi_source: s.whmi_source || null, replaced: s.replaced || null})),
  destination: {name: t.destination.name, address: t.destination.address, lat: t.destination.lat, lon: t.destination.lon, key: t.destination.key, status: t.destination.status, sent_at: t.destination.sent_at || null}, log: t.log};
