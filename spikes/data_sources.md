# Data sources for non-Tesla NACS DC fast chargers (spike by Max, 2026-12-03) — UNVERIFIED, not reviewed

Legend: VERIFIED = seen in a real HTTP response today; DOCS = read from docs/search only.

## 1. NREL AFDC (now NLR) alt-fuel-stations — VERIFIED
- NOTE: `developer.nrel.gov` no longer resolves (NREL renamed to NLR). Working host: `https://developer.nlr.gov/api/alt-fuel-stations/v1/nearest.json`
- Call: `?api_key=DEMO_KEY&latitude=28.54&longitude=-81.38&radius=25&fuel_type=ELEC&ev_charging_level=dc_fast&ev_connector_type=TESLA&limit=200`
- Result: 78 stations (36 Tesla network) -> 42 non-Tesla. Networks: ChargePoint 25, IONNA 6, Walmart 2, EVgo 2, Mercedes 2, 7Charge 2, Electrify America 1, CHAEVI 1, FPLEV 1. Raw: `spikes/afdc_all.json` (78), `spikes/afdc_orlando.json` (42), headers `spikes/afdc_headers.txt`.
- Caveat: filter is per-station, not per-port; `ev_charging_units[].connectors.TESLA.port_count` gives the actual NACS port count per unit (e.g. IONNA site: 4 NACS ports of 12 DC).

| field | coverage | where |
|---|---|---|
| a) connector incl. NACS | YES | `ev_connector_types` (value `TESLA`), per-unit `ev_charging_units[].connectors.TESLA.{port_count,power_kw}` |
| b) network/operator | YES | `ev_network`, `ev_network_web`, `station_name` |
| c) open/closed + hours | PARTIAL | `status_code` (E=open; all 42 were E), `access_days_time` (41/42 filled, mostly "24 hours daily"); static, not live fault state |
| d) live stalls | NO | only totals `ev_dc_fast_num`; `ev_network_ids` gives network station/post ids that could be joined to a network's live API |
| e) $/kWh | PARTIAL | `ev_pricing` free text, only 5/42 filled (e.g. "$0.45 per kWh", one says "download app") |

Rate limit: DEMO_KEY showed `x-ratelimit-limit: 10` (observed header; DOCS say 30/hr, 50/day for DEMO_KEY — header shows 10 so assume tight). Free personal key = 1,000 req/hr (DOCS). Cost: free. Key signup needs an email; not done (rule: no personal identifiers in requests).

## 2. Open Charge Map — BLOCKED (not verified)
- `https://api.openchargemap.io/v3/referencedata` and `/v3/poi` without key -> HTTP 403 "You must specify an API key"; `key=DEMO` -> 403 "Invalid API key". Key needs an OCM account (not created per rules). No `spikes/ocm_orlando.json` produced; evidence in `spikes/ocm_orlando.json.NOKEY.txt`.
- DOCS only (unverified): connection type id 30 = Tesla (Model S/X), 27 = Tesla Supercharger legacy; whether a newer NACS/J3400 id exists must be checked in /v3/referencedata once a key exists. Expected fields: `Connections[].ConnectionTypeID`, `OperatorInfo.Title` (b), `StatusType.IsOperational` + `UsageType` + `AddressInfo` (c, hours rarely), `Connections[].StatusType` (crowd/feed, not live in-use counts) (d), `UsageCost` free text (e). Community-edited, so quality varies. Free key; rate limits per key, docs say fair use.

## 3. Network endpoints, no login (single GETs, nothing logged in)
| network | probe | result | verdict |
|---|---|---|---|
| Electrify America | `https://apis.electrifyamerica.com/v1/chargers` | DNS does not resolve. api-evangelist listing claims a live-availability API exists (DOCS, partner/auth required, unverified). | no public endpoint found |
| EVgo | `https://account.evgo.com/stationFacade/findSitesInBounds` | HTTP 200 but returns the Next.js HTML shell, no JSON. evgo.com robots page is behind a Vercel Security Checkpoint (bot wall). | no usable endpoint; scraping behind bot wall = ToS risk |
| ChargePoint | `https://mc.chargepoint.com/map-prod/v3/station/info?deviceId=1` (undocumented, used by their web map; found by memory not by docs) | HTTP 400, empty body. Not pursued. Official ChargePoint API is partner-only (DOCS). | undocumented endpoint; using it likely violates ToS |
| PlugShare | `https://api.plugshare.com/v3/locations/region?...` | HTTP 401 "Unknown consumer". PlugShare help page: no personal/non-commercial API licences (DOCS). | blocked; commercial licence only |
Third-party scrapers (Apify etc.) exist for PlugShare; they scrape against the site and are not a clean route. I did not read each network's ToS text; "ToS violation" above is a judgement from the access model, UNVERIFIED.

## Recommendation: smallest MVP path
1. AFDC only: query nearest.json with `ev_connector_type=TESLA`, filter out `ev_network=="Tesla"` client-side/server-side, use the car's lat/lon. Gives a, b, and static c; e where present. Get a free personal key from Sol (key in `.env`) — DEMO_KEY is too limited.
2. Show honest "availability: unknown" for d; show price only if `ev_pricing` is set, else "see network app". Navigate link via lat/lon.
3. Later, if live stalls matter: ask Sol about a paid/partner route (Google Places API EV data, or network partner APIs) — none is free and clean. OCM adds little over AFDC for US and needs account; skip unless AFDC proves thin.
