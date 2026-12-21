// Multi-stop navigation spike. Gated by the same PIN check as /send (done in index.js).
// body: {waypoints:["ChIJ...", ...]}            -> navigation_waypoints_request  (1 command)
//       {gps:[{lat,lon,order?}, ...<=3]}        -> navigation_gps_request, one command per point
// `cmd(name, jsonBody)` is supplied by index.js (token from KV, VIN stays in the Worker).
export async function handleWaypoints(b, cmd) {
  const out = [];
  if (Array.isArray(b.waypoints) && b.waypoints.length) {
    const ids = b.waypoints.map(String).map(s => s.trim()).filter(Boolean);
    if (ids.length < 1 || ids.length > 9 || ids.some(s => !/^[A-Za-z0-9_-]{10,200}$/.test(s.replace(/^refId:/, ''))))
      return {status: 400, body: {ok: false, error: '1-9 Google Place IDs required'}};
    const w = ids.map(s => s.startsWith('refId:') ? s : 'refId:' + s).join(',');
    const r = await cmd('navigation_waypoints_request', {waypoints: w});
    out.push({command: 'navigation_waypoints_request', status: r.status, body: r.body});
  } else if (Array.isArray(b.gps) && b.gps.length && b.gps.length <= 3) {
    for (let i = 0; i < b.gps.length; i++) {
      const p = b.gps[i], lat = Number(p.lat), lon = Number(p.lon);
      if (!isFinite(lat) || !isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180)
        return {status: 400, body: {ok: false, error: 'bad lat/lon', done: out}};
      const r = await cmd('navigation_gps_request', {lat, lon, order: Number.isInteger(p.order) ? p.order : i + 1});
      out.push({command: 'navigation_gps_request', i, status: r.status, body: r.body});
      if (r.status !== 200) break; // never loop on failure (408 offline etc.)
    }
  } else return {status: 400, body: {ok: false, error: 'waypoints[] or gps[<=3] required'}};
  return {status: 200, body: {ok: true, results: out}};
}
