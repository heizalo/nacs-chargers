# Zeus handoff: T1 honest price labels
Done: see STATUS.md "Honest price labels (T1)". T2 hook: Worker/price object with `source:'receipt'` (+ optional `paid_at`) renders `You paid $X/kWh · <date>` with no UI work; `priceText()` in app/app.js.
Unverified: real phone/car browser; app-only label depends on Worker `notes` containing 'app-only' (7Charge has no figure -> 'Price not posted').
