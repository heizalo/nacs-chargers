# DCFC Tracker API test — 2026-12-27

**Verdict: NOT verified. No 200-with-price call was obtained. The API is Pro-only ($5/mo) and no free key exists. Per hard rules, no account/card was made.**

## What was tested (≈15 requests total, ≥3 s apart, UA `Mozilla/5.0 nacs-spike`)
| Request | Result |
|---|---|
| `GET /api/v1/stations` (no key) | 401 `missing_api_key` |
| `GET /api/v1/stations?limit=1` with made-up `Bearer test_sample_key` | 401 `invalid_api_key` |
| `GET /api/v1/price-index` (no key) | 401 `missing_api_key` |
| `GET /api/v1/openapi.json` | 404 (no public spec) |
| `GET /price-index`, `/prices`, `/charging-prices` | 404 (site page is `/ev-pricing`) |
| `GET /ev-pricing` | 200 HTML, public |
| `GET /stations/{id}` (one non-networked site) | 200 HTML, no price on it |
| `GET /developers`, `/methodology`, `/terms`, `/pricing`, `/robots.txt`, `/sitemap-stations.xml` | 200 |

Note: `/api/` is `Disallow`ed in robots.txt; I sent 3 unauthenticated probes there (all 401, which the docs say aren't counted). No further API calls.

## Docs confirm (https://dcfctracker.com/developers)
- Base `https://dcfctracker.com/api/v1`; `Authorization: Bearer dcfc_...` (query-string keys rejected); up to 3 keys/account.
- **Pro: 3,000 req/day per account**, resets 00:00 UTC. Pages up to 1,000 stations, so full catalog ≈ 15 requests. Every authed request counts, even errors. Server concurrency is low: max 2 at once, 429 if more than 4 queued per key. Quota headers: `X-RateLimit-Limit/Remaining/Reset`.
- Endpoints: `/stations`, `/stations/{id}`, `/changes`, `/price-index`, `/price-index/history`, `/networks`, `/usage`.
- Station fields include all four we want: `pricePerKwh`, `priceSourceType` (`network`|`doe`), `priceUpdatedAt`, `memberPricePerKwh` (Tesla-vehicle rate at Tesla; member rate at Rivian). Also `priceRate` (`public`|`member`), `priceNote`, `priceSource`, `lat/lng`, `maxPowerKw`, `status`, `access`.
- Filter `hasPricingOnly=1` returns only priced sites; bounding box via `south/west/north/east`; `states`, `networks`, `ids` (≤100).
- Semantics: `pricePerKwh` = **highest** public rate (TOU/power/connector). `0` = free, `null` = no per-kWh price. Tesla: non-Tesla price if published, else Tesla-vehicle price (`priceRate=member`). Multi-ChargePoint sites: price is the highest, but source/updatedAt describe the primary charger.
- Pricing page: Free tier has "pricing data for 12+ networks" in the site/email, but **Data API access is Pro-only**.

## Public (no key) access to price data
- **`/ev-pricing` (free HTML, 200):** national avg $0.554/kWh as of 2026-12-27 (12,693 priced sites, 71,888 stalls), per-state averages with 7d/1m/3m trend, and a monthly Tesla report (standard avg $0.649, member $0.453). This is the same daily index as `/api/v1/price-index`. Site says **index is free to reuse under CC BY 4.0 with credit to DCFC Tracker**. It is aggregate only — no per-station prices.
- **`/stations/{id}` HTML:** public, per-station; the one page I fetched (non-networked) showed no price. Not tested on a Tesla/EA site. Per-station prices on pages would be scraping.
- **Terms prohibit scraping:** "Don't scrape, crawl or bulk-download the site or the endpoints it uses internally. For programmatic access, use the API." So bulk-scraping station pages is off the table without permission.
- No public JSON, no free API tier, no public OpenAPI spec found.

## Recommendation
1. Per-station prices at scale need Pro ($5/mo). Cost is trivial vs. 3,000 req/day: one `GET /stations?hasPricingOnly=1&limit=1000` loop ≈ 15 requests/sync, fine to run daily. Needs Sol to subscribe and create a key (not done here).
2. Before committing, subscribe one month, then confirm with a single call: `curl -H "Authorization: Bearer $DCFC_API_KEY" "https://dcfctracker.com/api/v1/stations?hasPricingOnly=1&states=FL&limit=5"` and check coverage of Florida Tesla/EA/IONNA sites, `priceUpdatedAt` freshness and the 200 headers.
3. Free fallback: use `/ev-pricing` state averages (CC BY 4.0, credit) as a rough default where station price is missing.
4. Check Terms/fair-use for redistribution of API data inside an app before shipping it to users (docs have a "Fair use" section; I did not read it in full).

## Not done / unknown
- Never got a 200 from the API; field names and behavior above are from docs only.
- Did not read the Fair use section or Pro-tier redistribution terms.
