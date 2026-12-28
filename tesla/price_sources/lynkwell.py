"""Lynkwell guest-charging app (public, no login): ChargeSmart EV and ViaLynk DC sites with the station's rate text.
GET guest-api.lynkwell.com/trpc/listNearbyStations?input={"json":{"latitude":..,"longitude":..}} with header `network: net_...` (the id the
public guest page charge.lynkwell.com / guest.chargesmartev.com sends itself) -> stations[].rate.description.en_US ("$0.43/kWh + $0.53 flat ...").
One request per not-yet-covered AFDC site (a response lists every station within ~1 km). 1 req / 2 s, polite UA, stops after 3 errors."""
import datetime, json, os, re, time, urllib.parse
from ._common import Http, Sites, hav

NAME = "lynkwell"
OWN_CRON = True        # ~20 min / ~200 req; `--source all` skips it (the shared 05:10 job timed out at 3600 s on 2026-12-28). Own cron -> ~/.hermes/scripts/nacs_price_source_one.sh lynkwell
NET_ID = {"CHARGESMART_EV": "net_8u96piEQSCY9Yr36NEfl2", "VIALYNK": "net_dwaWIG4lRh7hnscH41CfD"}
NETWORKS = list(NET_ID)
rate_limit_s = 5.0   # 80 requests at 2 s apart tripped an API-gateway 403 (temporary); 5 s is safe
CACHE = os.path.expanduser("~/.hermes/cache/scratch/lynkwell")   # one file per AFDC site, reused for 20 h so an aborted run resumes
TTL_DAYS = 7
SRC = "Lynkwell guest app"
STATS = {}
BASE = "https://guest-api.lynkwell.com/trpc/listNearbyStations"
KWH = re.compile(r"\$\s*(\d*\.\d+|\d+)\s*(?:per\s*|/\s*)kwh", re.I)
FLAT = re.compile(r"\$\s*(\d*\.\d+|\d+)\s*(?:flat|session|start)", re.I)
FLAT2 = re.compile(r"(?:flat(?: fee)?|session fee)[: ]*\$\s*(\d*\.\d+|\d+)", re.I)
IDLE = re.compile(r"(?:idle[^$]{0,20})?\$\s*(\d*\.\d+|\d+)\s*(?:/|per)\s*(hr|hour|min(?:ute)?)[^|\n]{0,25}?(?:idle|after\s*(\d+)\s*min)?", re.I)


def parse_rate(t):
    """Rate text -> {price_kwh, session_fee, idle_fee_text, tod_text} or None (free / no $/kWh / out of range)."""
    t = re.sub(r"\s+", " ", t or "").strip()
    ps = [float(x) for x in KWH.findall(t)]
    ps = [p for p in ps if 0.05 <= p <= 2.0]
    if not ps:
        return None
    out = {"price_kwh": max(ps), "session_fee": None, "idle_fee_text": None, "tod_text": None}
    m = FLAT.search(t) or FLAT2.search(t)
    if m and 0 < float(m.group(1)) <= 10:
        out["session_fee"] = float(m.group(1))
    if "idle" in t.lower():
        m = re.search(r"\$\s*(\d*\.\d+|\d+)\s*(?:/|per)\s*(hr|hour|min)\w*", t[t.lower().find("idle") - 25 if t.lower().find("idle") > 25 else 0:], re.I)
        if m:
            a = float(m.group(1))
            unit = "min" if m.group(2).lower() == "min" else "hr"
            aft = re.search(r"after\s*(\d+)\s*min", t, re.I)
            out["idle_fee_text"] = ("$%g/%s" % (a, unit)) + (" after %s min" % aft.group(1) if aft else "")
    if len(set(ps)) > 1:
        out["tod_text"] = ("rates vary: " + t)[:100]
    return out


def _stations(j):
    return (((j or {}).get("result") or {}).get("data") or {}).get("json", {}).get("stations")


def fetch_rows(afdc_sites, limit, log):
    sites = sorted((s for s in afdc_sites if s["network"] in NETWORKS), key=lambda s: s["id"])
    if limit and len(sites) > limit:
        step = len(sites) / limit
        sites = [sites[int(i * step)] for i in range(limit)]
    STATS["sites"] = len(sites)
    http, rows, seen, today = Http(rate_limit_s, log), [], [], datetime.date.today().isoformat()
    for k, s in enumerate(sites):
        net = NET_ID[s["network"]]
        if any(n == net and hav(s["lat"], s["lon"], a, b) <= 150 for n, a, b, _ in seen):
            continue  # an earlier response already listed this site's stations
        inp = urllib.parse.quote(json.dumps({"json": {"latitude": s["lat"], "longitude": s["lon"]}}, separators=(",", ":")))
        cf = f"{CACHE}/{s['id']}.json"
        if os.path.exists(cf) and time.time() - os.path.getmtime(cf) < 20 * 3600:
            j = json.load(open(cf))
        else:
            j = _req(http, f"{BASE}?input={inp}", net)
            os.makedirs(CACHE, exist_ok=True)
            json.dump(j, open(cf, "w"))
        sts = _stations(j)
        if j is not None and sts is None and "error" not in j:
            raise ValueError("listNearbyStations: unexpected shape (API changed?)")
        for st in sts or []:
            c = st.get("geoLocation", {}).get("coordinates")
            if c:
                seen.append((net, c[1], c[0], 0))
        dc = []
        for st in sts or []:
            c = st.get("geoLocation", {}).get("coordinates")
            if not c or hav(s["lat"], s["lon"], c[1], c[0]) > 150:
                continue
            if max([x.get("maxPowerWatts") or 0 for x in st.get("connectors", [])] or [0]) < 40000:
                continue   # skip L2
            p = parse_rate(((st.get("rate") or {}).get("description") or {}).get("en_US"))
            if p:
                dc.append(p)
        if dc:
            best = max(dc, key=lambda p: p["price_kwh"])
            rows.append({"network": s["network"], "lat": s["lat"], "lon": s["lon"], "asof": today, "src": SRC,
                         "source_url": "https://charge.lynkwell.com/", **best, "_afdc_id": s["id"]})
        if k % 40 == 0:
            log(f"lynkwell: {k + 1}/{len(sites)} rows={len(rows)} requests={http.n}")
    return rows


def _req(http, url, net):
    """Http.req has no header arg: same rate limit/backoff/Stop rules, plus the `network` header. 404 = tRPC NOT_FOUND body."""
    import subprocess, time
    from ._common import UA, Stop
    for attempt in range(3):
        wait = http.rl * (2 ** attempt) - (time.time() - http.last)
        if wait > 0:
            time.sleep(wait)
        http.last = time.time(); http.n += 1
        p = subprocess.run(["curl", "-s", "-m", "30", "-A", UA, "-H", "network: " + net, "-w", "\n%{http_code}", url], capture_output=True, text=True)
        txt, _, code = p.stdout.rpartition("\n")
        if code.strip() in ("200", "404"):   # tRPC NOT_FOUND ("no stations nearby") is a 404 with an error body
            http.consec = 0
            try:
                return json.loads(txt)
            except ValueError:
                pass
        http.consec += 1
        log = http.log; log(f"request error lynkwell -> {code.strip() or p.returncode} (consecutive={http.consec})")
        if http.consec >= 3:
            raise Stop(f"3 consecutive errors (last {code.strip()}); stopping run")
    raise Stop("gave up after retries")
