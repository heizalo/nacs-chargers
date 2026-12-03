# Tesla integration: recommendation (Zeus, research only, UNVERIFIED in a car)

Ranked smallest-first:
1. **MVP: public https web app opened in the car browser.** navigator.geolocation for position (forum-reported to work with a permission prompt; old reports of denial), chargers list, and per charger a "Navigate" button that shows address+coords and a copyable Google Maps link. Zero accounts, zero cost. Risk: no source shows a maps link or geo: link starting the car's nav — must test once in the car; likely it just opens a web page.
2. **Phone share-sheet fallback (free):** Navigate button opens/copies a maps URL on the phone; user shares to the Tesla app. Manual, 2 taps.
3. **Phase 2, true one-tap nav push:** either (a) Tessie API ($6.99/mo, token only, signing handled) + a tiny backend that calls its navigate/share endpoint; or (b) own Fleet API app: dev account, public domain with hosted public key, register, OAuth vehicle_cmds, virtual key pairing, Vehicle Command Proxy, secret storage. Commands ≈ $0.001 each with $10/mo discount but a card on file. (a) is much less work.

Phase-2 needs a backend (the browser page must not hold tokens/keys) and Sol's explicit OK for paid services (workspace rule).

Open questions: car-browser geolocation on Sol's model/software; link behavior; whether nav commands need signing on Sol's car (2021+ assume yes).
