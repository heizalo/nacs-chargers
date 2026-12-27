#!/usr/bin/env python3
"""Rank captured endpoints by price-likelihood, then replay each candidate WITHOUT auth headers.

  python3 analyze.py out/<file>.jsonl [--top 8] [--no-replay]

Replay sends only User-Agent/Accept/Content-Type (no Authorization, no Cookie). If it still returns
200 JSON with price fields => a Worker adapter is possible for that endpoint.
Replay needs the full URL: query values that look secret were saved as REDACTED, so those replays
may fail for that reason (flagged). POST replays use the redacted body saved at capture time.
"""
import argparse, json, os, sys, urllib.request, urllib.error
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common


def replay(rec):
    url = rec.get("replay_url")
    data = None
    if rec["method"] == "POST":
        url = f"{rec['scheme']}://{rec['host']}{rec['path']}"
        if rec["query_keys"]: return {"verdict": "SKIP", "why": "POST with query string not saved for replay"}
        data = (rec.get("req_body_redacted") or "").encode() or None
        if rec["path"].endswith("/graphql") and not data: return {"verdict": "SKIP", "why": "GraphQL body not saved"}
    elif rec["method"] != "GET":
        return {"verdict": "SKIP", "why": rec["method"] + " not replayed"}
    if not url: return {"verdict": "SKIP", "why": "no replay url"}
    if "<redacted>" in url: return {"verdict": "INCONCLUSIVE", "why": "path contained a token-like segment (redacted)"}
    red = "REDACTED" in (url + (rec.get("req_body_redacted") or ""))
    req = urllib.request.Request(url, data=data, method=rec["method"], headers={
        "User-Agent": "Mozilla/5.0 (Macintosh) capture-replay/1", "Accept": "application/json",
        **({"Content-Type": "application/json"} if data else {})})
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            status, body, ct = r.status, r.read(5_000_000), r.headers.get("content-type", "")
    except urllib.error.HTTPError as e:
        status, body, ct = e.code, b"", ""
    except Exception as e:
        return {"verdict": "ERROR", "why": type(e).__name__ + ": " + str(e)[:80]}
    hits = []
    try:
        hits = [h for h in common.price_hits(json.loads(body)) if h["strong"]]
    except Exception:
        pass
    note = " " if red and status >= 400 else ""
    if status == 200 and hits: v = "OPEN-WITH-PRICES"
    elif status == 200: v = "OPEN-NO-PRICE-FIELDS"
    elif red and status >= 400: v = "INCONCLUSIVE"; note = " secret-looking query/body values were redacted at capture time, so this replay is not a fair auth test"
    elif status in (401, 403): v = "NEEDS-AUTH"
    else: v = "FAILED-%d" % status
    return {"verdict": v, "status": status, "price_keys": sorted({h["key"] for h in hits})[:6], "why": note.strip()}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("file"); ap.add_argument("--top", type=int, default=8); ap.add_argument("--no-replay", action="store_true")
    a = ap.parse_args()
    allrecs = [json.loads(l) for l in open(a.file) if l.strip()]
    for e in (x for x in allrecs if x.get("event")):
        print(f"!! {e['event']} host={e['host']} — {e['hint']}")
    recs = [x for x in allrecs if "method" in x]
    rows = common.rank(recs)
    print(f"{len(recs)} records, {len(rows)} distinct endpoints\n")
    print(common.table(rows, 20))
    if a.no_replay: return
    print("\n=== replay WITHOUT auth headers (top candidates) ===")
    for r in rows[:a.top]:
        if r["score"] <= 0 or "json" not in r["sample"].get("content_type", ""): continue
        # prefer a sample that had price hits
        rec = (next((x for x in r["group"] if x.get("price_hits") and not x.get("secret_query_keys")), None)
               or next((x for x in r["group"] if not x.get("secret_query_keys")), None)
               or next((x for x in r["group"] if x.get("price_hits")), r["sample"]))
        res = replay(rec)
        m, h, p = r["key"]
        print(f"\n[{res['verdict']}] {m} {h}{p}")
        print(f"   captured had auth headers: {','.join(r['auth_hdrs']) or 'none'}; captured price keys: {', '.join(r['price_keys'][:6]) or '-'}")
        if "status" in res: print(f"   replay status {res['status']}; replay price keys: {', '.join(res['price_keys']) or '-'} {res['why']}")
        else: print("  ", res["why"])
    print("\nVerdict key: OPEN-WITH-PRICES = Worker adapter possible (no login needed). NEEDS-AUTH = prices only behind login/token.\nINCONCLUSIVE = a secret-looking query value (e.g. api_key) was redacted; re-test by hand with your own key.")


if __name__ == "__main__":
    main()
