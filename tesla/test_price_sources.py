#!/usr/bin/env python3
"""python3 -I tesla/test_price_sources.py  -- no network. Fixtures in tesla/fixtures/price_sources/ are REAL captures (2026-12-27)."""
import json, sys, datetime
from pathlib import Path
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import price_sources.flo_map as flo, price_sources.ohio_nevi as nevi, price_sources.ocm_export as ocm
from price_sources._common import geohash, Sites
import importlib.util
spec = importlib.util.spec_from_file_location("runner", HERE / "price_sources.py"); runner = importlib.util.module_from_spec(spec); spec.loader.exec_module(runner)
FX = HERE / "fixtures/price_sources"

# geohash parity with worker/src/coverage.js (values printed by node)
assert (geohash(28.4, -81.5), geohash(39.83162, -84.63008), geohash(-33.9, 151.2)) == ("djn196", "dp5fd5", "r3gx0s")

# --- FLO tariff parser on the real strings ---
T = lambda s: flo.parse_tariff({"en": s + "\n\nReview parking signage. Separate parking fees and restrictions may apply."})
assert T("Mon-Sun (12AM-12AM) / ALL: $0.45 per kWh plus $1.0 per Minute for idle after 10 minutes (Fee: 1.95% plus taxes)") == \
    {"price_kwh": 0.45, "session_fee": None, "idle_fee_text": "$1/min after 10 min", "tod_text": None}
assert T("Mon-Sun (12AM-12AM) / ALL: $0.35 per kWh")["price_kwh"] == 0.35
assert T("Flat fee: 0.29 + 0.42/kWh") == {"price_kwh": 0.42, "session_fee": 0.29, "idle_fee_text": None, "tod_text": None}
assert T("0.42/kWh + Flat fee: 0.30")["session_fee"] == 0.30
assert T("$0.21 (USD) per kWh until unplugged")["price_kwh"] == 0.21
assert flo.parse_tariff({"fr": "0,55 $US (USD) par kWh\n\nConsultez"})["price_kwh"] == 0.55
assert T("$0.65/kWh")["price_kwh"] == 0.65
r = T("$0.40/kWh for first 30 minutes, then $5/hour"); assert r["price_kwh"] == 0.40 and r["tod_text"] == "for first 30 min, then $5/hour", r
r = T("Mon-Fri (6AM-9PM) / ALL: $0.50 per kWh; Mon-Fri (9PM-6AM) / ALL: $0.30 per kWh"); assert r["price_kwh"] == 0.50 and r["tod_text"].startswith("rates vary")
assert flo.parse_tariff({"en": "Free"}) is None and flo.parse_tariff(None) is None and T("$9.00 per kWh") is None  # out of range = no price, never guessed
# every captured real tariff parses
for x in json.load(open(FX / "flo_details.json")):
    for s in x["detail"]["stations"]:
        assert flo.parse_tariff(s["tariff"]["description"]), s["tariff"]["description"]

# --- FLO fetch_rows end to end with a fake Http (tile -> match within 150 m + network -> detail) ---
fx = json.load(open(FX / "flo_details.json"))
shell = next(x for x in fx if x["park"]["networkId"] == 9 and "$1.0 per Minute" in json.dumps(x["detail"]))
class FakeHttp:
    n = 0
    def __init__(s, *a): pass
    def req(s, m, url, body=None):
        if m == "POST":
            return {"parks": [shell["park"]], "clusters": []}
        return shell["detail"] if url.endswith(shell["park"]["stations"][0]["id"]) else None
flo.Http = FakeHttp
la, lo = shell["park"]["geoCoordinates"]["latitude"], shell["park"]["geoCoordinates"]["longitude"]
afdc = [{"id": 1, "network": "SHELL_RECHARGE", "lat": la + 0.0005, "lon": lo, "state": "CA"},      # 55 m, right network -> row
        {"id": 2, "network": "EV Connect", "lat": la, "lon": lo, "state": "CA"},                    # right place, wrong network -> none
        {"id": 3, "network": "SHELL_RECHARGE", "lat": la + 0.01, "lon": lo, "state": "CA"}]        # 1.1 km -> none
rows = flo.fetch_rows(afdc, 0, lambda m: None)
assert len(rows) == 1 and rows[0]["_afdc_id"] == 1 and rows[0]["idle_fee_text"] == "$1/min after 10 min" and rows[0]["src"] == "FLO map", rows

# --- Ohio NEVI: real response, Francis is AFDC 'FCN', EVgo is 'eVgo Network' ---
locs = json.load(open(FX / "ohio_nevi_locations.json"))
class NH:
    def __init__(s, *a): pass
    def req(s, *a): return locs
nevi.Http = NH
sites = [{"id": i, "network": "eVgo Network", "lat": l["coordinates"]["lat"], "lon": l["coordinates"]["long"], "state": "OH"} for i, l in enumerate(locs["locations"]) if l["operator"]["name"].startswith("EVGo")] + \
        [{"id": 99, "network": "FCN", "lat": l["coordinates"]["lat"], "lon": l["coordinates"]["long"], "state": "OH"} for l in locs["locations"] if "Francis" in l["operator"]["name"]][:1] + \
        [{"id": 100, "network": "Tesla", "lat": locs["locations"][0]["coordinates"]["lat"], "lon": locs["locations"][0]["coordinates"]["long"], "state": "OH"}]
rows = nevi.fetch_rows(sites, 0, lambda m: None)
assert len(rows) == 15 + 0 or len(rows) >= 14, len(rows)
assert {r["network"] for r in rows} == {"eVgo Network", "FCN"} and all(0.4 < r["price_kwh"] < 0.8 for r in rows) and rows[0]["src"] == "Ohio NEVI"

# --- OCM: real POI shape (compact export; operator via referencedata) ---
ops = {1: "ChargePoint", 2: "Tesla (Tesla-only charging)", 3: "Red E Charge"}
poi = lambda **k: {"DateLastVerified": "2026-12-24T00:00:00Z", "OperatorID": 3, "UsageCost": "$0.50/kWh", "AddressInfo": {"Latitude": 30.0, "Longitude": -90.0}, "Connections": [{"LevelID": 3}], **k}
assert ocm.parse_poi(poi(), ops) == (30.0, -90.0, "Red E Charge", 0.5, "2026-12-24", None)
assert ocm.parse_poi(poi(DateLastVerified="2024-12-31T00:00:00Z"), ops) is None            # verified before 2025-01
assert ocm.parse_poi(poi(UsageCost="Free"), ops) is None and ocm.parse_poi(poi(UsageCost="$1 per session"), ops) is None
assert ocm.parse_poi(poi(Connections=[{"LevelID": 2}]), ops) is None                         # not DC
assert ocm.parse_poi(poi(UsageCost="$0.48/kWh 12a-6a, $0.72/kWh 12p-9p"), ops)[3] == 0.72    # several rates: highest + text
assert ocm.same_op("Red E Charge", "RED_E") and ocm.same_op("Francis Energy", "FCN") and ocm.same_op("EVgo (Formerly Webasto)", "eVgo Network")
assert not ocm.same_op("FLO", "Florida Power") and not ocm.same_op("ChargePoint", "EV Connect")

# --- runner: dedupe (one per network+geohash6, newest asof), changed_count ignores asof, validity/ttl ---
a = {"network": "X", "lat": 30.0, "lon": -90.0, "price_kwh": 0.4, "asof": "2026-12-20"}
b = {**a, "price_kwh": 0.5, "asof": "2026-12-27"}
assert runner.dedupe([a, b]) == [b] and len(runner.dedupe([a, {**a, "network": "Y"}])) == 2
assert runner.changed_count([a], [{**a, "asof": "2026-12-27"}]) == 0
assert runner.changed_count([a], [b]) == 1 and runner.changed_count([a], []) == 1 and runner.changed_count([], [a, b]) == 1
now = datetime.datetime(2026, 12, 27)
assert runner.valid(b, flo, now) and not runner.valid(a, flo, datetime.datetime(2026, 12, 28)) and not runner.valid({**b, "price_kwh": 9}, flo, now)
print("test_price_sources ok")
