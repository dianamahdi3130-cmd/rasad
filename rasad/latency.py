"""Diagnosis: how long after its time each European picture is really out, and what the server answers
before that. By hand only (`python -m rasad latency`), reads and prints, changes nothing.

Every half minute it asks for the newest slots of each layer over the Gulf and prints a line when the
answer changes: nothing, another time's picture (the server's nearest one), or the picture itself
with its number of fire symbols (an empty one is the case to look for: a check would take it as read).
"""
from __future__ import annotations

import datetime as dt
import time

import numpy as np

from .util import bbox_px, floor_time, iso, utcnow
from .wms import components

GULF = [46.0, 24.7, 53.0, 31.05]
WHOLE = [32.0, 12.0, 60.0, 37.4]
LAYERS = (("mtg_fd:frp", 10, True), ("msg_iodc:fire", 15, True),
          ("mtg_fd:ir105_hrfi", 10, False), ("mtg_fd:rgb_firetemperature", 10, False),
          ("msg_iodc:ir039", 15, False))


def look(wms, layer, when, symbols, box=GULF, width=1000, extra=None):
    """One answer in words, and how long it took."""
    t0 = time.monotonic()
    if symbols:
        W, H = bbox_px(box, width)
    else:
        box, W, H = [49.0, 27.0, 49.4, 27.4], 24, 24
    img, actual = wms.getmap(layer, box, W, H, t=when, quiet=True, timeout=25)
    took = time.monotonic() - t0
    if img is None:
        return "no answer", took
    if actual is not None and abs((actual - when).total_seconds()) > 120:
        return f"another time ({actual:%H:%M})", took
    said = "its own time said" if actual is not None else "no time said"
    alpha = np.asarray(img)[..., 3]
    if symbols:
        return f"{len(components(alpha > 40))} symbols, {said}", took
    return f"{'picture' if (alpha > 0).mean() > 0.5 else 'blank'}, {said}", took


def run(wms, minutes=22.0, every=30.0, sleep=time.sleep):
    end = time.monotonic() + minutes * 60
    last = {}
    first = True
    while time.monotonic() < end:
        t0 = time.monotonic()
        now = utcnow()
        for layer, cadence, symbols in LAYERS:
            newest = floor_time(now, cadence)
            for back in range(3):
                when = newest - dt.timedelta(minutes=cadence * back)
                said, took = look(wms, layer, when, symbols)
                if last.get((layer, when)) != said:
                    last[(layer, when)] = said
                    now2 = utcnow()
                    print(f"{now2:%H:%M:%S} {layer} {iso(when)[11:16]} age {(now2 - when).total_seconds() / 60:.1f} min: "
                          f"{said} ({took:.1f} s)", flush=True)
        if first:  # the whole watched area in one request, against the sixteen tiles of a check
            first = False
            for layer, cadence, symbols in LAYERS[:2]:
                when = floor_time(now, cadence) - dt.timedelta(minutes=cadence * 2)
                for width in (2000, 4000):
                    said, took = look(wms, layer, when, True, WHOLE, width)
                    print(f"whole area {layer} {iso(when)[11:16]} {width} px: {said} ({took:.1f} s)", flush=True)
        sleep(max(1.0, every - (time.monotonic() - t0)))
