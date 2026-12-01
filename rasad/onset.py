"""When the heat really began on land: silent (the app only) since 2 Dec 2026.

Rasad's first sighting of heat on land is the first official fire symbol or NASA pass that counted, and
the heat can show in the Meteosat-12 pictures long before it:
- HGOSP 3, Ghawar, 29 Nov 2026: posted as starting at 12:30 Baghdad (NASA's first day pass) for heat
  in every Fire Temperature picture since 05:40;
- a plant in northern Ghawar, 1 Dec 2026: posted as starting at 23:30 for a streak already strong at
  22:50 in its own video.

The media worker, which reads the same pictures for the video, walks back from the first sighting one
picture at a time and keeps the earliest picture of the unbroken run of strong heat at the spot. Strong
heat is the test that drew the thirteen Ghawar sites of 29 Nov from the pictures: the red of the Fire
Temperature picture above max(110, the picture's median + 70), within a few km of the spot. Small
flares stay under it, so a plant's usual flare does not make a run (the Ghawar plants showed nothing
from 23:00 to 01:20 that night).

The result is `inc["onset"]`; the app shows it as one line under «أول رصد». Posts do not use it until
the owner says so (CLAUDE.md, «No hot fixes»)."""
from __future__ import annotations

import datetime as dt
import math
import time

import numpy as np

from .patterns import _n
from .util import box_around, floor_time, iso, log, parse_time

VERSION = 1
LAYER = "mtg_fd:rgb_firetemperature"
SETTINGS = {
    "enabled": True,
    "max_hours": 8.0,        # how far back to look; still hot there = "at least" that long
    "step_min": 10,          # Meteosat-12 takes a picture every 10 minutes
    "half_km": 12.0,         # the picture asked for: 24 km square around the spot...
    "km_per_px": 0.25,       # ...at full detail (a coarser picture is a blurred copy one picture late)
    "radius_km": 4.0,        # Meteosat places heat to about 3 km
    "misses": 3,             # three pictures in a row without the heat end the run
    "max_missing": 6,        # pictures the server cannot give before the walk stops
    "timeout_s": 20,
    "budget_s": 60,          # the media worker has other videos to make: a long walk ends as "at least"
    "min_lead_min": 10,      # an onset is told only when it is at least a picture before the first sighting
}
PLACES = ("land", "coast")   # the sea has its own look back (seawatch.look_back)


def settings(cfg):
    return {**SETTINGS, **(cfg.get("onset") or {})}


def wanted(inc, cfg):
    """Heat on land, not walked back yet for its present first sighting."""
    S = settings(cfg)
    if not S.get("enabled", True) or inc.get("place") not in PLACES or inc.get("preliminary"):
        return False
    done = inc.get("onset") or {}
    return not (done.get("for_first") == inc.get("first") and done.get("v") == VERSION)


def hot_near(red, bbox, lat, lon, radius_km):
    """The strongest red near the point when it passes the strong-heat test, else 0."""
    red = np.asarray(red, dtype=float)
    H, W = red.shape
    finite = red[np.isfinite(red)]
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


def find(cfg, wms, inc):
    """Walk back from the first sighting. Returns the record kept on the incident:
    {"for_first", "seen_from" (earliest picture of the run, or None), "open" (still hot at the oldest
    picture asked: at least that long), "pictures", "missing", "v"}."""
    S = settings(cfg)
    lat, lon = float(inc["lat"]), float(inc["lon"])
    first = parse_time(inc["first"])
    step = dt.timedelta(minutes=int(S["step_min"]))
    half = float(S["half_km"])
    bbox = box_around(lat, lon, half)
    size = max(16, int(round(2 * half / float(S["km_per_px"]))))
    oldest = first - dt.timedelta(hours=float(S["max_hours"]))
    deadline = time.monotonic() + float(S["budget_s"])
    t = floor_time(first, int(S["step_min"]))
    if t >= first:
        t -= step                                      # the picture of the first sighting itself is known
    earliest, misses, read, missing, oldest_read = None, 0, 0, 0, None
    while t >= oldest and time.monotonic() < deadline:
        img, served = wms.getmap(LAYER, bbox, size, size, t=t, quiet=True, timeout=float(S["timeout_s"]))
        if img is None or (served is not None and abs((served - t).total_seconds()) > 120):
            missing += 1                               # never another moment's picture in its place
            if missing > int(S["max_missing"]):
                break
            t -= step
            continue
        read += 1
        oldest_read = t
        red = np.asarray(img.convert("RGB"))[..., 0]
        if hot_near(red, bbox, lat, lon, float(S["radius_km"])) > 0:
            earliest, misses = t, 0
        else:
            misses += 1
            if misses >= int(S["misses"]):
                break
        t -= step
    still_hot = earliest is not None and oldest_read is not None and earliest == oldest_read \
        and earliest - step < oldest
    out = {"for_first": inc["first"], "seen_from": iso(earliest) if earliest else None, "open": bool(still_hot),
           "pictures": read, "missing": missing, "v": VERSION}
    log.info("onset %s: %s", inc.get("id"), out)
    return out


def text(inc, cfg):
    """The app's line, or "" when the pictures show nothing before the first sighting."""
    rec = inc.get("onset") or {}
    S = settings(cfg)
    if rec.get("for_first") != inc.get("first") or not rec.get("seen_from"):
        return ""
    first, seen = parse_time(inc["first"]), parse_time(rec["seen_from"])
    lead = (first - seen).total_seconds() / 60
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
