# STATUS
- v2 LIVE: https://heizalo.github.io/nacs-chargers/ map + route mode + stops + share. Head verified: live e2e (28 nearby/8 route/0 Tesla), edge cases (nonsense dest, same place, 438 mi route 26 chargers), phone 390px + car 1200px screenshots.
- Fleet API prep DONE by head: EC keypair ~/.secrets/tesla (private never leaves Mac); public key live at https://heizalo.github.io/.well-known/appspecific/com.tesla.3p.public-key.pem (repo heizalo/heizalo.github.io, .nojekyll, callback.html). 
- WAITING ON SOL: create Tesla developer app (spikes/tesla_fleet_setup_checklist.md step 4: Allowed Origin https://heizalo.github.io, redirect https://heizalo.github.io/callback.html, scopes openid offline_access vehicle_cmds), add card + $2 limit, send Client ID/Secret via secure channel; car test + iPhone share test (spikes/share_to_tesla.md).
- Next build after that: Cloudflare Worker send-to-car endpoint + bootstrap script; native iOS app (background tracking) queued.
