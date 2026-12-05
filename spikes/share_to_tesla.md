# Share to Tesla from a web page (Zeus, 2026-12-05; research only, NOT tested on a phone/car)
P = Tesla/primary, S = forum/blog/third-party.

## How the Tesla app receives shares
- Tesla's manual says you can send a destination from your phone's share function once the Tesla app has access [S, as quoted: evspeedy.com/tesla-google-maps; manual URL tesla.com/ownersmanual/model3/en_is/GUID-01F1A582-99D1-4933-B5FB-B2F0203FFE6F.html; I could not fetch the manual page text myself]. Tesla app appears as a target in the iOS/Android share sheet from Google Maps, Apple Maps, Waze, even a text message [S: same; slashgear.com/1229764/how-to-share-a-google-maps-destination-to-your-tesla]. Needs Tesla app 4.5+ per one video [S: youtube.com/watch?v=vwgFTL4PJ7Y].
- Server-side parsing: the car-share API takes one text blob: `{"type":"share_ext_content_raw","value":{"android.intent.extra.TEXT":"123 Main St, City, ST 12345\n\nhttps://goo.gl/maps/X"}}` i.e. address plus a Google short link, exactly what the Android Google Maps share intent emits [S: tesla-api.timdorr.com/vehicle/commands/sharing]. Tesla's backend resolves the text to a destination, so the app is a thin forwarder. Fleet API's `navigation_request` is the official equivalent and the Command Proxy code says it needs server-side processing so it is passed to REST [P: github.com/teslamotors/vehicle-command pkg/proxy/command.go "Sharing options... require server-side processing"].
- Accepted inputs by owner reports: Google Maps place share (address + link), Apple Maps share. On iOS an Apple Maps share carries three items: address text, a map-data file, and a maps URL; plain text of an address worked in a Shortcut once "text" was chosen [S: reddit.com/r/shortcuts/comments/1f3qvb7/shortcut_to_share_a_map_location_with_tesla_app/]. Contacts' addresses also work via the share sheet [S: teslamotorsclub.com/tmc/threads/automatic-way-to-send-address-from-iphone-to-tesla-navigation.239622].
- A community Fleet client sends coordinates as the text `lat,lon` through `navigation_request` [S: github.com/matthew-rutledge-dev/grokbot-vehicle-fleet README]. Suggests a bare "lat,lon" text parses. Unverified by me.
- Not documented anywhere I found: whether the iOS share extension accepts a raw `geo:` URI, a bare https Google Maps `dir/?api=1&destination=` URL, or a `maps.apple.com/?ll=` URL. I found no primary list of formats. Treat all as UNKNOWN until tested once on Sol's phone.
- Known bug report: iOS 26 beta broke Apple Maps -> Tesla share while Google Maps worked [S: teslaownersonline.com/threads/any-one-having-issues-sharing-location-from-ios-26-to-tesla-app.35962 — snippet only, page not fetchable]. The Tesla iOS app moved from Apple Maps to Google Maps tiles in 4.63.0 [S: notateslaapp.com/news/5033/...].

## Is there a tesla:// scheme or universal link for navigation?
- tesla:// exists and opens the app, e.g. `tesla://shop` [S: notateslaapp.com/tesla-app-updates/version/4.46.6/release-notes]. A Shortcuts user found `tesla://` opens the app but no documented navigation parameter [S: reddit.com/r/shortcuts/comments/1at3x34/...]. No nav scheme found.
- Universal link that exists and is documented: `https://tesla.com/_ak/<domain>` opens the Tesla app to pair a virtual key [P: developer.tesla.com/docs/fleet-api/virtual-keys/developer-guide]. Not a navigation link.
- So a web page cannot deep-link straight into car nav.

## What a web page can do on a phone (smallest path)
1. Button "Share" calls `navigator.share({title, text: "<name>, <street>, <city, ST ZIP>", url: "https://www.google.com/maps/search/?api=1&query=<lat>,<lng>"})` on iOS Safari/Chrome (https required). User picks the Tesla app in the sheet. Matches the Google Maps share shape (address text + link) that is known to work.
2. Fallback: "Copy" the same text.
Whether Tesla appears for a `navigator.share` payload (Web Share sends text/url, not a place object): UNVERIFIED; the 2-minute test on Sol's phone decides.

## Android
- Same share-sheet flow, Google Maps text+link [S: sources above]. Android has always used Google Maps tiles in the app; the share intent is `ACTION_SEND` text/plain (EXTRA_TEXT), which is what the API mirrors [S: timdorr]. Web Share on Android Chrome works the same. No documented difference otherwise.

## In-car nav and third-party charger info
- See prior_art.md. Car shows third-party fast chargers via Controls > Navigation > Third-Party Charging Stations; EVgo confirms this for its NACS sites [P: evgo.com/tesla]. Price display: only "MultiPass pricing" in the bolt list, Europe [S: teslamagz.com 2026.44.1]. No source shows US third-party $/kWh in car. Our app therefore adds real value (price) on the phone/car browser.

## Test plan (10 min, Sol)
Page with 5 buttons on a phone: navigator.share with (a) Google Maps search URL + address text, (b) address text only, (c) `lat,lng` text only, (d) maps.apple.com URL, (e) geo: URI. Record which one the Tesla app offers and whether the car shows the right pin.
