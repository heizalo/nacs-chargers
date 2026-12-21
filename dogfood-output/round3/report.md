# NACS finder — Round 3 dogfood: the new trip timeline

| | |
|---|---|
| **Target** | snapshot of `app/` taken at start → `/Users/sol/.hermes/cache/scratch/qa3_app_snapshot/` (HEAD `f8619d4dc2bfd9f88bde6e88ebff012275a8bd40`; `REV.txt` there) |
| **Harness** | round-2 headless-Chrome + CDP Fetch mocks (`lib3.mjs` = lib2 + network-level audit, `h3.mjs` helpers, profile prefix `qa2r-`, port 9666, snapshot served on :8768) |
| **Tesla spend** | **zero.** Every `tesla-send.heizalo.workers.dev` request (incl. preflights) was fulfilled by the mock; an independent `Network.requestWillBeSent` audit (`net_tesla_seen`) equalled the mocked count in every run (e.g. 9/9, 20/20, 42/42). 0 live /prices, 0 live /status, 0 live third-party fetches (free APIs served from `free_api_cache.json`; 2 page loads per run). |
| **Scenario files** | `s1_send`, `s2_swap`, `s3_trust`, `s3b_trust2`, `s4_stepper`, `s4b_car`, `s5_map_trip`, `s6_precond_a11y`, `s7_a11y`, `s8_focus`, `s9_2leg` (+ `d1–d3`, `e0` probes), each with `*_output.txt`; screenshots in `screenshots/` |
| **Changes to app** | none |

## Summary

| # | Sev | Area | Finding |
|---|---|---|---|
| 1 | **High** | Precondition | Banner's **"Send to car" never sends** (0 POSTs in 4/4 tries), then removes itself one-shot → user believes the stop was sent |
| 2 | Medium | Send | Double-send: tap Send, any re-render during the in-flight POST (row tap, 30 s timer, Re-check), tap the fresh button → **2 POSTs** for the same stop |
| 3 | Medium | Stepper | Lowering a stop's charge-to to the floor silently **truncates the plan** (stops 3-4 and the destination row/totals vanish) with a misleading "No verified charger within range after mile 278. Try Also show CCS" |
| 4 | Medium | A11y | Focus drops to `<body>` after every Send / chip / ± / ⋯ / swap (DOM rebuilt); send result not in a live region; `.tl-row` not focusable (tap-to-pan unreachable by keyboard); every Re-check button is just "Re-check" |
| 5 | Medium | Reload | After reload the plan is gone (mode = Nearby, from/to fields restored, "Clear trip" visible) with **no Re-plan affordance**; re-planning shows ghost "✓ Sent" (no time) on the first N stops from persisted `trip_v1.sent` |
| 6 | Medium | Status (R2 #4, still open) | Offline/unverified re-check result is sticky: after Replan **and** re-submitting the route with everything mocked online, the stop stays excluded. Only a page reload clears it |
| 7 | Low-Med | Settings (R2 #9, still open) | Invalid Advanced values (`-5`, `9999`, `abc`, kW `5000`, buffer `99`) silently snap back; `minStalls 2.5` accepted/stored |
| 8 | Low | Swap | Swapping a **sent** stop silently drops its ✓ (car still holds the old destination) with no warning; swapping back resurrects a stale ✓ |
| 9 | Low | Swap | Alternatives are ranked by score only and show no position: stop-1 list offers a charger at mile 38 (pick is mile 157) next to ones at 147/187; ⋯ is shown on every stop even with 0 alts; Esc does not close the panel |
| 10 | Low | Status | /status hang: Re-check button stays disabled with no timeout/feedback; /status 500: no feedback |
| 11 | Low | A11y | Stop-number dots white-on-blue 3.0:1 / white-on-red 3.55:1; phone-mode targets under 44 px (⋯ 44×34, Send 70×34, Re-check 82×32, Adjust 52×36) |
| 12 | Info | Coverage | 2nd-leg per-row Send **not exercised** (see "Not covered") |

### Top 5
1. **#1 Precondition "Send to car" is a no-op** — `app.js:779`: `x.dataset.sid === c.id`; `dataset.sid` is a string (line 671) and `c.id` is a number (AFDC ids; verified `typeof c.id === "number"`), so `find()` never matches, the click is silently skipped, and the banner is marked shown. Fix: `String(c.id)` (or compare `data-key`). The banner itself names the **right** stop and ETA (see #7 below), so this is the only thing broken, and it's the safety-critical moment (≤20 min out).
2. **#2 Double-send across re-render** — the in-flight guard lives on the old button node; the 30 s interval/row-tap/Re-check rebuilds the row and the new button is enabled.
3. **#3 Stepper floor can strand the route** with a wrong explanation; edited stop shows "charge 0 min → 22%" and everything after disappears.
4. **#6/#7 carried round-2 mediums** (sticky offline; silent Advanced validation).
5. **#4 Focus/keyboard** — nothing keeps focus after an action; `.tl-row` is a plain div.

## Findings with repro

### 1. [High] Precondition banner "Send to car" does nothing
Repro (`s6_precond_a11y.mjs`, `d2.mjs`): plan Atlanta, GA → Columbia, MD (dummy PIN, car mocked online) → mock car GPS 8 mi south of stop 3 → banner **"Stop 3 is about 12 min away. Send it to the car now."** [Send to car] [Dismiss] (`role=status`, first child of `#plan`). Tap Send to car → banner disappears, **POSTs +0**, row 3 still unsent. Same for stop 1 (4 min), stop 2 (12 min), stop 4 (12 min): 4/4 no-op. Banner is one-shot (`precondShown`), so it won't come back. Screenshots `Q1-precond-stop3.png`, `Q2-after-precond-send.png`.
Note: the car's battery from /car re-plans the route (42% in the default mock), so place the car relative to the *post-refresh* plan — the banner's stop numbering was correct in every case I checked.

### 2. [Medium] Double-tap guard doesn't survive re-render
Repro (`s1_send` step 1f): slow-mock /send (6 s), tap `#plansend`, 0.6 s later tap a row (re-render), tap the new Send → **POSTs +2** (same stop). Same-tick triple tap → exactly 1 POST (guard OK within one node's lifetime). Persist an in-flight set keyed by stop key and honour it when rebuilding the button.

### 3. [Medium] Stepper floor strands the trip
Repro (`s4_stepper`): open stop 2 chip, press − until it stops (22% = arrival %). Result: only stops 1-2 remain, totals line and destination row disappear, red gap text blames the charger search. Screenshot `P1-stop2-min.png`. Stepping stop 1 down to 35% instead yields 5 stops (fine). Suggest: disable − when the next hop becomes infeasible, or word the gap as "charging to 22% can't reach the next charger".

### 4. [Medium] Accessibility
Tested with real mouse events (`s8_focus.mjs`): after Send / chip / + / ⋯ / swap option, `document.activeElement` is `BODY` every time; the scroll position is kept (good). `.sendst` is a bare span (no `aria-live`); only precondition `status` and offline `alert` banners are announced; neither banner takes focus. `.tl-row` is a `div` without tabindex/role, so tap-row-to-pan has no keyboard path. Good: Send buttons have specific `aria-label`s ("Send Henderson, NC to car"), ⋯ has `aria-label`+`aria-expanded`, stepper buttons labelled, chip has `aria-expanded`. Re-check buttons repeat "Re-check" with no stop name. Text contrast (computed): body 15.6:1, sub/⋯ 5.9:1, Send/Re-check blue 5.6:1, Send(next) 6.96:1, sent/online green 8.4:1; only stop dots are weak (#11).

### 5. [Medium] Reload
`s5_map_trip` step reload: `#plan`/`#tripsum` hidden, `mode = nearby`, "27 non-Tesla NACS fast chargers within 50 mi" list, from/to/leg inputs restored from `trip_v1`, "Clear trip" visible, **no banner/button offering to re-plan**, markers 0 (`M5-after-reload.png`). Re-submitting the same trip then shows `✓ Sent` (no timestamp) on rows 1-4 purely from `trip_v1.sent = 4` (`sentAt` is empty) even though nothing was sent in this session and the plan could differ (`M6-resubmit-sent-ghost.png`). Either persist the plan (and re-validate) or show "Re-plan trip" and clear/validate the sent counter.

### 6. [Medium, carried R2 #4] Sticky offline/unverified
`s3_trust` d-sticky: Re-check stop 1 offline → Replan (plan swaps stop) → mock everything online → re-submit route: `excluded = []` but `statMap` still holds `offline`/`unknown` for those ids and the plan still omits them (`T4-after-resubmit.png`). `s3b` sticky-reload: after a page reload the original stop returns. No way to un-exclude in the UI.

### 7. [Low-Med, carried R2 #9] Advanced validation still silent
`s7_a11y` adv: `-5`/`9999`/`abc` (detour), kW `5000`, buffer `99` → field snaps back, no message, `aria-invalid` null. `minStalls 2.5` stored as 2.5. (`A2-adv-invalid.png`.)

### 8-11 Low
- **Swap of a sent stop** (`s2_swap`): sent 1+2, swapped stop 1 → row 1 becomes unsent, row 2 keeps ✓, no warning that the car still has the old destination; re-swap back to the original shows "✓ Sent 2:07 am" again.
- **Alternatives** (`s2_swap`, all ids/miles dumped): stop-1 alts = Gaffney (mile 187, 6 free), Target Greenville (147, 0 free), Walmart (37.8, 1 free) vs pick at 157; stop-2 alts at 262/221/253; stops 3-4 have none; stop 5 two. Panel shows detour/free/price only — no mile or "earlier/later". Esc leaves the panel open.
- **/status failure modes** (`s3_trust` g-fail): 500 → no banner, console error only; 8 s hang → Re-check disabled throughout.
- Contrast/targets as in #11 above.

## What's solid (verified)
- **Per-row Send (`s1_send`, `s5_map_trip`)**: exactly 1 POST per tap; payload is `{"text": "<name>, <street>, <city>, <ST> <zip>"}` of **that row** (stop 1, 4, 2, 3 tapped in that order → matching payloads); destination row sends `"Columbia, MD"` (text only — no lat/lon in the payload). Sent state (✓ Sent hh:mm) persists across re-render, row taps and the 30 s interval. "Next unsent" highlight (`#plansend`, blue) moves to the first unsent row, including out-of-order sends. 401 → "Wrong PIN", not marked sent, retry succeeds. Sent rows have no Send button. Trip-summary button and row buttons agree on the "Next:" stop.
- **PLAN3 end-to-end (`s2`, `s4`, `s4b`)**: for the base plan, after 3 swaps, and after every stepper edit tested (up to 100%, down to floor, Auto), `stop[n].arrive == stop[n-1].chargeTo − hop consumption` within 1% for every stop (actual diffs < 0.01).
- **Swap**: ≤3 alts, all `trusted`, all ahead of the previous stop and within reach, later stops recomputed, markers renumber 1..N with matching tooltips, `swaps` map keyed leg:idx, later swaps dropped after an earlier swap.
- **Trust loss (`s3`, `s3b`)**: Re-check → untrusted ⇒ banner "Stop 2 is no longer verified — Replan" (`role=alert`, first child), plan NOT silently changed, row pill "Unverified"; offline ⇒ "went offline"; mixed ⇒ "Stop 1, Stop 3 need attention"; Replan excludes exactly that stop (`excluded=[470688]`, Concord substituted, other stops unchanged); flap-back online before Replan clears the banner entry by entry (`s3b`); auto re-check (tick shortened to 3 s) now raises the banner instead of silently re-planning (R2 #3 fixed); status request carries `afdc_*`/`dc_count` fields (R2 #3 fixed).
- **Stepper**: bounds hold (floor = arrival %, ceiling 100%, + at 100 is a no-op), Auto restores, downstream stops/arrive %/totals/arrival time update, survives re-render + 31 s timer, cleared on re-submit, reset on reload (plan gone anyway). Car mode (1200×800 `car`): **all** buttons ≥ 56 px high (Send 72×56, ⋯ 67×56, −/+ 60×56, Auto 89×56, options 392×56, Re-check 133×56).
- **Map (`s5`)**: numbered markers == stops (4/4, 5/5) + one destination pin; tap row → map centre exactly on that stop (diff 0.0000°), zoom 5→12, marker highlighted, tap marker selects row, tap destination row pans to destination; **Clear trip** → planLayer 0, `.stop-marker` 0, `.dest-pin` 0, `trip_v1` removed, planIds 0. Leaks: 16 plans + 70 re-renders, forced GC: heap 5.2→5.4 MB, DOM nodes 1367→1359, JS listeners 328→326, Leaflet layers constant at 38 (un-GC'd numbers fluctuate 5-22 MB; not a leak).
- **Precondition banner (`s6`)**: appears only when GPS ETA ≤ 20 min, names the correct stop and a plausible ETA (8 mi ⇒ "12 min" at 52 mph × 1.25), one-shot, Dismiss works, `role=status`. (Its Send button is broken — #1.)
- Zero console/page errors in all runs except the expected 401/500 mock responses.

## Not covered / caveats
- **Second-leg per-row Send** (and multi-leg out-of-order sends): the cached free-API data makes every leg 2 I could plan (Columbia→Augusta, Augusta→Orlando) "no feasible plan" with 0 stops, so only leg-1 rows (4 stops + destination) and leg-2's destination row were exercised (`s5_map_trip`, `s9_2leg`). Key scheme is `${leg}:${id}` in code (`app.js:730`) — looks right but unproven. Needs a recorded NREL cache for a feasible 2nd leg.
- One unexplained oddity: in `s2_swap` the swap-click on stop 2's alternatives was ignored (`swaps` unchanged) in two identical runs, while `d1.mjs` and `d3.mjs` (same clicks, plan sent beforehand) succeeded. Differences are in my scripted sequence (extra probes/screenshots, panel open while sending); I could not isolate a product cause — treat as unconfirmed.
- Real Tesla /send behaviour, /status live data and car GPS are mocked; the ETA used for the banner is computed from my mocked GPS.
- Harness note: `pkill -f qa2r-` from a shell whose command line contains that string kills the shell itself; `run.sh` already does the cleanup.
