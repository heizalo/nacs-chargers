#!/usr/bin/env python3
"""WEB mode: record every XHR/fetch a page makes (secrets stripped) via CDP.

  python3 web_capture.py --browser chrome   --url https://account.evgo.com --minutes 5      # you log in by hand
  python3 web_capture.py --browser obscura  --url https://www.flo.com/flo-network/ --minutes 1  # headless, no manual login possible
"""
import argparse, os, shutil, signal, subprocess, sys, tempfile, time, json, urllib.request
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from cdp import WS, browser_ws
import common

HERE = os.path.dirname(os.path.abspath(__file__))
CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
OBSCURA = os.path.expanduser("~/.local/bin/obscura")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--url", default="about:blank")
    ap.add_argument("--port", type=int, default=9477)
    ap.add_argument("--minutes", type=float, default=5)
    ap.add_argument("--browser", choices=["chrome", "obscura"], default="chrome",
                    help="chrome = visible window with a THROWAWAY profile (log in by hand); obscura = headless")
    ap.add_argument("--out", default=os.path.join(HERE, "out"))
    ap.add_argument("--headless", action="store_true", help="chrome only: no window (used for self-tests)")
    ap.add_argument("--all-hosts", action="store_true", help="also keep analytics/tracker hosts")
    a = ap.parse_args()
    os.makedirs(a.out, exist_ok=True)
    path = os.path.join(a.out, time.strftime("%Y%m%d-%H%M%S") + ".jsonl")

    proc, tmp = None, None
    if a.browser == "obscura":
        proc = subprocess.Popen([OBSCURA, "serve", "--port", str(a.port)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    else:
        tmp = tempfile.mkdtemp(prefix="capture-chrome-")   # fresh profile: NOT your normal Chrome
        proc = subprocess.Popen([CHROME, f"--remote-debugging-port={a.port}", f"--user-data-dir={tmp}",
                                 "--no-first-run",] + (["--headless=new"] if a.headless else []) + [ "--no-default-browser-check", "about:blank"],
                                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    for _ in range(40):
        try: wsurl = browser_ws(a.port); break
        except Exception: time.sleep(0.5)
    else:
        proc.kill(); sys.exit("browser did not come up on port %d" % a.port)

    ws = WS(wsurl)
    nid = [0]
    def call(method, params=None, sid=None):
        nid[0] += 1
        d = {"id": nid[0], "method": method, "params": params or {}}
        if sid: d["sessionId"] = sid
        ws.send(d); return nid[0]

    sessions, attached_targets, tgt_session = set(), set(), {}
    owner = {}     # requestId -> session that owns it (Obscura may report one page via 2 sessions)
    reqs = {}      # (sid, requestId) -> dict
    pending = {}   # call id -> (sid, requestId)
    records = []
    f = open(path, "w")

    def emit(key):
        r = reqs.pop(key, None)
        if not r or "status" not in r: return
        rec = common.make_record(a.browser, r["method"], r["url"], r["hdrs"], r["status"], r["ctype"],
                                 r.get("size", 0), r.get("body"), r.get("post"), r.get("rtype"))
        records.append(rec); f.write(json.dumps(rec) + "\n"); f.flush()
        flag = " $" if rec["price_hits"] else ""
        print(f"  {rec['status']} {rec['method']:4} {rec['host']}{rec['path'][:70]}{flag}", flush=True)

    def attach(tid):
        if tid not in attached_targets:
            attached_targets.add(tid)
            call("Target.attachToTarget", {"targetId": tid, "flatten": True})

    call("Target.setDiscoverTargets", {"discover": True})
    call("Target.getTargets")
    created = False
    end = time.time() + a.minutes * 60
    print(f"capturing to {path}\nbrowser={a.browser} port={a.port} for {a.minutes} min — Ctrl-C to stop early", flush=True)
    signal.signal(signal.SIGINT, signal.default_int_handler)
    try:
        while time.time() < end:
            m = ws.recv()
            if not m: continue
            meth, p, sid = m.get("method"), m.get("params", {}), m.get("sessionId")
            if meth and meth.startswith("Network.") and owner.get(p.get("requestId"), sid) != sid: continue
            if "id" in m:
                if m["id"] in pending:
                    key = pending.pop(m["id"])
                    if key in reqs:
                        body = m.get("result", {})
                        txt = body.get("body")
                        if txt and body.get("base64Encoded"):
                            import base64; txt = base64.b64decode(txt).decode("utf-8", "replace")
                        reqs[key]["body"] = txt
                        emit(key)
                elif "targetInfos" in m.get("result", {}):
                    pages = [t for t in m["result"]["targetInfos"] if t["type"] == "page"]
                    for t in pages: attach(t["targetId"])
                    if not pages and a.browser == "obscura" and not created:
                        created = True; call("Target.createTarget", {"url": "about:blank"})
                continue
            if meth in ("Target.targetCreated", "Target.targetInfoChanged") and p["targetInfo"]["type"] == "page":
                attach(p["targetInfo"]["targetId"])
            elif meth == "Target.attachedToTarget":
                s = p["sessionId"]
                if p["targetInfo"]["type"] != "page" or s in sessions: continue
                if p["targetInfo"]["targetId"] in tgt_session: continue
                tgt_session[p["targetInfo"]["targetId"]] = s
                sessions.add(s)
                call("Network.enable", {}, s); call("Page.enable", {}, s)
                if a.url != "about:blank" and len(sessions) == 1:
                    call("Page.navigate", {"url": a.url}, s)
            elif meth == "Network.requestWillBeSent":
                rq = p["request"]
                if owner.setdefault(p["requestId"], sid) != sid: continue
                reqs[(sid, p["requestId"])] = {"method": rq["method"], "url": rq["url"], "hdrs": list(rq.get("headers", {}).keys()),
                                              "post": rq.get("postData"), "rtype": p.get("type")}
            elif meth == "Network.requestWillBeSentExtraInfo":
                r = reqs.get((sid, p["requestId"]))
                if r: r["hdrs"] += list(p.get("headers", {}).keys())
            elif meth == "Network.responseReceived":
                r = reqs.get((sid, p["requestId"]))
                if not r: continue
                resp = p["response"]; ct = resp.get("mimeType") or resp.get("headers", {}).get("content-type", "")
                keep = (p.get("type") in common.CAPTURE_TYPES or "json" in ct.lower()) and p.get("type") not in ("Document", "Stylesheet", "Image", "Font", "Script", "Media")
                host = common.split_url(r["url"])[1]
                if not keep or r["url"].startswith(("data:", "blob:")) or (not a.all_hosts and common.SKIP_HOST_RE.search(host)):
                    reqs.pop((sid, p["requestId"]), None); continue
                r.update(status=resp["status"], ctype=ct, rtype=p.get("type"))
            elif meth == "Network.loadingFinished":
                key = (sid, p["requestId"]); r = reqs.get(key)
                if not r or "status" not in r: continue
                r["size"] = int(p.get("encodedDataLength", 0))
                if "json" in r["ctype"].lower():
                    pending[call("Network.getResponseBody", {"requestId": p["requestId"]}, sid)] = key
                else:
                    emit(key)
            elif meth == "Network.loadingFailed":
                reqs.pop((sid, p["requestId"]), None)
    except KeyboardInterrupt:
        print("\nstopped early")
    finally:
        for key in list(reqs): emit(key)
        f.close(); ws.close()
        proc.terminate()
        try: proc.wait(5)
        except Exception: proc.kill()
        if tmp: shutil.rmtree(tmp, ignore_errors=True)   # throwaway profile (cookies) deleted
    print(f"\n{len(records)} XHR/fetch records -> {path}\n")
    print(common.table(common.rank(records)) if records else "no XHR/fetch seen")
    print(f"\nNext: python3 {os.path.join(HERE, 'analyze.py')} {path}")


if __name__ == "__main__":
    main()
