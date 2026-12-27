# Watch-my-own-app capture kit (EVgo + Electrify America prices)

Goal: find which backend endpoints the EVgo / EA apps call for per-site prices, and whether those
calls need your login. You use **your own account once**; everything is recorded on **this Mac only**.
Secrets are stripped as they are written: header *values* are never saved (names only), cookies/tokens
never appear, secret-looking query/body values become `REDACTED`, map coordinates are rounded to ~1 km.
Response JSON is kept as top-level keys + values of fields named price/kwh/tariff/rate/idle/fee.

Run from `/Users/sol/nacs-chargers/tesla/capture` (`unset PYTHONPATH` first). No pip installs needed.

## A. Web mode (≈5 min) — easiest, try this first

```bash
cd /Users/sol/nacs-chargers/tesla/capture && unset PYTHONPATH
python3 web_capture.py --browser chrome --url https://www.evgo.com --port 9477 --minutes 5
```
1. A **new Chrome window** opens (throwaway profile — *not* your normal Chrome, no saved logins).
2. In that window: log in to evgo.com by hand, open the account/charging-stations map, click a few stations
   so the price shows. Repeat for `https://www.electrifyamerica.com` (second run, different `--port 9478`).
3. After 5 minutes (or Ctrl-C) the window closes, the throwaway profile (your session cookies) is deleted,
   and a ranked table prints. Lines marked `$` carried price fields.
4. Run the check that decides if a Cloudflare Worker adapter is possible:
   ```bash
   python3 analyze.py out/<file>.jsonl
   ```
   `OPEN-WITH-PRICES` = still returns prices with no login → adapter possible.
   `NEEDS-AUTH` = prices only behind your token. `INCONCLUSIVE` = an api_key-style value was redacted; re-test by hand.
5. **Send back to the agent: the path of the `.jsonl` file** (e.g. `tesla/capture/out/20261227-1300.jsonl`).
   It contains no tokens/cookies. You can open it to check.

`--browser obscura` is headless (no window), so you **cannot log in by hand** with it; use it only for public pages.
It also doesn't report request header names or POST bodies. Chrome mode does.

## B. Phone mode (only if the apps don't work on the web) — see `PHONE.md`
mitmproxy on the Mac, iPhone proxied over Wi-Fi, same redacted jsonl. If the app uses certificate
pinning this fails — then web mode is the only option.

## Files
- `web_capture.py` — web mode. `mitm_addon.py` — phone mode addon. `analyze.py` — ranking + no-auth replay.
- `common.py` (redaction/ranking), `cdp.py` (stdlib websocket client), `selftest.py` (offline check: `python3 selftest.py`).
- `out/` — captures (git-ignored). Delete when done.
