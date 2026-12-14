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


WATER = lambda lat, lon: True          # noqa: E731 - open water everywhere (engine: open_sea)
FAST = {"sea_track_kmh": 30, "open_water": WATER}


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
        incs = replay(FAST)
        self.assertEqual(len(incs), 1)
        self.assertEqual(len(incs[0]["observations"]), len(ACERS))
        self.assertEqual(len(replay(dict(FAST, sea_track_kmh=20))), 1, "20 km an hour is enough for this ship")

    def test_only_in_open_water(self):
        self.assertEqual(len(replay({"sea_track_kmh": 30})), 3, "no word on open water: the plain rule")
        self.assertEqual(len(replay(dict(FAST, open_water=lambda lat, lon: False))), 3, "by a platform or a facility")
        broken = dict(FAST, open_water=lambda lat, lon: 1 / 0)
        self.assertEqual(len(replay(broken)), 3, "unknown water: the plain rule")

    def test_the_reach_grows_with_the_time_only(self):
        a = brain.new_incident(spot("00:30", 26.1881, 56.5647), "new")
        a["place"] = "sea"
        brain.add_to_incident(a, spot("00:30", 26.1881, 56.5647))
        t = brain.parse_time("2026-12-14T00:50:00Z")
        self.assertEqual(brain._track_km(a, 26.1320, 56.5499, t, {}), float("inf"), "6.4 km is past the plain 3 km")
        km = brain._track_km(a, 26.1320, 56.5499, t, FAST)
        self.assertAlmostEqual(km, 6.41, places=1, msg="within 3 + 30 x 20/60 = 13 km: its real distance")
        self.assertEqual(brain._track_km(a, 26.1320, 56.5499, t, {"sea_track_kmh": 30}), float("inf"),
                         "never without the word on open water")
        on_land = dict(FAST, open_water=lambda lat, lon: lat > 26.15)
        self.assertEqual(brain._track_km(a, 26.1320, 56.5499, t, on_land), float("inf"), "the sighting is not in open water")
        by_platform = dict(FAST, open_water=lambda lat, lon: lat < 26.15)
        self.assertEqual(brain._track_km(a, 26.1320, 56.5499, t, by_platform), float("inf"),
                         "the fire's latest sighting is not in open water")
        self.assertEqual(brain._track_km(a, 26.0, 56.55, t, FAST), float("inf"),
                         "21 km in 20 minutes is no ship's speed")
        late = brain.parse_time("2026-12-14T01:40:00Z")
        self.assertEqual(brain._track_km(a, 26.1320, 56.5499, late, FAST), float("inf"),
                         "past the hour, nothing joins")
        self.assertAlmostEqual(brain._track_km(a, 26.1700, 56.5647, t, {}), brain.haversine_km(26.17, 56.5647, 26.1881, 56.5647),
                               places=6, msg="the plain rule is unchanged")

    def test_usual_heat_keeps_its_2_km(self):
        """The check merges usual heat only within 2 km; a ship's speed never widens that."""
        a = brain.new_incident(spot("00:30", 26.1881, 56.5647), "new")
        a["place"] = "sea"
        brain.add_to_incident(a, spot("00:30", 26.1881, 56.5647))
        d = spot("00:50", 26.1320, 56.5499)
        self.assertIs(brain.find_incident([a], dict(d), 6.0, 12, rules=FAST), a)
        self.assertIsNone(brain.find_incident([a], dict(d), 2.0, 12, rules=FAST))

    def test_a_typo_in_the_settings_is_the_plain_rule(self):
        a = brain.new_incident(spot("00:30", 26.1881, 56.5647), "new")
        a["place"] = "sea"
        brain.add_to_incident(a, spot("00:30", 26.1881, 56.5647))
        t = brain.parse_time("2026-12-14T00:50:00Z")
        for bad in ("30 km/h", None, "", float("nan"), -30, [30]):
            self.assertEqual(brain._track_km(a, 26.1320, 56.5499, t, dict(FAST, sea_track_kmh=bad)), float("inf"), bad)
            self.assertIsNone(brain.track_trial([a], spot("00:50", 26.1320, 56.5499), 6.0, 12, FAST, bad), bad)
        self.assertEqual(brain.speed_kmh("30"), 30.0)

    def test_two_ships_of_one_picture_stay_two(self):
        incs = replay(FAST, [("00:20", 26.2128, 56.5598), ("00:20", 26.2128, 56.6198),
                             ("00:30", 26.1881, 56.5647), ("00:30", 26.1881, 56.6247)])
        self.assertEqual(len(incs), 2, "6 km apart in the same picture: two fires, whatever the speed")
        self.assertEqual([[row["lon"] for row in inc["observations"]] for inc in incs],
                         [[56.5598, 56.5647], [56.6198, 56.6247]], "and each sighting with its own ship")

    def test_the_nearer_fire_wins(self):
        """The reviewer's case: a fire seen 10 minutes ago 0.6 km away, another seen 30 minutes ago 3.5 km
        away. The nearer one continues; a distance scaled to the wider reach (0.58 km) once took the other."""
        lat, lon = 26.10, 56.55
        far = brain.new_incident(spot("00:20", lat - 3.5 / 111.2, lon), "new")
        near = brain.new_incident(spot("00:40", lat + 0.6 / 111.2, lon), "new")
        for inc, hhmm in ((far, "00:20"), (near, "00:40")):
            inc["place"] = "sea"
            brain.add_to_incident(inc, spot(hhmm, inc["lat"], inc["lon"]))
        d = spot("00:50", lat, lon)
        self.assertIs(brain.find_incident([near, far], dict(d), 6.0, 12, rules=FAST), near)
        self.assertIs(brain.find_incident([far, near], dict(d), 6.0, 12, rules=FAST), near, "whatever the order")
        self.assertIsNone(brain.track_trial([far, near], dict(d), 6.0, 12, FAST, 30, live=near), "it agrees")


class SilentTrial(unittest.TestCase):
    def test_the_trial_names_the_fire_it_would_continue(self):
        incs = replay({})
        first, second, third = incs
        W = {"open_water": WATER}
        d = spot("00:50", 26.1320, 56.5499)
        got = brain.track_trial([first], d, 6.0, 12, W, 30)
        self.assertEqual((got["joins"], got["instead"], got["minutes"]), (first["id"], None, 20))
        self.assertAlmostEqual(got["km"], 6.41, places=1)
        d = spot("01:40", 26.0264, 56.5573)
        got = brain.track_trial([first, second], d, 6.0, 12, W, 30)
        self.assertEqual(got["joins"], second["id"]); self.assertEqual(got["minutes"], 10)
        self.assertAlmostEqual(got["km"], 3.03, places=1, msg="from the fire's latest sighting, 01:30")
        self.assertIsNone(brain.track_trial([first, second], d, 6.0, 12, {}, 30), "not in open water: nothing")
        self.assertIsNone(brain.track_trial([first], d, 6.0, 12, W, 0), "no trial speed: nothing")
        self.assertIsNone(brain.track_trial([first], dict(d, kind="polar"), 6.0, 12, W, 30), "NASA's pixels keep their rules")
        self.assertIsNone(brain.track_trial([first], spot("02:40", 25.88, 56.55), 6.0, 12, W, 30), "too far, too late")
        self.assertNotIn("_association", d, "the sighting is left as it was")

    def test_a_sighting_the_trial_gives_to_another_fire(self):
        """The live rule takes the fire whose first place is within 6 km; at a ship's speed the other fire,
        whose latest sighting is nearer, continues instead: written down as a disagreement, not a new fire."""
        lat, lon = 26.10, 56.55
        old = brain.new_incident(spot("00:20", lat - 5.0 / 111.2, lon), "new")
        ship = brain.new_incident(spot("00:00", lat + 10.0 / 111.2, lon), "new")
        for inc in (old, ship):
            inc["place"] = "sea"
            brain.add_to_incident(inc, spot(inc["first"][11:16], inc["lat"], inc["lon"]))
        brain.add_to_incident(ship, spot("00:40", lat + 4.0 / 111.2, lon))
        d = spot("00:50", lat, lon)
        live = brain.find_incident([old, ship], dict(d), 6.0, 12, rules={})
        self.assertIs(live, old)
        got = brain.track_trial([old, ship], dict(d), 6.0, 12, {"open_water": WATER}, 30, live=live)
        self.assertEqual((got["joins"], got["instead"], got["minutes"]), (ship["id"], old["id"], 10))
        self.assertAlmostEqual(got["km"], 4.0, places=1)
        S = types.SimpleNamespace(state={}, incidents=[old, ship])
        now = brain.parse_time("2026-12-14T00:52:00Z")
        engine.log_track_swap(S, now, d, live, got)
        engine.log_track_swap(S, now, d, live, got)
        book = S.state["track_trial_log"]
        self.assertEqual(len(book), 1, "once")
        self.assertEqual((book[0]["kind"], book[0]["joins"], book[0]["instead"], book[0]["seen"]),
                         ("swap", ship["id"], old["id"], d["t"]))
        engine.log_track_trials(S, now)
        self.assertEqual(len(book), 1, "a disagreement is not a new fire of the log")

    def test_the_log_says_when_both_fires_were_seen_at_once(self):
        """Two ships: the moving fire is still seen in the picture where the new one starts. The trial
        would join them; the log says they were seen together, so that reading it nobody takes it for a
        post saved (the independent review of 14 Dec 2026)."""
        ship_a = brain.new_incident(spot("00:20", 26.2128, 56.5598), "new")
        ship_a["place"] = "sea"
        for hhmm, lat, lon in (("00:20", 26.2128, 56.5598), ("00:30", 26.1881, 56.5647), ("00:40", 26.1650, 56.5650)):
            brain.add_to_incident(ship_a, spot(hhmm, lat, lon))
        ship_b = brain.new_incident(spot("00:40", 26.130, 56.605), "new")
        ship_b["place"] = "sea"
        brain.add_to_incident(ship_b, spot("00:40", 26.130, 56.605))
        ship_b["track_trial"] = {"joins": ship_a["id"], "km": 7.6, "minutes": 10, "kmh": 30.0}
        S = types.SimpleNamespace(state={}, incidents=[ship_a, ship_b])
        now = brain.parse_time("2026-12-14T00:45:00Z")
        engine.log_track_trials(S, now)
        row = S.state["track_trial_log"][0]
        self.assertEqual((row["together"], row["joined_posted"], row["posted"]), (1, False, False))
        brain.add_to_incident(ship_a, spot("00:50", 26.1400, 56.5660))
        brain.add_to_incident(ship_b, spot("00:50", 26.1300, 56.6050))
        ship_a["alerted_at"] = "2026-12-14T00:41:00Z"
        engine.log_track_trials(S, now)
        self.assertEqual((row["together"], row["joined_posted"]), (2, True))
        self.assertEqual(len(S.state["track_trial_log"]), 1)

    def test_one_ship_is_never_seen_twice_at_once(self):
        incs = replay({})
        incs[1]["track_trial"] = {"joins": incs[0]["id"], "km": 6.41, "minutes": 20, "kmh": 30.0}
        incs[2]["track_trial"] = {"joins": incs[1]["id"], "km": 3.03, "minutes": 10, "kmh": 30.0}
        S = types.SimpleNamespace(state={}, incidents=incs)
        engine.log_track_trials(S, brain.parse_time("2026-12-14T02:30:00Z"))
        self.assertEqual([row["together"] for row in S.state["track_trial_log"]], [0, 0], "ACERS: one ship")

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
        self.assertEqual(book[0]["kind"], "new")
        incs[1]["alerted_verdict"] = "مرجّح"
        engine.log_track_trials(S, now)
        self.assertFalse(book[0]["posted"], "a fire marked late or held has a verdict and no post")
        incs[1]["alerted_at"] = "2026-12-14T01:02:00Z"
        engine.log_track_trials(S, now)
        self.assertTrue(book[0]["posted"], "the post is written down once it goes out")

    def test_the_settings_keep_the_channel_as_it_is(self):
        self.assertEqual(float(engine.DEFAULTS["incidents"]["sea_track_kmh"]), 0.0)
        self.assertEqual(float(CFG["incidents"]["sea_track_kmh"]), 0.0, "the channel keeps the plain 3 km")
        self.assertGreater(float(CFG["incidents"]["sea_track_trial_kmh"]), 0, "the silent trial is on")
        self.assertIn("track_trial", engine.PUBLIC, "the app shows it")


if __name__ == "__main__":
    unittest.main()
