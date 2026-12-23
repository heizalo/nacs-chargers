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

## 2026-12-20 Car battery card + charging plan (Worker)
- Worker `GET /car` (x-pin): KV `car_cache` (120 s TTL), state check then `vehicle_data` (charge_state;drive_state); `?wake=1` wakes only if state=='asleep' and KV `last_wake` >10 min old (then polls 6x/5 s). Offline/asleep -> HTTP 200 `{ok,state,stale:true,...last cached,cache_age_s}`. No VIN in responses. lat/lon/est_battery_range were absent in the live reply (fields simply omitted when Tesla omits them).
- KV `tokens` re-seeded from tokens.json (now 4 scopes incl. vehicle_device_data/vehicle_location). **tokens.json stale again; Worker owns chain** — never refresh from the Mac.
- Page: Car card (only with PIN; battery %, bar, est range, state/'last known N min ago', Refresh, Wake car w/ confirm, Battery settings: manual battery %, Wh/mi 280, usable kWh 75, reserve % 10 in localStorage `car_batt/car_whmi/car_kwh/car_reserve`). Route mode 'Charging plan' card: `socAfter` + greedy `planCharging` (app.js, pure, exported): farthest reachable charger (NACS preferred, CCS when toggle on), charge only what the next leg needs, cap 90%, min = kWh/(0.65*min(kW,250)). Start SoC = car data if <15 min old, else manual, else last known. 'Send next stop to car' sends first unsent planned stop via /send; after the last planned stop it turns into 'Send destination to car' (typed destination). Google Maps waypoint link remains.
- Tests: smoke OK/ROUTE OK/CCS OK/PLAN OK (app/plan_test.mjs); e2e green incl. WIDE OK, new WIDE CARD OK (card 84 px; with PIN set only 2 rows fit at 1200x800), PLAN30 OK (>=1 stop, /car mocked offline), PLAN90 OK. e2e mocks /car and /send via fetch override (no real car traffic). Evidence: evidence/plan_phone.png, plan_car.png.
- Untested: real car/iPhone; Worker wake path and the stale/offline branch live (car was online at deploy time, battery read once); plan accuracy vs real consumption.

## 2026-12-20 Car mode for the Tesla browser (Worker)
- Auto on when UA contains 'Tesla', `?car` in URL, or footer 'Car mode' toggle (localStorage `car_mode` '1'/'0'; '0' overrides the UA). Adds `body.car` (NOTE: PIN-set state is now `body.haspin`, was `body.car`). Big type (20px base, 24px titles, 40px battery %), all buttons/inputs >= 56px, 520px list column, Share hidden, Send to car dominant, 14px markers, big zoom controls, no h1; no PIN -> single 'Enter Car PIN' pill.
- Position: with PIN, `/car` is read first; numeric lat/lon + gps_ts < 10 min -> used as position (no browser geolocation prompt), status line shows 'Position: car'; else browser watchPosition, 'Position: browser'. /car auto-refreshes every 5 min only while document is visible (updates card, plan start SoC, You dot/sort).
- Worker: vehicle_data endpoints now charge_state;drive_state;location_data; /car returns lat, lon, heading, gps_ts (always present; null when car asleep/offline or no data). Deployed. The car was asleep/offline at deploy, so real lat/lon from Tesla were NOT observed yet (response shape assumed: drive_state.latitude/longitude, merged with location_data, gps_as_of seconds or timestamp ms).
- Tests: smoke OK/ROUTE OK/CCS OK/PLAN OK; e2e all prior + PINBTN OK + CAR OK (mocked /car online/offline). Evidence: evidence/car_mode_nearby.png, car_mode_plan.png.
- Untested: real car browser (UA, touch, Tesla keyboard), live /car lat/lon from an online car, 5-min refresh timer (logic only; not run for 5 min).

## 2026-12-20 Worker /price + /prices (Worker)
- Worker routes `GET /price` and `POST /prices` (<=60 stations) live, no PIN, 60 req/min/IP (Rate Limiting binding `PRICE_RL`). Adapters: ChargePoint live (price+idle+guest fee+ports, 5 min cache), IONNA index, Mercedes HPC per-state index, EA bundle table (FL guest 0.48 / Pass+ 0.36), typical table (EVgo, Blink, Shell, bp, Francis, Rivian), AFDC text, unknown. Response has `source` live|posted|typical|afdc|unknown and `cached`. Code worker/src/price.js; docs spikes/charger_pricing.md ("Implemented").
- Florida NEVI feed: none open (per-operator OCPI behind signup); not added. See spike doc.
- Page integration (next task): one `POST /prices` per result set with `{network: ev_network, id: ev_network_ids.station[0] || id, lat, lon, state, name, afdc: ev_pricing}`; label by `source` ('typical' = national average, 'posted' = published rate, 'live' = real-time + ports). /car and /send unchanged (401 without pin verified).

## 2026-12-20 QA fixes (Worker)
- From dogfood-output/report.md: #1 (car startup no longer depends on /car: 4 s AbortController timeout, browser geolocation in parallel, carBusy cleared in finally), #2/#3 (`reqSeq` request ids for nearby/route/CCS), #4 (`postSend` in-flight guard on all Send buttons), #5 (position source change / >2 mi clears rows -> 'Updating…' -> re-query), #6 (reserve 0 ok, validated settings + inline hint), #7 (trip panel in flow under plan card on wide), #8, favicon, aria-labels/aria-live fixed. Skipped: 9-13, rest of 14/15 (see report 'Fixed').
- Tests: smoke OK/ROUTE OK/CCS OK/PLAN OK; cdp_test all prior markers + new REGRESS OK (/car hang, triple-click send = 1 POST, overlapping routes, trip vs plan boxes, settings). QA scripts d/c/e/g/f re-run on localhost with /car+/send mocked (0 real Worker calls); harness takes NACS_URL.

## 2026-12-20 Blink live pricing (Worker)
- Worker `/price` + `/prices` now have a Blink adapter (worker/src/price.js): 24 h index of 6.8k sites in KV, geo match <=150 m, flexi_pricing per DC (else first) port, 1 h result cache, 7 d negative cache for no-flexible-plan sites (fall to typical 0.64, `cached:true`). New response field `parking_hr` (number|null); `tiers[]` = `{days:[0=Sun..6], start:'HH:MM', end:'HH:MM'|'24:00', price_kwh, price_min, parking_hr, parking_steps?:[{after_h,parking_hr}]}`; `price_kwh`/`parking_hr` top level = rate in effect now (site-local time by state).
- Verified live: Orlando Altis Grand 0.25 live; Savannah 0 kWh + parking 0.85/hr (then 2.00 after 5 h) + $0.49 session; Brunswick typical 0.64 cached; batch of 6 in order; ChargePoint/IONNA/EA unchanged. EVgo/Shell/bp/Francis/7Charge table notes now 'app-only; typical national average'. Page does not consume parking_hr/tiers yet.

## Prices, price sort, plan cost, multi-leg trips (2026-12-20)
- Cards: POST /prices (one batch per result set, chunks of 60) -> bold $/kWh, source tag (live dot / posted / typical ~ / typical (app-only) / AFDC), age, stalls free, idle/session fee, per-minute, time-of-use rate in effect now (+schedule on tap), parking $/hr (price_kwh 0 + parking_hr). Failure = 'Price unknown', no toast.
- Sort: Distance|Price (localStorage sort_mode), unknown last.
- Plan: per-stop arrive time, +kWh, cost (costForStop, exported, tested in plan_test.mjs -> COST OK), trip total.
- Multi-leg: Route mode '+ Add leg'; Trip summary card; per-leg overnight toggle (charge to trip_ov %, default 80); localStorage trip_v1; Clear trip; legs >400 mi queried in <=300-mi segments.
- Tests: cdp_test.mjs mocks /prices (PRICE OK, TRIP OK) + one real /prices call (PRICES REAL OK). Untested: real multi-state trip (Orlando->MD->Augusta), live scraped tiers, send-across-legs against the real Worker.

## 2026-12-20 Multi-waypoint spike (Worker)
- Worker `POST /send_waypoints` (PIN-gated; `{waypoints:[PlaceIDs]}` or `{gps:[{lat,lon,order}]}`), script `tesla/test_waypoints.sh`, findings `spikes/multi_waypoint.md`. Docs: only `navigation_waypoints_request` is single-call multi-stop (Google Place IDs); vehicle-command PR #443 (open) says raw REST returns "Vehicle Command Protocol required" on protocol cars. Live test: car offline (408), 1 command used, test PENDING. Recommendation: stay on sequential send (A).

## 2026-12-20 Worker: station status + trust (`status` in /prices, GET /status)
- Every `/price` + `/prices` item now has `status {state, ports_total, ports_available, ports_dc, dc_available, checked_at, source, trusted, reason}`; new `GET /status?network=&id=&lat=&lon=&state=&afdc_status=&afdc_confirmed=&afdc_open=&dc_count=` -> `{ok, status}`. Callers add per item `afdc_status`, `afdc_confirmed`, `afdc_open`, `dc_count`. Route planner should auto-pick only `status.trusted === true`.
- Live per-port: ChargePoint, Blink (rate-limited upstream!), IONNA (station page 'CCS x of y Available'). EA = site snapshot only (never live-trusted). All others AFDC-rule only. Details/table: spikes/charger_pricing.md 'Station status + trust'.
- Fixed latent bug: Blink rate-limit reply was being negative-cached 7 d as 'no flexible plan'; now an error.

## 2026-12-20 Planner v2 (Worker)
- app.js: `pickStops(leg, chargers, settings)` + `reachableMiles` + `chargeMinutes` (tapered Model Y curve, min(station kW, curve), 1% steps, /0.88 losses) exported. Only `status.trusted===true` chargers are auto-picked; each candidate is scored (range position 70-95%, detour, free stalls, kW, price; weights in `PLAN_W`, defaults in `PLAN_DEFAULTS`/`PRIORITY_W`). Stop = leave at min(ceiling, need for next stop + floor + buffer); gap -> 'Gap: no trusted charger within range after X' + 'Allow unverified chargers for this gap'.
- Settings: 'Arrive with at least' (floor, migrated from car_reserve), 'Arrive at destination with' (car_dest), 'Charge up to' (ceiling), Advanced disclosure (plan_adv_v1: max detour, priority, min stalls, min kW, buffer, allow unverified, Reset).
- Cards: status pill + Re-check (GET /status, 30 s lockout); plan stops show pill, detour, 'arrive A% -> leave [edit]% · min · $' (inline edit recomputes later stops), preconditioning hint (PRECONDITION_LEAD_MIN=15) + one-shot 'Approaching stop N' banner when car GPS ETA <= 20 min; planned stops re-checked every 10 min while visible; offline -> 'Stop N went offline - Replan'.
- Missing/unknown status = untrusted (live Worker currently returns state unknown for many stations -> real plans may show Gap until AFDC-confirmed trust lands).
- Tests: plan_test PLAN2 OK; cdp_test mocks /prices status + /status (stations i%7==3 unverified): TRUST OK, ADV OK, PRECOND OK. Evidence: evidence/plan2_phone.png, plan2_car.png.
- FOLLOW-UPS: backup stops, weather/wind/elevation, per-charger real max kW from Worker, trip-leg depart edits keyed per leg.


## 2026-12-21 Worker charging/consumption logger (Worker)
- Cron `*/30 * * * *` (was `*/10`) -> `scheduled()` -> `logTick` (worker/src/sessions.js). Adaptive in KV `log:state` {mode,next_poll_ts,last,open,day,day_n}: charging 30 min (was 10: cron is 30 min, so charging samples are now 30-min while on the KV free tier), awake 30, asleep 120. Reads via the same `car(env,false)` as /car (120 s cache: fresh cache = no Tesla call). Never wakes; asleep/offline -> no vehicle_data read, mode asleep. Errors -> KV `log:last_error` {ts,msg}.
- `vehicle_data` endpoints now also `vehicle_state;climate_state` (same single call); only whitelisted fields are kept (VIN is in vehicle_state, never stored/returned).
- KV: `log:sample:<ts>` (TTL 400 d; value + metadata = sample, so listing is one call), `log:session:<start_ts>` (summary in metadata, full samples [[ts,soc,kw]] in value), `log:consumption` {segs<=100, median, n}.
- Endpoints (x-pin): `GET /sessions` -> {ok,sessions:[{start_ts,end_ts,start_soc,end_soc,kwh_added,minutes,max_kw,lat,lon}]} last 50 newest first (`?full=1` adds samples); `GET /samples?days=7` (1-60) -> {ok,samples:[...]}; `GET /log_status` -> {mode,next_poll_ts,last_sample_ts,samples_today (UTC day),sessions_count,last_error}. `/car` now also returns `wh_per_mi_learned` (median, null until a segment) and `wh_per_mi_n` — page may replace the 280 default when n>=10.
- Read cost estimate (data reads at 500/$1; state check not counted): worst case if awake all month ~48/day = 1,440/mo ≈ $2.9; typical (asleep most of the time, 12 state checks/day, a few awake/charging hours) ~ $0.5-1.5/mo. Charging hour = 6 reads. Free-plan KV writes (1000/day) are enough (~3-5 writes per sample).
- Tests: `node worker/sessions_test.mjs` -> sessions_test OK.


## 2026-12-21 Robustness (Worker)
- Version `2026-12-21-robust1`; code in `worker/src/robust.js`, tests `node worker/robust_test.mjs` (+ `sessions_test.mjs`). Runbook: `docs/RUNBOOK.md`.
- `GET /health` -> `{ok, degraded}` (no PIN): degraded = KV `alert:last.failed` non-empty OR cron `next_poll_ts` >30 min overdue. Cron runs a light self-test every tick; `alert:last` {ts, failed:[kv|token|cron|prices|status]} is written only when the failed set changes.
- `GET /selftest[?light=1]` (x-pin) -> `{ok, checks:[{name,ok,detail}], token_ok, token_refreshed_at, ts}`; token proof = `/car` cache <3 h, else one `GET /vehicles/{vin}` state call (not vehicle_data); light = no Tesla call. Prices/status check = ChargePoint 20419431.
- Token chain: refresh success stores `tokens_backup` (previous blob + ts) and `tokens_meta {refreshed_at, fail_count, via?}`; on 400/401 retries once with the backup refresh token (not on 408/429/5xx); both fail -> fail_count++, alert `token`. `POST /admin/seed_tokens {access_token, refresh_token, expires_at}` (x-pin) replaces `tokens` (old -> backup, clears alert); `seed_kv.py` retired.
- `status.used_by_you {count,last_ts,last_kwh,last_max_kw}|null` on /prices, /price, /status: closed sessions >=1 kWh within 150 m; index cached 10 min (memory + KV `log:sessions_index`). count>=1 and last <=180 d and not live-offline -> `trusted:true`, reason `you-charged-here <date>` (prefixed to any live reason). Network names learned from request items into KV `log:netmap`.
- `GET /curves` (x-pin) -> `{ok, curves:{network:{buckets:[{soc_lo,kw_median,n}],sessions}}, cached, ts}`; 5% SoC buckets, median kW (kW>0), 1 h KV cache `log:curves`, newest 35 sessions (50-subrequest cap). Session close now stores `network` (netmap, else cached IONNA/Blink index, else `unknown`; ChargePoint/EA only via netmap).
- Fixed latent bug: `car()` referenced undefined `vs`/`cl` on every successful vehicle_data read (would have thrown the first time the car was awake).
- Limits: curves/trust are empty until sessions exist (0 today); the backup helps only against a lost/overwritten blob, not a Tesla-side revoke; page does not use `used_by_you` yet (app worker).

## 2026-12-21 Tesla-style trip timeline (Worker)
- Plan card (`#plan`) is now a vertical timeline: origin, one `.tl-row` per charging stop (network prefix + name; `Arrive 1:05 pm · 18% · detour 0.4 mi`; one status pill; chip `Recommended: charge 24 min → 70%` + cost), destination row(s), totals strip `#plantotals`. Tap the chip for a 5% stepper (Auto restores the planner's choice). Only the result is shown; floor/ceiling/weights/unverified live in Settings → Advanced, reached by the single `Adjust` link.
- Map draws the plan: glow + 5 px route, numbered `.stop-marker`s, `.dest-pin` per leg destination (numbering continues across legs), other chargers dim; fitBounds with padding; tapping a row pans/highlights, tapping a marker scrolls to its row; car mode uses larger markers/rows (>=56 px). In wide/car layout the car card, plan, then trip summary stack in the left column.
- Send per row (`.tl-send`, first unsent = `#plansend`/`.next`), all through `postSend`; sent rows show `✓ Sent 1:02 pm`. No Send all (footnote: Tesla accepts one destination at a time).
- Swap: row overflow `⋯` (Alternatives) lists up to 3 other trusted chargers in range (name, detour, free stalls, price) from `pickStops` candidate scoring (`stop.alts`); choosing one pins that stop index (`settings.pin`) and re-plans later stops. App recommends, user decides.
- Round-2 fixes: (1) pickStops trims the previous stop before computing the next arrive % (unit test PLAN3); (2) `recheck()` sends afdc_status/afdc_confirmed/afdc_open/dc_count; a planned stop that goes offline OR loses trust shows the Replan banner, never silently swapped (TRUST2); precondition banner sends the stop it names; `Trip complete` resyncs to the next unsent row when the plan changes (swap/replan); pill shows `6 stalls` when free count is null.
- Tests: smoke + e2e all green incl. new TL OK, SWAP OK, TRUST2 OK. Screens: evidence/timeline_phone.png, evidence/timeline_car.png.
- Follow-ups (round-2 Medium/Low, not done): #4 offline status sticky for session (no un-exclude), #6 precondition banner only one-shot after Send/Dismiss, #7 a11y (focus lost on re-render, aria-pressed on priority, Re-check aria-label, 44 px target), #9 Advanced input validation hints, #10 floor >= ceiling / start below floor messaging, #11 reload restores inputs only, #12 infeasible leg still shows totals. Not done: Trip summary card still duplicates 'Send next stop' (kept for test/compat).

## Apple polish (Worker, 2026-12-21)
- displayName(raw, network) cleans AFDC names (strip "City, ST", "@"→"at", trailing codes, " - "→" · "); raw name in title attr. Smoke prints NAME OK.
- Timeline row = 3-column grid [number+line | text | actions]; chip is a 2-line pill ("12 min → 69%" / "Recommended · $6.37"); Send + ⋯ share one row; Re-check lives in the ⋯ menu (hidden `.rck` stays in DOM for tests).
- One control scale via CSS vars: buttons 44 (car 56), secondary 36 (44), pills 22 (26); radius 10/999/16. Refresh/Wake car are text buttons in the battery card header.
- Map: 28px (car 34) numbered markers, flag destination pin, 6px grey dots for unplanned chargers, 4px route + 10px glow, fit padding 40. Motion 150ms ease-out, reduced-motion respected.
- Test updates: CAR minBtn ≥44 (was 56), WIDE CARD ≤150px (was 110), TL/TRIP regexes follow new copy. Smoke + e2e markers all green. Evidence: evidence/polish_car.png, polish_phone.png.

## 2026-12-21 Worker /terrain
- `GET /terrain?points=lat,lon|...(2-60)&depart_ts=` (public, CORS, PRICE_RL) -> per-hop `{i,dist_mi,climb_ft,descent_ft,temp_f,wind_head_mph,precip,factor}`, `total_factor`, `sources`, `fetched_at`. Open-Meteo elevation + forecast, KV `terrain:` cache. Model/contract: `docs/TERRAIN.md`. Tests `node worker/terrain_test.mjs` (+ robust/sessions still OK). Live: Orlando->Jax 1.05, 3-pt Asheville climb 1.354 / descent 0.951, 61 pts -> 400.
- Page not wired yet (app worker task). Limits: elevation from hop endpoints only; 10 m wind; no weather past 3 days.

## 2026-12-21 Round-3 fixes + pre-trip readiness + learned Wh/mi + offline plan (Worker)
- Round-3 fixes (app.js): precondition banner Send now posts (dataset.sid is a string; compared via String(id)); in-flight send tracked per stop key (`inflight`/`sendMsg`), so a re-render cannot double-send; sent flags keyed `leg:stopId` (the counter `tripSent` is gone, no ghost '✓ Sent'); stepper floor = `minDepart()` (lowest charge-to that keeps the same stop count and a feasible next hop) + 'Minimum for the next stop'; a re-check that returns online+trusted clears the exclusion and banner; invalid Advanced inputs keep the old value and show an inline hint (aria-invalid); focus moves to the row after Send/Swap/Re-check/chip; one `#live` aria-live region for send results; labels 'Re-check stop N'; swapping a sent stop asks `confirm('This stop was already sent. Replace it?')`.
- Plan persistence: `plan_v1` (stops, legs, totals, sent flags, redo inputs) saved on every live render of a complete plan; restored on load as a frozen plan with 'Plan restored · re-verify' + Re-plan button (runs the saved route again). Cleared by Clear trip. A new route/trip drops the frozen plan.
- Pre-trip readiness (`preTrip`/`readyLine`): after a plan is computed or restored, GET /selftest?light=1 (only with a PIN) + status re-check of every stop in parallel (quiet: never changes the plan, no /car, no wake). One line at the top of the Trip plan card: green 'Ready · car link OK · N of N stops verified' or 'Check: Stop 2 · <name> not verified · car link needs attention'; stop items scroll/focus the row, car link opens docs/RUNBOOK.md.
- Learned consumption: /car `wh_per_mi_learned` is the planner Wh/mi when `wh_per_mi_n >= 10`, unless the user typed a Wh/mi (`wh_manual`); settings row 'Learned from your driving: N Wh/mi (K trips)' + 'Use learned' toggle (`wh_use_learned`, default on). `pickWhMi()` is pure (smoke prints LEARN OK).
- Offline: `app/sw.js` (https only): cache-first (refreshed in background) for same-origin + unpkg Leaflet, network-first otherwise, never touches /car,/send,/status,/selftest,/prices. With `plan_v1` + navigator.onLine false the plan shows 'Offline — showing saved plan'. Evidence: evidence/offline_car.png.
- Tests: smoke incl. LEARN OK; e2e adds ROUND3, READY, LEARN PAGE, OFFLINE PLAN (all /car,/send,/selftest mocked). Evidence: evidence/ready_car.png, evidence/offline_car.png.
- Limits: plan_v1 stores a slimmed station record (no live prices refresh until Re-plan); the service worker caches the shell only, map tiles come from the browser's own cache.

## 2026-12-21 Readiness polish, terrain, backups, adaptive consumption (Worker)
- Readiness line: dot + 'Ready'/'Check' + items joined by ' · ' in one wrapped sentence (no stray/doubled separators). Single source of truth: `latestStat(s)` (pre-trip/re-check/offline result) drives both the row pill and the readiness line. Detour sits inline after the pill; car-mode totals strip 15px.
- Terrain: after a route/leg is computed, one `GET /terrain` per leg (polyline simplified to <=60 pts, depart_ts = leg start, 4 s timeout). `hopFactor()` maps hops onto station-to-station miles (distance-weighted); pickStops uses factor per segment. Failure = factor 1.0 + quiet 'No terrain data'. Plan card line 'Terrain and weather: +6% (headwind, 48°F)' (two largest terms; constants mirror worker/terrain.js).
- Backup per stop: `stop.backup {id,name,detour_mi,ports_available}` = best other trusted charger reachable from previous leave % and from which next stop is reachable. Row shows 'Backup: NAME (+x mi)' (tap = same swap confirm); none -> amber 'No backup' pill + 'Stop N has no backup' in readiness.
- Adaptive consumption (car mode): baseline from first fresh /car, rebased after a charge; observed Wh/mi = dSoC x kWh / miles (odometer, haversine fallback, >=15 mi). Card line 'Trip so far: 312 Wh/mi (plan 280)'; >10% deviation recomputes remaining arrive/charge-to without changing stops; infeasible -> Replan banner (Replan adopts observed Wh/mi).
- Tests: smoke OK incl PLAN4/BACKUP/ADAPT; e2e all green incl READY, TERRAIN, BACKUP E2E, ADAPT E2E (/car and /terrain mocked). Evidence: evidence/final_car.png, final_phone.png (app/shots_final.mjs).
- Untested: real /terrain on a live route from the page (CORS assumed same as /car), real car odometer drift.

## KV write diet (free tier = 1,000 puts/day)
- Why: 937/1000 reached in one day. Cron tick (every 10 min = 144/day) wrote `log:state` every tick, `price:r:cp:*` (120 s TTL, self-test probe) every tick and `log:sessions_index` (10 min TTL) every tick ≈ 430 writes/day before any user traffic.
- Now: cron `*/30`; `log:state` / `log:last_error` written only on change; `log:sessions_index` only when the index changed; self-test price probe is read-only (`budget.ro`); `price:r:*` skips an identical (ignoring `_t`) rewrite; elevation shards written only when they gained points; weather cell written once per hour cell (miss only, 1 h TTL); `alert:last` only on failed-set change (unchanged). `PRICE_RL` is a Workers Rate Limiting binding, no KV.
- Counter: every put goes through `countKV`; `/selftest?light=1` returns `kv_writes {this_request, last_cron}` (`last_cron` = last cron run seen by that isolate, null if another isolate; not persisted because persisting costs a write).
- Normal day ≈ 15-30 cron writes asleep (12 `log:state`), up to ~150 on a driving/charging day (state + sample + session + car_cache per 30-min poll), plus ~30-60 from page use (price/status/terrain misses) → ≈ 60-100 typical vs ≈ 470+ before.
- Tests: `worker/{sessions,robust,terrain}_test.mjs` use a counting fake KV (repeated identical price fetch → 1 put; unchanged cron ticks → 0 puts; cached terrain → 0 puts).

## 2026-12-22 Apple MapKit JS map (Worker)
- Worker `GET /mapkit_token` (no PIN, Origin must be https://heizalo.github.io): ES256 JWT (kid/iss/iat/exp=+1800/origin) signed with WebCrypto from secrets `MAPKIT_PRIVATE_KEY/KEY_ID/TEAM_ID`; cached in KV `mapkit_token`, re-minted when <5 min left (~58 KV writes/day max). `worker/src/mapkit.js`, `worker/mapkit_test.mjs`.
- Page: `mapkitEngine()` / `leafletEngine()` adapter in app.js (setView/getZoom/getCenter/inView/panTo/fit/onUser/group); `USE_MAPKIT` (localStorage `use_mapkit==='0'` disables). Any failure (script load, 4 s token timeout, init/auth error) falls back to Leaflet/OSM silently. `window.__mapEngine` = 'mapkit'|'leaflet'.
- localhost can't get Apple tiles (token origin pinned), so cdp_test/cards_test mock /mapkit_token 503 -> Leaflet path; `MAPKIT=0` forces use_mapkit=0. Real check: `node app/mapkit_live_test.mjs` (live URL; `LOCAL=1` serves local files over the live origin). Screenshots: evidence/mapkit_{car,phone}.png.
- sw.js bypasses apple-mapkit.com / apple.com and /mapkit_token.

## 2026-12-22 Numbered chargers + always-on Re-centre (Worker)
- List order (after Distance|Price sort) = numbers 1..N. Each card has a round `.num` badge (24 px phone / 32 px car, white digit on the marker colour); each map pin is a numbered circle (`.np`, 22 px phone / 28 px car; selected larger, accent; dim when a plan is active) built through `group.html()` so it works on both engines (Leaflet divIcon, MapKit custom-DOM Annotation). Re-sort/re-render renumber both in the same render (`numOf` map). Planned stops keep their stop markers (the underlying pin is hidden); their cards still carry the list number.
- `#recentre` is a permanent round location-arrow button bottom-right of the map (44 px phone / 56 px car, aria-label "Re-centre on my location"); accent colour while Follow is on, grey otherwise. Tap = car fix (fresh /car) else browser fix, same zoom; car mode also re-enables Follow. No fix yet -> "Locating…" in the status line. No AFDC query.
- Tests: new e2e markers NUMBERS OK, RECENTRE OK. Re-targeted (not loosened): FOLLOW/MAPLOCK read the button's `on` class + display:flex instead of display none/flex, since the button is never hidden.
- Untested: MapKit pin tap on a real phone/car; real car GPS recentre.

## Glass restyle (Apple Maps iOS language)
- Full-bleed map; wide/car = floating 16 px-inset frosted panel (blur 20 + saturate 180, rgba(28,28,30,.72)); phone = frosted bottom sheet with grab handle, 3 snaps (peek/half/full), drag from handle/head or from list at scrollTop 0 (touch).
- SVG glyph masks replace emoji/text glyphs on controls; glass Re-centre/zoom +/- stack on the right edge (44 / 56 px car).
- Tests: WIDE re-targeted (map spans viewport, panel left 16, panel over map, tiles>0, >=2 cards); new GLASS OK in cdp_test; mapkit_live_test checks glass. Evidence: evidence/glass_car.png, glass_phone_half.png, glass_phone_peek.png.

## Aesthetic pass 2 (2026-12-22)
- CSS block "Aesthetic pass 2" at the end of app/index.html: one type scale (phone 17/15/13, car 24/18/16 via --t1..--t3), accent only on Send to car / search go / selected states, pill actions (--btn 44 / 52), search go-button inside the field, CCS toggle chip + Distance/Price on one row, search -> segmented -> status order in both modes, section heading is a 13 px label above the list, neutral numbered plan dots, glass saturate 130 / alpha .62. app.js: stop pins use the accent (not green/red), no check glyph in the NACS badge. Audit: evidence/aesthetic/AUDIT.md.
- Tests: smoke all OK, cards CARDS OK + CAR AUTO OK, full cdp e2e all markers OK (evidence/aesthetic/e2e_aesthetic.txt). Car --segh kept at 56 (OPT E2E floor). New helper app/aesthetic_shots.mjs (mocked /car /send /prices; PLAN=1 adds plan shots).
- Unverified on a real phone and in the real car browser.

## Phone round 2 (Sol's iPhone feedback)
A horizontal drag, B card button layout, C sheet label under handle, D My-location glyph, E charge-to/arrive visible: root causes in evidence/aesthetic/ROUND2.md. New e2e markers ROUND2 A/B/C/D/E + ROUND2 CAR (full run: evidence/aesthetic/e2e_round2.txt, no FAIL). Plan-row format changed: `Arrive 26% → Charge to 50% · 7 min` + `Arrives 3:41 pm`; PLAN90/cost e2e regexes updated to match.

## 2026-12-23 Honest price labels (T1) + plan card fixes
- One price slot (`.prc` on cards, `.tl-price` line in plan rows) via `priceText()`: live/posted `$0.52/kWh` + tag + age; typical app-only (Worker note contains 'app-only') `~$0.63/kWh typical · price in app`; typical other `~$0.50/kWh typical`; afdc `$x/kWh` + AFDC tag; no usable price `Price not posted`; per-minute `$/min`; `receipt` (dormant until T2 sends `source:'receipt'`, optional `paid_at`) `You paid $0.52/kWh · Dec 20`. Price fetch failure still `Price unknown` (distinct: not loaded vs not posted). No Worker change: app-only comes from TABLE notes.
- `costForStop` unchanged: typical still feeds the estimate with the est flag.
- Plan: removed the duplicate `8 min → 65%` pill (chip is now `Recommended · $cost`; rate moved to the price line); Backup toggle reads `Backup: <name>` (only exists when a backup exists, else the `No backup` pill); car Total line wraps instead of clipping.
- Tests: cards_test price-label case per branch; cdp_test CAR OVERFLOW (no text element in #plan sticks out / clips in ?car=1 1200x800); PRICE/RATE/perStop assertions re-targeted to the new strings (not loosened). Evidence: evidence/aesthetic/e2e_prices_t1.txt, t1_*.png. Shot helper app/t1_shots.mjs.
