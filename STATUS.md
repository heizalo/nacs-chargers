# STATUS
- v2 LIVE: https://heizalo.github.io/nacs-chargers/ map + route mode + stops + share. Head verified: live e2e (28 nearby/8 route/0 Tesla), edge cases (nonsense dest, same place, 438 mi route 26 chargers), phone 390px + car 1200px screenshots.
- Fleet API prep DONE by head: EC keypair ~/.secrets/tesla (private never leaves Mac); public key live at https://heizalo.github.io/.well-known/appspecific/com.tesla.3p.public-key.pem (repo heizalo/heizalo.github.io, .nojekyll, callback.html). 
- WAITING ON SOL: create Tesla developer app (spikes/tesla_fleet_setup_checklist.md step 4: Allowed Origin https://heizalo.github.io, redirect https://heizalo.github.io/callback.html, scopes openid offline_access vehicle_cmds), add card + $2 limit, send Client ID/Secret via secure channel; car test + iPhone share test (spikes/share_to_tesla.md).
- Next build after that: Cloudflare Worker send-to-car endpoint + bootstrap script; native iOS app (background tracking) queued.

## 2026-12-20 Send-to-car (Worker)
- Worker LIVE: https://tesla-send.heizalo.workers.dev (source worker/, KV TOKENS, secrets TESLA_CLIENT_ID/SECRET/VIN/API_PIN). `/health`, `POST /send {text}` + header `x-pin`. CORS only https://heizalo.github.io. workers.dev subdomain `heizalo` was registered on Sol's Cloudflare account for this.
- Page: purple 'Send to car' button on each charger row and trip stop; hidden unless localStorage.tesla_pin is set. Set via footer 'Car PIN' link (prompt; empty = clear). PIN is in ~/.secrets/tesla/pin.txt.
- Verified with curl: health 200, no pin 401, empty text 400, send 200 {ok:true,queued:true} x2, forced-expiry refresh path 200 and new refresh token persisted in KV, CORS ok for github.io only.
- WARNING: ~/.secrets/tesla/tokens.json and tesla/bootstrap.py `nav` are now STALE. The Worker owns the rotating single-use refresh token in KV; running bootstrap.py nav/refresh would break the Worker's chain (re-auth needed via authurl/exchange + `python3 worker/seed_kv.py`).
- SOL STILL TO TEST: enter PIN via footer 'Car PIN' on phone and in the car browser, tap 'Send to car', confirm the destination appears on the car screen. (Test sends so far were Lake Eola Park; queued:true/false returned by Tesla.)

## 2026-12-20 CCS toggle (Worker)
- Page has 'Also show CCS chargers' checkbox (default OFF, localStorage `show_ccs`). ON: drops `ev_connector_type=TESLA` in nearby + route requests, keeps sites with NACS (connectors.TESLA) or CCS (connectors.J1772COMBO, port_count>0) with NACS/CCS badges + per-plug ports/kW; CHAdeMO-only dropped; Tesla/Tesla Destination networks always dropped. Flipping re-queries immediately. OFF = unchanged. Tests: smoke OK/ROUTE OK/CCS OK; e2e nearby 30 off -> 38 on, 0 Tesla, 38 CCS badges. Screenshot evidence/app_ccs.png. Untested: car/iPhone, route mode with toggle live (code path shared).

## 2026-12-20 Apple-style redesign (Worker)
- app/index.html + app.js restyled: system font stack, #f5f5f7/white cards, one accent #0071e3, pill buttons >=44px, dark mode (prefers-color-scheme), Nearby/Route segmented control, 'Send to car' = dominant pill (when PIN set). CCS toggle on: NACS sites get red (#ff3b30) '✓ NACS ×n · kW' pill + red marker; CCS-only grey pill + grey marker. Card tap <-> marker highlight (accent).
- Carto tiles DO NOT WORK keyless: every rastertiles/voyager|dark_all|light_all tile now returns an 'API KEY REQUIRED' watermark. Code keeps the Carto layer behind `USE_CARTO=false` in initMap; OSM tiles used (dark mode = CSS invert filter). Needs a Carto key (or other provider) if Sol wants Voyager.
- Tests: smoke OK/ROUTE OK/CCS OK; cdp_test green locally. Evidence: evidence/redesign_{phone,car,dark}.png.

## 2026-12-20 Two-pane layout for car screen (Worker)
- >=900px (Tesla browser): left column 440px full-height own scroll (status, search, CCS toggle, cards; trip panel sticky at bottom), map fixed right (100vh, tiles OK). Wide CSS is compact so 3 cards fit at 1200x800. <900px phone layout unchanged. app.js: map.invalidateSize on resize/orientation; card tap always pans map to marker on wide. CSS class `wide2` on body.
- cdp_test.mjs gained a 1200x800 check (WIDE OK: map left>=list right, map h>=600, tiles>0, >=3 cards visible). Evidence: evidence/redesign_car.png, redesign_phone.png. Untested: real car (touch scroll, trip panel in route mode on wide).
