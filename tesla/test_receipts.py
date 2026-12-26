"""Run: unset PYTHONPATH; python3 -I tesla/test_receipts.py   (no network; geocoder is stubbed)"""
import sys, unittest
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

    def test_not_a_receipt(self):
        self.assertIsNone(R.parse_text("Your EVgo statement is ready", "x@evgo.com"))

    def test_forwarded_detects_by_body(self):
        t = "Forwarded\nElectrify America\nEnergy Delivered: 10 kWh\nTotal: $5.00\n1 A St, Minneapolis, MN 55401"
        self.assertEqual(R.parse_text(t, "me@example.com")["network"], "Electrify America")

    def test_rows_and_skip(self):
        rows, skipped = R.to_rows([parse("ea_fake.eml"), parse("evgo_fake.txt")], geo=lambda a, c: [44.97, -93.26] if "Fake" in a else None)
        self.assertEqual(len(rows), 1); self.assertEqual(len(skipped), 1)
        self.assertEqual(set(rows[0]) - {"_name"}, {"network", "lat", "lon", "price_kwh", "kwh", "total", "paid_at", "source"})

    def test_tesla_stub_blocks_without_flag(self):
        if not R.FLAG.exists():
            self.assertEqual(R.main(["--tesla"]), 2)


if __name__ == "__main__":
    unittest.main()
