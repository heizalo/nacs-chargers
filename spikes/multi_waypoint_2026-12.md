# Multi-stop trip push to a 2021+ Tesla: re-verification, 2026-12-26

Research only. No Tesla endpoint called, nothing billed, no account created.
Labels: [P] Tesla primary doc or Tesla code, [S] third party, [F] third-party field test on a real car, [INF] my inference.
This supersedes the "settled NO" in `spikes/multi_waypoint.md`. The old verdict was half wrong: it is possible, but not the way we hoped.

## 1. Verdict

**Yes, one signed command can push the whole trip. No, it will not do what we want for third-party chargers.**

- `navigation_waypoints_request` pushes destination + N stops in ONE command, and a real car showed the route in order. It needs the signed Vehicle Command Protocol (VCP). Tesla's own proxy still does not implement it. [P] PR #443 was opened around 2026-04-20; a Tesla maintainer reviewed it 2026-04-22; the page shows later activity on 2026-10-29 and 2026-11-01; it was not merged as of my read, and command.go on main has no case for it. https://github.com/teslamotors/vehicle-command/pull/443
- Field test, owner's Model Y in Australia, firmware 2026.28.5, 2026-10-09/13 (stops were Evie, a Supercharger, Chargefox, Sydney; i.e. real third-party networks): 4 Google Place IDs, one signed tag-90 command. The whole route appeared, named and in order, and navigation started by itself. [F] https://github.com/Suv4o/research-charge-line/blob/main/notes/2026-09-21-tesla-send-route-to-vehicle.md
- **The catch for Sol:** the car treated a third-party charger sent as a waypoint as an ORDINARY stop. No charge planned there, and the Trip Planner added its own Supercharger after it. A Supercharger sent as a waypoint was recognised as a charging stop with a charge time. [F] same note. So waypoints give a trip overview, not preconditioning at NACS third-party sites.
- Chained `navigation_gps_request` (REPLACE then APPENDs) FAILED in the same field test: all accepted, but the car showed one pin ("Unknown Location") at the last point and navigation did not start. [F] same note.
- Whether the car's own Trip Planner already inserts Superchargers for a single destination: yes. Single `navigation_request` to the final address on a signed-only car, then the Trip Planner added Superchargers by itself. [F] same note. Tesla manual says the same: https://www.tesla.com/ownersmanual/model3/en_kr/GUID-01F1A582-99D1-4933-B5FB-B2F0203FFE6F.html

### Per-command table

```
command                          signed?  input                       billing            firmware             car treats as route + precondition?
-------------------------------  -------  --------------------------  -----------------  -------------------  --------------------------------------------------------
navigation_request               NO       free text (address/name/    1 command $0.001   none stated          Single destination. Trip Planner may add Superchargers.
                                          "lat,lon" per community)    (1,000 per $1)     (works today)        Charger NAME text: no evidence it snaps to a charger POI.
navigation_gps_request           YES [S]  lat, lon, order            1 command per      none stated; failed  FAILED as multi-stop on 2026.28.5 (last pin only, no nav
                                          (1 replace,2 prepend,       point = $0.001 x   on 2026.28.5 [F]     start). Plain pin: no charger semantics.
                                          3 append)                   N
navigation_sc_request            YES [S]  Supercharger id (int64)     1 command          none stated          Supercharger only. Would be a real charging stop, but
                                          from nearby_charging_sites                                           useless for NACS third-party sites. Not field-tested.
navigation_waypoints_request     YES [P]  "refId:ChIJ...,refId:..."   1 command for the  worked on 2026.14.1  Whole route shown in order, nav auto-starts [F].
                                          Google Place IDs only;      whole trip         (Model 3 [S]) and    Supercharger waypoint = charging stop; third-party charger
                                          last = destination          + handshake        2026.28.5 (Y [F])    = plain stop, no charge plan [F]. Optional
                                                                      (see below)                             trip_plan_options.destination_arrival_soe worked while
                                                                                                              Trip Planner is on [F].
```

Sources per row:
- Command list and the one-line descriptions, plus "If a command is not signed, the vehicle will reject the request": https://developer.tesla.com/docs/fleet-api/endpoints/vehicle-commands [P]. The page gives no parameter tables and no per-command pricing category (the Suv4o note also says so), so params come from [S] below.
- `navigation_request` is routed to plain REST by Tesla's own proxy code ("Sharing options... require server-side processing", `ErrCommandUseRESTAPI`): https://raw.githubusercontent.com/teslamotors/vehicle-command/main/pkg/proxy/command.go [P]. The other three navigation commands have no case, so the proxy answers 400 `invalid_command`. Raw REST to Fleet API answers "Tesla Vehicle Command Protocol required": https://github.com/teslamotors/vehicle-command/issues/334 [S], umbrella issue #188 still open: https://github.com/teslamotors/vehicle-command/issues/188
- Params and `order` enum (1 replace, 2 prepend, 3 append; signed methods in Teslemetry's lib): https://github.com/Teslemetry/python-tesla-fleet-api/blob/main/docs/fleet_api_signed_commands.md [S]
- The proto layout (string waypoints; TripPlanOptions{destination_start_soe, destination_arrival_soe}; VehicleAction tag 90) comes from PR #443 and the Suv4o note. A Tesla maintainer (sethterashima) reviewed the PR on 2026-04-22, but I did not confirm he approved the schema. The unit of the SoE fields: the field test saw 28 give 28% arrival, so percent. [F] https://github.com/teslamotors/vehicle-command/pull/443
- Place IDs are Google Place IDs (`refId:ChIJ...`); the last entry is the destination. [S] PR #443 body.
- Billing: confirmed on the billing page: commands at $0.001 each (1,211 commands = $1.21), $10 monthly credit, any status below 500 is billed, and an app with billing limit 0 (the default) is DISABLED when it exceeds it, so set a limit and payment method first. Data/wake/telemetry rates ($0.002 per vehicle_data, $0.02 per wake, per-signal telemetry) are from my earlier read of the home page and NOT re-checked this session, treat as approximate: https://developer.tesla.com/ and https://developer.tesla.com/docs/fleet-api/billing-and-limits [P]. A signed session starts with a handshake request; the proxy's `TESLA_CACHE_FILE` exists to skip it and cut Fleet API calls (vehicle-command README [P]). Whether a handshake is billed as a command: [INF] yes, assume 2 billable calls for the first command of a session, 1 after. Either way the whole trip costs well under $0.01.
- Firmware floor: Tesla states none for navigation commands. Working versions only: 2026.14.1 [S, PR #443] and 2026.28.5 [F]. Sol's firmware version is unknown to me; a fleet_status call would tell, I did not make one.
- Rate limit: 30 device commands per minute per vehicle, shared across apps (billing page [P]).

### Changes since the Dec 20 spike
- Fleet API changelog has no new "trip", "route" or navigation endpoint through 2026-11-11 (newest entries: service_history, vehicle_data_cached, include_fields). https://developer.tesla.com/docs/fleet-api/announcements [P]
- PR #443 is still unmerged; HEAD proxy still lacks all three commands. [P]
- New since our note: a field test proving tag 90 works when signed by your OWN code (no Tesla proxy needed). [F]
- Our earlier "unsigned `navigation_waypoints_request` is probably rejected" is now confirmed by two sources (issue #334 and PR #443). The Worker's unsigned waypoints route (worker/src/waypoints.js) can never work on a 2021+ car; the live test is moot.

## 2. If signed VCP is the blocker: concrete path

Honest framing: signing removes the blocker, but section 1 shows the payoff is smaller than hoped (third-party stops stay plain stops). Build it only if Sol wants the trip overview on the dash.

### Needs (one time)
1. Google Place ID per stop (`ChIJ...`). Needs the Google Places API (key + billing card) or a Place ID lookup. No keyless source found in the Dec 20 spike, and nothing new this time. This is the real cost, not the proxy.
2. A signing key. `tesla-keygen create` makes a prime256v1 key in the keychain; the public key must stay hosted at `https://<domain>/.well-known/appspecific/com.tesla.3p.public-key.pem` and registered through the partner register endpoint. [P] https://developer.tesla.com/docs/fleet-api/virtual-keys/developer-guide . The repo's checklist says the domain is `heizalo.github.io` and `spikes/tesla_fleet_setup_checklist.md` has the steps; I did not verify whether the key is live or already paired.
3. The patched proxy. Go is NOT installed on the Mac (`which go`, `docker`, `tailscale`, `cloudflared` all returned nothing). Steps: `brew install go`; clone `teslamotors/vehicle-command`; `git fetch origin pull/443/head:pr443 && git checkout pr443`; `go build ./cmd/tesla-http-proxy ./cmd/tesla-keygen`. Alternative with no Go and no Mac: port Suv4o's TypeScript signer (branch `poc/tesla-send-route` of Suv4o/research-charge-line, worked on a real car) into the Worker. [INF] Web Crypto in Workers covers P-256 ECDH, HMAC and AES-GCM, but I have not checked that; the session counter would have to live in KV. This removes the Mac and the tunnel, so it is the architecture I would try first. Treat third-party code as untrusted: read it before running (see skill third-party-code-vetting).
4. TLS for the proxy: it refuses to run without a cert. Self-signed is fine behind a tunnel (README openssl one-liner [P]).

### What Sol must physically do, once
- Open `https://tesla.com/_ak/heizalo.github.io?vin=<VIN>` on the phone with the Tesla app signed in, tap approve. Tesla's README: the car must be online and paired with the phone; the Suv4o test did it from the phone link and `fleet_status` then showed the key. [P/F] https://github.com/teslamotors/vehicle-command (README "Distributing your public key")
- Key card tap: NOT confirmed. Autonimator says "nothing to confirm on the touchscreen" for the app flow [S] https://www.autonimator.com/why-virtual-key ; another app dev says the phone must be near the car over Bluetooth [S] https://github.com/myrobotaxi/react-frontend/issues/85 . Our own checklist says "tap the key card when asked" but marks that [INF]. Plan for: phone next to the car, key card in hand, and the car awake. The BLE `tesla-control add-key-request` path is a different flow and is where the card tap is documented to matter.
- Revoke any time: Controls > Locks in the car. [P]
- Car holds max 20 keys. [P] fleet_status docs.

### How the Worker calls it
```
Worker (has Fleet OAuth token, VIN)  --HTTPS-->  public URL  -->  Mac: tesla-http-proxy :4443 (TLS, key + cache file)  -->  Fleet API  -->  car
POST /api/1/vehicles/<VIN>/command/navigation_waypoints_request
Authorization: Bearer <token from Worker KV>
{"waypoints":"refId:ChIJA,refId:ChIJB,refId:ChIJC"}        (+ "destination_arrival_soe": 20 only if the PR's TripPlanOptions patch is applied)
```
- Workers cannot join a tailnet. A tailnet-only address is unreachable from the Worker, so "Worker -> Mac via tailscale" needs a PUBLIC hop: Tailscale Funnel (`tailscale funnel --bg https+insecure://localhost:4443`; needs MagicDNS+HTTPS enabled) https://tailscale.com/kb/1223/funnel , or a Cloudflare Tunnel (`cloudflared`) with an Access service token. Either works; Cloudflare Tunnel fits the Worker better because both sit in one account.
- Security: the public URL fronts a box holding the signing key. The proxy needs a valid Tesla Bearer token for the VIN, which only the Worker holds, so a stranger who finds the URL cannot command the car. Still add a shared-secret header check or Access policy in front. Never log the Bearer token.
- Cost: Funnel and Cloudflare Tunnel are free. Tesla side: about $0.001 per command. Google Places is the only line item that can exceed pennies (cache IDs per charger).

### What breaks when the Mac is asleep or off
```
condition                               result                                          mitigation
--------------------------------------  ----------------------------------------------  ---------------------------------------------------
Mac asleep (no caffeinate)              Funnel/Tunnel cannot reach the proxy: 502/530   Mac currently shows "sleep 0" with caffeinate
                                        or timeout. Power Nap/womp do not accept        running, so it is awake today. Keep a launchd
                                        inbound internet TCP.                           caffeinate -s job for the proxy.
Reboot / power cut / logged out         LaunchAgent (and the login keychain holding     Use `-key-file` with a 0600 PEM instead of the
                                        the key) is not available until login.          keychain, and a LaunchDaemon or auto-login.
Home Wi-Fi/ISP down                     Same as asleep.                                 Worker timeout 4 s then fall back (below).
Proxy crashed / port clash              Connection refused.                             launchd KeepAlive; /health check from Worker cron.
Car asleep/offline                      Tesla 408 even though proxy is fine.            One wake ($0.02), then retry. Same as today.
Go proxy upgrade drops the patch        navigation_waypoints_request -> 400             Pin the fork commit; do not track main.
                                        invalid_command.
Tesla changes internal tag 90           Command silently ignored or rejected.           Fall back to sequential send; the car-side check
                                                                                        (RouteLine / DestinationName in telemetry) is the
                                                                                        only real confirmation [F].
```
Design rule: the Worker tries the proxy once with a short timeout; on any failure it falls back to sequential `navigation_request` sent direct from the Worker (unsigned, works today). The fallback must exist anyway.

## 3. The fallback is sound: sequential next-stop push

Send ONE `navigation_request` for the next stop; when the car says it is done at the current stop, send the next. This is unsigned REST, works on Sol's car today (the current /send), 1 command ($0.001) per leg. [P] proxy routes it to REST; [F] it navigated a signed-only car and the Trip Planner still added Superchargers.
Caveat: ABRP does the same; its forum is quoted as "Tesla doesn't handle waypoints... you can send one leg at a time" (second-hand: the Suv4o author could not load the forum, HTTP 525). ABRP's 4.6.0 notes say "Send to Tesla" shares charger details so the car can precondition. https://abetterrouteplanner.com/resources/article/2023-09-08_abrp-4-6-0 [S]

### Signals that say "charge done, car leaving"
Names: REST `vehicle_data` field / Fleet Telemetry field. Enums from Tesla's proto: https://raw.githubusercontent.com/teslamotors/fleet-telemetry/main/protos/vehicle_data.proto [P]. REST JSON shapes from the unofficial (deprecated-endpoint) docs, field names still match current vehicle_data: https://tesla-api.timdorr.com/vehicle/state/chargestate [S].

```
signal                                  field (REST / telemetry)                      value that means...                          reliability for "done and leaving"
--------------------------------------  --------------------------------------------  -------------------------------------------  ---------------------------------------------
charge state                            charge_state.charging_state / DetailedCharge  Charging -> Complete (hit limit);            GOOD for "done". Complete = reached limit.
                                        State                                         Stopped (user/charger stopped);              Stopped/NoPower at a DC site can be the
                                                                                      NoPower (charger gave nothing);              charger ending the session (EVgo caps at ~120
                                                                                      Disconnected (unplugged). Enum 1-6 [P]       min [S]), so also compare soc below.
battery vs limit                        charge_state.battery_level, charge_limit_soc  battery_level >= charge_limit_soc - 1 while   GOOD as a second vote. DC taper makes it reach
                                        / BatteryLevel, ChargeLimitSoc                still Charging                               the limit slowly; do not require equality.
time left                               charge_state.time_to_full_charge (hours),     0 / null = nothing left. If the session is   WEAK alone: reads 0 when not charging; value
                                        minutes_to_full_charge (older) / TimeToFull   part of a trip plan it is time until "ready  jumps with taper. Use only to ESTIMATE when
                                        Charge                                        to continue", not the user limit [P]         to poll next.
cable                                   charge_state.conn_charge_cable / Charging     "SAE"/"IEC" = connected, "<invalid>" or      GOOD for "unplugged" (leaving). Cable-type
                                        CableType (enum IEC,SAE,GB_AC,GB_DC,SNA)      CableTypeSNA = none                          strings differ for NACS DC; verify on Sol's car.
port door                               charge_state.charge_port_door_open /          true->false after unplug                     GOOD for "unplugged". Door can stay open for
                                        ChargePortDoorOpen (also ChargePortLatch:     (latch Engaged -> Disengaged)                a while after unplug; combine with cable.
                                        Engaged/Disengaged/Blocking)
fast charger flag                       charge_state.fast_charger_present /           true while on DC                             Useful to tell a DC stop from home AC.
                                        FastChargerPresent
moving                                  drive_state.shift_state / Gear (ShiftState    null or "P" parked -> "D" or "R"; speed > 0  BEST "leaving" signal. shift_state is null when
                                        P,R,N,D); drive_state.speed / VehicleSpeed                                                 parked [S timdorr example]. Needs the car awake.
position                                drive_state.latitude, longitude / Location    distance from the charger > ~150 m           Needs `location_data` param on firmware 2023.38+
                                                                                                                                   and the vehicle_location scope (granted); shows
                                                                                                                                   the location icon in the car [P].
nav gone                                DestinationName / MinutesToArrival            Invalid after arrival                        Telemetry only, firmware 2024.26+ [P].
```

Recommended rule (idempotent per leg, keyed by leg number in KV):
1. ARM when `fast_charger_present` or `charging_state` in {Starting, Charging} within 300 m of the planned stop.
2. FIRE the next-stop push on the first of: `charging_state == Complete`; `charging_state == Disconnected` after having been Charging; or `shift_state` in {D,R} with `speed > 0` while within 500 m of the stop. The push does not need the car to have left, so firing at Complete is fine. Do not fire on `NoPower` alone (can be a flaky charger; wait 2 polls).
3. If the user set charge_limit_soc below what the next leg needs: nothing to fix here; flag it in the plan card, not in this logic.

Polling vs telemetry: `vehicle_data` costs $0.002 per call (500 per $1) and wakes nothing while the car is plugged in and awake; polling every 60 s through a 30-minute charge is about $0.06 per stop. Fleet Telemetry is cheaper (about $0.0067 per hour at 1,000 signals) but needs a public telemetry server and the config call must go through the signed proxy, i.e. the same work as section 2. For a trip planner, polling during an armed window is the pragmatic choice. [P] https://developer.tesla.com/docs/fleet-api/billing-and-limits

### Does `navigation_request` with the charger's NAME make the car snap to a charger POI (precondition trigger)?
**No evidence that it does. Treat as unproven.**
- For: Tesla manual says search the fast charger in the car's own navigation and select it; the car "automatically recognizes the selected destination as a fast charger and preconditions its Battery accordingly". https://www.tesla.com/ownersmanual/modely/en_hk/GUID-01F1A582-99D1-4933-B5FB-B2F0203FFE6F.html [P]. Starting with update 2025.2 in North America a supported third-party DC fast charger triggers warm-up (secondary report): https://tslna.com/en/how-to-precondition-tesla-winter [S]. Controls > Navigation > Third-Party Charging Stations must be on (already noted in `prior_art.md`).
- Against: all of the above is about picking the POI inside the car. `navigation_request` sends text that Tesla's server geocodes ("server-side geocoded" per Suv4o research [S]), the same path as the phone share sheet. No source shows the geocoder returning the car's charger POI. A Place-ID waypoint (a much stronger identifier than a name) came out as a plain stop with no charge plan. [F] A RevTesla guide says navigation relies on POI labels and that a Supercharger as destination forces preconditioning, which is the basis of its "navigate to the nearby Supercharger first" hack. https://revtesla.com/how-to-optimize-tesla-navigation-for-road-trips [S]
- Practical read: sending the exact POI label the car uses, e.g. "Electrify America - Orlando, FL", might match; a street address alone probably will not. Needs ONE live test (below). Until proven, treat preconditioning at third-party chargers as not happening and tell Sol to tap the charger pin in the car when the leg starts (one tap).

## 4. Recommendation

```
path                                      effort            gets Sol                                              risk
----------------------------------------  ----------------  ----------------------------------------------------  ------------------------------------------
A  sequential navigation_request          done (/send)      next stop pushed automatically after charge ends      low; needs a poll loop + arm/fire logic
   + charge-done trigger                  + small poll loop                                                       (section 3)
B  A + signed waypoints                   Google key+card,  whole trip on the dash in one tap                     third-party stops are plain stops, Trip
   (own signer in Worker OR Mac proxy)    key pairing,                                                            Planner adds Superchargers, Sol taps
                                          patched build                                                           "Remove all charging stops"; red warning
C  waypoints only, no fallback            same as B         nothing extra                                         worse than B
```
Do A first, ship the poll trigger. Then run a single live test of B only if Sol still wants the dash overview, with the Worker falling back to A on any proxy failure.

### Tests needing the car (not run; Sol must approve, car awake)
1. Name snap: `/send` with text "Electrify America <city>" (exact in-car POI label), then read the car screen: bolt icon and charger name? Then watch `charge_state.battery_heater_on` / `preconditioning_enabled` on the drive there. 1 command + 1-3 vehicle_data reads.
2. Sequential loop dry run: plug in anywhere, call vehicle_data once per minute for a charge, log `charging_state`, `battery_level`, `charge_limit_soc`, `time_to_full_charge`, `conn_charge_cable`, `charge_port_door_open`, `shift_state`; confirm the order of the transitions on Sol's car.
3. (Optional, B only) pair key, send 3 Place IDs, check dash. Revoke key afterwards if not kept.

## Source list
- https://developer.tesla.com/docs/fleet-api/endpoints/vehicle-commands
- https://developer.tesla.com/docs/fleet-api/announcements
- https://developer.tesla.com/docs/fleet-api/billing-and-limits and https://developer.tesla.com/
- https://developer.tesla.com/docs/fleet-api/virtual-keys/developer-guide
- https://developer.tesla.com/docs/fleet-api/endpoints/vehicle-endpoints (fleet_status, vehicle_data location_data)
- https://developer.tesla.com/docs/fleet-api/fleet-telemetry/available-data
- https://github.com/teslamotors/vehicle-command (README, pkg/proxy/command.go, PR #443, issues #188 and #334)
- https://raw.githubusercontent.com/teslamotors/fleet-telemetry/main/protos/vehicle_data.proto
- https://github.com/Suv4o/research-charge-line/blob/main/notes/2026-09-21-tesla-send-route-to-vehicle.md (third-party field test)
- https://github.com/Teslemetry/python-tesla-fleet-api/blob/main/docs/fleet_api_signed_commands.md
- https://tesla-api.timdorr.com/vehicle/state/chargestate and .../drivestate
- https://www.tesla.com/ownersmanual/modely/en_hk/GUID-01F1A582-99D1-4933-B5FB-B2F0203FFE6F.html
- https://tailscale.com/kb/1223/funnel

## Not verified
- Sol's firmware version and whether his car already has the key paired.
- That the Worker can run the signer (Web Crypto) and that Funnel passes TLS to the proxy as described.
- Handshake billing; key-card tap in the app-link flow; cable-type strings on a NACS DC session.
- The Suv4o field test is one person's report with photos, not Tesla's; I did not run any code from it.

## Built (2026-12-26): trip mode
Sections 3-4 recommendation implemented as Worker-side trip mode (worker/src/trip.js, KV `trip`, `* * * * *` cron). Page: Start trip in the plan card. Pure state machine covered by worker/trip_test.mjs; not yet run against the real car.
