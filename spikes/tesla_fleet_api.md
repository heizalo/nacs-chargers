# Tesla Fleet API navigation (Zeus; docs read, nothing executed, no account created)

Commands (P: https://developer.tesla.com/docs/fleet-api/endpoints/vehicle-commands):
- POST /api/1/vehicles/{vin}/command/navigation_gps_request — start nav to coordinates (lat, lon, order for multi-stop).
- navigation_request — send a location (address/share payload) to in-car nav.
- also navigation_sc_request (Supercharger), navigation_waypoints_request.

What is needed (P: https://developer.tesla.com/docs/fleet-api/getting-started/what-is-fleet-api):
1. Tesla account (verified email, MFA); personal account allowed.
2. Create an application at developer.tesla.com: name, description, purpose, chosen scopes. (Business details requested; approval not guaranteed/instant.)
3. EC key pair (prime256v1); public key hosted at https://<your-domain>/.well-known/appspecific/com.tesla.3p.public-key.pem — needs a public domain.
4. Call the partner register endpoint (per region) with a partner token.
5. OAuth (third-party token). Scopes (P: https://developer.tesla.com/docs/fleet-api/authentication/overview): vehicle_cmds (commands); plus openid, offline_access. vehicle_location only if you read car location via API (not needed if the browser supplies it). Docs list nav under vehicle_cmds — inferred, not explicitly stated.
6. Virtual key paired to the car: user opens https://www.tesla.com/_ak/<domain> in the Tesla phone app and approves on the car (P: https://developer.tesla.com/docs/fleet-api/virtual-keys/overview).
7. Signed commands: the car rejects unsigned commands. Run Tesla's Vehicle Command Proxy (server you host) which signs with your private key; not required for pre-2021 S/X or most business vehicles (P: vehicle-commands page). Community report of unsigned navigation_request returning 200 on a real car, so nav may be accepted unsigned on some cars — F: https://github.com/JPInert/tesla-fleet-voice/blob/main/README.md. Don't rely on it.

Pricing (P: https://developer.tesla.com/ and https://developer.tesla.com/docs/fleet-api/billing-and-limits, pages as fetched 2026-12-03):
- Commands: 1,000 requests/$1; wakes 50/$1; data 500/$1. Pay-per-use, payment method required (default billing limit 0, app disabled without one). Monthly $10 discount for individual developers → a hobby app doing a few nav commands costs effectively $0, but a card must be on file.
- Rate limit: 30 device commands/min per device.

Needs hosting: a public domain + HTTPS, the proxy, and secret storage for the private key and refresh token (never in git).
