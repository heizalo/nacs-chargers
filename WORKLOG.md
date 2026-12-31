# WORKLOG — nacs-chargers (NACS/CCS charger finder + send-to-car)

Root: /Users/sol/nacs-chargers   Index: /Users/sol/PROJECTS.md   Related: /Users/sol/HANDOFF-2026-12-28-nacs-prices.md, /Users/sol/HANDOFF-2026-12-26-nacs-chargers.md, STATUS.md, docs/RUNBOOK.md; skill nacs-charger-finder

## Goal
Pages app + Cloudflare Worker that finds non-Tesla chargers usable by a Tesla, plans trips, shows the most accurate real $/kWh per card (never Tesla Superchargers), and sends stops to the car. Prices update unattended; a new price network is a template, not a project.

## Resume here (keep current)
- State: app and Worker live (https://heizalo.github.io/nacs-chargers/, https://tesla-send.heizalo.workers.dev). Price sources live as of 2026-12-28: flo_map, ohio_nevi, ocm_export, DCFC Tracker (3,258 sites). Daily crons 05:10 and 05:40; per 12-28 handoff the 05:40 cron had not yet fired. Current state after 2026-12-28: unknown - see HANDOFF-2026-12-28-nacs-prices.md.
- Next step (2026-12-30 night, for a NEW CHAT): read this file top to bottom first. RULE: NOTHING DEPLOYS until Sol says (Cloudflare KV writes hit the 1,000/day limit on 12-30; resets 00:00 UTC = 19:00 EST). Floor is 20 % — never change. LIVE now (gh-pages + nacs-chargers.pages.dev): forced car two-pane, overflow fix, Resend, page auto re-target. MERGED ON MAIN, NOT DEPLOYED: leg lines, collapsed done stops, named 'Check: Stop N' tap-to-jump, compact Re-plan, Include CCS on plan card, destination-first auto-send, map-driven manual swap with popup ON the map; worker/: hands-free charge-done push hardening + replay test (b508df5), putIfChanged. STILL RUNNING / UNMERGED: worktree ../nacs-wt-sync branch wt-sync (plan sync car↔phone via PIN-gated GET/PUT /plan) — if the worker is gone, inspect `git -C ../nacs-wt-sync log`, run its tests, merge. OPEN REQUESTS (see checkboxes): ceiling 70 %, Wh/mi 320 (confirm with Sol), corridor chargers kept with restored plan (Stop 3 empty map), prices not loading (quota; slow loadPrices 30 s→3 min), receipts station match (0 matched), page sends `candidates` to /trip/start, RETARGET E2E ordering in cdp suite. MERGE PROCEDURE: `git merge wt-<x>`; app.js module.exports line conflicts → union of both name lists; then `unset PYTHONPATH; python3 app/test_smoke.py` (≥20 OK), `node app/cards_test.mjs` (CARDS OK), `pkill -f "[n]acs-chrome-force"; node app/force_wide_shots.mjs` (OVERFLOW OK ×5; needs `python3 -m http.server 8766` in app/), `for t in worker/*test*.mjs; do node $t; done`. DEPLOY (when Sol OKs): `cd worker && npx wrangler deploy`; copy app/{index.html,app.js,sw.js} → ~/nacs-chargers-ghpages, commit, push gh-pages; `mkdir -p $TMPDIR/nacs-pages && cp app/{index.html,app.js,sw.js,manifest.webmanifest} $TMPDIR/nacs-pages/ && cp -r ~/nacs-chargers-ghpages/icons $TMPDIR/nacs-pages/ && cd worker && npx wrangler pages deploy $TMPDIR/nacs-pages --project-name nacs-chargers --branch main --commit-dirty=true`; verify `curl -s https://nacs-chargers.pages.dev/app.js | grep -c swapCandidates`. Then live-test in the car: hands-free push after a charge, destination-first, map swap popup. Parallel work = one git worktree per worker (../nacs-wt-<name>), own http port/CDP port/Chrome profile; head merges.
- Blockers / needs Sol: car-side tests need Sol at the car (pair virtual key via https://tesla.com/_ak/heizalo.github.io, then `bash spikes/vcp_first_test.sh --status`, whole-trip test, trip-mode test; checklist in 12-26 handoff "Next to the car"). Revenue rail (Stripe Pro / affiliate / iOS wrapper) unpicked.

## Requests (from Sol, one checkbox per item)
- [ ] 2026-12-30 — charge ceiling default 80 → 70 % (charging curve: above 70 % is slow); floor STAYS 20 % (Sol, firm). Planner/Worker/trip reroute all read ceiling from settings (SET_DEF.car_ceil, planner `ceiling`, Worker trip 'charge to 80%' feasibility) — change the default everywhere, Sol can still set it in Settings
- [ ] 2026-12-30 — default Wh/mi 280 → 320 (telemetry: 318 actual) — ask/confirm; Sol has not answered
- [ ] 2026-12-30 — prices not loading in the car (evening 12-30; Sol: fine for today) — find cause (KV write quota? /prices error?) and fix
- [ ] 2026-12-30 — map shows no chargers near Stop 3 (photo): after reload the restored plan only draws the 50 saved 'nearby' stations around the car; the route-corridor chargers must be kept with the plan and drawn along the whole route (and swap mode must work on a restored plan)
- [ ] 2026-12-30 — map swap: the 'Use instead of Stop N?' card must be a popup ON THE MAP at the tapped pin (not in the left panel); the swap-mode pill bar too. Code only; deploy tomorrow
- [ ] 2026-12-30 — map-driven manual swap: tapping a planned stop number shows the other chargers within ~10 mi of it on the map (toggle: all around / within 10 mi of the stop); tapping one of those pins asks 'Use this instead of Stop N?' → swap, plan/percentages/addresses/next-stop all update (reuse doSwap). Manual only. Code only; deploy tomorrow
- [ ] 2026-12-30 — streamlined sending: once a destination is entered/planned (car mode, PIN set) the DESTINATION is sent to the Tesla first, in one go, automatically; each charger stop sent afterwards is just a stop (per-stop send unchanged). Code only; deploy tomorrow
- [x] 2026-12-30 — hands-free next stop: when telemetry shows charging ended (cable disconnected / no longer charging) the next charger is pushed to the Tesla automatically, no tap. Build + test on recorded telemetry; DO NOT DEPLOY until Sol says (Cloudflare credits near limit today; trip in progress)
- [x] 2026-12-30 — audit Worker Cloudflare usage (requests, KV writes, cron) and cut what is not needed; report what is near the free-tier limit
- [ ] 2026-12-30 — map: show the driving path stop-to-stop (1→2→3→4) clearly — leg-coloured route segments + a connector from the route to each off-route stop pin. PRIORITY: do first
- [ ] 2026-12-30 — 'Check: Stop N not reachable — replan' / 'x of y verified' must name the stop and jump to it on tap
- [ ] 2026-12-30 — 'Plan restored · re-verify' + Re-plan row: the Re-plan button is oversized/off-style — match the rest of the panel
- [ ] 2026-12-30 — receipts: verify paid $/kWh vs the app's prices in the background (tesla/receipts.py cron; nothing on screen)
- [ ] 2026-12-30 — plan state shared between car browser and phone (same car/PIN): plan, sent/done marks, settings follow the car via the Worker, newest wins, reload-safe
- [ ] 2026-12-30 — CCS toggle must sit ON the Trip plan card next to Fastest/Balanced/Cheapest (not buried in Adjust), so CCS chargers can be included when picking a different stop
- [ ] 2026-12-30 — reached stops collapse to one line in the plan (name + ✓ done, tap to expand); the next stop stays fully visible; survives reload
- [x] 2026-12-30 — a stop that was already sent must be resendable (Resend button; the car sometimes needs the push again)
- [ ] 2026-12-30 — car plan screen: add the CCS option inside the Trip plan card (Adjust) too
- [x] 2026-12-30 — car side panel: names/labels spill out of their boxes (photo) — fix text overflow
- [x] 2026-12-30 — analyse the car's telemetry log: actual Wh/mi vs the planner's assumption (car seems to use more than calculated); report findings
- [x] 2026-12-30 — use telemetry (actual battery drain) to re-estimate arrival %, and when the planned stop is no longer reachable above the floor, automatically re-target to the closest reachable charger instead of just warning (page car mode + Worker trip mode)
- [x] 2026-12-30 — split-screen car browser (half the Tesla screen): the map/route must fit inside the visible viewport beside the panel
- [x] 2026-12-30 — car screen: info/list covers the map in the Tesla browser; move it to a LEFT side panel with smaller text so the map stays visible (ponytail; phone layout unchanged; no working button/control changes). Awaiting Sol's in-car photos.
- [x] 2026-12-29 — every charger Atlanta → Maryland with accurate pricing (final: 33 sites, 32 real: 22 posted + 9 live + MOBY $/min; 1 app-only Chaevi)
- [x] 2026-12-29 — final pre-use verification (uses app tomorrow): crawlers, API price flow, Worker, page e2e
- [x] 2026-12-27 — real third-party $/kWh on every card, no Tesla Superchargers, run on its own (done: price-source framework + DCFC Tracker)
- [ ] 2026-12-27 — "a way to make our app profitable" (growth/revenue track; awaiting Sol's pick of rail, see 12-26 handoff GROWTH)
- [ ] 2026-12-26 — test whole-trip push and trip mode at the car (parked)

## Done
- 2026-12-30 — hands-free push proven by replay of real telemetry (worker/replay_test.mjs, 20 checks OK; fixes: early-unplug detection, 1-min polling while arrived/charging, replan_needed un-sticks, no push while replan_needed; b508df5) — NOT DEPLOYED (Sol: wait for tomorrow). CF audit: KV writes 658/1000 at 21:59 UTC, resets 00:00 UTC (19:00 EST); culprit = page loadPrices every 30 s + logger car_cache writes; proposals in session log.
- 2026-12-30 — DEPLOYED (gh-pages + Cloudflare mirror nacs-chargers.pages.dev): forced car two-pane below 900 px, map fit uses panel inset, narrow-panel overflow fix (ad67146, OVERFLOW OK 560–1200), Resend on sent stops, page auto re-target (223defe; RETARGET E2E OK alone, FAIL inside full suite = test-ordering, open), Worker trip reroute (e512c9d, deployed 8b0ac58f; page does not send `candidates` yet). Telemetry analysis: actual ~318 Wh/mi vs plan 280 (+14 %), pack ≈73.6 kWh OK. GitHub Pages stalled ~3 h today → Worker now allows origin nacs-chargers.pages.dev too (MapKit token cached per origin).
- 2026-12-30 — car photos showed the PHONE sheet in the Tesla browser (viewport < 900 px, even full-width): car mode now forces the two-pane layout below 900 px (`FORCE_WIDE` rewrites the inline stylesheet's media queries, `body.narrow` zooms the panel to ~44 vw), footer shows `screen W×H` so the car viewport can be read from a photo. `app/force_wide_shots.mjs` (FORCEWIDE OK at 800x600/1024/1200/phone). Commit 931de62, gh-pages a4292ce. Unverified in car; next photo → tune panel width/fonts.
- 2026-12-29 — ATL→MD corridor: walmart.py source (172 sites via AFDC text, abbb335); ChargePoint per-minute fees now shown as $/min tier instead of typical $/kWh (MOBY Atlanta $0.35/min+$0.99); Mercedes HPC '$0/kWh' placeholder treated as unpublished (was rendering $0); Mercedes state indexes pre-warmed GA/SC/NC/VA/MD/TN/AL/FL. Worker deployed, tests ok.
- 2026-12-29 — pre-use check. FIXED: all 4 price crons crashed today (rev_engineer_apks.py dropped into price_sources/ -> loader AttributeError); moved to spikes/apk_research/, loader skips modules without NAME. FIXED: pin.txt had leading newline -> watchdog false 401 alarm; file trimmed, watchdog trims. Re-ran all sources manually. Verified: /health ok, selftest light 6/6, /prices live MN 10 networks, smoke 15 markers, MAPKIT LIVE OK, live files == repo.
- 2026-12-20 — v2 map + route mode, Worker send-to-car, CCS toggle, redesign, two-pane car layout, car battery card + plan (STATUS.md; e2e markers green)
- 2026-12-26 — pricing ladder + 18 networks typical prices, gap logger, receipts via Mail, trip mode (worker/src/trip.js), VCP signer in Worker (unpaired) (12-26 handoff)
- 2026-12-27/28 — price-source framework tesla/price_sources/ + runner; flo_map 819 sites, ohio_nevi 16, ocm_export 107; crons installed (12-28 handoff; verified 12-27/28)
- 2026-12-28 — DCFC Tracker scraper, commit 665daff, Worker bc58fe95; head curl-verified EVgo/Red E/Francis/bp "Posted $x (DCFC Tracker)"

## Suggestions
- 2026-12-26 — daily SEO guides (network x state $/kWh) -> Search Console first — status: offered
- 2026-12-26 — testable-now list (PWA manifest, offline cache, post-trip summary, weekly receipts cron) — status: offered; see 12-26 handoff

## Decisions
- 2026-12-26 — automation is ADDITIVE: never remove manual controls unless Sol names them
- 2026-12-27 — Sol declined paid DCFC Tracker Pro; scrape free state pages (1 req/10 s, 1 pass/day, stop on 403/429). Redistribution risk if the app goes public/paid.
- 2026-12-28 — EVgo app GraphQL route dropped; closed routes (bot walls, Obscura/Crawl4AI/Firecrawl) listed in 12-28 handoff, do not redo

## Notes / commands
- Test price: curl -X POST $WORKER/prices with Origin header (Python urllib gets 403). Example in 12-28 handoff.
- Runner: tesla/price_sources.py --source NAME|all [--dry] [--post] [--limit N] [--probe]. Runbook: docs/RUNBOOK.md "Price sources".
- Rules: secrets only in ~/.secrets/tesla/; never print VIN/PIN/tokens; `unset PYTHONPATH`; commits prefixed `TASK:`; KV 1000 writes/day.
