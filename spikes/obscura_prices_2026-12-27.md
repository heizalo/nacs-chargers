# Obscura price-extraction smoke test — 2026-12-27

Question: can Obscura (`obscura fetch --dump text --obey-robots`, v0.2.9) pull a posted $/kWh for networks the Worker can't price?
Short answer: **1 of 7 (EVCS), and only as a regional network table, not per site.** Read-only; nothing posted to the Worker.

## Setup
- `/gaps?days=30` held a single row (EVCS / CA, 1 day), so the other four unknowns come from the Still-unknown list in pricing-sources.md: EV Connect, FORD_CHARGE, FCN (= Francis Energy), VIALYNK (= Lynkwell). Controls: EVgo, Electrify America.
- Sites are real AFDC DC-fast rows (nationwide dump pulled once to scratch). Rate limit 3.2 s/host, `--obey-robots` on every fetch.
- 24 page loads used (cap 40), plus 1 `--dump links`. Raw dumps + `log.jsonl`: `~/.hermes/cache/scratch/obscura_prices/` (not in repo).
- PlugShare `robots.txt`: `User-agent: *` with only `Sitemap:` lines — nothing disallowed. Even so, a location page needs a numeric PlugShare id that AFDC doesn't carry, and `/location/<id>` rendered only app chrome in Obscura ("PlugShare did not load correctly", map SPA, no price text). Repo notes also say PlugShare scraping breaks its ToS, so I stopped after 2 loads. Google Maps skipped as instructed.

## Results
| network | site (AFDC id, lat/lon) | source (URL) | price_kwh | site-specific? | text matched | result |
|---|---|---|---|---|---|---|
| EVCS | Hilton Plaza, 227 W Valley Blvd, San Gabriel CA (154266; 34.0803,-118.1027) | https://subscriptions.evcs.com/ev-charging-stations/ca/san-gabriel/hilton-plaza (200, no wall) | none | – | page shows only "10 of 12 connectors available now"; no price | fail (live availability only) |
| EVCS | City of LA Lot 702, 1627 Vine St, Los Angeles CA (152556; 34.1006,-118.3273) | https://subscriptions.evcs.com/ev-charging-stations/ca/los-angeles/city-of-los-angeles-lot-702 (waited 8 s) | none | – | "4 of 6 connectors available now"; "Parking fees may apply." | fail |
| EVCS | same two sites, via network table | https://www.evcs.com/plans/pay-as-you-go (200) | **0.69** (LA / SF / San Diego DC), 0.65 Sacramento, 0.59 Other CA / WA / OR; L2 0.49 | **no** — per-region, "Pricing starts at listed amount. See station detail" | "Los Angeles $0.69/kWh $0.49/kWh … Other CA … $0.59/kWh" | **ok (regional, floor price)**; no idle/session fee in text |
| EV Connect | Deltona Parks & Rec MLK, 1640 Dr MLK Blvd, Deltona FL (149580; 28.9438,-81.2336); Zephyrhills City Hall (156620; 28.2354,-82.1808) | https://www.evconnect.com/drivers/ and /resources/faq/ (200) | none | – | Only "flexible pricing" operator marketing; no public per-station page exists (stations live in the driver app) | fail |
| FORD_CHARGE | Duval Ford, 1616 Cassat Ave, Jacksonville FL (358324; 30.2892,-81.7328); Mike Patton Ford, LaGrange GA (358323; 33.0409,-84.9876) | https://www.ford.com/support/how-tos/…/how-much-does-it-cost-to-charge-my-ford-electric-vehicle-in-public/ | none | – | "Access Denied … Reference #18.…" (Akamai); same with `--stealth` | **blocked** |
| FCN (Francis) | Al Packer Ford West Palm Beach (371467; 26.7002,-80.1106); Al Packer Ford Royal Palm Beach (400077; 26.6826,-80.2118) | https://francisevcharging.zendesk.com/…/What-does-it-cost-to-charge ; https://francisenergy.com/for-drivers/ | none | – | Zendesk: Cloudflare "Performing security verification" (stuck, also with `--stealth`); francisenergy.com says only "Cost-Effective Charging", no figure | **blocked** / fail |
| VIALYNK | Tenneson Nissan, Tifton GA (466456; 31.4406,-83.5246); Piggy Wiggly, Apalachicola FL (472556; 29.7229,-84.9894) | https://charge.lynkwell.com/ (guest charging) | none | – | Needs a 4-char station ID or geolocation; "Download the ViaLynk app to unlock more… better pricing". (vialynk.com is an unrelated Ecuador site.) | fail |
| EVgo (control) | Phipps Plaza, 3500 Peachtree Rd NE, Atlanta GA (228101; 33.8525,-84.3628) | https://www.evgo.com/find-a-charger/ga/atlanta/190/ ; /pricing/ ; /pricing/tou/?region=36 ; helpcenter.evgo.com article | none | – | "We're verifying your browser" / "Failed to verify your browser … Code 30" (also `--stealth`); help center = Cloudflare challenge | **blocked** |
| Electrify America (control) | Barrett Place, 860 Cobb Place Blvd NW, Kennesaw GA (121825; 34.0110,-84.5723) | https://www.electrifyamerica.com/locations/details/barrett-place-kennesaw-georgia (guessed slug; also waited 10 s) and https://www.electrifyamerica.com/pricing/ | none | – | Site page = cookie banner only. Pricing page: "Real-time pricing is available in the app or displayed on the charger" | fail (no figure published) |

Not attempted: second site for EVgo/EA (the network pages were the blocker, not the site), and PlugShare per site (see Setup).

## Verdict
- **Networks with a real price: 1 of 7 (EVCS)**, 0 of 2 controls. The parse validation against EVgo/EA was impossible: EVgo is walled even with `--stealth`; EA publishes no figure on any page Obscura can read (the Worker already gets EA from its JS bundle, which is a better route).
- **Source type that worked: the network's own pricing page**, via plain `obscura fetch --dump text`. Station pages never carried a price (EVCS shows live connector counts only; that is itself a possible availability source).
- **Bot walls:** Akamai (Ford), Cloudflare (EVgo, Francis help centers). `--stealth` beat none of them.
- **Cost:** 24 page loads; about 5 s per page (EVCS 4.8–10.8 s, walls ~1 s). About 3 loads per network to reach a verdict.
- **Is a daily Mac job posting to `/prices/ingest` worth building? No.** The only hit is a 7-row regional table that changes rarely; one request per day covers it, and the Worker's `state_typical`/`posted` rows can take it with a hand-coded adapter (the same pattern as Mercedes/IONNA), no Mac job needed. The ladder's receipt path wants site-level prices; the real ceiling at the rate limit (1 per 3 s per host ≈ 28,800 loads/host/day) is irrelevant, since none of the stations gives a site-specific figure. Recommend: add an EVCS `posted` adapter reading that page (daily cache, label "starts at", region from state/city), and leave the other four on typical/unknown until a receipt or a NEVI feed covers them.
