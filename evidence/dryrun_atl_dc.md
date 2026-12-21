# Dry run: Hartsfield-Jackson Atlanta Intl Airport → Dupont Circle, Washington, DC

Car mode 1200x800, battery 90% set in Settings, other settings default. /car and /send mocked (/car returned 'asleep, stale'; no Tesla calls). /prices, /status, /terrain, geocode and OSRM live.

- **Totals:** Total 13 h 33 min · 650 mi · 4 charging stops · 133 kWh · $48+
- **Readiness:** Check Stop 3 has no backup · car link OK · 4 of 4 stops verified
- **Terrain:** Terrain and weather: +1% (54°F, tailwind)
- Depart 8:58 am · 90% (Manual) → Dupont Circle arrive 10:30 pm · 22%

| # | Stop | Network | Arrive | Charge to | Min | $ | Status pill | Backup |
|---|---|---|---|---|---|---|---|---|
| 1 | Rechargery Relay · SC-101 | IONNA | 25% | 61% | 12 | $10.71 | Online · 8 free | yes |
| 2 | Rechargery Relay · Branchview Dr NE | IONNA | 22% | 79% | 22 | $16.58 | Online · 9 free | yes |
| 3 | Henderson, NC | RIVIAN_ADVENTURE | 22% | 70% | 17 | $20.81 | Verified | NO (amber pill) |
| 4 | TA Lewistown Road, Ashland, VA | BP_PULSE | 22% | 58% | 11 | — (no price) | Verified | yes |

- **Gap / unverified:** none. 0 unverified stops, no Gap line. Stop 3 (Henderson, NC, Rivian Adventure) shows Verified rather than Online/free count, and stop 4 has no price ($ shows —).
- **Time to plan:** 5 s from submit to a settled plan with readiness line (first attempt through a bare localhost origin failed: Worker CORS only allows heizalo.github.io, so /prices /status /terrain were proxied from node with that Origin; still live data).
- **Console errors:** 0 (exceptions + console.error, car and phone runs)
- **Mocked, never sent live:** /car ×1 per run; /send ×0
- **Live requests by host (both runs, car + phone):** localhost:8766: 8, unpkg.com: 8, tile.openstreetmap.org: 76, nominatim.openstreetmap.org: 4, router.project-osrm.org: 2, developer.nlr.gov: 6, tesla-send.heizalo.workers.dev: 23, (data/blob): 2
- **Worker paths (live):** /terrain ×2, /prices ×2, /status ×12, /selftest ×3 (/selftest is the light variant, no Tesla call)

Screenshots: dryrun_atl_dc_car.png (= _2, scrolled) / dryrun_atl_dc_car_1.png (top) / dryrun_atl_dc_car_2.png (rest) / dryrun_atl_dc_phone.png / dryrun_backup_open_phone.png
