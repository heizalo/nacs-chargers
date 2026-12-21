# Multi-stop route to the Model Y (A -> charger B -> charger C -> D) — spike, 2026-12-20

**Verdict: NOT PROVEN. Live test blocked: car offline (HTTP 408). Test pending.**
Recommendation: ship option A (sequential send, already built) now; try B only after the live test; C only if B is rejected as "protocol required".

## Docs evidence
Fleet API vehicle-commands page (developer.tesla.com/docs/fleet-api/endpoints/vehicle-commands) lists, all `POST /api/1/vehicles/{vin}/command/<name>`:
- `navigation_request` — one destination (text; what `/send` uses). The Go proxy source (pkg/proxy/command.go) explicitly returns `ErrCommandUseRESTAPI` for it, i.e. it is a plain REST command that needs no signing (confirmed by our working /send).
- `navigation_gps_request` — "Start navigation to given coordinates. Order can be used to specify order of multiple stops." Params (tesla-fleet-api SDK): `lat`, `lon`, `order`. ONE point per call, so 3 stops = 3 billable commands.
- `navigation_sc_request` — Supercharger by `id` (+`order`). Superchargers only; useless for third-party NACS sites.
- `navigation_waypoints_request` — "Sends a list of waypoints". Body `{"waypoints":"refId:<PlaceID>,refId:<PlaceID>,..."}`; last = final destination, earlier = intermediate stops. Place IDs are Google Place IDs (`ChIJ...`). Community: max 9 unique stops. This is the only single-call multi-stop command.
The page's intro: "If a command is not signed, the vehicle will reject the request" (proxy not required only for most business vehicles and pre-2021 S/X). Sol's 2021+ Model Y therefore is a signed-protocol car, yet `navigation_request` works unsigned (proxy routes it to REST).

## Signed vs REST (vehicle-command repo, main, checked today)
- Proxy switch has NO case for `navigation_waypoints_request`, `navigation_gps_request`, `navigation_sc_request` (proxy returns `invalid_command`/not implemented); only `navigation_request` is passed through to REST.
- Open PR teslamotors/vehicle-command#443 ("Add support for navigation_waypoints_request", opened 2026-04-20, still open 2026-10-29, maintainer "will try to validate"). Its description: "raw REST calls return `Tesla Vehicle Command Protocol required`" for cars with `vehicle_command_protocol_required: true`; implements it as a signed CarServer action (proto tag 90, `waypoints` string + optional `TripPlanOptions{destination_start_soe, destination_arrival_soe}`). Author tested on a Model 3, firmware 2026.14.1: result true, **dash showed the full multi-leg route in order, and the trip planner auto-inserted a Supercharger stop when range was insufficient.**
- Same PR notes `navigation_gps_request`, `navigation_sc_request` are also missing from the proxy => likely also signed-only on 2021+ cars (unverified for GPS).
- Unmerged => option C needs a patched/forked Go proxy today. Firmware: no minimum stated in docs; the only reported working version is 2026.14.1.
- Place IDs: Tesla needs Google Place IDs. Getting them requires Google Places API (key + billing card) — keyless attempts failed: google.com/maps search HTML (200, ~200 kB) contains no `ChIJ` IDs; OSM/Nominatim IDs are not Google IDs; `ftid` is not a Place ID. Stopped there per brief; Sol decides if a Google key (card) is OK. Nearby charger APIs (AFDC) give no Place IDs either, so each charger would need a Places text/nearby search ($ per call, cached).

## Worker route (built, deployed)
`POST https://tesla-send.heizalo.workers.dev/send_waypoints`, PIN via `x-pin` header (or `pin` in the body), same check as /send (no pin -> 401 verified).
- `{"waypoints":["ChIJ...","ChIJ..."]}` -> one `navigation_waypoints_request` (1–9 IDs, `refId:` prefix added).
- `{"gps":[{"lat":..,"lon":..,"order":1},...]}` (≤3) -> one `navigation_gps_request` per point; stops at the first non-200 (no loops).
- Returns `{ok, results:[{command,status,body}]}` with Tesla's raw status/body. VIN/token never leave the Worker. Code: worker/src/waypoints.js + 14-line hook in index.js. Script: `tesla/test_waypoints.sh gps|waypoints [PLACE_IDs]`.

## Live test
- 1 command used (of 3 max), 0 wakes. `navigation_waypoints_request` with 2 public example Place IDs (from the Home Assistant docs, Seattle area — chosen only to learn whether REST rejects it):
  - HTTP 200 from Worker; Tesla **status 408**, body `{"response":null,"error":"vehicle unavailable: {error: \"vehicle unavailable:\"}","error_description":"","txid":"<id>"}`.
  - Car offline/asleep: this says nothing about signing. I did not retry, wake, or spend the other commands (they would 408 identically). **Test pending.**
- Nothing was pushed to the car. (If a later run is accepted with those Seattle IDs, the car's nav would hold them — replace with Orlando IDs.)

## To finish when the car is online (Sol: open the car or the Tesla app so it is awake)
1. `tesla/test_waypoints.sh gps` — pushes 3 Orlando points (Lake Eola, Science Center area, Kia Center area) with order 1,2,3 = 3 commands. Expected: either `result:true` or an error mentioning "Tesla Vehicle Command Protocol required" (=> signed only, go to option C/A).
2. Only if Sol provides Place IDs: `tesla/test_waypoints.sh waypoints ID1 ID2 ID3`.
3. One-line check for Sol: *"Does the car's nav show a route with 2 intermediate stops in order (Eola -> Science Center -> Kia Center), or only the last point / nothing?"*

## Options
- **A (now): sequential send** — already shipped ("Send next stop to car" -> "Send destination to car"); 1 plain REST command per leg, works unsigned, but the car drops the previous destination, so Sol re-sends after each stop.
- **B: waypoints command via Worker** — one tap, but likely rejected unsigned on 2021+ cars (PR #443 says so), needs Google Place IDs (Google key + card) — probably blocked.
- **C: signed proxy** — tesla-http-proxy (Go) fork with PR #443, on a always-on host (Mac or small VPS, not a Worker), + virtual key `https://tesla.com/_ak/heizalo.github.io` enrolled in the car (needs phone near car), + Place IDs. Highest effort; only worth it if Sol wants one-tap multi-stop after A is proven in the car.
