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

## 3 Dec, 21:00 Baghdad: a faint pair north-west of Didamar (Strait of Hormuz), posted

**The post.** `20261203-1800_26.527_56.510`: «حريق في البحر قرب مضيق هرمز», «مرجّح», posted at 21:30 with its video.
- **What the finder saw.** Only Rasad's sea finder saw it, in the pictures of 21:00 and 21:10.
- **How faint.** A rise of 7.7, not `strong`; `flame` was set.

**The pictures** (read from EUMETView in this session, 56.0-57.0 E, 26.2-26.9 N, 0.25 km).
- **The pair.** At the point, red 10 against a sea of 1 at 21:00 and 21:10, green 1 and blue 2. Nothing
  there at 20:30-20:50 or at 21:20-21:40.
- **Specks around.** Faint specks of red 11-13, each in one picture, 13-15 km away: at 21:20, 21:30 and
  21:40.
- **A wide faint patch.** At 21:50 and 22:00 a faint warm area of 90-122 km² (red ≥ 5, at most 13-15,
  no short-wave glow) lay west of the point and then over it.
- **For comparison.** The burning tanker off Khasab on 1 Dec rose 16 above the sea at 01:40, when NASA
  measured 15 MW, and 23 at 04:30 with a clear glow (green 12, blue 11).

**Reading.** Faint, short heat at a place with no history, inside a night of faint warm patches that come
and go without a flame's glow. That looks more like the pictures' specks or a weather effect than a fire.
Not settled: NASA's night passes are to be checked.

**The video stretches faint heat.** The alert template's colour range (`twopanel`: `top` = the speck's own
maximum, `clip.min_span` 6) shows a red of 10 as white-hot. The owner saw «a big fire» in it. With
`min_span` 30 the same pictures look as faint as they are. For the weekly list: the channel's video
should keep one honest range.

## 3 Dec: two «pairs» that were one picture served twice (Duba 20:10 and Didamar 21:00)

**Found while building the app's heat-picture section.** EUMETView answered the 21:10 picture of the
Didamar box with the 21:00 picture again: the same bytes (md5 `56e7e9d2…` for 18:00 and 18:10 UTC), and
no `Warning` header saying a nearer time was used.

**All sea-finder-alone posts since 26 Nov, checked the same way** (a 24 km box at each post, both slots):
- **7 of 9: two different pictures.** These are the posts of 26, 29 and 30 Nov, Bardkhun on 1 Dec, and
  three on 2-3 Dec.
- **2 of 9: one picture twice.**
  - `20261203-1710_26.939_35.504`, the Red Sea 50 km south of Duba: 17:10 and 17:20 UTC identical.
  - `20261203-1800_26.527_56.510`, Didamar: 18:00 and 18:10 UTC identical.

**Why the finder counted them.** `seawatch` trusts a picture unless the server's `Warning` header names
another time (`_valid_time`: `actual is None` passes). It never compares a picture with the one before.
The alert video already drops a picture equal to the one before it (`twopanel.render`).

**What it means.** Both posts rest on one picture, below the bar a single picture needs (`strong`: a rise
of 15 with a glow of 4; Didamar's was 7.7). Both are most likely wrong posts.

**The fix, for the owner's yes.** A picture identical to the box's picture before it is not a new
picture: no sighting, no pair, and it should be asked again later. It changes a decision only when the
server repeats itself. To be built with a test from these two cases, with the app's section already
showing such a picture as «الخادم أعاد الصورة السابقة نفسها».

## 7 Dec, 02:30 Baghdad: «حريق في مياه الخليج الفارسي», 66 km north of Harqus (28.5174 N 49.7875 E)

**The post.** From the sea finder alone: «مرجّح», confidence 50%, «بقعة حرارية ثابتة ليلاً في صورتين».

**The pictures.** Meteosat-12 Fire Temperature at 0.25 km, 22:00-01:00 UTC, every 10 minutes.
- Within 3 km of the point the red stays at the night floor (1) in 13 of 19 pictures.
- The other 6 show 3-8, each at a different place 2.5-3 km from the point. No spot repeats.
- Clouds were moving in (GeoColour).
- Rasad's own alert video shows nothing in the thermal panel.
- NASA's long-term map: no heat here or around, no platform field. No NASA pixel that night.

**Reading.** Most likely not a fire: cloud-edge or noise specks paired by the finder. The sixth likely-wrong post from
the finder alone since 29 Nov.

**The exam of a full switch-off** (`seawatch.alerts: false`, against `main`, 1660 stored events):
- Lost, as wanted: the two Red Sea specks (29-30 Nov) and the Bardkhun post (1 Dec).
- Lost, as wanted: the doubled Hormuz post of 25 Nov 20:10.
- Lost, unknown truth: Eritrea's coast (25 Nov) and the Arabian Sea off Oman (26 Nov).
- Lost, a real fire: the burning ship of 25 Nov (posted 18:02).
- Delayed, real fires, until NASA saw them:
  - Khasab, 24 Nov: 2 h 40 min later;
  - Khasab, 27 Nov: 7 h later;
  - the 44 MW anchorage fire of 27-28 Nov: 8 h 30 min later.
- The finder alone also lifts the great sites' night blazes (Ras Tanura), which the same switch would hold.

**So.** A full switch-off costs the strait's real ship fires.

All its wrong posts came from:
- the Red Sea boxes (3);
- `gulf_north` (2);
- one repeated picture in Hormuz (Didamar 3 Dec, and Duba the same night).

Its real catches are in `hormuz_oman`.

**The narrower step, for the owner's yes.**
1. The finder's own posts stay off in the Red Sea boxes and in `gulf_north` (a per-box switch). Those sightings stay in the app.
2. A picture identical to the box's previous one is not a new picture.

Then the exam again.

## 7 Dec: what was done (the owner's «اعمل المناسب»)

- **The finder alone is quiet in the Red Sea boxes and `gulf_north`** (`seawatch.quiet_boxes`). It still posts in
  `hormuz_oman`, `gulf_south`, the Arabian Sea and at the great sites.
- **A picture sent twice is not a pair.** Fingerprints are kept per box, per time and per piece. An independent
  review found that one fingerprint per picture would still pair where two boxes overlap, which is about 3,400 km²
  off Dubai between `hormuz_oman` and `gulf_south`. A test replays it in the finder itself.
- **First sightings.** If they are switched on again, they honour the quiet seas.
- **Exam against `main`** (1660 stored events): 5 changes, all in the quiet seas.
  - Not posted:
    - the Red Sea specks of 29 and 30 Nov;
    - Bardkhun (1 Dec);
    - Eritrea's coast (25 Nov, unknown truth).
  - Delayed: the Gulf of Suez point of 24 Nov, by about 5 hours, until NOAA-21 saw it. It is most likely a
    platform flare, like the 29 Nov one.
  - Nothing changes in the strait, the southern Gulf, the Arabian Sea or at a site.
  - The exam's events end on 1 Dec. Duba, Didamar and Harqus are covered by tests.
