# VCP signer vetting (Max, 2026-12-26)

Verdict: **safe to port from (read-only reference)**; nothing was executed, nothing vendored. The port is original JS in `worker/src/vcp.js`, no npm dependency.

## Third-party sources
| source | what | pinned | sha256 (first 16) | verdict |
|---|---|---|---|---|
| teslamotors/vehicle-command (Go) | tag v0.4.1 zip, READ ONLY, never built or run | v0.4.1 | 28c5c86941015544 | safe: official Tesla repo; the files below have no network, telemetry or exec code (HTTP lives only in pkg/connector/inet, read for the endpoint shape) |
| PR #443 diff | adds `NavigationWaypointsRequest` (tag 90) + `pkg/vehicle/navigation.go` | head of PR as fetched | 0a289397f5aeb0e4 | safe: proto hunk + 47 lines of Go; field layout corroborated by a Tesla maintainer in review (per the Suv4o note) |
| Suv4o/research-charge-line | `notes/2026-09-21-tesla-send-route-to-vehicle.md` (a note, markdown only) | main c4956d07f05f95cfef92efe79c5d10b8297e3e64 | 8cc903ad1e7edfc9 | safe: prose, no code run |

**The brief named branch `poc/tesla-send-route` (TypeScript signer) of Suv4o/research-charge-line. It does not exist**: the branches API lists only `main`, the branch zip URL returns 404. So no TS signer was read or ported; the port is from the Go reference (the authoritative implementation) and the PR. Anything the TS field test did is only known through the note.

## Files read (all in v0.4.1)
`pkg/protocol/protobuf/{universal_message,signatures,car_server}.proto`, `internal/authentication/{metadata,native,crypto,signer,peer,ecdh}.go`, `internal/authentication/{metadata,native}_test.go` (test vectors), `internal/dispatcher/{dispatcher,session}.go`, `pkg/vehicle/{vehicle,infotainment}.go`, `pkg/connector/inet/inet.go`, `pkg/protocol/error.go`, PR #443 diff in full. Greps for `http.`, telemetry and analytics in `internal/authentication` and `protobuf/` : no hits.

## What the protocol needs (as implemented)
1. **Transport**: `POST /api/1/vehicles/{vin}/signed_command` body `{"routable_message": base64}`; reply `{"response": base64}` = a RoutableMessage. HTTP 503 = asleep, 408 "offline", 422 = no VCP support.
2. **Handshake**: RoutableMessage{to_destination(6){domain(1)=3 INFOTAINMENT}, from_destination(7){routing_address(2)=16 random bytes}, session_info_request(14){public_key(1)=65-byte uncompressed P-256}, uuid(51)=16 random}. Reply carries session_info(15) = SessionInfo{counter 1, publicKey 2, epoch 3, clock_time 4 (fixed32), status 5, handle 6}, request_uuid(50), signature_data(13){session_info_tag(6){tag(1)}}.
3. **Key agreement**: ECDH P-256 with the vehicle key from SessionInfo; K = first 16 bytes of SHA-1(shared X, 32 bytes). Session-info check: HMAC-SHA256 with key HMAC(K,"session info") over metadata[SIGTYPE=6, PERSONALIZATION=VIN, CHALLENGE=request uuid] + 0xFF + encoded SessionInfo; must equal the tag, else abort.
4. **Command auth over Fleet API is HMAC, NOT AES-GCM.** Go `inet.go` returns AuthMethodHMAC ("An HTTP-based Connector requires AuthMethodHMAC"); AES-GCM is the BLE path. So no payload encryption here. Command tag = HMAC-SHA256 with key HMAC(K,"authenticated command") over metadata + 0xFF + payload bytes.
5. **Metadata TLV** (one-byte tag, one-byte length, value, tags strictly ascending): SIGNATURE_TYPE(0)=HMAC_PERSONALIZED(8), DOMAIN(1)=[3], PERSONALIZATION(2)=VIN, EPOCH(3)=16 bytes, EXPIRES_AT(4)=u32 big-endian, COUNTER(5)=u32 big-endian, FLAGS(7)=u32 only if flags>0, then 0xFF. Zero-length values are skipped.
6. **Anti-replay**: counter = session counter + 1 for every command, persisted BEFORE the send (KV `vcp:session`, 1 write per command). expires_at = car clock_time + seconds since the session info arrived + 5 s (Go defaultExpiration). A reply fault (bad signature / counter / epoch / expired) triggers one fresh handshake and one retry.
7. **Command message**: RoutableMessage{to 6, from 7, protobuf_message_as_bytes(10)=payload, signature_data(13){signer_identity(1){public_key(1)}, HMAC_Personalized_data(8){epoch 1, counter 2, expires_at 3 fixed32, tag 4}}, uuid(51), flags(52)}.
8. **Payload (PR #443)**: Action{vehicleAction(2){navigationWaypointsRequest(90){waypoints(1)="refId:<PlaceId>,refId:<PlaceId>,...", trip_plan_options(2){destination_start_soe(1), destination_arrival_soe(2)}}}}. Last waypoint = destination. SoE values are integer percent, 0 = unset.
9. **Reply decode**: signedMessageStatus(12){operation_status 1, signed_message_fault 2 (enum 0-28 mapped to text)}; payload bytes(10) = carserver Response{actionStatus(1){result 1 (0 OK, 1 ERROR), result_reason(2){plain_text(1)}}}.
10. **Deviation to know about**: Go's default sends `flags = 1<<FLAG_ENCRYPT_RESPONSE` (=2), making replies AES-GCM encrypted. The port sends flags 0 and decodes plain replies. If the car answers fault 28 (requires encrypted response) the port resends once with flags 2 and reports "sent (encrypted reply not decoded)". Whether the car accepts flags 0 for navigation is **unverified in car**.
11. **fleet_status** is `POST /api/1/vehicles/fleet_status` with `{"vins":[...]}` (Tesla docs), not a GET on the VIN path; response lists `key_paired_vins` / `unpaired_vins`.

## Reproduced vectors (in worker/vcp_test.mjs)
- Go `metadata_test.go TestCheckSum` (SHA-256 of the TLV stream, `abab04d8...868e`): reproduced exactly by the JS metadata builder.
- Go `native_test.go` private scalar `3e20d8f0...` -> public point `04c4ff45...fae`: reproduced through the PKCS8 import path.
- Command HMAC tag: reproduced with an independent node:crypto implementation (not a Go-derived vector; the Go repo has no fixed HMAC-command vector).
- Protobuf bytes for the tag-90 payload: derived by hand from the .proto + wire format, not taken from a capture.

## Not verified
No real car handshake or command has ever run (key unpaired, fleet_status says `paired:false`). Everything on the car side is **unverified in car**.
