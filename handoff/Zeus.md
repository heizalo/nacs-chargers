# Zeus handoff: Tesla prior art, share path, Fleet API checklist (2026-12-05)
Files: spikes/prior_art.md, spikes/share_to_tesla.md, spikes/tesla_fleet_setup_checklist.md. Research only; nothing run, no accounts.

Findings
- Prior art: no found app combines non-Tesla NACS filter + $/kWh + availability + push to car. ABRP cannot push routes (Tesla API limit, per ABRP staff on Reddit). Chargeway has real-time pricing (P, paid Plus $5.99). PlugShare availability = check-ins. Tesla car shows third-party chargers via a toggle; price shown only as Europe MultiPass; no US third-party $/kWh found.
- Share: Tesla app takes shares from the share sheet; backend parses text (address + link). No documented list of URL formats and no tesla:// navigation scheme. Needs a 10 min phone test (plan in share_to_tesla.md).
- Fleet API: big catch, key must live at https://heizalo.github.io/.well-known/... which needs a user-site repo named heizalo.github.io (project site /nacs-chargers/ cannot). Add .nojekyll. github.io may be rejected by Tesla (unverified). navigation_request is unsigned REST (no proxy needed); navigation_gps_request unclear. Pricing: commands $1/1000, $10/mo discount, card required. Recommend one Cloudflare Worker + KV; Mac script for one-time bootstrap.

Primary-verified (Tesla docs/code): key path + openssl commands, register endpoint, OAuth flow, scopes list, pricing and $10 discount, key-pairing link, proxy returns REST for navigation_request. Everything about Tesla app share formats, ABRP/PlugShare details, gps_request via REST, github.io acceptance is secondary/unverified.

Left for Sol/head
- Sol: create heizalo.github.io repo (or approve custom domain), Tesla developer account + app, phone share test, car test, card on file with $2 billing limit, Cloudflare account.
- Then someone writes the Worker and bootstrap script.
