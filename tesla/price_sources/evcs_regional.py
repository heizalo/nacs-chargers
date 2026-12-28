"""EVCS network-wide REGIONAL DC fast rate (public pricing page, no login): https://www.evcs.com/plans/pay-as-you-go
Table "Region | DC Fast Price* | L2 Price*" ("*Pricing starts at listed amount") + "$0.99 Session Fee". EVCS has no per-station price feed
(station pages and subscriptions.evcs.com carry no price; exact price is only in the app). So each EVCS AFDC site gets its region's
"starts at" rate, labelled as a regional/network rate, never as the site's exact price. Region = distance zone around the table's cities
(LA 75 km, SF Bay 70 km, San Diego 45 km, Sacramento 40 km), other CA = 'Other CA', WA/OR = 'WA / OR'. One request per run."""
import datetime, re
from ._common import Http, hav

NAME = "evcs_regional"
NETWORKS = ["EVCS"]
rate_limit_s = 3.0
TTL_DAYS = 10
SRC = "EVCS regional rate (starts at)"
STATS = {}
URL = "https://www.evcs.com/plans/pay-as-you-go"
ZONES = [("San Diego", 32.72, -117.16, 45), ("Los Angeles", 34.05, -118.25, 75), ("San Francisco", 37.72, -122.20, 70), ("Sacramento", 38.58, -121.49, 40)]
KEY = {"Los Angeles": "los angeles", "Sacramento": "sacramento", "San Francisco": "san francisco", "San Diego": "san diego"}


def parse_table(html):
    """-> {region_lowercase: dc_price, ..., 'fee': session_fee}. Raises if the table shape changed."""
    t = re.sub(r"<script.*?</script>|<style.*?</style>", " ", html, flags=re.S | re.I)
    t = re.sub(r"<[^>]*>", "\n", t)
    t = [x.strip() for x in t.split("\n") if x.strip()]
    out, i = {}, 0
    while i < len(t) - 2:
        m1, m2 = re.fullmatch(r"\$(\d*\.\d+)/kWh", t[i + 1]), re.fullmatch(r"\$(\d*\.\d+)/kWh", t[i + 2])
        if m1 and m2 and not t[i].startswith("$"):
            out[t[i].lower()] = float(m1.group(1))
            i += 3
        else:
            i += 1
    fee = re.search(r"\$(\d*\.\d+)\s*Session Fee", re.sub(r"<[^>]*>", " ", html))
    out["fee"] = float(fee.group(1)) if fee else None
    if not all(k in out for k in ("los angeles", "san diego", "sacramento", "san francisco / bay area", "wa / or")) or not any(k.startswith("other ca") for k in out):
        raise ValueError("EVCS pay-as-you-go table changed (regions missing)")
    return out


def region_price(tab, s):
    if s["state"] in ("WA", "OR"):
        return tab["wa / or"]
    if s["state"] != "CA":
        return None
    for name, la, lo, km in ZONES:
        if hav(s["lat"], s["lon"], la, lo) <= km * 1000:
            return tab["san francisco / bay area" if name == "San Francisco" else name.lower()]
    return next(v for k, v in tab.items() if k.startswith("other ca"))


def fetch_rows(afdc_sites, limit, log):
    html = Http(rate_limit_s, log).req("GET", URL, raw=True)
    if not html:
        raise ValueError("EVCS pricing page empty")
    tab, today, rows = parse_table(html), datetime.date.today().isoformat(), []
    sites = [s for s in afdc_sites if s["network"] in NETWORKS]
    STATS["sites"] = len(sites)
    for s in sites[:limit] if limit else sites:
        p = region_price(tab, s)
        if p and 0.05 <= p <= 2.0:
            r = {"network": s["network"], "lat": s["lat"], "lon": s["lon"], "price_kwh": p, "asof": today, "src": SRC, "source_url": URL,
                 "tod_text": "regional rate, starts at; exact price in EVCS app", "_afdc_id": s["id"]}
            if tab["fee"]:
                r["session_fee"] = tab["fee"]
            rows.append(r)
    return rows
