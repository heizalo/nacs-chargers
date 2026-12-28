# Price sources (tesla/price_sources/)

One file per source -> rows of **site-specific, dated $/kWh** -> `POST /prices/ingest` -> the Worker serves them as `source: "posted"`
with a label like `Posted $0.45/kWh (FLO map, Dec 27) · idle $1/min after 10 min`. They rank above AFDC/typical and below live adapters
(ChargePoint, Blink, EA...). Full operating notes: `docs/RUNBOOK.md` -> "Price sources". Always `unset PYTHONPATH` first.

| source | file | covers | rate | posted TTL |
|---|---|---|---|---|
| `flo_map` | flo_map.py | Shell Recharge, EV Connect, FLO DC sites (FLO roaming map backend) | 1 req / 3 s | 7 d |
| `ohio_nevi` | ohio_nevi.py | Ohio NEVI sites (EVgo, Francis/FCN) | 1 GET | 7 d |
| `dcfc_tracker` | dcfc_tracker.py | ~3.3k sites on 25+ third-party networks (EVgo, Red E, Walmart, Rivian, Blink, FCN...) from dcfctracker.com state pages; skips Tesla and networks with a live Worker adapter (ChargePoint, EA, IONNA) | 1 page / 10 s (51 pages, ~9 min), pages cached 20 h; own cron 05:40 (`OWN_CRON`, skipped by `--source all`) | 7 d |
| `lynkwell` | ChargeSmart EV + ViaLynk DC sites (Lynkwell guest-charging tRPC API, no login) | 1 req / 5 s per uncovered site (~200 req, ~20 min), responses cached 20 h | 7 d |
| `universal_ev` | Universal EV sites priced per kWh (only ~5 DC sites; most are per-session) | 1 GET | 7 d |
| `evcs_regional` | EVCS: regional "starts at" DC rate from evcs.com pay-as-you-go page (network-wide, not per station) | 1 GET | 10 d |
| `ocm_export` | ocm_export.py | Open Charge Map export, `$x/kWh` verified >= 2025-01 | git pull | 548 d from asof |

## Run
```
python3 tesla/price_sources.py --source flo_map --dry --limit 5      # test: prints 5 rows, writes/posts nothing
python3 tesla/price_sources.py --source ohio_nevi                    # writes tesla/price_rows/ohio_nevi.json, no post
python3 tesla/price_sources.py --source all --post                   # what the daily cron runs
python3 tesla/price_sources.py --probe                               # health: silent when OK, prints "PROBE FAIL name: reason" otherwise
python3 tesla/price_sources.py --kv                                  # Cloudflare KV writes today (limit 1,000/day)
python3 -I tesla/test_price_sources.py                               # unit tests (no network)
```
Summary line per source: `flo_map: sites=900 rows=640 (71%) changed=12 ... POST /prices/ingest -> HTTP 200 stored=640 written=True`.
`changed` ignores `asof` (only new/different price, fee or text count). `--limit N` rows go to `<source>.smoke.json`, never over the real file.

## Add a source (template: `TEMPLATE.py`)
1. **Find the endpoint.** Public data only: no logins, no captcha/bot-challenge bypass, respect robots/ToS. Open the operator's public map page in Obscura
   with network capture: `node spikes/pricing/obscura_capture.mjs <url>` (CDP Network + fetch/XHR hook; saves JSON responses to a file). Look for an XHR/fetch
   that returns stations with a price/tariff string. Replay it with `curl -A 'nacs-chargers-price-sources/1.0' ...`. If it needs a cookie, token or signed URL: stop, not usable.
2. Copy `TEMPLATE.py` -> `<name>.py`, fill `NAME`, `NETWORKS` (AFDC `ev_network` strings; list them from `tesla/price_rows/_afdc_dc.json`), `fetch_rows`.
3. Save 2-3 real response strings as a fixture in `tesla/fixtures/price_sources/` and add asserts to `tesla/test_price_sources.py`. Run it.
4. `python3 tesla/price_sources.py --source <name> --dry --limit 5` -> expect >= 1 row, sane prices, labels you'd show a driver. Then without `--dry`, then `--post`.
5. Nothing to register: `--source all` (cron) and `--probe` discover it automatically. Tell Sol the new source name; add a row to the table above.

## Rules every source obeys
- <= 1 request / 3 s per host (`rate_limit_s`), polite UA (`_common.UA`), backoff on 429/5xx, **stop the run after 3 consecutive errors** (`Http` does it; never catch `Stop`).
- Raise on a changed API shape; never return made-up rows. The runner won't post an empty result, or one that dropped under 50% of the previous row count.
- Emit the AFDC site's network/lat/lon. One row per site; the runner dedupes to one per network+geohash6 (newest asof).
- Never print PIN/VIN/tokens. The runner sends the PIN with curl `-H @-` from `~/.secrets/tesla/pin.txt`.
- Precedence among posted rows: first-party sources (flo_map, ohio_nevi, ocm_export) beat aggregator rows (`POSTED_LOW` in `worker/src/coverage.js`, now `dcfc_tracker`) even when the aggregator's asof is newer; among equals the newest asof wins. A Worker live adapter (ChargePoint, EA, IONNA, Mercedes, Blink flexible) always beats every posted row.
- Scraped HTML sources (`dcfc_tracker`): pages only, never `/api/`; browser UA; `Http.req(..., raw=True, ua=..., stop_on=(403,429))` stops the run on the first 403/429.
