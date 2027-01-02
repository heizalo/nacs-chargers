// Public rate-limited key; visible to anyone by design. Replace to rotate.
const KEY = 'GFcJDcM8cLHkPwBKLJ6pgBpW9Gn9w9QNC7JDLhPd';
const BASE = 'https://developer.nlr.gov/api/alt-fuel-stations/v1/';
const API = BASE + 'nearest.json';

// Drop Tesla-run networks, sort by distance. Mirrored in test_smoke.py.
// ccs=true (the 'Also show CCS chargers' toggle) also keeps CCS sites; Tesla networks are dropped either way.
function plugs(s, key, type) { // {n ports, kw} for connector `key` (TESLA | J1772COMBO), or null if the site has none
  const u = (s.ev_charging_units || []).map(x => x.connectors?.[key]).filter(c => c && c.port_count);
  if (u.length) return {n: u.reduce((n, c) => n + c.port_count, 0), kw: Math.max(...u.map(c => c.power_kw || 0))};
  return (s.ev_connector_types || []).includes(key) ? {n: 0, kw: 0} : null;
}
function filterStations(list, ccs) {
  return list.filter(s => s.ev_network !== 'Tesla' && s.ev_network !== 'Tesla Destination')
             .filter(s => !ccs || plugs(s, 'TESLA') || plugs(s, 'J1772COMBO'))
             .sort((a, b) => a.distance - b.distance);
}

// AFDC nearest.json dropped its `location` param (HTTP 422), so geocode text via Nominatim (free, no key, CORS).
async function geocode(q) {
  const r = await fetch('https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=us&q=' + encodeURIComponent(q));
  if (!r.ok) throw new Error('Geocoder HTTP ' + r.status);
  const j = await r.json();
  if (!j.length) throw new Error('Could not find "' + q + '"');
  return {latitude: +j[0].lat, longitude: +j[0].lon};
}

async function search(loc) { // loc: {latitude, longitude}
  const p = new URLSearchParams({api_key: KEY, radius: 50, fuel_type: 'ELEC', ev_charging_level: 'dc_fast',
    ev_connector_type: 'TESLA', status: 'E', limit: 50, ...loc});
  if (showCcs) p.delete('ev_connector_type');
  const r = await fetch(API + '?' + p);
  const t = await r.text();
  if (!r.ok) throw new Error('HTTP ' + r.status + ': ' + t.slice(0, 300));
  return filterStations(JSON.parse(t).fuel_stations, showCcs);
}


// ---- geometry (pure; tested by test_smoke.py via node). Points are [lon, lat]. ----
const R_MI = 3958.8, rad = x => x * Math.PI / 180;
function swapCandidates(list, center, skipIds, radius = 10) { // chargers within radius mi (straight line) of center [lat, lon], nearest first; radius 'all' = every one; skipIds = the stop itself + other planned stops
  return list.filter(x => !skipIds.has(x.id)).map(x => ({s: x, d: hav([center[1], center[0]], [x.longitude, x.latitude])})).filter(x => radius === 'all' || x.d <= radius).sort((a, b) => a.d - b.d);
}
function hav(a, b) {
  const dl = rad(b[1] - a[1]), dn = rad(b[0] - a[0]);
  const h = Math.sin(dl / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dn / 2) ** 2;
  return 2 * R_MI * Math.asin(Math.sqrt(h));
}
function cumMiles(line) { const c = [0]; for (let i = 1; i < line.length; i++) c.push(c[i - 1] + hav(line[i - 1], line[i])); return c; }
// Project point p onto polyline -> {along: miles from start, off: miles from route}.
function project(line, cum, p) {
  const k = Math.cos(rad(p[1])); let best = {off: Infinity, along: 0};
  for (let i = 0; i < line.length - 1; i++) {
    const ax = (line[i][0] - p[0]) * k, ay = line[i][1] - p[1], bx = (line[i + 1][0] - p[0]) * k, by = line[i + 1][1] - p[1];
    const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
    const t = L ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L)) : 0;
    const q = [line[i][0] + t * (line[i + 1][0] - line[i][0]), line[i][1] + t * (line[i + 1][1] - line[i][1])];
    const off = hav(p, q);
    if (off < best.off) best = {off, along: cum[i] + t * (cum[i + 1] - cum[i])};
  }
  return best;
}
// Split a [lon,lat] route at route-miles (ascending) -> miles.length+1 arrays; piece i ends at miles[i], the last runs to the route end.
function splitLegs(line, miles) {
  const cum = cumMiles(line), tot = cum[cum.length - 1], at = m => {
    let i = 0; while (i < line.length - 2 && cum[i + 1] < m) i++;
    const t = cum[i + 1] > cum[i] ? (m - cum[i]) / (cum[i + 1] - cum[i]) : 0; return [line[i][0] + t * (line[i + 1][0] - line[i][0]), line[i][1] + t * (line[i + 1][1] - line[i][1])];
  }, cuts = [0, ...miles.map(m => Math.max(0, Math.min(tot, m))), tot];
  return cuts.slice(1).map((m, i) => [at(cuts[i]), ...line.filter((_, k) => cum[k] > cuts[i] && cum[k] < m), at(m)]);
}
function simplify(line, max = 100) { // evenly thin to <= max points, keep last
  if (line.length <= max) return line;
  const step = Math.ceil((line.length - 1) / (max - 1)), out = line.filter((_, i) => i % step === 0);
  if (out[out.length - 1] !== line[line.length - 1]) out.push(line[line.length - 1]);
  return out;
}
const toWkt = line => 'LINESTRING(' + line.map(p => p[0].toFixed(4) + ' ' + p[1].toFixed(4)).join(', ') + ')';
// Non-Tesla stations along a route, ordered by miles from start.
function orderAlong(list, line, maxOff = 3.5, ccs) {
  const cum = cumMiles(line);
  return filterStations(list, ccs).map(s => ({...s, ...project(line, cum, [s.longitude, s.latitude])}))
    .filter(s => s.off <= maxOff).sort((a, b) => a.along - b.along);
}
// Clean AFDC station_name for display: drop a 'City, ST ' prefix, '@' -> 'at', a trailing site code (4+ digits or #n),
// and ' - ' -> ' · ' when it separates brand from place (short first part or the network name), else ', '. Raw name stays in title attrs and sent text.
function displayName(raw, network) {
  let n = String(raw || '').replace(/\s+/g, ' ').trim();
  n = n.replace(/^[A-Z][\w.'’ ]{1,24},\s*[A-Z]{2}\s+(?=\S)/, '').replace(/\s*\([^()]*,\s*[A-Z]{2}\)$/, '').replace(/\s*@\s*/g, ' at ').replace(/\s+(#\d+|\d{4,})$/, '').trim();
  const parts = n.split(/\s+[-–—]\s+/).filter(Boolean), net = String(network || '').toLowerCase();
  if (parts.length > 1) n = parts.reduce((a, p, i) => a + (i === 0 ? '' : (parts[0].split(' ').length <= 4 || (net && parts[0].toLowerCase().startsWith(net)) ? ' · ' : ', ')) + p);
  return n || String(raw || '').trim();
}
// Raw AFDC network id -> brand name, once. Unknown ids fall back to Title Case with underscores as spaces.
const NET_LABELS = {RIVIAN_ADVENTURE: 'Rivian', 'EVGO NETWORK': 'EVgo', EVGO: 'EVgo', IONNA: 'IONNA', 'ELECTRIFY AMERICA': 'Electrify America', CHARGEPOINT: 'ChargePoint', 'CHARGEPOINT NETWORK': 'ChargePoint', BP_PULSE: 'bp pulse', SHELL_RECHARGE: 'Shell Recharge', FRANCIS: 'Francis', '7CHARGE': '7Charge', BLINK: 'Blink', 'BLINK NETWORK': 'Blink', MERCEDES: 'Mercedes-Benz'};
function networkLabel(raw) {
  const r = String(raw || '').trim(); if (!r) return 'Unknown network';
  return NET_LABELS[r.toUpperCase()] || r.replace(/_/g, ' ').toLowerCase().replace(/(^|\s)(\S)/g, (m, s, c) => s + c.toUpperCase());
}
const gSearch = s => `https://www.google.com/maps/search/?api=1&query=${s.latitude},${s.longitude}`;
const addrOf = s => `${s.street_address}, ${s.city}, ${s.state} ${s.zip}`;
function gDir(origin, stops, dest) { // stops ordered; origin/dest are "lat,lng" strings
  let u = `https://www.google.com/maps/dir/?api=1&origin=${origin}&destination=${dest}`;
  if (stops.length) u += '&waypoints=' + stops.map(s => `${s.latitude},${s.longitude}`).join('|');
  return u;
}

// ---- charging plan math (pure; tested by plan_test.mjs). All results are ESTIMATES. ----
// SoC (%) left after driving `miles` from `soc`%, at whPerMi Wh/mi, with `kwh` usable kWh.
const socAfter = (miles, soc, whPerMi, kwh) => soc - miles * whPerMi / 1000 / kwh * 100;
// chargers: [{id, name, mile, kw, nacs}] (mile = miles from start). Greedy: farthest reachable stop (NACS preferred over CCS),
// charge only as much as needed to reach the next stop/destination with `reserve`, capped at maxCharge, minutes = kWh/(0.65*min(kw,250)).
function planCharging(routeMiles, chargers, startSoc, o = {}) {
  const {whPerMi = 280, kwh = 75, reserve = 10, maxCharge = 90} = o;
  const cons = m => m * whPerMi / 1000 / kwh * 100, list = [...chargers].sort((a, b) => a.mile - b.mile);
  const mins = (from, to, kw) => (to - from) / 100 * kwh / (0.65 * Math.min(kw > 0 ? kw : 150, 250)) * 60;
  const fin = s => { s.minutes = mins(s.arrive, s.chargeTo, s.kw); s.kwhAdded = (s.chargeTo - s.arrive) / 100 * kwh; }; // kWh added at the stop
  const stops = []; let pos = 0, soc = startSoc;
  for (let i = 0; i < 12; i++) {
    if (soc - cons(routeMiles - pos) >= reserve) {
      const last = stops[stops.length - 1];
      if (last) { last.chargeTo = Math.min(maxCharge, Math.max(last.arrive, reserve + cons(routeMiles - last.mile))); fin(last); }
      return {feasible: true, needed: stops.length > 0, stops, arriveSoc: (last ? last.chargeTo : soc) - cons(routeMiles - pos)};
    }
    const ok = list.filter(c => c.mile > pos + 0.05 && c.mile < routeMiles && soc - cons(c.mile - pos) >= reserve);
    const pick = ok.filter(c => c.nacs).pop() || ok.pop();
    if (!pick) return {feasible: false, needed: true, stops, arriveSoc: null, gapFrom: pos, soc};
    const prev = stops[stops.length - 1], arrive = soc - cons(pick.mile - pos);
    if (prev) { prev.chargeTo = Math.min(maxCharge, Math.max(prev.arrive, reserve + cons(pick.mile - prev.mile))); fin(prev); }
    stops.push({...pick, arrive, chargeTo: maxCharge, minutes: 0, kwhAdded: 0});
    pos = pick.mile; soc = maxCharge;
  }
  return {feasible: false, needed: true, stops, arriveSoc: null, gapFrom: pos, soc};
}
// Model Y LR taper (battery SoC % -> max kW), linear interpolation; minutes integrated in 1% steps, power = min(stationKw, curve); /CHG_EFF for losses + ramp-up.
const CAR_CURVE = [[0, 250], [20, 250], [40, 170], [60, 110], [80, 70], [90, 40], [100, 20]], CHG_EFF = 0.88;
const carCurve = soc => { const c = CAR_CURVE; if (soc <= c[0][0]) return c[0][1]; for (let i = 1; i < c.length; i++) if (soc <= c[i][0]) return c[i - 1][1] + (c[i][1] - c[i - 1][1]) * (soc - c[i - 1][0]) / (c[i][0] - c[i - 1][0]); return c[c.length - 1][1]; };
function chargeMinutes(fromSoc, toSoc, stationKw, kWh = 75) {
  const cap = stationKw > 0 ? stationKw : 150; let min = 0;
  for (let x = fromSoc; x < toSoc - 1e-9; x += 1) { const step = Math.min(1, toSoc - x); min += step / 100 * kWh / (Math.min(cap, carCurve(x + step / 2)) * CHG_EFF) * 60; }
  return min;
}
// ---- planner v2 (pure): floor/ceiling, trusted-only, convenience-scored stop choice ----
// Tunable weights. Score = pos*posScore - det*detourPenalty + ports*freeStalls + kw*power - price*priceNorm. posScore: 1 inside [posLo,posHi] of the reachable range,
// ramps up from 0 below posLo, falls to `edge` at 100% (never the absolute edge). Detour penalty (per mile off-route): <=1 mi cheap, 1-3 mi medium, >3 mi heavy.
const SPEED_FACTOR = 1.12; // OSRM demo durations are conservative: real highway pace ~12% faster (shortcut: applied to whole routes, not only highway-dominant segments; upgrade with steps=true class data)
const TIME_VALUE = 15, NATIONAL_RATE = 0.48, MODE_TV = {fastest: 60, cheapest: 3}, MODES = ['fastest', 'balanced', 'cheapest'], BEAM = {k: 4, depth: 5, width: 2}; // $/h of your time per mode (Balanced = the user's Advanced value); $/kWh fallback; beam caps: candidates per slot, stops per plan, survivors per mode per level
const CEIL_DEF = 70; // default 'charge up to %' (floor stays 20); a saved car_ceil keeps its value
const PLAN_DEFAULTS = {mode: 'balanced', timeValue: TIME_VALUE, maxDetour: 3, priority: 'stops', minStalls: 1, minKw: 100, allowUnverified: false, buffer: 2, speed: SPEED_FACTOR}; // the Advanced settings (plan_adv_v1); one place for defaults
const PRIORITY_W = {stops: {pos: 4.5}, cheap: {price: 2}, detour: {det: 2.5}}; // 'Fewer stops' | 'Cheaper' | 'Shorter detour' -> weight overrides on PLAN_W
const PLAN_W = {stalls: 1.5, pos: 3, posLo: 0.7, posHi: 0.95, edge: 0.6, det: 1, detNear: 0.5, detMid: 1.5, detFar: 4, ports: 0.8, kw: 0.6, price: 0.4};
const reachableMiles = (soc, floor, kwh, whMi) => Math.max(0, soc - floor) / 100 * kwh * 1000 / whMi;
// ---- terrain (pure): Worker /terrain hops -> mean consumption factor between two route miles. hops [{dist_mi, factor, ...}] cover the whole leg; their cumulative length is scaled to the routed miles. ----
function hopFactor(hops, miles) { // -> (a, b) => distance-weighted mean hop factor over route miles a..b (a >= b gives the factor at a)
  const tot = hops.reduce((s, h) => s + h.dist_mi, 0), k = tot > 0 ? miles / tot : 1, seg = []; let c = 0;
  hops.forEach(h => { seg.push({a: c, b: c + h.dist_mi * k, f: isFinite(h.factor) && h.factor > 0 ? h.factor : 1}); c += h.dist_mi * k; });
  return (a, b) => {
    if (!seg.length) return 1; a = Math.max(0, Math.min(miles, a)); b = Math.max(0, Math.min(miles, b));
    if (!(b > a + 1e-9)) return (seg.find(x => a < x.b) || seg[seg.length - 1]).f;
    let w = 0, s = 0; seg.forEach(x => { const o = Math.min(b, x.b) - Math.max(a, x.a); if (o > 0) { w += o; s += o * x.f; } }); return w > 0 ? s / w : 1;
  };
}
// ---- adaptive consumption (pure) ----
// Observed Wh/mi since `base` ({soc, odo, lat, lon}) from a /car snapshot; null under 15 miles driven or when SoC did not drop. Odometer delta, else straight-line fallback.
function tripObserved(base, snap, kwh) {
  if (!base || !snap || typeof snap.battery_level !== 'number' || typeof base.soc !== 'number') return null;
  let mi = typeof snap.odometer === 'number' && typeof base.odo === 'number' ? snap.odometer - base.odo
    : typeof snap.lat === 'number' && typeof base.lat === 'number' ? hav([base.lon, base.lat], [snap.lon, snap.lat]) : null;
  if (!(mi >= 15) || !(base.soc > snap.battery_level)) return null;
  return {whMi: (base.soc - snap.battery_level) / 100 * kwh * 1000 / mi, miles: mi};
}
// Recompute the REMAINING stops (mile > pos) of a pickStops plan at a different Wh/mi without changing which stops are used.
// a: {whMi, pos (route miles driven), soc (% now)}; s: {kwh, floor, ceiling, buffer, destFloor, miles, factor}. Mutates plan.stops[].arrive/chargeTo/minutes/kwhAdded; sets plan.adapt = {whMi, bad}.
function adaptStops(plan, a, s) {
  const F = typeof s.factor === 'function' ? s.factor : null, cons = (m, from) => m * a.whMi * (F && from != null ? F(from, from + m) : 1) / 1000 / s.kwh * 100;
  let leave = a.soc, p = a.pos, bad = null; const rem = plan.stops.map((c, i) => ({c, i})).filter(x => x.c.mile > a.pos + 0.5);
  rem.forEach(({c, i}, k) => {
    const nx = rem[k + 1], nMile = nx ? nx.c.mile : s.miles, arrive = leave - cons(c.mile - p, p) - cons(c.off > 0 ? c.off : 0);
    if (arrive < s.floor - 1e-9 && !bad) bad = {n: i + 1, arrive};
    const want = Math.min(s.ceiling, (nx ? s.floor : s.destFloor) + s.buffer + cons(nMile - c.mile, c.mile));
    c.arrive = arrive; c.chargeTo = c.edited ? Math.max(arrive, c.chargeTo) : Math.max(arrive, want); c.minutes = chargeMinutes(Math.max(0, arrive), c.chargeTo, c.kw, s.kwh); c.kwhAdded = (c.chargeTo - arrive) / 100 * s.kwh;
    leave = c.chargeTo; p = c.mile;
  });
  const end = leave - cons(s.miles - p, p); if (plan.feasible) { plan.arriveSoc = end; if (end < s.destFloor - 1e-9 && !bad) bad = {n: 0, arrive: end}; }
  plan.adapt = {whMi: a.whMi, bad}; return plan;
}
// Auto re-target (pure): the plan's n-th stop (1-based) fails at the observed Wh/mi -> replacement charger id or null.
// stops: adaptStops-updated plan.stops; a {whMi, pos, soc}; chargers planChargers() rows; s {kwh, floor, ceiling, destFloor, miles, factor}.
// Rule: the stop's backup if reachable at >= floor from where the car is (or leaves the previous stop); else the nearest trusted charger ahead of that point, before the bad stop. Either way the next stop / destination must stay reachable after charging to the ceiling.
function retargetPick(stops, n, a, chargers, s) {
  const F = typeof s.factor === 'function' ? s.factor : null, cons = (m, from) => m * a.whMi * (F && from != null ? F(from, from + m) : 1) / 1000 / s.kwh * 100;
  const bad = stops[n - 1], prev = n >= 2 && stops[n - 2].mile > a.pos + 0.5 ? stops[n - 2] : null, nx = stops[n];
  if (!bad) return null;
  const pMile = prev ? prev.mile : a.pos, pLeave = prev ? prev.chargeTo : a.soc, nMile = nx ? nx.mile : s.miles, nFloor = nx ? s.floor : s.destFloor, nOff = nx && nx.off > 0 ? nx.off : 0;
  const used = new Set(stops.map(c => c.id));
  const ok = c => c.trusted === true && !used.has(c.id) && c.mile > pMile + 0.5 && c.mile < nMile - 0.05
    && pLeave - cons(c.mile - pMile, pMile) - cons(c.off > 0 ? c.off : 0) >= s.floor - 1e-9 && s.ceiling - cons(nMile - c.mile, c.mile) - cons(nOff) >= nFloor - 1e-9;
  const bk = bad.backup && chargers.find(c => c.id === bad.backup.id);
  if (bk && ok(bk)) return bk.id;
  const near = chargers.filter(c => ok(c) && c.mile < bad.mile - 0.05).sort((x, y) => x.mile - y.mile)[0];
  return near ? near.id : null;
}
// One-line summary of terrain + weather for a set of hops: mean % change and the two largest terms (constants mirror worker/terrain.js).
function terrainSummary(hops) {
  const D = hops.reduce((s, h) => s + (h.dist_mi > 0 ? h.dist_mi : 0), 0); if (!(D > 0)) return null;
  const mean = fn => hops.reduce((s, h) => s + (h.dist_mi > 0 ? fn(h) * h.dist_mi : 0), 0) / D;
  const climb = mean(h => h.climb_ft != null ? (h.climb_ft - 0.6 * (h.descent_ft || 0)) / 1000 * 0.035 * (100 / h.dist_mi) : 0),
    temp = mean(h => h.temp_f == null ? 0 : h.temp_f < 60 ? 0.0025 * (60 - h.temp_f) : h.temp_f > 85 ? 0.0015 * (h.temp_f - 85) : 0),
    wind = mean(h => h.wind_head_mph == null ? 0 : h.wind_head_mph > 0 ? 0.006 * h.wind_head_mph : 0.003 * h.wind_head_mph), rain = mean(h => h.precip ? 0.05 : 0);
  const tw = hops.filter(h => h.temp_f != null && h.dist_mi > 0), tF = tw.length ? tw.reduce((s, h) => s + h.temp_f * h.dist_mi, 0) / tw.reduce((s, h) => s + h.dist_mi, 0) : null;
  const terms = [{v: climb, t: climb > 0 ? 'climbs' : 'descents'}, {v: temp, t: tF == null ? '' : Math.round(tF) + '°F'}, {v: wind, t: wind > 0 ? 'headwind' : 'tailwind'}, {v: rain, t: 'rain'}]
    .filter(x => Math.abs(x.v) >= 0.005 && x.t).sort((a, b) => Math.abs(b.v) - Math.abs(a.v)).slice(0, 2).map(x => x.t);
  const pct = Math.round((mean(h => isFinite(h.factor) ? h.factor : 1) - 1) * 100);
  return {pct, terms, text: `Terrain and weather: ${pct >= 0 ? '+' : '−'}${Math.abs(pct)}%` + (terms.length ? ` (${terms.join(', ')})` : '')};
}
// legProfile {miles, soc}; chargers [{id,name,mile,kw,nacs,trusted,price,ports}] (mile = along the route); settings {whPerMi,kwh,floor=20,ceiling=70,buffer=2,allowUnverified,exclude:[ids]}.
// Only c.trusted === true is ever auto-picked; with allowUnverified, untrusted chargers may fill a gap no trusted charger can (flagged unverified).
// -> {feasible, needed, stops:[{...c, arrive, chargeTo, minutes, kwhAdded, unverified}], arriveSoc, gapFrom, soc, gapUnv (an untrusted charger could fill the gap)}
function pickStops(legProfile, chargers, settings = {}) {
  const {whPerMi = 280, kwh = 75, floor = 20, ceiling = CEIL_DEF, buffer = PLAN_DEFAULTS.buffer, allowUnverified = PLAN_DEFAULTS.allowUnverified, maxDetour = PLAN_DEFAULTS.maxDetour, minStalls = PLAN_DEFAULTS.minStalls, minKw = PLAN_DEFAULTS.minKw, priority = PLAN_DEFAULTS.priority} = settings, miles = legProfile.miles;
  const W = {...PLAN_W, ...(PRIORITY_W[priority] || {})};
  const fr = new Set(settings.force || []), ex = new Set(settings.exclude || []), F = typeof legProfile.factor === 'function' ? legProfile.factor : null; // F(a, b): terrain factor between route miles
  const cons = (m, from) => m * whPerMi * (F && from != null ? F(from, from + m) : 1) / 1000 / kwh * 100; // %SoC to drive m miles starting at route mile `from`
  const reachAt = (soc, pos) => { let r = reachableMiles(soc, floor, kwh, whPerMi); for (let k = 0; k < 2 && F; k++) r = reachableMiles(soc, floor, kwh, whPerMi * F(pos, pos + r)); return r; };
  const pinned = new Set(Object.values(settings.pin || {})), list = [...chargers].filter(c => !ex.has(c.id) && (pinned.has(c.id) || !(c.off > maxDetour) && !(c.kw > 0 && c.kw < minKw))) /* a hand-picked charger skips the detour / kW filters */.sort((a, b) => a.mile - b.mile), stops = [];
  const ov = settings.depart || {}, destFloor = settings.destFloor != null ? settings.destFloor : floor;
  const clampOv = (st, v) => Math.max(st.arrive, Math.min(100, v)); // user-edited depart %
  const fin = (st, nextMile) => { const edited = ov[st.id] != null; st.edited = edited; st.chargeTo = edited ? clampOv(st, ov[st.id]) : Math.max(st.arrive, Math.min(ceiling, (nextMile >= miles ? destFloor : floor) + buffer + cons(nextMile - st.mile, st.mile))); st.minutes = chargeMinutes(st.arrive, st.chargeTo, st.kw, kwh); st.kwhAdded = (st.chargeTo - st.arrive) / 100 * kwh; };
  const offOf = c => c.off > 0 ? c.off : 0;
  const scoreOf = (c, d, reach) => { // d = miles from the current position along the route
    const u = reach > 0 ? Math.min(1, (d + offOf(c)) / reach) : 1;
    const posS = u < W.posLo ? u / W.posLo : u <= W.posHi ? 1 : 1 - (1 - W.edge) * (u - W.posHi) / (1 - W.posHi);
    const o = offOf(c), pen = o <= 1 ? o * W.detNear : o <= 3 ? W.detNear + (o - 1) * W.detMid : W.detNear + 2 * W.detMid + (o - 3) * W.detFar;
    const ports = c.ports == null ? 0.5 : Math.min(c.ports, 8) / 8, kw = Math.min(c.kw > 0 ? c.kw : 150, 350) / 350, pr = c.price == null ? 0.5 : Math.min(c.price / 0.8, 1);
    const stall = c.ports != null && c.ports < minStalls ? W.stalls : 0; // soft: prefer >= minStalls free stalls
    const sc = W.pos * posS - W.det * pen + W.ports * ports + W.kw * kw - W.price * pr - stall;
    return {score: Math.round(sc * 1000) / 1000, detour_mi: Math.round(o * 10) / 10, range_used_pct: Math.round(u * 100)};
  };
  const best = (cs, pos, reach) => { let b = null; cs.forEach(c => { const x = scoreOf(c, c.mile - pos, reach); if (!b || x.score > b.x.score + 1e-9 || (Math.abs(x.score - b.x.score) <= 1e-9 && c.mile > b.c.mile)) b = {c, x}; }); return b && {...b.c, ...b.x}; };
  // Backup per stop: best other trusted charger reachable from the previous stop's final leave % (or the start) and from which the next stop / destination is reachable after charging to the ceiling.
  const withBackups = res => { res.stops.forEach((s, i) => {
    const nx = res.stops[i + 1], nMile = nx ? nx.mile : miles, nFloor = nx ? floor : destFloor, nOff = nx ? offOf(nx) : 0, pMile = i ? res.stops[i - 1].mile : 0, pLeave = i ? res.stops[i - 1].chargeTo : legProfile.soc;
    const ok = list.filter(c => c.trusted === true && !res.stops.some(x => x.id === c.id) && c.mile > pMile + 0.05 && c.mile < nMile - 0.05
      && pLeave - cons(c.mile - pMile, pMile) - cons(offOf(c)) >= floor - 1e-9 && ceiling - cons(nMile - c.mile, c.mile) - cons(nOff) >= nFloor - 1e-9);
    const b = best(ok, pMile, reachAt(pLeave, pMile));
    s.backup = b ? {id: b.id, name: b.name, detour_mi: b.detour_mi, ports_available: b.ports == null ? null : b.ports, net: b.s && b.s.ev_network ? String(b.s.ev_network) : ''} : null;
  }); return res; };
  let pos = 0, soc = legProfile.soc;
  for (let i = 0; i < 12; i++) {
    const last = stops[stops.length - 1];
    const fleft = fr.size && list.some(c => fr.has(c.id) && c.mile > pos + 0.05 && c.mile < miles); // an extra stop the user added must still be visited
    if (!fleft && soc - cons(miles - pos, pos) >= destFloor) {
      if (last) fin(last, miles);
      return withBackups({feasible: true, needed: stops.length > 0, stops, arriveSoc: (last ? last.chargeTo : soc) - cons(miles - pos, pos)});
    }
    const reach = reachAt(soc, pos);
    const cand = list.filter(c => c.mile > pos + 0.05 && c.mile < miles && c.mile - pos + offOf(c) <= reach + 1e-9);
    const tr = cand.filter(c => c.trusted === true), un = cand.filter(c => c.trusted !== true);
    const pin = settings.pin && settings.pin[stops.length], pc = pin && cand.find(c => c.id === pin); // user-chosen alternative for this stop
    let pick = pc ? best([pc], pos, reach) : best(tr, pos, reach), unv = !!pc && pc.trusted !== true;
    if (!pick && allowUnverified && un.length) { pick = best(un, pos, reach); unv = true; }
    if (!pick) return {feasible: false, needed: true, stops, arriveSoc: null, gapFrom: pos, soc, gapUnv: un.length > 0};
    const alts = tr.filter(c => c.id !== pick.id).map(c => ({...c, ...scoreOf(c, c.mile - pos, reach)})).sort((a, b) => b.score - a.score).slice(0, 3); // other trusted chargers in range, best first
    if (last) fin(last, pick.mile); // trim the previous stop first: the car really leaves it at chargeTo, not at the ceiling
    const arrive = (last ? last.chargeTo : soc) - cons(pick.mile - pos, pos) - cons(offOf(pick)); // the detour is driven too
    const dep = ov[pick.id] != null ? Math.max(arrive, Math.min(100, ov[pick.id])) : ceiling;
    stops.push({...pick, alts, arrive, chargeTo: dep, minutes: 0, kwhAdded: 0, unverified: unv, edited: ov[pick.id] != null});
    pos = pick.mile; soc = dep;
  }
  return {feasible: false, needed: true, stops, arriveSoc: null, gapFrom: pos, soc};
}
// ---- pricing math (pure; tested by plan_test.mjs). Tiers with time windows: [{days, start:'HH:MM', end:'HH:MM', price_kwh, label?}]. ----
const DAYN = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
function dayMatch(days, dow) { // null/'all'/'weekdays'/'weekends'/'mon-fri'/'sat,sun'/[0..6]/['mon',...]
  if (days == null || days === '') return true;
  const one = x => typeof x === 'number' ? x : DAYN.indexOf(String(x).trim().slice(0, 3).toLowerCase());
  if (Array.isArray(days)) return days.length === 0 || days.some(x => one(x) === dow);
  const s = String(days).toLowerCase().trim();
  if (/^(all|any|daily|every ?day|\*)$/.test(s)) return true;
  if (s === 'weekdays') return dow >= 1 && dow <= 5;
  if (s === 'weekends') return dow === 0 || dow === 6;
  return s.split(/[,\s]+/).filter(Boolean).some(p => {
    const r = p.match(/^([a-z]{3})[a-z]*-([a-z]{3})[a-z]*$/);
    if (r) { const a = DAYN.indexOf(r[1]), b = DAYN.indexOf(r[2]); return a <= b ? dow >= a && dow <= b : dow >= a || dow <= b; }
    return one(p) === dow;
  });
}
const toMin = s => { const m = String(s).match(/^(\d{1,2}):?(\d{2})?/); return m ? +m[1] * 60 + +(m[2] || 0) : null; };
function tierAt(tiers, date) { // window in effect at `date` (an overnight window start>end crosses midnight) -> {tier, endMin} | null
  const d = new Date(date), mins = d.getHours() * 60 + d.getMinutes(), dow = d.getDay(), prev = (dow + 6) % 7;
  for (const t of tiers) {
    const a = toMin(t.start), b = toMin(t.end); if (a == null || b == null || !hasRate(t)) continue;
    if (a === b) { if (dayMatch(t.days, dow)) return {tier: t, endMin: b}; }
    else if (a < b) { if (mins >= a && mins < b && dayMatch(t.days, dow)) return {tier: t, endMin: b}; }
    else if ((mins >= a && dayMatch(t.days, dow)) || (mins < b && dayMatch(t.days, prev))) return {tier: t, endMin: b};
  }
  return null;
}
function fmtClock(min) { const h = Math.floor(min / 60) % 24, m = min % 60; return `${h % 12 || 12}${m ? ':' + String(m).padStart(2, '0') : ''} ${h < 12 ? 'am' : 'pm'}`; }
const fmtTime = d => new Date(d).toLocaleTimeString('en-US', {hour: 'numeric', minute: '2-digit'}).replace(/\s/g, ' ').toLowerCase();
const fmtDur = s => { const m = Math.round(s / 60); return m >= 60 ? `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m` : `${m}m`; };
const hasRate = t => typeof t.price_kwh === 'number' || typeof t.price_min === 'number' || typeof t.parking_hr === 'number';
const windowed = info => ((info && Array.isArray(info.tiers)) ? info.tiers : []).filter(t => t.start != null && t.end != null && hasRate(t));
const num = x => typeof x === 'number' && isFinite(x);
// Parking $ for `hours`: base $/hr, with optional steps [{after_h, parking_hr}] (rate after that many hours).
function parkCost(hours, base, steps) {
  const st = (Array.isArray(steps) ? steps : []).filter(x => num(x.after_h) && num(x.parking_hr)).sort((p, q) => p.after_h - q.after_h);
  let cost = 0, from = 0, rate = num(base) ? base : 0;
  for (const x of st) { if (hours <= x.after_h) break; cost += (x.after_h - from) * rate; from = x.after_h; rate = x.parking_hr; }
  return cost + Math.max(0, hours - from) * rate;
}
// Rate in effect at `date`: {kind:'kwh'|'min'|'park'|'unknown', rate, park, steps, until?, label?}. Window tier in effect > top-level price_kwh/parking_hr > legacy per-minute tiers.
// kind 'park' = price_kwh 0 with parking_hr > 0 (Blink Georgia: billed per hour only).
function rateNow(info, date) {
  if (!info) return {kind: 'unknown', rate: null};
  const win = windowed(info), h = win.length ? tierAt(win, date) : null, t = h ? h.tier : null;
  const win_kwh = win.map(x => x.price_kwh).filter(num);
  const src = t || {price_kwh: info.price_kwh, parking_hr: info.parking_hr, parking_steps: info.parking_steps};
  const park = num(src.parking_hr) ? src.parking_hr : (t && num(info.parking_hr) && t.parking_hr == null ? 0 : (num(info.parking_hr) ? info.parking_hr : 0));
  const steps = src.parking_steps || (t ? null : info.parking_steps) || null;
  const extra = t ? {until: fmtClock(h.endMin % 1440), windowed: true} : {};
  if (t && num(t.price_kwh) && win_kwh.length > 1) { const hi = Math.max(...win_kwh), lo = Math.min(...win_kwh), r = t.price_kwh; extra.label = t.label || (hi > lo ? (r === hi ? 'peak' : r === lo ? 'off-peak' : '') : ''); }
  else if (t && t.label) extra.label = t.label;
  if (num(src.price_kwh) && !(src.price_kwh === 0 && park > 0)) return {kind: 'kwh', rate: src.price_kwh, park, steps, ...extra};
  if (num(src.price_kwh) && park > 0) return {kind: 'park', rate: 0, park, steps, ...extra};
  if (t && num(t.price_min)) return {kind: 'min', rate: t.price_min, hi: t.price_min, tiers: [{price: t.price_min, label: t.label}], park, steps, ...extra};
  const all = Array.isArray(info.tiers) ? info.tiers : [];
  const mt = all.filter(x => x.start == null && (num(x.price_min) || (num(x.price) && (x.unit === 'min' || x.price_kwh == null)))).map(x => ({price: num(x.price_min) ? x.price_min : x.price, label: x.label}));
  if (mt.length) return {kind: 'min', rate: Math.min(...mt.map(x => x.price)), hi: Math.max(...mt.map(x => x.price)), tiers: mt, park, steps};
  if (park > 0) return {kind: 'park', rate: 0, park, steps};
  return {kind: 'unknown', rate: null};
}
function minRate(tiers, effKw) { // EA-style levels '1-90 kW' / '151-350 kW': tier covering the average charge power, else the highest
  for (const t of tiers) { const m = String(t.label || '').match(/(\d+)\s*(?:-|–|to)\s*(\d+)/);
    if (m && effKw >= +m[1] && effKw <= +m[2]) return t.price; }
  return Math.max(...tiers.map(t => t.price));
}
// Estimated cost of adding `kwh` kWh arriving at `arrival`. o: {minutes, kw}. Per-minute pricing and parking use the time estimate.
function costForStop(kwh, info, arrival, o = {}) {
  const r = rateNow(info, arrival == null ? Date.now() : arrival);
  if (r.kind === 'unknown') return {cost: null, rate: null, kind: 'unknown'};
  const eff = 0.65 * Math.min(o.kw > 0 ? o.kw : 150, 250), mins = o.minutes != null ? o.minutes : kwh / eff * 60;
  const pk = r.park > 0 ? parkCost(mins / 60, r.park, r.steps) : 0;
  if (r.kind === 'kwh') return {cost: kwh * r.rate + pk, rate: r.rate, kind: 'kwh', until: r.until, label: r.label, park: r.park, parkCost: pk, minutes: mins};
  if (r.kind === 'park') return {cost: pk, rate: 0, kind: 'park', until: r.until, label: r.label, park: r.park, parkCost: pk, minutes: mins};
  return {cost: mins * minRate(r.tiers, eff) + pk, rate: minRate(r.tiers, eff), kind: 'min', minutes: mins, park: r.park, parkCost: pk};
}
// Sort key for 'Sort: price': $/kWh in effect now; per-minute-only after all per-kWh prices; unknown last.
function priceKey(info, date) { const r = rateNow(info, date); return r.kind === 'kwh' ? r.rate : r.kind === 'park' ? 500 + r.park : r.kind === 'min' ? 1000 + r.rate : Infinity; }
// Observed driving pace from /car snapshots [{ts ms, odo mi, charging}] oldest first: charging intervals and stops > 5 min (no movement) are excluded. ready = >= 15 mi and >= 20 min driving.
function observedPace(snaps) {
  let mi = 0, ms = 0;
  for (let i = 1; i < snaps.length; i++) { const a = snaps[i - 1], b = snaps[i], dt = b.ts - a.ts, dm = b.odo - a.odo;
    if (!(dt > 0) || !(dm >= 0) || a.charging || b.charging || (dt > 300000 && dm < 0.3)) continue; mi += dm; ms += dt; }
  return {miles: mi, hours: ms / 3.6e6, mph: ms > 0 ? mi / (ms / 3.6e6) : null, ready: mi >= 15 && ms >= 20 * 60000};
}
const paceFactor = (obsMph, osrmMph) => Math.max(0.8, Math.min(1.4, obsMph / osrmMph)); // observed / OSRM-implied pace, clamped
// Stamp stops with arriveAt (Date) from a leg's OSRM duration (proportional to miles, / speed factor) + earlier charge minutes; returns leg end ms. Sets plan.driveSecs.
// ap {pos, nowMs, speed}: stops beyond route mile `pos` are timed from nowMs at the observed factor `ap.speed`; earlier ones keep the planned factor.
function scheduleStops(plan, miles, secs, departMs, speed = 1, ap = null) {
  const T = secs * 1000, t = m => miles ? T * m / miles : 0; let wait = 0, waitRem = 0;
  plan.stops.forEach(s => { const rem = ap && s.mile > ap.pos + 0.5;
    s.arriveAt = new Date(rem ? ap.nowMs + t(s.mile - ap.pos) / ap.speed + waitRem * 60000 : departMs + t(s.mile) / speed + wait * 60000);
    wait += s.minutes || 0; if (rem) waitRem += s.minutes || 0; });
  plan.driveSecs = (ap ? t(ap.pos) / speed + t(miles - ap.pos) / ap.speed : T / speed) / 1000;
  return ap ? ap.nowMs + t(miles - ap.pos) / ap.speed + waitRem * 60000 : departMs + T / speed + wait * 60000;
}
// Wh/mi the planner uses: a manual Battery-settings value beats the learned median; learned only with >= 10 trips and the toggle on.
function pickWhMi({manual, learned, n, useLearned = true, def = 280}) {
  if (manual != null) return {v: manual, src: 'manual'};
  if (useLearned && n >= 10 && learned >= 1 && learned <= 2000) return {v: learned, src: 'learned'};
  return {v: def, src: 'default'};
}
// ---- trip optimizer (pure): score = trip $ + trip hours x $/h of your time, over a small beam of trusted candidate plans ----
// X: {miles, secs, departMs, speed, pace, whPerMi, priceOf(c) -> info, pendingOf(c), typicalOf(c) -> $/kWh|null, pre(plan)}. Detour = out and back (2 x off). Unpriced stop = network typical else NATIONAL_RATE, flagged est.
function evalPlan(plan, X) {
  if (X.pre) X.pre(plan);
  const endMs = scheduleStops(plan, X.miles, X.secs || 0, X.departMs, X.speed || 1, X.pace || null);
  const ev = {plan, endMs, driveSecs: plan.driveSecs, cost: 0, kwh: 0, unknown: 0, pending: 0, stops: plan.stops.length, est: false};
  let chg = 0, chgCost = 0, det = 0;
  plan.stops.forEach(c => {
    const k = c.kwhAdded || 0, info = X.priceOf(c); c.cost = costForStop(k, info, c.arriveAt, {minutes: c.minutes, kw: c.kw}); c.pending = !info && !!X.pendingOf(c);
    ev.kwh += k; chg += c.minutes || 0; det += 2 * (c.off > 0 ? c.off : 0);
    if (c.cost.cost == null) { ev.unknown++; if (c.pending) ev.pending++; ev.est = true; const r = X.typicalOf ? X.typicalOf(c) : null; chgCost += k * (r != null ? r : NATIONAL_RATE); }
    else { ev.cost += c.cost.cost; chgCost += c.cost.cost; if (info && info.source === 'typical') ev.est = true; }
  });
  const avg = ev.kwh > 0 ? chgCost / ev.kwh : NATIONAL_RATE, mph = plan.driveSecs > 0 ? X.miles / (plan.driveSecs / 3600) : 60;
  ev.detourMi = det; ev.chgMin = chg; ev.tripCost = chgCost + det * X.whPerMi / 1000 * avg; ev.tripMin = plan.driveSecs / 60 + chg + det / mph * 60;
  return ev;
}
const planScore = (ev, tv) => ev.tripCost + ev.tripMin / 60 * tv;
// Greedy pickStops is the generator: every slot tries its pick + 3 best alternatives (pin), best survivors go one slot deeper. One pool -> best plan per mode. Returns {fastest, balanced, cheapest, stats}.
function optimizePlans(prof, chargers, o, X) {
  const up = o.pin || {}, tv = {fastest: MODE_TV.fastest, balanced: o.timeValue != null ? o.timeValue : TIME_VALUE, cheapest: MODE_TV.cheapest}, pool = new Map(), stats = {runs: 1, maxCands: 0};
  const base = pickStops(prof, chargers, o), add = (p, force) => { if (!p.feasible || (p.stops.length > BEAM.depth && !force)) return null; if (!force && p.stops.some(c => (c.kwhAdded || 0) < 1)) return null; const key = p.stops.map(c => c.id).join(','); if (!pool.has(key)) pool.set(key, evalPlan(p, X)); return pool.get(key); };
  add(base, true); let front = base.stops.length > BEAM.depth ? [] : [{pre: [], plan: base}]; // shortcut: a trip needing more than 5 stops keeps the greedy plan for every mode; upgrade by raising BEAM.depth
  for (let d = 0; d < BEAM.depth && front.length; d++) {
    const next = [];
    front.forEach(({pre, plan}) => { const slot = plan.stops[d]; if (!slot) return;
      const cs = up[d] != null ? [slot] : [slot, ...(slot.alts || [])].slice(0, BEAM.k); stats.maxCands = Math.max(stats.maxCands, cs.length);
      cs.forEach(c => { const ids = [...pre, c.id], pin = {...up}; ids.forEach((id, i) => { if (up[i] == null) pin[i] = id; });
        const p = pickStops(prof, chargers, {...o, pin}); stats.runs++; const ev = p.stops[d] && p.stops[d].id === c.id ? add(p) : null; if (ev) next.push({pre: ids, plan: p, ev}); }); });
    const keep = new Map(); MODES.forEach(m => [...next].sort((a, b) => planScore(a.ev, tv[m]) - planScore(b.ev, tv[m])).slice(0, BEAM.width).forEach(x => keep.set(x.pre.join(','), x)));
    front = [...keep.values()];
  }
  const all = [...pool.values()], out = {stats: {...stats, plans: all.length}};
  MODES.forEach(m => { out[m] = all.length ? all.reduce((b, e) => planScore(e, tv[m]) < planScore(b, tv[m]) - 1e-9 ? e : b) : evalPlan(base, X); });
  return out;
}
// Trade-off line vs the other end: M {fastest|balanced|cheapest: {cost, min, est}} -> 'Cheapest saves $11 and adds 9 min' | 'Fastest saves 9 min and costs $11 more'
function tradeoffText(mode, M) {
  const cur = M[mode], oth = mode === 'cheapest' ? 'fastest' : 'cheapest', o = M[oth], nm = oth === 'fastest' ? 'Fastest' : 'Cheapest', dc = Math.round(cur.cost - o.cost), dt = Math.round(o.min - cur.min), good = [], bad = [];
  if (dc) (dc > 0 ? good : bad).push(dc > 0 ? `saves $${dc}` : `costs $${-dc} more`); if (dt) (dt < 0 ? good : bad).push(dt < 0 ? `saves ${-dt} min` : `adds ${dt} min`);
  const t = good.length + bad.length ? `${nm} ${[...good, ...bad].join(' and ')}` : `${nm} picks the same plan`; return t + (cur.est || o.est ? ' · estimated prices' : '');
}
// Lowest charge-to % at stop `id` (lo..hi) that keeps the leg feasible with that stop still in the plan (pickStops is monotone in it).
function minDepart(leg, chargers, o, id, lo, hi) {
  const run = v => pickStops(leg, chargers, {...o, depart: {...(o.depart || {}), [id]: v}}), n0 = run(hi).stops.length;
  const ok = v => { const q = run(v); return q.feasible && q.stops.length === n0 && q.stops.some(s => s.id === id); }; // same plan shape: no extra stop, destination still reached
  if (hi <= lo || !ok(hi)) return Math.max(lo, hi); let a = lo, b = hi; while (a < b) { const m = Math.floor((a + b) / 2); if (ok(m)) b = m; else a = m + 1; } return a;
}
if (typeof module !== 'undefined') module.exports = {stopSummary, sessionFor, doneSummary, shouldAutoDest, networkLabel, pickWhMi, minDepart, displayName, parkCost, costForStop, rateNow, tierAt, dayMatch, priceKey, scheduleStops, observedPace, paceFactor, SPEED_FACTOR, PLAN_DEFAULTS, minRate, fmtTime, fmtClock, fmtDur, socAfter, planCharging, reachableMiles, pickStops, evalPlan, optimizePlans, tradeoffText, TIME_VALUE, NATIONAL_RATE, MODE_TV, BEAM, chargeMinutes, carCurve, hopFactor, terrainSummary, tripObserved, adaptStops, retargetPick, PLAN_W, plugs, filterStations, hav, cumMiles, project, splitLegs, simplify, toWkt, orderAlong, gDir, collapsedRow, namedStop, tmLine, swapCandidates, slimCorr, CEIL_DEF, planMerge, carSnap, adoptCar};

// ---- UI ----
// Car mode = Tesla in-car browser (UA 'Tesla'), ?car in the URL, or the footer toggle (localStorage car_mode '1'; '0' forces it off unless ?car).
const CAR_MODE = typeof location !== 'undefined' && (new URLSearchParams(location.search).has('car') ||
  (() => { let v = null; try { v = localStorage.getItem('car_mode'); } catch (e) {} return v === '1' || (v !== '0' && /Tesla/i.test(navigator.userAgent)); })());
if (typeof document !== 'undefined' && CAR_MODE) document.body.classList.add('car');
// The Tesla browser reports < 900 CSS px wide, so the phone bottom sheet covered the map in the car: car mode always gets the
// two-pane layout. Flip the inline stylesheet's breakpoints instead of duplicating every rule.
const FORCE_WIDE = CAR_MODE && typeof innerWidth !== 'undefined' && innerWidth < 900;
if (FORCE_WIDE) { document.body.classList.add('narrow'); try { for (const r of [...document.styleSheets].find(x => !x.href).cssRules) { if (!r.media) continue; const m = r.media.mediaText;
  if (/min-width:\s*900px/.test(m)) r.media.mediaText = 'all'; else if (/max-width:\s*(899|600)px/.test(m)) r.media.mediaText = 'not all'; } } catch (e) {} }
let posSrc = null;
let reqSeq = 0; // monotonically increasing id for nearby/route queries; responses whose id != reqSeq are stale and ignored
let last = null, lastT = 0, lastSrc = null, pendT = 0, carActive = false; // position pipeline state (see onFix)
let showCcs = false; try { showCcs = localStorage.getItem('show_ccs') === '1'; } catch (e) {}
// ---- Map engines: Apple MapKit JS (default, natively dark) or Leaflet/OSM (fallback). Both expose the same small surface so the rest of the app is engine-blind:
// setView(ll, zoom|null), getZoom(), getCenter(), inView(ll), panTo(ll), fit(pts), onUser(cb), group() -> {clear, line, html, dot}. Tokens come from the Worker's /mapkit_token.
const USE_MAPKIT = (() => { try { return localStorage.getItem('use_mapkit') !== '0'; } catch (e) { return true; } })();
const MAPKIT_JS = 'https://cdn.apple-mapkit.com/mk/5.x.x/mapkit.js', MAPKIT_TOKEN_URL = 'https://tesla-send.heizalo.workers.dev/mapkit_token';
const OSM_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const insets = () => { const m = typeof document !== 'undefined' && document.querySelector('main'); if (!m) return {l: 0, b: 0}; const r = m.getBoundingClientRect(); // panel (wide) or sheet (phone) covers part of the full-bleed map
  return innerWidth >= 900 || FORCE_WIDE ? {l: Math.round(r.right), b: 0} : {l: 0, b: Math.min(Math.round(innerHeight * .6), Math.max(0, Math.round(innerHeight - r.top)))}; };
function leafletEngine() {
  const m = L.map('map', {zoomControl: false}).setView([28.54, -81.38], 9);
  // CARTO dark_all/voyager return an 'API KEY REQUIRED' watermark without a key (re-checked 2026-12-21), so: OSM tiles darkened by CSS (.osm in index.html).
  L.tileLayer(OSM_URL, {maxZoom: 19, attribution: '&copy; OpenStreetMap'}).addTo(m); $('map').classList.add('osm');
  const fit = () => m.invalidateSize(); addEventListener('resize', fit); addEventListener('orientationchange', fit); setTimeout(fit, 300);
  const icon = (html, n) => L.divIcon({className: '', html, iconSize: [n, n], iconAnchor: [n / 2, n / 2]});
  const hnd = (l, n) => ({getLatLng: () => l.getLatLng(), move: ll => l.setLatLng(ll), set: html => l.setIcon(icon(html, n)), z: v => l.setZIndexOffset(v)});
  return {name: 'leaflet', raw: m,
    setView: (ll, z) => m.setView(ll, z == null ? m.getZoom() : z, {animate: false}), getZoom: () => m.getZoom(), getCenter: () => m.getCenter(),
    inView: ll => m.getBounds().contains(ll), panTo: ll => m.panTo(ll), fit: pts => { const i = insets(); m.fitBounds(pts, {paddingTopLeft: [40 + i.l, 40], paddingBottomRight: [40, 40 + i.b], animate: false}); },
    px: ll => m.latLngToContainerPoint(ll), onMove: cb => m.on('move zoom', cb), onUser: cb => m.on('zoomstart dragstart', cb), onTap: cb => m.on('click', cb), destroy: () => m.remove(),
    group() { const g = L.layerGroup().addTo(m); return {
      clear: () => g.clearLayers(), line: (pts, o) => L.polyline(pts, o).addTo(g),
      html(ll, html, n, o = {}) { const l = L.marker(ll, {icon: icon(html, n), interactive: !!o.click, keyboard: false, zIndexOffset: o.z || 0}).addTo(g);
        if (o.tip) l.bindTooltip(o.tip); if (o.click) l.on('click', o.click); return hnd(l, n); },
      dot(ll, o) { const l = L.circleMarker(ll, {radius: o.r}).addTo(g); if (o.tip) l.bindTooltip(o.tip); if (o.click) l.on('click', o.click);
        return {getLatLng: () => l.getLatLng(), style: s => { l.setStyle({radius: s.r, color: s.color, weight: s.weight, opacity: s.opacity, fillColor: s.fill, fillOpacity: s.fillOpacity}); if (s.front) l.bringToFront(); }}; }}; }};
}
function mapkitEngine() {
  const m = new mapkit.Map('map', {colorScheme: mapkit.Map.ColorSchemes.Dark, mapType: mapkit.Map.MapTypes.Standard, showsMapTypeControl: false, showsUserLocationControl: false,
    showsZoomControl: false, isRotationEnabled: false, showsCompass: mapkit.FeatureVisibility.Hidden});
  const C = p => Array.isArray(p) ? new mapkit.Coordinate(p[0], p[1]) : new mapkit.Coordinate(p.lat, p.lng), el = $('map');
  const span = (z, lat) => { const lon = el.clientWidth * 360 / (256 * 2 ** z); return new mapkit.CoordinateSpan(el.clientHeight * 360 / (256 * 2 ** z) * Math.cos(lat * Math.PI / 180), lon); }; // Leaflet-style zoom <-> degrees
  const region = (ll, sp) => new mapkit.CoordinateRegion(C(ll), sp);
  m.region = region([28.54, -81.38], span(9, 28.54));
  let lastInput = 0; // MapKit also raises region-change-start for our own camera moves; only count it as the user's when a pointer/wheel/key hit the map just before
  ['pointerdown', 'wheel', 'touchstart', 'keydown'].forEach(t => el.addEventListener(t, e => { if (!e.target.closest || !e.target.closest('#mapctl')) lastInput = Date.now(); }, true));
  const place = (a, n, o) => { a.anchorOffset = new DOMPoint(0, -n / 2); a.displayPriority = o; };
  const ann = (g, ll, node, n, o) => { const a = new mapkit.Annotation(C(ll), () => node, {enabled: !!o.click, calloutEnabled: false, animates: false, collisionMode: mapkit.Annotation.CollisionMode.None});
    place(a, n, o.z || 500); if (o.tip) node.title = o.tip; if (o.click) a.addEventListener('select', () => { a.selected = false; o.click(); }); m.addAnnotation(a); g.a.push(a); return a; };
  const cur = () => m.region;
  return {name: 'mapkit', raw: m,
    setView(ll, z) { if (z == null) m.setCenterAnimated(C(ll), false); else m.setRegionAnimated(region(ll, span(z, Array.isArray(ll) ? ll[0] : ll.lat)), false); },
    getZoom: () => Math.log2(el.clientWidth * 360 / (256 * cur().span.longitudeDelta)), getCenter: () => ({lat: m.center.latitude, lng: m.center.longitude}),
    inView(ll) { const r = cur(), p = C(ll); return Math.abs(p.latitude - r.center.latitude) < r.span.latitudeDelta / 2 && Math.abs(p.longitude - r.center.longitude) < r.span.longitudeDelta / 2; },
    panTo: ll => m.setCenterAnimated(C(ll), true),
    fit(pts) { const la = pts.map(p => p[0]), lo = pts.map(p => p[1]), a = Math.min(...la), b = Math.max(...la), c = Math.min(...lo), d = Math.max(...lo);
      const i = insets(), W = el.clientWidth || 1, H = el.clientHeight || 1, fw = Math.max(.3, (W - i.l) / W), fh = Math.max(.3, (H - i.b) / H); // fit into the part of the map the panel/sheet leaves free
      const dLa = Math.max((b - a) * 1.3, .01) / fh, dLo = Math.max((d - c) * 1.3, .01) / fw;
      m.setRegionAnimated(region([(a + b) / 2 - i.b / (2 * H) * dLa, (c + d) / 2 - i.l / (2 * W) * dLo], new mapkit.CoordinateSpan(dLa, dLo)), false); },
    onUser(cb) { const f = () => { if (Date.now() - lastInput < 1500) cb(); }; ['region-change-start', 'scroll-start', 'zoom-start'].forEach(t => m.addEventListener(t, f)); },
    onTap(cb) { try { m.addEventListener('single-tap', cb); } catch (e) {} }, // background tap (unverified on the real MapKit engine)
    px(ll) { const p = m.convertCoordinateToPointOnPage(C(ll)), r = el.getBoundingClientRect(); return {x: p.x - scrollX - r.left, y: p.y - scrollY - r.top}; }, onMove(cb) { try { m.addEventListener('region-change-end', cb); m.addEventListener('scroll-end', cb); m.addEventListener('zoom-end', cb); } catch (e) {} }, // popup anchor (unverified on the real MapKit engine)
    destroy: () => m.destroy(),
    group() { const g = {a: [], o: []}; return {
      clear() { m.removeAnnotations(g.a); m.removeOverlays(g.o); g.a = []; g.o = []; },
      line(pts, o) { const v = new mapkit.PolylineOverlay(pts.map(C), {style: new mapkit.Style({lineWidth: o.weight, strokeColor: o.color, strokeOpacity: o.opacity, lineCap: 'round', lineJoin: 'round', lineDash: o.dashArray ? o.dashArray.split(' ').map(Number) : []}), enabled: false}); m.addOverlay(v); g.o.push(v); },
      html(ll, html, n, o = {}) { const d = document.createElement('div'); d.style.cssText = `width:${n}px;height:${n}px`; d.innerHTML = html; const a = ann(g, ll, d, n, o);
        return {getLatLng: () => ({lat: a.coordinate.latitude, lng: a.coordinate.longitude}), move: p => { a.coordinate = C(p); }, set: h => { d.innerHTML = h; }, z: v => place(a, n, v)}; },
      dot(ll, o) { const d = document.createElement('div'); d.style.cssText = 'border-radius:50%;box-sizing:border-box;border-style:solid'; const a = ann(g, ll, d, 2 * o.r, o);
        return {getLatLng: () => ({lat: a.coordinate.latitude, lng: a.coordinate.longitude}), style(s) { const n = 2 * s.r + s.weight; d.style.width = d.style.height = n + 'px'; d.style.borderWidth = s.weight + 'px';
          d.style.borderColor = s.opacity ? s.color : 'transparent'; d.style.background = s.fill; d.style.opacity = s.fillOpacity; d.style.visibility = s.opacity || s.fillOpacity ? 'visible' : 'hidden'; place(a, n, s.front ? 900 : 500); }}; }}; }};
}
const loadMapkit = () => new Promise((ok, no) => { if (window.mapkit && mapkit.Map) return ok(); const s = document.createElement('script'); s.src = MAPKIT_JS; s.async = true; s.onload = () => ok(); s.onerror = () => no(new Error('mapkit.js')); document.head.append(s); setTimeout(() => no(new Error('mapkit.js timeout')), 6000); });
async function mapkitToken() { const ac = new AbortController(), t = setTimeout(() => ac.abort(), 4000); try { const r = await fetch(MAPKIT_TOKEN_URL, {signal: ac.signal}); const j = r.ok && await r.json(); if (!j || !j.token) throw new Error('token ' + r.status); return j.token; } finally { clearTimeout(t); } }
async function startMapkit() { // resolves with a ready engine, rejects (-> Leaflet) on load/token/init/auth failure
  await loadMapkit(); let first = await mapkitToken(), eng;
  const ready = new Promise((ok, no) => { const t = setTimeout(() => no(new Error('mapkit not configured')), 8000);
    mapkit.addEventListener('configuration-change', () => { clearTimeout(t); ok(); }, {once: true});
    mapkit.addEventListener('error', () => { clearTimeout(t); no(new Error('mapkit error')); }); }); ready.catch(() => {});
  mapkit.init({authorizationCallback: done => { if (first) { done(first); first = null; } else mapkitToken().then(done).catch(() => {}); }});
  eng = mapkitEngine(); await ready.catch(e => { try { eng.destroy(); } catch (x) {} throw e; });
  mapkit.addEventListener('error', () => { if (map === eng) useLeaflet(); }); // later auth failure (token refused): drop to OSM, keep state
  return eng;
}

// Map camera rules: the map fits ONLY on first load, a new search/plan, selecting a leg, clearing a trip, Re-centre or a row tap.
// Everything else (car refresh, re-render, resize, price sort) leaves zoom/centre alone. userMoved = the user zoomed/dragged; programmatic moves are wrapped in mv().
let fitNext = true, userMoved = false, follow = false, progr = false, carMk = null, recBtn = null, lastDraw = null;
const refit = () => { fitNext = true; userMoved = false; };
const mv = fn => { progr = true; try { fn(); } finally { progr = false; } };
const syncRec = () => { if (recBtn) recBtn.classList.toggle('on', follow); }; // button is always visible; accent = Follow active
const carHtml = h => `<div class="carpin">${typeof h === 'number' ? `<i class="arr" style="transform:rotate(${h}deg)"></i>` : ''}<div class="pin"></div></div>`;
// Car marker (blue dot + heading arrow) follows the latest /car fix; the map re-centres on it (same zoom) while Follow is on.
function updateCarOnMap() {
  const f = carFix(); if (!map || !f) return; const ll = [f.latitude, f.longitude], h = typeof carData.heading === 'number' ? carData.heading : null;
  if (!carMk) carMk = topLayer.html(ll, carHtml(h), 36, {z: 1000}); else { carMk.move(ll); carMk.set(carHtml(h)); }
  if (follow) mv(() => map.setView(ll, null)); syncRec();
}
let map, layer, topLayer, selId = null, markers = new Map(), hasNacs = new Map(), me, meMarker = null, mode = 'nearby', cur = [], trip = null, stops = new Map(); // trip: {start, dest, line}
const $ = id => document.getElementById(id);

function setEngine(e) { // install an engine and replay what was drawn before it was ready (or before a fallback)
  map = e; layer = e.group(); topLayer = e.group(); planLayer = e.group(); carMk = null; follow = CAR_MODE; fitNext = true;
  e.onTap(() => leaveSwap()); e.onMove(() => swapPlace());
  e.onUser(() => { if (progr) return; userMoved = true; follow = false; syncRec(); });
  window.__mapEngine = e.name; window.__mapReady = true; syncRec();
  if (lastDraw) drawMap(...lastDraw); drawPlan(); updateCarOnMap();
}
function useLeaflet() {
  if (map) { try { map.destroy(); } catch (e) {} const m = $('map'); [...m.children].forEach(c => { if (c.id !== 'mapctl') c.remove(); }); m.className = ''; }
  if (typeof L === 'undefined') { $('map').style.display = 'none'; return; }
  setEngine(leafletEngine());
}
function recentre() { // car fix when fresh, else the browser fix; same zoom; car mode also turns Follow back on. Never queries AFDC.
  const f = carFix() || me; if (!map || !f) { $('msg').className = ''; $('msg').textContent = 'Locating…'; return; }
  follow = CAR_MODE; userMoved = false; mv(() => map.setView([f.latitude, f.longitude], null)); if (CAR_MODE) updateCarOnMap(); syncRec();
}
function sheetInit() { // phone (< 900 px): main = frosted bottom sheet with 3 snaps. Drag the handle / head, or the list while it sits at scrollTop 0 (downward). Wide: a plain floating panel.
  const sh = document.querySelector('main'), gr = $('grab'), mq = FORCE_WIDE ? {matches: false, addEventListener() {}} : matchMedia('(max-width:899px)'), PEEK = 96, HEAD = '#grab,#seg,#msg';
  let ys = {}, curY = 0, cur = 'half', st = null, just = false;
  const phone = () => mq.matches, near = y => Object.keys(ys).reduce((b, k) => Math.abs(ys[k] - y) < Math.abs(ys[b] - y) ? k : b, 'half');
  function snap(name, instant) { ys = {full: 0, half: Math.max(0, sh.offsetHeight - Math.round(innerHeight * .5)), peek: sh.offsetHeight - PEEK}; cur = name; sh.dataset.snap = name;
    if (!phone()) { sh.style.transform = ''; sh.style.removeProperty('--off'); return; }
    curY = ys[name]; sh.style.transition = instant ? 'none' : 'transform .25s ease'; sh.style.transform = `translateY(${curY}px)`; sh.style.setProperty('--off', curY + 'px');
    if (name === 'peek' && document.activeElement && sh.contains(document.activeElement)) document.activeElement.blur(); }
  const move = y => { const dy = y - st.y; if (!st.moved) { if (Math.abs(dy) < 6) return false; st.moved = true; sh.classList.add('dragging'); sh.style.transition = 'none'; } curY = Math.min(ys.peek, Math.max(0, st.y0 + dy)); sh.style.transform = `translateY(${curY}px)`; sh.style.setProperty('--off', curY + 'px'); st.h.push([performance.now(), curY]); if (st.h.length > 6) st.h.shift(); return true; };
  function end() { const s = st; st = null; if (!s || !s.moved) return; sh.classList.remove('dragging'); const a = s.h[0], b = s.h[s.h.length - 1], v = a && b && b[0] > a[0] ? (b[1] - a[1]) / (b[0] - a[0]) : 0; just = true; setTimeout(() => { just = false; }, 60); snap(near(curY + v * 180)); }
  const begin = (y, id) => { st = {y, y0: curY, id, moved: false, h: []}; };
  addEventListener('pointerdown', e => { if (!phone() || (e.pointerType === 'mouse' && e.button) || !e.target.closest(HEAD) || e.target.closest('input,button,a')) return; begin(e.clientY, e.pointerId); });
  addEventListener('pointermove', e => { if (st && st.id === e.pointerId && st.src !== 'touch') { if (move(e.clientY) && !st.cap) { st.cap = 1; try { sh.setPointerCapture(e.pointerId); } catch (x) {} } } });
  ['pointerup', 'pointercancel'].forEach(t => addEventListener(t, e => { if (st && st.id === e.pointerId) end(); }));
  // list gestures (touch): at scrollTop 0 a downward drag, or any drag while peeking, moves the sheet instead of scrolling the list
  sh.addEventListener('touchstart', e => { if (!phone() || e.target.closest(HEAD) || e.touches.length !== 1) return; st = {y: e.touches[0].clientY, y0: curY, id: 'touch', src: 'touch', moved: false, h: [], top: sh.scrollTop <= 0}; }, {passive: true});
  sh.addEventListener('touchmove', e => { if (!st || st.src !== 'touch') return; const dy = e.touches[0].clientY - st.y;
    if (!st.moved && !(cur === 'peek' || (st.top && dy > 0 && sh.scrollTop <= 0))) { st = null; return; } if (move(e.touches[0].clientY)) e.preventDefault(); }, {passive: false});
  ['touchend', 'touchcancel'].forEach(t => sh.addEventListener(t, () => { if (st && st.src === 'touch') end(); }));
  sh.addEventListener('click', e => { if (just) { e.stopPropagation(); e.preventDefault(); } }, true);
  gr.addEventListener('click', () => { if (phone()) snap(cur === 'peek' ? 'half' : cur === 'half' ? 'full' : 'peek'); });
  gr.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); gr.click(); } });
  $('q').addEventListener('focus', () => { if (phone() && cur === 'peek') snap('half'); });
  mq.addEventListener('change', () => snap(cur, true)); addEventListener('resize', () => snap(cur, true));
  window.__sheet = {snap, state: () => cur};
  snap('half', true); setTimeout(() => { sh.style.transition = ''; }, 0);
}
function initMap() {
  const ctl = document.createElement('div'); ctl.id = 'mapctl';
  const ico = d => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`, mk = (id, label, d, fn) => { const b = document.createElement('button'); b.id = id; b.type = 'button'; b.setAttribute('aria-label', label); b.innerHTML = ico(d); b.onclick = e => { e.stopPropagation(); fn(); }; ctl.append(b); return b; };
  recBtn = mk('recentre', 'Re-centre on my location', '<path d="M3.5 11.2 20.5 3.5 12.8 20.5l-1.9-7.4z"/>', recentre);
  const zoom = d => () => { if (!map) return; userMoved = true; mv(() => map.setView(map.getCenter(), Math.round(map.getZoom()) + d)); }; // a user zoom: Follow keeps its centre, the next refresh must not re-fit
  mk('zoomin', 'Zoom in', '<path d="M12 5v14M5 12h14"/>', zoom(1)); mk('zoomout', 'Zoom out', '<path d="M5 12h14"/>', zoom(-1));
  ['pointerdown', 'mousedown', 'touchstart', 'dblclick', 'wheel'].forEach(t => ctl.addEventListener(t, e => e.stopPropagation())); $('map').append(ctl);
  if (!USE_MAPKIT) return useLeaflet();
  startMapkit().then(setEngine, () => { if (!map) useLeaflet(); });
}
const ACC = '#2997ff', youHtml = '<div class="pin"></div>', youSz = () => CAR_MODE ? 28 : 20;
let numOf = new Map(); // station id -> list number (1..N in the displayed order); the card badge and the map pin share it
const pinCol = id => id === selId ? ACC : stops.has(id) ? ACC : showCcs && !hasNacs.get(id) ? '#8e8e93' : '#1d1d1f', PIN_BOX = () => CAR_MODE ? 36 : 28;
function styleMarker(id) { const m = markers.get(id); if (!m) return; const sel = id === selId, planned = planIds.has(id), dim = planIds.size > 0 && !planned && !sel && !stops.has(id); // planned chargers show their stop marker instead; the rest recede
  const d = CAR_MODE ? (sel ? 34 : dim ? 22 : 28) : (sel ? 26 : dim ? 18 : 22), col = dim ? '#8e8e93' : pinCol(id), n = numOf.get(id) ?? '';
  m.set(planned ? '' : `<div class="npw"><div class="np" style="width:${d}px;height:${d}px;background:${col};font-size:${Math.max(10, Math.round(d * .5))}px;opacity:${dim ? .75 : 1}">${n}</div></div>`); m.z(sel ? 900 : 500);
  const b = document.querySelector('#st' + CSS.escape(id) + ' .num'); if (b) b.style.background = col; }
function select(id, scroll) {
  const prev = selId; selId = id; document.querySelectorAll('.row.hl').forEach(e => e.classList.remove('hl'));
  const e = $('st' + id); if (e) { e.classList.add('hl'); if (scroll) { e.classList.remove('cx'); rowOpen.set('st' + id, true); } if (scroll) e.scrollIntoView({behavior: 'smooth', block: 'center'}); }
  styleMarker(prev); styleMarker(id);
  const m = markers.get(id); if (m && map && !scroll && (innerWidth >= 900 || !map.inView(m.getLatLng()))) { follow = false; syncRec(); map.panTo(m.getLatLng()); } // row tap: explicit move
}
const highlight = id => select(id, true);
function drawMap(stations, line, extra) {
  lastDraw = [stations, line, extra]; if (!map) return;
  if (corrSet && planFrozen) { const ids = new Set(stations.map(s => s.id)); stations = [...stations, ...corrSet.filter(s => !ids.has(s.id))]; }
  layer.clear(); markers.clear(); const pts = [];
  if (me) { if (!meMarker && !carMk) layer.html([me.latitude, me.longitude], youHtml, youSz()); pts.push([me.latitude, me.longitude]); }
  (extra || []).forEach(l => { layer.line(l.map(p => [p[1], p[0]]), {color: ACC, weight: 4, opacity: .4}); l.forEach(p => pts.push([p[1], p[0]])); });
  if (line) { layer.line(line.map(p => [p[1], p[0]]), {color: ACC, weight: 10, opacity: .2, interactive: false}); layer.line(line.map(p => [p[1], p[0]]), {color: ACC, weight: 4, opacity: 1}); line.forEach(p => pts.push([p[1], p[0]])); }
  stations.forEach(s => {
    const m = layer.html([s.latitude, s.longitude], '', PIN_BOX(), {tip: networkLabel(s.ev_network) + ' · ' + displayName(s.station_name, s.ev_network), click: () => { highlight(s.id); if (planItems.length) openPinCard(s.id); }}); markers.set(s.id, m); hasNacs.set(s.id, !!plugs(s, 'TESLA')); styleMarker(s.id); pts.push([s.latitude, s.longitude]);
  });
  if (fitNext && pts.length) mv(() => { if (stations.length || line) { map.fit(pts); fitNext = false; } else map.setView(pts[0], 11); });
}

async function share(title, text, url, s) { // s: station for fallback panel, or null for trip
  if (navigator.share) { try { await navigator.share({title, text, url}); return; } catch (e) { if (e.name === 'AbortError') return; } }
  const f = $('fallback'); f.textContent = ''; f.style.display = 'block';
  const a = document.createElement('div'); a.className = 'addr'; a.textContent = text; f.append(a);
  const lk = (t, h) => { const e = document.createElement('a'); e.href = h; e.textContent = t; e.target = '_blank'; f.append(e); };
  lk('Google Maps', url);
  if (s) lk('Apple Maps', `https://maps.apple.com/?daddr=${s.latitude},${s.longitude}`);
  f.scrollIntoView({block: 'center'});
}

function nacs(s) {
  const u = (s.ev_charging_units || []).map(x => x.connectors?.TESLA).filter(c => c && c.port_count);
  if (!u.length) return `${s.ev_dc_fast_num ?? '?'} DC fast stalls`;
  const kw = Math.max(...u.map(c => c.power_kw || 0));
  return `${u.reduce((n, c) => n + c.port_count, 0)} ports` + (kw ? ` · ${kw} kW` : '');
}
function plugText(s) { // CCS mode only: 'NACS 4 · 250 kW  CCS 2 · 150 kW'
  return [['NACS', 'TESLA'], ['CCS', 'J1772COMBO']].map(([l, k]) => { const p = plugs(s, k); return p && `${l} ${p.n ? p.n + ' ports' : 'yes'}` + (p.kw ? ` · ${p.kw} kW` : ''); }).filter(Boolean).join(' | ');
}
const TESLA_SEND_URL = 'https://tesla-send.heizalo.workers.dev/send';
function hasPin() { try { return !!localStorage.getItem('tesla_pin'); } catch (e) { return false; } }
function syncPin() { if (typeof document !== 'undefined') document.body.classList.toggle('haspin', hasPin()); }
function setPin() {
  const cur = hasPin() ? ' (a PIN is set; leave empty and OK to clear)' : '';
  const v = prompt('Car PIN' + cur, ''); if (v === null) return;
  if (v.trim()) localStorage.setItem('tesla_pin', v.trim()); else localStorage.removeItem('tesla_pin');
  syncPin(); if (CAR_MODE) { location.reload(); return; } renderCar(); if (hasPin()) fetchCar(false); renderPlan();
}
const SEND_TIMEOUT_MS = 15000, inflight = new Set(), sendMsg = new Map(); // send in flight / last error, keyed by stop key: survives the row being re-rendered
function announce(m) { const e = typeof document !== 'undefined' && $('live'); if (e) { e.textContent = ''; setTimeout(() => { e.textContent = m; }, 50); } } // the one aria-live region for send results
async function postSend(b, st, text, label, key) { // one in-flight POST per stop key (and per button); resolves true on success
  if (b.disabled || (key && inflight.has(key))) return false;
  if (key) { inflight.add(key); sendMsg.delete(key); }
  b.disabled = true; b.textContent = 'Sending…'; st.className = 'sendst'; st.textContent = 'Sending…';
  const fail = m => { st.className = 'sendst err'; st.textContent = m; if (key) sendMsg.set(key, m); announce(m); };
  const ac = new AbortController(), to = setTimeout(() => ac.abort(), SEND_TIMEOUT_MS); // a hung POST must not leave 'Sending…' forever
  try {
    const r = await fetch(TESLA_SEND_URL, {method: 'POST', headers: {'Content-Type': 'application/json', 'x-pin': localStorage.getItem('tesla_pin') || ''}, body: JSON.stringify({text}), signal: ac.signal});
    const j = await r.json().catch(() => ({}));
    if (r.ok && j.ok) { st.textContent = 'Sent to car'; announce('Sent to car: ' + text.split(',')[0]); return true; }
    fail(r.status === 401 ? 'Wrong PIN' : 'Error ' + r.status + (j.error ? ': ' + (typeof j.error === 'string' ? j.error : JSON.stringify(j.error)).slice(0, 80) : ''));
  } catch (e) { fail(e.name === 'AbortError' ? 'Timed out — check the car before sending again' : 'Error: ' + e.message); }
  finally { clearTimeout(to); if (key) inflight.delete(key); b.disabled = false; b.textContent = label; if (key && !b.isConnected && typeof renderPlan === 'function') renderPlan(); }
  return false;
}
function sendBtn(text) { // 'Send to car' button + inline status; hidden by CSS unless body.car. text=null -> caller sets onclick
  const w = document.createElement('span'); w.className = 'send';
  const st = document.createElement('span'); st.className = 'sendst';
  const b = btn('Send to car', text == null ? null : () => postSend(b, st, text, 'Send to car'));
  b.className = 'car'; w.append(b, st); return w;
}
function btn(label, fn) { const b = document.createElement('button'); b.textContent = label; b.onclick = fn; return b; }

function render(stations) {
  cur = stations; const list = $('list'); list.textContent = ''; numOf = new Map();
  const view = sortMode === 'price' ? stations.map((s, i) => [s, i, priceKey(priceCache.get(s.id), Date.now())]).sort((a, b) => a[2] - b[2] || a[1] - b[1]).map(x => x[0]) : stations; // unknown price (Infinity) last
  view.forEach((s, k) => {
    s.id = s.id ?? s.station_name; numOf.set(s.id, k + 1);
    const addr = addrOf(s);
    const d = document.createElement('div'); d.className = 'row' + (s.id === selId ? ' hl' : '') + (rowOpen.get('st' + s.id) ? '' : ' cx'); d.id = 'st' + s.id; // one compact line until tapped
    d.onclick = e => { if (e.target.closest('button,a')) return; const o = d.classList.contains('cx'); d.classList.toggle('cx', !o); rowOpen.set(d.id, o); chv.setAttribute('aria-expanded', o ? 'true' : 'false'); select(s.id, false); };
    const line = (cls, txt) => { const e = document.createElement('div'); e.className = cls; e.textContent = txt; d.append(e); return e; };
    const nb = document.createElement('span'); nb.className = 'num'; nb.textContent = k + 1; nb.setAttribute('aria-label', 'Charger ' + (k + 1)); d.append(nb);
    const chv = document.createElement('span'); chv.className = 'rchev'; chv.setAttribute('aria-expanded', rowOpen.get('st' + s.id) ? 'true' : 'false'); d.append(chv);
    line('net', networkLabel(s.ev_network));
    line('name', displayName(s.station_name, s.ev_network)).title = s.station_name;
    const pt = showCcs ? plugText(s) : nacs(s);
    { const t = s.along != null ? `mile ${s.along.toFixed(1)} · ${s.off.toFixed(1)} mi off route${showCcs ? '' : ' · ' + pt}` : `${s.distance.toFixed(1)} mi${showCcs ? '' : ' · ' + pt}`; line('dist', t).title = t; }
    const pr = document.createElement('div'); pr.className = 'prc'; d.append(pr);
    const sr = document.createElement('div'); sr.className = 'srow'; d.append(sr);
    if (showCcs) { const bd = document.createElement('div'); bd.className = 'badges';
      [['NACS', 'TESLA'], ['CCS', 'J1772COMBO']].forEach(([l, k]) => { const p = plugs(s, k); if (p) { const e = document.createElement('span'); e.className = 'badge ' + l.toLowerCase(); e.textContent = l + (p.n ? ` ×${p.n}` : '') + (p.kw ? ` · ${p.kw} kW` : ''); bd.append(e); } }); d.append(bd); }
    const a = line('addr', addr);
    line('meta', 'Hours: ' + (s.access_days_time || 'unknown'));
    const pm = document.createElement('div'); pm.className = 'pmeta'; d.append(pm);
    const nav = btn('Navigate', () => { a.classList.add('big'); // show address first in case the link does nothing
      location.href = `https://www.google.com/maps/dir/?api=1&destination=${s.latitude},${s.longitude}`; }); nav.className = 'nav';
    const sh = btn('Share', () => share(s.station_name, `${s.station_name}\n${addr}`, gSearch(s), s)); sh.className = 'sec sh';
    const bar = document.createElement('div'); bar.className = 'bar'; bar.append(nav, sendBtn(`${s.station_name}, ${addr}`));
    if (mode === 'route') { const ad = btn(stops.has(s.id) || extras.has(s.id) ? 'Remove stop' : 'Add stop', () => { if (extras.has(s.id)) return planRemoveExtra(s.id); if (planFrozen) return planAddExtra(s); stops.has(s.id) ? stops.delete(s.id) : stops.set(s.id, s); render(cur); updateTrip(); }); ad.className = 'sec add'; bar.append(ad); }
    bar.append(sh); d.append(bar); list.append(d); paintRow(d, s);
  });
  if (mode === 'nearby' || (corrSet && planFrozen)) drawMap(stations, null); else markers.forEach((m, id) => styleMarker(id)); // route mode: the map is drawn elsewhere, just renumber
  if (stations.length) loadPrices(stations);
  paintSummary();
}

async function osrm(coords) { // coords: [[lon,lat],...] -> {line, miles}
  const r = await fetch('https://router.project-osrm.org/route/v1/driving/' + coords.map(c => c[0].toFixed(5) + ',' + c[1].toFixed(5)).join(';') + '?overview=full&geometries=geojson');
  if (!r.ok) throw new Error('Routing HTTP ' + r.status);
  const j = await r.json(); if (!j.routes?.length) throw new Error('No driving route found');
  return {line: j.routes[0].geometry.coordinates, miles: j.routes[0].distance / 1609.34, secs: j.routes[0].duration};
}
async function routeStations(line) { // routes > 400 mi are queried in <= 300-mile segments (100 pts each) and merged; shorter routes = one request
  const cum = cumMiles(line), total = cum[cum.length - 1], n = total > 400 ? Math.ceil(total / 300) : 1, seen = new Map();
  for (let k = 0; k < n; k++) {
    const seg = n === 1 ? line : line.filter((_, i) => cum[i] >= total * k / n && cum[i] <= total * (k + 1) / n + 0.5);
    if (seg.length < 2) continue;
    const p = new URLSearchParams({api_key: KEY, route: toWkt(simplify(seg, 100)), distance: 3, fuel_type: 'ELEC',
      ev_charging_level: 'dc_fast', ev_connector_type: 'TESLA', status: 'E', limit: 200});
    if (showCcs) p.delete('ev_connector_type');
    const r = await fetch(BASE + 'nearby-route.json?' + p); const t = await r.text();
    if (!r.ok) throw new Error('HTTP ' + r.status + ': ' + t.slice(0, 300));
    JSON.parse(t).fuel_stations.forEach(st => seen.set(st.id, st));
  }
  return orderAlong([...seen.values()], line, 3.5, showCcs);
}
const ll = p => `${p[1].toFixed(5)},${p[0].toFixed(5)}`;
function orderedStops() { return [...stops.values()].sort((a, b) => a.along - b.along); }

function updateTrip() {
  const t = $('trip'); t.textContent = '';
  if (!trip || !stops.size) { t.style.display = 'none'; if (trip) drawMap(cur, trip.line, otherLines()); return; }
  t.style.display = 'block';
  const st = orderedStops(), h = document.createElement('div'); h.className = 'name'; h.textContent = `Trip: ${st.length} stop${st.length > 1 ? 's' : ''}`; t.append(h);
  st.forEach((s, i) => { const e = document.createElement('div'); e.textContent = `${i + 1}. ${displayName(s.station_name, s.ev_network)} (mile ${s.along.toFixed(0)}) — ${addrOf(s)}`; e.append(' ', sendBtn(`${s.station_name}, ${addrOf(s)}`)); t.append(e); });
  const g = gDir(ll(trip.start), st, ll(trip.dest));
  const lk = (txt, href) => { const e = document.createElement('a'); e.href = href; e.target = '_blank'; e.textContent = txt; t.append(e); };
  lk('Google Maps directions (all stops)', g);
  lk('Apple Maps to first stop', `https://maps.apple.com/?daddr=${st[0].latitude},${st[0].longitude}`);
  const bar = document.createElement('div'); bar.className = 'bar';
  bar.append(btn('Share trip', () => share('Charging stops', 'Charging stops:\n' + st.map((s, i) => `${i + 1}. ${s.station_name}, ${addrOf(s)}`).join('\n'), g, null)));
  t.append(bar);
  osrm([trip.start, ...st.map(s => [s.longitude, s.latitude]), trip.dest]).then(r => drawMap(cur, r.line, otherLines())).catch(() => {});
}

// ---- prices on cards (POST /prices, one request per result set, chunks of 60) ----
const PRICES_URL = 'https://tesla-send.heizalo.workers.dev/prices';
const priceCache = new Map(), priceStatus = new Map(), priceAt = new Map(), priceSeen = new Map(); // priceSeen: station id -> when its price last came back OK,  // by station id; status loading|done|fail
let sortMode = 'distance'; try { if (localStorage.getItem('sort_mode') === 'price') sortMode = 'price'; } catch (e) {}
let tripLegs = null, selLeg = 0, tripRes = null, tripOv = []; // multi-leg trip (null = single route / nearby)
const N0 = x => Math.round(x);
const priceQuery = s => ({network: s.ev_network || '', id: (s.ev_network_ids && s.ev_network_ids.station && s.ev_network_ids.station[0]) || s.id,
  lat: s.latitude, lon: s.longitude, state: s.state || '', name: s.station_name || '', afdc: s.ev_pricing || '',
  afdc_status: s.status_code || '', afdc_confirmed: s.date_last_confirmed || '', afdc_open: s.open_date || '', dc_count: s.ev_dc_fast_num != null ? s.ev_dc_fast_num : null});
async function loadPrices(list) { // never throws, never shows an error: failed rows keep 'Price unknown'
  const now = Date.now();
  const dn = doneIds(), need = list.filter(s => { if (dn.has(String(s.id))) return false; const st = priceStatus.get(s.id), age = now - (priceAt.get(s.id) || 0);
    return !(st === 'loading' || (st === 'done' && age < 300000) || (st === 'fail' && age < 300000)); });
  need.forEach(s => priceStatus.set(s.id, 'loading'));
  for (let i = 0; i < need.length; i += 60) {
    const chunk = need.slice(i, i + 60), ac = new AbortController(), to = setTimeout(() => ac.abort(), 15000);
    try {
      const r = await fetch(PRICES_URL, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(chunk.map(priceQuery)), signal: ac.signal});
      const j = r.ok ? await r.json() : null;
      chunk.forEach((s, k) => { const x = Array.isArray(j) ? j[k] : null; priceAt.set(s.id, Date.now());
        if (x && x.ok !== false) { priceCache.set(s.id, x); priceStatus.set(s.id, 'done'); } else priceStatus.set(s.id, 'fail'); });
      if (!r.ok && r.status >= 500) wkFail(); else if (r.ok) { wkOk(); savePrices(chunk); }
    } catch (e) { chunk.forEach(s => { priceStatus.set(s.id, 'fail'); priceAt.set(s.id, Date.now()); }); wkFail(); fillSaved(chunk); }
    finally { clearTimeout(to); }
    paintPrices();
  }
}
function priceRetryBtn(par, s, inLine) { const r = document.createElement('span'); r.className = 'tl-pretry'; r.setAttribute('role', 'button'); r.textContent = 'Price unavailable · retry'; r.title = 'Try the price again'; r.onclick = e => { e.stopPropagation(); retryPrice(s); }; par.append(r); return r; }
const priceTry = new Map(); // station id -> last manual retry; at most one per 5 min (Cloudflare quota)
function retryPrice(s) { const t = Date.now(); if (t - (priceTry.get(s.id) || 0) < 300000) return false; priceTry.set(s.id, t); priceStatus.delete(s.id); priceAt.delete(s.id); loadPrices([s]); return true; }
const SRC_TAG = {live: 'live', posted: 'posted', afdc: 'AFDC'}; // typical/receipt/unknown carry their meaning in the price text itself
const srcTag = info => SRC_TAG[info.source];
const appOnly = info => /app-only/i.test(info.notes || '');
// The one price string (card + plan row). null kind => 'Price not posted'. receipt (T2) renders only when present.
function priceText(info, r) {
  if (!info || r.kind === 'unknown') return 'Price not posted';
  const base = r.kind === 'min' ? `$${r.rate.toFixed(2)}${r.hi > r.rate ? '–' + r.hi.toFixed(2) : ''}/min` : r.kind === 'park' ? `$${r.park.toFixed(2)}/hr parking` : `$${r.rate.toFixed(2)}/kWh`;
  if (info.source === 'receipt' && r.kind === 'kwh') { const t = Date.parse(info.paid_at || info.fetched_at); return `You paid ${base}` + (t ? ' · ' + new Date(t).toLocaleDateString('en-US', {month: 'short', day: 'numeric'}) : ''); }
  if (info.source === 'typical' && r.kind === 'kwh') return `~${base} typical` + (appOnly(info) ? ' · price in app' : '');
  return base;
}
// Price-check state per station: ok = live/posted/receipt (green), typ = typical/AFDC/not posted (grey), ld = pending (ring), fail (red), null = never queried.
function chkState(id, net) {
  const st = priceStatus.get(id), info = priceCache.get(id), ts = priceAt.get(id) || 0;
  if (st === 'loading') return {k: 'ld', ts, tip: 'Checking price…'};
  if (st === 'fail' && info) { const t = priceSeen.get(id) || Date.parse(info.fetched_at) || 0; return {k: 'stale', ts: t, txt: 'last seen ' + ago(t), tip: 'Offline · price last seen ' + ago(t)}; }
  if (st === 'fail') return {k: 'fail', ts, txt: 'check failed', tip: 'Price check failed · retrying'};
  if (st !== 'done' || !info) return {k: null, ts};
  const real = info.source === 'live' || info.source === 'posted' || info.source === 'receipt', t = ts || Date.parse(info.fetched_at) || 0;
  const what = {live: 'live rate', posted: 'posted rate', receipt: 'rate from your receipt', typical: appOnly(info) ? 'typical rate, real price is in the app' : 'typical rate', afdc: 'AFDC listing only'}[info.source] || 'no price posted';
  return {k: real ? 'ok' : 'typ', ts: t, txt: 'checked ' + ago(t), tip: `Price checked ${ago(t)} · ${what}` + (real && net ? ' from ' + net : '')};
}
function chkMark(par, id, cls, net) { // 7 px dot first in the price line + age text last; both carry the state in a title
  const c = chkState(id, net); if (!c.k) return;
  const d = document.createElement('i'); d.className = 'pd ' + c.k; d.title = c.tip; par.prepend(d);
  if (c.txt) { const a = document.createElement('span'); a.className = cls; a.dataset.ts = c.ts; a.dataset.f = c.k === 'fail' || c.k === 'stale' ? '' : '1'; a.textContent = c.txt; par.append(a); }
}
function paintSummary() {
  const el = typeof document !== 'undefined' && $('psum'); if (!el) return;
  const n = {ok: 0, typ: 0, ld: 0, fail: 0, stale: 0}; let old = 0;
  cur.forEach(s => { const c = chkState(s.id); if (c.k) { n[c.k]++; if (c.k !== 'ld' && c.k !== 'fail' && c.k !== 'stale' && c.ts && (!old || c.ts < old)) old = c.ts; } });
  const parts = [n.ok && n.ok + ' live', n.typ && n.typ + ' typical', n.stale && n.stale + ' last seen', n.fail && n.fail + ' failed', n.ld && n.ld + ' checking'].filter(Boolean);
  el.textContent = parts.length ? (old ? 'Prices checked ' + ago(old) : n.ld ? 'Checking prices' : 'Prices not checked') + ' · ' + parts.join(' · ') : '';
  el.dataset.ts = old || '';
}
function refreshAges() { // minute tick: re-word every 'checked N min ago' without rebuilding rows
  if (typeof document === 'undefined') return;
  document.querySelectorAll('[data-f="1"][data-ts]').forEach(a => { a.textContent = 'checked ' + ago(+a.dataset.ts); });
  const e = $('psum'); if (e && e.dataset.ts) paintSummary();
}
const dayLabel = d => Array.isArray(d) && d.length === 7 ? '' : d == null || d === '' || /^(all|any|daily)$/i.test(String(d)) ? '' : (Array.isArray(d) ? d.map(x => typeof x === 'number' ? DAYN[x] : x).join(',') : String(d)) + ' ';
function paintRow(row, s) {
  paintPill(row, s);
  const p = row.querySelector('.prc'), m = row.querySelector('.pmeta'); if (!p || !m) return;
  p.textContent = ''; m.textContent = ''; p.className = 'prc'; if (chkState(s.id).k === 'stale') p.classList.add('stale');
  const sp = (par, cls, txt) => { const e = document.createElement('span'); if (cls) e.className = cls; e.textContent = txt; par.append(e); return e; };
  const st = priceStatus.get(s.id), info = priceCache.get(s.id);
  const done = () => chkMark(p, s.id, 'age', networkLabel(s.ev_network));
  if (!info) {
    if (st === 'fail') { p.classList.add('unk'); sp(p, 'pv', 'Price unknown'); if (s.ev_pricing) sp(m, 'pm', 'AFDC: ' + String(s.ev_pricing).slice(0, 120)); }
    else { p.classList.add('ld'); sp(p, 'skel', ''); p.title = 'Loading price'; }
    done(); return;
  }
  const r = rateNow(info, Date.now());
  if (r.kind === 'unknown') { p.classList.add('unk'); sp(p, 'pv', priceText(info, r)); done(); }
  else {
    sp(p, 'pv', priceText(info, r));
    if (r.windowed) sp(p, 'sub', `· ${r.label ? r.label + ' ' : ''}until ${r.until}`);
    const tag = srcTag(info);
    if (tag) { const t = sp(p, 'tag ' + info.source, ''); t.append(tag); if (info.notes) t.title = info.notes; }
    done();
  }
  if (info.live && info.live.ports_total > 0) { const a = info.live.ports_available; sp(p, 'free ' + (a > 0 ? 'ok' : 'bad'), `${a}/${info.live.ports_total} free`); }
  const sec = [];
  if (info.idle_fee) sec.push('Idle fee ' + info.idle_fee);
  if (info.session_fee != null && info.session_fee !== '' && info.session_fee !== 0) sec.push(typeof info.session_fee === 'number' ? `$${info.session_fee.toFixed(2)} session fee` : 'Session fee ' + info.session_fee);
  if (r.kind === 'min') sec.push('per-minute state');
  if (r.kind === 'kwh' && r.park > 0) sec.push(`Parking $${r.park.toFixed(2)}/hr`);
  if (r.kind === 'park') sec.push('Billed by the hour, not per kWh');
  if (sec.length) sp(m, 'pm', sec.join(' · '));
  const win = windowed(info), mt = r.kind === 'min' && !win.length ? r.tiers : [];
  if (win.length || mt.length > 1) {
    const dt = document.createElement('details'); dt.className = 'sched'; const sm = document.createElement('summary'); sm.textContent = win.length ? 'Rates by time of day' : 'Per-minute rates'; dt.append(sm);
    win.forEach(t => { const e = document.createElement('div'); const pr = [num(t.price_kwh) && !(t.price_kwh === 0 && t.parking_hr > 0) ? `$${t.price_kwh.toFixed(2)}/kWh` : '', num(t.price_min) ? `$${t.price_min.toFixed(2)}/min` : '', t.parking_hr > 0 ? `$${t.parking_hr.toFixed(2)}/hr parking` : ''].filter(Boolean).join(' + ');
      e.textContent = `${dayLabel(t.days)}${fmtClock(toMin(t.start))}–${fmtClock(toMin(t.end) % 1440)}: ${pr}${t.label ? ' (' + t.label + ')' : ''}`; dt.append(e); });
    if (!win.length) mt.forEach(t => { const e = document.createElement('div'); e.textContent = `${t.label || 'Rate'}: $${t.price.toFixed(2)}/min`; dt.append(e); });
    m.append(dt);
  }
}
function paintPrices() {
  if (typeof document === 'undefined') return;
  if (sortMode === 'price') render(cur); else cur.forEach(s => { const row = $('st' + s.id); if (row) paintRow(row, s); });
  paintSummary();
  if (mode === 'route' || planFrozen) renderPlan(); // a restored plan (mode != route) repaints too: late prices never showed there
}
function setSort(m) {
  sortMode = m; try { localStorage.setItem('sort_mode', m); } catch (e) {}
  $('sortd').classList.toggle('on', m === 'distance'); $('sortp').classList.toggle('on', m === 'price');
  if (cur.length) render(cur);
}

// ---- Tesla battery card + charging plan (UI) ----
const CAR_URL = 'https://tesla-send.heizalo.workers.dev/car';
const SET_DEF = {car_whmi: 280, car_kwh: 75, car_floor: 20, car_dest: 20, car_ceil: CEIL_DEF};
let carT = 0, carData = null, carMsg = '', carBusy = false;
const lsGet = k => { try { return localStorage.getItem(k); } catch (e) { return null; } };
if (typeof document !== 'undefined') try { // v1 'Reserve %' -> v2 'Arrive with at least' (floor)
  const rv = parseFloat(localStorage.getItem('car_reserve'));
  if (localStorage.getItem('car_reserve') != null) { if (localStorage.getItem('car_floor') == null && rv >= 0 && rv <= 99) localStorage.setItem('car_floor', String(rv)); localStorage.removeItem('car_reserve'); }
} catch (e) {}
const SET_RANGE = {car_batt: [0, 100], car_whmi: [1, 2000], car_kwh: [1, 300], car_floor: [0, 99], car_dest: [0, 99], car_ceil: [1, 100]}, setHint = {}; // valid ranges (inclusive); reserve 0 is allowed
const setting = k => { const v = parseFloat(lsGet(k)); return v >= SET_RANGE[k][0] && v <= SET_RANGE[k][1] && !(k !== 'car_floor' && k !== 'car_dest' && v <= 0) ? v : SET_DEF[k]; };
const whManual = () => { const v = parseFloat(lsGet('car_whmi')); return v >= 1 && v <= 2000 && lsGet('wh_manual') !== '0' ? v : null; }; // wh_manual='1' is set when the user types a value
const effWhMi = () => pickWhMi({manual: whManual(), learned: carData && carData.wh_per_mi_learned, n: carData && carData.wh_per_mi_n, useLearned: lsGet('wh_use_learned') !== '0', def: SET_DEF.car_whmi});
function learnedRow(par) { // 'Learned from your driving: 262 Wh/mi (38 trips)' + Use learned toggle (default on)
  const d = carData, lv = d && d.wh_per_mi_learned, n = d && d.wh_per_mi_n; if (!(lv > 0)) return;
  const l = document.createElement('label'), cb = document.createElement('input'); l.id = 'learned'; cb.type = 'checkbox'; cb.id = 'wh_use_learned'; cb.checked = lsGet('wh_use_learned') !== '0'; cb.setAttribute('aria-label', 'Use learned Wh/mi');
  l.append(`Learned from your driving: ${Math.round(lv)} Wh/mi (${n} trips${n < 10 ? ', used from 10' : ''}) · Use learned `, cb);
  cb.onchange = () => { try { localStorage.setItem('wh_use_learned', cb.checked ? '1' : '0'); } catch (e) {} renderCar(); renderPlan(); }; par.append(l);
}
function manualBatt() { const v = parseFloat(lsGet('car_batt')); return v >= 0 && v <= 100 ? v : null; }
function startSoc() { // telemetry first (Sol 2027-01-01: the car's own reading must drive the plan): fresh car (<15 min) → last known car reading (<6 h, the Worker caches it) → the typed value only when the car gave nothing
  const d = carData, has = d && d.battery_level != null, age = has ? Date.now() - d.ts : Infinity;
  if (has && !d.stale && age < 15 * 60000) return {soc: d.battery_level, src: 'car'};
  if (has && age < 6 * 3600000) return {soc: d.battery_level, src: 'car ' + ago(d.ts)};
  const m = manualBatt(); if (m != null) return {soc: m, src: 'manual'};
  if (has) return {soc: d.battery_level, src: 'last known'};
  return null;
}
const ago = ts => { const m = Math.round((Date.now() - ts) / 60000); return m < 1 ? 'just now' : m < 90 ? m + ' min ago' : Math.round(m / 60) + ' h ago'; };
const carFix = () => { const d = carData; return d && typeof d.lat === 'number' && typeof d.lon === 'number' && typeof d.gps_ts === 'number' && Date.now() - d.gps_ts < 600000 ? {latitude: d.lat, longitude: d.lon} : null; };
async function fetchCar(wake) { // 4 s timeout (35 s for wake, which polls the car); carBusy is always cleared
  if (!hasPin() || carBusy) return; carBusy = true; carT = Date.now(); carMsg = wake ? 'Waking car… (up to 30 s)' : 'Refreshing…'; renderCar();
  const ac = new AbortController(), to = setTimeout(() => ac.abort(), wake ? 35000 : 10000); // 10 s: phone networks + Worker cold start; 4 s timed out and left the plan on a stale manual %
  try {
    const r = await fetch(CAR_URL + (wake ? '?wake=1' : ''), {headers: {'x-pin': lsGet('tesla_pin') || ''}, signal: ac.signal});
    const j = await r.json().catch(() => ({}));
    if (r.ok && j.ok) { trackBase(carData, j); carData = j; carMsg = ''; } else carMsg = r.status === 401 ? 'Wrong PIN' : 'No data (error ' + r.status + ')';
  } catch (e) { carMsg = 'No data (' + (e.name === 'AbortError' ? 'timed out' : e.message) + ')'; }
  finally { clearTimeout(to); carBusy = false; }
  if (CAR_MODE) updateCarOnMap(); renderCar(); renderPlan();
}
function renderCar() {
  const c = $('carcard'); if (!c) return; c.textContent = '';
  if (!hasPin()) { c.style.display = 'none'; return; } c.style.display = 'block';
  const d = carData, m = manualBatt(), lvl = d && d.battery_level != null ? d.battery_level : m;
  const el = (p, cls, txt) => { const e = document.createElement('div'); if (cls) e.className = cls; if (txt != null) e.textContent = txt; p.append(e); return e; };
  const top = el(c, 'ctop'); el(top, 'cpct', lvl != null ? Math.round(lvl) + '%' : '—');
  const bar = el(top, 'cbar'), fill = el(bar, 'cfill'); fill.style.width = (lvl != null ? Math.max(0, Math.min(100, lvl)) : 0) + '%';
  if (lvl != null && lvl <= setting('car_floor')) fill.classList.add('low');
  const act = el(top, 'cact');
  const info = [];
  if (d && d.battery_level != null) { const rg = d.est_battery_range ?? d.battery_range; if (rg != null) info.push(Math.round(rg) + ' mi range'); if (d.charging_state) info.push(d.charging_state); }
  else if (m != null) info.push('manual entry');
  let st;
  if (carMsg) st = carMsg;
  else if (!d) st = 'No data';
  else if (d.stale) st = (d.state === 'asleep' ? 'Car asleep' : 'Car offline') + (d.battery_level != null ? ' — last known' + (d.ts ? ' ' + ago(d.ts) : '') : ' — no data');
  else st = d.ts ? 'Updated ' + ago(d.ts) : 'Updated: unknown';
  el(c, 'meta cst', [...info, st].join(' · '));
  { const ai = adaptInfo(), pi = paceInfo(); if ((ai || pi) && mode === 'route' && !planFrozen) el(c, 'meta cst trip-so-far', 'Trip so far: ' + [ai ? `${N0(ai.obs)} Wh/mi (plan ${N0(planWhMi())})` : '', pi ? `${N0(pi.mph)} mph` : ''].filter(Boolean).join(' · ')).id = 'tripsofar'; }
  const rf = btn('Refresh', () => fetchCar(false)); rf.className = 'sec'; rf.id = 'carrefresh';
  const wk = btn('Wake car', () => { if (confirm('Wake the car? This is a billable Tesla API call (about 2¢) and only works if it is asleep, not offline.')) fetchCar(true); }); wk.className = 'sec'; wk.id = 'carwake';
  act.append(rf, wk);
  const det = document.createElement('details'); det.id = 'carset'; if (lsGet('car_open') === '1') det.open = true;
  det.ontoggle = () => { try { localStorage.setItem('car_open', det.open ? '1' : '0'); } catch (e) {} };
  const sm = document.createElement('summary'); sm.textContent = 'Battery settings'; det.append(sm);
  [['car_batt', 'Battery now %', 'manual, used when no fresh car data', m ?? ''], ['car_whmi', 'Wh/mi', '', Math.round(effWhMi().v)], ['car_kwh', 'Usable kWh', '', setting('car_kwh')], ['car_floor', 'Arrive with at least %', 'at each stop', setting('car_floor')], ['car_dest', 'Arrive at destination with %', '', setting('car_dest')], ['car_ceil', 'Charge up to %', '', setting('car_ceil')]].forEach(([k, lab, ph, val]) => {
    const l = document.createElement('label'); l.append(lab + ' '); const i = document.createElement('input'); i.type = 'number'; i.id = k; i.inputMode = 'decimal'; i.value = val; if (ph) i.placeholder = ph; i.min = 0; i.setAttribute('aria-label', lab);
    i.onchange = () => { const v = parseFloat(i.value), [lo, hi] = SET_RANGE[k]; delete setHint[k];
      if (i.value !== '' && !(v >= lo && v <= hi && (k === 'car_floor' || k === 'car_dest' || k === 'car_batt' || v > 0))) setHint[k] = `${lab}: enter ${lo}–${hi}; keeping previous value.`; // rejected: last valid stays stored
      else try { if (i.value === '') { localStorage.removeItem(k); if (k === 'car_whmi') localStorage.removeItem('wh_manual'); } else { localStorage.setItem(k, String(v)); if (k === 'car_whmi') localStorage.setItem('wh_manual', '1'); } } catch (e) {}
      renderCar(); renderPlan(); };
    l.append(i); det.append(l); if (k === 'car_whmi') learnedRow(det); if (setHint[k]) { const h = document.createElement('div'); h.className = 'meta err hint'; h.id = 'hint_' + k; h.textContent = setHint[k]; det.append(h); } });
  const ad = document.createElement('details'); ad.id = 'planadv'; if (lsGet('adv_open') === '1') ad.open = true; ad.ontoggle = () => { try { localStorage.setItem('adv_open', ad.open ? '1' : '0'); } catch (e) {} };
  const as = document.createElement('summary'); as.textContent = 'Advanced'; ad.append(as);
  const A = advGet(), upd = () => { renderCar(); renderPlan(); };
  [['maxDetour', 'Max detour (mi)'], ['minStalls', 'Prefer stations with ≥ N free stalls'], ['minKw', 'Min charger kW'], ['buffer', 'Charging buffer %'], ['speed', 'Average speed vs. route estimate'], ['timeValue', 'Value of your time ($/h)']].forEach(([k, lab]) => {
    const l = document.createElement('label'); l.append(lab + ' '); const i = document.createElement('input'); i.type = 'number'; i.id = 'adv_' + k; i.inputMode = 'decimal'; i.step = k === 'speed' ? 0.01 : 'any'; i.min = k === 'speed' ? 0.9 : 0; if (k === 'speed') i.max = 1.3; i.value = A[k]; i.setAttribute('aria-label', lab);
    const hk = 'adv_' + k; if (setHint[hk]) { i.setAttribute('aria-invalid', 'true'); i.setAttribute('aria-describedby', 'hint_' + hk); }
    i.onchange = () => { const v = i.value.trim() === '' ? NaN : Number(i.value); delete setHint[hk];
      if (advOk(k, v)) advSet(k, v); else setHint[hk] = `${lab}: enter ${ADV_INT[k] ? 'a whole number ' : ''}${ADV_RANGE[k][0]}–${ADV_RANGE[k][1]}; keeping ${A[k]}.`; upd(); }; l.append(i); ad.append(l);
    if (setHint[hk]) { const h = document.createElement('div'); h.className = 'meta err hint'; h.id = 'hint_' + hk; h.textContent = setHint[hk]; ad.append(h); } });
  const ul = document.createElement('label'); const uc = document.createElement('input'); uc.type = 'checkbox'; uc.id = 'adv_allowUnverified'; uc.checked = A.allowUnverified; uc.setAttribute('aria-label', 'Allow unverified chargers');
  uc.onchange = () => { advSet('allowUnverified', uc.checked); upd(); }; ul.append('Allow unverified chargers ', uc); ad.append(ul);
  const ta = document.createElement('label'); const tc = document.createElement('input'); tc.type = 'checkbox'; tc.id = 'adv_autosend'; tc.checked = tmAuto(); tc.setAttribute('aria-label', 'Auto-send next stop');
  tc.onchange = () => { try { localStorage.setItem('trip_auto', tc.checked ? '1' : '0'); } catch (e) {} }; ta.append('Auto-send next stop ', tc); ad.append(ta);
  const tp = document.createElement('div'); tp.className = 'meta'; tp.id = 'adv_pollinfo'; tp.textContent = 'Applies when you start a trip. Trip polling: every 2 min while driving, every minute while charging.'; ad.append(tp);
  const rs = btn('Reset to defaults', () => { advSet('*'); upd(); }); rs.className = 'sec'; rs.id = 'adv_reset'; ad.append(rs);
  det.append(ad);
  c.append(det);
}
// ---- station status (from /prices `status`, refreshed by GET /status). Missing status = untrusted. ----
const NOSTAT = {state: 'unknown', trusted: false, reason: 'no status'};
const TERRAIN_URL = 'https://tesla-send.heizalo.workers.dev/terrain';
async function loadTerrain(obj, departMs) { // once per leg; 4 s timeout; any failure = factor 1.0 + a quiet note. obj: trip or leg ({line: [[lon, lat], ...], miles})
  const t = obj.terrain = {st: 'pending'}, ac = new AbortController(), to = setTimeout(() => ac.abort(), 4000);
  try {
    const pts = simplify(obj.line || [], 60); if (pts.length < 2) throw new Error('no line');
    const r = await fetch(TERRAIN_URL + '?' + new URLSearchParams({points: pts.map(q => q[1].toFixed(4) + ',' + q[0].toFixed(4)).join('|'), depart_ts: String(Math.floor(departMs / 1000))}), {signal: ac.signal});
    const j = r.ok ? await r.json() : null; if (!j || j.ok !== true || !Array.isArray(j.hops) || !j.hops.length || !j.hops.every(h => h && h.dist_mi >= 0)) throw new Error('bad terrain');
    t.hops = j.hops; t.total = j.total_factor; t.st = 'ok'; wkOk();
  } catch (e) { t.st = 'none'; if (e && e.name !== 'Error') wkFail(); } finally { clearTimeout(to); }
}
const terrainFn = (t, miles) => t && t.st === 'ok' ? (t.fnMiles === miles && t.fn ? t.fn : (t.fnMiles = miles, t.fn = hopFactor(t.hops, miles))) : null;
const legProf = (L, soc) => ({miles: L.miles, soc, factor: terrainFn(L.terrain, L.miles)});
function terrainLine() { // plan-card line: summary of every leg's terrain, or the quiet 'no terrain data'
  const ts = (tripLegs ? tripLegs.map(L => L.terrain) : [trip && trip.terrain]).filter(Boolean); if (!ts.length || ts.some(t => t.st === 'pending')) return '';
  const ok = ts.filter(t => t.st === 'ok'); if (!ok.length) return 'No terrain data';
  const x = terrainSummary([].concat(...ok.map(t => t.hops))); return x ? x.text : '';
}
// ---- adaptive consumption: baseline captured when a plan is first drawn from fresh /car data (soc0/odo0 = plan start, soc/odo rebased after each charge) ----
let tripBase = null, whOverride = null, adaptState = null, rerouted = null, adaptNo = false; const retargeted = new Set(); // rerouted: {leg, idx, key0 (swaps key), prev (swap before), text}; retargeted: bad-stop ids already auto-swapped once
const adaptBase = d => ({soc: d.battery_level, odo: typeof d.odometer === 'number' ? d.odometer : null, lat: typeof d.lat === 'number' ? d.lat : null, lon: typeof d.lon === 'number' ? d.lon : null});
const snapOf = (d, prev) => typeof d.odometer === 'number' ? {ts: d.ts || Date.now(), odo: d.odometer, charging: d.charging_state === 'Charging' || !!(prev && typeof prev.battery_level === 'number' && d.battery_level > prev.battery_level + 2)} : null;
function trackBase(prev, j) { // call on each /car refresh: capture or rebase (SoC rose = it charged, so measure consumption since then); also records the pace snapshot
  if (!tripBase || !j) return; const sn = snapOf(j, prev); if (sn && tripBase.snaps && !tripBase.snaps.some(x => x.ts === sn.ts)) tripBase.snaps.push(sn);
  if (typeof j.battery_level !== 'number') return; if (prev && typeof prev.battery_level === 'number' && j.battery_level > prev.battery_level + 2) Object.assign(tripBase, adaptBase(j));
}
const tripPos = (d, fallback) => typeof d.odometer === 'number' && typeof tripBase.odo0 === 'number' ? d.odometer - tripBase.odo0 : (typeof d.lat === 'number' && tripBase.lat0 != null ? hav([tripBase.lon0, tripBase.lat0], [d.lon, d.lat]) : fallback);
function paceInfo() { // car mode only: {f, mph, pos, nowMs} once the snapshots show >= 15 mi / 20 min of driving; f = observed / OSRM-implied pace for the REMAINING hops
  const d = carData, M = tripLegs ? tripLegs.reduce((a, L) => a + L.miles, 0) : trip && trip.miles, S = tripLegs ? tripLegs.reduce((a, L) => a + (L.secs || 0), 0) : trip && trip.secs;
  if (!CAR_MODE || !tripBase || !tripBase.snaps || !d || d.stale || !(M > 0) || !(S > 0)) return null;
  const o = observedPace(tripBase.snaps); if (!o.ready) return null;
  return {f: paceFactor(o.mph, M / (S / 3600)), mph: o.mph, pos: tripPos(d, o.miles), nowMs: d.ts || Date.now()};
}
const planWhMi = () => whOverride || effWhMi().v;
function adaptInfo() { // {obs, miles, pos, soc} when a /car trip snapshot deviates > 10% from the planning value; else null
  const d = carData; if (!CAR_MODE || !tripBase || !d || d.stale || d.battery_level == null) return null;
  const o = tripObserved(tripBase, d, setting('car_kwh')); if (!o) return null;
  const pos = tripPos(d, o.miles);
  return {obs: o.whMi, miles: o.miles, pos, soc: d.battery_level, dev: Math.abs(o.whMi / planWhMi() - 1) > 0.10};
}
const statMap = new Map(), pendingOff = new Map(), rcUntil = new Map(); // statMap: re-checked status the planner uses; pendingOff: planned stop that just went offline (waits for Replan)
const departEd = new Map(); // stop id -> user-edited depart %
let planChanged = false; // set when a swap / replan / charge edit changes the stop sequence
const undoPrev = new Map(); // new stop id -> the stop it replaced (shown first among its alternatives: one-tap undo)
const forced = new Set(); // every stop that must stay in the plan once the user added an extra one (the planner would drop stops it no longer needs)
const extras = new Set(); // charger ids added as EXTRA planned stops (planner must visit them even when the range would not need them)
const swaps = new Map(); // 'leg:stopIndex' -> charger id the user picked instead of the recommendation
const pinFor = leg => { const o = {}; swaps.forEach((id, k) => { const [l, i] = k.split(':'); if (+l === leg) o[+i] = id; }); return o; };
const excluded = new Set(); let allowUnv = false, planNow = [];
const statusOf = s => statMap.get(s.id) || (priceCache.get(s.id) && priceCache.get(s.id).status) || NOSTAT;
const latestStat = s => preStat.get(s.id) || pendingOff.get(s.id) || statusOf(s); // newest status per stop: drives the pill AND the readiness line
const isTrusted = s => { const st = statusOf(s); return st.trusted === true && st.state !== 'offline'; };
function planChargers(list = cur) { // chargers from an along-route list, with mile / kW / NACS flag / trust
  return list.filter(s => s.along != null).map(s => { const n = plugs(s, 'TESLA'), c = plugs(s, 'J1772COMBO'), st = statusOf(s), info = priceCache.get(s.id), r = info ? rateNow(info, Date.now()) : null;
    return {id: s.id, name: s.station_name, mile: s.along, off: s.off || 0, kw: (n && n.kw) || (c && c.kw) || 0, nacs: !!n, trusted: isTrusted(s), ports: st.ports_available != null ? st.ports_available : null, price: r && r.kind === 'kwh' ? r.rate : null, s}; });
}
const ADV_RANGE = {maxDetour: [0, 50], minStalls: [0, 50], minKw: [0, 1000], buffer: [0, 50], speed: [0.9, 1.3], timeValue: [0, 100]}, ADV_INT = {minStalls: 1};
const advOk = (k, v) => typeof v === 'number' && v >= ADV_RANGE[k][0] && v <= ADV_RANGE[k][1] && (!ADV_INT[k] || Number.isInteger(v));
function advGet() { let j = {}; try { j = JSON.parse(lsGet('plan_adv_v1')) || {}; } catch (e) {} const o = {...PLAN_DEFAULTS};
  Object.keys(ADV_RANGE).forEach(k => { if (advOk(k, j[k])) o[k] = j[k]; });
  if (MODES.includes(j.mode)) o.mode = j.mode; else if (j.priority === 'cheap') o.mode = 'cheapest'; // plan_adv_v1 'priority' (retired) migrates
  if (typeof j.allowUnverified === 'boolean') o.allowUnverified = j.allowUnverified; return o; }
function advSet(k, v) { const o = advGet(); if (v === undefined) delete o[k]; else o[k] = v; try { if (k === '*') localStorage.removeItem('plan_adv_v1'); else localStorage.setItem('plan_adv_v1', JSON.stringify(o)); } catch (e) {} }
const planOpts = () => { const a = advGet(); return {whPerMi: planWhMi(), kwh: setting('car_kwh'), floor: setting('car_floor'), destFloor: setting('car_dest'), ceiling: setting('car_ceil'), depart: Object.fromEntries(departEd), ...a, allowUnverified: allowUnv || a.allowUnverified, exclude: [...excluded], force: [...forced]}; };
// One leg: plan + arrival times + cost per stop. L: {miles, secs, stations}. All estimates.
function evalLeg(L, soc, departMs, o) { // plans all three modes from one candidate pool; returns the ev of o.mode (+ ev.modes)
  const prof = legProf(L, soc), chargers = planChargers(L.stations), nets = new Map();
  L.stations.forEach(s => { const i = priceCache.get(s.id), r = i && rateNow(i, Date.now()); if (r && r.kind === 'kwh') nets.set(s.ev_network, [...(nets.get(s.ev_network) || []), r.rate]); });
  const X = {miles: L.miles, secs: L.secs || 0, departMs, speed: o.speed || 1, pace: o.pace ? {pos: o.pace.pos, nowMs: o.pace.nowMs, speed: o.pace.f} : null, whPerMi: o.whPerMi || 280, priceOf: c => priceCache.get(c.id), pendingOf: c => priceStatus.get(c.id) !== 'fail',
    typicalOf: c => { const a = nets.get(c.s.ev_network); return a ? a.reduce((x, y) => x + y, 0) / a.length : null; },
    pre: plan => { if (o.adapt && o.adapt.dev && plan.feasible) { adaptStops(plan, {whMi: o.adapt.obs, pos: o.adapt.pos, soc: o.adapt.soc}, {kwh: o.kwh, floor: o.floor, ceiling: o.ceiling, buffer: o.buffer, destFloor: o.destFloor, miles: L.miles, factor: prof.factor}); } }};
  const r = optimizePlans(prof, chargers, o, X), ev = r[o.mode] || r.balanced; ev.modes = r;
  if (o.leg != null && ev.plan.adapt && ev.plan.adapt.bad) adaptState = {...ev.plan.adapt.bad, obs: o.adapt.obs};
  if (o.leg != null) evPins.set(o.leg, Object.fromEntries(ev.plan.stops.map((c, i) => [i, c.id]))); // the chosen stops, so minDepart re-runs the SAME plan
  return ev;
}
const evPins = new Map(), legPin = leg => evPins.get(leg) || pinFor(leg);
const MON = d => { const t = new Date(String(d).slice(0, 10) + 'T12:00:00'); return isNaN(t) ? '' : t.toLocaleDateString('en-US', {month: 'short', year: 'numeric'}); };
function pillInfo(s) {
  const st = latestStat(s), tr = st.trusted === true;
  if (st.state === 'offline') return {cls: 'off', text: 'offline', title: st.reason || ''};
  if (tr && st.state === 'online') return {cls: 'on', text: 'online' + (st.ports_total > 0 ? (st.ports_available != null ? ` · ${st.ports_available}/${st.ports_total} free` : ` · ${st.ports_total} stalls`) : ''), title: st.reason || ''};
  if (tr) { const m = MON(s.date_last_confirmed); return {cls: 'afdc', text: m ? 'AFDC confirmed ' + m : 'verified', title: st.reason || ''}; }
  return {cls: 'unv', text: 'unverified', title: st.reason || 'no status'};
}
function statPill(s) { const i = pillInfo(s), e = document.createElement('span'); e.className = 'spill ' + i.cls; e.textContent = i.text; if (i.title) e.title = i.title; return e; }
function rcBtn(s) {
  const i = planNow.findIndex(c => c.id === s.id), b = btn('Re-check', () => recheck(s, true)); b.className = 'rck'; b.setAttribute('aria-label', i >= 0 ? `Re-check stop ${i + 1}` : 'Re-check ' + (s.station_name || 'charger'));
  const left = (rcUntil.get(s.id) || 0) - Date.now(); if (left > 0) { b.disabled = true; setTimeout(() => { b.disabled = false; }, left); }
  return b;
}
function paintPill(row, s) { const h = row.querySelector && row.querySelector('.srow'); if (!h) return; h.textContent = ''; h.append(statPill(s), rcBtn(s)); paintArr(row, s); }
function paintArr(row, s) { // planned stop: 'Arrive 23% → charge to 65%' in the card's status row (same numbers as the Trip plan)
  const h = row.querySelector('.srow'); if (!h) return; h.querySelectorAll('.arr').forEach(e => e.remove());
  const c = planNow.find(x => x.id === s.id); if (c) mk0(h, 'div', 'arr', `Arrive ${N0(c.arrive)}% → charge to ${N0(c.chargeTo)}%`);
}
const STATUS_URL = 'https://tesla-send.heizalo.workers.dev/status';
async function recheck(s, focus, quiet) { // GET /status; never throws. Planned stop that came back offline waits for the Replan banner. quiet = pre-trip check (no 30 s lockout)
  if (!quiet) { if ((rcUntil.get(s.id) || 0) > Date.now()) return; rcUntil.set(s.id, Date.now() + 30000); }
  const q = priceQuery(s), ac = new AbortController(), to = setTimeout(() => ac.abort(), 8000), was = isTrusted(s); // same fields as /prices so AFDC-only stops stay trusted
  try {
    const r = await fetch(STATUS_URL + '?' + new URLSearchParams({network: q.network, id: q.id, lat: q.lat, lon: q.lon, afdc_status: q.afdc_status, afdc_confirmed: q.afdc_confirmed, afdc_open: q.afdc_open, dc_count: q.dc_count == null ? '' : q.dc_count}), {signal: ac.signal});
    const j = r.ok ? await r.json() : null, st = j && (j.status || j); if (r.ok) wkOk(); else if (r.status >= 500) wkFail();
    if (!quiet) preStat.delete(s.id); // a manual re-check is newer than the pre-trip result
    if (st && typeof st.state === 'string' && quiet) preStat.set(s.id, st); // pre-trip check feeds only the readiness line; the plan itself changes only via re-check + Replan
    else if (st && typeof st.state === 'string') { // offline or lost trust on a planned stop waits for the Replan banner; anything else updates the status
      if (planNow.some(c => c.id === s.id) && (st.state === 'offline' || (was && st.trusted !== true))) pendingOff.set(s.id, st); else { statMap.set(s.id, st); pendingOff.delete(s.id); if (st.state === 'online' && st.trusted === true) excluded.delete(s.id); } // back online/trusted: no longer excluded
    }
  } catch (e) { wkFail(); if (!quiet) rcUntil.delete(s.id); } finally { clearTimeout(to); } // a failed re-check can be retried at once
  if (typeof document !== 'undefined' && !quiet) { cur.forEach(x => { const row = $('st' + x.id); if (row) paintPill(row, x); }); const it = planItems.find(x => x.c && x.c.id === s.id); if (focus && it) focusKey = 'tl_' + it.key; renderPlan(); }
  if (!quiet) setTimeout(() => { if (typeof document !== 'undefined') cur.forEach(x => { const row = $('st' + x.id); if (row && x.id === s.id) paintPill(row, x); }); }, 30050);
}
const RC_MS = (() => { const v = parseFloat(lsGet('__rc_ms')); return v > 0 ? v : 600000; })(); // test hook: localStorage.__rc_ms
function recheckPlanned() { if (document.visibilityState === 'visible' && planNow.length && $('plan').style.display !== 'none') planNow.filter(c => !isDoneStop(c)).forEach(c => { rcUntil.delete(c.id); recheck(c.s); }); }
if (typeof document !== 'undefined') setInterval(recheckPlanned, RC_MS);
function replan() { if (planFrozen) return replanFrozen(); planChanged = true; pendingOff.forEach((st, id) => { statMap.set(id, st); excluded.add(id); }); pendingOff.clear(); renderPlan(); }
function costText(c) {
  if (c.pending) return 'pricing…';
  const k = c.cost; if (!k || k.kind === 'unknown') return 'cost unknown';
  const pk = k.parkCost > 0 ? ` + $${k.parkCost.toFixed(2)} parking` : '';
  if (k.kind === 'park') return `$${k.cost.toFixed(2)} (${N0(k.minutes)} min parking at $${k.park.toFixed(2)}/hr)`;
  if (k.kind === 'min') return `$${k.cost.toFixed(2)} (${N0(k.minutes)} min × $${k.rate.toFixed(2)}/min${pk})`;
  return `$${k.cost.toFixed(2)} at $${k.rate.toFixed(2)}/kWh${pk}${k.until ? ` (${k.label ? k.label + ' ' : ''}until ${k.until})` : ''}`;
}
function avgRateLine(stops) { // 'Average $0.41/kWh across 3 priced stops · 1 stop unpriced' from sum($) / sum(kWh) of the priced stops; '' when none is priced
  const pr = stops.filter(c => c.cost && c.cost.cost != null && c.kwhAdded > 0), kwh = pr.reduce((a, c) => a + c.kwhAdded, 0), un = stops.length - pr.length; if (!pr.length || !(kwh > 0)) return '';
  return `Average $${(pr.reduce((a, c) => a + c.cost.cost, 0) / kwh).toFixed(2)}/kWh across ${pr.length} priced stop${pr.length === 1 ? '' : 's'}` + (un ? ` · ${un} stop${un === 1 ? '' : 's'} unpriced` : '');
}
function costSummary(t) { // t: {stops, kwh, cost, unknown, pending}
  const n = `${t.stops} stop${t.stops === 1 ? '' : 's'}, ${N0(t.kwh)} kWh`;
  if (t.pending) return `Charging cost: pricing… (${n})`;
  if (t.unknown >= t.stops) return `Charging cost unknown (${n})`;
  return `Charging cost $${N0(t.cost)} (${n})` + (t.unknown ? ` + ${t.unknown} stop${t.unknown === 1 ? '' : 's'} unpriced` : '');
}
// ---- Plan card: Tesla-style vertical timeline (origin, one row per charging stop, destination) + the same plan on the map ----
let planFrozen = null; // saved plan (plan_v1) shown instead of a live computation until the user plans again
const sentAt = new Map(); // row key ('leg:chargerId' | 'leg:dest') -> clock time it was sent to the car
let planItems = [], planSel = null, planEdit = null, planAlt = null, planLayer = null; // planItems: stop/destination points for drawPlan(); planSel: focused row; planEdit: stop whose charge stepper is open
const planIds = new Set();
const fmtTot = min => { const m = Math.max(0, Math.round(min)); return m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min` : `${m} min`; };
function markSent(key, ts = Date.now()) { sentAt.set(key, fmtTime(ts)); try { const sv = JSON.parse(lsGet('plan_v1')); if (sv) { sv.sent = Object.fromEntries(sentAt); writePlan(sv); } } catch (e) {} }
const isSent = key => sentAt.has(key);
// Destination-first: a NEW plan in car mode with a PIN pushes the destination to the car once; per-stop sends then replace the nav target as before.
function shouldAutoDest(o) { return !!(o && o.pin && o.car && !o.frozen && !o.sent && !o.tried && !o.off); } // function declaration: hoisted for the module.exports guard
const destTried = new WeakSet(), destFirst = new Set(); // destTried: plan objects already attempted (a failure is never retried in a loop); destFirst: dest keys sent by the auto path
function autoDest(items) {
  const d = items.filter(x => x.kind === 'dest').pop(), obj = tripLegs || trip; if (!d || !obj) return;
  if (!shouldAutoDest({frozen: planFrozen, pin: hasPin(), car: CAR_MODE, sent: isSent(d.key), tried: destTried.has(obj), off: lsGet('auto_dest') === '0'})) return;
  destTried.add(obj); const st = document.createElement('span'), b = btn('Send destination', null);
  postSend(b, st, d.text, 'Destination', d.key).then(ok => { if (ok) { markSent(d.key); destFirst.add(d.key); renderPlan(); } });
}
const planDone = new Set(); // row keys already passed (auto-resume, trip mode, or the bar's Done); saved inside plan_v1
function collapsedRow(done, expanded, firstNotDone, isDest) { return !!done && !expanded && !firstNotDone && !isDest; } // reached stops fold to one line; the Next stop, the destination and rows the user opened stay full
function namedStop(n, name) { return name ? `Stop ${n} · ${name}` : `Stop ${n}`; }
const planExp = new Set(); // done rows the user expanded this session (not persisted)
function planJump(key) { planSel = key; planExp.add(key); rowOpen.set(key, true); focusKey = 'tl_' + key; renderPlan(); const r = $('tl_' + key); if (r) r.scrollIntoView({behavior: 'smooth', block: 'center'}); } // same as the map-marker click
const rowOpen = new Map(); // compact rows: key -> true/false the user chose this session (in memory); no entry = default (the next upcoming stop open, everything else one line)
const isOpen = (key, dflt) => rowOpen.has(key) ? rowOpen.get(key) : !!dflt;
const doneIds = () => new Set([...planDone].map(k => String(k).split(':')[1])); // station ids of passed stops: never re-verified / re-priced
const isDoneStop = c => planItems.some(x => x.kind === 'stop' && x.c === c && (x.done || planDone.has(x.key)));
function stopSummary(c) { const k = c.cost; return `${N0(c.arrive)}→${N0(c.chargeTo)}% · ${N0(c.minutes)} min · ${c.pending ? '…' : k && k.cost != null ? '$' + k.cost.toFixed(2) : '—'}`; } // the one-line meta of a collapsed stop row
function sessionFor(c, sessions) { // charging session at this stop: within ~300 m (0.19 mi) of it and within 4 h of its planned arrival; closest in time wins
  const t0 = +c.arriveAt || 0; let best = null, bd = Infinity;
  (sessions || []).forEach(x => { if (!x || x.lat == null || x.lon == null || !(x.kwh_added > 0)) return; const dt = Math.abs((x.start_ts || 0) - t0);
    if (hav([x.lon, x.lat], [c.s.longitude, c.s.latitude]) <= 0.19 && dt <= 4 * 3600000 && dt < bd) { best = x; bd = dt; } });
  return best;
}
function doneSummary(c, ses) { return ses ? `${N0(ses.start_soc)}→${N0(ses.end_soc)}% · ${ses.kwh_added.toFixed(1)} kWh` + (c.cost && c.cost.kind === 'kwh' && c.cost.rate ? ` · ≈$${(ses.kwh_added * c.cost.rate).toFixed(2)} paid` : '') : ''; }
let sessionsData = null, sessionsAt = 0;
async function loadSessions() { // GET /sessions (KV list read) once per 10 min, only while a passed stop exists; failure keeps the plain 'done' line
  if (!hasPin() || Date.now() - sessionsAt < 600000 || !planDone.size) return; sessionsAt = Date.now();
  try { const r = await fetch(WT_URL + '/sessions', {headers: {'x-pin': lsGet('tesla_pin') || ''}}); const j = r.ok ? await r.json() : null; if (j && Array.isArray(j.sessions)) { sessionsData = j.sessions; renderPlan(); } } catch (e) {}
}
const VIC_N = 4;
function vicCands(it) { // the stop's neighbours within 10 mi from the saved corridor (or the live route list); [] when swapping is not possible
  if (!it || it.kind !== 'stop' || (planFrozen && !(corrSet && planFrozen.redo && planFrozen.redo.dests.length === 1))) return [];
  return swapCandidates(swapPool(), it.ll, new Set([it.c.id, ...planNow.map(c => c.id)]), 10).slice(0, VIC_N);
}
function vicSwap(it, id) { // the existing swap path; a stop that was already sent is sent again through its own Send button
  const was = isSent(it.key); doSwap(it, id, true);
  if (was && hasPin()) setTimeout(() => { const n = planItems.find(x => x.kind === 'stop' && x.c.id === id), r = n && $('tl_' + n.key), b = r && r.querySelector('.tl-send:not(.tl-resend)'); if (b) b.click(); }, 0);
}
function vicBlock(d, it) {
  const cs = vicCands(it); if (!cs.length) return; const w = document.createElement('div'); w.className = 'tl-vic'; w.id = 'vic_' + it.key; d.append(w);
  const h = document.createElement('div'); h.className = 'tl-alth'; h.textContent = 'Near this stop'; w.append(h);
  cs.forEach(x => { const s = x.s, pk = plugs(s, 'TESLA') || plugs(s, 'J1772COMBO'), info = priceCache.get(s.id), r = info ? rateNow(info, Date.now()) : null;
    const b = document.createElement('button'); b.type = 'button'; b.className = 'tl-vo'; b.dataset.id = s.id; w.append(b);
    const n = document.createElement('span'); n.className = 'tl-vn'; n.textContent = `${networkLabel(s.ev_network)} · ${displayName(s.station_name, s.ev_network)}`; b.append(n);
    const m = document.createElement('span'); m.className = 'tl-vm'; m.textContent = [`${x.d.toFixed(1)} mi`, pk && pk.kw ? `${pk.kw} kW` : s.ev_dc_fast_num ? `${s.ev_dc_fast_num} DC` : null, r && r.kind === 'kwh' ? `$${r.rate.toFixed(2)}` : 'price ?', pillInfo(s).text].filter(Boolean).join(' · '); b.append(m);
    b.onclick = e => { e.stopPropagation(); vicSwap(it, s.id); }; });
}
function markDone(key) { planDone.add(key); try { const sv = JSON.parse(lsGet('plan_v1')); if (sv) { sv.done = [...planDone]; writePlan(sv); } } catch (e) {} }
function planPill(s) { // status dot + one word: Online · 6 free | Verified | Unverified | Offline
  const i = pillInfo(s), st = latestStat(s), e = document.createElement('span'), d = document.createElement('i'); e.className = 'spill ' + i.cls; d.className = 'sdot'; if (i.title) e.title = i.title;
  e.append(d, i.cls === 'off' ? 'Offline' : i.cls === 'on' ? 'Online' + (st.ports_available != null && st.ports_total > 0 ? ` · ${st.ports_available} free` : st.ports_total > 0 ? ` · ${st.ports_total} stalls` : '') : i.cls === 'afdc' ? 'Verified' : 'Unverified'); return e;
}
function tlSend(it, next) { // this row's own Send; the first unsent row is the highlighted one (#plansend)
  const w = document.createElement('div'); w.className = 'tl-sendw';
  if (it.sent) { const e = document.createElement('span'); e.className = 'tl-sent'; e.textContent = '✓ ' + (it.kind === 'dest' ? 'Destination sent' : 'Sent') + (sentAt.has(it.key) ? ' ' + sentAt.get(it.key) : ''); w.append(e);
    if (hasPin()) { const st = document.createElement('span'), r = btn('Resend', null); st.className = 'sendst'; r.className = 'tl-send sec tl-resend'; r.dataset.key = it.key; r.setAttribute('aria-label', 'Send ' + it.label + ' to car again'); // the car sometimes drops a nav push; a sent stop stays resendable
      if (inflight.has(it.key)) { r.disabled = true; r.textContent = 'Sending…'; } else if (sendMsg.has(it.key)) { st.className = 'sendst err'; st.textContent = sendMsg.get(it.key); }
      r.onclick = () => sendRow(it, r, st, 'Resend'); w.append(r, st); }
    return w; }
  const st = document.createElement('span'), b = btn(it.kind === 'dest' ? 'Send destination' : 'Send', null); st.className = 'sendst'; b.className = 'tl-send' + (next ? ' next' : ' sec'); b.dataset.key = it.key; b.dataset.sid = it.c ? String(it.c.id) : '';
  if (next) b.id = 'plansend'; b.setAttribute('aria-label', 'Send ' + it.label + ' to car');
  if (inflight.has(it.key)) { b.disabled = true; b.textContent = 'Sending…'; st.textContent = 'Sending…'; } else if (sendMsg.has(it.key)) { st.className = 'sendst err'; st.textContent = sendMsg.get(it.key); }
  b.onclick = () => sendRow(it, b, st, it.kind === 'dest' ? 'Send destination' : 'Send');
  w.append(b, st); return w;
}
let restPriced = 0;
const tripSnd = {busy: false, at: 0, msg: '', err: false};
async function sendTrip(all) { // destination first, then the stops (last stop -> Stop 1, so the car ends on the next one); one /send each, status on the header .sendst
  const now = Date.now(); if (tripSnd.busy || now - tripSnd.at < 10000) return; tripSnd.at = now; tripSnd.busy = true; tripSnd.err = false;
  const q = all.filter(x => !x.done).reverse(), gb = document.createElement('button'), gs = document.createElement('span'); let n = 0;
  for (const it of q) { const nm = it.kind === 'dest' ? 'destination' : 'Stop ' + it.n; tripSnd.msg = `Sending ${n + 1} of ${q.length} · ${nm}…`; renderPlan();
    if (!(await postSend(gb, gs, it.text, 'Send', it.key))) { tripSnd.err = true; tripSnd.msg = `${n} of ${q.length} sent · ${nm} failed: ${gs.textContent}`; break; }
    n++; markSent(it.key); }
  if (!tripSnd.err) tripSnd.msg = `Trip sent · ${n} of ${q.length} at ${fmtTime(Date.now())}`;
  tripSnd.busy = false; renderPlan();
}
async function sendRow(it, b, st, label) { if (await postSend(b, st, it.text, label, it.key)) { markSent(it.key); focusKey = 'tl_' + it.key; renderPlan(); } } // the one per-stop send: row button and Next stop bar
function doSwap(it, id, asked) { if (planFrozen && !thawPlan()) return; // replace stop it with charger id (alternative or backup) and re-plan the rest; asks first if the stop was already sent (asked = the map card already did)
  if (isSent(it.key)) { if (!asked && !confirm('This stop was already sent. Replace it?')) return; sentAt.delete(it.key); }
  forced.delete(it.c.id); extras.delete(it.c.id); undoPrev.set(id, it.c.id); focusKey = `tl_${it.leg}:${id}`; swaps.set(`${it.leg}:${it.idx}`, id); [...swaps.keys()].forEach(k => { const [l, i] = k.split(':'); if (+l === it.leg && +i > it.idx) swaps.delete(k); }); planAlt = null; planSel = null; planChanged = true; renderPlan();
}
function tlItem(it, next, last, firstND) {
  const d = document.createElement('div'), mk = (p, tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; p.append(e); return e; };
  d.id = 'tl_' + it.key; d.className = 'tl-item tl-row' + (it.kind === 'stop' ? ' pstop' + (it.c.unverified ? ' unvstop' : '') : ' tl-dest') + (last ? ' tl-end' : '') + (planSel === it.key ? ' sel' : '') + (it.done ? ' isdone' : '');
  if (it.kind === 'stop' || it.kind === 'dest') d.style.setProperty('--lc', legCol(it) + (it.done ? '59' : '')); // same colour as the map leg that ends here
  mk(d, 'div', 'tl-dot' + (it.kind === 'dest' ? ' dest' : ''), it.kind === 'stop' ? String(it.n) : '');
  const body = mk(d, 'div', 'tl-body');
  if (it.kind === 'stop' && it.done) { // reached stop: one tappable line; tapping toggles the full row
    const open = !collapsedRow(it.done, planExp.has(it.key), it.key === (firstND && firstND.key), false), c0 = it.c, sent = sentAt.get(it.key);
    const ses = sessionFor(c0, sessionsData), dsum = doneSummary(c0, ses); loadSessions();
    const ln = mk(body, 'button', 'tl-dl', `✓ ${namedStop(it.n, displayName(c0.name, String(c0.s.ev_network || '').replace(/ network$/i, '')))} · done` + (dsum ? ' · ' + dsum : sent ? ` · sent ${sent}` : '') + (open ? ' ▴' : ' ▾')); ln.type = 'button'; ln.setAttribute('aria-expanded', open ? 'true' : 'false');
    ln.onclick = e => { e.stopPropagation(); if (open) planExp.delete(it.key); else planExp.add(it.key); focusKey = d.id; renderPlan(); };
    if (!open) { d.classList.add('collapsed'); return d; }
  }
  const side = mk(d, 'div', 'tl-side'); let act = null;
  const forced = it.kind === 'stop' && !it.done && (planAlt === it.key || planBk === it.key || planEdit === it.c.id), cxOpen = it.done || forced || isOpen(it.key, !!firstND && it.key === firstND.key);
  if (!it.done) { d.classList.add(cxOpen ? 'ox' : 'cx');
    if (!cxOpen) { const ln = mk(body, 'button', 'tl-line'), nm = it.kind === 'stop' ? displayName(it.c.name, String(it.c.s.ev_network || '').replace(/ network$/i, '')) : it.name; ln.type = 'button'; ln.setAttribute('aria-expanded', 'false'); ln.setAttribute('aria-label', 'Show details of ' + it.label);
      mk(ln, 'span', 'tl-ln-n', nm); mk(ln, 'span', 'tl-ln-m', it.kind === 'stop' ? stopSummary(it.c) : `${N0(it.soc)}% · ${fmtTime(it.at)}`); mk(ln, 'span', 'tl-chv', '▾');
      if (it.kind === 'stop' && !priceCache.get(it.c.id) && priceStatus.get(it.c.id) === 'fail' && !it.c.pending) priceRetryBtn(ln, it.c.s, true);
      ln.onclick = e => { e.stopPropagation(); rowOpen.set(it.key, true); focusKey = d.id; renderPlan(); }; } }
  if (it.kind === 'stop') {
    const c = it.c, dn = displayName(c.name, String(c.s.ev_network || '').replace(/ network$/i, ''));
    mk(body, 'div', 'tl-net', networkLabel(c.s.ev_network));
    mk(body, 'div', 'pname tl-name', dn).title = c.name;
    mk(body, 'div', 'tl-sub tl-chg', `Arrive ${N0(c.arrive)}% → Charge to ${N0(c.chargeTo)}% · ${N0(c.minutes)} min`); mk(body, 'div', 'tl-det', `Arrives ${fmtTime(c.arriveAt)}`);
    const mt = mk(body, 'div', 'tl-meta'); mt.append(planPill(c.s)); mk(mt, 'span', 'tl-det', (c.detour_mi != null ? (c.detour_mi >= 0.05 ? `detour ${c.detour_mi.toFixed(1)} mi` : 'On route') : '') + (c.nacs ? '' : (c.detour_mi != null ? ' · ' : '') + 'CCS'));
    { const inf = priceCache.get(c.id), st = priceStatus.get(c.id), pr = c.pending ? 'Pricing…' : inf ? priceText(inf, rateNow(inf, c.arriveAt)) : st === 'fail' ? '' : 'Pricing…';
      const pl = mk(body, 'div', 'tl-det tl-price', pr); if (!inf && st === 'fail' && !c.pending) priceRetryBtn(pl, c.s); else chkMark(pl, c.id, 'age', networkLabel(c.s.ev_network)); }
    if (c.unverified) mk(body, 'div', 'meta err', 'Used because no verified charger covers this gap.');
    if (c.backup) { const bk = mk(body, 'button', 'tl-bk'), open = planBk === it.key; mk(bk, 'span', 'tl-bkl', 'Backup: ' + displayName(c.backup.name, c.backup.net)); bk.type = 'button'; bk.title = 'Show the backup charger'; bk.setAttribute('aria-expanded', open ? 'true' : 'false'); bk.disabled = !!planFrozen;
      bk.onclick = e => { e.stopPropagation(); planBk = open ? null : it.key; focusKey = d.id; renderPlan(); }; }
    else if (!planFrozen) { const nb = mk(body, 'span', 'spill nobk'); nb.textContent = 'No backup'; nb.title = 'No other verified charger fits before and after this stop'; }
    const chip = mk(side, 'button', 'tl-chip' + (c.edited ? ' edited' : '')); chip.type = 'button'; chip.title = 'Change the charge level'; chip.setAttribute('aria-expanded', planEdit === c.id ? 'true' : 'false');
    const c2 = mk(chip, 'span', 'tl-c2', ''), k = c.cost; // the stop's minutes/% are already in the 'Arrive → Charge to' line
    mk(c2, 'span', 'tl-rec', 'Recommended · '); mk(c2, 'span', 'tl-cost', c.pending ? 'Pricing…' : k && k.cost != null ? '$' + k.cost.toFixed(2) : '—').title = costText(c); c2.title = 'Recommended charge';
    chip.onclick = e => { e.stopPropagation(); planEdit = planEdit === c.id ? null : c.id; focusKey = d.id; renderPlan(); };
    if (planFrozen) chip.disabled = true;
    act = mk(side, 'div', 'tl-act'); if (hasPin() && !it.done) act.append(tlSend(it, next));
    const alt = mk(act, 'button', 'tl-alt'); if (it.done) alt.hidden = true; alt.innerHTML = '<svg width="18" height="4" viewBox="0 0 18 4" aria-hidden="true"><circle cx="2" cy="2" r="2"/><circle cx="9" cy="2" r="2"/><circle cx="16" cy="2" r="2"/></svg>'; alt.type = 'button'; alt.title = 'More'; alt.setAttribute('aria-label', 'Alternatives and re-check for ' + c.name); alt.setAttribute('aria-expanded', planAlt === it.key ? 'true' : 'false');
    alt.onclick = e => { e.stopPropagation(); planAlt = planAlt === it.key ? null : it.key; focusKey = d.id; renderPlan(); };
    const ap = mk(d, 'div', 'tl-alts' + (planAlt === it.key ? ' open' : '')); // the ⋯ menu: alternatives + re-check; the re-check button always exists (hidden while shut)
    if (planAlt === it.key) { mk(ap, 'div', 'tl-alth', 'Alternatives'); // up to 3 other trusted chargers in range near this position; choosing one replaces the stop and re-plans everything after it
      let alts = c.alts || [], pv = undoPrev.get(c.id), q = pv != null && !alts.some(a => a.id === pv) && swapPool().find(x => x.id === pv); if (q) alts = [{id: q.id, name: q.name || (q.s && q.s.station_name) || 'Previous stop', s: q.s, detour_mi: q.off > 0 ? q.off : 0, ports: q.ports == null ? null : q.ports, price: q.price == null ? null : q.price, prev: true}, ...alts];
      if (!alts.length) mk(ap, 'div', 'meta', 'No other verified chargers in range.');
      alts.forEach(a => { const o = mk(ap, 'button', 'tl-opt'); o.type = 'button'; o.dataset.id = a.id;
        mk(o, 'span', 'tl-optn', (a.prev ? 'Previous stop · ' : '') + (a.s && a.s.ev_network ? networkLabel(a.s.ev_network) + ' · ' : '') + displayName(a.name, a.s && a.s.ev_network)); mk(o, 'span', 'tl-optm', [a.detour_mi >= 0.05 ? `detour ${a.detour_mi.toFixed(1)} mi` : 'on route', a.ports != null ? `${a.ports} free` : 'free stalls unknown', a.price != null ? `$${a.price.toFixed(2)}/kWh` : 'price unknown'].join(' · '));
        o.onclick = e => { e.stopPropagation(); doSwap(it, a.id); }; });
    }
    if (!it.done) ap.append(rcBtn(c.s));
    if (c.backup && planBk === it.key && !planFrozen) { const bd = mk(d, 'div', 'tl-bkd'), k = c.backup; // one-line disclosure under the row
      const t = mk(bd, 'span', 'tl-bkt'); mk(t, 'span', '', 'Backup · '); mk(t, 'span', 'tl-bkn', (k.net ? networkLabel(k.net) + ' · ' : '') + displayName(k.name, k.net)).title = k.name; mk(t, 'span', '', ` · ${k.detour_mi >= 0.05 ? '+' + k.detour_mi.toFixed(1) + ' mi' : 'on route'}${k.ports_available != null ? ' · ' + k.ports_available + ' free' : ''}`);
      const u = mk(bd, 'button', 'tl-bku', 'Use this stop'); u.type = 'button'; u.onclick = e => { e.stopPropagation(); planBk = null; doSwap(it, k.id); }; }
    if (planEdit === c.id) { // small stepper: tap the chip to open, − / + in 5% steps, Auto restores the planner's choice
      const lo0 = Math.ceil(c.arrive), cx = legCtx(it.leg), lo = cx ? minDepart(cx.leg, cx.chargers, {...planOpts(), pin: legPin(it.leg)}, c.id, lo0, Math.min(100, Math.max(lo0, Math.ceil(c.chargeTo)))) : lo0;
      const sp = mk(d, 'div', 'tl-step'), set = v => { departEd.set(c.id, Math.max(lo, Math.min(100, v))); focusKey = d.id; renderPlan(); };
      const dn = mk(sp, 'button', 'sec', '−'), val = mk(sp, 'span', 'tl-stepv', `Charge to ${N0(c.chargeTo)}%`), up = mk(sp, 'button', 'sec', '+'); dn.type = up.type = 'button';
      if (N0(c.chargeTo) <= lo) { dn.disabled = true; mk(d, 'div', 'tl-note', 'Minimum for the next stop').id = 'stepmin'; }
      dn.setAttribute('aria-label', 'Lower charge level'); up.setAttribute('aria-label', 'Raise charge level'); dn.onclick = () => set(N0(c.chargeTo) - 5); up.onclick = () => set(N0(c.chargeTo) + 5);
      if (c.edited) { const au = mk(sp, 'button', 'sec', 'Auto'); au.type = 'button'; au.onclick = () => { departEd.delete(c.id); renderPlan(); }; }
    }
  } else {
    mk(body, 'div', 'tl-net', it.prefix); mk(body, 'div', 'tl-name', it.name);
    mk(body, 'div', 'tl-sub tl-chg', `Arrive with ${N0(it.soc)}%`); mk(body, 'div', 'tl-det', `Arrives ${fmtTime(it.at)}`);
    if (destFirst.has(it.key)) mk(body, 'div', 'triphint', 'Destination is in the car. Send each stop when you are ready; the car navigates to the stop, then send the next one.').id = 'desthint';
  }
  if (hasPin() && !act) mk(side, 'div', 'tl-act').append(tlSend(it, next));
  if (cxOpen && !it.done && firstND && it.key === firstND.key) vicBlock(d, it);
  if (!it.done && cxOpen) { const lb = mk(d, 'button', 'tl-less', 'Collapse ▴'); lb.type = 'button'; lb.setAttribute('aria-expanded', 'true'); lb.onclick = e => { e.stopPropagation(); rowOpen.set(it.key, false); if (planAlt === it.key) planAlt = null; if (planBk === it.key) planBk = null; if (it.c && planEdit === it.c.id) planEdit = null; focusKey = d.id; renderPlan(); }; }
  const pick = () => { planSel = it.key; if (it.kind === 'stop') enterSwap(it); focusKey = d.id; if (map && it.ll) { follow = false; syncRec(); mv(() => map.setView(it.ll, Math.max(map.getZoom(), 12))); } renderPlan(); };
  d.onclick = e => { if (e.target.closest('button,input,a,label')) return; pick(); };
  d.tabIndex = 0; d.onkeydown = e => { if (e.target === d && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); pick(); } };
  return d;
}
let planBk = null; // key of the stop whose Backup disclosure is open
let focusKey = null; // element id of the row to focus after the next render (set by Send / Swap / Re-check)
function fitChips() { // never clip chip line 2: drop 'Recommended' first on narrow columns (the title keeps it)
  document.querySelectorAll('#plan .tl-c2').forEach(c2 => { const r = c2.querySelector('.tl-rec'); if (r) { r.style.display = ''; if (c2.scrollWidth > c2.clientWidth + 1) r.style.display = 'none'; } });
}
if (typeof window !== 'undefined') window.addEventListener('resize', fitChips);
let liftedFor = null; // trip object already lifted to: only a fresh plan moves the sheet, never a re-render
function liftPlan() { // phone: after Plan route lift the sheet to full and scroll the Trip plan card to the top of it
  const lk = tripLegs || trip, p = $('plan'); if (!lk || planFrozen || !p || p.style.display === 'none' || lk === liftedFor || !window.__sheet || FORCE_WIDE || !matchMedia('(max-width:899px)').matches) return;
  liftedFor = lk; window.__sheet.snap('full'); requestAnimationFrame(() => { const m = document.querySelector('main'); m.scrollTop = Math.max(0, p.offsetTop - $('grab').offsetHeight - 4); });
}
function autoRetarget() { // car mode: the next stop fails at the observed consumption -> swap in the closest reachable verified charger, once per stop (no confirm); true when it swapped
  adaptNo = false; const b = adaptState; if (!b || !b.n || planFrozen) return false;
  const it = planItems.find(x => x.kind === 'stop' && x.leg === 0 && x.idx === b.n - 1), ai = adaptInfo(), cx = legCtx(0); if (!it || !ai || !cx || retargeted.has(it.c.id)) return false;
  const stops = planItems.filter(x => x.kind === 'stop' && x.leg === 0).map(x => x.c), o = planOpts();
  const id = retargetPick(stops, b.n, {whMi: ai.obs, pos: ai.pos, soc: ai.soc}, cx.chargers, {kwh: o.kwh, floor: o.floor, ceiling: o.ceiling, destFloor: o.destFloor, miles: cx.leg.miles, factor: cx.leg.factor});
  if (!id) { adaptNo = true; return false; }
  const nw = cx.chargers.find(c => c.id === id), nm = c => displayName(c.name, String(c.s.ev_network || '').replace(/ network$/i, '')), k = `0:${it.idx}`;
  rerouted = {k, prev: swaps.get(k), later: [...swaps].filter(([q]) => +q.split(':')[0] === 0 && +q.split(':')[1] > it.idx), text: `Rerouted: Stop ${b.n} → ${nm(nw)} — ${nm(it.c)} would have arrived at ${N0(b.arrive)}%`};
  retargeted.add(it.c.id); sentAt.delete(it.key); swaps.set(k, id); rerouted.later.forEach(([q]) => swaps.delete(q)); planAlt = planSel = null; planChanged = true; return true;
}
function undoReroute() { const r = rerouted; if (!r) return; rerouted = null; if (r.prev == null) swaps.delete(r.k); else swaps.set(r.k, r.prev); r.later.forEach(([q, v]) => swaps.set(q, v)); planChanged = true; renderPlan(); }
function renderPlan() {
  const a = document.activeElement, row = a && a.closest && a.closest('.tl-item'), keep = focusKey || (row && row.id); focusKey = null;
  renderPlan0(); if (autoRetarget()) renderPlan0(); finishPlan(); drawPlan(); fitChips(); cur.forEach(s => { const r = $('st' + s.id); if (r) paintArr(r, s); }); liftPlan(); renderNext();
  if (keep) { const r = $(keep); if (r) r.focus({preventScroll: true}); }
}
const mk0 = (p, tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; p.append(e); return e; };

// ---- Next stop bar (sticky, top of the panel): the first stop not yet done, miles/ETA, one tap = the row's own Send ----
const NB_AT = 'nextbar';
function nextMeta(it) { // miles/ETA from the car's last known position (else the browser's); no position -> the plan's own estimate
  const pos = (typeof carFix === 'function' && carFix()) || (typeof me !== 'undefined' && me);
  if (pos && it.ll) { const mi = hav([pos.longitude, pos.latitude], [it.ll[1], it.ll[0]]) * 1.25, spd = trip && trip.secs > 0 && trip.miles > 0 ? trip.miles / (trip.secs / 3600) * advGet().speed : 55;
    return `${mi < 10 ? mi.toFixed(1) : N0(mi)} mi · ${fmtTot(mi / spd * 60)}`; }
  const at = it.kind === 'stop' ? it.c.arriveAt : it.at; return at ? `Plan: arrives ${fmtTime(at)}` : '';
}
function renderNext() {
  const bar = $(NB_AT); if (!bar) return; bar.textContent = '';
  const it = planItems.filter(x => x.kind === 'stop' || x.kind === 'dest').find(x => !x.done);
  document.body.classList.toggle('hasnext', !!it); bar.hidden = !it; if (!it) return;
  const t = mk0(bar, 'div', 'nb-t'); mk0(t, 'div', 'nb-k', 'Next stop');
  mk0(t, 'div', 'nb-n', it.kind === 'stop' ? `Stop ${it.n} · ${displayName(it.c.name, it.c.s.ev_network)}` : it.name).id = 'nextname';
  const m = mk0(t, 'div', 'nb-m', nextMeta(it)); m.id = 'nextmeta';
  if (it.sent) { mk0(bar, 'span', 'tl-sent', '✓ Sent'); if (hasPin()) { const st = mk0(bar, 'span', 'sendst'), r = mk0(bar, 'button', 'sec', 'Resend'); r.id = 'nextresend'; r.type = 'button'; r.setAttribute('aria-label', 'Send ' + it.label + ' to car again'); if (inflight.has(it.key)) { r.disabled = true; r.textContent = 'Sending…'; } else if (sendMsg.has(it.key)) { st.className = 'sendst err'; st.textContent = sendMsg.get(it.key); } r.onclick = () => sendRow(it, r, st, 'Resend'); } const d = mk0(bar, 'button', 'sec', 'Done'); d.id = 'nextdone'; d.type = 'button'; d.setAttribute('aria-label', 'Mark ' + it.label + ' as done'); d.onclick = () => { markDone(it.key); renderPlan(); }; }
  else if (hasPin()) { const st = mk0(bar, 'span', 'sendst'), b = mk0(bar, 'button', '', 'Send'); b.id = 'nextsend'; b.type = 'button'; b.setAttribute('aria-label', 'Send ' + it.label + ' to car');
    if (inflight.has(it.key)) { b.disabled = true; b.textContent = 'Sending…'; } else if (sendMsg.has(it.key)) { st.className = 'sendst err'; st.textContent = sendMsg.get(it.key); }
    b.onclick = () => sendRow(it, b, st, 'Send'); }
  document.documentElement.style.setProperty('--nbh', bar.offsetHeight + 8 + 'px');
}
function scrollNext() { // bring the next not-done row under the bar
  const it = planItems.find(x => (x.kind === 'stop' || x.kind === 'dest') && !x.done), r = it && $('tl_' + it.key), m = document.querySelector('main'), bar = $(NB_AT); if (!r || !m) return;
  m.scrollTop += r.getBoundingClientRect().top - m.getBoundingClientRect().top - (bar && !bar.hidden ? bar.offsetHeight : 0) - ($('grab').offsetHeight || 0) - 12;
}
// shortcut: stops are matched to straight chords between plan points, not the road polyline; fine for 'which leg am I on', upgrade if a route bends away from its chord
function distSeg(p, a, b) { const k = Math.cos(p[1] * Math.PI / 180) * 69.17, X = q => [(q[0] - p[0]) * k, (q[1] - p[1]) * 69.17], A = X(a), B = X(b), dx = B[0] - A[0], dy = B[1] - A[1], L = dx * dx + dy * dy, t = L ? Math.max(0, Math.min(1, -(A[0] * dx + A[1] * dy) / L)) : 0; return Math.hypot(A[0] + t * dx, A[1] + t * dy); }
function passedCount(start, pts, pos) { // pts: [lon, lat] of each stop/destination in order; the car is on the leg nearest to it, every point before that leg's end is passed
  let best = 0, bd = Infinity, P = [start, ...pts]; for (let i = 0; i < pts.length; i++) { const d = distSeg(pos, P[i], P[i + 1]); if (d < bd) { bd = d; best = i; } } return best; // legs before the nearest one are done -> `best` points passed
}
let resumed = false, preWait = null;
function resumeCheck(pos) { // once per page open: a saved plan + the car > 2 mi from its start -> mark the passed stops done and scroll to the next
  if (resumed || !planFrozen || !planItems.length || !pos || !planFrozen.trip || !planFrozen.trip.start) return; resumed = true;
  const st = planFrozen.trip.start, was = preWait; if (hav(st, [pos.longitude, pos.latitude]) <= 2) { if (was) { clearTimeout(preWait); preWait = null; preTrip(); } return; }
  const its = planItems.filter(x => x.kind === 'stop' || x.kind === 'dest'), k = Math.min(passedCount(st, its.map(x => [x.ll[1], x.ll[0]]), [pos.longitude, pos.latitude]), its.length - 1);
  its.slice(0, k).forEach(x => { if (!planDone.has(x.key)) markDone(x.key); }); renderPlan(); setTimeout(scrollNext, 0); if (was) { clearTimeout(preWait); preWait = null; preTrip(); }
}
// ---- offline: when the Worker (/prices, /status, /terrain) or the network fails, show saved data with a quiet line; Re-check keeps retrying ----
let wDown = false;
const netErr = e => !!e && (e.name === 'TypeError' || e.name === 'AbortError') || (typeof navigator !== 'undefined' && navigator.onLine === false);
function wkFail() { wDown = true; paintOffline(); }
function wkOk() { if (wDown) { wDown = false; paintOffline(); } }
const lsJson = k => { try { return JSON.parse(lsGet(k)); } catch (e) { return null; } };
function savedAt() { const p = lsJson('prices_v1'), s = lsJson('stations_v1'), q = lsJson('plan_v1'); return (p && p.ts) || (s && s.ts) || (q && q.ts) || 0; }
function paintOffline() {
  if (typeof document === 'undefined') return; const e = $('offline2'); if (!e) return;
  const on = wDown || navigator.onLine === false, ts = savedAt(); e.hidden = !on; if (on) e.textContent = ts ? 'Offline — showing last saved data from ' + fmtTime(ts) : 'Offline — no saved data yet';
  document.body.classList.toggle('offl', on);
}
function savePrices(list) { try { const o = lsJson('prices_v1') || {m: {}}, now = Date.now(); list.forEach(s => { if (priceStatus.get(s.id) === 'done' && priceCache.get(s.id)) { o.m[s.id] = {info: priceCache.get(s.id), at: now}; priceSeen.set(s.id, now); } });
  const ks = Object.keys(o.m); if (ks.length > 150) ks.sort((a, b) => o.m[a].at - o.m[b].at).slice(0, ks.length - 150).forEach(k => delete o.m[k]); o.ts = now; localStorage.setItem('prices_v1', JSON.stringify(o)); } catch (e) {} }
function fillSaved(list) { const o = lsJson('prices_v1'); if (!o || !o.m) return; list.forEach(s => { const x = o.m[s.id]; if (x && !priceCache.get(s.id)) { priceCache.set(s.id, x.info); priceSeen.set(s.id, x.at); } }); }
function saveStations(list) { try { if (list.length) localStorage.setItem('stations_v1', JSON.stringify({v: 1, ts: Date.now(), list: list.slice(0, 50)})); } catch (e) {} }
function showSaved() { // search failed (network): show the last nearby list instead of an error
  const o = lsJson('stations_v1'); if (!o || !Array.isArray(o.list) || !o.list.length) return false;
  const l = typeof me !== 'undefined' && me; if (l) { o.list.forEach(s => { s.distance = hav([l.longitude, l.latitude], [s.longitude, s.latitude]); }); o.list.sort((a, b) => a.distance - b.distance); }
  wkFail(); const msg = $('msg'); msg.className = ''; msg.textContent = `${o.list.length} saved chargers (offline)`; render(o.list); fillSaved(o.list); paintPrices(); return true;
}
if (typeof window !== 'undefined') { window.addEventListener('online', paintOffline); window.addEventListener('offline', paintOffline); }
// ---- plan_v1: the computed plan survives reload / a dead zone ----
const SLIM_S = ['id', 'ev_network', 'ev_network_ids', 'latitude', 'longitude', 'state', 'station_name', 'ev_pricing', 'status_code', 'date_last_confirmed', 'open_date', 'ev_dc_fast_num'];
function savePlan(items, totTxt, startSub, from) {
  if (!trip || planFrozen || !items.some(x => x.kind === 'dest') || items.some(x => x.kind === 'gap' || x.kind === 'note')) return;
  const slim = x => x.kind !== 'stop' ? x : {...x, c: {id: x.c.id, name: x.c.name, arriveAt: +x.c.arriveAt, arrive: x.c.arrive, chargeTo: x.c.chargeTo, minutes: x.c.minutes, cost: x.c.cost, detour_mi: x.c.detour_mi, nacs: x.c.nacs, unverified: x.c.unverified, edited: x.c.edited, mile: x.c.mile, backup: x.c.backup, s: Object.fromEntries(SLIM_S.map(k => [k, x.c.s[k]]))}};
  const corr = mode === 'route' ? slimCorr(tripLegs ? tripLegs.flatMap(L => L.stations) : cur) : []; // the route's corridor chargers: a restored plan redraws them and can swap
  const mk = c => ({v: 1, settings: planSettings(), car: carSnap(), corr: c.length ? c : undefined, trip: {start: trip.start, dest: trip.dest, miles: trip.miles, secs: trip.secs, from: trip.from, to: trip.to, line: trip.line ? simplify(trip.line, 300) : null}, from, redo: tripLegs ? {from: tripLegs[0].fromText === 'My location' ? '' : tripLegs[0].fromText, dests: tripLegs.map(l => l.toText)} : {from: trip.from || '', dests: [trip.to]}, totals: totTxt, startSub, sent: Object.fromEntries(sentAt), done: [...planDone], items: items.map(slim)});
  let sv = mk(corr); if (corr.length && JSON.stringify(sv).length > CORR_CAP) { sv = mk([]); if (!corrWarned) { corrWarned = true; console.warn('plan_v1: corridor chargers dropped (> 1.5 MB)'); } }
  try { writePlan(sv); } catch (e) { try { writePlan(mk([])); } catch (e2) {} } // quota: keep the plan itself, drop the corridor set
  syncClear();
}
// ---- plan sync: plan_v1 (+ plan settings) mirrors to the Worker so the car and the phone show the same plan. Newest `ts` wins; car mode and the PIN never sync. ----
const PLAN_URL = 'https://tesla-send.heizalo.workers.dev/plan', PLAN_SET_KEYS = ['car_whmi', 'wh_manual', 'car_kwh', 'car_floor', 'car_dest', 'car_ceil', 'show_ccs', 'plan_adv_v1']; // plan_adv_v1 holds mode, ceiling-side advanced knobs
function planSettings() { return Object.fromEntries(PLAN_SET_KEYS.map(k => [k, lsGet(k)])); }
// NEVER-AGAIN (Sol 2027-01-01): iOS Safari remembers a tab's pinch/auto zoom across reloads, so a page once zoomed by a small input stayed zoomed (panel cut off). If the visual viewport is scaled on load/return, briefly pin maximum-scale=1 (forces 1x) and restore the normal viewport so pinch-zoom on the map still works.
function unzoomViewport() { try { const vv = window.visualViewport; if (!vv || vv.scale <= 1.01) return; const m = document.querySelector('meta[name=viewport]'); if (!m) return; const orig = m.getAttribute('content'); m.setAttribute('content', orig + ',maximum-scale=1'); setTimeout(() => m.setAttribute('content', orig), 300); } catch (e) {} }
function planMerge(local, remote) { return remote && Number.isFinite(remote.updated) && !(local && local.ts >= remote.updated) ? 'remote' : 'local'; } // newer wins; equal or missing remote keeps local
const planSig = sv => JSON.stringify({...sv, ts: 0});
let planPushT = 0, planPushed = '', planPulledAt = 0;
function writePlan(sv) { sv.ts = Date.now(); localStorage.setItem('plan_v1', JSON.stringify(sv)); planPushSoon(); }
function planPushSoon() { if (typeof document === 'undefined' || !hasPin()) return; clearTimeout(planPushT); planPushT = setTimeout(planPush, 3000); }
async function planPlay(method, body) { const ac = new AbortController(), to = setTimeout(() => ac.abort(), 6000); try { return await fetch(PLAN_URL, {method, headers: {'x-pin': lsGet('tesla_pin') || '', ...(body ? {'Content-Type': 'application/json'} : {})}, body, signal: ac.signal}); } finally { clearTimeout(to); } }
async function planPush() { // skip when unchanged since the last push: every PUT that changes the plan costs one KV write
  let sv = null; try { sv = JSON.parse(lsGet('plan_v1')); } catch (e) {} if (!sv || !hasPin() || planSig(sv) === planPushed) return;
  try { const r = await planPlay('PUT', JSON.stringify({plan: sv, updated: sv.ts})); if (r.ok) planPushed = planSig(sv); } catch (e) {} // offline: local copy wins, next save retries
}
function syncPill(t) { const d = document.createElement('div'); d.id = 'syncpill'; d.textContent = t; d.setAttribute('role', 'status'); d.style.cssText = 'position:fixed;top:10px;left:50%;transform:translateX(-50%);max-width:90vw;z-index:9999;padding:8px 16px;border-radius:999px;background:#0071e3;color:#fff;font:600 14px system-ui;box-shadow:0 2px 12px #0006'; document.body.append(d); setTimeout(() => d.remove(), 5000); }
// Sol 2027-01-01: the car's telemetry travels WITH the plan, so the phone never has to read the car again — the car page snapshots its last reading into plan_v1 and the other device adopts it when newer than its own.
const CAR_SNAP_KEYS = ['battery_level', 'ts', 'lat', 'lon', 'gps_ts', 'odometer', 'charging_state', 'state', 'usable_battery_level', 'battery_range', 'est_battery_range', 'outside_temp'];
function carSnap() { const d = carData; if (!d || d.battery_level == null) return undefined; const o = {}; CAR_SNAP_KEYS.forEach(k => { if (d[k] != null) o[k] = d[k]; }); o.ts = d.ts || Date.now(); return o; }
function adoptCar(sv) { const c = sv && sv.car; if (!c || c.battery_level == null || !(c.ts > 0)) return false; if (carData && carData.ts >= c.ts) return false; carData = {...c, ok: true, via: 'sync'}; carT = Date.now(); return true; }
function planApply(remote) { // same path as a reload: write plan_v1, then restorePlan()
  const sv = {...remote.plan, ts: remote.updated}; try { Object.entries(sv.settings || {}).forEach(([k, v]) => { if (!PLAN_SET_KEYS.includes(k)) return; if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); }); localStorage.setItem('plan_v1', JSON.stringify(sv)); } catch (e) { return; }
  planPushed = planSig(sv); showCcs = lsGet('show_ccs') === '1'; { const c = $('ccs'); if (c) c.checked = showCcs; } restorePlan(); syncPill('Plan updated from your other device');
}
async function planPull(force) {
  if (!hasPin() || (!force && Date.now() - planPulledAt < 60000)) return; planPulledAt = Date.now();
  try { let loc = null; try { loc = JSON.parse(lsGet('plan_v1')); } catch (e) {} const r = await planPlay('GET');
    if (!r.ok) { if (loc && (r.status === 404 || r.status === 204)) planPush(); return; } // the Worker has no plan yet: an already-planned device seeds it on load so the other device can pull
    const j = await r.json(); const w = planMerge(loc, j); if (w === 'remote' && j.plan && j.plan.v === 1) planApply(j); else if (w === 'local' && loc) planPush(); } catch (e) {} // offline / bad reply: silent, local wins
}
const CORR_CAP = 1500000; let corrWarned = false, corrSet = null; // corrSet: corridor chargers of a restored (frozen) plan
const SLIM_C = ['id', 'ev_network', 'ev_network_ids', 'latitude', 'longitude', 'station_name', 'street_address', 'city', 'state', 'zip', 'ev_pricing', 'status_code', 'date_last_confirmed', 'open_date', 'ev_dc_fast_num', 'access_days_time', 'ev_connector_types', 'along', 'off'];
function slimCorr(list) { const seen = new Set(); return (list || []).filter(s => s.along != null && !seen.has(s.id) && seen.add(s.id)).map(s => { const o = Object.fromEntries(SLIM_C.map(k => [k, s[k]]).filter(([, v]) => v != null && v !== '')); o.ev_charging_units = (s.ev_charging_units || []).map(u => ({connectors: Object.fromEntries(['TESLA', 'J1772COMBO'].filter(k => u.connectors && u.connectors[k]).map(k => [k, {port_count: u.connectors[k].port_count, power_kw: u.connectors[k].power_kw}]))})); return o; }); }
function replanFrozen() { const r = planFrozen && planFrozen.redo; if (!r || !r.dests.length) return; pendingOff.forEach((st, id) => statMap.set(id, st)); pendingOff.clear(); $('from').value = r.from; $('dest').value = r.dests[0]; $('legs').textContent = ''; r.dests.slice(1).forEach(addLegInput); (r.dests.length > 1 ? runTrip(r.from, r.dests) : runRoute(r.from, r.dests[0])); }
function restorePlan() { // load: show the saved plan (not recomputed) until the user plans again
  let sv = null; try { sv = JSON.parse(lsGet('plan_v1')); } catch (e) {} if (!sv || sv.v !== 1 || !Array.isArray(sv.items) || !sv.items.some(x => x.kind === 'stop' || x.kind === 'dest')) return;
  adoptCar(sv); planFrozen = sv; mode = 'route'; trip = {...sv.trip}; sentAt.clear(); Object.entries(sv.sent || {}).forEach(([k, v]) => sentAt.set(k, v)); planDone.clear(); (sv.done || []).forEach(k => planDone.add(k)); corrSet = Array.isArray(sv.corr) && sv.corr.length ? sv.corr : null; renderPlan(); if (corrSet && map) drawMap(cur, null); // corridor pins along the whole route
}
function thawPlan() { // first swap on a restored plan: go live on the saved corridor chargers (no AFDC call), pinning the saved stops so only the swapped one changes
  const f = planFrozen; if (!f || !corrSet || !f.redo || f.redo.dests.length !== 1 || !planStart()) return false;
  f.items.forEach(x => { if (x.kind === 'stop') swaps.set(`${x.leg}:${x.idx}`, x.c.id); });
  cur = corrSet; corrSet = null; planFrozen = null; mode = 'route'; trip = {...f.trip}; fitNext = false; render(cur); drawMap(cur, trip.line, []); return true;
}
const swapPool = () => planFrozen && corrSet ? corrSet : cur;
// ---- pre-trip readiness: light self-test of the car link + a status re-check of every planned stop, one line at the top of the plan card ----
const SELFTEST_URL = 'https://tesla-send.heizalo.workers.dev/selftest?light=1', RUNBOOK_URL = 'https://github.com/heizalo/nacs-chargers/blob/main/docs/RUNBOOK.md';
let preSt = null, preSeq = 0, preSig = ''; const preStat = new Map();
async function selftest() { // true = car link OK; false = failed / unreachable
  const ac = new AbortController(), to = setTimeout(() => ac.abort(), 8000);
  try { const r = await fetch(SELFTEST_URL, {headers: {'x-pin': lsGet('tesla_pin') || ''}, signal: ac.signal}); const j = r.ok ? await r.json() : null; return !!(j && j.ok === true); } catch (e) { return false; } finally { clearTimeout(to); }
}
async function preTrip() {
  if (!planNow.length) return; const my = ++preSeq; preStat.clear(); preSt = {busy: true, car: preSt ? preSt.car : null}; renderPlan();
  const selfP = hasPin() ? selftest() : Promise.resolve(null), rc = planNow.filter(c => !isDoneStop(c)).map(c => recheck(c.s, false, true)); // no wake, no /car: /selftest?light=1 + /status per stop
  const car = await selfP; await Promise.all(rc); if (my === preSeq) { preSt = {busy: false, car}; renderPlan(); }
}
// ---- trip mode: the Worker follows the car and pushes the next stop when charging at a stop is done; the page only starts/ends it and shows its status (manual Send buttons stay) ----
const TRIPMODE_URL = 'https://tesla-send.heizalo.workers.dev/trip', TRIPMODE_POLL_MS = 60000;
let tm = {data: null, busy: false, polling: false, msg: '', seq: 0, sig: ''};
const tmAuto = () => lsGet('trip_auto') !== '0', tmActive = () => !!(tm.data && tm.data.active);
async function tmCall(path, method, body) { // 4 s timeout; request id: an older reply never overwrites a newer one
  const my = ++tm.seq, ac = new AbortController(), to = setTimeout(() => ac.abort(), 4000);
  try {
    const r = await fetch(TRIPMODE_URL + path, {method, headers: {'x-pin': lsGet('tesla_pin') || '', ...(body ? {'Content-Type': 'application/json'} : {})}, body: body ? JSON.stringify(body) : undefined, signal: ac.signal});
    const j = await r.json().catch(() => ({}));
    if (my !== tm.seq) return null;
    if (!r.ok || !j.ok) { tm.msg = r.status === 401 ? 'Wrong PIN' : 'Trip error ' + r.status; return null; }
    tm.msg = ''; return j;
  } catch (e) { if (my === tm.seq) tm.msg = 'Trip status unavailable'; return null; } finally { clearTimeout(to); }
}
function tmLine(d) { // one sentence for the plan card
  const n = d.stops.length, i = d.current_index, tg = i < n ? d.stops[i] : d.destination, nm = i < n ? 'Stop ' + (i + 1) : 'Destination', soc = d.car && d.car.soc != null ? ` · ${Math.round(d.car.soc)} %` : '';
  const nxt = i + 1 < n ? 'Stop ' + (i + 2) : 'destination';
  if (tg.status === 'replan_needed') return `Check: ${i < n ? namedStop(i + 1, tg.name ? displayName(tg.name, tg.network) : '') : 'Destination' + (tg.name ? ' · ' + tg.name : '')} not reachable — replan`;
  if (d.mode === 'charging' && i < n) return `Charging at Stop ${i + 1}${soc}` + (d.auto_send ? ` · ${nxt} sends when done` : '');
  if (tg.status === 'sent') return `${nm} sent to car`;
  if (tg.status === 'arrived') return `Arrived at ${nm}`;
  if (d.asleep) return `Trip on · car asleep · heading to ${nm}`;
  return `Trip on · ${d.mode === 'driving' ? 'driving to' : 'parked · next is'} ${nm}` + (d.auto_send && i < n ? ` · ${i + 1 < n ? 'next stop' : 'destination'} auto-sends when charging finishes` : '');
}
function tmSync(j) { // keep sent rows in step with what the Worker pushed; re-render only when the visible status changed
  tm.data = j; try { localStorage.setItem('trip_on', j.active ? '1' : '0'); } catch (e) {}
  let hit = false; [...(j.stops || []), j.destination].forEach(x => { if (x && x.sent_at && x.key && !isSent(x.key)) { markSent(x.key, x.sent_at); hit = true; } });
  const sig = JSON.stringify([j.active, j.current_index, j.mode, j.asleep, j.car && j.car.soc, (j.stops || []).map(s => s.status), j.destination && j.destination.status, tm.msg, tm.busy]);
  if (hit || sig !== tm.sig) { tm.sig = sig; renderPlan(); }
  if (j.active && !tm.scrolled) { tm.scrolled = true; setTimeout(scrollNext, 0); } // reopened mid-trip: show the Worker's current stop
}
async function tmPoll() { if (!hasPin() || tm.polling || tm.busy || document.visibilityState !== 'visible') return; tm.polling = true; try { const j = await tmCall('', 'GET'); if (j) tmSync(j); } finally { tm.polling = false; } }
function tmBody() { // the computed plan: ordered stops + destination with per-leg distance and energy (from the plan's own arrive/charge-to %)
  const st = planItems.filter(x => x.kind === 'stop'), ds = planItems.filter(x => x.kind === 'dest'), ss = planStart(); if (!st.length || ds.length !== 1 || !ss || planFrozen) return null;
  const kwh = setting('car_kwh'); let soc = ss.soc, mile = 0;
  const leg = (m, arrive) => { const o = {distance_mi: Math.round(Math.max(0, m - mile) * 10) / 10, est_kwh: Math.round(Math.max(0, soc - arrive) / 100 * kwh * 10) / 10}; mile = m; return o; };
  const stops = st.map(it => { const c = it.c, o = {name: c.name, address: addrOf(c.s), lat: it.ll[0], lon: it.ll[1], network: networkLabel(c.s.ev_network), id: String(c.id), key: it.key, arrive: Math.round(c.arrive), charge_to: Math.round(c.chargeTo), ...leg(c.mile || 0, c.arrive)}; soc = c.chargeTo; return o; });
  const d = ds[0], destination = {name: d.name, address: d.text, lat: d.ll[0], lon: d.ll[1], key: d.key, ...leg(trip && trip.miles || mile, d.soc)};
  const inPlan = new Set(st.map(it => it.c.id)), candidates = planChargers(cur).filter(c => !inPlan.has(c.id)).sort((a, b) => (b.trusted - a.trusted) || (a.off - b.off)).slice(0, 40).sort((a, b) => a.mile - b.mile) // corridor chargers for the Worker's swap / re-target; lat/lon + mile along the route
    .map(c => ({name: c.name, address: addrOf(c.s), lat: c.s.latitude, lon: c.s.longitude, network: networkLabel(c.s.ev_network), net: networkLabel(c.s.ev_network), id: String(c.id), mile: Math.round(c.mile * 10) / 10}));
  return {stops, destination, candidates, ceiling: setting('car_ceil'), usable_kwh: kwh, floor: setting('car_floor'), dest_floor: setting('car_dest'), lead_min: PRECONDITION_LEAD_MIN, auto_send: tmAuto()};
}
async function tmRun(path, body) { if (tm.busy) return; tm.busy = true; tm.sig = ''; renderPlan(); try { const j = await tmCall(path, 'POST', body); if (j) tmSync(j); } finally { tm.busy = false; renderPlan(); } }
function tripBlock(p) {
  if (!planNow.length) return;
  const w = mk0(p, 'div', 'tl-trip'), d = tm.data, one = planItems.filter(x => x.kind === 'dest').length === 1; w.id = 'tripmode';
  if (tmActive()) {
    const s = mk0(w, 'div', 'tl-ready tl-tripst'); s.id = 'tripstatus'; s.setAttribute('role', 'status'); mk0(s, 'i', 'rdot ' + (/^Check/.test(tmLine(d)) ? 'warn' : 'ok')); { const ln = tmLine(d), tg = d.current_index < d.stops.length ? d.stops[d.current_index] : d.destination;
      if (/^Check/.test(ln) && tg && tg.key) { const b = mk0(s, 'button', 'rdl', ln); b.type = 'button'; b.onclick = () => planJump(tg.key); s.append(tm.msg ? ' · ' + tm.msg : ' '); } else s.append(ln + (tm.msg ? ' · ' + tm.msg : ' ')); }
    const e = mk0(s, 'button', 'rdl tripend', 'End trip'); e.id = 'tripend'; e.type = 'button'; e.disabled = tm.busy; e.onclick = () => tmRun('/stop');
    return;
  }
  const b = mk0(w, 'button', 'tripgo', tm.busy ? 'Starting…' : 'Start trip'); b.id = 'tripstart'; b.type = 'button'; b.disabled = tm.busy || !hasPin() || !one || !!planFrozen; // tmBody() is null on a restored plan: a live button that did nothing
  b.onclick = () => { const body = tmBody(); if (body) tmRun('/start', body); };
  const hint = !hasPin() ? 'Set the Car PIN to start a trip.' : planFrozen ? 'Plan the trip again to start trip mode.' : !one ? 'Trip mode follows trips with one destination.' : tm.msg || (d && d.ended_at ? 'Last trip: ' + d.last_event : '');
  if (hint) mk0(w, 'div', 'triphint' + (tm.msg ? ' err' : ''), hint).id = 'triphint';
}
if (typeof document !== 'undefined') {
  setInterval(() => { if (document.visibilityState === 'visible' && tmActive()) tmPoll(); }, TRIPMODE_POLL_MS); // only while the page is visible and a trip is on
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && tmActive()) tmPoll(); });
  if (lsGet('trip_on') === '1' && hasPin()) setTimeout(tmPoll, 500); // resume after a reload; pages that never started a trip make no /trip call
}
// ---- whole-trip send (additive): one signed command pushes all stops + destination as Google Place IDs; Start trip and per-stop Send are untouched ----
const WT_URL = 'https://tesla-send.heizalo.workers.dev', WT_NOKEY = 'Whole-trip send needs the Google key — per-stop send still works', WT_NOTE = 'Non-Tesla chargers appear as plain stops; the car plans no charging at them.';
let wt = {paired: null, ts: 0, loading: false, busy: false, msg: ''};
async function wtCall(path, method, body, ms = 6000) { // -> {status, j}; status 0 = unreachable or timed out
  const ac = new AbortController(), to = setTimeout(() => ac.abort(), ms);
  try {
    const r = await fetch(WT_URL + path, {method, headers: {'x-pin': lsGet('tesla_pin') || '', ...(body ? {'Content-Type': 'application/json'} : {})}, body: body ? JSON.stringify(body) : undefined, signal: ac.signal});
    return {status: r.status, j: await r.json().catch(() => ({}))};
  } catch (e) { return {status: 0, j: {}}; } finally { clearTimeout(to); }
}
async function wtStatus() { // GET /vcp/status without check=1: reads KV only, no Tesla call
  if (!hasPin() || wt.loading || (wt.paired !== null && Date.now() - wt.ts < 60000)) return;
  wt.loading = true; const r = await wtCall('/vcp/status', 'GET'); wt.loading = false; wt.ts = Date.now();
  const p = r.status === 200 && r.j.ok ? r.j.paired === true : false; if (p !== wt.paired) { wt.paired = p; renderPlan(); } else wt.paired = p;
}
function wtStops() { // ordered stops + destination, each with the place_id the plan already carries (or null)
  const st = planItems.filter(x => x.kind === 'stop'), d = planItems.find(x => x.kind === 'dest'), pid = it => (it && (it.place_id || (it.c && (it.c.place_id || (it.c.s && it.c.s.place_id))))) || null;
  const b = tmBody(); if (!b || !d) return null;
  return {stops: b.stops.map((x, i) => ({name: x.name, lat: x.lat, lon: x.lon, network: x.network, place_id: pid(st[i])})), destination: {name: b.destination.name, lat: b.destination.lat, lon: b.destination.lon, place_id: pid(d)}};
}
async function wtSend() {
  if (wt.busy) return; const t = wtStops(); if (!t) return;
  wt.busy = true; wt.msg = 'Sending whole trip…'; renderPlan();
  try {
    const all = [...t.stops, t.destination];
    const res = await Promise.all(all.map(async x => { // resolve Place IDs (Worker caches them per site); a stop that already has one costs no call
      if (x.place_id) return {id: x.place_id};
      const q = new URLSearchParams({name: x.name, lat: x.lat, lon: x.lon}); if (x.network) q.set('network', x.network);
      const r = await wtCall('/place_id?' + q, 'GET'); return r.status === 200 && r.j.place_id ? {id: r.j.place_id} : {err: r.status};
    }));
    const bad = res.findIndex(r => r.err !== undefined);
    if (bad >= 0) { wt.msg = res.some(r => r.err === 503) ? WT_NOKEY : res[bad].err === 401 ? 'Wrong PIN' : `Could not find a Google place for ${bad < t.stops.length ? 'Stop ' + (bad + 1) : 'the destination'}`; return; }
    const nm = (x, i) => ({place_id: res[i].id, name: x.name});
    const r = await wtCall('/trip/send_route', 'POST', {stops: t.stops.map(nm), destination: nm(t.destination, t.stops.length)}, 15000);
    wt.msg = r.status === 200 && r.j.ok ? 'Whole trip sent to car · ' + (r.j.note || WT_NOTE)
      : r.status === 409 ? 'Whole-trip send: pair the virtual key first' : r.status === 401 ? 'Wrong PIN' : r.status === 0 ? 'Whole-trip send unavailable — try again' : `Whole trip not sent: ${r.j.error || 'error ' + r.status}` + (r.j.note ? ' · ' + r.j.note : '');
  } finally { wt.busy = false; renderPlan(); }
}
function wholeTripBlock(p) { // below Start trip; independent of trip mode state
  if (!planNow.length || !hasPin()) return;
  const w = mk0(p, 'div', 'tl-trip wt'); w.id = 'wholetrip'; wtStatus();
  if (wt.paired === true) {
    const b = mk0(w, 'button', 'tripgo sec wtgo', wt.busy ? 'Sending…' : 'Send whole trip to car'); b.id = 'wtsend'; b.type = 'button';
    b.disabled = wt.busy || planItems.filter(x => x.kind === 'dest').length !== 1 || !planItems.some(x => x.kind === 'stop'); b.onclick = wtSend;
  } else if (wt.paired === false) mk0(w, 'div', 'triphint', 'Whole-trip send: pair the virtual key first').id = 'wthint';
  if (wt.msg) { const m = mk0(w, 'div', 'triphint', wt.msg); m.id = 'wtmsg'; m.setAttribute('role', 'status'); }
}
function readyLine(p, items) {
  if (!planNow.length || !preSt) return;
  const okSt = c => { const st = latestStat(c.s); return st.trusted === true && st.state !== 'offline'; },
    live = planNow.map((c, i) => ({c, n: i + 1})).filter(({c}) => !isDoneStop(c)), bad = live.filter(({c}) => !okSt(c)), ok = live.length - bad.length, carBad = !preSt.busy && preSt.car === false;
  const nob = planFrozen ? [] : live.filter(({c}) => !c.backup);
  const red = bad.some(({c}) => latestStat(c.s).state === 'offline'), good = !preSt.busy && !bad.length && !nob.length && !carBad;
  const d = mk0(p, 'div', 'tl-ready' + (isOpen('ready', false) ? ' open' : '')); d.id = 'ready'; d.onclick = e => { if (e.target.closest('a,button')) return; rowOpen.set('ready', !isOpen('ready', false)); renderPlan(); }; mk0(d, 'i', 'rdot ' + (preSt.busy ? '' : good ? 'ok' : red ? 'bad' : 'warn'));
  const parts = []; // items joined by ' · ' in one wrapped sentence: no leading / trailing / doubled separators
  if (preSt.busy) { mk0(d, 'b', 'rlab', 'Checking'); parts.push({t: `${ok} of ${live.length} stops verified`}); }
  else {
    mk0(d, 'b', 'rlab', good ? 'Ready' : 'Check');
    bad.forEach(({c, n}) => { const it = items.find(x => x.c === c); parts.push({t: `${namedStop(n, displayName(c.name, String(c.s.ev_network || '').replace(/ network$/i, '')))} not verified`, fn: () => { if (it) planJump(it.key); }}); });
    nob.forEach(({n}) => parts.push({t: `Stop ${n} has no backup`}));
    if (preSt.car === true) parts.push({t: 'car link OK'}); else if (carBad) parts.push({t: 'car link needs attention', href: RUNBOOK_URL});
    { const fb = bad[0], fi = fb && items.find(x => x.c === fb.c); parts.push({t: `${ok} of ${live.length} stops verified`, fn: fi ? () => planJump(fi.key) : null}); }
  }
  parts.forEach((x, i) => { d.append(i ? ' · ' : ' '); if (x.href) { const a = mk0(d, 'a', 'rdl', x.t); a.href = x.href; a.target = '_blank'; a.rel = 'noopener'; } else if (x.fn) { const e = mk0(d, 'button', 'rdl', x.t); e.type = 'button'; e.onclick = x.fn; } else d.append(x.t); });
}
const planStart = () => { const ss = startSoc(); return tripBase && ss && ss.src === 'car' ? {...ss, soc: tripBase.soc0} : ss; }; // mid-trip refreshes must not re-plan from the route start with today's SoC
function legCtx(i) { // {leg: {miles, soc}, chargers} that evalLeg used for leg i, or null
  if (!tripLegs) { const ss = planStart(); return ss && trip ? {leg: legProf(trip, ss.soc), chargers: planChargers(cur)} : null; }
  const r = tripRes && tripRes.legs[i]; return r && r.ev ? {leg: legProf(r.L, r.soc), chargers: planChargers(r.L.stations)} : null;
}
function renderPlan0() {
  const p = $('plan'); if (!p) return; p.textContent = ''; planNow = []; planItems = []; adaptState = null;
  renderTripSum();
  if (!planFrozen && (mode !== 'route' || !trip || !trip.miles)) { p.style.display = 'none'; return; } p.style.display = 'block';
  const el = (cls, txt, par = p) => { const e = document.createElement('div'); e.className = cls; e.textContent = txt; par.append(e); return e; };
  const hd = el('tl-head', ''); el('name', 'Trip plan', hd);
  const ss0 = startSoc();
  if (!planFrozen && !tripBase && ss0 && ss0.src === 'car' && carData && trip) { tripBase = adaptBase(carData); Object.assign(tripBase, {soc0: tripBase.soc, odo0: tripBase.odo, lat0: tripBase.lat, lon0: tripBase.lon, snaps: [snapOf(carData)].filter(Boolean)}); }
  const ss = planStart();
  if (!ss && !planFrozen) { const nb = el('meta tl-nobatt', 'Set your battery % to see charge targets'); nb.id = 'nobatt'; const i = document.createElement('input'); i.type = 'number'; i.id = 'planbatt'; i.min = 0; i.max = 100; i.inputMode = 'numeric'; i.placeholder = '%'; i.setAttribute('aria-label', 'Battery now %');
    i.onchange = () => { const v = parseFloat(i.value); if (v >= 0 && v <= 100) { try { localStorage.setItem('car_batt', String(v)); } catch (e) {} renderCar(); renderPlan(); } }; nb.append(i); return; }
  let sgBox = null; if (!planFrozen) { sgBox = document.createElement('div'); sgBox.className = 'seg'; sgBox.id = 'planmode'; sgBox.setAttribute('role', 'group'); sgBox.setAttribute('aria-label', 'Plan optimizer'); const mb = document.createElement('div'); mb.className = 'tl-modebar'; const pc = document.createElement('label'); pc.id = 'planccsl'; pc.className = 'tl-ccs'; const pci = document.createElement('input'); pci.type = 'checkbox'; pci.id = 'planccs'; pci.checked = showCcs; pci.setAttribute('aria-label', 'Include CCS chargers');
    pci.onchange = () => { const m = $('ccs'); if (!m) return; m.checked = pci.checked; m.dispatchEvent(new Event('change')); }; pc.append(pci, 'Include CCS'); mb.append(sgBox, pc); p.append(mb); }
  if (hasPin()) { const ad = btn('Adjust', () => { const cs = $('carset'), pa = $('planadv'); if (cs) cs.open = true; if (pa) pa.open = true; $('carcard').scrollIntoView({behavior: 'smooth', block: 'start'}); }); ad.className = 'tl-adjust'; ad.id = 'planadjust'; ad.type = 'button'; hd.append(ad); }
  const pi = paceInfo(), o = {...planOpts(), adapt: adaptInfo(), pace: pi}; let items, trade = '', totTxt = '', totLong = '', totTip = '', from, startSub;
  if (planFrozen) { // saved plan (plan_v1): nothing is recomputed until the user plans again
    items = planFrozen.items.map(x => x.kind === 'stop' ? {...x, c: {...x.c, arriveAt: new Date(x.c.arriveAt), pending: false, alts: []}} : x); totTxt = planFrozen.totals; from = planFrozen.from; startSub = planFrozen.startSub;
    const pr = el('tl-restored', ''); mk0(pr, 'span', 'spill unv tl-rtxt', 'Plan restored · re-verify').title = 'Saved ' + fmtTime(planFrozen.ts); const rp = btn('Re-plan', replanFrozen); rp.className = 'sec'; rp.id = 'replanfrozen'; rp.type = 'button'; pr.append(rp);
    if (navigator.onLine === false) { const b = el('savedban', 'Offline — showing saved plan'); b.setAttribute('role', 'status'); }
  } else {
    let ev = null; if (!tripLegs) ev = evalLeg({miles: trip.miles, secs: trip.secs || 0, stations: cur, terrain: trip.terrain}, ss.soc, Date.now(), {...o, pin: pinFor(0), leg: 0}); else if (!tripRes) return;
    const legs = tripLegs ? tripRes.legs.map((r, i) => ({i, blocked: r.blocked, plan: r.ev && r.ev.plan, endMs: r.endMs, to: r.L.toText, ll: [r.L.dest[1], r.L.dest[0]]}))
      : [{i: 0, plan: ev.plan, endMs: ev.endMs, to: trip.to || ($('dest') && $('dest').value.trim()) || 'Destination', ll: [trip.dest[1], trip.dest[0]]}];
    items = []; let n = 0;
    legs.forEach(g => {
      if (g.blocked) return items.push({kind: 'note', text: 'Not planned: an earlier leg has no feasible plan.'});
      g.plan.stops.forEach((c, k) => items.push({kind: 'stop', c, n: ++n, leg: g.i, idx: k, key: `${g.i}:${c.id}`, label: c.name, text: `${c.name}, ${addrOf(c.s)}`, ll: [c.s.latitude, c.s.longitude]}));
      if (g.plan.feasible) items.push({kind: 'dest', key: `${g.i}:dest`, name: shortName(g.to), label: shortName(g.to), prefix: g.i === legs.length - 1 ? 'Destination' : `Leg ${g.i + 1} destination`, at: g.endMs, soc: g.plan.arriveSoc, text: g.to, ll: g.ll});
      else items.push({kind: 'gap', pl: g.plan, pre: tripLegs ? `Leg ${g.i + 1}: ` : ''});
    });
    const T = tripLegs ? tripRes.tot : {miles: trip.miles, secs: ev.driveSecs, stops: ev.stops, kwh: ev.kwh, cost: ev.cost, unknown: ev.unknown, pending: ev.pending, feasible: ev.plan.feasible, tripCost: ev.tripCost, tripMin: ev.tripMin, est: ev.est};
    if (T.feasible) {
      const chg = items.filter(x => x.kind === 'stop').reduce((a, x) => a + (x.c.minutes || 0), 0), pr = [`Total ${fmtTot(T.secs / 60 + chg)}`, `${N0(T.miles)} mi`];
      if (T.stops) pr.push(`${T.stops} charging stop${T.stops === 1 ? '' : 's'}`, `${N0(T.kwh)} kWh`, T.pending ? 'Pricing…' : T.unknown >= T.stops ? 'Cost unknown' : '$' + N0(T.cost) + (T.unknown ? '+' : '')); else pr.push('No charging needed');
      totTxt = pr.join(' · ');
      const pi2 = pi ? ' · observed pace ×' + pi.f.toFixed(2) : ' · route estimate ×' + o.speed.toFixed(2);
      totLong = `Total ${fmtTot(T.secs / 60 + chg)} (${N0(chg)} min charging) · ${N0(T.miles)} mi` + (T.stops ? ` · ${T.stops} stop${T.stops === 1 ? '' : 's'} · ${N0(T.kwh)} kWh · ${pr[pr.length - 1]}` : '');
      totTip = `Driving ${fmtTot(T.secs / 60)} · Charging ${fmtTot(chg)} · Average driving speed ${N0(T.miles / (T.secs / 3600))} mph${pi2}`;
    }
    if (T.feasible && T.stops) { const tot = m => m === o.mode ? T : tripLegs ? (computeTrip(m) || {tot: T}).tot : ev.modes[m], M = Object.fromEntries(MODES.map(m => { const t = tot(m); return [m, {cost: t.tripCost, min: t.tripMin, est: t.est}]; })); trade = tradeoffText(o.mode, M); }
    from = tripLegs ? tripLegs[0].fromText : trip.from; startSub = `Depart ${fmtTime(Date.now())} · ${N0(ss.soc)}% (${ss.src})`;
    savePlan(items, totTxt, startSub, from);
  }
  if (sgBox) [['fastest', 'Fastest'], ['balanced', 'Balanced'], ['cheapest', 'Cheapest']].forEach(([k, lab]) => { const b = btn(lab, () => { if (k === o.mode) return; advSet('mode', k); swaps.clear(); extras.clear(); forced.clear(); undoPrev.clear(); departEd.clear(); evPins.clear(); focusKey = 'pm_' + k; renderPlan(); }); b.type = 'button'; b.id = 'pm_' + k; b.setAttribute('aria-pressed', k === o.mode ? 'true' : 'false'); if (k === o.mode) b.classList.add('on'); sgBox.append(b); });
  planItems = items; planNow = items.filter(x => x.kind === 'stop').map(x => x.c); if (planFrozen && !restPriced) restPriced = setTimeout(() => { const pl = planItems.filter(x => x.kind === 'stop' && !x.done && !planDone.has(x.key)).map(x => x.c.s); if (pl.length) loadPrices(pl); }, 3000); // once, after the first position fix had a chance to mark passed stops done // restored stops are not in cur: price them (no-op when fresh / in flight / failed < 5 min)
  const sig = planNow.map(c => c.id).join(',') + (planFrozen ? '|f' : ''); // pre-trip check once per distinct plan
  if (planNow.length && sig !== preSig && navigator.onLine !== false) { preSig = sig; clearTimeout(preWait); if (planFrozen && !resumed && planDone.size === 0) preWait = setTimeout(preTrip, 2500); else setTimeout(preTrip, 0); } // restored plan: give resumeCheck a moment to mark the passed stops so they are never re-verified
  readyLine(p, items); tripBlock(p); wholeTripBlock(p);
  if (totTxt) { const tt = el('tl-totals', totTxt); tt.id = 'plantotals'; tt.title = [totTip, /\$\d+\+/.test(totTxt) ? 'Some stops have no price yet; the total excludes them' : ''].filter(Boolean).join('\n');
    if (CAR_MODE && totLong) { tt.textContent = totLong; tt.style.whiteSpace = 'nowrap'; if (tt.scrollWidth > tt.clientWidth + 1) tt.textContent = totTxt; tt.style.whiteSpace = ''; } // measure on one line; the short form may then wrap, never clip // long form only if it fits one line at 15 px
    const av = avgRateLine(planNow); if (av) el('tl-avg', av).id = 'avgrate'; if (trade) el('tl-avg tl-trade', trade).id = 'tradeoff'; }
  { const tt = planFrozen ? '' : terrainLine(); if (tt) el('tl-terrain', tt).id = 'terrainline'; }
  const tl = el('tl', ''), start = document.createElement('div');
  start.className = 'tl-item tl-start'; const sd = document.createElement('div'); sd.className = 'tl-dot start'; const sb = document.createElement('div'); sb.className = 'tl-body';
  el('tl-name', !from || from === 'My location' ? 'Your location' : shortName(from), sb); { const m = /^(.*?) \((\w+)\)$/.exec(startSub), sub = el('tl-sub', m ? m[1] : startSub, sb); if (m) { const pl = mk0(sub, 'span', 'spill src', m[2][0].toUpperCase() + m[2].slice(1)); pl.title = 'Battery level source'; } } start.append(sd, sb, document.createElement('div')); tl.append(start);
  if (!planFrozen) autoDest(items);
  const sendable = items.filter(x => x.kind === 'stop' || x.kind === 'dest'); sendable.forEach((x, i) => { x.sent = isSent(x.key); x.done = planDone.has(x.key) || (tmActive() && i < tm.data.current_index); });
  if (hasPin() && sendable.some(x => !x.done)) { const sb = btn(tripSnd.busy ? 'Sending…' : 'Send trip', () => sendTrip(sendable)); sb.className = 'tl-adjust tl-sendtrip'; sb.id = 'sendtrip'; sb.type = 'button'; sb.disabled = tripSnd.busy; sb.setAttribute('aria-label', 'Send the destination, then every stop, to the car'); hd.append(sb); mk0(hd, 'span', 'sendst' + (tripSnd.err ? ' err' : ''), tripSnd.msg).id = 'sendtripst'; }
  const firstND = sendable.find(x => !x.done), nextIt = sendable.find(x => !x.sent && !x.done), lastIt = sendable[sendable.length - 1];
  items.forEach(it => {
    if (it.kind === 'note') return tl.append(Object.assign(document.createElement('div'), {className: 'pstop bad', textContent: it.text}));
    if (it.kind === 'gap') { const e = document.createElement('div'); e.className = 'pstop bad gap'; const pl = it.pl;
      e.textContent = `${it.pre}No verified charger within range after ${pl.gapFrom < 0.5 ? 'the start' : 'mile ' + pl.gapFrom.toFixed(0)}.` + (pl.gapFrom < 0.5 && ss && ss.soc <= setting('car_floor') + 1 ? ` Start ${N0(ss.soc)}% (${ss.src}) is at the ${N0(setting('car_floor'))}% arrival floor — ${hasPin() ? 'tap Refresh under Car to read the real battery %' : 'enter your real battery %'}.` : '') + (pl.gapUnv && !o.allowUnverified ? ' Turn on “Allow unverified chargers” under Adjust to include unverified ones.' : '') + (showCcs ? '' : ' Try “Also show CCS chargers”.'); return tl.append(e); }
    tl.append(tlItem(it, it === nextIt, it === lastIt, firstND));
  });
  const notes = []; if (hasPin()) notes.push(`Send each stop to the car about ${PRECONDITION_LEAD_MIN} minutes before arrival so the battery preconditions.`, 'Your Tesla accepts one destination at a time. Send each stop when you leave the previous one.');
  notes.push(`Assumes at least ${o.floor}% at each stop, ${o.destFloor}% at the destination and charging up to ${o.ceiling}%. Times, charge levels and costs are estimates.`);
  { const nb = el('tl-notes' + (isOpen('notes', false) ? ' open' : ''), ''), nt = mk0(nb, 'button', 'tl-nt', (isOpen('notes', false) ? 'Notes ▴' : 'Notes ▾')); nt.type = 'button'; nt.setAttribute('aria-expanded', isOpen('notes', false) ? 'true' : 'false'); nt.onclick = () => { rowOpen.set('notes', !isOpen('notes', false)); renderPlan(); };
    notes.forEach(t => el('tl-note', t, nb)); }
}
// ---- manual map swap: tap a planned stop -> the other loaded chargers near it become candidate pins; tap one -> 'Use instead of Stop N?' card -> doSwap ----
const mk = (p, tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; p.append(e); return e; };
if (typeof document !== 'undefined') document.addEventListener('keydown', e => { if (e.key === 'Escape') leaveSwap(); });
let swapMode = null; // {key, scope: 10 | 'all', pick: charger id awaiting Switch/Cancel}
function enterSwap(it) { if (planFrozen && !(corrSet && planFrozen.redo && planFrozen.redo.dests.length === 1)) return;
  if (!swapMode || swapMode.key !== it.key) { swapMode = {key: it.key, scope: 10, pick: null}; if (map && it.ll) { follow = false; syncRec(); const pts = [it.ll, ...swapCandidates(swapPool(), it.ll, new Set([it.c.id])).map(x => [x.s.latitude, x.s.longitude])]; mv(() => map.fit(pts)); } } // fit stop + its 10 mi candidates into the free part of the map
}
function planUpcoming() { return planItems.filter(x => x.kind === 'stop' && !x.done && !planDone.has(x.key)); }
function openPinCard(id) { // a corridor charger pin on the map -> card with 'Use as Stop N' (nearest upcoming stop, default the next one) / 'Add as extra stop'
  const c = swapPool().find(x => x.id === id), up = planUpcoming(); if (!c || !up.length || planNow.some(x => x.id === id)) return false;
  if (planFrozen && !(corrSet && planFrozen.redo && planFrozen.redo.dests.length === 1)) return false;
  let t = up[0], best = Infinity; up.forEach(u => { const d = u.ll ? hav([c.longitude, c.latitude], [u.ll[1], u.ll[0]]) : Infinity; if (d < best - 1e-9) { best = d; t = u; } });
  swapMode = {key: t.key, scope: 10, pick: id, direct: true}; drawPlan(); return true;
}
function planRestack(add, rm) { // extra stops: rewrite the leg's pins as the current stop order +/- one charger, then re-plan the rest (pinned-stops path); Send stays manual
  const ref = planUpcoming()[0] || planItems.find(x => x.kind === 'stop'); if (!ref) return false;
  const lg = ref.leg, pool = swapPool(), cur0 = planItems.filter(x => x.kind === 'stop' && x.leg === lg).map(x => { const q = pool.find(c => c.id === x.c.id); return {id: x.c.id, mile: q && q.along != null ? q.along : x.c.mile != null ? x.c.mile : 0}; });
  if (planFrozen && !thawPlan()) return false;
  let L = cur0.filter(x => x.id !== rm); if (add) { L.push({id: add.id, mile: add.along != null ? add.along : add.mile || 0}); L.sort((a, b) => a.mile - b.mile); }
  [...swaps.keys()].forEach(k => { if (+k.split(':')[0] === lg) swaps.delete(k); }); L.forEach((x, i) => swaps.set(`${lg}:${i}`, x.id)); evPins.delete(lg);
  if (add) { L.forEach(x => forced.add(x.id)); extras.add(add.id); } if (rm) { extras.delete(rm); forced.delete(rm); }
  swapMode = null; planAlt = planSel = null; planChanged = true; focusKey = add ? `tl_${lg}:${add.id}` : focusKey; renderPlan(); return true;
}
function planAddExtra(s) { if (!planRestack(s, null)) return;  if (!planNow.some(c => c.id === s.id)) { planRestack(null, s.id); $('msg').textContent = 'Cannot add this stop: the route is not reachable with it'; } render(cur); }
function planRemoveExtra(id) { if (planRestack(null, id)) render(cur); }
function leaveSwap() { if (!swapMode) return; swapMode = null; drawPlan(); }
function drawSwap() {
  const old = $('swapui'); if (old) old.remove();
  const it = swapMode && planItems.find(x => x.key === swapMode.key); if (!it) { swapMode = null; return; }
  const skip = new Set([it.c.id, ...planNow.map(c => c.id)]), dr = !!swapMode.direct, cands = dr ? [] : swapCandidates(swapPool(), it.ll, skip, swapMode.scope);
  let pk = cands.find(x => x.s.id === swapMode.pick); if (dr) { const q = swapPool().find(x => x.id === swapMode.pick); pk = q && {s: q, d: hav([q.longitude, q.latitude], [it.ll[1], it.ll[0]])}; if (!pk) { swapMode = null; return; } }
  cands.forEach(x => planLayer.html([x.s.latitude, x.s.longitude], `<div class="swap-pin${pk && pk.s.id === x.s.id ? ' on' : ''}"></div>`, CAR_MODE ? 34 : 26, {z: 800, tip: networkLabel(x.s.ev_network) + ' · ' + displayName(x.s.station_name, x.s.ev_network), click: () => { swapMode.pick = x.s.id; drawPlan(); }}));
  const u = document.createElement('div'); u.id = 'swapui'; document.body.append(u); // lives over the MAP (position:fixed), never in the left panel
  const bar = mk(u, 'div', 'swap-bar'); if (dr) bar.style.cssText = 'visibility:hidden;min-height:0;height:0;padding:0;border:0'; if (!dr) mk(bar, 'span', 'swap-t', `Near Stop ${it.n}`);
  if (!dr) [[10, 'within 10 mi'], ['all', 'all']].forEach(([v, lab]) => { const b = mk(bar, 'button', 'sec swap-tg' + (swapMode.scope === v ? ' on' : ''), lab); b.type = 'button'; b.onclick = () => { swapMode.scope = v; swapMode.pick = null; drawPlan(); }; });
  if (!dr) { mk(bar, 'span', 'swap-n', `${cands.length} shown`);
  const x = mk(bar, 'button', 'sec swap-x', '×'); x.type = 'button'; x.setAttribute('aria-label', 'Leave swap mode'); x.onclick = leaveSwap; }
  if (!pk) return swapPlace();
  const swapScope = swapMode.scope, st = statusOf(pk.s), card = mk(u, 'div', 'swap-card'), sent = isSent(it.key);
  const cx = mk(card, 'button', 'sec swap-cx', '×'); cx.type = 'button'; cx.setAttribute('aria-label', 'Close'); cx.onclick = () => { if (dr) swapMode = null; else swapMode.pick = null; drawPlan(); };
  mk(card, 'div', 'swap-ct', `${displayName(pk.s.station_name, pk.s.ev_network)} · ${networkLabel(pk.s.ev_network)} · ${st.trusted === true ? 'verified' : 'unverified'} · ${pk.d.toFixed(1)} mi from Stop ${it.n}`);
  mk(card, 'div', 'swap-cq', sent ? `Stop ${it.n} was already sent to the car. Replace it?` : `Use instead of Stop ${it.n}?`);
  if (swapMode.err) mk(card, 'div', 'swap-err', swapMode.err);
  const row = mk(card, 'div', 'swap-btns'), go = mk(row, 'button', 'swap-go', dr ? `Use as Stop ${it.n}` : 'Switch'), ad = dr ? mk(row, 'button', 'sec swap-add', 'Add as extra stop') : null, no = mk(row, 'button', 'sec swap-no', 'Cancel'); go.type = no.type = 'button';
  if (ad) { ad.type = 'button'; ad.onclick = () => { const q = pk.s; swapMode = null; planAddExtra(q); drawPlan(); }; }
  go.onclick = () => { const id = pk.s.id, k = `${it.leg}:${it.idx}`; swapMode = null; doSwap(it, id, true);
    if (!planNow.some(c => c.id === id)) { swaps.delete(k); swapMode = {key: it.key, scope: swapScope, pick: id, err: 'Out of range — the car cannot reach it above the floor.'}; renderPlan(); } };
  no.onclick = () => { if (dr) swapMode = null; else swapMode.pick = null; drawPlan(); };
  swapPlace();
}
function swapPlace() { // bar: top of the free map (wide) / just above the sheet (phone); card: above or below the picked pin, clamped inside the free map area
  const u = $('swapui'), bar = u && u.querySelector('.swap-bar'); if (!bar || !map) return;
  const r = $('map').getBoundingClientRect(), i = insets(), wide = innerWidth >= 900 || FORCE_WIDE, L0 = Math.max(r.left, i.l) + 8, R0 = r.right - 8, T0 = r.top + 8, B0 = r.bottom - i.b - 8;
  bar.style.maxWidth = (R0 - L0 - 64) + 'px'; bar.style.left = L0 + 'px'; if (wide) bar.style.top = T0 + 'px'; else bar.style.bottom = (innerHeight - B0) + 'px';
  const card = u.querySelector('.swap-card'), it = swapMode && planItems.find(x => x.key === swapMode.key), pk = swapMode && swapMode.pick; if (!card || !it) return;
  const s = swapPool().find(c => c.id === pk); if (!s) return;
  const p = map.px([s.latitude, s.longitude]), x = r.left + p.x, y = r.top + p.y, w = Math.min(CAR_MODE ? 360 : 300, R0 - L0), gap = (CAR_MODE ? 17 : 13) + 8;
  card.style.width = w + 'px'; const h = card.offsetHeight, bb = bar.getBoundingClientRect(), top0 = wide ? bb.bottom + 8 : T0, bot0 = wide ? B0 : bb.top - 8;
  let t = y - gap - h; if (t < top0) t = y + gap; t = Math.max(top0, Math.min(t, bot0 - h));
  card.style.left = Math.max(L0, Math.min(x - w / 2, R0 - w)) + 'px'; card.style.top = t + 'px';
}
function drawPlan() { // numbered stop markers + destination pins on the map; every other charger stays small and dim
  if (!map) return;
  planLayer.clear(); planIds.clear();
  const sz = CAR_MODE ? 34 : 28, show = (it, html, cls, z) => planLayer.html(it.ll, html, sz, {z, tip: it.kind === 'stop' ? displayName(it.c.name, it.c.s.ev_network) : it.name,
    click: () => { planSel = it.key; if (it.kind === 'stop') enterSwap(it); renderPlan(); const r = $('tl_' + it.key); if (r) r.scrollIntoView({behavior: 'smooth', block: 'nearest'}); }});
  const st0 = tripLegs ? tripLegs[0].start : trip && trip.start;
  if (planItems.length && st0 && !(me && hav([me.longitude, me.latitude], st0) < 0.3)) planLayer.html([st0[1], st0[0]], youHtml, youSz());
  planItems.forEach(it => {
    if (it.kind === 'stop') { planIds.add(it.c.id); show(it, `<div class="stop-marker${planSel === it.key ? ' on' : ''}">${it.n}</div>`, '', 1000); }
    else if (it.kind === 'dest') show(it, `<div class="dest-pin${planSel === it.key ? ' on' : ''}"><svg viewBox="0 0 24 24"><path d="M7 3v18" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/><path d="M7 4.5h11l-3 4 3 4H7z" fill="currentColor"/></svg></div>`, '', 900);
  });
  { const nx = planItems.find(x => (x.kind === 'stop' || x.kind === 'dest') && !x.done);
    if (nx && nx.kind === 'stop' && isOpen(nx.key, true) && !swapMode) vicCands(nx).forEach(x => planLayer.html([x.s.latitude, x.s.longitude], '<div class="swap-pin vic"></div>', CAR_MODE ? 34 : 26, {z: 800, tip: networkLabel(x.s.ev_network) + ' · ' + displayName(x.s.station_name, x.s.ev_network), click: () => openPinCard(x.s.id)})); }
  legLines(); drawSwap();
  markers.forEach((m, id) => styleMarker(id));
}
const LEG_COL = ['#648fff', '#ffb000', '#dc267f', '#fe6100', '#785ef0']; // IBM colour-blind-safe cycle, readable on dark maps; leg k ends at the k-th stop/destination, done legs are dimmed
const legEnds = () => planItems.filter(x => x.kind === 'stop' || x.kind === 'dest'), legCol = it => LEG_COL[Math.max(0, legEnds().indexOf(it)) % LEG_COL.length];
function legLines() { // route cut at each planned stop: start→1, 1→2, …, last→destination, plus a connector for off-route pins
  const by = new Map(); planItems.forEach(it => { const g = parseInt(it.key, 10) || 0; if (!by.has(g)) by.set(g, []); by.get(g).push(it); });
  by.forEach((its, g) => {
    const line = tripLegs ? tripLegs[g] && tripLegs[g].line : trip && trip.line; if (!line || line.length < 2) return;
    const stops = its.filter(x => x.kind === 'stop' && x.c.mile != null).sort((a, b) => a.c.mile - b.c.mile), ends = [...stops, ...its.filter(x => x.kind === 'dest')];
    const parts = splitLegs(line, stops.map(x => x.c.mile)), cum = cumMiles(line);
    parts.forEach((pts, i) => { const it = ends[i]; if (!it || pts.length < 2) return; const col = legCol(it), op = it.done ? .35 : 1;
      planLayer.line(pts.map(p => [p[1], p[0]]), {color: col, weight: 5, opacity: op, interactive: false});
      if (it.kind !== 'stop') return; const q = pts[pts.length - 1], off = project(line, cum, [it.ll[1], it.ll[0]]).off;
      if (off > 0.15) planLayer.line([[q[1], q[0]], it.ll], {color: col, weight: 2, opacity: op, dashArray: '2 6', interactive: false}); });
  });
}

const PRECONDITION_LEAD_MIN = 15, PRECOND_BANNER_MIN = 20, precondShown = new Set(); // start ~15 min before the charger; banner once ETA <= 20 min (one-shot per stop)
function etaToStop(c) { // minutes from the car's live GPS to a planned stop (straight line x1.25 at the route's average speed); null if unknown
  const d = typeof carData !== 'undefined' ? carData : null; if (!d || typeof d.lat !== 'number' || typeof d.lon !== 'number' || typeof d.gps_ts !== 'number' || Date.now() - d.gps_ts > 600000 || !trip || !trip.secs || !trip.miles) return null;
  const st = c.s; if (!st || st.latitude == null) return null; return hav([d.lon, d.lat], [st.longitude, st.latitude]) * 1.25 / (trip.miles / (trip.secs / 3600) * advGet().speed) * 60;
}
function precondBanner(p) {
  const hit = planNow.map((c, i) => [c, i + 1, etaToStop(c)]).find(([c, , e]) => e != null && e <= PRECOND_BANNER_MIN && e >= 0 && !precondShown.has(c.id));
  if (!hit) return; const [c, n, e] = hit; const bn = document.createElement('div'); bn.className = 'offban precond'; bn.id = 'precond'; bn.setAttribute('role', 'status');
  const tx = document.createElement('span'); tx.textContent = `Stop ${n} is about ${Math.max(1, Math.round(e))} min away. Send it to the car now.`;
  const b = btn('Send to car', () => { precondShown.add(c.id); const ps = [...p.querySelectorAll('.tl-send')].find(x => x.dataset.sid === String(c.id)); if (ps && !ps.disabled) ps.click(); bn.remove(); }); b.id = 'precondsend';
  const x = btn('Dismiss', () => { precondShown.add(c.id); renderPlan(); }); x.className = 'sec'; bn.append(tx, b, x); p.prepend(bn);
}
if (typeof document !== 'undefined') setInterval(() => { if (document.visibilityState === 'visible' && planNow.length) renderPlan(); }, 30000);
if (typeof document !== 'undefined') setInterval(() => { if (document.visibilityState === 'visible') { refreshAges(); if (cur.length) loadPrices(cur); } }, 30000); // ages stay honest; loadPrices only re-fetches rows older than 5 min
function finishPlan() { // banners for stops that are close (precondition) or went offline
  const p = $('plan'); if (!p) return;
  p.querySelectorAll('.offban,.precond').forEach(e => e.remove());
  if (p.style.display === 'none') return;
  precondBanner(p);
  if (rerouted && !planFrozen) { const bn = document.createElement('div'); bn.className = 'offban adaptban'; bn.id = 'reroutedban'; bn.setAttribute('role', 'alert'); const tx = document.createElement('span'); tx.textContent = rerouted.text; bn.append(tx, Object.assign(btn('Undo', undoReroute), {id: 'reroutedundo'})); p.prepend(bn); }
  if (adaptState && !planFrozen) { const bn = document.createElement('div'); bn.className = 'offban adaptban'; bn.id = 'adaptban'; bn.setAttribute('role', 'alert');
    const tx = document.createElement('span'); tx.textContent = `Consumption higher than planned — ${adaptState.n ? 'Stop ' + adaptState.n : 'Destination'} arrival ${N0(adaptState.arrive)}%` + (adaptNo ? ' · no closer verified charger' : ''); bn.append(tx, Object.assign(btn('Replan', () => { whOverride = adaptState.obs; planChanged = true; renderCar(); renderPlan(); }), {id: 'adaptreplan'})); p.prepend(bn); }
  const off = planNow.map((c, i) => [c, i + 1]).filter(([c]) => pendingOff.has(c.id));
  if (off.length) { const bn = document.createElement('div'); bn.className = 'offban'; bn.id = 'offban'; bn.setAttribute('role', 'alert');
    const tx = document.createElement('span'); tx.textContent = off.map(([c, n]) => `Stop ${n}`).join(', ') + (off.every(([c]) => (pendingOff.get(c.id) || {}).state === 'offline') ? ' went offline' : off.every(([c]) => (pendingOff.get(c.id) || {}).state !== 'offline') ? ' is no longer verified' : ' need attention') + ' — '; bn.append(tx, Object.assign(btn('Replan', replan), {id: 'replan'})); p.prepend(bn); }
}
// ---- multi-leg trips: ordered destinations; SoC carried leg to leg (overnight legs charge to trip_ov %) ----
const shortName = t => String(t || '').split(',')[0].trim() || String(t || '');
const ovPct = () => { const v = parseFloat(lsGet('trip_ov')); return v >= 1 && v <= 100 ? v : 80; };
function computeTrip(mode0) { // mode0: price another mode's chain (trade-off line) without touching the shown plan's pins
  const ss = planStart(); if (!tripLegs || !ss) return null;
  const o = {...planOpts(), ...(mode0 ? {mode: mode0} : {})}, pi = paceInfo(), ovp = ovPct(), tot = {miles: 0, secs: 0, stops: 0, kwh: 0, cost: 0, tripCost: 0, tripMin: 0, est: false, unknown: 0, pending: 0, feasible: true};
  let soc = ss.soc, t = Date.now(), blocked = false; const legs = [];
  tripLegs.forEach((L, i) => {
    tot.miles += L.miles;
    const r = {L, soc, depart: t};
    if (blocked) r.blocked = true;
    else {
      const ev = r.ev = evalLeg(L, soc, t, {...o, pin: pinFor(i), leg: mode0 ? undefined : i, adapt: i === 0 ? adaptInfo() : null, pace: i === 0 ? pi : null, speed: pi && i > 0 ? pi.f : o.speed}); r.endMs = ev.endMs; tot.secs += ev.driveSecs;
      tot.stops += ev.stops; tot.kwh += ev.kwh; tot.cost += ev.cost; tot.tripCost += ev.tripCost; tot.tripMin += ev.tripMin; tot.est = tot.est || ev.est; tot.unknown += ev.unknown; tot.pending += ev.pending;
      if (!ev.plan.feasible) { blocked = true; tot.feasible = false; }
      else {
        r.arriveSoc = ev.plan.arriveSoc; soc = tripOv[i] ? Math.max(r.arriveSoc, ovp) : r.arriveSoc; t = ev.endMs;
        if (tripOv[i] && i < tripLegs.length - 1) { const d = new Date(t); if (d.getHours() >= 8) d.setDate(d.getDate() + 1); d.setHours(8, 0, 0, 0); t = d.getTime(); } // next leg departs 8 am
      }
    }
    legs.push(r);
  });
  return {ss, legs, tot};
}
function tripSeq() { // what 'Send next stop to car' walks through: each leg's planned chargers, then the leg destination
  const seq = [];
  ((tripRes && tripRes.legs) || tripLegs.map(L => ({L}))).forEach((r, i) => {
    if (r.ev) r.ev.plan.stops.forEach(c => seq.push({key: `${i}:${c.id}`, text: `${c.name}, ${addrOf(c.s)}`, label: c.name}));
    seq.push({key: `${i}:dest`, text: r.L.toText, label: r.L.toText, dest: true});
  });
  return seq;
}
function saveTrip() { try { if (tripLegs) localStorage.setItem('trip_v1', JSON.stringify({from: tripLegs[0].fromText === 'My location' ? '' : tripLegs[0].fromText, dests: tripLegs.map(L => L.toText), ov: tripOv})); } catch (e) {} }
function renderTripSum() {
  const t = $('tripsum'); if (!t) return; t.textContent = '';
  if (!tripLegs) { t.style.display = 'none'; return; } t.style.display = 'block';
  tripRes = computeTrip();
  const el = (cls, txt, par = t) => { const e = document.createElement('div'); e.className = cls; e.textContent = txt; par.append(e); return e; };
  el('name', 'Trip summary');
  if (!tripRes) el('meta', hasPin() ? 'Enter “Battery now %” in Battery settings (or refresh the car) to plan charging for every leg.' : 'Set the Car PIN (footer) to enter your battery % and plan charging for every leg.');
  tripLegs.forEach((L, i) => {
    const r = tripRes && tripRes.legs[i], d = document.createElement('div'); d.className = 'tleg' + (i === selLeg ? ' sel' : ''); d.id = 'leg' + i;
    d.onclick = e => { if (!e.target.closest('input,label,button') && i !== selLeg) selectLeg(i); };
    el('pname', `${i + 1}. ${shortName(L.fromText)} → ${shortName(L.toText)}`, d);
    let sub = `${N0(L.miles)} mi · ${fmtDur(r && r.ev ? r.ev.driveSecs : L.secs || 0)} drive`;
    if (r && r.ev) { const ev = r.ev; sub += ` · ${ev.stops} stop${ev.stops === 1 ? '' : 's'}${ev.stops ? ' · ' + N0(ev.kwh) + ' kWh · ' + (ev.pending ? 'pricing…' : ev.unknown >= ev.stops ? 'cost unknown' : '$' + N0(ev.cost) + (ev.unknown ? '+' : '')) : ''}`; if (r.endMs) sub += ` · arrive ${fmtTime(r.endMs)}`; if (!ev.plan.feasible) sub += ' · no feasible plan'; }
    else if (r && r.blocked) sub += ' · not planned';
    el('dist', sub, d);
    if (i < tripLegs.length - 1) { const lb = document.createElement('label'); lb.className = 'ovl'; const cb = document.createElement('input'); cb.type = 'checkbox'; cb.className = 'ovn'; cb.checked = !!tripOv[i]; cb.setAttribute('aria-label', 'Overnight at ' + shortName(L.toText));
      cb.onchange = () => { tripOv[i] = cb.checked; saveTrip(); renderPlan(); }; lb.append(cb, ` Overnight in ${shortName(L.toText)} (charge to ${ovPct()}%)`); d.append(lb); }
    t.append(d);
  });
  if (tripRes) {
    const T = tripRes.tot;
    el('ttot', `Total: ${N0(T.miles)} mi · ${fmtDur(T.secs)} drive · ${T.stops} charge stop${T.stops === 1 ? '' : 's'} · ${N0(T.kwh)} kWh · ${T.pending ? 'pricing…' : T.stops && T.unknown >= T.stops ? 'cost unknown' : '$' + N0(T.cost) + (T.unknown ? '+' : '')}`);
    if (T.stops) el('pstop ptotal', costSummary(T)); { const av = avgRateLine([].concat(...tripRes.legs.map(r => r.ev ? r.ev.plan.stops : []))); if (av) el('pstop tl-avg', av).id = 'avgrate_sum'; }
    if (!T.feasible) el('pstop bad', 'Some leg has no feasible plan — see the Trip plan card.');
  } else el('ttot', `Total: ${N0(tripLegs.reduce((a, L) => a + L.miles, 0))} mi · ${fmtDur(tripLegs.reduce((a, L) => a + (L.secs || 0), 0) / advGet().speed)} drive`);
  const ol = document.createElement('label'); ol.className = 'ovl'; ol.append('Overnight charge to ');
  const oi = document.createElement('input'); oi.type = 'number'; oi.id = 'ovpct'; oi.min = 1; oi.max = 100; oi.value = ovPct(); oi.setAttribute('aria-label', 'Overnight charge percent');
  oi.onchange = () => { const v = parseFloat(oi.value); try { if (v >= 1 && v <= 100) localStorage.setItem('trip_ov', String(v)); } catch (e) {} renderPlan(); };
  ol.append(oi, ' %'); t.append(ol);
  if (hasPin()) {
    const seq = tripSeq(), nx = seq.find(x => !sentAt.has(x.key)) || seq.find(x => x.dest && destFirst.has(x.key)); // destination-first: after the last stop the car needs the destination again
    const w = sendBtn(null), b = w.querySelector('button'), st = w.querySelector('.sendst'); w.style.display = 'flex'; b.id = 'tripsend';
    const label = b.textContent = nx ? (nx.dest ? 'Send destination to car' : 'Send next stop to car') : 'Trip complete';
    if (!nx) b.disabled = true; else el('meta', `Next: ${nx.label}`);
    b.onclick = async () => { if (!nx) return; if (await postSend(b, st, nx.text, label, nx.key)) { markSent(nx.key); destFirst.delete(nx.key); renderTripSum(); const s2 = $('tripsum').querySelector('.sendst'); if (s2) s2.textContent = 'Sent to car'; } };
    t.append(w);
  }
}
function selectLeg(i) {
  selLeg = i; const L = tripLegs[i]; trip = {start: L.start, dest: L.dest, line: L.line, miles: L.miles, secs: L.secs, from: L.fromText, to: L.toText}; stops.clear();
  refit(); render(L.stations); drawMap(L.stations, L.line, tripLegs.filter((_, k) => k !== i).map(x => x.line)); updateTrip(); renderPlan();
}
const otherLines = () => tripLegs ? tripLegs.filter((_, k) => k !== selLeg).map(x => x.line) : [];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const fromVal = () => { const v = $('from').value.trim(); return /^my location$/i.test(v) ? '' : v; }; // empty or 'My location' = GPS start
let fromTouched = false;
function setLoc() { const f = $('from'); f.value = 'My location'; f.dataset.loc = '1'; }
function legInputs() { return [...document.querySelectorAll('#legs input')]; }
function addLegInput(v) { const i = document.createElement('input'); i.className = 'legin'; i.value = v || ''; i.placeholder = 'Next destination, e.g. Augusta, GA'; i.autocomplete = 'off'; i.setAttribute('aria-label', 'Leg ' + (legInputs().length + 2) + ' destination'); $('legs').append(i); syncClear(); return i; }
function syncClear() { const b = $('cleartrip'); if (b) b.hidden = !(tripLegs || legInputs().length || lsGet('trip_v1')); }
function clearTrip() {
  try { localStorage.removeItem('trip_v1'); } catch (e) {}
  planFrozen = null; planDone.clear(); try { localStorage.removeItem('plan_v1'); } catch (e) {} const wasTrip = !!tripLegs; tripLegs = null; tripRes = null; tripOv = []; $('legs').textContent = ''; syncClear();
  if (wasTrip) { reqSeq++; trip = null; stops.clear(); $('trip').style.display = 'none'; refit(); render([]); drawMap([], null); $('msg').className = ''; $('msg').textContent = 'Trip cleared.'; $('dest').value = ''; }
  renderPlan();
}
async function runTrip(fromText, dests) {
  const my = ++reqSeq; if (window.showSeg) showSeg(true);
  const msg = $('msg'); msg.className = ''; msg.textContent = 'Planning trip…';
  try {
    planFrozen = null; planDone.clear(); tripBase = whOverride = rerouted = null; retargeted.clear(); mode = 'route'; stops.clear(); sentAt.clear(); swaps.clear(); extras.clear(); forced.clear(); undoPrev.clear(); planSel = planEdit = null; tripLegs = null; tripRes = null; trip = null; excluded.clear(); departEd.clear(); pendingOff.clear(); allowUnv = false; renderPlan();
    const gc = new Map(); let lastGeo = 0, lastRoute = 0;
    const geo = async q => { const k = q.toLowerCase(); if (gc.has(k)) return gc.get(k); const w = lastGeo + 1100 - Date.now(); if (w > 0) await sleep(w); lastGeo = Date.now(); const g = await geocode(q); gc.set(k, g); return g; }; // Nominatim ~1 req/s
    let o = me; if (fromText) { msg.textContent = `Finding ${fromText}…`; o = await geo(fromText); if (my !== reqSeq) return; }
    if (!o) throw new Error('No start: allow location or type a start');
    const pts = [{ll: [o.longitude, o.latitude], text: fromText || 'My location'}];
    for (const q of dests) { msg.textContent = `Finding ${q}…`; const g = await geo(q); if (my !== reqSeq) return; pts.push({ll: [g.longitude, g.latitude], text: q}); }
    const legs = [];
    for (let i = 0; i < dests.length; i++) {
      msg.textContent = `Routing leg ${i + 1} of ${dests.length}…`;
      const w = lastRoute + 1100 - Date.now(); if (w > 0) await sleep(w); lastRoute = Date.now(); // OSRM demo server ~1 req/s
      const r = await osrm([pts[i].ll, pts[i + 1].ll]); if (my !== reqSeq) return;
      const st = await routeStations(r.line); if (my !== reqSeq) return;
      legs.push({fromText: pts[i].text, toText: pts[i + 1].text, start: pts[i].ll, dest: pts[i + 1].ll, line: r.line, miles: r.miles, secs: r.secs, stations: st});
    }
    let sv = null; try { sv = JSON.parse(lsGet('trip_v1')); } catch (e) {}
    const same = sv && JSON.stringify(sv.dests) === JSON.stringify(dests) && (sv.from || '') === (fromText || '');
    tripOv = same && Array.isArray(sv.ov) ? sv.ov.slice(0, dests.length) : [];
    tripLegs = legs; saveTrip(); syncClear(); let dep = Date.now(); legs.forEach(L => { loadTerrain(L, dep).then(() => { if (my === reqSeq) renderPlan(); }); dep += (L.secs || 0) * 1000; });
    msg.textContent = `${legs.length}-leg trip · ${N0(legs.reduce((a, L) => a + L.miles, 0))} mi · ${legs.reduce((a, L) => a + L.stations.length, 0)} non-Tesla ${showCcs ? 'NACS/CCS' : 'NACS'} fast chargers along the way`;
    selectLeg(0);
    for (const L of legs) { await loadPrices(L.stations); if (my !== reqSeq) return; }
  } catch (e) { if (my !== reqSeq) return; msg.className = 'err'; msg.textContent = 'Error: ' + e.message; tripLegs = null; render([]); renderPlan(); }
}

async function runRoute(fromText, destText) {
  const my = ++reqSeq; if (window.showSeg) showSeg(true);
  const msg = $('msg'); msg.className = ''; msg.textContent = 'Planning route…';
  try {
    planFrozen = null; planDone.clear(); tripBase = whOverride = rerouted = null; retargeted.clear(); mode = 'route'; stops.clear(); tripLegs = null; tripRes = null; excluded.clear(); departEd.clear(); pendingOff.clear(); allowUnv = false; try { localStorage.removeItem('trip_v1'); } catch (e) {} syncClear();
    const d = await geocode(destText); if (my !== reqSeq) return;
    let o = me; if (fromText) { await new Promise(r => setTimeout(r, 1100)); if (my !== reqSeq) return; o = await geocode(fromText); if (my !== reqSeq) return; }
    if (!o) throw new Error('No start: allow location or type a start');
    const start = [o.longitude, o.latitude], dest = [d.longitude, d.latitude];
    const r = await osrm([start, dest]); if (my !== reqSeq) return;
    const st = await routeStations(r.line); if (my !== reqSeq) return;
    trip = {start, dest, line: r.line, miles: r.miles, secs: r.secs, from: fromText, to: destText}; sentAt.clear(); swaps.clear(); extras.clear(); forced.clear(); undoPrev.clear(); planSel = planEdit = null;
    msg.textContent = `${r.miles.toFixed(0)} mi route · ${st.length} non-Tesla ${showCcs ? 'NACS/CCS' : 'NACS'} fast chargers within 3 mi of it`;
    refit(); render(st); drawMap(st, r.line); updateTrip(); renderPlan();
    loadTerrain(trip, Date.now()).then(() => { if (my === reqSeq) renderPlan(); });
  } catch (e) { if (my !== reqSeq) return; msg.className = 'err'; msg.textContent = 'Error: ' + e.message; render([]); renderPlan(); }
}

const posNote = () => CAR_MODE && posSrc && posSrc !== 'search' ? ' · Position: ' + posSrc : '';
async function run(loc) {
  const my = ++reqSeq; if (loc.location) clearTimeout(pendT);
  if (loc.location || !userMoved) refit();
  if (window.showSeg) showSeg(false);
  const msg = $('msg'); mode = 'nearby'; if (!planFrozen) trip = null; tripLegs = null; tripRes = null; $('trip').style.display = 'none'; renderPlan();
  msg.className = ''; msg.textContent = 'Searching…';
  try {
    const l = loc.location ? await geocode(loc.location) : loc; if (my !== reqSeq) return;
    if (loc.location) { me = l; last = l; lastT = Date.now(); lastSrc = posSrc = 'search'; }
    const st = await search(l); if (my !== reqSeq) return;
    msg.textContent = st.length ? `${st.length} non-Tesla ${showCcs ? 'NACS/CCS' : 'NACS'} fast chargers within 50 mi` + posNote() : 'None found within 50 mi.' + posNote();
    saveStations(st); render(st);
  } catch (e) { if (my !== reqSeq) return; if (netErr(e) && showSaved()) return; msg.className = 'err'; msg.textContent = 'Error: ' + e.message; render([]); }
}

if (typeof document !== 'undefined') {
  sheetInit(); initMap(); syncPin(); renderCar();
  paintOffline();
  const seg = r => { $('segn').classList.toggle('on', !r); $('segr').classList.toggle('on', r); $('f').classList.toggle('hide', r); $('rf').classList.toggle('hide', !r); };
  $('segn').onclick = () => seg(false); $('segr').onclick = () => { seg(true); $('dest').focus(); };
  window.showSeg = seg;
  $('ccs').checked = showCcs;
  $('ccs').onchange = () => { showCcs = $('ccs').checked; try { localStorage.setItem('show_ccs', showCcs ? '1' : '0'); } catch (e) {} { const a = $('planccs'); if (a) a.checked = showCcs; }
    if (mode === 'route' && trip) { const f = fromVal(), d = $('dest').value.trim(), more = legInputs().map(i => i.value.trim()).filter(Boolean); if (d) (more.length ? runTrip(f, [d, ...more]) : runRoute(f, d)); }
    else if (me) run(me); else { const q = $('q').value.trim(); if (q) run({location: q}); } }; $('pinlink').onclick = e => { e.preventDefault(); setPin(); };
  $('f').onsubmit = e => { e.preventDefault(); const q = $('q').value.trim(); if (q) run({location: q}); };
  $('rf').onsubmit = e => { e.preventDefault(); const d = $('dest').value.trim(); if (!d) return;
    const more = legInputs().map(i => i.value.trim()).filter(Boolean);
    if (more.length) runTrip(fromVal(), [d, ...more]); else runRoute(fromVal(), d); }; // one leg = the unchanged single-route path
  $('locbtn').onclick = () => { setLoc(); $('dest').focus(); };
  $('from').addEventListener('input', () => { fromTouched = true; delete $('from').dataset.loc; if (/^my location$/i.test($('from').value.trim())) $('from').dataset.loc = '1'; });
  $('from').addEventListener('focus', () => { if ($('from').dataset.loc) $('from').select(); });
  $('addleg').onclick = () => addLegInput('').focus(); $('cleartrip').onclick = clearTrip;
  $('sortd').onclick = () => setSort('distance'); $('sortp').onclick = () => setSort('price'); setSort(sortMode);
  try { const sv = JSON.parse(lsGet('trip_v1')); if (sv && sv.dests && sv.dests.length > 1) { $('from').value = sv.from || ''; $('dest').value = sv.dests[0]; sv.dests.slice(1).forEach(addLegInput); } } catch (e) {} // saved trip: inputs restored, press Plan route
  unzoomViewport(); document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') unzoomViewport(); });
  syncClear(); restorePlan(); planPull(); document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') planPull(); }); window.addEventListener('online', () => renderPlan()); window.addEventListener('offline', () => renderPlan());
  if (location.protocol === 'https:' && 'serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {}); // not on localhost tests (http)
  $('pinbtn').onclick = setPin;
  const cl = $('carlink'); cl.textContent = 'Car mode: ' + (CAR_MODE ? 'on' : 'off') + ' · screen ' + innerWidth + '×' + innerHeight; // size readout: the car's real viewport is only known from a photo
  cl.onclick = e => { e.preventDefault(); try { localStorage.setItem('car_mode', CAR_MODE ? '0' : '1'); } catch (x) {}
    location.href = location.pathname + location.search.replace(/([?&])car(=[^&]*)?(&|$)/, (m, p, v, n) => n ? p : '').replace(/[?&]$/, ''); };
  const msg = $('msg');
  // One position pipeline: every fix (car or browser) moves the You dot and re-sorts distances; the first runs the search,
  // and nearby re-queries AFDC once the car has moved > 2 mi and > 60 s since the last query.
  // A new position from a different source (car/browser/search), or > 2 mi from the last query center, clears the rows and shows
  // 'Updating…'; the AFDC re-query runs at once for a source change, else once the 60 s rate guard allows.
  const onFix = (l, src) => {
    if (src === 'browser' && carActive) return; // car position wins while it is fresh
    if (src === 'car') carActive = true;
    me = {latitude: l.latitude, longitude: l.longitude}; posSrc = src; resumeCheck(me);
    if (!$('from').value && !fromTouched) setLoc(); // first fix: the Start field defaults to My location
    if (map && meMarker) meMarker.setLatLng([me.latitude, me.longitude]);
    if (!last) { last = me; lastT = Date.now(); lastSrc = src; run(me); return; }
    const moved = hav([last.longitude, last.latitude], [me.longitude, me.latitude]), changed = src !== lastSrc;
    if (mode === 'nearby' && (changed || moved > 2)) {
      render([]); msg.className = ''; msg.textContent = 'Updating…'; clearTimeout(pendT);
      pendT = setTimeout(() => { last = me; lastT = Date.now(); lastSrc = src; run(me); }, changed ? 0 : Math.max(0, 60000 - (Date.now() - lastT)));
    } else if (mode === 'nearby' && cur.length) { cur.forEach(s => s.distance = hav([me.longitude, me.latitude], [s.longitude, s.latitude])); cur.sort((a, b) => a.distance - b.distance); render(cur); }
  };
  const browserGeo = () => {
    if (!navigator.geolocation) { msg.textContent = 'No geolocation. Enter ZIP or city, state.'; return; }
    navigator.geolocation.watchPosition(p => onFix(p.coords, 'browser'), e => { if (!last) msg.textContent = 'Location unavailable (' + e.message + '). Enter ZIP or city, state.'; },
      {enableHighAccuracy: true, maximumAge: 5000, timeout: 15000});
  };
  // Car position: numeric lat/lon from the Worker with gps_ts < 10 min old.
  if (CAR_MODE && hasPin()) {
    msg.textContent = 'Reading car position…';
    browserGeo(); // in parallel: the list must not depend on /car (4 s timeout); a fresh car fix then takes over
    fetchCar(false).then(() => { const f = carFix(); if (f) onFix(f, 'car'); });
    // Auto-refresh every 5 min, only while the page is visible (never while hidden); catch up when it becomes visible again.
    const tick = () => { if (document.visibilityState === 'visible' && Date.now() - carT >= 300000 - 1000) fetchCar(false).then(() => { if (posSrc !== 'car') return; const f = carFix(); if (f) onFix(f, 'car'); else carActive = false; }); };
    setInterval(tick, 30000); document.addEventListener('visibilitychange', tick);
  } else { fetchCar(false); browserGeo(); }
}
