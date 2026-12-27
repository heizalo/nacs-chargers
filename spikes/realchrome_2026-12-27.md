# Real headed Chrome spike — 2026-12-27

Tool: `tesla/realchrome/cdp.py` (stdlib; `ensure/page/network_capture/evaluate/click/screenshot`), dedicated profile
`~/.hermes/state/nacs_chrome`, CDP :9444. No logins, no captchas hit, ~25 interactions, ≥3 s between navigations per host.

## Findings
| Site | Real Chrome passes wall? | Station list delivered by | Per-site price on website? | curl replay, no cookies |
|---|---|---|---|---|
| EVgo | **Yes** (no challenge shown; no clearance cookie was ever stored — only GA/Osano cookies) | **Not an API.** Embedded in the page HTML as streamed Next.js RSC (`self.__next_f`): 694 sites `{id,lat,lng,address1,displayName,stalls}` (saved: `evidence/realchrome/evgo_sites_from_rsc.json`). Map is Google Maps JS; its calls are Google-only. | **No — app-only.** Card says "Download the EVgo app to view real-time pricing"; detail page same + generic "Pricing…determined by charger location, your plan…". | **429** (Vercel checkpoint, 25 KB page) for the page, the site page and the `_rsc` URL, even with full Chrome headers + HTTP/2. No cookie exists to replay. |
| EVgo station detail | — | Click marker → `GET /find-a-charger/?lat&lng&z&siteId=73807&_rsc=<hash>` (headers `RSC`, `Next-Router-State-Tree`, `Next-Url`; no auth) and prefetch `/find-a-charger/ga/atlanta/73807/?_rsc=`. Returns RSC text: name, address, charger names/kW/connectors (e.g. Raven/Spike 100 kW CCS+CHAdeMO). | No price field anywhere (only JSON-LD app `price:0`). | 429 as above |
| Electrify America | **Yes** | `GET https://elam-bucket-prod-1.s3.amazonaws.com/locations.json?X-Amz-…` — S3 **presigned URL, expires in 60 s, signed in-browser with temp STS token** (1354 sites: id, name, address, lat/lng, status, isCcs/isNacs…). Detail: `…/station-cache/<siteId>.json` same presign. | **No — app-only** ("View up-to-date pricing … in the mobile app"; "Pricing for DC fast charging is determined by… Real-time pricing is available in the app"). Evidence `ea_station.png` (Kroger 672, #210088). | Not replayable (URL expires in 60 s; source of the temp credentials not found — not chased since there is no price in it). |
| Francis (Zendesk) | **Yes** (Cloudflare "Just a moment" cleared on its own) | Zendesk Help Center API, public JSON | **Yes, but network-wide only**: DC "$0.39/min + $1.00 session fee in most areas", L2 "$1.25/h + $1.00", "some regions per-kWh" (article 4434557693467, updated 2023-06-16); plus "Oklahoma kWh tax" article. Not per-site. | **Article HTML page: 403 (Cloudflare).** **`/api/v2/help_center/en-us/articles/<id>.json` and `articles.json?per_page=100` (82 articles): 200 with plain curl, default UA, no cookies**, body contains the $0.39 text. |

Cookies on evgo.com (names / expiry, values not read): `_ga` (~2 y), `_ga_P39N6SGKJR` (~2 y), `osano_consentmanager(_uuid)` (~1 y), `_gid` (1 day). None is a bot-clearance cookie.
Why curl still fails on EVgo while Chrome passes without any cookie: the check is evidently by client fingerprint (TLS/HTTP2/JS), not a replayable token — so nothing to copy into a Worker.

## Evidence
`evidence/realchrome/`: `evgo_station.png` (station card Kroger Ripplewater Village, Atlanta), `evgo_station_detail_page.png` (the "Download the EVgo app to view real-time pricing" banner), `evgo_atlanta.png`, `ea_station.png`, `ea_locate.png`, `francis_pricing.png`, `francis_help.png`, `evgo_sites_from_rsc.json`.

## Build recommendation
**(a) Direct Worker adapter**
- **Francis**: Zendesk JSON API (`/api/v2/help_center/en-us/articles/4434557693467.json`) works from plain curl/Worker. Use it as a network-wide DC/L2 rate source (low confidence: article dated 2023, "most areas"; watch `updated_at`, and the Oklahoma tax article).

**(b) Daily Mac job through real Chrome (source file whose `fetch_rows` drives `cdp.py`)**
- **EVgo site list** (id, lat/lng, address, stall count, connector kW per site via the `siteId` RSC): worth it only as a *station inventory / coverage* source; it carries **no prices**. `fetch_rows`: `page(find-a-charger URL)` → `evaluate` the `__next_f` join → parse the 694 JSON lines. One page load, no clicking.
- **EA site list**: `page(locate-charger)` and `network_capture` the `locations.json` response (the presign must be minted by the page, so only the browser can get it). Inventory only; no prices.

**(c) Impossible (from the website)**
- **Per-site EVgo pricing** and **per-site Electrify America pricing**: both sites deliberately say price is in the mobile app/at the charger. Only route would be the apps' private APIs (needs an account / app traffic) — out of scope under the no-login rule. Use generic published tariffs (EVgo Rates & Plans, EA pricing pages) as network-level numbers instead.

Caveat: real Chrome here is headed on Sol's screen; a launchd job needs the window; rate-limit ≥3 s/host kept in `cdp.page`.
