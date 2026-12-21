#!/usr/bin/env python3
"""One-time Tesla Fleet API bootstrap (run on the Mac only).

  python3 tesla/bootstrap.py register   # partner token + register domain (steps 6-7)
  python3 tesla/bootstrap.py authurl    # print the user-authorization URL (step 9a)
  python3 tesla/bootstrap.py exchange CODE  # swap ?code= for tokens -> ~/.secrets/tesla/tokens.json (9b)
  python3 tesla/bootstrap.py vehicles   # list vehicles with the user token
  python3 tesla/bootstrap.py nav "ADDRESS TEXT"   # send navigation_request to the first vehicle

Secrets stay in ~/.secrets/tesla/. Nothing secret is ever printed.
"""
import json, os, sys, secrets as pysecrets, urllib.parse, urllib.request, urllib.error, time

SEC = os.path.expanduser("~/.secrets/tesla")
DOMAIN = "heizalo.github.io"
REDIRECT = f"https://{DOMAIN}/callback.html"
AUTH = "https://fleet-auth.prd.vn.cloud.tesla.com/oauth2/v3/token"
API = "https://fleet-api.prd.na.vn.cloud.tesla.com"
SCOPES = "openid offline_access vehicle_cmds vehicle_device_data vehicle_location"


def env():
    d = {}
    with open(os.path.join(SEC, "client.env")) as f:
        for line in f:
            line = line.strip()
            if "=" in line and not line.startswith("#"):
                k, v = line.split("=", 1)
                d[k.strip()] = v.strip().strip('"').strip("'")
    return d["TESLA_CLIENT_ID"], d["TESLA_CLIENT_SECRET"]


def http(url, data=None, headers=None, form=False):
    headers = dict(headers or {})
    body = None
    if data is not None:
        if form:
            body = urllib.parse.urlencode(data).encode()
            headers["Content-Type"] = "application/x-www-form-urlencoded"
        else:
            body = json.dumps(data).encode()
            headers["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=body, headers=headers, method="POST" if body is not None else "GET")
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return r.status, json.loads(r.read() or b"{}")
    except urllib.error.HTTPError as e:
        txt = e.read().decode(errors="replace")
        try:
            return e.code, json.loads(txt)
        except Exception:
            return e.code, {"raw": txt[:500]}


def partner_token():
    cid, csec = env()
    st, j = http(AUTH, {"grant_type": "client_credentials", "client_id": cid, "client_secret": csec,
                        "audience": API, "scope": "openid vehicle_cmds"}, form=True)
    if st != 200:
        sys.exit(f"partner token failed: {st} {redact(j)}")
    return j["access_token"]


def redact(j):
    s = json.dumps(j)
    for k in ("access_token", "refresh_token", "id_token"):
        if k in j:
            s = s.replace(j[k], f"<{k}>")
    return s


def save_tokens(j):
    j["saved_at"] = int(time.time())
    p = os.path.join(SEC, "tokens.json")
    with open(p, "w") as f:
        json.dump(j, f)
    os.chmod(p, 0o600)


def load_tokens():
    with open(os.path.join(SEC, "tokens.json")) as f:
        return json.load(f)


def user_token():
    t = load_tokens()
    if time.time() - t.get("saved_at", 0) < t.get("expires_in", 28800) - 300:
        return t["access_token"]
    cid, _ = env()
    st, j = http(AUTH, {"grant_type": "refresh_token", "client_id": cid, "refresh_token": t["refresh_token"]}, form=True)
    if st != 200:
        sys.exit(f"refresh failed: {st} {redact(j)}")
    save_tokens(j)
    return j["access_token"]


def cmd_register():
    tok = partner_token()
    print("partner token: OK")
    st, j = http(f"{API}/api/1/partner_accounts", {"domain": DOMAIN}, {"Authorization": f"Bearer {tok}"})
    print("register:", st, redact(j))
    st, j = http(f"{API}/api/1/partner_accounts/public_key?domain={DOMAIN}", headers={"Authorization": f"Bearer {tok}"})
    print("public_key check:", st, redact(j))


def cmd_authurl():
    cid, _ = env()
    q = urllib.parse.urlencode({"client_id": cid, "redirect_uri": REDIRECT, "response_type": "code",
                                "scope": SCOPES, "state": pysecrets.token_urlsafe(12)})
    print(f"https://auth.tesla.com/oauth2/v3/authorize?{q}")


def cmd_exchange(code):
    cid, csec = env()
    st, j = http(AUTH, {"grant_type": "authorization_code", "client_id": cid, "client_secret": csec,
                        "code": code, "audience": API, "redirect_uri": REDIRECT}, form=True)
    if st != 200:
        sys.exit(f"exchange failed: {st} {redact(j)}")
    save_tokens(j)
    print("tokens saved to ~/.secrets/tesla/tokens.json; expires_in", j.get("expires_in"))


def cmd_vehicles():
    st, j = http(f"{API}/api/1/vehicles", headers={"Authorization": f"Bearer {user_token()}"})
    print(st)
    for v in j.get("response", []):
        print(v.get("id"), v.get("display_name"), v.get("state"), "VIN:", (v.get("vin") or "")[-6:])


def vin():
    v = open(os.path.join(SEC, "vin.txt")).read().strip()
    if len(v) != 17 or v == "PASTE_VIN_HERE":
        sys.exit("vin.txt invalid (need 17 chars)")
    return v


def cmd_nav(text):
    tok = user_token()
    body = {"type": "share_ext_content_raw", "locale": "en-US", "timestamp_ms": int(time.time() * 1000),
            "value": {"android.intent.extra.TEXT": text}}
    st, j = http(f"{API}/api/1/vehicles/{vin()}/command/navigation_request", body, {"Authorization": f"Bearer {tok}"})
    print("navigation_request:", st, json.dumps(j).replace(vin(), "<VIN>"))


if __name__ == "__main__":
    a = sys.argv[1:]
    if not a:
        sys.exit(__doc__)
    {"register": lambda: cmd_register(), "authurl": lambda: cmd_authurl(),
     "exchange": lambda: cmd_exchange(a[1]), "vehicles": lambda: cmd_vehicles(),
     "nav": lambda: cmd_nav(a[1])}[a[0]]()
