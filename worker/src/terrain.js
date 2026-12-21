// GET /terrain: per-hop consumption factors from elevation + weather (Open-Meteo, free, no key).
// factor multiplies the caller's Wh/mi for that hop. Model constants are deliberately simple; tune here.
export const MODEL = {
  CLIMB_PER_1000FT_PER_100MI: 0.035, // +3.5% Wh/mi per 1000 ft climbed over a 100 mi hop (scaled by 100/dist_mi so short hops are not under-counted)
  DESCENT_RECOVERY: 0.6,             // descent gives back 60% of the climb cost
  TEMP_COLD_F: 60, TEMP_COLD_PER_F: 0.0025,
  TEMP_HOT_F: 85, TEMP_HOT_PER_F: 0.0015,
  HEAD_PER_MPH: 0.006, TAIL_RECOVERY: 0.5,
  RAIN: 0.05, RAIN_MM: 0.2,          // hourly precipitation >= 0.2 mm counts as rain
  MIN: 0.85, MAX: 1.6,
  SPEED_MPH: 65,                     // only for the arrival-hour estimate
};
export const MAX_POINTS = 60, MAX_WX = 5, ELEV_BATCH = 100;
const ELEV_TTL = 30 * 86400, WX_TTL = 3600, FT = 3.28084;
const WX_URL = 'https://api.open-meteo.com/v1/forecast', ELEV_URL = 'https://api.open-meteo.com/v1/elevation';

const rad = d => d * Math.PI / 180;
export function miles(a, b) {
  const h = Math.sin(rad(b[0] - a[0]) / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(rad(b[1] - a[1]) / 2) ** 2;
  return 3958.8 * 2 * Math.asin(Math.sqrt(h));
}
export function bearing(a, b) {
  const y = Math.sin(rad(b[1] - a[1])) * Math.cos(rad(b[0]));
  const x = Math.cos(rad(a[0])) * Math.sin(rad(b[0])) - Math.sin(rad(a[0])) * Math.cos(rad(b[0])) * Math.cos(rad(b[1] - a[1]));
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}
// wind_from_deg is where the wind blows FROM (meteorological). >0 = headwind mph, <0 = tailwind.
export const headComponent = (travelDeg, windFromDeg, mph) => mph * Math.cos(rad(windFromDeg - travelDeg));

export function factor({climb_ft = 0, descent_ft = 0, dist_mi = 1, temp_f, wind_head_mph, precip_mm}) {
  const M = MODEL;
  let f = 1;
  f += (climb_ft - descent_ft * M.DESCENT_RECOVERY) / 1000 * M.CLIMB_PER_1000FT_PER_100MI * (100 / Math.max(dist_mi, 1));
  if (temp_f != null) f += temp_f < M.TEMP_COLD_F ? (M.TEMP_COLD_F - temp_f) * M.TEMP_COLD_PER_F : temp_f > M.TEMP_HOT_F ? (temp_f - M.TEMP_HOT_F) * M.TEMP_HOT_PER_F : 0;
  if (wind_head_mph != null) f += wind_head_mph * M.HEAD_PER_MPH * (wind_head_mph < 0 ? M.TAIL_RECOVERY : 1);
  if (precip_mm != null && precip_mm >= M.RAIN_MM) f += M.RAIN;
  return Math.min(M.MAX, Math.max(M.MIN, f));
}

export const chunk = (a, n) => Array.from({length: Math.ceil(a.length / n)}, (_, i) => a.slice(i * n, i * n + n));

// ---- parsing ----
export function parsePoints(s) {
  const parts = String(s || '').split(/[|;]/).filter(Boolean);
  if (parts.length < 2 || parts.length > MAX_POINTS) return null;
  const pts = parts.map(p => p.split(',').map(Number));
  return pts.every(p => p.length === 2 && Math.abs(p[0]) <= 90 && Math.abs(p[1]) <= 180 && p.every(Number.isFinite)) ? pts : null;
}

// ---- elevation (meters from API, cached per 3-dp point in 2-degree KV shards: stays under the 50-subrequest cap) ----
const k3 = p => p[0].toFixed(3) + ',' + p[1].toFixed(3);
const shard = p => `terrain:e:${Math.floor(p[0] / 2) * 2},${Math.floor(p[1] / 2) * 2}`;
export async function elevations(env, pts, f = fetch) {
  const uniq = [...new Set(pts.map(k3))].map(s => s.split(',').map(Number));
  const shards = [...new Set(uniq.map(shard))];
  const known = {}, loaded = {};
  if (env.TOKENS && shards.length <= 12) {   // a cross-country route skips the cache rather than burning subrequests
    await Promise.all(shards.map(async s => { try { loaded[s] = JSON.parse((await env.TOKENS.get(s)) || '{}'); Object.assign(known, loaded[s]); } catch { loaded[s] = {}; } }));
  }
  const miss = uniq.filter(p => !(k3(p) in known));
  let ok = true; const dirty = new Set();   // shards that gained points: only these are rewritten
  for (const batch of chunk(miss, ELEV_BATCH)) {
    try {
      const r = await f(`${ELEV_URL}?latitude=${batch.map(p => p[0]).join(',')}&longitude=${batch.map(p => p[1]).join(',')}`);
      const j = await r.json();
      if (!r.ok || !Array.isArray(j.elevation) || j.elevation.length !== batch.length) throw new Error('bad elevation reply');
      batch.forEach((p, i) => { known[k3(p)] = j.elevation[i]; (loaded[shard(p)] ||= {})[k3(p)] = j.elevation[i]; dirty.add(shard(p)); });
    } catch { ok = false; }
  }
  if (miss.length && ok && env.TOKENS && shards.length <= 12) {
    await Promise.all([...dirty].map(s => env.TOKENS.put(s, JSON.stringify(loaded[s]), {expirationTtl: ELEV_TTL}).catch(() => {})));
  }
  return {ft: pts.map(p => k3(p) in known ? known[k3(p)] * FT : null), ok};
}

// ---- weather (hourly forecast per 0.25-degree cell, cached 1 h; arrival hour picked from the cached series) ----
const cell = p => [Math.round(p[0] * 4) / 4, Math.round(p[1] * 4) / 4];
export async function weatherCells(env, cells, f = fetch) {
  const keys = cells.map(c => `terrain:w:${c[0]},${c[1]}`), out = new Array(cells.length).fill(null);
  if (env.TOKENS) await Promise.all(keys.map(async (k, i) => { try { out[i] = JSON.parse((await env.TOKENS.get(k)) || 'null'); } catch {} }));
  const miss = out.map((v, i) => v ? -1 : i).filter(i => i >= 0);
  if (miss.length) {
    try {
      const q = `latitude=${miss.map(i => cells[i][0]).join(',')}&longitude=${miss.map(i => cells[i][1]).join(',')}`;
      const r = await f(`${WX_URL}?${q}&hourly=temperature_2m,wind_speed_10m,wind_direction_10m,precipitation&forecast_days=3&temperature_unit=fahrenheit&wind_speed_unit=mph&timezone=GMT&timeformat=unixtime`);
      const j = await r.json();
      if (!r.ok) throw new Error('weather ' + r.status);
      const arr = Array.isArray(j) ? j : [j];
      await Promise.all(miss.map(async (i, n) => {
        const h = arr[n] && arr[n].hourly;
        if (!h || !Array.isArray(h.time)) return;
        out[i] = {t: h.time, temp: h.temperature_2m, ws: h.wind_speed_10m, wd: h.wind_direction_10m, pr: h.precipitation};
        if (env.TOKENS) await env.TOKENS.put(keys[i], JSON.stringify(out[i]), {expirationTtl: WX_TTL}).catch(() => {});
      }));
    } catch {}
  }
  return out;
}
const atHour = (w, ts) => {   // nearest forecast hour, clamped to the series
  let best = 0;
  for (let i = 1; i < w.t.length; i++) if (Math.abs(w.t[i] - ts) < Math.abs(w.t[best] - ts)) best = i;
  return {temp_f: w.temp[best], ws: w.ws[best], wd: w.wd[best], pr: w.pr[best]};
};

// ---- main ----
export async function terrain(env, q, f = fetch, now = Date.now()) {
  const pts = parsePoints(q.points);
  if (!pts) return {status: 400, body: {ok: false, error: `points: 2..${MAX_POINTS} 'lat,lon' pairs separated by |`}};
  const dep = q.depart_ts == null || q.depart_ts === '' ? Math.floor(now / 1000) : Number(q.depart_ts);
  if (!Number.isFinite(dep) || dep < 0) return {status: 400, body: {ok: false, error: 'depart_ts must be unix seconds'}};

  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + miles(pts[i - 1], pts[i]));
  // <=5 sample points evenly spaced by index; each hop uses the sample nearest its midpoint
  const nS = Math.min(MAX_WX, pts.length);
  const sIdx = [...new Set(Array.from({length: nS}, (_, i) => Math.round(i * (pts.length - 1) / Math.max(nS - 1, 1))))];
  const cells = sIdx.map(i => cell(pts[i]));
  const uc = [...new Set(cells.map(c => c.join(',')))].map(s => s.split(',').map(Number));

  const [el, wc] = await Promise.all([elevations(env, pts, f), weatherCells(env, uc, f)]);
  const wxByCell = Object.fromEntries(uc.map((c, i) => [c.join(','), wc[i]]));
  const wxOk = wc.some(Boolean);

  const hops = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const dist = cum[i + 1] - cum[i], mid = (cum[i] + cum[i + 1]) / 2;
    const net = el.ft[i] != null && el.ft[i + 1] != null ? el.ft[i + 1] - el.ft[i] : null;
    const h = {i, dist_mi: +dist.toFixed(2), climb_ft: net == null ? null : Math.round(Math.max(net, 0)), descent_ft: net == null ? null : Math.round(Math.max(-net, 0)),
      temp_f: null, wind_head_mph: null, precip: null};
    // nearest sample by distance along route
    let s = sIdx[0]; for (const x of sIdx) if (Math.abs(cum[x] - mid) < Math.abs(cum[s] - mid)) s = x;
    const w = wxByCell[cell(pts[s]).join(',')];
    if (w) {
      const a = atHour(w, dep + cum[s] / MODEL.SPEED_MPH * 3600);
      h.temp_f = Math.round(a.temp_f); h.wind_head_mph = +headComponent(bearing(pts[i], pts[i + 1]), a.wd, a.ws).toFixed(1); h.precip = a.pr >= MODEL.RAIN_MM;
      h._mm = a.pr;
    }
    h.factor = +factor({climb_ft: h.climb_ft || 0, descent_ft: h.descent_ft || 0, dist_mi: dist, temp_f: h.temp_f, wind_head_mph: h.wind_head_mph, precip_mm: h._mm}).toFixed(3);
    delete h._mm;
    hops.push(h);
  }
  const tot = hops.reduce((s, h) => s + h.dist_mi, 0) || 1;
  return {status: 200, body: {ok: true, hops, total_factor: +(hops.reduce((s, h) => s + h.factor * h.dist_mi, 0) / tot).toFixed(3),
    sources: {elevation: el.ok ? 'open-meteo' : 'partial', weather: wxOk ? 'open-meteo' : 'unavailable', speed_mph: MODEL.SPEED_MPH}, fetched_at: new Date(now).toISOString()}};
}
