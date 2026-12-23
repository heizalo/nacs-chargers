# Real charger prices — plan (2026-12-23)

Goal (Sol): actual per-station prices for the app-only networks (EVgo, Shell Recharge, bp pulse, Francis, 7Charge, Rivian…) instead of `typical`/blank.

## Where prices actually live
Public web: exhausted (see charger_pricing.md, pricing_browser_spike.md). Prices exist only in (a) the network's own
app backend after login, (b) PlugShare crowd reports (commercial API only), (c) Sol's own receipts (Tesla charging history).

## Tracks
T1 **Honest labels** (tonight): blank → `Price in app` (app-only networks) / `Not posted` (others). Zeus.
T2 **Receipts**: Tesla Fleet `GET /api/1/dx/charging/history` (scope `vehicle_charging_cmds`, needs re-consent) → Worker
   stores {site, date, kwh, $} → card shows "You paid $0.52/kWh here (Nov 3)" as source `receipt`. Cheap, Sol-only coverage.
T3 **Network app APIs** (the real fix): capture the EVgo app's traffic from Sol's iPhone (mitmproxy on the Mac, phone on
   Wi-Fi proxy, cert installed; or the `mobile-reverse` skill flow), identify the station-pricing endpoint + auth
   token flow, replay from the Worker with Sol's own account token (stored as Worker secret, refreshed). Source `live`.
   Order: EVgo (most common on his routes) → Shell Recharge → bp pulse → Francis → 7Charge. One network per session.
   Rules: Sol's own accounts only (never create accounts for him), route-driven volume only, negative-cache failures,
   token in Worker secrets never in the page, degrade to `typical` when the API changes.
T4 **Crowd fallback**: PlugShare *price check-ins* are visible in the app too; same capture approach if their ToS allows
   personal use — check ToS first, else skip.

## Dependencies on Sol
- Which network accounts he has (EVgo/Shell/bp…); phone + Mac on same Wi-Fi for a 30-min capture session per network.
- Tesla re-consent with `vehicle_charging_cmds` for T2.
