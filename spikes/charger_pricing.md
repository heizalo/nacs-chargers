# Charger pricing spike — per-site $/kWh without login

Probed 2026-12-20, single GETs, browser UA, no accounts. **P** = verified by probe, **D** = docs/search only, **U** = unverified/unprobed.
Samples are in `spikes/pricing/*.json`.

## Summary table

| Network | Endpoint | Auth | $/kWh? | Tiers / idle | Join key | Fragility (1-5) | ToS / notes | Status |
|---|---|---|---|---|---|---|---|---|
| **IONNA** (incl. Wawa/Circle K/Sheetz sites) | `GET https://www.ionna.com/rechargeries/find-a-rechargery/` → inline `window.allLocations = {...}` (1.1 MB HTML, ~295 sites) | none | **Yes**, `price` = `"$0.39 /kWh Plus tax"`, plus `price_updated` | no tiers, no idle in field | IONNA internal id (key); match on lat/lon or street+zip (AFDC `ev_network_ids` not IONNA's id) | 3 (HTML scrape, one big page) | robots.txt allows; marketing page, not an API. Fetch ONE page/day and cache in KV, never per user | **P** (8 Orlando-area sites all $0.39) |
| **Mercedes-Benz HPC** | `GET https://mercedesbenzhpc.com/charging-station/<slug>/` → JSON-LD `PropertyValue "Price per kWh"` | none | **Yes**, `$0.44/kWh` at Lake Nona West | none in LD | slug `fl-orlando-lake-nona-west`; sitemap `/sitemap_index.xml` lists stations; match by geo in LD | 3 (WP page, JSON-LD stable-ish) | robots disallows only `/wp-json/` and `?s=`; station pages OK | **P** |
| **ChargePoint** | `GET https://mc.chargepoint.com/map-prod/v3/station/info?deviceId=<id>` (+ `/map-prod/get?{"station_list":...}` bbox search, from python-chargepoint) | none | **Yes**, `stationPrice.energyFee.fixedFee.amount` 0.49 KWH | idle: `parkingFee.chargingBasedFee.whileNotCharging` $25/h after `gracePeriod` 1200 s; `guestFee` $0.99/session; tax array; price set by host (`priceSetBy`) | **deviceId = numeric suffix of AFDC id** (`USCPIL20419431` → 20419431). Verified for 1 Orlando site | 3 (app-private-ish web map backend, no robots.txt (404), undocumented) | Not a published API. 400 on unknown/bad ids (31817821, 27677161 → 400 empty body). Keep to ≤1 req/site/24 h | **P** (Winter Park Saucy-WP DC2) |
| **Electrify America** | `GET https://api-prod.electrifyamerica.com/v2/locations/<siteId>` (gzip; host found in site JS bundle) | none observed | **No** — `pricing: null` for Florida Mall (100255). Website computes price client-side from a hardcoded state table in `app.<hash>.js` (`Se.prices`, FL = per-kWh; guest 0.48/kWh, Pass+ 0.36 in the bundle I downloaded; bundle may be stale vs. real ~0.61) | TOU at "select stations", idle fees at charger; none in API | siteId; AFDC station `ev_network_ids.station` for EA sites is the EA site id (verify per row) | 2 for site metadata, 5 for price | api-prod robots → 403 "Missing Authentication Token" on `/robots.txt` (path-level); www robots allows all. Pricing lives in app/charger | **P** (no price), JS table **P** |
| **EVgo** | `https://www.evgo.com/locations/...`, `/pricing/` | — | Page text: "rates vary by region", $0.99 session fee, L2 $0.28 in some. No per-site number | – | – | 5 | Location pages are behind a **Vercel Security Checkpoint** (bot challenge) → HTTP gets a JS challenge, not data. Don't try to defeat it | **P** blocked; API (`stationFacade`, PlugShare-backed) is partner/login only (**D**) |
| **Blink** | `https://api.blinknetwork.com/map/v1/status` (OCPI) | partner | – | – | – | 5 | 503 "contact support for OCPI". robots `Disallow: /api`. Developer page exists (partner) | **P** closed; **D** otherwise |
| **Shell Recharge** | `shell.us` locator is JS app (Prerender stub); map backend (`ui-map.shellrecharge.com`) | not probed | **U** | – | – | 4 | Not probed (rule: ≤5 req). Likely needs session/key | **U** |
| **bp pulse** | web map; no reachable static endpoint found | – | **U** | – | – | 4 | `bppulse.us` blocked by my fetch tool (private-address filter); not curl-probed | **U** |
| **Francis Energy** | none found | – | **U** | – | – | – | – | **U** |
| **7Charge (7-Eleven)** | none found; 7-eleven.com/7charge page has no prices | – | **U** | – | – | – | – | **U** |
| **Rivian Adventure Network** | Rivian app GQL `https://rivian.com/api/gql/chrg/user/graphql` | login (app-private) | prices only in app/vehicle (**D**) | – | – | 5 | App-private, do not use | **D** |
| **Circle K / Wawa** | Sites seen in Orlando are IONNA-operated → use IONNA | – | via IONNA | – | – | – | – | **P** (in ionna.json) |

### Other sources (docs-only, none probed)
- **Google Places API (New)**: `evChargeOptions` has `connectorCount`, `connectorAggregation[]` (type, maxChargeRateKw, count, availability). No price/tariff field (`priceRange` is for restaurants etc.). **D**
- **Open Charge Map**: `UsageCost` free-text, needs free API key, mostly empty/stale in US; the OCM team asked for OCPI NEVI feeds but needs license clarity. **D**
- **NEVI OCPI feeds** (23 CFR 680.116): NEVI-funded sites must publish real-time price publicly; some states list feed URLs (OH, PA...). Florida feed not found in my search. Worth a follow-up spike: it is the only *legitimate* open pricing source. **D**
- **PlugShare**: prices shown in UI; API is commercial license only (request form) → no. **D**
- **Chargeway**: shows real-time pricing in app (Nov 2025 release), no public API found. **D**
- **A Better Routeplanner / Iternio**: paid Planning API (business pricing), no raw price feed. **D**
- **DCFC Tracker (dcfctracker.com)**: shows per-site and per-network average prices (national averages Dec 2026: EA 0.60, EVgo 0.63, ChargePoint 0.51, Blink 0.64, bp pulse 0.48, Shell 0.48, Francis 0.58, Mercedes 0.49, Rivian 0.58, IONNA 0.39, Walmart 0.47). Its `/api/` is robots-disallowed; use its network averages only as a last-resort reference, with credit. **P** (pages read)

## Sample fields
- ChargePoint: `stationPrice{currencyCode, priceSetBy, energyFee.fixedFee{amount,unit}, parkingFee.chargingBasedFee{whileCharging,whileNotCharging,gracePeriod}, guestFee, serviceFee, taxes[]}`
- IONNA: `{title, street, city, state, postcode, specs(html), price:"$0.39 /kWh Plus tax", price_updated}`
- Mercedes HPC: JSON-LD `PropertyValue` names `Price per kWh`, `Max charging speed`, `Access hours`
- EA: `{id, name, address, coordinates, evses[].connectors[].standard, pricing:null}`

## Fallback "posted default" table (Florida guest, DC fast)
Only values I could source; the rest are national averages and must be labelled "typical".

| Network | $/kWh | Basis | Source (read 2026-12-20) |
|---|---|---|---|
| IONNA | 0.39 | posted per site, all 8 Orlando sites | ionna.com find-a-rechargery |
| Mercedes HPC | 0.44 (Lake Nona) | posted on site page | mercedesbenzhpc.com/charging-station/fl-orlando-lake-nona-west/ |
| ChargePoint | no default; host-set (0.49 sample) | per-site only | mc.chargepoint.com |
| EA | ~0.48 guest per site JS (stale?); ~0.60 avg | typical | electrifyamerica.com app JS; dcfctracker.com/networks/electrify-america |
| EVgo | ~0.63 typical, +$0.99 session | national avg | dcfctracker.com/networks/evgo; evgo.com/pricing |
| Blink | live where site has a flexible plan (Orlando Altis Grand 0.25); ~0.64 typical elsewhere | live / national avg | chargermap.blinknetwork.com + apigw.blinknetwork.com flexi_pricing; dcfctracker.com/networks/blink |
| bp pulse | ~0.48 | national avg | dcfctracker.com/networks/bp-pulse |
| Shell Recharge | ~0.48 | national avg | dcfctracker.com/networks/shell-recharge |
| Francis Energy | ~0.58 | national avg | dcfctracker.com/networks/francis-energy |
| Rivian (non-Rivian) | ~0.55-0.58 | national avg | dcfctracker.com; evchargemath.com |
| 7Charge | no data | – | – |

Florida-specific posted rates were NOT verified for EA/EVgo/Blink/bp/Shell/Francis/7Charge. Refresh this table by hand quarterly; show "typical" label in UI.

## Recommended architecture
Worker route `GET /price?network=<n>&id=<afdc_id>`:
1. KV lookup `price:<network>:<id>` (TTL 24 h; store negative results 6 h).
2. Per-network adapter (only where verified):
   - `chargepoint`: deviceId = digits of AFDC id → `station/info`; map `energyFee.fixedFee`, idle (`whileNotCharging`/`gracePeriod`), `guestFee`. Return `source:"live"`.
   - `ionna`: one cron/Worker job fetches the find-a-rechargery page daily, parses `allLocations`, writes `ionna:index` to KV (id → price); join to AFDC by nearest lat/lon (<150 m) or street+zip.
   - `mercedes`: fetch station page for the slug mapped by geo (index from sitemap, built weekly); parse JSON-LD.
   - `ea`: use state table (FL = per-kWh) → `source:"posted-default"`, `tou:"may apply"`.
   - Others: skip adapter (EVgo bot wall, Blink partner-only, rest unprobed).
3. Else static default table above (`source:"typical"`, with date).
4. Else AFDC `ev_pricing` text (`source:"afdc"`).
Response always includes `{kwh, idle, session, tiers?, source, fetched_at}`. Use a courteous UA with contact URL, cap concurrency to 1/network, and don't hit upstream on user request when KV is cold for more than N sites (return fallback and enqueue). Live scraping at the Worker for ChargePoint is the riskiest piece (undocumented endpoint, per-site requests): limit to sites a user opens.

## Next steps
- Probe Shell Recharge, bp pulse, Francis, 7Charge, Blink web maps (not done here).
- ~~Look for Florida NEVI OCPI feed locations.~~ Done 2026-12-20, see "Implemented" below.
- Verify EA siteId == AFDC `ev_network_ids` across several rows.

## Implemented 2026-12-20: Worker `GET /price`, `POST /prices` (worker/src/price.js)
Deployed on https://tesla-send.heizalo.workers.dev. No PIN, same CORS as other routes, rate limit 60/min/IP (Workers Rate Limiting binding `PRICE_RL`, plus in-memory fallback). KV prefix `price:` in the existing TOKENS namespace (`price:idx:<name>` 24 h index/bundle, `price:r:cp:<deviceId>` 300 s). Tested: 60-station batch in 0.2 s warm.

`GET /price?network=&id=&lat=&lon=&state=&name=&afdc=` -> `{ok, price_kwh, currency, idle_fee, session_fee, tiers, members_price_kwh, source, source_url, fetched_at, live, notes, cached}`. `POST /prices` body = array (or `{stations:[...]}`) of up to 60 `{network,id,lat,lon,state,name,afdc}`; returns array in the same order. A request has a 44-subrequest budget (free plan limit 50); if exhausted, remaining sites fall back to table/unknown.

| Network (AFDC string match) | Adapter | `source` | Notes |
|---|---|---|---|
| ChargePoint | `station/info?deviceId=<trailing digits of id>` | live (5 min cache) | energy fee, idle (`$25.00/hour after 20 min`), guest fee as `session_fee`, `live.ports_available/total`; on error falls to typical 0.51 |
| IONNA | `window.allLocations` index (KV 24 h), nearest <=150 m | posted | brace-matched JSON parse; `price` HTML -> `$x.xx` |
| Wawa, Circle K, 7Charge, unknown networks | IONNA geo match first | posted if matched | else table (Wawa typical 0.39; Circle K/7Charge no data -> afdc/unknown) |
| Mercedes-Benz HPC | per-state index: `charging-station-sitemap.xml` slugs starting `<st>-` -> fetch each page, JSON-LD lat/lon + `Price per kWh`; nearest <=300 m; KV 24 h per state | posted | slug is not derivable from name; FL = 12 pages once/day. Lake Nona West 0.44 |
| Electrify America | homepage -> `/js/app.<hash>.js` -> regex table, KV 24 h | posted | see regex below. FL guest/Pass **0.48**, Pass+ 0.36; per-minute states (GA...) return `tiers` and null kWh |
| Blink | `/v1/stations` index (KV 24 h, [id,lat,lon], ~0.4 MB) nearest <=150 m -> `/v3/locations/{id}` (DC port serial preferred, else first) -> `flexi_pricing?serial_number=` (<=2 fetches). Tiers by weekday (0=Sun) merged into `tiers[{days,start,end,price_kwh,price_min,parking_hr,parking_steps?}]`; `parking_hr` top-level = rate in effect now; session fee; result KV 1 h; no-flexi-plan negative-cached 7 d | live | AFDC `ev_network_ids` do not correspond to Blink l_id, so geo match only. Non-flexible sites (~50%) fall to typical 0.64 |
| EVgo 0.63 (+$0.99 session), Blink fallback 0.64, Shell Recharge 0.48, bp pulse 0.48, Francis 0.58, Rivian 0.58 | code table `TABLE` in price.js (EVgo/Shell/bp/Francis/7Charge notes say 'app-only; typical national average') | typical | national averages from dcfctracker.com read 2026-12-20; no verified Florida posted rate for any of them, so none is labelled 'posted' |
| anything else + `afdc` text | `$x.xx/kWh` parse | afdc | text always echoed in notes |
| else | – | unknown | |

EA regexes (bundle `Se` object): `prices:\{kWh:\{pass:\[\{level:"[^"]*",price:"([\d.]+)/kWh"[^\]]*\],pass_plus:\[\{level:"[^"]*",price:"([\d.]+)/kWh"`, `min:\{pass:\[(...)\],pass_plus:\[(...)\]` for per-minute tiers, `states:\{([^}]*)\}` entries `FL:"kWh"|"min"`, and `locationPrices:{<siteId>:{pass:[{price:"0.31/kWh"}]}}` per-site overrides (only 700075 today). Fragility: bundle hash changes (we re-discover it from the homepage), minified key names could change; on failure the typical 0.60 row is served. Caveat: the table may be stale vs. the app (spike saw ~0.61 elsewhere).

### Florida NEVI feed (23 CFR 680.116(c)) - result: NO open Florida endpoint found; no adapter added
Checked: fdot.gov `/emergingtechnology/home/evprogram` (+ `/dashboard`, `/faqs`, `/evid-plan`, `/references`), fdot.gov `/planning/policy/ev/nevi-formula-program`, FDOT 2024 EVIDP PDF (only says it will "require a real-time operation data feed ... for use by a third-party application"; no URL), driveelectric.gov `/states` and `/software-interoperability`, INL "Standardized Protocol for Real-Time APIs" PDF, Open Charge Map thread "USA - NEVI OCPI Data Feed Site Links" (lists only OH and PA; no FL reply), PennDOT third-party API PDF (updated 2026-07-27), web searches for FDOT + OCPI. The FDOT dashboard page is an embedded metrics widget with no text/endpoint.
Pattern seen elsewhere (PA, OH): there is **no state-run aggregated feed**; the state publishes a list of *operators* and each operator exposes its own OCPI endpoint, usually behind a request/signup (ChargePoint: chargepoint.stoplight.io/docs/nevi; EVgo: email NEVI_API@evgo.com; Electrify America: NEVIProgram@electrifyamerica.com; Francis: contact form with "NEVI OCPI request"; Pilot: developers.pilotcompany.com account; Electric Era / Tesla roaming docs). I did not sign up for anything. If Sol wants it: ask each operator for the OCPI credentials for Florida NEVI sites (gives tariffs + EVSE status per site, matched by lat/lon); FDOT contact is fdot-et@dot.state.fl.us. Also note NEVI was suspended Feb 2025 and re-issued Aug 2025 so few Florida NEVI sites may be live. The ChargePoint `station/info` adapter already covers real-time price + availability for ChargePoint NEVI sites.

## Station status + trust (2026-12-20): `status` on `/price`, `/prices`; `GET /status`
Request items (and `/price`/`/status` query) accept extra caller AFDC fields: `afdc_status` (status_code), `afdc_confirmed` (date_last_confirmed), `afdc_open` (open_date), `dc_count` (ev_dc_fast_num).
Response: every `/price` object and every `/prices` array element gets
`status: {state:'online'|'offline'|'unknown', ports_total, ports_available, ports_dc, dc_available, checked_at, source:'chargepoint'|'blink'|'ea'|'ionna'|null, trusted:boolean, reason:string}` (+`snapshot:true` for EA). `GET /status?network=&id=&lat=&lon=&state=&afdc_status=...` -> `{ok:true, status:{...}}` (same 2-min cache, rate limit as /price; no bypass).
`trusted`: (1) live source online, checked <=15 min ago, and >=1 DC port available (>=1 port if types unknown; a site with live-known zero DC ports never passes this) -> reason `live-available N DC free via <src>`; (2) else AFDC `E` + `afdc_confirmed` <=90 d + `afdc_open` present (and live not reporting offline) -> `afdc-confirmed YYYY-MM-DD`; (3) else false, reason lists why (`live-offline`, `live-no-free-dc`, `live-no-dc-ports`, `live-stale`, `ea snapshot only...`, `no live source for <net>`, `afdc confirmation stale <date>`, `afdc status T`, `no afdc fields`, `budget`, `live-error: ...`). If the 44-subrequest budget runs out the live check is skipped (`budget`; trusted only via AFDC, reason `afdc-confirmed <date> (budget)`).
Status live cache 2 min (isolate memory; ChargePoint also KV 120 s). ChargePoint price+status share one request.

| Network | Status source | Coverage | Detail |
|---|---|---|---|
| ChargePoint | `station/info` `portsInfo.ports[].statusV2` (+`openCloseStatus`) | **live per-port** | `available` counts as free; unavailable/offline/out_of_service/unknown = down; `level=='DC'` = DC. No extra request (shared with price) |
| Blink | `apigw.blinknetwork.com/v3/locations/{l_id}` `chargers[].status` (`AVAILABLE`, `CHARGING`, `COMPLETED_AND_OCCUPIED`, `STOPPED_AND_OCCUPIED` seen) + index `open` flag | **live per-port** | geo match <=150 m, 1 request. DC = level string or `maxPower` >= 24 kW (only L2 seen live). **Blink API rate-limits hard (~10 requests then `{"message":"API rate limit exceeded"}` for a while);** the worker now treats that as an error (not as "no plan", previously it would have negative-cached it 7 d) |
| IONNA (also Wawa/Circle K geo-matched) | station page (link from `allLocations`) server-rendered `Connectors: CCS 8 of 8 Available / NACS 4 of 4 Available / Updated: 2 Minutes Ago` | **live per-connector-group** | 1 extra GET of a ~400 KB page; port count = larger of CCS/NACS (they share dispensers); `checked_at` = now - "Updated N ago"; site `status` open/soon from index (soon -> offline). The locator JSON itself has only `open/soon` |
| Electrify America | `api-prod.electrifyamerica.com/v2/locations/<id>` (302 -> S3 `station-cache/<id>.json`, curl needs -L / worker follows) | **snapshot only, not live** | gives site flag `status` AVAILABLE/FULL/UNAVAILABLE and EVSE count; no per-EVSE availability anywhere in the public API (only `/v2/locations` list + `/v2/locations/<id>`). Last-Modified is hours old (13:45Z for a 04:29Z read), so `checked_at` is stale and EA never passes the live rule; `UNAVAILABLE` -> offline, otherwise AFDC rule decides |
| Mercedes HPC | none | AFDC only | skipped |
| EVgo, Shell, bp pulse, Francis, 7Charge, Rivian, other | none | AFDC only | `state:'unknown'`, `source:null` |

Verified 2026-12-20: CP 20419431 -> 1/1 DC free, trusted live; Blink Altis Grand (L2, 2/2 free, ports_dc 0) -> trusted false `live-no-dc-ports`; EA Florida Mall 100255 -> online snapshot, 6 EVSEs, trusted only with AFDC fields; IONNA West Palm Beach 8/8 -> trusted live; AFDC-only E/30 d/open_date -> `afdc-confirmed`, 200 d -> false.

## 2026-12-26 coverage audit (Minneapolis / Orlando / Atlanta samples + nationwide AFDC list)
AFDC host is now `developer.nlr.gov` (developer.nrel.gov no longer resolves). Script: `spikes/pricing/audit.py` (AFDC nearest r=50 dc_fast, with/without TESLA connector, non-Tesla networks -> POST /prices). Nationwide list: `v1.json?fuel_type=ELEC&ev_charging_level=dc_fast&status=E&access=public&limit=all` (16,292 non-Tesla sites).

Ladder change: a `$x/kWh` figure parsed from AFDC `ev_pricing` (`source:afdc`) now beats a typical national average; typical only when AFDC text has no figure. `checked_at` (this request) is added to every response next to `fetched_at` (when the underlying data was fetched).
Classification: AFDC strings like `RED_E`, `DIRT_ROAD`, `BP_PULSE`, `CIRCLE_K`, `Non-Networked` are matched after stripping non-alphanumerics (before, underscores broke `bp pulse` and `circle k`).

| Network (AFDC ev_network, DC sites) | Before | After | Source URL |
|---|---|---|---|
| ZEFNET (98) | unknown | typical 0.40 (app-only; AFDC text wins when present) | https://dcfctracker.com/networks/zef-network |
| RED_E (624) | unknown | typical 0.51 | https://dcfctracker.com/networks/red-e |
| DIRT_ROAD (34) | unknown | typical 0.36 | https://dcfctracker.com/networks/dirtroad |
| Non-Networked (498) | afdc null / unknown | afdc if figure, else typical 0.48 | https://dcfctracker.com/networks/non-networked |
| BP_PULSE (94) | unknown (underscore miss) | typical 0.48 | https://dcfctracker.com/networks/bp-pulse |
| UNIVERSAL 0.49, APPLEGREEN 0.61, SWTCH 0.53, EVOLV 0.62, IN_CHARGE 0.46, LOOP 0.42, NAYAX 0.51, AUTEL 0.44, KWIK_CHARGE 0.49, POWERFLEX 0.33, JULE 0.50, FPLEV 0.33, WALMART 0.47 | afdc only when text had a figure, else null/unknown | afdc if figure, else typical (value shown) | https://dcfctracker.com/networks/<slug> (universal-ev-chargers, applegreen-electric, swtch-energy, evolv-charging, incharge, loop, nayax-energy, autel-energy, kwik-charge, powerflex, jule, fpl-evolution, walmart) |
| ChargePoint, IONNA, Mercedes, EA, Blink, EVgo, Shell, Rivian | unchanged | unchanged | see above |
| EV Connect (729), FORD_CHARGE (353), EVCS (217), FCN (149), VIALYNK (141), FLO, CHARGESMART_EV, CHARGELAB, EVGATEWAY, NOODOE, SYNERGEV, QUICKCHARGE, OpConnect, ELECTRIC_ERA, CHAEVI, GRAVITI_ENERGY, EVRANGE, RACETRAC | unknown | unknown (afdc when the row has a figure) | DCFC Tracker network pages publish no average; EV Connect page says $0.85 (tiny sample, rejected as misleading) |

ZEF Energy sources checked (public only): zefenergy.com is Squarespace marketing (no map/prices; `/api/` robots-disallowed), support.zefenergy.com, chargehub.com/en/networks/zef.html ("check the ZEF app"), chargingnear.me, MnDOT NEVI third-party API list (docId 39088720: Francis, Kwik Trip, Tesla, Pilot only; no ZEF), AFDC (1 of 98 sites carries `ev_pricing`). Verdict: app-only (ZEFNET Charge) -> typical.

Cache TTLs: ChargePoint live 5 min (KV `price:r:cp:*` 300 s; status 2 min) | Blink live 5 min (was 1 h), no-plan negative cache 24 h (was 7 d), keyed per Blink site so a never-seen station always fetches | IONNA, Mercedes, EA index/bundle 24 h (stale index used only if rebuild fails) | typical/afdc: no cache (computed per request). Every item has `fetched_at` + `checked_at`.

## Self-maintaining coverage loop (2026-12-26): ladder, gaps, receipts
Exact ladder in `priceCore` (first hit wins; a non-null adapter result such as EA per-minute `tiers` or Blink time-of-use with null `price_kwh` is never replaced):
`live` (ChargePoint, Blink) > `posted` (IONNA, Mercedes, EA) > `afdc` ($/kWh parsed from the site's own `ev_pricing`) > `receipt` (Sol's own payment, same network and same id OR <=150 m, <=180 days) > `typical` per state (median of AFDC sites, n>=3, note "typical for MN from 7 AFDC sites") > `typical` national (dcfctracker `TABLE`) > `afdc` text without a figure > `typical` nationwide AFDC median (networks with no TABLE row) > `unknown`.
- State table: `worker/src/state_typical.json` `{AFDC ev_network: {ST: {median,n}, "*": {median,n}}}`, built by `spikes/pricing/build_state_typical.py` (AFDC nationwide DC dump, non-Tesla; 12,904 sites, 64 cells, 22 networks - few sites publish a figure). Regenerate monthly, commit, redeploy.
- Gap logger: a row that ends `unknown` writes KV `gap:NETWORK:STATE` (value '1', metadata `{d:{day:1}, last}`, 14-day TTL), at most once per network+state per UTC day (per-isolate Set, then read-before-write). So `count` = days in the window the gap was seen, not hits. `GET /gaps?days=7` (PIN, `x-pin` header) -> `[{network,state,count,last_seen}]` sorted by count; one `list()` call, no per-key reads.
- Receipts: `POST /prices/ingest` (PIN) takes <=100 `{network,id?,lat,lon,price_kwh,kwh?,total?,paid_at,source:'receipt',source_url?}`; stores `receipt:NETWORK:GEOHASH6` (180-day TTL, latest paid_at wins) plus one index `receipt:idx` that `/prices` reads (60 s memory cache, one KV read per isolate-minute). `price_kwh:null` deletes that network+geohash6 cell. Reply `{ok,stored,deleted,rejected:[{i,error}]}`. `/prices` row: `source:'receipt'`, `notes:'You paid $0.41 per kWh on Dec 26'`, extra `paid_at`.
- KV writes from the Worker's price path: <= number of distinct unknown network+state pairs per day (a few dozen at most); receipts only when ingest is called (rows + 1). Tests: `node worker/coverage_test.mjs`.
