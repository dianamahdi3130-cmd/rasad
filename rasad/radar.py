"""Hormuz radar watch («رادار هرمز»), phase 1: the app only, never posted.

Europe's radar satellites Sentinel-1C and 1D pass over the Strait of Hormuz about once a day or two,
near 02:15 and 14:15 UTC (05:15 and 17:15 Baghdad). They see through clouds and at night. A ship is a
bright point on the dark water; the picture shows no fire, no smoke and no name, so nothing here says
a ship was hit (the owner's question of 12 Dec 2026 about a picture of two ships said to be hit).

This module asks the Copernicus Data Space (CDSE, a free account; GitHub secrets `CDSE_CLIENT_ID` and
`CDSE_CLIENT_SECRET`) which passes cover a box, fetches each one's VV picture through the Sentinel Hub
Process API (in the web map's own projection, EPSG:3857, so that the app can lay it on its map as it
is), and finds the ships in it: bright spots well above the water around them, away from land. The
land is found in the picture itself (it is bright over hundreds of metres; a ship is not), helped by
the 1 km land mask. Every request has a time budget; the token and the secret are never written out.
"""
import datetime as dt
import io
import json
import logging
import math
import os
import time
import warnings
from pathlib import Path

import numpy as np

from .util import UTC, haversine_km, iso, make_session, parse_time, save_json
from .wms import components

log = logging.getLogger("rasad.radar")

TOKEN_URL = "https://identity.dataspace.copernicus.eu/auth/realms/CDSE/protocol/openid-connect/token"
SH = "https://sh.dataspace.copernicus.eu"
CATALOG = SH + "/api/v1/catalog/1.0.0/search"
PROCESS = SH + "/api/v1/process"
ODATA = "https://catalogue.dataspace.copernicus.eu/odata/v1/Products"

# the strait from Qeshm and the Tunbs to the mouth of the Gulf of Oman, west, south, east, north
HORMUZ = [55.8, 25.9, 57.0, 26.95]
R_MERC = 6378137.0

# the picture's numbers: VV backscatter in dB from -30 to +10 over 1..255; 0 is no data
DB_LOW, DB_STEP = -30.0, 40.0 / 254.0
EVALSCRIPT = """//VERSION=3
function setup() { return { input: ["VV", "dataMask"], output: { bands: 1, sampleType: "UINT8" } }; }
function evaluatePixel(s) {
  if (!s.dataMask) return [0];
  var db = 10 * Math.log(Math.max(s.VV, 1e-6)) / Math.LN10;
  return [Math.max(1, Math.min(255, Math.round(1 + (db + 30) * 254 / 40)))];
}"""

# Both polarisations (the owner's «ملونة قدر الإمكان», 12 Dec 2026): VV as above in the first band, VH from -35
# to +5 dB in the second, and VV - VH from 0 to 20 dB in the third. The colours are made here (colorize), not
# there, so that they can be tuned on kept pictures without asking the server again.
EVALSCRIPT_DUAL = """//VERSION=3
function setup() { return { input: ["VV", "VH", "dataMask"], output: { bands: 3, sampleType: "UINT8" } }; }
function enc(v, lo, hi) { return Math.max(1, Math.min(255, Math.round(1 + (v - lo) * 254 / (hi - lo)))); }
function evaluatePixel(s) {
  if (!s.dataMask) return [0, 0, 0];
  var vv = 10 * Math.log(Math.max(s.VV, 1e-6)) / Math.LN10, vh = 10 * Math.log(Math.max(s.VH, 1e-6)) / Math.LN10;
  return [enc(vv, -30, 10), enc(vh, -35, 5), enc(vv - vh, 0, 20)];
}"""

DEFAULTS = {
    "bbox": HORMUZ,
    "metres": 20,          # ground metres per pixel of the picture the ships are found in
    "tile_px": 2000,       # at most 2500 a side per request
    "contrast_db": 12.0,   # a ship stands this far above the water around it
    "floor_db": -8.0,      # and is at least this bright
    "land_rise_db": 6.0,   # land: blocks this much brighter than the open water of the picture
    "block_px": 10,        # 200 m blocks for the water level and the land
    "min_px": 3,
    "max_len_m": 600,
}


def credentials():
    cid = os.environ.get("CDSE_CLIENT_ID", "").strip()
    sec = os.environ.get("CDSE_CLIENT_SECRET", "").strip()
    return (cid, sec) if cid and sec else None


class Token:
    """A CDSE access token from the client's id and secret, asked again shortly before it expires."""

    def __init__(self, session, creds, timeout=30):
        self.session, self.creds, self.timeout = session, creds, timeout
        self.value, self.until = None, 0.0

    def header(self):
        if not self.value or time.time() > self.until:
            cid, sec = self.creds
            r = self.session.post(TOKEN_URL, data={"grant_type": "client_credentials", "client_id": cid,
                                                   "client_secret": sec}, timeout=self.timeout)
            if r.status_code != 200:
                raise RadarError(f"token refused ({r.status_code} {short_reason(r)})")
            body = r.json()
            self.value = body["access_token"]
            self.until = time.time() + max(60, int(body.get("expires_in", 600)) - 60)
        return {"Authorization": "Bearer " + self.value}


class RadarError(RuntimeError):
    pass


def short_reason(r):
    """What a refusal says, without echoing anything we sent."""
    try:
        body = r.json()
        for key in ("error_description", "error", "message", "description"):
            v = body.get(key) if isinstance(body, dict) else None
            if isinstance(v, dict):
                v = v.get("message") or v.get("reason")
            if v:
                return str(v)[:160]
    except Exception:
        pass
    return (r.text or "")[:120].replace("\n", " ")


# ---------- which passes cover the box ----------

def catalog(session, token, bbox, start, end, timeout=40):
    """Sentinel-1 GRD pictures over the box between start and end, from the Sentinel Hub catalog."""
    out, body = [], {"collections": ["sentinel-1-grd"], "bbox": list(bbox),
                     "datetime": f"{iso(start)}/{iso(end)}", "limit": 100}
    for _ in range(5):
        r = session.post(CATALOG, json=body, headers=token.header(), timeout=timeout)
        if r.status_code != 200:
            raise RadarError(f"catalog refused ({r.status_code} {short_reason(r)})")
        data = r.json()
        out += data.get("features") or []
        nxt = (data.get("context") or {}).get("next")
        if not nxt:
            break
        body["next"] = nxt
    return out


def group_passes(features, gap_s=180):
    """Pictures of one orbit over the box come as slices seconds apart: one pass each."""
    rows = []
    for f in features:
        p = f.get("properties") or {}
        try:
            t = parse_time(p.get("datetime"))
        except Exception:
            continue
        rows.append((t, f.get("id"), p))
    rows.sort(key=lambda r: r[0])
    passes = []
    for t, fid, p in rows:
        if passes and (t - passes[-1]["last"]).total_seconds() <= gap_s:
            passes[-1]["last"] = t
            passes[-1]["slices"].append(fid)
            continue
        passes.append({"first": t, "last": t, "slices": [fid],
                       "platform": p.get("platform") or p.get("constellation") or "",
                       "orbit": p.get("sat:orbit_state") or "", "mode": p.get("sar:instrument_mode") or "",
                       "pol": p.get("sar:polarizations") or p.get("s1:polarization") or ""})
    for ps in passes:
        ps["id"] = ps["first"].strftime("%Y%m%dT%H%M")
        ps["time"] = iso(ps["first"])
    return passes


def publications(session, bbox, start, end, timeout=40):
    """When each picture over the box was published (the public OData catalogue): the delay."""
    w, s, e, n = bbox
    poly = f"POLYGON(({w} {s},{e} {s},{e} {n},{w} {n},{w} {s}))"
    flt = (f"Collection/Name eq 'SENTINEL-1' and OData.CSC.Intersects(area=geography'SRID=4326;{poly}') "
           f"and ContentDate/Start gt {start.strftime('%Y-%m-%dT%H:%M:%S.000Z')} "
           f"and ContentDate/Start lt {end.strftime('%Y-%m-%dT%H:%M:%S.000Z')} and contains(Name,'GRDH')")
    r = session.get(ODATA, params={"$filter": flt, "$orderby": "ContentDate/Start desc", "$top": "60"},
                    timeout=timeout)
    if r.status_code != 200:
        raise RadarError(f"odata refused ({r.status_code} {short_reason(r)})")
    out = []
    for v in r.json().get("value") or []:
        try:
            t0 = parse_time((v.get("ContentDate") or {}).get("Start"))
            pub = parse_time(v.get("PublicationDate"))
        except Exception:
            continue
        out.append({"name": v.get("Name", ""), "start": iso(t0), "published": iso(pub),
                    "delay_h": round((pub - t0).total_seconds() / 3600, 1)})
    return out


# ---------- the picture ----------

def merc(lat, lon):
    return R_MERC * math.radians(lon), R_MERC * math.log(math.tan(math.pi / 4 + math.radians(lat) / 2))


def unmerc(x, y):
    return math.degrees(2 * math.atan(math.exp(y / R_MERC)) - math.pi / 2), math.degrees(x / R_MERC)


def grid(bbox, metres, tile_px):
    """The picture's frame in EPSG:3857 (pixels `metres` on the ground at the box's middle) and its tiles."""
    w, s, e, n = bbox
    x0, y0 = merc(s, w)
    x1, y1 = merc(n, e)
    step = metres / math.cos(math.radians((s + n) / 2))          # map metres per pixel
    W, H = int(math.ceil((x1 - x0) / step)), int(math.ceil((y1 - y0) / step))
    tiles = []
    for r0 in range(0, H, tile_px):
        for c0 in range(0, W, tile_px):
            tw, th = min(tile_px, W - c0), min(tile_px, H - r0)
            tiles.append({"c0": c0, "r0": r0, "w": tw, "h": th,
                          "bbox": [x0 + c0 * step, y1 - (r0 + th) * step, x0 + (c0 + tw) * step, y1 - r0 * step]})
    return {"x0": x0, "y1": y1, "step": step, "W": W, "H": H, "tiles": tiles, "metres": metres}


def dual(p):
    """Has the pass both polarisations (nearly always over the strait: «DV»)?"""
    pol = p.get("pol") if isinstance(p, dict) else p
    text = " ".join(pol) if isinstance(pol, (list, tuple)) else str(pol or "")
    return "VH" in text.upper() or "DV" in text.upper()


def fetch_picture(session, token, g, t_from, t_to, budget_s=240, timeout=90, both=False):
    """The picture of the frame for one pass, tile by tile: uint8, 0 = no data; H x W (VV) or, with
    `both`, H x W x 3 (VV, VH, VV - VH)."""
    img = np.zeros((g["H"], g["W"], 3) if both else (g["H"], g["W"]), dtype=np.uint8)
    until = time.time() + budget_s
    for k, tile in enumerate(g["tiles"]):
        if time.time() > until:
            raise RadarError(f"time budget used up after {k} of {len(g['tiles'])} tiles")
        body = {"input": {"bounds": {"bbox": tile["bbox"],
                                     "properties": {"crs": "http://www.opengis.net/def/crs/EPSG/0/3857"}},
                          "data": [{"type": "sentinel-1-grd",
                                    "dataFilter": {"timeRange": {"from": iso(t_from), "to": iso(t_to)},
                                                   "acquisitionMode": "IW", "resolution": "HIGH"},
                                    "processing": {"backCoeff": "SIGMA0_ELLIPSOID", "orthorectify": True,
                                                   "demInstance": "COPERNICUS_30"}}]},
                "output": {"width": tile["w"], "height": tile["h"],
                           "responses": [{"identifier": "default", "format": {"type": "image/png"}}]},
                "evalscript": EVALSCRIPT_DUAL if both else EVALSCRIPT}
        r = session.post(PROCESS, json=body, headers=token.header(),
                         timeout=min(timeout, max(5, until - time.time())))
        if r.status_code != 200:
            raise RadarError(f"picture refused ({r.status_code} {short_reason(r)})")
        from PIL import Image
        a = np.asarray(Image.open(io.BytesIO(r.content)).convert("RGB" if both else "L"))
        img[tile["r0"]:tile["r0"] + a.shape[0], tile["c0"]:tile["c0"] + a.shape[1]] = a
    return img


def vv_band(img):
    return img if img.ndim == 2 else img[..., 0]


def to_db(img):
    db = DB_LOW + (img.astype(np.float32) - 1) * DB_STEP
    db[img == 0] = np.nan
    return db


# ---------- the ships ----------

def nanmedian(a, axis):
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", RuntimeWarning)
        return np.nanmedian(a, axis=axis)


def block_median(db, b):
    """The median of each b x b block (no data left out), and the share of the block with data."""
    H, W = db.shape
    Hb, Wb = H // b, W // b
    a = db[:Hb * b, :Wb * b].reshape(Hb, b, Wb, b).transpose(0, 2, 1, 3).reshape(Hb, Wb, b * b)
    med = nanmedian(a, axis=2)
    share = np.isfinite(a).mean(axis=2)
    return med, share


def around(med, r):
    """The median of the (2r+1) x (2r+1) blocks around each block: the water's own level, which a ship
    of a few hundred metres cannot lift (a long ship can fill most of one 200 m block)."""
    Hb, Wb = med.shape
    p = np.pad(med, r, mode="edge")
    stack = np.stack([p[dy:dy + Hb, dx:dx + Wb] for dy in range(2 * r + 1) for dx in range(2 * r + 1)], axis=2)
    return nanmedian(stack, axis=2)


def grow(mask, r):
    """Boolean dilation by r cells (square), numpy only."""
    out = mask.copy()
    for dy in range(-r, r + 1):
        for dx in range(-r, r + 1):
            if dy or dx:
                out |= np.roll(np.roll(mask, dy, axis=0), dx, axis=1)
    return out


def land_blocks(level, share, prior=None, rise_db=6.0):
    """Blocks of land: much brighter than the picture's open water over a kilometre (`level`, from
    `around`), or land in the 1 km mask; grown by two blocks so that the bright coast never counts."""
    ok = (share > 0.5) & np.isfinite(level)
    water = float(np.nanpercentile(level[ok], 30)) if ok.any() else -20.0
    land = ok & (level > water + rise_db)
    if prior is not None:
        land |= prior
    return grow(land, 2), water


def detect(img, g, cfg=None, prior=None):
    """Ships in one picture: [{lat, lon, len_m, peak_db, px}] and the facts of the picture."""
    c = dict(DEFAULTS, **(cfg or {}))
    img = vv_band(img)
    db = to_db(img)
    b = int(c["block_px"])
    med, share = block_median(db, b)
    med = around(med, 2)                       # 1 km of water around each block
    land, water = land_blocks(med, share, prior, c["land_rise_db"])
    H, W = db.shape
    # the water level and the land, back to pixels
    bg = np.repeat(np.repeat(np.nan_to_num(med, nan=water), b, axis=0), b, axis=1)
    lm = np.repeat(np.repeat(land, b, axis=0), b, axis=1)
    pad = ((0, H - bg.shape[0]), (0, W - bg.shape[1]))
    bg, lm = np.pad(bg, pad, mode="edge"), np.pad(lm, pad, mode="edge")
    with np.errstate(invalid="ignore"):
        hit = np.isfinite(db) & ~lm & (db > bg + c["contrast_db"]) & (db > c["floor_db"])
    facts = {"water_db": round(water, 1), "land_share": round(float(land.mean()), 3),
             "data_share": round(float((img > 0).mean()), 3), "candidate_px": int(hit.sum())}
    comps = components(hit, limit=400000)
    if hit.sum() and not comps:
        facts["note"] = "too many bright pixels: sea clutter"
        return [], facts
    ships, step = [], g["step"]
    for pts in comps:
        n = len(pts)
        if n < c["min_px"]:
            continue
        rows, cols = pts[:, 0].astype(float), pts[:, 1].astype(float)
        if rows.min() == 0 or cols.min() == 0 or rows.max() == H - 1 or cols.max() == W - 1:
            continue
        w8 = np.power(10.0, db[pts[:, 0], pts[:, 1]] / 10.0)
        r, col = float((rows * w8).sum() / w8.sum()), float((cols * w8).sum() / w8.sum())
        # length along the longest axis of the spot
        cov = np.cov(np.vstack([rows, cols])) if n > 2 else np.zeros((2, 2))
        ev = np.linalg.eigvalsh(cov) if n > 2 else np.array([0.0, 0.0])
        length = (math.sqrt(max(ev[-1], 0.0)) * 4 + 1) * g["metres"]
        if length > c["max_len_m"]:
            continue
        lat, lon = unmerc(g["x0"] + (col + 0.5) * step, g["y1"] - (r + 0.5) * step)
        ships.append({"lat": round(lat, 5), "lon": round(lon, 5), "len_m": int(round(length, -1)),
                      "peak_db": round(float(np.nanmax(db[pts[:, 0], pts[:, 1]])), 1), "px": n,
                      "row": int(round(r)), "col": int(round(col))})
    ships.sort(key=lambda s: -s["peak_db"])
    facts["ships"] = len(ships)
    return ships, facts


def land_prior(g, b=None):
    """The 1 km land mask on the picture's blocks (global-land-mask), or None without it."""
    try:
        from global_land_mask import globe
    except Exception:
        return None
    b = int(b or DEFAULTS["block_px"])
    Hb, Wb = g["H"] // b, g["W"] // b
    rows = (np.arange(Hb) + 0.5) * b
    cols = (np.arange(Wb) + 0.5) * b
    lats = np.array([unmerc(g["x0"], g["y1"] - r * g["step"])[0] for r in rows])
    lons = np.array([unmerc(g["x0"] + c * g["step"], g["y1"])[1] for c in cols])
    LA, LO = np.meshgrid(lats, lons, indexing="ij")
    return globe.is_land(LA, LO)


def seen_before(ships, history, km=0.15):
    """How many earlier passes had a ship within `km` of each one (platforms and anchored ships)."""
    for s in ships:
        s["seen_before"] = sum(1 for past in history
                               if any(haversine_km(s["lat"], s["lon"], p[0], p[1]) <= km for p in past))
    return ships


# ---------- pictures for people ----------

def shrink(img, scale):
    """`scale` times fewer pixels: the water averaged (its speckle calmed, and a lighter file), a bright
    spot kept as bright as it is (a ship must not fade into the water). One band or three (VV first)."""
    a = img.astype(np.float32)
    flat = a.ndim == 2
    if flat:
        a = a[..., None]
    h, w = a.shape[0] // scale, a.shape[1] // scale
    a = a[:h * scale, :w * scale].reshape(h, scale, w, scale, -1).transpose(0, 2, 1, 3, 4).reshape(h, w, scale * scale, -1)
    vv = a[..., 0]
    valid = vv > 0
    n = valid.sum(axis=2)
    mean = np.where(n[..., None] > 0, (a * valid[..., None]).sum(axis=2) / np.maximum(n, 1)[..., None], 0)
    top = np.take_along_axis(a, vv.argmax(axis=2)[..., None, None], axis=2)[:, :, 0, :]
    out = np.where((top[..., 0] > 200)[..., None], top, mean)
    return out[..., 0] if flat else out


# the colours of the radar pictures: water a deep navy, ships and metal white to gold, land in the colours
# its two polarisations give it (bare rock and towns warm, plants and rough ground green). With VV alone,
# one ramp from the water's navy through teal to gold and white.
RAMP = [(0.0, (4, 12, 30)), (0.30, (10, 42, 82)), (0.55, (28, 112, 140)), (0.75, (120, 190, 170)),
        (0.88, (250, 205, 90)), (1.0, (255, 252, 235))]


def ramp(t):
    t = np.clip(t, 0, 1)
    out = np.zeros(t.shape + (3,), dtype=np.float32)
    for (t0, c0), (t1, c1) in zip(RAMP, RAMP[1:]):
        m = (t >= t0) & (t <= t1)
        f = ((t - t0) / (t1 - t0))[m][:, None]
        out[m] = np.array(c0, np.float32) * (1 - f) + np.array(c1, np.float32) * f
    return out


def colorize(img):
    """The picture's numbers (one band: VV; three: VV, VH, VV - VH) as colours, H x W x 3 uint8."""
    a = img.astype(np.float32)
    if a.ndim == 2:
        valid = a > 0
        vv = DB_LOW + (a - 1) * DB_STEP
        rgb = ramp((vv + 24) / 30)
    else:
        valid = a[..., 0] > 0
        vv = -30 + (a[..., 0] - 1) * 40 / 254
        vh = -35 + (a[..., 1] - 1) * 40 / 254
        d = (a[..., 2] - 1) * 20 / 254
        r = np.clip((vv + 21) / 19, 0, 1)
        g = np.clip((vh + 29) / 19, 0, 1)
        b = np.clip((d - 3) / 11, 0, 1)
        lit = np.maximum(r, g)
        base = ramp(np.clip((vv + 24) / 30, 0, 0.6))            # the water's navy and teal under everything
        mix = np.clip((lit - 0.15) / 0.5, 0, 1)[..., None]       # where it is bright, the two polarisations' colours
        col = np.stack([r, 0.55 * g + 0.45 * r * g, 0.5 * b + 0.35 * g], axis=-1) * 255
        rgb = base * (1 - mix) + col * mix
        hot = np.clip((vv + 2) / 8, 0, 1)[..., None]             # a ship's strong echo: gold to white
        rgb = rgb * (1 - hot) + ramp(0.88 + 0.12 * hot[..., 0]) * hot
    rgb[~valid] = 0
    return np.clip(rgb, 0, 255).astype(np.uint8)


def color_jpeg(img, path, quality=82):
    from PIL import Image
    Image.fromarray(colorize(img), "RGB").save(path, "JPEG", quality=quality, optimize=True)


# The app's radar pictures are grey, as radar pictures are published (the owner's «احترافية مثل صورة
# المنشور», 13 Dec 2026), and the app colours them itself when asked («ملونة»): one set of files, two looks,
# the same at every zoom. VV in dB from -24 (black) to +6 (white), a little darker in the water (power 1.4):
# the sea is the near-black of published radar pictures and the land keeps its relief. The data start at
# 2, so that 0 and 1 are no data for the app (made clear there).
GREY_LOW, GREY_SPAN, GREY_POW = -24.0, 30.0, 1.4


def grey(img):
    """The picture's VV as the app's grey, uint8: 0 no data, 2 (black) to 255 (white)."""
    a = vv_band(np.asarray(img)).astype(np.float32)
    vv = DB_LOW + (a - 1) * DB_STEP
    t = np.clip((vv - GREY_LOW) / GREY_SPAN, 0, 1) ** GREY_POW
    return np.where(a > 0, 2 + np.round(t * 253), 0).astype(np.uint8)


def grey_jpeg(img, path, quality=80):
    from PIL import Image
    Image.fromarray(grey(img), "L").save(path, "JPEG", quality=quality, optimize=True)


def pieces(img, g, stage, pid, px=1024, quality=72):
    """The picture at its own 20 m in squares of `px`, each with its bounds: the app lays them on its map
    when it is zoomed in (the whole picture is shown at 40 m) and draws its exported pictures from them.
    Squares with almost no data are left out."""
    from PIL import Image
    vv = vv_band(img)
    H, W = vv.shape
    out = []
    for r0 in range(0, H, px):
        for c0 in range(0, W, px):
            part = vv[r0:r0 + px, c0:c0 + px]
            if (part > 0).mean() < 0.02:
                continue
            name = f"{pid}_p{r0 // px}-{c0 // px}.jpg"
            Image.fromarray(grey(part), "L").save(Path(stage) / name, "JPEG", quality=quality, optimize=True)
            x0, x1 = g["x0"] + c0 * g["step"], g["x0"] + (c0 + part.shape[1]) * g["step"]
            y1, y0 = g["y1"] - r0 * g["step"], g["y1"] - (r0 + part.shape[0]) * g["step"]
            lat0, lon0 = unmerc(x0, y0)
            lat1, lon1 = unmerc(x1, y1)
            out.append({"name": name, "bounds": [[round(lat0, 5), round(lon0, 5)], [round(lat1, 5), round(lon1, 5)]]})
    return out


def display_jpeg(img, path, scale=2, quality=80):
    """The picture as the app shows it, in colour, `scale` times fewer pixels."""
    color_jpeg(shrink(img, scale), path, quality)


def raw_png(img, path, scale=2):
    """The picture's own numbers, `scale` times fewer pixels, without loss: to tune the colours later."""
    from PIL import Image
    a = np.clip(np.round(shrink(img, scale)), 0, 255).astype(np.uint8)
    Image.fromarray(a, "RGB" if a.ndim == 3 else "L").save(path, "PNG", optimize=True)


# ---------- close-ups: 10 m around the ships worth a look ----------

def frame_bounds(g):
    lat0, lon0 = unmerc(g["x0"], g["y1"] - g["H"] * g["step"])
    lat1, lon1 = unmerc(g["x0"] + g["W"] * g["step"], g["y1"])
    return [[round(lat0, 5), round(lon0, 5)], [round(lat1, 5), round(lon1, 5)]]


def chip_frame(lat, lon, half_m=800, metres=10):
    """A square of 2 x half_m metres around a point, at `metres` a pixel (the radar's finest: 10 m)."""
    x, y = merc(lat, lon)
    k = 1 / math.cos(math.radians(lat))                # map metres per ground metre here
    hm, n = half_m * k, int(round(2 * half_m / metres))
    return {"x0": x - hm, "y1": y + hm, "step": metres * k, "W": n, "H": n, "metres": metres,
            "tiles": [{"c0": 0, "r0": 0, "w": n, "h": n, "bbox": [x - hm, y - hm, x + hm, y + hm]}]}


def close_ups(session, token, ships, t_from, t_to, both=True, most=60, budget_s=180):
    """{index: (picture, bounds)} for the ships worth a look: not those seen in the same place before, the
    longest and brightest first, at most `most`, within the time budget."""
    pick = sorted(range(len(ships)), key=lambda k: ((ships[k].get("seen_before") or 0) > 0,
                                                    -ships[k]["len_m"], -ships[k]["peak_db"]))[:most]
    out, until = {}, time.time() + budget_s
    for k in pick:
        if time.time() > until:
            break
        g = chip_frame(ships[k]["lat"], ships[k]["lon"])
        try:
            img = fetch_picture(session, token, g, t_from, t_to, budget_s=max(5, until - time.time()), timeout=40, both=both)
        except Exception as e:  # noqa: BLE001 - one close-up missing leaves the others
            log.warning("radar close-up %d: %s", k + 1, e)
            continue
        out[k] = (img, frame_bounds(g))
    return out


def marked_jpeg(img, ships, path, scale=2):
    from PIL import Image, ImageDraw
    im = Image.fromarray(colorize(shrink(img, scale)), "RGB")
    d = ImageDraw.Draw(im)
    for k, s in enumerate(ships, 1):
        if "col" not in s:
            continue
        x, y = s["col"] / scale, s["row"] / scale
        d.ellipse([x - 9, y - 9, x + 9, y + 9], outline=(255, 210, 0), width=2)
        d.text((x + 11, y - 7), str(k), fill=(255, 210, 0))
    im.save(path, "JPEG", quality=85)


# ---------- by hand: what the radar saw over a box and a period ----------

def look(start, end, bbox=None, metres=None, out="radar-out", most_passes=2, cfg=None):
    """Diagnosis and first test: the passes, their publication delay, and for the newest `most_passes`
    the picture and the ships (files in `out`)."""
    creds = credentials()
    if not creds:
        log.error("no CDSE_CLIENT_ID / CDSE_CLIENT_SECRET in the environment")
        return 2
    c = dict(DEFAULTS, **(cfg or {}))
    bbox = bbox or c["bbox"]
    metres = metres or c["metres"]
    outp = Path(out)
    outp.mkdir(parents=True, exist_ok=True)
    session = make_session()
    token = Token(session, creds)
    report = {"bbox": bbox, "start": iso(start), "end": iso(end), "metres": metres}
    try:
        token.header()
        log.info("CDSE token: ok")
    except Exception as e:
        log.error("CDSE token: %s", e)
        save_json(outp / "report.json", dict(report, error=str(e)))
        return 1
    try:
        feats = catalog(session, token, bbox, start, end)
        if feats:
            log.info("first catalog item's properties: %s", sorted((feats[0].get("properties") or {}).keys()))
        passes = group_passes(feats)
        report["passes"] = [{k: v for k, v in p.items() if k not in ("first", "last")} for p in passes]
        log.info("%d pictures in %d passes over the box", len(feats), len(passes))
        for p in passes:
            log.info("  pass %s  %s %s %s  slices %d", p["time"], p["platform"], p["orbit"], p["mode"], len(p["slices"]))
    except Exception as e:
        log.error("catalog: %s", e)
        report["catalog_error"] = str(e)
        passes = []
    try:
        pubs = publications(session, bbox, start, end)
        report["publications"] = pubs
        for v in pubs[:20]:
            log.info("  published %s  taken %s  delay %.1f h  %s", v["published"], v["start"], v["delay_h"], v["name"][:40])
    except Exception as e:
        log.warning("publication dates: %s", e)
    g = grid(bbox, metres, int(c["tile_px"]))
    log.info("frame %d x %d px at %d m, %d tiles", g["W"], g["H"], metres, len(g["tiles"]))
    prior = land_prior(g, c["block_px"])
    report["looked"] = []
    for p in passes[-most_passes:]:
        t0, t1 = p["first"] - dt.timedelta(minutes=2), p["last"] + dt.timedelta(minutes=2)
        t_start = time.time()
        both = dual(p)
        try:
            img = fetch_picture(session, token, g, t0, t1, both=both)
        except Exception as e:
            log.error("pass %s: %s", p["time"], e)
            report["looked"].append({"pass": p["time"], "error": str(e)})
            continue
        ships, facts = detect(img, g, c, prior)
        log.info("pass %s: picture in %.0f s, data %.0f%%, water %.1f dB, land %.0f%%, ships %d",
                 p["time"], time.time() - t_start, facts["data_share"] * 100, facts["water_db"],
                 facts["land_share"] * 100, len(ships))
        for k, s in enumerate(ships[:40], 1):
            log.info("   %2d  %.5f, %.5f  %4d m  peak %5.1f dB  %d px", k, s["lat"], s["lon"], s["len_m"], s["peak_db"], s["px"])
        display_jpeg(img, outp / f"{p['id']}_color.jpg")
        grey_jpeg(shrink(img, 2), outp / f"{p['id']}_grey.jpg")
        raw_png(img, outp / f"{p['id']}_raw40.png")
        marked_jpeg(img, ships, outp / f"{p['id']}_marked.jpg")
        ups = close_ups(session, token, ships, t0, t1, both, most=int(c.get("close_ups", 24)))
        for k, (cimg, cb) in sorted(ups.items()):
            color_jpeg(cimg, outp / f"{p['id']}_ship{k + 1}.jpg", quality=88)
            grey_jpeg(cimg, outp / f"{p['id']}_ship{k + 1}_grey.jpg", quality=88)
            raw_png(cimg, outp / f"{p['id']}_ship{k + 1}_raw.png", scale=1)
            ships[k]["chip"], ships[k]["chip_bounds"] = f"{p['id']}_ship{k + 1}.jpg", cb
        log.info("pass %s: %d close-ups at 10 m (both polarisations: %s)", p["time"], len(ups), both)
        save_json(outp / f"{p['id']}_ships.json", {"pass": p["time"], "platform": p["platform"],
                                                    "orbit": p["orbit"], "facts": facts, "ships": ships})
        report["looked"].append({"pass": p["time"], "facts": facts, "ships": len(ships)})
    save_json(outp / "report.json", report)
    return 0


# ---------- in the monitor: a worker beside the checks, the app only ----------
# The worker keeps its own memory in <state>/radar.json (the passes it handled and their ships, so
# that a spot seen in the same place on earlier passes is told: a platform, a rock, an anchored ship)
# and writes what the app shows to .rasad-radar/ (a picture and the ships of each pass, and an index).
# The check copies those files into the site (publish_files): workers never write the site themselves.
STAGE = Path(".rasad-radar")
RENDER = 3                # how the app's files are made: 1 grey, 2 colour with close-ups, 3 radar grey with 20 m pieces
                          # (the app colours it); a pass made the older way is made again once
KEEP_PASSES = 10          # in the app
PIECE_PASSES = 2          # the newest passes keep their 20 m pieces (about 8 MB a pass)
LOOK_BACK_H = 48          # passes this recent are fetched when first seen


def load_memory(state_dir):
    try:
        mem = json.loads((Path(state_dir) / "radar.json").read_text(encoding="utf-8"))
        return mem if isinstance(mem, dict) else {}
    except Exception:
        return {}


def save_memory(state_dir, mem):
    save_json(Path(state_dir) / "radar.json", mem, compact=True)


def pass_summary(p, facts, ships, files):
    return {"id": p["id"], "time": p["time"], "platform": p["platform"], "orbit": p["orbit"],
            "slices": len(p["slices"]), "ships": len(ships), "facts": facts, **files}


def step(state_dir, stage=STAGE, now=None, session=None, cfg=None):
    """One look: the newest pass over the strait not handled yet (or with more pictures than when it
    was handled) is fetched, its ships found, and its files written for the app. True if one was done."""
    creds = credentials()
    if not creds:
        return False
    c = dict(DEFAULTS, **(cfg or {}))
    now = now or dt.datetime.now(UTC)
    session = session or make_session()
    token = Token(session, creds)
    mem = load_memory(state_dir)
    done = {p["id"]: p for p in mem.get("passes", [])}
    passes = group_passes(catalog(session, token, c["bbox"], now - dt.timedelta(hours=LOOK_BACK_H), now))
    def due(p):        # never read, more of it published since, or failed fewer than three times
        q = done.get(p["id"])
        if not q:
            return True
        if len(p["slices"]) > q.get("slices", 0):
            return True
        if q.get("image") and int(q.get("render", 1)) < RENDER:
            return True
        return bool(q.get("failed")) and q["failed"] < 3 and not q.get("image")
    todo = [p for p in passes if due(p)]
    if not todo:
        return False
    p = todo[-1]                                     # the newest first: it is what the app needs
    g = grid(c["bbox"], c["metres"], int(c["tile_px"]))
    t0, t1 = p["first"] - dt.timedelta(minutes=2), p["last"] + dt.timedelta(minutes=2)
    both = dual(p)
    try:
        img = fetch_picture(session, token, g, t0, t1, both=both)
    except RadarError:
        # kept as tried, so that a pass the server will not draw is not asked for every 20 minutes
        old = done.get(p["id"], {})
        tried = {"id": p["id"], "time": p["time"], "platform": p["platform"], "orbit": p["orbit"],
                 "slices": old.get("slices", 0) if old.get("image") else len(p["slices"]),
                 "failed": int(old.get("failed", 0)) + 1}
        if old.get("image"):
            tried = dict(old, failed=tried["failed"])
        mem["passes"] = sorted([q for q in mem.get("passes", []) if q["id"] != p["id"]] + [tried], key=lambda q: q["time"])[-KEEP_PASSES:]
        save_memory(state_dir, mem)
        raise
    ships, facts = detect(img, g, c, land_prior(g, c["block_px"]))
    history = [[tuple(s) for s in q.get("spots", [])] for q in mem.get("passes", []) if q["id"] != p["id"]]
    seen_before(ships, history)
    stage = Path(stage)
    stage.mkdir(parents=True, exist_ok=True)
    pic = f"{p['id']}.jpg"
    grey_jpeg(shrink(img, 2), stage / pic, quality=78)
    lat0, lon0 = unmerc(g["x0"], g["y1"] - g["H"] * g["step"])
    lat1, lon1 = unmerc(g["x0"] + g["W"] * g["step"], g["y1"])
    files = {"image": pic, "data": f"{p['id']}.json", "bounds": [[round(lat0, 5), round(lon0, 5)], [round(lat1, 5), round(lon1, 5)]],
             "look": "grey", "pieces": pieces(img, g, stage, p["id"])}
    names = [pic, files["data"]] + [t["name"] for t in files["pieces"]]
    for k, (cimg, cb) in sorted(close_ups(session, token, ships, t0, t1, both, most=int(c.get("close_ups", 60))).items()):
        name = f"{p['id']}_{k + 1}.jpg"
        grey_jpeg(cimg, stage / name, quality=86)
        ships[k]["chip"], ships[k]["chip_bounds"] = name, cb
        names.append(name)
    files["files"] = names
    for s in ships:
        s.pop("row", None), s.pop("col", None)
    save_json(stage / files["data"], {"pass": p["time"], "platform": p["platform"], "orbit": p["orbit"],
                                      "facts": facts, "bounds": files["bounds"], "ships": ships}, compact=True)
    entry = pass_summary(p, facts, ships, files)
    entry["spots"] = [[s["lat"], s["lon"]] for s in ships]
    entry["done_at"] = iso(now)
    entry["render"] = RENDER
    keep = [q for q in mem.get("passes", []) if q["id"] != p["id"]] + [entry]
    keep.sort(key=lambda q: q["time"])
    mem["passes"] = keep[-KEEP_PASSES:]
    drop_pieces(mem["passes"], stage)
    save_memory(state_dir, mem)
    write_index(stage, mem)
    size = sum((stage / n).stat().st_size for n in names if (stage / n).exists())
    log.info("radar: pass %s (%s %s) — %d ships, water %.1f dB, data %.0f%%, %d files %.1f MB", p["time"], p["platform"],
             p["orbit"], len(ships), facts["water_db"], facts["data_share"] * 100, len(names), size / 1e6)
    return True


def drop_pieces(passes, stage, keep=PIECE_PASSES):
    """Only the newest `keep` passes keep their 20 m pieces: an older one's are left out of its files (the
    check then drops them from the site) and deleted here."""
    with_pieces = [q for q in passes if q.get("pieces")]
    for q in with_pieces[:max(0, len(with_pieces) - keep)]:
        gone = {t["name"] for t in q["pieces"]}
        q["pieces"] = []
        q["files"] = [n for n in q.get("files", []) if n not in gone]
        for n in gone:
            try:
                (Path(stage) / n).unlink()
            except OSError:
                pass


def write_index(stage, mem):
    rows = [{k: v for k, v in q.items() if k not in ("spots", "done_at", "failed", "render")}
            for q in reversed(mem.get("passes", [])) if q.get("image")]
    save_json(Path(stage) / "index.json", {"generated": iso(dt.datetime.now(UTC)), "bbox": DEFAULTS["bbox"],
                                           "note": "الرادار يرى السفن ولا يرى النار أو الدخان أو اسم السفينة",
                                           "passes": rows}, compact=True)


def worker(state_dir, interval_min=20, max_minutes=330, stage=STAGE):
    """Every `interval_min` minutes, one step; quiet without the keys; never stops the loop."""
    if not credentials():
        log.info("radar worker: no CDSE keys, nothing to do")
        return 0
    end = time.time() + max_minutes * 60
    while time.time() < end:
        t0 = time.time()
        try:
            while step(state_dir, stage) and time.time() < end:   # a backlog is read one pass after another
                pass
        except Exception as e:  # noqa: BLE001 - the next look tries again
            log.warning("radar worker: %s", e)
        time.sleep(max(30.0, interval_min * 60 - (time.time() - t0)))
    return 0


def publish_files(site_dir, stage=STAGE):
    """The check copies the worker's files into the site (<site>/radar/) and drops those of passes no
    longer listed. Nothing happens before the worker has written an index."""
    stage, out = Path(stage), Path(site_dir) / "radar"
    src = stage / "index.json"
    if not src.exists():
        return 0
    try:
        index = json.loads(src.read_text(encoding="utf-8"))
    except Exception:
        return 0
    out.mkdir(parents=True, exist_ok=True)
    want = {"index.json"}
    copied = 0
    for q in index.get("passes", []):
        for name in (q.get("files") or [q.get("image"), q.get("data")]):
            if not name:
                continue
            want.add(name)
            a, b = stage / name, out / name
            if a.exists() and (not b.exists() or a.stat().st_mtime > b.stat().st_mtime):
                b.write_bytes(a.read_bytes())
                copied += 1
    (out / "index.json").write_bytes(src.read_bytes())
    for f in out.iterdir():
        if f.is_file() and f.name not in want:
            f.unlink()
    return copied
