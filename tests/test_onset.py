"""When the heat really began on land (onset.py): the walk back through the pictures, its wording, its
own queue below every video, and that the channel's posts stay as they are."""
import copy
import datetime as dt
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import numpy as np
from PIL import Image

from rasad import engine, mediaqueue, onset
from rasad.brain import add_to_incident, alert_message, finalize, new_incident
from rasad.util import UTC, iso, load_json

LAT, LON = 24.1144, 49.1151                       # HGOSP 3, Ghawar


class Pictures:
    """A stand-in for the European server: desert, and a hot spot at LAT, LON while `hot(t)`."""

    def __init__(self, hot, missing=(), served_off=(), ground=3, spot=240, slow=None):
        self.hot, self.missing, self.served_off = hot, set(missing), set(served_off)
        self.ground, self.spot, self.slow = ground, spot, slow
        self.asked = []

    def getmap(self, layer, bbox, W, H, t=None, quiet=False, timeout=None):
        self.asked.append(t)
        if self.slow:
            self.slow()
        if t in self.missing:
            return None, None
        red = np.full((H, W), self.ground, np.uint8)
        if self.hot(t):
            w, s, e, n = bbox
            r = int((n - LAT) / (n - s) * H)
            c = int((LON - w) / (e - w) * W)
            red[r - 2:r + 3, c - 3:c + 4] = self.spot
        rgb = np.stack([red, np.zeros_like(red), np.zeros_like(red)], -1)
        served = t + dt.timedelta(minutes=10) if t in self.served_off else t
        return Image.fromarray(rgb), served


def at(hh, mm, day=29):
    return dt.datetime(2026, 11, day, hh, mm, tzinfo=UTC)


class Clock:
    """time.monotonic for the walk: each picture costs `per` seconds."""

    def __init__(self, per):
        self.now, self.per = 0.0, per

    def __call__(self):
        return self.now

    def tick(self):
        self.now += self.per


class OnsetTests(unittest.TestCase):
    def setUp(self):
        self.cfg = copy.deepcopy(engine.DEFAULTS)
        self.inc = {"id": "hgosp3", "lat": LAT, "lon": LON, "first": "2026-11-29T09:30:00Z", "place": "land",
                    "priority": "high"}

    def line(self, rec):
        return onset.text(dict(self.inc, onset=rec), self.cfg)

    def test_finds_the_earliest_picture_of_the_unbroken_run(self):
        # HGOSP 3, 29 Nov 2026: in the pictures from 02:40 UTC, first counted at 09:30 by NASA
        pics = Pictures(lambda t: t >= at(2, 40))
        rec = onset.find(self.cfg, pics, self.inc)
        self.assertEqual((rec["seen_from"], rec["complete"], rec["open"], rec["stop"]),
                         ("2026-11-29T02:40:00Z", True, False, "misses"))
        self.assertNotIn(at(9, 30), pics.asked, "the first sighting's own picture is known already")
        self.assertEqual(min(pics.asked), at(2, 10), "three pictures without the heat end the walk")
        self.assertEqual(self.line(rec), "تجربة صامتة: الحرارة ظاهرة في صور القمر الأوروبي منذ 05:40 (بغداد)، "
                                         "قبل أول رصد بـ6 ساعات و50 دقيقة")

    def test_a_short_gap_does_not_break_the_run_but_three_pictures_do(self):
        pics = Pictures(lambda t: t >= at(8, 0) and t not in (at(8, 40), at(8, 50)))
        self.assertEqual(onset.find(self.cfg, pics, self.inc)["seen_from"], "2026-11-29T08:00:00Z")
        pics = Pictures(lambda t: t >= at(8, 0) and t not in (at(8, 30), at(8, 40), at(8, 50)))
        self.assertEqual(onset.find(self.cfg, pics, self.inc)["seen_from"], "2026-11-29T09:00:00Z")

    def test_nothing_before_the_first_sighting_tells_nothing(self):
        rec = onset.find(self.cfg, Pictures(lambda t: t >= at(9, 30)), self.inc)
        self.assertEqual((rec["seen_from"], rec["complete"], rec["open"]), (None, True, False))
        self.assertEqual(self.line(rec), "")

    def test_by_day_the_bar_rises_with_the_sunlit_ground(self):
        # sunlit sand at 140: the bar is 210, so a spot of 200 is not strong heat, one of 240 is
        self.assertIsNone(onset.find(self.cfg, Pictures(lambda t: True, ground=140, spot=200), self.inc)["seen_from"])
        rec = onset.find(self.cfg, Pictures(lambda t: t >= at(7, 0), ground=140, spot=240), self.inc)
        self.assertEqual(rec["seen_from"], "2026-11-29T07:00:00Z")

    def test_still_hot_at_the_end_of_the_window_is_told_as_at_least(self):
        self.cfg["onset"] = {"max_hours": 2}
        rec = onset.find(self.cfg, Pictures(lambda t: True), self.inc)
        self.assertEqual((rec["seen_from"], rec["open"], rec["complete"], rec["stop"]),
                         ("2026-11-29T07:30:00Z", True, True, "window"))
        self.assertEqual(self.line(rec), "تجربة صامتة: الحرارة ظاهرة في صور القمر الأوروبي منذ 10:30 (بغداد) "
                                         "على الأقل، قبل أول رصد بساعتين أو أكثر")

    def test_a_walk_cut_short_by_time_says_at_least_and_is_resumed(self):
        # the server is slow: 2 s a picture against a 60 s budget (the review of 2 Dec 2026)
        clock = Clock(2.0)
        pics = Pictures(lambda t: t >= at(2, 40), slow=clock.tick)
        with patch.object(onset.time, "monotonic", clock):
            rec = onset.find(self.cfg, pics, self.inc)
            self.assertEqual((rec["complete"], rec["open"], rec["stop"]), (False, True, "budget"))
            self.assertIn("على الأقل", self.line(rec), "never a start the walk did not reach")
            inc = dict(self.inc, onset=rec)
            self.assertTrue(onset.wanted(inc, self.cfg, at(10, 0)))
            asked = len(pics.asked)
            rec = onset.find(self.cfg, pics, inc)               # the next idle moment
        self.assertEqual((rec["seen_from"], rec["complete"], rec["open"], rec["tries"]),
                         ("2026-11-29T02:40:00Z", True, False, 2))
        self.assertGreater(min(pics.asked[:asked]), max(pics.asked[asked:]), "resumed where it stopped")
        self.assertFalse(onset.wanted(dict(self.inc, onset=rec), self.cfg, at(10, 0)))

    def test_a_video_asked_for_during_a_walk_takes_the_worker_back_at_once(self):
        # the review of 2 Dec 2026: a video a post waits for must not wait for the rest of a walk
        pics = Pictures(lambda t: t >= at(2, 40))
        asked = []
        rec = onset.find(self.cfg, pics, self.inc, stop=lambda: len(pics.asked) >= 2 and not asked.append(1))
        self.assertEqual((rec["stop"], rec["complete"], rec["tries"], len(pics.asked)), ("yield", False, 0, 2))
        rec = onset.find(self.cfg, pics, dict(self.inc, onset=rec))
        self.assertEqual((rec["seen_from"], rec["complete"], rec["tries"]), ("2026-11-29T02:40:00Z", True, 1))

    def test_a_start_hidden_by_missing_pictures_is_told_as_at_least(self):
        # heat from 04:30 UTC, but 04:30-04:50 cannot be had: 08:00 Baghdad is no start (truth 07:30)
        gone = {at(4, 30), at(4, 40), at(4, 50)}
        rec = onset.find(self.cfg, Pictures(lambda t: t >= at(4, 30), missing=gone), self.inc)
        self.assertEqual((rec["seen_from"], rec["open"], rec["complete"]), ("2026-11-29T05:00:00Z", True, True))
        self.assertIn("على الأقل", self.line(rec))
        # holes inside the run that heat came back after do not make the start uncertain
        rec = onset.find(self.cfg, Pictures(lambda t: t >= at(4, 30), missing={at(6, 0)}), self.inc)
        self.assertEqual((rec["seen_from"], rec["open"]), ("2026-11-29T04:30:00Z", False))

    def test_at_the_coast_the_bar_is_the_lands_not_the_seas(self):
        # Ras Tanura: 86% of the 24 km box is sea. By day sunlit land at 130 and sea at 20: the box's
        # median would be 20 (bar 110) and land at 190 would pass; the land's median 130 makes it 200
        def land_mask():
            return lambda la, lo: np.asarray(lo) < LON - 0.05    # the west part of the box is land
        size = 96
        bbox = onset.box_around(LAT, LON, 12.0)
        red = np.full((size, size), 20, np.uint8)
        with patch("rasad.geodb.land_mask_points", land_mask):
            land = onset.land_of(bbox, size, size)
        self.assertIsNotNone(land)
        red[land] = 130
        w, s_, e, n = bbox
        r = int((n - LAT) / (n - s_) * size)
        c = int((LON - 0.06 - w) / (e - w) * size)
        red[r - 1:r + 2, c - 1:c + 2] = 190                        # sunlit land 6 km west of the spot
        self.assertEqual(onset.hot_near(red, bbox, LAT, LON - 0.06, 4.0, land), 0.0)
        self.assertGreater(onset.hot_near(red, bbox, LAT, LON - 0.06, 4.0, None), 0.0, "the old bar let it pass")
        red[r - 1:r + 2, c - 1:c + 2] = 240
        self.assertGreater(onset.hot_near(red, bbox, LAT, LON - 0.06, 4.0, land), 0.0)

    def test_another_moments_picture_or_none_is_never_read_as_this_one(self):
        pics = Pictures(lambda t: t >= at(8, 0), missing={at(9, 0)}, served_off={at(8, 50)})
        rec = onset.find(self.cfg, pics, self.inc)
        self.assertEqual((rec["seen_from"], rec["missing"], rec["open"]), ("2026-11-29T08:00:00Z", 2, False))

    def test_a_server_that_cannot_answer_ends_the_walk_unfinished(self):
        gone = {at(9, 20) - dt.timedelta(minutes=10 * k) for k in range(20)}
        rec = onset.find(self.cfg, Pictures(lambda t: True, missing=gone), self.inc)
        self.assertEqual((rec["seen_from"], rec["pictures"], rec["missing"], rec["stop"], rec["complete"]),
                         (None, 0, 7, "missing", False))
        self.assertTrue(onset.wanted(dict(self.inc, onset=rec), self.cfg, at(10, 0)), "asked again later")
        tired = dict(rec, tries=onset.SETTINGS["max_tries"])
        self.assertFalse(onset.wanted(dict(self.inc, onset=tired), self.cfg, at(10, 0)), "not asked forever")

    def test_the_wording_counts_in_arabic_from_the_present_first_sighting(self):
        rec = {"seen_from": "2026-12-01T19:50:00Z", "open": False, "complete": True, "v": onset.VERSION}
        self.inc["first"] = "2026-12-01T20:30:00Z"
        self.assertTrue(self.line(rec).endswith("منذ 22:50 (بغداد)، قبل أول رصد بـ40 دقيقة"))
        self.inc["first"] = "2026-12-01T20:50:00Z"
        self.assertTrue(self.line(rec).endswith("قبل أول رصد بساعة"), "a later record keeps the line")
        self.inc["first"] = "2026-12-01T19:55:00Z"
        self.assertEqual(self.line(rec), "", "less than a picture ahead of an earlier first sighting")

    def test_which_events_are_walked(self):
        now = at(10, 0)
        self.assertTrue(onset.wanted(self.inc, self.cfg, now))
        self.assertFalse(onset.wanted(dict(self.inc, place="sea"), self.cfg, now), "the sea has its own look back")
        self.assertFalse(onset.wanted(dict(self.inc, place="coast"), self.cfg, now), "not replayed at the coast")
        self.assertFalse(onset.wanted(dict(self.inc, priority="low"), self.cfg, now))
        self.assertFalse(onset.wanted(dict(self.inc, preliminary=True), self.cfg, now))
        self.assertFalse(onset.wanted(self.inc, self.cfg, now + dt.timedelta(days=3)), "too old to walk")
        done = dict(self.inc, onset={"for_first": self.inc["first"], "seen_from": None, "complete": True,
                                     "tries": 1, "v": onset.VERSION})
        self.assertFalse(onset.wanted(done, self.cfg, now))
        self.assertTrue(onset.wanted(dict(done, first="2026-11-29T05:00:00Z"), self.cfg, now),
                        "an earlier first sighting is walked again")
        self.cfg["onset"] = {"enabled": False}
        self.assertFalse(onset.wanted(self.inc, self.cfg, now))

    def test_a_wrong_setting_breaks_nothing(self):
        self.cfg["onset"] = True
        self.assertTrue(onset.wanted(self.inc, self.cfg, at(10, 0)))
        self.assertEqual(onset.text(self.inc, self.cfg), "")

    def test_the_post_does_not_change(self):
        det = {"src": "VIIRS_NOAA21_NRT", "family": "viirs", "kind": "polar", "lat": LAT, "lon": LON,
               "t": "2026-11-29T09:30:00Z", "frp": 53.6, "conf": "n", "night": False}
        inc = new_incident(det, "new")
        add_to_incident(inc, det)
        inc.update(place="land", where="على بعد 7 كم جنوب شرق حرض (السعودية)", country="السعودية",
                   facility=None, known_days=0, area_days=0, headline="حريق في السعودية")
        finalize(inc, self.cfg)
        before = alert_message(inc, self.cfg)
        inc["onset"] = {"for_first": inc["first"], "seen_from": "2026-11-29T02:40:00Z", "open": False,
                        "complete": True, "v": onset.VERSION}
        self.assertEqual(alert_message(inc, self.cfg), before)
        self.assertNotIn("ظاهرة في صور", before)
        self.assertIn("🕒 <b>أول رصد:</b>", before)


class OnsetQueueTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        root = Path(temporary.name)
        self.cfg = copy.deepcopy(engine.DEFAULTS)
        self.cfg.update(_state_dir=root / "state", _site_dir=root / "site")
        self.now = at(10, 0)
        det = {"src": "VIIRS_NOAA21_NRT", "family": "viirs", "kind": "polar", "lat": LAT, "lon": LON,
               "t": "2026-11-29T09:30:00Z", "frp": 53.6, "conf": "n", "night": False}
        self.inc = new_incident(det, "new")
        add_to_incident(self.inc, det)
        self.inc.update(place="land", where="على بعد 7 كم جنوب شرق حرض", country="السعودية", facility=None,
                        known_days=0, area_days=0, priority="high")
        finalize(self.inc, self.cfg)
        self.inc["priority"] = "high"
        self.state = SimpleNamespace(incidents=[self.inc], state={})
        session = MagicMock()
        session.__enter__.return_value = session
        patcher = patch.object(mediaqueue, "make_session", return_value=session)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.walks = []
        walk = patch.object(onset, "find", side_effect=self.walk)
        walk.start()
        self.addCleanup(walk.stop)

    def walk(self, cfg, wms, inc, stop=None):
        self.walks.append(inc["id"])
        return {"for_first": inc["first"], "seen_from": "2026-11-29T02:40:00Z", "open": False, "complete": True,
                "stop": "misses", "next": None, "pictures": 44, "missing": 0, "tries": 1, "v": onset.VERSION}

    def test_the_worker_walks_when_idle_and_the_scanner_takes_it(self):
        self.assertTrue(mediaqueue.request_onset(self.cfg, self.inc, self.now))
        self.assertFalse(mediaqueue.request_onset(self.cfg, self.inc, self.now), "asked once")
        self.assertTrue(mediaqueue.process_onset_one(self.cfg, self.now))
        self.assertFalse(mediaqueue.process_onset_one(self.cfg, self.now), "nothing left to walk")
        self.assertEqual(mediaqueue.consume_onsets(self.cfg, self.state, self.now), 1)
        self.assertEqual(self.inc["onset"]["seen_from"], "2026-11-29T02:40:00Z")
        self.assertEqual(self.walks, [self.inc["id"]])
        self.assertFalse(onset.wanted(self.inc, self.cfg, self.now), "done for this first sighting")
        self.assertEqual(list(mediaqueue.onset_dir(self.cfg).glob("*.json")), [])
        item = engine.public_item(self.inc)
        self.assertEqual(item["onset"], self.inc["onset"])
        self.assertIn("منذ 05:40", onset.text(item, self.cfg))

    def test_a_video_due_always_goes_first(self):
        mediaqueue.request_onset(self.cfg, self.inc, self.now)
        self.assertFalse(mediaqueue.request_clip(self.cfg, self.inc, self.now))     # a video waits
        self.assertFalse(mediaqueue.process_onset_one(self.cfg, self.now))
        self.assertEqual(self.walks, [], "no walk while a video is due")

    def test_a_flare_markers_video_is_never_walked(self):
        # flare markers' videos go through the video queue as "land" (flares.clip_incident); only the
        # scanner's own requests are walked (the review of 2 Dec 2026)
        from rasad import flares
        site = {"lat": LAT, "lon": LON, "label": "منشأة", "seen": {"2026-11-29T09:00:00Z": 20.0}}
        ep = {"id": "flare-x", "first": "2026-11-29T08:00:00Z", "last": "2026-11-29T09:00:00Z", "peak": 20.0,
              "peak_t": "2026-11-29T09:00:00Z"}
        marker = flares.clip_incident(site, ep)

        def render(cfg, wms, state, inc, now, refresh=False):
            for field, suffix in (("clip", "mp4"), ("snap", "jpg")):
                name = f"clips/{inc['id']}.{suffix}"
                path = cfg["_site_dir"] / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes(b"asset")
                inc[field] = name
            return True
        with patch.object(engine, "add_clip", side_effect=render):
            self.assertFalse(mediaqueue.request_clip(self.cfg, marker, self.now))
            self.assertTrue(mediaqueue.process_one(self.cfg, self.now))
        self.assertFalse(mediaqueue.process_onset_one(self.cfg, self.now), "only the scanner asks for walks")
        self.assertEqual(self.walks, [])

    def test_a_failing_walk_is_not_asked_forever(self):
        onset.find.side_effect = RuntimeError("server gone")
        for _ in range(onset.SETTINGS["max_tries"]):
            self.assertTrue(onset.wanted(self.inc, self.cfg, self.now))
            mediaqueue.request_onset(self.cfg, self.inc, self.now)
            mediaqueue.process_onset_one(self.cfg, self.now)
            mediaqueue.consume_onsets(self.cfg, self.state, self.now)
        self.assertFalse(onset.wanted(self.inc, self.cfg, self.now))
        self.assertEqual(onset.text(self.inc, self.cfg), "")

    def test_a_newer_request_wins_over_a_walk_in_progress(self):
        def walk_and_move(cfg, wms, inc, stop=None):
            # the first sighting moves earlier while the worker walks the old one
            self.inc["first"] = "2026-11-29T08:00:00Z"
            mediaqueue.request_onset(self.cfg, self.inc, self.now)
            return self.walk(cfg, wms, inc)
        onset.find.side_effect = walk_and_move
        mediaqueue.request_onset(self.cfg, self.inc, self.now)
        self.assertTrue(mediaqueue.process_onset_one(self.cfg, self.now))
        job = load_json(next(mediaqueue.onset_dir(self.cfg).glob("*.json")), {})
        self.assertNotIn("result", job, "the stale walk is not written over the newer request")
        self.assertEqual(job["incident"]["first"], "2026-11-29T08:00:00Z")

    def test_the_media_worker_loop_makes_videos_before_walks(self):
        from rasad import main
        order = []
        with patch.object(mediaqueue, "process_one", side_effect=lambda cfg: order.append("video") or True), \
                patch.object(mediaqueue, "process_onset_one", side_effect=lambda cfg: order.append("walk") or False):
            main.media_worker(self.cfg, once=True)
        self.assertEqual(order, ["video"])
        order.clear()
        with patch.object(mediaqueue, "process_one", side_effect=lambda cfg: order.append("video") or False), \
                patch.object(mediaqueue, "process_onset_one", side_effect=lambda cfg: order.append("walk") or False):
            main.media_worker(self.cfg, once=True)
        self.assertEqual(order, ["video", "walk"])


if __name__ == "__main__":
    unittest.main()
