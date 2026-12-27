#!/usr/bin/env python3
"""Post-trip summary for Telegram (monospace). Telemetry is the primary 'actual'; receipts are a cross-check. Honest 'n/a', never guesses.

  python3 tesla/trip_summary.py --from tesla/fixtures/trip_ended.json   # render a saved file
  python3 tesla/trip_summary.py --live                                   # render GET /trip as-is (even if active)
  python3 tesla/trip_summary.py --cron                                   # prints ONLY when a trip ended since the last run
  python3 tesla/trip_summary.py --audit [--from FILE]                    # last 90 days of sessions vs receipts (+ plan estimate when /trip matches)

Columns: Estimate (plan: stop est_kwh / price_kwh|est_cost) | Telemetry (Worker /sessions: kWh, SoC, minutes; $ only if the session carries
cost/price/rate_kwh) | Receipt (tesla/receipts_rows.json, written by receipts.py --post; or "receipts" in a --from file).
Matching: session<->stop = trip time window + 300 m; receipt<->session/stop = 150 m (or same network) + within 12 h.
Reads only PIN-gated /trip, /sessions, /samples (PIN via curl stdin). Never touches the car.
"""
import argparse, json, math, subprocess, sys, time
from datetime import datetime
from pathlib import Path

HERE = Path(__file__).resolve().parent
WORKER = "https://tesla-send.heizalo.workers.dev"
PIN_FILE = Path.home() / ".secrets/tesla/pin.txt"
STATE = Path.home() / ".hermes/state/nacs_trip_summary_last.json"
RECEIPTS = HERE / "receipts_rows.json"
SES_M, REC_M, REC_WIN = 300, 150, 12 * 3600e3
STALE_MS = 48 * 3600e3  # a never-reported trip older than this is marked seen, not posted
OK_PCT = 5


def get(path):
    p = subprocess.run(["curl", "-fs", "-m", "30", "-H", "@-", WORKER + path], input=f"x-pin: {PIN_FILE.read_text().strip()}\n", capture_output=True, text=True)
    if p.returncode:
        raise RuntimeError(f"GET {path} failed (curl {p.returncode})")
    return json.loads(p.stdout)


def hav(a, b, c, d):
    r = math.radians
    h = math.sin(r(c - a) / 2) ** 2 + math.cos(r(a)) * math.cos(r(c)) * math.sin(r(d - b) / 2) ** 2
    return 6371000 * 2 * math.asin(math.sqrt(h))


def hm(ms):
    return datetime.fromtimestamp(ms / 1000).astimezone().strftime("%H:%M") if ms else "--:--"


def dur(ms):
    m = round(ms / 60000)
    return f"{m // 60}h{m % 60:02d}m" if m >= 60 else f"{m}m"


def ms_of(v):
    if isinstance(v, (int, float)):
        return v
    try:
        return datetime.fromisoformat(v).timestamp() * 1000
    except Exception:
        return None


def event_ts(log, text):
    return next((e["ts"] for e in log if e["e"].startswith(text)), None)


def load_receipts():
    try:
        return json.loads(RECEIPTS.read_text())
    except Exception:
        return []


def tel_cost(s):
    """Telemetry $: only from fields the session really carries."""
    if s.get("cost") is not None:
        return s["cost"]
    if s.get("price") is not None:
        return s["price"]
    if s.get("rate_kwh") is not None and s.get("kwh_added") is not None:
        return s["rate_kwh"] * s["kwh_added"]
    return None


def find_receipt(receipts, lat, lon, ts, network=None, used=()):
    for r in receipts:
        t = ms_of(r.get("paid_at"))
        if id(r) in used or t is None or abs(t - ts) > REC_WIN:
            continue
        if hav(r["lat"], r["lon"], lat, lon) <= REC_M or (network and r.get("network") == network):
            return r
    return None


def pct(a, b):
    return None if a is None or b is None or not b else (a - b) / b * 100


def verdict(est_kwh, tel_kwh, tel_usd, rec):
    bits = []
    if tel_kwh is None:
        bits.append("no telemetry session")
    elif est_kwh and abs(pct(tel_kwh, est_kwh)) > 15:
        bits.append(f"telemetry {abs(pct(tel_kwh, est_kwh)):.0f}% {'over' if tel_kwh > est_kwh else 'under'} plan kWh")
    if rec is None:
        bits.append("no receipt yet")
    else:
        d = pct(rec.get("total"), tel_usd) if tel_usd is not None else pct(rec.get("kwh"), tel_kwh)
        unit = "$" if tel_usd is not None else "kWh"
        if d is None:
            bits.append("receipt present, nothing to compare")
        elif abs(d) <= OK_PCT:
            bits.append("matches")
        else:
            bits.append(f"receipt {abs(d):.0f}% {'higher' if d > 0 else 'lower'} than telemetry ({unit}) — check rate")
    return "; ".join(bits)


def line(sessions, receipts, lat, lon, lo, hi, est_kwh, est_cost, used):
    ses = next((x for x in sessions if lo <= x["start_ts"] <= hi and hav(x["lat"], x["lon"], lat, lon) <= SES_M), None)
    ref = ses["start_ts"] if ses else None
    rec = find_receipt(receipts, lat, lon, ref, ses.get("network") if ses else None, used) if ses else None
    if rec:
        used.add(id(rec))
    tk = ses.get("kwh_added") if ses else None
    tu = tel_cost(ses) if ses else None
    return dict(ses=ses, rec=rec, est_kwh=est_kwh, est_cost=est_cost, tel_kwh=tk, tel_usd=tu, verdict=verdict(est_kwh, tk, tu, rec))


def f(v, fmt="%.1f"):
    return "n/a" if v is None else fmt % v


def d(a, b):
    p = pct(a, b)
    return "n/a" if p is None else f"{p:+.0f}%"


def table(L, indent="  "):
    rk = L["rec"] or {}
    rows = [("kWh", L["est_kwh"], L["tel_kwh"], rk.get("kwh"), "%.1f"), ("$", L["est_cost"], L["tel_usd"], rk.get("total"), "%.2f")]
    o = [indent + "%-6s %9s %10s %9s" % ("", "Estimate", "Telemetry", "Receipt")]
    o += [indent + "%-6s %9s %10s %9s" % (n, f(e, fm), f(t, fm), f(r, fm)) for n, e, t, r, fm in rows]
    o += [indent + "%-6s %9s %10s %9s" % ("Δ", "", "vs est", "vs tel"),
          indent + "%-6s %9s %10s %9s" % ("kWh", "", d(L["tel_kwh"], L["est_kwh"]), d(rk.get("kwh"), L["tel_kwh"])),
          indent + "%-6s %9s %10s %9s" % ("$", "", d(L["tel_usd"], L["est_cost"]), d(rk.get("total"), L["tel_usd"]))]
    return o


def build(t, sessions=(), samples=(), receipts=()):
    log, end = t.get("log") or [], t.get("ended_at")
    lo, hi = t["started_at"] - 1, (end or time.time() * 1000) + 3600e3
    used, out = set(), []
    for i, s in enumerate(t["stops"]):
        n = i + 1
        arr, chg, done = (event_ts(log, f"{k} Stop {n}") for k in ("Arrived at", "Charging at", "Charging done at"))
        ec = s.get("est_cost") if s.get("est_cost") is not None else (s["est_kwh"] * s["price_kwh"] if s.get("est_kwh") is not None and s.get("price_kwh") else None)
        L = line(sessions, receipts, s["lat"], s["lon"], lo, hi, s.get("est_kwh"), ec, used)
        ses = L["ses"]
        L.update(n=n, name=s["name"], status=s["status"], arr=arr, chg=chg, done=done,
                 mins=ses["minutes"] if ses and ses.get("minutes") is not None else (round((done - chg) / 60000) if chg and done else None))
        out.append(L)
    odo = [x["odometer"] for x in samples if lo <= x["ts"] <= hi and x.get("odometer") is not None]
    return out, (round(max(odo) - min(odo), 1) if len(odo) >= 2 else None), lo, end


def render(t, sessions=(), samples=(), receipts=()):
    rows, miles, lo, end = build(t, sessions, samples, receipts)
    out = [f"Trip summary · {datetime.fromtimestamp(lo / 1000).astimezone():%a %b %-d} · " + ("ended " + hm(end) if end else "STILL ACTIVE")]
    for r in rows:
        ses = r["ses"] or {}
        soc = f"SoC {ses.get('start_soc')}→{ses.get('end_soc')}%" if ses.get("start_soc") is not None else "SoC n/a"
        out += [f"\nStop {r['n']}: {r['name'][:40]} [{r['status']}]",
                f"  arrived {hm(r['arr'])}  charging {hm(r['chg'])}  done {hm(r['done'])}",
                f"  minutes charging {f(r['mins'], '%d')}   {soc}"] + table(r) + [f"  → {r['verdict']}"]
    kw = [r["tel_kwh"] for r in rows if r["tel_kwh"] is not None]
    tu = [r["tel_usd"] for r in rows if r["tel_usd"] is not None]
    ru = [r["rec"]["total"] for r in rows if r["rec"] and r["rec"].get("total") is not None]
    out += ["\nTotals", f"  miles driven {f(miles)} (odometer)   trip time {dur(end - lo) if end else 'n/a'}",
            f"  telemetry kWh {f(sum(kw) if kw else None)} ({len(kw)}/{len(rows)} stops)   telemetry $ {f(sum(tu) if tu else None, '%.2f')}   receipts $ {f(sum(ru) if ru else None, '%.2f')} ({len(ru)}/{len(rows)})"]
    return "\n".join(out + ["\nLog (last 5)"] + [f"  {hm(e['ts'])} {e['e'][:60]}" for e in (t.get("log") or [])[-5:]])


def audit(sessions, receipts, trip=None, days=90, now=None):
    now = now or time.time() * 1000
    ss = sorted([s for s in sessions if s["start_ts"] >= now - days * 86400e3], key=lambda s: s["start_ts"])
    stops = (trip or {}).get("stops") or []
    used, rows = set(), []
    for s in ss:
        st = next((x for x in stops if hav(x["lat"], x["lon"], s["lat"], s["lon"]) <= SES_M), None)
        ec = None if not st else (st.get("est_cost") if st.get("est_cost") is not None else (st["est_kwh"] * st["price_kwh"] if st.get("est_kwh") is not None and st.get("price_kwh") else None))
        L = line([s], receipts, s["lat"], s["lon"], 0, 1e18, st.get("est_kwh") if st else None, ec, used)
        rows.append((s, L))
    out = [f"Audit · last {days} days · {len(ss)} sessions, {len(receipts)} receipts on file",
           "%-11s %-4s %7s %7s %7s %8s %8s  %s" % ("date", "net", "estkWh", "telkWh", "rckWh", "tel$", "rcpt$", "verdict")]
    for s, L in rows:
        rk = L["rec"] or {}
        out.append("%-11s %-4s %7s %7s %7s %8s %8s  %s" % (datetime.fromtimestamp(s["start_ts"] / 1000).astimezone().strftime("%b %d %H:%M"), str(s.get("network") or "-")[:4],
                   f(L["est_kwh"]), f(L["tel_kwh"]), f(rk.get("kwh")), f(L["tel_usd"], "%.2f"), f(rk.get("total"), "%.2f"), L["verdict"]))
    pairs = [(L["tel_kwh"], L["rec"]["kwh"]) for _, L in rows if L["tel_kwh"] and L["rec"] and L["rec"].get("kwh")]
    ep = [pct(L["tel_kwh"], L["est_kwh"]) for _, L in rows if L["tel_kwh"] and L["est_kwh"]]
    out.append(f"\nreceipt vs telemetry kWh: {len(pairs)} pairs" + (f", mean {sum(pct(r, t) for t, r in pairs) / len(pairs):+.1f}%" if pairs else " (n/a)"))
    out.append(f"telemetry vs plan kWh: {len(ep)} pairs" + (f", mean {sum(ep) / len(ep):+.1f}%" if ep else " (n/a — plan figures exist only for the current/last trip)"))
    unmatched = [r for r in receipts if id(r) not in used]
    out.append(f"receipts with no telemetry session: {len(unmatched)}" + (" (e.g. charged away from the car's logger, or before logging began)" if unmatched else ""))
    return "\n".join(out)


def fetch_extras():
    return get("/sessions").get("sessions", []), get("/samples?days=7").get("samples", []), load_receipts()


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--from", dest="src")
    ap.add_argument("--live", action="store_true")
    ap.add_argument("--cron", action="store_true")
    ap.add_argument("--audit", action="store_true")
    a = ap.parse_args(argv)
    try:
        if a.src:
            j = json.load(open(a.src))
            if a.audit:
                print(audit(j.get("sessions", []), j.get("receipts", []), j, now=j.get("now")))
            else:
                print(render(j, j.get("sessions", []), j.get("samples", []), j.get("receipts", [])))
            return 0
        t = get("/trip")
        if a.audit:
            ses, _, rec = fetch_extras()
            print(audit(ses, rec, t if t.get("stops") else None))
            return 0
    except Exception as e:
        print(f"trip_summary: {e}", file=sys.stderr)
        return 1
    if a.live:
        print(render(t, *fetch_extras()) if t.get("stops") else "no trip on record")
        return 0
    if t.get("active") or not t.get("ended_at"):
        return 0
    try:
        last = json.loads(STATE.read_text()).get("ended_at", 0)
    except Exception:
        last = 0
    if t["ended_at"] <= last:
        return 0
    stale = time.time() * 1000 - t["ended_at"] > STALE_MS
    if not stale:
        try:
            msg = render(t, *fetch_extras())
        except Exception as e:  # retry next tick rather than lose the summary
            print(f"trip_summary: {e}", file=sys.stderr)
            return 1
        print("```\n" + msg + "\n```")
    STATE.parent.mkdir(parents=True, exist_ok=True)
    STATE.write_text(json.dumps({"ended_at": t["ended_at"], "posted": not stale}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
