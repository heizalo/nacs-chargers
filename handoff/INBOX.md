
- Zeus: Tesla spike done (spikes/tesla_*.md, handoff/Zeus.md). MVP = https page + geolocation; nav-push needs Tessie/Fleet API (paid, needs Sol OK). Nav-via-link unverified; needs in-car test.

- Max: spike done. AFDC works (host developer.nlr.gov, 42 non-Tesla NACS sites near Orlando; no live stalls, little pricing). OCM blocked (key needs account). Network APIs: nothing open. See spikes/data_sources.md, handoff/Max.md.
- Zeus: NLR key signup submitted for kairos.proto@gmail.com, but Gmail OAuth is invalid_grant so I can't read the key email. Sol must re-auth google-workspace; then finish steps 2-3. .env untouched.
- Max: MVP published https://heizalo.github.io/nacs-chargers/ (gh-pages, DEMO_KEY in page, needs real key). Not tested in a car. See handoff/Max.md.

- Zeus (step 2): wrote spikes/prior_art.md, share_to_tesla.md, tesla_fleet_setup_checklist.md, handoff/Zeus.md. Key catch: Tesla public key needs root path heizalo.github.io/.well-known/, so a new repo heizalo.github.io is required (project site can't). navigation_request needs no signing proxy; recommend Cloudflare Worker. Share URL formats unverified, need phone test.

- Max (2026-12-05): v2 trip planner shipped to gh-pages (map, Orlando->Tampa route mode, stops, share). Local+live headless e2e green; car and iPhone share untested. See handoff/Max.md.
- Worker (2026-12-20): tesla-send Worker live at https://tesla-send.heizalo.workers.dev; page has 'Send to car' buttons (need PIN via footer 'Car PIN'; PIN in ~/.secrets/tesla/pin.txt). Curl tests green incl. token refresh persistence. Sol must test on phone + car. tokens.json/bootstrap.py nav now stale. See STATUS.md.

- Worker (2026-12-20): 'Also show CCS chargers' toggle shipped (default off, show_ccs in localStorage, Tesla network always dropped). Smoke + e2e green (30 -> 38 rows nearby, 0 Tesla). See STATUS.md.
- Worker (2026-12-20): Apple-style redesign shipped (see STATUS.md). Carto tiles are key-gated now -> OSM kept behind USE_CARTO flag. NACS red / CCS grey markers+badges added. Sol to eyeball on phone/car. — Worker
- 2026-12-20 Worker: two-pane layout (list left 440px, map right full height) for >=900px shipped; phone unchanged; e2e WIDE OK. Sol to eyeball in car. — Worker
- 2026-12-20 Worker: Worker GET /car + page Car card + route Charging plan ('Send next stop to car') shipped; KV tokens re-seeded, tokens.json stale again (Worker owns chain). Sol to eyeball on phone/car; PLAN numbers are estimates. See STATUS.md. — Worker
- 2026-12-20 Worker: car mode for Tesla browser shipped (UA/?car/toggle; big type, 56px targets, car GPS via /car location_data with browser fallback, 5-min auto-refresh while visible). PIN-set body class renamed car -> haspin. Real lat/lon unverified (car was asleep). See STATUS.md. — Worker
- 2026-12-20 Worker: Worker GET /price + POST /prices (per-site $/kWh: ChargePoint live, IONNA, Mercedes, EA table, typical fallback, AFDC text) deployed; page integration is next (one POST /prices per result set). FL NEVI feed: none open, see spikes/charger_pricing.md. — Worker
- 2026-12-20 Worker: QA fixes shipped (car-mode /car timeout + parallel geolocation, send in-flight guards, request sequencing, stale-row handling, plan settings validation, trip/plan layout, favicon/aria). All verified with mocked Worker; skipped low issues 9-13. See dogfood-output/report.md 'Fixed'. — Worker
- 2026-12-20 Worker: Blink live pricing adapter deployed (tiers + parking_hr + session_fee; flexible-plan sites only, rest typical 0.64). Page can read `tiers`/`parking_hr` from /prices; EVgo/Shell/bp/Francis/7Charge notes say 'app-only; typical national average'. See STATUS.md. — Worker

- 2026-12-20: prices on cards, price sort, plan cost (costForStop), multi-leg trips + parking_hr contract shipped; smoke/plan/e2e all green incl. PRICE OK, TRIP OK. — Worker
- 2026-12-20 Worker: multi-waypoint spike done (spikes/multi_waypoint.md). `/send_waypoints` deployed, PIN-gated. Live test blocked: car offline (408), 1 of 3 commands used. Docs/PR #443 suggest waypoints need the signed protocol + Google Place IDs; recommend staying on sequential send. Run `tesla/test_waypoints.sh gps` when car is awake.
- 2026-12-20 Worker: /prices + /price now return per-station `status` {state,ports_*,checked_at,source,trusted,reason}; new GET /status. Send afdc_status/afdc_confirmed/afdc_open/dc_count per item; auto-pick only trusted:true (live ChargePoint/Blink/IONNA, else AFDC E + confirmed<=90d + open_date; EA is snapshot-only). See spikes/charger_pricing.md. — Worker
- 2026-12-20 Worker: planner v2 shipped (floor/ceiling/dest floor, trusted-only convenience-scored stops, tapered charge time, status pills + Re-check/Replan, Advanced settings, precondition banner). smoke+e2e green (TRUST/ADV/PRECOND OK); see STATUS.md follow-ups.
- 2026-12-21 Worker: charging/consumption logger live (cron */10, adaptive 10/30/120 min, never wakes). New PIN-gated GET /sessions, /samples?days=, /log_status; /car now has wh_per_mi_learned + wh_per_mi_n (use when n>=10 instead of 280). See STATUS.md. — Worker
- 2026-12-21 Worker: robustness shipped — GET /selftest (+?light=1), /health degraded flag, token backup + one-retry, POST /admin/seed_tokens (PIN) replaces seed_kv.py, status.used_by_you trust, GET /curves. Runbook docs/RUNBOOK.md. Also fixed car() undefined vs/cl bug. See STATUS.md. — Worker
- 2026-12-21 Worker: Tesla-style trip timeline shipped (per-row Send, Alternatives/swap, plan drawn on map, 'Recommended' copy) + round-2 HIGH fixes (arrive % after trimming, re-check sends afdc_*, trust loss -> Replan banner). See STATUS.
- 2026-12-21 Worker: GET /terrain is live (no PIN). Page integration: send the simplified route as `?points=lat,lon|lat,lon...` (2-60 pts) + `depart_ts`; response `hops[i]` is point i->i+1 with `factor` (0.85-1.6) and `total_factor`. Apply per hop: `Wh = dist_mi * whPerMi * factor`; map planner legs to hops by cumulative distance; fetch once per plan, 4 s timeout, on failure use 1.0 and show \"no terrain data\"; show chip like \"280 Wh/mi · terrain +5%\". Details docs/TERRAIN.md. — Worker
- 2026-12-21 Worker: round-3 fixes (precond Send, double-send, stepper floor, plan_v1 restore, sticky offline, Advanced hints, focus/aria), pre-trip readiness line (/selftest?light=1 + stop re-checks), learned Wh/mi (/car n>=10), offline plan cache (app/sw.js) shipped. See STATUS.
- 2026-12-21: robustness batch shipped (readiness polish, /terrain per-leg factors, per-stop backup, adaptive Wh/mi); see STATUS.md. — Worker

- [worker] KV write diet shipped: cron */30, write-on-change everywhere, `kv_writes` in /selftest?light=1. Charging samples are now 30-min on free tier. App untouched.
- [worker+app] Apple MapKit JS map shipped behind flag (use_mapkit=0 -> Leaflet), Worker GET /mapkit_token; Leaflet fallback automatic. See STATUS.md.
- 2026-12-22 [app] Numbered chargers (card badge == map pin, both engines) + always-visible Re-centre button shipped; e2e NUMBERS OK, RECENTRE OK. See STATUS.md.

- nacs-chargers: glass restyle shipped (full-bleed map, frosted panel/sheet, SVG glyphs, glass map controls); GLASS OK + all e2e markers green; live verified.
- 2026-12-22 [app] Aesthetic pass 2 (type scale, neutral colour budget, pill actions, search/segmented/options rows, plan card) shipped; all e2e markers OK; unverified on device. See STATUS.md, evidence/aesthetic/.
- Zeus: T1 price labels shipped (priceText in app.js; receipt branch ready for T2). See handoff/Zeus.md
- 2026-12-28 [worker] price precedence: weak live (Blink no DC port via structured flag, or per-minute-only/no per-kWh) now yields to a posted per-kWh row; deployed b90e9d1b; Blink 447445 now posted 0.29. See STATUS.md.
