"""FLO roaming map API (public, no login): Shell Recharge, EV Connect and FLO DC sites with tariff text.
POST emobility.servicesflo.com/v3.0/map/markers/search (tiles) -> parks[]; GET /v3.0/parks/station/{stationId} -> stations[].tariff.description.{en,fr}.
Approved by Sol 2026-12-27. <= 1 req / 3 s, polite UA, stop after 3 consecutive errors (see _common.Http)."""
import math, re
from ._common import Http, Sites

NAME = "flo_map"
OWN_CRON = True        # ~66 min / 1,278 req; `--source all` skips it (the shared 05:10 job timed out at 3600 s on 2026-12-28). Own cron -> ~/.hermes/scripts/nacs_price_source_one.sh flo_map
NETWORKS = ["SHELL_RECHARGE", "EV Connect", "FLO"]          # AFDC ev_network ids we can price
FLO_NET = {"SHELL_RECHARGE": {9}, "EV Connect": {14}, "FLO": {1, 6, 15, 21}}   # FLO /map/networks ids
rate_limit_s = 3.0
TTL_DAYS = 7        # posted rows die 7 days after asof if this source stops posting
STATS = {}   # runner reads STATS['sites']
SRC = "FLO map"     # label shown on the card: "Posted $0.45/kWh (FLO map, Dec 27)"
BASE = "https://emobility.servicesflo.com/v3.0"
PAT = r"\$?\s*(\d*[.,]\d+|\d+)\s*(?:\$US\s*)?(?:\(USD\)\s*)?"   # 0.45 / $0.45 / 0,40 $US (USD)
KWH = re.compile(PAT + r"(?:per\s*|par\s*|/\s*)kwh", re.I)
FLAT = re.compile(r"flat fee:?\s*\$?\s*(\d*\.\d+|\d+)", re.I)
IDLE = re.compile(r"\$\s*(\d*\.\d+|\d+)\s*per\s*minute\s*for\s*idle\s*after\s*(\d+)\s*min", re.I)
THEN = re.compile(r"(for first \d+ minutes?, then \$[\d.]+\s*/\s*\w+)", re.I)


def _f(x):
    return float(x.replace(",", "."))


def _money(x):
    return ("%.2f" % x).rstrip("0").rstrip(".") if x != int(x) else str(int(x))


def parse_tariff(desc):
    """FLO tariff description {en,fr} -> {price_kwh, session_fee, idle_fee_text, tod_text} or None if no $/kWh found.
    Only the first paragraph is read (the rest is the standard 'Review parking signage' footer)."""
    t = (desc or {}).get("en") or (desc or {}).get("fr") or ""
    t = t.split("\n\n")[0].strip()
    prices = [_f(m.group(1)) for m in KWH.finditer(t)]
    prices = [p for p in prices if 0.05 <= p <= 2.0]
    if not prices:
        return None
    out = {"price_kwh": max(prices), "session_fee": None, "idle_fee_text": None, "tod_text": None}
    m = FLAT.search(t)
    if m and 0 < _f(m.group(1)) <= 10:
        out["session_fee"] = _f(m.group(1))
    m = IDLE.search(t)
    if m:
        out["idle_fee_text"] = f"${_money(float(m.group(1)))}/min after {m.group(2)} min"
    m = THEN.search(t)
    if m:
        out["tod_text"] = re.sub(r"\s+", " ", m.group(1)).replace("minutes", "min").replace("minute", "min")[:100]
    if len(set(prices)) > 1:   # several rates (time-of-day): show the highest, keep the text
        out["tod_text"] = ("rates vary: " + re.sub(r"\s+", " ", t))[:100]
    return out


def _tile(http, la0, lo0, la1, lo1, parks, log, depth=0):
    body = {"zoomLevel": 20, "bounds": {"SouthWest": {"Latitude": la0, "Longitude": lo0}, "NorthEast": {"Latitude": la1, "Longitude": lo1}},
            "filter": {"networkIds": sorted({n for v in FLO_NET.values() for n in v})}}
    j = http.req("POST", BASE + "/map/markers/search", body)
    ps = (j or {}).get("parks")
    if ps is None:
        raise ValueError("markers/search: no 'parks' key (API changed?)")
    if len(ps) >= 480 and depth < 4:   # the API caps a response at 500 parks: split the tile in four
        mla, mlo = (la0 + la1) / 2, (lo0 + lo1) / 2
        for a, b, c, d in ((la0, lo0, mla, mlo), (la0, mlo, mla, lo1), (mla, lo0, la1, mlo), (mla, mlo, la1, lo1)):
            _tile(http, a, b, c, d, parks, log, depth + 1)
        return
    for p in ps:
        sts = [s for s in p.get("stations", []) if s.get("level") == "L3"]
        if sts:
            parks[p["id"]] = {"id": p["id"], "net": p["networkId"], "lat": p["geoCoordinates"]["latitude"], "lon": p["geoCoordinates"]["longitude"], "stations": [s["id"] for s in sts]}


def fetch_rows(afdc_sites, limit, log):
    sites = sorted((s for s in afdc_sites if s["network"] in NETWORKS), key=lambda s: s["id"])
    if limit and len(sites) > limit:   # even stride, not "first N": spreads over states
        step = len(sites) / limit
        sites = [sites[int(i * step)] for i in range(limit)]
    STATS["sites"] = len(sites)
    log(f"flo_map: {len(sites)} AFDC target sites")
    http, cell = Http(rate_limit_s, log), (0.1 if limit else 1.0)
    cells = sorted({(math.floor(s["lat"] / cell), math.floor(s["lon"] / cell)) for s in sites})
    parks = {}
    for i, (a, b) in enumerate(cells):
        _tile(http, a * cell - 0.003, b * cell - 0.003, (a + 1) * cell + 0.003, (b + 1) * cell + 0.003, parks, log)
        if i % 25 == 0:
            log(f"flo_map: tile {i + 1}/{len(cells)} parks={len(parks)} requests={http.n}")
    idx = Sites([{"lat": p["lat"], "lon": p["lon"], "park": p} for p in parks.values()])
    rows, detail, today = [], {}, __import__("datetime").datetime.utcnow().strftime("%Y-%m-%d")
    for k, s in enumerate(sites):
        m = idx.near(s["lat"], s["lon"], 150, lambda x, s=s: x["park"]["net"] in FLO_NET[s["network"]])
        if not m:
            continue
        park = m[0]["park"]
        if park["id"] not in detail:
            tar = None
            for sid in park["stations"][:2]:   # detail is per station id (park id 404s); 2nd try only if the first has no tariff
                d = http.req("GET", BASE + "/parks/station/" + sid)
                tar = next((parse_tariff(st["tariff"]["description"]) for st in (d or {}).get("stations", []) if (st.get("tariff") or {}).get("description")), None)
                if tar:
                    break
            detail[park["id"]] = tar
            if len(detail) % 50 == 0:
                log(f"flo_map: details {len(detail)} requests={http.n}")
        tar = detail[park["id"]]
        if tar:
            rows.append({"network": s["network"], "lat": s["lat"], "lon": s["lon"], "asof": today, "src": SRC, "source_url": "https://www.flo.com/flo-network/", **tar, "_afdc_id": s["id"]})
    log(f"flo_map: {len(parks)} L3 parks seen, {len(detail)} details, {http.n} requests")
    return rows
