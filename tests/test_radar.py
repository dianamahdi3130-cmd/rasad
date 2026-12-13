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


class Server:
    """The Copernicus Data Space as the worker sees it: a token, a catalog of passes, pictures."""

    def __init__(self, slices):
        self.slices, self.pictures = slices, 0

    def post(self, url, json=None, data=None, headers=None, timeout=None):
        if url == R.TOKEN_URL:
            return Answer(200, {"access_token": "tok", "expires_in": 600})
        if url == R.CATALOG:
            return Answer(200, {"features": [{"id": f"s{k}", "properties": {"datetime": t, "platform": "sentinel-1d",
                                                                              "sat:orbit_state": "ascending"}}
                                             for k, t in enumerate(self.slices)]})
        if url == R.PROCESS:
            import io
            from PIL import Image
            w, h = json["output"]["width"], json["output"]["height"]
            img, _ = scene(600, 800)
            buf = io.BytesIO()
            Image.fromarray(img).resize((w, h), Image.NEAREST).save(buf, "PNG")
            self.pictures += 1
            a = Answer(200, {})
            a.content = buf.getvalue()
            return a
        raise AssertionError(url)


def test_the_worker_reads_each_pass_once_and_again_when_it_grows(monkeypatch, tmp_path):
    monkeypatch.setenv("CDSE_CLIENT_ID", "id")
    monkeypatch.setenv("CDSE_CLIENT_SECRET", "secret")
    now = dt.datetime(2026, 12, 12, 18, 0, tzinfo=dt.timezone.utc)
    cfg = {"bbox": [56.0, 26.2, 56.32, 26.44], "metres": 40, "block_px": 5}
    srv = Server(["2026-12-12T14:16:02Z"])
    state, stage = tmp_path / "state", tmp_path / "stage"
    state.mkdir()
    assert R.step(state, stage, now, srv, cfg) is True
    assert R.step(state, stage, now, srv, cfg) is False, "a pass is read once"
    srv.slices.append("2026-12-12T14:16:27Z")
    assert R.step(state, stage, now, srv, cfg) is True, "and again when more of it is published"
    index = __import__("json").loads((stage / "index.json").read_text())
    assert [p["id"] for p in index["passes"]] == ["20261212T1416"] and index["passes"][0]["slices"] == 2
    data = __import__("json").loads((stage / "20261212T1416.json").read_text())
    assert data["ships"] and all("row" not in s for s in data["ships"])
    assert "النار" in index["note"]
    assert (stage / "20261212T1416.jpg").stat().st_size > 1000
    mem = R.load_memory(state)
    assert mem["passes"][0]["spots"], "the ships are kept to tell fixed spots later"


def test_the_worker_rests_without_its_keys(monkeypatch, tmp_path):
    monkeypatch.delenv("CDSE_CLIENT_ID", raising=False)
    monkeypatch.delenv("CDSE_CLIENT_SECRET", raising=False)
    assert R.step(tmp_path, tmp_path / "stage", session=Server([])) is False
    assert R.worker(tmp_path, stage=tmp_path / "stage") == 0


def test_the_check_copies_the_files_into_the_site_and_drops_old_ones(tmp_path):
    import json
    stage, site = tmp_path / "stage", tmp_path / "site"
    stage.mkdir()
    (site / "radar").mkdir(parents=True)
    assert R.publish_files(site, stage) == 0, "nothing before the worker has written an index"
    (stage / "A.jpg").write_bytes(b"jpg")
    (stage / "A.json").write_text("{}")
    (stage / "index.json").write_text(json.dumps({"passes": [{"id": "A", "image": "A.jpg", "data": "A.json"},
                                                             {"id": "B", "image": "B.jpg", "data": "B.json"}]}))
    (site / "radar" / "B.jpg").write_bytes(b"older pass, restored with the site")
    (site / "radar" / "Z.jpg").write_bytes(b"no longer listed")
    assert R.publish_files(site, stage) == 2
    names = sorted(f.name for f in (site / "radar").iterdir())
    assert names == ["A.jpg", "A.json", "B.jpg", "index.json"]


def test_a_pass_the_server_will_not_draw_is_tried_three_times_only(monkeypatch, tmp_path):
    monkeypatch.setenv("CDSE_CLIENT_ID", "id")
    monkeypatch.setenv("CDSE_CLIENT_SECRET", "secret")
    now = dt.datetime(2026, 12, 12, 18, 0, tzinfo=dt.timezone.utc)
    cfg = {"bbox": [56.0, 26.2, 56.32, 26.44], "metres": 40, "block_px": 5}

    class Refusing(Server):
        def post(self, url, **kw):
            if url == R.PROCESS:
                self.pictures += 1
                return Answer(400, {"error": {"message": "no VV in this product"}})
            return super().post(url, **kw)
    srv = Refusing(["2026-12-12T14:16:02Z"])
    for _ in range(3):
        with pytest.raises(R.RadarError):
            R.step(tmp_path, tmp_path / "stage", now, srv, cfg)
    assert R.step(tmp_path, tmp_path / "stage", now, srv, cfg) is False and srv.pictures == 3
    assert not (tmp_path / "stage" / "index.json").exists(), "nothing for the app from a pass never drawn"


def test_the_colours_water_navy_ships_bright_and_no_data_black():
    enc = lambda v, lo, hi: int(round(1 + (v - lo) * 254 / (hi - lo)))
    px = lambda vv, vh: [enc(vv, -30, 10), enc(vh, -35, 5), enc(min(20, max(0, vv - vh)), 0, 20)]
    img = np.array([[px(-21, -29), px(8, -2), [0, 0, 0], px(-6, -14)]], dtype=np.uint8)
    rgb = R.colorize(img).astype(int)
    water, ship, empty, land = rgb[0]
    assert water[2] > water[0] and water[2] > water[1] and water.sum() < 200, f"water is a deep navy: {water}"
    assert ship.min() > 200, f"a ship is near white: {ship}"
    assert empty.tolist() == [0, 0, 0]
    assert land.sum() > water.sum() * 2, "land is far brighter than the water"
    one = R.colorize(np.array([[enc(-21, -30, 10), enc(8, -30, 10), 0]], dtype=np.uint8)).astype(int)
    assert one[0][0][2] > one[0][0][0] and one[0][1].min() > 200 and one[0][2].tolist() == [0, 0, 0], "VV alone too"


def test_close_ups_go_to_new_ships_first_and_stop_at_the_number_asked():
    ships = [{"lat": 26.30, "lon": 56.40, "len_m": 300, "peak_db": 9, "seen_before": 3},
             {"lat": 26.31, "lon": 56.41, "len_m": 120, "peak_db": 5, "seen_before": 0},
             {"lat": 26.32, "lon": 56.42, "len_m": 250, "peak_db": 8, "seen_before": 0}]
    srv = Server(["2026-12-12T14:16:02Z"])
    t0 = dt.datetime(2026, 12, 12, 14, 14, tzinfo=dt.timezone.utc)
    ups = R.close_ups(srv, R.Token(srv, ("id", "secret")), ships, t0, t0 + dt.timedelta(minutes=4), both=False, most=2)
    assert sorted(ups) == [1, 2], "the two not seen before, the longest first"
    img, bounds = ups[2]
    assert img.shape == (160, 160), "1.6 km at 10 m"
    (la0, lo0), (la1, lo1) = bounds
    assert la0 < 26.32 < la1 and lo0 < 56.42 < lo1 and abs((la1 - la0) * 111.32 - 1.6) < 0.05


def test_the_worker_writes_close_ups_and_the_check_copies_them(monkeypatch, tmp_path):
    import json
    monkeypatch.setenv("CDSE_CLIENT_ID", "id")
    monkeypatch.setenv("CDSE_CLIENT_SECRET", "secret")
    now = dt.datetime(2026, 12, 12, 18, 0, tzinfo=dt.timezone.utc)
    cfg = {"bbox": [56.0, 26.2, 56.32, 26.44], "metres": 40, "block_px": 5, "close_ups": 2}
    state, stage, site = tmp_path / "state", tmp_path / "stage", tmp_path / "site"
    state.mkdir()
    assert R.step(state, stage, now, Server(["2026-12-12T14:16:02Z"]), cfg) is True
    index = json.loads((stage / "index.json").read_text())
    entry = index["passes"][0]
    files = entry["files"]
    assert files[:3] == ["20261212T1416.jpg", "20261212T1416.json", "20261212T1416_p0-0.jpg"] and len(files) == 5, files
    assert entry["look"] == "grey" and [t["name"] for t in entry["pieces"]] == ["20261212T1416_p0-0.jpg"]
    data = json.loads((stage / "20261212T1416.json").read_text())
    with_chip = [s for s in data["ships"] if s.get("chip")]
    assert len(with_chip) == 2 and all(len(s["chip_bounds"]) == 2 for s in with_chip)
    from PIL import Image
    assert Image.open(stage / with_chip[0]["chip"]).mode == "L", "the close-ups are grey too: the app colours them"
    R.publish_files(site, stage)
    assert sorted(f.name for f in (site / "radar").iterdir()) == sorted(files + ["index.json"])


def test_a_pass_made_the_older_way_is_made_again_once(monkeypatch, tmp_path):
    monkeypatch.setenv("CDSE_CLIENT_ID", "id")
    monkeypatch.setenv("CDSE_CLIENT_SECRET", "secret")
    now = dt.datetime(2026, 12, 12, 18, 0, tzinfo=dt.timezone.utc)
    cfg = {"bbox": [56.0, 26.2, 56.32, 26.44], "metres": 40, "block_px": 5, "close_ups": 1}
    R.save_memory(tmp_path, {"passes": [{"id": "20261212T1416", "time": "2026-12-12T14:16:02Z", "slices": 1,
                                         "image": "20261212T1416.jpg", "spots": []}]})
    srv = Server(["2026-12-12T14:16:02Z"])
    assert R.step(tmp_path, tmp_path / "stage", now, srv, cfg) is True, "the colour pictures of 12 Dec are made again the new way"
    assert R.load_memory(tmp_path)["passes"][0]["render"] == R.RENDER
    assert R.step(tmp_path, tmp_path / "stage", now, srv, cfg) is False, "once"


def test_the_grey_of_the_app_dark_sea_white_ships_and_no_data_apart():
    enc = lambda db: int(round(1 + (db + 30) * 254 / 40))
    g = R.grey(np.array([[enc(-21), enc(-15), enc(-4), enc(8), 0]], dtype=np.uint8))[0].astype(int)
    sea, rough, land, ship, none = g
    assert none == 0 and min(sea, rough, land, ship) >= 2, "0 and 1 are left for no data"
    assert sea < 20 < rough < land < ship == 255, g
    assert R.grey(np.zeros((2, 2, 3), np.uint8)).max() == 0, "three bands: VV is the first"


def test_the_picture_is_cut_in_pieces_that_tile_the_frame_and_skip_the_empty(tmp_path):
    g = frame(600, 800)
    img, _ = scene(600, 800)
    img[:, 512:] = 0                                      # no data east of the first column of pieces
    out = R.pieces(img, g, tmp_path, "P", px=256)
    names = [t["name"] for t in out]
    assert names == [f"P_p{r}-{c}.jpg" for r in range(3) for c in range(2)], names
    (s0, w0), (n0, e0) = out[0]["bounds"]
    (s1, w1), (n1, e1) = out[1]["bounds"]
    assert abs(e0 - w1) < 1e-4 and abs(s0 - s1) < 1e-4, "side by side, no gap"
    (fs, fw), (fn, fe) = R.frame_bounds(g)
    assert abs(n0 - fn) < 1e-4 and abs(w0 - fw) < 1e-4, "the first piece starts at the frame's north-west corner"
    from PIL import Image
    im = Image.open(tmp_path / names[0])
    assert im.mode == "L" and im.size == (256, 256)


def test_only_the_two_newest_passes_keep_their_pieces(tmp_path):
    passes = []
    for k, day in enumerate(("10", "11", "12")):
        names = [f"{day}_p0-0.jpg", f"{day}_p0-1.jpg"]
        for n in names:
            (tmp_path / n).write_bytes(b"x")
        passes.append({"id": day, "time": f"2026-12-{day}T14:16:00Z", "pieces": [{"name": n, "bounds": []} for n in names],
                       "files": [f"{day}.jpg", f"{day}.json"] + names})
    R.drop_pieces(passes, tmp_path)
    assert passes[0]["pieces"] == [] and passes[0]["files"] == ["10.jpg", "10.json"]
    assert [len(q["pieces"]) for q in passes[1:]] == [2, 2]
    assert not (tmp_path / "10_p0-0.jpg").exists() and (tmp_path / "12_p0-1.jpg").exists()
