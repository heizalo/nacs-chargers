# Worker runbook (tesla-send)

Worker URL: `https://tesla-send.heizalo.workers.dev`. PIN: `~/.secrets/tesla/pin.txt` (send as header `x-pin`; never print it, tokens or the VIN).
All commands: `unset PYTHONPATH` first. Never run `worker/seed_kv.py` (retired) and never `bootstrap.py nav|vehicles` (a Mac-side refresh breaks the Worker's token chain).

## Health in 10 seconds
- `curl -s $U/health` -> `{"ok":true,"degraded":false}`. `degraded:true` = a self-test check failed or the cron is >30 min late.
- Details: `curl -s -H "x-pin: $(cat ~/.secrets/tesla/pin.txt)" "$U/selftest?light=1"` (no Tesla call) — read `checks[]` for the failing `name`. Plain `/selftest` adds one cheap Tesla state call (or uses `/car` data younger than 3 h).
- Failing `token` check = go to "Re-authorize" below. `cron`/`prices`/`status` failing alone = not an auth problem: wait 20 min, re-check once, then tell Sol.

## Re-authorize from a phone in 2 minutes
Use only when `/selftest` says `token` failed (detail `refresh fail_count=N` or `http 401`) and `/send` or `/car` return `refresh failed 400/401` / `invalid_grant`. The Worker already tried the one-generation-back backup token automatically.

1. Mac, repo `~/nacs-chargers`: `unset PYTHONPATH; python3 tesla/bootstrap.py authurl` -> prints a long `https://auth.tesla.com/...` URL (no secret in it). Have step 4 ready BEFORE sending it: the code lives only minutes.
2. Send that URL to Sol as plain text in chat. He opens it on his iPhone, signs in to Tesla, taps Allow. The page `heizalo.github.io/callback.html` shows a `code`.
3. Sol pastes the code back. (If he says it was cut off or too slow, do not debug: go back to step 1 for a fresh URL. `invalid_auth_code` = same: fresh URL.)
4. Mac: `python3 tesla/bootstrap.py exchange 'CODE'` -> prints `tokens saved ...`. This writes `~/.secrets/tesla/tokens.json` (chmod 600).
5. Push the new tokens into the Worker (prints only the HTTP code and `ok`; the tokens stay in the pipe):
```
python3 - <<'EOF' | curl -s -w '\nHTTP %{http_code}\n' -X POST https://tesla-send.heizalo.workers.dev/admin/seed_tokens -H "x-pin: $(cat ~/.secrets/tesla/pin.txt)" -H 'content-type: application/json' --data-binary @-
import json,os
t=json.load(open(os.path.expanduser('~/.secrets/tesla/tokens.json')))
print(json.dumps({'access_token':t['access_token'],'refresh_token':t['refresh_token'],'expires_at':int((t['saved_at']+t['expires_in'])*1000)}))
EOF
```
   Expect `{"ok":true,"expires_at":...}` and `HTTP 200`. The old tokens become `tokens_backup`; alert and `fail_count` are cleared.
6. Verify: `curl -s -H "x-pin: ..." "$U/selftest"` -> `ok:true`, `token_ok:true`; `curl -s $U/health` -> `degraded:false`.
7. Do NOT run any `bootstrap.py` refresh/`nav`/`vehicles` afterwards: the Worker owns the chain from now on and `tokens.json` goes stale by design.

Never: call `/admin/seed_tokens` without a fresh `exchange` in the same session; re-run `exchange` with a code that already failed; paste tokens/codes into logs or files in the repo.

## Failure modes and what to do
| Symptom | Meaning | Action |
|---|---|---|
| `/send` / `/car` -> `refresh failed 400/401 invalid_grant`, selftest `token` false | Chain broken (revoked consent, password change, refresh token lost). Backup already tried. | Re-authorize (above). Do not retry in a loop. |
| `/seed_tokens` 400 | Body malformed or `expires_at` in the past | Redo step 4 (fresh exchange); check the python snippet printed JSON |
| 401 from `/admin/seed_tokens` | Wrong/missing PIN | Check `pin.txt` path. Do not guess PINs |
| Tesla `401` on vehicle calls, refresh ok | Access token expired mid-call | Worker retries once itself; nothing to do |
| `408` on `/car` or vehicle_data | Car asleep/offline (no connectivity). Not an auth problem | Nothing from our side. Never call wake_up to "fix" it; `/car?wake=1` only if Sol asks |
| `429` from Tesla | Rate limit / billing cap | Stop all Tesla calls for 15 min. Never retry in a loop; the Worker does not use the backup token on 429/408/5xx |
| `degraded:true` but token ok | cron late or prices/status check failing | `selftest?light=1`, then see `checks[].detail`; ChargePoint outages self-heal |

## Stop rules (for an unattended local model)
- Max ONE re-authorization attempt per session; if step 5 does not return `HTTP 200 ok:true`, stop and report the exact HTTP code + `error` text (never tokens).
- Max one full `/selftest` per 10 minutes (each may make one Tesla call). Use `?light=1` for polling.
- Never run `seed_kv.py`, `wake_up`, `/send`, or a sign-in on Sol's behalf; never create network accounts.
- Any step that needs Sol's phone sign-in: send the URL and wait; do not loop.
- If anything prints something that looks like a token, PIN or VIN, stop, do not repeat it, and tell Sol.

## Other PIN-gated routes
- `GET /curves` -> `{ok, curves:{<network>:{buckets:[{soc_lo,kw_median,n}],sessions}}, cached, ts}`; learned from the car's own sessions, 5% SoC buckets, cached 1 h, newest 35 sessions.
- `/prices` and `/status` now carry `status.used_by_you {count,last_ts,last_kwh,last_max_kw}|null`; a station you charged at in the last 180 days is `trusted` (reason `you-charged-here YYYY-MM-DD`) unless live data says offline.

## Receipts -> real $/kWh (`tesla/receipts.py`)
Sol's own charging receipts become `source: receipt` prices ("You paid $0.52/kWh · Dec 20" on the card). Flow: receipt email (primary source: Apple Mail.app, local) -> `tesla/receipts.py` parses kWh, total, $/kWh, station address, date -> address geocoded by Nominatim (1 req/s, cached in `tesla/geocode_cache.json`) -> PIN-gated `POST /prices/ingest` with `[{network,lat,lon,price_kwh,kwh,total,paid_at,source:'receipt'}]`. Only station coordinates and amounts leave the Mac; sent rows are remembered in `tesla/receipts_posted.json`, so re-runs never double-post.
- **Apple Mail.app is the primary (default) source**: `python3 tesla/receipts.py` = `--mail --dry-run`. It reads every enabled Mail account's INBOX/Archive/All Mail/Receipts via osascript (Mail's own `whose` predicate: network sender domains or subject "receipt", last 180 days; ~1-3 min), keeps only mails that name a network and a kWh figure, and never prints senders/bodies. Send: `--mail --post`; processed Message-IDs go in `tesla/receipts_seen.json` (only after a successful post). First run may raise a macOS Automation prompt for Mail — click Allow once. Secondary sources: `--gmail` (Gmail API), `--emails DIR` (saved .eml/.txt), `--tesla` (stub).
- Emitted `network` ids equal the AFDC strings, so the Worker's `classify()`/same-network match works (unit-tested in `test_receipts.py`). Status 2026-12-26: Sol's real Mail holds no charging receipts from these networks (only account/verify mails), so the parsers are still fixture/help-page based — the first real receipt will confirm them.
- Networks parsed: EVgo, ChargePoint, Electrify America, Blink, Shell Recharge, FLO, Red E, ZEFNET, EV Connect, Rivian (sender `t.rivian.com`, subject "Your charging session on …"; carries kWh, $/kWh, total, date and the full station address; emits `RIVIAN_WAYPOINTS` when the mail says Waypoints Network, else `RIVIAN_ADVENTURE`; `classify()` maps both to `rivian`). **Rivian verified live 2026-12-26**: 2 Savannah GA Waypoints sessions (Oct 31, $0.35/kWh) posted; `/prices` returns `source: receipt` for that site. The Electrify America layout is verified against public verbatim samples; the others are label-driven from their help pages (kWh / rate / total / address) and need one real receipt each to confirm — a mail that finds no kWh + price is reported as "no receipt data found", never guessed.
- Tests: `unset PYTHONPATH; python3 -I tesla/test_receipts.py` (fixtures in `tesla/fixtures/receipts/` are FAKE; their addresses do not geocode, so they show as "skipped" in a dry run — expected).

**Secondary sources (only if Mail.app lacks the receipts):**
1. Gmail: the `kairos.proto@gmail.com` refresh token is `invalid_grant`. Re-authorize it (google-workspace skill setup), or
2. Simpler: set the networks' receipt emails (or forward past ones) to `kairos.proto@gmail.com`. `--gmail` searches the last 180 days from the networks' sender domains plus subject "charging receipt"; forwarded mails are recognised by body text. Until auth works it prints `gmail skipped: …` and exits 0.
3. Tesla (`--tesla`): `GET /api/1/dx/charging/history` needs scope `vehicle_charging_cmds`. Revoke the app and re-consent per `references/tesla-developer-portal.md`, then `touch tesla/charging_scope_ok`. Until then `--tesla` exits 2 and calls nothing. After the flag, the import itself is still a stub (exit 3).

**Weekly cron** (installed 2026-12-26): Hermes job `NACS receipts weekly`, Mondays 07:30 local, no-agent, delivers to Telegram origin. It runs `~/.hermes/scripts/nacs_receipts_weekly.sh` (= `python3 tesla/receipts.py --mail --post`, ~3 min of Mail.app scanning). Silent unless new rows were posted (`POST /prices/ingest -> HTTP 200`) or it failed (non-zero exit, `mail skipped`, Traceback, non-2xx); the full output always goes to `~/.hermes/logs/receipts.log`. Check: `hermes cron list | grep -A6 receipts`; run now: `bash ~/.hermes/scripts/nacs_receipts_weekly.sh`. Posted rows are also kept in `tesla/receipts_rows.json` (network, lat/lon, kWh, $ — no names) for the trip cross-check below.

## Receipts cron (LaunchAgent `local.nacs-receipts`) — written, NOT loaded
Daily 09:30 local: `/usr/bin/python3 tesla/receipts.py --mail --post --days 60` (Mail.app, last 60 days). Copy of the plist: `tesla/launchd/local.nacs-receipts.plist`; live path `~/Library/LaunchAgents/local.nacs-receipts.plist`.
- **Idempotent**: processed Mail message ids live in `tesla/receipts_state.json` (written only after a successful post or when there is nothing to post; the legacy `receipts_seen.json` is read once and merged in); posted rows are also deduped in `receipts_posted.json`. Dry runs (`--dry-run`, or no `--post`) re-read everything and write nothing.
- **Failure = exit 1** with a `FAIL: nacs-receipts: ...` line on stderr (Mail unreadable/automation prompt/timeout, or the Worker POST not HTTP 200). Log: `~/Library/Logs/nacs-receipts.log` (launchd stdout/stderr + one `OK`/`FAIL` status line per run). Check: `tail -20 ~/Library/Logs/nacs-receipts.log`.
- **Load** (Sol decides): `launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/local.nacs-receipts.plist`. **Test now**: `launchctl kickstart gui/$(id -u)/local.nacs-receipts`. **Verify**: `launchctl print gui/$(id -u)/local.nacs-receipts | grep -E 'state|last exit|runs'` (last exit code 0) and the log line. **Unload**: `launchctl bootout gui/$(id -u)/local.nacs-receipts`.
- **Kill rule**: unload it (and `hermes cron pause` the weekly receipts job) whenever the Worker's KV writes are near the quota (watchdog warns at >= 700 of 1,000 per UTC day). A run writes at most one `/prices/ingest` batch, but never leave it running while the quota is tight. The Hermes job `NACS receipts weekly` runs the same script — with the daily agent loaded, pause the weekly job so the two do not both scan Mail.
- **Dry check any time** (no Worker call, no writes): `python3 tesla/receipts.py --mail --dry-run --compare [--days N]` prints each receipt plus paid vs listed $/kWh from the local `tesla/price_rows/*.json` tables (nearest non-receipt row within 200 m; gaps > 10% flagged). `listed none` = the app tables hold no row for that site; the Worker's own typical/live value is not compared (a `GET /price` can write KV).
- First run under launchd may raise a macOS Automation prompt (python3 -> Mail) on screen; approve it once by kickstarting while Sol is at the Mac.

## Receipts vs app prices (`tesla/receipts_reconcile.py`)
- **Command**: `python3 tesla/receipts_reconcile.py [--mail] [--dry-run]`. Runs right after `receipts.py` in the LaunchAgent (`sh -c "receipts.py ...; receipts_reconcile.py || true; exit $rc"`, so the receipts exit code is unchanged). The Hermes weekly wrapper `~/.hermes/scripts/nacs_receipts_weekly.sh` is NOT changed (outside the repo) — add the same line there if that job is the one in use.
- **Inputs**: `tesla/receipts_rows.json` (written by `receipts.py --post`; `--mail` re-parses Apple Mail read-only, no POST), ONE PIN-gated `GET /sessions` per run (no `/prices`, no Tesla API), plan snapshots `tesla/plan*.json`, `tesla/plans/*.json`, `evidence/plan*.json` (saved `plan_v1` shape; `app/fixtures` is not read). Session match: network (session `unknown` only within 300 m) + start within ±2 h of the receipt + kWh within 15 %. Planned price = that stop's `cost.rate` (same network or 300 m, `arriveAt` ±2 h).
- **Outputs**: `tesla/reconcile_log.jsonl` (one row per receipt id, idempotent) and `tesla/reconcile_findings.md` (one line `network · date · planned → paid · delta` when |delta| > 20 % or > $0.10/kWh). Nothing goes to Telegram or the app. No snapshot / no matching stop = `no planned price` (never invented). Nothing saves plan snapshots yet, so until one is written to `tesla/plans/` every row is `no planned price`.
- **Failure modes**: `/sessions` unreachable -> `FAIL` on stderr, exit 1, nothing written (cron `|| true` keeps the receipts exit code); no receipt rows -> prints `no receipt rows`, exit 0; a receipt whose kWh differs >15 % from every session stays `no session`.
- **Stop rule**: read-only except its two local files; one Worker read per run. Unload the LaunchAgent with the receipts job when KV/Worker usage is tight (it adds no KV writes). Tests: `python3 -m unittest tesla/test_receipts_reconcile.py`.

## Price sources (`tesla/price_sources.py` + `tesla/price_sources/`)
Site-specific, dated posted $/kWh from public endpoints -> `POST /prices/ingest {posted:NAME, ttl_days, rows:[...]}` (PIN-gated) -> ONE KV key `posted:idx` (`{sources:{NAME:{at,ttl_days,rows}}}`; logical cell `posted:NETWORK:GEOHASH6`). `/prices` returns `source:"posted"` with a note like `Posted $0.45/kWh (FLO map, Dec 27) · idle $1/min after 10 min`. Ladder: live > Worker adapters > **Mac posted** > AFDC site figure > receipt > typical. Match = same network within 150 m. A row dies when `asof + ttl_days` passes even if nothing posts again. A post REPLACES that source's rows. Everything below: `cd ~/nacs-chargers; unset PYTHONPATH`.

| source | covers | how | ttl |
|---|---|---|---|
| `flo_map` | Shell Recharge, EV Connect, FLO DC sites | FLO roaming map backend `emobility.servicesflo.com/v3.0`: POST `map/markers/search` per 1 deg tile (split if >=480 parks) + GET `parks/station/{stationId}` per matched site; ~1 h full run at 1 req/3 s | 7 d |
| `ohio_nevi` | Ohio NEVI sites (EVgo, Francis=`FCN`) | one GET `api.etch.app/nevi/locations` | 7 d |
| `dcfc_tracker` | ~3.3k third-party DC sites (EVgo 1.1k, Red E 610, Blink 530, Rivian, FCN, Walmart ...) | `https://dcfctracker.com/states/{ST}` HTML cards (public pages, robots.txt allows; never `/api/`): station id == AFDC id (94% of non-Tesla cards match), price = `$x.xx/kWh` on the card; 51 pages at 1 req/10 s (~9 min), pages cached 20 h in `~/.hermes/cache/scratch/dcfc/` (= max 1 pass/day); stops on the first 403/429 or 3 errors; skips Tesla, ChargePoint, EA, IONNA (live adapters win anyway, and it keeps `posted:idx` small); `--limit` = GA page only. Label `DCFC Tracker`, `source_url` = state page. Aggregator: loses to flo_map/ohio_nevi/ocm_export (`POSTED_LOW`) | 7 d |
| `ocm_export` | any network with `$x/kWh` in Open Charge Map, verified >= 2025-01 | sparse git clone `~/.hermes/cache/nacs_ocm/repo` (342 MB, `git pull` every 3 d) | 730 d |

**Commands**
- Test, nothing posted: `python3 tesla/price_sources.py --source flo_map --dry --limit 5` (also: `--source ohio_nevi --dry`).
- Real: `python3 tesla/price_sources.py --source all --post` (what the cron runs). One source: `--source ohio_nevi --post`. `--limit N` runs write `price_rows/<source>.smoke.json`; do not `--post` a `--limit` run in production (it would replace that source's rows with N sites; the next full run restores them).
- Health: `python3 tesla/price_sources.py --probe` (silent = OK; prints `PROBE FAIL name: reason`). KV writes today: `python3 tesla/price_sources.py --kv` (free tier 1,000/day; analytics lag a few minutes). Tests: `python3 -I tesla/test_price_sources.py` and `cd worker && node coverage_test.mjs`.
- Output line: `name: sites=S rows=R (pct%) changed=C ... HTTP 200 stored=R written=True`. `changed` ignores the date; `written=False` = identical table, 0 KV writes.
- Cron (Hermes no-agent, Telegram origin): `NACS price sources daily` 05:10 -> `~/.hermes/scripts/nacs_price_sources_daily.sh` (silent unless some source `changed>0` or an error); `NACS price sources probe weekly` Mon 07:00 -> `nacs_price_sources_probe.sh` (silent unless broken). Logs: `~/.hermes/logs/price_sources.log`. Own cron `NACS DCFC Tracker daily` 05:40 -> `nacs_dcfc_tracker_daily.sh` (`--source all` skips `OWN_CRON` sources so the 66-min FLO run is not stretched). Budget: <= 1 KV write per source per day (4 total; the Worker skips the write when the table is unchanged).

**Failure modes -> action**
- `ERROR no rows` / `rows dropped A -> B` / `PROBE FAIL`: the endpoint or parser changed. Nothing was posted, old rows keep serving until their ttl. Run `--source X --dry --limit 5`, compare with the fixture in `tesla/fixtures/price_sources/`, fix the parser, add the new string to `test_price_sources.py`. If not fixable in one sitting: retire (below), never guess prices.
- `3 consecutive errors` / `request error ... 429|5xx`: the run stops by design. Do NOT loop or retry in a loop; wait for the next day's cron. Repeated for 3 days -> retire the source and tell Sol.
- `HTTP 401/403 on POST`: PIN file `~/.secrets/tesla/pin.txt` stale; see "Other PIN-gated routes". `HTTP 400`: read the printed error (ttl_days must be 1-800, <= 5000 rows, name `[a-z0-9_]{2,24}`).
- `AFDC returned only N`: AFDC fetch failed; `NREL_API_KEY` in `.env`; cache `tesla/price_rows/_afdc_dc.json` (20 h).
- Stop rules: public endpoints only; never add logins, cookies, tokens, captcha/bot-wall bypass; FLO <= 1 req/3 s; never raise a source's rate; never print the PIN.

**Add a source** (<10 min): copy `tesla/price_sources/TEMPLATE.py`, fill NAME/NETWORKS/fetch_rows, save a real response as a fixture, add asserts to `tesla/test_price_sources.py`, `--dry --limit 5`, then `--post`. Nothing else to register: cron and probe discover it. Endpoint discovery with Obscura network capture: `tesla/price_sources/README.md`. Add a row to the table above and to `references/pricing-sources.md` in the nacs-charger-finder skill.

**Retire a source**: move its file out of `tesla/price_sources/` (`git mv tesla/price_sources/X.py spikes/retired_X.py`), commit. Its rows expire on their own within ttl; to drop them now post a one-row table with an old asof: not possible by design, so instead `cd worker && npx wrangler kv key delete posted:idx --binding TOKENS --remote` (removes ALL posted sources; the next daily run re-posts the rest).

## Post-trip summary + audit (`tesla/trip_summary.py`)
Telemetry is the primary "actual"; receipts are the cross-check. Per stop: Estimate (plan est_kwh, price_kwh/est_cost when the trip carries them) | Telemetry (Worker `/sessions`: kWh, SoC start→end, minutes; $ only if the session has cost/price/rate_kwh) | Receipt (`receipts_rows.json`), deltas (telemetry vs estimate, receipt vs telemetry) and a verdict (`matches` within 5%, `receipt 8% higher than telemetry ($) — check rate`, `no receipt yet`, `no telemetry session`). Plus miles (odometer span from `/samples`), trip time, log tail. Anything missing prints `n/a`, never a guess.
- Matching: session↔stop = trip window + 300 m; receipt↔session = 150 m (or same network) + within 12 h.
- Render: `python3 tesla/trip_summary.py --from tesla/fixtures/trip_ended.json` · live: `--live` · 90-day audit: `--audit` (or `--audit --from FILE`). Tests: `python3 -I tesla/test_trip_summary.py`.
- Cron: Hermes job `NACS trip summary`, every 30 min, no-agent → `~/.hermes/scripts/nacs_trip_summary.sh` (`--cron`). It reads `GET /trip`; when `active:false` with an `ended_at` newer than `~/.hermes/state/nacs_trip_summary_last.json`, it posts the summary once and records `ended_at`; otherwise silent. A never-reported trip older than 48 h is marked seen, not posted. Fetch errors go to `~/.hermes/logs/trip_summary.log` (retry next tick).
- Known gaps: `publicTrip()` in the Worker does not expose per-stop `est_kwh`/`price_kwh`, so live summaries show Estimate `n/a` until it does (the script uses them automatically once present). The Worker session logger stores no $ today, so Telemetry $ is `n/a` unless the car's charge_state cost fields are added to `toSample`/`closeSession`. Receipts posted before 2026-12-26 (2 Rivian rows) are not in `receipts_rows.json`. `/sessions` returns only the latest 50.

The `/gaps` report in `~/.hermes/scripts/nacs_watchdog.sh` (Mondays or `NACS_GAPS=1`) lists the networks you met without a price — those are the receipts worth forwarding first. It is silent when empty or while the Worker lacks `/gaps` (404).

### Cron slots (2026-12-28)
The Hermes cron script timeout is 3600 s. `--source all` (05:10, `nacs_price_sources_daily.sh`) runs only the short sources
(ohio_nevi, ocm_export, universal_ev, evcs_regional). Long sources set `OWN_CRON = True` and have their own slot via
`~/.hermes/scripts/nacs_price_source_one.sh <name>` (copies in docs/cron/):
04:00 flo_map (~66 min) · 05:40 dcfc_tracker (~9 min) · 06:20 lynkwell (~20 min, 1 req/5 s; 2 s tripped a 403).
Adding a source that takes > 10 min: set OWN_CRON, create `nacs_<name>_daily.sh` (3-line wrapper) and a no-agent cron job.
Symptom of forgetting: job status "Script timed out after 3600s" and nothing in price_sources.log for that run.

## Trip mode: mid-drive re-estimate and reroute (`worker/src/trip.js`)
- While driving, every tick (2 min) projects arrival SoC at the next stop: `soc − remaining_mi × Wh/mi ÷ 1000 ÷ usable_kWh × 100`, remaining = straight line × 1.15. Wh/mi source, in order: this trip's own SoC÷odometer (≥ 15 mi since start or last charge; haversine if no odometer), `wh_per_mi_learned` (n ≥ 10), the plan's `est_kwh ÷ distance_mi`. `GET /trip` shows `projected_arrive`, `whmi_used`, `whmi_source` per stop.
- Projected below `floor` → the stop is replaced in place by the nearest reachable entry of `candidates` (optional field on `POST /trip/start`: `[{name,address,lat,lon,mile?,net?}]`, ≤ 40; must be closer to the car than the old stop, reachable above floor, and still reach the next stop/destination after charging to 80 %). Old stop kept as `replaced`, one push if `auto_send`, event `Rerouted: Stop N → X (Y would arrive at Z %)`.
- No candidates (or none feasible) → old behaviour: status `replan_needed` + event. No re-target within 10 min of the last one, or when the car is within 1 mile of the old stop.
- Only exercised when the car is awake; covered by `node worker/trip_test.mjs` with fake payloads. The page does not send `candidates` yet.

### Hands-free next stop when charging ends (proved by `node worker/replay_test.mjs`, 20 checks)
- On: the page's **Start trip** (`POST /trip/start`, `auto_send` defaults true; the Advanced "Auto-send next stop" toggle sends `auto_send:false`). Off: **End trip**, or auto-send off. Nothing else arms it.
- Done = `Complete`, or cable pulled (`Disconnected` after `Charging`) — immediately when the port door is closed / SoC ≥ limit−2 / car moving, otherwise on the 2nd consecutive reading (1-poll glitch guard). `Stopped`/`NoPower` still need port closed / limit reached / moving. `NoPower` before `Charging` never counts.
- Polling: 1 min while the stop is `arrived`/`charging` (was: 2 min once the car left `Charging`). Expected unplug → push: ≤ ~1 min (port closed / at limit), ≤ ~2 min (early unplug, port open), plus cron jitter; a car that fell asleep after unplug is polled every 5 min and pushes when it wakes (Sol gets in).
- Early unplug: next stop reachable above floor from the observed SoC → pushed. Not reachable → `candidates` reroute (the page does not send `candidates` yet) else `replan_needed`, nothing pushed. A `replan_needed` stop is re-checked while driving and cleared when the observed projection recovers; a flagged stop is never pushed.
- Idempotence: `sent_at` per stop; a failed push retries on the next poll up to 3 times; a Worker restart re-reads KV each minute. A stale KV read can resend the identical text once (harmless).
- Trip key KV writes: ≤ 12/h (5-min snapshot) while driving or charging; position/SoC moves never write.
### Cloudflare free-tier audit (2026-12-30 UTC day, read via the GraphQL analytics API)
- Today by 21:59 UTC: 658 KV writes (limit 1,000), 4,088 reads, 133 lists, 2,016 requests. Writes ran 60–153/h from 16:00 UTC, ≈ 1 per page-driven request (cron-only hours: 0–5/h). Trip mode itself is ≈ 12/h; the logger ≈ 6/h while the car is awake.
- Likely first limit: KV writes. Page-side drivers (app/, not changed here): `loadPrices(cur)` every 30 s while visible, `recheckPlanned` every 10 min, `/car` refresh. Proposals: lengthen the 30 s price reload to ≥ 2 min; `SNAP_MS` 5 → 10 min in trip.js; stop `car()` writing `car_cache` when called by the logger.

## Plan sync
The car browser and the phone share one plan (stops, sent/done marks, plan settings: Wh/mi, kWh, floor, destination %, ceiling, CCS toggle, mode/advanced).
- `GET /plan` → `{ok, plan, updated}` or 404; `PUT /plan` body `{plan, updated}` (client ms; body ≤ 64 KB, else 413). PIN-gated (`x-pin`), same CORS origins as `/send`. KV key `plan`; newest `updated` wins, an older PUT is ignored (`stored:false`), an identical plan is not rewritten.
- Page: every `plan_v1` write goes through `writePlan()`; with a PIN set it debounces 3 s, then PUTs unless the plan is unchanged since the last push. On load and when the tab becomes visible (max once per 60 s) it GETs; a newer remote plan is applied through `restorePlan()` and a 5 s pill says "Plan updated from your other device". Offline or any error: silent, local copy wins. Car mode and the PIN never sync.
- Quota: ≈ 1 KV write per plan change (planning, Sent, Done; settings ride along with the next plan save; a typical trip day ≈ 10–20), ≈ 1 KV read per device open or return to the tab. Limit is 1,000 writes/day.
- Known limit: "Clear" removes the plan locally only; the other device keeps the old plan until a new one is planned.
- Test: `node worker/plansync_test.mjs` (`PLANSYNC OK`); page `python3 app/test_smoke.py` (`PLANSYNC OK`), e2e `SYNC OK`.
