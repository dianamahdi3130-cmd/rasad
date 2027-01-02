# Rasad (رصد) · ALFAQAAR FIRMS

Fire monitor for the Gulf region. Every ~2.5 minutes it reads free satellite fire data (European
Meteosat pictures, NASA FIRMS), judges each fire, posts alerts to a Telegram channel and feeds a
phone web app. It runs unattended on GitHub Actions; a private copy of the app runs on Cloudflare.

## Working with the owner
- Reply in Arabic, in plain words. The owner is not a developer: say what changes for them.
  **Every message to the owner is in Arabic, with no exception**: answers, short progress notes
  between steps, waiting notes, questions. Never one English sentence (the owner's instruction of
  25 Nov 2026, repeated many times). Code, commits and docs stay in English.
- **No hot fixes to what is posted.** On 25 Nov 2026 ten changes went live in two days, each from one
  case; an independent review that evening found real defects in the day's three sea changes, two
  already visible in the channel, and the owner asked "how long do we keep mending, and are the fixes
  the cause?". Since then: a new rule that posts, or changes what is a new fire, first runs silent
  (app only) for days; it is replayed on kept real pictures and on the stored events; and it gets an
  independent adversarial review before the merge. A wrong or doubled post in the channel is still
  mended at once, by switching the feature off in `config.yaml` first.
- **Change nothing unless the owner asks (27 Nov 2026).** His words: «انت اتعبتني بالتعديلات وكل تعديل
  يولد اخطا».
  - **The exam (28 Nov 2026).** Every change to what is posted is run through it first: `python
    tools/exam.py compare <ref>` (`exam/README.md`). It replays the posting decision on every stored
    event, and every difference is read before the merge. Known truths go in `exam/cases.json`.
    Run `python tools/exam.py snapshot` weekly: the live memory keeps only about ten days.
  - Change nothing that decides or words what is posted unless he asks for that change.
  - Do not ask him one question per case. Keep each miss or wrong post in `docs/reviews/`, and bring
    them once a week as one short list with one plan. The first was brought on 13 Dec 2026
    (`docs/reviews/weekly_20261213.md`); the next is due on 20 Dec.
  - A wrong or doubled post is still switched off at once, and he is told in one line.
- An analysis for the owner says what the pictures show and how sure it is, and what they cannot tell.
  Look at everything first (the whole days, `s2-look`), not a few hours: three answers about Hormuz
  on 25 Nov were guesses that the next question overturned.
- Secrets live only in GitHub repository secrets: `FIRMS_MAP_KEY`, `TELEGRAM_BOT_TOKEN`,
  `TELEGRAM_CHAT_ID`, `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `RASAD_ADMIN_CODE` (the
  manager's code = the manager's own access key), `CDSE_CLIENT_ID` and `CDSE_CLIENT_SECRET` (the Hormuz radar's
  free Copernicus Data Space client, added by the owner on 12 Dec 2026) and a cron-job.org token; the optional
  repository variable `RASAD_DOMAIN` is the owner's own address for the private app. Never ask
  for their values, print them, or write them anywhere. As of 15 Nov 2026 the Cloudflare secrets
  are not added yet: the app is still the public GitHub Pages site.
- Nothing is posted to the channel from a development session (no Telegram token here, and keep
  it that way). Preview messages with `deliver(..., send=False)` or the tests.

## Map
| Path | What it is |
|---|---|
| `rasad/engine.py` | one check, `run_cycle`: collect → judge → alert → publish (`public_item` = what the app gets); `DEFAULTS` config; version constants |
| `rasad/brain.py` | incidents: `find_incident`, `add_to_incident`, `verdict_of`, `headline`, `alert_message` (channel text), `surge_note`, `Memory` (usual heat, `peak` = a place's own record) |
| `rasad/assess.py` | on top of the verdict, never against it: the kind of event (`fire` / `industrial` / `candidate`), a confidence number 0-100 with its reasons (`evidence`), seriousness, who saw it when (`sources`, `timeline`, `agreement`) |
| `rasad/archive.py` | the long-term record the app searches: events worth keeping, one small file per month (`<state>/archive/`, copied to `<site>/data/archive/` and sent to the private app) |
| `rasad/sources.py`, `rasad/wms.py` | EUMETView fire symbols (`detect_geo_layer`, `fetch_frp`), NASA FIRMS (`firms_fetch`); WMS client with time budgets, `Availability` |
| `rasad/noaafire.py` | NASA's NOAA-20/21 fire pixels from NOAA's own public files (AWS, no account), about 25 min after a day pass and 45 after a night pass instead of ~3 h through FIRMS; same pixels (99% match, `docs/reviews/noaa_files_20261116.md`), entered as FIRMS rows of the same source; a later FIRMS copy is its twin (`Twins`), never a second sighting. On in `config.yaml` (`noaa.enabled`), off in `DEFAULTS` (tests) |
| `rasad/geocollect.py` | which European pictures each check reads (never-read first, then settled second reads). Meteosat-12's fire symbols come out 20-26 minutes after their time (measured 2 Jan 2027, `rasad/latency.py`), so a product is asked for once before its sixteen tiles, and `new_picture_out` (in `sea-ready`, asked by the loop) starts a check as soon as one is out |
| `rasad/seawatch.py`, `rasad/daywatch.py` | Rasad's own sea finder (night, can alert): reads the Fire Temperature picture at **0.25 km per pixel in tiles** over ten sea boxes, red = 3.8 micron, green/blue = flame glow; since 25 Nov 2026 also ten boxes over the great energy sites on land (`"land": True`, switched by `seawatch.sites`, `live_boxes`); and the experimental day finder (first light to last light, sun above −6°, its two boxes at 0.5 km; never alerts alone) |
| `rasad/daysteady.py` | by day, a place at sea that stays clearly hotter than the sea around it in 4 pictures in a row (40 min), not warmer at 10.5 micron (sun-warmed land is), not a platform, not usual heat (atlas), not steady on 2 earlier days (`state["sea_day_steady_days"]`). Its rows join the day finder's (`mtg_day_spot`): shown in the app, never posted alone. Replayed 18-21 Nov 2026: what it finds at sea are flares (Zakum, Das Island, a new site off the UAE); the 20 Nov Muscat spot did not show at 3.8 micron |
| `rasad/earlyalerts.py`, `preliminary.py`, `earlyclip.py` | the first sea sighting from one picture («رصد حراري أولي»): posted at once only when unmistakable (`strong`), shown in the app otherwise; its own short video |
| `rasad/pictureworker.py`, `thermal_history.py` | background fetching of the finders' pictures (tiles) into `.rasad-pictures/`; "heat seen here before" for the sea finder |
| `rasad/clip.py`, `twopanel.py`, `mediaqueue.py` | the thermal clips, rendered by a separate media worker; pictures read and judged over 40 km, shown twice as near, centred on the fire (`clip.view_zoom`, the owner's wish of 22 Nov 2026); each picture carries its own reading, and the held last picture says «أعلى شدة» with the highest reading of the video's time when the last one is lower (`twopanel._hold_peak`; the Jafurah video of 25 Nov 2026 ended on «9.4 MW» for a 64 MW event) |
| `rasad/s2.py`, `rasad/satpic.py` | Sentinel-2 reader (same engine as `web/imagery.js`, numpy) and the before/after pictures for the channel: under an alert when a clear pass comes, and for the watched places of `config.yaml` → `watch.places` when a new clear pass shows a patch of change (queue, worker, picture, captions) |
| `rasad/patterns.py` | heat patterns («أنماط الحرارة»), **silent for now**: a label for heat on land at or near energy sites that describes the heat, never its cause: «حرارة جديدة مستمرة», «اشتداد في موقع حرارة معتاد», «حرارة واسعة الانتشار» (many pixels over km in one NASA pass, against the place's own usual footprint), «حرارة قصيرة أو متقطعة», «حرارة في منطقة نشطة», «حرارة دون نمط واضح», «انعكاس محتمل في محطة شمسية», and the tag «عدة مواقع في وقت متقارب». Facts kept when an incident is made (`quiet_days`, `usual_px`, `solar_km`, `geo_read_at_pass`, `onset_known`) and per NASA pass (`inc["passes"]`, NOAA's oil/gas tag `pa`); shown in the app as the neutral reasons line «النمط: …» and `inc["pattern"]`. Design, replay and the next steps: `docs/plans/heat_patterns.md` |
| `rasad/data/heat_atlas.json.gz`, `tools/heat_atlas.py` | the long-term map of usual heat: per ~500 m cell, on how many of 197 sampled dates (Mar 2024 - Nov 2026) NOAA-20/21 saw heat there; rebuilt by `python tools/heat_atlas.py` (range reads of NOAA's public files, ~10 min). Read by `patterns.signals_of`; between rebuilds Rasad's own record `state["spots"]` learns new flares near energy sites |
| `rasad/onset.py` | when the heat really began on land, **silent (the app only) since 2 Dec 2026**: a queue of its own below every video (`mediaqueue.request_onset` by the scanner for important heat on land of the last 2 days, `process_onset_one` by the media worker only when no video is due, `consume_onsets` by the scanner). The walk goes back from the first sighting one Fire Temperature picture at a time (0.25 km, 24 km square) and keeps the earliest picture of the unbroken run of strong heat at the spot (red above max(110, the land's median + 70) within 4 km, the land from global-land-mask so that the sea of a coastal plant's box does not lower the day's bar; three pictures without it end the run; at most 8 hours). A walk cut short by its 60 s or by the server, or whose start a missing picture may hide, says «على الأقل»; a cut walk is resumed (at most 6 tries), and a video asked for during a walk takes the worker back at once. The app shows «ظاهرة في صور القمر الأوروبي منذ …، قبل أول رصد بـ…» under the facts (`onset_text`). Land only: at the coast the day's median can sit at the sea's. Replayed on the kept pictures of Ghawar, 28-29 Nov: HGOSP 3 from 05:40 Baghdad (first sighting 12:30), 25.42 N 13 minutes early, seven other sites nothing earlier. Posts do not use it until the owner says so |
| `rasad/smoke.py` | smoke as a second witness, **silent for now**: by day, a streak in the 500 m visible pictures counts only when new, anchored at the heat, one-directional in 3+ pictures and not cold. Recorded on the incident for the app; never posted, never part of a verdict |
| `rasad/radar.py` | «رادار هرمز», **the app only, never posted** (the owner's yes of 12 Dec 2026, after a radar picture of two ships said to be hit). Sentinel-1C/1D pass over the strait every day or two near 02:15 and 14:15 UTC and are published 1-4 hours later (measured: 0.8-3.5 h). A worker beside the checks (`radar-worker`, every 20 minutes, quiet without the keys) asks the Copernicus Data Space for passes over `HORMUZ` (55.8-57.0 E, 25.9-26.95 N; catalog and OData publication dates), fetches the picture through the Sentinel Hub Process API (EPSG:3857, 20 m, tiles of 2000 px; both polarisations) and finds the ships in VV: bright spots 12 dB over the water of the kilometre around them (`around`: a long ship fills a 200 m block) and over -8 dB, away from land (bright over a kilometre, or the 1 km mask, grown 400 m). Its memory is `<state>/radar.json` (passes and their ships: a spot seen in the same place before is told as maybe a platform, a rock or an anchored ship, `seen_before`); a pass the server refuses three times is left. Up to 60 ships a pass get a 10 m close-up of 1.6 km (`close_ups`, new ships and the longest first). Since 13 Dec 2026 (`RENDER` 3; the owner's «احترافية مثل صورة المنشور») every file for the app is grey, as radar pictures are published (`grey`: VV from -24 dB black to +6 dB white, power 1.4, data from 2, 0 = none): the whole strait at 40 m, the close-ups, and for the newest two passes the picture at its own 20 m in squares of 1024 px (`pieces`, `drop_pieces`, about 8 MB a pass); the app colours them itself (`web/radar.js`). A pass made the older way is made again once (`RENDER`); one older than the 48 h look-back keeps its colour files and is shown as it is. Files for the app go to `.rasad-radar/` and the check copies them into `<site>/radar/` (`publish_files`). The radar sees no fire, no smoke and no name: nothing says a ship was hit. First real pass: 12 Dec 2026 14:16 UTC, 86 targets, both ships of the picture the owner sent found. `python -m rasad radar --start .. --end ..` by hand (the probe workflow has the keys). Plan and next steps: `docs/plans/hormuz_radar.md` |
| `rasad/flares.py` | a plant's flare far busier than usual, **silent**: Meteosat-12 symbol in 8+ of the last 3 hours' pictures with 3+ readings at least twice the usual and 5 MW above it. Kept apart from incidents, sent in `meta.flare_activity`, shown in the app as «نشاط حراري أعلى من المعتاد (تجريبي)» with its own thermal video (made by the media worker: `ask_videos`/`take_videos`); never posted. Reviewed nights are replayed once from `rasad/reviews/flares_*.json` |
| `rasad/notify.py`, `rasad/updates.py` | Telegram sending (HTML, replies under the first post); intensity updates |
| `rasad/follow.py` | **silent since 25 Nov 2026** (`follow.post: false`, see `docs/plans/sea_fire_identity.md`). A posted fire at sea followed after the finders lose it: each check reads the newest picture around its last sighting, the warmest spot of open sea within the distance a hull drifts since then (3 km + 3 km/h, at most 20); three pictures in a row (each within 3 km of the one before, the run no faster than a hull drifts, the 3.8 micron red ahead of both short waves by `red_margin` 2.5: sunlit clouds and glint are as bright in the short waves) go out once as a reply «ما زالت الحرارة ظاهرة قرب موضع هذا الحريق» with how far from the last sighting. Replayed: the Hormuz fire of 25 Nov told at 09:20 Baghdad time; four fireless seas on 22 and 25 Nov, nothing. Never an incident, never a verdict, never a cause. `python -m rasad follow --lat .. --lon .. --seen .. --end ..` replays it. On in `config.yaml`, off in `DEFAULTS` |
| `rasad/chains.py` | one fire at sea, one marker, **the app only** (since 25 Nov 2026, phase 1 of `docs/plans/sea_fire_identity.md`): at publish time it adds `chain` and `path` to the app's items of fires at sea and never touches an incident, a verdict or a post. The same fire = the older record seen at most an hour before within 5 km, or both in the same picture within 5 km (`chain.root`, `n`, `since`); another fire = the same picture further apart, or beyond a hull's drift (nothing written); not settled = a longer gap within drifting distance (`chain.maybe`, said as «غير محسوم»). Sightings are a record's own, where its heat was followed to (`follow.track`), and tracks read by hand from the real pictures (`rasad/reviews/sea_track_*.json`). In the app: `chainView` (one marker where the heat is now, older records of the fire keep a small dot with their time), `drawTrails` (solid path, dashed unsettled tie), `chainHTML` (the line on the card and the details). **The channel: one ship, one thread, silent** (`chains.thread_post` false; the owner's rules of 28 Nov 2026). At each first post at sea, `chains.decide` records in `inc["thread"]` and `state["thread_log"]` what the alert would be:
- a reply «ما زالت النار مشتعلة» (`same`): the older posted fire's heat seen in 3+ pictures of the hour before, within 5 km; or a second peak of the same picture within 2.5 km, or on its east-west line within 4.5 km (`streak_km`, `streak_lat_km`: one strong fire is drawn as a streak);
- a reply «عادت الحرارة قرب موضع هذا الحريق» with «❔ غير محسوم…» (`maybe`): within drifting distance (5 km + 3 km/h, at most 20) after a gap of at most 24 h (`reply_hours`);
- a plain post: two fires at once beyond those distances, further away, or later.

A reply adds «⚠️ اشتدت النار فجأة…» when the new heat is 1.8 times and 3 MW over the older's strongest (`surge_*`).

The acting side is built and off. `chains.form` makes the engine send `reply_message` with `reply_to`; the record gets `thread_of`; `reading.due` gives a reply no reading of its own and makes its thread wait while it burns (`tests/test_one_thread.py`).

On the exam (`compare --threads`), replies change only six alerts in ten days, all repeats of the two ships off Khasab. With the two sea rules on as well, all five known cases pass (`docs/plans/sea_fire_identity.md`). |
| `rasad/reading.py` | «قراءة رصد»: once a posted event has run its course (quiet an hour, or burning 6 hours) one reply under its post and a section of its page in the app: duration and stretches, strength and its shape, smoke, the spot in NASA's long-term map, how far heat at sea moved, an earlier fire close by, and what the facts look like at a plant («يشبه حرقاً طارئاً للغاز…» / «يشبه حريقاً…»); never a cause (`FORBIDDEN`). On in `config.yaml`, off in `DEFAULTS` (tests) |
| `rasad/geodb.py` | facilities and places from OpenStreetMap (Overpass, Nominatim). `FACILITY_QUERY` is what the map is asked for (also industrial land named or operated as an oil or gas site: `OIL_NAMES`); bump `GEO_VERSION` when it changes, the map is then built again in the background, part by part (`build_geodata`: each part of a tile saved at once, a part that fails twice asked as its four quarters, a server's 'runtime error' is a failure; the public servers took 40-80 s per request on 16 Nov 2026). `python -m rasad osm-near --lat .. --lon ..` shows what the open map holds at a place and what the facility map takes of it. Facilities kept by hand in `config.yaml` → `geodata.extra_facilities` count at once (`extra_facilities`); `geodata.names` gives the right name and country of a place the map names wrongly or in English (`site_names`: Shaybah Refinery → «حقل شيبة»), and an event within 3 km is then told by it («في حقل شيبة (السعودية)», not by the nearest town). Since `GEO_VERSION` 4 the open map's oil and gas wells and pipelines are kept too, in their own file `geo/field.json` (`FIELD_QUERY`, asked in 2-degree boxes, a box given up after 6 failures; water pipes left out) and told in a post («🛢 في الخريطة المفتوحة: …», `geo.field_near`, `inc["field"]`); they are never facilities and decide nothing |
| `rasad/backfill.py`, `repairs.py`, `acquisitions.py` | recovery of missed past slots; reviewed one-off corrections; grouping pixels of one pass |
| `rasad/main.py` | CLI: `cycle`, `media-worker`, `picture-worker`, `satpic-worker`, `satpic` (the picture for any place by hand), `maintain-geo`, `cloud-publish`; diagnosis: `probe`, `pictures`, `seascan`, `hotspots`, `reclip`, `grab` (keep a night's pictures), `follow` (replay following a sea fire), `s2-look` (every Sentinel-2 pass over a place: glowing spots, bright objects on the water, a picture of each; it showed the burning hull at the shore off Khasab, `docs/reviews/hormuz_one_source_20261125.md`), `layers`, `gibs-layers`, `imagery-check` (the app's imagery engine on the real archives: `tools/imagery_check.js`) |
| `web/index.html` | the app: one page, styles and main script (Arabic RTL, Leaflet 1.9.4), rebuilt on 15 Nov 2026 as a map-first platform; four sections in the top bar (`#secNav`: «الحرائق», «صور الأقمار» since 22 Nov, «الصور الحرارية» since 3 Dec and «رادار هرمز» since 13 Dec, keys 1-4, `setSection`), a distance scale and the pointer's coordinates on the map. The map fills the window; one panel (docked beside it from 760 px, a bottom sheet with peek/half/full on phones) holds the tabs الأحداث / المؤشرات / الأرشيف / مواقعي / المصادر and an incident's details (confidence dial, reasons, who saw it, strength chart, printable «تقرير الحدث»); a time slider; backgrounds: map, satellite (Esri World Imagery to zoom 19; where it has no closer tile it says so to `?blankTile=false` and the tile is filled from the zoom above, enlarged: `satLayer`, `tileFrom`; before, Samtah showed grey «Map data not yet available»; «صور الأقمار» opens on it and gives the plain map back on leaving, unless another background was chosen: `setSection`, `S.baseBack`), NASA's daily picture and its false-colour and night pictures (`NASA_VIEWS`, GIBS tiles); the sign-in screen and the manager's panel (`RasadAccess`). `web/sw.js` holds the cache name. Since 12 Dec 2026 (the owner's «الاثنين معا ويمكن للمستخدم التبديل»):
  - **Two designs**, switched in the tools menu («التصميم») and kept in `firms-ui.skin`: «غرفة العمليات» (`data-skin="ops"`: navy and sky blue, a fine grid, a frame over the map with the centre's coordinates, `hudCoords`) and «الفخامة الذهبية» (`gold`: black and champagne gold, hairlines, Reem Kufi titles, Cormorant numbers). Each has a dark and a light set of colours («الألوان»: داكن, the default; فاتح; حسب الجهاز = `data-theme="auto"`). Both are stamped on `<html>` by the head's own script before the first paint (`setSkin`, `setTheme`, `paintMeta`). The verdict colours keep their meaning in both; `--heat` marks heat.
  - **Each section on its own.** On a phone the sections are a bar at the bottom (`#secNav`, fixed; nothing in `#topbar` may make a containing block for it, e.g. no backdrop-filter there), each with its own title in the bar at the top (`.sect`), and the sheet sits above that bar (`--navb`). On a wide screen they stay in the top bar.
  - **The search at the top**, always shown, answers in the section it is in (`renderSuggest`, `findPlaces`, `goPlace`, `openPlace`). In «الحرائق»: events, my places, coordinates, and any place by name, the map goes there. In «صور الأقمار» the search only takes the map there (coordinates, a place found, a saved place or an event), and the place is then chosen on the map: a tap, a drawn area, or the place the workspace offers (the owner, 13 Dec 2026: «يجب اظهار فقط الخريطة لاحدد المكان»). In «الصور الحرارية» typed coordinates open the place's pictures (Enter) or take the map there; names found offer both. A name is asked of OpenStreetMap only when the search is sent (its rules forbid asking at every letter).
  - **No pin.** Going to a place puts no pin, arrow or card on the map (the owner, 11 Dec 2026); one ring fades out (`flashPoint`)
  - **«رادار هرمز»** has been a section of its own since 13 Dec 2026 (`web/radar.js`; before, a switch in the layers menu). On phones the small windows open over the sheet (`.pop` z-index 35) |
| `web/imagery.js`, `web/beforeafter.js` | the satellite-imagery browser («صور الأقمار · قبل وبعد»): Sentinel-2 pictures (10 m) of any place read in the phone itself (engine, no page code) and its screen, with Landsat 8/9 (30 m, from Microsoft's Planetary Computer, signed by a free token) as extra dates. The place is chosen on the map (a point, a drawn rectangle up to 80 km, or «صوّر ما أراه»); a date strip with clear/partly/cloudy marks; one picture, split, blink or side by side; band views (natural, short-wave, false colour, fire) and the NBR/NDVI indices; the change layer, the «أثر احتراق محتمل» layer (dNBR classes), hot points, a point inspector, area measuring; a report as an image or a printed page; a film that is the screen itself (`drawPanes`, shared with `paint`: the display mode, zoom and pan, layer, rings), 1920 points wide from a wide screen, 1080 from a phone (`filmSize`, `filmPlan(mode)`), and recorded with its long side 1920 pixels at least (`filmSizeOf`, `px` pixels to a point): Telegram offers its «1080» quality only from there, and sent the 1080 × 1080 square at 480 (the owner, 12 Dec 2026). The place is chosen in the section's workspace in the panel beside the map (`#baHome`: a tap on the map opens its pictures). Since 24 Nov: marks (`v.notes`, a thin rectangle or an arrow in a chosen colour, kept in lat/lon, drawn by `drawNote` on screen, film and photo), the place's ticks can be hidden (`v.ticks`), the area moves with the edge arrows or a drag past the edge (`moveArea`, same dates), and «تفاصيل عالية الدقة» (`BA.hires`) opens the spot on the app's satellite map at zoom 18 (Esri, about 0.5 m, undated). The film carries the name the owner types (`v.filmTitle`), no satellite line, English labels («BEFORE · 20 NOV 2026», `dateEn`) and smooth enlargement of lightly sharpened pictures (`sharpened`, also in the photo); the Copernicus credit stays, as its licence asks. Since 11 Dec 2026 a second film template, the owner's of 10-12 Dec («صورة عالية الدقة ثم صورة القمر»): the older high-detail picture of the place whole first (Esri World Imagery for the part in view, `refTiles`, `viewWindow`, `refImage`; where the map has no closer picture it answers «not found» to `?blankTile=false`, Samtah: nothing past zoom 18, and the next zoom out is taken), then the dates the owner picks in the film's form (up to 6; `filmScenes`, `filmPictures`, one brightness range over all), oldest first, by a thin divider or a fade; a blink between the newest and the one before it, a second a picture, only when two dates or more are chosen (never between the reference and one date: the owner, 12 Dec 2026); the marks only on the newest, drawn in with a soft glow and one pulse as soon as it is whole, before the blink, and shown on the newest's turns of the blink (`filmMarks`, a thin rectangle or its corners; the owner of 12 Dec 2026: they came too late); the channel's logo drifting over the picture (`web/logo-tile.png`, `logoPattern`). Its settings, kept for the next film (`FILM_LOOK`, `filmLook`, `KEYS.film`): the layout (`filmFrame`: «لوحة جانبية» 1920 × 1080 with the picture 1080 high and a panel of the title, coordinates, the picture's name, its date big and the film's steps; «صورة كاملة عريضة» with a date tag and a lower band; «مربع» drawn in 1080 × 1080 points and recorded at 1920 × 1920, `filmFrame(..).px`, `filmCanvas`; for a film 1920 pixels across the high-detail picture is asked one zoom closer when the usual tiles would be enlarged more than a third, `refTiles(.., need)`, `filmNeed`, and the usual tiles once more if those do not come in time), the move, the speed, the mark, and each word on or off (date, title, coordinates, steps, north arrow, distance bar, blink, logo); the credit the licences ask for always stays, small (`drawRefFilm`, `refSteps`, `filmPlan("ref", n, o)`), at the foot on the left (the owner did not want it at the bottom right, 13 Dec 2026). Since 13 Dec 2026 (the owner's «القالب يكون مثل هذا», after the films of the Jeddah port and Farasan): with marks, a moment on the view, then the camera goes in to them on the high-detail picture until they take about a third of it, they draw themselves there with one pulse, and it comes back out with a close-up of them in a corner joined to them by a line (`refSteps` with `o.zoomIn`: push, refmark, refhold, pull; `zoomIn`, `camAt`, `insetOf`; a closer picture of their place, `closeWindow` (three times the close view), `refClose`, laid with soft edges from early in the move, `feathered`; never a map pixel enlarged more than 3.5 times: Farasan has nothing finer than 1.1 m); the channel's name «ALFAQAAR313 | GEOINT» (`filmBrand`); switches `push`, `inset`, `brand`. Since 14 Dec 2026 the close-up shows «الحديثة» at first (`insetPic` "sat": the satellite picture of the date on screen, the first date while the high-detail picture is still on, coming in and blinking with the film, a tag with its date, lightly sharpened at its size: `insetPicture`, `unsharp`; never enlarged more than 1.5 times as much as the film's own picture) or «المرجعية» ("ref", the high-detail picture). The owner asked for full detail when enlarged: 10 m pictures cannot give it, and he was told so. Marks are thin on the screen and in every film (`drawNote`). Since 14 Dec 2026 (the owner's «لو حددت اكثر من مربع يجب اظهار صورة مقربة للمحددات») two marks or more get a close-up each, four at most (`push.insets`, `markBox`), a little smaller (260, then 232 points), each in the free corner nearest its mark and clear of all of them, joined to its own mark; marks too far apart for the camera to go in to all of them leave it still (`push.still`: no move in) and the close-ups come with the first date. A mark may carry a few words beside it, typed before it is drawn (`note.label`, `noteLabel`). Since 2 Jan 2027 a mark can also be a circle (`note.kind "circle"`, `isBox`) and is put on the high-detail picture as well as on the satellite's (`v.refOn`, `loadRef`; the film's form has «حدّد المكان على الصورة المرجعية»): on 10 m pictures the owner's marks landed beside the place. A film of a view already zoomed in opens on the surroundings and goes in to it (`openView`, `refWide`). The look: surroundings dimmed while the marks are drawn (`spotlight`), sizes by the marks (`markSizes`), facts in the panel (`filmFacts`), each with its switch. The name typed for a film becomes the place's name first in «فتحتها مؤخراً» (`rememberName`, the owner of 14 Dec 2026). Nothing on the server. Design and limits: `docs/plans/before-after.md` |
| `web/radar.js` | «رادار هرمز», the app's fourth section (route `#rd`, key 4; the owner's «رادار هرمز يجب ان يكون بقسم جديد مع ميزة تصدير الصورة», 13 Dec 2026), **the app only**. The newest pass laid on the map in two looks, «ملونة» (navy sea, steel and sand land, gold and white ships: `RAMP`, `lutOf`) or «أبيض وأسود» as published, painted here from the server's grey files on canvases (`paint`, `overlayOf`; 0 and 1 clear): the whole strait at 40 m, its 20 m pieces from zoom 11 (`PIECE_ZOOM`, at most 12 kept), the ships' 10 m close-ups from zoom 13. The fires leave the map while it is open. Its workspace `#rdHome` in the panel: the pass (older/newer, the list), the look, «تصدير الصورة», the longest new targets with their close-ups, and «كيف أعرف إن كانت السفينة تحترق؟». A tap on a ring opens the ship's card at the top of the panel (a card over the map did not fit above a phone's sheet): its close-up with a north mark and a 500 m bar, its length, «قد يكون منصة أو صخرة أو سفينة راسية» when seen in the same place before, «أضف إلى الصورة المصدّرة» (up to four), «الصور الحرارية هنا» (two hours before the pass to one after) and «صور الأقمار هنا», where fire and smoke are seen: the radar sees neither. **The exported picture** (`makePicture`), in the look of the radar picture the owner sent on 12 Dec 2026: the map's view (not under the panel or the sheet: `viewArea`) widened to 1920 × 1080 or 1920 × 1920 (`areaFor`), the 20 m pieces when the view is close (under 30 m a pixel), the owner's title (default «مضيق هرمز», on the right when Arabic) and the English date line («12 DEC 2026 · 17:16 UTC+3»), a frame on each chosen ship (else the two longest new ones in view: `pickShips`) joined by a line to its enlarged 10 m close-up (`placeInsets`: inside, clear of the title, of each other and of the frames; `linkBetween`; lightly sharpened), optional lengths, the north and a distance bar, the channel's logo where it covers nothing (`drawLogo`), soft bands at the head and foot, and always the credit «Contains modified Copernicus Sentinel data» the licence asks for; JPEG, saved or shared through the page's `presentPicture`. Never a cause word; its buttons say `data-act`, never `data-id` |
| `web/thermal.js` | «الصور الحرارية», the app's third section (route `#th`, the owner's wish of 3 Dec 2026): Meteosat-12's Fire Temperature and GeoColour pictures read in the phone itself from EUMETView (it answers pages with `Access-Control-Allow-Origin: *`), for a place tapped on the map or found with the app's search at the top (`TH.open`, `TH.show`; since 12 Dec 2026 its workspace `#thHome` is in the panel, as the satellite pictures' is), a square or a circle drawn on it (a drag, or two taps; «خريطة تفصيلية» switches to the app's satellite map; the shape is drawn red on both pictures and the video, the view fitted to it: `fitShape`, route tokens `q=<half h>x<half w>` and `r=<km>`), or an event (a dot on the map, the section's list, the incident's «🎞 فيديو حراري»). A time bar of the 10-minute pictures («ساعة أبكر/أحدث», a typed Baghdad time; at most 12 hours in hand), the circle by the alert video's own speck rule (`findSpeck`) or put by hand (the view then stays), ×1-×3, colours «مثل القناة» or «القوة الحقيقية» (`SPAN`: a faint speck stays faint), and a video in the alert's template (`rasad/twopanel.py`: 1920×1080, the same layout, rings, timeline and «أول رصد») recorded with MediaRecorder (MP4 where the phone can). A picture the server repeats is shown as a repeat, never as a picture. Since 14 Dec 2026 «فيديو المسار» (the owner's template of the burning tanker ACERS off Musandam): the heat followed picture by picture from where the circle is on it, both ways (`trackPath`, `heatNear`: the hottest pixel near its last place, weighed by distance so that a stronger flare further away does not take it over, 12 km a picture and up to 36 after missing ones; with a square drawn round the whole path, from the strongest heat inside it, `strongestHeat`, `pathAnchors`). The area of the path with room round it, the same on both panels (`pathExtent`, kept on the pictures read): the heat with the coastline over it (Esri's grey map, sea and land two flat greys; its sea names and land borders cleaned away, `coastLine`) and Esri's satellite map, tiles laid in plain lat/lon (`tileCanvas`). «مربع» 1920 × 1920 or «عريض» 1920 × 1080 (`PATH_LAYOUTS`); the place's name in English and in Arabic in the middle at the top, no distance line; a ship's photo the owner gives, cut to the card's shape (`photoCrop`), with its name at the head of the path on the map (`shipCard`) and its source in small letters at the foot; the channel's mark «Alfaqaar313» in the middle at 62% (`channelBadge`, Montserrat). Settings, names and the ship kept in the phone (`firms-th-path`, `firms-th-ship`). Nothing on the server. Its buttons say `data-ev`/`data-act`, never `data-id` (the page opens any `data-id` as an incident) |
| `worker/src/index.js`, `web/access.js` | private app on Cloudflare (Worker `rasad` + Durable Object `Hub`): one **access key per subscriber** tied to one device (a key pair the browser cannot export; the device proves itself every 15 minutes), validity period, forced sign-out, device-change requests, the manager's panel API, data/clips/archive/tool files only for an active subscription, ingest. `access.js` (`RasadAccess`) is the page's only way to the door. Design, API table and limits: `docs/plans/access-keys.md`; the owner's steps: `docs/private-app-setup.md` |
| `scripts/loop.sh`, `scripts/branches.sh` | the ~5.5-hour watching loop; saving to the data branches |
| `.github/workflows/` | `rasad.yml` monitor, `probe.yml` diagnosis on real data (can be started by hand on any branch: it then follows that branch's `tools/probe-request.json`), `deploy-worker.yml` private app, `tests.yml` every test on pull requests and work branches |
| `config.yaml` | regions and alert rules (Arabic comments); defaults are in `engine.DEFAULTS` |
| `tools/exam.py`, `exam/` | the exam: what any version would post, replayed on the stored real events (`exam/events/`, snapshots of the live memory) and the known cases (`exam/cases.json`); `compare <ref>` lists every event whose decision changes. Level 1 keeps each event's facts as stored; levels 2 (sightings as a stream) and 3 (kept pictures) are to come (`exam/README.md`) |
| `docs/` | `reviews/` checked cases; `plans/` agreed designs (start with `plans/before-after.md`; the open one for fires at sea is `plans/sea_fire_identity.md`) |

Big files: read by line range or grep, never whole: `web/index.html` (260 KB), `web/beforeafter.js`
(180 KB), `web/imagery.js` (76 KB), `engine.py` (61 KB), `worker/src/index.js` (45 KB), `brain.py`,
`seawatch.py`, `twopanel.py` (≈35 KB each). App functions to grep in `index.html`: `boot`,
`startApp`, `load`, `render`, `cardHTML`, `drawMarkers`, `route`/`setRoute`, `setTab`, `sheetTo`,
`showFocus`, `openDetail`/`detailHTML`, `reportHTML`, `dashStats`, `timelineView`, `archiveFilter`,
`drawWatch`, `showGate`/`signIn`/`lock`, `openAdmin`/`renderAdmin`, `loadTools`, `presentPicture`;
in `beforeafter.js`: `BA.go`/`BA.route`, `BA.here`/`BA.draw`/`BA.startPick` (the place from the
map), `openViewer`, `loadPair`, `refresh`, `picture`, `paint`, `renderStrip`, `renderReport`,
`printReport`, `reportModel`, `renderShot` (picture), `filmPlan`/`takeFilm` (video), `BA.open`/`BA.show` (from the app's search at the top; no pin);
in `imagery.js`: `listPasses`, `assessPass`, `loadScene`, `loadBands`, `sampleBand`, `changeOf`,
`hotSpots`, `comboImage`, `indexOf`, `burnOf`, `inspect`.

## Commands
- Tests, all must pass: `python -m pytest -q` (~10 s; `pip install pytest` once if missing) and
  `for f in tests/*.js; do node "$f"; done` (~75 s; the imagery screen's file alone takes ~50 s).
  GitHub runs them too on every pull request.
- The JS tests use a made-up Sentinel-2 archive (`tests/support/archive.js`): no network.
- A check without posting: `python -m rasad --state /tmp/st --site /tmp/si cycle --no-send`
  (needs network to EUMETView/NASA; often blocked in a development session).
- Real-data diagnosis when the network is blocked: the probe workflow (skill `rasad-sources`).
- Health of the live monitor: skill `rasad-live-check` (`python3 .claude/skills/rasad-live-check/check.py`).

## How it runs (do not break it)
- `rasad.yml` runs `scripts/loop.sh` for ~5.5 hours: a check every 150 s plus a media worker, a
  satellite-picture worker (it also runs the silent smoke checks), the Hormuz radar worker (every 20 minutes, the app only;
  started only with its keys; `.rasad-radar/`, copied into the site by the check) and a facility-map worker. Workers only write staging files
  (`.rasad-media/`, `.rasad-satpic/`, `.rasad-smoke/`); the check alone posts and owns the incidents. The check and the picture worker read the same European server: while a check reads the official fire products it says so (`util.official_reads`) and the worker waits, and the sea finder takes at most 45 s of a check (measured live on 15 Nov 2026: without both, the official reads fell 40 minutes behind and checks took two minutes). Between checks the loop starts the next one at once, once per reason, when a video a post waits
  for is made (`.rasad-media/awaited`, written by the check) or a night picture of the priority seas
  is out and unread (`sea-ready`, one tiny request every 30 s): on 22 Nov 2026 a first sighting's
  video was ready 19 s after its post and went out 2.5 minutes later. cron-job.org starts the workflow every 10 minutes so the next run is
  always queued. `cancel-in-progress: false`: a check is never cut in half (an alert could go twice).
- A push to `main` touching `web/`, `rasad/`, `scripts/`, `config.yaml`, `requirements.txt` or
  `rasad.yml` makes the loop stop after its current check and the queued run start with the new
  code. So `main` must only receive tested code, in as few pushes as possible.
- A push to `main` touching `worker/` or `web/` redeploys the private app (`deploy-worker.yml`). A real
  deploy moves the tag `private-app-deployed`; a watching loop that still publishes on GitHub stops
  when it moves (`scripts/loop.sh`), so the next run finds the private app and sends to it within
  minutes of the owner's first deploy. The sealed memory's key and the ingest key come from the
  Cloudflare API token: changing that token starts the memory afresh (the owner is told not to).
- Data branches, written only by `scripts/branches.sh` as `rasad-bot`, never by hand:
  `state` (memory: `state.json`, `incidents.json`, `memory.json`, `geo/`), `live` (the app's
  `data/meta.json`, `data/incidents.json`), `gh-pages` (public app), `probe` (diagnosis results).
  Once the private app is live, `state` holds only the sealed `state.enc` and `live`/`gh-pages` close.

## Rules that must keep holding
- One fire = one incident record; ids unique (`tests/test_no_duplicates.py`). A fire at sea can move:
  a sighting within 3 km of the fire's own sighting of the last hour continues it, however far from
  where it began (`brain._track_km`; Hormuz, 23-24 Nov 2026: a burning ship drifted 10 km in 5.5 hours
  and was posted a second time once past 6 km). And one fire is in one place at a time: a sea finder
  spot of the same picture more than 2.5 km from the fire's own spot is another fire, however close
  (`brain._elsewhere_same_picture`: two ships hit near each other within the hour are two fires).
  **A fire moving at a ship's speed, in silent trial since 14 Dec 2026.** The tanker ACERS went south at
  8-9 knots and was posted three times (a step of 3.03 km, and 6.41 km across a picture the finder missed).
  - `incidents.sea_track_kmh` widens the reach from the fire's latest sighting of the hour: 3 km + kmh × the gap,
    the real distance deciding between fires, and only in open water at both ends (`rules["open_water"]`, the
    check's `open_sea`). `0` in `config.yaml`: the channel keeps the plain 3 km.
  - `incidents.sea_track_trial_kmh` (30) asks it of every sea sighting in open water (`brain.track_trial`). A new fire
    it would continue an earlier one keeps the answer (`inc["track_trial"]`, shown in the app as «🧪 تجربة صامتة
    (حريق يتحرك بسرعة سفينة)»); that, and a sighting it would give to another fire than the live rule did (`swap`),
    go once in `state["track_trial_log"]`, posted or not from `alerted_at`, with `together`: in how many pictures
    both fires were seen (then they were two ships, and the rule would have mixed them up).
  - Replayed on every stored sea sighting of 21 Nov - 14 Dec: ACERS 3 posts → 1, Khasab 24 Nov 2 → 1, and one
    Arabian Sea pair; no fire split. Not settled: a picture's spots must be matched nearest first before it posts.
    A typo in either speed counts as 0 (`brain.speed_kmh`); usual heat keeps its 2 km merge.
  - It goes live only after the log is read against the channel, an independent review and the owner's yes
    (`docs/reviews/hormuz_moving_tanker_20261214.md`).
- Verdicts: «مؤكد» = two satellite families, or three consecutive pictures; «مرجّح» = two
  consecutive pictures or a clear NASA detection; «يحتاج تأكيداً» = one sighting. The sea finder
  alone is at most «مرجّح». The day finder never alerts on its own. One faint NASA pixel at night
  at sea (under 2 MW) waits for a second look (unmapped platforms flare like that).
- The confidence number (`assess.py`) lives inside its verdict's band («مؤكد» 75-99, «مرجّح» 50-74,
  «يحتاج تأكيداً» under 50) and never says a cause. Smoke seen adds 5 inside the band; flare markers are not counted.
  At a plant («حرارة غير معتادة») the heat itself is certain, so the number says how far outside the
  plant's habits it is (40-90) under its own label «الثقة بأنه خارج المعتاد» (`confidence_label`).
- Picture layers are asked for at 0.25 km per pixel (never coarser than 0.3): the server answers a
  coarser request from a blurred copy one picture behind, and small fires vanish in it
  (`docs/reviews/hormuz_ras_al_khaimah_20261114.md`). The sea finder's numbers were tuned on real
  nights kept as cuts in `tests/fixtures/sea_*.npz` (`tests/test_sea_real_nights.py`): change a
  threshold only with those tests and a replay of whole nights (skill `rasad-sources`: `grab`).
- A plant's usual flare is posted as «حرارة غير معتادة» only when a reading beats twice the
  plant's own habit: the second-highest day of the month, today left out (`Memory.habit`,
  `memory.unusual_record_ratio`), so that neither one earlier spike nor a fire growing through the
  day or over several days silences the plant. One episode is posted once: not again for the same
  plant within `unusual_repeat_days` unless `unusual_repeat_ratio` times what was posted. Its post
  carries `surge_note`. Replay any change on the real week in `tests/test_assess.py` (`PlantRecord`:
  Shedgum 109→94→80 MW stays one post, Ahmadi 49→66→85→110 MW is posted).
- Heat seen before at a place is its usual heat, not news (`memory.persistent_min_days`), but in open
  water (`open_sea` in `run_cycle`: at sea, no facility or platform within 5 km, no platform field of
  `patterns.platform_area`) only when it burns on most days: a strait where ships burned on a few days
  of the month stays news (`engine.usual_heat`; Hormuz, 23 Nov 2026: 6 earlier days made a ship fire
  seen in 13 pictures «usual», and it never got past its first sighting). At platforms the plain rule
  holds: asked of them too, Zakum and Zirku's usual flares were posted as fires the same night.
  The sea finder's own record of earlier nights (`state["sea_sparkle"]`, 14 nights, ~5 km cells)
  follows the same rule (`seawatch.sparkle_nights`, also for first sightings): specks on 3 earlier
  nights make a pair «a flare, not news» only among platforms; in open water it takes 7 of the 14.
  Hormuz, 24 Nov 2026, 25 km north of Khasab: the ship fire of the night before and specks on three
  other nights held a burning ship's pairs from 22:30 to 00:08 Baghdad time; another channel posted
  it at 00:10, Rasad at 00:10 too (`docs/reviews/hormuz_khasab_20261124.md`).
- **Switched off on 27 Nov 2026** (`seawatch.early_alerts.enabled: false`). At 23:00 it posted the
  heat of the Khasab ship, posted at 18:30, as a new «رصد حراري أولي». It never asks whether a posted
  fire is near: it holds back only a sighting already in an incident from the same picture
  (`earlyalerts._incident_for`), which a first picture never is. (`match_km` and `match_minutes` only
  group first sightings among themselves.) New fires now go out from their second picture. On the
  exam of 28 Nov, the seven first sightings it sent from 21 to 27 Nov were:
  - one gain: the Khasab ship of 23 Nov, 1.5 hours before its normal post;
  - one repeat, or a second tanker (not settled);
  - one most likely a platform flare in Qatar's North Field, before `platform_min_rise`;
  - two of 21 Nov whose truth is not known;
  - two only 1 and 7 minutes ahead of the normal post.

  It stays off until the exam and the owner decide. The rest of this rule describes it when on.
- A first sea sighting from one picture is posted only when `strong` (a rise of 15 with a flame
  glow of 4); a fainter one waits for its second picture. In a field of platforms NASA's long-term map
  knows (`patterns.platform_area`: a usual flare within 6 km, or the spot hot on 3+ dates) one picture
  needs a rise of `early_alerts.platform_min_rise` (30), and sea posts there say so in one line
  (`patterns.platform_words`, «🛢 في منطقة منصات نفط وغاز…»). The case: Qatar's North Field, 24 Nov 2026.
- **Switched off on 25 Nov 2026** (`steady_min_above: 0`; defects and the plan in `docs/plans/sea_fire_identity.md`): heat lit before dark is «hot before» to every rule that looks for new heat. At sea a spot at least
  `seawatch.steady_min_above` (8, levels of the picture's red) above the clear sea in three dark
  pictures in a row, in open water (no platform, no platform field of NASA's map, no heat there on
  earlier days), is told as three sightings (`seawatch.steady_spots`, rows with `steady`): «مرجّح»
  at most, its closer look first, never a first sighting. Replayed: the Hormuz ship fire of 23-24
  Nov at any level 6-12; a whole ordinary night over Hormuz and the southern Gulf at 8: only
  platform fields, all left out. Off in `DEFAULTS` (0). The case: Hormuz, 25 Nov 2026, warm spot
  at sea from 15:10 Baghdad time; the night finder's first pictures found nothing. A strong source
  is drawn as a streak about 4 km long east to west, so a steady spot within `steady_found_km` (6)
  of a spot the finder found in the same picture is that fire, not another (Hormuz, 25 Nov 2026,
  20:10: the west end of a fire being followed was posted as a new one).
- **Two sea rules on silent trial since 28 Nov 2026** (the owner's «ابدا» after the exam). Both are
  switches of `brain.open_sea_fire`, off for the channel (`alerts.sea_rules`):
  - `open_water_rare` (`rare_in_open_water`): in open water, earlier heat at the spot counts only on
    most days, as in `engine.usual_heat`. The case: Khasab, 26 Nov 2026. One earlier day, the
    burning ship of 23-25 Nov, held NASA's 3.7 MW night pixels back, and they were never posted.
  - `one_pass_one_sighting` (`pass_count`): NASA pixels of one pass are one look. The case: the
    1.1 MW pair posted on 26 Nov 2026.

  How the trial works:
  - `alerts.sea_trial` gives each sea incident the verdict the rules would give, when it differs
    (`brain.sea_trial`, `inc["trial"]`).
  - The app shows it in the details («🧪 تجربة صامتة …», `trialHTML`).
  - `engine.log_trials` keeps one row per change in `state["trial_log"]`.
  - Nothing a post reads changes (`tests/test_sea_trial.py`; the exam: 0 changes).

  On the exam each rule changed exactly one of 1025 events, the case it was made for. They go live
  only after:
  - the log is read against the channel;
  - an independent review;
  - the owner's yes. Then `alerts.sea_rules` is switched in `config.yaml`, and the reason text of the
    open-sea road («ولم تُسجَّل حرارة في هذا المكان من قبل») must say the earlier days.
- A first post at sea near a fire already posted says so, from the posted fire's sighting at that
  time (or its last): «📌 على بعد 4 كم من حريق في البحر نُشر عند 18:01 وما زال ظاهراً في الصور», or
  «… من آخر موضع لحريق … آخر رصد له قبل 10 ساعات: قد تكون النار نفسها وقد انجرفت» (`brain.near_posted`,
  within 5 km + 3 km/h, at most 20 km and 12 hours; any verdict). It replaces the older line about
  a confirmed fire nearby (`near_confirmed`), which is kept for the reason text.
- The great energy sites on land are read by the same finder at night (`seawatch` boxes with
  `"land": True`, `seawatch.sites`): Saudi Arabia's east coast with Abqaiq, Bahrain, Ras Laffan and
  Mesaieed, Kuwait's Ahmadi/Shuaiba/Zour, Ruwais and Habshan, Jebel Ali, Fujairah, Yanbu, Jeddah, Jizan.
  - **What counts.** On land only a flame counts: a rise of `site_min_rise` (20) with a glow in the
    short waves of `site_min_glow` (4).
  - **What is left out.** A source hot before; a usual flare of NASA's long-term map within
    `site_flare_km` (1); the halo of a stronger source within 3 km.
  - **Clouds.** The 10.5 micron check is asked only when the glow is under `site_sure_glow` (20), and
    then only a sharp warming rejects (a cloud going away). A blaze's smoke rises cold, and no cloud
    glows at night.
  - **Posting.** A site's blaze is news from its second picture («مرجّح», `brain.site_blaze`),
    whatever the facility distances; the flares around never make it routine (`d["site"]` in
    `run_cycle`). Never a first sighting from one picture; the open sea in a site box is the sea
    boxes'.
  - **The case.** Ras Tanura, 25 Nov 2026: a blaze at the terminal from 04:40 to 05:10 Baghdad time
    was in every Meteosat-12 picture and in no official fire symbol (`docs/reviews/ras_tanura_20261125.md`;
    cuts `tests/fixtures/site_*.npz`). Replayed: found in four pictures; two whole ordinary nights
    at all ten sites gave nothing.
- **Early surges at the great sites, in silent trial since 2 Jan 2027** (`seawatch.site_surge_rise`, `site_surge_glow`;
  0 = off). Jubail's surge was posted 41 minutes after its picture: the official symbols are out 20-26 minutes after
  their time, the Fire Temperature picture 8-10. The finder saw it and left it out as a usual flare, as it still
  does; the surge is only kept in `state["surge_trial"]` (`note_surges`) beside the post it would have beaten
  (`engine.match_surges`) and shown in the app (`surgeTrialHTML`). It posts only after the log is read against the
  channel, an independent review and the owner's yes (`docs/reviews/jubail_delay_20270102.md`).
- **The finder alone is quiet in some seas since 7 Dec 2026** (`seawatch.quiet_boxes`: the Red Sea boxes and
  `gulf_north`; the owner's «اعمل المناسب»; since 13 Dec also `gulf_south`, after a gas platform's short emergency
  flare 75 km north-east of Ras Laffan went out as a fire, `docs/reviews/qatar_platform_flare_20261213.md`; the overlap
  off Dubai still posts through `hormuz_oman`).
  - **What it does.** What the finder alone sees there stays in the app until NASA or the official symbols see it
    too (`engine.finder_held`, `seawatch.quiet_here`). The great sites on land are never quiet.
  - **Why.** Those seas gave six likely-wrong posts in nine days.
  - **Why not off everywhere.** A full switch-off (`seawatch.alerts: false`) would have lost the strait's burning
    ship of 25 Nov and delayed Khasab's fires by 2.5-8.5 hours (`docs/reviews/red_sea_specks_20261130.md`).
  - **First sightings.** If early alerts are switched on again, they honour the quiet seas too.
  - **Repeated pictures.** A picture the server sends twice is never a pair (Duba and Didamar, 3 Dec).
    - Each box keeps the fingerprints of its pictures, one per piece the server is asked for
      (`seawatch.picture_prints`, `state["sea_prints"]`).
    - A speck is never paired with a sighting of a time whose piece around it was the same picture
      (`repeated_times`, `confirm(..., repeated=)`), whichever box saw it. This holds where boxes overlap.
    - A repeated slot is not asked again: a real fire there pairs one picture later.
- What the sea finder finds alone is posted only once its closer look at the pictures shows it
  (the alert then carries its video): `engine` → `waits_for_closer_look`, `seawatch.closer_look_first`.
  Not shown, it is doubted and stays in the app; without an answer within
  `seawatch.closer_look_wait_min` (15) it goes out as text as before. Two of the finder's first
  three alerts were doubted by that look a minute after they were posted
  (`docs/reviews/taqah_sea_speck_20261116.md`).
- A confirmed fire on land where no heat was seen for a month, neither there nor around
  (`known_days` and `area_days` 0), in the dry countries of the Gulf (`alerts.new_heat_countries`)
  is posted even far from every mapped facility, from its fourth picture in a row or at 20 MW
  (`brain.new_heat`); its post says the map holds no facility there (`new_heat_note`). The case:
  the pumping-station fire of 15 Nov 2026 south of Judah, confirmed at once and never posted
  (`docs/reviews/judah_pumping_station_20261115.md`). Farm countries stay out of this rule.
  Since 16 Nov 2026 (the owner asked for the tool to decide this professionally) a second road
  (`patterns.new_heat_path` 'b'): heat that comes back to a place quiet for a week (at most 2
  earlier days of heat there, at most 1 around, no other event there in the day before) and burns
  on in one stretch (a gap over 3.5 h breaks it): 6 hours and 12 pictures with two families, or 3
  hours and 4 pictures where NOAA tags the place oil and gas; only beyond `near_facility_km`. Its headline says heat, not fire:
  «حرارة جديدة مستمرة [في موقع نفط وغاز] في <الدولة>», and its note says how long the place was
  quiet, how long it burns and «صور الأقمار ترى الحرارة ولا ترى سببها». The case: Abqaiq north,
  15 Nov (`docs/plans/heat_patterns.md`); replayed on all 1,072 stored events it changes only that one.
- NASA's daytime pixels on a mapped solar plant (within 3 km, or NOAA's panel tag) while a Meteosat
  picture read at that time showed nothing are sun glint, not posted (`patterns.solar_glint`,
  `alerts.solar_glint_stop`): the «حريق جديد في الإمارات» post of 11 Nov 2026 was one.
- A first sighting's video keeps the channel's look: when the usual video cannot make out the speck
  by itself it is drawn centred where the finder saw it (`info["trust_center"]`, `twopanel.render`);
  the old close-up (`earlyclip.render`) only when there are no pictures for it (Hormuz, 25 Nov 2026:
  «تم ارسال فيديو بقالب قديم»). The closer look never trusts: it keeps its refusal.
- A first alert sent before its video promises it only as far as it can be kept: «🎞 يُرسل الفيديو
  هنا إن ظهر الحدث بوضوح في الصور.» (`brain.video_note`); some events never show clearly enough.
- The before/after picture goes out once per alerted fire on land, as a reply to its alert, when
  a clear Sentinel-2 pass comes (within `satpic.max_days`); the fire is kept in memory until then.
  - **Sooner, since 2 Jan 2027** (the owner: the pictures came late). The archive holds a pass 3-5.5 hours after it
    (Yemen's tiles about a day); it is asked every 15 minutes (`retry_hours` 0.25; it was 3 hours, which cost up to
    2 h 17 min more). A cloudy pass is judged once per box (`cloudy`, `box`). A pass while the fire burns counts once
    it has burned 12 hours (`burning_hours`): before, only a pass after the last sighting did, and heat seen daily
    lost every pass. Such a picture (`burning`) says so, shows the short-wave picture and measures no area (smoke
    would be counted as changed ground).
  - **At sea, in silence since 28 Nov 2026** (`satpic.sea_app`; the owner's «ابدا» after the picture of
    the burning ship off Khasab).
  - **The pass.** The first clear pass while a posted sea fire burns or just after, within
    `sea_max_days` (2) of its last sighting. The box is wider (`sea_half_km` 4), and the request is
    not renewed by each later sighting (`_token`).
  - **Kept for the app, never posted** (`satpic.sea` stays false). It is copied to
    `clips/satpic-*.jpg` and kept by the clip pruning. It is shown in the details by `seaPictureHTML`
    with «تجربة صامتة: لم تُرسل إلى القناة».
  - **No change words.** It never says «تغيّر مرصود»: change on water means nothing.
- A watched place is posted only for a new clear pass with a connected patch of change of at
  least `watch.min_patch_ha`, once, as its own post; its first clear pass is the starting point
  and is never posted. What was handled is in the memory (`state["watch"]`).
- The owner made every trial feature official on 22 Nov 2026 ("جميع الميزات التجريبية يجب اكمالها وجعله
  معتمدة"); none is marked «تجريبي» any more. What each now does, and what it still may not do:
- Smoke (`smoke.py`): seen from a fire that was posted, it goes out once as a reply under that post
  («💨 دخان مرئي من موضع الحرارة», `smoke.due_post`/`smoke.message`, `inc["smoke_posted"]`) and adds 5
  inside the verdict's band of the confidence number. It never changes a verdict. Its record when
  made official: 117 fires checked, smoke on 3, all real heat (Abqaiq and Ras Kanatib confirmed fires).
- Heat patterns: `inc["pattern"]` and its «النمط: …» line (the last of the eight reasons, neutral
  '·', never read by `main_reason`) are shown in the app; a first alert also says the label in one
  line («📈 النمط: …», `brain.pattern_lines`) for «حرارة جديدة مستمرة», «حرارة واسعة الانتشار» and
  «اشتداد في موقع حرارة معتاد» (not on a «حرارة غير معتادة» post, which says it already), with «عدة
  مواقع في وقت متقارب» when tagged. The label never decides whether or what posts
  (`tests/test_patterns.py` → `Silent`): that is decided by the two roads above (`new_heat_path`,
  `solar_glint`), shared with the labels. No label or post names a cause: never «هجوم», «استهداف» or
  «ضربة».
- Signals worth attention: `inc["signals"]` (`patterns.signals_of`) lists facts with their numbers.
  Warnings, counted on the card: heat at a spot of the site that rarely burns (VIIRS pixel within
  500 m of no spot hot on over 2% of the long-term map's dates, confirmed or likely and 5 MW or more),
  a sudden strong start, several places at once, heat spread wide. Calm and wait lines: everything
  else. Each list ends with «هذه علامات تستحق النظر وليست حكماً …». A first alert carries the first
  warning as one line («⚠️ علامة تستحق الانتباه: …»); never a cause, never part of a verdict.
  Since 24 Nov 2026 (the owner's decision) one warning decides a post: a **confirmed** fire on land in
  `alerts.new_heat_countries` carrying «نقطة نادراً ما تشتعل» (`odd_spot`) or «بدأت فجأة وبقوة»
  (`sudden`) is news wherever it is (`brain.sign_worthy`, `alerts.sign_alerts`), with no floor but
  the sign's own (5 MW; the owner asked that a ~7 MW fire like the Jizan power plant's is not left
  out). Replayed on the 985 stored events of 15-24 Nov: 5 more posts (Minagish 12 MW, beside GC-17
  13 MW, near the Wasit power plant 9 MW, a sudden 22 MW start in Saudi Arabia, Bu Hasa 52 MW).
  Checked on 21 real attacks since 2024: 14 lit (`docs/plans/heat_patterns.md`). On the 29 posts
  made before 22 Nov, 9 would have carried a pattern or sign line.
- Flare markers: `meta.flare_activity` is shown in the app («نشاط حراري أعلى من المعتاد»); it is
  never an incident, never posted (a plant's strong surge is posted by the «حرارة غير معتادة» rule),
  never part of a verdict, and never trains the usual heat (`docs/reviews/yanbu_shedgum_20261112.md`).
- Heat posted as heat stays heat in its updates: «تحديث: الحرارة مؤكدة الآن» for a «حرارة غير معتادة» or
  «حرارة …» post (`alert_message`, update), never «الحريق مؤكد» (Shaybah, 25 Nov 2026). A video
  the first post still owes goes with the next update once it is made (`clip_video_pending`).
- «قراءة رصد» (`reading.py`, the owner's wish of 25 Nov 2026: "analyse like you") is facts with
  their numbers and one lean in the channel's own words, only at a plant: an emergency gas flare
  (short, strong from the first readings then down, ended, no smoke) or a fire (smoke, hours, wide);
  otherwise «لا تكفي القياسات…», and at sea no lean at all. It ends with «قراءة آلية من قياسات
  الأقمار؛ الأقمار ترى الحرارة ولا ترى سببها.» and is dropped whole if a cause word slips in.
- What lies around heat on land and what NASA saw there before are told, and decide nothing. Wells and
  pipelines of the open map within 3 km: «🛢 في الخريطة المفتوحة: بئر نفط أو غاز على بعد 1.1 كم…»
  (`patterns.field_words`); a new-heat post then says «لا منشأة كبيرة في الخريطة هنا» instead of «قد
  يكون موقعاً غير مرسوم». NASA's long-term record of the spot: «سجل ناسا منذ آذار 2024: حرارة في هذه
  النقطة في 6 تواريخ من 197» (`patterns.longterm_words`). The case: the Jafurah gas field, 25 Nov
  2026, a 64 MW blaze 1.1 km from wells, posted as «لا منشأة مسجّلة… لم تُرصد حرارة… خلال شهر»
  (`docs/reviews/jafurah_20261125.md`).
- (Silent since 25 Nov 2026, `follow.post: false`.) A posted fire at sea that the finders lost is followed (`follow.py`): «ما زالت الحرارة ظاهرة قرب
  موضع هذا الحريق» once, under its post, after three pictures in a row within drifting distance; a
  platform or a usual flare of NASA's map is never taken for it. It says how far from the last
  sighting and «قد تكون النار نفسها وقد انجرفت مع التيار», never that it is the same fire.
- No «سبب التأخر» line in any post (the owner removed it on 12 Nov 2026).
- A first post's time line says «🕒 أول رصد:», not «البداية» (the owner's yes of 1 Dec 2026): it is Rasad's first
  sighting, and the heat can show in the pictures hours before (HGOSP 3, 29 Nov: 12:30 against 05:40; northern
  Ghawar, 1 Dec: 23:30 against a streak at 22:50). The app's fact and the archive's CSV say «أول رصد» too.
- Recovered past events appear in the app but are never posted as news. An alert is never sent
  twice (the memory is saved at once after anything is sent).
- A first alert is news only while its newest evidence is younger than `alerts.max_age_hours`. A
  fire that became important only because the rules or the facility map changed must also have
  started within that time (`engine.too_old_for_first_alert`): a heat source burning all day is
  not announced the moment the map learns its facility; it is marked late and shown in the app.
- A NASA pixel counts once whichever road it came by: NOAA's file first, FIRMS hours later
  (`noaafire.Twins`: same source, one to one, 4 minutes and 0.7 km). The same satellite is never a
  second family.
- Every network call inside a check has a time budget (EUMETView is often slow). No unbounded waits.
- Bump when you change: `RULES` (importance rules) · `CLIP_STYLE` (clip look) · `SEA_CHECK`
  (sea finder's closer look) · `TIDY` (re-tidy stored incidents) · `PATTERNS` (heat patterns: label
  every stored event again), all in `engine.py`; the `CACHE`
  name in `web/sw.js` whenever `web/` changes, and with it the same number in `index.html`
  (`APP_V`, `access.js?v=` in its script tag, `TOOLS`: imagery.js, beforeafter.js, thermal.js, radar.js) and in
  `LATER` of `sw.js` (a test checks they agree).
- Text: «الخليج الفارسي» (never «الخليج العربي»); fire power written `MW` in Latin letters
  (`brain.mw_ar`); times in Baghdad time (UTC+3); Latin names wrapped by `brain.bidi_safe`; a sea
  is not near itself: «حريق في مياه الخليج الفارسي», but «في البحر قرب الإمارات» (`brain.at_sea`).
  Channel rules in skill `rasad-telegram`.
- Before/after pictures say «تغيّر مرصود», never a cause and never «ضرر مؤكد»; cloud on one of
  the two dates is said, not counted as change. Every request to the archive has a time budget.
  The imagery browser's burn layer is the usual dNBR classes under the name «أثر احتراق محتمل»
  (possible, never certain); the channel's pictures do not use it. Two things were measured on real
  pairs with no fire between them (`docs/reviews/imagery_real_pairs_20261115.md`) and must stay:
  «before» comes from the same track of the satellite as «after» when a clear pass of it is at most
  12 days older (`sameView` in `imagery.js`, `choose` in `beforeafter.js`, `s2.before_for` for the
  channel's fire pictures), and a burn patch counts only from half a hectare with a core of the
  moderate class (`BURN_PATCH_HA`, `BURN_CORE_HA`). Check changes to either with `imagery-check`.
- App: opens on the last 24 hours (3-day and week options); the photo button saves a portrait
  image without the logo; the map stays the main thing (panels never cover it whole, and
  Back/Escape always returns to it without a reload); the private app admits only the manager and
  subscribers holding a valid key on their own device (never weaken: cookie flags, the proof
  window, the allowlist of public files `isPublicPath`, constant-time comparisons). On the private
  app the page adds the imagery scripts only after a sign-in, `sw.js` never keeps `/api/` or
  `/clips/`, and what is typed in the key field goes to the door untouched (the door tidies a key
  itself and compares the manager's code letter by letter).

## Git
- Work on a branch, open a pull request, merge to `main` only with all tests passing (skill
  `rasad-ship`). Never force-push `main`.
- Commits are authored as Claude <noreply@anthropic.com>. Never set the git user to `rasad-bot`
  (only `branches.sh` uses it, for the data branches).
- Commit messages in English, plain words, saying what the owner or the channel will notice.

## Compact instructions
Keep: the task, files changed, test results, decisions taken and still open. Drop: logs, JSON dumps.
