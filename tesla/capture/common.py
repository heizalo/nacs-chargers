"""Shared redaction + record building + ranking for the capture kit. Stdlib only.

Rule: NEVER write secret values. Header values are never stored (names only).
Query/body values are kept only when the key doesn't look secret (needed so analyze.py can replay);
response JSON keeps top-level keys and values of keys matching PRICE_RE only.
"""
import json, re, time
from urllib.parse import urlparse, parse_qsl

PRICE_RE = re.compile(r"price|kwh|tariff|rate|idle|fee", re.I)
SECRET_KEY_RE = re.compile(r"token|auth|secret|pass|pwd|session|cookie|jwt|sig|key|code|email|phone|"
                           r"vin|pin\b|card|cvv|user|name|address|bearer|credential|otp|nonce|csrf|xsrf", re.I)
AUTHY_PATH_RE = re.compile(r"login|signin|sign-in|oauth|/token|authenticate|password|register|signup|otp|refresh", re.I)
TOKENISH_RE = re.compile(r"^[A-Za-z0-9_\-\.=+/]{32,}$")
PATH_HINT_RE = re.compile(r"price|pricing|tariff|rate|fee|station|site|location|charger|connector|evse|"
                          r"session|cost|plan|membership|map|poi|nearby", re.I)
CAPTURE_TYPES = {"XHR", "Fetch", "EventSource", "Other"}
SKIP_HOST_RE = re.compile(r"google-analytics|googletagmanager|doubleclick|facebook\.|segment\.|"
                          r"sentry\.io|newrelic|nr-data|hotjar|clarity\.ms|datadog|onetrust|cookielaw|"
                          r"analytics\.google|crazyegg|cookieyes|fontawesome|sharethis|fullstory|branch\.io|appsflyer|adobedtm|demdex|quantummetric|medallia|tiktok|"
                          r"bing\.com|clarity|optimizely|launchdarkly|braze", re.I)


def clean_segment(seg):
    return "<redacted>" if TOKENISH_RE.match(seg) and re.search(r"\d", seg) and re.search(r"[A-Za-z]", seg) and len(seg) > 40 else seg


COORD_RE = re.compile(r"^(lat|lng|lon|long|latitude|longitude)$", re.I)


def coarse(v):
    try: return str(round(float(v), 2))   # ~1 km: enough to replay a map query, hides exact location
    except Exception: return "REDACTED"


def clean_value(k, v):
    if COORD_RE.match(k): return coarse(v)
    if SECRET_KEY_RE.search(k) or TOKENISH_RE.match(str(v)):
        return "REDACTED"
    return str(v)[:200]


def split_url(url):
    u = urlparse(url)
    path = "/".join(clean_segment(s) for s in u.path.split("/"))
    q = parse_qsl(u.query, keep_blank_values=True)
    return u.scheme, u.netloc.rsplit("@", 1)[-1], path, q   # netloc keeps :port


def redact_body(text, path):
    """Return a replay-safe request body string (or None)."""
    if not text or AUTHY_PATH_RE.search(path):
        return None
    try:
        obj = json.loads(text)
    except Exception:
        return None
    def walk(o, depth=0):
        if depth > 6: return "…"
        if isinstance(o, dict):
            return {k: (coarse(v) if COORD_RE.match(k) and not isinstance(v, (dict, list)) else
                        "REDACTED" if SECRET_KEY_RE.search(k) and not isinstance(v, (dict, list)) else walk(v, depth + 1))
                    for k, v in list(o.items())[:60]}
        if isinstance(o, list): return [walk(x, depth + 1) for x in o[:10]]
        if isinstance(o, str) and TOKENISH_RE.match(o): return "REDACTED"
        return o
    s = json.dumps(walk(obj))
    return s if len(s) <= 4000 else None


STRONG_WORDS = {"price", "prices", "pricing", "kwh", "tariff", "tariffs", "rate", "rates", "idle", "fee", "fees"}


def strong_key(k):
    """True if a word in the key (split on case/_/-/digits) is a real price word; 'coffee'/'generate' are not."""
    return any(w.lower() in STRONG_WORDS for w in re.findall(r"[A-Z]?[a-z]+|[A-Z]+(?![a-z])", str(k).split(".")[-1]))


def price_hits(obj, limit=25):
    hits = []
    def walk(o, p, depth):
        if len(hits) >= limit or depth > 8: return
        if isinstance(o, dict):
            for k, v in o.items():
                kp = f"{p}.{k}" if p else k
                if PRICE_RE.search(str(k)) and not SECRET_KEY_RE.search(str(k)):
                    if isinstance(v, (str, int, float, bool)) or v is None:
                        hits.append({"key": kp, "strong": strong_key(k), "value": v if not isinstance(v, str) else v[:80]})
                    else:
                        hits.append({"key": kp, "strong": strong_key(k), "value": "<%s len=%d>" % (type(v).__name__, len(v))})
                if isinstance(v, (dict, list)): walk(v, kp, depth + 1)
        elif isinstance(o, list):
            for x in o[:5]: walk(x, p + "[]", depth + 1)
    walk(obj, "", 0)
    return hits[:limit]


def make_record(source, method, url, req_header_names, status, content_type, size,
                resp_text=None, req_body=None, resource_type=None):
    scheme, host, path, q = split_url(url)
    secret_q = sorted({k for k, v in q if clean_value(k, v) == "REDACTED"})
    rec = {"ts": time.strftime("%Y-%m-%dT%H:%M:%S"), "source": source, "method": method.upper(),
           "scheme": scheme, "host": host, "path": path, "query_keys": [k for k, _ in q], "secret_query_keys": secret_q,
           "req_header_names": sorted({h.lower() for h in req_header_names}),
           "status": status, "content_type": (content_type or "").split(";")[0].strip(),
           "body_size": size, "resource_type": resource_type}
    if method.upper() == "GET":
        rec["replay_url"] = f"{scheme}://{host}{path}" + (
            "?" + "&".join(f"{k}={clean_value(k, v)}" for k, v in q) if q else "")
    rb = redact_body(req_body, path)
    if rb: rec["req_body_redacted"] = rb
    rec["json_top_keys"] = []; rec["price_hits"] = []
    if resp_text and "json" in rec["content_type"].lower():
        try:
            j = json.loads(resp_text)
            rec["json_top_keys"] = list(j.keys())[:40] if isinstance(j, dict) else ["[list len=%d]" % len(j)]
            rec["price_hits"] = price_hits(j)
        except Exception:
            rec["json_parse_error"] = True
    return rec


AUTH_HDRS = {"authorization", "cookie", "x-api-key", "x-auth-token", "x-access-token"}


def norm_path(p):
    return "/".join("{id}" if re.fullmatch(r"\d+|[0-9a-fA-F-]{16,}|<redacted>", s) else s for s in p.split("/"))


def endpoint_key(r):
    return (r["method"], r["host"], norm_path(r["path"]))


def score(group):
    n_hits = sum(1 for r in group for h in r.get("price_hits", []) if h.get("strong"))
    r0 = group[0]
    s = min(n_hits, 20) * 3
    if PATH_HINT_RE.search(r0["path"]): s += 5
    if PRICE_RE.search(r0["path"]): s += 8
    if "json" in r0.get("content_type", ""): s += 2
    if any(strong_key(k) for k in r0.get("json_top_keys", [])): s += 6
    if r0["status"] and r0["status"] >= 400: s -= 5
    return s


def rank(records):
    groups = {}
    for r in records:
        groups.setdefault(endpoint_key(r), []).append(r)
    rows = []
    for k, g in groups.items():
        hits = sorted({h["key"] for r in g for h in r.get("price_hits", []) if h.get("strong")})
        auth = sorted({h for r in g for h in r.get("req_header_names", []) if h in AUTH_HDRS})
        rows.append({"key": k, "n": len(g), "score": score(g), "price_keys": hits, "auth_hdrs": auth + ["?q:" + k for k in sorted({k for r in g for k in r.get("secret_query_keys", [])})], "sample": g[0],
                     "group": g})
    rows.sort(key=lambda x: -x["score"])
    return rows


def table(rows, top=15):
    out = ["%-5s %-4s %-5s %-34s %-44s %s" % ("score", "n", "meth", "host", "path", "price keys / auth headers")]
    for r in rows[:top]:
        m, h, p = r["key"]
        out.append("%-5d %-4d %-5s %-34s %-44s %s | %s" % (
            r["score"], r["n"], m, h[:34], p[:44], ",".join(r["price_keys"][:4]) or "-", ",".join(r["auth_hdrs"]) or "no-auth-hdr"))
    return "\n".join(out)
