"""Hormuz radar (rasad/radar.py): the frame, the passes, the ships, and that no secret is ever written."""
import datetime as dt
import logging
import math

import numpy as np
import pytest

from rasad import radar as R


def scene(H=600, W=800, water_db=-20.0, seed=1):
    """A made-up radar picture: speckled water, a bright island block, and ships."""
    rng = np.random.default_rng(seed)
    db = water_db + rng.normal(0, 1.5, (H, W))
    db[100:300, 500:700] = -4 + rng.normal(0, 3, (200, 200))        # land: bright and rough over 4 km
    ships = [(400, 120, 6.0), (450, 300, 12.0), (520, 650, 3.0)]
    for r, c, peak in ships:
        db[r - 1:r + 2, c - 4:c + 5] = peak                          # about 180 m long at 20 m
    v = np.clip(np.round(1 + (db + 30) * 254 / 40), 1, 255).astype(np.uint8)
    return v, ships


def frame(H=600, W=800, metres=20):
    g = R.grid([56.0, 26.2, 56.2, 26.4], metres, 2000)
    g["H"], g["W"] = H, W
    return g


def test_the_frame_is_square_on_the_ground_and_split_in_tiles():
    g = R.grid(R.HORMUZ, 20, 2000)
    assert 5800 < g["W"] < 6200 and 5600 < g["H"] < 6000           # 120 x 117 km at 20 m
    assert all(t["w"] <= 2000 and t["h"] <= 2000 for t in g["tiles"])
    assert sum(t["w"] * t["h"] for t in g["tiles"]) == g["W"] * g["H"]
    lat, lon = R.unmerc(*R.merc(26.5, 56.3))
    assert abs(lat - 26.5) < 1e-9 and abs(lon - 56.3) < 1e-9


def test_the_picture_numbers_turn_back_into_decibels():
    db = R.to_db(np.array([[0, 1, 128, 255]], dtype=np.uint8))
    assert math.isnan(db[0, 0])
    assert abs(db[0, 1] + 30) < 1e-6 and abs(db[0, 3] - 10) < 1e-6


def test_ships_are_found_and_land_is_not():
    img, truth = scene()
    ships, facts = R.detect(img, frame())
    assert facts["ships"] == len(ships) == 3, facts
    found = {(s["row"], s["col"]) for s in ships}
    for r, c, _ in truth:
        assert any(abs(r - fr) <= 1 and abs(c - fc) <= 1 for fr, fc in found), (r, c, found)
    assert ships[0]["peak_db"] >= ships[-1]["peak_db"], "the brightest first"
    assert all(140 <= s["len_m"] <= 260 for s in ships), [s["len_m"] for s in ships]
    assert -21 < facts["water_db"] < -19


def test_a_faint_speck_and_a_lone_pixel_are_not_ships():
    img, _ = scene()
    db = R.to_db(img)
    db[200, 100] = 5.0                       # one pixel: noise or a buoy
    db[250:253, 200:205] = -14.0             # 6 dB over the water only
    v = np.clip(np.round(1 + (np.nan_to_num(db, nan=-30) + 30) * 254 / 40), 1, 255).astype(np.uint8)
    ships, _ = R.detect(v, frame())
    assert len(ships) == 3


def test_ships_seen_before_are_counted():
    ships = [{"lat": 26.3, "lon": 56.1}, {"lat": 26.35, "lon": 56.15}]
    R.seen_before(ships, [[(26.3005, 56.1004)], [(26.3001, 56.0999), (26.0, 56.0)]])
    assert [s["seen_before"] for s in ships] == [2, 0]


def test_slices_of_one_orbit_are_one_pass():
    f = lambda t, i: {"id": i, "properties": {"datetime": t, "platform": "sentinel-1c", "sat:orbit_state": "ascending"}}
    passes = R.group_passes([f("2026-12-12T14:16:40Z", "b"), f("2026-12-12T14:16:15Z", "a"), f("2026-12-13T02:14:00Z", "c")])
    assert [p["slices"] for p in passes] == [["a", "b"], ["c"]]
    assert passes[0]["id"] == "20261212T1416" and passes[0]["orbit"] == "ascending"


class Answer:
    def __init__(self, status, body):
        self.status_code, self._body, self.text = status, body, str(body)

    def json(self):
        return self._body


class Session:
    def __init__(self, answers):
        self.answers, self.sent = list(answers), []

    def post(self, url, **kw):
        self.sent.append((url, kw))
        return self.answers.pop(0)


def test_the_token_is_asked_once_and_never_written(caplog):
    s = Session([Answer(200, {"access_token": "tok-123", "expires_in": 600})])
    t = R.Token(s, ("my-id", "my-very-secret"))
    assert t.header() == {"Authorization": "Bearer tok-123"}
    assert t.header() == {"Authorization": "Bearer tok-123"}
    assert len(s.sent) == 1
    bad = R.Token(Session([Answer(401, {"error": "invalid_client", "error_description": "Invalid client credentials"})]),
                  ("my-id", "my-very-secret"))
    with caplog.at_level(logging.DEBUG), pytest.raises(R.RadarError) as e:
        bad.header()
    assert "Invalid client credentials" in str(e.value)
    assert "my-very-secret" not in str(e.value) and "my-very-secret" not in caplog.text


def test_without_the_keys_nothing_is_asked(monkeypatch, tmp_path):
    monkeypatch.delenv("CDSE_CLIENT_ID", raising=False)
    monkeypatch.delenv("CDSE_CLIENT_SECRET", raising=False)
    assert R.credentials() is None
    t0 = dt.datetime(2026, 12, 12, tzinfo=dt.timezone.utc)
    assert R.look(t0, t0 + dt.timedelta(days=1), out=str(tmp_path)) == 2
