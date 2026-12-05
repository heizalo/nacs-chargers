# Max handoff — MVP app (self-reported, UNVERIFIED in a car)
- URL: https://heizalo.github.io/nacs-chargers/ (HTTP 200 via curl). Repo https://github.com/heizalo/nacs-chargers (public).
- Files: app/index.html, app/app.js, app/test_smoke.py, evidence/app_local.png, README.md.
- Publish: GitHub Pages from branch `gh-pages` (root). Pages only serves / or /docs, so gh-pages holds copies of app/index.html + app.js. To update: edit app/, copy both files onto gh-pages, commit, push (git push needs `-c "credential.helper=!gh auth git-credential"`).
- Key: app.js `const KEY` is **DEMO_KEY** (.env never appeared in 19+ min of polling). DEMO_KEY is ~10 req/hr shared, so the page will hit 429 quickly. To fix: put a real key in app.js KEY, push to gh-pages. The key is public in the page (accepted risk). test_smoke.py reads .env NREL_API_KEY, else DEMO_KEY.
- Known limits: AFDC dropped the `location` param (HTTP 422), so ZIP/city is geocoded in the browser via Nominatim (OSM, light-use policy) then lat/lon is sent to AFDC. "DC fast stalls" is ev_dc_fast_num = all DC stalls at the site, not NACS-only. No live availability; price mostly unknown. Navigate opens Google Maps in the same tab; whether the car does anything with it is untested. Geolocation in the car browser untested. test_smoke mirrors the JS filter in Python (not the same code); the 42-fixture (afdc_orlando.json) is already filtered, so also checked 78->42 on afdc_all.json. Local check used a separate headless Chrome (the browser tool was blocked by a Chrome profile lock), geolocation denied, ZIP 32801 -> 28 rows.

# Max — v2 trip planner (self-reported, NOT certified)
- Built: map, route mode, stops/trip panel, share + fallback (app/app.js, app/index.html). Fixtures: app/fixtures/afdc_route_sample.json, route_pts.json.
- nearby-route.json verified live: route=WKT lon-first, distance=3, same filters; 87-pt route -> 1971-char URL OK, 30 raw (Tesla included) -> 8 non-Tesla Orlando->Tampa.
- Python urllib fails TLS to OSRM (system python3.9); curl/node/browser fine.
- Tests: test_smoke.py (route math via node on app.js) and cdp_test.mjs (route, trip, share fallback, 390px/1200px screenshots in evidence/) pass locally and live.
- Unverified: real car browser, real iPhone share sheet, OSRM demo server uptime/rate limits, stops redraw visually.
- Deploy: copy app/index.html + app.js to gh-pages worktree.
