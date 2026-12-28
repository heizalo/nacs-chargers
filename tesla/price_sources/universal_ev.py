"""Universal EV Charging locator backend (public, no login): GET api.universalevcharging.com/api/Places/map-locations?lat&lon&range=1000
-> every site (~340) with dcFast2Rate + dcFastRateUnit (KWH | Session | Min). The page location.universalevcharging.com/ev-charging-locator calls it itself.
Only KWH-unit sites become rows (Session-priced sites charge a flat $15-20 per session: no $/kWh, never converted). One request per run."""
import datetime
from ._common import Http, Sites

NAME = "universal_ev"
NETWORKS = ["UNIVERSAL"]
rate_limit_s = 3.0
TTL_DAYS = 7
SRC = "Universal EV site rate"
STATS = {}
URL = "https://api.universalevcharging.com/api/Places/map-locations?lat=39.8283&lon=-98.5795&range=1000"


def site_rate(st):
    """-> price/kWh for DC fast, or None (session/min priced, out of range, no DC charger)."""
    if (st.get("dcFastRateUnit") or "").upper() != "KWH" or st.get("status") != "Active":
        return None
    if not any(c.get("chargerType") == "DC Fast" for c in st.get("chargePointViews", [])):
        return None
    p = st.get("dcFast2Rate")
    return float(p) if isinstance(p, (int, float)) and 0.05 <= p <= 2.0 else None


def fetch_rows(afdc_sites, limit, log):
    j = Http(rate_limit_s, log).req("GET", URL, timeout=90)
    if not isinstance(j, list) or (j and "dcFast2Rate" not in j[0]):
        raise ValueError("unexpected shape (API changed?)")
    idx, rows, today, seen = Sites([s for s in afdc_sites if s["network"] in NETWORKS]), [], datetime.date.today().isoformat(), set()
    STATS["sites"] = len(idx.g and [1 for v in idx.g.values() for _ in v])
    for st in j:
        a = st.get("address") or {}
        try:
            la, lo = float(a["lat"]), float(a["long"])
        except (KeyError, TypeError, ValueError):
            continue
        p = site_rate(st)
        m = idx.near(la, lo, 150) if p else None
        if m and m[0]["id"] not in seen:
            seen.add(m[0]["id"]); s = m[0]
            rows.append({"network": s["network"], "lat": s["lat"], "lon": s["lon"], "price_kwh": p, "asof": today, "src": SRC,
                         "source_url": "https://location.universalevcharging.com/ev-charging-locator", "_afdc_id": s["id"]})
            if limit and len(rows) >= limit:
                break
    return rows
