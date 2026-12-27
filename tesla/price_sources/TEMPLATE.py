"""TEMPLATE: copy to price_sources/<mysource>.py (lowercase, [a-z0-9_]). The runner auto-discovers it; nothing else to register.
How (<30 lines): 1) NAME = the --source name. 2) NETWORKS = AFDC `ev_network` strings you can price (run
`python3 -c "import json;print({s['network'] for s in json.load(open('tesla/price_rows/_afdc_dc.json'))})"` to see them).
3) fetch_rows(afdc_sites, limit, log) returns rows; use Http (rate limit + backoff + stop after 3 errors) and Sites.near() to match AFDC within 150 m.
   Emit the AFDC site's network/lat/lon (not the source's), so the Worker's 150 m + same-network match always hits.
4) Test: `python3 tesla/price_sources.py --source mysource --dry --limit 5`, add a fixture test to tesla/test_price_sources.py.
Row: {network, lat, lon, price_kwh, session_fee?, idle_fee_text? ('$1/min after 10 min'), tod_text?, asof 'YYYY-MM-DD', src (card label), source_url}."""
import datetime
from ._common import Http, Sites   # Http(rate_limit_s, log).req(method, url, body) -> parsed JSON | None (404); raises Stop on 3 consecutive errors

NAME = "template"
NETWORKS = ["EV Connect"]      # AFDC ev_network ids
rate_limit_s = 3.0             # seconds between requests to the source's host (0 for local files)
TTL_DAYS = 7                   # rows die this many days after asof if the source stops posting
SRC = "My source"              # shown on the card: "Posted $0.45/kWh (My source, Dec 27)"
STATS = {}                     # optional: STATS['sites'] = how many sites the source listed (for the summary %)


def fetch_rows(afdc_sites, limit, log):
    j = Http(rate_limit_s, log).req("GET", "https://example.com/api/stations")   # 1) fetch
    if not isinstance(j, list):
        raise ValueError("unexpected shape (API changed?)")                      # raise, don't return []: the runner reports it and posts nothing
    idx, rows = Sites([s for s in afdc_sites if s["network"] in NETWORKS]), []
    for st in j[:limit] if limit else j:                                        # 2) --limit N must cap the work
        m = idx.near(st["lat"], st["lon"], 150)                                  # 3) match AFDC within 150 m
        if m and 0.05 <= st["price"] <= 2.0:                                     # 4) sanity range; never guess
            s = m[0]
            rows.append({"network": s["network"], "lat": s["lat"], "lon": s["lon"], "price_kwh": st["price"], "asof": datetime.date.today().isoformat(),
                         "src": SRC, "source_url": "https://example.com/"})
    return rows
