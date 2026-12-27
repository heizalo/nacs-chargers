# VCP pairing steps + Google Place IDs (Sol, one time)

## Key case
CASE A: the Tesla partner key was already served at https://heizalo.github.io/.well-known/appspecific/com.tesla.3p.public-key.pem (byte-identical to `~/.secrets/tesla/public-key.pem`). Tesla pairs the domain's published key, so the **same** key is the VCP key. No new key was made. Worker secret `VCP_PRIVATE_KEY` = that key converted to PKCS8 (file `~/.secrets/tesla/vcp-private-key.pkcs8.pem`, mode 0600). Public key fingerprint (SHA-256 of the 65-byte point, first 8 hex): `ede7eb6b`. Nothing new was published.

## Pair the key (once)
1. Be next to the car, car awake (open a door or tap the screen). Phone with the Tesla app, signed in as the owner.
2. On the iPhone open `https://tesla.com/_ak/heizalo.github.io` (add `?vin=<your VIN>` if the app asks which car).
3. The Tesla app opens with "Add third-party key / Approve". Tap approve.
4. In the car, tap your key card on the centre console (or use a phone key if enabled) when the screen asks to confirm the new key. Newer cars only show a prompt on screen.
5. Check: send `GET /vcp/status?check=1` with the PIN to the Worker (one cheap read-only Fleet call). Expect `"paired": true`. Until then `POST /trip/send_route` refuses with HTTP 409 "key not confirmed paired".
6. First `POST /trip/send_route` costs two Fleet API commands (session handshake, then the command); later sends cost one while the session stays cached.

(Steps 3-4 and the revoke menu names follow Tesla's usual flow and the repo README; unverified in car, screens differ by firmware.)

## Revoke
In the car: Controls > Locks > Keys; find the third-party key (named after the app/domain), tap the bin, confirm with a key card. The Tesla app > Security > Third-party apps also lists it. The Worker then gets "key not paired" and refuses.

Car holds at most 20 keys.

## Google Place IDs
`GET /place_id?name=<charger name>&lat=<lat>&lon=<lon>` (PIN-gated) calls Places API (New) Text Search with `locationBias` = 500 m circle around the point, `pageSize 1`, field mask `places.id` only. `POST /trip/send_route` does this itself for any stop given as `{name, lat, lon}` without a `place_id`.
- Secret: `GOOGLE_PLACES_KEY` (not set; the endpoints answer HTTP 503 "Places not configured" until you add it; no Google account was created).
- Cost (Google pricing page, read 2026-12-26): requesting only `places.id` (also `name`, `attributions`) bills the **Text Search Essentials (IDs Only)** SKU, listed with free usage cap "Unlimited" and no price. Any other field (e.g. displayName) moves the call to Text Search Pro: 5,000 free calls/month, then $32 per 1,000. Billing still needs a billing-enabled Google Cloud project with a card on file. Restrict the key to the Places API (New).
- Docs: https://developers.google.com/maps/documentation/places/web-service/text-search (field masks and SKUs) and https://developers.google.com/maps/billing-and-pricing/pricing
- To set: `npx wrangler secret put GOOGLE_PLACES_KEY < keyfile` from `worker/`.

## Endpoints
| route | gate | notes |
|---|---|---|
| `POST /trip/send_route` {stops:[{place_id,name}], destination:{place_id,name}, arrival_soc?} | PIN | max 10 stops; refuses 503 without `VCP_PRIVATE_KEY`, 409 unless paired confirmed (`force:true` skips that check), 502 + words on car errors |
| `GET /vcp/status[?check=1]` | PIN | `check=1` makes the single read-only fleet_status call and remembers paired true/false in KV (writes only on change) |
| `GET /place_id` | PIN | 503 until GOOGLE_PLACES_KEY exists |
Non-Tesla chargers appear as plain stops; the car plans no charging at them.
