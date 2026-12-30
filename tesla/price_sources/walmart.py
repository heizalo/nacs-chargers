"""Walmart EV Charging (AFDC network WALMART): per-site posted $/kWh from the DOE AFDC `ev_pricing` text (public government feed, API key from .env).
Walmart's own pages (walmart.com/cp/ev/9145505) sit behind a PerimeterX bot wall (not touched); the AFDC text is the operator-supplied rate,
e.g. '$0.49 Peak / $0.27 Off-Peak per kWh' or '$0.43 per kWh'. Peak (or flat) rate -> price_kwh; off-peak goes in tod_text. One request."""
import datetime, json, os, re, subprocess, urllib.parse
from ._common import Http, Sites

NAME = "walmart"
NETWORKS = ["WALMART"]
rate_limit_s = 3.0
TTL_DAYS = 7
SRC = "Walmart via AFDC"
STATS = {}
URL = "https://developer.nlr.gov/api/alt-fuel-stations/v1.json"
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
CACHE = os.path.expanduser("~/.hermes/cache/scratch/walmart/afdc_walmart.json")
_PEAK = re.compile(r"\$\s*(\d?\.\d+)\s*(?:/\s*kwh)?\s*(?:peak|on-?peak)", re.I)
_OFF = re.compile(r"\$\s*(\d?\.\d+)\s*(?:/\s*kwh)?\s*off-?\s*peak", re.I)
_FLAT = re.compile(r"\$\s*(\d?\.\d+)\s*(?:per|/)\s*kwh", re.I)


def parse(text):
    """-> (price_kwh, offpeak|None) or None. Peak/flat rate only when stated per kWh."""
    t = text or ""
    off = _OFF.search(t)
    pk = _PEAK.search(t) or _FLAT.search(t)
    if not pk:
        return None
    p = float(pk.group(1))
    return (p, float(off.group(1)) if off else None) if 0.05 <= p <= 2.0 else None


def _key():
    m = re.search(r"NREL_API_KEY=(\S+)", open(os.path.join(ROOT, ".env")).read())
    return m.group(1).strip("\"'")


def fetch_rows(afdc_sites, limit, log):
    q = urllib.parse.urlencode({"api_key": _key(), "fuel_type": "ELEC", "ev_network": "WALMART", "status": "E", "limit": "all"})
    os.makedirs(os.path.dirname(CACHE), exist_ok=True)
    p = subprocess.run(["curl", "-s", "-m", "90", "-w", "\n%{http_code}", URL + "?" + q], capture_output=True, text=True)
    body, _, code = p.stdout.rpartition("\n")
    if code.strip() != "200":
        raise ValueError(f"AFDC HTTP {code.strip() or p.returncode}")
    open(CACHE, "w").write(body)
    sts = json.loads(body).get("fuel_stations")
    if not isinstance(sts, list):
        raise ValueError("no fuel_stations (API changed?)")
    idx, rows, today = Sites([s for s in afdc_sites if s["network"] in NETWORKS]), [], datetime.date.today().isoformat()
    STATS["sites"] = len(sts)
    for st in sts[:limit] if limit else sts:
        r = parse(st.get("ev_pricing"))
        m = idx.near(st["latitude"], st["longitude"], 150)
        if not r or not m:
            continue
        s = m[0][0] if isinstance(m[0], tuple) else m[0]
        rows.append({"network": s["network"], "lat": s["lat"], "lon": s["lon"], "price_kwh": r[0],
                     "tod_text": (f"Off-peak ${r[1]:.2f}/kWh" if r[1] else None), "asof": today,
                     "src": SRC, "source_url": "https://afdc.energy.gov/stations/#/station/%s" % st["id"]})
    log(f"walmart: {len(sts)} AFDC sites, {len(rows)} priced")
    return rows
