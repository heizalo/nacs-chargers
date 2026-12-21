# Dogfood QA Report

**Target:** https://heizalo.github.io/nacs-chargers/ (live; verified byte-identical to local `app/app.js` + `app/index.html`, commit 3ff53f9)
**Date:** 2026-12-20
**Scope:** phone 390x844, car mode 1200x800 (`?car=1`), 1920x1200; dark mode; PIN flows; nearby/GPS/ZIP; route mode; CCS toggle races; charging plan input abuse; Worker failure modes (all mocked); trip stops; console; a11y quick pass.
**Tester:** Hermes subagent (headless Chrome over raw CDP, fresh profile; harness in `dogfood-output/*.mjs`)

## Budget / safety confirmation
- **No live `/car` or `/send` request was made.** Every request to `tesla-send.heizalo.workers.dev` was caught by the CDP `Fetch` domain and answered with a mock (or failed on purpose); the handler has no `continueRequest` path for that host. **73 requests intercepted** (incl. CORS `OPTIONS` preflights; the rest are GET `/car`, GET `/car?wake=1`, POST `/send`), **0 reached the network.** Mock bodies/modes logged per request in the harness (`state.tesla`).
- One live `GET /health` via curl (HTTP 200), as allowed. Nothing under `~/.secrets` read.
- Free APIs: ~27 page loads total; AFDC/OSRM/Nominatim responses cached in the harness (Nominatim throttled to ≥1.2 s). No 429s seen. Only third-party 4xx: Nominatim **400** for a 2400-char destination (Issue 11).
- **Tesla rows: 0 in every result set** (nearby, ZIP, route, CCS on/off, car mode, all viewports).
- Uncaught JS exceptions: **0** on every step. Console errors were only: `favicon.ico` 404 (Issue 15), the intentionally mocked 401/500/net-fail responses from the Worker, and the Nominatim 400.

## Executive Summary

| Severity | Count |
|----------|-------|
| 🔴 Critical | 0 |
| 🟠 High | 1 |
| 🟡 Medium | 6 |
| 🔵 Low | 8 |
| **Total** | **15** |

**Overall Assessment:** Solid: no crashes, no NaN/Infinity in any plan state, no Tesla rows, no duplicate You dots, PIN/Wake-confirm/Refresh-debounce all behave. The real problems are all **async robustness**: no timeouts/in-flight guards/stale-response handling, which matters most in car mode on a flaky cellular link and for the zero-spend goal (multiple Send taps = multiple billable calls).

---

## Issues

### Issue #1: Car mode never loads if `/car` hangs; Refresh/Wake/auto-refresh stay dead forever

| Field | Value |
|-------|-------|
| **Severity** | 🟠 High |
| **Category** | Functional / Resilience |
| **URL** | `/?car=1` (PIN set); also non-car Refresh |

**Description:** In car mode with a PIN, startup does `fetchCar(false).then(position/browserGeo…)`. `fetch` has no timeout/AbortController, so if the Worker (or Tesla behind it) stalls, the promise never settles: no position, no search, no browser-GPS fallback, no list. `carBusy` also stays `true`, so Refresh and Wake (after confirm) silently do nothing and the 5-min auto-refresh tick never fires again until reload. Even a merely slow `/car` (8 s mock) delays the whole result list by 8.2 s because the nearby search waits for it.

**Steps to Reproduce:**
1. localStorage `tesla_pin='000000'`, open `/?car=1`, mock `/car` never responds (harness `state.car='hang'`).
2. Wait 25 s.

**Expected:** Timeout (~5–8 s), fall back to browser geolocation, list renders; Refresh recovers.
**Actual:** Msg stuck on "Reading car position…", 0 rows, 0 markers; card says "Refreshing…" forever. Non-car page: after hang, Refresh click logged no new request (stuck `carBusy`).
**Screenshot:** `screenshots/G6-car-hang.png`
**Slow variant:** rows appeared after 8247 ms (mock 8 s).

---

### Issue #2: Route planner shows stale route when two submits overlap (last response wins)

| Field | Value |
|-------|-------|
| **Severity** | 🟡 Medium |
| **Category** | Functional |

**Description:** `runRoute` has no request token / cancellation. If an earlier route resolves after a later one, it overwrites the UI.

**Steps:** Route mode, from `Orlando, FL`; submit dest `Key West, FL`, 2.5 s later submit `Tampa, FL` while the first OSRM reply is still in flight (harness delayed that OSRM call 8 s; any slow network does the same).
**Expected:** Tampa result (matches the dest field). **Actual:** at t+4 s "85 mi route · 10 chargers" (Tampa), at t+9 s flips to "394 mi route · 25 chargers" (Key West) while dest field still says "Tampa, FL". Charging plan/Send-destination then use the wrong trip (`trip` object is replaced too).
**Screenshot:** `screenshots/D1-route-race.png`

---

### Issue #3: CCS toggle race: checkbox OFF but CCS list shown, message says "NACS"

| Field | Value |
|-------|-------|
| **Severity** | 🟡 Medium |
| **Category** | Functional |

**Description:** Same missing stale-response guard in `run()`/`runRoute()`. Toggling CCS on then off before the first query returns lets the slow "CCS on" response land last.
**Steps:** Nearby (Orlando). Click "Also show CCS chargers" (response delayed 7 s), click again 1 s later (response fast).
**Expected:** 30 NACS-only rows, no CCS badges. **Actual:** checkbox unchecked, `localStorage.show_ccs=0`, but list shows **38** rows (CCS-only sites included), no badges, message "38 non-Tesla NACS fast chargers". Persists until next action. (Rapid 6x toggles with cached/fast responses ended consistent; it only appears when responses reorder.)
**Screenshot:** `screenshots/C1-ccs-race.png`

---

### Issue #4: Send buttons have no in-flight guard; double tap on "Send next stop to car" duplicates the send and skips a planned stop

| Field | Value |
|-------|-------|
| **Severity** | 🟡 Medium (also a Tesla-spend issue) |
| **Category** | Functional |

**Description:** Row, trip and plan Send buttons stay enabled while "Sending…". Triple-tap on a slow `/send` made **3** POSTs. In the plan button the closure captures `nextStop` and each success does `sentN++`: two quick taps with 2 planned stops sent *Massey Cadillac…* twice, `sentN` became 2, and the button flipped to "Send destination to car" — stop #2 was never offered.
**Steps:** Route Orlando→Miami, manual battery 30%, PIN set, mock `/send` slow (8 s). Tap "Send next stop to car" twice quickly.
**Expected:** Button disabled while sending; one request; label "Send next stop" for stop 2.
**Actual:** 2 identical POSTs; label "Send destination to car"; stop 2 skipped.
**Screenshot:** `screenshots/F5-send-after-all.png` (state), log lines in harness output.
Note: failure modes themselves are fine and recover: 401 → "Wrong PIN", 500 → "Error 500", net fail → "Error: Failed to fetch", malformed → "Error 200"; button stays enabled and retry works.

---

### Issue #5: GPS fix after a ZIP/teleport re-sorts or leaves stale rows; "within 50 mi" message becomes false

| Field | Value |
|-------|-------|
| **Severity** | 🟡 Medium |
| **Category** | Functional |

**Description:** `onFix` only re-queries AFDC when moved > 2 mi **and** > 60 s since last query; otherwise it re-sorts the *existing* list by distance from the new fix.
(a) Teleport Orlando→Miami (<60 s): list stays the 30 Orlando stations, now "199.3 mi" away, message still "30 … within 50 mi". After 60 s + another fix it re-queries (8 rows). Same Miami→Jacksonville ("304.1 mi" rows for 60 s).
(b) More realistic: user on GPS (Orlando) searches ZIP `33101`; list shows Miami chargers at 4.2 mi. On the next GPS fix (watchPosition) `me` is overwritten with the browser fix and rows become "181.8 mi" with the Miami rows, You dot back in Orlando.
No duplicate You dots in any case (1 `.pin` everywhere).
**Screenshots:** `screenshots/A2-after-teleport-miami-3s.png`, `screenshots/C3-zip-then-gps.png`, `A3-miami-requery.png`, `A4-jacksonville.png`

---

### Issue #6: Charging-plan settings silently coerce / ignore invalid values

| Field | Value |
|-------|-------|
| **Severity** | 🟡 Medium |
| **Category** | UX / Functional |

**Description:** `setting()` treats `<=0` as "unset": **Reserve 0 cannot be set** (stored 0, input snaps back to 10, plan still uses 10%). Wh/mi 0 or -50, usable kWh 0 likewise revert silently. Manual battery `-5`, `150`, `abc`: field blanks, nothing is stored/usable, and the plan silently falls back to the car's *last known* 42% (stale/offline mock) with no hint the entry was rejected; `-5` and `150` remain in localStorage.
No NaN/Infinity/crash for: battery 0/5/10/30/42.7/100, Wh/mi 0/1000/blank, reserve 0/50/95/100/blank, kWh blank/0/1/75. Plan copy stays coherent: 5%/10%/0 → "No feasible plan: no NACS charger within reach after mile 0…"; 100% → "No charging needed — arrive ~13%"; reserve 95/100 → infeasible message; Wh/mi 1000 → one stop then infeasible. Minor wording: infeasible text says "~90% there" after a stop (fine) but suggests CCS even with CCS already on only when toggle off (OK).
**Screenshots:** `screenshots/F-plan-batt5-phone.png`, `F-plan-batt100-phone.png`, `F-plan-batt30-phone.png`

---

### Issue #7: Car mode (1200x800, PIN + route): sticky Trip panel covers the Charging plan and its own buttons precede their labels

| Field | Value |
|-------|-------|
| **Severity** | 🟡 Medium |
| **Category** | Visual / Layout |

**Description:** With the plan card and 3 trip stops, the sticky `#trip` (max-height 45vh) overlays the lower plan card: "Arrive destination ~10%" and the plan's Send button are cut off under it; the Trip panel itself needs inner scroll. In the trip panel and rows, the big "Send to car" button sits *above* its stop text (CSS `order:-1`), so in a stack the button reads as belonging to the previous/next line.
**Steps:** `/?car=1`, PIN set, route to Tampa, Add stop ×3, scroll to top.
**Screenshot:** `screenshots/G11-car-trip-3stops.png`

---

### Issue #8: "Updated NaN h ago" when `/car` reply lacks `ts`

| Field | Value |
|-------|-------|
| **Severity** | 🔵 Low |
| **Category** | Functional |

`ago(undefined)` → "NaN h ago", and `startSoc()` never treats the data as fresh (`Date.now()-undefined`), so the manual value overrides a live car reading. The current Worker does send `ts`, so this only bites with the minimal mock shape in the task brief / a future Worker change. Repro: mock `/car` without `ts`. Screenshot `screenshots/E2-car-nots.png`.

### Issue #9: Misleading messages for malformed / unusual Worker replies

| Field | Value |
|-------|-------|
| **Severity** | 🔵 Low |
| **Category** | UX / Content |

Malformed JSON with HTTP 200 → car card "No data (error 200)" and send "Error 200" (looks like an HTTP error; should say bad response). Send error text is inconsistent: row/trip buttons show `Error 500: {"code":"x","msg":"upstream failed …` (raw JSON, 80 chars) while the plan button shows only `Error 500`. Screenshots `E2-car-malformed.png`, `F5-send-500.png`, `F5-send-malformed.png`.

### Issue #10: Refresh gives no visual disabled state; Wake confirm silently no-ops while busy

| Field | Value |
|-------|-------|
| **Severity** | 🔵 Low |
| **Category** | UX |

Refresh spam is correctly debounced (10 clicks → 1 request ✔) but the button is not disabled/greyed; only the status text changes. If a refresh is running, confirming "Wake car" (billable) does nothing and gives no feedback. Wake-confirm cancel: 0 requests ✔; confirm: `GET /car?wake=1` ✔. Screenshot `E2b-refreshing.png`.

### Issue #11: Geocoding edge cases: long input, garbage ZIP, non-US

| Field | Value |
|-------|-------|
| **Severity** | 🔵 Low |
| **Category** | UX / Content |

- Destination of 2400 chars → "Error: Geocoder HTTP 400" (+ console 400 from Nominatim); no length limit/trim message.
- ZIP `00000` geocodes to a bus stop in Illinois (38.53,-89.98) and silently returns 11 chargers 10 mi away with the message "11 … within 50 mi" and no indication where; the app does not verify it's a ZIP→city match. Screenshot `A6-bad-zip.png`.
- `Paris, France` → "Could not find" (search is `countrycodes=us`, message doesn't say US-only). Emoji / `<img onerror>` / quotes / `&` / `#` / `?` inputs are handled safely (textContent, encodeURIComponent; no XSS, no crash).
- GPS unavailable: message appears only after the 15 s timeout ("Locating…" for 15 s); denied: immediate "Location unavailable (User denied Geolocation). Enter ZIP or city, state." with focus not moved to the ZIP box. Screenshots `A5-gps-unavailable.png`, `A7-gps-denied.png`.

### Issue #12: Same start and destination → "0 mi route · 1 charger", no message

| Field | Value |
|-------|-------|
| **Severity** | 🔵 Low |
| **Category** | UX |

Orlando→Orlando renders a 0-mile "route" with 1 charger, hides the plan card, no hint ("start and destination are the same"). Screenshot `B4-same.png`. Nonsense dest → "Error: Could not find …" ✔. Rapid double-submit with identical dest ended consistent.

### Issue #13: Tapping "Nearby" after a route only swaps the form; results, map and plan stay in route mode

| Field | Value |
|-------|-------|
| **Severity** | 🔵 Low |
| **Category** | UX |

After Route, tap Nearby: search form returns but the list is still the route list (26 rows, "234 mi route…" message, plan card visible) until you search. Screenshot `H2-nearby-tab-after-route.png`.

### Issue #14: Accessibility quick-pass findings

| Field | Value |
|-------|-------|
| **Severity** | 🔵 Low |
| **Category** | Accessibility |

- Contrast (WCAG): `#98989d` on `#1c1c1e` = 5.93 ✔, on `#000` 7.31 ✔ (OK as asked). Fails AA 4.5: secondary text on `--fill` (~#343436) **4.33**; accent `#2997ff` on fill (Share/Navigate/Refresh/Add-stop pills, 15 px) **4.12**; white on red NACS badge (13 px) **3.55**.
- Inputs without a label/aria-label: `#q`, `#from`, `#dest` (placeholder only). `#msg` has no `aria-live` (status/errors not announced); Nearby/Route segment has no `aria-pressed`/tab roles; map has no role/label.
- Targets: all 112 visible buttons ≥ 44 px ✔; but Leaflet zoom controls are 30 px on phone, battery-setting inputs 40 px high, CCS checkbox 22 px (its label row is 44 px ✔). Footer links 44 px ✔; car mode buttons ≥ 56 px ✔ (min measured 56).
- Focus: keyboard Tab shows the default Chrome outline on buttons and a border+ring on inputs ✔; `outline:0` on inputs relies on the custom ring (present).
- `Car PIN` / `Car mode` footer links are `href="#"` (focusable, fine) but `prompt()` shows the PIN in clear text.

### Issue #15: Minor: favicon 404; Google multi-stop link length; long coordinates

| Field | Value |
|-------|-------|
| **Severity** | 🔵 Low |
| **Category** | Console / Content |

- Every load logs `GET /favicon.ico 404` (root of heizalo.github.io).
- 10 stops → Google link carries 10 `waypoints` (Google Maps URLs officially support 9); some stops use unrounded coordinates (`28.54596835074688,-81.37659345565032`). `|` is left unencoded (works, but `%7C` is the documented form). Apple link goes only to the first stop (labelled so). There is no "remove" control inside the Trip panel (removal only through the list rows' "Remove stop"). Share-trip fallback text correct, Google/Apple links well-formed. Screenshots `F8-trip-10-stops.png`, `F8-share-fallback.png`.

---

## Issues Summary Table

| # | Title | Severity | Category |
|---|-------|----------|----------|
| 1 | Car mode blocked forever by hanging `/car`; Refresh/Wake/auto-refresh dead | 🟠 High | Resilience |
| 2 | Route race: stale route overwrites newer | 🟡 Medium | Functional |
| 3 | CCS toggle race: off but CCS list shown | 🟡 Medium | Functional |
| 4 | Send buttons unguarded: duplicate sends, planned stop skipped | 🟡 Medium | Functional/Spend |
| 5 | GPS fix after ZIP/teleport leaves stale or re-sorted wrong rows | 🟡 Medium | Functional |
| 6 | Plan settings silently coerced (reserve 0 impossible, invalid battery ignored) | 🟡 Medium | UX |
| 7 | Car mode sticky trip panel covers plan; send button above label | 🟡 Medium | Layout |
| 8 | "Updated NaN h ago" without `ts` | 🔵 Low | Functional |
| 9 | Misleading/inconsistent error text | 🔵 Low | UX |
| 10 | Refresh not visually disabled; Wake no-op while busy | 🔵 Low | UX |
| 11 | Geocode edge cases (long input, 00000, non-US, GPS timeout) | 🔵 Low | UX |
| 12 | Same start/dest gives 0-mi route | 🔵 Low | UX |
| 13 | Nearby tab after route doesn't switch mode | 🔵 Low | UX |
| 14 | A11y: labels, aria-live, contrast of pills/badge | 🔵 Low | A11y |
| 15 | favicon 404, >9 Google waypoints, unrounded coords | 🔵 Low | Console/Content |

## Testing Coverage

### Pages Tested
- `/` at 390x844 (mobile emu), 1200x800, 1920x1200; `/?car=1` at 1200x800 and 1920x1200; `/?nogeo`.

### Features Tested
- PIN: cancel, empty, whitespace, set, cancel-while-set, clear (car mode reload path), `Enter Car PIN` pill (56 px).
- Nearby: Orlando; teleport Miami→Jacksonville (both <60 s and after re-query window); GPS unavailable/denied; ZIP 32801/33101/00000/blank/non-US/XSS+emoji+500-char; You-dot duplicates (always 1).
- Route: Orlando→Tampa (85 mi/10), →Miami (234 mi/26), →Key West (394 mi/25), same start/dest, nonsense, special chars/emoji, 2400-char, blank start (my location), rapid submits, overlap race.
- CCS toggle: on/off ×6 during route, ×7 during nearby, delayed-response race.
- Plan: battery 5/10/30/100/0/-5/abc/150/blank/42.7; Wh/mi 0/1000/-50/blank; reserve 0/50/95/100/blank; kWh blank/0/1; Send next stop → destination; 401/500/net fail/malformed/slow; row Send buttons.
- Car card: online, no-ts, asleep, offline, 401, 500, malformed, net fail, slow 8 s, hang; Refresh spam; Wake cancel/confirm.
- Auto-refresh: code read + simulated (setInterval 30 s→400 ms, Date offset): +301 s → exactly 1 `/car`; no request without time jump; none while `visibilityState='hidden'`; works as designed.
- Trip: 10 stops add/remove, share fallback, Google/Apple link format.
- Console/network per step; a11y measurements; contrast math.

### Not Tested / Out of Scope
- Real Tesla UA / in-car touch / real Worker `/car` payloads (all mocked per budget). iOS Safari share sheet (`navigator.share` path) — headless uses fallback only.
- Real Worker CORS/401 behaviour (mocks); OSM tile politeness load; light mode (dark is always on).

### Blockers
- None. (Headless Chrome cannot show the real prompt() styling; dialogs were auto-handled.)

## Notes
- Suggested single fix for #1–#4: a small `req` counter/AbortController per feature (`run`, `runRoute`, `fetchCar`, send) plus `AbortSignal.timeout(8000)` on Worker calls and `button.disabled` while sending.
- Harness: `dogfood-output/lib.mjs` (CDP Fetch mocks + logging), scenario scripts `a.mjs`…`h.mjs`. Re-run with `node a.mjs` etc. from `dogfood-output/` (Chrome profile under `$TMPDIR/nacs-chrome-*`).

---

## Fixed (2026-12-20, Worker)

Re-run against `http://localhost:8766/` with the same harness (`NACS_URL=http://localhost:8766/ node d.mjs` etc.; `/car` and `/send` mocked, 0 real Worker requests). Pre-fix screenshots are in `screenshots_before/` (not committed); `screenshots/` now holds post-fix runs.

| # | Status | How / verification |
|---|--------|--------------------|
| 1 | **Fixed** | `fetchCar` has an AbortController timeout (4 s; 35 s for Wake), `carBusy` cleared in `finally`. Car mode starts browser geolocation in parallel with `/car`; a fresh car fix takes over (source change = immediate re-query). g.mjs G5 (8 s `/car`): rows at 338 ms (was 8247); G6 (hang): rows + `Position: browser`, card "No data (timed out)"; e.mjs E2d: Refresh works after hang. |
| 2 | **Fixed** | `reqSeq` counter in `run`/`runRoute`; stale responses ignored. d.mjs: Tampa stays (was flipping to Key West). |
| 3 | **Fixed** | Same `reqSeq`; checkbox state read at render. c.mjs C1: 30 rows, 0 CCS badges, msg "NACS". |
| 4 | **Fixed** | `postSend()` disables the button ("Sending…") until the call settles; next-stop advances only on success. f.mjs F6 triple tap = 1 POST; cdp_test REGRESS = 1 POST. |
| 5 | **Fixed** | `onFix(l, src)`: source change or > 2 mi from last query center clears rows, shows "Updating…" and re-queries (immediately for a source change, else after the 60 s guard). c.mjs C3: after a GPS fix following ZIP 33101 the list is the Orlando list again. Note: a GPS fix after an explicit ZIP search counts as a source change and replaces the ZIP results. |
| 6 | **Fixed** | Reserve 0 allowed; battery 0–100, Wh/mi 1–2000, kWh 1–300, reserve 0–99 validated; invalid input keeps the last valid value and shows an inline hint (`#hint_<id>`). f.mjs F1–F4. |
| 7 | **Fixed (partly)** | Wide layout: when a plan card is shown, `#trip` is placed in flow directly under it (no sticky overlay). Bounding boxes no longer intersect (plan bottom 538, trip top 546 at 1200x800). Not changed: button-above-label order in the trip panel. |
| 8 | **Fixed** | "Updated: unknown" (e.mjs `nots`). |
| 14 | **Partly** | aria-labels on `#q #from #dest` + the 4 battery inputs; `aria-live=polite` on `#msg`. Contrast, aria-pressed, map role skipped. |
| 15 | **Partly** | Inline SVG favicon (no 404). Waypoint cap / unrounded coords skipped. |
| 9, 10, 11, 12, 13 | Skipped | Low severity, not in scope. |
