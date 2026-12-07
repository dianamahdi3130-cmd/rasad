"""The sea finder's own posts, off in some seas (7 Dec 2026), and a picture the server sends twice.

Six likely-wrong posts from the finder alone in nine days came from the Red Sea boxes and gulf_north;
its real catches (the strait's burning ships) were in hormuz_oman. `quiet_boxes` keeps what the finder
alone sees in those seas in the app until NASA or the official symbols see it too. Two of the wrong
posts (Duba 20:10 and Didamar 21:00, 3 Dec 2026) were one picture served twice and counted as a pair.
"""
import copy
import datetime as dt
import os
import sys
import unittest
from unittest.mock import Mock

import numpy as np

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, HERE)

from rasad import engine, seawatch  # noqa: E402

QUIET = ["red_sea_bab", "red_sea_south", "red_sea_middle", "red_sea_upper", "red_sea_north", "gulf_north"]


def sw(**over):
    C = copy.deepcopy(engine.DEFAULTS["seawatch"])
    C.update(quiet_boxes=list(QUIET), **over)
    return C


def finder_inc(points, srcs=("mtg_spot",), **extra):
    obs = [{"src": "mtg_spot", "family": "mtg", "kind": "geo", "t": f"2026-12-06T23:{30 + 10 * i:02d}:00Z",
            "lat": la, "lon": lo, **extra} for i, (la, lo) in enumerate(points)]
    return {"id": "x", "srcs": list(srcs), "observations": obs, "lat": points[0][0], "lon": points[0][1]}


class Quiet(unittest.TestCase):
    def test_the_northern_gulf_and_the_red_sea_are_quiet(self):
        self.assertTrue(seawatch.quiet_here(finder_inc([(28.5174, 49.7875), (28.5241, 49.8157)]), sw()))  # Harqus, 7 Dec
        self.assertTrue(seawatch.quiet_here(finder_inc([(25.244, 36.304), (25.25, 36.31)]), sw()))         # Red Sea, 29 Nov
        self.assertTrue(seawatch.quiet_here(finder_inc([(27.974, 51.280)]), sw()))                         # Bardkhun, 1 Dec

    def test_the_strait_keeps_its_posts(self):
        self.assertFalse(seawatch.quiet_here(finder_inc([(26.30, 56.30), (26.31, 56.31)]), sw()))          # Khasab
        self.assertFalse(seawatch.quiet_here(finder_inc([(25.5, 54.0)]), sw()))                            # southern Gulf

    def test_a_great_site_is_never_quiet(self):
        # a sighting the site watch made is marked as the site's, wherever it is
        self.assertFalse(seawatch.quiet_here(finder_inc([(29.07, 48.13)], site="site_kuwait"), sw()))
        # a speck the sea box saw in the water of Kuwait's rectangle is the northern Gulf's
        self.assertTrue(seawatch.quiet_here(finder_inc([(29.18, 48.33)]), sw()))

    def test_one_sighting_outside_the_quiet_seas_keeps_the_post(self):
        self.assertFalse(seawatch.quiet_here(finder_inc([(28.5, 49.8), (26.3, 56.3)]), sw()))
        # on the line between the southern and the northern Gulf: the southern Gulf still posts
        self.assertFalse(seawatch.quiet_here(finder_inc([(27.8, 51.0)]), sw()))

    def test_nothing_quiet_without_the_list(self):
        C = sw(); C["quiet_boxes"] = []
        self.assertFalse(seawatch.quiet_here(finder_inc([(28.5174, 49.7875)]), C))
        C.pop("quiet_boxes")
        self.assertFalse(seawatch.quiet_here(finder_inc([(28.5174, 49.7875)]), C))

    def test_held_only_while_the_finder_alone_saw_it(self):
        C = sw()
        self.assertTrue(engine.finder_held(finder_inc([(28.5174, 49.7875)]), C))
        # NASA saw it too: posted by the usual rules
        self.assertFalse(engine.finder_held(finder_inc([(28.5174, 49.7875)], srcs=("mtg_spot", "VIIRS_NOAA21_NRT")), C))
        # the strait: the finder alone still posts
        self.assertFalse(engine.finder_held(finder_inc([(26.30, 56.30)]), C))
        # everything off, as before
        self.assertTrue(engine.finder_held(finder_inc([(26.30, 56.30)]), sw(alerts=False)))


class Prints(unittest.TestCase):
    def test_a_piece_sent_again_has_the_same_print(self):
        a = np.arange(2000 * 1800, dtype=np.uint32).astype(np.uint8).reshape(1800, 2000)
        b = a.copy()
        b[1500, 1500] += 1                       # one pixel of the last piece changed
        pa, pb = seawatch.picture_prints(a), seawatch.picture_prints(b)
        self.assertEqual(len(pa), 4)             # 2 x 2 pieces, as the server is asked
        self.assertEqual(pa[:3], pb[:3])
        self.assertNotEqual(pa[3], pb[3])
        self.assertIsNone(seawatch.picture_prints(None))

    def test_the_piece_that_holds_a_place(self):
        bbox = [55.0, 22.0, 60.0, 27.0]
        self.assertEqual(seawatch.piece_at(bbox, 2000, 1800, 26.9, 55.1), 0)     # north-west
        self.assertEqual(seawatch.piece_at(bbox, 2000, 1800, 22.1, 59.9), 3)     # south-east
        self.assertEqual(seawatch.piece_at(bbox, 500, 500, 24.0, 57.0), 0)       # one piece
        self.assertIsNone(seawatch.piece_at(bbox, 500, 500, 30.0, 57.0))

    def test_repeated_times_and_the_pair(self):
        book = {"2026-12-03T17:50:00Z": ["p1", "p2"], "2026-12-03T17:40:00Z": ["q1", "p2"]}
        rep = seawatch.repeated_times(book, "2026-12-03T18:00:00Z", ["x1", "p2"], 1)
        self.assertEqual(rep, {"2026-12-03T17:50:00Z", "2026-12-03T17:40:00Z"})
        self.assertEqual(seawatch.repeated_times(book, "2026-12-03T18:00:00Z", ["x1", "p2"], 0), set())
        cands = [{"t": "2026-12-03T17:50:00Z", "lat": 26.53, "lon": 56.51}]
        spot = {"t": "2026-12-03T18:00:00Z", "lat": 26.53, "lon": 56.51}
        self.assertEqual(seawatch.confirm(cands, spot, repeated=rep), [])
        self.assertEqual(len(seawatch.confirm(cands, spot)), 1)


T0 = dt.datetime(2026, 12, 3, 18, 0, tzinfo=dt.timezone.utc)
T1 = T0 + dt.timedelta(minutes=10)
SPECKS = [(25.60, 55.10), (25.60, 55.36)]      # in both boxes; in box b only


class FakeWMS:
    """The server, with a speck at both places from 18:00; `repeat` sends 18:00 again for 18:10."""
    url = "fake"

    def __init__(self, repeat):
        self.repeat = repeat

    def getmap(self, layer, bbox, W, H, t=None, quiet=False, **_):
        w, s, e, n = bbox
        lons = w + (np.arange(W) + 0.5) / W * (e - w)
        lats = n - (np.arange(H) + 0.5) / H * (n - s)
        gl, go = np.meshgrid(lats, lons, indexing="ij")
        img = np.zeros((H, W, 4), np.uint8)
        img[..., 3] = 255
        if layer != "mtg_fd:rgb_firetemperature":
            img[..., :3] = 128
            return img, None
        seen = T0 if (self.repeat and t == T1) else t
        rng = np.random.default_rng(int(seen.timestamp()) + int(w * 1000) + int(s * 1000))
        img[..., 0] = 5 + rng.integers(0, 2, size=(H, W))
        if seen in (T0, T1):
            for la, lo in SPECKS:
                d = np.hypot((gl - la) * 111.32, (go - lo) * 111.32 * np.cos(np.radians(la)))
                m = d <= 0.6
                img[..., 0][m], img[..., 1][m], img[..., 2][m] = 30, 8, 8
        return img, None


class RepeatedPictureInTheFinder(unittest.TestCase):
    """The finder itself, with two boxes that overlap: a picture sent again is one sighting there."""

    def run_two_checks(self, repeat):
        cfg = copy.deepcopy(engine.DEFAULTS)
        C = cfg["seawatch"]
        C["boxes"] = [{"id": "a", "bbox": [54.95, 25.35, 55.30, 25.85]},
                      {"id": "b", "bbox": [55.00, 25.40, 55.45, 25.90]}]
        C.update(slots_per_run=1, catchup_hours=0, budget_s=900, delay_min=0, priority_boxes=[], quiet_boxes=[])
        C["daytime"]["enabled"] = False
        avail = Mock()
        avail.has.return_value = True
        state, rows = {}, []
        for now in (T0 + dt.timedelta(minutes=8), T1 + dt.timedelta(minutes=8)):
            rows += seawatch.watch(cfg, FakeWMS(repeat), state, now, avail=avail)
        return rows, state

    def test_a_picture_sent_again_makes_no_pair(self):
        rows, state = self.run_two_checks(repeat=True)
        self.assertEqual(rows, [])
        self.assertEqual(set(state["sea_prints"]), {"a", "b"})

    def test_two_new_pictures_make_pairs(self):
        rows, _ = self.run_two_checks(repeat=False)
        places = {(round(r["lat"], 1), round(r["lon"], 1)) for r in rows}
        self.assertIn((25.6, 55.1), places)
        self.assertIn((25.6, 55.4), places)


if __name__ == "__main__":
    unittest.main()
