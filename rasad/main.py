"""Command line: python -m rasad <command>"""
from __future__ import annotations

import argparse
import re
import os
import datetime as dt
import logging
import sys
import time
from pathlib import Path

from .engine import STALE_HOURS, State, load_config, run_cycle
from .geodb import build_geodata, geodata_status
from .notify import telegram_ready, tg_send
from .sources import firms_fetch, region_tiles, union_bbox
from .util import VERSION, floor_time, iso, log, make_session, parse_time, utcnow
from .wms import WMS, latest_time


def geo_needed(cfg):
    age, in_progress = geodata_status(cfg)
    return in_progress or age is None or age > float(cfg["geodata"]["rebuild_days"])


def media_worker(cfg, interval=2.0, max_minutes=340.0, once=False):
    """Render queued clips without owning or saving the scanner's state."""
    from .mediaqueue import process_one
    try:   # the walk back for when heat began (onset.py), below every video
        from .mediaqueue import process_onset_one
    except ImportError:
        process_onset_one = None
    stop_at = time.monotonic() + max(0.0, float(max_minutes)) * 60
    while once or time.monotonic() < stop_at:
        try:
            # videos first; the walk back for when heat began (onset.py) only when no video is due
            worked = process_one(cfg) or bool(process_onset_one and process_onset_one(cfg))
        except Exception:  # noqa: BLE001
            log.exception("media worker failed; pending jobs remain available for retry")
            worked = False
        if once:
            return
        if not worked:
            time.sleep(max(0.1, float(interval)))


def cmd_status(cfg):
    session = make_session()
    wms = WMS(cfg["eumetview"]["wms_url"], session)
    S = State(cfg)
    box = union_bbox([r["bbox"] for r in cfg["regions"]])
    c = [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2]
    pbox = [c[0] - 0.2, c[1] - 0.2, c[0] + 0.2, c[1] + 0.2]
    print(f"رصد {VERSION}")
    print("المناطق: " + "، ".join(r["name"] for r in cfg["regions"]))
    print(f"عدد مربعات المراقبة: {len(region_tiles(cfg['regions'], float(cfg['eumetview']['tile_deg'])))}")
    layers = [(L.get("clock_layer") or L["name"], int(L["cadence_min"]), L.get("label_ar", L["id"]))
              for L in cfg["eumetview"]["fire_layers"] if L.get("enabled", True)]
    cl = cfg["eumetview"]["clip_layer"]
    layers.append((cl["name"], int(cl["cadence_min"]), "صور المقاطع"))
    for name, cad, label in layers:
        t = latest_time(wms, S.state, name, cad, pbox)
        if t:
            age = (utcnow() - t).total_seconds() / 60
            ok = "✓" if age <= STALE_HOURS * 60 else "✗ قديمة"
            print(f"  {ok} {label}: آخر صورة قبل {age:.0f} دقيقة ({name})")
        else:
            print(f"  ✗ {label}: غير متاحة ({name})")
    if cfg["firms"]["map_key"]:
        n = len(firms_fetch(session, dict(cfg, firms=dict(cfg["firms"], sources=cfg["firms"]["sources"][:1])),
                            box, 1))
        print(f"  ✓ ناسا: {n} رصدة خلال 24 ساعة")
    else:
        print("  - ناسا: لا يوجد مفتاح FIRMS (اختياري لكنه مستحسن)")
    age, in_progress = geodata_status(cfg)
    print("  قاعدة المنشآت: " + ("قيد التحميل" if in_progress else "غير موجودة، شغّل build-geo"
                                  if age is None else f"عمرها {age:.0f} يوم"))
    print("  تلغرام: " + ("جاهز" if telegram_ready(cfg) else "غير مضبوط"))
    print(f"  حوادث محفوظة: {len(S.incidents)}، خلايا ذاكرة: {len(S.memory)}")


class _Mask(logging.Filter):
    """Hide positions and incident ids in what is printed (the run log of a public repository)."""
    PAT = re.compile(r"\d{8}-\d{4}_[\d.]+_[\d.]+|-?\d{1,3}\.\d{2,}")

    def filter(self, record):
        record.msg = self.PAT.sub("•", record.getMessage())
        record.args = ()
        return True


def main(argv=None):
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")
        except (AttributeError, ValueError):
            pass
    ap = argparse.ArgumentParser(prog="rasad", description="Rasad: satellite fire monitoring")
    ap.add_argument("-c", "--config", default=str(Path(__file__).resolve().parent.parent / "config.yaml"))
    ap.add_argument("--state", help="state folder (overrides config)")
    ap.add_argument("--site", help="published app folder (overrides config)")
    ap.add_argument("-v", "--verbose", action="store_true")
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("status", help="check data sources")
    p = sub.add_parser("cycle", help="one monitoring cycle")
    p.add_argument("--no-send", action="store_true")
    p.add_argument("--alert-now", action="store_true", help="alert even during the learning day")
    p.add_argument("--auto-geo", action="store_true", help="(re)build the facility database when old")
    p.add_argument("--geo-budget", type=float, default=240, help="seconds per run for the facility map")
    p = sub.add_parser("media-worker", help="render queued clips separately from satellite checks")
    p.add_argument("--interval", type=float, default=2, help="seconds between checks for queued clips")
    p.add_argument("--max-minutes", type=float, default=340, help="worker lifetime in minutes")
    p.add_argument("--once", action="store_true", help="process at most one queued clip")
    p = sub.add_parser("picture-worker", help="cache finder rasters independently of satellite checks")
    p.add_argument("--interval", type=float, default=5, help="seconds between image acquisition batches")
    p.add_argument("--max-minutes", type=float, default=340, help="worker lifetime in minutes")
    p.add_argument("--once", action="store_true", help="try one bounded acquisition batch")
    p = sub.add_parser("satpic-worker", help="make the before/after satellite pictures for alerted fires")
    p.add_argument("--interval", type=float, default=60, help="seconds between looks at the queue")
    p.add_argument("--max-minutes", type=float, default=340, help="worker lifetime in minutes")
    p.add_argument("--once", action="store_true", help="do at most one picture")
    p = sub.add_parser("radar-worker", help="the Hormuz radar (Sentinel-1) in the background: the app only")
    p.add_argument("--interval", type=float, default=20, help="minutes between looks for a new pass")
    p.add_argument("--max-minutes", type=float, default=330, help="worker lifetime in minutes")
    p.add_argument("--once", action="store_true", help="one look, then stop")
    p = sub.add_parser("timelapse", help="every clear Sentinel-2 pass of a place as a film (by hand)")
    p.add_argument("--lat", type=float, required=True)
    p.add_argument("--lon", type=float, required=True)
    p.add_argument("--start", required=True)
    p.add_argument("--end", required=True)
    p.add_argument("--monthly-until", help="one pass a month before this date, every clear pass after it")
    p.add_argument("--half-km", type=float, default=1.2)
    p.add_argument("--title", default="")
    p.add_argument("--mark", action="append", default=[], help="lat,lon,name")
    p.add_argument("--out", default="probe-out")
    p = sub.add_parser("satpic", help="the before/after satellite picture for any place and period (by hand)")
    p.add_argument("--lat", type=float, required=True)
    p.add_argument("--lon", type=float, required=True)
    p.add_argument("--start", required=True, help="when the fire started, UTC")
    p.add_argument("--end", help="its last sighting, UTC (default: the start)")
    p.add_argument("--half-km", type=float, default=2.0)
    p.add_argument("--title", default="")
    p.add_argument("--out", default="satpic.jpg")
    p = sub.add_parser("maintain-geo", help="refresh the facility map separately from satellite checks")
    p.add_argument("--budget", type=float, default=45, help="seconds for this maintenance pass")
    p = sub.add_parser("loop", help="monitor continuously on this computer")
    p.add_argument("--interval", type=int, default=10)
    p.add_argument("--no-send", action="store_true")
    sub.add_parser("build-geo", help="download facilities and places (weekly)")
    p = sub.add_parser("clip", help="thermal clip for any point")
    p.add_argument("--lat", type=float, required=True)
    p.add_argument("--lon", type=float, required=True)
    p.add_argument("--time", help="event time UTC, e.g. 2026-11-01T21:30Z")
    p.add_argument("--end", help="last picture UTC (default: two pictures after --time)")
    p.add_argument("--frames", type=int, help="pictures in the video (default: as for alerts)")
    p.add_argument("--where", help="the place's name written in the video")
    p.add_argument("--country", help="the country written in the video")
    p.add_argument("--out", help="folder to keep the video in (default: the app's clips)")
    p.add_argument("--place", default="land", choices=["land", "sea", "coast"])
    p.add_argument("--trust-center", action="store_true",
                   help="draw it centred on the point even when the speck cannot be made out (a faint speck)")
    p.add_argument("--send", action="store_true")
    p = sub.add_parser("probe", help="what each satellite saw at a place and period (checks a known fire)")
    p.add_argument("--lat", type=float, required=True)
    p.add_argument("--lon", type=float, required=True)
    p.add_argument("--start", required=True, help="UTC, e.g. 2026-11-01T19:00Z")
    p.add_argument("--end", required=True, help="UTC, e.g. 2026-11-01T23:00Z")
    p.add_argument("--radius", type=float, default=15.0, help="km around the point")
    p.add_argument("--out", default="probe-out")
    p = sub.add_parser("seascan", help="replay Rasad's sea finder over a past period")
    p.add_argument("--start", required=True)
    p.add_argument("--end", required=True)
    p.add_argument("--boxes", help="comma separated box ids (default: all)")
    p.add_argument("--day", action="store_true", help="replay the experimental day finder instead of the night one")
    p.add_argument("--steady", type=float, help="night: replay the steady-heat rule at this level above the clear sea")
    p.add_argument("--surge", type=float, help="night, sites: print the surges of usual flares from this rise on")
    p.add_argument("--surge-glow", type=float, default=10.0)
    p.add_argument("--km", type=float, help="with --day: km per pixel of the pictures (default: as it runs)")
    sub.add_parser("sea-ready", help="between checks: exit 0 when a new night picture of the priority seas is out")
    p = sub.add_parser("latency", help="diagnosis: when each European picture is really out, and what is answered before")
    p.add_argument("--minutes", type=float, default=22.0)
    p.add_argument("--every", type=float, default=30.0)
    p = sub.add_parser("restest", help="how a small fire shows at different picture detail")
    p.add_argument("--lat", type=float, required=True)
    p.add_argument("--lon", type=float, required=True)
    p.add_argument("--time", required=True)
    p = sub.add_parser("pictures", help="diagnosis: the sea finder's own pictures around a point, slot by slot")
    p.add_argument("--lat", type=float, required=True)
    p.add_argument("--lon", type=float, required=True)
    p.add_argument("--start", required=True)
    p.add_argument("--end", required=True)
    p.add_argument("--out", default="probe-out")
    p = sub.add_parser("reclip", help="diagnosis: make a stored incident's clip again with the current code")
    p.add_argument("ids", nargs="+")
    p.add_argument("--out", default="probe-out")
    p = sub.add_parser("hotspots", help="diagnosis: strongest warmings per slot in an area (no filters)")
    p.add_argument("--start", required=True)
    p.add_argument("--end", required=True)
    p.add_argument("--bbox", default="55.0,25.0,57.6,27.3", help="west,south,east,north")
    p = sub.add_parser("s2-look", help="diagnosis: what Sentinel-2 (10 m) saw at a place: passes, glowing spots, pictures")
    p.add_argument("--lat", type=float, required=True)
    p.add_argument("--lon", type=float, required=True)
    p.add_argument("--start", required=True)
    p.add_argument("--end", required=True)
    p.add_argument("--half-km", type=float, default=6.0)
    p.add_argument("--out", default="probe-out")
    p = sub.add_parser("radar", help="Hormuz radar (Sentinel-1): the passes over a box, their delay, and the ships in the newest")
    p.add_argument("--start", required=True)
    p.add_argument("--end", required=True)
    p.add_argument("--bbox", help="west,south,east,north (default: the Strait of Hormuz)")
    p.add_argument("--metres", type=int, help="ground metres per pixel (default 20)")
    p.add_argument("--passes", type=int, default=2, help="how many of the newest passes to fetch")
    p.add_argument("--out", default="probe-out/radar")
    p = sub.add_parser("follow", help="diagnosis: replay following a posted sea fire after its last sighting")
    p.add_argument("--lat", type=float, required=True, help="the fire's last sighting")
    p.add_argument("--lon", type=float, required=True)
    p.add_argument("--seen", required=True, help="time of that sighting, UTC")
    p.add_argument("--end", required=True)
    p = sub.add_parser("grab", help="diagnosis: keep the finder's pictures of an area and period for offline study")
    p.add_argument("--start", required=True)
    p.add_argument("--end", required=True)
    p.add_argument("--bbox", required=True, help="west,south,east,north")
    p.add_argument("--layers", default="mtg_fd:rgb_firetemperature,mtg_fd:ir105_hrfi,msg_iodc:ir039@15",
                   help="comma separated; name@15 = a picture every 15 minutes (default 10)")
    p.add_argument("--km", type=float, default=0.5, help="km per pixel")
    p.add_argument("--tag", default="grab")
    p.add_argument("--out", default="probe-out")
    p = sub.add_parser("layers", help="diagnosis: the picture layers the European server offers")
    p.add_argument("--match", help="only names or titles matching this (regular expression)")
    p.add_argument("--out", default="probe-out")
    p = sub.add_parser("gibs-layers", help="diagnosis: NASA's daily picture layers that match a name")
    p.add_argument("--match", required=True)
    p.add_argument("--out", default="probe-out")
    p = sub.add_parser("osm-near", help="diagnosis: what OpenStreetMap holds around a point, and what the facility map takes of it")
    p.add_argument("--lat", type=float, required=True)
    p.add_argument("--lon", type=float, required=True)
    p.add_argument("--km", type=float, default=5.0)
    p.add_argument("--out", default="probe-out")
    p = sub.add_parser("imagery-check", help="diagnosis: the app's imagery engine (web/imagery.js) on the real archives, for one place")
    p.add_argument("--lat", type=float, required=True)
    p.add_argument("--lon", type=float, required=True)
    p.add_argument("--half", type=float, default=2, help="half the box, km")
    p.add_argument("--wide", type=float, default=20, help="half the wide box, km (0: skip)")
    p.add_argument("--days", type=int, default=90)
    p.add_argument("--tag", default="imagery")
    p.add_argument("--out", default="probe-out")
    sub.add_parser("test-telegram")
    sub.add_parser("cloud-publish", help="send the app's data and clips to the private app (Cloudflare)")
    args = ap.parse_args(argv)
    quiet = os.environ.get("RASAD_QUIET") == "1"   # the private app: the public run log shows no places or times
    logging.basicConfig(level=logging.WARNING if quiet else (logging.DEBUG if args.verbose else logging.INFO),
                        format="%(asctime)s %(levelname)s %(message)s", datefmt="%H:%M:%S")
    logging.getLogger("urllib3").setLevel(logging.WARNING)
    if quiet:
        for h in logging.getLogger().handlers:
            h.addFilter(_Mask())
    cfg = load_config(args.config, args.state, args.site)

    if args.cmd == "media-worker":
        media_worker(cfg, args.interval, args.max_minutes, args.once)
        return
    if args.cmd == "sea-ready":
        from . import geocollect
        from .seawatch import new_picture_out
        from .util import load_json
        state = load_json(Path(cfg["_state_dir"]) / "state.json", {})
        with make_session() as session:
            wms = WMS(cfg["eumetview"]["wms_url"], session)
            # one short budget for the whole look: the loop waits for it. Every picture that is out is
            # printed, one a line; the loop takes the first that has not started a check yet.
            with wms.budget(20, timeout_s=8):
                out = new_picture_out(cfg, wms, state, utcnow())
                if out:
                    print(iso(out), flush=True)
                fires = geocollect.new_picture_out(cfg, wms, state, utcnow())
        for layer, when in fires:
            print(f"{iso(when)}/{layer}")
        sys.exit(0 if out or fires else 1)
    if args.cmd == "latency":
        from .latency import run as latency_run
        with make_session() as session:
            latency_run(WMS(cfg["eumetview"]["wms_url"], session), args.minutes, args.every)
        return
    if args.cmd == "picture-worker":
        from .pictureworker import run_worker
        run_worker(cfg, args.interval, args.max_minutes, args.once)
        return
    if args.cmd == "satpic-worker":
        from .satpic import run_worker
        run_worker(cfg, args.interval, args.max_minutes, args.once)
        return
    if args.cmd == "radar-worker":
        from . import radar
        if args.once:
            radar.step(cfg["_state_dir"])
            return
        return radar.worker(cfg["_state_dir"], args.interval, args.max_minutes)
    if args.cmd == "timelapse":
        from .satpic import timelapse
        marks = []
        for m in args.mark:
            la, lo, name = m.split(",", 2)
            marks.append((float(la), float(lo), (64, 214, 236), name))
        print(timelapse(cfg, args.lat, args.lon, parse_time(args.start), parse_time(args.end), args.out, args.half_km,
                        args.title, marks, parse_time(args.monthly_until) if args.monthly_until else None))
        return
    if args.cmd == "satpic":
        from .satpic import preview
        start = parse_time(args.start)
        res, text = preview(cfg, args.lat, args.lon, start, parse_time(args.end) if args.end else start, args.out,
                            headline=args.title, half_km=args.half_km)
        print(res)
        if text:
            import re as _re
            print(_re.sub(r"<[^>]+>", "", text))
        return
    if args.cmd == "maintain-geo":
        if geo_needed(cfg):
            build_geodata(cfg, make_session(), budget_s=args.budget)
        return

    if args.cmd == "hotspots":
        from .seawatch import hotspots
        bb = [float(x) for x in args.bbox.split(",")]
        session = make_session()
        start, end = parse_time(args.start), parse_time(args.end)
        day = start.date()
        while day <= end.date():   # what NASA saw there
            for d in firms_fetch(session, cfg, bb, 1, date=day.isoformat()):
                log.info("NASA %s %s %.4f,%.4f %s MW conf=%s night=%s", d["t"], d["src"], d["lat"], d["lon"],
                         d.get("frp"), d.get("conf"), d.get("night"))
            day += dt.timedelta(days=1)
        hotspots(cfg, WMS(cfg["eumetview"]["wms_url"], session), start, end, bb)
        return
    if args.cmd == "s2-look":
        from .probe import s2_look
        s2_look(cfg, args.lat, args.lon, parse_time(args.start), parse_time(args.end), args.half_km, args.out)
        return
    if args.cmd == "radar":
        from .radar import look
        bbox = [float(v) for v in args.bbox.split(",")] if args.bbox else None
        return look(parse_time(args.start), parse_time(args.end), bbox, args.metres, args.out, args.passes)
    if args.cmd == "follow":
        from . import follow
        from .seawatch import Pictures
        cfg["follow"] = dict(follow.settings(cfg), enabled=True)
        seen, end = parse_time(args.seen), parse_time(args.end)
        inc = {"id": "replay", "status": "alerted", "tg_msg": 1, "place": "sea", "lat": args.lat, "lon": args.lon,
               "first": iso(seen), "last": iso(seen), "observations": [{"t": iso(seen), "lat": args.lat, "lon": args.lon}]}
        pics = Pictures(WMS(cfg["eumetview"]["wms_url"], make_session()), attempts=2)
        cad = int(cfg["seawatch"]["cadence_min"])
        t = floor_time(seen, cad) + dt.timedelta(minutes=cad)
        while t <= end:
            if follow.wanted(inc, cfg, t + dt.timedelta(minutes=int(cfg["seawatch"]["delay_min"]))):
                got = follow.look(cfg, pics, inc, t)
                if got is None:
                    log.info("%s: picture missing", iso(t))
                else:
                    rec = follow.note(inc, got, cfg)
                    extra = {k: got[k] for k in ("sun", "red", "green", "blue") if k in got}
                    log.info("%s: %s streak %d %s", iso(t), "nothing" if got.get("miss") else
                             f"{got['lat']},{got['lon']} above {got['above']} at {got['km']} km", rec["streak"],
                             extra or "")
                    if follow.due(inc, cfg) and not inc.get("_replied"):
                        print(f"REPLY at {iso(t)}:\n{follow.message(inc, cfg)}\n")
                        inc["_replied"] = iso(t)
            pics.cache = {k: v for k, v in pics.cache.items() if k[4] >= iso(t - dt.timedelta(minutes=20))}
            t += dt.timedelta(minutes=cad)
        return
    if args.cmd == "grab":
        from .probe import grab
        grab(cfg, parse_time(args.start), parse_time(args.end), [float(x) for x in args.bbox.split(",")],
             [x.strip() for x in args.layers.split(",") if x.strip()], args.km, args.out, args.tag)
        return
    if args.cmd == "gibs-layers":
        from .probe import gibs_layers
        gibs_layers(args.match, args.out)
        return
    if args.cmd == "osm-near":
        from .probe import osm_near
        osm_near(cfg, args.lat, args.lon, args.km, args.out)
        return
    if args.cmd == "imagery-check":
        # the phone's own engine, run here by Node: it prints what it found and keeps small pictures
        import subprocess
        tool = Path(__file__).resolve().parent.parent / "tools" / "imagery_check.js"
        subprocess.run(["node", str(tool), "--lat", str(args.lat), "--lon", str(args.lon), "--half", str(args.half),
                        "--wide", str(args.wide), "--days", str(args.days), "--tag", args.tag, "--out", args.out],
                       timeout=1500, check=False)
        return
    if args.cmd == "layers":
        from .probe import list_layers
        list_layers(cfg, args.out, args.match)
        return
    if args.cmd == "pictures":
        from .probe import pictures
        pictures(cfg, args.lat, args.lon, parse_time(args.start), parse_time(args.end), args.out)
        return
    if args.cmd == "reclip":
        from .clip import NotVisible
        from .engine import clip_for
        S = State(cfg)
        out = Path(args.out)
        (out / "clips").mkdir(parents=True, exist_ok=True)
        c = dict(cfg, _site_dir=out)
        wms = WMS(cfg["eumetview"]["wms_url"], make_session())
        for inc_id in args.ids:
            inc = next((i for i in S.incidents if i["id"] == inc_id), None)
            if inc is None:
                log.warning("%s: not in the memory", inc_id)
                continue
            try:
                video, snap = clip_for(c, wms, S, inc)
                log.warning("%s: clip made: %s", inc_id, video)
            except NotVisible as e:
                log.warning("%s: not visible (%s)", inc_id, e)
            except Exception as e:  # noqa: BLE001
                log.warning("%s: failed: %s", inc_id, e)
        return
    if args.cmd == "cloud-publish":
        from .cloud import publish
        url, key = os.environ.get("RASAD_CLOUD_URL", ""), os.environ.get("RASAD_INGEST_KEY", "")
        if not (url and key):
            raise SystemExit("RASAD_CLOUD_URL / RASAD_INGEST_KEY are not set")
        ok = publish(cfg["_site_dir"], url, key)
        raise SystemExit(0 if ok else 1)
    if args.cmd == "status":
        cmd_status(cfg)
    elif args.cmd == "cycle":
        run_cycle(cfg, send=not args.no_send, alert_now=args.alert_now)  # watching comes first
        if args.auto_geo and geo_needed(cfg):
            build_geodata(cfg, make_session(), budget_s=args.geo_budget)
    elif args.cmd == "loop":
        while True:
            t0 = time.time()
            try:
                run_cycle(cfg, send=not args.no_send)
                if geo_needed(cfg):
                    build_geodata(cfg, make_session(), budget_s=240)
            except Exception:  # noqa: BLE001
                log.exception("cycle failed")
            time.sleep(max(30.0, args.interval * 60 - (time.time() - t0)))
    elif args.cmd == "probe":
        from .probe import probe
        probe(cfg, args.lat, args.lon, parse_time(args.start), parse_time(args.end), args.radius, args.out)
    elif args.cmd == "restest":
        from .probe import resolution_test
        resolution_test(cfg, args.lat, args.lon, parse_time(args.time))
    elif args.cmd == "seascan":
        from . import seawatch
        from .brain import Memory
        from .geodb import Geo
        session = make_session()
        wms = WMS(cfg["eumetview"]["wms_url"], session)
        S = State(cfg)
        geo = Geo(cfg, session, wms, S.state)
        geo.self_test()
        chosen = args.boxes.split(",") if args.boxes else None
        if args.day:
            rows = seawatch.scan_day(cfg, wms, parse_time(args.start), parse_time(args.end), Memory(S.memory), geo,
                                     chosen, args.km)
        else:
            if args.surge:
                cfg = dict(cfg, seawatch=dict(cfg["seawatch"], site_surge_rise=args.surge, site_surge_glow=args.surge_glow))
            if args.steady:
                cfg = dict(cfg, seawatch=dict(cfg["seawatch"], steady_min_above=args.steady), _replay=True)
            rows = seawatch.scan(cfg, wms, parse_time(args.start), parse_time(args.end), Memory(S.memory), geo, chosen)
        groups = seawatch.group(rows)
        print(f"\n{len(rows)} spot(s), {len(groups)} place(s):")
        for g in groups:
            verdict = "likely (2+ pictures)" if len(g["slots"]) >= 2 else "single picture"
            print(f"  {g['first']} .. {g['last']}  {g['lat']:.4f},{g['lon']:.4f}  [{g['box']}]  "
                  f"{len(g['slots'])} picture(s), rise {g['max_rise']}  -> {verdict}")
    elif args.cmd == "build-geo":
        build_geodata(cfg, make_session())
    elif args.cmd == "clip":
        from .clip import make_clip
        from .notify import deliver
        session = make_session()
        wms = WMS(cfg["eumetview"]["wms_url"], session)
        S = State(cfg)
        from .clip import NotVisible
        from .engine import clip_layers
        # the same pictures as an alert's video: Meteosat-12's fire picture first, then IODC's
        info = {"where": args.where, "country": args.country, "place": args.place,
                "first": iso(floor_time(parse_time(args.time), 10)) if args.time else None,
                "trust_center": bool(args.trust_center)}
        video = err = None
        for L in clip_layers(cfg):
            cad = int(L["cadence_min"])
            pbox = [args.lon - 0.2, args.lat - 0.2, args.lon + 0.2, args.lat + 0.2]
            if args.end:
                t_end = floor_time(parse_time(args.end), cad)
            else:
                latest = latest_time(wms, S.state, L["name"], cad, pbox)
                if latest is None:
                    err = f"{L['name']}: no pictures"
                    continue
                t_end = latest
                if args.time:
                    after = int(cfg["clip"].get("frames_after", 2))
                    t_end = min(latest, floor_time(parse_time(args.time), cad) + dt.timedelta(minutes=cad * after))
            folder = Path(args.out) if args.out else Path(cfg["_site_dir"]) / "clips"
            folder.mkdir(parents=True, exist_ok=True)
            base = folder / f"manual_{args.lat:.3f}_{args.lon:.3f}_{t_end:%Y%m%d%H%M}"
            try:
                video, snap = make_clip(dict(cfg, eumetview=dict(cfg["eumetview"], clip_layer=L)), wms,
                                        args.lat, args.lon, t_end, base, frames=args.frames, info=info)
                break
            except (NotVisible, RuntimeError) as e:
                err = f"{L['name']}: {e}"
                log.warning("clip with %s: %s", L["name"], e)
        if video is None:
            sys.exit(f"no video: {err}")
        print(f"Saved: {video}")
        if args.send:
            deliver(cfg, session, f"🛰 صور حرارية حتى {iso(t_end)}\n<code>{args.lat:.4f}, {args.lon:.4f}</code>",
                    video, True)
    elif args.cmd == "test-telegram":
        ok = telegram_ready(cfg) and tg_send(cfg, make_session(), "✅ رصد: التنبيهات تصل إلى هنا.")
        print("Telegram OK" if ok else "Telegram NOT working: check bot token / chat id")


if __name__ == "__main__":
    main()
