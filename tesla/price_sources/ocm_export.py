"""Open Charge Map bulk export (CC-BY data, github.com/openchargemap/ocm-export): US POIs with a `$x/kWh` UsageCost verified >= 2025-01.
Mac job: sparse shallow clone of data/US (342 MB) into ~/.hermes/cache/nacs_ocm/repo, `git pull` at most every 3 days. No per-request rate (git only)."""
import datetime, glob, json, os, re, subprocess, time
from ._common import Sites

NAME = "ocm_export"
NETWORKS = ["ChargePoint Network", "Electrify America", "eVgo Network", "EV Connect", "Blink Network", "RED_E", "IONNA", "SHELL_RECHARGE", "FLO", "Non-Networked",
            "FORD_CHARGE", "EVCS", "RIVIAN_ADVENTURE", "WALMART", "UNIVERSAL", "FPLEV", "ZEFNET", "BP_PULSE", "Francis Energy"]   # informational: matching is by operator name
rate_limit_s = 0.0
TTL_DAYS = 730   # keeps rows verified since 2025-01; older die on their own (Worker max ttl_days is 800)
SRC = "OCM"
CACHE = os.path.expanduser("~/.hermes/cache/nacs_ocm")
STATS = {}   # runner reads STATS['sites'] = POIs that passed the $/kWh + date filter
MIN_VERIFIED = "2025-01-01"
KWH = re.compile(r"\$\s*(\d*\.\d+|\d+)\s*(?:/|per\s*)\s*kwh", re.I)
ALIAS = {"redecharge": "rede", "francisenergy": "fcn", "francis": "fcn", "swtchchargeeverywhere": "swtch", "zefenergy": "zef", "zefnet": "zef", "shellrechargesolutions": "shellrecharge"}


def key(s):   # OCM operator title / AFDC ev_network -> comparable token
    k = re.sub(r"[^a-z0-9]", "", re.sub(r"\(.*?\)", "", s.lower()))
    return ALIAS.get(k) or re.sub(r"(network|charging|charge|energy|inc)$", "", k)


def same_op(a, b):   # equal, or one contains the other when both are >= 6 chars (so 'flo' never matches 'florida')
    a, b = key(a), key(b)
    return bool(a) and bool(b) and (a == b or (min(len(a), len(b)) >= 6 and (a in b or b in a)))


def parse_poi(d, ops):
    """OCM POI dict -> (lat, lon, operator_title, price_kwh, asof, tod_text) or None. Needs a DC (LevelID 3) connection, $/kWh in UsageCost, verified >= 2025-01."""
    uc, ver = d.get("UsageCost") or "", (d.get("DateLastVerified") or "")[:10]
    prices = [float(x) for x in KWH.findall(uc)]
    prices = [p for p in prices if 0.05 <= p <= 2.0]
    ai = d.get("AddressInfo") or {}
    if not prices or ver < MIN_VERIFIED or not any(c.get("LevelID") == 3 for c in d.get("Connections", [])) or ai.get("Latitude") is None:
        return None
    return ai["Latitude"], ai["Longitude"], ops.get(d.get("OperatorID"), ""), max(prices), ver, (("rates vary: " + uc.strip())[:100] if len(set(prices)) > 1 else None)


def _refresh(log):
    repo = CACHE + "/repo"
    if not os.path.isdir(repo + "/.git"):
        os.makedirs(CACHE, exist_ok=True)
        subprocess.run(f"git clone --depth 1 --filter=blob:none --sparse https://github.com/openchargemap/ocm-export.git {repo} && cd {repo} && git sparse-checkout set data/US", shell=True, check=True, capture_output=True)
    elif time.time() - os.path.getmtime(repo + "/.git/FETCH_HEAD" if os.path.exists(repo + "/.git/FETCH_HEAD") else repo) > 3 * 86400:
        r = subprocess.run(["git", "-C", repo, "pull", "--ff-only", "-q"], capture_output=True, text=True)
        log("ocm_export: git pull rc=%s" % r.returncode)
        if r.returncode:
            raise RuntimeError("git pull failed: " + r.stderr[:150])
    return repo


def fetch_rows(afdc_sites, limit, log):
    repo = _refresh(log)
    ops = {o["ID"]: o["Title"] for o in json.load(open(repo + "/data/referencedata.json"))["Operators"]}
    idx = Sites([s for s in afdc_sites if not s["network"].lower().startswith("tesla")])
    rows, seen = [], 0
    for f in glob.glob(repo + "/data/US/*.json"):
        r = parse_poi(json.load(open(f)), ops)
        if not r:
            continue
        seen += 1
        la, lo, op, price, ver, tod = r
        if "tesla" in op.lower():
            continue
        m = idx.near(la, lo, 150, lambda s: same_op(op, s["network"]))
        if m:
            s = m[0]
            rows.append({"network": s["network"], "lat": s["lat"], "lon": s["lon"], "price_kwh": price, "tod_text": tod, "asof": ver, "src": SRC,
                         "source_url": "https://openchargemap.org/site/poi/details/" + os.path.basename(f)[4:-5]})
        if limit and len(rows) >= limit:
            break
    STATS["sites"] = seen
    log(f"ocm_export: {seen} US DC POIs with $/kWh verified >= {MIN_VERIFIED}; {len(rows)} matched to AFDC")
    return rows
