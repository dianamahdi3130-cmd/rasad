"""The judgement layer: remembers normal heat, groups detections into incidents,
decides how sure we are, and writes everything in plain Arabic."""
from __future__ import annotations

import datetime as dt
import math
import re
import statistics

from . import assess, patterns
from .util import esc, haversine_km, in_a_row, local_text, parse_time, size_word
from .updates import latest_reading, peak_reading

CELL = 0.02  # ~2 km memory cells

FAMILY_AR = {"mtg": "أوروبي", "msg_iodc": "أوروبي ثانٍ", "viirs": "أمريكي", "modis": "أمريكي قديم",
             "landsat": "أمريكي عالي الدقة"}
VERDICT_RANK = {"يحتاج تأكيداً": 0, "مرجّح": 1, "مؤكد": 2}
VERDICT_ICON = {"مؤكد": "🔴", "مرجّح": "🟠", "يحتاج تأكيداً": "🟡"}
PLACE_AR = {"sea": "في البحر", "coast": "على الساحل", "land": "على اليابسة", "unknown": ""}
OWN_SEA_SOURCES = frozenset({"mtg_spot", "mtg_day_spot"})
OFFICIAL_GEO_SOURCES = frozenset({"mtg_frp", "iodc_fire"})
NASA_FAMILIES = frozenset({"viirs", "modis", "landsat"})


# ----------------------------------------------------------------- memory of normal heat
class Memory:
    """Per ~2 km cell: the days on which heat was seen and that day's strongest fire (MW)."""

    def __init__(self, cells):
        self.cells = cells  # {"i,j": {"YYYY-MM-DD": max_frp}}

    @staticmethod
    def key(lat, lon):
        return f"{math.floor(lat / CELL)},{math.floor(lon / CELL)}"

    def record(self, lat, lon, day, frp):
        c = self.cells.setdefault(self.key(lat, lon), {})
        c[day] = max(c.get(day, 0.0), float(frp or 0.0))

    def profile(self, lat, lon, before_day, window_days, reach=1):
        """(number of earlier days with heat here, typical daily strongest fire).
        reach = how many ~2 km cells around the point count as 'here'."""
        i, j = math.floor(lat / CELL), math.floor(lon / CELL)
        lo = (dt.date.fromisoformat(before_day) - dt.timedelta(days=window_days)).isoformat()
        per_day = {}
        for di in range(-reach, reach + 1):
            for dj in range(-reach, reach + 1):
                for day, frp in self.cells.get(f"{i + di},{j + dj}", {}).items():
                    if lo <= day < before_day:
                        per_day[day] = max(per_day.get(day, 0.0), frp)
        vals = [v for v in per_day.values() if v > 0]
        return len(per_day), (statistics.median(vals) if vals else None)

    def peak(self, lat, lon, through_day, window_days, reach=1):
        """The strongest reading here within the window, today's earlier ones included: the
        place's own record. None when no reading with a strength is remembered."""
        i, j = math.floor(lat / CELL), math.floor(lon / CELL)
        lo = (dt.date.fromisoformat(through_day) - dt.timedelta(days=window_days)).isoformat()
        best = None
        for di in range(-reach, reach + 1):
            for dj in range(-reach, reach + 1):
                for day, frp in self.cells.get(f"{i + di},{j + dj}", {}).items():
                    if lo <= day <= through_day and frp and (best is None or frp > best):
                        best = frp
        return best

    def habit(self, lat, lon, before_day, window_days, reach=1):
        """(the level this place reached on at least two different earlier days, its highest
        earlier day): the second-highest and the highest daily peak within the window, today
        left out. A single earlier spike is not a habit, and neither are today's own earlier
        readings: a fire that grows through the day, or over several days, must not be measured
        against itself. (None, None) or (None, top) when fewer than two days have a strength."""
        i, j = math.floor(lat / CELL), math.floor(lon / CELL)
        lo = (dt.date.fromisoformat(before_day) - dt.timedelta(days=window_days)).isoformat()
        per_day = {}
        for di in range(-reach, reach + 1):
            for dj in range(-reach, reach + 1):
                for day, frp in self.cells.get(f"{i + di},{j + dj}", {}).items():
                    if lo <= day < before_day and frp:
                        per_day[day] = max(per_day.get(day, 0.0), frp)
        tops = sorted(per_day.values(), reverse=True)
        return (tops[1] if len(tops) > 1 else None), (tops[0] if tops else None)

    def days_known(self, before_day, window_days):
        """How many earlier days the memory actually holds (0 = still learning)."""
        lo = (dt.date.fromisoformat(before_day) - dt.timedelta(days=window_days)).isoformat()
        return len({d for c in self.cells.values() for d in c if lo <= d < before_day})

    def prune(self, today, keep_days):
        lo = (dt.date.fromisoformat(today) - dt.timedelta(days=keep_days)).isoformat()
        for k in list(self.cells):
            c = {d: v for d, v in self.cells[k].items() if d >= lo}
            if c:
                self.cells[k] = c
            else:
                del self.cells[k]


# ----------------------------------------------------------------- incidents
def new_incident(det, kind):
    inc = {"id": f"{det['t'][:16].replace('-', '').replace(':', '').replace('T', '-')}"
                  f"_{det['lat']:.3f}_{det['lon']:.3f}",
            "kind": kind, "first": det["t"], "last": det["t"], "lat": det["lat"], "lon": det["lon"],
            "best": det["kind"], "families": [], "geo_slots": [], "polar": [], "max_frp": None,
            "n": 0, "status": "new", "alerted_verdict": None}
    if det.get("_association"):
        inc["association"] = dict(det["_association"])
        inc["association_uncertain"] = True
    return inc


def _same_observation(row, det):
    return (row.get("src"), row.get("t"), row.get("lat"), row.get("lon")) == \
        (det.get("src"), det.get("t"), det.get("lat"), det.get("lon"))


def add_to_incident(inc, det):
    # The same symbol can come back (its strength was read later): it adds its strength, but it
    # is not a new sighting, so nothing is counted twice.
    known = next((row for row in inc.get("observations") or [] if _same_observation(row, det)), None)
    if known is not None:
        if det.get("frp") is not None and known.get("frp") is None:
            known["frp"] = det["frp"]
            inc["max_frp"] = max(inc.get("max_frp") or 0.0, det["frp"])
            series = inc.setdefault("frp_series", [])
            row = [det["t"], round(float(det["frp"]), 1), det["family"]]
            if row not in series:
                series.append(row)
                inc["frp_series"] = sorted(series)[-40:]
        return
    if association_requires_confirmation(inc) and _association_corroborated(inc, det):
        inc["association_uncertain"] = False
        inc["association_resolved_at"] = det["t"]
    inc["first"] = min(inc["first"], det["t"])
    inc["last"] = max(inc["last"], det["t"])
    inc["n"] = inc.get("n", 0) + 1
    srcs = inc.setdefault("srcs", [])
    if "own_night_slots" not in inc and set(srcs) == {"mtg_spot"}:
        # Older state stored only the combined geo times. Before another source joins,
        # these times are known to belong to the original night finder alone.
        inc["own_night_slots"] = sorted(set(inc["geo_slots"]))[-60:]
    if det["src"] == "mtg_spot" and det["kind"] == "geo":
        inc["own_night_slots"] = sorted(set(inc.get("own_night_slots") or []) | {det["t"]})[-60:]
        if det.get("flame"):   # a glow in the short-wave colours at night: flames, not cloud
            inc["flame_glow"] = True
    if det["src"] not in srcs:
        srcs.append(det["src"])
    if det["family"] not in inc["families"]:
        inc["families"].append(det["family"])
    # Keep acquisition positions rather than reconstructing them from the displayed
    # incident anchor later. Older state has no such provenance; leave it unknown.
    observation = {key: det[key] for key in ("src", "family", "kind", "t", "lat", "lon")}
    for key in ("frp", "scan", "track", "conf", "night", "instrument", "satellite", "spot", "site"):
        if det.get(key) is not None:
            observation[key] = det[key]
    observations = inc.setdefault("observations", [])
    if observation not in observations:
        observations.append(observation)
        inc["observations"] = sorted(observations, key=lambda row: row["t"])[-120:]
    if det["kind"] == "geo" and det["t"] not in inc["geo_slots"]:
        inc["geo_slots"].append(det["t"])
        inc["geo_slots"] = sorted(inc["geo_slots"])[-60:]
    if det["kind"] == "polar":
        reading = {"t": det["t"], "frp": det.get("frp"), "conf": det.get("conf"),
                   "night": det.get("night"), "src": det["src"], "family": det["family"],
                   "lat": det["lat"], "lon": det["lon"]}
        for key in ("scan", "track", "instrument", "satellite", "via", "pa"):
            if det.get(key) is not None:
                reading[key] = det[key]
        if reading not in inc["polar"]:
            inc["polar"].append(reading)
        inc["polar"] = inc["polar"][-20:]
        patterns.note_pass(inc, det)   # how wide this satellite pass saw it (heat patterns, silent)
        if inc["best"] != "polar":  # NASA's position is accurate to a few hundred metres
            inc["lat"], inc["lon"], inc["best"] = det["lat"], det["lon"], "polar"
    if det.get("frp") is not None:
        inc["max_frp"] = max(inc["max_frp"] or 0.0, det["frp"])
        series = inc.setdefault("frp_series", [])
        row = [det["t"], round(float(det["frp"]), 1), det["family"]]
        if row not in series:
            series.append(row)
            inc["frp_series"] = sorted(series)[-40:]


def _polar_observations(inc):
    """Positioned acquisitions only. Never assign a legacy reading the display anchor."""
    out, seen = [], set()
    for row in list(inc.get("observations") or []) + list(inc.get("polar") or []):
        if row.get("kind", "polar") != "polar":
            continue
        try:
            if not all(math.isfinite(float(row[key])) for key in ("lat", "lon")):
                continue
            parse_time(row["t"])
        except (KeyError, TypeError, ValueError, OverflowError):
            continue
        row = dict(row, lat=float(row["lat"]), lon=float(row["lon"]))
        key = (row.get("src"), row["t"], row["lat"], row["lon"])
        if key not in seen:
            out.append(row)
            seen.add(key)
    return out


def _footprint_radius(row):
    """Approximate half-diagonal (km), with a modest geolocation allowance."""
    try:
        scan, track = float(row["scan"]), float(row["track"])
        if all(math.isfinite(v) and v > 0 for v in (scan, track)):
            return 0.5 * math.hypot(scan, track) + 0.5
    except (KeyError, TypeError, ValueError, OverflowError):
        pass
    # Missing metadata cannot turn a coarse MODIS pixel into a precise VIIRS point.
    return 3.0 if row.get("family") == "modis" or str(row.get("src", "")).startswith("MODIS") else 1.0


def _known_polar_confidence(row):
    c = str(row.get("conf") if row.get("conf") is not None else "").strip().lower()
    if c in {"n", "nominal", "h", "high"}:
        return True
    try:
        value = float(c)
        return math.isfinite(value) and 40 <= value <= 100
    except ValueError:
        return False


def association_requires_confirmation(inc):
    """A nearby acquisition cannot yet be identified as a new or continuing event."""
    return bool(inc.get("association_uncertain"))


def _association_corroborated(inc, det):
    if det.get("kind") != "polar" or not _known_polar_confidence(det):
        return False
    for prior in _polar_observations(inc):
        if not _known_polar_confidence(prior):
            continue
        gap = abs((parse_time(det["t"]) - parse_time(prior["t"])).total_seconds()) / 60
        different_source = bool(det.get("src") and prior.get("src") and det["src"] != prior["src"])
        different_platform = bool(det.get("satellite") and prior.get("satellite")
                                  and det["satellite"] != prior["satellite"])
        if not different_source and not different_platform and gap < 60:
            continue  # neighbouring pixels of one pass cannot corroborate each other
        reach = min(2.0, _footprint_radius(det) + _footprint_radius(prior))
        if haversine_km(det["lat"], det["lon"], prior["lat"], prior["lon"]) <= reach:
            return True
    return False


def _track_km(inc, lat, lon, t, rules):
    """A fire at sea can move: a burning ship drifts, or is towed. A European picture that shows it
    close to where the fire was in the last hour continues it, however far it has gone from where
    it began (Hormuz, 23-24 Nov 2026: a ship burned 5.5 hours and drifted 10 km north-west at about
    2 km an hour; past 6 km it was posted again as a new fire).

    A ship still under way burns on as it goes, faster than any drift: the tanker ACERS, 14 Dec 2026,
    went south at 8-9 knots, 2.3-3.5 km between two pictures, and was posted three times (a step of
    3.03 km, and a picture the finder missed: 6.4 km in 20 minutes). With `sea_track_kmh` the reach
    grows with the time since the fire's latest sighting at a ship's speed, `sea_track_km` + kmh x the
    gap (0, the default, keeps the plain 3 km). Only the latest sighting of the hour carries the speed:
    a ship is in one place at a time, so a far spot at the time of a newer sighting is another fire
    (north of Khasab, 24 Nov 2026 01:30 UTC: two spots 8.6 km apart in the same half hour). And only in
    open water (`rules["open_water"]`, a function of a place, both the sighting and that latest
    sighting): not for heat on land by the shore, and not from a platform's flare. Returns the real
    distance to the nearest recent sighting within its reach, or infinity."""
    base = float(rules.get("sea_track_km", 3.0))
    kmh = speed_kmh(rules.get("sea_track_kmh"))
    hour = dt.timedelta(minutes=float(rules.get("sea_track_minutes", 60)))
    best, recent = float("inf"), []
    for row in inc.get("observations") or []:
        if row.get("lat") is None:
            continue
        gap = t - parse_time(row["t"])
        if dt.timedelta(0) <= gap <= hour:
            km = haversine_km(lat, lon, float(row["lat"]), float(row["lon"]))
            if km <= base:
                best = min(best, km)           # it continues this fire's track
            recent.append((gap, km, row))
    water = rules.get("open_water")
    if kmh > 0 and recent and callable(water):
        latest = min(gap for gap, _, _ in recent)
        reach = base + kmh * latest.total_seconds() / 3600
        for gap, km, row in recent:
            if gap == latest and base < km <= reach and km < best:   # moved on at a ship's speed since then
                try:
                    if water(lat, lon) and water(float(row["lat"]), float(row["lon"])):
                        best = km
                except Exception:              # noqa: BLE001 - unknown water: the plain rule only
                    pass
    return best


def speed_kmh(value):
    """A speed of the settings in km an hour (incidents.sea_track_kmh, sea_track_trial_kmh): 0 when it is
    missing or not a number, so that a typo in config.yaml never stops a check."""
    try:
        kmh = float(value or 0)
    except (TypeError, ValueError):
        return 0.0
    return kmh if math.isfinite(kmh) and kmh > 0 else 0.0


def track_trial(incidents, det, merge_km, merge_hours, rules, kmh, live=None):
    """The silent trial of the moving fire (incidents.sea_track_trial_kmh): the fire at sea this sighting
    would join if the track's reach followed a ship's speed, when it is not the one the live rule chose
    (`live`, an incident or None). Returns {"joins": id, "instead": live id or None, "km", "minutes"}: km
    and minutes from that fire's latest sighting of the hour before. None when the trial agrees with the
    live rule. It decides nothing: the app shows it and state["track_trial_log"] keeps it."""
    kmh = speed_kmh(kmh)
    if not kmh or det.get("kind") == "polar":
        return None
    trial = dict(rules or {}, sea_track_kmh=kmh)
    inc = find_incident(incidents, dict(det), merge_km, merge_hours, rules=trial)
    if inc is None or inc.get("place") != "sea" or (live is not None and inc.get("id") == live.get("id")):
        return None
    t, lat, lon = parse_time(det["t"]), float(det["lat"]), float(det["lon"])
    hour = dt.timedelta(minutes=float(trial.get("sea_track_minutes", 60)))
    rows = [(t - parse_time(row["t"]), row) for row in inc.get("observations") or [] if row.get("lat") is not None]
    rows = [(gap, row) for gap, row in rows if dt.timedelta(0) <= gap <= hour]
    if not rows:
        return None
    latest = min(gap for gap, _ in rows)
    km = min(haversine_km(lat, lon, float(row["lat"]), float(row["lon"])) for gap, row in rows if gap == latest)
    return {"joins": inc["id"], "instead": live.get("id") if live else None, "km": round(km, 2),
            "minutes": round(latest.total_seconds() / 60), "kmh": kmh}


def _elsewhere_same_picture(inc, det, lat, lon, km=2.5):
    """One fire is in one place at a time. The sea finder gives one spot per hot place in a picture:
    a spot of the same picture more than a pixel away (about 2.5 km here) from this one is another
    fire, however close: two ships hit near each other within the hour are two fires."""
    return any(row.get("src") == det.get("src") and row.get("t") == det.get("t") and row.get("lat") is not None
               and haversine_km(lat, lon, float(row["lat"]), float(row["lon"])) > km
               for row in inc.get("observations") or [])


def find_incident(incidents, det, merge_km, merge_hours, rules=None, acquisition=None):
    t = parse_time(det["t"])
    best, best_d = None, float("inf")
    base_track = float(rules.get("sea_track_km", 3.0)) if rules else 3.0
    association, association_distance = None, float("inf")
    rules = rules or {}
    max_gap = float(rules.get("max_polar_gap_hours", 3))
    relocation = float(rules.get("polar_relocation_km", 2))
    members = acquisition if acquisition and det.get("kind") == "polar" else None
    current_lat, current_lon = float(det["lat"]), float(det["lon"])
    if members:
        current_lat = sum(float(row["lat"]) for row in members) / len(members)
        anchor = float(members[0]["lon"])
        current_lon = anchor + sum((float(row["lon"]) - anchor + 180) % 360 - 180
                                   for row in members) / len(members)
        current_lon = (current_lon + 180) % 360 - 180
    det.pop("_association", None)
    window = dt.timedelta(hours=merge_hours)
    for inc in incidents:
        # within the incident's own span, or close to either end of it (a detection in the
        # middle of a long fire belongs to it too, however far it is from both ends)
        if t < parse_time(inc["first"]) - window or t > parse_time(inc["last"]) + window:
            continue
        d = haversine_km(current_lat, current_lon, inc["lat"], inc["lon"])
        if det.get("kind") != "polar" and inc.get("place") == "sea":
            if det.get("src") == "mtg_spot" and _elsewhere_same_picture(inc, det, current_lat, current_lon):
                continue
            tracked = _track_km(inc, current_lat, current_lon, t, rules)
            d = min(d, tracked)
            # a ship's speed (sea_track_kmh) may reach past the merge distance; the plain 3 km never does,
            # and a narrower merge (usual heat: 2 km) keeps its own limit
            if d > merge_km and merge_km >= base_track and base_track < tracked < float("inf"):
                pass
            elif d > merge_km:
                continue
        elif d > merge_km:
            continue
        observations = _polar_observations(inc) if det.get("kind") == "polar" else []
        if observations:
            nearest_time = min(observations, key=lambda row: abs((t - parse_time(row["t"])).total_seconds()))
            gap_h = abs((t - parse_time(nearest_time["t"])).total_seconds()) / 3600
            if members:
                # Compare complete acquisition centroids, rather than a centroid
                # that changes while rows of the incoming pass are being added.
                cluster = [row for row in observations if row["t"] == nearest_time["t"]
                           and row.get("src") == nearest_time.get("src")
                           and row.get("satellite") == nearest_time.get("satellite")]
            else:
                cluster = [row for row in observations if abs((parse_time(row["t"]) -
                           parse_time(nearest_time["t"])).total_seconds()) <= max_gap * 3600]
            lat = sum(row["lat"] for row in cluster) / len(cluster)
            if members:
                prior_anchor = cluster[0]["lon"]
                lon = prior_anchor + sum((row["lon"] - prior_anchor + 180) % 360 - 180
                                         for row in cluster) / len(cluster)
                lon = (lon + 180) % 360 - 180
            else:
                lon = sum(row["lon"] for row in cluster) / len(cluster)
            shift = haversine_km(current_lat, current_lon, lat, lon)
            overlap = any(haversine_km(float(current["lat"]), float(current["lon"]), row["lat"], row["lon"]) <=
                          min(merge_km, _footprint_radius(current) + _footprint_radius(row))
                          for current in (members or [det]) for row in observations)
            if not overlap or (gap_h > max_gap and shift > relocation):
                if d < association_distance:
                    association_distance = d
                    association = {"previous_id": inc["id"], "distance_km": round(shift, 2),
                                   "gap_hours": round(gap_h, 2),
                                   "reason": "nearby acquisition after a gap or outside the prior pixel footprint"}
                continue
        elif det.get("kind") == "polar" and inc.get("best") == "polar":
            # Old state retained only an incident anchor, not individual pixel positions.
            # Use it as weak association context for NEW acquisitions, without assigning
            # it to old measurements or splitting those historical records.
            gap_h = abs((t - parse_time(inc.get("last") or inc["first"])).total_seconds()) / 3600
            if gap_h > max_gap and d > relocation:
                if d < association_distance:
                    association_distance = d
                    association = {"previous_id": inc["id"], "distance_km": round(d, 2),
                                   "gap_hours": round(gap_h, 2), "legacy_positions_unknown": True,
                                   "reason": "nearby acquisition after a gap; prior source positions unavailable"}
                continue
        if d <= best_d:
            best, best_d = inc, d
    if best is None and association is not None:
        det["_association"] = association
    return best


def count_ar(n, one, two, many):
    return one if n == 1 else two if n == 2 else f"{n} {many}"


def pictures_ar(times):
    """«صورتين متتاليتين», «5 صور متتالية» for an unbroken run of pictures; with a gap between
    them only the count («3 صور»): the Taqah speck of 16 Nov 2026 was seen at 20:50, 21:10 and
    21:40 UTC and went out as «3 صور متتالية»."""
    n, row = len(times), in_a_row(times)
    if n <= 1:
        return "صورة"
    if n == 2:
        return "صورتين متتاليتين" if row else "صورتين"
    return f"{n} صور متتالية" if row else f"{n} صور"


def verdict_of(inc, sea=None):
    """The verdict and its reason. `sea`: the rules of open_sea_fire to use (sea_rules of
    config.yaml for the channel; sea_trial for the silent trial)."""
    fams = inc["families"]
    slots = len(inc["geo_slots"])
    names = "، ".join(sorted({FAMILY_AR.get(f, f) for f in fams}))
    srcs = set(inc.get("srcs") or [])
    if association_requires_confirmation(inc):
        return "يحتاج تأكيداً", ("رصدة حرارية قرب حدث سابق؛ لم يتضح إن كانت امتداداً له أو حدثاً منفصلاً، "
                                "وننتظر رصداً مستقلاً في موقعها")
    if day_requires_confirmation(inc):
        # Daylight can brighten the short-wave channel through reflected sunlight.
        # Repeated pictures or a weak/unknown NASA detection cannot establish fire.
        return "يحتاج تأكيداً", "بقعة حرارية نهارية، تحتاج تأكيداً من مصدر مستقل"
    if "mtg_day_spot" in srcs and not _day_corroborated(inc):
        # Experimental day pictures cannot weaken established night evidence or
        # promote it through their own slot count or low-confidence polar families.
        return "مرجّح", (f"وجده الباحث الحراري ليلاً في "
                         f"{pictures_ar(sorted(set(inc.get('own_night_slots') or [])))} "
                         "للقمر الأوروبي، ولم يؤكده قمر آخر بعد")
    if len(fams) >= 2:
        return "مؤكد", f"رصده {count_ar(len(fams), 'قمر', 'قمران مختلفان', 'أقمار مختلفة')} ({names})"
    if sea_finder_doubt(inc):
        return "يحتاج تأكيداً", "وجده الباحث الحراري في صورتين، لكنه لم يظهر بوضوح عند التدقيق"
    if slots >= 2 and srcs and srcs <= OWN_SEA_SOURCES:
        # Rasad's own sea finder alone, on one satellite's pictures: those pictures sometimes carry
        # small blocks and streaks that look like new heat, so it is never "confirmed" by itself
        return "مرجّح", (f"وجده الباحث الحراري في {pictures_ar(inc['geo_slots'])} "
                         "للقمر الأوروبي، ولم يؤكده قمر آخر بعد")
    if slots >= 3:
        span = (parse_time(inc["geo_slots"][-1]) - parse_time(inc["geo_slots"][0])).total_seconds() / 60
        if in_a_row(inc["geo_slots"]):
            return "مؤكد", f"ظهر في {slots} صور متتالية خلال {span:.0f} دقيقة"
        # pictures with gaps between them (the source skipped some, or the fire came back): the
        # count and the time are said as they are, not as an unbroken run
        return "مؤكد", f"ظهر في {slots} صور خلال " + (f"{span:.0f} دقيقة" if span < 120 else f"نحو {hours_ar(span / 60)}")
    if slots == 2:
        span = (parse_time(inc["geo_slots"][-1]) - parse_time(inc["geo_slots"][0])).total_seconds() / 60
        return "مرجّح", ("ظهر في صورتين متتاليتين" if span <= 15 else f"ظهر في صورتين خلال {span:.0f} دقيقة")
    nc = inc.get("near_confirmed")
    ctx = (f"، وقبل {hours_ar(nc['hours'])} رُصد حريق مؤكد في البحر على بعد {nc['km']:.0f} كم"
           if nc else "")
    strong = any(p.get("conf") in ("h", "high") or (p.get("frp") or 0) >= 10 for p in inc["polar"])
    if strong:
        return "مرجّح", "رصده قمر أمريكي بوضوح" + ctx
    if open_sea_fire(inc, **(sea or {})):
        night = any(p.get("night") for p in inc["polar"])
        return "مرجّح", ("رصده قمر أمريكي " + ("ليلاً " if night else "") + "في عرض البحر، بعيداً عن أي "
                         "منصة نفطية معروفة، ولم تُسجَّل حرارة في هذا المكان من قبل" + ctx)
    if nc and inc.get("place") == "sea" and any(_clear(p) for p in inc["polar"]):
        return "مرجّح", "رصده قمر أمريكي في البحر" + ctx
    return "يحتاج تأكيداً", "رصدة واحدة حتى الآن، وننتظر الصورة التالية"


def sea_finder_doubt(inc):
    """Only Rasad's sea finder saw it, and the closer look at the pictures did not show it."""
    srcs = set(inc.get("srcs") or [])
    return bool(inc.get("unseen_close")) and bool(srcs) and srcs <= OWN_SEA_SOURCES


def day_source_only(inc):
    """Only the experimental daytime sea finder has observed this incident."""
    srcs = set(inc.get("srcs") or [])
    return bool(srcs) and srcs <= {"mtg_day_spot"}


def day_requires_confirmation(inc):
    """Daytime evidence alone cannot establish a fire or erase valid night evidence."""
    return ("mtg_day_spot" in (inc.get("srcs") or [])
            and not _day_corroborated(inc) and not _night_finder_supported(inc))


def _night_finder_supported(inc):
    """Two distinct night observations retain the existing probable-fire verdict."""
    return ("mtg_spot" in (inc.get("srcs") or []) and not inc.get("unseen_close")
            and len(set(inc.get("own_night_slots") or [])) >= 2)


def _day_corroborated(inc):
    """Daylight candidates need an official fire product or clear NASA evidence."""
    if set(inc.get("srcs") or []) & OFFICIAL_GEO_SOURCES:
        return True
    if not set(inc.get("families") or []) & NASA_FAMILIES:
        return False
    for p in inc.get("polar") or []:
        c = str(p.get("conf") if p.get("conf") is not None else "").strip().lower()
        if c in {"n", "nominal", "h", "high"}:
            return True
        try:
            if float(c) >= 40:
                return True
        except ValueError:
            pass
    return False


def _clear(p):
    """A NASA detection that is not marked low confidence (VIIRS: l/n/h; MODIS: 0-100)."""
    c = str(p.get("conf") or "").strip().lower()
    if c in ("l", "low"):
        return False
    return int(c) >= 40 if c.isdigit() else True


SEA_FAINT_MW = 2.0   # below this, one night pixel at sea is what a platform's small flare looks like


def pass_count(rows):
    """How many satellite passes these NASA pixels come from: pixels of one satellite within ten
    minutes are one pass (patterns.PASS_GAP_S). Neighbouring pixels of one pass are one look."""
    passes = []
    for row in sorted(rows, key=lambda r: r["t"]):
        t = parse_time(row["t"])
        if not any(src == row.get("src") and abs((t - t0).total_seconds()) <= patterns.PASS_GAP_S
                   for src, t0 in passes):
            passes.append((row.get("src"), t))
    return len(passes)


def rare_in_open_water(inc):
    """Earlier heat at a spot in open water that is not its usual heat: open water (no facility but a
    port within 5 km, outside every field of platforms NASA's long-term map knows) and heat there on
    fewer than most of the days of memory (engine.usual_heat). Khasab, 26 Nov 2026: one earlier day
    (the burning ship of 23-25 Nov) held NASA's 3.7 MW night pixels back; never posted."""
    f = inc.get("facility")
    if f and f.get("code") != "port" and float(f.get("nearest_km", f.get("km", 99))) <= 5:
        return False
    try:
        if patterns.platform_area(float(inc["lat"]), float(inc["lon"])) is not None:
            return False
    except Exception:  # noqa: BLE001 - unknown: not open water, the plain rule holds
        return False
    days = int(inc.get("memory_days") or 30)
    return int(inc.get("known_days") or 0) < max(3, math.ceil(0.5 * days))


def open_sea_fire(inc, open_water_rare=False, one_pass_one_sighting=False):
    """Out at sea, away from platforms and with no earlier heat there, a NASA hotspot has few
    innocent explanations. At night there is no sun glint and there are no fields, but there are
    oil platforms that are on no map: a single faint pixel (under 2 MW) is how their small flares
    look (three such posts went out on 10-12 November 2026, all in oil-field waters), so one of
    those waits for a second look. By day it has to be a clear detection of some strength (ships
    hit in the Strait of Hormuz burn by day too).
    Two rules can be switched on in config.yaml (alerts.sea_rules; alerts.sea_trial tries them in
    silence): `open_water_rare` (earlier heat in open water counts only on most days,
    rare_in_open_water) and `one_pass_one_sighting` (two pixels of one pass are one look: the 1.1 MW
    pair posted on 26 Nov 2026 in the Persian Gulf, most likely a platform's small flare)."""
    if inc.get("place") != "sea" or inc.get("kind") != "new":
        return False
    if (inc.get("known_days") or 0) > 0 and not (open_water_rare and rare_in_open_water(inc)):
        return False
    f = inc.get("facility")
    if f and f.get("nearest_km", f["km"]) <= 3:
        return False
    clear = [p for p in inc["polar"] if _clear(p)]
    # a faint pixel read only from NOAA's file so far is not yet a second look: about 1% of those
    # never reach FIRMS, mostly faint night pixels at offshore flares (14 Nov 2026, 29.33 N 49.49 E)
    night = [p for p in clear if p.get("night")
             and not (p.get("via") == "noaa" and (p.get("frp") or 0) < SEA_FAINT_MW)]
    looks = pass_count(night) if one_pass_one_sighting else len(night)
    if night and (looks >= 2 or max((p.get("frp") or 0) for p in night) >= SEA_FAINT_MW):
        return True
    return any((p.get("frp") or 0) >= 5 for p in clear)


def nearby_confirmed(inc, incidents, km=25.0, hours=24.0):
    """A confirmed fire at sea close by in the hours before this one (another ship hit nearby)."""
    if inc.get("place") != "sea":
        return None
    t0 = parse_time(inc["first"])
    best = None
    for o in incidents:
        if o is inc or o.get("verdict") != "مؤكد" or o.get("place") != "sea":
            continue
        gap = (t0 - parse_time(o["last"])).total_seconds() / 3600
        if not 0 < gap <= hours:
            continue
        d = haversine_km(inc["lat"], inc["lon"], o["lat"], o["lon"])
        if d <= km and (best is None or d < best["km"]):
            best = {"km": round(d, 1), "hours": round(gap, 1), "id": o["id"]}
    return best


def near_posted(inc, incidents, drift_kmh=3.0, base_km=5.0, max_km=20.0, hours=12.0):
    """A fire at sea already posted, whose sighting at the time this one began (or its last, if it had
    ended) lies within the distance burning wreckage drifts since then. Hormuz, 25 Nov 2026: a fire
    posted at 18:01 Baghdad time was still in every picture, 4 km away, when a spot beside it was posted
    at 20:10 as «حريق في البحر قرب مضيق هرمز» with only «قبل 17 ساعة رُصد حريق مؤكد…»: the owner
    asked whether it was new. base_km: a strong source is drawn as a streak about 4 km long. Says where
    the posted fire was, never that it is the same one."""
    if inc.get("place") != "sea":
        return None
    t0 = parse_time(inc["first"])
    best = None
    for o in incidents:
        if o is inc or o.get("id") == inc.get("id") or o.get("status") != "alerted" or not o.get("tg_msg") \
                or o.get("place") != "sea" or o.get("recovered_historical"):
            continue
        seen = sorted((parse_time(x["t"]), float(x["lat"]), float(x["lon"])) for x in o.get("observations") or []
                      if x.get("t") and x.get("lat") is not None and x.get("lon") is not None)
        if not seen or seen[0][0] > t0:
            continue
        ref = [x for x in seen if x[0] <= t0][-1]
        gap = (t0 - ref[0]).total_seconds() / 3600
        if gap > hours:
            continue
        d = haversine_km(inc["lat"], inc["lon"], ref[1], ref[2])
        if d > min(max_km, base_km + drift_kmh * gap):
            continue
        if best is None or d < best["km"]:
            best = {"id": o["id"], "km": round(d, 1), "hours": round(gap, 1), "still": seen[-1][0] >= t0,
                    "posted": o.get("alerted_at") or o.get("first")}
    return best


def near_posted_line(np_, cfg):
    if not np_:
        return ""
    lt = cfg["local_time"]
    when = f"{parse_time(np_['posted']) + dt.timedelta(hours=float(lt['offset_hours'])):%H:%M}"
    km = f"{max(1, round(np_['km']))} كم"
    if np_.get("still"):
        return f"📌 على بعد {km} من حريق في البحر نُشر عند {when} وما زال ظاهراً في الصور"
    return (f"📌 على بعد {km} من آخر موضع لحريق في البحر نُشر عند {when}، آخر رصد له قبل "
            f"{hours_ar(np_['hours'])}: قد تكون النار نفسها وقد انجرفت")


def hours_ar(h):
    n = int(round(h))
    if n < 1:
        return "أقل من ساعة"
    return "ساعة" if n == 1 else "ساعتين" if n == 2 else f"{n} ساعات" if n <= 10 else f"{n} ساعة"


def at_sea(what, region):
    """«حريق في البحر قرب الإمارات», but «حريق في مياه الخليج الفارسي»: a sea is not near itself.
    A strait stays «قرب»: its region reaches well beyond the strait proper."""
    if not region:
        return f"{what} في البحر"
    if re.match(r"(ال)?(بحر|خليج)", region):
        return f"{what} في مياه {region}"
    return f"{what} في البحر قرب {region}"


def headline(inc, cfg):
    f = inc.get("facility")
    region = inc.get("region_name")
    near = float(cfg["alerts"]["near_facility_km"])
    if association_requires_confirmation(inc):
        return ("بقعة حرارية في البحر قرب حدث سابق" if inc.get("place") == "sea"
                else "بقعة حرارية قرب حدث سابق")
    if day_requires_confirmation(inc):
        return at_sea("بقعة حرارية نهارية", region)
    if inc["kind"] == "unusual":
        return f"حرارة غير معتادة في {f['label']}" if f else "حرارة غير معتادة في موقع صناعي"
    if f and f["km"] < 0.8:
        # new heat right on a platform is often a flare being lit: say heat, not fire
        return f"حرارة عند {f['label']}" if f.get("code") == "platform" else f"حريق في {f['label']}"
    if inc["place"] == "sea":
        return at_sea("حريق", region)
    if f and f["km"] <= near:
        return f"حريق قرب {f['label']}"
    if inc["place"] == "coast":
        return "حريق على الساحل" + (f" في {inc['country']}" if inc.get("country") else "")
    if patterns.new_heat_path(inc, cfg) == "b":
        # heat that came back to a quiet place and burns on: said as heat, with what NOAA knows of it
        where = " في موقع نفط وغاز" if patterns.PA_OIL_GAS in patterns._tags(inc) else ""
        return "حرارة جديدة مستمرة" + where + (f" في {inc['country']}" if inc.get("country") else "")
    return "حريق جديد" + (f" في {inc['country']}" if inc.get("country") else "")


def site_blaze(inc):
    """Rasad's own finder saw it at one of the great energy sites it watches on land."""
    return any(o.get("site") for o in inc.get("observations") or [])


def alert_worthy(inc, cfg):
    """Important = what the watch is for: fires at sea or in ports, at energy facilities,
    and big fires. Small fires a few km from a facility are usually fields or rubbish."""
    A = cfg["alerts"]
    f = inc.get("facility")
    frp = inc.get("max_frp") or 0
    big = float(A["big_fire_mw"])
    has_geo = bool(inc["geo_slots"])
    # a faint single speck (hot exhaust, a small flare) is not a fire worth a look on its own
    faint = not has_geo and frp < float(A.get("faint_mw", 3))
    weak_only = (not has_geo and bool(inc["polar"]) and frp < 5
                 and all(p.get("conf") in ("l", "low") for p in inc["polar"]))
    seen_before = (inc.get("known_days") or 0) > 0
    if sea_finder_doubt(inc):
        return False
    if A.get("solar_glint_stop", True) and patterns.solar_glint(inc, cfg):
        return False   # sun on the panels of a solar plant, not heat on the ground (11 Nov 2026)
    if inc["kind"] == "unusual":
        return True
    if site_blaze(inc) and inc.get("verdict") in ("مرجّح", "مؤكد"):
        return True    # a blaze at a great energy site, seen in two pictures (seawatch "sites")
    if inc["place"] in ("sea", "coast"):
        return not weak_only and not (faint and seen_before)
    if f and f["km"] <= float(A.get("at_facility_km", 2)):
        return not faint and not weak_only
    # away from facilities, a fire where fires are common (fields burnt every season, flare
    # fields) is not news, however big: Khuzestan's sugar-cane burning is the classic case
    busy = (inc.get("area_days") or 0) >= int(A.get("busy_area_days", 2))
    if busy:
        return False
    path = patterns.new_heat_path(inc, cfg)
    # the quiet-place road ('b') is for heat far from every mapped facility; near one, the facility
    # rule below decides (a relit flare 5 km from a plant is not news under 50 MW)
    if path and not (path == "b" and f and f["km"] <= float(A["near_facility_km"])):
        return True
    if f and f["km"] <= float(A["near_facility_km"]) and frp >= float(A.get("near_facility_min_mw", big)):
        return True
    return frp >= float(A.get("big_fire_far_mw", big)) and in_focus(inc, cfg)


def new_heat(inc, cfg):
    """A confirmed fire on land where no heat was seen for a month, neither here nor around, in
    the dry countries of the Gulf. The desert does not burn by itself: it is most likely something
    the map does not hold (a pumping station, a well site, a pipeline). On 15 Nov 2026 a fire at
    an oil pumping station that OpenStreetMap does not have (28 km south of Judah, Saudi Arabia:
    seven pictures in a row, 14 MW) was confirmed at once and never posted, because away from a
    mapped facility only 100 MW made a fire on land news. Farm countries are left out (their
    fields burn every season), and so is a short weak flicker: four pictures in a row, or 20 MW.
    Since 16 Nov 2026 also heat that burns on at a place quiet for a week (Abqaiq north, 15 Nov:
    heat there 14 days before, then 22 hours and 60 pictures, never posted): the roads are in
    patterns.new_heat_path."""
    return patterns.new_heat_path(inc, cfg) is not None


def in_focus(inc, cfg):
    """Big fires far from any facility matter only in the countries being watched
    (the boxes of the Red Sea and Iraq also cover Ethiopia, Sudan, Syria, Turkey...)."""
    names = cfg["alerts"].get("focus_countries") or []
    country = inc.get("country") or ""
    return not names or not country or any(n in country for n in names)


SEA_RULES = ("open_water_rare", "one_pass_one_sighting")


def sea_rules(cfg, key="sea_rules"):
    """The switches of open_sea_fire in config.yaml → alerts.<key>."""
    conf = (cfg.get("alerts") or {}).get(key) or {}
    return {name: bool(conf.get(name)) for name in SEA_RULES}


def sea_trial(inc, cfg):
    """The silent trial (alerts.sea_trial): the verdict the trial rules would give, when it differs
    from the channel's, and which rule makes the difference. Never read by a post."""
    conf = (cfg.get("alerts") or {}).get("sea_trial") or {}
    if not conf.get("enabled") or inc.get("place") != "sea":
        return None
    trial = sea_rules(cfg, "sea_trial")
    live = sea_rules(cfg)
    verdict = verdict_of(inc, trial)[0]
    if verdict == inc["verdict"]:
        return None
    rules = [name for name in SEA_RULES if trial[name] and not live[name]
             and verdict_of(inc, dict(live, **{name: True}))[0] != inc["verdict"]]
    return {"verdict": verdict, "live": inc["verdict"], "rules": rules or [n for n in SEA_RULES if trial[n]]}


def finalize(inc, cfg):
    """Fill the display fields the app and the alerts use."""
    inc["verdict"], inc["reason"] = verdict_of(inc, sea_rules(cfg))
    try:
        trial = sea_trial(inc, cfg)
    except Exception:  # noqa: BLE001 - a silent trial must never stop a judgement
        trial = None
    if trial:
        inc["trial"] = trial
    else:
        inc.pop("trial", None)
    if inc["kind"] == "unusual" and (inc.get("site_habit") or inc.get("typical_frp")) and inc.get("max_frp"):
        # against the place's own habit (the second-highest day of the month), not its quiet daily
        # level: As-Safaniyah, 24 Nov 2026, 111 MW read «72 times» a 1.5 MW day though it burns 16 MW
        # on its busy days and reached 118 MW earlier in the month
        habit = inc.get("site_habit")
        base = float(habit or inc["typical_frp"])
        ratio = round(inc["max_frp"] / max(base, 1.0))
        times = count_ar(ratio, "ضعف", "ضعفين", "أضعاف") if ratio <= 10 else f"{ratio} ضعفاً"
        when = "وقت الرصد" if inc.get("recovered_historical") else "الآن"
        text = (f"في هذا المكان حرارة معتادة، لكنها {when} أعلى بنحو {times} مما تبلغه في أيامها النشطة" if habit
                else f"في هذا المكان حرارة يومية معتادة، لكنها {when} أعلى بنحو {times}")
        record = inc.get("site_record")
        if record and float(record) >= 0.8 * float(inc["max_frp"]):
            text += f"، وسبق أن بلغت {mw_ar(float(record))} في يوم آخر من الشهر"
        inc["reason"] = text + ". " + inc["reason"]
    inc["size"] = size_word(inc.get("max_frp"))
    inc["headline"] = headline(inc, cfg)
    if inc.get("recovered_historical"):
        inc["headline"] = "رصد سابق مسترجع: " + inc["headline"]
    if inc.get("correction_note"):
        inc["reason"] = inc["correction_note"] + " " + inc["reason"]
    inc["priority"] = "high" if alert_worthy(inc, cfg) else "low"
    path = patterns.new_heat_path(inc, cfg)
    if path and not (inc.get("facility") and inc["facility"].get("km", 99) <= float(cfg["alerts"]["near_facility_km"])):
        inc["new_heat"] = True       # said in the post and in the app's reasons
        inc["new_heat_path"] = path  # which road: the words of the post differ
    else:
        inc.pop("new_heat", None)
        inc.pop("new_heat_path", None)
    inc["start_text"] = local_text(parse_time(inc["first"]), cfg)
    inc["last_text"] = local_text(parse_time(inc["last"]), cfg)
    inc["sources_text"] = "، ".join(sorted({FAMILY_AR.get(f, f) for f in inc["families"]}))
    assess.assess(inc, cfg)   # the confidence number, its reasons, the kind of event, who saw it
    if inc["priority"] != "high" and sign_worthy(inc, cfg):
        inc["priority"] = "high"
    return inc


def sign_worthy(inc, cfg):
    """A confirmed fire on land in the Gulf states that carries a sign worth attention («نقطة نادراً
    ما تشتعل» at a site, or «بدأت فجأة وبقوة») is news, wherever it is (the owner's decision of 24 Nov
    2026). Over 15-24 Nov the plain rules left out five such fires: Bu Hasa (52 MW), a sudden 22 MW
    start in Saudi Arabia, beside Kuwait's GC-17 (13 MW), in Kuwait (12 MW) and near the Wasit power
    plant (9 MW). The sign's own floor is the strength (5 MW for a rare
    spot, 20 MW in the first half hour for a sudden start); no other floor, so a 7 MW fire like the
    one near a Jizan power plant is not left out for being small."""
    A = cfg["alerts"]
    if not A.get("sign_alerts", True) or inc.get("verdict") != "مؤكد" or inc.get("kind") == "unusual":
        return False
    if inc.get("place") != "land" or inc.get("recovered_historical"):
        return False
    country = inc.get("country") or ""
    if not any(c and c in country for c in A.get("new_heat_countries") or []):
        return False
    warn = {w.get("key") for w in ((inc.get("signals") or {}).get("warn") or [])}
    if not warn & {"odd_spot", "sudden"}:
        return False
    if A.get("solar_glint_stop", True) and patterns.solar_glint(inc, cfg):
        return False
    return float(inc.get("max_frp") or 0) >= float(A.get("sign_min_mw", 5))


def links(lat, lon, sea, nasa_later=False):
    """`nasa_later`: NASA's own sightings came from NOAA's files, which NASA's map shows about three
    hours later (a reader opening it at once would see nothing there yet)."""
    out = {"الخريطة": f"https://www.google.com/maps?q={lat:.5f},{lon:.5f}&t=k"}
    if sea:
        out["السفن"] = f"https://www.marinetraffic.com/en/ais/home/centerx:{lon:.3f}/centery:{lat:.3f}/zoom:11"
    out["ناسا (تظهر بعد نحو 3 ساعات)" if nasa_later else "ناسا"] = \
        f"https://firms.modaps.eosdis.nasa.gov/map/#d:24hrs;@{lon:.3f},{lat:.3f},11.0z"
    return out


_LATIN = re.compile(r"[A-Za-z][A-Za-z0-9.'&/\- ]*[A-Za-z0-9.]|[A-Za-z]")


def bidi_safe(text):
    """Keep Latin names (OpenStreetMap names) whole inside Arabic lines: each Latin run is set
    apart (FSI ... PDI) and followed by a right-to-left mark, so brackets and numbers around it
    stay in place in every Telegram app."""
    return _LATIN.sub(lambda m: "\u2068" + m.group(0) + "\u2069\u200f", str(text or ""))


SOURCE_TG = {"viirs": "ناسا", "modis": "ناسا", "landsat": "لاندسات", "mtg": "ميتيوسات الأوروبي",
             "msg_iodc": "ميتيوسات الأوروبي"}


def app_link(cfg, inc):
    """Opens the app straight on this incident (the query survives every Telegram app)."""
    base = cfg["app_url"].split("#")[0].split("?")[0]
    return f"{base}?e={inc['id']}#{inc['id']}"


def video_note(inc):
    """What to expect when the alert goes out without its clip. A fire NASA alone saw is too
    small for the European pictures the clip is made of: a video is not promised for it."""
    if not inc.get("geo_slots") and inc.get("polar"):
        return "🎞 لا يُتوقع فيديو: الحريق لم يظهر في صور القمر الأوروبي التي يُصنع منها. إن ظهر لاحقاً يُرسل هنا."
    # a promise only as far as it can be kept: some events never show clearly enough for a video
    # (the Taqah speck of 16 Nov 2026 was promised one that could not come)
    return "🎞 يُرسل الفيديو هنا إن ظهر الحدث بوضوح في الصور."


def mw_ar(v):
    return (f"{v:.1f}" if v < 10 else f"{v:.0f}") + " MW"


def new_heat_note(inc):
    """Why a fire far from every mapped facility is posted: what is known, and nothing more."""
    if not inc.get("new_heat"):
        return ""
    try:
        record = patterns.longterm_words(inc["lat"], inc["lon"])
    except Exception:  # noqa: BLE001 - a line of context must never stop a post
        record = ""
    record = f" {record}." if record else ""
    field = inc.get("field")
    if inc.get("new_heat_path") == "b":
        text = (f"🗺 لا منشأة كبيرة في الخريطة هنا. " if field else "🗺 لا منشأة مسجّلة في الخريطة هنا. ") \
            + f"{patterns.quiet_words(inc)}."
        if patterns.PA_OIL_GAS in patterns._tags(inc):
            text += " تصنّف NOAA هذه النقطة موقع نفط وغاز."
        return text + record + " " + patterns.NO_CAUSE + "."
    if field:   # the open map knows what is there: said in its own line (field_line)
        return "🗺 لا منشأة كبيرة في الخريطة هنا، ولم تُرصد حرارة في هذا المكان ولا حوله خلال شهر." + record
    return ("🗺 لا منشأة مسجّلة في الخريطة هنا، ولم تُرصد حرارة في هذا المكان ولا حوله خلال شهر. "
            "قد يكون موقعاً غير مرسوم (محطة ضخ، بئر، خط أنابيب)." + record)


def surge_note(inc):
    """A plant whose usual flare burns harder than its own record: say what that can and cannot
    mean. Pictures from space do not tell operational flaring from a fire, so neither is claimed."""
    if inc.get("kind") != "unusual":
        return ""
    def number(key):
        try:
            return float(inc.get(key)) if inc.get(key) else None
        except (TypeError, ValueError):
            return None
    habit, record = number("site_habit"), number("site_record")
    if habit:
        seen = f"شعلة هذا الموقع معتادة، وشدتها الآن أعلى بكثير مما اعتاد بلوغه خلال شهر (نحو {mw_ar(habit)})."
    elif record:
        seen = f"شعلة هذا الموقع معتادة، وشدتها الآن أعلى مما سُجّل فيه خلال شهر (السابق {mw_ar(record)})."
    else:
        seen = "شعلة هذا الموقع معتادة، وشدتها الآن أعلى من عادتها بكثير."
    return f"🏭 {seen} قد يكون حرق غاز تشغيلياً أو حريقاً؛ صور الأقمار لا تفرّق بينهما."


def _strength_lines(inc, cfg, intensity=False, with_size=False, with_date=False):
    peak, latest = peak_reading(inc), latest_reading(inc)
    when, mw = peak if peak is not None else (None, None)
    try:
        stored = float(inc.get("max_frp"))
        if math.isfinite(stored) and stored >= 0 and (mw is None or stored > mw):
            when, mw = None, stored
    except (TypeError, ValueError, OverflowError):
        pass
    if mw is None:
        return []
    text = f"🔥 <b>أعلى شدة مرصودة:</b> {mw_ar(mw)}"
    if when:
        text += " · " + local_text(parse_time(when), cfg, with_date=with_date)
    if with_size and inc.get("size"):
        text += f" · {inc['size']}"
    lines = [text]
    if intensity:
        try:
            previous = float(inc.get("alerted_max_frp"))
            if math.isfinite(previous) and 0 <= previous < mw:
                lines.append(f"📈 <b>منذ آخر تنبيه:</b> من {mw_ar(previous)} إلى {mw_ar(mw)}")
        except (TypeError, ValueError, OverflowError):
            pass
    if latest is not None and latest[1] != mw:
        lines.append(f"🌡 <b>آخر قراءة:</b> {mw_ar(latest[1])} · "
                     + local_text(parse_time(latest[0]), cfg, with_date=with_date))
    return lines


# The heat's pattern and the first sign worth attention, in the post (official since 22 Nov 2026,
# the owner's choice). They say what the pictures show, never a cause, and never decide a post.
POSTED_PATTERNS = ("new_sustained", "surge", "wide")


def pattern_lines(inc):
    out = []
    if inc.get("place") == "sea":                    # platforms out at sea the open map does not hold
        from . import patterns
        try:
            words = patterns.platform_words(patterns.platform_area(inc["lat"], inc["lon"]))
        except Exception:  # noqa: BLE001 - a line of context must never stop a post
            words = ""
        if words:
            out.append(esc(words))
    pat = inc.get("pattern") or {}
    label = pat.get("label") if pat.get("key") in POSTED_PATTERNS else None
    if pat.get("key") == "surge" and inc.get("kind") == "unusual":
        label = None                     # «حرارة غير معتادة» in the headline already says it
    if label and label not in (inc.get("headline") or ""):
        out.append(f"📈 <b>النمط:</b> {esc(label)}" + (" · عدة مواقع في وقت متقارب" if pat.get("also") else ""))
    warn = [w.get("text") for w in ((inc.get("signals") or {}).get("warn") or []) if w.get("text")]
    if warn:
        more = len(warn) - 1
        out.append(f"⚠️ <b>علامة تستحق الانتباه:</b> {esc(bidi_safe(warn[0]))}"
                   + (f" (و{more} {'أخرى' if more == 1 else 'غيرها'} في التطبيق)" if more else ""))
    return out


def alert_message(inc, cfg, update=False, threaded=False, intensity=False, video_update=False, delayed=False):
    """The channel post: a bold headline, one fact per line with a label, the coordinates to copy
    and the links on their own lines. Only a confirmed fire is called "مؤكد"; other grades are not
    named. An update that is sent as a reply to the first post only says what changed."""
    sure = inc["verdict"] == "مؤكد"
    lt = cfg["local_time"]
    off = dt.timedelta(hours=float(lt["offset_hours"]))
    start = parse_time(inc["first"]) + off
    now_local = parse_time(inc["last"]) + off
    when = f"{start:%H:%M} بتوقيت {lt['name']}" + ("" if start.date() == now_local.date() else f" · {start:%Y/%m/%d}")
    lines = []
    if update:
        newly_confirmed = sure and inc.get("alerted_verdict") != "مؤكد" and not video_update and not delayed
        # heat that was posted as heat (a plant's surge, new sustained heat, heat at a platform) stays
        # heat in its updates: «مؤكد» says the heat is certain, not that it is a fire (Shaybah, 25 Nov 2026)
        heat = inc.get("kind") == "unusual" or str(inc.get("headline") or "").startswith("حرارة")
        it, sure_now, grew = (("الحرارة", "الحرارة مؤكدة الآن", "وارتفعت شدتها") if heat
                              else ("الحريق", "الحريق مؤكد الآن", "وارتفعت شدته"))
        if delayed:
            title = f"فيديو محدث لقياسات سابقة {'للحرارة' if heat else 'للحريق'}" if video_update \
                else f"تحديث متأخر لقياسات {it}"
            lines.append(f"🔄 <b>{title}</b>")
        elif video_update:
            lines.append(f"🔄 <b>فيديو محدث {'للحرارة' if heat else 'للحريق'}</b>")
        elif intensity:
            title = f"تحديث: {sure_now} {grew}" if newly_confirmed else f"تحديث: ارتفاع شدة {it}"
            lines.append(f"🔄 <b>{title}</b>")
        else:
            lines.append(f"🔄 <b>تحديث: {sure_now}</b>" if newly_confirmed else "🔄 <b>تحديث</b>")
        if not threaded:
            lines.append(f"<b>{esc(bidi_safe(inc['headline']))}</b>")
        if newly_confirmed:
            lines.append(f"✅ {esc(bidi_safe(inc['reason']))}")
        lines.extend(_strength_lines(inc, cfg, intensity=intensity, with_date=delayed))
        lines.append(f"🕒 <b>آخر رصد:</b> {local_text(parse_time(inc['last']), cfg, with_date=delayed)}")
        if delayed:
            lines.append("القياسات المذكورة سابقة وليست رصداً جديداً الآن")
        if not threaded:
            lines.append(f"<code>{inc['lat']:.4f}, {inc['lon']:.4f}</code>")
        if cfg.get("app_url"):
            lines.append(f'<a href="{app_link(cfg, inc)}">فتح الحدث في التطبيق</a>')
        return "\n".join(lines)
    lines.append(f"{'🔴' if sure else '🟠'} <b>{esc(bidi_safe(inc['headline']))}</b>")
    if sure:
        lines.append(f"✅ <b>مؤكد</b> · {esc(bidi_safe(inc['reason']))}")
    note = surge_note(inc) or new_heat_note(inc)
    if note:
        lines.append(note)
    confidence = assess.confidence_line(inc)
    if confidence:
        lines.append(f"🎯 <b>{esc(inc.get('confidence_label') or 'الثقة')}:</b> {esc(bidi_safe(confidence))}")
        reason = assess.main_reason(inc)
        if reason and not sure and inc.get("kind") != "unusual":   # a confirmed fire already says why
            lines.append(f"🔎 {esc(bidi_safe(reason))}")
    lines.extend(pattern_lines(inc))
    lines.append("")
    lines.append(f"📍 <b>المكان:</b> {esc(bidi_safe(inc['where']))}")
    # The first sighting in Rasad's record, not when the heat began: the official lists and NASA's
    # passes can come hours after the heat shows in the pictures (HGOSP 3, 29 Nov 2026: posted as
    # «البداية: 12:30» for heat seen since 05:40; northern Ghawar, 1 Dec 2026: 23:30 for heat seen at 22:50).
    lines.append(f"🕒 <b>أول رصد:</b> {when}")
    lines.extend(_strength_lines(inc, cfg, with_size=True))
    f = inc.get("facility")
    if f:
        lines.append(f"🏭 <b>أقرب منشأة:</b> {esc(bidi_safe(f.get('label') or f['cat']))} · على بعد {f['km']:.0f} كم")
    else:
        lines.append(f"🏭 <b>أقرب منشأة:</b> لا منشأة طاقة ضمن {cfg['geodata']['facility_max_km']} كم")
    if inc.get("field") and inc.get("place") != "sea" and (not f or float(f.get("km") or 0) > 3.0):
        lines.append(f"🛢 <b>في الخريطة المفتوحة:</b> {esc(patterns.field_words(inc['field']))}")
    names = []
    for fam in inc["families"]:
        n = SOURCE_TG.get(fam, FAMILY_AR.get(fam, fam))
        if n not in names:
            names.append(n)
    if names:
        lines.append(f"🛰 <b>رصدته:</b> {' و'.join(names)}")
    nc = inc.get("near_confirmed")
    if inc.get("near_posted"):     # a posted fire at sea close by, still burning or lately seen
        lines.append(near_posted_line(inc["near_posted"], cfg))
    elif nc and not sure:
        lines.append(f"📌 قبل {hours_ar(nc['hours'])} رُصد حريق مؤكد في البحر على بعد {nc['km']:.0f} كم")
    lines.append("")
    lines.append(f"<code>{inc['lat']:.4f}, {inc['lon']:.4f}</code>")
    viirs = [p for p in inc.get("polar") or [] if p.get("family") == "viirs"]
    lk = links(inc["lat"], inc["lon"], inc["place"] in ("sea", "coast"),
               nasa_later=bool(viirs) and all(p.get("via") == "noaa" for p in inc.get("polar") or []))
    lines.append(" | ".join(f'<a href="{u}">{k}</a>' for k, u in lk.items()))
    if cfg.get("app_url"):
        lines.append(f'📲 <a href="{app_link(cfg, inc)}">فتح الحدث في التطبيق</a>')
    return "\n".join(lines)
