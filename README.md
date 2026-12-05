# nacs-chargers
Single-page app: non-Tesla DC fast chargers with a Tesla (NACS) plug near you. Data: NREL/NLR AFDC.
Live: https://heizalo.github.io/nacs-chargers/  (served from the `gh-pages` branch, which holds only index.html + app.js copied from app/)
Not tested in a car.

## v2: trip planner
- Nearby mode (default): Leaflet map + list of non-Tesla NACS DC fast chargers within 50 mi.
- Route mode: type a destination (optional start; blank = GPS). OSRM public demo server routes it; AFDC `nearby-route.json` (3 mi corridor, simplified route as WKT, <=100 pts) returns chargers, listed in route order with miles from start / off route. Raw sample: `app/fixtures/afdc_route_sample.json`.
- Add stop -> Trip panel (route order), Google Maps link with waypoints, Apple Maps link to first stop, route redrawn via OSRM.
- Share (per card and whole trip) uses `navigator.share`; without it, shows address large + Google/Apple Maps links. Navigate unchanged.
- External: unpkg (Leaflet), OSM tiles, OSRM demo, Nominatim. Tests: `python3 app/test_smoke.py`, `node app/cdp_test.mjs [url]`.
- Untested: real Tesla browser, real iPhone share sheet.
