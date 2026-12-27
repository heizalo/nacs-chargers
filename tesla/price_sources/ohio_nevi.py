"""Ohio NEVI public API (api.etch.app/nevi, docs https://etchgis.github.io/nevi-public-api-docs/): live per-port price for NEVI-funded Ohio DC sites.
One GET returns every location (~18); ports carry `price` ($/kWh). Matched to AFDC within 150 m + operator->network."""
import datetime, re
from ._common import Http, Sites

NAME = "ohio_nevi"
NETWORKS = ["eVgo Network", "FCN", "ChargePoint Network", "Electrify America", "EV Connect", "Blink Network", "RED_E", "IONNA"]
rate_limit_s = 3.0
TTL_DAYS = 7
SRC = "Ohio NEVI"
URL = "https://api.etch.app/nevi/locations"
STATS = {}   # runner reads STATS['sites'] for the summary line
# NEVI operator name regex -> regex on the AFDC ev_network string (AFDC strings seen: 'eVgo Network', 'Francis Energy', ...)
OP = [(r"evgo", r"^evgo"), (r"francis", r"^fcn|francis"), (r"chargepoint", r"chargepoint"), (r"electrify", r"electrify"), (r"ev\s*connect", r"evconnect"),
      (r"blink", r"blink"), (r"red\s*e", r"^rede"), (r"ionna", r"ionna")]


def parse_location(loc):
    """-> (lat, lon, operator, price_kwh, tod_text) or None. price = highest port price (ports may differ); tod_text notes a range."""
    ps = sorted({float(p["price"]) for p in loc.get("ports", []) if isinstance(p.get("price"), (int, float)) and 0.05 <= p["price"] <= 2.0})
    c = loc.get("coordinates") or {}
    if not ps or c.get("lat") is None or c.get("long") is None:
        return None
    return c["lat"], c["long"], (loc.get("operator") or {}).get("name", ""), ps[-1], (f"port prices ${ps[0]:.2f}-${ps[-1]:.2f}" if len(ps) > 1 else None)


def fetch_rows(afdc_sites, limit, log):
    j = Http(rate_limit_s, log).req("GET", URL)
    locs = (j or {}).get("locations")
    if not isinstance(locs, list):
        raise ValueError("no 'locations' list (API changed?)")
    idx = Sites([s for s in afdc_sites if s["state"] == "OH"])
    STATS["sites"] = len(locs)
    today, rows = datetime.datetime.utcnow().strftime("%Y-%m-%d"), []
    for loc in locs[:limit] if limit else locs:
        r = parse_location(loc)
        if not r:
            continue
        la, lo, op, price, tod = r
        want = next((n for o, n in OP if re.search(o, op, re.I)), None)
        norm = lambda s: re.sub(r"[^a-z0-9]", "", s["network"].lower())
        m = idx.near(la, lo, 150, lambda s: want is not None and re.search(want, norm(s)))
        if m:
            s = m[0]
            rows.append({"network": s["network"], "lat": s["lat"], "lon": s["lon"], "price_kwh": price, "tod_text": tod, "asof": today, "src": SRC,
                         "source_url": "https://etchgis.github.io/nevi-public-api-docs/"})
    log(f"ohio_nevi: {len(locs)} locations, {len(rows)} matched to AFDC")
    return rows
