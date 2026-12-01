# Northern Red Sea, nights of 28-30 Nov 2026: short specks posted as fires at sea

**The posts.** «حريق في مياه البحر الأحمر وباب المندب» twice in one night, both from the sea finder alone,
two pictures each, «مرجّح», then nothing more. All times Baghdad.
- `20261129-2150_25.244_36.304`: 00:50-01:00, posted 01:24.
- `20261130-0050_24.804_36.207`: 03:50-04:00, posted 04:25. Its «قراءة رصد» says 20 minutes.
- Not posted: `20261129-2040_25.074_36.614`, 23:40-23:50, three pictures.

**Why they are most likely not fires.**
- **Short, and in three places.** They were 30-50 km apart within four hours; each was gone after 10-20
  minutes. A burning ship lasts longer and does not jump.
- **NASA saw nothing.** In 40 hours of NOAA-20/21 files over 35-38 E, 23.5-26.5 N there was one pixel:
  1.15 MW near the Saudi coast (24.28 N 37.57 E) at 02:14 on 29 Nov. No pass fell inside the 20-minute
  specks, but a ship fire would still burn at the next pass.
- **The place.** Open sea about 90 km from either coast, no platform. NASA's long-term map: no heat
  there or around.
- **The specks jumped.** The finder's specks in the northern Red Sea (`state["sea_sparkle"]`,
  23.5-30 N) went from 0-7 a night (16-27 Nov) to 120 (28 Nov) and 52 (29 Nov). The southern Red Sea
  also rose to 30 on 29 Nov. Something in the pictures over the Red Sea changed on those two nights.

**Not checked.** The pictures themselves (Fire Temperature and 10.5 micron at the speck times). EUMETView
is not reachable from the development session, and the probe dispatch (`gh api`) was refused by the
session's permission check on 30 Nov.

**Also that night.**
- **The Gulf of Suez post.** «حريق في مياه البحر الأحمر وباب المندب», «مؤكد», 02:39 (`20261129-2300_28.168_33.505`,
  15 km south-west of El Tor).
  - **What it held.** NASA 2.05 and 1.7 MW, and Meteosat specks for four hours.
  - **Before.** Heat at the spot on 2 earlier days (`known_days` 2).
  - **The long-term map.** No heat at the point, scattered heat within 2 km.
  - **Reading.** It looks like an unmapped platform's flare (the Gulf of Suez is full of them), not a
    fire. A Sentinel-2 look (bright object on the water) would settle it.
- **The headline.** «… وباب المندب» names a strait 1,300 km away. The region's name is used as the place.

**For the owner and the weekly list.**
- **The rule.** A wrong post is switched off at once.
- **The step.** Make the sea finder's Red Sea boxes app-only (`red_sea_*` in `engine.DEFAULTS`
  `seawatch.boxes`; no per-box switch exists yet) until the pictures of 28-30 Nov are read.
- **Then.** Find what raised the specks, and give sea posts a place name instead of the region's.

## 1 Dec: the same in the Persian Gulf, and a third post

**The post.** «حريق في مياه الخليج الفارسي» (`20261201-1900_27.974_51.280`), sent at 22:18 Baghdad, 22 km
south-west of Bardkhun (Iran).
- **What it was.** The sea finder alone, two pictures at 22:00 and 22:10, the second 2 km to the
  north-west. Nothing at 22:20 (the 22:31 check added nothing).
- **The place.** Open sea, no platform. NASA's long-term map has no heat there or around.
- **Its video.** The night picture beside it shows broken cloud over the spot.

**Specks per night** (`state["sea_sparkle"]`):

| Region | Usual | 28 Nov | 29 Nov | 30 Nov | 1 Dec |
|---|---|---|---|---|---|
| Red Sea | 9-18 | 129 | 83 | 7 | 4 |
| Northern Gulf | 1-3 | 1 | 18 | 59 | 10 by 22:30 |
| Central Gulf | 1-7 | 3 | 6 | 6 | 16 by 22:30 |

- **Tonight.** 28 speck cells over the Gulf by 22:30, eight of them south of Bardkhun.
- **What it looks like.** A surge that moves east from night to night, as weather would, not fires.

**Not checked.** The pictures themselves (no probe from this session). NASA's night passes at about
01:00-02:30 will show whether anything burns there.

**For the owner.** This is the third likely-wrong post from the sea finder alone in two nights (two in
the Red Sea, this one).
- **The step.** Make the sea finder's own posts app-only until the surge is understood:
  `seawatch.alerts: false`. NASA-confirmed sea fires would still be posted.
- **Then.** Read the pictures of a surge night and find what makes the specks.
