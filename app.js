// Public rate-limited key; visible to anyone by design. Replace to rotate.
const KEY = 'GFcJDcM8cLHkPwBKLJ6pgBpW9Gn9w9QNC7JDLhPd';
const API = 'https://developer.nlr.gov/api/alt-fuel-stations/v1/nearest.json';

// Drop Tesla-run networks, sort by distance. Mirrored in test_smoke.py.
function filterStations(list) {
  return list.filter(s => s.ev_network !== 'Tesla' && s.ev_network !== 'Tesla Destination')
             .sort((a, b) => a.distance - b.distance);
}

// AFDC nearest.json dropped its `location` param (HTTP 422), so geocode text via Nominatim (free, no key, CORS).
async function geocode(q) {
  const r = await fetch('https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=us&q=' + encodeURIComponent(q));
  if (!r.ok) throw new Error('Geocoder HTTP ' + r.status);
  const j = await r.json();
  if (!j.length) throw new Error('Could not find "' + q + '"');
  return {latitude: j[0].lat, longitude: j[0].lon};
}

async function search(loc) { // loc: {latitude, longitude}
  const p = new URLSearchParams({api_key: KEY, radius: 50, fuel_type: 'ELEC', ev_charging_level: 'dc_fast',
    ev_connector_type: 'TESLA', status: 'E', limit: 50, ...loc});
  const r = await fetch(API + '?' + p);
  const t = await r.text();
  if (!r.ok) throw new Error('HTTP ' + r.status + ': ' + t.slice(0, 300));
  return filterStations(JSON.parse(t).fuel_stations);
}

function render(stations) {
  // NACS ports + max kW from ev_charging_units; falls back to the site's total DC stall count.
  const nacs = s => {
    const u = (s.ev_charging_units || []).map(x => x.connectors?.TESLA).filter(c => c && c.port_count);
    if (!u.length) return `${s.ev_dc_fast_num ?? '?'} DC fast stalls`;
    const kw = Math.max(...u.map(c => c.power_kw || 0));
    return `${u.reduce((n, c) => n + c.port_count, 0)} NACS ports` + (kw ? ` · ${kw} kW` : '');
  };
  const list = document.getElementById('list');
  list.textContent = '';
  stations.forEach(s => {
    const addr = `${s.street_address}, ${s.city}, ${s.state} ${s.zip}`;
    const d = document.createElement('div'); d.className = 'row';
    const line = (cls, txt) => { const e = document.createElement('div'); e.className = cls; e.textContent = txt; d.append(e); };
    line('net', s.ev_network || 'Unknown network');
    line('name', s.station_name);
    line('', `${s.distance.toFixed(1)} mi · ${nacs(s)}`);
    line('', 'Hours: ' + (s.access_days_time || 'unknown'));
    line('', s.ev_pricing || 'price unknown');
    line('dim', 'live availability: not available from public data');
    const b = document.createElement('button'); b.textContent = 'Navigate';
    const a = document.createElement('div'); a.className = 'addr'; a.textContent = addr;
    b.onclick = () => { a.style.display = 'block'; // show address first in case the link does nothing
      location.href = `https://www.google.com/maps/dir/?api=1&destination=${s.latitude},${s.longitude}`; };
    d.append(b, a); list.append(d);
  });
}

async function run(loc) {
  const msg = document.getElementById('msg');
  msg.className = ''; msg.textContent = 'Searching…';
  try {
    const st = await search(loc.location ? await geocode(loc.location) : loc);
    msg.textContent = st.length ? `${st.length} non-Tesla NACS fast chargers within 50 mi` : 'None found within 50 mi.';
    render(st);
  } catch (e) { msg.className = 'err'; msg.textContent = 'Error: ' + e.message; render([]); }
}

if (typeof document !== 'undefined') {
  document.getElementById('f').onsubmit = e => {
    e.preventDefault();
    const q = document.getElementById('q').value.trim();
    if (q) run({location: q});
  };
  const msg = document.getElementById('msg');
  if (!navigator.geolocation) msg.textContent = 'No geolocation. Enter ZIP or city, state.';
  else navigator.geolocation.getCurrentPosition(
    p => run({latitude: p.coords.latitude, longitude: p.coords.longitude}),
    e => { msg.textContent = 'Location unavailable (' + e.message + '). Enter ZIP or city, state.'; },
    {timeout: 15000});
}
