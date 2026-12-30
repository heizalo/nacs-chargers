"""Run: unset PYTHONPATH; python3 -I tesla/test_receipts.py   (no network; geocoder is stubbed)"""
import re, sys, unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
import receipts as R

FX = Path(__file__).resolve().parent / "fixtures/receipts"


def parse(name):
    return R.parse_message((FX / name).read_bytes())


class T(unittest.TestCase):
    def test_ea(self):
        r = parse("ea_fake.eml")
        self.assertEqual((r["network"], r["kwh"], r["total"], r["price_kwh"]), ("Electrify America", 30.5, 12.96, 0.40))
        self.assertEqual(r["address"], "100 Fake Street, Minneapolis, Minnesota 55401")
        self.assertEqual(r["name"], "Example Test Plaza")
        self.assertTrue(r["paid_at"].startswith("2026-12-15T14:02:11"))

    def test_chargepoint_html_price_from_energy_cost(self):
        r = parse("chargepoint_fake.eml")
        self.assertEqual((r["network"], r["kwh"], r["total"], r["price_kwh"]), ("ChargePoint Network", 20.0, 8.0, 0.35))
        self.assertEqual(r["address"], "200 Pretend Ave, Minneapolis, MN 55402")
        self.assertTrue(r["paid_at"].startswith("2026-12-16"))

    def test_evgo_txt(self):
        r = parse("evgo_fake.txt")
        self.assertEqual((r["network"], r["kwh"], r["total"], r["price_kwh"]), ("EVGO", 40.0, 20.99, 0.50))
        self.assertEqual(r["address"], "300 Imaginary Blvd, Minneapolis, MN 55403")

    def test_racetrac_value_before_label(self):
        r = parse("racetrac_real_layout.eml")
        self.assertEqual((r["network"], r["kwh"], r["total"], r["price_kwh"]), ("RACETRAC", 46.286, 27.31, 0.59))
        self.assertEqual(r["address"], "2180 Peachtree Industrial Boulevard, Duluth, GA 30097")
        self.assertTrue(r["paid_at"].startswith("2026-12-30T13:41"))

    def test_state_file_and_exit_codes(self):
        import tempfile
        d = Path(tempfile.mkdtemp())
        old = (R.STATE, R.OLD_SEEN, R.LOG)
        R.STATE, R.OLD_SEEN, R.LOG = d / "state.json", d / "old.json", d / "log.txt"
        try:
            R.OLD_SEEN.write_text('["legacy"]')
            self.assertEqual(R.load_seen(), {"legacy"})  # falls back to the pre-state list
            R.save_seen(["a", "b"])
            R.save_seen(["b", "c"])
            self.assertEqual(R.load_seen(), {"legacy", "a", "b", "c"})  # first save migrates the legacy list into the state file
            self.assertEqual(R.fail("boom"), 1)
            self.assertIn("FAIL boom", R.LOG.read_text())
        finally:
            R.STATE, R.OLD_SEEN, R.LOG = old

    def test_listed_price_never_uses_receipts(self):
        rows = [{"lat": 1.0, "lon": 1.0, "price_kwh": 0.5, "source": "receipt"}, {"lat": 1.0, "lon": 1.0005, "price_kwh": 0.4}]
        import types
        orig = R.load_json
        R.load_json = lambda p, d: {"rows": rows}
        try:
            self.assertEqual(R.listed_price(1.0, 1.0)[1], 0.4)
        finally:
            R.load_json = orig

    def test_rivian_waypoints_and_adventure(self):
        r = parse("rivian_fake.eml")
        self.assertEqual((r["network"], r["kwh"], r["total"], r["price_kwh"]), ("RIVIAN_WAYPOINTS", 12.879, 4.51, 0.35))
        self.assertEqual(r["address"], "100 Fake Road, Exampleton, GA 31000")
        self.assertEqual(r["name"], "Example Test Park")
        self.assertTrue(r["paid_at"].startswith("2026-10-31T16:01:29"))
        # total-only mail (no $/kWh line): price derived total/kWh; Adventure Network id
        t = "Here's the receipt. You added 20.0 kWh at Rivian Adventure Network, Exampleton.\nTotal\n$ 10.00\n100 Fake Road, Exampleton, GA 31000\nOctober 31, 2026 at 4:01:29pm"
        r = R.parse_text(t, "no-reply@t.rivian.com")
        self.assertEqual((r["network"], r["price_kwh"]), ("RIVIAN_ADVENTURE", 0.5))

    def test_not_a_receipt(self):
        self.assertIsNone(R.parse_text("Your EVgo statement is ready", "x@evgo.com"))

    def test_forwarded_detects_by_body(self):
        t = "Forwarded\nElectrify America\nEnergy Delivered: 10 kWh\nTotal: $5.00\n1 A St, Minneapolis, MN 55401"
        self.assertEqual(R.parse_text(t, "me@example.com")["network"], "Electrify America")

    def test_rows_and_skip(self):
        rows, skipped = R.to_rows([parse("ea_fake.eml"), parse("evgo_fake.txt")], geo=lambda a, c: [44.97, -93.26] if "Fake" in a else None)
        self.assertEqual(len(rows), 1); self.assertEqual(len(skipped), 1)
        self.assertEqual(set(rows[0]) - {"_name"}, {"network", "lat", "lon", "price_kwh", "kwh", "total", "paid_at", "source"})

    def test_network_ids_match_worker_matcher(self):
        # Python port of price.js classify()/same(): emitted ids must equal what AFDC sends for the same network.
        def cls(n):
            n = n.lower()
            for rx, k in [(r"charge\s*point", "chargepoint"), (r"electrify", "ea"), (r"ev\s*go", "evgo"), (r"blink", "blink"), (r"shell|greenlots", "shell")]:
                if re.search(rx, n):
                    return k
            sn = re.sub(r"[^a-z0-9]", "", n)
            return "zef" if "zef" in sn else "rede" if sn == "rede" else "other"
        def same(a, b):
            return cls(a) == cls(b) if cls(a) != "other" else re.sub(r"\W", "", a.lower()) == re.sub(r"\W", "", b.lower())
        afdc = {"EVGO": "EVGO", "ChargePoint Network": "ChargePoint Network", "Electrify America": "Electrify America", "Blink Network": "BLINK",
                "Shell Recharge": "SHELL_RECHARGE", "FLO": "FLO", "RED_E": "RED_E", "ZEFNET": "ZEFNET", "EV Connect": "EV Connect",
                "RIVIAN_ADVENTURE": "RIVIAN_ADVENTURE", "RACETRAC": "RACETRAC"}
        self.assertEqual(set(afdc), set(R.NETWORKS))
        self.assertEqual(cls("RIVIAN_WAYPOINTS"), "other")  # port only knows a few; price.js has /rivian/ -> 'rivian' for both ids (checked by hand)
        for ours, theirs in afdc.items():
            self.assertTrue(same(ours, theirs), ours)
        self.assertFalse(same("FLO", "EV Connect"))
        for d in ("evgo.com", "red-e.com", "zefenergy.com", "evconnect.com", "rivian.com"):
            self.assertIn(d, R._MAIL_SCRIPT)

    def test_tesla_stub_blocks_without_flag(self):
        if not R.FLAG.exists():
            self.assertEqual(R.main(["--tesla"]), 2)


if __name__ == "__main__":
    unittest.main()
