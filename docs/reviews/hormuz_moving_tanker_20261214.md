# Hormuz, 14 Dec 2026: a tanker burning under way, posted three times

## What happened
- 00:41Z, post 1590 «حريق في البحر قرب مضيق هرمز» (مرجّح, the sea finder alone, pictures 00:20Z and 00:30Z),
  26.2128, 56.5598, 4 km north of Umm al-Fayyarin island east of Musandam.
- 01:09Z, post 1591, the same headline, 5.2 km south of the island (pictures 00:50Z-01:30Z).
- 01:58Z, post 1595, the same headline, 16 km north-east of Limah (pictures 01:40Z-02:10Z).
- UKMTO (as reported in the news): a tanker leaving the strait struck by an unknown projectile, fire on board,
  11 nautical miles north-east of Limah (about 26.08, 56.56): on the heat's path between 01:10Z and 01:20Z.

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

- About 11 knots at first, then 8-9, steadily south. A flame glow in the short waves.
- NOAA-20 at 21:51Z and NOAA-21 at 22:34Z: nothing at the place.
- Sentinel-2 on 13 Dec 07:02Z: open water there.
- No Hormuz radar pass since 12 Dec 14:16Z.
- Meteosat-9's public IR3.9 picture (3 km) does not show it.

## Why it was posted three times
`brain._track_km` joins a sea sighting to a fire when it lies within `sea_track_km` (3 km) of one of the
fire's sightings of the last hour. A ship under way at 8-11 knots moves 2.3-3.5 km between two pictures:
- some steps were past 3 km, and the fire's record stopped;
- the finder then paired two of the next pictures as a new fire, which was posted («مرجّح», finder alone).

`chains` (app only) ties fires within a hull's drift (5 km + 3 km/h); a ship under way is faster still.

## What was done
- `seawatch.quiet_boxes` gained `hormuz_oman` at once (the doubled-post rule): the finder alone waits for
  NASA or the official symbols in the strait too.

## The fix to test (not made)
- A track distance that follows the time between sightings at a ship's speed: about 3 km + 30 km/h × the
  gap, for the open sea only, capped within the hour.
- Two spots of the same picture more than 2.5 km apart stay two fires (`_elsewhere_same_picture`).
- Replay it on this night's kept pictures and the stored events, run it silently, have it reviewed, and ask
  the owner before the strait posts again.
