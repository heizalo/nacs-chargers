#!/usr/bin/env python3
"""Charging receipts -> Worker /prices/ingest (Mac-side; run by cron, no human needed).

  python3 tesla/receipts.py [--mail] [--post]                          # DEFAULT: Apple Mail.app (all accounts, last 180 d); dry run unless --post
  python3 tesla/receipts.py --emails tesla/fixtures/receipts            # dry run (default): parse + geocode + print table
  python3 tesla/receipts.py --emails DIR --post                        # also POST to the Worker (PIN from ~/.secrets/tesla/pin.txt)
  python3 tesla/receipts.py --gmail [--post]                           # search Gmail (last 180 d); skips cleanly if auth is invalid
  python3 tesla/receipts.py --tesla                                    # stub: needs tesla/charging_scope_ok (re-consent first)

Ingest row: {network,lat,lon,price_kwh,kwh,total,paid_at,source:'receipt'}. `network` uses AFDC ids so the Worker can match.
Only station addresses are sent (geocoded to lat/lon); no name/email/card data ever leaves the Mac except the PIN header to our Worker.
"""
import argparse, email, email.policy, email.utils, hashlib, html, json, os, re, subprocess, sys, tempfile, time
import urllib.parse, urllib.request
from datetime import datetime, timedelta
from pathlib import Path

HERE = Path(__file__).resolve().parent
CACHE = HERE / "geocode_cache.json"
STATE = HERE / "receipts_state.json"  # {"seen": [Mail message ids already processed by a successful --mail --post run]}
OLD_SEEN = HERE / "receipts_seen.json"  # legacy list, read once as a fallback
LOG = Path.home() / "Library/Logs/nacs-receipts.log"
PRICE_ROWS = HERE / "price_rows"
ROWS = HERE / "receipts_rows.json"  # parsed rows kept locally so trip_summary.py can cross-check telemetry (no PII: network, lat/lon, kWh, $)
POSTED = HERE / "receipts_posted.json"  # dedupe so the weekly cron never double-posts
FLAG = HERE / "charging_scope_ok"
PIN_FILE = Path.home() / ".secrets/tesla/pin.txt"
GOOGLE_API = Path.home() / ".hermes/skills/productivity/google-workspace/scripts/google_api.py"
WORKER = "https://tesla-send.heizalo.workers.dev"
UA = "nacs-chargers-receipts/1.0 (personal EV price logger)"

# network id (AFDC style) -> (sender-domain fragments, body keywords). Formats: EA is a public verbatim sample (label/value lines);
# the rest are inferred from the networks' help pages (kWh, rate, total, address) so the parser is label-driven, not layout-driven.
NETWORKS = {
    "EVGO": (["evgo.com"], ["evgo"]),
    "ChargePoint Network": (["chargepoint.com"], ["chargepoint"]),
    "Electrify America": (["electrifyamerica.com"], ["electrify america"]),
    "Blink Network": (["blinkcharging.com", "blinknetwork.com", "semaconnect.com"], ["blink charging", "blink network"]),
    "Shell Recharge": (["shellrecharge.com", "newmotion.com", "greenlots.com"], ["shell recharge"]),
    "FLO": (["flo.com", "addenergie.com"], ["flo "]),
    "RED_E": (["rede.", "redecharging", "reddenergy"], ["red e charging", "red e "]),
    "ZEFNET": (["zefenergy.com", "zefnet"], ["zef energy", "zefnet"]),
    "EV Connect": (["evconnect.com"], ["ev connect"]),
    "RACETRAC": (["chrg.app", "racetrac.com"], ["thank you for using racetrac"]),  # verified on 2 real receipts 2026-12 (value-before-label layout, no $/kWh line: price = total/kWh)
    "RIVIAN_ADVENTURE": (["rivian.com"], ["rivian adventure network"]),  # mails come from t.rivian.com; Waypoints (L2) refined below
}
SENDER_QUERY = "(" + " OR ".join(sorted({d for ds, _ in NETWORKS.values() for d in ds if d.endswith(".com")})) + ")"
MAIL_DOMAINS = sorted({d for ds, _ in NETWORKS.values() for d in ds if d.endswith(".com")} | {"red-e.com"})
# Mail predicate: Mail's own whose-clause (server-side-fast) instead of iterating every message.
_MAIL_TMPL = '''
on iso(d)
  return ((year of d) as string) & "-" & text -2 thru -1 of ("0" & ((month of d) as integer)) & "-" & text -2 thru -1 of ("0" & (day of d)) & "T" & text -2 thru -1 of ("0" & (hours of d)) & ":" & text -2 thru -1 of ("0" & (minutes of d)) & ":" & text -2 thru -1 of ("0" & (seconds of d))
end iso
set out to ""
tell application "Mail"
  set cut to (current date) - %d * days
  repeat with a in accounts
    if enabled of a then
      repeat with mb in mailboxes of a
        if (name of mb) is in {"INBOX", "Inbox", "Archive", "All Mail", "Receipts"} then
          try
            set ms to (messages of mb whose date received > cut and (%s))
            repeat with m in ms
              try
                set b to content of m
              on error
                set b to ""
              end try
              if (length of b) > 20000 then set b to text 1 thru 20000 of b
              set out to out & (message id of m) & (ASCII character 31) & (sender of m) & (ASCII character 31) & (subject of m) & (ASCII character 31) & my iso(date received of m) & (ASCII character 31) & b & (ASCII character 30)
            end repeat
          end try
        end if
      end repeat
    end if
  end repeat
end tell
return out
'''
_MAIL_PRED = " or ".join([f'sender contains "{d}"' for d in MAIL_DOMAINS] + ['subject contains "receipt"'])
MAIL_DAYS = 60


def mail_script(days):
    return _MAIL_TMPL.replace("%d", str(int(days)), 1).replace("%s", _MAIL_PRED, 1)


_MAIL_SCRIPT = mail_script(MAIL_DAYS)
GMAIL_QUERY = f"(from:{SENDER_QUERY} OR subject:(charging receipt)) newer_than:180d"

MONTHS = "jan feb mar apr may jun jul aug sep oct nov dec".split()
NUM = r"([\d,]*\.?\d+)"
MONEY = r"\$\s*([\d,]+(?:\.\d{1,2})?)"


def to_text(msg):
    """Plain text of an email.Message (prefers text/plain; strips HTML otherwise)."""
    if msg.is_multipart():
        part = msg.get_body(("plain", "html"))
        raw = part.get_content() if part else ""
        is_html = part is not None and part.get_content_type() == "text/html"
    else:
        raw, is_html = msg.get_content(), msg.get_content_type() == "text/html"
    if is_html or re.search(r"<(table|br|p|div)\b", raw, re.I):
        raw = re.sub(r"(?i)<br\s*/?>|</(p|div|tr|h\d|li)>", "\n", raw)
        raw = re.sub(r"(?i)</t[dh]>", "  ", raw)
        raw = re.sub(r"(?s)<(script|style).*?</\1>", "", raw)
        raw = html.unescape(re.sub(r"<[^>]+>", "", raw))
    return re.sub(r"[ \t\xa0]+", " ", raw)


def detect_network(sender, subject, body):
    s = sender.lower()
    for net, (doms, _) in NETWORKS.items():
        if any(d in s for d in doms):
            # Rivian's L2 sites are AFDC RIVIAN_WAYPOINTS; the Worker's classify() maps both to 'rivian'
            return "RIVIAN_WAYPOINTS" if net == "RIVIAN_ADVENTURE" and re.search(r"rivian waypoints network", body, re.I) else net
    blob = (subject + " " + body[:1500]).lower()  # forwarded mail: From is Sol, so fall back to the text
    for net, (_, kws) in NETWORKS.items():
        if any(k in blob for k in kws):
            return net
    return None


def num(s):
    return float(s.replace(",", ""))


def first(pats, text, flags=re.I):
    for p in pats:
        m = re.search(p, text, flags)
        if m:
            return m
    return None


def parse_when(body, header_date):
    m = re.search(r"(\d{1,2})/(\d{1,2})/(\d{4})(?:,?\s+(\d{1,2}:\d{2}(?::\d{2})?\s*[AP]M))?", body, re.I)
    day = None
    if m:
        day = datetime(int(m[3]), int(m[1]), int(m[2]))
        t = m[4]
    else:
        m = re.search(r"\b(%s)[a-z]*\.? (\d{1,2}),? (\d{4})(?:,?\s+(?:at )?(\d{1,2}:\d{2}(?::\d{2})?\s*[AP]M))?" % "|".join(MONTHS), body, re.I)
        if m:
            day = datetime(int(m[3]), MONTHS.index(m[1].lower()) + 1, int(m[2]))
            t = m[4]
        else:
            m = re.search(r"\b(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}:\d{2}))?", body)
            if m:
                day, t = datetime(int(m[1]), int(m[2]), int(m[3])), m[4]
    if day is None:
        return header_date.isoformat(timespec="seconds") if header_date else None
    if t:
        t = t.upper().replace(" ", "")
        for f in ("%I:%M:%S%p", "%I:%M%p", "%H:%M"):
            try:
                tt = datetime.strptime(t, f)
                day = day.replace(hour=tt.hour, minute=tt.minute, second=tt.second)
                break
            except ValueError:
                pass
    elif header_date and header_date.date() == day.date():
        return header_date.isoformat(timespec="seconds")
    return day.astimezone().isoformat(timespec="seconds")  # shortcut: naive receipt time = Mac's local tz, fine while Sol is home-zone


ADDR = re.compile(r"(\d{1,6}[ ]+[A-Za-z][^\n,]{2,50}?)[,\s]*\n?\s*([A-Za-z][A-Za-z .'-]{1,30}),\s*([A-Za-z]{2,}\.?),?\s+(\d{5})")


def parse_text(text, sender="", subject="", header_date=None):
    """-> dict (network, name, address, kwh, total, price_kwh, paid_at) or None when it isn't a priced receipt."""
    net = detect_network(sender, subject, text)
    m = first([r"(?:total energy delivered|energy delivered|energy (?:used|consumed|dispensed)|kwh delivered|total energy)\s*[:\-]?\s*" + NUM + r"\s*kwh",
               r"\b" + NUM + r"\s*kwh\b"], text)
    kwh = num(m[1]) if m else None
    m = first([r"(?:total paid|total amount(?: paid| charged)?|amount (?:paid|charged)|total (?:cost|charged|due)|grand total|order total)\s*[:\-]?\s*" + MONEY,
               r"\btotal\b\s*[:\-]?\s*" + MONEY, MONEY + r"\s*\n\s*total\b"], text)
    total = num(m[1]) if m else None
    rate = first([r"(?:charging price|price per kwh|energy rate|rate|price)\s*[:\-]?\s*" + MONEY + r"\s*(?:/|per)\s*kwh", MONEY + r"\s*(?:/|per)\s*kwh"], text)
    price = num(rate[1]) if rate else None
    if price is None and kwh:  # energy-only line beats total (which carries session fee + tax)
        m = first([r"(?:charging cost|energy (?:cost|charge|fee)|electricity)\s*[:\-]?\s*" + MONEY], text)
        price = num(m[1]) / kwh if m else (total / kwh if total else None)
    if net is None or not kwh or kwh < 0.5 or price is None or price <= 0:
        return None
    am = ADDR.search(text)
    address = name = None
    if am:
        address = f"{am[1].strip()}, {am[2].strip()}, {am[3].strip('.')} {am[4]}"
        prev = [l.strip() for l in text[:am.start()].splitlines() if l.strip()]
        name = prev[-1][:60] if prev and len(prev[-1]) < 60 else None
    return dict(network=net, name=name, address=address, kwh=round(kwh, 3), total=total, price_kwh=round(price, 4), paid_at=parse_when(text, header_date))


def parse_message(raw_bytes_or_str):
    """Accepts .eml bytes/str, or a bare .txt (parsed as headers-less message)."""
    msg = email.message_from_bytes(raw_bytes_or_str, policy=email.policy.default) if isinstance(raw_bytes_or_str, bytes) \
        else email.message_from_string(raw_bytes_or_str, policy=email.policy.default)
    try:
        hd = email.utils.parsedate_to_datetime(msg["Date"]) if msg["Date"] else None
    except (TypeError, ValueError):
        hd = None
    return parse_text(to_text(msg), str(msg["From"] or ""), str(msg["Subject"] or ""), hd)


def geocode(addr, cache):
    k = addr.lower()
    if k in cache:
        return cache[k]
    time.sleep(1.1)  # Nominatim policy: max 1 request/second
    url = "https://nominatim.openstreetmap.org/search?" + urllib.parse.urlencode({"q": addr, "format": "json", "limit": 1, "countrycodes": "us"})
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": UA}), timeout=20) as r:
            j = json.load(r)
        cache[k] = [float(j[0]["lat"]), float(j[0]["lon"])] if j else None
    except Exception as e:  # network blip: don't cache, row is skipped this run
        print(f"  geocode failed ({type(e).__name__}) for {addr}", file=sys.stderr)
        return None
    CACHE.write_text(json.dumps(cache, indent=1))
    return cache[k]


def load_json(p, default):
    try:
        return json.loads(p.read_text())
    except Exception:
        return default


def to_rows(parsed, geo=geocode):
    cache, rows, skipped = load_json(CACHE, {}), [], []
    for r in parsed:
        ll = geo(r["address"], cache) if r["address"] else None
        if not ll or not r["paid_at"]:
            skipped.append((r, "no address/geocode" if not ll else "no date"))
            continue
        rows.append({"network": r["network"], "lat": ll[0], "lon": ll[1], "price_kwh": r["price_kwh"], "kwh": r["kwh"],
                     "total": r["total"], "paid_at": r["paid_at"], "source": "receipt", "_name": r["name"]})
    return rows, skipped


def key(r):
    return hashlib.sha1(f"{r['network']}|{r['paid_at']}|{r['kwh']}".encode()).hexdigest()[:16]


def post(rows):
    done = set(load_json(POSTED, []))
    new = [r for r in rows if key(r) not in done]
    if not new:
        print("nothing new to post")
        return 0
    if not PIN_FILE.exists():
        print("no PIN file; cannot post")
        return 1
    payload = [{k: v for k, v in r.items() if not k.startswith("_")} for r in new]
    with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as f:
        json.dump(payload, f)
    try:  # curl, not urllib: the Worker 403s Python's default client; PIN goes via stdin so it never hits argv/logs
        p = subprocess.run(["curl", "-s", "-m", "60", "-w", "\n%{http_code}", "-H", "@-", "-H", "content-type: application/json",
                            "--data-binary", "@" + f.name, WORKER + "/prices/ingest"],
                           input=f"x-pin: {PIN_FILE.read_text().strip()}\n", capture_output=True, text=True)
    finally:
        os.unlink(f.name)
    body, _, code = p.stdout.rpartition("\n")
    print(f"POST /prices/ingest -> HTTP {code} {body[:200]}")
    if code.strip() == "200":
        POSTED.write_text(json.dumps(sorted(done | {key(r) for r in new})))
        return 0
    return 1


def table(rows):
    print("%-20s %-24s %7s %7s %8s  %s" % ("network", "lat,lon", "kWh", "total", "$/kWh", "paid_at / station"))
    for r in rows:
        print("%-20s %-24s %7.2f %7s %8.4f  %s %s" % (r["network"], f"{r['lat']:.4f},{r['lon']:.4f}", r["kwh"],
              "-" if r["total"] is None else f"{r['total']:.2f}", r["price_kwh"], r["paid_at"], r.get("_name") or ""))


def from_dir(d):
    out = []
    for p in sorted(Path(d).iterdir()):
        if p.suffix.lower() in (".eml", ".txt"):
            r = parse_message(p.read_bytes())
            print(f"{p.name}: {'parsed ' + r['network'] if r else 'no receipt data found'}")
            if r:
                out.append(r)
    return out


def load_seen():
    st = load_json(STATE, None)
    return set(st["seen"]) if isinstance(st, dict) else set(load_json(OLD_SEEN, []))


def save_seen(ids):
    STATE.write_text(json.dumps({"seen": sorted(load_seen() | set(ids)), "updated": datetime.now().isoformat(timespec="seconds")}))


def from_mail(days=MAIL_DAYS, skip_seen=True):
    """Apple Mail.app: every enabled account's INBOX/Archive/All Mail, last 180 d. Local only; senders/bodies are never printed."""
    script = mail_script(days)
    try:
        r = subprocess.run(["osascript", "-e", script], capture_output=True, text=True, timeout=900)
    except subprocess.TimeoutExpired:
        print("mail skipped: osascript timed out (macOS may be waiting for an Automation 'Allow' click for Mail)")
        return None, []
    if r.returncode:
        print(f"mail skipped: {r.stderr.strip()[:200]}")
        return None, []
    seen, out, new_ids, found, ids = load_seen() if skip_seen else set(), [], [], {}, set()
    for rec in r.stdout.split("\x1e"):
        f = rec.split("\x1f")
        if len(f) < 5 or f[0].strip() in ids:
            continue
        mid, sender, subject, date, body = f[0].strip(), f[1], f[2], f[3], f[4]
        ids.add(mid)
        if mid in seen:
            continue
        net = detect_network(sender, subject, body)
        if net is None and not re.search(r"kwh|charging (session|receipt)|ev charging", subject + body[:3000], re.I):  # generic 'receipt' subject that isn't ours
            continue
        found[net or "?"] = found.get(net or "?", 0) + 1
        new_ids.append(mid)
        r2 = parse_text(body, sender, subject, datetime.fromisoformat(date).astimezone())
        if r2:
            out.append(r2)
    print(f"mail: {sum(found.values())} candidate mails (new), {len(out)} parsed; candidates per network: {found}")
    return out, new_ids


def from_gmail():
    py = Path.home() / ".hermes/hermes-agent/venv/bin/python"
    base = [str(py if py.exists() else sys.executable), str(GOOGLE_API), "gmail"]

    def run(*a):
        p = subprocess.run(base + list(a), capture_output=True, text=True, timeout=120)
        if p.returncode:
            lines = [l for l in (p.stderr or p.stdout).splitlines() if l.strip() and "Warning" not in l and "warnings.warn" not in l]
            raise RuntimeError(" ".join(lines[-2:])[:200] or "failed")
        return json.loads(p.stdout)
    try:
        hits = run("search", GMAIL_QUERY, "--max", "100")
        if not isinstance(hits, list):
            hits = []
        out = []
        for h in hits:
            m = run("get", h["id"])
            try:
                hd = email.utils.parsedate_to_datetime(m.get("date")) if m.get("date") else None
            except (TypeError, ValueError):
                hd = None
            r = parse_text(m.get("body") or "", m.get("from", ""), m.get("subject", ""), hd)
            if r:
                out.append(r)
        print(f"gmail: {len(hits)} candidate mails, {len(out)} parsed")
        return out
    except Exception as e:  # invalid_grant etc.: weekly cron must stay quiet-but-honest, not crash
        print(f"gmail skipped: {e}")
        return []


def log_line(msg):
    try:
        LOG.parent.mkdir(parents=True, exist_ok=True)
        with LOG.open("a") as f:
            f.write(f"{datetime.now().isoformat(timespec='seconds')} {msg}\n")
    except OSError:
        pass


def fail(msg):
    print(f"FAIL: nacs-receipts: {msg}", file=sys.stderr)
    log_line(f"FAIL {msg}")
    return 1


def done(msg, a):
    log_line(f"OK {msg}")
    return 0


def _hav(a, b, c, d):
    from math import radians, sin, cos, asin, sqrt
    p, q = radians(c - a), radians(d - b)
    h = sin(p / 2) ** 2 + cos(radians(a)) * cos(radians(c)) * sin(q / 2) ** 2
    return 6371000 * 2 * asin(sqrt(h))


def listed_price(lat, lon, radius=200):
    """Nearest non-receipt $/kWh in the app's shipped price tables (tesla/price_rows/*.json). Read-only."""
    best = None
    for f in sorted(PRICE_ROWS.glob("*.json")):
        if f.name.startswith("_"):
            continue
        for r in load_json(f, {}).get("rows", []):
            if r.get("price_kwh") and r.get("source") != "receipt":
                d = _hav(lat, lon, r["lat"], r["lon"])
                if d <= radius and (best is None or d < best[0]):
                    best = (d, r["price_kwh"], r.get("src") or f.stem)
    return best


def compare(rows):
    print("\npaid vs listed ($/kWh; listed = nearest table row within 200 m, never receipts)")
    print("%-10s %-20s %-26s %6s %7s %7s %7s %6s" % ("date", "network", "station", "kWh", "total", "paid", "listed", "gap"))
    for r in rows:
        lp = listed_price(r["lat"], r["lon"])
        gap = "-" if not lp else f"{(r['price_kwh'] - lp[1]) / lp[1] * 100:+.0f}%"
        flag = " <-- >10%" if lp and abs(r["price_kwh"] - lp[1]) / lp[1] > 0.10 else ""
        print("%-10s %-20s %-26s %6.1f %7s %7.3f %7s %6s%s" % (r["paid_at"][:10], r["network"][:20], (r.get("_name") or "")[:26], r["kwh"],
              "-" if r["total"] is None else f"{r['total']:.2f}", r["price_kwh"], f"{lp[1]:.3f}" if lp else "none", gap, flag))


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--emails", metavar="DIR")
    ap.add_argument("--mail", action="store_true", help="Apple Mail.app (default when no source flag)")
    ap.add_argument("--dry-run", action="store_true", help="explicit no-post (already the default)")
    ap.add_argument("--gmail", action="store_true")
    ap.add_argument("--tesla", action="store_true")
    ap.add_argument("--days", type=int, default=MAIL_DAYS, help="Mail look-back window (default 60)")
    ap.add_argument("--compare", action="store_true", help="print paid vs the app's listed $/kWh (local price_rows, read-only, no Worker call); flags gaps > 10%%")
    ap.add_argument("--post", action="store_true", help="send to the Worker (default is dry run)")
    a = ap.parse_args(argv)
    if a.tesla:
        if not FLAG.exists():
            print("Tesla charging history needs the vehicle_charging_cmds scope. Revoke + re-consent per "
                  "references/tesla-developer-portal.md, then `touch tesla/charging_scope_ok`. Nothing was called.")
            return 2
        print("--tesla: scope flag present, but the GET /api/1/dx/charging/history import is not implemented yet (stub).")
        return 3
    a.mail = a.mail or not (a.emails or a.gmail)
    a.post = a.post and not a.dry_run
    mail_parsed, mail_ids = from_mail(a.days, skip_seen=a.post) if a.mail else ([], [])  # dry runs re-read everything; only --post is idempotent
    if mail_parsed is None:  # Mail unreadable: fail loudly so launchd/cron shows it
        return fail("Mail.app could not be read (see 'mail skipped' above)")
    parsed = (from_dir(a.emails) if a.emails else []) + (from_gmail() if a.gmail else []) + mail_parsed
    if not parsed:
        print("no receipts parsed")
        if a.post and a.mail and mail_ids:
            save_seen(mail_ids)
        return done("no receipts parsed", a)
    rows, skipped = to_rows(parsed)
    table(rows)
    if a.compare:
        compare(rows)
    for r, why in skipped:
        print(f"skipped {r['network']} {r['paid_at']}: {why}")
    print(f"\n{len(rows)} ingestible, {len(skipped)} skipped. " + ("" if a.post else "DRY RUN (add --post to send)."))
    if a.post and rows:
        have = {key(r): r for r in load_json(ROWS, [])}
        have.update({key(r): {k: v for k, v in r.items() if not k.startswith("_")} for r in rows})
        ROWS.write_text(json.dumps(list(have.values()), indent=1))
    rc = post(rows) if a.post and rows else 0
    if a.post and a.mail and not rc:  # only after a successful post (or nothing to post) so failures get retried
        save_seen(mail_ids)
    return done(f"{len(rows)} rows, {len(skipped)} skipped, post={'yes' if a.post else 'dry'}", a) if not rc else fail("POST to Worker failed")


if __name__ == "__main__":
    sys.exit(main())
