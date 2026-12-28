"""Shared helpers for price sources: polite HTTP (rate limit + backoff + stop-after-3-errors), distance, geohash, AFDC site index."""
import json, math, subprocess, time

UA = "nacs-chargers-price-sources/1.0 (personal EV price reader; contact: heizalo on github)"
B32 = "0123456789bcdefghjkmnpqrstuvwxyz"


class Stop(Exception):
    """Raised after 3 consecutive request errors: the whole run must stop (never hammer a failing host)."""


def hav(la1, lo1, la2, lo2):
    p = math.pi / 180
    a = math.sin((la2 - la1) * p / 2) ** 2 + math.cos(la1 * p) * math.cos(la2 * p) * math.sin((lo2 - lo1) * p / 2) ** 2
    return 12742000 * math.asin(math.sqrt(a))


def geohash(lat, lon, n=6):  # same algorithm as worker/src/coverage.js geohash()
    la, lo, h, bit, ch, even = [-90.0, 90.0], [-180.0, 180.0], "", 0, 0, True
    while len(h) < n:
        r, v = (lo, lon) if even else (la, lat)
        mid = (r[0] + r[1]) / 2
        if v >= mid:
            ch, r[0] = ch * 2 + 1, mid
        else:
            ch, r[1] = ch * 2, mid
        even = not even
        bit += 1
        if bit == 5:
            h, bit, ch = h + B32[ch], 0, 0
    return h


class Sites:
    """Grid index over AFDC sites: .near(lat, lon, maxm, pred) -> (site, metres) nearest passing pred, or None."""

    def __init__(self, sites):
        self.g = {}
        for s in sites:
            self.g.setdefault((int(s["lat"] * 50), int(s["lon"] * 50)), []).append(s)

    def near(self, lat, lon, maxm=150, pred=lambda s: True):
        best, bd = None, 1e18
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                for s in self.g.get((int(lat * 50) + dx, int(lon * 50) + dy), []):
                    d = hav(lat, lon, s["lat"], s["lon"])
                    if d < bd and pred(s):
                        best, bd = s, d
        return (best, bd) if best is not None and bd <= maxm else None


class Http:
    """One per source run. req() sleeps >= rate_limit_s between calls, retries 429/5xx/network errors with backoff,
    and raises Stop after 3 consecutive failed requests. 404 returns None (not an error)."""

    def __init__(self, rate_limit_s, log, retries=2):
        self.rl, self.log, self.retries, self.last, self.consec, self.n = rate_limit_s, log, retries, 0.0, 0, 0

    def req(self, method, url, body=None, timeout=40, raw=False, ua=UA, stop_on=()):
        """raw=True returns the page text (HTML) instead of JSON; ua overrides the User-Agent; a status in stop_on (e.g. 403/429) raises Stop at once."""
        for attempt in range(self.retries + 1):
            wait = self.rl * (2 ** attempt) - (time.time() - self.last)
            if wait > 0:
                time.sleep(min(wait, 120))
            self.last = time.time()
            self.n += 1
            cmd = ["curl", "-s", "-m", str(timeout), "--compressed", "-A", ua, "-X", method, "-w", "\n%{http_code}", "-H", "Accept: " + ("text/html,*/*;q=0.8" if raw else "application/json")]
            if body is not None:
                cmd += ["-H", "Content-Type: application/json", "--data-binary", json.dumps(body)]
            p = subprocess.run(cmd + [url], capture_output=True, text=True)
            txt, _, code = p.stdout.rpartition("\n")
            code = code.strip()
            if code == "404":
                self.consec = 0
                return None
            if code.isdigit() and int(code) in stop_on:
                raise Stop(f"HTTP {code} from {url.split('?')[0][-60:]}; stopping run")
            if code == "200" and raw:
                self.consec = 0
                return txt
            if code == "200":
                try:
                    j = json.loads(txt)
                    self.consec = 0
                    return j
                except ValueError:
                    code = "badjson"
            self.consec += 1
            self.log(f"request error {method} {url.split('?')[0][-60:]} -> {code or 'curl rc=%s' % p.returncode} (consecutive={self.consec})")
            if self.consec >= 3:
                raise Stop(f"3 consecutive errors (last {code}); stopping run")
        raise Stop(f"gave up after retries (last {code})")
