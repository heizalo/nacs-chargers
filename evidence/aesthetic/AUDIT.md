# Aesthetic audit, pass 2 (before = live 2026-12-22; refs: design-ref/apple-maps-ios-sheet.jpg, /Users/sol/tripmap/index.html)
Shots: before_phone.png, before_car.png, before_plan_phone.png, before_plan_car.png. [F] = fixed in this pass.

1. [F] Search button: a solid 80x44 blue rectangle beside the field. Reference: field only, round control inside. Now a 34 px round go-glyph inside the field (accent kept, it is the primary action there).
2. [F] Segmented control: 44 px tall, selected state a grey-green tint; tripmap 40 px, white 20% fill. Now 40 px (car 48), neutral selected fill, 15 semibold.
3. [F] Status line ("31 non-Tesla NACS chargers...") sits between segmented control and search in car mode (wrong order vs phone), 15/18 px with no rhythm. Now search, segmented, status in both modes; 13 px muted (car 16).
4. [F] Section heading "NACS chargers" 22 px bold + 17 px subtitle at the top of the sheet (about 80 px, not in the tripmap scale; hidden on car). Now a 13 px uppercase label directly above the list; subtitle dropped.
5. [F] Type scale: card name 17 phone / 24 car, address 15/16/18, meta 13/14/15/16, price 17/22, pills 12/14, chip 14, totals 14/15, plan notes 13/17. Now one scale: phone 17/15/13, car 24/18/16 (labels 13/15), applied through three CSS vars.
6. [F] Colour budget: blue text on every secondary button (Refresh, Wake car, Navigate, Re-check, Adjust, Battery settings, Share), green battery bar, green status pills, green "live"/"free" text, red NACS badge, amber "Check"/"No backup" banners, red numbered plan dots and map stop markers, green added-stop pins. Now accent only on: Send to car, search go, selected card/row, selected chip (CCS on, edited chip), added-stop pin; status = neutral pill + 7 px dot (green/red); everything else white/grey.
7. [F] Button shapes: mix of 10 px, 12 px and pill radii; Send to car 52-64 px rect, Navigate 34-56 px. Now all action buttons are pills with the same height token (44 phone / 52 car).
8. [F] Card density/internals: price right-aligned in 17-22 px bold next to the status pill, pill 12 px, "Re-check" blue. Now price in body tier semibold, pill 13 px neutral, Re-check grey. Card structure identical for phone and car (same DOM, same tiers).
9. [F] Car card: 34 px percent, 6 px green bar, two tinted buttons with "Wake car" wrapping to two lines, blue gear row. Now 28 px (car 40 floor kept), 4 px white bar, nowrap neutral pills, summary in body colour.
10. [F] Options row: a 22 px native checkbox + "Sort:" label + 36 px segment, mixed heights. Now one row: CCS toggle chip (accent only when on) + Distance/Price segment, same 36/44 height.
11. [F] Glass: saturate(180%) amplified the green map into a tint behind the sheet; sticky grab strip had its own dark band. Now saturate(130%), alpha .62, grab strip transparent (blur only).
12. [F] Trip plan card (car and phone): red dots, accent connector line, blue start dot, blue Send buttons, amber and green banners. Now neutral numbered dots matching the list badges, hairline connector, neutral send chips, neutral banners.
13. [F] Emoji/glyph chars: "✓" in the NACS badge text. Removed.
14. Not changed: MapKit tile colour (green terrain tint comes from Apple's dark style, not the app); trip dropdown filter menus from tripmap (no such filters here); circle 56 px labelled actions (no sheet-level actions in this app, per-card pills used instead).
