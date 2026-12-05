"""When the heat really began on land: silent (the app only) since 2 Dec 2026.

Rasad's first sighting of heat on land is the first official fire symbol or NASA pass that counted, and
the heat can show in the Meteosat-12 pictures long before it:
- HGOSP 3, Ghawar, 29 Nov 2026: posted as starting at 12:30 Baghdad (NASA's first day pass) for heat
  in every Fire Temperature picture since 05:40;
- a plant in northern Ghawar, 1 Dec 2026: posted as starting at 23:30 for a streak already strong at
  22:50 in its own video.

The media worker, when it has no video to make (mediaqueue.process_onset_one), walks back from the first
sighting one picture at a time and keeps the earliest picture of the unbroken run of strong heat at the
spot. Strong heat is the test that drew the thirteen Ghawar sites of 29 Nov from the pictures: the red of
the Fire Temperature picture above max(110, the picture's median + 70), within a few km of the spot.
Small flares stay under it (Abqaiq and Ras Tanura's usual flares on two whole nights: red at most 27), so
a plant's usual flare does not make a run.

A walk that the time budget or the server cuts short is told as "at least since" and resumed at the next
idle moment, never as a start it did not reach (the independent review of 2 Dec 2026). Land only: in a
coastal box mostly of sea, the day's median can sit at the sea's and let sunlit land pass.

The result is `inc["onset"]`; the app shows it as one line under the facts. Posts do not use it until
the owner says so (CLAUDE.md, «No hot fixes»)."""
from __future__ import annotations

import datetime as dt
import math
import time

import numpy as np

from .patterns import _n
from .util import box_around, floor_time, iso, log, parse_time

VERSION = 3
LAYER = "mtg_fd:rgb_firetemperature"
SETTINGS = {
    "enabled": True,
    "max_hours": 8.0,        # how far back to look; still hot there = "at least" that long
    "max_age_days": 2.0,     # events older than this are not walked (the server keeps a few days)
    "step_min": 10,          # Meteosat-12 takes a picture every 10 minutes
    "half_km": 12.0,         # the picture asked for: 24 km square around the spot...
    "km_per_px": 0.25,       # ...at full detail (a coarser picture is a blurred copy one picture late)
    "radius_km": 4.0,        # Meteosat places heat to about 3 km
    "misses": 3,             # three pictures in a row without the heat end the run
    "max_missing": 6,        # pictures the server cannot give before this walk stops (resumed later)
    "timeout_s": 20,
    "budget_s": 60,          # per walk; a longer one is resumed at the worker's next idle moment
    "max_tries": 6,
    "min_lead_min": 10,      # told only when at least a picture before the first sighting
}
PLACES = ("land",)


def settings(cfg):
    extra = cfg.get("onset")
    return {**SETTINGS, **(extra if isinstance(extra, dict) else {})}


def wanted(inc, cfg, now):
    """Heat on land that counts, recent, and not walked to the end for its present first sighting."""
    S = settings(cfg)
    if not S.get("enabled", True) or inc.get("place") not in PLACES or inc.get("preliminary") \
            or inc.get("priority") != "high" or not inc.get("first"):
        return False
    try:
        if now - parse_time(inc["first"]) > dt.timedelta(days=float(S["max_age_days"])):
            return False
    except (TypeError, ValueError):
        return False
    rec = inc.get("onset") or {}
    if rec.get("v") != VERSION or rec.get("for_first") != inc.get("first"):
        return True
    return not rec.get("complete") and int(rec.get("tries") or 0) < int(S["max_tries"])


def land_of(bbox, H, W):
    """Which pixels of the box are land (global-land-mask, 1 km), or None when it cannot be told."""
    from .geodb import land_mask_points
    mask = land_mask_points()
    if mask is None:
        return None
    w, s, e, n = bbox
    rows = n - (np.arange(H) + 0.5) / H * (n - s)
    cols = w + (np.arange(W) + 0.5) / W * (e - w)
    la, lo = np.meshgrid(rows, cols, indexing="ij")
    try:
        land = np.asarray(mask(la.ravel(), lo.ravel()), dtype=bool).reshape(H, W)
    except Exception as e:  # noqa: BLE001 - without the mask the whole box sets the bar, as before
        log.warning("onset land mask: %s", e)
        return None
    return land if land.sum() >= 50 else None


def hot_near(red, bbox, lat, lon, radius_km, land=None):
    """The strongest red near the point when it passes the strong-heat test, else 0. The bar's median
    is the land's when known: at a coastal plant the sea can fill most of the box (Ras Tanura's 86%),
    and by day its cool water would let sunlit land pass (the review of 2 Dec 2026)."""
    red = np.asarray(red, dtype=float)
    H, W = red.shape
    pool = red[land] if land is not None and land.shape == red.shape else red
    finite = pool[np.isfinite(pool)]
    if not finite.size:
        return 0.0
    thr = max(110.0, float(np.median(finite)) + 70.0)
    w, s, e, n = bbox
    rows = n - (np.arange(H) + 0.5) / H * (n - s)
    cols = w + (np.arange(W) + 0.5) / W * (e - w)
    dy = (rows - lat)[:, None] * 110.9
    dx = (cols - lon)[None, :] * 111.32 * math.cos(math.radians(lat))
    near = (dy ** 2 + dx ** 2) <= radius_km ** 2
    m = near & (red > thr)
    return float(red[m].max()) if m.any() else 0.0


def find(cfg, wms, inc, stop=None):
    """Walk back from the first sighting, or resume an unfinished walk kept in inc["onset"].
    `stop()`, asked before every picture, hands the worker back at once (a video was asked for): the
    walk is kept to be resumed and that does not count as a try.

    The record: "for_first"; "seen_from" (the earliest picture of the run found so far, or None);
    "complete" (three pictures without the heat ended the run, or the window's end was reached);
    "open" (the start itself was not seen: "at least since"); "stop" (misses, window, budget,
    missing, yield); "next" (the picture to resume from); counts; "tries"; "v"."""
    S = settings(cfg)
    lat, lon = float(inc["lat"]), float(inc["lon"])
    first = parse_time(inc["first"])
    step = dt.timedelta(minutes=int(S["step_min"]))
    half = float(S["half_km"])
    bbox = box_around(lat, lon, half)
    size = max(16, int(round(2 * half / float(S["km_per_px"]))))
    oldest = first - dt.timedelta(hours=float(S["max_hours"]))
    deadline = time.monotonic() + float(S["budget_s"])
    prev = inc.get("onset") or {}
    resume = prev.get("v") == VERSION and prev.get("for_first") == inc["first"] and not prev.get("complete") \
        and prev.get("next")
    if resume:
        t = parse_time(prev["next"])
        earliest = parse_time(prev["seen_from"]) if prev.get("seen_from") else None
        misses, read, missing = int(prev.get("misses") or 0), int(prev.get("pictures") or 0), 0
        tries = int(prev.get("tries") or 0)
    else:
        t = floor_time(first, int(S["step_min"]))
        if t >= first:
            t -= step                                  # the picture of the first sighting itself is known
        earliest, misses, read, missing, tries = None, 0, 0, 0, 0
    land = land_of(bbox, size, size)
    why = None
    hidden = bool(resume and prev.get("hidden"))     # pictures missing since the last hot one
    gap_from = None                                    # the latest picture of the present run of missing ones
    while True:
        if t < oldest:
            why = "window"
            break
        if time.monotonic() >= deadline:
            why = "budget"
            break
        if stop is not None and stop():
            why = "yield"
            break
        img, served = wms.getmap(LAYER, bbox, size, size, t=t, quiet=True, timeout=float(S["timeout_s"]))
        if img is None or (served is not None and abs((served - t).total_seconds()) > 120):
            missing += 1                               # never another moment's picture in its place
            hidden = True
            gap_from = gap_from or t
            if missing > int(S["max_missing"]):
                why = "missing"
                t = gap_from                           # those pictures are asked again on resume
                break
            t -= step
            continue
        gap_from = None
        read += 1
        red = np.asarray(img.convert("RGB"))[..., 0]
        if hot_near(red, bbox, lat, lon, float(S["radius_km"]), land) > 0:
            earliest, misses, hidden = t, 0, False
        else:
            misses += 1
            if misses >= int(S["misses"]):
                why = "misses"
                break
        t -= step
    complete = why in ("misses", "window")
    # the start is seen only when the cold pictures that ended the run follow the heat with no hole
    # between: a missing picture there could have held the heat (the review of 2 Dec 2026)
    seen_start = why == "misses" and not hidden
    out = {"for_first": inc["first"], "seen_from": iso(earliest) if earliest else None,
           "complete": complete, "open": earliest is not None and not seen_start, "stop": why,
           "next": None if complete else iso(t), "misses": misses, "hidden": hidden, "pictures": read,
           "missing": missing, "tries": tries + (0 if why == "yield" else 1), "v": VERSION}
    log.info("onset %s: %s", inc.get("id"), out)
    return out


def text(inc, cfg):
    """The app's line, or "" when the pictures show nothing at least a picture before the first sighting."""
    rec = inc.get("onset") or {}
    if rec.get("v") != VERSION or not rec.get("seen_from") or not inc.get("first"):
        return ""
    S = settings(cfg)
    first, seen = parse_time(inc["first"]), parse_time(rec["seen_from"])
    lead = (first - seen).total_seconds() / 60          # from the present first sighting, which can move
    if lead < float(S["min_lead_min"]):
        return ""
    lt = cfg["local_time"]
    clock = f"{seen + dt.timedelta(hours=float(lt['offset_hours'])):%H:%M}"
    h, m = divmod(int(round(lead)), 60)
    hours = _n(h, "ساعة", "ساعتين", "ساعات", "ساعة") if h else ""
    minutes = _n(m, "دقيقة", "دقيقتين", "دقائق", "دقيقة") if m else ""
    ahead = " و".join(x for x in (hours, minutes) if x)
    by = ("بـ" if ahead[:1].isdigit() else "ب") + ahead          # «بـ40 دقيقة», «بساعتين»
    if rec.get("open"):
        return (f"تجربة صامتة: الحرارة ظاهرة في صور القمر الأوروبي منذ {clock} ({lt['name']}) على الأقل، "
                f"قبل أول رصد {by} أو أكثر")
    return f"تجربة صامتة: الحرارة ظاهرة في صور القمر الأوروبي منذ {clock} ({lt['name']})، قبل أول رصد {by}"
