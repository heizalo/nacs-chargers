# Dry run: Hartsfield-Jackson Atlanta Intl Airport → Dupont Circle, Washington, DC (pace model + $/kWh build)

Car mode 1200x800, battery 90% set in Settings, other settings default (speed factor 1.12). /car and /send mocked (/car returned 'asleep, stale'; no Tesla calls). /prices, /status, /terrain, geocode and OSRM live.

- **Totals:** Total 12 h 12 min · 650 mi · 4 charging stops · 132 kWh · $48+  (previous run without the pace model: Total 13 h 33 min · 650 mi · 4 charging stops · 133 kWh · $48+)
- **Average rate line:** Average $0.45/kWh across 3 priced stops · 1 stop unpriced
- **Tooltip (hover):** Driving 11 h 10 min · Charging 62 min · average driving speed 58 mph · route estimate ×1.12
- **Readiness:** Check Stop 3 has no backup · car link OK · 4 of 4 stops verified
- **Terrain:** Terrain and weather: +1% (55°F, tailwind)
- Depart 10:09 am · 90% (Manual) → Dupont Circle arrive 10:22 pm · 22%

| # | Stop | Network | Arrive SoC | Charge to | Min | Rate | $ | Status pill | Backup |
|---|---|---|---|---|---|---|---|---|---|
| 1 | Greer, SC Rechargery Relay - SC-101 | IONNA | 25% | 61% | 12 | $0.39/kWh | $10.44 | Online | yes |
| 2 | Concord, NC Rechargery Relay - Branchview Dr NE | IONNA | 22% | 78% | 22 | $0.39/kWh | $16.55 | Online | yes |
| 3 | Henderson, NC | RIVIAN_ADVENTURE | 22% | 70% | 17 | $0.58/kWh | $20.81 | Verified | NO |
| 4 | TA Lewistown Road, Ashland, VA | BP_PULSE | 22% | 58% | 11 | — | — (no price) | Verified | yes |

- **Car-mode totals strip:** the long form ('Total … (N min charging) · …') does not fit one line in the 440 px column, so the current form is kept (the long form shows when it fits).
- **Time to plan:** 7 s. /prices /status /terrain proxied from node with the live Origin (Worker CORS), still live data.
- **Console errors:** 0; mocked /car ×1 per run, /send ×0
- **Worker paths (live):** /terrain ×2, /prices ×2, /status ×12, /selftest ×3 (/selftest is the light variant, no Tesla call)

Screenshots: dryrun_atl_dc_car.png (= _2, scrolled) / dryrun_atl_dc_car_1.png (top) / dryrun_atl_dc_car_2.png (rest) / dryrun_atl_dc_phone.png / dryrun_backup_open_phone.png
