# Tesla Trip Planner + ABRP: what to borrow (spike, research only)

Tesla does not publish its optimizer. Everything below is either **[doc]** (owner's manual / release notes / ABRP help, cited) or **[inferred]** (my reading; not confirmed). Sources are listed at the end as [T1]...[A5].

## 1. How Tesla's Trip Planner works

**Objective.** "Trip Planner selects a route and provides charging times to minimize the amount of time you spend driving and charging" [T1]. After you enter a destination you pick **Faster** or **Fewer stops** [T2]. Since 2025.14 the plans are Fastest / Best Amenities (stops near open, highly rated food, shops and restrooms) / Fewer Stops [T3].

**What each stop shows [T1]:**
- the Supercharger
- the recommended charge time
- the estimated energy on arrival

The manual shows time and arrival %, not an explicit "charge to X%". Depart % is implied by the time [inferred].

**Arrival target.**
- *Set Arrival %* is a slider for the energy you want at the destination [T1, T2].
- The app adds *Set Departure Energy* and *Set Arrival Energy* (app 4.54.5+) [T2]. Charging stops are adjusted to the departure energy.
- Tesla's web planner (tesla.com/trips) takes a starting charge and a preferred arrival charge, and returns total time, stops, charge time and battery % at every point [S1].
- The destination battery icon shows the predicted % on arrival and for a round trip. A yellow warning means very little left; red means you must charge [T1].

**Energy model [T1].**
- Inputs: driving style and predicted speed, wind speed and direction, current and forecast temperature, air density, humidity.
- The car learns your consumption, so a stretch of aggressive driving raises later predictions.
- It re-estimates continuously en route.

**Live re-adjustment at the stall.**
- The charging screen shows the minutes still needed to reach the next stop or destination.
- If you charge longer or shorter than suggested, later stops are recomputed [T1].
- At high-usage sites the car may cap you at 80% when you are not using Trip Planner. This is explicitly a congestion tool [T2].

**Preconditioning.**
- It triggers when you navigate to a Supercharger, or to a third-party fast charger in some regions. For third-party chargers you search for the charger and set it as the destination, and the car recognises it as a fast charger [T2].
- The car "may allocate some energy" to pre-heat [T1]. In extreme heat you may not see the message, but it still prepares the battery [T4].
- Tesla recommends navigating to the charger at least **30–45 min** before arrival. For a shorter drive, precondition before you leave [T4].
- Preconditioning is not a separate planner decision. It is a side effect of navigating to a charger.

**Stall availability.**
- Pins show the *predicted* number of free stalls on arrival. Other pin states are high volume (expect a wait), reduced capacity, possibly closed, and no data [T5].
- Predicted availability and wait time arrived in 2023.38. It uses your travel time plus other Teslas' travel times [T6].
- April 2026: an ML model estimates who is actually going to charge, trained on 9M miles of trajectories inside Supercharger geofences. Queue-length error is about 20%. Tesla says this lets Trip Planner pick slightly farther but faster sites [T7].
- Honor-system waitlist at select sites. You are auto-added when navigating there; you get 3 min to plug in, +30 s extensions, and you are removed after 2 misses [T5].

**Replanning and filtering.**
- If a Supercharger on the route goes down, Trip Planner shows a notification and tries to reroute to a different Supercharger [T1].
- You can remove all stops or add them back [T1].
- Filters: the pricing filter (2026.14) avoids sites where Tesla does not set prices. Charger lists filter by power: 1 bolt means up to 70 kW, 3 bolts means above 70 kW [T5, T8].
- **Non-Tesla chargers are NOT auto-routed.** "Trip Planner will not automatically navigate to third-party charging stations, but you can add them to your route manually" [T5]. This is the gap Sol's app fills.

## 2. How ABRP picks chargers and gates reliability

- **Objective.** It minimises total travel time using the car's charge curve and consumption model (elevation, temperature, optional wind, speed, load) [A4].
- **Charge stops setting.** Optimal / Fewer / Fewest trade stop count against charge length [A1].
- **Selection factors (ABRP staff list).**
  1. placement along the route
  2. data source reliability
  3. live data availability
  4. compatibility and SoC at arrival
  5. network preferences [A2]
- **Live-status ranking.** Chargers with live status are ranked above those without. Locations with no live feed are used "only when there are too few options". Offline chargers are dropped automatically when the network shares status. User reports go to the data provider and also feed selection. Users can "avoid in planning" a charger [A3].
- **Arrival SoC controls.**
  - A global minimum arrival at chargers.
  - A destination arrival SoC.
  - Per-stop presets: Spicy 5% / Balanced 10% / Safe 15%, or a slider. There is also *Replace charger* and *Avoid in planning* [A5].
  - Manual per-stop charging power and a target % or duration [A5].
  - A review suggests 30% as a buffer so a dead or queued charger is survivable [A6].
- **Slow-charger logic.** At a slow charger it stays only long enough to reach a faster one [A6].
- **Live replan.** With an OBD/live link, ABRP replans from the real SoC and real consumption [A4].
- **Known weakness.** It trusts stale databases. Accuracy degrades in cold weather (error of 9–11 points vs 2–5 in mild weather, per one third-party test, not ABRP's own number) [A4].
- **PlugShare PlugScore (use as a signal, not the planner).** It is a recency-weighted snapshot, not an all-time average. Success check-ins raise it, "could not charge" check-ins lower it, neutral comments are ignored. It needs about 10 events to be scored [P1, P2]. Check the age of the newest check-in before trusting the number.

## 3. Behaviour -> what we have -> what to add

"Have" is from `app/app.js` (`pickStops`, `PLAN_DEFAULTS`, status pills, `recheck`/`replan`, `costForStop`).

| Tesla/ABRP behaviour | What we have | What to add |
|---|---|---|
| Per stop: arrive %, charge min, implied depart % | Per stop: arrive %, +kWh, minutes, cost, arrive time | Show **"Arrive 14% -> leave 68% · 27 min · $18"** as one line. Make depart % editable per stop (like ABRP's manual target % or duration), with later stops recomputing as Tesla does. |
| Set Arrival % at destination | `floor` (min SoC at stops) and `buffer`; the destination uses the same floor | Separate **"Arrive with"** setting for the destination (default 15%) vs the **stop arrival floor** (default 10%). Add Spicy/Balanced/Safe presets. |
| Set Departure Energy | Start SoC from car, else manual | Already good. Label it "Depart with" and let the user override per leg (overnight toggle exists). |
| Faster vs Fewer stops (ABRP Optimal/Fewer/Fewest) | `priority`: stops / cheap / detour | Add a real **"Fastest"** mode that minimises total time using a charge curve. The current minutes formula is `kWh / (0.65 × kW)`, which ignores taper. Rename the stops priority "Fewer stops". |
| Charge curve and taper (planner stops at ~80%) | `ceiling` default 80%, flat 0.65 efficiency | Piecewise Model Y LR curve (about 250 kW at 10–30% down to about 60 kW at 80%+). Compare "charge to 80 here" vs "leave at 60 and charge more at the next stop". This is the biggest accuracy gain for min and $ estimates. |
| Predicted stalls free on arrival | Live ports free for trusted networks (`ports_available/total`) | Show **"~2 of 6 free on arrival"** with a confidence label. Without a predictor, use live count and fall back to site size. Penalise 1-2 stall sites and sites with 0 free (soft penalty exists; make it hard at 0). |
| Busy-site avoidance and 80% cap | `ports` score term and `minStalls` soft penalty | Add a **busy penalty** by hour (site-size + typical-hours heuristic or PlugShare-style recent "could not charge" signals). Prefer a 8-stall site 4 mi farther over a 2-stall site. |
| Outage -> notify and reroute | `recheck` of planned stops, offline banner, `replan` excludes offline | Auto-recheck when a trip is active (visible tab) every ~2 min as the car nears a stop. Show "Stop 2 went offline -> switched to X, +6 min". Keep the previous stop as a backup row. |
| ABRP: live-data stations rank first; unverified only when needed | `trusted` gate, `allowUnverified` flagged as unverified | Already aligned. Add a **backup stop** per stop (second-best trusted charger within the reach margin) so a dead or occupied stop costs one tap. |
| ABRP: arrival buffer so a failure is survivable | `floor` 20, `buffer` 2 | Check the reach of the *backup* from the primary's arrival SoC. If arrival is under ~15% and no backup is reachable, flag "risky stop" in the UI. |
| Power filter (>70 kW class) | `minKw` 100 | Keep. Add an explicit minimum kW chip (50/100/150) in the UI so the user understands why a site disappeared. |
| Pricing filter, cost per stop | Live/posted/typical price, `costForStop`, source tag | Show **$ per stop and trip total** with a source badge. Add a "Typical" vs "Live" disclaimer on totals, and a "cheapest within +8 min" option. |
| Preconditioning when nav targets a charger; 30–45 min lead | None. Send-to-car sends the stop as a destination | **Precondition hint:** when sending a stop, if drive time to it is under 30 min and the battery is cold, say "Start nav 30+ min out or precondition before leaving". Always send the *charger* (not the next city) as the nav destination so the car preconditions. Note in the UI that third-party fast chargers must be the nav destination. |
| Cold-weather and wind adaptation | Static `whPerMi` 280 | Use ambient temperature and a headwind adjustment on the route (open-meteo). Learn Wh/mi from the car's `/car` data between stops (rolling average). Show an assumption chip: "280 Wh/mi (cold +15%)". |
| Live recompute of later stops if you charge more or less | Plan recalculates from the start SoC | During a trip, take the live car SoC and recompute remaining stops (ABRP OBD replan). Show "unplug at 62% to make the next stop" on the active stop. |
| Best Amenities plan | Not present | Optional later: tag stops with nearby food or restrooms and offer a "Best amenities" priority (low cost, needs POI data). |
| Waitlist or queue | None | Skip. Instead surface a "No free stall? next-best 6 min away" button. |

## 4. Top 5 (priority order)

1. **Charge-curve-based minutes and depart %** (taper-aware, per-stop editable depart %). Effort **M (2–3 days)**: piecewise curve table, integrate in `pickStops`/`planCharging`, update tests (`plan_test.mjs`). It fixes the min, $ and depart-% numbers that every other feature builds on.
2. **Backup stop per planned stop plus auto re-check and one-tap switch.** Effort **M (2 days)**: reuse `recheck`/`replan`; add a second-best trusted candidate and a "risky stop" flag when no backup is reachable.
3. **Separate "Arrive with" (destination) vs stop arrival floor, with Spicy/Balanced/Safe presets and a Fewer/Fastest/Cheapest mode.** Effort **S (0.5–1 day)**: settings plus UI chips; mostly wiring.
4. **Busy-site and stall-availability scoring** ("~N free on arrival", penalise small sites, hard-avoid 0 free and offline). Effort **M (2 days)**: live ports exist; add a size and time-of-day heuristic and confidence label. A true predictor is out of scope (Tesla has fleet data we do not have [T6, T7]).
5. **Weather- and live-consumption-adjusted Wh/mi plus precondition hint on send-to-car.** Effort **M (2 days)**: temperature and wind from a free API, rolling Wh/mi from `/car`, and a hint when the drive to the stop is under 30 min. Send the charger itself as the nav target.

Not worth copying: Tesla's waitlist and fleet-trajectory queue model, because it needs data we do not have. Do copy their honest labelling ("predicted", "no data").

## Sources
- T1 Model Y manual, Maps and Navigation / Trip Planner: https://www.tesla.com/ownersmanual/modely/en_gb/GUID-01F1A582-99D1-4933-B5FB-B2F0203FFE6F.html
- T2 Model Y 2025+ manual PDF (software 2026.38.3: Faster/Fewer stops, Set Arrival Energy, 80% cap, third-party preconditioning): https://www.tesla.com/ownersmanual/modely/en_us/Owners_Manual.pdf
- T3 Release notes 2025.14 (alternative trip plans): https://www.notateslaapp.com/software-updates/version/2025.14/release-notes
- T4 Cold weather best practices (30–45 min lead): https://www.tesla.com/ownersmanual/modely/en_us/GUID-F907200E-A619-4A95-A0CF-94E0D03BEBEF.html
- T5 Model 3 manual, Charging Locations / Waitlist / third-party: https://www.tesla.com/ownersmanual/model3/en_us/GUID-01F1A582-99D1-4933-B5FB-B2F0203FFE6F.html
- T6 2023.38 predicted availability: https://www.notateslaapp.com/news/1645/tesla-update-2023-38-will-predict-supercharger-availability-and-wait-times
- T7 Apr 2026 ML queue forecasting: https://www.notateslaapp.com/news/4044/tesla-introduces-ai-powered-supercharger-forecasting-to-improve-wait-time-accuracy
- T8 2026.14.3 pricing filter: https://ev-inventory.com/release/2026.14.3
- S1 Third-party summary (tesla.com/trips behaviour, third-party-chargers default off): https://sentrydriver.app/blog/tesla-trip-planner/
- A1 ABRP Charge stops: https://abrp.featurebase.app/en/help/articles/4023913-charge-stops
- A2 ABRP How chargers are selected: https://abrp.featurebase.app/p/how-chargers-are-selected
- A3 ABRP Suspend disabled chargers (live-status ranking): https://abrp.featurebase.app/p/suspend-disabled-chargers
- A4 ABRP vs PlugShare (live data, accuracy): https://www.evcourse.com/abrp-vs-plugshare and https://www.hawxtech.net/abrp-vs-plugshare-which-ev-route-planner-wins-in-europe.html
- A5 ABRP per-stop edit / charger arrival SoC: https://abrp.featurebase.app/en/help/articles/0210787-edit-the-details-of-a-charging-stop-in-your-plan , https://abrp.featurebase.app/help/articles/3809687-charger-arrival-soc
- A6 ABRP review (buffer, slow-charger logic): https://ev-tips.com/a-better-route-planner-review-abrp/
- P1 PlugShare PlugScores: https://help.plugshare.com/hc/en-us/articles/6327300783507-Station-PlugScores
- P2 Recargo/EPRI deck (10-event minimum, recency weighting): https://assets.ctfassets.net/ucu418cgcnau/576dAshcuRXZDXnkVT5W8I/b1e41d4ef128d2c9255363883e383560/D2-3_Recargo_EPRI_DC_Charging.pdf

Caveats: not verified here are Teslascope/TeslaFi archives, ABRP's exact scoring weights (unpublished), and the Model Y charge-curve numbers in section 3 (approximate; calibrate from real sessions). Several secondary blog posts are used only for corroboration.
