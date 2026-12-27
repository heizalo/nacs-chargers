# Per-site $/kWh source hunt — 2026-12-27 (read-only; ≤1 req/3 s/host; ~25 browser loads; no logins/tokens/captcha)

Samples in `spikes/pricing/hunt_samples/`; capture script `spikes/pricing/obscura_capture.mjs` (Obscura CDP Network + fetch/XHR hook).
AFDC = 16,282 DC-fast sites pulled 2026-12-27 (Tesla 3,388).

## Ranked table
```
# source                               auth        $/kWh+idle?        per-site  fresh      ToS/robots              Worker-fetch   cover of our ~12.9k non-Tesla DC
1 FLO map API (emobility.servicesflo.com/v3.0)  none   YES tariff text    per-site  live       FLO site ToS bans bots on "the Sites"; API host has no robots/ToS of its own -> GRAY   yes (plain POST/GET) FLO 99 + Shell 73 + EV Connect 726 + ChargePoint (already covered) = ~900 new
2 State NEVI public API (api.etch.app/nevi)     none   YES (price/port)   per-site  live       public docs for third parties; no robots (404) -> ALLOWED   yes          Ohio only: 18 sites (14 EVgo, 4 Francis). Other states: no open feed found
3 OCM bulk export (github openchargemap/ocm-export) none  UsageCost text  per-site  2023-24 mostly  CC-BY data export -> ALLOWED  Mac job only (342 MB US) 13,231 non-Tesla DC POIs, 675 (5%) have UsageCost; 755 w/ $/kWh incl. Tesla
4 AFDC ev_pricing (already used)       key (have)  text               per-site  stale      public gov API          yes          973 sites parse $/kWh, 404 are Tesla; non-Tesla ~570 (Walmart 66, Non-Networked 82, rest ~0)
5 DCFC Tracker station pages (EVgo TOU etc.) none  YES incl. TOU       per-site  daily      Terms: "Don't scrape, crawl or bulk-download" + robots /api/ -> NO   -
6 Electrify America locations.json     pre-signed S3 temp creds in URL (ASIA… key) -> NO   price not in file
7 PlugShare api/widget                  none        yes                per-site  live       ToS bans scraping/bots -> NO
8 EVgo evgo.com                         Vercel checkpoint challenge (JS+wasm) -> blocked, bypass = captcha-like -> NO
```
Not usable / not found: Chargeway, ChargeHub, ABRP (no public endpoint tested; ChargeHub/PlugShare ToS bar scraping — not touched). Rivian: only gql behind consumer-ui user call. Mercedes HPC `api/v3/data` POST, page-built relative URL, already covered by price.js sitemap adapter. Red E `redecharge-webhook.netlify.app/.netlify/functions/locations-json` 200 OK, 1,228 sites, **no price fields**. Blink `chargermap.blinknetwork.com/v1/stations` 200 (gzip, 197 KB), already used by price.js (flexible-pricing only). IONNA/EVCS/Francis/bp pulse/Shell UI: no price XHR seen (bp pulse page loaded blank; Shell locator = `shellretaillocator.geoapp.me/api/v2/locations/within_bounds`, 200, no price/EV fields: `ev_charger_availability_status:null`).
Other NEVI feeds (PA PennDOT PDF, MN, GA, FL FDOT dashboard): documents/dashboards only, no open JSON endpoint verified.

## Evidence
1. FLO — fetched 2026-12-27T16:5xZ. Page `https://www.flo.com/flo-network/` embeds `Flo.initMap({UrlStationMarkers:"https://emobility.servicesflo.com/v3.0/map/markers/search", UrlStationsInfo:".../v3.0/parks/station/", UrlNearestStation:".../parks/nearest"})`. No cookie/header beyond Content-Type.
   - `POST /v3.0/map/markers/search` body `{"zoomLevel":12,"bounds":{"SouthWest":{"Latitude":28.4,"Longitude":-81.5},"NorthEast":{"Latitude":28.7,"Longitude":-81.2}},"filter":{"networkIds":[],...}}` -> 200, 10 parks (networkId 4 ChargePoint L2, 14 EV Connect L3, 9 Shell Recharge L3). Markers carry no price.
   - `GET /v3.0/map/networks` -> FLO(15,1,21,6) ChargePoint(4,10) eCharge(3) Shell Recharge(9) Electric Circuit(2) BC Hydro(8) EV Connect(14).
   - `GET /v3.0/parks/station/{stationId}` (station id, not park id; park id -> 404). Samples:
     `10505 Jeff Fuqua Blvd North` (Shell, Orlando, AFDC 463623, 0 m): "Mon-Sun (12AM-12AM) / ALL: $0.45 per kWh plus $1.0 per Minute for idle after 10 minutes (Fee: 1.95% plus taxes)"
     `Orange County Multi Cultural Center` (EV Connect, AFDC match 729 m off): "Flat fee: 0.29 + 0.42/kWh", `fees.nonMemberFee 0.50 USD`.
   - Caveat: Shell price here is the roaming (non-member) tariff via FLO's map; EV Connect "0.29 flat + 0.42" is session fee + kWh. No CORS header (irrelevant to Worker). Reads like a partner/roaming display -> label `src:"roaming-map"`.
2. Ohio NEVI — `GET https://api.etch.app/nevi/locations` 2026-12-27 -> 200, 18 locations, each port has `price`. EVgo Eaton 0.56, Austinburg 0.65, Burbank 0.63, Caldwell 0.55, Toledo 0.50, Canton 0.55, Marengo 0.69 …; Francis Cridersville 0.56. 16/18 sites match AFDC within 150 m. Docs: https://etchgis.github.io/nevi-public-api-docs/ . Covers 14 of 40 Ohio EVgo AFDC sites.
3. OCM — `git clone ocm-export` (last commit 2026-12-27). Of 13,231 non-Tesla US DC POIs 675 have UsageCost; $/kWh-bearing sample rows by operator: ChargePoint 44, Red E 32, EA 28, EV Connect 16, Shell 14, Electric Era 11, Francis 10, EVgo 8. Verified year: 2023 399, 2024 129, 2025 85, 2026 103 -> mostly stale. Live `api.openchargemap.io` needs a key (spike file named NOKEY).
4. EVgo — `https://www.evgo.com/find-a-charger/` in Obscura 2026-12-27: "Vercel Security Checkpoint — Failed to verify your browser" (POST `/.well-known/vercel/security/request-challenge`). No public JSON seen. AFDC: 1,128 EVgo DC sites, 0 with ev_pricing text. EVgo per-site price exists only in the app, the NEVI feed for Ohio, and DCFC Tracker (ToS-barred).

## EVgo answer
No allowed general per-site EVgo source exists today. evgo.com is behind a bot challenge (bypassing = not allowed), AFDC has no EVgo price text, OCM has 8 stale rows. Only allowed per-site EVgo prices: Ohio NEVI feed (14 sites, live). EVgo's time-of-day plan (e.g. Jacksonville 0.48/0.49/0.54 super-off/off/on-peak) is visible only on DCFC Tracker, which forbids scraping. Keep EVgo as typical + Ohio live.

## Build plan
1. `nevi` adapter (cheapest, allowed): once-daily Mac job (or Worker cron) GET `/nevi/locations`, match to AFDC id by ≤150 m, post rows to `/prices/ingest` (1 KV put of the whole table, 1 write/day). Re-check weekly whether other states have joined the same platform / publish OCPI (per-state endpoints must be found by hand; none open yet).
2. `flo-roaming` adapter (GRAY — needs Sol's decision because FLO site ToS forbids automation; API host has no stated terms): Mac job, 1 req/3 s: tile markers for states with Shell/EV Connect sites (≈900 AFDC sites; ≈1,000 requests ≈ 55 min), match to AFDC by ≤150 m + network, parse "$x per kWh", "$y per Minute for idle after N min", "Flat fee: a + b/kWh". Post one table ≤ 25 KB to `/prices/ingest`, TTL 24 h, 1 KV write/day. If approved for Worker live use: markers (1 subrequest) + station detail (1) per lookup, 10-min cache.
3. `ocm` fallback: monthly Mac job parses the export, keeps rows with `$/kWh` and verified ≥ 2025-01 (~190 rows, 3 KB), label `src:"ocm"`, `asof` = DateLastVerified. Low yield; do after 1–2.
Expected lift: ~900 non-Tesla sites (≈7%) with real price from #2, 14–18 Ohio sites from #1, ~190 from #3. EVgo/EA/Ionna/Rivian remain typical or existing adapters.
