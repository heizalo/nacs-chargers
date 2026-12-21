# Browser pricing spike — EVgo, Blink, Shell Recharge, bp pulse, Francis, 7Charge

Run 2026-12-20. Read-only, no logins, <=4 loads/network, >=3 s between loads. Raw output: `spikes/pricing/browser_*.json`; screenshots `spikes/pricing/shots/`; driver `spikes/pricing/cdp_probe.mjs` (dependency-free node CDP script).

## Deviations from the brief (read first)
- **Sol's Chrome profile could not be used.** `browser_exec(local=True, session='pricing')` fails: Chrome is running and holds a write lock on the profile (`browser.use_real_profile is on, but chrome is running...`). The non-local call fails the same way. I did NOT quit Sol's Chrome. Instead I drove **a fresh headless Chrome (same binary, throw-away profile, no cookies/login)** via `cdp_probe.mjs`. No site tested showed a bot challenge to it, so the conclusions hold; the real profile adds nothing for public pages (it only adds login state, which we must not use).
- AFDC API: `developer.nrel.gov` did not resolve (DNS) during the run, so station picks came from the cached `spikes/afdc_all.json` plus each network's own locator.
- Brief changed mid-run: job must be **route-driven**, not a fixed Orlando list. Probed one non-Florida site per network where possible (Georgia).

## Result table

| Network | Station URL pattern | Price found? | Tiers? | Idle fee? | Extraction method | Fragility (1-5) |
|---|---|---|---|---|---|---|
| **Blink** | no per-station page. Map SPA `https://chargermap.blinknetwork.com/` (iframed on blinkcharging.com/charge/find-a-charger). Data: `GET https://chargermap.blinknetwork.com/v1/stations` (all 6 837 sites `{l_id,lat,long,open}`), `GET https://apigw.blinknetwork.com/v3/locations/map/{l_id}`, `/v3/locations/{l_id}` (ports + `serialNumber` + `isFlexiblePricingPlan`), `/pricing/api/index.php/flexi_pricing?serial_number=<sn>` | **Yes** for flexible-plan sites (Orlando Altis Grand $0.25/kWh; Savannah $0/kWh energy + hourly parking). **No** for non-flexible sites (Brunswick GA: `Slim Application Error`) | **Yes**: `days[].energySlots[{start,end,cost}]` per weekday, time-of-day capable | **Yes**: `parkingSlots` (per hour, tiered by duration in hybrid sites), `serviceFee` (`$0.49/Session`) | Plain HTTPS GET, header `accept: application/json`, **no cookies/login, no bot wall** (endpoints taken from the map's own JS bundle). In-page fetch not needed, curl works | 3 (undocumented; `robots.txt` on api.blinknetwork.com disallows /api, apigw has none; field names/hosts can change; ~50% of sites have no price) |
| **EVgo** | `https://www.evgo.com/find-a-charger/<st>/<city-slug>/<stationId>/` (e.g. `/fl/orlando/74746/`, `/ga/mcdonough/45460/`). State index `/find-a-charger/ga/` lists station links (only ~22 of 39 GA sites shown). `<stationId>` == AFDC `ev_network_ids.station[0]` (Apopka 49443, Clermont 99075 in cache) | **No.** Page says "Download the EVgo app to view real-time pricing". Only generic text: "Time of Use Rates... in select regions". No `$` anywhere in DOM/JSON-LD/XHR (XHRs are only RSC prefetch + consent). Not Vercel-challenged for a fresh headless Chrome (earlier curl was) | no | no | n/a. Page gives name, address, stall names, kW, connectors only | 5 for price (doesn't exist); 2 for metadata |
| **Shell Recharge** | Locator `https://shellretaillocator.geoapp.me/` (backend `api/v2/locations/nearest_to?lat&lng&limit&with_any[fuel_type][]=ev`, `within_bounds`, no auth); station page `https://find.shell.com/us/fuel/<id>-<slug>/en_US` | **No.** Station page has location/hours/"Operator: Shell Recharge / CCS 180 kW". Prices are "in the Shell App" (Shell FAQ) | no | no | JSON is good for *site discovery* (id, lat/lng, `fuels` contains `shell_recharge`, operator) | 2 for discovery, price n/a |
| **bp pulse** | `bppulse.com` returns **403 CloudFront** to headless Chrome; docs say map + price are app-only ("refer to the bp pulse app for latest pricing") | **No** | – | – | none | 5 |
| **Francis Energy** | No web map/station page (marketing site only; stations in app/PlugShare). Help-center text: DC fast "$0.39/min + $1 session in most areas; some regions per-kWh" (2023) | **No** per-site | – | – | none | 5 |
| **7Charge (7-Eleven)** | `https://www.7-eleven.com/7charge` (`7charge.com` 301s there; curl times out, Chrome loads behind consent banner). Page text mentions "Pricing" but the per-location table only lists address/ports/kW/amenities | **No** (price "in the 7Charge app / port screen"; "kWh and/or time depending on state law") | – | mentions idle fees exist | none | 5 |

Already known from `charger_pricing.md`: IONNA, Mercedes HPC, ChargePoint, EA(table). Of the six networks here, **only Blink exposes real prices without login.**

## Non-Florida / state differences
- **EVgo GA (McDonough 45460)**: page structure identical to FL; still no price. Pricing basis varies by region/plan (per-kWh+TOU in some, per-minute by max vehicle kW in others, per EVgo pricing page) but none of it is public per-site.
- **Blink GA (Savannah, 201 W Victory Dr)**: `energyType=Timeofday`, `parkingType=Hybrid`, energy `$0.00/kWh`, parking `$0.85/hr` first 5 h then `$2.00/hr`, service fee `$0.49/session`. So **model must carry parking/hour and not assume kWh>0**; Brunswick GA (Blink-owned) no price. The method works identically in GA and FL.
- Per-minute vs per-kWh states: Francis and 7Charge docs say pricing basis follows state law (some states forbid per-kWh resale); Georgia/SC/Maryland not verifiable here without app. Treat `price_kwh=null` + `price_min`/`price_hour` as first-class.

## Recommended design — route-driven job `scripts/price_scrape.py` (design only)

Given only Blink has open data and the rest are app-only, a "drive local Chrome" job is mostly **not needed**: Blink works with plain HTTPS, EVgo/Shell/7Charge pages hold no price. Keep Chrome only as an optional fallback adapter. Design:

1. **Wanted queue (Worker)**
   - Page posts its along-route result set: `POST /prices/wanted` `{route_id, stations:[{network,id,lat,lon,afdc}]}` (PIN/none as for `/prices`); Worker de-dupes into KV `want:<network>:<id>` (TTL 7 d) and returns immediately with whatever `/price` already has.
   - `GET /prices/queue?limit=200` (Bearer `INGEST_TOKEN`) returns stations whose `price:*` entry is missing/older than 24 h, oldest-wanted first; Mac job marks them leased (`lease_until` 15 min).
2. **Mac job** (LaunchAgent `com.sol.pricescrape`, `StartCalendarInterval` 06:00 daily + `WatchPaths`/on-demand via `launchctl kickstart` or a 15-min poll when queue non-empty):
   - Pull queue, group by network; only networks with adapters: `blink` (API), plus `ionna/chargepoint/mercedes` stay in the Worker. Others get `price_kwh=null, source="none"` so the UI shows "typical" fallback and we stop re-queueing for 7 d (negative cache).
   - **Blink adapter**: download `/v1/stations` once/day (196 KB), match each wanted station to a Blink `l_id` by nearest lat/lon (<100 m); `GET /v3/locations/{l_id}` -> serial of any port (+ `isFlexiblePricingPlan`); if flexible, `GET flexi_pricing?serial_number=`; parse `energySlots` -> tiers, `parkingSlots` -> idle, `serviceFee`. 1 req/s, max 150 sites/run, courteous UA with contact URL, stop on 429/5xx.
   - Chrome fallback (for a future network): `cdp_probe.mjs`-style fresh-profile headless Chrome (do **not** share Sol's profile; it's locked while he browses), one tab at a time, >=3 s between loads, capture XHR JSON, never log in.
   - Writes a run log + `scraped_at`; screenshots only on parse failure.
3. **Ingest** `POST /prices/ingest` (header `Authorization: Bearer <INGEST_TOKEN>`, secret in Worker + macOS Keychain; body <=100 rows; idempotent upsert into KV `price:r:<network>:<id>`, TTL 36 h). Payload:
```json
{"run_id":"2026-12-21T06:00Z","stations":[{
 "network":"blink","id":"f63072e2-52f6-41af-a820-ad0611100857","afdc":"123456",
 "lat":28.3929,"lon":-81.4813,
 "price_kwh":0.25,
 "tiers":[{"days":["mon","tue","wed","thu","fri","sat","sun"],"start":"00:00","end":"24:00","price_kwh":0.25}],
 "parking_per_hour":[{"after_min":0,"price":0.00}],
 "idle_fee":{"per_min":null,"grace_min":null},
 "session_fee":0.0,"member_price_kwh":null,
 "source_url":"https://apigw.blinknetwork.com/pricing/api/index.php/flexi_pricing?serial_number=BAE704507",
 "scraped_at":"2026-12-21T06:00:12Z","status":"ok|no_price|error"}]}
```
   Worker validates (network enum, lat/lon range, 0<=price_kwh<=3), merges into `/price` responses with `source:"scraped"`, and marks wanted entries fulfilled.
4. **Failure handling**: per-network circuit breaker (3 consecutive parse failures -> disable 24 h, notify via existing alert channel); `status:"no_price"` cached 7 d; prices older than 48 h shown as "last seen".
5. **Legal/etiquette**: Blink endpoints are the public map's own, no auth, but undocumented and `/api` is robots-disallowed on a different host; keep volume to route-requested stations only and cache 24 h. Don't scrape EVgo/Shell/bp/Francis/7Charge beyond metadata.

## What worked / didn't
- Worked: Blink web-map API (FL + GA), EVgo/Shell/7Charge station metadata, fresh headless Chrome not blocked (except bp pulse CloudFront 403 and 7-eleven.com via curl).
- Didn't: any price from EVgo, Shell, bp pulse, Francis, 7Charge (app-only). Blink Brunswick-style non-flexible sites also return none.
- Not done: SC site, Blink DC-fast site, Maryland site; real-profile Chrome run (profile locked).
