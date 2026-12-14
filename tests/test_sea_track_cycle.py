"""The silent trial of a fire moving at a ship's speed inside whole checks (engine.run_cycle).

The tanker ACERS, 14 Dec 2026: the sea finder's spots, one check after each picture. The live rule makes
three fires of it, as was posted; the trial writes on the second and third which fire they would continue,
and keeps them in state["track_trial_log"]. With the trial on or off, every post is the same.
"""
import copy
import datetime as dt
from pathlib import Path
import tempfile
from unittest import TestCase
from unittest.mock import Mock, patch

from rasad import engine
from rasad.brain import Memory
from rasad.util import UTC, iso, save_json

# the finder's own spots, as stored (no spot at 00:40)
ACERS = [("00:20", 26.2128, 56.5598), ("00:30", 26.1881, 56.5647), ("00:50", 26.1320, 56.5499),
         ("01:00", 26.1162, 56.5598), ("01:10", 26.0893, 56.5573), ("01:20", 26.0691, 56.5598),
         ("01:30", 26.0533, 56.5622), ("01:40", 26.0264, 56.5573), ("01:50", 26.0062, 56.5598),
         ("02:00", 25.9770, 56.5548), ("02:10", 25.9545, 56.5548), ("02:20", 25.9321, 56.5548)]
START = dt.datetime(2026, 12, 14, 0, 25, tzinfo=UTC)


def spot(hhmm, lat, lon):
    return {"src": "mtg_spot", "family": "mtg", "kind": "geo", "t": f"2026-12-14T{hhmm}:00Z", "lat": lat,
            "lon": lon, "frp": None, "rise": 40.0, "flame": True}


class ShipCycles(TestCase):
    def run_night(self, trial_kmh, live_kmh=0):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        root = Path(temporary.name)
        now = [START]
        cfg = copy.deepcopy(engine.DEFAULTS)
        cfg.update(_state_dir=root / "state", _site_dir=root / "site", _geodata_dir=root / "geo",
                   _background_media=True)
        cfg["regions"] = [{"id": "hormuz", "name": "مضيق هرمز", "bbox": [55.4, 25.3, 57.6, 27.3]}]
        cfg["seawatch"].update(enabled=True, alerts=True, look_back=False)
        cfg["seawatch"]["daytime"]["enabled"] = False
        cfg["seawatch"]["early_alerts"]["enabled"] = False
        cfg["eumetview"]["fire_layers"] = []
        cfg["firms"]["map_key"] = "offline-test-key"
        cfg["telegram"].update(bot_token="offline-token", chat_id="offline-chat")
        for feature in ("satpic", "watch", "smoke", "flares", "recovery"):
            cfg[feature]["enabled"] = False
        cfg["incidents"]["sea_track_trial_kmh"] = trial_kmh
        cfg["incidents"]["sea_track_kmh"] = live_kmh
        save_json(cfg["_state_dir"] / "state.json", {
            "schema": 3, "rules": engine.RULES, "clip_style": engine.CLIP_STYLE, "sea_check": engine.SEA_CHECK,
            "hello_sent": iso(START), "bootstrapped": iso(START - dt.timedelta(days=3))})
        memory = Memory({})
        memory.record(30, 48, "2026-12-13", 10)       # a day of history far away: not the learning period
        save_json(cfg["_state_dir"] / "memory.json", memory.cells)
        session = Mock()
        for method in ("get", "post", "put"):
            getattr(session, method).side_effect = AssertionError("No scanner network")
        geo = Mock(version="offline-map")
        geo.place_kind.return_value = "sea"
        geo.facility.return_value = None
        geo.facility_within.return_value = False
        geo.platform_within.return_value = False
        geo.solar_km.return_value = None
        geo.field_near.return_value = None
        geo.fac.nearest.return_value = (None, None)
        geo.describe.return_value = ("في البحر قرب مضيق هرمز", "عُمان")
        delivery = Mock(return_value=123)

        def watch(cfg_, wms, state, at, memory, geo_, avail):
            done = at - dt.timedelta(minutes=5)
            return [spot(*row) for row in ACERS if f"2026-12-14T{row[0]}:00Z" == iso(done)]

        patches = patch.multiple(
            engine, utcnow=Mock(side_effect=lambda: now[0]),
            make_session=Mock(return_value=session), WMS=Mock(), Geo=Mock(return_value=geo),
            Availability=Mock(), latest_time=Mock(side_effect=AssertionError("No latest-time fetch")),
            firms_fetch=Mock(return_value=[]), add_clip=Mock(side_effect=AssertionError("No render here")),
            deliver=delivery, tg_send=Mock(side_effect=AssertionError("No actual Telegram call")))
        with patches, patch.object(engine.seawatch, "watch", side_effect=watch):
            state = None
            while now[0] <= START + dt.timedelta(hours=2):
                state = engine.run_cycle(cfg, send=True)
                now[0] += dt.timedelta(minutes=10)
        # deliver(cfg, session, text, media, send, reply_to=None): the words, whether a picture or video went
        # with them (its file is under this run's own folder), and what it answered
        posts = [(c.args[2], c.args[3] is None, c.args[4], c.kwargs.get("reply_to")) for c in delivery.call_args_list]
        return state, posts

    def test_the_trial_names_what_it_would_join_and_changes_no_post(self):
        on, posts_on = self.run_night(30)
        off, posts_off = self.run_night(0)
        fires = sorted(on.incidents, key=lambda inc: inc["first"])
        self.assertEqual([inc["first"][11:16] for inc in fires], ["00:20", "00:50", "01:40"], "the live rule, as posted")
        self.assertNotIn("track_trial", fires[0])
        self.assertEqual(fires[1]["track_trial"]["joins"], fires[0]["id"])
        self.assertEqual(fires[1]["track_trial"]["minutes"], 20)
        self.assertEqual(fires[2]["track_trial"]["joins"], fires[1]["id"])
        self.assertAlmostEqual(fires[2]["track_trial"]["km"], 3.03, places=1)
        book = on.state["track_trial_log"]
        self.assertEqual([(row["kind"], row["id"]) for row in book],
                         [("new", fires[1]["id"]), ("new", fires[2]["id"])], "each once, and no disagreement")
        self.assertEqual(len(posts_on), 3, "three posts, as on 14 Dec 2026")
        self.assertEqual(len(posts_on), len(posts_off))
        self.assertEqual(posts_on, posts_off, "every post the same, word for word")
        for inc in off.incidents:
            self.assertNotIn("track_trial", inc)
        self.assertFalse(off.state.get("track_trial_log"), "nothing written with the trial off")
        strip = lambda incs: sorted((inc["id"], len(inc["observations"]), inc.get("verdict"), inc.get("alerted_at"))  # noqa: E731
                                    for inc in incs)
        self.assertEqual(strip(on.incidents), strip(off.incidents), "the same fires, sightings, verdicts and posts")

    def test_the_switch_for_the_channel_makes_one_fire_of_the_ship(self):
        """When the owner says yes, incidents.sea_track_kmh takes the trial's speed: the check itself must
        then follow the ship (the independent review of 14 Dec 2026 found the switch did nothing)."""
        live, posts = self.run_night(0, live_kmh=30)
        self.assertEqual(len(live.incidents), 1, "one fire")
        self.assertEqual(len(live.incidents[0]["observations"]), len(ACERS))
        self.assertEqual([p[0].splitlines()[0] for p in posts if p[3] is None], ["🟠 <b>حريق في البحر قرب مضيق هرمز</b>"],
                         "one first post; anything after it is a reply under it")
        self.assertFalse(live.state.get("track_trial_log"))

    def test_a_typo_in_the_settings_never_stops_a_check(self):
        state, posts = self.run_night("30 km/h", live_kmh="fast")
        self.assertEqual(len(state.incidents), 3, "the plain rule, as if both were 0")
        self.assertEqual(len(posts), 3)

