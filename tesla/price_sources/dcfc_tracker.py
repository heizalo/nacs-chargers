"""DCFC Tracker (dcfctracker.com) state pages: every DC fast site with a per-station '$0.54/kWh'. Third-party networks only (Tesla excluded).
Pages only (never /api/), 1 request / 10 s, browser UA, stop on 403/429 or 3 errors, 1 pass/day (pages cached 20 h). Approved by Sol 2026-12-28.
Station ids on the page ARE AFDC ids (verified on GA), so match by id and emit the AFDC site's network/lat/lon. Prices are parsed from the HTML cards;
the RSC payload only repeats the same React props (no lat/lng/price fields), so there is no better structured source."""
import datetime, re, time
from pathlib import Path
from ._common import Http

NAME = "dcfc_tracker"
NETWORKS = []          # rows come from AFDC ids, not a fixed network list
SKIP = {"Tesla", "Tesla Destination"}   # Sol wants third-party networks only
# Networks whose Worker live adapter returns a real DC per-kWh price (ChargePoint, IONNA): posted rows would be dead weight in posted:idx
# (parsed on every cold lookup), so skip them. Electrify America is NOT skipped: its adapter is per-minute in some states (GA) and
# since Worker 9a66223 a weak live result yields to a posted per-kWh row, so DCFC Tracker is EA's per-kWh source.
SKIP |= {"ChargePoint Network", "IONNA"}
rate_limit_s = 10.0
TTL_DAYS = 7
OWN_CRON = True        # ~9 min at 1 req/10 s; `--source all` skips it (flo_map alone is ~66 min): cron `NACS DCFC Tracker daily` 05:40 -> nacs_dcfc_tracker_daily.sh
SRC = "DCFC Tracker"
STATS = {}
STATES = "AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY".split()
BROWSER_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15"
CACHE = Path.home() / ".hermes/cache/scratch/dcfc"
CARD = re.compile(r'<a class="group[^>]*href="/stations/(\d+)">(.*?)</a>', re.S)
PRICE = re.compile(r'<span class="font-data">\$(\d+(?:\.\d+)?)/kWh</span>')


def parse_state(html):
    """State page HTML -> [(station_id, badge_network, price_kwh|None)] from the 'All Stations' grid only (not Latest opening / Recent changes)."""
    i = html.find('<div class="space-y-14">')
    if i < 0:
        raise ValueError("no 'All Stations' grid (page layout changed?)")
    out = []
    for sid, body in CARD.findall(html, i):
        b = re.search(r'background-color:#\w+">([^<]+)</span>', body)
        p = PRICE.search(body)
        out.append((int(sid), b.group(1) if b else "", float(p.group(1)) if p else None))
    if not out:
        raise ValueError("'All Stations' grid has no station cards (page layout changed?)")
    return out


def page(http, st):
    f = CACHE / (st + ".html")
    if f.exists() and time.time() - f.stat().st_mtime < 20 * 3600:   # also enforces <= 1 pass per day
        return f.read_text()
    html = http.req("GET", f"https://dcfctracker.com/states/{st}", raw=True, ua=BROWSER_UA, stop_on=(403, 429), timeout=60)
    if html:
        CACHE.mkdir(parents=True, exist_ok=True)
        f.write_text(html)
    return html


def fetch_rows(afdc_sites, limit, log):
    by_id = {s["id"]: s for s in afdc_sites}
    http, today = Http(rate_limit_s, log), datetime.datetime.utcnow().strftime("%Y-%m-%d")
    rows, seen, hit, listed = [], 0, 0, 0
    for st in (["GA"] if limit else STATES):   # --limit = GA page only (and at most N rows)
        html = page(http, st)
        if html is None:
            log(f"dcfc_tracker: {st} page 404, skipped")
            continue
        for sid, badge, price in parse_state(html):
            if badge == "Tesla":
                continue
            seen += 1
            s = by_id.get(sid)
            hit += s is not None
            if s is None or s["network"] in SKIP or price is None or not 0.05 <= price <= 2.0:
                continue
            rows.append({"network": s["network"], "lat": s["lat"], "lon": s["lon"], "price_kwh": price, "asof": today, "src": SRC,
                         "source_url": f"https://dcfctracker.com/states/{st}", "_afdc_id": sid, "_badge": badge})
        if limit and len(rows) >= limit:
            rows = rows[:limit]
            break
        log(f"dcfc_tracker: {st} done, non-Tesla stations={seen} matched_by_id={hit} rows={len(rows)}")
    STATS["sites"] = seen
    STATS["matched"] = hit
    import collections
    log("dcfc_tracker: rows per network " + ", ".join(f"{k}={v}" for k, v in collections.Counter(r["network"] for r in rows).most_common()))
    log(f"dcfc_tracker: non-Tesla stations listed={seen}, AFDC id match={hit} ({100 * hit // max(seen, 1)}%), priced rows={len(rows)}, requests={http.n}")
    return rows
