#!/usr/bin/env python3
"""Offline self-test of web_capture + analyze using a local fixture (headless Chrome). Run: python3 selftest.py"""
import http.server, json, os, subprocess, sys, threading, glob, time
HERE = os.path.dirname(os.path.abspath(__file__))
PAGE = b"""<html><body><script>
fetch('/api/prices?site=42&api_key=abcdef0123456789abcdef0123456789').then(()=>0);
fetch('/api/prices?site=42').then(()=>0);
fetch('/api/mine',{headers:{Authorization:'Bearer SECRET-TOKEN-123'}}).then(()=>0);
fetch('/api/pricing',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({siteId:42,email:'x@y.z'})}).then(()=>0);
</script></body></html>"""
class H(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_GET(self): self.go(None)
    def do_POST(self): self.go(self.rfile.read(int(self.headers.get("content-length", 0))))
    def go(self, body):
        if self.path == "/": return self.out(200, PAGE, "text/html")
        if self.path.startswith("/api/mine") and not self.headers.get("Authorization"): return self.out(401, b'{"error":"auth"}', "application/json")
        if self.path.startswith("/api/prices") and "api_key" in self.path: return self.out(200, b'{"ok":1}', "application/json")
        self.out(200, json.dumps({"site": 42, "pricing": {"perKwh": 0.49, "idleFee": 0.4, "coffee": "x"}, "token": "ZZZ"}).encode(), "application/json")
    def out(self, c, b, t):
        self.send_response(c); self.send_header("Content-Type", t); self.send_header("Content-Length", str(len(b))); self.end_headers(); self.wfile.write(b)
srv = http.server.ThreadingHTTPServer(("127.0.0.1", 9480), H)
threading.Thread(target=srv.serve_forever, daemon=True).start()
out = os.path.join(HERE, "out", "selftest"); os.makedirs(out, exist_ok=True)
for f in glob.glob(out + "/*.jsonl"): os.remove(f)
subprocess.run([sys.executable, os.path.join(HERE, "web_capture.py"), "--browser", "chrome", "--headless", "--port", "9474",
                "--minutes", "0.25", "--url", "http://127.0.0.1:9480/", "--out", out], check=True, stdout=subprocess.DEVNULL)
f = glob.glob(out + "/*.jsonl")[0]
raw = open(f).read()
assert "SECRET-TOKEN-123" not in raw and "abcdef0123456789" not in raw and "x@y.z" not in raw, "SECRET LEAKED"
res = subprocess.run([sys.executable, os.path.join(HERE, "analyze.py"), f], capture_output=True, text=True).stdout
print(res)
for want in ["[OPEN-WITH-PRICES] GET 127.0.0.1:9480/api/prices", "[NEEDS-AUTH] GET 127.0.0.1:9480/api/mine", "[OPEN-WITH-PRICES] POST 127.0.0.1:9480/api/pricing"]:
    assert want in res, "missing: " + want
print("SELFTEST OK (no secrets in jsonl; open/needs-auth verdicts correct)")
