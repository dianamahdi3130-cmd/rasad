"""The sea finder's own posts, off in some seas (7 Dec 2026), and a picture the server sends twice.

Six likely-wrong posts from the finder alone in nine days came from the Red Sea boxes and gulf_north;
its real catches (the strait's burning ships) were in hormuz_oman. `quiet_boxes` keeps what the finder
alone sees in those seas in the app until NASA or the official symbols see it too. Two of the wrong
posts (Duba 20:10 and Didamar 21:00, 3 Dec 2026) were one picture served twice and counted as a pair.
"""
import copy
import os
import sys
import unittest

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
        # Kuwait's site box lies inside gulf_north: a blaze at Ahmadi keeps its post
        self.assertFalse(seawatch.quiet_here(finder_inc([(29.07, 48.13)]), sw()))
        # and a sighting marked as a site's, wherever it is
        self.assertFalse(seawatch.quiet_here(finder_inc([(28.5, 49.8)], site="site_kuwait"), sw()))

    def test_one_sighting_outside_the_quiet_seas_keeps_the_post(self):
        self.assertFalse(seawatch.quiet_here(finder_inc([(28.5, 49.8), (26.3, 56.3)]), sw()))

    def test_nothing_quiet_without_the_list(self):
        C = sw(); C["quiet_boxes"] = []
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


class RepeatedPicture(unittest.TestCase):
    def cand(self, t, digest=None):
        c = {"t": t, "lat": 26.53, "lon": 56.51, "rise": 9.0, "src": seawatch.SRC}
        if digest:
            c["digest"] = digest
        return c

    def test_one_picture_sent_twice_is_not_a_pair(self):
        a = np.arange(64, dtype=np.uint8).reshape(8, 8)
        same = seawatch.picture_digest(a.copy())
        self.assertEqual(seawatch.picture_digest(a), same)
        earlier = [self.cand("2026-12-03T17:50:00Z", same)]
        self.assertEqual(seawatch.confirm(earlier, self.cand("2026-12-03T18:00:00Z", same)), [])

    def test_two_pictures_are_a_pair(self):
        a = np.arange(64, dtype=np.uint8).reshape(8, 8)
        b = a.copy(); b[3, 3] += 1
        earlier = [self.cand("2026-12-03T17:50:00Z", seawatch.picture_digest(a))]
        later = self.cand("2026-12-03T18:00:00Z", seawatch.picture_digest(b))
        self.assertEqual(len(seawatch.confirm(earlier, later)), 1)

    def test_sightings_kept_before_the_fingerprint_still_pair(self):
        earlier = [self.cand("2026-12-03T17:50:00Z")]
        self.assertEqual(len(seawatch.confirm(earlier, self.cand("2026-12-03T18:00:00Z", "abc"))), 1)
        self.assertIsNone(seawatch.picture_digest(None))


if __name__ == "__main__":
    unittest.main()
