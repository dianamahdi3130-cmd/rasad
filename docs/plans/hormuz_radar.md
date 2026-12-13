# The Hormuz radar («رادار هرمز»)

**Why.** On 12 Dec 2026 the owner sent a Sentinel-1 radar picture of the Strait of Hormuz (14:16 UTC). It came
from an OSINT account that said two ships in it had been hit. He asked how it was made, and how Rasad could watch
the strait the same way, automatically and more professionally.
- **What the picture showed.** Two ships.
- **What the radar cannot show.** It sees no fire and no smoke, and it cannot tell that a ship was hit.
- **What the thermal pictures showed.** Meteosat-12's pictures that day showed no fire in the strait.

He made a free Copernicus Data Space account. The two keys are in GitHub secrets as `CDSE_CLIENT_ID` and
`CDSE_CLIENT_SECRET`.

## Phase 1, built on 12 Dec 2026: the app only

The code is `rasad/radar.py`. The app's part is the layer «رادار هرمز» in the layers menu (`drawRadar`).

**The worker.** `radar-worker` runs beside the checks and looks every 20 minutes:
- **Which passes.** The Sentinel Hub catalog lists the Sentinel-1 GRD passes over 55.8-57.0 E, 25.9-26.95 N in the
  last 48 hours.
- **Which one it reads.** The newest pass not read yet, or one with more slices published since it was read.
- **The picture.** The VV picture comes through the Process API: sigma0 in dB, map-projected in EPSG:3857 at 20 m,
  in nine tiles of 2000 px.

**The ships.**
- **What counts.** A spot at least 12 dB over the water and above -8 dB. The water level is the median of the
  kilometre around it, not of the 200 m block: a long ship can fill most of one block.
- **Land.** Land is a kilometre of bright picture, or the 1 km land mask, grown by 400 m.
- **Size.** At least 3 pixels, at most 600 m long.
- **Seen before.** A ship found in the same place on earlier passes is told so. It may be a platform, a rock or an
  anchored ship.

**What the app shows.** The worker writes the picture and the ships to `.rasad-radar/`. The check copies them into
the site's `radar/`.
- **The map.** The newest pass laid over the strait, with each ship marked by a ring.
- **The card.** The satellite and the time, buttons for older and newer passes, and the line «ترى السفن، ولا ترى
  النار أو الدخان أو اسم السفينة».

**Nothing is posted.**

**First real run**, by hand through the probe workflow, for 10-13 Dec:
- **Passes.** Two: 11 Dec 14:23 UTC by Sentinel-1C, with data over only 28% of the box, and 12 Dec 14:16 UTC by
  Sentinel-1D.
- **Delay.** Published 0.8-1.1 h after the 11 Dec pass and 2.5-3.5 h after the 12 Dec pass.
- **Ships.** 86 found on 12 Dec, mostly at the Bandar Abbas and Ras al Khaimah anchorages and around Larak and
  Musandam.
- **The two ships of the owner's picture.** The first detector found only one, at 26.407 N 56.427 E. Its water
  level, taken from the 200 m block, was lifted by the long ship. With the kilometre around, both are found; the
  second is at 26.397 N 56.341 E.

**Cost.** One pass is nine Process API requests. At a pass a day or two, this fits the free monthly quota.

## Colour and close-ups, 12 Dec 2026

The owner asked for clearer pictures when zoomed in, «ملونة قدر الإمكان».

**Colour.**
- **What is fetched.** Both polarisations: VV, VH and VV − VH, encoded as numbers.
- **Where the colours are made.** In `colorize`, so they can be tuned on kept raw pictures (`raw_png`) without asking
  the server again.
- **What they look like.**
  - Water: a deep navy.
  - Ships and metal: gold to white.
  - Land: in the colours its two polarisations give it.
  - The streaks around very bright targets: magenta. They are the radar's own sidelobes.

**Close-ups.**
- **How many.** Up to 60 ships a pass get a 1.6 km close-up at 10 m, the radar's finest. New ships and the longest go
  first.
- **Where they show.** In the ship's card, and laid on the map from zoom 12 (13 since 13 Dec).
- **First run, 12 Dec.** 24 close-ups. The ship of the owner's picture shows its hull and the streak behind it.
- **Not all are ships.** One «ship» was a small island near Qeshm, and one looked like a rock near Musandam. The memory
  of fixed spots will grey them after a few passes.

**Cost.** About twice the Process API units of the grey pictures, plus about 8 units for the close-ups.

## Its own section, grey pictures and the exported picture, 13 Dec 2026

The owner, the day after: «رادار هرمز يجب ان يكون بقسم جديد مع ميزة تصدير الصورة», «كيف يمكنني التعرف على الدخان
كما في صورة ومنشور الذي ارسلته؟» and «كيف يمكن تكبير الصورة وجعلها احترافية مثل صورة المنشور».

**The picture he sent** (MenchOsint, Sentinel-1, 12 Dec 14:16 UTC), looked at again.
- **What it is.** Grey radar: a near-black sea, Musandam's rock in relief, a yellow title with the date, and green
  frames on two ships joined by a line to their enlargements.
- **The «smoke».** A faint bright line below the left ship. It is most likely the trail of something moving on the
  water (a wake), or the radar's own displacement of a moving target.
- **Why not smoke.** C-band radar sees through smoke and cloud, so smoke never shows in it. Nothing in such a picture
  says a ship was hit.

**Grey, as published** (`RENDER` 3).
- **The grey.** Kept pictures of 12 Dec drawn four ways (scratch work, not kept): the grey made from our colour
  pictures turned Musandam white and lost its relief.
- **So the server writes grey.** It is made from VV itself (`grey`: -24 dB black to +6 dB white, power 1.4), and the
  app colours it when asked («ملونة»: navy, steel, sand, gold, white), with one ramp at every zoom.
- **Measured on the kept pass of 12 Dec.**
  - The whole strait at 40 m is 1.5 MB in grey.
  - The 20 m pieces are about 8 MB a pass, so only the two newest passes keep them.
- **No longer used.** The dual-polarisation colours: land came out flat yellow.

**The section** (`web/radar.js`, route `#rd`, key 4).
- **On the map.** The pass on the map, painted on canvases; the 20 m pieces from zoom 11 and the close-ups from
  zoom 13.
- **In the panel.** The ship's card goes in the panel: a card over the map did not fit above a phone's sheet.
- **Fire and smoke.** From a ship, «الصور الحرارية هنا» opens the heat pictures of the place (two hours before the
  pass to one after) and «صور الأقمار هنا» its Sentinel-2 pictures, where fire and smoke are seen.

**The exported picture** (`makePicture`), checked in a real Chromium at phone and desktop size on the kept pass.
- **The area.** The map's view, at 1920 × 1080 or 1920 × 1920.
- **The words.** The owner's title, the date in English, the north and a distance bar.
- **The ships.** Green, gold, red or white frames on up to four chosen ships (else the two longest new ones), each
  with its 10 m close-up placed clear of the title and of the others.
- **The logo.** Where it covers no ship.
- **The credit.** The Copernicus credit, always.
- **The file.** A JPEG of about 0.5 MB, saved or shared like the event's photo.

## Next

1. **Read the first days.** Compare the ships found with the pictures, and list false ones (coast, rocks, wakes,
   ghosts of bright land). Then tune the two thresholds and keep real cuts as tests.
2. **Compare passes.** Tell:
   - a ship stopped in the shipping lanes over two passes;
   - a dark smooth patch beside a ship (a possible slick);
   - a sharp change in the number of ships.
3. **Join the heat.** When Rasad sees heat at sea in the strait, show the nearest radar pass's picture of that
   spot in the incident's page, as `s2-look` did with Sentinel-2 for the Khasab hull.
4. **The channel.** Only after a silent trial, the exam, an independent review and the owner's yes. Even then it
   says only what is seen, never «أُصيبت».
5. **The private app.** Its door must also serve `radar/` to subscribers before it goes live.
