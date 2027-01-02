"""The before/after satellite picture sent under a fire's alert («صورة قبل وبعد»).

After an alert the monitor waits for the first clear Sentinel-2 pass over the place (one comes
every two to five days), compares it with the newest clear pass before the fire, and posts one
picture as a reply to the alert: before, after and what changed, with the changed area.

Like the clips, the work is split in two. The scanner (``engine.run_cycle``) only writes a small
job file and later picks up a finished result: it never waits for the archive. The worker
(``python -m rasad satpic-worker``, started by ``scripts/loop.sh``) does the reading and the
drawing, each job with a deadline. The scanner alone posts and remembers that it did.
"""
from __future__ import annotations

import datetime as dt
import hashlib
import time
from pathlib import Path

from PIL import Image, ImageDraw

from . import s2
from .util import esc, iso, load_json, log, make_session, parse_time, save_json, utcnow

MONTHS = ["كانون الثاني", "شباط", "آذار", "نيسان", "أيار", "حزيران", "تموز", "آب", "أيلول",
          "تشرين الأول", "تشرين الثاني", "كانون الأول"]
STYLE = 1          # bump when the picture's look or the comparison's rules change
QUIET_HA, QUIET_SHARE = 0.3, 0.0008     # below both: "no clear change"


def queue_dir(cfg):
    return Path(cfg["_state_dir"]).resolve().parent / ".rasad-satpic"


def _key(inc_id):
    return hashlib.sha256(str(inc_id).encode()).hexdigest()[:40]


def _token(inc):
    """A result belongs to one fire, however long it burns: a later sighting keeps the same request. Until
    2 Jan 2027 a later sighting on land asked for a later picture, and a fire that burned on for days
    lost every pass over it."""
    sort = "sea" if inc.get("place") == "sea" else "land"
    return hashlib.sha256(f"{inc['id']}|{inc['first']}|{sort}|{STYLE}".encode()).hexdigest()[:32]


# ---------------------------------------------------------------- the scanner's side
def wanted(inc, cfg, now):
    """Fires that were posted to the channel get one picture, while a pass can still come."""
    S = cfg["satpic"]
    if not S.get("enabled", True) or inc.get("status") != "alerted" or inc.get("recovered_historical"):
        return False
    done = inc.get("satpic") or {}
    if done.get("sent_at") or done.get("closed") or done.get("made_at"):
        return False
    days = float(S.get("max_days", 12))
    if inc.get("place") == "sea":
        # a ship moves away: a picture days later shows nothing at that spot. Since 28 Nov 2026 a pass
        # while it burns (or just after) is kept for the app in silence (sea_app); never posted unless
        # `sea` is switched on. The case: Sentinel-2 of 28 Nov, 07:02 UTC, a ship burning off Khasab
        if not (S.get("sea", False) or S.get("sea_app", False)):
            return False
        days = float(S.get("sea_max_days", 2))
    # switched on in a running monitor: only fires alerted shortly before that, not the whole week
    if S.get("_since") and str(inc.get("alerted_at") or "") < S["_since"]:
        return False
    return now - parse_time(inc["last"]) <= dt.timedelta(days=days)


def request(cfg, inc, now):
    """Queue the picture for this fire (no network: a small file for the worker)."""
    S = cfg["satpic"]
    path = queue_dir(cfg) / "jobs" / (_key(inc["id"]) + ".json")
    token = _token(inc)
    held = load_json(path, {})
    if held.get("token") == token and held.get("last") == inc["last"]:
        return
    approximate = inc.get("best") != "polar" and not inc.get("polar")
    job = {"token": token, "id": inc["id"], "lat": inc["lat"], "lon": inc["lon"], "first": inc["first"],
           "last": inc["last"], "headline": inc.get("headline") or "", "where": inc.get("where") or "",
           "half_km": float(S.get("approx_half_km", 3) if approximate else S.get("half_km", 2)),
           "created_at": held.get("created_at") if held.get("token") == token else iso(now)}
    if inc.get("place") == "sea":
        # a burning hull drifts: a wider box, a pass while it burns, and a short wait
        job.update(sea=True, half_km=float(S.get("sea_half_km", 4)), max_days=float(S.get("sea_max_days", 2)))
    save_json(path, job, compact=True)


def collect(cfg, inc, now):
    """A finished picture for this fire, if the worker has one that still fits: (path, facts).
    Also closes the request quietly once no pass can come any more."""
    folder = queue_dir(cfg)
    res = load_json(folder / "results" / (_key(inc["id"]) + ".json"), {})
    if not res or res.get("token") != _token(inc):
        return None
    if res.get("ok"):
        picture = folder / "results" / str(res.get("picture") or "")
        if picture.is_file() and picture.parent == folder / "results":
            return picture, res
        return None
    if res.get("final"):
        inc["satpic"] = {"closed": iso(now), "why": res.get("why") or ""}
    return None


def day_ar(t, cfg, with_year=False):
    loc = t + dt.timedelta(hours=float(cfg["local_time"]["offset_hours"]))
    return f"{loc.day} {MONTHS[loc.month - 1]}" + (f" {loc.year}" if with_year else "")


def area_text(ha):
    if ha < 1:
        return f"{max(100, round(ha * 100) * 100):,} م²"
    return f"{ha:.1f} هكتار" if ha < 100 else f"{ha / 100:.2f} كم²"


def is_quiet(res):
    return res.get("area_ha", 0) < QUIET_HA and res.get("share", 0) < QUIET_SHARE


def caption(inc, res, cfg):
    """The reply under the alert. Says what is seen, never a cause; «مؤكد» is not used here."""
    after, before = parse_time(res["after_time"]), parse_time(res["before_time"]) if res.get("before_time") else None
    clock = (after + dt.timedelta(hours=float(cfg["local_time"]["offset_hours"]))).strftime("%H:%M")
    lines = ["🛰 <b>صور الأقمار لموقع الحريق: قبل وبعد</b>"]
    lines.append((f"قبل: {day_ar(before, cfg)} · " if before else "")
                 + f"بعد: {day_ar(after, cfg)} الساعة {clock} ({esc(cfg['local_time']['name'])})")
    burning = bool(res.get("burning"))      # taken between the first and the last sighting
    if burning:
        lines.append("التُقطت صورة «بعد» والحرارة ما زالت تُرصد في الموقع.")
    if before is None:
        lines.append("لا صورة صافية قبل الحريق للمقارنة" + ("." if burning else ": هذه أول صورة صافية بعده."))
    elif burning:       # smoke and flame would be measured as changed ground
        lines.append("قد يظهر فيها دخان أو لهب، فلا تُقدَّر مساحة التغيّر.")
    elif is_quiet(res):
        lines.append("لا تغيّر واضح في الموقع بهذه الدقة (الحرائق الصغيرة لا تترك أثراً يُرى من هذا القمر).")
    else:
        lines.append(f"تغيّر مرصود: نحو {area_text(res['area_ha'])} (بالأحمر ما صار أغمق، وبالأزرق ما صار أفتح).")
    if before is not None and (res.get("clouds") or res.get("compared", 1) < 0.9):
        lines.append("غيوم في إحدى الصورتين: التقدير أقل ثقة.")
    if res.get("hot_after"):
        lines.append("🔥 لهب أو حرارة شديدة ظاهرة لحظة التقاط صورة «بعد»"
                     + (" (وكانت ظاهرة قبل الحريق أيضاً: شعلة غاز على الأرجح)." if res.get("hot_before") else "."))
    lines.append("القمر الأوروبي ⁨Sentinel-2⁩‏، كل نقطة 10 أمتار: يظهر الضرر الكبير فقط، والصورة لا تحدد السبب.")
    if cfg.get("app_url"):
        base = cfg["app_url"].split("#")[0].split("?")[0]
        lines.append(f'📱 <a href="{base}?e=ba:i:{inc["id"]}#ba:i:{inc["id"]}">افتح المقارنة في التطبيق</a>')
    return "\n".join(lines)


def facts(inc, res):
    """What the incident keeps (and the app reads) once the picture is sent."""
    return {"before": (res.get("before_time") or "")[:10] or None, "after": res["after_time"][:10],
            **({"burning": True} if res.get("burning") else
               {"area_ha": round(float(res.get("area_ha", 0)), 2), "quiet": is_quiet(res)})}


# ---------------------------------------------------------------- the worker's side
def _due(cfg, job, res, now):
    if not res or res.get("token") != job.get("token"):
        return True
    if res.get("ok") or res.get("final"):
        return False
    wait = dt.timedelta(hours=float(cfg["satpic"].get("retry_hours", 0.25)))
    try:
        return now - parse_time(res["tried_at"]) >= wait
    except (KeyError, TypeError, ValueError):
        return True


def work_one(cfg, now=None, session=None):
    """Do the oldest job that is due. Returns its id, or None when nothing is due."""
    now = now or utcnow()
    folder = queue_dir(cfg)
    (folder / "results").mkdir(parents=True, exist_ok=True)
    jobs = []
    for path in sorted((folder / "jobs").glob("*.json")):
        job = load_json(path, {})
        if job.get("token") and job.get("id"):
            res = load_json(folder / "results" / path.name, {})
            if _due(cfg, job, res, now):
                jobs.append((res.get("tried_at") or "", job.get("created_at") or "", path.name, job))
    if not jobs:
        return None
    _, _, name, job = min(jobs)
    res = {"token": job["token"], "id": job["id"], "tried_at": iso(now), "ok": False}
    held = load_json(folder / "results" / name, {})
    res["box"] = [job["lat"], job["lon"], job["half_km"]]      # clouds are judged over this box only
    same = held.get("token") == job["token"] and held.get("box") == res["box"]
    job = dict(job, cloudy=held.get("cloudy") or [] if same else [])
    res["cloudy"] = job["cloudy"]
    try:
        res.update(_make(cfg, job, now, session, folder / "results" / (name[:-5] + ".jpg")))
    except s2.ArchiveError as e:
        res["why"] = "archive: " + e.code           # tried again after retry_hours
        log.info("satellite picture for %s: the archive did not answer (%s)", job["id"], e.code)
    except Exception as e:  # noqa: BLE001
        res["why"] = type(e).__name__
        log.warning("satellite picture for %s failed: %s", job["id"], e)
    save_json(folder / "results" / name, res, compact=True)
    return job["id"]


def _make(cfg, job, now, session, out):
    S = cfg["satpic"]
    first, last = parse_time(job["first"]), parse_time(job["last"])
    archive = s2.Archive(session or make_session(), deadline=time.monotonic() + float(S.get("job_budget_s", 170)))
    grid = s2.Grid(job["lat"], job["lon"], job["half_km"])
    passes = archive.list_passes(grid, first - s2.days(float(S.get("lookback_days", 75))), now)
    # Oldest first. At sea: the first clear pass since the fire was first seen (a ship moves on). On land:
    # the first one after its last sighting, or while it burns once it has burned `burning_hours`: the one
    # picture of this alert is not spent on a pass minutes after the start, which shows nothing yet.
    since = first if job.get("sea") else min(last + dt.timedelta(seconds=1),
                                             first + dt.timedelta(hours=float(S.get("burning_hours", 12))))
    later = [p for p in reversed(passes) if p["time"] >= since]
    after, cloudy = None, list(job.get("cloudy") or [])
    for p in later:
        if p["id"] in cloudy:             # judged on an earlier try: its clouds do not change
            continue
        archive.assess(p, grid)
        if s2.is_clear(p):
            after = p
            break
        cloudy.append(p["id"])
    if after is None:
        gone = now - last > dt.timedelta(days=float(job.get("max_days") or S.get("max_days", 12)))
        return {"final": gone, "cloudy": cloudy, "why": "no clear pass after the fire" + (" in time" if gone else " yet")}
    before = None
    older = [p for p in passes if p["time"] < first]                      # newest first
    for p in older:
        archive.assess(p, grid)
        if s2.is_clear(p):
            before = p
            break
    # seen from the same side as «after» when such a clear pass is near: towers and their shadows
    # fall differently from the track beside it, and that would be measured as change
    before = s2.before_for(older, after, before, lambda p: archive.assess(p, grid))
    A = archive.load_scene(after, grid)
    B = archive.load_scene(before, grid) if before else None
    change = s2.change_of(B, A, grid.res) if B else None
    res = {"ok": True, "picture": out.name, "after_time": iso(after["time"]),
           "before_time": iso(before["time"]) if before else None, "hot_after": s2.hot_count(A),
           "hot_before": s2.hot_count(B) if B else 0, "megabytes": round(archive.bytes / 1e6, 1)}
    if not job.get("sea") and after["time"] <= last:
        res["burning"] = True            # smoke and flame would be measured as changed ground: no area, no colours
    elif change:
        res.update({k: float(change[k]) for k in ("area_ha", "dark_ha", "bright_ha", "share", "compared")},
                   clouds=bool(change["clouds"]))
    render(cfg, job, grid, B, A, change, res, out)
    log.info("satellite picture for %s: %s -> %s, %.1f MB read", job["id"], res["before_time"], res["after_time"], res["megabytes"])
    return res


def run_worker(cfg, interval=60, max_minutes=340, once=False):
    """The background worker: before/after pictures, and the silent smoke checks of daytime fires."""
    from . import smoke
    from .seawatch import Pictures
    from .wms import WMS
    session, end = make_session(), time.monotonic() + max_minutes * 60
    wms = WMS(cfg["eumetview"]["wms_url"], session)
    while time.monotonic() < end:
        try:
            done = work_one(cfg, session=session)
        except Exception as e:  # noqa: BLE001
            log.warning("satellite picture worker: %s", e)
            done = None
        try:
            done = watch_work_one(cfg, session=session) or done
        except Exception as e:  # noqa: BLE001
            log.warning("watched places worker: %s", e)
        try:
            if cfg["smoke"].get("enabled", True):
                # a new holder per job keeps the memory small; the pictures themselves stay on disk
                # for the next look at the same fire
                done = smoke.work_one(cfg, utcnow(), Pictures(wms, smoke.queue_dir(cfg) / "pictures"), wms) or done
        except Exception as e:  # noqa: BLE001
            log.warning("smoke worker: %s", e)
        if once:
            return
        if not done:
            time.sleep(max(1.0, float(interval)))


# ---------------------------------------------------------------- watched places
# Places the owner wants watched whether or not anything burns there (airports, bases, ports):
# `watch.places` in config.yaml. For each one the worker looks every few hours for a new clear
# pass; when it has one it compares it with the clear pass before it, and the check posts the
# picture only if a patch of clear change shows. The first clear pass is the starting point.
def watch_places(cfg):
    out = []
    for p in (cfg.get("watch") or {}).get("places") or []:
        try:
            lat, lon = float(p["lat"]), float(p["lon"])
            name = str(p["name"]).strip()
        except (KeyError, TypeError, ValueError):
            continue
        if name and abs(lat) < 75 and abs(lon) <= 180:
            out.append({"key": _key(f"{lat:.4f},{lon:.4f}"), "name": name, "lat": lat, "lon": lon,
                        "half_km": float(p.get("half_km") or cfg["watch"].get("half_km", 2))})
    return out


def watch_request(cfg, state, now):
    """The scanner's side: tell the worker which places to watch and what it already knows."""
    if not (cfg.get("watch") or {}).get("enabled", True):
        return []
    places, known = watch_places(cfg), state.get("watch") or {}
    folder = queue_dir(cfg) / "watch"
    for place in places:
        job = dict(place, done=(known.get(place["key"]) or {}).get("pass"))
        path = folder / (place["key"] + ".job.json")
        if {k: v for k, v in load_json(path, {}).items() if k in job} != job:
            save_json(path, dict(job, created_at=iso(now)), compact=True)
    for path in folder.glob("*.job.json") if folder.is_dir() else []:      # a place taken off the list
        if path.name[:-9] not in {p["key"] for p in places}:
            path.unlink(missing_ok=True)
    return places


def watch_results(cfg, state, now):
    """Findings the monitor has not handled yet: (place, result, picture or None)."""
    out, known = [], state.get("watch") or {}
    folder = queue_dir(cfg) / "watch"
    for place in watch_request(cfg, state, now):
        res = load_json(folder / (place["key"] + ".result.json"), {})
        done = (known.get(place["key"]) or {}).get("pass") or ""
        if not res.get("new") or not res.get("pass") or res["pass"] <= done:
            continue
        picture = folder / str(res.get("picture") or "-")
        out.append((place, res, picture if res.get("notable") and picture.is_file() and picture.parent == folder else None))
    return out


def watch_caption(place, res, cfg):
    from urllib.parse import quote

    from .brain import bidi_safe
    after, before = parse_time(res["after_time"]), parse_time(res["before_time"])
    clock = (after + dt.timedelta(hours=float(cfg["local_time"]["offset_hours"]))).strftime("%H:%M")
    lines = [f"🛰 <b>تغيّر مرصود في موقع مراقَب: {esc(bidi_safe(place['name']))}</b>",
             f"قبل: {day_ar(before, cfg)} · بعد: {day_ar(after, cfg)} الساعة {clock} ({esc(cfg['local_time']['name'])})",
             f"أكبر بقعة متغيّرة نحو {area_text(res['patch_ha'])}، ومجموع التغيّر نحو {area_text(res['area_ha'])} "
             "(بالأحمر ما صار أغمق، وبالأزرق ما صار أفتح)."]
    if res.get("clouds") or res.get("compared", 1) < 0.9:
        lines.append("غيوم في إحدى الصورتين: التقدير أقل ثقة.")
    if res.get("hot_after") and not res.get("hot_before"):
        lines.append("🔥 لهب أو حرارة شديدة ظاهرة لحظة التقاط صورة «بعد»، ولم تكن ظاهرة قبل.")
    lines.append("قد يكون التغيّر طبيعياً (سفن، ظلال، أعمال بناء أو زراعة): الصورة لا تحدد السبب. كل نقطة 10 أمتار.")
    lines.append(f"<code>{place['lat']:.4f}, {place['lon']:.4f}</code>")
    if cfg.get("app_url"):
        base = cfg["app_url"].split("#")[0].split("?")[0]
        route = quote(f"ba:{place['lat']:.5f},{place['lon']:.5f},{place['half_km']:g},"
                      f"{res['before_time'][:10].replace('-', '')},{res['after_time'][:10].replace('-', '')};{place['name']}", safe="")
        lines.append(f'📱 <a href="{base}?e={route}#{route}">افتح المقارنة في التطبيق</a>')
    return "\n".join(lines)


def watch_work_one(cfg, now=None, session=None):
    """The worker's side: look at the watched place that has waited longest. Returns its name or None."""
    now = now or utcnow()
    W = cfg.get("watch") or {}
    folder = queue_dir(cfg) / "watch"
    if not W.get("enabled", True) or not folder.is_dir():
        return None
    due = []
    for path in sorted(folder.glob("*.job.json")):
        job = load_json(path, {})
        res = load_json(folder / (job.get("key", "-") + ".result.json"), {})
        if not job.get("key"):
            continue
        if res.get("new") and (res.get("pass") or "") > (job.get("done") or ""):
            continue                                  # a finding the monitor has not taken yet
        tried = res.get("tried_at") or ""
        if tried and now - parse_time(tried) < dt.timedelta(hours=float(W.get("check_hours", 3))):
            continue
        due.append((tried, job["key"], job))
    if not due:
        return None
    _, key, job = min(due)
    res = {"key": key, "tried_at": iso(now), "new": False}
    try:
        res.update(_watch(cfg, job, now, session, folder / (key + ".jpg")))
    except s2.ArchiveError as e:
        res["why"] = "archive: " + e.code
        log.info("watched place %s: the archive did not answer (%s)", job["name"], e.code)
    except Exception as e:  # noqa: BLE001
        res["why"] = type(e).__name__
        log.warning("watched place %s failed: %s", job["name"], e)
    save_json(folder / (key + ".result.json"), res, compact=True)
    return job["name"]


def _watch(cfg, job, now, session, out):
    from .wms import components
    W = cfg["watch"]
    archive = s2.Archive(session or make_session(), deadline=time.monotonic() + float(W.get("job_budget_s", 170)))
    grid = s2.Grid(job["lat"], job["lon"], job["half_km"])
    passes = archive.list_passes(grid, now - s2.days(float(W.get("lookback_days", 45))), now)
    done = parse_time(job["done"]) if job.get("done") else None
    newest = None
    for p in passes:                                                       # newest first
        if done and p["time"] <= done:
            break
        archive.assess(p, grid)
        if s2.is_clear(p):
            newest = p
            break
    if newest is None:
        return {"why": "no new clear pass"}
    res = {"new": True, "pass": iso(newest["time"]), "notable": False}
    before = None
    for p in (p for p in passes if p["time"] < newest["time"]):
        archive.assess(p, grid)
        if s2.is_clear(p):
            before = p
            break
    if done is None or before is None:
        return dict(res, why="the starting point: later passes are compared with this one")
    A, B = archive.load_scene(newest, grid), archive.load_scene(before, grid)
    change = s2.change_of(B, A, grid.res)
    ha = grid.res * grid.res / 1e4
    patches = components(change["mask"]) if change["mask"].any() else []
    patch = max((len(c) for c in patches), default=0) * ha if patches else float(change["mask"].sum()) * ha
    res.update(after_time=iso(newest["time"]), before_time=iso(before["time"]), patch_ha=round(patch, 2),
               hot_after=s2.hot_count(A), hot_before=s2.hot_count(B), clouds=bool(change["clouds"]),
               megabytes=round(archive.bytes / 1e6, 1),
               **{k: float(change[k]) for k in ("area_ha", "dark_ha", "bright_ha", "share", "compared")})
    res["notable"] = bool(patch >= float(W.get("min_patch_ha", 0.5)) and change["compared"] >= 0.8)
    if res["notable"]:
        render(cfg, {"headline": job["name"], "where": "", "lat": job["lat"], "lon": job["lon"], "half_km": job["half_km"]},
               grid, B, A, change, res, out)
        res["picture"] = out.name
    log.info("watched place %s: %s -> %s, largest patch %.2f ha%s", job["name"], res["before_time"], res["after_time"], patch,
             " (to be posted)" if res["notable"] else "")
    return res


# ---------------------------------------------------------------- the picture
def _panel(im, rgba, x, y, size):
    tile = Image.fromarray(rgba, "RGBA").resize((size, size), Image.Resampling.BICUBIC)
    im.paste(tile, (x, y), tile)


def render(cfg, job, grid, before, after, change, res, out):
    """A portrait picture (1080 x 1350): before and after side by side, then what changed."""
    from .twopanel import BG, CYAN, DIM, WHITE, _font, _text, _width
    W, H, M, Y = 1080, 1350, 12, 184
    im = Image.new("RGB", (W, H), BG)
    d = ImageDraw.Draw(im)

    def fit(text, size, limit, kind="ar"):
        while size > 22 and _width(d, text, _font(size, kind), rtl=True) > limit:
            size -= 2
        f = _font(size, kind)
        while len(text) > 8 and _width(d, text, f, rtl=True) > limit:
            text = text[:-2] + "…"
        return text, f

    _text(d, (W - 28, 26), "قبل وبعد · صور القمر الأوروبي Sentinel-2", _font(26), CYAN, anchor="ra", rtl=True)
    title, f = fit(job.get("headline") or "موقع الحريق", 44, W - 56)
    _text(d, (W - 28, 66), title, f, WHITE, anchor="ra", rtl=True)
    width_km = job["half_km"] * 2
    coords, mono = f"{job['lat']:.4f}, {job['lon']:.4f}", _font(24, "mono")
    _text(d, (28, 136), coords, mono, DIM, anchor="la")        # left-to-right on its own: the numbers keep their order
    sub, f = fit(f"مربع {width_km:g}×{width_km:g} كم" + (f" · {job['where']}" if job.get("where") else ""), 25,
                 W - 76 - _width(d, coords, mono))
    _text(d, (W - 28, 134), sub, f, DIM, anchor="ra", rtl=True)

    both = [s for s in (before, after) if s is not None]
    stretch = s2.stretch_of(both, s2.COLOR_BANDS)
    label_font, small = _font(27), _font(20)

    def panel(scene, x, y, size, label, accent, layer=None, bands=s2.COLOR_BANDS, light=None):
        _panel(im, s2.composite(scene, bands, light or stretch), x, y, size)
        if layer is not None:
            shade = Image.new("RGBA", (size, size), (5, 8, 13, 76))
            im.paste(shade, (x, y), shade)
            tile = Image.fromarray(layer, "RGBA").resize((size, size), Image.Resampling.NEAREST)
            im.paste(tile, (x, y), tile)
        d.rectangle([x, y, x + size - 1, y + size - 1], outline=(46, 52, 62), width=2)
        w = _width(d, label, label_font, rtl=True) + 28
        d.rectangle([x + size - w - 10, y + 10, x + size - 10, y + 56], fill=(5, 8, 13))
        d.rectangle([x + size - 14, y + 10, x + size - 10, y + 56], fill=accent)
        _text(d, (x + size - 26, y + 16), label, label_font, WHITE, anchor="ra", rtl=True)
        metres = next((m for m in (2000, 1000, 500, 200, 100, 50) if m / (width_km * 1000 / size) <= size * 0.3), 50)
        bar = metres / (width_km * 1000 / size)
        d.rectangle([x + 12, y + size - 46, x + 28 + bar, y + size - 10], fill=(5, 8, 13))
        d.rectangle([x + 20, y + size - 20, x + 20 + bar, y + size - 16], fill=WHITE)
        _text(d, (x + 20 + bar / 2, y + size - 44), f"{metres // 1000} كم" if metres >= 1000 else f"{metres} م",
              small, WHITE, anchor="ma", rtl=True)

    after_label = "بعد · " + day_ar(parse_time(res["after_time"]), cfg, True)
    if before is not None:
        P = (W - 3 * M) // 2
        panel(before, W - M - P, Y, P, "قبل · " + day_ar(parse_time(res["before_time"]), cfg, True), WHITE)
        panel(after, M, Y, P, after_label, (255, 122, 26))
        Y2 = Y + P + M
        if res.get("burning"):           # the short-wave picture: flame glows in it, through thin smoke
            panel(after, M, Y2, P, "تحت الحمراء القصيرة", CYAN, None, s2.SWIR_BANDS, s2.stretch_of(both, s2.SWIR_BANDS))
        else:
            panel(after, M, Y2, P, "ما تغيّر", CYAN, s2.change_layer(change))
        tx, ty = W - 28, Y2 + 16
        _text(d, (tx, ty), "صورة أثناء رصد الحرارة" if res.get("burning") else "تغيّر مرصود", _font(26), CYAN,
              anchor="ra", rtl=True)
        ty += 50
        quiet = bool(res.get("burning")) or is_quiet(res)
        _text(d, (tx, ty), "المساحة لا تُقدَّر الآن" if res.get("burning") else "لا تغيّر واضح" if quiet else "نحو " + area_text(res["area_ha"]), _font(36 if res.get("burning") else 48), WHITE, anchor="ra", rtl=True)
        ty += 78
        if not quiet:
            for colour, text in (((255, 59, 48), "صار أغمق: " + area_text(res["dark_ha"])),
                                 ((34, 211, 238), "صار أفتح: " + area_text(res["bright_ha"]))):
                d.rectangle([tx - 22, ty + 6, tx, ty + 28], fill=colour)
                _text(d, (tx - 34, ty), text, _font(26), WHITE, anchor="ra", rtl=True)
                ty += 42
        notes = []
        if res.get("clouds") or res.get("compared", 1) < 0.9:
            notes.append("غيوم في إحدى الصورتين: التقدير أقل ثقة.")
        if res.get("hot_after"):
            notes.append("لهب ظاهر في صورة «بعد».")
        notes += ["تُظهر الصور التغيّر ولا تحدد سببه.", "كل نقطة 10 أمتار على الأرض."]
        ty += 14
        for note in notes:
            text, f = fit(note, 24, P - 30)
            _text(d, (tx, ty), text, f, DIM, anchor="ra", rtl=True)
            ty += 38
    else:
        panel(after, M, Y, W - 2 * M, after_label, (255, 122, 26))
    brand = str(cfg["clip"].get("hud_title") or "")
    if brand:
        _text(d, (28, H - 40), brand, _font(20, "brand"), (86, 98, 122), anchor="la")
    _text(d, (W - 28, H - 40), "Contains modified Copernicus Sentinel data " + str(utcnow().year), _font(18, "mono"),
          (86, 98, 122), anchor="ra")
    out.parent.mkdir(parents=True, exist_ok=True)
    im.save(out, "JPEG", quality=88, optimize=True)
    return out


def preview(cfg, lat, lon, first, last, out, headline="", where="", half_km=2.0, session=None):
    """Make the picture for any place and period without the queue (for checks by hand)."""
    job = {"token": "preview", "id": "preview", "lat": lat, "lon": lon, "first": iso(first), "last": iso(last),
           "headline": headline, "where": where, "half_km": half_km}
    res = _make(cfg, job, utcnow(), session, Path(out))
    return res, (caption({"id": "preview"}, res, cfg) if res.get("ok") else None)



def timelapse(cfg, lat, lon, start, end, out_dir, half_km=1.2, title="", marks=(), monthly_until=None,
              budget_s=900, session=None):
    """Every clear Sentinel-2 pass of a place, one a month up to `monthly_until` and each one after:
    a film (MP4) and a first-and-last picture, for looking at how a site was built (by hand)."""
    from .clip import _write
    from .twopanel import BG, CYAN, DIM, WHITE, _font, _text
    archive = s2.Archive(session or make_session(), deadline=time.monotonic() + budget_s)
    grid = s2.Grid(lat, lon, half_km)
    passes = sorted(archive.list_passes(grid, start, end), key=lambda p: p["time"])
    chosen, months = [], set()
    for p in passes:
        month = p["time"].strftime("%Y-%m")
        dense = monthly_until is None or p["time"] >= monthly_until
        if not dense and month in months:
            continue
        try:
            archive.assess(p, grid)
        except s2.ArchiveError:
            continue
        if s2.is_clear(p):
            chosen.append(p)
            months.add(month)
    scenes = []
    for p in chosen:
        try:
            scenes.append(archive.load_scene(p, grid))
        except s2.ArchiveError as e:
            log.info("timelapse: %s left out (%s)", iso(p["time"]), e)
    if len(scenes) < 2:
        return {"ok": False, "why": f"{len(scenes)} clear pass(es)"}
    stretch = s2.stretch_of(scenes, s2.COLOR_BANDS)
    W, H, M, Y, S = 1080, 1280, 20, 150, 1040
    km_px = S / (2 * half_km)

    def frame(scene, label, sub=""):
        im = Image.new("RGB", (W, H), BG)
        d = ImageDraw.Draw(im)
        _text(d, (W - 28, 24), "تطوّر الموقع · صور القمر الأوروبي Sentinel-2", _font(26), CYAN, anchor="ra", rtl=True)
        _text(d, (W - 28, 64), title or "الموقع", _font(40), WHITE, anchor="ra", rtl=True)
        _text(d, (28, 104), f"{lat:.4f}, {lon:.4f}", _font(24, "mono"), DIM, anchor="la")
        _panel(im, s2.composite(scene, s2.COLOR_BANDS, stretch), M, Y, S)
        for mlat, mlon, color, name in marks:          # what is marked: a point and its name
            x = M + S / 2 + (mlon - lon) * 111.32 * __import__("math").cos(__import__("math").radians(lat)) * km_px
            y = Y + S / 2 - (mlat - lat) * 111.32 * km_px
            d.ellipse((x - 26, y - 26, x + 26, y + 26), outline=color, width=4)
            _text(d, (x - 32, y), name, _font(24), color, anchor="rm", rtl=True)
        d.rectangle((M, Y, M + 360, Y + 58), fill=(5, 8, 13))
        _text(d, (M + 346, Y + 29), label, _font(30), WHITE, anchor="rm", rtl=True)
        bar = 500                                         # metres
        x0, y0 = M + 24, Y + S - 40
        d.rectangle((x0 - 10, y0 - 36, x0 + bar / 1000 * km_px + 10, y0 + 14), fill=(5, 8, 13))
        d.rectangle((x0, y0, x0 + bar / 1000 * km_px, y0 + 5), fill=WHITE)
        _text(d, (x0, y0 - 8), "500 م", _font(22), WHITE, anchor="lb", rtl=True)
        if sub:
            _text(d, (W - 28, Y + S + 44), sub, _font(26), DIM, anchor="ra", rtl=True)
        _text(d, (28, H - 30), "Contains modified Copernicus Sentinel data " + str(end.year), _font(18, "monol"), DIM, anchor="la")
        return im

    frames = [frame(s, day_ar(s["pass"]["time"], cfg, with_year=True)) for s in scenes]
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    film = _write(frames + [frames[-1]] * 3, str(out_dir / "timelapse"), 2, "mp4")
    first, last = scenes[0], scenes[-1]
    pair = Image.new("RGB", (2 * W + 16, H), BG)
    pair.paste(frame(first, "قبل · " + day_ar(first["pass"]["time"], cfg, with_year=True)), (W + 16, 0))
    pair.paste(frame(last, "بعد · " + day_ar(last["pass"]["time"], cfg, with_year=True)), (0, 0))
    pair.save(out_dir / "first_last.jpg", quality=90)
    for i, f in enumerate(frames):
        f.save(out_dir / f"frame_{i:02d}.jpg", quality=85)
    log.info("timelapse: %d clear passes of %d, %.1f MB read", len(scenes), len(passes), archive.bytes / 1e6)
    return {"ok": True, "film": str(film), "dates": [iso(s["pass"]["time"]) for s in scenes]}
