# Tesla in-car browser (Zeus, UNVERIFIED on a real car)

No car was available; nothing below was tested. Evidence grade: P = official/primary, F = forum/third-party report.

## Geolocation
- Works, with a permission prompt ("allow location") on first use. F: https://www.teslabrowserapps.com (says "tap Allow when the car asks to share location"; uses car GPS continuously); F: TMC thread reporting ADS-B Exchange and Google Maps geolocation working: https://teslamotorsclub.com/tmc/threads/tesla-waze-no-longer-works-in-browser.251882/page-4
- Counter-reports (older): F: https://teslamotorsclub.com/tmc/threads/geolocation-in-v10-web-browser.170574 — a dev got a flat denial with no prompt on a Model 3 while Google Maps worked; another user recalls a Tesla-side block since v9 that stopped sites like ABRP reading GPS. I could not read the thread bodies (page extract returned only headers/snippets). Whether this is fixed per-version is NOT established.
- Models/software versions: not established by any source I could read. Recent (2026) sources imply it works on current software; no official Tesla doc found that mentions browser geolocation.
- https: standard Chromium rule (geolocation needs a secure context). Treat https as required; not Tesla-specific evidence.

## Reachability
- Browser is a normal internet browser; public URLs work. Needs connectivity: Premium Connectivity on cellular, or Wi-Fi/hotspot. F: https://codriver.io/guides/best-tesla-browser-apps
- localhost/LAN: not documented anywhere I found. The car's "localhost" is the car itself, so a dev server on the Mac is only reachable if the car is on the same Wi-Fi/hotspot and the page is https (untested). Plan on a public https URL (e.g. a tunnel or any static host).

## URL schemes
- NOT FOUND: no source showing that a google.com/maps/dir/?api=1&destination= link or a geo: link triggers the car's navigation. Evidence points the other way: the browser just loads maps.google.com as a normal web page (F: https://www.evspeedy.com/tesla-google-maps), and in-car nav is Tesla's own, separate from the browser. Assume links open as web pages and do NOT start nav. Must be tested once in a car.
- Media/video limited to Park in the browser (F: teslabrowserapps.com).

## To test in a car (15 min)
Open a page with: navigator.geolocation.getCurrentPosition output, a Google Maps dir link, a geo: link, a maps.apple.com link; record software version + model.
