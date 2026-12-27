"""mitmproxy addon (PHONE mode): same redacted jsonl shape as web_capture.py. Never stores header values.

  mitmdump --listen-port 8080 --allow-hosts 'evgo|electrifyamerica|electrify-america' -s mitm_addon.py

Options (--set name=value):
  capture_hosts=REGEX   hosts to record (default: evgo|electrifyamerica|electrify-america); '.' = every host
  capture_out=PATH      output file (default out/<timestamp>-phone.jsonl next to this file)
"""
import json, os, re, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common
from mitmproxy import ctx

DEFAULT_HOSTS = r"evgo|electrifyamerica|electrify-america"


class Capture:
    def __init__(self):
        self.f = None
        self.n = 0
        self.seen_other, self.tls_failed = set(), set()
        self.rx = re.compile(DEFAULT_HOSTS, re.I)

    def load(self, loader):
        loader.add_option("capture_hosts", str, DEFAULT_HOSTS, "regex of hosts to record")
        loader.add_option("capture_out", str, "", "output jsonl path")

    def running(self):
        self.rx = re.compile(ctx.options.capture_hosts, re.I)
        here = os.path.dirname(os.path.abspath(__file__))
        path = ctx.options.capture_out or os.path.join(here, "out", time.strftime("%Y%m%d-%H%M%S") + "-phone.jsonl")
        os.makedirs(os.path.dirname(path), exist_ok=True)
        self.path, self.f = path, open(path, "w")
        ctx.log.info(f"[capture] recording hosts /{self.rx.pattern}/ -> {path}")

    def response(self, flow):
        host = flow.request.pretty_host
        if not self.rx.search(host):
            self.seen_other.add(host); return
        ct = flow.response.headers.get("content-type", "")
        try:
            body = flow.response.get_text(strict=False) if "json" in ct.lower() else None
        except Exception:
            body = None
        try:
            req_body = flow.request.get_text(strict=False) if flow.request.content else None
        except Exception:
            req_body = None
        url = f"{flow.request.scheme}://{flow.request.pretty_host}:{flow.request.port}{flow.request.path}"
        url = url.replace(":443/", "/", 1).replace(":80/", "/", 1)
        rec = common.make_record("mitm", flow.request.method, url, list(flow.request.headers.keys()),
                                 flow.response.status_code, ct, len(flow.response.raw_content or b""),
                                 body, req_body)
        self.f.write(json.dumps(rec) + "\n"); self.f.flush(); self.n += 1
        ctx.log.info(f"[capture] {rec['status']} {rec['method']} {rec['host']}{rec['path'][:60]}" + (" $" if any(h.get('strong') for h in rec['price_hits']) else ""))

    def tls_failed_client(self, data):
        # client refused our CA for this host => likely certificate pinning (or CA not trusted yet)
        host = data.conn.sni or "?"
        if self.f and host not in self.tls_failed:
            self.tls_failed.add(host)
            self.f.write(json.dumps({"event": "tls_failed_client", "host": host, "hint": "cert pinning or CA not trusted"}) + "\n"); self.f.flush()
        ctx.log.warn(f"[capture] TLS rejected by app for {host} (pinning? CA untrusted?)")

    def done(self):
        if self.f: self.f.close()
        ctx.log.info(f"[capture] {self.n} records -> {getattr(self, 'path', '-')}")
        if self.n == 0 and self.seen_other:
            ctx.log.info("[capture] 0 matches. Other hosts seen (names only): " + ", ".join(sorted(self.seen_other))[:600])


addons = [Capture()]
