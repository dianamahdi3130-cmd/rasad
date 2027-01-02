"""The great energy sites on land, read by Rasad's own night finder (seawatch boxes with "land").

The case: Ras Tanura, 25 Nov 2026. A blaze at the terminal from 04:40 to 05:10 Baghdad time was in
every Meteosat-12 Fire Temperature picture (a rise of about 100 with a flame's glow) and in none of
the official fire symbols; NASA did not pass. On land a site is warm at night anyway (flares, lamps,
hot roofs): only a clear rise that comes with a flame's glow in the short waves counts there.
"""
import copy
import datetime as dt
from pathlib import Path
import unittest
from unittest.mock import Mock, patch

import numpy as np

from rasad import brain, engine, patterns, preliminary, seawatch
from rasad.util import UTC, box_around, haversine_km, iso, px_to_latlon

WHEN = dt.datetime(2026, 11, 25, 1, 40, tzinfo=dt.timezone.utc)
FIXTURES = Path(__file__).parent / "fixtures"


def find(rise=100.0, glow=12.0, hot_before=0.0, land=True, everything_land=True, z10=0.7, atlas=None):
    cfg = copy.deepcopy(engine.DEFAULTS)
    box = {"id": "site_test", "bbox": box_around(26.628, 50.163, 12.5), "land": land}
    width, height = seawatch.box_size(box, cfg["seawatch"]["km_per_px"])
    row, col = height // 2, width // 2
    lat, lon = px_to_latlon(box["bbox"], width, height, col, row)
    base = np.full((height, width), 30.0, dtype=np.float32)
    before, now = base.copy(), base.copy()
    before[row - 1:row + 2, col - 1:col + 2] += hot_before
    now[row - 1:row + 2, col - 1:col + 2] += hot_before + rise
    dark = np.zeros((height, width), dtype=np.float32)
    shine = dark.copy()
    shine[row - 1:row + 2, col - 1:col + 2] = glow
    pics = Mock()

    def get(layer, bbox, w, h, t, channel=None):
        if channel in (1, 2):
            return shine if t == WHEN else dark
        return now if t == WHEN else before
    pics.get.side_effect = get
    mask = (lambda lats, lons: np.ones_like(np.asarray(lats), dtype=bool)) if everything_land else \
        (lambda lats, lons: np.zeros_like(np.asarray(lats), dtype=bool))
    with patch.dict(seawatch._SEA, {}, clear=True), \
            patch.object(seawatch, "land_mask_points", return_value=mask), \
            patch.object(seawatch, "sun_elevation", return_value=-30.0), \
            patch.object(seawatch, "_ir105_change", return_value=z10), \
            patch.object(patterns, "_atlas", atlas if atlas is not None else {}):
        spots, notes = seawatch.find_spots(cfg, pics, box, WHEN, mem=None, geo=None)
    return spots, notes, (lat, lon)


class Finder(unittest.TestCase):
    def test_a_blaze_with_a_flames_glow_at_a_site_is_found(self):
        spots, notes, (lat, lon) = find()
        self.assertEqual(len(spots), 1, notes)
        self.assertEqual(spots[0]["site"], "site_test")
        self.assertFalse(spots[0]["strong"], "on land a second picture always agrees first")
        self.assertAlmostEqual(spots[0]["lat"], lat, places=2)

    def test_warmth_without_a_flame_is_not_a_blaze(self):
        # a hot roof, a lamp, an exhaust: warmer at 3.8 micron, dark in the short waves
        spots, notes, _ = find(glow=0.0)
        self.assertEqual(spots, [], notes)

    def test_a_small_rise_is_not_enough_on_land(self):
        spots, notes, _ = find(rise=12.0)
        self.assertEqual(spots, [], notes)

    def test_a_flare_that_was_already_burning_is_not_new(self):
        spots, notes, _ = find(hot_before=60.0)
        self.assertEqual(spots, [], notes)
        self.assertIn("hot before (flare)", notes["rejected"])

    def test_a_blazes_cold_smoke_is_not_a_cloud_when_the_flame_glows_clearly(self):
        # Ras Tanura: 10-15 levels colder at 10.5 micron over the blaze from its second picture on
        spots, notes, _ = find(glow=50.0, z10=24.0)
        self.assertEqual(len(spots), 1, notes)

    def test_a_cloud_going_away_from_a_faint_glow_is_a_cloud(self):
        spots, notes, _ = find(glow=8.0, z10=-9.0)
        self.assertEqual(spots, [], notes)
        self.assertIn("cloud change (10.5 micron)", notes["rejected"])
        spots, notes, _ = find(glow=8.0, z10=9.0)
        self.assertEqual(len(spots), 1, "cooling over a faint flame: its smoke, not a cloud uncovering it")

    def test_a_usual_flare_of_the_site_is_its_habit(self):
        _, _, (lat, lon) = find()
        import math
        A = {"cell": 0.005, "dates": 200, "first": "2024-03-05",
             "cells": {f"{math.floor(lat / 0.005)},{math.floor(lon / 0.005)}": 120}}
        spots, notes, _ = find(atlas=A)
        self.assertEqual(spots, [], notes)
        self.assertIn("a usual flare of the site (NASA's long-term map)", notes["rejected"])

    def test_the_sea_boxes_still_leave_the_land_out(self):
        spots, notes, _ = find(land=False)
        self.assertEqual(spots, [], notes)

    def test_open_water_in_a_site_box_is_left_to_the_sea_boxes(self):
        spots, notes, _ = find(everything_land=False)
        self.assertEqual(spots, [], notes)


class Cut:
    """A kept cut of Meteosat-12's Fire Temperature picture (0.25 km), read through the probe."""

    def __init__(self, name):
        data = np.load(FIXTURES / f"{name}.npz")
        self.bbox = [float(v) for v in data["bbox"]]
        self.frames = {dt.datetime.strptime(k[1:], "%Y%m%dT%H%M").replace(tzinfo=UTC): data[k]
                       for k in data.files if k.startswith("t")}
        self.height, self.width = next(iter(self.frames.values())).shape[:2]

    def get(self, layer, bbox, width, height, when, channel=None):
        frame = self.frames.get(when)
        if layer != "mtg_fd:rgb_firetemperature" or frame is None or (width, height) != (self.width, self.height):
            return None   # the 10.5 micron picture was not kept: that check is skipped
        rgb = frame.astype(np.float32)
        return rgb.mean(axis=2) if channel is None else rgb[..., channel]

    def run(self):
        cfg = copy.deepcopy(engine.DEFAULTS)
        box = {"id": "site_cut", "bbox": self.bbox, "land": True}
        found = {}
        with patch.object(seawatch, "box_size", return_value=(self.width, self.height)):
            for when in sorted(self.frames):
                refs = [m for m in cfg["seawatch"]["ref_minutes"] if when - dt.timedelta(minutes=m) in self.frames]
                if not refs:
                    continue
                spots, notes = seawatch.find_spots(cfg, self, box, when, refs=refs)
                if spots:
                    found[when.strftime("%H:%M")] = spots
        return found


class RealNights(unittest.TestCase):
    def test_the_ras_tanura_blaze_is_found_in_pictures_in_a_row(self):
        found = Cut("site_ras_tanura_20261125").run()
        self.assertTrue({"01:40", "01:50", "02:00"} <= set(found), found)
        for spots in found.values():
            self.assertTrue(any(haversine_km(sp["lat"], sp["lon"], 26.634, 50.163) <= 3.0 for sp in spots))
        self.assertGreater(found["01:40"][0]["glow"], 20, "a flame's glow, which no cloud has at night")

    def test_an_ordinary_evening_at_ras_tanura_and_a_night_at_abqaiq_stay_silent(self):
        for name in ("site_ras_tanura_evening_20261124", "site_abqaiq_night_20261124"):
            with self.subTest(name=name):
                self.assertEqual(Cut(name).run(), {})


class Surges(unittest.TestCase):
    """The silent trial of 2 Jan 2027 (Jubail, posted 41 minutes after the picture): a usual flare that
    suddenly burns far stronger is noted, and every rule that leaves usual heat out still does."""

    def run_cut(self, rise, name="site_ras_tanura_20261125"):
        cut = Cut(name)
        noted, real = [], seawatch.find_spots

        def spots(cfg, *a, **k):
            cfg = copy.deepcopy(cfg)
            cfg["seawatch"]["site_surge_rise"] = rise
            out, notes = real(cfg, *a, **k)
            noted.extend(notes.get("surges", []) if isinstance(notes, dict) else [])
            return out, notes
        with patch.object(seawatch, "find_spots", spots), \
                patch.object(seawatch, "persistent_local_heat", return_value=True):
            return cut.run(), noted

    def test_usual_heat_that_surges_is_noted_and_never_a_sighting(self):
        found, noted = self.run_cut(60)
        self.assertEqual(found, {}, "the finder's sightings do not change")
        self.assertTrue(noted)
        self.assertTrue(all(haversine_km(s["lat"], s["lon"], 26.634, 50.163) <= 3 and s["rise"] >= 60 for s in noted), noted)

    def test_jubail_shows_in_every_picture_from_its_first(self):
        found, noted = self.run_cut(60, "site_jubail_20270102")
        self.assertEqual(found, {})
        strong = [s for s in noted if s["rise"] >= 200]
        self.assertEqual([s["t"][11:16] for s in strong], ["17:10", "17:20", "17:30", "17:40", "17:50", "18:00"])
        self.assertTrue(all(haversine_km(s["lat"], s["lon"], 27.0327, 49.5392) <= 3 for s in strong), strong)

    def test_off_nothing_is_noted(self):
        self.assertEqual(self.run_cut(0), ({}, []))

    def test_new_heat_is_a_sighting_as_before_not_a_surge(self):
        cfg = copy.deepcopy(engine.DEFAULTS)
        cfg["seawatch"]["site_surge_rise"] = 60
        with patch.object(engine, "DEFAULTS", cfg):
            self.assertEqual(Cut("site_ras_tanura_20261125").run().keys(), self.plain().keys())

    def plain(self):
        return Cut("site_ras_tanura_20261125").run()

    def test_one_row_an_episode_with_both_times_and_the_post_beside_it(self):
        from types import SimpleNamespace
        sp = {"t": "2027-01-02T17:10:00Z", "lat": 27.033, "lon": 49.54, "rise": 181.0, "glow": 90.0, "box": "site_east_sa", "usual": "x"}
        state, at = {}, lambda s: dt.datetime.fromisoformat(s).replace(tzinfo=dt.timezone.utc)
        seawatch.note_surges(state, [sp], at("2027-01-02T17:19:30"))
        # a picture the server sends twice is never the second one
        again = dict(sp, t="2027-01-02T17:20:00Z")
        seawatch.note_surges(state, [again], at("2027-01-02T17:28:00"), repeated=lambda s: {sp["t"]})
        self.assertNotIn("second", state["surge_trial"][0])
        seawatch.note_surges(state, [again], at("2027-01-02T17:29:10"))
        seawatch.note_surges(state, [dict(sp, t="2027-01-02T17:30:00Z")], at("2027-01-02T17:39:00"))
        inc = {"id": "j", "first": sp["t"], "last": "2027-01-02T17:30:00Z", "lat": 27.0327, "lon": 49.5392, "place": "land", "alerted_at": "2027-01-02T17:51:35Z"}
        engine.match_surges(SimpleNamespace(state=state, incidents=[inc]), at("2027-01-02T18:00:00"))
        (row,) = state["surge_trial"]
        self.assertEqual((row["seen"], row["second"], row["id"], row["posted_at"]),
                         ("2027-01-02T17:19:30Z", "2027-01-02T17:29:10Z", "j", "2027-01-02T17:51:35Z"))
        self.assertEqual(inc["surge_trial"], {"t": sp["t"], "seen": row["seen"], "second": row["second"]})


class Switch(unittest.TestCase):
    def test_the_sites_are_read_only_when_switched_on(self):
        C = copy.deepcopy(engine.DEFAULTS["seawatch"])
        self.assertFalse(any(b.get("land") for b in seawatch.live_boxes(C)))
        C["sites"] = True
        ids = [b["id"] for b in seawatch.live_boxes(C)]
        self.assertIn("site_east_sa", ids)
        ras_tanura = next(b for b in C["boxes"] if b["id"] == "site_east_sa")
        w, s, e, n = ras_tanura["bbox"]
        self.assertTrue(w <= 50.163 <= e and s <= 26.628 <= n)
        for box in C["boxes"]:
            if box.get("land"):
                self.assertIs(box.get("day"), False, "the day finder stays at sea")

    def test_a_site_never_makes_a_first_sighting_post(self):
        cfg = copy.deepcopy(engine.DEFAULTS)
        cfg["seawatch"].update(enabled=True)
        cfg["regions"] = [{"id": "gulf", "name": "الخليج الفارسي", "bbox": [47.8, 23.5, 56.6, 30.5]}]
        cand = {"t": iso(WHEN), "lat": 26.628, "lon": 50.163, "rise": 98.0, "src": "mtg_spot", "strong": False,
                "flame": True, "site": "site_east_sa", "land": True}
        with patch.object(preliminary, "sun_elevation", return_value=-30.0):
            self.assertEqual(preliminary.public_candidates(cfg, {"sea_candidates": [cand]}, [], WHEN), [])


class Posting(unittest.TestCase):
    def incident(self, pictures):
        cfg = copy.deepcopy(engine.DEFAULTS)
        dets = [{"src": "mtg_spot", "family": "mtg", "kind": "geo", "t": iso(WHEN + dt.timedelta(minutes=10 * k)),
                 "lat": 26.628, "lon": 50.163, "site": "site_east_sa"} for k in range(pictures)]
        inc = brain.new_incident(dets[0], "new")
        for d in dets:
            brain.add_to_incident(inc, d)
        # 3 km from the mapped port, 9 km from the refinery, heat around on most days (its flares)
        inc.update(place="land", where="في السعودية", country="السعودية", regions=["gulf"],
                   region_name="الخليج الفارسي", known_days=30, area_days=30, typical_frp=6.9,
                   facility={"label": "ميناء رأس تنورة", "code": "port", "km": 3.2})
        return brain.finalize(inc, cfg), cfg

    def test_a_blaze_seen_in_two_pictures_at_a_site_is_news(self):
        inc, cfg = self.incident(2)
        self.assertEqual(inc["verdict"], "مرجّح")
        self.assertTrue(brain.site_blaze(inc))
        self.assertEqual(inc["priority"], "high")
        self.assertTrue(brain.alert_worthy(inc, cfg))

    def test_one_picture_waits(self):
        inc, cfg = self.incident(1)
        self.assertEqual(inc["priority"], "low")

    def test_rasads_finder_alone_is_never_more_than_likely(self):
        inc, _ = self.incident(4)
        self.assertEqual(inc["verdict"], "مرجّح")
        for cause in ("هجوم", "استهداف", "ضربة"):
            self.assertNotIn(cause, brain.alert_message(inc, copy.deepcopy(engine.DEFAULTS)))


if __name__ == "__main__":
    unittest.main()
