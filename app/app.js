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
if (typeof module !== 'undefined') module.exports = {plugs, filterStations, hav, cumMiles, project, simplify, toWkt, orderAlong, gDir};

// ---- UI ----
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
const youIcon = () => L.divIcon({className: '', html: '<div class="pin"></div>', iconSize: [20, 20], iconAnchor: [10, 10]});
function styleMarker(id) { const m = markers.get(id); if (!m) return; const sel = id === selId;
  m.setStyle({radius: sel ? 10 : 7, color: '#fff', weight: 2.5, fillColor: sel ? ACC : stops.has(id) ? '#34c759' : showCcs ? (hasNacs.get(id) ? '#ff3b30' : '#8e8e93') : '#1d1d1f', fillOpacity: 1}); if (sel) m.bringToFront(); }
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
    const m = L.circleMarker([s.latitude, s.longitude], {radius: 7}).addTo(layer); markers.set(s.id, m); hasNacs.set(s.id, !!plugs(s, 'TESLA')); styleMarker(s.id);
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
function syncPin() { if (typeof document !== 'undefined') document.body.classList.toggle('car', hasPin()); }
function setPin() {
  const cur = hasPin() ? ' (a PIN is set; leave empty and OK to clear)' : '';
  const v = prompt('Car PIN' + cur, ''); if (v === null) return;
  if (v.trim()) localStorage.setItem('tesla_pin', v.trim()); else localStorage.removeItem('tesla_pin');
  syncPin();
}
function sendBtn(text) { // 'Send to car' button + inline status; hidden by CSS unless body.car
  const w = document.createElement('span'); w.className = 'send';
  const st = document.createElement('span'); st.className = 'sendst';
  const b = btn('Send to car', async () => {
    st.textContent = 'Sending…'; st.className = 'sendst';
    try {
      const r = await fetch(TESLA_SEND_URL, {method: 'POST', headers: {'Content-Type': 'application/json', 'x-pin': localStorage.getItem('tesla_pin') || ''}, body: JSON.stringify({text})});
      const j = await r.json().catch(() => ({}));
      if (r.ok && j.ok) st.textContent = 'Sent to car';
      else { st.className = 'sendst err'; st.textContent = r.status === 401 ? 'Wrong PIN' : 'Error ' + r.status + (j.error ? ': ' + (typeof j.error === 'string' ? j.error : JSON.stringify(j.error)).slice(0, 80) : ''); }
    } catch (e) { st.className = 'sendst err'; st.textContent = 'Error: ' + e.message; }
  });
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

async function runRoute(fromText, destText) {
  if (window.showSeg) showSeg(true);
  const msg = $('msg'); msg.className = ''; msg.textContent = 'Planning route…';
  try {
    mode = 'route'; stops.clear();
    const d = await geocode(destText);
    let o = me; if (fromText) { await new Promise(r => setTimeout(r, 1100)); o = await geocode(fromText); }
    if (!o) throw new Error('No start: allow location or type a start');
    const start = [o.longitude, o.latitude], dest = [d.longitude, d.latitude];
    const r = await osrm([start, dest]);
    const st = await routeStations(r.line);
    trip = {start, dest, line: r.line};
    msg.textContent = `${r.miles.toFixed(0)} mi route · ${st.length} non-Tesla ${showCcs ? 'NACS/CCS' : 'NACS'} fast chargers within 3 mi of it`;
    render(st); drawMap(st, r.line); updateTrip();
  } catch (e) { msg.className = 'err'; msg.textContent = 'Error: ' + e.message; render([]); }
}

async function run(loc) {
  if (window.showSeg) showSeg(false);
  const msg = $('msg'); mode = 'nearby'; trip = null; $('trip').style.display = 'none';
  msg.className = ''; msg.textContent = 'Searching…';
  try {
    const l = loc.location ? await geocode(loc.location) : loc; if (loc.location) me = l;
    const st = await search(l);
    msg.textContent = st.length ? `${st.length} non-Tesla ${showCcs ? 'NACS/CCS' : 'NACS'} fast chargers within 50 mi` : 'None found within 50 mi.';
    render(st);
  } catch (e) { msg.className = 'err'; msg.textContent = 'Error: ' + e.message; render([]); }
}

if (typeof document !== 'undefined') {
  initMap(); syncPin();
  const seg = r => { $('segn').classList.toggle('on', !r); $('segr').classList.toggle('on', r); $('f').classList.toggle('hide', r); $('rf').classList.toggle('hide', !r); };
  $('segn').onclick = () => seg(false); $('segr').onclick = () => { seg(true); $('dest').focus(); };
  window.showSeg = seg;
  $('ccs').checked = showCcs;
  $('ccs').onchange = () => { showCcs = $('ccs').checked; try { localStorage.setItem('show_ccs', showCcs ? '1' : '0'); } catch (e) {}
    if (mode === 'route' && trip) { const f = $('from').value.trim(), d = $('dest').value.trim(); if (d) runRoute(f, d); }
    else if (me) run(me); else { const q = $('q').value.trim(); if (q) run({location: q}); } }; $('pinlink').onclick = e => { e.preventDefault(); setPin(); };
  $('f').onsubmit = e => { e.preventDefault(); const q = $('q').value.trim(); if (q) run({location: q}); };
  $('rf').onsubmit = e => { e.preventDefault(); const d = $('dest').value.trim(); if (d) runRoute($('from').value.trim(), d); };
  const msg = $('msg');
  if (!navigator.geolocation) msg.textContent = 'No geolocation. Enter ZIP or city, state.';
  else {
    // Live tracking: first fix runs the search; later fixes move the "You" dot, refresh distances,
    // and re-search nearby once the car has moved > 2 mi since the last search (at most every 60 s).
    let last = null, lastT = 0;
    navigator.geolocation.watchPosition(p => {
      me = {latitude: p.coords.latitude, longitude: p.coords.longitude};
      if (!last) { last = me; lastT = Date.now(); run(me); return; }
      if (map) { if (meMarker) meMarker.setLatLng([me.latitude, me.longitude]); else { meMarker = L.marker([me.latitude, me.longitude], {icon: youIcon(), interactive: false, keyboard: false}).addTo(map); } }
      const moved = hav([last.longitude, last.latitude], [me.longitude, me.latitude]);
      if (mode === 'nearby' && moved > 2 && Date.now() - lastT > 60000) { last = me; lastT = Date.now(); run(me); }
      else if (mode === 'nearby' && cur.length) { cur.forEach(s => s.distance = hav([me.longitude, me.latitude], [s.longitude, s.latitude])); cur.sort((a, b) => a.distance - b.distance); render(cur); }
    }, e => { if (!last) msg.textContent = 'Location unavailable (' + e.message + '). Enter ZIP or city, state.'; },
    {enableHighAccuracy: true, maximumAge: 5000, timeout: 15000});
  }
}
