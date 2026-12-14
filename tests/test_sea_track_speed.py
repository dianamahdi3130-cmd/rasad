"""A fire at sea moving at a ship's speed (brain._track_km, sea_track_kmh) and its silent trial
(incidents.sea_track_trial_kmh, brain.track_trial, engine.log_track_trials).

The case: the tanker ACERS, 14 Dec 2026, burning while it went south at 8-9 knots east of Musandam,
posted three times (posts 1590, 1591, 1595): the sea finder's spot moved 3.03 km in one ten-minute
step, and 6.41 km across a picture it missed. The sightings below are the finder's own, as stored.
"""
import copy
import os
import tempfile
import types
import unittest

from rasad import brain, engine

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CFG = engine.load_config(os.path.join(HERE, "config.yaml"), state_dir=tempfile.mkdtemp(),
                         site_dir=tempfile.mkdtemp())
ACERS = [("00:20", 26.2128, 56.5598), ("00:30", 26.1881, 56.5647), ("00:50", 26.1320, 56.5499),
         ("01:00", 26.1162, 56.5598), ("01:10", 26.0893, 56.5573), ("01:20", 26.0691, 56.5598),
         ("01:30", 26.0533, 56.5622), ("01:40", 26.0264, 56.5573), ("01:50", 26.0062, 56.5598),
         ("02:00", 25.9770, 56.5548), ("02:10", 25.9545, 56.5548), ("02:20", 25.9321, 56.5548)]


def spot(hhmm, lat, lon):
    return {"src": "mtg_spot", "family": "mtg", "kind": "geo", "t": f"2026-12-14T{hhmm}:00Z", "lat": lat, "lon": lon,
            "frp": None}


def replay(rules, sightings=ACERS, merge_km=6.0):
    """The sightings in their order, each joined to a fire or making a new one, as the check does."""
    incidents = []
    for hhmm, lat, lon in sightings:
        d = spot(hhmm, lat, lon)
        inc = brain.find_incident(incidents, d, merge_km, 12, rules=rules)
        if inc is None:
            inc = brain.new_incident(d, "new")
            inc["place"] = "sea"
            incidents.append(inc)
        brain.add_to_incident(inc, d)
    return incidents


class MovingShip(unittest.TestCase):
    def test_the_live_rule_split_the_tanker_in_three(self):
        incs = replay({})
        self.assertEqual([i["first"][11:16] for i in incs], ["00:20", "00:50", "01:40"], "as posted on 14 Dec 2026")

    def test_at_a_ships_speed_it_is_one_fire(self):
        incs = replay({"sea_track_kmh": 30})
        self.assertEqual(len(incs), 1)
        self.assertEqual(len(incs[0]["observations"]), len(ACERS))
        self.assertEqual(len(replay({"sea_track_kmh": 20})), 1, "20 km an hour is enough for this ship")

    def test_the_reach_grows_with_the_time_only(self):
        a = brain.new_incident(spot("00:30", 26.1881, 56.5647), "new")
        a["place"] = "sea"
        brain.add_to_incident(a, spot("00:30", 26.1881, 56.5647))
        t = brain.parse_time("2026-12-14T00:50:00Z")
        self.assertEqual(brain._track_km(a, 26.1320, 56.5499, t, {}), float("inf"), "6.4 km is past the plain 3 km")
        km = brain._track_km(a, 26.1320, 56.5499, t, {"sea_track_kmh": 30})
        self.assertLessEqual(km, 3.0, "within 3 + 30 x 20/60 = 13 km, counted as a close sighting")
        self.assertEqual(brain._track_km(a, 26.0, 56.55, t, {"sea_track_kmh": 30}), float("inf"),
                         "21 km in 20 minutes is no ship's speed")
        late = brain.parse_time("2026-12-14T01:40:00Z")
        self.assertEqual(brain._track_km(a, 26.1320, 56.5499, late, {"sea_track_kmh": 30}), float("inf"),
                         "past the hour, nothing joins")
        self.assertAlmostEqual(brain._track_km(a, 26.1700, 56.5647, t, {}), brain.haversine_km(26.17, 56.5647, 26.1881, 56.5647),
                               places=6, msg="the plain rule is unchanged")

    def test_two_ships_of_one_picture_stay_two(self):
        incs = replay({"sea_track_kmh": 30}, [("00:20", 26.2128, 56.5598), ("00:20", 26.2128, 56.6198),
                                              ("00:30", 26.1881, 56.5647), ("00:30", 26.1881, 56.6247)])
        self.assertEqual(len(incs), 2, "6 km apart in the same picture: two fires, whatever the speed")


class SilentTrial(unittest.TestCase):
    def test_the_trial_names_the_fire_it_would_continue(self):
        incs = replay({})
        first, second, third = incs
        d = spot("00:50", 26.1320, 56.5499)
        got = brain.track_trial([first], d, 6.0, 12, {}, 30)
        self.assertEqual(got["joins"], first["id"]); self.assertEqual(got["minutes"], 20)
        self.assertAlmostEqual(got["km"], 6.41, places=1)
        d = spot("01:40", 26.0264, 56.5573)
        got = brain.track_trial([first, second], d, 6.0, 12, {}, 30)
        self.assertEqual(got["joins"], second["id"]); self.assertEqual(got["minutes"], 10)
        self.assertIsNone(brain.track_trial([first], d, 6.0, 12, {}, 0), "no trial speed: nothing")
        self.assertIsNone(brain.track_trial([first], dict(d, kind="polar"), 6.0, 12, {}, 30), "NASA's pixels keep their rules")
        self.assertIsNone(brain.track_trial([first], spot("02:40", 25.88, 56.55), 6.0, 12, {}, 30), "too far, too late")
        self.assertNotIn("_association", d, "the sighting is left as it was")

    def test_the_log_keeps_each_once_and_whether_it_was_posted(self):
        incs = replay({})
        incs[1]["track_trial"] = {"joins": incs[0]["id"], "km": 6.41, "minutes": 20, "kmh": 30.0}
        S = types.SimpleNamespace(state={}, incidents=incs)
        now = brain.parse_time("2026-12-14T01:00:00Z")
        engine.log_track_trials(S, now)
        engine.log_track_trials(S, now)
        book = S.state["track_trial_log"]
        self.assertEqual(len(book), 1)
        self.assertEqual((book[0]["id"], book[0]["joins"], book[0]["posted"]), (incs[1]["id"], incs[0]["id"], False))
        incs[1]["alerted_verdict"] = "مرجّح"
        engine.log_track_trials(S, now)
        self.assertTrue(book[0]["posted"], "the post is written down once it goes out")

    def test_the_settings_keep_the_channel_as_it_is(self):
        self.assertEqual(float(engine.DEFAULTS["incidents"]["sea_track_kmh"]), 0.0)
        self.assertEqual(float(CFG["incidents"]["sea_track_kmh"]), 0.0, "the channel keeps the plain 3 km")
        self.assertGreater(float(CFG["incidents"]["sea_track_trial_kmh"]), 0, "the silent trial is on")
        self.assertIn("track_trial", engine.PUBLIC, "the app shows it")


if __name__ == "__main__":
    unittest.main()
