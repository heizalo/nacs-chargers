# Tesla Fleet API setup checklist for Sol (Zeus, 2026-12-05)
Nothing here was executed; no accounts created. Tags: [DOC] = read on developer.tesla.com / Tesla GitHub; [INF] = inferred or community-reported, test it.
Goal: from the web app, one tap sends a charger to the car's nav. Cost: effectively $0 (see 11), but a card must be on file.

## 0. Blocking problem to decide first: where the public key lives
- The key must be at `https://<domain>/.well-known/appspecific/com.tesla.3p.public-key.pem` and the domain must match the root of your Allowed Origin [DOC: developer.tesla.com/docs/fleet-api/endpoints/partner-endpoints].
- Our app is a GitHub *project* site (`heizalo.github.io/nacs-chargers/`). A project site cannot serve `heizalo.github.io/.well-known/...`: that path belongs to the *user* site repo. Checked: `https://heizalo.github.io/nacs-chargers/.well-known/...` returns 404 today, and even if it worked, the path would be wrong. [INF from GitHub Pages rules]
- Fix (free): create a public repo named exactly `heizalo.github.io` (user site) containing `.well-known/appspecific/com.tesla.3p.public-key.pem` and an empty `.nojekyll` file at the repo root. Dot-folders are skipped by Jekyll otherwise; `.nojekyll` or `_config.yml` with `include: [".well-known"]` fixes it [S: andrewshepard78.medium.com/adding-well-known-and-other-dot-files-in-your-github-pages-site-df64a267470; stackoverflow.com/questions/55880919]. Then Allowed Origin = `https://heizalo.github.io`.
- Risk [INF]: `github.io` is on the public-suffix list; Tesla may reject it as "Domain name is invalid" (a listed rejection reason: developer.tesla.com/docs/fleet-api). A public repo of a user who did this for Home Assistant exists (github.com/dotbear/dotbear.github.io) [S], so it likely works. If rejected: a custom domain (~$10/yr) pointed at GitHub Pages. Needs Sol's OK to buy.

## Steps for Sol (in order)
1. Tesla account: use the Tesla account that owns the car; verified email and MFA on [DOC what-is-fleet-api]. A personal account is allowed [DOC].
2. Make the key pair on the Mac (Terminal) [DOC virtual-keys/developer-guide]:
   `openssl ecparam -name prime256v1 -genkey -noout -out private-key.pem`
   `openssl ec -in private-key.pem -pubout -out public-key.pem`
   Keep private-key.pem OFF GitHub (put it in a password manager or ~/.secrets, chmod 600). Only the public one is published.
3. Publish the public key: in the new `heizalo.github.io` repo add `.nojekyll` and `.well-known/appspecific/com.tesla.3p.public-key.pem` (the public-key.pem contents), enable Pages from main/root. Verify in a browser: the URL downloads the PEM (starts `-----BEGIN PUBLIC KEY-----`).
4. Go to developer.tesla.com > sign in > Request app access / Create application [DOC]. Fields (names approximate; fill what the form asks):
   - App name: unique ("nacs-chargers-sol"; duplicates are auto-rejected [DOC]).
   - Description/purpose: "Personal app to send a charger destination to my own vehicle's navigation."
   - Legal/business details: individual, personal use. Approval is not guaranteed or instant [DOC].
   - Allowed Origin: `https://heizalo.github.io`
   - Redirect URI: `https://heizalo.github.io/callback.html` (a page in the user-site repo that just shows the `?code=` value; any https URL you control works). Add the Worker URL too if used.
   - Scopes: `openid offline_access vehicle_cmds` (see 8). Add `vehicle_device_data` only if you want vehicle info; add `vehicle_location` only if the server must read the car's GPS (not needed: the browser supplies position).
5. Save the Client ID and Client Secret shown after approval. Secret goes only to the server (section below), never to git or the web page.
6. Partner token (server-side call, needs the secret) [DOC authentication/partner-tokens]:
   POST `https://fleet-auth.prd.vn.cloud.tesla.com/oauth2/v3/token` form: `grant_type=client_credentials`, `client_id`, `client_secret`, `audience=https://fleet-api.prd.na.vn.cloud.tesla.com`, `scope=openid vehicle_cmds`.
7. Register the app (once per region; North America) [DOC partner-endpoints]:
   POST `https://fleet-api.prd.na.vn.cloud.tesla.com/api/1/partner_accounts` with `Authorization: Bearer <partner token>` and JSON `{"domain":"heizalo.github.io"}`. Then check `GET .../api/1/partner_accounts/public_key?domain=heizalo.github.io` returns your key. (If the page 404s, step 3 failed.)
8. Scopes and navigation [DOC authentication/overview]: `vehicle_cmds` is described as "commands like add/remove driver, unlock, wake up, remote start..." The docs do not list navigation under a scope; vehicle_cmds is the only plausible one [INF]. `vehicle_location` = location read. `vehicle_charging_cmds` is for charging commands, not nav.
9. User authorization + token exchange [DOC authentication/third-party-tokens]: open
   `https://auth.tesla.com/oauth2/v3/authorize?client_id=<ID>&redirect_uri=<URI>&response_type=code&scope=openid%20offline_access%20vehicle_cmds&state=<random>`
   sign in as the car owner, approve, copy `code` from the callback page. Exchange it (needs secret, so server/Mac): POST `https://fleet-auth.prd.vn.cloud.tesla.com/oauth2/v3/token` with `grant_type=authorization_code`, `client_id`, `client_secret`, `code`, `audience=https://fleet-api.prd.na.vn.cloud.tesla.com`, `redirect_uri`. Save the `refresh_token`: it is single-use (a new one comes with each refresh) and expires after 3 months [DOC]. So the server must store the newest one.
10. Pair the virtual key: on the phone with the Tesla app, open `https://tesla.com/_ak/heizalo.github.io` (add `?vin=<VIN>` if multiple cars), approve in the app, then tap the key card at the car's console when asked [DOC virtual-keys/developer-guide; the key-card step is common knowledge, INF]. Revoke later at car Controls > Locks.
11. Pricing now [DOC developer.tesla.com home + billing-and-limits]: commands 1,000 requests/$1; data 500/$1; wakes 50/$1; streaming 150,000 signals/$1. Monthly $10 discount per account for small/individual apps. Payment method required; default billing limit is 0 and the app is disabled until a card is added; set a low billing limit (e.g. $2) [DOC]. Auth calls are not billed. Calls with status <500 bill. A few dozen nav sends per month = cents, covered by the discount. Rate limit 30 device commands/min [from earlier spike, DOC].

## Does navigation need the signed command proxy?
- `navigation_request` (send an address/text like the phone share): NO. Tesla's own proxy code returns "use REST API" for it because Tesla processes it server-side; it is not end-to-end signed [DOC-level: github.com/teslamotors/vehicle-command pkg/proxy/command.go, "Sharing options... require server-side processing"]. So plain Fleet REST with a user token works [S: Teslemetry/hass-teslemetry issue 51 says navigation_request must go via REST]. Community report of 200 unsigned on a real car [S: github.com/JPInert/tesla-fleet-voice].
- `navigation_gps_request` (coordinates): DISPUTED [INF]. It is documented on Fleet API but is missing from the proxy's supported list (issue vehicle-command#188, open as of Sept 2025) and a sibling command (`navigation_waypoints_request`) returned "Vehicle Command Protocol required" over REST (#334) [S]. Not verified for gps on REST. Plan: send `navigation_request` with text `"<lat>,<lon>"` or `"<name>, <address>"` (a community client uses `lat,lon` text this way [S: matthew-rutledge-dev/grokbot-vehicle-fleet]). Try gps_request as a second option in the test.
- Hence no Go proxy needed for nav. If Sol later wants lock/charge commands, they are signed and need the proxy [DOC vehicle-commands].
- Which Teslas need signing at all: all 2021+ [DOC; "not required for most business vehicles and pre-2021 S/X"].

## What must run on a server
- Anything holding the client secret or refresh token: partner token (step 6), token exchange (9), refresh, and the `navigation_request` POST. A static GitHub page cannot, and must not, hold these.
- Registration (steps 6-7) and the first exchange (9) are one-time: do them from Sol's Mac with a ~30-line Python script (no hosting).
- Runtime send: needs something reachable from the phone/car 24/7 holding the rotating refresh token.

## Recommendation: one Cloudflare Worker (free) + KV
- Worker: ~40 lines. Secrets: CLIENT_ID, CLIENT_SECRET, `API_PIN`. KV: current refresh_token. Endpoint `POST /send {lat,lon,name,address}` with header `x-pin`; it refreshes the token, calls `navigation_request`, saves the new refresh token. CORS limited to `https://heizalo.github.io`. Free tier is plenty (100k req/day) [INF; check Cloudflare page when signing up].
- Why not the Mac: it must be awake and reachable from the car/phone, which needs a tunnel and is flaky while driving. Use the Mac only for the one-time bootstrap script.
- Caveats: the PIN is typed once into the page and kept in localStorage (a public page cannot hold a secret); someone with the PIN could route your car. Treat nav-only as low risk but do not reuse a real password. Needs Sol to create a free Cloudflare account (I did not).

## Unverified until tested
Github.io accepted by Tesla; vehicle_cmds enough for nav; gps_request over REST; whether the car needs the virtual key paired for unsigned `navigation_request` (the key may be unnecessary for it, but the app registration still needs the hosted key).
