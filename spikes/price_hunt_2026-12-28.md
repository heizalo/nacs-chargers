# Price hunt round 2 — 2026-12-28 (16 networks with no price source)

Rules kept: public data only, no accounts/keys, no bot-check automation, <=1 req/s, pages cached under `~/.hermes/cache/scratch/`. Real headed Chrome (`tesla/realchrome/cdp.py`) used for XHR capture; nothing needed a bot-wall bypass.
AFDC DC site counts are from `tesla/price_rows/_afdc_dc.json`. Do not re-hunt the "no source" rows below without a new idea.

```
network          sites  source?   how / verdict
CHARGESMART_EV    97    YES       lynkwell.py  guest-api.lynkwell.com tRPC listNearbyStations (header network: net_8u96...)
VIALYNK          141    YES       lynkwell.py  same API, header network: net_dwaW...
UNIVERSAL        116    PARTIAL   universal_ev.py  api.universalevcharging.com map-locations; only 5 DC sites are $/kWh (others $15-20 per SESSION)
EVCS             217    REGIONAL  evcs_regional.py  evcs.com/plans/pay-as-you-go region table ("starts at"), not per-station
FORD_CHARGE      353    NO        see below
ZEFNET            98    NO
CHARGELAB         92    NO
EVGATEWAY         91    NO
SWTCH             89    NO
NOODOE            77    NO
7CHARGE           48    NO
CIRCLE_K          30    NO
QUICKCHARGE       44    NO
OpConnect         35    NO
CHAEVI            33    NO
GRAVITI_ENERGY    30    NO
```

## Found

### Lynkwell guest app (ChargeSmart EV + ViaLynk) — `lynkwell`
- `https://guest.chargesmartev.com/` and `https://charge.lynkwell.com/` (the public "guest charging" pages, no account) are Vite SPAs whose bundle calls `https://guest-api.lynkwell.com/trpc` with header `network: <net id>` (ids are literals in the bundle: ChargeSmart `net_8u96piEQSCY9Yr36NEfl2`, ViaLynk `net_dwaWIG4lRh7hnscH41CfD`).
- `GET /trpc/listNearbyStations?input={"json":{"latitude":..,"longitude":..}}` -> `stations[]` with `geoLocation`, `connectors[].maxPowerWatts`, `location.name`, `rate.description.en_US` e.g. `$0.53 flat | $0.43/kWh | idle $21.60/hr (after 30 min)`, `$0.65/kWh Monday-Friday from 8am-10pm \nAll other times $0.55/kWh`, `Free Use`. No cookie needed. Returns every station within ~1 km (incl. L2; source filters to >=40 kW and <=150 m of the AFDC site). "No stations nearby" = HTTP 404 body.
- Rate limit trap: 80 requests at 2 s spacing -> API Gateway `403 ForbiddenException` for ~5-10 min (self-cleared; we stopped, did not rotate anything). Source now runs 1 req / 5 s and caches each AFDC site's response 20 h in `~/.hermes/cache/scratch/lynkwell/`, so an aborted run resumes. ~236 AFDC sites, fewer requests after de-dup (~20 min).
- Other Lynkwell white-label networks exist (guest sites per network) but only these two appear in AFDC DC data.

### Universal EV — `universal_ev`
- `https://location.universalevcharging.com/ev-charging-locator` calls `GET https://api.universalevcharging.com/api/Places/map-locations?lat=39.8283&lon=-98.5795&range=1000` -> 339 sites (628 KB), fields `dcFast2Rate`, `dcFastRateUnit` (KWH | Session | Min), `level2Rate`, `chargePointViews[].chargerType` (`DC Fast`/`Level2`). No auth. 1 request.
- Result: 102 of 116 AFDC Universal sites match, but only 5 DC sites are `$0.49/kWh`; ~97 are flat per-session ($15 or $20) -> no $/kWh, never converted. 5 rows posted (dcfc_tracker already has 8 Universal rows, first-party wins).

### EVCS — `evcs_regional` (network-wide, not per-station)
- `https://www.evcs.com/plans/pay-as-you-go`: table Region / DC Fast / L2 ("*Pricing starts at listed amount. See station detail on the app or website for exact pricing"): LA $0.69, Sacramento $0.65, SF Bay $0.69, San Diego $0.69, other CA $0.59, WA/OR $0.59; "$0.99 Session Fee". `subscriptions.evcs.com/ev-charging-stations/...` station pages: no price, only `ajx/login-status.php` XHR. Rows are labelled "EVCS regional rate (starts at)", region by distance zone (LA 75 km, SF 70, SD 45, Sac 40 km). 205 rows posted.

## No source (evidence)

- **FORD_CHARGE (353)**: `ford.com/electric/public-ev-charging-near-me/` (real Chrome loads it, Akamai sensor POST passes) builds its map from `api.plugshare.com/locations/nearby` (PlugShare = ToS-barred, per earlier hunt). Ford's price FAQ page has no rates. dcfctracker/OCM have no Ford prices. Verdict: none.
- **ZEFNET (98)**: zefenergy.com/chargers = "download the app"; support.zefenergy.com help pages say price is in the ZEFNET Charge app. No map host answers (app./map.zefenergy.com do not resolve). dcfc_tracker has 1 row, OCM 1.
- **CHARGELAB (92)**: `chargelab.zendesk.com/.../How-to-locate-a-charger`: "The ChargeLab web application does not have built-in maps"; web app is per-charger `charge.id/<display id>` (`charge.id/AS-32.data?_routes=routes/charger.$chargerName` works, 2.3 KB) but AFDC has no display IDs and IDs cannot be enumerated (guessing = scraping). Map exists only in the logged-in mobile app.
- **SWTCH (89)**: `charge.swtchenergy.com/en` = Rails page with only a "Enter Charger ID" form (`/find_listing?listing_uuid=`); no map XHR (CDP capture empty); support article: price shown after entering the sticker ID in app/web. `support.swtchenergy.com` is behind Cloudflare. dcfc_tracker 7 rows + OCM 4 rows already exist.
- **NOODOE (77)**: help.noodoe.com: price visible only after scanning the QR or selecting a charger in the app; "pricing is set by the site owner". No public map host found (app./map.noodoe.com unresolved).
- **EVGATEWAY (91)**: evgateway.com is a WordPress marketing site (app-store links only); no XHR on `/evgateway-network/` (CDP). app./map.evgateway.com -> Cloudflare 526. OCM has 3 rows.
- **GRAVITI_ENERGY (30)**: on the EvGateway platform. `gravitienergy.com/find-a-charger/` = Cardinal store-locator; `wp-json/wp/v2/bh_sl_locations` lists locations (address, lat/lng, connector type, speed, ports) with **no price field**.
- **7CHARGE (48)**: `7-eleven.com/7charge` has no rate; its XHR (`/api/contentstack/getAppData`, captured 2026-12-21 and 12-28) has no stations or prices. The "$0.31-$0.48/kWh" range appears only on blogs (autoedgeview) = not a published network rate -> not used.
- **CIRCLE_K (30)**: `store-locator.circlek.com` uses `api.circlek.com/us/ngrp-store-locator/v1/stations/{fuels,services}` (services list contains `NA_EVCHARGING`), station search endpoint is lazy-loaded and returns fuel/services, not EV tariffs; EV is run through the Circle K Charge app (Driivz). Guessed `/stations?lat=..` -> 404. Not pursued further (30 sites).
- **QUICKCHARGE (44)**: `quikcharge.io/find-a-location/` is a single-site Ghost page (Weymouth MA) with a status widget `quikcharge-api.fly.dev/status` (OCPI-style, one location, tariff_ids only, `/locations` & `/tariffs` 404). No network-wide list.
- **OpConnect (35)**: `opconnect-ev.com` is a B2B WordPress site, no driver map (CDP shows only contact-form XHR); OpConnect app is login-based.
- **CHAEVI (33)**: US site has no public map (`receipt.chaevi.com` receipt lookup only; Korean site `mobile.chaevi.co.kr` is KR stations). dcfctracker/OCM list no prices.

Aggregators checked (step 4): chargingnear.me and chargepeek.com network pages carry prices for <=2 stations per network (copied from AFDC/OCM) -> nothing new. dcfc_tracker already covers Universal 8, SWTCH 7, ZEFNET 1.

## Round 3 (2026-12-29): MERCEDES_BENZ and WALMART
- **MERCEDES_BENZ: already priced, no new source needed.** `worker/src/price.js` `mercedes()` adapter reads the station-page JSON-LD "Price per kWh" on mercedesbenzhpc.com (sitemap index). Worker check: Gaffney SC (AFDC 388205) -> `posted $0.53`, https://mercedesbenzhpc.com/charging-station/sc-gaffney-gaffney-outlet-marketplace/ ; Spotsylvania VA (458949) -> `posted $0.49`, https://mercedesbenzhpc.com/charging-station/va-fredericksburg-spotsylvania-town-center/ . A posted-row plug-in would rank below this live adapter, so none was written. Member/non-member split is not published.
- **WALMART: `walmart.py`** (AFDC `ev_pricing`, 172 sites, 1 request). Walmart's own page `walmart.com/cp/ev/9145505` (and /cp/ev-charging/) returns a PerimeterX "Robot or human?" wall (not touched). dcfc_tracker had only 82 Walmart rows (1 NC). AFDC text is e.g. `$0.49 Peak / $0.27 Off-Peak per kWh`; peak/flat -> price_kwh, off-peak -> tod_text. `asof` = fetch day (AFDC `date_last_confirmed` is Dec 11 or empty). Peak hours are not stated.
- Network average claim (evchargingstations.com): $0.47 on-peak, $0.42 Walmart+ (10% off), off-peak ~$0.29; not used as a number.
