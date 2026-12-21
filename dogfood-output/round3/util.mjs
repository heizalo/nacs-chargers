// station synthesis along a real OSRM line (miles measured along the route)
const R = 3958.8, rad = x => x * Math.PI / 180;
export const hav = (a, b) => { const dl = rad(b[1] - a[1]), dn = rad(b[0] - a[0]); const h = Math.sin(dl / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dn / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h)); };
export function lineOf(body) { return JSON.parse(body).routes[0].geometry.coordinates; }
export function pointAt(line, mile) { let acc = 0; for (let i = 1; i < line.length; i++) { const d = hav(line[i - 1], line[i]); if (acc + d >= mile) { const t = (mile - acc) / (d || 1); return [line[i - 1][0] + t * (line[i][0] - line[i - 1][0]), line[i - 1][1] + t * (line[i][1] - line[i - 1][1])]; } acc += d; } return line[line.length - 1]; }
export function mk(id, line, mile, o = {}) {
  const [lon, lat0] = pointAt(line, mile), lat = lat0 + (o.off || 0) / 69; // north offset (approx; not exactly perpendicular)
  return { id, station_name: o.name || 'QA Station ' + id, ev_network: o.net || 'ChargePoint Network', street_address: id + ' Test Rd', city: 'Testville', state: 'GA', zip: '30000', latitude: lat, longitude: lon,
    distance: 0, status_code: 'E', date_last_confirmed: '2026-11-15', open_date: '2022-05-01', access_days_time: '24 hours daily', ev_dc_fast_num: o.ports || 4, ev_pricing: null,
    ev_connector_types: ['TESLA'], ev_charging_units: [{ connectors: { TESLA: { port_count: o.ports || 4, power_kw: o.kw || 150 } } }] };
}
export const afdcBody = list => ({ fuel_stations: list, total_results: list.length });
