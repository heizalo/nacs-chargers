import json, sys, tempfile, unittest
from datetime import datetime
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
import receipts_reconcile as X

def ts(s): return datetime.fromisoformat(s).timestamp() * 1000

def rec(net, at, kwh, price, lat=30.0, lon=-84.0):
    return dict(network=net, paid_at=at, kwh=kwh, price_kwh=price, total=round(kwh * price, 2), lat=lat, lon=lon, source="receipt")

RECEIPTS = [rec("EVGO", "2026-12-20T10:00:00-05:00", 40.0, 0.50),               # ok: plan 0.49, +2 %
            rec("Electrify America", "2026-12-21T12:00:00-05:00", 30.0, 0.70),  # mismatch: plan 0.54, +30 %
            rec("RACETRAC", "2026-12-22T09:00:00-05:00", 46.0, 0.59)]           # unmatched: session kWh too far off
SESSIONS = [dict(start_ts=ts("2026-12-20T10:30:00-05:00"), kwh_added=38.0, network="EVGO", lat=30.0, lon=-84.0),
            dict(start_ts=ts("2026-12-21T11:00:00-05:00"), kwh_added=29.0, network="unknown", lat=30.0, lon=-84.0),
            dict(start_ts=ts("2026-12-22T09:10:00-05:00"), kwh_added=29.7, network="unknown", lat=30.0, lon=-84.0)]

def stop(net, at, rate):
    return dict(kind="stop", c=dict(arriveAt=ts(at), cost=dict(rate=rate), s=dict(ev_network=net, latitude=30.0, longitude=-84.0)))
PLAN = dict(items=[stop("EVGO", "2026-12-20T10:15:00-05:00", 0.49), stop("Electrify America", "2026-12-21T11:30:00-05:00", 0.54)])

class T(unittest.TestCase):
    def rows(self): return [X.reconcile(r, SESSIONS, [PLAN]) for r in RECEIPTS]

    def test_matching_and_delta(self):
        a, b, c = self.rows()
        self.assertEqual((a["status"], b["status"], c["status"]), ("matched", "matched", "no session"))
        self.assertEqual(a["planned_kwh"], 0.49); self.assertAlmostEqual(a["delta_pct"], 2.0, 1)
        self.assertAlmostEqual(b["delta_pct"], 29.6, 1)
        self.assertIsNone(c["planned_kwh"]); self.assertEqual(c["note"], "no planned price")  # never invented
        self.assertEqual([X.is_finding(r) for r in (a, b, c)], [False, True, False])
        self.assertIn("Electrify America · 2026-12-21 · $0.54 → $0.70/kWh · +30%", X.finding(b))

    def test_no_plan_snapshot(self):
        self.assertTrue(all(X.reconcile(r, SESSIONS, [])["planned_kwh"] is None for r in RECEIPTS))

    def test_abs_threshold(self):  # +$0.12 on a $1.00 plan is only 12 % but > $0.10
        row = dict(delta=0.12, delta_pct=12.0)
        self.assertTrue(X.is_finding(row))

    def test_main_idempotent(self):
        with tempfile.TemporaryDirectory() as d:
            d = Path(d); rows = d / "rows.json"; rows.write_text(json.dumps(RECEIPTS))
            with mock.patch.object(X, "LOG", d / "log.jsonl"), mock.patch.object(X, "FINDINGS", d / "f.md"), \
                 mock.patch.object(X, "load_plans", return_value=[PLAN]), mock.patch.object(X.T, "get", return_value={"sessions": SESSIONS}) as g:
                for _ in range(2):
                    self.assertEqual(X.main(["--rows", str(rows)]), 0)
                self.assertEqual(g.call_count, 2)  # one /sessions read per run
                self.assertEqual(len((d / "log.jsonl").read_text().splitlines()), 3)  # second run appended nothing
                self.assertEqual(len((d / "f.md").read_text().splitlines()), 1)

    def test_sessions_down_writes_nothing(self):
        with tempfile.TemporaryDirectory() as d:
            d = Path(d); rows = d / "rows.json"; rows.write_text(json.dumps(RECEIPTS))
            with mock.patch.object(X, "LOG", d / "log.jsonl"), mock.patch.object(X.T, "get", side_effect=RuntimeError("boom")):
                self.assertEqual(X.main(["--rows", str(rows)]), 1)
                self.assertFalse((d / "log.jsonl").exists())

if __name__ == "__main__":
    unittest.main()
