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
