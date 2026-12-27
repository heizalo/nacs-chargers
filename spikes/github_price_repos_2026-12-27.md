# GitHub repos that pull per-station EVgo / Electrify America prices (2026-12-27)

Read-only research. No found code was run, no logins, no endpoint was called by me.
Sources read via `gh api` (raw files) on 2026-12-27. API keys in found code are NOT reproduced here.

## Bottom line
- **Electrify America per-station $/kWh: yes, documented in code, apparently no auth.**
  `GET https://api-prod.electrifyamerica.com/v2/locations/{id}` returns a `pricing` array; GravisZro/gpsscraper parses it.
  Not verified live by me (no sample response was published anywhere I found; I reconstructed shape from parser code).
- **EVgo per-station $/kWh: no open repo parses it.** The only real EVgo mobile-API client (kevin-brown/open-ev-map) gets
  site lists, chargers, connectors via the app's GraphQL, but its queries do NOT request price fields.
  It shows the auth path though: anonymous Firebase sign-in -> bearer token. Whether the schema has a price field is unknown.
- **Closest thing for EVgo prices today: DCFC Tracker** (closed source, claims EVgo+EA+others "from public data published
  by networks"). Paid Pro JSON API with per-station `pricePerKwh`; free HTML state pages are scraped by one open repo.
- api-evangelist/evgo and /electrify-america: **not useful**. AI-generated profiles of marketing/partner pages; no app endpoints,
  no sample responses. Their "EA Pricing API" at api.electrifyamerica.com is a partner/OEM product page, unverified.

## Ranked candidates

### 1. GravisZro/gpsscraper  — EA per-station price (parser code)
- https://github.com/GravisZro/gpsscraper — 0 stars, last push 2023-05-13, licence Unlicense. README: "scraper for chargehub to generate data for GPS nav units". Stale, but the host is the same one open-ev-map used in 2025.
- Network: Electrify America (plus others, not checked). Per-station $/kWh: **yes** (also per-minute where state requires).
- Endpoints (scrapers/electrifyamerica.cpp lines ~37-43):
  - `GET https://api-prod.electrifyamerica.com/v2/locations`  (map list)
  - `GET https://api-prod.electrifyamerica.com/v2/locations/{id}`  (station detail incl. pricing)
- Auth: the code builds only the URL; no key/token/header set in the query builder I read -> **looks unauthenticated** (not confirmed live).
- Price parse (same file, ~lines 162-186), paraphrased:
  ```
  node "pricing" is an array of objects; per object:
    "energy": <float>  -> unit = kWh   (USD per kWh)
    "time":   <float>  -> unit = minutes
    "maxPower": <num>  -> applies to ports whose amp <= maxPower; keep the lowest price per port
  ```
  So response shape ~ `{"pricing":[{"energy":0.56,"maxPower":150,...},{...}], "evses":[...]}` (values illustrative, shape from parser).
  Likely tiers = guest vs Pass; parser takes the lowest, so check which tier before trusting.

### 2. kevin-brown/open-ev-map — EVgo app API (no price), EA locations (no price parsed)
- https://github.com/kevin-brown/open-ev-map — 1 star, last commit 2025-06-09, licence file present but GitHub says "other/NOASSERTION" (read LICENSE before reuse). Scrapy spiders for ~25 networks, MA focus.
- Per-station $/kWh: **no** (items.py / spiders have no price fields). Value: it is the only open, working-looking EVgo mobile client.
- EVgo flow (scrapers/spiders/evgo.py):
  1. `POST https://firebaseinstallations.googleapis.com/v1/projects/evgo-falcon-prod/installations` with the Android app's embedded Google API key (`x-goog-api-key`) and appId `1:545807131737:android:...`
  2. `POST https://www.googleapis.com/identitytoolkit/v3/relyingparty/signupNewUser?key=<same embedded key>` body `{"clientType":"CLIENT_TYPE_ANDROID"}` -> anonymous Firebase user, returns `idToken`
  3. `POST https://api.prod.evgo.com/` (GraphQL) headers `Authorization: Bearer <idToken>`, `apollographql-client-name: EVgo Android Client`, `apollographql-client-version: 9.15.0-21938`
     - op `GetEvgoSitesForMobile` input `{distance, latitude, longitude, outputKwMin, outputKwMax, vehicleConnectorIds:[1..4], plugAndCharge}` -> `edges{altId latitude longitude networkName siteStatus}`
     - op `GetSingleSite` -> `siteForMobile(input:{altId,latitude,longitude}){altId displayName address1 locality administrativeArea postalCode latitude longitude chargers{altId chargerName simultaneousChargingEnabled evses{altId connectors{altId connectorType maxPower}}}}`
- Auth: **public app key embedded in the APK + anonymous Firebase account. No Sol login needed.** (Spec: no price in selection set. Adding a price field requires knowing the schema; GraphQL introspection may be off. Unknown.)
- EA spider there: `https://api-prod.electrifyamerica.com/v2/locations` + `/v2/locations/{id}` via OCPI-style parser; price not read. Confirms host is open/unauthenticated enough for a Scrapy spider with 1s delay.

### 3. DCFC Tracker (not a repo) — closest source of EVgo prices
- https://dcfctracker.com/methodology : prices "collected directly from public data published by" Tesla, Electrify America, EVgo, IONNA, ChargePoint, Blink, bp pulse, Shell Recharge, Rivian, Mercedes, Red E, Francis, Walmart; refreshed hourly-daily. Closed source; method not described beyond that. Claim, not verified.
- API https://dcfctracker.com/developers : base `https://dcfctracker.com/api/v1`, `GET /stations?networks=EVgo&states=MA&hasPricingOnly=1`, `GET /stations/{id}`; header `Authorization: Bearer dcfc_...`; Pro subscription, 3000 req/day. Fields: `pricePerKwh` (highest public rate), `priceSourceType` (network vs doe), `priceUpdatedAt`, `memberPricePerKwh`. Fair use: may cache/show to own users; no bulk republish.
- **Credential: paid Pro API key (Sol's own account).** Free price index is CC BY 4.0 (state/national averages, not per-station).

### 4. billingsj1/equinox-ev-route-optimizer — scrapes DCFC Tracker HTML (no key)
- https://github.com/billingsj1/equinox-ev-route-optimizer — 0 stars, pushed 2026-12-22, no licence (all rights reserved).
- pipeline/networks/dcfc_tracker.py: `GET https://dcfctracker.com/states/{st}` regex `\$(\d+\.\d{2})/kWh` per card, then `/stations/{id}` pages. Includes EVgo sites (hardcoded examples e.g. EVgo Farley NJ 0.66, Marengo OH 0.69 with dcfctracker.com/stations/ links). Auth: none. Fragile; check dcfctracker terms before scraping.
- **Its pipeline/networks/electrify_america.py is NOT trustworthy**: guessed `https://api.electrifyamerica.com/v1/locations` with fake iPhone UA, invented fields (`standard_kwh`, `offpeak_kwh`), swallows errors and returns []. Looks AI-written, never validated. Ignore.

### 5. mbillow/python-chargepoint — ChargePoint only
- https://github.com/mbillow/python-chargepoint — 33 stars, pushed 2026-12-16, MIT. Per-station pricing for ChargePoint (`get_station`), not EVgo/EA. Auth: **user's own ChargePoint login / `coulomb_sess` cookie / SSO token** (Datadome may block password login). Only relevant if ChargePoint prices are wanted.

### Rejected / noise
- api-evangelist/evgo, api-evangelist/electrify-america (https://github.com/api-evangelist/...): generated profiles, pushed 2026-10-29, 0 stars; point to partner portals (EVgo Inside, PlugShare Station Data API = commercial licence; EA developer.electrifyamerica.com = OEM/partner). No sample responses.
- EsetTepeler/ev-ai-navigation-system: fake URLs (`api.evgo.com/locations`) with hardcoded sample data.
- Home Assistant HACS for EVgo/EA: none found by GitHub repo/code search. Pumperly (GeiserX/pumperly-ha) is EU-centric.
- GitHub code search for `api.evgo.com`, `evgo.com/api`, `electrifyamerica.com/api`: only the noise above plus api-search/security domain notes. `getEvgoSitesForMobile`, `api.prod.evgo.com`, `evgo-falcon-prod`: only open-ev-map.
- Not checked: Chargeprice (EU-focused), Reddit/HN threads, ABRP data origin (search was limited to GitHub + DCFC Tracker docs).

## Credential summary
| Goal | Source | Credential |
|---|---|---|
| EA per-station price | api-prod.electrifyamerica.com/v2/locations/{id} | apparently nothing (unverified live) |
| EVgo sites/connectors | api.prod.evgo.com GraphQL | public app Google key (in APK) -> anonymous Firebase token; no price field known |
| EVgo per-station price | DCFC Tracker API | Sol's paid Pro key (or HTML scrape, no key, ToS check) |
| ChargePoint price | python-chargepoint | Sol's ChargePoint login |

## Suggested next step (not done)
1. One unauthenticated GET of an EA `/v2/locations/{id}` for a known MA station to confirm the `pricing` array and tiers.
2. Decide on DCFC Tracker Pro vs. a GraphQL schema probe of api.prod.evgo.com (that touches EVgo's app backend with an anonymous token; Sol should OK it).
