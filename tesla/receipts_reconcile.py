#!/usr/bin/env python3
"""Receipts vs app prices: paid $/kWh (receipt) vs the $/kWh the app PLANNED for that stop. Local files only; posts nothing anywhere.

  python3 tesla/receipts_reconcile.py             # rows from tesla/receipts_rows.json (written by receipts.py --post); ONE GET /sessions
  python3 tesla/receipts_reconcile.py --mail      # re-parse Apple Mail (read-only, no POST) instead of receipts_rows.json
  python3 tesla/receipts_reconcile.py --dry-run   # print the table, write nothing

Session match: same network (session 'unknown' = wildcard only if within 300 m) + |start - paid_at| <= 2 h + kWh within 15 % of the receipt.
Planned price: plan snapshots tesla/plan*.json, tesla/plans/*.json, evidence/plan*.json (saved plan_v1 shape: items[kind=stop].c.cost.rate);
stop match = same network (or within 300 m) + arriveAt within 2 h of paid_at. No snapshot / no match -> 'no planned price' (never invented).
Outputs: tesla/reconcile_log.jsonl (one row per receipt id, idempotent), tesla/reconcile_findings.md (|delta| > 20 % or > $0.10/kWh).
"""
import argparse, json, re, sys
from datetime import datetime
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import receipts as R
import trip_summary as T

ROWS, LOG, FINDINGS = HERE / "receipts_rows.json", HERE / "reconcile_log.jsonl", HERE / "reconcile_findings.md"
PLAN_GLOBS = [(HERE, "plan*.json"), (HERE / "plans", "*.json"), (HERE.parent / "evidence", "plan*.json")]
WIN_MS, KWH_TOL, NEAR_M, PCT, ABS = 2 * 3600e3, 0.15, 300, 20.0, 0.10


def norm(n):
    return re.sub(r"[^a-z0-9]", "", (n or "").lower())


def ms(iso):
    return datetime.fromisoformat(iso).timestamp() * 1000


def near(a, b):
    return all(x is not None for x in (*a, *b)) and T.hav(a[0], a[1], b[0], b[1]) <= NEAR_M


def match_session(rec, sessions):
    t, ll = ms(rec["paid_at"]), (rec["lat"], rec["lon"])
    best = None
    for s in sessions:
        if abs(s["start_ts"] - t) > WIN_MS or abs(s["kwh_added"] - rec["kwh"]) > KWH_TOL * rec["kwh"]:
            continue
        sn = norm(s.get("network"))
        if sn not in ("unknown", "") and sn != norm(rec["network"]):
            continue
        if sn in ("unknown", "") and not near(ll, (s.get("lat"), s.get("lon"))):
            continue
        d = abs(s["start_ts"] - t)
        if best is None or d < best[0]:
            best = (d, s)
    return best[1] if best else None


def load_plans():
    out = []
    for d, g in PLAN_GLOBS:
        for p in sorted(d.glob(g)) if d.exists() else []:
            try:
                out.append(json.loads(p.read_text()))
            except Exception:
                pass
    return out


def planned_rate(rec, plans):
    t = ms(rec["paid_at"])
    for pl in plans:
        for it in pl.get("items", []):
            c = it.get("c") or {}
            rate, s = (c.get("cost") or {}).get("rate"), c.get("s") or {}
            if it.get("kind") != "stop" or not rate or not c.get("arriveAt") or abs(c["arriveAt"] - t) > WIN_MS:
                continue
            if norm(s.get("ev_network")) == norm(rec["network"]) or near((rec["lat"], rec["lon"]), (s.get("latitude"), s.get("longitude"))):
                return rate
    return None


def reconcile(rec, sessions, plans):
    ses, plan = match_session(rec, sessions), planned_rate(rec, plans)
    row = dict(id=R.key(rec), network=rec["network"], date=rec["paid_at"][:10], kwh=rec["kwh"], paid_kwh=rec["price_kwh"],
               planned_kwh=plan, session_kwh=ses["kwh_added"] if ses else None, session_ts=ses["start_ts"] if ses else None,
               status="matched" if ses else "no session")
    if plan:
        row["delta"] = round(rec["price_kwh"] - plan, 4)
        row["delta_pct"] = round(row["delta"] / plan * 100, 1)
    else:
        row["delta"] = row["delta_pct"] = None
        row["note"] = "no planned price"
    return row


def is_finding(row):
    return row["delta"] is not None and (abs(row["delta_pct"]) > PCT or abs(row["delta"]) > ABS)


def finding(row):
    return f"- {row['network']} · {row['date']} · ${row['planned_kwh']:.2f} → ${row['paid_kwh']:.2f}/kWh · {row['delta_pct']:+.0f}% ({row['delta']:+.2f})"


def table(rows):
    print("%-18s %-10s %6s %9s %9s %8s  %s" % ("network", "date", "kWh", "planned", "paid", "delta", "session"))
    for r in rows:
        print("%-18s %-10s %6.1f %9s %9.3f %8s  %s" % (r["network"][:18], r["date"], r["kwh"], "-" if r["planned_kwh"] is None else f"{r['planned_kwh']:.3f}",
              r["paid_kwh"], "n/a" if r["delta_pct"] is None else f"{r['delta_pct']:+.0f}%",
              f"{r['status']} ({r['session_kwh']} kWh)" if r["session_kwh"] else r["status"]))


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--mail", action="store_true")
    ap.add_argument("--rows", default=str(ROWS))
    ap.add_argument("--dry-run", action="store_true")
    a = ap.parse_args(argv)
    if a.mail:
        parsed, _ = R.from_mail(skip_seen=False)
        if parsed is None:
            print("FAIL: Mail unreadable", file=sys.stderr)
            return 1
        recs, _ = R.to_rows(parsed)
    else:
        recs = R.load_json(Path(a.rows), [])
    if not recs:
        print("no receipt rows to reconcile")
        return 0
    try:
        sessions = T.get("/sessions").get("sessions", [])  # the only Worker call: one PIN-gated read
    except Exception as e:
        print(f"FAIL: /sessions unreadable ({e}); nothing written", file=sys.stderr)
        return 1
    plans = load_plans()
    done = {json.loads(l)["id"] for l in LOG.read_text().splitlines() if l.strip()} if LOG.exists() else set()
    out = [reconcile(r, sessions, plans) for r in recs]
    table(out)
    new = [r for r in out if r["id"] not in done]
    print(f"{len(out)} receipts, {sum(r['status'] == 'matched' for r in out)} matched a session, {sum(r['planned_kwh'] is not None for r in out)} with a planned price, {len(new)} new")
    if not a.dry_run and new:
        with LOG.open("a") as f:
            f.writelines(json.dumps(r) + "\n" for r in new)
        hits = [finding(r) for r in new if is_finding(r)]
        if hits:
            with FINDINGS.open("a") as f:
                f.write("\n".join(hits) + "\n")
            print("\n".join(["FINDINGS:"] + hits))
    return 0


if __name__ == "__main__":
    sys.exit(main())
