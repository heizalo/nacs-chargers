#!/usr/bin/env python3
"""Pluggable per-site $/kWh price sources -> Worker /prices/ingest ('posted' rank). See tesla/price_sources/README.md and docs/RUNBOOK.md 'Price sources'.

  python3 tesla/price_sources.py --source flo_map --dry --limit 5     # test: prints rows, writes/posts nothing
  python3 tesla/price_sources.py --source all --post                  # daily cron: fetch, dedupe, write tesla/price_rows/<source>.json, POST one table per source
  python3 tesla/price_sources.py --probe                              # weekly health: each source still alive + parser still matches (silent on OK)
  python3 tesla/price_sources.py --kv                                 # Cloudflare KV writes today (free tier 1,000/day)
Source contract: tesla/price_sources/TEMPLATE.py. PIN is read from ~/.secrets/tesla/pin.txt and sent via curl stdin; never printed.
Exit 0 = all ok, 1 = a source failed or a post failed."""
import argparse, datetime, importlib, json, pkgutil, re, subprocess, sys, time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import price_sources as pkg
from price_sources._common import Stop, geohash

ROWS_DIR = HERE / "price_rows"
AFDC_CACHE = ROWS_DIR / "_afdc_dc.json"
PIN_FILE = Path.home() / ".secrets/tesla/pin.txt"
WORKER = "https://tesla-send.heizalo.workers.dev"
ENV = HERE.parent / ".env"   # NREL_API_KEY=... (gitignored)
AFDC_URL = "https://developer.nlr.gov/api/alt-fuel-stations/v1.json?fuel_type=ELEC&ev_charging_level=dc_fast&status=E&access=public&limit=all&api_key="
FIELDS = ("price_kwh", "session_fee", "idle_fee_text", "tod_text")


def log(m):
    print(m, flush=True)


def sources():
    out = {}
    for m in pkgutil.iter_modules(pkg.__path__):
        if m.name.startswith("_") or m.name == "TEMPLATE":
            continue
        mod = importlib.import_module("price_sources." + m.name)
        if not hasattr(mod, "NAME"):
            log(f"skip {m.name}: not a price source (no NAME)")
            continue
        out[mod.NAME] = mod
    return out


def afdc_sites():
    """All public DC-fast AFDC sites as [{id,network,lat,lon,state}] (24 h file cache; one ~7 s API call otherwise)."""
    ROWS_DIR.mkdir(exist_ok=True)
    if AFDC_CACHE.exists() and time.time() - AFDC_CACHE.stat().st_mtime < 20 * 3600:
        return json.loads(AFDC_CACHE.read_text())
    key = re.search(r"NREL_API_KEY=(\S+)", ENV.read_text()).group(1).strip("'\"")
    p = subprocess.run(["curl", "-s", "-m", "300", "-A", "nacs-chargers", "--compressed", "-K", "-", "-o", "-"], input=f'url = "{AFDC_URL}{key}"\n', capture_output=True, text=True)
    fs = json.loads(p.stdout)["fuel_stations"]
    sites = [{"id": s["id"], "network": s["ev_network"], "lat": s["latitude"], "lon": s["longitude"], "state": s.get("state") or ""}
             for s in fs if s.get("ev_network") and s.get("latitude") is not None]
    if len(sites) < 10000:
        raise RuntimeError(f"AFDC returned only {len(sites)} DC sites; refusing to continue")
    AFDC_CACHE.write_text(json.dumps(sites))
    return sites


def dedupe(rows):
    """One row per (network, geohash6) cell = what the Worker stores; newest asof wins, then the higher price."""
    best = {}
    for r in rows:
        k = (r["network"], geohash(r["lat"], r["lon"]))
        if k not in best or (r["asof"], r["price_kwh"]) > (best[k]["asof"], best[k]["price_kwh"]):
            best[k] = r
    return sorted(best.values(), key=lambda r: (r["network"], r["lat"], r["lon"]))


def changed_count(old, new):
    """Rows that are new or differ in price/fees/text (asof ignored: a daily re-read of the same price is not a change), plus vanished rows."""
    sig = lambda r: (r["network"], geohash(r["lat"], r["lon"]))
    o = {sig(r): tuple(r.get(f) for f in FIELDS) for r in old}
    n = {sig(r): tuple(r.get(f) for f in FIELDS) for r in new}
    return sum(1 for k, v in n.items() if o.get(k) != v) + sum(1 for k in o if k not in n)


def valid(r, mod, now):
    try:
        t = datetime.datetime.strptime(r["asof"][:10], "%Y-%m-%d")
        return 0.05 <= r["price_kwh"] <= 2.0 and t + datetime.timedelta(days=mod.TTL_DAYS) > now and r["network"] and abs(r["lat"]) <= 90
    except Exception:
        return False


def run_source(mod, afdc, a):
    name, now = mod.NAME, datetime.datetime.utcnow()
    t0 = time.time()
    raw = mod.fetch_rows(afdc, a.limit, log)
    rows = dedupe([r for r in raw if valid(r, mod, now)])
    n_sites = getattr(mod, "STATS", {}).get("sites") or len([s for s in afdc if s["network"] in mod.NETWORKS])
    f = ROWS_DIR / (name + (".smoke.json" if a.limit else ".json"))
    old = json.loads(f.read_text())["rows"] if f.exists() else []
    ch = changed_count(old, rows)
    line = f"{name}: sites={n_sites} rows={len(rows)} ({100 * len(rows) // max(n_sites, 1)}%) changed={ch} secs={int(time.time() - t0)}"
    if a.dry:
        for r in rows[:5]:
            log("  " + json.dumps({k: v for k, v in r.items() if v is not None}))
        log(line + " dry")
        return 0, rows
    if not rows:
        log(line + " ERROR no rows (parser broken or endpoint changed); not posting")
        return 1, rows
    if len(old) >= 20 and len(rows) < 0.5 * len(old) and not a.limit:
        log(line + f" ERROR rows dropped {len(old)} -> {len(rows)}; not posting (parser broken?)")
        return 1, rows
    ROWS_DIR.mkdir(exist_ok=True)
    f.write_text(json.dumps({"source": name, "at": now.isoformat() + "Z", "rows": rows}))
    if not a.post:
        log(line + f" wrote {f.name}")
        return 0, rows
    code, body = post_rows(name, mod.TTL_DAYS, rows)
    log(line + f" POST /prices/ingest -> HTTP {code} stored={body.get('stored')} written={body.get('written')} rejected={body.get('rejected') if code == '200' else body.get('error') or body}")
    return (0 if code == "200" and body.get("ok") else 1), rows


def post_rows(name, ttl, rows):
    import os, tempfile
    if not PIN_FILE.exists():
        return "000", {"error": "no PIN file"}
    payload = json.dumps({"posted": name, "ttl_days": ttl, "rows": [{k: v for k, v in r.items() if not k.startswith("_") and v is not None} for r in rows]})
    with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as t:
        t.write(payload)
    try:   # same pattern as receipts.py: PIN only via stdin header file (-H @-), body from a temp file
        p = subprocess.run(["curl", "-s", "-m", "90", "-w", "\n%{http_code}", "-H", "@-", "-H", "content-type: application/json", "--data-binary", "@" + t.name, WORKER + "/prices/ingest"],
                           input=f"x-pin: {PIN_FILE.read_text().strip()}\n", capture_output=True, text=True)
    finally:
        os.unlink(t.name)
    body, _, code = p.stdout.rpartition("\n")
    try:
        return code.strip(), json.loads(body)
    except ValueError:
        return code.strip(), {"raw": body[:150]}


def probe(mod, afdc):
    """Alive + parser still matches: fetch_rows on 5 sites must give >= 1 sane row. Returns '' if OK, else the problem."""
    try:
        rows = mod.fetch_rows(afdc, 5, lambda m: None)
    except Stop as e:
        return "endpoint failing: " + str(e)
    except Exception as e:
        return f"{type(e).__name__}: {str(e)[:150]}"
    ok = [r for r in rows if 0.05 <= r.get("price_kwh", 0) <= 2.0]
    return "" if ok else "0 usable rows from 5 sites (endpoint changed or parser no longer matches)"


def kv_writes():
    cfg = next((p for p in (Path.home() / "Library/Preferences/.wrangler/config/default.toml", Path.home() / ".wrangler/config/default.toml") if p.exists()), None)
    if not cfg:
        return None
    tok = re.search(r'oauth_token\s*=\s*"([^"]+)"', cfg.read_text()).group(1)
    w = subprocess.run("npx -y wrangler@latest whoami 2>/dev/null", shell=True, cwd=HERE.parent / "worker", capture_output=True, text=True).stdout
    acc = re.search(r"[0-9a-f]{32}", w).group(0)
    d = datetime.datetime.utcnow().strftime("%Y-%m-%d")
    q = '{viewer{accounts(filter:{accountTag:"%s"}){kvOperationsAdaptiveGroups(limit:10,filter:{date:"%s",actionType:"write"}){sum{requests}}}}}' % (acc, d)
    p = subprocess.run(["curl", "-s", "-m", "30", "-K", "-", "https://api.cloudflare.com/client/v4/graphql", "-H", "Content-Type: application/json", "--data", json.dumps({"query": q})],
                       input=f'header = "Authorization: Bearer {tok}"\n', capture_output=True, text=True)
    g = json.loads(p.stdout)["data"]["viewer"]["accounts"][0]["kvOperationsAdaptiveGroups"]
    return sum(x["sum"]["requests"] for x in g)


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--source", default="all")
    ap.add_argument("--dry", action="store_true", help="print 5 sample rows; write and post nothing")
    ap.add_argument("--post", action="store_true")
    ap.add_argument("--limit", type=int, default=0, help="test on N sites (rows go to <source>.smoke.json)")
    ap.add_argument("--probe", action="store_true")
    ap.add_argument("--kv", action="store_true")
    a = ap.parse_args()
    if a.kv:
        print("KV writes today (UTC):", kv_writes())
        return 0
    srcs = sources()
    names = [n for n in srcs if a.probe or not getattr(srcs[n], "OWN_CRON", False)] if a.source == "all" else a.source.split(",")   # OWN_CRON sources have their own cron job
    bad = [n for n in names if n not in srcs]
    if bad:
        print(f"unknown source {bad}; have {sorted(srcs)}")
        return 2
    afdc = afdc_sites()
    rc = 0
    for n in names:
        try:
            if a.probe:
                msg = probe(srcs[n], afdc)
                if msg:
                    print(f"PROBE FAIL {n}: {msg}")
                    rc = 1
                continue
            r, _ = run_source(srcs[n], afdc, a)
            rc |= r
        except Stop as e:
            print(f"{n}: ERROR stopped: {e}; nothing posted")
            rc = 1
        except Exception as e:
            print(f"{n}: ERROR {type(e).__name__}: {str(e)[:200]}; nothing posted")
            rc = 1
    return rc


if __name__ == "__main__":
    sys.exit(main())
