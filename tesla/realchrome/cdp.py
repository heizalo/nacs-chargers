"""Launch-or-attach helper for the dedicated real-Chrome profile (stdlib only).

Own profile (~/.hermes/state/nacs_chrome), never Sol's Chrome. CDP on localhost:9444.
    ensure(); t = page(url); rows = network_capture(10, ["evgo.com"]); evaluate("1+1"); click(x, y); screenshot(p)
"""
import base64, json, os, socket, struct, subprocess, time, urllib.request
from urllib.parse import urlparse

PORT = 9444
PROFILE = os.path.expanduser("~/.hermes/state/nacs_chrome")
_tab = None  # the one Tab the module-level helpers act on
_last = {}   # host -> last request time (>=3 s apart per host on navigation)


def _json(port, path="/json", method="GET"):
    req = urllib.request.Request(f"http://localhost:{port}{path}", method=method)
    return json.load(urllib.request.urlopen(req, timeout=3))


def ensure(port=PORT):
    """Attach if /json answers, else launch Chrome (headed) with the dedicated profile."""
    global PORT
    PORT = port
    try:
        _json(port); return True
    except Exception:
        pass
    subprocess.run(["open", "-na", "Google Chrome", "--args", f"--user-data-dir={PROFILE}",
                    f"--remote-debugging-port={port}", "--no-first-run", "--no-default-browser-check",
                    "--window-size=1200,900", "about:blank"], check=True)
    for _ in range(40):
        time.sleep(0.5)
        try:
            _json(port); return True
        except Exception:
            pass
    raise RuntimeError("Chrome CDP did not come up")


class Tab:
    def __init__(self, ws_url):
        u = urlparse(ws_url)
        self.s = socket.create_connection((u.hostname, u.port), timeout=30)
        key = base64.b64encode(os.urandom(16)).decode()
        self.s.sendall((f"GET {u.path} HTTP/1.1\r\nHost: {u.hostname}:{u.port}\r\nUpgrade: websocket\r\n"
                        f"Connection: Upgrade\r\nSec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n").encode())
        buf = b""
        while b"\r\n\r\n" not in buf:
            buf += self.s.recv(4096)
        self.events, self.n = [], 0

    def _rd(self, n):
        b = b""
        while len(b) < n:
            c = self.s.recv(n - len(b))
            if not c: raise ConnectionError("ws closed")
            b += c
        return b

    def _frame(self):
        msg = b""
        while True:
            h = self._rd(2); op, L = h[0] & 15, h[1] & 127
            if L == 126: L = struct.unpack(">H", self._rd(2))[0]
            elif L == 127: L = struct.unpack(">Q", self._rd(8))[0]
            msg += self._rd(L)
            if h[0] & 0x80: return json.loads(msg)

    def pump(self, timeout):
        """Read one message if any within timeout; queue events. Returns the message or None."""
        self.s.settimeout(timeout)
        try:
            m = self._frame()
        except socket.timeout:
            return None
        finally:
            self.s.settimeout(30)
        if "method" in m: self.events.append(m)
        return m

    def send(self, method, **params):
        self.n += 1; i = self.n
        d = json.dumps({"id": i, "method": method, "params": params}).encode(); mk = os.urandom(4); L = len(d)
        hd = (bytes([0x81, 0x80 | L]) if L < 126 else bytes([0x81, 0x80 | 126]) + struct.pack(">H", L) if L < 65536
              else bytes([0x81, 0x80 | 127]) + struct.pack(">Q", L))
        self.s.sendall(hd + mk + bytes(b ^ mk[j % 4] for j, b in enumerate(d)))
        while True:
            m = self._frame()
            if m.get("id") == i:
                if "error" in m: raise RuntimeError(f"{method}: {m['error']}")
                return m.get("result", {})
            if "method" in m: self.events.append(m)


def page(url=None):
    """Attach to the first real page tab (open one if none); navigate if url given."""
    global _tab
    ensure(PORT)
    if _tab is None:
        pages = [t for t in _json(PORT) if t["type"] == "page"]
        ws = pages[0]["webSocketDebuggerUrl"] if pages else _json(PORT, "/json/new?about:blank", "PUT")["webSocketDebuggerUrl"]
        _tab = Tab(ws)
        _tab.send("Page.enable"); _tab.send("Network.enable")
    if url:
        host = urlparse(url).hostname
        wait = 3 - (time.time() - _last.get(host, 0))
        if wait > 0: time.sleep(wait)
        _last[host] = time.time()
        _tab.send("Page.navigate", url=url)
    return _tab


def network_capture(duration_s, filter_hosts=None, max_body=2_000_000):
    """Record every request for duration_s. Returns list of dicts: method,url,req_header_names,status,
    mime,body (JSON <= max_body, else None),type. Events already queued (e.g. from page()) are included."""
    t = page(); t.send("Network.enable")
    reqs, end = {}, time.time() + duration_s
    def take(e):
        p, m = e["params"], e["method"]
        if m == "Network.requestWillBeSent":
            r = p["request"]; reqs[p["requestId"]] = {"method": r["method"], "url": r["url"], "type": p.get("type"),
                "req_header_names": sorted(r["headers"]), "post": r.get("postData", "")[:2000]}
        elif m == "Network.requestWillBeSentExtraInfo" and p["requestId"] in reqs:
            reqs[p["requestId"]]["req_header_names"] = sorted(set(reqs[p["requestId"]]["req_header_names"]) | set(p["headers"]))
        elif m == "Network.responseReceived" and p["requestId"] in reqs:
            r = p["response"]; reqs[p["requestId"]].update(status=r["status"], mime=r.get("mimeType"))
        elif m == "Network.loadingFinished" and p["requestId"] in reqs:
            reqs[p["requestId"]]["done"] = True
    pending, t.events = t.events, []
    for e in pending: take(e)
    while time.time() < end:
        m = t.pump(0.5)
        if m and "method" in m: take(m); t.events.pop()
    out = []
    for rid, r in reqs.items():
        if filter_hosts and not any(h in urlparse(r["url"]).hostname for h in filter_hosts): continue
        r["body"] = None
        if r.get("done") and "json" in (r.get("mime") or "") or (r.get("done") and (r.get("mime") or "").startswith("text/") and r["type"] in ("XHR", "Fetch")):
            try:
                b = t.send("Network.getResponseBody", requestId=rid)
                body = base64.b64decode(b["body"]).decode("utf8", "replace") if b.get("base64Encoded") else b["body"]
                if len(body) <= max_body: r["body"] = body
            except Exception:
                pass
        r.pop("done", None); out.append(r)
    return out


def evaluate(expr):
    r = page().send("Runtime.evaluate", expression=expr, returnByValue=True, awaitPromise=True)
    return r["result"].get("value")


def click(x, y):
    t = page()
    t.send("Input.dispatchMouseEvent", type="mouseMoved", x=x, y=y)
    for ty in ("mousePressed", "mouseReleased"):
        t.send("Input.dispatchMouseEvent", type=ty, x=x, y=y, button="left", clickCount=1)


def screenshot(path):
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    with open(path, "wb") as f:
        f.write(base64.b64decode(page().send("Page.captureScreenshot", format="png")["data"]))
    return path


if __name__ == "__main__":  # self-check: attach, eval, capture
    ensure(); page()
    assert evaluate("1+1") == 2
    print("ok", evaluate("location.href"))
