# human_gate — let Sol click the "I am human" check; we never solve it

`gate.fetch(url)` opens a page in a **persistent Obscura profile** (`~/.hermes/state/nacs_gate/profile`) and
re-loads saved clearance cookies (`~/.secrets/nacs/clearance_<host>.json`, 0600, never printed/sent) first.
If a bot wall shows up it waits ~10 s (many clear themselves), then — only for walls a human can click — pages Sol.

## What Sol does (Telegram)
1. A photo arrives (viewport screenshot with a red 100-px grid): `Bot check on <host>. Reply: /gate x y (tap the checkbox position from the grid) or /gate skip`
2. Read the checkbox position off the grid (e.g. box centre at 640,360) and reply `/gate 640 360`. Or `/gate skip`.
3. The waiting job dispatches a real mouse move+click at x,y, waits ≤20 s, re-checks. On pass it saves the cookies and continues; on fail the job returns `ok:false`. No answer in 15 min → gives up.

Plumbing: job writes `pending.png` + `pending.json` → cron **NACS human gate** (no-agent, every 2 min, `~/.hermes/scripts/nacs_human_gate.sh` → `notify.py`) sends the photo once (Bot API `sendPhoto`; cron stdout relay is text-only) → `/gate` plugin (`~/.hermes/plugins/human-gate`, source in `plugin/`, chat-id locked, no model involved) writes `answer.json`. Fallback if the command ever isn't wired: `python3 tesla/human_gate/answer.py 640 360` or `answer.py skip`.
Telegram only ever gets the screenshot, host, and the sentence above.

## Which walls a click can solve
| Wall | Looks like in Obscura | Click helps? | Gate behaviour |
|---|---|---|---|
| Turnstile / hCaptcha widget (iframe) | widget iframe | **Yes** (checkbox) | pages Sol |
| Cloudflare "Just a moment… Performing security verification" (francisevcharging.zendesk.com) | text only, **no checkbox rendered** | Not here — widget never appears | waits, screenshot saved, returns `ok:false`, no page to Sol |
| Vercel Security Checkpoint (evgo.com) | "Failed to verify your browser — Code 30"; only hidden "Website owner? fix" link | **No** — pure JS browser check, nothing to click | same |
| Akamai "Access Denied" (ford.com) | plain HTTP 403 page | **No** — IP/fingerprint block | same |
`fetch(url, ask=True)` / `gate.py URL --ask` forces a page to Sol regardless (used for the end-to-end test).

## Clearance lifetime
Unobserved for real walls: none of the three walls was ever passed, so no `cf_clearance`/`_vcrcs` exists to read an expiry from.
Persistence mechanism verified with httpbingo cookies (session cookies are kept too). Cloudflare clearance is typically ~30 min–1 h, set by each site; expired cookies are dropped at load.

## Limits
Obscura is not a full browser; challenge JS that needs real rendering/fingerprints may never show a widget. For those, a real Chrome profile (Sol's) would be needed — out of scope. Rate: ≤1 request / 3 s / host (in-process). `python3 -m unittest test_gate` runs unit tests (fixtures in `fixtures/`).
