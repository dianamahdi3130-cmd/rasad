"""When the heat really began on land (onset.py): the walk back through the pictures, its wording,
and that it reaches the app through the media worker while the channel's posts stay as they are."""
import copy
import datetime as dt
import unittest
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import numpy as np
from PIL import Image

from rasad import engine, mediaqueue, onset
from rasad.brain import add_to_incident, alert_message, finalize, new_incident
from rasad.util import UTC, box_around, iso

LAT, LON = 24.1144, 49.1151                       # HGOSP 3, Ghawar


class Pictures:
    """A stand-in for the European server: dark desert, and a hot spot at LAT, LON while `hot(t)`."""

    def __init__(self, hot, missing=(), served_off=(), day=False):
        self.hot, self.missing, self.served_off, self.day = hot, set(missing), set(served_off), day
        self.asked = []

    def getmap(self, layer, bbox, W, H, t=None, quiet=False, timeout=None):
        self.asked.append(t)
        if t in self.missing:
            return None, None
        red = np.full((H, W), 75 if self.day else 3, np.uint8)      # sunlit sand is warm in the red
        if self.hot(t):
            w, s, e, n = bbox
            r = int((n - LAT) / (n - s) * H)
            c = int((LON - w) / (e - w) * W)
            red[r - 2:r + 3, c - 3:c + 4] = 240
        rgb = np.stack([red, np.zeros_like(red), np.zeros_like(red)], -1)
        served = t + dt.timedelta(minutes=10) if t in self.served_off else t
        return Image.fromarray(rgb), served


def at(hh, mm, day=29):
    return dt.datetime(2026, 11, day, hh, mm, tzinfo=UTC)


class OnsetTests(unittest.TestCase):
    def setUp(self):
        self.cfg = copy.deepcopy(engine.DEFAULTS)
        self.inc = {"id": "hgosp3", "lat": LAT, "lon": LON, "first": "2026-11-29T09:30:00Z", "place": "land"}

    def test_finds_the_earliest_picture_of_the_unbroken_run(self):
        # HGOSP 3, 29 Nov 2026: in the pictures from 02:40 UTC, first counted at 09:30 by NASA
        pics = Pictures(lambda t: t >= at(2, 40))
        rec = onset.find(self.cfg, pics, self.inc)
        self.assertEqual(rec["seen_from"], "2026-11-29T02:40:00Z")
        self.assertFalse(rec["open"])
        self.assertEqual(rec["for_first"], self.inc["first"])
        self.assertNotIn(at(9, 30), pics.asked, "the first sighting's own picture is known already")
        self.assertEqual(min(pics.asked), at(2, 10), "three pictures without the heat end the walk")
        self.inc["onset"] = rec
        self.assertEqual(onset.text(self.inc, self.cfg),
                         "تجربة صامتة: الحرارة ظاهرة في صور القمر الأوروبي منذ 05:40 (بغداد)، قبل أول رصد بـ6 ساعات و50 دقيقة")

    def test_a_short_gap_does_not_break_the_run_but_three_pictures_do(self):
        pics = Pictures(lambda t: t >= at(8, 0) and t not in (at(8, 40), at(8, 50)))
        self.assertEqual(onset.find(self.cfg, pics, self.inc)["seen_from"], "2026-11-29T08:00:00Z")
        pics = Pictures(lambda t: t >= at(8, 0) and t not in (at(8, 30), at(8, 40), at(8, 50)))
        self.assertEqual(onset.find(self.cfg, pics, self.inc)["seen_from"], "2026-11-29T09:00:00Z")

    def test_nothing_before_the_first_sighting_tells_nothing(self):
        rec = onset.find(self.cfg, Pictures(lambda t: t >= at(9, 30)), self.inc)
        self.assertIsNone(rec["seen_from"])
        self.inc["onset"] = rec
        self.assertEqual(onset.text(self.inc, self.cfg), "")

    def test_by_day_the_test_rises_with_the_sunlit_ground(self):
        rec = onset.find(self.cfg, Pictures(lambda t: t >= at(7, 0), day=True), self.inc)
        self.assertEqual(rec["seen_from"], "2026-11-29T07:00:00Z")
        self.assertEqual(onset.find(self.cfg, Pictures(lambda t: False, day=True), self.inc)["seen_from"], None)

    def test_still_hot_at_the_oldest_picture_is_told_as_at_least(self):
        self.cfg["onset"] = {"max_hours": 2}
        rec = onset.find(self.cfg, Pictures(lambda t: True), self.inc)
        self.assertTrue(rec["open"])
        self.assertEqual(rec["seen_from"], "2026-11-29T07:30:00Z")
        self.inc["onset"] = rec
        self.assertEqual(onset.text(self.inc, self.cfg),
                         "تجربة صامتة: الحرارة ظاهرة في صور القمر الأوروبي منذ 10:30 (بغداد) على الأقل، "
                         "قبل أول رصد بساعتين أو أكثر")

    def test_another_moments_picture_or_none_is_never_read_as_this_one(self):
        missing = {at(9, 0)}
        off = {at(8, 50)}
        pics = Pictures(lambda t: t >= at(8, 0), missing=missing, served_off=off)
        rec = onset.find(self.cfg, pics, self.inc)
        self.assertEqual(rec["seen_from"], "2026-11-29T08:00:00Z")
        self.assertEqual(rec["missing"], 2)

    def test_a_server_that_cannot_answer_stops_the_walk(self):
        rec = onset.find(self.cfg, Pictures(lambda t: True, missing={at(9, 20) - dt.timedelta(minutes=10 * k)
                                                                     for k in range(20)}), self.inc)
        self.assertEqual((rec["seen_from"], rec["pictures"]), (None, 0))
        self.assertEqual(rec["missing"], 7)

    def test_the_wording_counts_in_arabic(self):
        def line(first, seen):
            inc = {"first": first, "onset": {"for_first": first, "seen_from": seen, "v": onset.VERSION}}
            return onset.text(inc, self.cfg)
        self.assertTrue(line("2026-12-01T20:30:00Z", "2026-12-01T19:50:00Z").endswith(
            "منذ 22:50 (بغداد)، قبل أول رصد بـ40 دقيقة"))
        self.assertTrue(line("2026-11-29T09:20:00Z", "2026-11-29T08:20:00Z").endswith("قبل أول رصد بساعة"))
        self.assertEqual(line("2026-11-29T09:20:00Z", "2026-11-29T09:15:00Z"), "", "less than a picture ahead")

    def test_only_heat_on_land_and_once_for_each_first_sighting(self):
        self.assertTrue(onset.wanted(self.inc, self.cfg))
        self.assertFalse(onset.wanted(dict(self.inc, place="sea"), self.cfg), "the sea has its own look back")
        self.assertFalse(onset.wanted(dict(self.inc, preliminary=True), self.cfg))
        done = dict(self.inc, onset={"for_first": self.inc["first"], "seen_from": None, "v": onset.VERSION})
        self.assertFalse(onset.wanted(done, self.cfg))
        self.assertTrue(onset.wanted(dict(done, first="2026-11-29T05:00:00Z"), self.cfg),
                        "an earlier first sighting is walked back again")
        self.cfg["onset"] = {"enabled": False}
        self.assertFalse(onset.wanted(self.inc, self.cfg))

    def test_the_post_does_not_change(self):
        det = {"src": "VIIRS_NOAA21_NRT", "family": "viirs", "kind": "polar", "lat": LAT, "lon": LON,
               "t": "2026-11-29T09:30:00Z", "frp": 53.6, "conf": "n", "night": False}
        inc = new_incident(det, "new")
        add_to_incident(inc, det)
        inc.update(place="land", where="على بعد 7 كم جنوب شرق حرض (السعودية)", country="السعودية",
                   facility=None, known_days=0, area_days=0, headline="حريق في السعودية")
        finalize(inc, self.cfg)
        before = alert_message(inc, self.cfg)
        inc["onset"] = {"for_first": inc["first"], "seen_from": "2026-11-29T02:40:00Z", "open": False, "v": 1}
        self.assertEqual(alert_message(inc, self.cfg), before)
        self.assertNotIn("ظاهرة في صور", before)


class OnsetThroughTheMediaWorker(unittest.TestCase):
    def setUp(self):
        import tempfile
        from pathlib import Path
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        root = Path(temporary.name)
        self.cfg = copy.deepcopy(engine.DEFAULTS)
        self.cfg.update(_state_dir=root / "state", _site_dir=root / "site")
        self.now = dt.datetime(2026, 11, 29, 10, tzinfo=UTC)
        det = {"src": "VIIRS_NOAA21_NRT", "family": "viirs", "kind": "polar", "lat": LAT, "lon": LON,
               "t": "2026-11-29T09:30:00Z", "frp": 53.6, "conf": "n", "night": False}
        self.inc = new_incident(det, "new")
        add_to_incident(self.inc, det)
        self.inc.update(place="land", where="على بعد 7 كم جنوب شرق حرض", country="السعودية", facility=None,
                        known_days=0, area_days=0)
        finalize(self.inc, self.cfg)
        self.state = SimpleNamespace(incidents=[self.inc], state={})
        session = MagicMock()
        session.__enter__.return_value = session
        patcher = patch.object(mediaqueue, "make_session", return_value=session)
        patcher.start()
        self.addCleanup(patcher.stop)
        render = patch.object(engine, "add_clip", side_effect=self.render)
        render.start()
        self.addCleanup(render.stop)
        self.walks = []
        walk = patch.object(onset, "find", side_effect=self.walk)
        walk.start()
        self.addCleanup(walk.stop)

    def render(self, cfg, wms, state, inc, now, refresh=False):
        for field, suffix in (("clip", "mp4"), ("snap", "jpg")):
            name = f"clips/{inc['id']}.{suffix}"
            path = cfg["_site_dir"] / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(b"asset")
            inc[field] = name
        inc.update(clip_max_frp=53.6, clip_peak_time="2026-11-29T09:30:00Z", clip_style=engine.CLIP_STYLE,
                   clip_updated_at=iso(now))
        return True

    def walk(self, cfg, wms, inc):
        self.walks.append(inc["first"])
        return {"for_first": inc["first"], "seen_from": "2026-11-29T02:40:00Z", "open": False,
                "pictures": 44, "missing": 0, "v": onset.VERSION}

    def test_the_worker_walks_back_once_and_the_scanner_keeps_it(self):
        self.assertFalse(mediaqueue.request_clip(self.cfg, self.inc, self.now))
        mediaqueue.process_one(self.cfg, self.now)
        self.assertEqual(mediaqueue.consume_results(self.cfg, self.state, self.now), 1)
        self.assertEqual(self.inc["onset"]["seen_from"], "2026-11-29T02:40:00Z")
        self.assertEqual(self.walks, [self.inc["first"]])
        item = engine.public_item(self.inc)
        self.assertEqual(item["onset"], self.inc["onset"])
        self.assertIn("منذ 05:40", onset.text(item, self.cfg))
        # a stronger reading makes a new video, which does not walk back again for the same first
        # sighting, and the line stays
        later = self.now + dt.timedelta(minutes=20)
        add_to_incident(self.inc, {"src": "VIIRS_NOAA20_NRT", "family": "viirs", "kind": "polar", "lat": LAT,
                                   "lon": LON, "t": "2026-11-29T10:10:00Z", "frp": 90.0, "conf": "n", "night": False})
        finalize(self.inc, self.cfg)
        self.assertFalse(mediaqueue.request_clip(self.cfg, self.inc, later, refresh=True))
        mediaqueue.process_one(self.cfg, later)
        self.assertEqual(mediaqueue.consume_results(self.cfg, self.state, later), 1)
        self.assertEqual(len(self.walks), 1)
        self.assertEqual(self.inc["onset"]["seen_from"], "2026-11-29T02:40:00Z")

    def test_a_failed_walk_never_costs_the_video(self):
        onset.find.side_effect = RuntimeError("server gone")
        self.assertFalse(mediaqueue.request_clip(self.cfg, self.inc, self.now))
        mediaqueue.process_one(self.cfg, self.now)
        self.assertEqual(mediaqueue.consume_results(self.cfg, self.state, self.now), 1)
        self.assertTrue(self.inc["clip"])
        self.assertNotIn("onset", self.inc)


if __name__ == "__main__":
    unittest.main()
