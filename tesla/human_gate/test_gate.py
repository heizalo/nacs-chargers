import importlib.util, json, os, sys, tempfile, unittest
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
import gate, answer


class T(unittest.TestCase):
    def test_fixtures(self):
        for name, kind in (("vercel_evgo", "vercel"), ("cloudflare_francis", "cloudflare"), ("akamai_ford", "akamai")):
            d = json.load(open("%s/fixtures/%s.json" % (HERE, name)))
            self.assertEqual(gate.detect(d["title"], d["text"]), kind, name)

    def test_widgets_and_clean(self):
        self.assertEqual(gate.detect("x", "", "https://challenges.cloudflare.com/cdn-cgi/challenge-platform"), "turnstile")
        self.assertEqual(gate.detect("x", "", "https://newassets.hcaptcha.com/captcha"), "hcaptcha")
        self.assertIsNone(gate.detect("EVgo | Find a Charger", "Find fast charging near you"))
        self.assertTrue({"turnstile", "hcaptcha"} <= gate.CLICKABLE and "cloudflare" not in gate.CLICKABLE and "akamai" not in gate.CLICKABLE)

    def test_answer(self):
        answer.STATE = tempfile.mkdtemp()
        self.assertEqual(answer.write(["640", "311"]), {"x": 640.0, "y": 311.0})
        self.assertEqual(json.load(open(answer.STATE + "/answer.json")), {"x": 640.0, "y": 311.0})
        self.assertEqual(answer.write(["skip"]), {"action": "skip"})
        with self.assertRaises(ValueError): answer.write(["a", "b"])

    def test_plugin_parse(self):
        s = importlib.util.spec_from_file_location("hg", HERE + "/plugin/human-gate/__init__.py")
        m = importlib.util.module_from_spec(s); s.loader.exec_module(m)
        self.assertEqual(m.parse(["10", "20"]), {"x": 10.0, "y": 20.0}); self.assertEqual(m.parse(["SKIP"]), {"action": "skip"})
        self.assertIsNone(m.parse(["1"])); self.assertIsNone(m.parse(["1", "x"]))


if __name__ == "__main__":
    unittest.main()
