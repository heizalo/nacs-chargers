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
  const stops = []; let pos = 0, soc = startSoc;
  for (let i = 0; i < 12; i++) {
    if (soc - cons(routeMiles - pos) >= reserve) {
      const last = stops[stops.length - 1];
      if (last) { last.chargeTo = Math.min(maxCharge, Math.max(last.arrive, reserve + cons(routeMiles - last.mile))); last.minutes = mins(last.arrive, last.chargeTo, last.kw); }
      return {feasible: true, needed: stops.length > 0, stops, arriveSoc: (last ? last.chargeTo : soc) - cons(routeMiles - pos)};
    }
    const ok = list.filter(c => c.mile > pos + 0.05 && c.mile < routeMiles && soc - cons(c.mile - pos) >= reserve);
    const pick = ok.filter(c => c.nacs).pop() || ok.pop();
    if (!pick) return {feasible: false, needed: true, stops, arriveSoc: null, gapFrom: pos, soc};
    const prev = stops[stops.length - 1], arrive = soc - cons(pick.mile - pos);
    if (prev) { prev.chargeTo = Math.min(maxCharge, Math.max(prev.arrive, reserve + cons(pick.mile - prev.mile))); prev.minutes = mins(prev.arrive, prev.chargeTo, prev.kw); }
    stops.push({...pick, arrive, chargeTo: maxCharge, minutes: 0});
    pos = pick.mile; soc = maxCharge;
  }
  return {feasible: false, needed: true, stops, arriveSoc: null, gapFrom: pos, soc};
}
if (typeof module !== 'undefined') module.exports = {socAfter, planCharging, plugs, filterStations, hav, cumMiles, project, simplify, toWkt, orderAlong, gDir};

// ---- UI ----
// Car mode = Tesla in-car browser (UA 'Tesla'), ?car in the URL, or the footer toggle (localStorage car_mode '1'; '0' forces it off unless ?car).
const CAR_MODE = typeof location !== 'undefined' && (new URLSearchParams(location.search).has('car') ||
  (() => { let v = null; try { v = localStorage.getItem('car_mode'); } catch (e) {} return v === '1' || (v !== '0' && /Tesla/i.test(navigator.userAgent)); })());
if (typeof document !== 'undefined' && CAR_MODE) document.body.classList.add('car');
let posSrc = null;
let reqSeq = 0; // monotonically increasing id for nearby/route queries; responses whose id != reqSeq are stale and ignored
let last = null, lastT = 0, lastSrc = null, pendT = 0, carActive = false; // position pipeline state (see onFix)
let showCcs = false; try { showCcs = localStorage.getItem('show_ccs') === '1'; } catch (e) {}
let map, layer, tiles, selId = null, markers = new Map(), hasNacs = new Map(), me, meMarker = null, mode = 'nearby', cur = [], trip = null, stops = new Map(); // trip: {start, dest, line}
const $ = id => document.getElementById(id);

function initMap() {
  if (typeof L === 'undefined') { $('map').style.display = 'none'; return; }
  map = L.map('map').setView([28.54, -81.38], 9);
  const mq = window.matchMedia && matchMedia('(prefers-color-scheme: dark)');
  // Carto Voyager/dark_all now return an "API KEY REQUIRED" watermark tile without a key (checked 2026-12-20),
  // so they are off by default; OSM is used instead (dark mode = CSS filter in index.html). Set USE_CARTO=true if a key-free Carto returns.
  const USE_CARTO = false;
  const setTiles = () => { if (tiles) map.removeLayer(tiles);
    tiles = USE_CARTO
      ? L.tileLayer(`https://{s}.basemaps.cartocdn.com/rastertiles/${mq && mq.matches ? 'dark_all' : 'voyager'}/{z}/{x}/{y}{r}.png`, {maxZoom: 20, subdomains: 'abcd', attribution: '&copy; OpenStreetMap &copy; CARTO'})
      : L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {maxZoom: 19, attribution: '&copy; OpenStreetMap'});
    tiles.addTo(map); tiles.bringToBack(); };
  setTiles(); if (mq && mq.addEventListener) mq.addEventListener('change', setTiles);
  layer = L.layerGroup().addTo(map);
  const fit = () => map.invalidateSize(); addEventListener('resize', fit); addEventListener('orientationchange', fit); setTimeout(fit, 300);
}
const ACC = '#0071e3';
const youIcon = () => L.divIcon({className: '', html: '<div class="pin"></div>', iconSize: CAR_MODE ? [28, 28] : [20, 20], iconAnchor: CAR_MODE ? [14, 14] : [10, 10]});
function styleMarker(id) { const m = markers.get(id); if (!m) return; const sel = id === selId;
  m.setStyle({radius: CAR_MODE ? (sel ? 17 : 14) : (sel ? 10 : 7), color: '#fff', weight: 2.5, fillColor: sel ? ACC : stops.has(id) ? '#34c759' : showCcs ? (hasNacs.get(id) ? '#ff3b30' : '#8e8e93') : '#1d1d1f', fillOpacity: 1}); if (sel) m.bringToFront(); }
function select(id, scroll) {
  const prev = selId; selId = id; document.querySelectorAll('.row.hl').forEach(e => e.classList.remove('hl'));
  const e = $('st' + id); if (e) { e.classList.add('hl'); if (scroll) e.scrollIntoView({behavior: 'smooth', block: 'center'}); }
  styleMarker(prev); styleMarker(id);
  const m = markers.get(id); if (m && map && !scroll && (innerWidth >= 900 || !map.getBounds().contains(m.getLatLng()))) map.panTo(m.getLatLng());
}
const highlight = id => select(id, true);
function drawMap(stations, line) {
  if (!map) return;
  layer.clearLayers(); markers.clear(); const pts = [];
  if (me) { if (!meMarker) L.marker([me.latitude, me.longitude], {icon: youIcon(), interactive: false, keyboard: false}).addTo(layer); pts.push([me.latitude, me.longitude]); }
  if (line) { L.polyline(line.map(p => [p[1], p[0]]), {color: ACC, weight: 5, opacity: .85}).addTo(layer); line.forEach(p => pts.push([p[1], p[0]])); }
  stations.forEach(s => {
    const m = L.circleMarker([s.latitude, s.longitude], {radius: CAR_MODE ? 14 : 7}).addTo(layer); markers.set(s.id, m); hasNacs.set(s.id, !!plugs(s, 'TESLA')); styleMarker(s.id);
    m.bindTooltip(s.station_name); m.on('click', () => highlight(s.id)); pts.push([s.latitude, s.longitude]);
  });
  if (pts.length > 1) map.fitBounds(pts, {padding: [20, 20]}); else if (pts.length) map.setView(pts[0], 11);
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
  return `${u.reduce((n, c) => n + c.port_count, 0)} NACS ports` + (kw ? ` · ${kw} kW` : '');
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
async function postSend(b, st, text, label) { // one in-flight POST per button; resolves true on success
  if (b.disabled) return false;
  b.disabled = true; b.textContent = 'Sending…'; st.className = 'sendst'; st.textContent = 'Sending…';
  try {
    const r = await fetch(TESLA_SEND_URL, {method: 'POST', headers: {'Content-Type': 'application/json', 'x-pin': localStorage.getItem('tesla_pin') || ''}, body: JSON.stringify({text})});
    const j = await r.json().catch(() => ({}));
    if (r.ok && j.ok) { st.textContent = 'Sent to car'; return true; }
    st.className = 'sendst err'; st.textContent = r.status === 401 ? 'Wrong PIN' : 'Error ' + r.status + (j.error ? ': ' + (typeof j.error === 'string' ? j.error : JSON.stringify(j.error)).slice(0, 80) : '');
  } catch (e) { st.className = 'sendst err'; st.textContent = 'Error: ' + e.message; }
  finally { b.disabled = false; b.textContent = label; }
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
  cur = stations; const list = $('list'); list.textContent = '';
  stations.forEach(s => {
    s.id = s.id ?? s.station_name;
    const addr = addrOf(s);
    const d = document.createElement('div'); d.className = 'row' + (s.id === selId ? ' hl' : ''); d.id = 'st' + s.id;
    d.onclick = e => { if (!e.target.closest('button,a')) select(s.id, false); };
    const line = (cls, txt) => { const e = document.createElement('div'); e.className = cls; e.textContent = txt; d.append(e); return e; };
    line('net', s.ev_network || 'Unknown network');
    line('name', s.station_name);
    const pt = showCcs ? plugText(s) : nacs(s);
    line('dist', s.along != null ? `mile ${s.along.toFixed(1)} · ${s.off.toFixed(1)} mi off route${showCcs ? '' : ' · ' + pt}` : `${s.distance.toFixed(1)} mi${showCcs ? '' : ' · ' + pt}`);
    if (showCcs) { const bd = document.createElement('div'); bd.className = 'badges';
      [['NACS', 'TESLA'], ['CCS', 'J1772COMBO']].forEach(([l, k]) => { const p = plugs(s, k); if (p) { const e = document.createElement('span'); e.className = 'badge ' + l.toLowerCase(); e.textContent = (l === 'NACS' ? '✓ ' : '') + l + (p.n ? ` ×${p.n}` : '') + (p.kw ? ` · ${p.kw} kW` : ''); bd.append(e); } }); d.append(bd); }
    const a = line('addr', addr);
    line('meta', 'Hours: ' + (s.access_days_time || 'unknown') + ' · ' + (s.ev_pricing || 'Price unknown'));
    const nav = btn('Navigate', () => { a.classList.add('big'); // show address first in case the link does nothing
      location.href = `https://www.google.com/maps/dir/?api=1&destination=${s.latitude},${s.longitude}`; }); nav.className = 'nav';
    const sh = btn('Share', () => share(s.station_name, `${s.station_name}\n${addr}`, gSearch(s), s)); sh.className = 'sec';
    const bar = document.createElement('div'); bar.className = 'bar'; bar.append(nav, sh, sendBtn(`${s.station_name}, ${addr}`));
    if (mode === 'route') { const ad = btn(stops.has(s.id) ? 'Remove stop' : 'Add stop', () => { stops.has(s.id) ? stops.delete(s.id) : stops.set(s.id, s); render(cur); updateTrip(); }); ad.className = 'sec add'; bar.append(ad); }
    d.append(bar); list.append(d);
  });
  if (mode === 'nearby') drawMap(stations, null);
}

async function osrm(coords) { // coords: [[lon,lat],...] -> {line, miles}
  const r = await fetch('https://router.project-osrm.org/route/v1/driving/' + coords.map(c => c[0].toFixed(5) + ',' + c[1].toFixed(5)).join(';') + '?overview=full&geometries=geojson');
  if (!r.ok) throw new Error('Routing HTTP ' + r.status);
  const j = await r.json(); if (!j.routes?.length) throw new Error('No driving route found');
  return {line: j.routes[0].geometry.coordinates, miles: j.routes[0].distance / 1609.34};
}
async function routeStations(line) {
  const p = new URLSearchParams({api_key: KEY, route: toWkt(simplify(line, 100)), distance: 3, fuel_type: 'ELEC',
    ev_charging_level: 'dc_fast', ev_connector_type: 'TESLA', status: 'E', limit: 200});
  if (showCcs) p.delete('ev_connector_type');
  const r = await fetch(BASE + 'nearby-route.json?' + p); const t = await r.text();
  if (!r.ok) throw new Error('HTTP ' + r.status + ': ' + t.slice(0, 300));
  return orderAlong(JSON.parse(t).fuel_stations, line, 3.5, showCcs);
}
const ll = p => `${p[1].toFixed(5)},${p[0].toFixed(5)}`;
function orderedStops() { return [...stops.values()].sort((a, b) => a.along - b.along); }

function updateTrip() {
  const t = $('trip'); t.textContent = '';
  if (!trip || !stops.size) { t.style.display = 'none'; if (trip) drawMap(cur, trip.line); return; }
  t.style.display = 'block';
  const st = orderedStops(), h = document.createElement('div'); h.className = 'name'; h.textContent = `Trip: ${st.length} stop${st.length > 1 ? 's' : ''}`; t.append(h);
  st.forEach((s, i) => { const e = document.createElement('div'); e.textContent = `${i + 1}. ${s.station_name} (mile ${s.along.toFixed(0)}) — ${addrOf(s)}`; e.append(' ', sendBtn(`${s.station_name}, ${addrOf(s)}`)); t.append(e); });
  const g = gDir(ll(trip.start), st, ll(trip.dest));
  const lk = (txt, href) => { const e = document.createElement('a'); e.href = href; e.target = '_blank'; e.textContent = txt; t.append(e); };
  lk('Google Maps directions (all stops)', g);
  lk('Apple Maps to first stop', `https://maps.apple.com/?daddr=${st[0].latitude},${st[0].longitude}`);
  const bar = document.createElement('div'); bar.className = 'bar';
  bar.append(btn('Share trip', () => share('Charging stops', 'Charging stops:\n' + st.map((s, i) => `${i + 1}. ${s.station_name}, ${addrOf(s)}`).join('\n'), g, null)));
  t.append(bar);
  osrm([trip.start, ...st.map(s => [s.longitude, s.latitude]), trip.dest]).then(r => drawMap(cur, r.line)).catch(() => {});
}

// ---- Tesla battery card + charging plan (UI) ----
const CAR_URL = 'https://tesla-send.heizalo.workers.dev/car';
const SET_DEF = {car_whmi: 280, car_kwh: 75, car_reserve: 10};
let carT = 0, carData = null, carMsg = '', carBusy = false, sentN = 0;
const lsGet = k => { try { return localStorage.getItem(k); } catch (e) { return null; } };
const SET_RANGE = {car_batt: [0, 100], car_whmi: [1, 2000], car_kwh: [1, 300], car_reserve: [0, 99]}, setHint = {}; // valid ranges (inclusive); reserve 0 is allowed
const setting = k => { const v = parseFloat(lsGet(k)); return v >= SET_RANGE[k][0] && v <= SET_RANGE[k][1] && !(k !== 'car_reserve' && v <= 0) ? v : SET_DEF[k]; };
function manualBatt() { const v = parseFloat(lsGet('car_batt')); return v >= 0 && v <= 100 ? v : null; }
function startSoc() { // car data if fresh (<15 min), else manual override, else last known car value
  const d = carData, has = d && d.battery_level != null;
  if (has && !d.stale && Date.now() - d.ts < 15 * 60000) return {soc: d.battery_level, src: 'car'};
  const m = manualBatt(); if (m != null) return {soc: m, src: 'manual'};
  if (has) return {soc: d.battery_level, src: 'last known'};
  return null;
}
const ago = ts => { const m = Math.round((Date.now() - ts) / 60000); return m < 1 ? 'just now' : m < 90 ? m + ' min ago' : Math.round(m / 60) + ' h ago'; };
async function fetchCar(wake) { // 4 s timeout (35 s for wake, which polls the car); carBusy is always cleared
  if (!hasPin() || carBusy) return; carBusy = true; carT = Date.now(); carMsg = wake ? 'Waking car… (up to 30 s)' : 'Refreshing…'; renderCar();
  const ac = new AbortController(), to = setTimeout(() => ac.abort(), wake ? 35000 : 4000);
  try {
    const r = await fetch(CAR_URL + (wake ? '?wake=1' : ''), {headers: {'x-pin': lsGet('tesla_pin') || ''}, signal: ac.signal});
    const j = await r.json().catch(() => ({}));
    if (r.ok && j.ok) { carData = j; carMsg = ''; } else carMsg = r.status === 401 ? 'Wrong PIN' : 'No data (error ' + r.status + ')';
  } catch (e) { carMsg = 'No data (' + (e.name === 'AbortError' ? 'timed out' : e.message) + ')'; }
  finally { clearTimeout(to); carBusy = false; }
  renderCar(); renderPlan();
}
function renderCar() {
  const c = $('carcard'); if (!c) return; c.textContent = '';
  if (!hasPin()) { c.style.display = 'none'; return; } c.style.display = 'block';
  const d = carData, m = manualBatt(), lvl = d && d.battery_level != null ? d.battery_level : m;
  const el = (p, cls, txt) => { const e = document.createElement('div'); if (cls) e.className = cls; if (txt != null) e.textContent = txt; p.append(e); return e; };
  const top = el(c, 'ctop'); el(top, 'net', 'Tesla'); el(top, 'cpct', lvl != null ? Math.round(lvl) + '%' : '—');
  const bar = el(c, 'cbar'), fill = el(bar, 'cfill'); fill.style.width = (lvl != null ? Math.max(0, Math.min(100, lvl)) : 0) + '%';
  if (lvl != null && lvl <= setting('car_reserve')) fill.classList.add('low');
  const info = [];
  if (d && d.battery_level != null) { const rg = d.est_battery_range ?? d.battery_range; if (rg != null) info.push(Math.round(rg) + ' mi est. range'); if (d.charging_state) info.push(d.charging_state); }
  else if (m != null) info.push('manual entry');
  if (info.length) el(c, 'meta', info.join(' · '));
  let st;
  if (carMsg) st = carMsg;
  else if (!d) st = 'No data';
  else if (d.stale) st = (d.state === 'asleep' ? 'Car asleep' : 'Car offline') + (d.battery_level != null ? ' — last known' + (d.ts ? ' ' + ago(d.ts) : '') : ' — no data');
  else st = d.ts ? 'Updated ' + ago(d.ts) : 'Updated: unknown';
  el(c, 'meta cst', st);
  const bar2 = el(c, 'bar');
  const rf = btn('Refresh', () => fetchCar(false)); rf.className = 'sec'; rf.id = 'carrefresh';
  const wk = btn('Wake car', () => { if (confirm('Wake the car? This is a billable Tesla API call (about 2¢) and only works if it is asleep, not offline.')) fetchCar(true); }); wk.className = 'sec'; wk.id = 'carwake';
  bar2.append(rf, wk);
  const det = document.createElement('details'); det.id = 'carset'; if (lsGet('car_open') === '1') det.open = true;
  det.ontoggle = () => { try { localStorage.setItem('car_open', det.open ? '1' : '0'); } catch (e) {} };
  const sm = document.createElement('summary'); sm.textContent = 'Battery settings'; det.append(sm);
  [['car_batt', 'Battery now %', 'manual, used when no fresh car data', m ?? ''], ['car_whmi', 'Wh/mi', '', setting('car_whmi')], ['car_kwh', 'Usable kWh', '', setting('car_kwh')], ['car_reserve', 'Reserve %', '', setting('car_reserve')]].forEach(([k, lab, ph, val]) => {
    const l = document.createElement('label'); l.append(lab + ' '); const i = document.createElement('input'); i.type = 'number'; i.id = k; i.inputMode = 'decimal'; i.value = val; if (ph) i.placeholder = ph; i.min = 0; i.setAttribute('aria-label', lab);
    i.onchange = () => { const v = parseFloat(i.value), [lo, hi] = SET_RANGE[k]; delete setHint[k];
      if (i.value !== '' && !(v >= lo && v <= hi && (k === 'car_reserve' || k === 'car_batt' || v > 0))) setHint[k] = `${lab}: enter ${lo}–${hi}; keeping previous value.`; // rejected: last valid stays stored
      else try { if (i.value === '') localStorage.removeItem(k); else localStorage.setItem(k, String(v)); } catch (e) {}
      renderCar(); renderPlan(); };
    l.append(i); det.append(l); if (setHint[k]) { const h = document.createElement('div'); h.className = 'meta err hint'; h.id = 'hint_' + k; h.textContent = setHint[k]; det.append(h); } });
  c.append(det);
}
function planChargers() { // chargers from the along-route list, with mile / kW / NACS flag
  return cur.filter(s => s.along != null).map(s => { const n = plugs(s, 'TESLA'), c = plugs(s, 'J1772COMBO');
    return {id: s.id, name: s.station_name, mile: s.along, kw: (n && n.kw) || (c && c.kw) || 0, nacs: !!n, s}; });
}
function renderPlan() {
  const p = $('plan'); if (!p) return; p.textContent = '';
  if (mode !== 'route' || !trip || !trip.miles) { p.style.display = 'none'; return; } p.style.display = 'block';
  const el = (cls, txt) => { const e = document.createElement('div'); e.className = cls; e.textContent = txt; p.append(e); return e; };
  el('name', 'Charging plan');
  const ss = startSoc();
  if (!ss) { el('meta', hasPin() ? 'Enter “Battery now %” in Battery settings (or refresh the car) to get a plan.' : 'Set the Car PIN (footer) to enter your battery % and get a charging plan.'); return; }
  const o = {whPerMi: setting('car_whmi'), kwh: setting('car_kwh'), reserve: setting('car_reserve')}, N = x => Math.round(x);
  const plan = planCharging(trip.miles, planChargers(), ss.soc, o);
  el('meta', `Start ~${N(ss.soc)}% (${ss.src}) · ${o.whPerMi} Wh/mi · ${o.kwh} kWh · ${o.reserve}% reserve · ${N(trip.miles)} mi. All numbers are estimates (no elevation, weather or speed).`);
  const line = (txt, cls) => el('pstop ' + (cls || ''), txt);
  if (plan.feasible && !plan.needed) line(`No charging needed — arrive ~${N(plan.arriveSoc)}%`, 'good');
  else {
    plan.stops.forEach((c, i) => {
      const d = document.createElement('div'); d.className = 'pstop';
      const h = document.createElement('div'); h.className = 'pname'; h.textContent = `${i + 1}. ${c.name}`; d.append(h);
      const t = document.createElement('div'); t.className = 'dist'; t.textContent = `mile ${c.mile.toFixed(0)} · ${c.nacs ? 'NACS' : 'CCS'}${c.kw ? ' · ' + c.kw + ' kW' : ''}`; d.append(t);
      const u = document.createElement('div'); u.className = 'dist'; u.textContent = c.minutes ? `arrive ~${N(c.arrive)}% → charge to ~${N(c.chargeTo)}% (~${N(c.minutes)} min)` : `arrive ~${N(c.arrive)}%`; d.append(u);
      const b = btn(stops.has(c.id) ? 'Remove stop' : 'Add stop', () => { stops.has(c.id) ? stops.delete(c.id) : stops.set(c.id, c.s); render(cur); updateTrip(); renderPlan(); }); b.className = 'sec add'; d.append(b); p.append(d);
    });
    if (plan.feasible) line(`Arrive destination ~${N(plan.arriveSoc)}%`, 'good');
    else line(`No feasible plan: no ${showCcs ? '' : 'NACS '}charger within reach after mile ${plan.gapFrom.toFixed(0)} (~${N(plan.soc)}% there) — the gap to the next charger or destination is too long for ${o.reserve}% reserve.${showCcs ? '' : ' Try “Also show CCS chargers”.'}`, 'bad');
  }
  if (hasPin() && (plan.feasible || plan.stops.length)) {
    const planned = plan.stops, nextStop = sentN < planned.length ? planned[sentN] : null;
    const w = sendBtn(null); const b = w.querySelector('button'), st = w.querySelector('.sendst');
    b.textContent = nextStop ? 'Send next stop to car' : 'Send destination to car'; b.id = 'plansend';
    const label = b.textContent;
    b.onclick = async () => {
      const text = nextStop ? `${nextStop.name}, ${addrOf(nextStop.s)}` : (($('dest') && $('dest').value.trim()) || '');
      if (!text) { st.className = 'sendst err'; st.textContent = 'No destination text'; return; }
      if (await postSend(b, st, text, label)) { if (nextStop) sentN++; renderPlan(); const s2 = $('plan').querySelector('.sendst'); if (s2) s2.textContent = 'Sent to car'; }
    };
    w.style.display = 'flex'; p.append(w);
  }
}

async function runRoute(fromText, destText) {
  const my = ++reqSeq; if (window.showSeg) showSeg(true);
  const msg = $('msg'); msg.className = ''; msg.textContent = 'Planning route…';
  try {
    mode = 'route'; stops.clear();
    const d = await geocode(destText); if (my !== reqSeq) return;
    let o = me; if (fromText) { await new Promise(r => setTimeout(r, 1100)); if (my !== reqSeq) return; o = await geocode(fromText); if (my !== reqSeq) return; }
    if (!o) throw new Error('No start: allow location or type a start');
    const start = [o.longitude, o.latitude], dest = [d.longitude, d.latitude];
    const r = await osrm([start, dest]); if (my !== reqSeq) return;
    const st = await routeStations(r.line); if (my !== reqSeq) return;
    trip = {start, dest, line: r.line, miles: r.miles}; sentN = 0;
    msg.textContent = `${r.miles.toFixed(0)} mi route · ${st.length} non-Tesla ${showCcs ? 'NACS/CCS' : 'NACS'} fast chargers within 3 mi of it`;
    render(st); drawMap(st, r.line); updateTrip(); renderPlan();
  } catch (e) { if (my !== reqSeq) return; msg.className = 'err'; msg.textContent = 'Error: ' + e.message; render([]); renderPlan(); }
}

const posNote = () => CAR_MODE && posSrc && posSrc !== 'search' ? ' · Position: ' + posSrc : '';
async function run(loc) {
  const my = ++reqSeq; if (loc.location) clearTimeout(pendT);
  if (window.showSeg) showSeg(false);
  const msg = $('msg'); mode = 'nearby'; trip = null; $('trip').style.display = 'none'; renderPlan();
  msg.className = ''; msg.textContent = 'Searching…';
  try {
    const l = loc.location ? await geocode(loc.location) : loc; if (my !== reqSeq) return;
    if (loc.location) { me = l; last = l; lastT = Date.now(); lastSrc = posSrc = 'search'; }
    const st = await search(l); if (my !== reqSeq) return;
    msg.textContent = st.length ? `${st.length} non-Tesla ${showCcs ? 'NACS/CCS' : 'NACS'} fast chargers within 50 mi` + posNote() : 'None found within 50 mi.' + posNote();
    render(st);
  } catch (e) { if (my !== reqSeq) return; msg.className = 'err'; msg.textContent = 'Error: ' + e.message; render([]); }
}

if (typeof document !== 'undefined') {
  initMap(); syncPin(); renderCar();
  const seg = r => { $('segn').classList.toggle('on', !r); $('segr').classList.toggle('on', r); $('f').classList.toggle('hide', r); $('rf').classList.toggle('hide', !r); };
  $('segn').onclick = () => seg(false); $('segr').onclick = () => { seg(true); $('dest').focus(); };
  window.showSeg = seg;
  $('ccs').checked = showCcs;
  $('ccs').onchange = () => { showCcs = $('ccs').checked; try { localStorage.setItem('show_ccs', showCcs ? '1' : '0'); } catch (e) {}
    if (mode === 'route' && trip) { const f = $('from').value.trim(), d = $('dest').value.trim(); if (d) runRoute(f, d); }
    else if (me) run(me); else { const q = $('q').value.trim(); if (q) run({location: q}); } }; $('pinlink').onclick = e => { e.preventDefault(); setPin(); };
  $('f').onsubmit = e => { e.preventDefault(); const q = $('q').value.trim(); if (q) run({location: q}); };
  $('rf').onsubmit = e => { e.preventDefault(); const d = $('dest').value.trim(); if (d) runRoute($('from').value.trim(), d); };
  $('pinbtn').onclick = setPin;
  const cl = $('carlink'); cl.textContent = 'Car mode: ' + (CAR_MODE ? 'on' : 'off');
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
    me = {latitude: l.latitude, longitude: l.longitude}; posSrc = src;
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
  const carFix = () => { const d = carData; return d && typeof d.lat === 'number' && typeof d.lon === 'number' && typeof d.gps_ts === 'number' && Date.now() - d.gps_ts < 600000 ? {latitude: d.lat, longitude: d.lon} : null; };
  if (CAR_MODE && hasPin()) {
    msg.textContent = 'Reading car position…';
    browserGeo(); // in parallel: the list must not depend on /car (4 s timeout); a fresh car fix then takes over
    fetchCar(false).then(() => { const f = carFix(); if (f) onFix(f, 'car'); });
    // Auto-refresh every 5 min, only while the page is visible (never while hidden); catch up when it becomes visible again.
    const tick = () => { if (document.visibilityState === 'visible' && Date.now() - carT >= 300000 - 1000) fetchCar(false).then(() => { if (posSrc !== 'car') return; const f = carFix(); if (f) onFix(f, 'car'); else carActive = false; }); };
    setInterval(tick, 30000); document.addEventListener('visibilitychange', tick);
  } else { fetchCar(false); browserGeo(); }
}
