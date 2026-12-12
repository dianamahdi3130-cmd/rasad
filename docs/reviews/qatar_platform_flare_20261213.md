# «حريق في مياه الخليج الفارسي», 75 km north-east of Ras Laffan, 13 Dec 2026

The owner pasted the post. Incident `20261212-2230_26.447_51.976`, at 26.4468 N 51.9756 E. It was sent at 01:51
Baghdad (22:51 UTC) as «مرجّح», confidence 50.

**Verdict of the check: most likely a gas platform's short emergency flare, not a fire on the water.**

**What the pictures show (Meteosat-12, Fire Temperature, 0.25 km).**
- **Before.** At 22:20 UTC the spot showed nothing.
- **The burst.** At 22:30 the spot was 42 levels over the sea around it. It fell to 11 at 22:40 and 7 at 22:50.
- **After.** Nothing from 23:00 on.
- **The flame.** It glowed in the short waves (`flame_glow`), which flares do too.
- **Earlier nights.** On 10 and 11 Dec, 22:00-23:00 UTC, nothing at the spot.
- **One satellite.** Only Rasad's night finder saw it. No official symbol, no NASA.

**What the place is.**
- **NASA's long-term map** has heat in the two cells at 0.2-0.3 km on 12 and 18 of 197 dates since March 2024.
  It is a spot that flares now and then, not open water. More cells with heat on 2-6 dates lie 3-7 km away.
- **Its field.** This is an offshore gas field of platforms (`platform_area`: `spot_days` 18; `flare_km` none, as no
  cell there burns on 10% of the dates). The post said so in its 🛢 line.
- **The memories.**
  - The open map has no platform there.
  - Rasad's own month had no heat at the spot (`known_days` 0), but did around it (`area_days` 21).
  - The finder's 14 nights had no specks there (`sea_sparkle`).

**Why it is a flare, not a fire.**
- **The shape.** The strongest at the first picture, then down, and over within 30 minutes. That is how an emergency
  gas release burns, the lean «يشبه حرقاً طارئاً للغاز» of `reading.py`.
- **The place.** A spot that has burned on its own before.
- **What a ship fire does instead.** It grows or lasts for hours, and it drifts.

**Cannot be told from space.** What burned on the platform and why. An accident on the platform is possible but much
less likely.

**Done at once (the rule for a wrong post).** `gulf_south` was added to `seawatch.quiet_boxes`.
- **What changes.** What the finder alone sees in 50.5-55.0 E now stays in the app until NASA or the official symbols
  see it too.
- **What does not.** The overlap off Dubai (55.0-55.2 E) still posts through `hormuz_oman`. That box is not quiet, and
  `quiet_here` asks every box a sighting lies in. The finder's real catches were all in `hormuz_oman` (7 Dec review).
- **The exam cannot judge it.** It does not model the quiet seas, and its events end on 1 Dec (0 changes).

**For the weekly list.** A narrow rule could let `gulf_south` post again. The sea finder alone would be held where
NASA's long-term map saw heat within 1 km on 3 or more dates. The land sites already leave out such usual flares
(`site_flare_km`). It would go through a silent trial, the exam and a review first.
