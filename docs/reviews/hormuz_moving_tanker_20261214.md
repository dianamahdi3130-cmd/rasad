# Hormuz, 14 Dec 2026: a tanker burning under way, posted three times

## What happened
- 00:41Z, post 1590 «حريق في البحر قرب مضيق هرمز» (مرجّح, the sea finder alone, pictures 00:20Z and 00:30Z),
  26.2128, 56.5598, 4 km north of Umm al-Fayyarin island east of Musandam.
- 01:09Z, post 1591, the same headline, 5.2 km south of the island (pictures 00:50Z-01:30Z).
- 01:58Z, post 1595, the same headline, 16 km north-east of Limah (pictures 01:40Z-02:20Z).
- UKMTO (as reported in the news): a tanker leaving the strait struck by an unknown projectile at 00:05Z,
  fire on board, 11 nautical miles north-east of Limah (about 26.08, 56.56): on the heat's path between
  01:10Z and 01:20Z. No name was published.
- The owner's MarineTraffic screenshot (06:08 Baghdad): the tanker **ACERS** (IMO 9301902, Antigua and
  Barbuda), 8.6 knots, course 179°, last position about 05:20 Baghdad. Fitting the screenshot's coastline
  to Sentinel-2's puts it at 25.929, 56.551: 0.4 km from the heat of the 02:20Z picture. From the first heat
  (00:20Z) to that position: 31.7 km in two hours, 8.6 knots.

## What the pictures show (Meteosat-12 Fire Temperature, 0.25 km, centre of the hot area)
| UTC | lat, lon | km from the one before |
|---|---|---|
| 00:10 | nothing (and nothing at the spot from 19:00Z) | |
| 00:20 | 26.2145, 56.5609 | |
| 00:30 | 26.1863, 56.5643 | 3.2 |
| 00:40 | 26.1566, 56.5664 | 3.3 |
| 00:50 | 26.1292, 56.5482 | 3.5 |
| 01:00 | 26.1157, 56.5619 | 2.0 |
| 01:10 | 26.0911, 56.5591 | 2.7 |
| 01:20 | 26.0713, 56.5716 | 2.5 |
| 01:30 | 26.0494, 56.5637 | 2.5 |
| 01:40 | 26.0265, 56.5591 | 2.6 |
| 01:50 | 26.0034, 56.5609 | 2.6 |
| 02:00 | 25.9779, 56.5488 | 3.0 |
| 02:10 | 25.9513, 56.5487 | 3.0 |
| 02:20 | 25.9308, 56.5540 | 2.3 |
| 02:30-02:50 | 25.91-25.86, 56.55 | 2.3-2.9 |
| 03:00 | 25.8371, 56.5634 | the red jumps (88, then 246 at 03:10) |
| 03:10-03:30 | 25.83, 56.55-56.57 | under 1.5: the ship all but stopped |

- About 11 knots at first, then 8-9, steadily south; a flame glow in the short waves.
- NOAA-20 at 21:51Z and NOAA-21 at 22:34Z: nothing at the place. No Hormuz radar pass since 12 Dec 14:16Z.
- From 02:30Z to 03:30Z, no other hot spot anywhere over the strait (25.4-26.9 N, 55.8-57.4 E). Another
  channel's video posted at 06:15 Baghdad («استهداف سفينة … قبل قليل») showed this same heat at its jump.

## Why it was posted three times
`brain._track_km` joins a sea sighting to a fire when it lies within `sea_track_km` (3 km) of one of the
fire's sightings of the last hour. The finder's own spots, as stored:
- 00:30Z → 00:50Z: 6.41 km in 20 minutes (the finder had no spot at 00:40Z). A new fire, posted.
- 01:30Z → 01:40Z: 3.03 km in 10 minutes. A new fire, posted.

## The fix: a fire moving at a ship's speed (silent trial since 14 Dec 2026)
- `sea_track_kmh`: the reach grows with the time since the fire's **latest** sighting of the hour, at a ship's
  speed: 3 km + kmh × the gap. Only the latest sighting carries the speed: a ship is in one place at a time,
  so a far spot at the time of a newer sighting is another fire. A sighting within the wider reach counts as
  one 3 km away, so the merge distance (6 km) never cuts it. `0` keeps the plain 3 km: the channel's rule.
- `sea_track_trial_kmh` (30 in `config.yaml`): when the live rule makes a sea sighting a new fire, the trial
  asks whether it would have continued an earlier fire (`brain.track_trial`). The answer is kept on the new
  fire (`inc["track_trial"]`), shown in its details in the app («🧪 تجربة صامتة (حريق يتحرك بسرعة سفينة)»)
  and written once in `state["track_trial_log"]`, with whether it was posted. Nothing posted changes: the
  exam of 14 Dec 2026 gave 0 changes against main.
- Two spots of the same picture more than 2.5 km apart stay two fires (`_elsewhere_same_picture`).

## The replay: every stored sighting at sea, 21 Nov - 14 Dec 2026
The 2324 stored events (`exam/events/` and the live memory), 73 at sea, 249 sightings at sea other than
NASA's, replayed as a stream through the matcher: 52 fires with the live rule, 48 at 30 km/h.

| Fires the trial makes one | Posted | Truth |
|---|---|---|
| ACERS, 14 Dec 00:20-02:20Z (three records) | 3 posts → 1 | one ship (the pictures, UKMTO, AIS) |
| North of Khasab, 23-24 Nov (the 01:30Z spot, 3.2 km west of the fire's 01:10Z spot) | 2 posts → 1 | one ship (`hormuz_one_source_20261125.md`) |
| North of Khasab, 25 Nov (the 17:10Z spot, the west end of the fire's streak) | 2 posts → 1 | one ship (the same review) |
| Arabian Sea, 9-10 Dec, 16.89 N 59.12 E (west 2 km a picture, then 4.9 km in 30 min) | 1 post (the later one) | not known; the spots run on one line |

At 20 km/h the 23-24 Nov pair stays two. With the plain rule's other `any sighting of the hour` reading, the
24 Nov 01:30Z spot would also have joined; the latest-sighting reading was chosen for the case of two spots at
the same time.

## Not settled, before it goes live
- **Two spots in one picture.** When a second ship is hit within the reach of a burning one, the order of the
  spots in a check decides: the new ship's spot, read first, would continue the old fire, and the old fire's
  own spot of that picture would then be another fire. Before the rule posts, a picture's spots should be
  matched nearest first.
- **How fast.** 30 km/h (16 knots) is about a tanker's top speed; a gap of an hour allows 33 km.

## To go live
Read `state["track_trial_log"]` against the channel for some days, an independent review, then the owner's
yes; then `incidents.sea_track_kmh` in `config.yaml` takes the trial's speed.
