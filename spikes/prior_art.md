# Prior art (Zeus, 2026-12-05; web research only, nothing installed or tested)
Grade: P = primary (vendor/Tesla/official page), S = secondary (news/blog/forum). Gaps stated where I found no source.

| App | Non-Tesla NACS fast filter | $/kWh + live availability (source) | Send dest to Tesla | Runs in Tesla browser | Cost |
|---|---|---|---|---|---|
| ABRP | Charger map/plan shows all compatible networks incl. Tesla and third-party; a NACS-only/non-Tesla filter: NOT found in sources read | Charger scores from avg top speed + reliability (Rivian data) [S: notateslaapp.com/news/2088/...]. Live availability/price only with Premium; origin of price data not documented in what I read | Cannot push route to car. ABRP staff: Tesla's official API does not support it [S: reddit.com/r/abetterrouteplanner/comments/1cb117i/...]. It links to the car only for live SoC via Tesla API + a virtual key named abetterrouteplanner.com [P: abrp.featurebase.app/en/help/articles/8025463-live-data-via-tesla]. A user/ABRP thread on a send-route bug exists [S: abrp.featurebase.app/p/sending-route-to-a-tesla] | Yes; ABRP made a lighter page for the Tesla browser [S: x.com/RouteBetter]; users report load error 9 [S: reddit.com/r/abetterrouteplanner/comments/1bro9yg/...] | Free tier; Premium ~$5/mo after trial [S: evcompared.co.uk/news/tesla-navigation-vs-abrp] |
| PlugShare | Yes: NACS is a filter that includes Tesla sites; reviewers say a "NACS without Tesla-branded sites" option is wanted; Tesla (Fast) filter was merged into NACS [S: App Store reviews apps.apple.com/us/app/plugshare-charging-stations/id421788217; reddit.com/r/electricvehicles/comments/1e3ven7/...] | Price is inconsistent, user/operator entered [S: Google Play review market.android.com/details?id=com.xatori.Plugshare]. "Availability" = driver check-ins, not an operator feed [S: evplannercompared.com/planner/plugshare] | No Tesla push found; hands off to a maps app [S: same] | Web map exists; Tesla-browser behaviour not found | Free [S: evcourse.com/how-to-use-plugshare-road-trip] |
| Chargeway | Plug color/power/price at station; NACS handling: not verified | Real-time pricing for "over half" of NA stations, daily and time-of-day $/kWh in station details; kWh price on the map and cost estimate need Plus. Also real-time availability [P: chargeway.net/news/chargeway-introduces-realtime-public-ev-charging-pricing-in-north-america]. Data source not named | Not found | Not found | Plus $5.99/mo, 30-day trial [P: same] |
| EVgo app | NACS filter in app [P: evgo.com/tesla] | Own network only (own data) | Tesla car shows EVgo sites itself: Controls > Navigation > Third-Party Charging Stations, then bolt icon [P: evgo.com/tesla]. No app-to-car push found | n/a | Free; charging fees apply |
| Electrify America app | Not verified. EA is adding NACS [S: electrek.co/2023/06/29/electrify-america-blink-tesla-nacs-connector-ev-chargers]; I found no source showing the app filters by NACS | Own network only; price depends on plan (Pass+ $7/mo claimed by S: evmilecost.com) | Not found | n/a | Free app |
| Tesla in-car trip planner | N/A, it is the car | See below | Is the car | n/a | Included |

## Tesla's own planner and third-party chargers (current)
- North America: only Tesla Superchargers and Tesla destination chargers were shown (older, Rivian-era article) [S: notateslaapp.com/news/2088/...]. EVgo says to enable "Third-Party Charging Stations" in Navigation settings to see its NACS sites on the car map [P: evgo.com/tesla]. EVgo's own Tesla-hardware "EVgo Supercharger" sites appear in nav and trip planner [S: evwire.com/p/evgo-superchargers-tesla-supercharger-for-business].
- Software 2026.44.1 (Nov 2026): third-party fast chargers show as dark-gray pins in supported markets (Europe named), toggle at Controls > Navigation > Third-Party Charging Stations, trip planner does not auto-add them, but picking one preconditions the battery. The bolt button lists operators and sites "along with MultiPass pricing" [S: teslamagz.com/news/tesla-update-2026-44-1-makes-the-charging-map-easier-to-read-on-long-trips]. MultiPass is Europe only in that source. I found NO source showing $/kWh or live stalls for US non-Tesla networks in the car.
- Tesla preconditions when routing to a third-party NACS/CCS fast charger since 2025.2 [S: youtube.com/watch?v=-YYmczJJ7XY, title only].
- Tesla only lists chargers meeting reliability bars in Europe (90% success) [S: teslamagz, same].

## Takeaways
- Nobody found does: "non-Tesla NACS only" + $/kWh + live stalls + one-tap push to the car for free. That gap is our app.
- Push to car is only possible via Tesla's share path or Fleet API, never via ABRP-style links (see share_to_tesla.md, tesla_fleet_setup_checklist.md).

## Features worth borrowing and the data each needs
1. NACS-only, exclude Tesla-owned: AFDC `connector_types` + `ev_network` (have).
2. Charger score (speed + reliability): needs avg kW and uptime. AFDC has max kW; reliability needs a free source (none yet; PlugShare check-ins not open).
3. Price per kWh on the map pin (Chargeway): AFDC `ev_pricing` text only, sparse. Fallback: per-network published base rates table kept by hand, labeled "network list price".
4. Cost estimate at SoC/limit: price + kW + battery size input (client-side).
5. Detour-aware picks and preconditioning-on-nav (Tesla does this when the destination is a charger): free via car's own nav, so push the charger as the destination.
6. Tesla-browser-light UI (ABRP lesson): minimal JS, big tap targets, no heavy map libs.
7. Honest availability: show "last reported" not live, since only check-in or operator feeds exist.
