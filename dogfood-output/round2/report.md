# Dogfood Report: NACS Charger Finder — Planner v2 (Round 2)

| Field | Value |
|---|---|
| **Date** | 2026-12-21 |
| **App under test** | snapshot of `app/` at git `4b342734471990c078194030a0a421fbc6426a0f` (+ uncommitted working tree at start), copied to `~/.hermes/cache/scratch/qa_app_snapshot/`, served on `http://localhost:8767/` |
| **Harness** | headless Chrome + CDP Fetch (`lib2.mjs`); every request to `tesla-send.heizalo.workers.dev` (`/car /send /prices /status`, incl. OPTIONS) is fulfilled from a mock — no pass-through path exists |
| **Scope** | pickStops logic, trust/gap, multi-leg trip, status/Re-check/Replan, Advanced settings, car-mode precondition banner, round-1 regressions, a11y |
| **App changes** | none (report-only) |

## Budget / safety confirmation
- **Tesla spend: 0.** Harness counters: `/send` POSTs seen = only mocked ones (e.g. 13 in the send-sequence run, all fulfilled by the mock); no `/car` or `/send` request reached the network.
- Live Worker: 3 read-only curls (`/prices` ×1, `/status` ×2) to learn response shapes (`live_*_shape.txt`). ≤ 15 allowed.
- Free APIs: AFDC/Nominatim/OSRM fetched from node once and cached (`free_api_cache.json`); ≈ 12 live fetches, 15 page loads total (≤ 40). Route submits ≥ 2 s apart.

## Executive summary
**2 High, 5 Medium, 6 Low.** The two Highs are logic bugs that make the plan numbers wrong in ordinary use (every multi-stop plan; every manual or 10-minute auto Re-check of an AFDC-only stop). No NaN/Infinity/negative values reach the UI from realistic inputs, no console errors, no duplicate stops, stops always in route order, nothing leaked to the Tesla host.

| Severity | Count |
|---|---|
| Critical | 0 |
| High | 2 |
| Medium | 5 |
| Low | 6 |

## Issues Summary Table
| # | Sev | Area | Title |
|---|---|---|---|
| 1 | High | pickStops | Stop *k+1* "arrive %" assumes stop *k* charged to the **ceiling**, but stop *k* is later trimmed to "just enough" → arrive %, charge min, kWh, $, and ETAs wrong for every stop after the first |
| 2 | High | Status | Re-check (manual + 10-min auto) sends no `afdc_*` params → Worker answers `trusted:false` for AFDC-only stops → stop silently dropped/swapped, no banner |
| 3 | Medium | Precondition | Banner "Approaching stop 2" → "Send to car" posts **stop 1** (next unsent), not the approached stop |
| 4 | Medium | Status | An "offline" re-check result is sticky for the session (`statMap`), overrides fresh `/prices` "online"; excluded set is dropped on re-plan but the stop stays out; no way to un-exclude |
| 5 | Medium | Trip | `sent` counter persists: after completing all sends, Reload/re-plan shows "Trip complete" and no Send button; after a re-plan the stale index applies to a different plan |
| 6 | Medium | Precondition | Banner is "one-shot" only after Send/Dismiss; it vanishes when the car moves away and re-appears on return |
| 7 | Medium | a11y | Re-check/Replan re-render drops keyboard focus to `<body>`; priority buttons have no `aria-pressed`; N identical "Re-check" buttons |
| 8 | Low | Pills | `online · null/6 free` when `ports_available` is null but `ports_total` > 0 |
| 9 | Low | Settings | Advanced inputs reject invalid values silently (no hint, unlike battery settings); `minStalls` accepts 2.5 |
| 10 | Low | Settings | floor ≥ ceiling accepted; Gap message doesn't say why ("floor 90%, ceiling 80%"); start SoC below floor not called out |
| 11 | Low | Trip | Reload restores inputs only; plan/summary blank until re-submit |
| 12 | Low | Trip | Infeasible leg still shows arrival time + totals counting stops; no hint "try overnight charge" |
| 13 | Low | pickStops | Infeasible plans can list stops with `chargeTo < arrive` / NaN depart override (pure-logic only) |

## Issues

### Issue #1 — Arrival SoC at stops 2..n is computed from the ceiling, not from the trimmed charge target [High]
**Where:** `pickStops` loop (`app.js` ~L146-162): `soc = dep` where `dep = ceiling`, then the *next* iteration computes `arrive = soc - cons(...)`; only afterwards `fin(last, pick.mile)` lowers `last.chargeTo` to `floor + buffer + cons(next leg)`.
**Effect:** with defaults (ceiling 80, floor 20, buffer 2) the card says *arrive 35% → leave 67%* but the car really leaves at 67% and arrives at ~22%. Charge minutes / kWh / $ for stops 2..n are computed from the wrong (too high) arrive %, so they're ~35-45% too small; ETAs drift (~7 min per stop). Stop 1 is always right.
**Repro (pure logic, no browser):** `node p1b_pickstops.mjs` probe K, 620 mi, soc 80, chargers every 90 mi: `stop3 arrive 46.4 … | true arrive = 22.0`. UI: `s1_planner_ui.mjs` F-multistop → stop 2 "arrive 35% → leave 67% · 13 min · +24 kWh" but 67% − (≈130 mi × 0.373) ≈ 19-22%.
Unverified path (`p1c_unverified_gap.mjs`): stops 2-5 each show *arrive 50.1%, +1.3 kWh, 0.6 min*; true arrival 22.0% → real need ≈ +22 kWh / ~13 min each (≈ 20× too small).
**Screenshots:** `screenshots/F-multistop.png`, `screenshots/A2-allow-unverified.png`, `screenshots/R1-plan-afdc-trusted.png` (arrive 35/31/28/33 each).
**Suggested fix:** call `fin(last, pick.mile)` first, then `arrive = last.chargeTo - cons(...)`; add a unit test asserting `arrive_{k+1} === chargeTo_k - cons(Δmile)` (p1b K is a ready-made check).

### Issue #2 — Re-check downgrades AFDC-confirmed stops to "unverified" and silently re-plans [High]
**Where:** `recheck()` (`app.js` ~L627) sends only `network,id,lat,lon`. The Worker's `/status` needs `afdc_status/afdc_confirmed/afdc_open/dc_count` to return `trusted:true` for stations without a live source. Live check: `GET /status?network=Electrify America&id=&lat=..&lon=..` → `trusted:false, "no live source for ea; no afdc fields"`; same call with `afdc_*` → `trusted:true, "afdc-confirmed …"` (`live_status_shape.txt`, `live_status_with_afdc.txt`).
**Effect:** `statMap.set(id, untrusted)` → `isTrusted` false → planner drops it. `recheckPlanned()` re-checks **every planned stop every 10 min while the tab is visible**, so a mid-trip plan can mutate with no banner (banner only fires for `offline`).
**Repro:** `s3_status_settings_car.mjs` step `recheck-afdc`: plan has *1. Target Greenville #T1182 (AFDC confirmed)*; click Re-check on stop 1 → plan now *1. Greer, SC Rechargery Relay*; no banner, stop 1's old pill gone.
**Screenshots:** `screenshots/R1-plan-afdc-trusted.png` → `screenshots/R2-recheck-afdc-downgrade.png`.
**Suggested fix:** pass the same `afdc_*` + `dc_count` fields (reuse `priceQuery(s)`) in `recheck`; and treat any trusted→untrusted flip of a planned stop like "went offline" (banner + Replan) instead of silent re-plan.

### Issue #3 — Precondition banner for stop N sends stop 1 [Medium]
Car mocked 6 mi from stop 2 with nothing sent yet → banner "Approaching stop 2 (~9 min) — Send to car now"; clicking **Send to car** POSTs `Target Greenville #T1182, …` (stop 1, `sentN === 0`). Log: `s3_status_settings_car_output.txt` "SENT on banner click". Screenshot `screenshots/R10-precond-stop2.png`. Fix: banner click should send `c` (the stop it names) or the text should say "Send next (stop 1)".

### Issue #4 — Offline status is sticky; no way back [Medium]
After a stop is re-checked offline → Replan, `statMap` keeps `offline` for the session. Re-submitting the same route clears `excluded` but the stop is still out (`statMap has offline entries: ["470688:offline"]`), even after `/prices` is mocked to say online again (price cache expiry forced). There's no "excluded stops" list/undo. Screenshots `R4-offline-banner.png`, `R5-after-replan.png`, `R12-statmap-sticky.png`. Fix: let `/prices` status newer than the `statMap` entry win, or expire `statMap` entries after N min; show "Excluded: X (undo)".
Works fine: one offline → banner "Stop 2 went offline — Replan" (`role=alert`); two at once → single banner "Stop 1, Stop 2 went offline — Replan" (`R6-two-offline.png`); stop flapping back online before Replan → banner clears.

### Issue #5 — `trip_v1.sent` persists past completion and across re-plans [Medium]
13 sends through 3 legs worked in correct order (leg1 stops → "Send destination" Columbia → leg2 … → Orlando → "Trip complete"). But `trip_v1.sent=13` stays: after reload + re-submit, `tripsend` label is "Trip complete" with a fresh plan; there's no "restart sends". Also re-planning with different stops (e.g. after Replan) keeps the old index. Screenshots `M4-send-sequence.png`, `M5-after-reload.png`. Fix: reset `sent` when the stop list changes (key on stop ids) and offer "Start over".

### Issue #6 — Precondition banner not truly one-shot [Medium]
Banner appears at ETA ≈ 17 min, stays through re-renders (ETA 16 → still one banner), disappears when the car "moves away" (ETA 58), re-appears when it returns (ETA 12) because `precondShown` is only filled on Send/Dismiss. Possibly intended; spec says one-shot. Log lines in `s3_status_settings_car_output.txt` `[precond]`. Screenshot `R9-precond-banner.png`.
OK: stale GPS (11 min), `gps_ts` as string, null GPS → no banner, `etaToStop` returns null.

### Issue #7 — Accessibility of new controls [Medium]
- Re-check click re-renders the plan: `document.activeElement` goes from `.rck` to `BODY` (keyboard users lose place).
- `#adv_priority` is a `role=group` with 3 buttons, none with `aria-pressed` (selection is colour/class only).
- Every stop has a button named just "Re-check" (no `aria-label` with stop name); status pills have no role/aria; tap targets 82×32 (< 44) for Re-check.
- Contrast is fine: pill/online 8.4:1, Re-check 5.6:1, meta 5.9:1 (`A11Y` line in `s4_regress_a11y_output.txt`). Not measured: `.spill.afdc/.unv/.off` and `.gap` (not on screen in that state).
Screenshot `R13-a11y-plan.png`.

### Issue #8 — `online · null/6 free` [Low]
`pillInfo` prints `${ports_available}/${ports_total}` when only `ports_total>0`; mocking `ports_available:null` shows "null/6 free" (`s1_planner_ui_output.txt` H-ports0). Real Worker probably never emits it, but cheap to guard. `ports_available:0` renders "0/6 free" correctly and is still planned (not excluded) — only a score tie-breaker.

### Issue #9 — Advanced field validation is silent [Low]
`adv_maxDetour` −1 / 99 / "abc" / "", `adv_minKw` 5000, `adv_buffer` 51 are reverted to the stored value with no hint (battery fields show `#hint_<id>`). `minStalls` 2.5 stored. Screenshot `R7-advanced-persisted.png`.

### Issue #10 — Contradictory settings give an unhelpful Gap [Low]
floor 90 / ceiling 80 accepted; plan says "Gap: no trusted charger within range after the start (~90% there, floor 90%, ceiling 80%)". Start 15% (below floor 20) says the same. Better: explicit "floor ≥ ceiling" / "you start below your floor" message. Screenshots `E-floor90.png`, `D-batt15.png`, `R8-settings-invalid.png`.

### Issue #11 — Reload restores trip inputs, not the plan [Low]
`trip_v1` restores 4 input values and the Clear button, but `#tripsum`/`#plan` stay empty until Plan is pressed again (`M5-after-reload.png`). Clear trip works fully (storage key removed, legs gone, inputs empty even after reload; `M6-after-clear.png`).

### Issue #12 — Infeasible leg still prints ETA/totals [Low]
Atlanta→Columbia→Augusta→Orlando with default (no overnight): leg 2 "0 stops · arrive ~1:46 am · no feasible plan", leg 3 "not planned", totals line "4 charge stops". Overnight toggle fixes it (leg 2 → 4 stops, leg 3 → 2 stops; ovpct 100 lowers kWh/$). Add a hint "start leg 2 below range — try Overnight in Columbia". Screenshots `M1-trip3-initial.png`, `M2-overnight-both.png`.

### Issue #13 — Pure-logic edge cases (not reachable from valid UI input) [Low]
`p1_output.txt` "BAD NUMBER": infeasible plans list stops with `chargeTo < arrive` (ceiling 21 / floor=ceiling / unreachable destination), `depart` override NaN → `chargeTo` NaN, price NaN → `cost:null` (handled), `chargeMinutes(…, kwh=-1)` = −0.8, `chargeMinutes(…, kW=1)` = 4602 min (minKw filter protects). Loop cap 12 stops → ≥ ~2,500 mi single leg reports infeasible.

## Pure-logic matrix results (pickStops; `p1_output.txt`, `p1b_output.txt`)
| Probe | Result |
|---|---|
| all untrusted | Gap + toggle (`gapUnv`); toggle fills **only** the untrusted gap in mixed sets (1c/1d: trusted kept, U@230 added) — but see #1 |
| trusted, all > maxDetour | Gap, no toggle (correct); detour == maxDetour allowed |
| ceiling too low / floor > ceiling / soc below floor | infeasible, Gap, no NaN |
| Wh/mi 100 & 600, kWh 1 & 300, soc 0/100 | sane; 2000 Wh/mi & 1 kWh infeasible |
| identical score ties | deterministic (farther mile wins; same-mile → first in input order) |
| ports 0 vs null; price null/NaN/0; kW 0 | no crash; cost `unknown`; `kw 0` kept by minKw filter (unknown kW) |
| priority stops/cheap/detour | different scores, same pick when same mile (J) — works |
| per-minute tiers, parking-only | `costForStop` kinds `min`/`park` correct (`G-pricing.png`: "13 min × $0.37/min", parking) |

## Long trip (ATL → Columbia MD → Augusta GA → Orlando FL, 1,642 mi)
- Planned in **8.6 s** end-to-end (3 geocodes ≈ 1.2-1.8 s apart, 3 sequential OSRM calls, 116 stations priced in 10 batched `/prices` POSTs); heap 3 → 16 → 9 MB; DOM nodes ≤ 5k; **0 console errors**.
- 667-mi leg: 3 AFDC segment queries fired concurrently (cached in my run, so not measured against the live rate limit).
- Send order across legs verified (13 sends, stops then "destination" per leg, then "Trip complete").
- Overnight: toggling leg-1 overnight changes leg-2 start SoC (22% → ovpct) and re-plans; `ovpct` 0 reverts to 100/80 default input; stored in `trip_v1.ov`.

## Round-1 regressions (spot-check 5/5 still fixed — `s4_regress_a11y_output.txt`)
1. `/car` hang → rows after 0.5 s, card "Refreshing…" ✔
2. Overlapping route submits → final "148 mi route" (Augusta, last submit) ✔
3. Triple-tap Send → exactly 1 `POST /send` ✔
4. `/car` without `ts` → "Updated: unknown" ✔
5. Invalid battery input → value kept + `#hint_*` ✔

## What's solid
- Zero Tesla traffic; zero console errors across ~30 scenarios; no NaN/∞/negative minutes or $ on the plan card.
- Stops are always ascending in route order, no duplicates; `exclude` / Replan works for 1 or 2 stops at once; banner `role=alert`.
- Re-check lock: 3 rapid clicks → 1 request, button re-enables at ~30.9 s, locks are per-stop and survive re-render; 500 and 8 s-hang responses are swallowed without changing the pill.
- Advanced persistence (`plan_adv_v1`) survives reload; corrupt/garbage JSON (`{bad`, `null`, `[]`, wrong types, `1e999`) falls back to defaults; Reset to defaults leaves battery settings alone.
- `car_reserve` → `car_floor` migration: 15 → floor 15 and key deleted; 150/abc ignored (floor default 20); existing floor wins.
- Precondition banner math (straight line ×1.25 at average speed) and stale/null/odd GPS guards.

## Not tested / caveats
- Real hidden-tab behaviour: headless can't flip `document.visibilityState`; code reads as guarded (`visibilityState === 'visible'`) but my `window.__vis` simulation does not exercise it — **unverified**.
- Live AFDC rate-limit behaviour for concurrent segment queries (cached).
- Plan-card styling (being redesigned).

## Files (`dogfood-output/round2/`)
`lib2.mjs` (harness), `util.mjs` (station synthesis), `p1_pickstops.mjs`, `p1b_pickstops.mjs`, `p1c_unverified_gap.mjs` (logic probes + `*_output.txt`), `s1_planner_ui.mjs`, `s2_multileg.mjs`, `s3_status_settings_car.mjs`, `s3b_offline.mjs`, `s4_regress_a11y.mjs` (UI scenarios + `*_output.txt`), `run.sh`, `live_*_shape.txt`, `screenshots/` (34 PNGs). Run: `python3 -m http.server 8767 -d <snapshot>`; `./run.sh s2_multileg.mjs`. (`dbg*.mjs`, `s1_output.txt` are scratch.)
