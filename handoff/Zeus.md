# Zeus handoff — Tesla integration spike
Files: spikes/tesla_browser.md, tesla_fleet_api.md, tesla_alternatives.md, tesla_integration.md. All unverified; no car, no accounts, no logins.
- Geolocation in car browser: forum-reported working w/ prompt; older denial reports; no official doc. Needs https.
- Maps/geo: links triggering car nav: no evidence found; assume no. Test in car.
- Fleet API nav: needs app registration, public domain+key, vehicle_cmds OAuth, virtual key, signing proxy. Pricing P-sourced: $1/1000 commands, $10/mo discount, card required.
- Recommendation: MVP = public https page + geolocation + copyable link; phase 2 = Tessie ($6.99/mo) or own Fleet API.
Left: one in-car test; Sol's decision on paid services.

## NREL/NLR API key — BLOCKED at step 2 (no key yet)
- Step 1 done: signup submitted for kairos.proto@gmail.com (HTTP 201 from api.data.gov users.json; verify_email=true, so the key is only emailed). Browser tool failed (Chrome profile lock), so I posted the embed form's own endpoint with no personal data.
- Step 2 blocked: Gmail OAuth (~/.hermes/google_token.json) returns invalid_grant (refresh token revoked/expired). Needs Sol to re-auth: setup.py --revoke, then --auth-url / --auth-code. No other mail access to that inbox found.
- .env not written (no key). Next: read the NLR email, put key in .env as NREL_API_KEY=, verify the AFDC call returns 200 and record X-RateLimit-Limit.
