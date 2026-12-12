# «حريق قرب محطة كهرباء في منطقة الظهران», 12 Dec 2026 (post 1572)

The owner asked «ابحث عن هذا» about the post. Incident `20261212-1540_26.233_50.000`.

**Verdict of the check: real heat, posted late, nothing to switch off.**

**What the pictures show (Meteosat-12, two independent readings of its pictures).**
- **Rasad's night finder** (box `site_east_sa`) saw it at 15:40, 15:50 and 16:00 UTC (18:40-19:00 Baghdad).
  It had a flame glow in the short waves (`flame_glow`), which no cloud makes at night.
- **EUMETSAT's own fire product** (`mtg_fd:frp`, `python -m rasad probe`, 13:30-18:30 UTC) put symbols
  at 15:20 UTC (6.6 MW), 15:30 (5.5 MW), 15:40 (7.6 MW) and 16:00 (7.9 MW).
  - All four are at 26.232-26.233 N, between 49.999 and 50.019 E.
  - None from 13:30 to 15:10, and none from 16:10 to 17:40. Later pictures were not out yet.
- **Not the same as two satellites.** Both readings come from one satellite, so they are not two families.
- **Beginning and end.** The heat began between 15:10 and 15:20 UTC (18:10-18:20 Baghdad) and lasted
  about 40-50 minutes.
- **No NASA pass** came during the event.

**The place.** A light-industrial block of workshops, warehouses, truck yards and a scrap yard,
14 km south-west of Dhahran. It is at the south-east edge of Dammam's Second Industrial City (Esri
pictures, zoom 14-17).
- **Position.** Meteosat's pixel here is about 2-3 km east-west, so the heat can come from anywhere
  within 1-2 km of 26.233 N 50.00-50.02 E. That covers the block and the road and rail strip east of
  it. The pictures cannot pick the building.
- **No usual heat here.** NASA's long-term map (197 dates since March 2024) has no heat at the spot.
  The nearest usual heat is 3-4 km west-north-west, inside the industrial city (up to 28 of 197 dates).
- **Not that factory.** The symbols are all east of the point and 1-1.5 km south of those cells, so
  they do not come from it.
- **The power station** named in the headline is 7.8 km east. It is not the place of the heat.

**Cannot be told from space.** The cause, the building, and any damage. A clear Sentinel-2 pass may
show a burnt roof or patch (the post's before/after picture is queued).

**For the weekly list (no change made).**
1. **Posted 2 h 08 min after the heat ended** (alert at 18:08 UTC).
   - Order of `state["seawatch"]` for this box: after 15:40 the finder read nothing until 17:20.
   - It then read the newest pictures first and back-filled. 15:50 and 16:00, which completed the run
     of three, were read at about 18:05.
   - The official symbols, from 15:20, were still in the official reads' backlog (`mtg_frp` pending 28,
     time budget used up). With them, the post would have been «مؤكد» with a strength, and earlier.
2. **The headline says «قرب محطة كهرباء» for a plant 7.8 km away.** A reader may take the plant for
   the place of the fire.
