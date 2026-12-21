# GET /terrain — consumption factors (elevation + weather)

`https://tesla-send.heizalo.workers.dev/terrain` — public (no PIN), CORS like /prices, per-IP limited by `PRICE_RL`. Code `worker/src/terrain.js`, tests `node worker/terrain_test.mjs`.

## Request
`GET /terrain?points=lat,lon|lat,lon|...&depart_ts=<unix seconds>`
- `points`: 2–60 pairs, `|` (or `;`) separated, in travel order. Pass the already-simplified route polyline (≤60 pts; hops are point-to-point, so more points = better climb detail). Otherwise 400.
- `depart_ts`: optional (default now). Arrival time at each weather sample = depart + distance / 65 mph. Forecast is 3 days; beyond that the last hour is reused.

## Response
```
{ok:true, hops:[{i, dist_mi, climb_ft, descent_ft, temp_f, wind_head_mph, precip, factor}],
 total_factor, sources:{elevation:'open-meteo'|'partial', weather:'open-meteo'|'unavailable', speed_mph:65}, fetched_at}
```
- Hop `i` = point i → i+1 (so `hops.length = points - 1`). `wind_head_mph` > 0 headwind, < 0 tailwind. `precip` true = ≥ 0.2 mm/h.
- If a source is down the hop still returns a factor from the data that exists (`temp_f`/`climb_ft` null = missing). 400 bad points/depart_ts; 429 rate limited.

## Applying it (page)
Per hop: `hopWh = dist_mi * whPerMi * hop.factor` (whPerMi = the learned/default 280). Trip: `sum(hopWh)`; `total_factor` is the distance-weighted mean, for a one-line chip ("280 Wh/mi · terrain +5%"). Map the planner's legs onto hops by cumulative distance along the same polyline. Fetch once per plan (not per stop, not on GPS ticks); on failure/timeout (~4 s) use factor 1.0 and say "no terrain data". Label as estimate.

## Model (constants at the top of terrain.js)
`factor = clamp(0.85..1.6, 1 + climb + temp + wind + rain)`
- climb: `(climb_ft − 0.6·descent_ft)/1000 × 0.035 × (100/dist_mi)` — 3.5 % per 1000 ft over a 100 mi hop, scaled by hop length (a flat per-hop 3.5 % would be wrong for short hops). Net elevation per hop from endpoints only, so rolling terrain inside a hop is invisible.
- temp: +0.0025/°F below 60 °F, +0.0015/°F above 85 °F.
- wind: +0.006 per mph of headwind component (10 m wind, `mph·cos(wind_from − bearing)`); tailwind recovers 50 %.
- rain: +0.05.

## Data + cost
- Elevation: Open-Meteo Elevation, one call for all uncached points (batches of 100). KV shards `terrain:e:<2° cell>` of 3-dp points, 30 d.
- Weather: Open-Meteo forecast, ONE multi-location call for ≤5 sample points; KV `terrain:w:<0.25° cell>` hourly series, 1 h.
- Subrequests: ≤ ~5 weather reads + 1 fetch + 5 writes + ≤12 elevation shards read/write + 1 fetch (a route spanning >12 shards skips the elevation cache) — under the free 50.
- Worked sample (Asheville→west, 3 pts, 35 °F): hop 1 +2083 ft → 1.354; hop 2 −1306 ft → 0.951. Orlando→Jacksonville, 10 pts: 0.996–1.097, total 1.05.
