"""Human gate: open a URL in a persistent Obscura profile; if a bot wall appears,
show the screenshot to Sol (via Telegram, see notify.py) and let HIM click.
We never solve a challenge ourselves: only click coordinates Sol sent are dispatched.

    from gate import fetch
    r = fetch("https://example.com/")   # {ok, skipped, kind, title, text, html, url}
CLI: python3 gate.py URL [--ask] [--timeout S]
"""
import base64, io, json, os, re, signal, socket, subprocess, sys, time
from urllib.parse import urlparse

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from cdp import CDP

HOME = os.path.expanduser("~")
STATE = os.environ.get("NACS_GATE_STATE", HOME + "/.hermes/state/nacs_gate")
PROFILE = STATE + "/profile"                       # same user-data dir every run
SECRETS = HOME + "/.secrets/nacs"
OBSCURA = HOME + "/.local/bin/obscura"
PENDING_PNG, PENDING_JSON, ANSWER = STATE + "/pending.png", STATE + "/pending.json", STATE + "/answer.json"
# Click-solvable = a checkbox/widget a human can tap. Others are JS-only or hard blocks.
CLICKABLE = {"turnstile", "hcaptcha"}   # bare CF interstitial shows no widget in Obscura (observed): retry, do not page Sol
_last = {}


def detect(title, text, iframes=""):
    """Return challenge kind or None. Pure function (unit-tested on fixtures)."""
    t, x, f = (title or "").lower(), (text or "").lower(), (iframes or "").lower()
    if "vercel security checkpoint" in t or "vercel security checkpoint" in x:
        return "vercel"
    if "challenges.cloudflare.com" in f or "turnstile" in f:
        return "turnstile"
    if "hcaptcha.com" in f:
        return "hcaptcha"
    if (t.startswith("just a moment") or "performing security verification" in x
            or "verify you are human" in x or "verifying you are human" in x):
        return "cloudflare"
    if t.strip() == "access denied" or x.startswith("access denied"):
        return "akamai"
    return None


def _free_port():
    s = socket.socket(); s.bind(("127.0.0.1", 0)); p = s.getsockname()[1]; s.close(); return p


def _start():
    os.makedirs(PROFILE, exist_ok=True)
    port = _free_port()
    env = {k: v for k, v in os.environ.items() if k != "PYTHONPATH"}
    p = subprocess.Popen([OBSCURA, "serve", "--port", str(port), "--quiet", "--storage-dir", PROFILE],
                         stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, env=env)
    for _ in range(50):
        try:
            socket.create_connection(("127.0.0.1", port), 0.2).close(); return p, port
        except OSError:
            time.sleep(0.1)
    p.kill(); raise RuntimeError("obscura serve did not start")


def _cookie_file(host):
    return "%s/clearance_%s.json" % (SECRETS, host)


def _host_cookies(c, host):
    ck = c.send("Network.getAllCookies").get("cookies", [])
    return [k for k in ck if host == k["domain"].lstrip(".") or host.endswith("." + k["domain"].lstrip("."))]


def load_cookies(c, host):
    try:
        ck = json.load(open(_cookie_file(host)))
    except (OSError, ValueError):
        return 0
    now = time.time()
    ck = [k for k in ck if k.get("expires", -1) in (-1, 0) or k["expires"] > now]
    keep = ("name", "value", "domain", "path", "expires", "secure", "httpOnly", "sameSite")
    if ck:
        c.send("Network.setCookies", cookies=[{a: k[a] for a in keep if a in k and k[a] is not None} for k in ck])
    return len(ck)


def save_cookies(c, host):
    ck = _host_cookies(c, host)
    if not ck:
        return 0
    os.makedirs(SECRETS, mode=0o700, exist_ok=True)
    fd = os.open(_cookie_file(host), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as f:
        json.dump(ck, f)
    os.chmod(_cookie_file(host), 0o600)
    return len(ck)


def _snap(c):
    return c.eval("JSON.stringify({t:document.title,x:document.body?document.body.innerText.slice(0,3000):'',"
                  "f:[...document.querySelectorAll('iframe')].map(f=>f.src).join('|'),u:location.href})")


def _state(c):
    try:
        d = json.loads(_snap(c) or "{}")
    except ValueError:
        d = {}
    return d, detect(d.get("t"), d.get("x"), d.get("f"))


def screenshot_grid(c, path):
    """Viewport PNG with a labelled 100-px coordinate grid. Returns (w, h)."""
    from PIL import Image, ImageDraw
    im = Image.open(io.BytesIO(base64.b64decode(c.send("Page.captureScreenshot", format="png")["data"]))).convert("RGB")
    w, h = im.size
    ov = Image.new("RGBA", im.size, (0, 0, 0, 0)); d = ImageDraw.Draw(ov)
    for x in range(0, w, 100):
        d.line([(x, 0), (x, h)], fill=(255, 0, 0, 110), width=1)
        d.text((x + 3, 2), str(x), fill=(220, 0, 0, 255))
    for y in range(0, h, 100):
        d.line([(0, y), (w, y)], fill=(255, 0, 0, 110), width=1)
        d.text((3, y + 2), str(y), fill=(220, 0, 0, 255))
    Image.alpha_composite(im.convert("RGBA"), ov).convert("RGB").save(path)
    return w, h


def _rm(*ps):
    for p in ps:
        try: os.remove(p)
        except OSError: pass


def _click(c, x, y):
    for typ, extra in (("mouseMoved", {}), ("mousePressed", {"button": "left", "clickCount": 1}),
                       ("mouseReleased", {"button": "left", "clickCount": 1})):
        c.send("Input.dispatchMouseEvent", type=typ, x=x, y=y, **extra)
        time.sleep(0.15)


def _wait_answer(timeout, poll=2):
    end = time.time() + timeout
    while time.time() < end:
        try:
            a = json.load(open(ANSWER)); _rm(ANSWER); return a
        except (OSError, ValueError):
            time.sleep(poll)
    return None


def fetch(url, timeout=900, ask=False, auto_wait=10, settle=4, log=print):
    """Open url. On a challenge: wait/retry, then (if human-clickable or ask=True) ask Sol."""
    host = urlparse(url).hostname
    gap = 3 - (time.time() - _last.get(host, 0))   # <= 1 req / 3 s / host
    if gap > 0: time.sleep(gap)
    os.makedirs(STATE, exist_ok=True)
    _rm(ANSWER)
    proc, port = _start()
    try:
        c = CDP(port)
        n = load_cookies(c, host); log("loaded %d saved cookies for %s" % (n, host))
        c.attach(url); _last[host] = time.time(); time.sleep(settle)
        d, kind = _state(c)
        for _ in range(auto_wait // 2 if kind else 0):   # many walls clear themselves
            time.sleep(2); d, kind = _state(c)
            if not kind: break
        out = {"ok": not kind, "skipped": False, "kind": kind, "asked": False}
        if kind:
            w, h = screenshot_grid(c, PENDING_PNG)
            needs = kind in CLICKABLE or ask
            json.dump({"host": host, "url": url, "ts": time.time(), "viewport": {"w": w, "h": h}, "kind": kind,
                       "clickable": kind in CLICKABLE, "needs_human": needs}, open(PENDING_JSON, "w"))
            log("challenge=%s needs_human=%s screenshot=%s" % (kind, needs, PENDING_PNG))
            if needs:
                out["asked"] = True
                a = _wait_answer(timeout)
                if a and a.get("action") == "skip":
                    out["skipped"] = True
                elif a and "x" in a and "y" in a:
                    _click(c, float(a["x"]), float(a["y"]))
                    for _ in range(10):                   # up to 20 s for the check to clear
                        time.sleep(2); d, kind = _state(c)
                        if not kind: break
                    out["ok"], out["kind"] = not kind, kind
                else:
                    log("no answer within %ss" % timeout)
            _rm(PENDING_JSON, PENDING_PNG, STATE + "/pending.sent")
        if out["ok"]:
            log("saved %d cookies" % save_cookies(c, host))
            out["html"] = c.eval("document.documentElement.outerHTML")
        out.update(title=d.get("t"), text=d.get("x"), url=d.get("u", url))
        return out
    finally:
        proc.send_signal(signal.SIGTERM)
        try: proc.wait(5)
        except Exception: proc.kill()


if __name__ == "__main__":
    a = sys.argv[1:]
    r = fetch(a[0], ask="--ask" in a, timeout=int(a[a.index("--timeout") + 1]) if "--timeout" in a else 900)
    r.pop("html", None); r["text"] = (r.get("text") or "")[:200]
    print(json.dumps(r))
