// Rasad «قبل وبعد»: the satellite-picture browser of the app. Any place the user picks (a tap on the
// map, an area drawn on it, the map as it is on screen, a name, an incident) is shown in the free
// Sentinel-2 and Landsat pictures: one date or two, with a divider to drag, a blink, or side by
// side; in natural colour, three infrared combinations, or as an index (NBR, NDVI); with a layer of
// what changed, a layer of likely burnt ground (dNBR) with the area of each class, flames at the
// moment of the picture, a point inspector, distance and area measures, and a report to save or
// print. The pictures are read in the phone itself by imagery.js; this file is the screen.
// It uses the app's own helpers from index.html (S, setRoute, toast, copy, bidi, presentPicture) and
// brings its own styles (a <style id="ba-style"> added once by BA.init).
//
// Routes:  #ba  choose a place · #ba:i:<incident id>[,options]
//          #ba:<lat>,<lon>,<half km>[,<before>,<after>][,options][;name]
//          options: s=single|blink|side (how it is shown), c=swir|veg|fire|nbr|ndvi (the bands),
//                   o=change|burn (the layer on top). A link without them opens as it always did.
(function (root) {
"use strict";
const I = root.RasadImagery || (typeof require === "function" ? require("./imagery.js") : null);
const BA = {available: !!I};
root.BA = BA;
if (typeof module === "object" && module.exports) module.exports = BA;
if (!I) return;

const DAY = 864e5;
const SIZES = [1, 2, 3, 5, 10, 20, 40];         // half the box, km (the box is twice as wide)
const LOOK_BACK = 120 * DAY;
const SHOWS = ["single", "split", "blink", "side"];
const COMBOS = ["color", "swir", "veg", "fire", "nbr", "ndvi"];
const LAYERS = ["change", "burn"];
const KEYS = {places: "firms-places", recent: "firms-places-recent", lite: "firms-ba-lite", enhance: "firms-ba-enhance",
  ticks: "firms-ba-ticks", mark: "firms-ba-mark", film: "firms-ba-film"};
// the colours a mark can take (a thin rectangle or an arrow drawn on the pictures)
const MARK_COLORS = ["#ff3b30", "#ffd60a", "#40d6ec", "#3ddc97", "#ff7a1a", "#ffffff"];
const store = {
  get(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* private mode: not kept */ } },
};
const el = s => document.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"}[c]));
const num = (v, d = 0) => Number(v).toLocaleString("en-US", {maximumFractionDigits: d, minimumFractionDigits: d});
// Latin names kept whole inside Arabic lines (the app's own helper where there is one)
const ltr = s => typeof bidi === "function" ? bidi(s) : esc(s);

/* ------------------------------------------------------------------ plain helpers (tested in Node) */
// "26.23, 50.83", "26.23 50.83", Arabic digits, or a maps link holding @lat,lon / q=lat,lon
function parsePlace(text) {
  const s = String(text || "").replace(/[٠-٩]/g, d => "٠١٢٣٤٥٦٧٨٩".indexOf(d)).replace(/[،؛]/g, ",").replace(/٫/g, ".").trim();
  const N = "(-?\\d{1,3}(?:\\.\\d+)?)";
  const m = new RegExp("^" + N + "\\s*°?\\s*[,\\s]\\s*" + N + "\\s*°?$").exec(s)
    || new RegExp("[@=]" + N + "(?:,|%2C)\\s*" + N).exec(s);
  if (!m) return null;
  const lat = +m[1], lon = +m[2];
  return Math.abs(lat) <= 75 && Math.abs(lon) <= 180 ? {lat, lon} : null;
}
// how it is shown, which bands, which layer: only what the link says (a link without them is as it was)
function readOptions(tokens, into) {
  for (const t of tokens) {
    const m = /^([a-z])=([a-z]+)$/.exec(t || "");
    if (!m) continue;
    if (m[1] === "s" && SHOWS.includes(m[2])) into.show = m[2];
    else if (m[1] === "c" && COMBOS.includes(m[2])) into.combo = m[2];
    else if (m[1] === "o" && LAYERS.includes(m[2])) into.layer = m[2];
  }
  return into;
}
function parseRoute(h) {
  if (h === "ba") return {view: "chooser"};
  if (!String(h).startsWith("ba:")) return null;
  const rest = h.slice(3);
  if (rest.startsWith("i:")) {
    const parts = rest.slice(2).split(","), options = [];
    while (parts.length > 1 && /^[a-z]=[a-z]+$/.test(parts[parts.length - 1])) options.push(parts.pop());
    return readOptions(options, {view: "incident", id: parts.join(",")});
  }
  const cut = rest.indexOf(";"), p = (cut < 0 ? rest : rest.slice(0, cut)).split(",");
  const lat = parseFloat(p[0]), lon = parseFloat(p[1]);
  if (p.length < 2 || !isFinite(lat) || !isFinite(lon) || Math.abs(lat) > 75 || Math.abs(lon) > 180) return {view: "chooser"};
  const day = t => /^\d{8}$/.test(t || "") ? `${t.slice(0, 4)}-${t.slice(4, 6)}-${t.slice(6)}` : null;
  return readOptions(p.slice(3), {view: "viewer", lat, lon, half: SIZES.includes(+p[2]) ? +p[2] : 2, before: day(p[3]), after: day(p[4]),
    name: cut < 0 ? "" : rest.slice(cut + 1)});
}
function routeOf(v) {
  const c = d => d ? d.replace(/-/g, "") : "";
  const options = [v.show && v.show !== "split" && SHOWS.includes(v.show) ? "s=" + v.show : "",
    v.combo && v.combo !== "color" && COMBOS.includes(v.combo) ? "c=" + v.combo : "",
    LAYERS.includes(v.layer) ? "o=" + v.layer : ""].filter(Boolean);
  let s;
  if (v.id != null) s = "ba:i:" + v.id;
  else {
    s = `ba:${(+v.lat).toFixed(5)},${(+v.lon).toFixed(5)},${v.half}`;
    if (v.before || v.after) s += `,${c(v.before)},${c(v.after)}`;
  }
  if (options.length) s += "," + options.join(",");
  return v.name && v.id == null ? s + ";" + v.name : s;
}
const dateAr = t => new Date(t).toLocaleDateString("ar-IQ-u-nu-latn", {timeZone: "Asia/Baghdad", day: "numeric", month: "long", year: "numeric"});
// the film's own labels are in English (the owner's choice, 24 Nov 2026): «BEFORE · 20 NOV 2026»
const dateEn = t => new Date(t).toLocaleDateString("en-GB", {timeZone: "Asia/Baghdad", day: "numeric", month: "short", year: "numeric"}).toUpperCase();
// a day as the owner writes it in a film: digits, Baghdad's day (10/12/2026)
const dateNum = t => { const d = new Date(Date.parse(new Date(t).toISOString()) + 3 * 3600e3); return `${d.getUTCDate()}/${d.getUTCMonth() + 1}/${d.getUTCFullYear()}`; };
// The tiles of the map's high-detail picture (Esri World Imagery, the app's «تفاصيل عالية الدقة») that
// cover a picture grid, or the part `win` of it (fractions of the grid: left, top, right, bottom): the
// finest zoom with at most `most` tiles a side, never past 19. The grid lies in the web map's own
// projection, so the tiles fit it exactly. gx/gy: the part's edges in tile pixels.
// `need`: the pixels across the part in the film (1920 for the square and the wide one): when the usual
// tiles would be enlarged more than a third for it, one zoom closer, if that stays under 16 tiles a side.
function refTiles(grid, most = 9, zMax = 19, win = [0, 0, 1, 1], need = 0) {
  const W = 2 * Math.PI * 6378137, n = grid.size;
  const x0 = grid.mx0 + win[0] * n * grid.step, x1 = grid.mx0 + win[2] * n * grid.step;
  const y1 = grid.my0 - win[1] * n * grid.step, y0 = grid.my0 - win[3] * n * grid.step;
  const at = z => {
    const k = 256 * 2 ** z / W, gx0 = (x0 + W / 2) * k, gx1 = (x1 + W / 2) * k, gy0 = (W / 2 - y1) * k, gy1 = (W / 2 - y0) * k;
    const tx0 = Math.floor(gx0 / 256), tx1 = Math.floor((gx1 - 1e-6) / 256), ty0 = Math.floor(gy0 / 256), ty1 = Math.floor((gy1 - 1e-6) / 256);
    return {z, tx0, tx1, ty0, ty1, gx0, gx1, gy0, gy1, win};
  };
  for (let z = zMax; z >= 3; z--) {
    const t = at(z);
    if (t.tx1 - t.tx0 >= most || t.ty1 - t.ty0 >= most) continue;
    if (need && z < zMax && Math.max(t.gx1 - t.gx0, t.gy1 - t.gy0) * 4 / 3 < need) {
      const c = at(z + 1);
      if (c.tx1 - c.tx0 < 16 && c.ty1 - c.ty0 < 16) return c;
    }
    return t;
  }
  return null;
}
// the part of the area the screen shows, as fractions of the grid (the films frame the pictures as the
// screen does, so a view zoomed in on one building gets the map's closer picture of that part only)
function viewWindow(v) {
  const half = 0.5 / Math.max(1, v.zoom || 1), cx = v.cx == null ? 0.5 : v.cx, cy = v.cy == null ? 0.5 : v.cy;
  const w = [Math.max(0, cx - half), Math.max(0, cy - half), Math.min(1, cx + half), Math.min(1, cy + half)];
  return w[2] > w[0] && w[3] > w[1] ? w : [0, 0, 1, 1];
}
// words cut into lines no wider than `width` on a canvas; a typed line break starts a new paragraph
function wrapWords(g, text, width) {
  const out = [];
  String(text || "").split(/\n+/).map(t => t.trim()).filter(Boolean).forEach((para, i) => {
    let line = "";
    for (const word of para.split(" ").filter(Boolean)) {
      const next = line ? line + " " + word : word;
      if (line && g.measureText(next).width > width) { out.push({text: line, para: i}); line = word; } else line = next;
    }
    if (line) out.push({text: line, para: i});
  });
  return out;
}
// A light unsharp mask on a picture before it is enlarged for the film and the photo: the edges of
// buildings, roads and burn scars come out crisper. It adds no detail the 10 m pixels do not hold.
function sharpened(src, amount = 0.6) {
  try {
    const w = src.width, h = src.height, c = document.createElement("canvas");
    c.width = w; c.height = h;
    const g = c.getContext("2d");
    g.drawImage(src, 0, 0);
    const img = g.getImageData(0, 0, w, h), d = img.data, o = new Uint8ClampedArray(d);
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = (y * w + x) * 4;
      for (let k = 0; k < 3; k++) {
        const blur = (o[i + k - 4] + o[i + k + 4] + o[i + k - 4 * w] + o[i + k + 4 * w] + 4 * o[i + k]) / 8;
        d[i + k] = o[i + k] + amount * (o[i + k] - blur);
      }
    }
    g.putImageData(img, 0, 0);
    return c;
  } catch (e) { return src; }         // no pixel access (an old browser): the picture as it is
}
const timeAr = t => new Date(t).toLocaleTimeString("en-GB", {timeZone: "Asia/Baghdad", hour: "2-digit", minute: "2-digit"});
const timeUTC = t => new Date(t).toISOString().slice(11, 16);
// the day, the month and the year of a pass in Baghdad, apart (for the date strip)
function dayParts(t) {
  const parts = new Intl.DateTimeFormat("ar-IQ-u-nu-latn", {timeZone: "Asia/Baghdad", day: "numeric", month: "long", year: "numeric"}).formatToParts(new Date(t));
  const get = type => (parts.find(p => p.type === type) || {value: ""}).value;
  return {day: get("day"), month: get("month"), year: get("year")};
}
function skyText(p) {
  if (p.failed) return "تعذّر فحصها";
  if (!p.sky) return "تُفحص…";
  if (I.isClear(p)) return "صافية";
  const cloud = Math.round((p.sky.cloud + p.sky.shadow + p.sky.cirrus * 0.5) * 100), out = [];
  if (p.cover < 0.985 || p.sky.nodata > 0.02) out.push("تغطي جزءاً من المربع");
  if (cloud >= 1) out.push(`غيوم ${cloud}%`);
  return out.join(" · ") || "صافية تقريباً";
}
// how much of the box a pass shows, in per cent (cloud, its shadow, half of thin cirrus and what the pass does not cover are out)
const clearPct = p => p && p.sky ? Math.max(0, Math.min(100, Math.round((1 - p.sky.hidden) * 100))) : null;
// 0 clear, 1 partly, 2 cloudy, 3 not checked yet, 4 could not be checked
const gradeOf = p => p.failed ? 4 : I.grade(p);
function areaText(ha) {
  if (!(ha > 0)) return "0 م²";
  if (ha < 1) return `${num(Math.max(100, Math.round(ha * 100) * 100))} م²`;
  return ha < 100 ? `${num(ha, 1)} هكتار` : `${num(ha / 100, 2)} كم²`;
}
// The first pass in order of preference that shows the ground. Not settled while a nearer pass is
// still being checked (it could be the clear one).
function settle(list) {
  const near = list.slice(0, 14);
  for (const p of near) {
    if (!p.sky && !p.failed) return {pass: null, done: false};
    if (p.sky && I.isClear(p)) return {pass: p, done: true};
  }
  return {pass: near.find(p => p.sky && I.grade(p) === 1) || null, done: true};
}
// Sentinel-2 (10 m) for the default pictures; Landsat (30 m) only where there is nothing else
const sharpest = all => { const sharp = all.filter(p => p.sensor !== "landsat"); return sharp.length ? sharp : all; };
// The default pair while the passes are being checked one by one (`passes` newest first).
function choose(all, event) {
  const passes = sharpest(all);
  if (event && event.start) {
    const s = Date.parse(event.start), e = Date.parse(event.end || event.start);
    const after = settle(passes.filter(p => p.time > e).reverse()), older = passes.filter(p => p.time < s);
    return {before: after.done ? sameTrack(older, settle(older), after.pass) : settle(older), after};
  }
  const after = settle(passes);
  if (!(after.done && after.pass)) return {before: {pass: null, done: after.done}, after};
  const older = passes.filter(p => p.time < after.pass.time - 36e5);
  return {before: sameTrack(older, settle(older), after.pass), after};
}
// «قبل» from the same track of the satellite as «بعد»: when the nearest clear pass was taken from
// the track beside it (towers lean the other way, shadows fall differently: tens of hectares of
// "change" that never happened), a clear pass of the same track at most twelve days older takes its
// place (the engine's sameView). Not settled while such a pass is still being checked.
function sameTrack(list, first, other) {
  if (!first.done || !first.pass || !other || I.sameView(first.pass, other)) return first;
  for (const p of list) {
    if (p.time >= first.pass.time || first.pass.time - p.time > I.SAME_VIEW_REACH || !I.sameView(p, other)) continue;
    if (!p.sky && !p.failed) return {pass: null, done: false};
    if (p.sky && I.isClear(p)) return {pass: p, done: true};
  }
  return first;
}
// the order in which passes are checked: nearest to the event first, else newest first
function checkOrder(passes, event) {
  const coarse = p => p.sensor === "landsat" ? 1 : 0;              // the default pair's candidates first
  if (!event || !event.start) return passes.slice().sort((a, b) => coarse(a) - coarse(b));
  const mid = (Date.parse(event.start) + Date.parse(event.end || event.start)) / 2;
  return passes.slice().sort((a, b) => coarse(a) - coarse(b) || Math.abs(a.time - mid) - Math.abs(b.time - mid));
}
const sensorText = p => p.sensor === "landsat" ? " · Landsat 30 م" : "";
// "Sentinel-2B", "Landsat 9": the satellite of a pass by its name; "S2B", "L9" for a small chip
function satName(p) {
  const s = String(p && p.platform || "");
  let m = /^sentinel-?(\d)([a-z])$/i.exec(s);
  if (m) return `Sentinel-${m[1]}${m[2].toUpperCase()}`;
  m = /^landsat-?(\d+)$/i.exec(s);
  if (m) return "Landsat " + m[1];
  return p && p.sensor === "landsat" ? "Landsat" : "Sentinel-2";
}
const satShort = p => satName(p).replace(/^Sentinel-/, "S").replace(/^Landsat ?/, "L");
// which of the hot points in the later picture were already there before (a gas flare, most likely)
function splitHot(after, before) {
  let old = 0;
  for (const h of after) {
    const near = before.some(b => {
      const dy = (h.lat - b.lat) * 111320, dx = (h.lon - b.lon) * 111320 * Math.cos(h.lat * Math.PI / 180);
      return Math.hypot(dx, dy) < 250;
    });
    if (near) { old++; h.old = true; } else h.old = false;
  }
  return {fresh: after.length - old, old};
}
function scaleBar(metresPerPx, maxPx) {
  const steps = [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000];
  let m = steps[0];
  for (const s of steps) if (s / metresPerPx <= maxPx) m = s;
  return {metres: m, px: m / metresPerPx, label: m >= 1000 ? `${m / 1000} كم` : `${m} م`};
}
// The stretches of time to list passes for: around the event, around the dates of a link, or the
// last four months. Overlapping stretches are joined; nothing reaches into the future.
function windowsFor(now, event, want) {
  const out = [];
  if (event && event.start) out.push([Date.parse(event.start) - 75 * DAY, Date.parse(event.end || event.start) + 75 * DAY]);
  for (const d of [want && want.before, want && want.after]) if (d) out.push([Date.parse(d) - 30 * DAY, Date.parse(d) + 31 * DAY]);
  if (!out.length) out.push([now - LOOK_BACK, now]);
  return joinWindows(out, now);
}
function joinWindows(list, now) {
  const sorted = list.map(([a, b]) => [a, Math.min(b, now)]).filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0]), out = [];
  for (const w of sorted) {
    const last = out[out.length - 1];
    if (last && w[0] <= last[1] + DAY) last[1] = Math.max(last[1], w[1]); else out.push(w.slice());
  }
  return out;
}
// an event known only by its day (Baghdad time): passes on that day count as neither before nor after
function eventOfDay(day) {
  const start = Date.parse(day + "T00:00:00+03:00");
  return isFinite(start) ? {start: new Date(start).toISOString(), end: new Date(start + DAY).toISOString(), day} : null;
}
function distanceText(m) { return m < 1000 ? `${num(Math.round(m))} م` : `${num(m / 1000, 2)} كم`; }

/* ---------- the box: from a tap, a drawn rectangle or the map as it is on screen ---------- */
const KM_LAT = 110.574;                                            // kilometres in one degree of latitude
const kmLon = lat => 111.32 * Math.cos(lat * Math.PI / 180);       // and of longitude, at this latitude
const kmText = km => num(km, km < 10 ? 1 : 0);
// A picture never holds more than 800 x 800 points (400 x 400 for a wide box with «توفير البيانات»):
// a wider box is read from the files' coarser overviews, so each point is more ground.
const pointsOf = (half, lite) => lite && half >= 10 ? 400 : 800;
const pixelOf = (half, lite) => Math.max(10, 2000 * half / pointsOf(half, lite));     // metres of ground in one point of the picture
const metresText = m => `${num(m, m % 1 ? 1 : 0)} م`;
// The engine reads square boxes of fixed sizes: a drawn rectangle becomes the smallest of them that
// holds it (centred on it). `cut` says the rectangle is wider than the widest box.
function boxOfRect(r) {
  const lat = (r.south + r.north) / 2, lon = (r.west + r.east) / 2;
  const hKm = Math.abs(r.north - r.south) * KM_LAT, wKm = Math.abs(r.east - r.west) * kmLon(lat), need = Math.max(wKm, hKm);
  const half = SIZES.find(h => 2 * h >= need * 0.97) || SIZES[SIZES.length - 1];
  return {lat, lon, wKm, hKm, half, sideKm: 2 * half, cut: need * 0.97 > 2 * half};
}
// «صوّر ما أراه»: the size nearest to what the map shows (a square of the same area), around its
// centre. `far` says the map is zoomed out so much that even the widest box is a small part of it.
function boxOfView(r) {
  const lat = (r.south + r.north) / 2, lon = (r.west + r.east) / 2;
  const hKm = Math.abs(r.north - r.south) * KM_LAT, wKm = Math.abs(r.east - r.west) * kmLon(lat), side = Math.sqrt(wKm * hKm);
  let half = SIZES[0];
  for (const h of SIZES) if (Math.abs(Math.log(2 * h / side)) < Math.abs(Math.log(2 * half / side))) half = h;
  return {lat, lon, wKm, hKm, half, sideKm: 2 * half, far: side > 5 * SIZES[SIZES.length - 1]};
}
// the corners of the square box around a place, as the engine's grid lays it (for drawing it on the map)
function squareOf(lat, lon, half) {
  return {south: lat - half / KM_LAT, north: lat + half / KM_LAT, west: lon - half / kmLon(lat), east: lon + half / kmLon(lat)};
}
const boxText = b => `${kmText(b.wKm)} × ${kmText(b.hKm)} كم ← مربع ${b.sideKm} × ${b.sideKm} كم`;
// wide boxes open on one picture (two dates of 80 km are a lot to load); the rest on the comparison
const showFor = half => half >= 20 ? "single" : "split";

/* ---------- the dates: a strip of all passes, and the quick choices ---------- */
// One chip per pass, newest first, Sentinel-2 and Landsat together. `year` is set where the year
// changes (the strip then says so); `mark` says which side the pass is chosen for.
function stripOf(passes, chosen = {}) {
  let year = "";
  return passes.slice().sort((a, b) => b.time - a.time).map(p => {
    const d = dayParts(p.time), g = gradeOf(p);
    const chip = {pass: p, key: p.key, day: d.day, month: d.month, year: d.year !== year ? d.year : "", sat: satShort(p), name: satName(p),
      metres: p.sensor === "landsat" ? 30 : 10, grade: g, dim: g === 2 || g === 4,
      mark: p === chosen.before ? "before" : p === chosen.after ? "after" : "",
      title: `${dateAr(p.time)} · ${timeAr(p.time)} · ${skyText(p)} · ${satName(p)}`};
    year = d.year;
    return chip;
  });
}
// «أحدث صورة صافية»: the newest pass that shows the whole box (a sharp one, where there is one)
function latestClear(passes) {
  const clear = list => list.slice().sort((a, b) => b.time - a.time).find(p => p.sky && I.isClear(p));
  return clear(sharpest(passes)) || clear(passes) || null;
}
// of the passes already checked (newest first): the first clear one, else the first that is partly clear
const newestGood = list => list.find(p => p.sky && I.isClear(p)) || list.find(p => p.sky && I.grade(p) === 1) || null;
// the pass to show beside one already chosen: the clear pass before it (or after it), around the event if there is one
function partnerOf(passes, side, pass, event) {
  const list = sharpest(passes).slice().sort((a, b) => b.time - a.time), c = event && event.start ? choose(list, event) : null;
  if (side === "before") {                                   // looking for «قبل»: older than the pass in hand
    if (c && c.before.pass && c.before.pass.time < pass.time - 36e5) return c.before.pass;
    return newestGood(list.filter(p => p.time < pass.time - 36e5));
  }
  if (c && c.after.pass && c.after.pass.time > pass.time + 36e5) return c.after.pass;
  return newestGood(list.filter(p => p.time > pass.time + 36e5));
}

/* ---------- the views ---------- */
const SHOW_AR = {single: "صورة واحدة", split: "فاصل", blink: "وميض", side: "جنباً إلى جنب"};
// [name, what it shows, the legend: colour and meaning] of each band combination
const COMBO_AR = {
  color: {name: "ألوان طبيعية", note: "كما تراها العين", legend: []},
  swir: {name: "تحت الحمراء القصيرة", note: "الأرض المحترقة بنية داكنة، واللهب برتقالي لامع، والنبات أخضر",
    legend: [["#4fae58", "نبات"], ["#6b3a2a", "أرض محترقة"], ["#ff9a3c", "لهب"]]},
  veg: {name: "نبات (أحمر كاذب)", note: "النبات أحمر: كلما اشتدّ احمراره كان أكثف",
    legend: [["#d2362f", "نبات"], ["#9fb3c2", "عمران وأرض جرداء"], ["#1c2b3a", "ماء"]]},
  fire: {name: "حرائق وأثر احتراق", note: "اللهب أحمر إلى أصفر لامع ويظهر من خلال الدخان، وأثر الاحتراق بني محمر",
    legend: [["#ffcc33", "لهب"], ["#7a2f25", "أثر احتراق"], ["#4fae58", "نبات"]]},
  nbr: {name: "مؤشر الاحتراق NBR", note: "ينخفض حيث احترق النبات", ends: ["محترق أو أجرد داكن", "نبات سليم"]},
  ndvi: {name: "مؤشر النبات NDVI", note: "يرتفع مع كثافة النبات", ends: ["بلا نبات", "نبات كثيف"]},
};
const LAYER_AR = {change: "التغيّر", burn: "أثر احتراق محتمل"};
const BURN_AR = ["", "منخفض", "متوسط", "مرتفع", "شديد"];
const BAND_AR = {blue: "أزرق", green: "أخضر", red: "أحمر", nir: "تحت الحمراء القريبة", nir08: "تحت الحمراء القريبة (ضيق)",
  swir16: "تحت الحمراء القصيرة 1", swir22: "تحت الحمراء القصيرة 2"};
// ESA's scene classes in words (Landsat only tells cloud, shadow, water and clear ground apart)
const CLASS_AR = {0: "لا بيانات", 1: "بكسل معطوب", 2: "منطقة داكنة", 3: "ظل غيم أو أرض داكنة", 4: "نبات", 5: "أرض جرداء", 6: "ماء",
  7: "غير مصنّف", 8: "غيم (احتمال متوسط)", 9: "غيم", 10: "سحاب رقيق", 11: "ثلج"};
const classText = (c, pass) => c == null ? "" : pass && pass.sensor === "landsat" && c === 5 ? "أرض بلا غيم" : CLASS_AR[c] || "";
// the bands of a view under their names on the satellite: "B12 · B8A · B04"
const bandsText = (combo, scene) => I.comboNames(combo, scene).join(" · ");
// A view that one of the satellites on screen cannot show is closed, with a word why.
function comboNote(combo, passes) {
  const bad = passes.filter(Boolean).find(p => !I.comboAvailable(combo, p));
  return bad ? `غير متاحة في صور ${satName(bad)}` : "";
}
// What is loaded, and in which order, for a picture of this sharpness: first the bands on screen at
// 20 m, then the rest (for the change, the flames and the inspector), then the 10 m bands sharp.
// A picture coarser than 20 m, or with «توفير البيانات», has no third step.
function stagesFor(res, lite, combo) {
  const c = I.COMBOS[combo] || I.COMBOS.color, show = [...new Set(c.bands || c.index)], sharp = res < 20;
  const out = [{quality: sharp ? "fast" : "full", names: show, what: "show"},
    {quality: sharp ? "fast" : "full", names: I.REFLECTANCE.filter(b => !show.includes(b)), what: "rest"}];
  if (sharp && !lite) out.push({quality: "full", names: ["red", "green", "blue"].concat(show.includes("nir") ? ["nir"] : []), what: "sharp"});
  return out.filter(s => s.names.length);
}
// Where the pictures sit on the stage (w x h): one pane, or two for «جنباً إلى جنب»: beside each
// other on a wide stage («قبل» on the right, as the divider has it), one above the other on a tall one.
function panesOf(show, w, h, both) {
  if (show !== "side" || !both) return [{x: 0, y: 0, w, h, side: ""}];
  const gap = 2;
  if (w >= h * 1.4) return [{x: (w + gap) / 2, y: 0, w: (w - gap) / 2, h, side: "before"}, {x: 0, y: 0, w: (w - gap) / 2, h, side: "after"}];
  return [{x: 0, y: 0, w, h: (h - gap) / 2, side: "before"}, {x: 0, y: (h + gap) / 2, w, h: (h - gap) / 2, side: "after"}];
}
// the part of the picture a pane can show at this zoom, as shares of its width and height (a pane
// that is not square shows the picture as wide as its longer side)
const sharesOf = (pane, zoom) => ({x: pane.w / Math.max(pane.w, pane.h) / zoom, y: pane.h / Math.max(pane.w, pane.h) / zoom});
// area of a polygon and length of a path given in picture points, in square metres and metres
function polygonArea(pts, res) {
  let a = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) a += pts[j].x * pts[i].y - pts[i].x * pts[j].y;
  return Math.abs(a) / 2 * res * res;
}
function pathLength(pts, res, closed) {
  let d = 0;
  for (let i = 1; i < pts.length; i++) d += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  if (closed && pts.length > 2) d += Math.hypot(pts[0].x - pts[pts.length - 1].x, pts[0].y - pts[pts.length - 1].y);
  return d * res;
}
// The film of a comparison, as a script, in the display the user chose on the screen. At second t,
// `split` is how much shows «بعد»: the divider's place (divider), the fade from «قبل» to «بعد» (one
// picture), which of the two is on (blink); side by side shows both all along. Every film starts and
// ends on «قبل» (or holds still), so it loops without a jump.
const FILM_STEPS = {
  split: [["before", 1.4], ["sweep", 2.2], ["after", 2.2], ["back", 1.6], ["end", 0.4]],
  single: [["before", 1.6], ["sweep", 1.2], ["after", 2.6], ["back", 1.2], ["end", 0.4]],
  blink: [["before", 0.8], ["after", 0.8], ["before", 0.8], ["after", 0.8], ["before", 0.8], ["after", 0.8], ["before", 0.8], ["after", 0.8], ["end", 0.4]],
  side: [["side", 6.0]],
};
// The reference template (the owner's of 10 and 12 Dec 2026): the older high-detail picture of the
// place whole, then each chosen date over the one before (a moving divider, or a fade), oldest first;
// on the newest, if asked, a blink between it and the picture before it, then the marks draw
// themselves in and it is held. `i` says which date is on (-1: the reference). Speeds: calm, normal, fast.
const FILM_SPEED = {calm: 1.3, normal: 1, fast: 0.75};
// The blink: each picture stays on a full second (0.4 s was too quick, the owner of 12 Dec 2026),
// twice each, ending on the newest; only between two chosen dates, never between the reference and
// the one date chosen (the owner: «اذا كنت مختار تاريخ واحد يجب ان لا يبقى يبدل بين المرجعية والحديثة»).
const BLINK_STEP = 1.0;                                   // seconds a picture stays on in the blink
// With marks (the owner's «القالب يكون مثل هذا», 13 Dec 2026, after the Jeddah port film): a moment on
// the view as framed, the camera goes in to the marks on the high-detail picture («push»), they draw
// themselves there and pulse once («refmark», «refhold»), and it comes back out to the view («pull»)
// while a close-up of the marked place fades in at a corner. `o.zoomIn` is set by the film itself, only
// when going in is worth it (zoomIn in refLook); the dates follow as before. Since 2 Jan 2027 a view the
// owner had already zoomed in opens wide too (`o.wide`): the camera comes from the surroundings to the
// view as framed (`o.bare`: no marks, it stops there; `o.stay`: the marks fill the view, no way back out).
function refSteps(n, o = {}) {
  const k = FILM_SPEED[o.speed] || 1, move = o.wipe === "fade" ? "fade" : "sweep";
  const steps = o.zoomIn && o.bare ? [["ref", 0.9 * k, -1], ["push", 3.4 * k, -1], ["refhold", 1.2 * k, -1]]
    : o.zoomIn ? [["ref", (o.wide ? 0.9 : 0.6) * k, -1], ["push", 3.4 * k, -1], ["refmark", 1.0, -1], ["refhold", 1.0 * k, -1], ["pull", (o.stay ? 0.4 : 1.6) * k, -1]]
    : [["ref", 3.2 * k, -1]];
  // the marks draw themselves in as soon as the newest picture is whole (the owner, 12 Dec 2026: «المربع
  // يظهر بالاخير لماذا»); the blink comes after them, the marks on the newest's turns only
  for (let i = 0; i < n; i++) {
    steps.push([move, 1.4 * k, i]);
    if (i < n - 1) steps.push(["hold", 1.8 * k, i]);
    else if (o.blink && n > 1) steps.push(["mark", 1.0, i], ["hold", 1.2 * k, i], ["blink", 4 * BLINK_STEP * k, i], ["rest", 2.3 * k, i]);
    else steps.push(["mark", 1.0, i], ["hold", 3.5 * k, i]);
  }
  return steps;
}
function filmPlan(mode, dates = 1, o = {}) {
  const ease = x => x < 0 ? 0 : x > 1 ? 1 : x * x * (3 - 2 * x);
  const ref = mode === "ref", steps = ref ? refSteps(Math.max(1, dates), o) : FILM_STEPS[mode] || FILM_STEPS.split;
  const duration = steps.reduce((sum, st) => sum + st[1], 0);
  function at(t) {
    let left = Math.min(Math.max(t, 0), duration), phase = "end", share = 1, i = -1, length = 0, after = false, back = false;
    for (const st of steps) {
      if (left <= st[1]) { phase = st[0]; length = st[1]; share = st[1] ? left / st[1] : 1; i = st[2]; break; }
      left -= st[1];
      if (st[0] === "mark") after = true;                       // the hold after the marks keeps them
      if (st[0] === "pull") back = true;                        // back out of the close-up: its picture stays in a corner
    }
    if (ref) return {phase, split: phase === "sweep" || phase === "fade" ? ease(share) : ["ref", "push", "refmark", "refhold", "pull"].includes(phase) ? 0 : 1,
      share, i, length, after, back};
    const split = phase === "after" || phase === "side" || phase === "fade" ? 1 : phase === "sweep" ? ease(share) : phase === "back" ? 1 - ease(share) : 0;
    return {phase, split};
  }
  return {duration, at, mode: ref ? "ref" : FILM_STEPS[mode] ? mode : "split"};
}
// what the phone can record: MP4 where it can (it plays everywhere), else WebM
function filmType() {
  if (typeof MediaRecorder !== "function") return null;
  const kinds = ["video/mp4;codecs=avc1.42E01E", "video/mp4", "video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"];
  return kinds.find(k => { try { return MediaRecorder.isTypeSupported(k); } catch (e) { return false; } }) || null;
}
// Telegram offers its «1080» quality only for a video whose long side is 1920 or more («720» from 1280,
// «480» at most below that): the square films of 1080 x 1080 went to the channel at 480 and their
// details were lost (the owner, 12 Dec 2026). So every film is drawn in its own points, as before, and
// recorded with `px` pixels to a point, its long side 1920 at least (`filmCanvas`); the bitrate follows.
const FILM_LONG = 1920;
const evenDown = x => 2 * Math.floor(x / 2 + 1e-6);
function filmBitrate(w, h) { return Math.round(Math.min(20e6, Math.max(8e6, 12e6 * w * h / (1920 * 1080)))); }
// the «قبل وبعد» film for a stage of w x h points: its points (FW x FH, as before) and its pixels (CW x CH)
function filmSizeOf(w, h) {
  const FW = w >= h * 1.15 ? 1920 : 1080, u = Math.min(FW, 1280) / 720;
  const M = Math.round(14 * u), AW = FW - 2 * M, AH = Math.round(AW * h / w / 2) * 2;
  const HH = Math.round(118 * u / 2) * 2, FB = Math.round(64 * u / 2) * 2, FH = HH + AH + FB;
  const px = Math.max(1, FILM_LONG / Math.max(FW, FH));
  return {w, h, FW, FH, u, M, AW, AH, HH, FB, k: AW / w, px, CW: evenDown(FW * px), CH: evenDown(FH * px)};
}
// the recorded size of a reference film's frame (the square: 1920 x 1920)
function filmCanvas(fr) { const px = fr.px || 1; return {px, CW: evenDown(fr.W * px), CH: evenDown(fr.H * px)}; }
function failText(e) {
  const code = e && e.code;
  if (code === "offline") return "لا اتصال بالإنترنت.";
  if (code === "timeout") return "أرشيف الصور بطيء الآن. حاول مرة أخرى.";
  if (code === "none") return "لا توجد صور لهذا الموقع في هذه المدة.";
  return "أرشيف الصور الأوروبي المفتوح لا يستجيب الآن. حاول بعد قليل.";
}

/* ---------- what was found, in words (the summary card, the report, the shared text) ---------- */
const quietChange = c => c.areaHa < 0.3 && c.share < 0.0008;
const quietBurn = b => b.areaHa < 0.3 && b.share < 0.0008;
const hotCount = n => n === 1 ? "موقع واحد" : n === 2 ? "موقعان" : n <= 10 ? `${n} مواقع` : `${n} موقعاً`;
// the standing cautions of every comparison, with the true size of a point
function caveatsOf(d) {
  const out = [];
  if (d.pair) out.push("غيوم إحدى الصورتين وظلالها لا تُحسب تغيّراً، وتُذكر النسبة التي قورنت من المربع.");
  out.push("الصور تُظهر التغيّر المرصود ولا تحدد سببه.");
  out.push(d.landsat ? "كل نقطة 10 أمتار على الأرض في صور Sentinel-2 و30 متراً في صور Landsat: لا يظهر ما هو أصغر من ذلك."
    : "كل نقطة 10 أمتار على الأرض: لا يظهر ما هو أصغر من ذلك.");
  if (d.pixel > 10.5) out.push(`هذا المربع واسع: كل نقطة في الصورة المعروضة ≈ ${metresText(d.pixel)}.`);
  if (d.burn) out.push("أثر الاحتراق المحتمل (dNBR) مؤشر لا دليل: الحصاد والحرث والجفاف والغمر تخفّض المؤشر كذلك.");
  if (d.enhance) out.push("«تحسين العرض» يزيد التباين والحدّة فقط، ولا يضيف تفاصيل غير موجودة في الصورة.");
  return out;
}
// Everything the report says, as plain data, from what the viewer holds:
//   d = {title, lat, lon, half, pixel, combo, names, enhance, sides: [{side, pass, res}], change, burn,
//        hot: {after, fresh, old} | null, now}
// The picture report and the printed one are drawn from this, so they say the same.
function reportModel(d) {
  const pair = d.sides.length === 2, landsat = d.sides.some(s => s.pass.sensor === "landsat"), sentinel = d.sides.some(s => s.pass.sensor !== "landsat");
  const sides = d.sides.map(s => {
    const sensor = I.sensorOf(s.pass), clear = clearPct(s.pass), baghdad = timeAr(s.pass.time), utc = timeUTC(s.pass.time);
    const name = satName(s.pass), res = metresText(Math.max(s.res || 0, sensor.metres));
    return {side: s.side, label: !pair ? "الصورة" : s.side === "before" ? "قبل" : "بعد", date: dateAr(s.pass.time), baghdad, utc,
      time: `${baghdad} بتوقيت بغداد · ${utc} UTC`, satName: name, sensor: sensor.instrument, res,
      sat: `${name} · ${sensor.instrument} · ${res}`, clear: clear == null ? "" : `صفاء ${clear}%`, sky: skyText(s.pass)};
  });
  const m = {brand: "ALFAQAAR FIRMS · رصد", kind: "تقرير صور الأقمار", title: d.title,
    where: `${(+d.lat).toFixed(5)}, ${(+d.lon).toFixed(5)}`, box: `مربع ${d.half * 2} × ${d.half * 2} كم`, pixel: `كل نقطة ≈ ${metresText(d.pixel)}`,
    comboName: COMBO_AR[d.combo].name, bands: d.names.join(" · "), combo: `${COMBO_AR[d.combo].name} (${d.names.join(" · ")})`,
    sides, change: null, burn: null, hot: "", summary: sides.map(s => `${s.label}: ${s.date} · ${s.sat}${s.clear ? " · " + s.clear : ""}.`), sources: []};
  if (pair && d.change) {
    const c = d.change, quiet = quietChange(c);
    m.change = {title: "تغيّر مرصود", headline: quiet ? "لا تغيّر واضح بين الصورتين" : `نحو ${areaText(c.areaHa)}`,
      rows: quiet ? [] : [["#ff3b30", "صار أغمق", areaText(c.darkHa)], ["#22d3ee", "صار أفتح", areaText(c.brightHa)]],
      note: `قورن ${Math.round(c.compared * 100)}% من المربع` + (c.clouds || c.compared < 0.9 ? " (غيوم أو ظلالها في إحدى الصورتين: التقدير أقل ثقة)" : "")};
    m.summary.push(quiet ? "لا تغيّر واضح بين الصورتين." : `تغيّر مرصود: نحو ${areaText(c.areaHa)} (صار أغمق ${areaText(c.darkHa)}، صار أفتح ${areaText(c.brightHa)}).`);
    m.summary.push(m.change.note + ".");
  }
  if (pair && d.burn) {
    const b = d.burn, quiet = quietBurn(b);
    m.burn = {title: "أثر احتراق محتمل (dNBR)", headline: quiet ? "لا أثر احتراق واضح" : `نحو ${areaText(b.areaHa)}`,
      rows: quiet ? [] : [1, 2, 3, 4].map(k => [I.BURN_COLORS[k - 1], BURN_AR[k], areaText(b.classHa[k]), b.classHa[k] > 0]).filter(r => r[3]).map(r => r.slice(0, 3)),
      note: `حُسب في ${Math.round(b.compared * 100)}% من المربع (يُستثنى الغيم وظله والماء واللهب)`};
    m.summary.push(quiet ? "لا أثر احتراق واضح في مؤشر dNBR."
      : `أثر احتراق محتمل أو تغيّر في الغطاء النباتي: نحو ${areaText(b.areaHa)} (${m.burn.rows.map(r => `${r[1]} ${r[2]}`).join("، ")}).`);
  }
  if (d.hot && d.hot.after) {
    m.hot = pair ? [d.hot.fresh ? `${hotCount(d.hot.fresh)} لم ${d.hot.fresh === 1 ? "يكن ظاهراً" : "تكن ظاهرة"} قبل` : "",
      d.hot.old ? `${hotCount(d.hot.old)} ${d.hot.old === 1 ? "كان ظاهراً" : "كانت ظاهرة"} قبل أيضاً (شعلة غاز دائمة على الأرجح)` : ""].filter(Boolean).join("، ") : hotCount(d.hot.after);
    m.summary.push(`لهب أو حرارة شديدة لحظة التقاط ${pair ? "صورة «بعد»" : "الصورة"}: ${m.hot}.`);
  } else if (d.hot) m.summary.push("لا لهب ظاهراً لحظة الالتقاط.");
  m.caveats = caveatsOf({pair, landsat, pixel: d.pixel, burn: !!m.burn, enhance: d.enhance});
  if (sentinel) m.sources.push("Sentinel-2 · برنامج كوبرنيكوس (وكالة الفضاء الأوروبية)");
  if (landsat) m.sources.push("Landsat · USGS/NASA");
  const now = d.now || Date.now();
  m.generated = `أُعدّ التقرير في ${dateAr(now)}، ${timeAr(now)} بتوقيت بغداد (${timeUTC(now)} UTC)`;
  m.credit = [sentinel ? "Contains modified Copernicus Sentinel data " + new Date(now).getUTCFullYear() : "",
    landsat ? "Landsat imagery courtesy of the U.S. Geological Survey" : ""].filter(Boolean).join(" · ");
  m.file = `ALFAQAAR-report-${(+d.lat).toFixed(3)}_${(+d.lon).toFixed(3)}`;
  return m;
}
// every word of a report in reading order (what is shared as text, and what the tests read)
function reportText(m) {
  const out = [m.brand, m.kind, m.title, `${m.where} · ${m.box} · ${m.pixel}`, "التركيبة: " + m.combo];
  for (const s of m.sides) out.push(`${s.label}: ${s.date}`, s.time, s.sat + (s.clear ? " · " + s.clear : ""));
  for (const part of [m.change, m.burn]) if (part) out.push(`${part.title}: ${part.headline}`, ...part.rows.map(r => `${r[1]}: ${r[2]}`), part.note);
  out.push("ملخص التحليل", ...m.summary, "تنبيهات", ...m.caveats, "المصدر: " + m.sources.join(" · "), m.generated, m.credit);
  return out.filter(Boolean);
}
BA._ = {parsePlace, parseRoute, routeOf, skyText, areaText, settle, choose, checkOrder, splitHot, scaleBar, failText, dateAr, SIZES, sensorText,
  windowsFor, joinWindows, eventOfDay, distanceText, filmPlan, filmType, dateNum, refTiles, viewWindow, wrapWords, filmSizeOf, filmBitrate,
  SHOWS, COMBOS, LAYERS, timeAr, timeUTC, dayParts, clearPct, gradeOf, satName, satShort, pointsOf, pixelOf, metresText, boxOfRect, boxOfView, squareOf,
  boxText, showFor, stripOf, latestClear, partnerOf, SHOW_AR, COMBO_AR, LAYER_AR, BURN_AR, BAND_AR, classText, bandsText, comboNote, stagesFor,
  panesOf, sharesOf, polygonArea, pathLength, quietChange, quietBurn, caveatsOf, reportModel, reportText};
if (typeof document === "undefined") return;       // Node: only the helpers above

/* ------------------------------------------------------------------ state */
// a phone with little memory keeps less in hand (the pictures are simply read again when needed)
const small = typeof navigator !== "undefined" && navigator.deviceMemory && navigator.deviceMemory <= 2;
const engine = I.createEngine(small ? {bandCache: 48e6, tileCache: 32e6} : {});
let V = null;                    // the open viewer
let picking = false, from = "";  // choosing a place on the map; the route to go back to
const sheet = () => el("#baSheet");
const places = () => store.get(KEYS.places, []);
const samePlace = (a, b) => Math.abs(a.lat - b.lat) < 2e-4 && Math.abs(a.lon - b.lon) < 2e-4;
const later = fn => (root.requestAnimationFrame || (f => setTimeout(f, 16)))(fn);

// line icons, drawn in the colour of their text (no emoji: they differ from phone to phone)
const svg = d => `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICON = {
  back: svg('<path d="M9 6l6 6-6 6"/>'),
  older: svg('<path d="M15 6l-6 6 6 6"/>'), newer: svg('<path d="M9 6l6 6-6 6"/>'),
  star: svg('<path d="M12 3.6l2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.8-5.2 2.8 1-5.8-4.2-4.1 5.8-.8z"/>'),
  single: svg('<rect x="4" y="4" width="16" height="16" rx="2"/>'),
  split: svg('<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M12 2v20"/>'),
  blink: svg('<path d="M13 3L5 14h6l-1 7 8-11h-6z"/>'),
  side: svg('<rect x="3" y="5" width="8" height="14" rx="1.5"/><rect x="13" y="5" width="8" height="14" rx="1.5"/>'),
  probe: svg('<circle cx="12" cy="12" r="5.5"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/>'),
  ruler: svg('<path d="M3 17L17 3l4 4L7 21z"/><path d="M7.5 12.5l2 2M10.5 9.5l2 2M13.5 6.5l2 2"/>'),
  area: svg('<path d="M5 8l7-4 7 5-2 9H8z"/><circle cx="5" cy="8" r="1.3"/><circle cx="12" cy="4" r="1.3"/><circle cx="19" cy="9" r="1.3"/><circle cx="17" cy="18" r="1.3"/><circle cx="8" cy="18" r="1.3"/>'),
  fit: svg('<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>'),
  plus: svg('<path d="M12 5v14M5 12h14"/>'), minus: svg('<path d="M5 12h14"/>'),
  camera: svg('<path d="M4 8h3l1.5-2h7L17 8h3v11H4z"/><circle cx="12" cy="13" r="3.4"/>'),
  film: svg('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M10 9.5v5l4.5-2.5z"/>'),
  report: svg('<path d="M7 3h8l4 4v14H7z"/><path d="M15 3v4h4M10 12h6M10 16h6"/>'),
  print: svg('<path d="M7 9V4h10v5"/><rect x="4" y="9" width="16" height="8" rx="1.5"/><path d="M7 14h10v6H7z"/>'),
  share: svg('<circle cx="6" cy="12" r="2.4"/><circle cx="17" cy="6" r="2.4"/><circle cx="17" cy="18" r="2.4"/><path d="M8.2 10.9l6.6-3.7M8.2 13.1l6.6 3.7"/>'),
  pin: svg('<path d="M12 21s7-6.2 7-11a7 7 0 10-14 0c0 4.8 7 11 7 11z"/><circle cx="12" cy="10" r="2.4"/>'),
  draw: svg('<rect x="5" y="5" width="14" height="14" rx="1" stroke-dasharray="3 3"/><circle cx="5" cy="5" r="1.7" fill="currentColor"/><circle cx="19" cy="19" r="1.7" fill="currentColor"/>'),
  here: svg('<path d="M4 8V4h4M20 8V4h-4M4 16v4h4M20 16v4h-4"/><circle cx="12" cy="12" r="3"/>'),
  hand: svg('<path d="M12 3v18M3 12h18M12 3l-2.5 2.5M12 3l2.5 2.5M12 21l-2.5-2.5M12 21l2.5-2.5M3 12l2.5-2.5M3 12l2.5 2.5M21 12l-2.5-2.5M21 12l-2.5 2.5"/>'),
  map: svg('<path d="M9 5l6 2 5-2v14l-5 2-6-2-5 2V7z"/><path d="M9 5v14M15 7v14"/>'),
  mark: svg('<rect x="3.5" y="5" width="11" height="9" rx="1"/><path d="M13 19l7-7M20 12v5M20 12h-5"/>'),
  ticks: svg('<path d="M12 3v5M12 16v5M3 12h5M16 12h5"/>'),
  hires: svg('<circle cx="10.5" cy="10.5" r="6"/><path d="M15 15l5.5 5.5M8 10.5h5M10.5 8v5"/>'),
  flame: svg('<path d="M12 3c1 3.5 5 5.5 5 10a5 5 0 01-10 0c0-2 1-3.2 2-4.2.3 1.6 1 2.4 2 2.7C10.600 9 11 6 12 3z"/>'),
};

/* ------------------------------------------------------------------ routes */
BA.route = function (h) {
  const r = parseRoute(h);
  if (!r) return false;
  stopPick();
  const look = {show: r.show, combo: r.combo, layer: r.layer};
  if (r.view === "incident") {
    const it = typeof incidentById === "function" ? incidentById(r.id) : S.items.find(x => x.id === r.id);
    if (!it) { toast("هذا الحدث لم يعد في القائمة"); showChooser(); return true; }
    openViewer({lat: it.lat, lon: it.lon, half: it.best === "polar" ? 2 : 3, title: it.headline, sub: it.where || "",
      event: {start: it.first, end: it.last}, incident: it, ...look,
      // the pair the monitor already compared and posted to the channel, when there is one
      want: it.satpic && it.satpic.after ? {before: it.satpic.before, after: it.satpic.after} : undefined});
  } else if (r.view === "viewer") {
    openViewer({lat: r.lat, lon: r.lon, half: r.half, title: r.name, want: {before: r.before, after: r.after}, ...look});
  } else showChooser();
  return true;
};
BA.hide = function () {
  if (watching) { watching.abort(); watching = null; }
  if (V) { V.session.abort(); if (V.load) V.load.abort(); clearInterval(V.blinkTimer); V = null; }
  const s = sheet();
  if (s && !s.hidden) { s.hidden = true; s.innerHTML = ""; }
  homeOpen(false);
};
BA.isOpen = () => !!(sheet() && !sheet().hidden) || !!(home() && !home().hidden);
BA.busy = () => picking || BA.isOpen();
BA.leave = function () { stopPick(); BA.hide(); here = null; };          // the app moved to another screen
BA.escape = function () { if (picking) BA.cancelPick(); else BA.back(); };
BA.back = function () { setRoute(from || ""); };
// from the app: remember where the user was, then open
BA.go = function (hash) {
  const cur = decodeURIComponent(location.hash.slice(1));
  if (!cur.startsWith("ba")) from = cur;
  setRoute(hash);
};

/* ------------------------------------------------------------------ choosing a place on the map */
// Three ways, on the app's own map: tap a point (a 4 km box around it), draw an area, or take the
// map as it is on screen. Drawing must not fight with moving the map: a switch says which of the two
// a finger does. In «تحديد» a drag draws the rectangle (or two taps set two opposite corners); the
// map then moves again, and the four corners can be pulled to adjust it before «اعرض الصور».
const pick = {mode: "point", draw: false, layer: null, rect: null, square: null, corners: [], first: null, firstMark: null, down: null, box: null, hint: null};
const canDraw = () => !!(root.L && S.map && S.map.getContainer && S.map.dragging && root.L.rectangle);
BA.startPick = function (mode) {
  if (!S.map) { toast("الخريطة غير متاحة الآن"); return; }
  BA.hide();
  picking = true;
  document.body.classList.add("picking");
  el("#pickBar").hidden = false;
  if (S.layer) S.map.removeLayer(S.layer);          // fires are not tappable while choosing
  S.map.invalidateSize();
  S.map.on("click", onPick);
  S.map.on("moveend", onMapMoved);
  pick.mode = "point";
  setPickMode(mode === "area" ? "area" : "point");
};
BA.draw = () => BA.startPick("area");
function onPick(e) {
  if (pick.mode !== "point") return;
  const {lat, lng} = e.latlng;
  stopPick();
  from = "";
  setRoute(routeOf({lat, lon: lng, half: 2}));
}
function onMapMoved() { if (picking) renderPickTools(); }
function stopPick() {
  if (!picking) return;
  picking = false;
  document.body.classList.remove("picking");
  el("#pickBar").hidden = true;
  setHint(null);
  clearDraw();
  renderPickTools();
  if (S.map) {
    S.map.off("click", onPick);
    S.map.off("moveend", onMapMoved);
    if (S.layer) S.layer.addTo(S.map);
    S.map.invalidateSize();
  }
}
BA.cancelPick = function () { stopPick(); setRoute("ba"); };
// the line of the app's own bar above the map says what a tap does now (and is put back afterwards)
function setHint(text) {
  const b = el("#pickBar b");
  if (!b) return;
  if (pick.hint == null) pick.hint = b.textContent;
  b.textContent = text == null ? pick.hint : text;
}
function setPickMode(mode) {
  if (mode === "area" && !canDraw()) { toast("رسم المنطقة غير متاح الآن. اضغط على الموقع."); mode = "point"; }
  if (pick.mode === "area" && mode !== "area") clearDraw();
  pick.mode = mode;
  if (mode === "area") {
    if (!pick.layer) pick.layer = root.L.layerGroup().addTo(S.map);
    drawMode(true);
  }
  setHint(mode === "area" ? "ارسم مستطيلاً حول المنطقة" : "اضغط على الموقع في الخريطة");
  renderPickTools();
}
// «صوّر ما أراه»: the map as it is on screen, as the nearest box
function viewBox() {
  if (!S.map || !S.map.getBounds) return null;
  const g = S.map.getBounds();
  return boxOfView({south: g.getSouth(), west: g.getWest(), north: g.getNorth(), east: g.getEast()});
}
const viewText = b => !b ? "" : b.far ? "قرّب الخريطة أولاً (أوسع مربع 80 كم)" : `الظاهر الآن نحو ${kmText(b.wKm)} × ${kmText(b.hKm)} كم ← مربع ${b.sideKm} كم`;
BA.here = function () {
  const b = viewBox();
  if (!b) { toast("الخريطة غير متاحة الآن"); return; }
  if (b.far) { toast("قرّب الخريطة إلى المنطقة أولاً: أوسع مربع 80 كم"); if (!picking) BA.startPick(); return; }
  const cur = decodeURIComponent(location.hash.slice(1));
  if (picking) from = ""; else if (!cur.startsWith("ba")) from = cur;
  stopPick();
  setRoute(routeOf({lat: b.lat, lon: b.lon, half: b.half, show: showFor(b.half)}));
};
function pickSizeText() {
  const b = pick.box;
  if (b) return `${boxText(b)} · كل نقطة ≈ ${metresText(pixelOf(b.half, false))}${b.cut ? " · أوسع من أكبر مربع: يُعرض وسطه" : ""}`;
  if (pick.first) return "اضغط الزاوية المقابلة";
  return pick.draw ? "اسحب على الخريطة لرسم مستطيل، أو اضغط زاويتين" : "اضغط «تحديد» ثم ارسم المستطيل";
}
// the tools under the map while choosing (made here: the page only gives the bar above the map)
function pickBox() {
  let box = el("#baPickTools");
  if (!box && document.body && document.body.appendChild) {
    box = document.createElement("div");
    box.id = "baPickTools"; box.className = "ba-picktools"; box.hidden = true;
    document.body.appendChild(box);
  }
  if (box && !box.baBound) { box.baBound = true; box.addEventListener("click", onPickTool); }
  return box;
}
function renderPickTools() {
  const box = pickBox();
  if (!box) return;
  box.hidden = !picking;
  const tall = px => { try { document.documentElement.style.setProperty("--ba-pick-h", px + "px"); } catch (e) { /* no styles here */ } };
  if (!picking) { box.innerHTML = ""; tall(0); return; }
  const area = pick.mode === "area", b = pick.box, seen = viewBox();
  box.innerHTML = `
    <div class="ba-seg" role="toolbar" aria-label="طريقة اختيار الموقع">
      <button type="button" data-act="pmode" data-mode="point" aria-pressed="${!area}">${ICON.pin}<span>نقطة</span></button>
      <button type="button" data-act="pmode" data-mode="area" aria-pressed="${area}">${ICON.draw}<span>ارسم منطقة</span></button>
    </div>
    ${area ? `<div class="ba-pt-row">
      <div class="ba-seg" role="toolbar" aria-label="ما يفعله الإصبع على الخريطة">
        <button type="button" data-act="pdraw" data-on="0" aria-pressed="${!pick.draw}">${ICON.hand}<span>تحريك</span></button>
        <button type="button" data-act="pdraw" data-on="1" aria-pressed="${pick.draw}">${ICON.draw}<span>تحديد</span></button>
      </div>
      <button class="ba-btn" type="button" data-act="pclear" ${b || pick.first ? "" : "disabled"}>مسح</button>
    </div>
    <p class="ba-pt-size" id="baPickSize" role="status">${esc(pickSizeText())}</p>
    <button class="ba-btn primary ba-full" type="button" data-act="pgo" ${b ? "" : "disabled"}>اعرض الصور</button>`
    : `<p class="ba-pt-size">اضغط على الموقع: تُعرض صور مربع 4 × 4 كم حوله.</p>`}
    <button class="ba-btn ba-full" type="button" data-act="here">${ICON.here}<span>صوّر ما أراه</span>${seen ? `<small>${esc(seen.far ? "قرّب الخريطة أولاً" : `مربع ${seen.sideKm} كم`)}</small>` : ""}</button>`;
  tall(box.offsetHeight || 0);
}
function onPickTool(e) {
  const t = e.target.closest("[data-act]");
  if (!t || t.disabled) return;
  const act = t.dataset.act;
  if (act === "pmode") setPickMode(t.dataset.mode);
  else if (act === "pdraw") { drawMode(t.dataset.on === "1"); renderPickTools(); }
  else if (act === "pclear") { clearRect(); drawMode(true); renderPickTools(); }
  else if (act === "here") BA.here();
  else if (act === "pgo" && pick.box) {
    const b = pick.box;
    stopPick();
    from = "";
    setRoute(routeOf({lat: b.lat, lon: b.lon, half: b.half, show: showFor(b.half)}));
  }
}
/* ---------- drawing the rectangle on the Leaflet map ---------- */
const DRAW = [["pointerdown", onDrawDown], ["pointermove", onDrawMove], ["pointerup", onDrawUp], ["pointercancel", onDrawCancel]];
function drawMode(on) {
  if (!canDraw() || pick.draw === on) return;
  const map = S.map, box = map.getContainer();
  pick.draw = on;
  if (on) {
    map.dragging.disable();
    if (map.doubleClickZoom) map.doubleClickZoom.disable();
    if (map.boxZoom) map.boxZoom.disable();
    pick.touch = box.style.touchAction;
    box.style.touchAction = "none";                 // a finger draws: the browser must not scroll or zoom instead
    box.classList.add("ba-drawing");
    for (const [type, fn] of DRAW) box.addEventListener(type, fn);
  } else {
    for (const [type, fn] of DRAW) box.removeEventListener(type, fn);
    box.classList.remove("ba-drawing");
    box.style.touchAction = pick.touch || "";
    map.dragging.enable();
    if (map.doubleClickZoom) map.doubleClickZoom.enable();
    if (map.boxZoom) map.boxZoom.enable();
    pick.down = null;
  }
}
function onDrawDown(e) {
  if (!e.isPrimary || (e.pointerType === "mouse" && e.button !== 0)) { pick.down = null; return; }     // a second finger zooms the map
  if (e.target.closest && e.target.closest(".leaflet-control, .ba-corner")) return;
  const pt = S.map.mouseEventToContainerPoint(e);
  pick.down = {id: e.pointerId, x: pt.x, y: pt.y, moved: false, at: S.map.containerPointToLatLng(pt)};
  try { S.map.getContainer().setPointerCapture(e.pointerId); } catch (err) { /* not capturable: the moves still arrive */ }
}
function onDrawMove(e) {
  const d = pick.down;
  if (!d || e.pointerId !== d.id) return;
  const pt = S.map.mouseEventToContainerPoint(e);
  if (!d.moved && Math.hypot(pt.x - d.x, pt.y - d.y) < 8) return;
  if (!d.moved) clearRect();                        // a new rectangle replaces the one before
  d.moved = true;
  setRect(d.at, S.map.containerPointToLatLng(pt));
  e.preventDefault();
}
function onDrawUp(e) {
  const d = pick.down;
  if (!d || e.pointerId !== d.id) return;
  pick.down = null;
  if (d.moved) return finishRect();
  // a tap: the first sets a corner, the second the opposite one
  if (!pick.first) {
    clearRect();
    pick.first = d.at;
    pick.firstMark = root.L.circleMarker(d.at, {radius: 7, color: "#fff", weight: 2, fillColor: "#ff7a1a", fillOpacity: 1, interactive: false}).addTo(pick.layer);
    renderPickTools();
  } else {
    const a = pick.first;
    setRect(a, d.at);
    finishRect();
  }
}
function onDrawCancel() { pick.down = null; }
// the rectangle as drawn (orange) and the square box that will really be shown (dashed white)
function setRect(a, b) {
  const L = root.L, bounds = L.latLngBounds(a, b);
  if (pick.firstMark) { pick.layer.removeLayer(pick.firstMark); pick.firstMark = null; }
  pick.first = null;
  if (!pick.rect) pick.rect = L.rectangle(bounds, {color: "#ff7a1a", weight: 2, fillColor: "#ff7a1a", fillOpacity: 0.14, interactive: false}).addTo(pick.layer);
  else pick.rect.setBounds(bounds);
  pick.box = boxOfRect({south: bounds.getSouth(), west: bounds.getWest(), north: bounds.getNorth(), east: bounds.getEast()});
  const q = squareOf(pick.box.lat, pick.box.lon, pick.box.half), square = [[q.south, q.west], [q.north, q.east]];
  if (!pick.square) pick.square = L.rectangle(square, {color: "#ffffff", weight: 1.5, dashArray: "6 6", fill: false, interactive: false}).addTo(pick.layer);
  else pick.square.setBounds(square);
  const size = el("#baPickSize");
  if (size) size.textContent = pickSizeText();
}
function finishRect() {
  if (!pick.rect) return;
  drawMode(false);                                  // the map moves again; the corners adjust the box
  placeCorners(pick.rect.getBounds());
  renderPickTools();
}
// Four handles to pull, in the order NW, NE, SE, SW. The corner across stays where it is; of the two
// neighbours one shares the pulled corner's latitude and the other its longitude, and both follow.
function placeCorners(bounds) {
  const L = root.L, at = [bounds.getNorthWest(), bounds.getNorthEast(), bounds.getSouthEast(), bounds.getSouthWest()];
  if (pick.corners.length) { at.forEach((p, i) => pick.corners[i].setLatLng(p)); return; }
  pick.corners = at.map((p, i) => {
    const m = L.marker(p, {draggable: true, keyboard: false, zIndexOffset: 1000, icon: L.divIcon({className: "ba-corner", iconSize: [34, 34]})}).addTo(pick.layer);
    const pull = () => {
      const here = m.getLatLng(), across = pick.corners[(i + 2) % 4].getLatLng();
      pick.corners[[1, 0, 3, 2][i]].setLatLng([here.lat, across.lng]);
      pick.corners[[3, 2, 1, 0][i]].setLatLng([across.lat, here.lng]);
      setRect(here, across);
    };
    m.on("drag", pull);
    m.on("dragend", () => { pull(); renderPickTools(); });
    return m;
  });
}
function clearRect() {
  if (!pick.layer) return;
  for (const l of [pick.rect, pick.square, pick.firstMark, ...pick.corners]) if (l) pick.layer.removeLayer(l);
  pick.rect = pick.square = pick.firstMark = pick.first = null; pick.corners = []; pick.box = null;
}
function clearDraw() {
  drawMode(false);
  clearRect();
  if (pick.layer && S.map) { S.map.removeLayer(pick.layer); pick.layer = null; }
}

/* ------------------------------------------------------------------ the chooser */
function placeRow(p, i, kind) {
  return `<div class="ba-place">
    <button class="t" type="button" data-act="open" data-lat="${p.lat}" data-lon="${p.lon}" data-half="${p.half || 2}" data-name="${esc(p.name || "")}">
      <b>${ltr(p.name || `${p.lat.toFixed(4)}, ${p.lon.toFixed(4)}`)}</b><small>${p.lat.toFixed(4)}, ${p.lon.toFixed(4)}</small>${kind === "saved" ? `<span class="new" id="baNew${i}"></span>` : ""}</button>
    <button class="ba-btn" type="button" data-act="show" data-lat="${p.lat}" data-lon="${p.lon}" data-name="${esc(p.name || "")}">على الخريطة</button>
    ${kind === "saved" ? `<button class="ba-btn" type="button" data-act="forget" data-i="${i}" aria-label="حذف الموقع">حذف</button>` : ""}
  </div>`;
}
// the satellite-picture workspace: in the panel beside the map (the map itself picks the place)
const home = () => el("#baHome");
function homeOpen(on) {
  const h = home();
  if (!h) return;
  const was = !h.hidden;
  if (!on) { if (!was) return; h.hidden = true; h.innerHTML = ""; }
  else h.hidden = false;
  const cl = document.body && document.body.classList;
  if (cl) { if (on) cl.add("ba-home"); else cl.remove("ba-home"); }
  if (!S.map || on === was) return;
  if (on) { S.map.on("click", onHomeClick); if (S.layer) S.map.removeLayer(S.layer); }
  else { S.map.off("click", onHomeClick); if (S.layer && !picking) S.layer.addTo(S.map); }
}
function onHomeClick(e) {
  const {lat, lng} = e.latlng;
  from = "ba";
  setRoute(routeOf({lat, lon: lng, half: 2}));
}
function showChooser() {
  BA.hide();
  const s = home() || sheet(), saved = places(), recent = store.get(KEYS.recent, []).filter(r => !saved.some(p => samePlace(p, r)));
  const seen = viewBox();
  const docked = s === home();
  s.innerHTML = `<div class="ba-app${docked ? " ba-docked" : ""}">
    ${docked ? `<div class="ba-hero">
      <span class="ba-kicker">${ICON.map}<span>مساحة العمل</span></span>
      <b class="ba-title">صور الأقمار الصناعية</b>
      <span class="ba-srcs"><bdi dir="ltr">Sentinel-2 · 10 m</bdi><bdi dir="ltr">Landsat 8/9 · 30 m</bdi></span>
      ${here ? hereCard() : `<p class="ba-tap">${ICON.pin}<span>اضغط على أي نقطة في الخريطة لعرض صورها، أو اختر طريقة أخرى.</span></p>`}
    </div>` : `<div class="ba-top"><button class="ba-btn" type="button" data-act="back">${ICON.back}<span>رجوع</span></button>
      <div class="ba-head"><b class="ba-title">صور الأقمار · قبل وبعد</b></div></div>`}
    <div class="ba-main ba-plain"><div class="ba-pick">
      ${docked ? "" : hereCard()}
      <p class="ba-note">تصفّح صور القمر الأوروبي <bdi dir="ltr">Sentinel-2</bdi> لأي موقع وأي تاريخ، وقارن صورة قبل الحدث بصورة بعده: تظهر آثار الحريق والاسوداد والتغيّر في المباني الكبيرة، والدخان واللهب لحظة الالتقاط.</p>
      <div class="ba-ways">
        <button class="ba-way" type="button" data-act="pick">${ICON.pin}<b>اختر موقعاً من الخريطة</b><small>اضغط على النقطة: مربع 4 كم حولها</small></button>
        <button class="ba-way" type="button" data-act="draw">${ICON.draw}<b>ارسم منطقة</b><small>مستطيل حول ما تريد، حتى 80 كم</small></button>
        <button class="ba-way" type="button" data-act="here">${ICON.here}<b>صوّر ما أراه</b><small>${esc(viewText(seen) || "المنطقة الظاهرة في الخريطة الآن")}</small></button>
      </div>
      ${saved.length ? `<h3>المواقع المحفوظة (قائمة المراقبة)</h3>${saved.map((p, i) => placeRow(p, i, "saved")).join("")}` : ""}
      ${recent.length ? `<h3>فتحتها مؤخراً</h3>${recent.map((p, i) => placeRow(p, i, "recent")).join("")}` : ""}
      <div class="ba-help"><b>ما الذي يظهر؟</b> كل نقطة في الصورة 10 أمتار على الأرض، ويمر القمر كل يومين إلى خمسة أيام. تظهر التغيّرات الكبيرة (خزانات، حظائر طائرات، مساحات محترقة)، ولا يظهر مبنى صغير أو مركبة واحدة. الصور تُظهر التغيّر المرصود ولا تحدد سببه.</div>
    </div></div></div>`;
  if (s === home()) homeOpen(true); else s.hidden = false;
  s.scrollTop = 0;
  watch(saved);
}
// The saved places are a watch list: each one shows the date of its newest pass, marked when it
// came after the last time the place was opened here. One small request per place.
let watching = null;
async function watch(saved) {
  if (watching) watching.abort();
  const ctl = watching = new AbortController(), now = Date.now();
  await Promise.all(saved.slice(0, 12).map(async (p, i) => {
    try {
      const passes = await engine.listPasses(I.makeGrid(p.lat, p.lon, p.half || 2), now - 16 * DAY, now, ctl.signal);
      const box = el("#baNew" + i);
      if (ctl.signal.aborted || !box || !passes.length) return;
      box.textContent = (passes[0].time > (p.seen || 0) ? "● صورة جديدة: " : "أحدث مرور: ") + dateAr(passes[0].time);
      box.className = "new" + (passes[0].time > (p.seen || 0) ? " fresh" : "");
    } catch (e) { /* the row simply stays without a date */ }
  }));
}
// The place the map went to from the search at the top (BA.show): first in the workspace, to open
// its pictures or draw an area around it. Nothing is put on the map for it (the owner, 11 Dec 2026).
let here = null;
function hereCard() {
  if (!here) return "";
  const ll = `${here.lat.toFixed(4)}, ${here.lon.toFixed(4)}`;
  return `<div class="ba-here"><span class="ba-kicker">${ICON.pin}<span>الموقع على الخريطة</span></span>
      <b>${here.name ? ltr(here.name) : `<bdi dir="ltr">${ll}</bdi>`}</b>${here.name ? `<small dir="ltr">${ll}</small>` : ""}
      <div class="ba-hereacts"><button class="ba-btn primary" type="button" data-act="open" data-lat="${here.lat}" data-lon="${here.lon}" data-half="2" data-name="${esc(here.name || "")}">اعرض صور هذا المكان</button>
      <button class="ba-btn" type="button" data-act="draw">ارسم منطقة حوله</button></div></div>`;
}

/* ------------------------------------------------------------------ the viewer */
function openViewer(o) {
  BA.hide();
  const now = Date.now(), want = o.want || {};
  const lite = store.get(KEYS.lite, null);
  V = {
    lat: o.lat, lon: o.lon, half: o.half, title: o.title || "", sub: o.sub || "", event: o.event || null, incident: o.incident || null,
    want, auto: !(want.before || want.after), windows: windowsFor(now, o.event, want),
    // how it is shown, the bands, the layer on top, the flame marks (null: with any view but natural colour), the display stretch
    show: SHOWS.includes(o.show) ? o.show : "split", combo: COMBOS.includes(o.combo) ? o.combo : "color", layer: LAYERS.includes(o.layer) ? o.layer : "",
    marks: null, enhance: !!store.get(KEYS.enhance, false),
    focus: "after", active: "after",                 // the picture on screen when one is shown; the side a tapped date goes to
    passes: [], before: null, after: null, shown: {}, img: {before: new Map(), after: new Map()}, pair: null, job: null,
    hot: {before: [], after: []}, hotKey: {before: "", after: ""}, hotSplit: null,
    tool: "", measure: null, area: null, probe: null, hover: null,
    ticks: store.get(KEYS.ticks, true) !== false, notes: [], draft: null, markText: "",
    refOn: false, refPic: null, refBad: false, refRun: 0, refFilm: null,      // the high-detail picture under the marks (refShow)
    mark: Object.assign({kind: "rect", color: MARK_COLORS[0]}, store.get(KEYS.mark, {})),
    split: 0.5, zoom: 1, cx: 0.5, cy: 0.5, blinkOn: false, blinkTimer: 0, expand: false, more: 0,
    run: 0, gen: 0, session: new AbortController(), load: null, checked: false, busy: "", working: "", error: null,
    lite: lite == null ? !!(navigator.connection && navigator.connection.saveData) : !!lite,
  };
  const s = sheet();
  s.innerHTML = `<div class="ba-app" id="baApp">
    <div class="ba-top">
      <button class="ba-btn" type="button" data-act="back">${ICON.back}<span>رجوع</span></button>
      <div class="ba-head"><b class="ba-title" id="baTitle"></b><small id="baSub"></small></div>
      <button class="ba-btn" type="button" data-act="star" id="baStar" aria-label="حفظ الموقع"></button>
    </div>
    <div class="ba-main">
      <div class="ba-stagecol"><div class="ba-stagefit">
        <div class="ba-stage" id="baStage">
          <canvas id="baCanvas" aria-label="صورة القمر الصناعي للموقع"></canvas>
          <span class="ba-tag b" id="baTagB" hidden></span><span class="ba-tag a" id="baTagA" hidden></span>
          <div class="ba-handle" id="baHandle" role="slider" tabindex="0" aria-label="الفاصل بين صورة قبل وصورة بعد" aria-valuemin="0" aria-valuemax="100" aria-valuenow="50" hidden><i></i></div>
          <div class="ba-tools" id="baTools" role="toolbar" aria-label="أدوات الصورة"></div>
          <div class="ba-edges" role="group" aria-label="تحريك المنطقة">
            <button type="button" class="ba-edge n" data-act="shift" data-dx="0" data-dy="-1" aria-label="تحريك المنطقة شمالاً"></button>
            <button type="button" class="ba-edge s" data-act="shift" data-dx="0" data-dy="1" aria-label="تحريك المنطقة جنوباً"></button>
            <button type="button" class="ba-edge e" data-act="shift" data-dx="1" data-dy="0" aria-label="تحريك المنطقة شرقاً"></button>
            <button type="button" class="ba-edge w" data-act="shift" data-dx="-1" data-dy="0" aria-label="تحريك المنطقة غرباً"></button>
          </div>
          <div class="ba-scale" id="baScale" hidden></div>
          <div class="ba-q" id="baQ" hidden></div>
          <div class="ba-veil" id="baVeil" role="status"></div>
        </div>
        <div class="ba-legend" id="baLegend" hidden></div>
      </div></div>
      <div class="ba-panel">
        <div class="ba-readout" id="baMeasure" hidden></div>
        <div class="ba-seg ba-views" id="baViews" role="toolbar" aria-label="طريقة العرض"></div>
        <div class="ba-layers" id="baModes"></div>
        <div id="baDates"></div>
        <div id="baStrip"></div>
        <div class="ba-find" id="baFind"></div>
        <div class="ba-boxrow">
          <div class="ba-row"><span>عرض المربع (كم)</span><div class="ba-seg" id="baSizes"></div></div>
          <div class="ba-row" id="baPixel"></div>
          <div class="ba-row" id="baEvent"></div>
        </div>
        <div class="ba-actions" id="baActions"></div>
        <div class="ba-help" id="baHelp"></div>
      </div>
    </div></div>`;
  s.hidden = false; s.scrollTop = 0;
  bindStage();
  remember();
  if (V.show === "blink") blinkOn();
  renderChrome();
  start();
  if (!V.title) nameThePlace();
}
// the last places opened, for the chooser
function remember() {
  const me = {lat: +V.lat.toFixed(5), lon: +V.lon.toFixed(5), half: V.half, name: V.title};
  const list = store.get(KEYS.recent, []).filter(p => !samePlace(p, me));
  list.unshift(me);
  store.set(KEYS.recent, list.slice(0, 6));
  const saved = places(), mine = saved.find(p => samePlace(p, me));      // a watched place: seen now
  if (mine) { mine.seen = Date.now(); store.set(KEYS.places, saved); }
}
// the name typed for a film becomes the place's name in «فتحتها مؤخراً», first in the list (the owner,
// 14 Dec 2026: the last search kept under the name on the film, not as coordinates or another name)
function rememberName(v, name) {
  name = String(name || "").trim();
  if (!name) return;
  const me = {lat: +v.lat.toFixed(5), lon: +v.lon.toFixed(5), half: v.half, name};
  const list = store.get(KEYS.recent, []).filter(p => !samePlace(p, me));
  list.unshift(me);
  store.set(KEYS.recent, list.slice(0, 6));
}
// a name for a tapped point or a drawn area, from OpenStreetMap (the viewer does not wait for it)
async function nameThePlace() {
  const v = V, zoom = v.half >= 20 ? 10 : v.half >= 5 ? 12 : 14;       // a wide box is named by its town or district
  try {
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 8000);
    const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=${zoom}&accept-language=ar&lat=${v.lat}&lon=${v.lon}`, {signal: ctl.signal});
    clearTimeout(timer);
    const d = r.ok ? await r.json() : null, name = d && d.display_name ? String(d.display_name).split(/[،,]\s*/).slice(0, 2).join("، ") : "";
    if (V === v && name && !v.title) { v.sub = name; renderHead(); }
  } catch (e) { /* the coordinates stay as the title */ }
}
const titleOf = () => V.title || V.sub || `${V.lat.toFixed(4)}, ${V.lon.toFixed(4)}`;
const pairOn = v => !!(v.before && v.after);
const marksOn = v => v.marks == null ? v.combo !== "color" || !!v.layer : v.marks;

// everything around the picture that does not depend on the passes
function renderHead() {
  const v = V;
  el("#baTitle").innerHTML = ltr(titleOf());
  const sub = el("#baSub");
  if (sub) sub.innerHTML = `<bdi dir="ltr">${v.lat.toFixed(4)}, ${v.lon.toFixed(4)}</bdi> · مربع ${v.half * 2} كم${v.title && v.sub ? " · " + ltr(v.sub) : ""}`;
  const saved = places().some(p => samePlace(p, v));
  el("#baStar").textContent = saved ? "★ محفوظ" : "☆ حفظ";
}
function renderChrome() {
  const v = V;
  renderHead(); renderViews(); renderModes(); renderTools(); renderMeasure();
  el("#baSizes").innerHTML = SIZES.map(h => `<button type="button" data-act="size" data-half="${h}" aria-pressed="${v.half === h}">${h * 2}</button>`).join("");
  renderPixel();
  el("#baActions").innerHTML = `
    <button class="ba-btn primary" type="button" data-act="shot">${ICON.camera}<span>صورة</span></button>
    <button class="ba-btn" type="button" data-act="film">${ICON.film}<span>فيديو</span></button>
    <button class="ba-btn" type="button" data-act="report">${ICON.report}<span>تقرير</span></button>
    <button class="ba-btn" type="button" data-act="print">${ICON.print}<span>طباعة / PDF</span></button>
    <button class="ba-btn" type="button" data-act="share">${ICON.share}<span>مشاركة</span></button>
    <a class="ba-btn" href="https://www.google.com/maps?q=${v.lat},${v.lon}&t=k" target="_blank" rel="noopener">${ICON.map}<span>الموقع على الخريطة</span></a>
    <button class="ba-btn" type="button" data-act="lite" aria-pressed="${v.lite}">${v.lite ? "توفير البيانات: مفعّل" : "توفير البيانات"}</button>`;
  el("#baEvent").innerHTML = v.incident ? "" : `<label for="baDay">تاريخ الحدث (اختياري)</label>
    <input type="date" id="baDay" value="${esc(v.event && v.event.day || "")}" max="${new Date().toISOString().slice(0, 10)}">
    ${v.event ? `<button class="ba-btn" type="button" data-act="noday">مسح</button>` : ""}`;
  const day = el("#baDay");
  if (day && day.addEventListener) day.addEventListener("change", () => setDay(day.value));
  el("#baHelp").innerHTML = `<b>كيف تُقرأ؟</b> اختر التاريخ من شريط التواريخ: النقطة الخضراء صورة صافية، والصفراء جزئية، والحمراء غائمة. «فاصل» يقارن الصورتين بسحب الخط بينهما، و«وميض» يبدّل بينهما، و«جنباً إلى جنب» يعرضهما معاً. كبّر بإصبعين أو بعجلة الفأرة.<br>
    <b>التركيبات:</b> «تحت الحمراء القصيرة» (<bdi dir="ltr">B12 · B8A · B04</bdi>) تُظهر الأرض المحترقة بلون بني داكن واللهب بلون برتقالي لامع. «نبات» (<bdi dir="ltr">B08 · B04 · B03</bdi>) يلوّن النبات بالأحمر. «حرائق» (<bdi dir="ltr">B12 · B11 · B04</bdi>) تُظهر اللهب من خلال الدخان. <bdi dir="ltr">NBR</bdi> و<bdi dir="ltr">NDVI</bdi> مؤشران يُرسمان بسلّم ألوان ثابت.<br>
    <b>التحليل:</b> «التغيّر» يلوّن ما صار أغمق بالأحمر وما صار أفتح بالأزرق. «أثر احتراق محتمل» فرق مؤشر الاحتراق بين التاريخين (<bdi dir="ltr">dNBR</bdi>) بأربع درجات: منخفض من 0.10، متوسط من 0.27، مرتفع من 0.44، شديد من 0.66. الغيم وظله والماء لا تدخل في الحساب. «تحسين العرض» يزيد التباين والحدّة فقط ولا يضيف تفاصيل.<br>
    الصور من القمر الأوروبي <bdi dir="ltr">Sentinel-2</bdi> (برنامج كوبرنيكوس)، كل نقطة 10 أمتار. في الشريط تواريخ إضافية من القمر الأمريكي <bdi dir="ltr">Landsat 8/9</bdi> (30 م، تصل متأخرة أسبوعين إلى ثلاثة؛ نطاقاته <bdi dir="ltr">B2–B7</bdi> تقابل نطاقات <bdi dir="ltr">Sentinel-2</bdi>). الظلال والمدّ والزراعة والبناء تتغيّر طبيعياً، والصور لا تحدد السبب.
    <span id="baData"></span>`;
  renderData();
}
function renderPixel() {
  const v = V, box = el("#baPixel");
  if (!box) return;
  const m = pixelOf(v.half, v.lite);
  box.innerHTML = `<span>المربع ${v.half * 2} × ${v.half * 2} كم · كل نقطة في الصورة ≈ <b>${metresText(m)}</b>${m > 10.5 ? " (مربع واسع: يُقرأ من نسخة مصغّرة للصورة)" : ""}</span>`;
}
function renderViews() {
  const box = el("#baViews");
  if (box) box.innerHTML = SHOWS.map(k => `<button type="button" data-act="look" data-look="${k}" aria-pressed="${V.show === k}">${ICON[k]}<span>${SHOW_AR[k]}</span></button>`).join("");
}
// the band combinations, the layers on top, and a line saying which bands are on screen
function renderModes() {
  const v = V, box = el("#baModes");
  if (!box) return;
  const passes = [v.before, v.after], pair = pairOn(v);
  const combos = COMBOS.map(k => {
    const why = comboNote(k, passes);
    return `<button class="ba-pill" type="button" data-act="mode" data-mode="${k}" aria-pressed="${v.combo === k}"${why ? ` disabled title="${esc(why)}"` : ""}><i class="ba-sw ba-sw-${k}"></i>${COMBO_AR[k].name}</button>`;
  }).join("");
  const layers = LAYERS.map(k => `<button class="ba-pill" type="button" data-act="mode" data-mode="${k}" aria-pressed="${v.layer === k}"${pair ? "" : ` disabled title="تحتاج صورتين: قبل وبعد"`}>${LAYER_AR[k]}</button>`).join("");
  box.innerHTML = `<div class="ba-pills" role="toolbar" aria-label="تركيبة النطاقات">${combos}</div>
    <div class="ba-pills" role="toolbar" aria-label="طبقات فوق الصورة">${layers}
      <button class="ba-pill" type="button" data-act="marks" aria-pressed="${marksOn(v)}">${ICON.flame}النقاط الحارة</button>
      <button class="ba-pill" type="button" data-act="enhance" aria-pressed="${v.enhance}">تحسين العرض</button></div>
    <p class="ba-modenote" id="baModeNote"></p>`;
  renderModeNote();
}
// which bands are on screen, by their names on the satellite (it changes when band 8 arrives), and
// which views a satellite on screen cannot show
function renderModeNote() {
  const v = V, box = el("#baModeNote");
  if (!box) return;
  const passes = [v.before, v.after], scene = v.shown[v.focus] || v.shown.after || v.shown.before;
  const closed = COMBOS.map(k => comboNote(k, passes) ? `${COMBO_AR[k].name}: ${comboNote(k, passes)}` : "").filter(Boolean);
  box.innerHTML = `<bdi dir="ltr">${esc(namesOn(scene).join(" · "))}</bdi> · ${esc(COMBO_AR[v.combo].note)}${closed.length ? `<br>${esc(closed.join(" · "))}` : ""}`;
}
function renderTools() {
  const v = V, box = el("#baTools");
  if (!box) return;
  const tool = (name, icon, label) => `<button class="ba-tool" type="button" data-act="tool" data-tool="${name}" aria-pressed="${v.tool === name}" aria-label="${label}" title="${label}">${icon}</button>`;
  box.innerHTML = tool("probe", ICON.probe, "فحص نقطة") + tool("measure", ICON.ruler, "قياس مسافة") + tool("area", ICON.area, "قياس مساحة")
    + tool("mark", ICON.mark, "تعليم: مستطيل أو دائرة أو سهم")
    + `<button class="ba-tool" type="button" data-act="hires" aria-label="تفاصيل عالية الدقة" title="تفاصيل عالية الدقة (صورة الخريطة نحو نصف متر)">${ICON.hires}</button>`
    + `<button class="ba-tool" type="button" data-act="ticks" aria-pressed="${v.ticks}" aria-label="علامة الموقع" title="${v.ticks ? "إخفاء علامة الموقع" : "إظهار علامة الموقع"}">${ICON.ticks}</button>`
    + `<button class="ba-tool ba-zoom" type="button" data-act="zoom" data-dir="1" aria-label="تكبير" title="تكبير">${ICON.plus}</button>
    <button class="ba-tool ba-zoom" type="button" data-act="zoom" data-dir="-1" aria-label="تصغير" title="تصغير">${ICON.minus}</button>`
    + (v.zoom > 1.01 ? `<button class="ba-tool" type="button" data-act="fit" aria-label="الصورة كاملة" title="الصورة كاملة">${ICON.fit}</button>` : "");
}
// what the tool in hand reads off the picture: a distance, an area, or the numbers of a point
function renderMeasure() {
  const v = V, box = el("#baMeasure");
  if (!box) return;
  let html = "";
  const copyAt = (x, y) => { const [lat, lon] = I.gridPoint(v.grid, x, y), at = `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
    return `<button class="ba-btn" type="button" data-act="copy" data-text="${at}" dir="ltr">${at}</button>`; };
  if (v.tool === "measure") {
    const m = v.measure, pts = m ? m.pts : [];
    html = `<b class="ba-ro-k">قياس مسافة</b>` + (!pts.length ? "<span>اضغط نقطتين على الصورة</span>"
      : (pts.length === 2 ? `<b>${distanceText(Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) * v.grid.res)}</b>` : "<span>اضغط النقطة الثانية</span>")
        + " " + copyAt(pts[pts.length - 1].x, pts[pts.length - 1].y));
  } else if (v.tool === "area") {
    const a = v.area, pts = a ? a.pts : [];
    html = `<b class="ba-ro-k">قياس مساحة</b>` + (pts.length < 3 ? `<span>اضغط زوايا المساحة على الصورة (${pts.length} من 3 على الأقل)</span>`
      : `<b>${areaText(polygonArea(pts, v.grid.res) / 1e4)}</b><span>المحيط ${distanceText(pathLength(pts, v.grid.res, true))}</span>`)
      + (pts.length ? `<button class="ba-btn" type="button" data-act="undo">تراجع</button><button class="ba-btn" type="button" data-act="wipe">مسح</button>` : "");
  } else if (v.tool === "probe") html = probeHTML(copyAt);
  else if (v.tool === "mark") {
    const k = v.mark.kind;
    html = `<b class="ba-ro-k">تعليم</b>
      <span class="ba-seg ba-markseg"><button type="button" data-act="mbase" data-ref="0" aria-pressed="${!v.refOn}">صورة القمر</button><button type="button" data-act="mbase" data-ref="1" aria-pressed="${!!v.refOn}">الصورة المرجعية</button></span>
      <span class="ba-seg ba-markseg"><button type="button" data-act="mshape" data-kind="rect" aria-pressed="${k === "rect"}">مستطيل</button><button type="button" data-act="mshape" data-kind="circle" aria-pressed="${k === "circle"}">دائرة</button><button type="button" data-act="mshape" data-kind="arrow" aria-pressed="${k === "arrow"}">سهم</button></span>
      <span class="ba-colors">${MARK_COLORS.map(c => `<button type="button" class="ba-color" data-act="mcolor" data-color="${c}" aria-pressed="${v.mark.color === c}" aria-label="اللون" style="--c:${c}"></button>`).join("")}</span>
      <input class="ba-marktext" id="baMarkText" type="text" maxlength="60" autocomplete="off" placeholder="نص بجانب العلامة التالية (اختياري)" value="${esc(v.markText || "")}">
      <span>${v.refOn && !v.refPic ? (v.refBad ? "تعذّر تحميل الصورة المرجعية هنا" : "جارٍ تحميل الصورة المرجعية…") : k === "rect" ? "اسحب على الصورة لرسم مستطيل" : k === "circle" ? "اسحب من وسط المكان إلى الخارج لرسم دائرة" : "اسحب من ذيل السهم إلى رأسه"}</span>`
      + (v.refOn && v.refFilm ? `<button class="ba-btn primary" type="button" data-act="filmback">${v.notes.length ? "متابعة الفيديو" : "رجوع إلى الفيديو"}</button>` : "")
      + (v.notes.length ? `<button class="ba-btn" type="button" data-act="mundo">تراجع</button><button class="ba-btn" type="button" data-act="mclear">مسح الكل</button>` : "");
  }
  box.innerHTML = html;
  box.hidden = !html;
  const words = el("#baMarkText");
  if (words && v.tool === "mark") words.oninput = () => { V.markText = String(words.value || "").trim().slice(0, 60); };
}
// the numbers of the inspected point: every band held, on each date, the two indices and the class
function probeHTML(copyAt) {
  const v = V, p = v.probe, head = `<b class="ba-ro-k">فحص نقطة</b>`;
  const sides = ["before", "after"].filter(k => v.shown[k]);
  if (!p || !sides.length) return head + "<span>اضغط على أي نقطة في الصورة</span>";
  const got = sides.map(k => I.inspect(v.shown[k], p.x, p.y));
  if (!got[0]) return head + "<span>النقطة خارج الصورة</span>";
  const f = x => x == null ? "—" : num(x, 3), names = ["blue", "green", "red", "nir", "nir08", "swir16", "swir22"].filter(b => got.some(g => g && b in g.bands));
  const sensors = sides.map(k => I.sensorOf(v.shown[k].pass)), one = sensors.every(s => s === sensors[0]);
  const row = (label, cells) => `<tr><th>${label}</th>${cells.map(c => `<td>${c}</td>`).join("")}</tr>`;
  const burn = v.pair && v.pair.burn && sides.length === 2 ? v.pair.burn.dnbr[got[0].y * v.grid.size + got[0].x] : null;
  return head + copyAt(got[0].x + 0.5, got[0].y + 0.5) + `<table class="ba-probe">
    ${sides.length === 2 ? `<thead>${row("الانعكاس", ["قبل", "بعد"])}</thead>` : `<thead>${row("النطاق", ["الانعكاس"])}</thead>`}
    <tbody>${names.map(b => row(`${one ? `<bdi dir="ltr">${sensors[0].bands[b][0]}</bdi> ` : ""}${BAND_AR[b]}`, got.map(g => f(g.bands[b])))).join("")}
    ${row(`<bdi dir="ltr">NDVI</bdi> النبات`, got.map(g => f(g.ndvi)))}${row(`<bdi dir="ltr">NBR</bdi> الاحتراق`, got.map(g => f(g.nbr)))}
    ${burn != null ? `<tr><th><bdi dir="ltr">dNBR</bdi> فرق الاحتراق</th><td colspan="2">${burn === burn ? num(burn, 3) + (v.pair.burn.cls[got[0].y * v.grid.size + got[0].x] ? " · " + BURN_AR[v.pair.burn.cls[got[0].y * v.grid.size + got[0].x]] : "") : "غير محسوب هنا"}</td></tr>` : ""}
    ${row("صنف السطح", got.map((g, i) => esc(classText(g.scl, v.shown[sides[i]].pass) || "—")))}</tbody></table>
    <small class="ba-ro-note">قيمة نقطة واحدة من الصورة (${metresText(Math.max(...sides.map(k => v.shown[k].res || v.grid.res), v.grid.res))}). الانعكاس من 0 إلى 1.</small>`;
}
function setDay(day) {
  const v = V, event = day ? eventOfDay(day) : null;
  if (day && !event) return;
  v.event = event; v.auto = true; v.want = {};
  v.windows = windowsFor(Date.now(), event, null);
  renderChrome(); start();
}
function renderData() {
  const d = el("#baData");
  if (d) d.textContent = engine.stats.bytes > 5e4 ? ` حُمّل ${num(engine.stats.bytes / 1e6, 1)} م.ب في هذه الجلسة.` : "";
}

/* ---------- the passes ---------- */
// A new place or box: list the passes, check the sky of each over the box, settle the pictures.
async function start() {
  const v = V, run = ++v.run;
  v.session.abort(); if (v.load) v.load.abort();
  v.session = new AbortController();
  v.grid = I.makeGrid(v.lat, v.lon, v.half, pointsOf(v.half, v.lite));
  Object.assign(v, {passes: [], before: null, after: null, shown: {}, img: {before: new Map(), after: new Map()}, pair: null, job: null,
    hot: {before: [], after: []}, hotKey: {before: "", after: ""}, hotSplit: null,
    checked: false, error: null, busy: "", working: "", more: 0, zoom: 1, cx: 0.5, cy: 0.5, measure: null, area: null, probe: null, hover: null,
    refOn: false, refPic: null, refAsked: null, refFilm: null});
  renderMeasure(); renderTools(); renderPixel();
  veil("جارٍ البحث عن مرور القمر فوق الموقع…");
  renderDates(); renderStrip(); renderModes(); renderFind(); renderLegend(); paint();
  let passes;
  try {
    const lists = await Promise.all(v.windows.map(([a, b]) => engine.listPasses(v.grid, a, b, v.session.signal)));
    const seen = new Set();
    passes = lists.flat().filter(p => !seen.has(p.key) && seen.add(p.key)).sort((a, b) => b.time - a.time);
  } catch (e) { if (V === v && run === v.run && e.code !== "aborted") fail(e, "start"); return; }
  if (V !== v || run !== v.run) return;
  v.passes = passes;
  if (!passes.length) { fail({code: "none"}, "older"); return; }
  if (!v.auto) {                                     // dates given in a link
    v.before = passes.find(p => p.date === v.want.before) || null;
    v.after = passes.find(p => p.date === v.want.after) || null;
    if (v.before || v.after) { v.focus = v.active = v.after ? "after" : "before"; loadPair(); } else v.auto = true;
  }
  tick(false);
  await checkSky(passes, run);
  if (V !== v || run !== v.run) return;
  I.refineSky(passes);
  v.checked = true;
  tick(true);
}
function checkSky(passes, run) {
  const v = V, signal = v.session.signal;
  return Promise.all(checkOrder(passes, v.event).map(p => engine.assessPass(p, v.grid, signal)
    .catch(e => { if (e.code !== "aborted") p.failed = true; })
    .then(() => { if (V === v && run === v.run) tick(false); })));
}
// «أقدم» / «أحدث» at the ends of the strip: four more months are listed and added to it; the
// pictures on screen stay as they are.
async function extend(dir) {
  const v = V, now = Date.now(), first = v.windows[0][0], last = v.windows[v.windows.length - 1][1];
  const add = dir < 0 ? [first - LOOK_BACK, first] : [last, Math.min(now, last + LOOK_BACK)];
  v.windows = joinWindows(v.windows.concat([add]), now);
  if (v.error || !v.passes.length) {                 // nothing on screen yet: look again over the longer stretch
    v.want = {before: v.before && v.before.date, after: v.after && v.after.date};
    if (!v.want.before && !v.want.after) v.auto = true;
    return start();
  }
  if (v.more) return;
  const run = v.run;
  v.more = dir; renderStrip();
  let got;
  try { got = await engine.listPasses(v.grid, add[0], add[1], v.session.signal); }
  catch (e) {
    if (V === v && run === v.run && e.code !== "aborted") { v.more = 0; renderStrip(); toast(failText(e)); }
    return;
  }
  if (V !== v || run !== v.run) return;
  const have = new Set(v.passes.map(p => p.key)), fresh = got.filter(p => !have.has(p.key));
  v.passes = v.passes.concat(fresh).sort((a, b) => b.time - a.time);
  v.more = 0;
  if (!fresh.length) toast(dir < 0 ? "لا مرور أقدم في الأشهر الأربعة السابقة" : "لا مرور أحدث");
  renderStrip(); renderDates();
  await checkSky(fresh, run);
  if (V !== v || run !== v.run) return;
  I.refineSky(v.passes);
  tick(true);
}
// after every checked pass: refresh the dates and, while the pictures are still automatic, settle them
function tick(final) {
  const v = V;
  renderStrip(); renderDates(); renderData();
  if (!v.auto) return;
  const c = choose(v.passes, v.event), one = v.show === "single";
  if (!final && !(one ? c.after.done && (c.after.pass || c.before.done) : c.before.done && c.after.done)) return;
  let b = c.before.pass, a = c.after.pass;
  if (one && a) b = null;                            // one picture asked for: the clear one after the event, or the newest
  if (b === v.before && a === v.after && (v.shown.before || v.shown.after || v.load)) return;
  if (!b && !a) { if (final) { v.before = v.after = null; fail({code: "cloud"}); } return; }
  v.before = b; v.after = a;
  v.focus = v.active = a ? "after" : "before";
  renderDates(); renderStrip(); renderModes();
  loadPair();
}
function setSide(side, pass) {
  const v = V, other = side === "before" ? "after" : "before", o = v[other];
  if (pass && o && (side === "before" ? pass.time >= o.time : pass.time <= o.time)) {
    if (v.show !== "single") { toast("صورة «قبل» يجب أن تكون أقدم من «بعد»"); return; }
    v[other] = null;                                 // one picture on screen: the other date no longer fits and is let go
  }
  v[side] = pass; v.auto = false;
  if (pass) v.focus = side; else if (v.focus === side) v.focus = other;
  if (!v[v.active]) v.active = v.focus;
  syncRoute();
  renderDates(); renderStrip(); renderModes();
  loadPair();
}
function step(side, dir) {
  const v = V, cur = v[side];
  const list = v.passes.filter(p => p === cur || gradeOf(p) < 2 || gradeOf(p) === 3).sort((a, b) => a.time - b.time);
  const other = side === "before" ? v.after : v.before;
  const ok = p => !other || v.show === "single" || (side === "before" ? p.time < other.time : p.time > other.time);
  let i = cur ? list.indexOf(cur) + dir : dir > 0 ? 0 : list.length - 1;
  while (i >= 0 && i < list.length && !ok(list[i])) i += dir;
  if (i < 0 || i >= list.length) { toast(dir < 0 ? "لا مرور أقدم ضمن القائمة. اطلب «أقدم» من آخر شريط التواريخ." : "لا مرور أحدث"); return; }
  setSide(side, list[i]);
}
// the quick choices above the strip
function quick(kind) {
  const v = V;
  if (kind === "clear") {
    const p = latestClear(v.passes);
    if (!p) { toast(v.checked ? "لا صورة صافية ضمن القائمة. اطلب «أقدم» من آخر الشريط." : "ما زالت الصور تُفحص. بعد لحظات."); return; }
    const side = pairOn(v) || v.show !== "single" ? "after" : v.focus;
    if (v[side] === p) { toast("أحدث صورة صافية معروضة"); return; }
    if (side === "after" && v.before && v.before.time >= p.time) v.before = null;
    v.active = side;
    return setSide(side, p);
  }
  // the two pictures again as the app would choose them: around the event, or the last two clear ones
  const c = choose(v.passes, v.event);
  if (!c.before.pass && !c.after.pass) { toast(v.checked ? "لا صورة صافية ضمن القائمة." : "ما زالت الصور تُفحص. بعد لحظات."); return; }
  v.before = c.before.pass; v.after = c.after.pass; v.auto = true;
  v.focus = v.active = v.after ? "after" : "before";
  if (v.show === "single" && pairOn(v)) setShow("split", true);
  syncRoute(); renderDates(); renderStrip(); renderModes();
  loadPair();
}
function syncRoute() {
  const v = V, look = {show: v.show, combo: v.combo, layer: v.layer};
  const hash = v.incident ? routeOf({id: v.incident.id, ...look})
    : routeOf({lat: v.lat, lon: v.lon, half: v.half, before: v.before && v.before.date, after: v.after && v.after.date, name: v.title, ...look});
  try { history.replaceState(null, "", location.pathname + "#" + encodeURIComponent(hash)); } catch (e) { /* the link stays as it was */ }
}
// the two dates on screen (or the one), each with its own «أقدم» and «أحدث»; a tap makes it the
// side that a date tapped in the strip goes to
function renderDates() {
  const v = V, box = el("#baDates");
  if (!box) return;
  const pair = pairOn(v), sides = v.show === "single" && !pair ? [v.before && !v.after ? "before" : "after"] : ["before", "after"];
  const card = side => {
    const p = v[side], label = sides.length === 1 ? "الصورة" : side === "before" ? "قبل" : "بعد";
    return `<div class="ba-slot ${side}${v.active === side || sides.length === 1 ? " on" : ""}" data-act="side" data-side="${side}" role="button" tabindex="0" aria-pressed="${v.active === side || sides.length === 1}">
      <span class="k">${label}</span>
      <span class="d">${p ? `<b>${dateAr(p.time)}</b><small>${timeAr(p.time)} · ${esc(skyText(p))}${sensorText(p)}</small>`
        : `<b>—</b><small>${v.passes.length ? (side === "after" && v.event && v.checked ? "لم يمر القمر بصورة صافية بعد الحدث" : "لم تُحدَّد: اختر من الشريط") : "…"}</small>`}</span>
      <span class="st"><button class="ba-mini" type="button" data-act="step" data-side="${side}" data-dir="1" aria-label="مرور أحدث" title="أحدث">${ICON.newer}</button>
        <button class="ba-mini" type="button" data-act="step" data-side="${side}" data-dir="-1" aria-label="مرور أقدم" title="أقدم">${ICON.older}</button></span>
    </div>`;
  };
  box.innerHTML = `<div class="ba-slots">${sides.map(card).join("")}</div>
    <div class="ba-pills ba-quick" role="toolbar" aria-label="اختيار سريع">
      <button class="ba-pill" type="button" data-act="quick" data-q="clear">أحدث صورة صافية</button>
      <button class="ba-pill" type="button" data-act="quick" data-q="pair">${v.event ? "قبل الحدث وبعده" : "آخر صورتين صافيتين"}</button>
    </div>`;
}
// The date strip: every pass found, newest first, as a chip with its day, its satellite and a dot
// for the sky. Cloudy ones are dimmed but can still be chosen. «أقدم» at its end lists more.
function renderStrip() {
  const v = V, box = el("#baStrip");
  if (!box) return;
  const chips = stripOf(v.passes, {before: v.before, after: v.after});
  const clear = chips.filter(c => c.grade === 0).length, checking = chips.some(c => c.grade === 3);
  const old = el("#baDays"), at = old && !old.hidden ? old.scrollLeft : 0;
  const newer = v.passes.length && v.windows[v.windows.length - 1][1] < Date.now() - DAY;
  const chip = c => `${c.year ? `<span class="ba-year">${c.year}</span>` : ""}<button class="ba-day g${c.grade}${c.dim ? " dim" : ""}${c.mark ? " " + c.mark : ""}" type="button" role="option"
    data-act="take" data-key="${esc(c.key)}" aria-selected="${!!c.mark}" title="${esc(c.title)} · ${c.metres} م"><i class="dot"></i><b>${c.day}</b><span>${c.month}</span><small dir="ltr">${c.sat}</small>${c.mark ? `<em>${c.mark === "before" ? "قبل" : "بعد"}</em>` : ""}</button>`;
  box.innerHTML = `<div class="ba-striphead"><b>تواريخ المرور</b><span id="baCount">${chips.length ? `${chips.length} · ${clear} صافية${checking ? " · تُفحص…" : ""}` : ""}</span>
      <span class="ba-keys"><i class="g0"></i>صافية<i class="g1"></i>جزئية<i class="g2"></i>غائمة</span>
      <button class="ba-link" type="button" data-act="expand" aria-pressed="${!!v.expand}">${v.expand ? "شريط" : "عرض الكل"}</button></div>
    <div class="ba-days${v.expand ? " open" : ""}" id="baDays" role="listbox" aria-label="تواريخ مرور القمر، الأحدث أولاً">
      ${newer ? `<button class="ba-more" type="button" data-act="newer">${v.more > 0 ? "جارٍ…" : "أحدث"}</button>` : ""}
      ${chips.map(chip).join("")}
      ${v.passes.length || v.error ? `<button class="ba-more" type="button" data-act="older">${v.more < 0 ? "جارٍ…" : "أقدم<small>4 أشهر</small>"}</button>` : ""}
    </div>`;
  const now = el("#baDays");
  if (now && at) now.scrollLeft = at;
}

/* ---------- the pictures ---------- */
const PAIR_BANDS = ["blue", "green", "red", "nir08", "swir16", "swir22"];      // what the comparison of two dates needs
const HOT_BANDS = ["swir22", "swir16", "nir08"];
// every band array gets a number, so a picture or a result knows which arrays it was made from
const marks = new WeakMap();
let nextMark = 0;
const markOf = a => { if (!a) return 0; let m = marks.get(a); if (!m) marks.set(a, m = ++nextMark); return m; };
const marksOf = (scene, names) => names.map(b => markOf(scene[b])).join(".") + "/" + markOf(scene.scl);
function dropSide(side) {
  const v = V;
  delete v.shown[side];
  v.img[side].clear();
  v.hot[side] = []; v.hotKey[side] = "";
  v.pair = null; v.job = null; v.working = "";
}
// Load what the screen needs for the chosen dates, in steps (see stagesFor): each band is asked for
// on its own, so the picture appears as soon as its three bands are there and the progress is true.
// Bands already in memory come back at once; a load that was superseded is cancelled.
async function loadPair() {
  const v = V, gen = ++v.gen;
  // the load before this one is cancelled only after this one has asked for its first bands: what
  // both want keeps coming in (see the engine's store), the rest stops
  let old = v.load;
  const ctl = v.load = new AbortController(), leave = () => { if (old) { old.abort(); old = null; } };
  v.error = null;
  for (const k of ["before", "after"]) if (!v[k] || (v.shown[k] && v.shown[k].pass !== v[k])) dropSide(k);
  refresh();
  const sides = ["before", "after"].filter(k => v[k]);
  if (!sides.length) { leave(); v.busy = ""; v.load = null; showBusy(); return; }
  const stages = stagesFor(v.grid.res, v.lite, v.combo);
  try {
    for (const st of stages) {
      const quality = k => v[k].sensor === "landsat" ? "full" : st.quality;          // Landsat is 30 m either way: read once
      const res = k => v[k].sensor === "landsat" ? Math.max(30, v.grid.res) : quality(k) === "fast" ? Math.max(20, v.grid.res) : Math.max(10, v.grid.res);
      const todo = [];
      for (const k of sides) for (const name of st.names) {
        const sc = v.shown[k];
        if (!(sc && sc.pass === v[k] && sc.resOf[name] <= res(k))) todo.push([k, name]);
      }
      if (!todo.length) continue;
      let done = 0;
      const say = () => {
        v.busy = (st.what === "sharp" ? "جارٍ تحسين الدقة إلى 10 أمتار…" : "جارٍ تحميل الصور من الأرشيف…") + (done ? ` ${done} من ${todo.length}` : "");
        showBusy();
      };
      say();
      const jobs = todo.map(async ([k, name]) => {
        const pass = v[k], part = await engine.loadBands(pass, v.grid, [name], quality(k), ctl.signal);
        if (V !== v || gen !== v.gen) return;
        take(k, pass, part, [name]);
        done++; say();
        refresh();
      });
      leave();
      await Promise.all(jobs);
      if (V !== v || gen !== v.gen) return;
    }
    leave();
    v.busy = ""; v.load = null;
    showBusy(); renderData();
  } catch (e) {
    leave();
    if (V !== v || gen !== v.gen || e.code === "aborted") return;
    v.busy = ""; v.load = null;
    fail(e, "load");
  }
}
// put freshly read bands into the scene of that side (a band is never replaced by a coarser copy)
function take(side, pass, part, names) {
  const v = V, old = v.shown[side];
  const sc = old && old.pass === pass ? old : {pass, grid: v.grid, from: {}, resOf: {}, res: Infinity};
  for (const name of names.concat("scl")) {
    if (!part[name] || sc.resOf[name] <= part.res) continue;
    sc[name] = part[name]; sc.resOf[name] = part.res;
    if (part.from[name]) sc.from[name] = part.from[name];
  }
  sc.res = Math.min(sc.res, part.res);
  v.shown[side] = sc;
}
// the two scenes on screen that hold the bands of a view (for one brightness range over both dates)
function scenesFor(names) {
  return ["before", "after"].map(k => V.shown[k]).filter(sc => sc && I.hasBands(sc, names));
}
// the bands of the view on screen: band 8 only when every scene on screen holds it
function namesNow(combo) {
  const all = ["before", "after"].map(k => V.shown[k]).filter(Boolean);
  return I.comboBands(combo, all.length && all.every(sc => sc.nir) ? {nir: true} : {});
}
function toCanvas(rgba, n) {
  const c = document.createElement("canvas");
  c.width = c.height = n;
  c.getContext("2d").putImageData(new ImageData(rgba, n, n), 0, 0);
  return c;
}
// The picture of one side in one view, made once and kept until its bands (or the other date's:
// they share a brightness range) change. Null while the bands of this view are not there yet.
function picture(side, combo) {
  const v = V, sc = v.shown[side], names = namesNow(combo);
  if (!sc || !I.hasBands(sc, names)) return null;
  const index = !!I.COMBOS[combo].index, scenes = index ? [sc] : scenesFor(names);
  const key = [v.enhance && !index ? 1 : 0, ...scenes.map(s => marksOf(s, names))].join("|") + "@" + marksOf(sc, names);
  const have = v.img[side].get(combo);
  if (have && have.key === key) { v.img[side].delete(combo); v.img[side].set(combo, have); return have.canvas; }
  const n = v.grid.size;
  let rgba;
  if (index) rgba = I.indexImage(I.indexOf(sc, combo, names), combo, sc.scl);
  else {
    rgba = I.bandsImage(sc, names, v.enhance ? I.stretchRange(scenes, names) : I.stretchOf(scenes, names));
    if (v.enhance) I.sharpen(rgba, n);
  }
  v.img[side].set(combo, {key, canvas: toCanvas(rgba, n)});
  while (v.img[side].size > 3) v.img[side].delete(v.img[side].keys().next().value);       // the three views used last are kept
  return v.img[side].get(combo).canvas;
}
const hasPicture = () => !!(V && (picture("before", V.combo) || picture("after", V.combo)));
// the layer on top (what changed, or likely burnt ground), drawn once per result
function layerCanvas(kind) {
  const v = V, p = v.pair;
  if (!p || !p[kind]) return null;
  if (!p.img[kind]) p.img[kind] = toCanvas(kind === "burn" ? I.burnImage(p.burn) : I.changeImage(p.change), v.grid.size);
  return p.img[kind];
}
// The comparison of the two dates runs in a background worker made from the engine's own text, so
// the screen stays smooth; where a worker cannot start it runs here, after the picture is drawn.
const analyst = (() => {
  let worker = null, dead = false, seq = 0;
  const waiting = new Map();
  function open() {
    if (worker || dead) return worker;
    try {
      if (typeof Worker !== "function" || typeof Blob !== "function" || !root.URL || !root.URL.createObjectURL) throw new Error("no worker here");
      const url = root.URL.createObjectURL(new Blob([`self.RasadImagery=${I.source};self.RasadImagery.serve(self);`], {type: "text/javascript"}));
      worker = new Worker(url);
      worker.onmessage = e => {
        const w = waiting.get(e.data.id);
        if (!w) return;
        waiting.delete(e.data.id);
        if (e.data.error) w.here(); else w.resolve(e.data.result);
      };
      worker.onerror = () => { dead = true; worker = null; for (const w of waiting.values()) w.here(); waiting.clear(); };
    } catch (e) { dead = true; worker = null; }
    return worker;
  }
  function run(input) {
    return new Promise((resolve, reject) => {
      const here = () => setTimeout(() => { try { resolve(I.pairJob(input)); } catch (e) { reject(e); } }, 0);
      const w = open();
      if (!w) return here();
      const id = ++seq;
      waiting.set(id, {resolve, here});
      try { w.postMessage({id, ...input}); } catch (e) { waiting.delete(id); here(); }
    });
  }
  return {run};
})();
// Something changed (a band arrived, a date was dropped, the view was switched): draw what is in
// hand at once, then bring the flames and the comparison up to date.
function refresh() {
  const v = V;
  // flames at the moment of each picture
  for (const k of ["before", "after"]) {
    const sc = v.shown[k];
    if (!sc || !I.hasBands(sc, HOT_BANDS)) { v.hot[k] = []; v.hotKey[k] = ""; continue; }
    const key = marksOf(sc, HOT_BANDS);
    if (v.hotKey[k] !== key) { v.hot[k] = I.hotSpots(sc).slice(0, 40); v.hotKey[k] = key; }
  }
  const b = v.shown.before, a = v.shown.after;
  v.hotSplit = a && b ? splitHot(v.hot.after, v.hot.before) : null;
  // the comparison: once per pair of band sets; the last result stays on screen while a sharper one is worked out
  if (a && b && I.hasBands(b, PAIR_BANDS) && I.hasBands(a, PAIR_BANDS)) {
    const key = marksOf(b, PAIR_BANDS) + "|" + marksOf(a, PAIR_BANDS);
    if (!(v.pair && v.pair.key === key) && !(v.job && v.job.key === key)) {
      const job = v.job = {key}, pick = s => { const o = {scl: s.scl}; for (const name of PAIR_BANDS) o[name] = s[name]; return o; };
      const res = Math.max(a.res, b.res);
      v.working = "جارٍ حساب التغيّر بين الصورتين…";
      analyst.run({size: v.grid.size, res: v.grid.res, before: pick(b), after: pick(a)}).then(r => {
        if (V !== v || v.job !== job) return;        // the dates or the bands changed meanwhile
        r.change.grid = r.burn.grid = v.grid;
        v.pair = {key, change: r.change, burn: r.burn, res, img: {}};
        v.job = null; v.working = "";
        renderFind(); renderLegend(); renderMeasure(); showBusy(); paint();
      }, () => {
        if (V !== v || v.job !== job) return;
        v.job = null; v.working = "";
        showBusy(); renderFind();
      });
    }
  } else if (!(a && b)) { v.pair = null; v.job = null; v.working = ""; }
  renderFind(); renderLegend(); renderMeasure(); renderModeNote(); showBusy(); paint();
}
// The true sharpness of what is on screen, in metres: the coarsest of the bands of this view as they
// were read (a 20 m band stays 20 m in a 10 m picture, Landsat is 30 m, a wide box is coarser still).
function sharpness(names) {
  const v = V;
  let worst = v.grid.res;
  for (const k of ["before", "after"]) {
    const sc = v.shown[k];
    if (!sc || !I.hasBands(sc, names)) continue;
    const sensor = I.sensorOf(sc.pass);
    for (const b of names) worst = Math.max(worst, sc.resOf[b] || 0, (sensor.bands[sc.from[b] || b] || [0, 0, 0])[2]);
  }
  return worst;
}
function showBusy() {
  const v = V, any = hasPicture();
  if (v.error) return;
  const text = v.busy || v.working;
  if (text) veil(text, any); else if (any) veil("");
  const q = el("#baQ");
  if (!any) { q.hidden = true; return; }
  q.hidden = false;
  q.textContent = "دقة " + metresText(sharpness(namesNow(v.combo))) + (v.lite && pixelOf(v.half, false) < 20 ? " (توفير البيانات)" : "") + (v.enhance ? " · عرض محسَّن" : "");
}
// the bands on screen under their names on the satellite of that scene: ["B12", "B8A", "B04"]
function namesOn(sc) {
  const sensor = I.sensorOf(sc && sc.pass);
  return namesNow(V.combo).map(b => (sensor.bands[sc && sc.from && sc.from[b] || b] || ["?"])[0]);
}
function veil(text, soft) {
  const b = el("#baVeil");
  if (!b) return;
  b.hidden = !text;
  b.className = "ba-veil" + (soft ? " soft" : "");
  b.innerHTML = text ? `<div class="ba-spin" aria-hidden="true"></div><p>${esc(text)}</p>` : "";
}
function fail(e, retry) {
  const v = V;
  v.error = e; v.busy = ""; v.working = "";
  const b = el("#baVeil");
  b.hidden = false; b.className = "ba-veil";
  const text = e.code === "cloud" ? "لا صورة صافية لهذا الموقع في هذه المدة. اختر تاريخاً من شريط التواريخ أو اطلب تواريخ أقدم." : failText(e);
  b.innerHTML = `<p>${esc(text)}</p><div class="ba-acts">${retry === "older" || e.code === "cloud" ? `<button class="ba-btn" type="button" data-act="older">تواريخ أقدم</button>`
    : `<button class="ba-btn primary" type="button" data-act="retry" data-what="${retry || "start"}">إعادة المحاولة</button>`}</div>`;
  renderFind(); renderStrip();
}

/* ---------- what was found, in words: the summary card ---------- */
function renderFind() {
  const v = V, box = el("#baFind");
  if (!box) return;
  const b = v.shown.before, a = v.shown.after, p = v.pair, out = [`<h3 class="ba-h">ملخص التحليل</h3>`];
  const flames = `<b>${ICON.flame}`;
  if (!b && !a) {
    out.push(`<p>${v.error ? "لا صور معروضة." : v.show === "single" ? "تُجهَّز الصورة: أحدث صورة صافية للموقع." : "تُجهَّز الصورتان: أحدث صورة صافية قبل الحدث وأول صورة صافية بعده."}</p>`);
  } else if (a && b) {
    const other = a.pass.sensor === "landsat" || b.pass.sensor === "landsat";
    if (!p) out.push(`<div class="big">${v.working || v.busy ? "يُحسب التغيّر بين الصورتين…" : "تعذّر حساب التغيّر"}</div>`);
    else {
      const c = p.change, quiet = quietChange(c), coarse = !other && p.res > v.grid.res + 1;
      out.push(`<div class="big">${quiet ? "لا تغيّر واضح بين الصورتين" : `تغيّر مرصود: نحو ${areaText(c.areaHa)}`}</div>`);
      if (!quiet) out.push(`<div class="lg"><span><i style="background:#ff3b30"></i>صار أغمق: ${areaText(c.darkHa)}</span><span><i style="background:#22d3ee"></i>صار أفتح: ${areaText(c.brightHa)}</span><span>${num(c.share * 100, c.share < 0.01 ? 2 : 1)}% من المربع</span></div>`);
      if (c.clouds || c.compared < 0.9) out.push(`<p class="warn">غيوم أو ظلالها في إحدى الصورتين: قورن ${Math.round(c.compared * 100)}% من المربع، والتقدير أقل ثقة. اختر تاريخاً أصفى إن وُجد.</p>`);
      if (other) out.push(`<p>إحدى الصورتين من القمر الأمريكي Landsat (كل نقطة 30 م): التفاصيل أقل، والتقدير أقل ثقة.</p>`);
      if (coarse) out.push(`<p>تقدير أولي بدقة ${Math.round(p.res)} م${v.lite ? "" : "، يُحدَّث عند اكتمال التحميل"}.</p>`);
      if (!quiet && v.layer !== "change") out.push(`<button class="ba-btn" type="button" data-act="mode" data-mode="change">أظهر التغيّر على الصورة</button>`);
      // likely burnt ground: the drop of the burn ratio, by class
      const u = p.burn, calm = quietBurn(u);
      out.push(`<div class="ba-burn"><b>أثر احتراق محتمل (<bdi dir="ltr">dNBR</bdi>):</b> ${calm ? "لا أثر واضح" : `نحو ${areaText(u.areaHa)}`}${calm ? "" : `<div class="lg">${[1, 2, 3, 4].filter(k => u.classHa[k] > 0)
        .map(k => `<span><i style="background:${I.BURN_COLORS[k - 1]}"></i>${BURN_AR[k]}: ${areaText(u.classHa[k])}</span>`).join("")}</div>
        <small>قد يكون تغيّراً في الغطاء النباتي (حصاد، حرث، جفاف): مؤشر لا دليل. حُسب في ${Math.round(u.compared * 100)}% من المربع.</small>`}</div>`);
      if (!calm && v.layer !== "burn") out.push(`<button class="ba-btn" type="button" data-act="mode" data-mode="burn">أظهر أثر الاحتراق على الصورة</button>`);
    }
  } else if (b) {
    out.push(`<div class="big">صورة «قبل» فقط</div><p>${v.event ? "لم يمر القمر فوق الموقع بصورة صافية بعد الحدث حتى الآن. يمر كل يومين إلى خمسة أيام: أعد فتحها لاحقاً." : "اختر صورة «بعد» من التواريخ."}</p>`);
  } else if (v.show === "single") {
    out.push(`<div class="big">صورة واحدة</div><p>للمقارنة وحساب التغيّر اختر «فاصل» أو «جنباً إلى جنب»: تُضاف أقرب صورة صافية قبلها.</p>`);
  } else {
    out.push(`<div class="big">صورة «بعد» فقط</div><p>لا صورة صافية قبلها ضمن المدة. اطلب تواريخ أقدم من آخر شريط التواريخ.</p>`);
  }
  const ha = v.hot.after, hb = v.hot.before;
  if (a && ha.length) {
    const s = b ? v.hotSplit : null;
    const what = !s ? `${ha.length === 1 ? "موقع واحد" : ha.length + " مواقع"}`
      : [s.fresh ? `${s.fresh} لم ${s.fresh === 1 ? "يكن ظاهراً" : "تكن ظاهرة"} قبل` : "", s.old ? `${s.old} ${s.old === 1 ? "كان ظاهراً" : "كانت ظاهرة"} قبل أيضاً (شعلة غاز دائمة على الأرجح)` : ""].filter(Boolean).join("، ");
    out.push(`<p>${flames} لهب أو حرارة شديدة لحظة التقاط ${b ? "صورة «بعد»" : "الصورة"}:</b> ${what}.</p>`);
    const list = (s ? ha.filter(h => !h.old) : ha).slice(0, 3);
    if (list.length) out.push(`<div class="ba-acts">${list.map(h => { const at = `${h.lat.toFixed(5)}, ${h.lon.toFixed(5)}`;
      return `<button class="ba-btn" type="button" data-act="copy" data-text="${at}" dir="ltr">${at}</button>`; }).join("")}</div>`);
    if (v.combo === "color") out.push(`<button class="ba-btn" type="button" data-act="mode" data-mode="swir">أظهرها بالأشعة تحت الحمراء</button>`);
  } else if (b && !a && hb.length) {
    out.push(`<p>${flames} لهب أو حرارة شديدة في صورة «قبل»:</b> ${hb.length === 1 ? "موقع واحد" : hb.length + " مواقع"} (شعلات الغاز تظهر هكذا دائماً).</p>`);
  }
  if (v.incident && (v.incident.place === "sea" || v.incident.place === "coast") && (a || b))
    out.push(`<p>في البحر تتحرك السفينة: أحدث صورة بعد الحدث (دخان، بقعة، السفينة نفسها) أنفع من المقارنة.</p>`);
  if (v.incident && v.incident.best !== "polar" && (a || b))
    out.push(`<p>موقع هذا الحدث تقريبي (نحو 3 كم): ابحث عن الأثر في كامل المربع، أو وسّعه.</p>`);
  if (a || b) {
    // the dates, the satellites and how clear each is; then the standing cautions
    const line = (label, sc) => `<dt>${label}</dt><dd>${dateAr(sc.pass.time)} · <bdi dir="ltr">${esc(satName(sc.pass))}</bdi> · صفاء ${clearPct(sc.pass) ?? "—"}%</dd>`;
    const scene = a || b, landsat = [a, b].some(s => s && s.pass.sensor === "landsat");
    out.push(`<dl class="ba-facts">${b ? line(a ? "قبل" : "الصورة", b) : ""}${a ? line(b ? "بعد" : "الصورة", a) : ""}
      <dt>التركيبة</dt><dd>${COMBO_AR[v.combo].name} (<bdi dir="ltr">${esc(namesOn(scene).join(" · "))}</bdi>)</dd></dl>`);
    out.push(`<ul class="ba-caveats">${caveatsOf({pair: !!(a && b), landsat, pixel: Math.max(v.grid.res, landsat ? 30 : 10), burn: !!(p && a && b), enhance: v.enhance}).map(t => `<li>${esc(t)}</li>`).join("")}</ul>`);
  }
  box.innerHTML = out.join("");
}
// what the colours on the picture mean: under the picture, for the view and the layer on screen
function renderLegend() {
  const v = V, box = el("#baLegend");
  if (!box) return;
  const out = [], c = COMBO_AR[v.combo], sw = (color, text) => `<span><i style="background:${color}"></i>${text}</span>`;
  if (hasPicture()) {
    if (c.ends) {
      const r = I.RAMPS[v.combo], pct = x => ((x - r.min) / (r.max - r.min) * 100).toFixed(1);
      const ticks = (v.combo === "ndvi" ? [0, 0.3, 0.6, 0.9] : [-0.5, 0, 0.5]).map(t => `<u style="left:${pct(t)}%">${t}</u>`).join("");
      out.push(`<div class="ba-ramp"><span>${c.ends[0]}</span><div class="bar" dir="ltr"><i style="background:linear-gradient(to right,${r.stops.map(([x, col]) => `${col} ${pct(x)}%`).join(",")})"></i>${ticks}</div><span>${c.ends[1]}</span></div>`,
        sw(`rgb(${I.MASK_COLORS.cloud})`, "غيم"));
      if (v.combo === "nbr") out.push(sw(`rgb(${I.MASK_COLORS.water})`, "ماء"));
    } else for (const [color, text] of c.legend) out.push(sw(color, text));
    if (v.layer === "change" && v.pair) out.push(sw("#ff3b30", "صار أغمق"), sw("#22d3ee", "صار أفتح"));
    if (v.layer === "burn" && v.pair) {
      out.push(`<span class="ba-lgk">أثر احتراق محتمل:</span>`, ...[1, 2, 3, 4].map(k => sw(I.BURN_COLORS[k - 1], BURN_AR[k])));
      if (v.pair.burn.clouds) out.push(`<span><i class="hatch"></i>غيم: لم يُقارن</span>`);
    }
    if (marksOn(v) && (v.hot.before.length || v.hot.after.length)) out.push(`<span><i class="ring"></i>لهب أو حرارة شديدة</span>`);
  }
  box.innerHTML = out.join("");
  box.hidden = !out.length;
}

/* ---------- drawing ---------- */
// the stage in CSS pixels and the canvas in device pixels
function sizeCanvas() {
  const cv = el("#baCanvas"), st = el("#baStage");
  if (!cv || !st) return null;
  const w = st.clientWidth || 0, h = st.clientHeight || w, dpr = Math.min(3, root.devicePixelRatio || 1);
  const W = Math.max(64, Math.round(w * dpr)), H = Math.max(64, Math.round(h * dpr));
  if (cv.width !== W) cv.width = W;
  if (cv.height !== H) cv.height = H;
  return {w, h, W, H, dpr: W / Math.max(1, w)};
}
// which pictures are on screen now, and where the divider is (0 = all «قبل», 1 = all «بعد»)
function viewNow() {
  const v = V, b = picture("before", v.combo), a = picture("after", v.combo), both = !!(a && b);
  let f = both ? v.split : a ? 1 : 0;
  if (both && v.show === "blink") f = v.blinkOn ? 1 : 0;
  if (both && v.show === "single") f = v.focus === "after" ? 1 : 0;
  return {a, b, both, f, two: both && v.show === "side"};
}
// Marking on the high-detail picture (the owner, 2 Jan 2027: «عندما احدده من صور القمر الاوربي لا تكون
// العلامة بالمكان الصح»: at 10 m a pixel a building is a dot). The map's picture of the part in view lies
// over the satellite's, the marks are drawn on it with the same tools, and it is asked again, closer, as
// the view moves. The marks are kept in latitude and longitude, so they hold on every picture.
const place0 = tag => { tag.style.top = tag.style.right = tag.style.left = ""; };
function refShow(on) {
  const v = V;
  if (!v.grid || !hasPicture()) return;
  v.refOn = !!on; v.refPic = v.refOn ? v.refPic : null; v.refBad = false; v.refRun++;
  if (!v.refOn) v.refFilm = null;
  if (v.tool === "mark") renderMeasure();
  paint();
  if (v.refOn) loadRef();
}
async function loadRef() {
  const v = V, run = ++v.refRun, st = el("#baStage"), part = viewWindow(v);
  const side = Math.round(Math.max((st && st.clientWidth) || 720, (st && st.clientHeight) || 0) * Math.min(2, root.devicePixelRatio || 1));
  const pic = await refImage(v, 20000, side, part);
  if (V !== v || !v.refOn || run !== v.refRun) return;
  if (pic) v.refPic = pic;
  v.refBad = !pic; v.refAsked = part;
  if (!v.refPic) toast("تعذّر تحميل الصورة المرجعية لهذا المكان. تأكد من الاتصال وحاول مرة أخرى.");
  if (v.tool === "mark") renderMeasure();
  paint();
}
// the view left the part in hand, or went much closer than it: the picture of the new view, once it rests
function refreshRef() {
  const v = V, w = v.refAsked, now = viewWindow(v);
  if (!w || v.draft) return;
  const out = now[0] < w[0] - 0.002 || now[1] < w[1] - 0.002 || now[2] > w[2] + 0.002 || now[3] > w[3] + 0.002;
  if (!out && (now[2] - now[0]) > (w[2] - w[0]) * 0.72) return;
  clearTimeout(v.refTimer);
  v.refTimer = setTimeout(() => { if (V === v && v.refOn) loadRef(); }, 350);
}
function paint() {
  const v = V, cv = el("#baCanvas"), st = el("#baStage");
  if (!v || !cv) return;
  const now = viewNow(), cls = "ba-stage" + (now.two ? " side" : "");
  if (st.className !== cls) st.className = cls;                    // two panes: the stage takes another shape
  const size = sizeCanvas(), {W, H, dpr} = size, g = cv.getContext("2d");
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.fillStyle = "#05080d"; g.fillRect(0, 0, W, H);
  const {a, b, both, f} = now;
  const tagB = el("#baTagB"), tagA = el("#baTagA"), handle = el("#baHandle"), scale = el("#baScale");
  if (!a && !b) { tagA.hidden = tagB.hidden = handle.hidden = scale.hidden = true; return; }
  const refOn = v.refOn && v.refPic, n = v.grid.size, panes = panesOf(refOn ? "single" : v.show, size.w, size.h, both && !refOn);
  v.panes = panes;
  clampView();
  if (refOn) {                                                     // the high-detail picture, to mark the place on it
    drawPanes(g, panes, a ? 1 : 0, dpr, {a, b, W, H, plain: true});      // the satellite's where it does not reach
    drawPanes(g, panes, 0, dpr, {a: null, b: v.refPic, W, H, smooth: true, refB: true});
    refreshRef();
    tagB.hidden = handle.hidden = true; tagA.hidden = false; place0(tagA);
    tagA.textContent = "الصورة المرجعية · أقدم، تاريخها غير محدد";
  } else drawPanes(g, panes, f, dpr, {a, b, W, H});
  // labels, divider, scale
  const label = side => (both || v.show !== "single" ? (side === "before" ? "قبل · " : "بعد · ") : "") + dateAr(v.shown[side].pass.time);
  // a label sits in the top right corner of its pane; with one pane the stylesheet places the two
  const place = (tag, pane) => {
    tag.style.top = pane ? (pane.y + 8) + "px" : "";
    tag.style.right = pane ? (size.w - pane.x - pane.w + 8) + "px" : "";
    tag.style.left = pane ? "auto" : "";
  };
  if (refOn) { /* its label is set above */ }
  else if (panes.length === 2) {
    tagB.hidden = tagA.hidden = false;
    place(tagB, panes[0]); place(tagA, panes[1]);
  } else {
    tagB.hidden = !b || f > 0.94; tagA.hidden = !a || f < 0.06;
    place(tagB, null); place(tagA, null);
  }
  if (b && !refOn) tagB.textContent = label("before");
  if (a && !refOn) tagA.textContent = label("after");
  handle.hidden = !both || v.show !== "split" || !!refOn;
  handle.style.left = (f * 100) + "%";
  handle.setAttribute("aria-valuenow", String(Math.round(f * 100)));
  const first = panes[0], bar = scaleBar(v.grid.res * n / (Math.max(first.w, first.h) * v.zoom), 110);
  scale.hidden = false;
  scale.innerHTML = `${bar.label}<i style="width:${bar.px.toFixed(1)}px"></i>`;
}
// The pictures of the stage: its one or two panes, as the user framed them (zoom and pan), the
// divider at f, the layer, the hot rings, the place's ticks and what the tools drew. `dpr` is the
// canvas pixels per stage point; (ox0, oy0) where the stage begins on the canvas. The screen and
// the film to save both draw with it, so the film is exactly what was on the screen. `cam` ({zoom, cx,
// cy}): a film's own camera instead of the view on screen (the reference film's move in to the marks).
function drawPanes(g, panes, f, dpr, {a, b, W, H, ox0 = 0, oy0 = 0, layerAlpha = 1, smooth = false, refB = false, plain = false, cam = null}) {
  const v = V, n = v.grid.size, showMarks = marksOn(v), c = cam || v;
  for (const pane of panes) {
    const px = ox0 + pane.x * dpr, py = oy0 + pane.y * dpr, pw = pane.w * dpr, ph = pane.h * dpr;
    const s = Math.max(pw, ph) / n * c.zoom, ox = px + pw / 2 - c.cx * n * s, oy = py + ph / 2 - c.cy * n * s;
    const X = pane.side ? (pane.side === "after" ? pw : 0) : Math.round(f * pw);       // «بعد» is drawn left of X, «قبل» right of it
    g.save(); g.beginPath(); g.rect(px, py, pw, ph); g.clip();
    g.imageSmoothingEnabled = smooth || s < 3.5 * dpr; g.imageSmoothingQuality = "high";
    const flames = side => {
      if (!showMarks || plain) return;
      g.lineWidth = 2 * dpr; g.strokeStyle = "#ffd60a";
      for (const h of v.hot[side]) {
        g.beginPath(); g.arc(ox + h.x * s, oy + h.y * s, Math.max(9 * dpr, Math.sqrt(h.pixels) * s * 0.9), 0, 6.2832); g.stroke();
      }
    };
    if (b && X < pw) {
      g.save(); g.beginPath(); g.rect(px + X, py, pw - X, ph); g.clip();
      const w = b.win || [0, 0, 1, 1];                                  // the high-detail reference may cover only the part in view
      g.drawImage(b, ox + w[0] * n * s, oy + w[1] * n * s, (w[2] - w[0]) * n * s, (w[3] - w[1]) * n * s);
      if (!refB) flames("before"); g.restore();      // no rings on the high-detail reference
    }
    if (a && X > 0) {
      g.save(); g.beginPath(); g.rect(px, py, X, ph); g.clip();
      g.drawImage(a, ox, oy, n * s, n * s);
      const layer = !plain && v.layer && layerCanvas(v.layer);
      if (layer && layerAlpha > 0) {
        g.globalAlpha = layerAlpha;
        g.fillStyle = "rgba(5,8,13,.3)"; g.fillRect(px, py, X, ph);
        g.imageSmoothingEnabled = false;
        g.drawImage(layer, ox, oy, n * s, n * s);
        g.imageSmoothingEnabled = smooth || s < 3.5 * dpr;
        g.globalAlpha = 1;
      }
      flames("after"); g.restore();
    }
    // four ticks around the place itself (the centre is left free to look at); not on a wide overview
    const cx = ox + n / 2 * s, cy = oy + n / 2 * s;
    g.lineCap = "round";
    if (!plain && v.half <= 5 && v.ticks) for (const [w, col] of [[4 * dpr, "rgba(0,0,0,.55)"], [2 * dpr, "#fff"]]) {
      g.lineWidth = w; g.strokeStyle = col; g.beginPath();
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { g.moveTo(cx + dx * 12 * dpr, cy + dy * 12 * dpr); g.lineTo(cx + dx * 22 * dpr, cy + dy * 22 * dpr); }
      g.stroke();
    }
    if (!plain) drawTools(g, ox, oy, s, dpr, {x: px, y: py, w: pw, h: ph});
    g.restore();
  }
  if (panes.length === 2) {                                        // the line between the two panes
    g.fillStyle = "#05080d";
    if (panes[0].x) g.fillRect(ox0 + panes[1].w * dpr, oy0, (panes[0].x - panes[1].w) * dpr, H); else g.fillRect(ox0, oy0 + panes[0].h * dpr, W, (panes[1].y - panes[0].h) * dpr);
  }
}
// what the tool in hand has put on the picture: the measured line, the area, the inspected point
function drawTools(g, ox, oy, s, dpr, box) {
  const v = V, at = p => [ox + p.x * s, oy + p.y * s];
  const stroke = (pts, close, fill) => {
    for (const [w, col] of [[5 * dpr, "rgba(0,0,0,.6)"], [2.5 * dpr, "#ffd60a"]]) {
      g.lineWidth = w; g.strokeStyle = col; g.fillStyle = col; g.lineJoin = "round";
      if (pts.length > 1) {
        g.beginPath(); g.moveTo(pts[0][0], pts[0][1]);
        for (const [x, y] of pts.slice(1)) g.lineTo(x, y);
        if (close) g.closePath();
        g.stroke();
      }
      for (const [x, y] of pts) { g.beginPath(); g.arc(x, y, w * 1.6, 0, 6.2832); g.fill(); }
    }
    if (fill && pts.length > 2) {
      g.fillStyle = "rgba(255,214,10,.16)"; g.beginPath(); g.moveTo(pts[0][0], pts[0][1]);
      for (const [x, y] of pts.slice(1)) g.lineTo(x, y);
      g.closePath(); g.fill();
    }
  };
  if (v.tool === "measure" && v.measure && v.measure.pts.length) stroke(v.measure.pts.map(at), false, false);
  if (v.tool === "area" && v.area && v.area.pts.length) stroke(v.area.pts.map(at), v.area.pts.length > 2, true);
  const cross = (p, col, r) => {
    const [x, y] = at(p);
    for (const [w, c] of [[4 * dpr, "rgba(0,0,0,.6)"], [2 * dpr, col]]) {
      g.lineWidth = w; g.strokeStyle = c;
      g.beginPath(); g.arc(x, y, r * dpr, 0, 6.2832);
      g.moveTo(x - (r + 7) * dpr, y); g.lineTo(x - (r - 3) * dpr, y); g.moveTo(x + (r - 3) * dpr, y); g.lineTo(x + (r + 7) * dpr, y);
      g.moveTo(x, y - (r + 7) * dpr); g.lineTo(x, y - (r - 3) * dpr); g.moveTo(x, y + (r - 3) * dpr); g.lineTo(x, y + (r + 7) * dpr);
      g.stroke();
    }
  };
  for (const note of v.notes.concat(v.draft ? [v.draft] : [])) drawNote(g, note, at, dpr, box);
  if (v.tool === "probe" && v.probe) cross(v.probe, "#40d6ec", 9);
  if (v.hover && v.panes && v.panes.length === 2) cross(v.hover, "#fff", 6);       // the pointer, mirrored in the other pane
}
// a mark kept in latitude and longitude, so it stays on its place when the area moves or is resized
// (a circle is kept by the corners of its box, so whatever asks where a mark is treats it as a rectangle)
const isBox = note => note.kind !== "arrow";
function notePoints(note) {
  const v = V;
  return [note.a, note.b].map(q => { const [x, y] = I.gridPixel(v.grid, q.lat, q.lon); return {x, y}; });
}
// a thin rectangle or a clean arrow, in its colour over a dark edge so it reads on any ground, with
// the few words the owner wrote for it beside it
function drawNote(g, note, at, k, box) {
  const [p, q] = notePoints(note).map(at);
  g.save(); g.lineJoin = "round"; g.lineCap = "round";
  for (const [w, col] of [[3.2 * k, "rgba(0,0,0,.5)"], [1.4 * k, note.color]]) {             // thin (the owner's wish of 12 Dec 2026)
    g.lineWidth = w; g.strokeStyle = col; g.fillStyle = col;
    if (note.kind === "circle") {
      g.beginPath(); g.ellipse((p[0] + q[0]) / 2, (p[1] + q[1]) / 2, Math.abs(q[0] - p[0]) / 2, Math.abs(q[1] - p[1]) / 2, 0, 0, 6.2832); g.stroke();
    } else if (note.kind === "rect") {
      g.strokeRect(Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.abs(q[0] - p[0]), Math.abs(q[1] - p[1]));
    } else {
      const len = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1, ux = (q[0] - p[0]) / len, uy = (q[1] - p[1]) / len;
      const head = Math.min(len * 0.45, 18 * k), wide = head * 0.62;
      const bx = q[0] - ux * head, by = q[1] - uy * head;
      g.beginPath(); g.moveTo(p[0], p[1]); g.lineTo(bx, by); g.stroke();
      g.beginPath(); g.moveTo(q[0], q[1]); g.lineTo(bx - uy * wide, by + ux * wide); g.lineTo(bx + uy * wide, by - ux * wide); g.closePath();
      if (w > 3 * k) { g.lineWidth = 3 * k; g.stroke(); } else g.fill();
    }
  }
  if (note.label) noteLabel(g, note, p, q, k, box);
  g.restore();
}
// the words of a mark («مبنى 4 · ظهرت بين 20/11 و25/11»): a dark tab beside the rectangle, on the side
// that has room in the picture, or past the arrow's tail
function noteLabel(g, note, p, q, k, box) {
  g.font = `700 ${Math.round(13 * k)}px ${looks().display}`;
  g.direction = "rtl"; g.textAlign = "center"; g.textBaseline = "middle";
  const w = g.measureText(note.label).width + 18 * k, h = 26 * k, gap = 7 * k;
  let x, y;
  if (isBox(note)) {
    const left = Math.min(p[0], q[0]), right = Math.max(p[0], q[0]);
    y = (p[1] + q[1]) / 2;
    x = !box || right + gap + w <= box.x + box.w || left - gap - w < box.x ? right + gap + w / 2 : left - gap - w / 2;
  } else {
    const len = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1, ux = (q[0] - p[0]) / len, uy = (q[1] - p[1]) / len;
    x = p[0] - ux * (gap + w / 2); y = p[1] - uy * (gap + h / 2);
  }
  if (box) { x = Math.min(Math.max(x, box.x + w / 2 + 2 * k), box.x + box.w - w / 2 - 2 * k); y = Math.min(Math.max(y, box.y + h / 2 + 2 * k), box.y + box.h - h / 2 - 2 * k); }
  g.fillStyle = "rgba(5,8,13,.86)";
  g.beginPath();
  if (g.roundRect) g.roundRect(x - w / 2, y - h / 2, w, h, 6 * k); else g.rect(x - w / 2, y - h / 2, w, h);
  g.fill();
  g.fillStyle = note.color; g.fillText(note.label, x, y + k);
  g.textBaseline = "alphabetic";
}
BA.resize = () => { if (V) paint(); };
BA._film = {drawRefFilm, refLook, refNow: (budget, part) => refImage(V, budget, 0, part), logoPattern, marksBox: () => marksBox(V), closeWindow: () => closeWindow(V), openWindow: () => openWindow(V), pushSteps, refShow, camAt, filmScenes: (passes, say) => filmScenes(V, passes, null, say || (() => {})), filmPictures: scenes => filmPictures(V, scenes),
  filmPasses: () => V.passes.filter(p => (V.filmKeys || []).includes(p.key)).sort((a, b) => a.time - b.time), filmFrame, filmLook, filmCanvas, filmNeed, filmPlan};     // for the tests: the reference film drawn on a stand-in canvas

/* ---------- touch: drag the divider, pinch and pan, tap for the tool in hand ---------- */
// The view may run a little past the pictures' edge (the map goes on there): let go past it and the
// area moves to where the view is, with the same dates, size and settings («التحرك في الخريطة»).
const OVER = 0.35;
function clampView() {
  const v = V, pane = (v.panes && v.panes[0]) || {w: 1, h: 1};
  v.zoom = Math.min(10, Math.max(1, v.zoom));
  const share = sharesOf(pane, v.zoom);
  v.cx = Math.min(1 - share.x / 2 + OVER, Math.max(share.x / 2 - OVER, v.cx));
  v.cy = Math.min(1 - share.y / 2 + OVER, Math.max(share.y / 2 - OVER, v.cy));
}
function movedOut() {
  const v = V, pane = (v.panes && v.panes[0]) || {w: 1, h: 1}, share = sharesOf(pane, v.zoom), m = 0.12;
  return v.cx < share.x / 2 - m || v.cx > 1 - share.x / 2 + m || v.cy < share.y / 2 - m || v.cy > 1 - share.y / 2 + m;
}
function moveArea() {
  const v = V, n = v.grid.size, [lat, lon] = I.gridPoint(v.grid, v.cx * n, v.cy * n);
  v.lat = lat; v.lon = lon; v.cx = v.cy = 0.5; v.incident = null; v.title = v.title || "";
  v.want = {before: v.before && v.before.date, after: v.after && v.after.date};
  if (!v.want.before && !v.want.after) v.auto = true;
  toast("صور المنطقة الجديدة…");
  syncRoute(); renderChrome(); start();
}
// the pane under a point of the screen, and that point in the picture's own points
function paneAt(clientX, clientY) {
  const v = V, r = el("#baStage").getBoundingClientRect(), x = clientX - r.left, y = clientY - r.top;
  const panes = v.panes && v.panes.length ? v.panes : [{x: 0, y: 0, w: r.width, h: r.height}];
  const pane = panes.find(p => x >= p.x && x <= p.x + p.w && y >= p.y && y <= p.y + p.h) || panes[0];
  return {pane, x, y, r};
}
function pointAt(clientX, clientY) {
  const v = V, {pane, x, y} = paneAt(clientX, clientY), n = v.grid.size, s = Math.max(pane.w, pane.h) / n * v.zoom;
  return {x: v.cx * n + (x - pane.x - pane.w / 2) / s, y: v.cy * n + (y - pane.y - pane.h / 2) / s};
}
function zoomAt(z, clientX, clientY) {
  const v = V, {pane, x, y} = paneAt(clientX, clientY), side = Math.max(pane.w, pane.h);
  const dx = x - pane.x - pane.w / 2, dy = y - pane.y - pane.h / 2;
  const ux = v.cx + dx / (side * v.zoom), uy = v.cy + dy / (side * v.zoom), was = v.zoom > 1.01;
  v.zoom = Math.min(10, Math.max(1, z));
  v.cx = ux - dx / (side * v.zoom); v.cy = uy - dy / (side * v.zoom);
  clampView(); paint();
  if (was !== v.zoom > 1.01) renderTools();
}
function bindStage() {
  const st = el("#baStage"), pts = new Map();
  let drag = null, pinch = null, lastTap = 0, lastX = 0, lastY = 0, queued = false;
  const splitTo = e => { const r = st.getBoundingClientRect(); V.split = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)); paint(); };
  st.addEventListener("pointerdown", e => {
    if (!V || e.target.closest("button")) return;
    st.setPointerCapture(e.pointerId);
    pts.set(e.pointerId, {x: e.clientX, y: e.clientY});
    if (pts.size === 2) {
      const [p, q] = [...pts.values()];
      pinch = {d: Math.hypot(p.x - q.x, p.y - q.y) || 1, zoom: V.zoom}; drag = null;
    } else if (pts.size === 1) {
      const onHandle = !!e.target.closest("#baHandle"), now = viewNow(), both = now.both && V.show === "split";
      if (V.tool === "mark" && !onHandle && V.grid && hasPicture()) {        // a mark is drawn from where the finger lands
        const [lat, lon] = I.gridPoint(V.grid, ...Object.values(pointAt(e.clientX, e.clientY)));
        drag = {from: pointAt(e.clientX, e.clientY)};
        V.draft = {kind: V.mark.kind, color: V.mark.color, a: {lat, lon}, b: {lat, lon}, ...(V.markText ? {label: V.markText} : {})};
        drag = {mode: "mark", moved: false, far: 0, from: drag.from};
        return;
      }
      drag = {mode: both && (onHandle || (V.zoom <= 1.01 && !V.tool)) ? "split" : "pan", moved: false, far: 0, handle: onHandle};
      if (drag.mode === "split" && !onHandle) splitTo(e);
    }
  });
  st.addEventListener("pointermove", e => {
    if (!V) return;
    const p = pts.get(e.pointerId);
    if (!p) {                                         // a mouse moving over the picture, no button down
      if (e.pointerType !== "mouse" || !V.grid || !hasPicture()) return;
      V.hover = pointAt(e.clientX, e.clientY);
      if (V.tool === "probe") V.probe = V.hover;
      if ((V.tool === "probe" || (V.panes && V.panes.length === 2)) && !queued) {
        queued = true;
        later(() => { queued = false; if (!V) return; if (V.tool === "probe") renderMeasure(); paint(); });
      }
      return;
    }
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    p.x = e.clientX; p.y = e.clientY;
    if (pinch && pts.size === 2) {
      const [a, b] = [...pts.values()];
      zoomAt(pinch.zoom * Math.hypot(a.x - b.x, a.y - b.y) / pinch.d, (a.x + b.x) / 2, (a.y + b.y) / 2);
    } else if (drag) {
      drag.far += Math.abs(dx) + Math.abs(dy);
      if (drag.far > 6) drag.moved = true;
      if (drag.mode === "split") splitTo(e);
      else if (drag.mode === "mark") {
        const p1 = pointAt(e.clientX, e.clientY), c = drag.from, at = (x, y) => { const [lat, lon] = I.gridPoint(V.grid, x, y); return {lat, lon}; };
        if (V.draft.kind === "circle") {                            // from its middle outwards
          const rad = Math.hypot(p1.x - c.x, p1.y - c.y);
          V.draft.a = at(c.x - rad, c.y - rad); V.draft.b = at(c.x + rad, c.y + rad);
        } else V.draft.b = at(p1.x, p1.y);
        paint();
      } else {
        const {pane} = paneAt(e.clientX, e.clientY), side = Math.max(pane.w, pane.h);
        V.cx -= dx / (side * V.zoom); V.cy -= dy / (side * V.zoom); clampView(); paint();
      }
    }
  });
  const up = e => {
    if (!pts.delete(e.pointerId) || !V) return;
    if (pts.size < 2) pinch = null;
    if (!pts.size) {
      const now = Date.now(), tap = drag && !drag.moved && !drag.handle && e.type === "pointerup";
      if (drag && drag.mode === "mark") {                           // the mark is kept when it has a size
        const d = V.draft, [p, q] = d ? notePoints(d) : [{x: 0, y: 0}, {x: 0, y: 0}];
        // on the high-detail picture a mark may be as small as a building: less than a satellite pixel a side
        if (d && e.type === "pointerup" && Math.hypot(q.x - p.x, q.y - p.y) >= (V.refOn ? 0.6 : 3)) { V.notes.push(d); renderMeasure(); }
        V.draft = null; drag = null; paint();
        return;
      }
      if (drag && drag.mode === "pan" && drag.moved && e.type === "pointerup" && movedOut()) { drag = null; moveArea(); return; }
      if (tap && V.tool && V.grid && hasPicture()) {                // a tap with a tool in hand: a point for it
        tapTool(pointAt(e.clientX, e.clientY));
      } else if (drag && e.type === "pointerup" && now - lastTap < 320 && Math.hypot(e.clientX - lastX, e.clientY - lastY) < 30) {
        zoomAt(V.zoom > 1.5 ? 1 : 3, e.clientX, e.clientY); lastTap = 0;      // double tap
      } else { lastTap = now; lastX = e.clientX; lastY = e.clientY; }
      drag = null;
    } else drag = {mode: "pan", moved: true};
  };
  st.addEventListener("pointerup", up); st.addEventListener("pointercancel", up);
  st.addEventListener("pointerleave", () => { if (V && V.hover) { V.hover = null; if (V.panes && V.panes.length === 2) paint(); } });
  st.addEventListener("wheel", e => { if (!V) return; e.preventDefault(); zoomAt(V.zoom * (e.deltaY < 0 ? 1.25 : 0.8), e.clientX, e.clientY); }, {passive: false});
  el("#baHandle").addEventListener("keydown", e => {
    const d = e.key === "ArrowLeft" ? -0.04 : e.key === "ArrowRight" ? 0.04 : 0;
    if (d) { e.preventDefault(); V.split = Math.min(1, Math.max(0, V.split + d)); paint(); }
  });
}
function tapTool(p) {
  const v = V;
  if (v.tool === "measure") {
    if (!v.measure || v.measure.pts.length >= 2) v.measure = {pts: []};
    v.measure.pts.push(p);
  } else if (v.tool === "area") {
    if (!v.area) v.area = {pts: []};
    v.area.pts.push(p);
  } else if (v.tool === "probe") v.probe = p;
  renderMeasure(); paint();
}
function setTool(tool) {
  const v = V;
  v.tool = v.tool === tool ? "" : tool;
  if (v.tool === "measure") v.measure = {pts: []};
  if (v.tool === "area") v.area = {pts: []};
  if (v.tool !== "probe") v.probe = null;
  renderTools(); renderMeasure(); paint();
}
function blinkOn() {
  const v = V;
  clearInterval(v.blinkTimer);
  v.blinkTimer = setInterval(() => { if (V !== v) return clearInterval(v.blinkTimer); v.blinkOn = !v.blinkOn; paint(); }, 800);
}
// how the pictures are shown; a comparison needs two dates: the missing one is the clear pass nearest before (or after)
function setShow(show, quiet) {
  const v = V;
  if (!SHOWS.includes(show) || v.show === show) return;
  v.show = show;
  clearInterval(v.blinkTimer); v.blinkOn = false;
  if (show === "blink") blinkOn();
  if (show !== "single" && !pairOn(v) && (v.before || v.after) && !quiet) {
    const have = v.after ? "after" : "before", need = have === "after" ? "before" : "after";
    const partner = partnerOf(v.passes, need, v[have], v.event);
    if (partner) { v[need] = partner; v.auto = false; }
    else toast(need === "before" ? "لا صورة صافية أقدم ضمن القائمة: اطلب «أقدم» من آخر الشريط" : "لا صورة صافية أحدث بعد");
  }
  v.active = v[v.active] ? v.active : v.focus;
  if (quiet) { renderViews(); return; }
  syncRoute();
  renderViews(); renderDates(); renderStrip(); renderModes();
  loadPair();
}
// a band combination, or a layer on top (tapped again, the layer goes away)
function setMode(mode) {
  const v = V;
  if (LAYERS.includes(mode)) {
    if (!pairOn(v)) { toast("هذه الطبقة تحتاج صورتين: قبل وبعد"); return; }
    v.layer = v.layer === mode ? "" : mode;
  } else if (COMBOS.includes(mode)) {
    const why = comboNote(mode, [v.before, v.after]);
    if (why) { toast(why); return; }
    if (mode === "color" && v.combo === "color") v.layer = "";       // «ألوان طبيعية» again: the plain picture
    v.combo = mode;
  } else return;
  syncRoute();
  renderModes(); renderFind(); renderLegend(); showBusy(); paint();
  loadPair();                                        // the bands this view needs and are not in hand yet (nothing, most of the time)
}

/* ---------- what goes out: the pictures on screen, and what the report says about them ---------- */
const looks = () => { const css = getComputedStyle(document.documentElement), ui = css.getPropertyValue("--font-ui") || "sans-serif";
  return {ui, display: css.getPropertyValue("--font-display") || ui}; };
async function fontsReady() {
  try { if (document.fonts) await Promise.race([document.fonts.ready, new Promise(r => setTimeout(r, 1500))]); } catch (e) { /* default fonts */ }
}
// the sides that are on screen: both, or with «صورة واحدة» the one being looked at
function sidesShown() {
  const v = V, have = ["before", "after"].filter(k => picture(k, v.combo));
  return v.show === "single" && have.length === 2 ? [v.focus] : have;
}
// the place, the pictures and the results, as the report model wants them
function reportData() {
  const v = V, sides = sidesShown();
  if (!sides.length) return null;
  const pair = sides.length === 2, last = sides[sides.length - 1], names = namesNow(v.combo);
  const oneRes = k => { const sc = v.shown[k], sensor = I.sensorOf(sc.pass);
    return Math.max(v.grid.res, ...names.map(b => Math.max(sc.resOf[b] || 0, (sensor.bands[sc.from[b] || b] || [0, 0, 0])[2]))); };
  return {title: titleOf(), lat: v.lat, lon: v.lon, half: v.half, pixel: v.grid.res, combo: v.combo, names: namesOn(v.shown[last]), enhance: v.enhance,
    sides: sides.map(k => ({side: k, pass: v.shown[k].pass, res: oneRes(k)})),
    change: pair && v.pair ? v.pair.change : null, burn: pair && v.pair ? v.pair.burn : null,
    hot: I.hasBands(v.shown[last], HOT_BANDS) ? {after: v.hot[last].length, fresh: pair && v.hotSplit ? v.hotSplit.fresh : v.hot[last].length, old: pair && v.hotSplit ? v.hotSplit.old : 0} : null,
    now: Date.now()};
}
// the later picture in natural colour (or as on screen) with a layer on it, for the report and the saved picture
function layered(kind, size) {
  const v = V, base = picture("after", "color") || picture("after", v.combo), layer = layerCanvas(kind);
  if (!base || !layer) return null;
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const g = c.getContext("2d");
  g.imageSmoothingEnabled = true; g.imageSmoothingQuality = "high";
  g.drawImage(base, 0, 0, size, size);
  g.fillStyle = "rgba(5,8,13,.3)"; g.fillRect(0, 0, size, size);
  g.imageSmoothingEnabled = false;
  g.drawImage(layer, 0, 0, size, size);
  return c;
}

/* ---------- the picture to save: portrait, no logo ---------- */
async function renderShot() {
  const v = V, b = sharpened(picture("before", v.combo)), a = sharpened(picture("after", v.combo));
  if (!a && !b) return null;
  const W = 1080, H = 1350, M = 12, cv = document.createElement("canvas");
  cv.width = W; cv.height = H;
  const g = cv.getContext("2d"), {ui: UI, display: DISPLAY} = looks();
  await fontsReady();
  const WHITE = "#f0f4fa", DIM = "#93a0b8", CYAN = "#40d6ec";
  g.fillStyle = "#06090e"; g.fillRect(0, 0, W, H);
  g.direction = "rtl"; g.textAlign = "right"; g.textBaseline = "alphabetic";
  const fit = (text, font, size, max) => {           // shrink, then cut, until the line fits
    let t = text;
    for (; size > 22; size -= 2) { g.font = font.replace("%", size); if (g.measureText(t).width <= max) return t; }
    while (t.length > 8 && g.measureText(t + "…").width > max) t = t.slice(0, -1);
    return t + "…";
  };
  const landsat = [v.shown.before, v.shown.after].some(s => s && s.pass.sensor === "landsat");
  g.fillStyle = CYAN; g.font = `600 26px ${UI}`;
  g.fillText((landsat ? "قبل وبعد · صور الأقمار" : "قبل وبعد · صور القمر الأوروبي Sentinel-2") + (v.combo === "color" ? "" : " · " + COMBO_AR[v.combo].name), W - 28, 50);
  g.fillStyle = WHITE;
  g.fillText(fit(titleOf(), `800 %px ${DISPLAY}`, 46, W - 56), W - 28, 112);
  g.fillStyle = DIM; g.font = `500 25px ${UI}`;
  g.fillText(`\u2066${v.lat.toFixed(4)}, ${v.lon.toFixed(4)}\u2069 · مربع ${v.half * 2}×${v.half * 2} كم${v.sub && v.title ? " · " + fit(v.sub, `500 %px ${UI}`, 25, 520) : ""}`, W - 28, 156);
  const Y = 184;
  const panel = (img, x, y, size, label, accent, extra) => {
    g.imageSmoothingEnabled = true; g.imageSmoothingQuality = "high";
    g.drawImage(img, x, y, size, size);
    if (extra) extra(x, y, size);
    const n = v.grid.size;
    for (const note of v.notes) drawNote(g, note, pt => [x + pt.x / n * size, y + pt.y / n * size], size / 520, {x, y, w: size, h: size});
    g.strokeStyle = "rgba(255,255,255,.14)"; g.lineWidth = 2; g.strokeRect(x + 1, y + 1, size - 2, size - 2);
    g.font = `700 27px ${UI}`;
    const w = g.measureText(label).width + 28;
    g.fillStyle = "rgba(5,8,13,.82)"; g.fillRect(x + size - w - 10, y + 10, w, 46);
    g.fillStyle = accent; g.fillRect(x + size - 14, y + 10, 4, 46);
    g.fillStyle = WHITE; g.fillText(label, x + size - 26, y + 43);
    const bar = scaleBar(v.half * 2000 / size, size * 0.3);
    g.fillStyle = "rgba(5,8,13,.6)"; g.fillRect(x + 12, y + size - 46, bar.px + 16, 36);
    g.fillStyle = WHITE; g.fillRect(x + 20, y + size - 20, bar.px, 4);
    g.font = `600 20px ${UI}`; g.textAlign = "center"; g.fillText(bar.label, x + 20 + bar.px / 2, y + size - 26); g.textAlign = "right";
  };
  const point = v.grid.res > 10.5 ? `كل نقطة ≈ ${metresText(v.grid.res)} على الأرض.` : landsat ? "كل نقطة 10 أمتار (30 في صور Landsat)." : "كل نقطة 10 أمتار على الأرض.";
  if (a && b && v.show !== "single") {
    const P = (W - 3 * M) / 2, p = v.pair, c = p && p.change, u = p && p.burn, lines = [];
    panel(b, W - M - P, Y, P, "قبل · " + dateAr(v.shown.before.pass.time), WHITE);
    panel(a, M, Y, P, "بعد · " + dateAr(v.shown.after.pass.time), "#ff7a1a");
    const Y2 = Y + P + M, tx = W - 28, burn = v.layer === "burn" && u && !quietBurn(u), quiet = !c || quietChange(c);
    const base = picture("after", "color") || a, layer = p ? layerCanvas(burn ? "burn" : "change") : null;
    panel(base, M, Y2, P, burn ? "أثر احتراق محتمل" : "ما تغيّر", CYAN, (x, y, size) => {
      if (!layer) return;
      g.fillStyle = "rgba(5,8,13,.3)"; g.fillRect(x, y, size, size);
      g.imageSmoothingEnabled = false; g.drawImage(layer, x, y, size, size);
    });
    let ty = Y2 + 46;
    g.fillStyle = CYAN; g.font = `600 26px ${UI}`; g.fillText(burn ? "أثر احتراق محتمل (dNBR)" : "تغيّر مرصود", tx, ty); ty += 62;
    g.fillStyle = WHITE; g.font = `800 50px ${DISPLAY}`;
    g.fillText(burn ? "نحو " + areaText(u.areaHa) : !c ? "لم يُحسب بعد" : quiet ? "لا تغيّر واضح" : "نحو " + areaText(c.areaHa), tx, ty); ty += 54;
    g.font = `500 26px ${UI}`;
    const rows = burn ? [1, 2, 3, 4].filter(k => u.classHa[k] > 0).map(k => [I.BURN_COLORS[k - 1], `${BURN_AR[k]}: ${areaText(u.classHa[k])}`])
      : quiet ? [] : [["#ff3b30", "صار أغمق: " + areaText(c.darkHa)], ["#22d3ee", "صار أفتح: " + areaText(c.brightHa)]];
    for (const [col, text] of rows) {
      g.fillStyle = col; g.fillRect(tx - 22, ty - 20, 22, 22);
      g.fillStyle = WHITE; g.fillText(text, tx - 34, ty); ty += 42;
    }
    if (c && (c.clouds || c.compared < 0.9)) lines.push("غيوم في إحدى الصورتين: التقدير أقل ثقة.");
    if (burn) lines.push("مؤشر لا دليل: قد يكون تغيّراً في الغطاء النباتي.");
    if (v.hot.after.length) lines.push(`لهب ظاهر في صورة «بعد»: ${v.hot.after.length === 1 ? "موقع واحد" : v.hot.after.length + " مواقع"}.`);
    lines.push("تُظهر الصور التغيّر ولا تحدد سببه.", point);
    g.fillStyle = DIM; g.font = `500 24px ${UI}`; ty += 14;
    for (const l of lines) { g.fillText(fit(l, `500 %px ${UI}`, 24, P - 30), tx, ty); ty += 38; }
  } else {
    const P = W - 2 * M, side = sidesShown()[0], one = side === "after" ? a : b, sc = v.shown[side];
    panel(one, M, Y, P, (a && b ? (side === "after" ? "بعد · " : "قبل · ") : "") + dateAr(sc.pass.time), side === "after" ? "#ff7a1a" : WHITE);
    g.fillStyle = DIM; g.font = `500 24px ${UI}`;
    g.fillText(`${timeAr(sc.pass.time)} بتوقيت بغداد · \u2066${satName(sc.pass)}\u2069 · ${point}`, W - 28, Y + P + 44);
  }
  g.textAlign = "center"; g.fillStyle = "#56627a"; g.font = `500 19px ${UI}`;
  g.fillText((landsat ? "Sentinel-2 (Copernicus) · Landsat (USGS/NASA) " : "Contains modified Copernicus Sentinel data ") + new Date().getUTCFullYear(), W / 2, H - 22);
  return new Promise(res => { try { cv.toBlob(res, "image/png"); } catch (e) { res(null); } });
}

/* ---------- the report: one tall picture (A4 portrait), and the same on paper ---------- */
let brand = null;
function brandMark() {                                 // the app's own mark, if the page has it beside it
  if (brand) return brand;
  return brand = new Promise(res => {
    if (typeof Image !== "function") return res(null);
    const img = new Image();
    img.onload = () => res(img); img.onerror = () => res(null);
    setTimeout(() => res(null), 1500);
    img.src = "brand-mark.svg";
  });
}
async function renderReport() {
  const v = V, d = reportData();
  if (!d) return null;
  const m = reportModel(d), sides = d.sides.map(s => s.side), pair = sides.length === 2;
  // twice as sharp where the phone can hold it (2480 x 3508: A4 at 300 points an inch)
  const k = (navigator.deviceMemory && navigator.deviceMemory < 4) || v.lite ? 1 : 2;
  const W = 1240, H = 1754, cv = document.createElement("canvas");
  cv.width = W * k; cv.height = H * k;
  const g = cv.getContext("2d"), {ui: UI, display: DISPLAY} = looks();
  await fontsReady();
  const mark = await brandMark();
  if (V !== v) return null;
  g.scale(k, k);
  const INK = "#141b2b", MUTED = "#5b6780", LINE = "#d9dfea", ACCENT = "#e5600a", NAVY = "#0a101c", SOFT = "#f3f5f9";
  const M = 64, R = W - M, iso = s => "\u2066" + s + "\u2069";       // a Latin run kept whole inside an Arabic line
  g.fillStyle = "#ffffff"; g.fillRect(0, 0, W, H);
  g.textBaseline = "alphabetic";
  const text = (s, x, y, font, color, align = "right") => { g.direction = "rtl"; g.font = font; g.fillStyle = color; g.textAlign = align; g.fillText(s, x, y); };
  const fit = (s, font, size, max) => {
    for (; size > 20; size -= 2) { g.font = font.replace("%", size); if (g.measureText(s).width <= max) return [s, font.replace("%", size)]; }
    while (s.length > 8 && g.measureText(s + "…").width > max) s = s.slice(0, -1);
    return [s + "…", font.replace("%", size)];
  };
  const wrap = (s, font, max) => {
    g.font = font;
    const out = [];
    let line = "";
    for (const word of s.split(" ")) {
      const t = line ? line + " " + word : word;
      if (line && g.measureText(t).width > max) { out.push(line); line = word; } else line = t;
    }
    if (line) out.push(line);
    return out;
  };
  const rule = y => { g.fillStyle = LINE; g.fillRect(M, y, W - 2 * M, 1.5); };
  // the head: the mark and the name
  g.fillStyle = NAVY; g.fillRect(0, 0, W, 124);
  g.fillStyle = ACCENT; g.fillRect(0, 124, W, 5);
  let x = M;
  if (mark) { try { g.drawImage(mark, x, 28, 68, 68); x += 84; } catch (e) { /* no mark */ } }
  g.direction = "ltr"; g.textAlign = "left"; g.font = `700 34px "Chakra Petch", ${UI}`; g.fillStyle = "#ffffff";
  g.fillText("ALFAQAAR", x, 76);
  const w1 = g.measureText("ALFAQAAR").width;
  g.font = `500 34px "Chakra Petch", ${UI}`; g.fillStyle = "#40d6ec"; g.fillText("FIRMS", x + w1 + 14, 76);
  text("رصد", R, 68, `800 40px ${DISPLAY}`, "#ffffff");
  text(m.kind, R, 102, `500 20px ${UI}`, "#c9d3e3");
  // the place
  let y = 190;
  const [title, titleFont] = fit(m.title, `800 %px ${DISPLAY}`, 42, W - 2 * M);
  text(title, R, y, titleFont, INK); y += 38;
  text(`${iso(m.where)} · ${m.box} · ${m.pixel}`, R, y, `500 21px ${UI}`, MUTED); y += 31;
  text(`التركيبة: ${m.comboName} (${iso(m.bands)})`, R, y, `500 21px ${UI}`, MUTED); y += 24;
  // the pictures, «قبل» on the right
  const panel = (img, px, py, size, s) => {
    g.imageSmoothingEnabled = true; g.imageSmoothingQuality = "high";
    g.fillStyle = "#05080d"; g.fillRect(px, py, size, size);
    g.drawImage(img, px, py, size, size);
    g.strokeStyle = LINE; g.lineWidth = 1.5; g.strokeRect(px, py, size, size);
    g.font = `700 22px ${UI}`; g.direction = "rtl";
    const w = g.measureText(s.label).width + 26;
    g.fillStyle = "rgba(5,8,13,.82)"; g.fillRect(px + size - w - 10, py + 10, w, 40);
    g.fillStyle = s.side === "after" ? "#ff7a1a" : "#ffffff"; g.fillRect(px + size - 14, py + 10, 4, 40);
    text(s.label, px + size - 24, py + 38, `700 22px ${UI}`, "#ffffff");
    const bar = scaleBar(v.half * 2000 / size, size * 0.3);
    g.fillStyle = "rgba(5,8,13,.6)"; g.fillRect(px + 12, py + size - 44, bar.px + 16, 34);
    g.fillStyle = "#ffffff"; g.fillRect(px + 20, py + size - 19, bar.px, 4);
    text(bar.label, px + 20 + bar.px / 2, py + size - 25, `600 18px ${UI}`, "#ffffff", "center");
    const right = px + size;
    text(`${s.label} · ${s.date}`, right, py + size + 34, `700 24px ${DISPLAY}`, INK);
    text(`${iso(s.baghdad)} بتوقيت بغداد · ${iso(s.utc + " UTC")}`, right, py + size + 65, `500 19px ${UI}`, MUTED);
    text(`${iso(s.satName + " · " + s.sensor)} · ${s.res}${s.clear ? " · " + s.clear : ""}`, right, py + size + 94, `500 19px ${UI}`, INK);
  };
  const top = y + 4, G = 24, P = pair ? (W - 2 * M - G) / 2 : 720;
  if (pair) { panel(picture("before", v.combo), R - P, top, P, m.sides[0]); panel(picture("after", v.combo), M, top, P, m.sides[1]); }
  else panel(picture(sides[0], v.combo), (W - P) / 2, top, P, m.sides[0]);
  y = top + P + 118;
  // the analysis: the layers as small pictures with their legends, and the summary beside them
  rule(y); y += 42;
  text("التحليل", R, y, `800 26px ${DISPLAY}`, INK); y += 18;
  // each Latin name is kept whole, and the items of a line still run from the right
  const latin = s => s.replace(/[A-Za-z][A-Za-z0-9\-\/]*/g, w => iso(w));
  // the cautions go in a box at the foot: the small pictures above take the room that is left
  const notes = m.caveats.flatMap(c => wrap(latin(c), `500 16.5px ${UI}`, W - 2 * M - 60).map((l, i) => [l, i === 0]));
  const boxH = notes.length * 24 + 58, boxY = H - 96 - boxH;
  const parts = [m.change, m.burn].filter(Boolean), kinds = [m.change && "change", m.burn && "burn"].filter(Boolean);
  const under = part => 72 + part.rows.length * 26 + wrap(part.note, `500 15px ${UI}`, 240).length * 21;
  const T = Math.max(180, Math.min(286, boxY - 14 - y - Math.max(0, ...parts.map(under))));
  let left = R;                                                   // where the free column for the summary ends
  parts.forEach((part, i) => {
    const px = R - T - i * (T + G), img = layered(kinds[i], Math.round(T * k));
    g.fillStyle = "#05080d"; g.fillRect(px, y, T, T);
    if (img) { g.imageSmoothingEnabled = true; g.drawImage(img, px, y, T, T); }
    g.strokeStyle = LINE; g.lineWidth = 1.5; g.strokeRect(px, y, T, T);
    let ty = y + T + 30;
    text(part.title, px + T, ty, `700 20px ${DISPLAY}`, INK); ty += 30;
    text(part.headline, px + T, ty, `800 22px ${DISPLAY}`, ACCENT); ty += 30;
    for (const [color, label, area] of part.rows) {
      g.fillStyle = color; g.fillRect(px + T - 16, ty - 15, 16, 16);
      text(`${label}: ${area}`, px + T - 24, ty, `500 18px ${UI}`, INK); ty += 26;
    }
    for (const l of wrap(part.note, `500 15px ${UI}`, T)) { text(l, px + T, ty, `500 15px ${UI}`, MUTED); ty += 21; }
    left = px - G;
  });
  // the colour ramp of an index on screen
  let sy = y + 8;
  if (I.COMBOS[v.combo].index) {
    const r = I.RAMPS[v.combo], bw = Math.min(360, left - M), bx = left - bw, grad = g.createLinearGradient(bx, 0, bx + bw, 0);
    for (const [val, col] of r.stops) grad.addColorStop((val - r.min) / (r.max - r.min), col);
    text(m.comboName, left, sy + 14, `700 19px ${DISPLAY}`, INK); sy += 26;
    g.fillStyle = grad; g.fillRect(bx, sy, bw, 16);
    text(COMBO_AR[v.combo].ends[0], bx, sy + 38, `500 16px ${UI}`, MUTED, "left");
    text(COMBO_AR[v.combo].ends[1], bx + bw, sy + 38, `500 16px ${UI}`, MUTED, "right");
    sy += 62;
  }
  text("ملخص التحليل", left, sy + 18, `700 21px ${DISPLAY}`, INK); sy += 50;
  for (const line of m.summary) {
    const rows = wrap(latin(line), `500 18px ${UI}`, left - M - 22);
    if (sy + rows.length * 26 > boxY - 8) break;                  // no room left above the cautions
    g.fillStyle = ACCENT; g.beginPath(); g.arc(left - 6, sy - 6, 3.5, 0, 6.2832); g.fill();
    for (const l of rows) { text(l, left - 20, sy, `500 18px ${UI}`, INK); sy += 26; }
    sy += 6;
  }
  g.fillStyle = SOFT; g.fillRect(M, boxY, W - 2 * M, boxH);
  g.fillStyle = ACCENT; g.fillRect(R - 4, boxY, 4, boxH);
  text("تنبيهات", R - 22, boxY + 32, `700 19px ${DISPLAY}`, INK);
  let ny = boxY + 60;
  for (const [l, first] of notes) {
    if (first) { g.fillStyle = MUTED; g.beginPath(); g.arc(R - 28, ny - 6, 3, 0, 6.2832); g.fill(); }
    text(l, R - 40, ny, `500 16.5px ${UI}`, INK); ny += 24;
  }
  // the foot: the source, when it was made, the credit line
  rule(H - 78);
  text("المصدر: " + m.sources.map(s => s.replace(/^(Sentinel-2|Landsat)/, x0 => iso(x0))).join(" · "), R, H - 50, `500 16px ${UI}`, MUTED);
  text(m.generated.replace(/\((\d\d:\d\d UTC)\)/, (x0, t) => "(" + iso(t) + ")"), R, H - 26, `500 16px ${UI}`, MUTED);
  g.direction = "ltr"; g.textAlign = "left"; g.font = `500 13px ${UI}`; g.fillStyle = "#8590a6";
  g.fillText(m.credit, M, H - 26);
  return new Promise(res => { try { cv.toBlob(res, "image/png"); } catch (e) { res(null); } });
}
// The report on paper, or as a PDF: the same words and pictures as a page of its own that only
// the printer sees («طباعة» of the phone or the browser then saves it as a PDF).
function printHTML(m, pics) {
  const bd = s => `<bdi dir="ltr">${esc(s)}</bdi>`, li = list => list.map(t => `<li>${esc(t)}</li>`).join("");
  const figure = (s, src) => `<figure><div class="bp-pic">${src ? `<img src="${src}" alt="">` : ""}<span>${s.label}</span></div>
    <figcaption><b>${s.label} · ${esc(s.date)}</b><span>${bd(s.baghdad)} بتوقيت بغداد · ${bd(s.utc + " UTC")}</span><span>${bd(s.satName + " · " + s.sensor)} · ${esc(s.res)}${s.clear ? " · " + esc(s.clear) : ""}</span></figcaption></figure>`;
  const layer = (part, src) => `<figure>${src ? `<div class="bp-pic"><img src="${src}" alt=""></div>` : ""}
    <figcaption><b>${esc(part.title)}</b><strong>${esc(part.headline)}</strong>${part.rows.map(r => `<span><i style="background:${r[0]}"></i>${esc(r[1])}: ${esc(r[2])}</span>`).join("")}<small>${esc(part.note)}</small></figcaption></figure>`;
  return `<div class="bp">
    <header><div class="bp-name"><b>رصد</b><small>${esc(m.kind)}</small></div><div class="bp-latin" dir="ltr"><img src="brand-mark.svg" alt=""><b>ALFAQAAR</b><span>FIRMS</span></div></header>
    <h1>${ltr(m.title)}</h1>
    <p class="bp-sub">${bd(m.where)} · ${esc(m.box)} · ${esc(m.pixel)}<br>التركيبة: ${esc(m.comboName)} (${bd(m.bands)})</p>
    <div class="bp-pics n${m.sides.length}">${m.sides.map((s, i) => figure(s, pics.sides[i])).join("")}</div>
    ${m.change || m.burn ? `<h2>التحليل</h2><div class="bp-layers">${m.change ? layer(m.change, pics.change) : ""}${m.burn ? layer(m.burn, pics.burn) : ""}</div>` : ""}
    <h2>ملخص التحليل</h2><ul class="bp-list">${li(m.summary)}</ul>
    <div class="bp-notes"><b>تنبيهات</b><ul>${li(m.caveats)}</ul></div>
    <footer><span>المصدر: ${esc(m.sources.join(" · "))}</span><span>${esc(m.generated)}</span><span dir="ltr">${esc(m.credit)}</span></footer>
  </div>`;
}
async function printReport() {
  const v = V, d = reportData();
  if (!d) { toast("لا صورة معروضة بعد"); return; }
  if (typeof root.print !== "function") { toast("هذا المتصفح لا يطبع. استخدم «تقرير» واطبع الصورة."); return; }
  const m = reportModel(d), url = c => { try { return c && c.toDataURL ? c.toDataURL("image/jpeg", 0.9) : ""; } catch (e) { return ""; } };
  const pics = {sides: d.sides.map(s => url(picture(s.side, v.combo))), change: m.change ? url(layered("change", 640)) : "", burn: m.burn ? url(layered("burn", 640)) : ""};
  let box = el("#baPrint");
  if (!box && document.body.appendChild) {
    box = document.createElement("section");
    box.id = "baPrint";
    document.body.appendChild(box);
  }
  if (!box) return;
  box.innerHTML = printHTML(m, pics);
  document.body.classList.add("ba-printing");
  const done = () => { document.body.classList.remove("ba-printing"); box.innerHTML = ""; if (root.removeEventListener) root.removeEventListener("afterprint", done); };
  if (root.addEventListener) root.addEventListener("afterprint", done);
  // the pictures must be decoded before the printer takes the page
  try { if (box.querySelectorAll) await Promise.all([...box.querySelectorAll("img")].map(img => img.decode ? img.decode().catch(() => {}) : null)); } catch (e) { /* print anyway */ }
  try { root.print(); } catch (e) { done(); toast("تعذّرت الطباعة. استخدم «تقرير» واطبع الصورة."); }
}

/* ---------- the film to save: what the screen shows, in the display chosen there, in high detail ---------- */
// The film keeps the stage's own shape and framing (zoom, pan, panes), drawn 1920 points wide from
// a wide screen and 1080 from a phone, under a title band and over a band with the scale and source;
// recorded with its long side 1920 pixels at least (filmSizeOf), as Telegram's «1080» asks.
function filmSize() {
  const st = el("#baStage"), w = (st && st.clientWidth) || 720, h = (st && st.clientHeight) || w;
  return filmSizeOf(w, h);
}
function drawFilm(g, look, state) {
  const v = V, z = look.size, {FW, FH, u, M, AW, AH, HH, k} = z, Y = HH;
  const R = FW - Math.round(22 * u), mode = look.mode;
  g.setTransform(z.px || 1, 0, 0, z.px || 1, 0, 0);
  g.fillStyle = "#06090e"; g.fillRect(0, 0, FW, FH);
  // the title band
  g.direction = "rtl"; g.textAlign = "right"; g.textBaseline = "alphabetic";
  g.fillStyle = "#ff7a1a"; g.fillRect(FW - Math.round(6 * u), Math.round(22 * u), Math.round(6 * u), Math.round(72 * u));
  g.fillStyle = "#f0f4fa"; g.font = `800 ${Math.round(look.titleSize * u)}px ${look.display}`;
  g.fillText(look.title, R, Math.round(62 * u));
  g.fillStyle = "#93a0b8"; g.font = `500 ${Math.round(16 * u)}px ${look.ui}`;
  g.fillText(`\u2066${v.lat.toFixed(4)}, ${v.lon.toFixed(4)}\u2069 · مربع ${v.half * 2}×${v.half * 2} كم`, R, Math.round(96 * u));
  // the pictures, as on the screen
  const both = !!(look.a && look.b), panes = panesOf(mode, z.w, z.h, both);
  g.save(); g.beginPath(); g.rect(M, Y, AW, AH); g.clip();
  g.fillStyle = "#05080d"; g.fillRect(M, Y, AW, AH);
  const opts = {a: look.a, b: look.b, W: AW, H: AH, ox0: M, oy0: Y, smooth: true};
  if (mode === "single") {                                    // one picture: «قبل» fades into «بعد»
    drawPanes(g, panes, 0, k, opts);
    if (state.split > 0) { g.globalAlpha = state.split; drawPanes(g, panes, 1, k, opts); g.globalAlpha = 1; }
  } else drawPanes(g, panes, mode === "side" ? 1 : state.split, k, opts);
  g.restore();
  const f = mode === "side" ? 1 : state.split;
  if (mode === "split" && f > 0 && f < 1) {                   // the divider and its knob
    const X = M + Math.round(f * AW);
    g.fillStyle = "#fff"; g.fillRect(X - Math.round(1.5 * u), Y, Math.max(2, Math.round(3 * u)), AH);
    g.beginPath(); g.arc(X, Y + AH / 2, 17 * u, 0, 6.2832); g.fill();
    g.fillStyle = "#111"; g.font = `700 ${Math.round(15 * u)}px system-ui, sans-serif`; g.textAlign = "center"; g.direction = "ltr";
    g.fillText("‹ ›", X, Y + AH / 2 + 5 * u);
    g.direction = "rtl"; g.textAlign = "right";
  }
  // the date labels, where the screen has them
  const tag = (text, x0, y0, right, accent, alpha) => {
    if (alpha <= 0) return;
    g.globalAlpha = alpha; g.direction = "ltr"; g.textAlign = "right";
    g.font = `700 ${Math.round(18 * u)}px ${look.ui}`;
    const w = g.measureText(text).width + 22 * u, hgt = Math.round(34 * u), x = right ? x0 - w : x0;
    g.fillStyle = "rgba(5,8,13,.82)"; g.fillRect(x, y0, w, hgt);
    g.fillStyle = accent; g.fillRect(right ? x + w - 4 * u : x, y0, Math.round(4 * u), hgt);
    g.fillStyle = "#f0f4fa"; g.fillText(text, x + w - 11 * u, y0 + hgt - 10 * u);
    g.globalAlpha = 1; g.direction = "rtl";
  };
  const pad = Math.round(8 * u);
  if (panes.length === 2) for (const pane of panes) {
    tag(pane.side === "before" ? look.before : look.after, M + (pane.x + pane.w) * k - pad, Y + pane.y * k + pad, true,
      pane.side === "before" ? "#f0f4fa" : "#ff7a1a", 1);
  } else if (mode === "split") {
    tag(look.before, M + AW - pad, Y + pad, true, "#f0f4fa", f < 0.86 ? 1 : 0);
    tag(look.after, M + pad, Y + pad, false, "#ff7a1a", f > 0.14 ? 1 : 0);
  } else {
    tag(look.before, M + AW - pad, Y + pad, true, "#f0f4fa", 1 - f);
    tag(look.after, M + AW - pad, Y + pad, true, "#ff7a1a", f);
  }
  // the scale, as on the screen: 110 stage points at most
  const first = panes[0], bar = scaleBar(v.grid.res * v.grid.size / (Math.max(first.w, first.h) * v.zoom), 110);
  const bw = bar.px * k, bx = M + pad, by = Y + AH - pad - Math.round(10 * u);
  g.fillStyle = "rgba(5,8,13,.72)"; g.fillRect(bx - 6 * u, by - 24 * u, bw + 12 * u, 36 * u);
  g.fillStyle = "#fff"; g.fillRect(bx, by, bw, Math.max(2, Math.round(3 * u)));
  g.fillRect(bx, by - 6 * u, Math.max(2, 2 * u), 9 * u); g.fillRect(bx + bw - Math.max(2, 2 * u), by - 6 * u, Math.max(2, 2 * u), 9 * u);
  g.textAlign = "left"; g.direction = "ltr"; g.font = `600 ${Math.round(14 * u)}px ${look.ui}`;
  g.fillText(String(bar.label).replace(/<[^>]+>/g, ""), bx, by - 8 * u);
  // the bottom band: what the layer shows (when one is on), the picture's maker, the source
  const fy = Y + AH + Math.round(40 * u);
  g.direction = "rtl"; g.textAlign = "right"; g.fillStyle = "#f0f4fa"; g.font = `700 ${Math.round(20 * u)}px ${look.display}`;
  g.fillText(look.found || (mode === "side" ? "BEFORE / AFTER" : f > 0.5 ? "AFTER" : "BEFORE"), R, fy);
  g.textAlign = "left"; g.direction = "ltr"; g.fillStyle = "#56627a"; g.font = `500 ${Math.round(13 * u)}px ${look.ui}`;
  g.fillText(look.credit, Math.round(20 * u), fy);
}
// record the film in real time into a video file; the canvas on screen shows what is being recorded
async function recordFilm(canvas, type, onProgress, cancelled) {
  const v = V, g = canvas.getContext("2d"), {ui, display} = looks(), size = filmSize();
  await fontsReady();
  const p = v.pair, burn = v.layer === "burn" && p && !quietBurn(p.burn), c = p && p.change;
  const landsat = [v.shown.before, v.shown.after].some(st => st && st.pass.sensor === "landsat");
  const room = (size.FW - 2 * size.M - 40 * size.u) / size.u;
  const asked = v.filmTitle || titleOf();
  let title = asked, titleSize = 34;
  for (; titleSize > 20; titleSize -= 2) { g.font = `800 ${titleSize}px ${display}`; if (g.measureText(title).width <= room) break; }
  while (title.length > 8 && g.measureText(title + "…").width > room) title = title.slice(0, -1);
  if (title !== asked) title += "…";
  const both = !!(picture("before", v.combo) && picture("after", v.combo));
  const mode = both ? (FILM_STEPS[v.show] ? v.show : "split") : "single";
  // everything follows the screen: the display, the band view and «تحسين العرض» (in the pictures),
  // the layer that is on (on the «بعد» side, as on the screen), the hot rings, the zoom and pan
  const look = {ui, display, title, titleSize, size, mode,
    b: sharpened(picture("before", v.combo)), a: sharpened(picture("after", v.combo)),
    before: "BEFORE · " + dateEn(v.shown.before.pass.time), after: "AFTER · " + dateEn(v.shown.after.pass.time),
    found: !v.layer ? "" : burn ? "أثر احتراق محتمل: نحو " + areaText(p.burn.areaHa)
      : v.layer === "change" && c && !quietChange(c) ? "تغيّر مرصود: نحو " + areaText(c.areaHa) : "",
    credit: (landsat ? "Sentinel-2 (Copernicus) · Landsat (USGS/NASA) " : "Contains modified Copernicus Sentinel data ") + new Date().getUTCFullYear()};
  return recordPlan(canvas, type, filmPlan(mode), state => drawFilm(g, look, state), onProgress, cancelled, filmBitrate(canvas.width, canvas.height));
}
// a film's script played in real time onto the canvas while the recorder takes it
async function recordPlan(canvas, type, plan, draw, onProgress, cancelled, bitrate) {
  const v = V;
  draw(plan.at(0));
  const stream = canvas.captureStream(25), chunks = [];
  const recorder = new MediaRecorder(stream, {mimeType: type, videoBitsPerSecond: bitrate});
  recorder.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
  const stopped = new Promise((res, rej) => { recorder.onstop = res; recorder.onerror = () => rej(new Error("recorder")); });
  recorder.start(200);
  const started = performance.now();
  await new Promise(res => {
    const frame = () => {
      const now = performance.now(), t = (now - started) / 1000;
      if (V !== v || cancelled() || t >= plan.duration + 0.12) return res();
      draw(plan.at(t));
      onProgress(Math.min(1, t / plan.duration));
      // 25 pictures a second, also when the page is not in front; the drawing's own time counted in, so that
      // the larger films (1920 pixels a side) stay as smooth as the smaller ones were
      setTimeout(frame, Math.max(4, 40 - (performance.now() - now)));
    };
    frame();
  });
  if (recorder.state !== "inactive") recorder.stop();
  await stopped;
  stream.getTracks().forEach(track => track.stop());
  return V !== v || cancelled() || !chunks.length ? null : new Blob(chunks, {type: type.split(";")[0]});
}

/* ---------- the reference film: the high-detail picture first, the satellite's over it, both side by side ---------- */
const REF_TILES = "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/";
// The map's high-detail picture of the area, cut to the picture grid (the same box, the same corners).
// Its date is not known and it is older than the satellite's: the film says so. null when it cannot be
// had (offline, slow, or a picture the film may not use).
// The map has no closer picture in some places (Samtah, 11 Dec 2026: nothing past zoom 18), where it
// sends a grey «Map data not yet available». Asked with blankTile=false it says «not found» there, and
// the film takes the next zoom out, until one covers the whole box. A tile that does not answer in time
// ends the try: a slow network is not a missing picture.
// `need`: the pixels across the picture in the film (filmNeed); the closer tiles it may ask for are up to
// four times as many, and when they do not all come in time the usual ones are asked once, in a time of
// their own.
// `part`: another part of the area than the one in view (the close-up of the marks, closeWindow).
async function refImage(v, budgetMs = 25000, need = 0, part = null) {
  const win = v && v.grid ? part || viewWindow(v) : null;
  let t = win ? refTiles(v.grid, 9, 19, win, need) : null, eased = false;
  if (!t || typeof Image !== "function") return null;
  let until = Date.now() + budgetMs;
  const one = (z, x, y) => new Promise(res => {
    const img = new Image(), timer = setTimeout(() => res({late: true}), Math.max(0, until - Date.now()));
    img.crossOrigin = "anonymous";
    img.onload = () => { clearTimeout(timer); res({img}); };
    img.onerror = () => { clearTimeout(timer); res({missing: true}); };
    img.src = `${REF_TILES}${z}/${y}/${x}?blankTile=false`;
  });
  for (let tries = 0; t && tries < 6; tries++) {
    const jobs = [];
    for (let y = t.ty0; y <= t.ty1; y++) for (let x = t.tx0; x <= t.tx1; x++) jobs.push(one(t.z, x, y).then(r => ({...r, x, y})));
    const got = await Promise.all(jobs);
    if (V !== v) return null;
    if (got.some(j => j.late)) {
      const usual = refTiles(v.grid, 9, t.z, win);
      if (eased || !usual || usual.z >= t.z) return null;
      eased = true; need = 0; t = usual; until = Date.now() + Math.min(budgetMs, 15000);
      continue;
    }
    if (got.some(j => j.missing)) { t = refTiles(v.grid, 9, t.z - 1, win, need); continue; }
    const k = Math.min(1, 4096 / Math.max(t.gx1 - t.gx0, t.gy1 - t.gy0));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(64, Math.round((t.gx1 - t.gx0) * k)); canvas.height = Math.max(64, Math.round((t.gy1 - t.gy0) * k));
    const g = canvas.getContext("2d"), sx = canvas.width / (t.gx1 - t.gx0), sy = canvas.height / (t.gy1 - t.gy0);
    g.imageSmoothingEnabled = true; g.imageSmoothingQuality = "high";
    for (const {img, x, y} of got) g.drawImage(img, (x * 256 - t.gx0) * sx, (y * 256 - t.gy0) * sy, 256 * sx, 256 * sy);
    try { g.getImageData(0, 0, 1, 1); } catch (e) { return null; }      // a picture the recorder may not take
    canvas.win = win;                                                   // the part of the area it covers
    canvas.srcW = t.gx1 - t.gx0;                                        // the map's own pixels across it
    return canvas;
  }
  return null;
}
// The channel's logo, faint and slanted, drifting slowly along its rows over the pictures, as in the
// fire videos (rasad/twopanel.py: 150 points wide, gaps of 130 and 120, 22 degrees, 48 points a
// second). 7% where the fire videos have 5% (on a bright day picture 5% does not show); 9% until the
// owner's films of 13 Dec 2026, whose lighter logo he took for the template.
const LOGO = {src: "logo-tile.png", width: 150, gapX: 130, gapY: 120, angle: 22, speed: 48, alpha: 0.07};
let logoWait = null;
function logoImage(budgetMs = 8000) {
  if (typeof Image !== "function") return Promise.resolve(null);
  if (!logoWait) logoWait = new Promise(res => {
    const img = new Image(), timer = setTimeout(() => res(null), budgetMs);
    img.onload = () => { clearTimeout(timer); res(img); };
    img.onerror = () => { clearTimeout(timer); res(null); };
    img.src = LOGO.src;
  }).then(img => { if (!img) logoWait = null; return img; });         // asked again next time
  return logoWait;
}
// the pattern over one picture (x, y, w, h) at second t of the film; `share` fades it with its picture
function logoPattern(g, logo, x, y, w, h, t = 0, share = 1) {
  if (!logo || !logo.width || share <= 0) return;
  const lw = LOGO.width, lh = lw * logo.height / logo.width, sx = lw + LOGO.gapX, sy = lh + LOGO.gapY;
  const reach = Math.hypot(w, h) / 2 + sx + sy, drift = (t * LOGO.speed) % sx;
  const rows = Math.ceil(reach / sy), cols = Math.ceil(reach / sx) + 1;
  g.save();
  g.beginPath(); g.rect(x, y, w, h); g.clip();
  g.translate(x + w / 2, y + h / 2); g.rotate(LOGO.angle * Math.PI / 180);
  g.globalAlpha = LOGO.alpha * share;
  for (let j = -rows; j <= rows; j++) {
    const off = (Math.abs(j) % 2) * sx / 2 - drift;                 // staggered rows, all moving along themselves
    for (let i = -cols; i <= cols; i++) g.drawImage(logo, i * sx + off - lw / 2, j * sy - lh / 2, lw, lh);
  }
  g.restore();
}
// The chosen dates of the reference film as scenes, oldest first: a date already on the screen at full
// sharpness is taken as it is, any other is read for the bands of the view (`say` tells which one).
async function filmScenes(v, passes, signal, say) {
  const names = namesNow(v.combo), out = [];
  const sharp = sc => names.every(nm => sc.resOf && sc.resOf[nm] <= Math.max(sc.pass.sensor === "landsat" ? 30 : 10, v.grid.res));
  for (const [i, pass] of passes.entries()) {
    say(i, passes.length);
    const shown = ["before", "after"].map(k => v.shown[k]).find(sc => sc && sc.pass === pass && I.hasBands(sc, names) && sharp(sc));
    out.push(shown || await engine.loadBands(pass, v.grid, names, "full", signal));
    if (V !== v) return null;
  }
  return out;
}
// their pictures in the view on screen, with one brightness range over all of them (the dates compare)
function filmPictures(v, scenes) {
  const names = namesNow(v.combo), n = v.grid.size, index = !!(I.COMBOS[v.combo] || {}).index;
  const range = index ? null : v.enhance ? I.stretchRange(scenes, names) : I.stretchOf(scenes, names);
  return scenes.map(sc => {
    let rgba;
    if (index) rgba = I.indexImage(I.indexOf(sc, v.combo, names), v.combo, sc.scl);
    else { rgba = I.bandsImage(sc, names, range); if (v.enhance) I.sharpen(rgba, n); }
    return sharpened(toCanvas(rgba, n));
  });
}
// The reference film's settings (the owner's «إعدادات احترافية», 12 Dec 2026), kept for the next film:
// the layout, the move from one picture to the next, the speed, the marks' look, and what is written.
// Since 13 Dec 2026 (the owner's «القالب يكون مثل هذا»): the camera's move in to the marks (`push`), the
// close-up in a corner (`inset`), and the channel's name «ALFAQAAR313 | GEOINT» (`brand`).
// Since 14 Dec 2026 (the owner's «الصورة المكبرة للصورة الاقمار الصناعية الحديثة»): what the close-up
// shows (`insetPic`): the satellite pictures of the chosen dates («sat», at first) or the high-detail one («ref»).
const FILM_LOOK = {layout: "panel", wipe: "wipe", speed: "normal", mark: "rect",
  date: true, title: true, coords: true, scale: true, north: true, steps: true, blink: true, logo: true, push: true, inset: true, brand: true,
  insetPic: "sat", spot: true, dims: true, frame: true};
// Since 2 Jan 2027 (the owner's «اكثر احترافية»): the surroundings dimmed while the camera is on the marks
// (`spot`), the marks' size in metres (`dims`), thin corners around the picture (`frame`).
function filmLook() { return Object.assign({}, FILM_LOOK, store.get(KEYS.film, {})); }
// Where the picture and the words sit. «لوحة جانبية»: the picture whole on the left, as high as the
// video, the words on a panel at its right. «صورة كاملة»: the picture fills a wide video (its top and
// bottom cut, the marks kept in). «مربع»: the picture whole, drawn in 1080 x 1080 points and recorded at
// 1920 x 1920 (px: pixels to a point; Telegram sends a 1080 x 1080 video at 480 at most). S: the side
// of the picture's square, (sx, sy) its corner; pic: the part of the video that shows it.
function filmFrame(layout, markY = null) {
  if (layout === "square") return {W: 1080, H: 1080, S: 1080, sx: 0, sy: 0, pic: {x: 0, y: 0, w: 1080, h: 1080}, px: FILM_LONG / 1080};
  if (layout === "wide") {
    const sy = markY == null ? -420 : Math.min(0, Math.max(-840, Math.round(540 - markY * 1920)));
    return {W: 1920, H: 1080, S: 1920, sx: 0, sy, pic: {x: 0, y: 0, w: 1920, h: 1080}, px: 1};
  }
  return {W: 1920, H: 1080, S: 1080, sx: 0, sy: 0, pic: {x: 0, y: 0, w: 1080, h: 1080}, panel: {x: 1080, y: 0, w: 840, h: 1080}, px: 1};
}
// the pixels across the picture's square in the recorded film: what the high-detail picture should hold
function filmNeed(layout) { const fr = filmFrame(layout); return Math.round(fr.S * (fr.px || 1)); }
// where on the picture's square (0..1, top to bottom) the marks sit: the wide video keeps them in
function marksY(v) {
  if (!v.notes || !v.notes.length) return null;
  const n = v.grid.size, ys = v.notes.flatMap(note => notePoints(note).map(pt => 0.5 + (pt.y / n - v.cy) * v.zoom));
  return (Math.min(...ys) + Math.max(...ys)) / 2;
}
// The move in to the marks (the owner's films of the Jeddah port and Farasan, 13 Dec 2026). The camera
// goes in until the marks take about `share` of the picture's side (the port building: 44 m in 180 m),
// at most `most` times the view, never so close that the map's picture is enlarged more than `blowUp`
// times (at Farasan it has nothing finer than 1.1 m a pixel; 5 until the owner's «عند التقريب تظهر
// التفاصيل كاملة وليس مغوشة», 14 Dec 2026), and not at all under `least` times the view. The close-up
// in the corner shows `inset` times the marks' side, `corner` points wide; the satellite picture in it
// is enlarged at most `satMore` times more than in the film itself (closeUpSpan).
const ZOOM_IN = {share: 0.28, most: 6, least: 1.25, blowUp: 3.5, inset: 2.6, insetBlowUp: 3, satMore: 1.5, corner: 292};
// the marks' box on the area, as fractions of it
function marksBox(v) {
  if (!v || !v.notes || !v.notes.length) return null;
  const n = v.grid.size, pts = v.notes.flatMap(notePoints), xs = pts.map(p => p.x / n), ys = pts.map(p => p.y / n);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  return {x0, y0, x1, y1, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, side: Math.max(x1 - x0, y1 - y0, 3 / n)};
}
// one mark's own box on the area, as fractions of it (a close-up for each mark: the owner, 14 Dec 2026)
function markBox(v, note) {
  const n = v.grid.size, pts = notePoints(note), xs = pts.map(p => p.x / n), ys = pts.map(p => p.y / n);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  return {x0, y0, x1, y1, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, side: Math.max(x1 - x0, y1 - y0, 3 / n), round: note.kind === "circle"};
}
// how close the camera would go for the marks, before the pictures say how close they allow
const zoomFor = (v, m) => Math.min(v.zoom * ZOOM_IN.most, ZOOM_IN.share / m.side);
// the part of the area the closer picture of the marks covers: three times the close view around the
// marks, so that it is the one seen for most of the way in
function closeWindow(v) {
  const m = marksBox(v);
  if (!m || zoomFor(v, m) < v.zoom * ZOOM_IN.least) return null;
  const half = 1.5 / zoomFor(v, m), w = [m.cx - half, m.cy - half, m.cx + half, m.cy + half].map(x => Math.min(1, Math.max(0, x)));
  return w[2] > w[0] && w[3] > w[1] ? w : null;
}
// the closest zoom at which a picture of the map is enlarged at most `most` times on `need` pixels
function sharpestZoom(pic, need, most) {
  if (!pic || !pic.win || !(pic.width > 0)) return 0;
  const src = Math.min(pic.width, pic.srcW || pic.width), w = pic.win[2] - pic.win[0];
  return w > 0 ? most * src / (need * w) : 0;
}
// This film's move in: how close, to where, and the close-ups' corners on the picture. One mark: one
// close-up, in the first of four corners that keeps clear of it (below the north arrow, below the date
// tag, above the distance bar, above the band). Two marks or more (the owner, 14 Dec 2026: «لو حددت اكثر
// من مربع يجب اظهار صورة مقربة للمحددات»): a close-up of each, four at most, a little smaller, each in
// the free corner nearest its mark that keeps clear of all of them. None without marks or when going in
// would gain little.
// Marks too far apart for the camera to go in to all of them: it stays, and the close-ups come with the
// first date (`still`).
// A view already zoomed in (`wide`: the high-detail picture of the surroundings, openWindow) opens from
// `open`, further out (2 Jan 2027, the owner: zoomed in on the place, the film lost its move in): to the
// marks as above, or to the view itself when it has none or they fill it already.
function zoomIn(v, fr, ref, close, need, o, wide = null) {
  const m = marksBox(v), open = wide && ref ? openView(v) : null;
  if (!ref) return null;
  if (!m) return open ? {bare: true, open, zoom: v.zoom, cx: v.cx, cy: v.cy, box: null, focus: {x: 0.5, y: 0.5}, inset: null, insets: []} : null;
  const zoom = Math.min(zoomFor(v, m), Math.max(sharpestZoom(close, need, ZOOM_IN.blowUp), sharpestZoom(ref, need, ZOOM_IN.blowUp)));
  const near = !(zoom >= v.zoom * ZOOM_IN.least), stay = near && !!open, still = near && !stay;
  if (still && !((v.notes || []).length > 1 && o.inset)) return null;
  const {S, sx, sy, pic} = fr, at = (x, y) => [sx + S * (0.5 + (x - v.cx) * v.zoom), sy + S * (0.5 + (y - v.cy) * v.zoom)];
  const focus = {x: (pic.x + pic.w / 2 - sx) / S, y: (pic.y + pic.h / 2 - sy) / S};      // the middle of what the film shows
  const push = still ? {still, zoom: v.zoom, cx: v.cx, cy: v.cy, box: m, focus, inset: null, insets: []}
    : stay ? {stay, open, zoom: v.zoom, cx: v.cx, cy: v.cy, box: m, focus: {x: 0.5, y: 0.5}, inset: null, insets: []}
    : {open, zoom, cx: m.cx, cy: m.cy, box: m, focus, inset: null, insets: []};
  if (o.inset) {
    const best = sharpestZoom(close, 1, 1) > 0 ? close : ref;
    const marks = (v.notes || []).length > 1 ? v.notes.slice(0, 4).map(note => markBox(v, note)) : [{...m, round: ((v.notes || [])[0] || {}).kind === "circle"}];
    const many = marks.length > 1, s = !many ? ZOOM_IN.corner : marks.length === 2 ? 260 : 232;
    // the satellite pictures (the owner's choice «الحديثة», 14 Dec 2026): never enlarged more than half
    // as much again as in the film itself; the high-detail picture: never a map pixel more than 3 times
    const spanOf = mb => o.insetPic === "ref"
      ? Math.max(mb.side * ZOOM_IN.inset, s * (fr.px || 1) * (best.win[2] - best.win[0]) / (ZOOM_IN.insetBlowUp * Math.min(best.width, best.srcW || best.width)))
      : Math.max(mb.side * ZOOM_IN.inset, s / fr.S / ZOOM_IN.satMore / v.zoom);
    const pad = 24, band = fr.panel ? 0 : 170;
    const spots = [[pic.x + 26, pic.y + 104], [pic.x + pic.w - 26 - s, pic.y + 136], [pic.x + 26, pic.y + pic.h - band - 100 - s],
      [pic.x + pic.w - 26 - s, pic.y + pic.h - band - 20 - s]];
    const onPic = marks.map(mb => { const [x0, y0] = at(mb.x0, mb.y0), [x1, y1] = at(mb.x1, mb.y1); return {x0, y0, x1, y1}; });
    const clear = ([x, y]) => onPic.every(b => x > b.x1 + pad || x + s < b.x0 - pad || y > b.y1 + pad || y + s < b.y0 - pad);
    const used = new Set();
    marks.forEach((mb, j) => {
      const span = spanOf(mb);
      if (!(span < 0.8 / v.zoom)) return;                       // a close-up as wide as the view would add nothing
      const b = onPic[j], dist = ([x, y]) => Math.hypot(x + s / 2 - (b.x0 + b.x1) / 2, y + s / 2 - (b.y0 + b.y1) / 2);
      const free = spots.map((sp, q) => ({sp, q})).filter(e => !used.has(e.q)), ok = free.filter(e => clear(e.sp));
      if (!free.length) return;
      const pick = ok.length ? (many ? ok.slice().sort((e1, e2) => dist(e1.sp) - dist(e2.sp))[0] : ok[0])
        : free.slice().sort((e1, e2) => dist(e2.sp) - dist(e1.sp))[0];
      used.add(pick.q);
      push.insets.push({x: pick.sp[0], y: pick.sp[1], s, span, box: mb, index: push.insets.length});
    });
    push.inset = push.insets[0] || null;
  }
  return still && !push.insets.length ? null : push;
}
// where a film of a view already zoomed in begins: the surroundings, about four times as wide as the view
// (never wider than the area), kept inside the area; null for a view that is not zoomed in
function openView(v) {
  if (!v || !(v.zoom >= ZOOM_IN.least)) return null;
  const m = marksBox(v), to = m ? Math.max(v.zoom, zoomFor(v, m)) : v.zoom, zoom = Math.max(1, v.zoom / 4, to / 16), half = 0.5 / zoom;
  const inside = x => Math.min(1 - half, Math.max(half, x));
  return zoom <= v.zoom / ZOOM_IN.least + 1e-9 ? {zoom, cx: inside(v.cx), cy: inside(v.cy)} : null;
}
// the part of the area that opening shows
function openWindow(v) { const c = openView(v); return c ? viewWindow(c) : null; }
// the camera on the way in (`mix` 0: the view as framed, 1: close to the marks): the zoom grows evenly
// and the marks travel straight to the middle of what the film shows
function camAt(v, push, mix) {
  const z = v.zoom * Math.pow(push.zoom / v.zoom, mix);
  const p0x = 0.5 + (push.cx - v.cx) * v.zoom, p0y = 0.5 + (push.cy - v.cy) * v.zoom;
  const qx = p0x + (push.focus.x - p0x) * mix, qy = p0y + (push.focus.y - p0y) * mix;
  return {zoom: z, cx: push.cx - (qx - 0.5) / z, cy: push.cy - (qy - 0.5) / z};
}
// a picture of the film as told on it: its name, its date (big), and where it comes from
function dayOf(pass, res) {
  if (!pass) return {label: "صورة عالية الدقة", big: "مرجعية أقدم", src: "Esri World Imagery · تاريخها غير محدد", ref: true};
  const landsat = pass.sensor === "landsat";
  return {label: landsat ? "صورة القمر الأمريكي" : "صورة القمر الأوروبي", big: dateNum(pass.time).replace(/\b\d\b/g, "0$&"), src: `${satName(pass)} · ${landsat ? 30 : Math.max(10, Math.round(res))} m`};
}
// The pictures and the words of the reference film. `Q` is the stage side the film stands for.
// `refClose`: the high-detail picture of the marks' place, closer (closeWindow), for the move in.
// `refWide`: the surroundings, for a view already zoomed in (openWindow).
function refLook(ref, pics, passes = [], o = filmLook(), refClose = null, refWide = null) {
  const v = V, {ui, display} = looks(), year = new Date().getUTCFullYear();
  const lat = v.notes && v.notes[0] ? (isBox(v.notes[0]) ? (v.notes[0].a.lat + v.notes[0].b.lat) / 2 : v.notes[0].b.lat) : v.grid.lat;
  const lon = v.notes && v.notes[0] ? (isBox(v.notes[0]) ? (v.notes[0].a.lon + v.notes[0].b.lon) / 2 : v.notes[0].b.lon) : v.grid.lon;
  const frame = filmFrame(o.layout, o.layout === "wide" ? marksY(v) : null);
  refClose = feathered(refClose);                              // laid on the usual one without a seam
  return {ui, display, ref, refClose, refWide, refSoft: refWide ? feathered(ref) : null, pics, Q: 520, o, frame,
    push: o.push ? zoomIn(v, frame, ref, refClose, Math.round(frame.S * (frame.px || 1)), o, refWide) : null,
    title: v.filmTitle || titleOf(), where: `${Math.abs(lat).toFixed(4)}° ${lat < 0 ? "S" : "N"}  ·  ${Math.abs(lon).toFixed(4)}° ${lon < 0 ? "W" : "E"}`,
    days: [dayOf(null), ...passes.map(p => dayOf(p, v.grid.res))],
    facts: filmFacts(v, passes, o),
    span: v.grid.size * v.grid.res / Math.max(1, v.zoom || 1),          // ground metres across the picture's square
    credits: {ref: "Imagery © Esri, Maxar, Earthstar Geographics",
      sat: (passes.some(p => p && p.sensor === "landsat") ? "Landsat (USGS/NASA) · " : "") + "Contains modified Copernicus Sentinel data " + year}};
}
// The panel's measures: the first mark's size and area, and how long passed between the film's first and last
// dates. Numbers only, never what they mean.
function filmFacts(v, passes, o) {
  const out = [], note = (v.notes || []).find(isBox);
  if (o.dims && note) {
    const [p, q] = notePoints(note), w = Math.abs(q.x - p.x) * v.grid.res, h = Math.abs(q.y - p.y) * v.grid.res;
    out.push(["أبعاد العلامة", markSize(note, w, h)], ["مساحتها", areaText(w * h * (note.kind === "circle" ? Math.PI / 4 : 1) / 1e4)]);
  }
  if (o.date && passes.length > 1) {
    const d = Math.round((passes[passes.length - 1].time - passes[0].time) / 864e5);
    if (d > 0) out.push(["بين أول صورة وآخرها", d === 1 ? "يوم واحد" : d === 2 ? "يومان" : d <= 10 ? `${d} أيام` : `${d} يوماً`]);
  }
  return out;
}
// a mark's size on the ground: «120 × 80 m», a circle's width «Ø 90 m»
function markSize(note, w, h) {
  const say = m => m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${m >= 100 ? Math.round(m / 5) * 5 : Math.max(1, Math.round(m))} m`;
  return note.kind === "circle" ? `Ø ${say(w)}` : `${say(w).replace(/ m$/, h < 1000 ? "" : " m")} × ${say(h)}`;
}
// The owner's marks on the newest picture: thin, drawn in along their outline (`grow` 0..1) with a soft
// glow, then one quiet pulse (`pulse` 0..1); a rectangle whole or its four corners («زوايا»); their
// words, if he wrote some, once the outline is closed. (S, sx, sy): the picture's square; k: line scale;
// px: the film's pixels to a point (a canvas draws shadows in pixels, whatever its scale). `cam`: the
// film's camera on its way in to the marks (else the view as framed); `alpha`: their fading.
function filmMarks(g, S, sx, sy, Q, grow, pulse, style = "rect", k = 1080 / 520, px = 1, cam = null, alpha = 1) {
  const v = V, c = cam || v, n = v.grid.size, s = S / n * c.zoom, ox = sx + S / 2 - c.cx * n * s, oy = sy + S / 2 - c.cy * n * s;
  const at = p => [ox + p.x * s, oy + p.y * s];
  const box = {x: sx, y: Math.max(0, sy), w: S, h: Math.min(S, 1080)};
  for (const note of v.notes) {
    const [p, q] = notePoints(note).map(at);
    let paths;                                                  // the outline as runs of points
    if (note.kind === "circle") {
      const mx = (p[0] + q[0]) / 2, my = (p[1] + q[1]) / 2, rx = Math.abs(q[0] - p[0]) / 2, ry = Math.abs(q[1] - p[1]) / 2;
      const arc = (from, to) => Array.from({length: 25}, (_, j) => { const w = (from + (to - from) * j / 24) * Math.PI / 180; return [mx + rx * Math.cos(w), my + ry * Math.sin(w)]; });
      paths = style === "corners" ? [45, 135, 225, 315].map(w => arc(w - 26, w + 26)) : [[...arc(-90, 90), ...arc(90, 270).slice(1)]];
    } else if (note.kind === "rect") {
      const x0 = Math.min(p[0], q[0]), x1 = Math.max(p[0], q[0]), y0 = Math.min(p[1], q[1]), y1 = Math.max(p[1], q[1]);
      if (style === "corners") {
        const c = Math.max(6 * k, Math.min(x1 - x0, y1 - y0) * 0.28);
        paths = [[[x0, y0 + c], [x0, y0], [x0 + c, y0]], [[x1 - c, y0], [x1, y0], [x1, y0 + c]],
          [[x1, y1 - c], [x1, y1], [x1 - c, y1]], [[x0 + c, y1], [x0, y1], [x0, y1 - c]]];
      } else paths = [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]];
    } else paths = [[p, q]];
    const trace = (width, color, blur, shadow) => {
      g.save(); g.globalAlpha = alpha; g.lineJoin = "miter"; g.lineCap = "square"; g.lineWidth = width; g.strokeStyle = color;
      g.shadowColor = shadow; g.shadowBlur = blur;
      for (const path of paths) {
        const lens = path.slice(1).map((pt, j) => Math.hypot(pt[0] - path[j][0], pt[1] - path[j][1])), total = lens.reduce((a, b) => a + b, 0) || 1;
        g.beginPath(); g.moveTo(path[0][0], path[0][1]);
        let left = grow * total;
        for (let j = 1; j < path.length && left > 0; j++) {
          const part = Math.min(1, left / lens[j - 1]);
          g.lineTo(path[j - 1][0] + (path[j][0] - path[j - 1][0]) * part, path[j - 1][1] + (path[j][1] - path[j - 1][1]) * part);
          left -= lens[j - 1];
        }
        g.stroke();
      }
      g.restore();
    };
    const wide = style === "corners" ? 2.2 * k : 1.4 * k;
    if (grow > 0) {
      trace(wide, note.color, 9 * k * px, note.color);          // the glow
      trace(wide, note.color, 3 * k * px, "rgba(0,0,0,.75)");   // the line itself, lifted off the ground
    }
    if (note.kind === "arrow" && grow > 0.8) {                   // an arrow's head comes at the end of its line
      const len = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1, ux = (q[0] - p[0]) / len, uy = (q[1] - p[1]) / len;
      const head = Math.min(len * 0.45, 14 * k), w2 = head * 0.6, bx = q[0] - ux * head, by = q[1] - uy * head;
      g.save(); g.globalAlpha = Math.min(1, (grow - 0.8) / 0.2) * alpha; g.fillStyle = note.color; g.shadowColor = "rgba(0,0,0,.75)"; g.shadowBlur = 3 * k * px;
      g.beginPath(); g.moveTo(q[0], q[1]); g.lineTo(bx - uy * w2, by + ux * w2); g.lineTo(bx + uy * w2, by - ux * w2); g.closePath(); g.fill(); g.restore();
    }
    if (note.kind === "circle" && pulse > 0 && pulse < 1) {
      g.save(); g.globalAlpha = 0.65 * (1 - pulse) * alpha; g.strokeStyle = note.color; g.lineWidth = 1.1 * k;
      g.beginPath(); g.ellipse((p[0] + q[0]) / 2, (p[1] + q[1]) / 2, Math.abs(q[0] - p[0]) / 2 + pulse * 16 * k, Math.abs(q[1] - p[1]) / 2 + pulse * 16 * k, 0, 0, 6.2832); g.stroke(); g.restore();
    }
    if (note.kind === "rect" && pulse > 0 && pulse < 1) {       // one quiet pulse once the outline is closed
      const d = pulse * 16 * k, x0 = Math.min(p[0], q[0]), x1 = Math.max(p[0], q[0]), y0 = Math.min(p[1], q[1]), y1 = Math.max(p[1], q[1]);
      g.save(); g.globalAlpha = 0.65 * (1 - pulse) * alpha; g.strokeStyle = note.color; g.lineWidth = 1.1 * k;
      g.strokeRect(x0 - d, y0 - d, x1 - x0 + 2 * d, y1 - y0 + 2 * d); g.restore();
    }
    if (note.label && grow >= 1) { g.save(); g.globalAlpha = alpha; noteLabel(g, note, p, q, k, box); g.restore(); }
  }
}
// Everything but the marked places a little darker while the camera is on them (`share` 0..1); arrows point,
// they do not enclose, so a film with only arrows is not dimmed
function spotlight(g, fr, cam, share) {
  const v = V, {S, sx, sy, pic} = fr, c = cam || v, n = v.grid.size, boxes = v.notes.filter(isBox);
  if (!boxes.length || share <= 0) return;
  const at = p => [sx + S * (0.5 + (p.x / n - c.cx) * c.zoom), sy + S * (0.5 + (p.y / n - c.cy) * c.zoom)];
  const layer = spotlight.canvas || (spotlight.canvas = document.createElement("canvas"));
  const drawn = JSON.stringify([c.cx, c.cy, c.zoom, pic, S, sx, sy, n, boxes.map(b => [b.kind, notePoints(b)])]);
  if (spotlight.drawn === drawn) { g.save(); g.globalAlpha = share; g.drawImage(layer, pic.x, pic.y, pic.w, pic.h); g.restore(); return; }
  spotlight.drawn = drawn;
  layer.width = Math.round(pic.w / 2); layer.height = Math.round(pic.h / 2);      // half size: soft edges, and it stays quick
  const s = layer.getContext("2d");
  s.setTransform(0.5, 0, 0, 0.5, -pic.x / 2, -pic.y / 2);
  s.globalCompositeOperation = "source-over"; s.fillStyle = "rgba(3,6,11,.46)"; s.fillRect(pic.x, pic.y, pic.w, pic.h);
  s.globalCompositeOperation = "destination-out"; s.fillStyle = "#000"; s.shadowColor = "#000"; s.shadowBlur = 14;
  for (const note of boxes) {
    const [p, q] = notePoints(note).map(at), x0 = Math.min(p[0], q[0]), x1 = Math.max(p[0], q[0]), y0 = Math.min(p[1], q[1]), y1 = Math.max(p[1], q[1]);
    s.beginPath();
    if (note.kind === "circle") s.ellipse((x0 + x1) / 2, (y0 + y1) / 2, (x1 - x0) / 2, (y1 - y0) / 2, 0, 0, 6.2832); else s.rect(x0, y0, x1 - x0, y1 - y0);
    s.fill();
  }
  s.shadowBlur = 0;
  g.save(); g.globalAlpha = share; g.drawImage(layer, pic.x, pic.y, pic.w, pic.h); g.restore();
}
// the marks' size on the ground under each
function markSizes(g, look, fr, cam, share) {
  const v = V, {S, sx, sy, pic} = fr, c = cam || v, n = v.grid.size;
  if (share <= 0) return;
  g.save(); g.globalAlpha = share; g.direction = "ltr"; g.textAlign = "center"; g.font = `700 20px ${look.display}`;
  for (const note of v.notes.filter(isBox)) {
    const [p, q] = notePoints(note), w = Math.abs(q.x - p.x) * v.grid.res, h = Math.abs(q.y - p.y) * v.grid.res;
    const word = markSize(note, w, h);
    const x = sx + S * (0.5 + ((p.x + q.x) / 2 / n - c.cx) * c.zoom), foot = pic.y + pic.h - (fr.panel ? 14 : 184);
    let y = sy + S * (0.5 + (Math.max(p.y, q.y) / n - c.cy) * c.zoom) + 38;
    if (y > foot) y = sy + S * (0.5 + (Math.min(p.y, q.y) / n - c.cy) * c.zoom) - 20;      // no room under it: over it
    const half = g.measureText(word).width / 2 + 12;
    if (y > foot || y < pic.y + 30 || x - half < pic.x || x + half > pic.x + pic.w) continue;
    g.fillStyle = "rgba(6,9,14,.74)"; g.beginPath(); if (g.roundRect) g.roundRect(x - half, y - 23, half * 2, 32, 6); else g.rect(x - half, y - 23, half * 2, 32); g.fill();
    g.fillStyle = "#f0f4fa"; g.fillText(word, x, y);
  }
  g.restore();
}
// a distance on the ground that reads well on a bar: 10 m ... 20 km
const niceMetres = most => [10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 2500, 5000, 10000, 20000].filter(m => m <= most).pop() || 10;
// One picture of the reference film (the owner's «احترافي أكثر», 12 Dec 2026). The view on screen as it
// is framed (zoom, pan): the high-detail picture whole first, then each chosen date over the one before;
// on the newest a blink with the picture before it, and the marks; the channel's logo drifting over the
// picture. What is written, each by its setting: the panel or the lower band (title, coordinates, the
// picture's name and date, the steps of the film with the one on now lit), a date tag on the picture,
// a north arrow and a distance bar; the credit the pictures' licences ask for always, small.
function drawRefFilm(g, look, state) {
  const o = look.o || FILM_LOOK, fr = look.frame || filmFrame(o.layout), {W, H, S, sx, sy, pic} = fr;
  const {phase, split = 0, share = 0} = state, i = state.i == null ? -1 : state.i, t = state.t || 0, length = state.length || 1;
  const pics = look.pics || [], last = pics.length - 1, k = 1080 / 520;
  const white = "#f0f4fa", dim = "#8a97aa", cyan = "#40d6ec";
  const text = (str, x, y, font, color, align = "right", dir = "rtl") => { g.direction = dir; g.textAlign = align; g.font = font; g.fillStyle = color; g.fillText(str, x, y); };
  const px = fr.px || 1;                                       // the film's pixels to a point (the square: 1920 / 1080)
  g.setTransform(px, 0, 0, px, 0, 0); g.globalAlpha = 1;
  g.fillStyle = "#05080d"; g.fillRect(0, 0, W, H);
  // the pictures: which one is on, and which one is under it while it comes
  const prevOf = j => j > 0 ? pics[j - 1] : look.ref;
  let on = i >= 0 ? pics[i] : look.ref, under = null, f = 1, shown = i;
  if (phase === "ref" || i < 0) { on = look.ref; shown = -1; }
  else if (phase === "sweep") { under = prevOf(i); f = split; shown = split < 0.5 ? i - 1 : i; }
  else if (phase === "fade") { under = prevOf(i); shown = split < 0.5 ? i - 1 : i; }
  else if (phase === "blink") {
    const before = Math.floor(share * length / (BLINK_STEP * (FILM_SPEED[o.speed] || 1)) + 1e-9) % 2 === 0;
    if (before) { on = prevOf(i); shown = i - 1; }
  }
  // the camera: the view as framed, or on its way in to the marks and back out (the move in); the closer
  // picture of the marks comes over the usual one on the way in and goes on the way out
  const push = look.push, closing = !!push && (["push", "refmark", "refhold", "pull"].includes(phase) || (phase === "ref" && !!push.open));
  const smooth = x => x <= 0 ? 0 : x >= 1 ? 1 : x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
  const wayIn = phase === "ref" || phase === "push", mix = phase === "ref" ? 0 : phase === "push" ? smooth(share) : phase === "pull" ? 1 - smooth(share) : 1;
  const cam = closing ? camAt((wayIn && push.open) || V, push, mix) : null;
  const closeAlpha = !closing || !look.refClose || phase === "ref" ? 0 : phase === "push" ? smooth(share / 0.4) : phase === "pull" ? 1 - smooth((share - 0.6) / 0.4) : 1;
  const draw = (a, b, split2, alpha = 1) => {
    g.save(); g.beginPath(); g.rect(pic.x, pic.y, pic.w, pic.h); g.clip(); g.globalAlpha = alpha;
    drawPanes(g, [{x: 0, y: 0, w: look.Q, h: look.Q, side: ""}], split2, S / look.Q,
      {a, b, W: S, H: S, ox0: sx, oy0: sy, smooth: true, refB: true, plain: true, cam});
    g.restore();
  };
  if (phase === "sweep") draw(on, under, f);
  else if (phase === "fade") { draw(null, under, 0); if (split > 0) draw(on, null, 1, split); }
  else if (on === look.ref && closing && wayIn && push.open && look.refWide) {      // from the surroundings: each closer picture over the wider one
    draw(null, look.refWide, 0); draw(null, look.refSoft || look.ref, 0);
    const whole = smooth((mix - 0.6) / 0.4);
    if (whole > 0) draw(null, look.ref, 0, whole);
    if (closeAlpha > 0) draw(null, look.refClose, 0, smooth((mix - 0.35) / 0.4));
  }
  else if (on === look.ref) { draw(null, look.ref, 0); if (closeAlpha > 0) draw(null, look.refClose, 0, closeAlpha); }
  else draw(on, null, 1);
  if (phase === "sweep" && f > 0 && f < 1) {                    // the divider: thin, lifted by a soft shadow
    const x = Math.round(sx + f * S);
    g.save(); g.beginPath(); g.rect(pic.x, pic.y, pic.w, pic.h); g.clip();
    g.shadowColor = "rgba(0,0,0,.6)"; g.shadowBlur = 8 * px; g.fillStyle = "rgba(255,255,255,.92)"; g.fillRect(x - 1, pic.y, 2, pic.h); g.restore();
  }
  // the marks on the high-detail picture, close: drawn in, one pulse, kept on the way back out, and gone
  // as the first date comes over them
  const comes = phase === "sweep" || phase === "fade";
  if (o.spot && push && !push.bare && !push.still && ["refmark", "refhold", "pull"].includes(phase)) {
    g.save(); g.beginPath(); g.rect(pic.x, pic.y, pic.w, pic.h); g.clip();
    spotlight(g, fr, cam, phase === "refmark" ? smooth(share) : phase === "pull" ? 1 - smooth(share) : 1);
    g.restore();
  }
  if (push && !push.bare && (phase === "refmark" || phase === "refhold" || phase === "pull" || (state.back && i === 0 && comes && share < 0.5))) {
    g.save(); g.beginPath(); g.rect(pic.x, pic.y, pic.w, pic.h); g.clip();
    filmMarks(g, S, sx, sy, look.Q, phase === "refmark" ? 1 - (1 - share) ** 3 : 1, phase === "refhold" ? Math.min(1, share * length / 0.9) : 0,
      o.mark, k, px, cam, comes ? 1 - share * 2 : 1);
    if (o.dims && ["refmark", "refhold", "pull"].includes(phase))
      markSizes(g, look, fr, cam, phase === "refmark" ? Math.max(0, (share - 0.7) / 0.3) : phase === "pull" ? Math.max(0, 1 - share * 2.5) : 1);
    g.restore();
  }
  const marked = phase === "mark" || (state.after && (phase === "hold" || phase === "rest" || (phase === "blink" && shown === last)));
  if (i === last && i >= 0 && marked) {
    const ease = x => 1 - (1 - x) ** 3;
    g.save(); g.beginPath(); g.rect(pic.x, pic.y, pic.w, pic.h); g.clip();
    filmMarks(g, S, sx, sy, look.Q, phase === "mark" ? ease(share) : 1, phase === "hold" ? Math.min(1, share * length / 0.9) : 0, o.mark, k, px);
    g.restore();
  }
  if (o.logo) logoPattern(g, look.logo, pic.x, pic.y, pic.w, pic.h, t);
  // the close-up of the marked place in its corner, from the way back out to the end
  if (push && push.insets && push.insets.length && (state.back || phase === "pull" || (push.still && i >= 0))) {
    const come = phase === "pull" ? Math.min(1, Math.max(0, (share * length - 0.5) / Math.max(0.1, length - 0.5)))
      : push.still && i === 0 && (phase === "sweep" || phase === "fade") ? share : 1;      // the camera stays: they come with the first date
    // the satellite pictures: the first date while the high-detail picture is still on, then the date on
    // screen, coming in and blinking as it does («الحديثة»); else the high-detail picture throughout
    let view = null;
    if (o.insetPic !== "ref" && pics.length) {
      if (i < 1) view = {on: pics[0], day: 1};
      else if (phase === "sweep") view = {on, under, f, day: shown + 1};
      else if (phase === "fade") view = {on, under, alpha: split, day: shown + 1};
      else view = {on, day: shown + 1};
    }
    const pointed = phase === "pull" || i === last || i < 0;     // the line goes to the mark, so only while the mark is on the picture
    const link = !pointed ? 0 : i === last && !marked && phase !== "pull" ? 0 : phase === "pull" ? Math.min(1, Math.max(0, (share - 0.6) / 0.4)) : push.still ? come : 1;
    for (const R of push.insets) insetOf(g, look, fr, push, cam, come, link, px, view, o, R);
  }
  // on the picture: a north arrow, a distance bar, and (without the panel) the date tag and the lower band
  const day = look.days ? look.days[shown + 1] : null;
  g.save(); g.shadowColor = "rgba(0,0,0,.7)"; g.shadowBlur = 6 * px;
  if (o.frame && fr.panel) {                                                // thin corners around the picture
    const e = 12, len = 34, xs = [pic.x + e, pic.x + pic.w - e], ys = [pic.y + e, pic.y + pic.h - e];
    g.strokeStyle = "rgba(255,255,255,.55)"; g.lineWidth = 1.5; g.lineCap = "butt"; g.lineJoin = "miter"; g.beginPath();
    for (const [x, dx] of [[xs[0], 1], [xs[1], -1]]) for (const [y, dy] of [[ys[0], 1], [ys[1], -1]]) { g.moveTo(x + dx * len, y); g.lineTo(x, y); g.lineTo(x, y + dy * len); }
    g.stroke();
  }
  if (o.north) {
    const cx = pic.x + 52, cy = pic.y + 56;
    g.fillStyle = "rgba(6,9,14,.62)"; g.beginPath(); g.arc(cx, cy, 30, 0, 6.2832); g.fill();
    g.fillStyle = white; g.beginPath(); g.moveTo(cx, cy - 20); g.lineTo(cx + 9, cy + 4); g.lineTo(cx, cy - 1); g.lineTo(cx - 9, cy + 4); g.closePath(); g.fill();
    text("N", cx, cy + 22, `800 15px ${look.ui}`, white, "center", "ltr");
  }
  const bandH = fr.panel ? 0 : (o.title && look.title) || o.coords || o.steps || o.brand ? 170 : 0;
  if (o.scale && look.span) {
    const mpp = (cam ? look.span * Math.max(1, V.zoom || 1) / cam.zoom : look.span) / S, metres = niceMetres(0.2 * pic.w * mpp), bar = metres / mpp;
    const x0 = pic.x + 40, y0 = pic.y + pic.h - bandH - 44;
    g.fillStyle = "rgba(6,9,14,.55)"; g.fillRect(x0 - 12, y0 - 34, bar + 24, 52);
    g.fillStyle = white; g.fillRect(x0, y0, bar, 4); g.fillRect(x0, y0 - 8, 3, 12); g.fillRect(x0 + bar - 3, y0 - 8, 3, 12);
    text(metres >= 1000 ? `${metres / 1000} km` : `${metres} m`, x0 + bar / 2, y0 - 12, `700 20px ${look.display}`, white, "center", "ltr");
  }
  if (!fr.panel && o.date && day) {                             // the date tag, top right (where Arabic starts)
    g.font = `700 34px ${look.display}`; const w1 = g.measureText(day.big).width;
    g.font = `600 18px ${look.display}`; const w2 = g.measureText(day.label).width;
    const w = Math.max(w1, w2) + 44, x1 = pic.x + pic.w - 28;
    g.fillStyle = "rgba(6,9,14,.66)";
    g.beginPath(); if (g.roundRect) g.roundRect(x1 - w, pic.y + 26, w, 92, 12); else g.rect(x1 - w, pic.y + 26, w, 92); g.fill();
    g.fillStyle = cyan; g.fillRect(x1 - 4, pic.y + 38, 4, 68);
    text(day.big, x1 - 22, pic.y + 70, `700 34px ${look.display}`, white, "right", day.ref ? "rtl" : "ltr");
    text(day.label, x1 - 22, pic.y + 102, `600 18px ${look.display}`, cyan);
  }
  g.restore();
  if (bandH) {                                                   // the lower band: title, coordinates, the film's steps
    const top = pic.y + pic.h - bandH, grad = g.createLinearGradient(0, top, 0, pic.y + pic.h);
    grad.addColorStop(0, "rgba(5,8,13,0)"); grad.addColorStop(0.45, "rgba(5,8,13,.72)"); grad.addColorStop(1, "rgba(5,8,13,.9)");
    g.fillStyle = grad; g.fillRect(pic.x, top, pic.w, bandH);
    const R = pic.x + pic.w - 36, up = o.brand ? 22 : 0;     // the channel's name under them lifts them a little
    if (o.title && look.title) text(look.title, R, top + 98 - up, `800 ${fr.W > 1080 ? 40 : 34}px ${look.display}`, white);
    if (o.coords) text(look.where, R, top + 138 - up - (up ? 6 : 0), `600 20px ${look.display}`, dim, "right", "ltr");
    if (o.brand) filmBrand(g, look, R, top + 150, 24, px);
    // the row of steps lower in the band: the date over its dot no longer runs into a long title (the owner, 12 Dec 2026);
    // under it, at the left, the credit
    if (o.steps && look.days) steps(g, look, shown, pic.x + 40, top + 140, Math.min(pic.w * 0.42, 120 * look.days.length), "row");
  }
  if (fr.panel) panel(g, look, fr.panel, shown, day);
  if (!fr.panel && look.duration) { g.fillStyle = "rgba(255,255,255,.16)"; g.fillRect(pic.x, pic.y + pic.h - 4, pic.w, 4); g.fillStyle = cyan; g.fillRect(pic.x, pic.y + pic.h - 4, pic.w * Math.min(1, t / look.duration), 4); }
  // the credit the pictures' licences ask for, small, at the foot on the left (the owner did not want it at
  // the bottom right, 13 Dec 2026; the licences ask for it, so it stays)
  const credit = look.credits && (shown < 0 ? look.credits.ref : look.credits.sat);
  if (credit) {
    g.save(); g.font = `500 ${fr.panel ? 14 : 12}px ${look.ui}`; g.direction = "ltr"; g.textAlign = "left";
    g.shadowColor = "rgba(0,0,0,.8)"; g.shadowBlur = 4 * px; g.fillStyle = "rgba(255,255,255,.5)";
    if (fr.panel) g.fillText(credit, fr.panel.x + 64, H - 30); else g.fillText(credit, pic.x + 14, pic.y + pic.h - 7);
    g.restore();
  }
  // the panel at the right of the picture: the title, the coordinates, the picture on now
  // (its name, its date big, its source) and the film's steps
  function panel(g2, lk, P, j, d) {
    const grad = g2.createLinearGradient(P.x, 0, P.x + P.w, 0);
    grad.addColorStop(0, "#060a11"); grad.addColorStop(1, "#0d1526");
    g2.fillStyle = grad; g2.fillRect(P.x, P.y, P.w, P.h);
    g2.fillStyle = "rgba(120,170,220,.045)";                     // a fine grid, barely there
    for (let x = P.x + 60; x < P.x + P.w; x += 60) g2.fillRect(x, P.y, 1, P.h);
    for (let y = P.y + 60; y < P.y + P.h; y += 60) g2.fillRect(P.x, y, P.w, 1);
    g2.fillStyle = "rgba(64,214,236,.7)"; g2.fillRect(P.x, 0, 3, P.h);
    const R = P.x + P.w - 64, L = P.x + 64, room = P.w - 128;
    let y = 84;                                                  // no logo here: the owner adds his own (12 Dec 2026)
    if (o.title && lk.title) {
      const plain = /^[\d\s.,+-]+$/.test(lk.title);              // a place without a name: its coordinates, left to right
      g2.font = `800 50px ${lk.display}`; g2.direction = "rtl";
      for (const ln of wrapWords(g2, lk.title, room).slice(0, 2)) { y += 60; text(ln.text.replace(/\s*[·|،-]\s*$/, ""), R, y, `800 50px ${lk.display}`, white, "right", plain ? "ltr" : "rtl"); }
      y += 12;
    }
    if (o.coords) { y += 42; text(lk.where, R, y, `600 24px ${lk.display}`, dim, "right", "ltr"); }
    y += 38; g2.fillStyle = "rgba(255,255,255,.1)"; g2.fillRect(L, y, room, 1); g2.fillStyle = cyan; g2.fillRect(R - 72, y - 1, 72, 3);
    if (d) {                                                     // the picture on now: it gives way softly to the next
      g2.save(); g2.globalAlpha = phase === "sweep" || phase === "fade" ? Math.min(1, Math.abs(split - 0.5) * 5) : 1;
      y += 46;
      g2.font = `700 25px ${lk.display}`; g2.direction = "rtl";
      const w = g2.measureText(d.label).width + 62;
      g2.fillStyle = d.ref ? "rgba(255,255,255,.08)" : "rgba(64,214,236,.14)";
      g2.beginPath(); if (g2.roundRect) g2.roundRect(R - w, y, w, 48, 24); else g2.rect(R - w, y, w, 48); g2.fill();
      g2.fillStyle = d.ref ? "#c9d3e2" : cyan; g2.beginPath(); g2.arc(R - 24, y + 24, 6, 0, 6.2832); g2.fill();
      text(d.label, R - 42, y + 33, `700 25px ${lk.display}`, d.ref ? "#dfe6f0" : cyan);
      y += 48;
      if (o.date) { y += d.ref ? 86 : 108; text(d.big, R, y, d.ref ? `800 60px ${lk.display}` : `700 98px ${lk.display}`, white, "right", d.ref ? "rtl" : "ltr"); }
      y += 46; text(d.src, R, y, `500 22px ${lk.display}`, dim, "right", "ltr");
      g2.restore();
    }
    const facts = lk.facts || [];                                // what the marks and the dates measure
    if (facts.length) {
      const gap = 14, cw = (room - gap * (facts.length - 1)) / facts.length, top = Math.max(y + 34, 580);
      facts.forEach(([name, value], q) => {
        const x1 = R - q * (cw + gap), x0 = x1 - cw;
        g2.fillStyle = "rgba(255,255,255,.045)"; g2.fillRect(x0, top, cw, 92);
        g2.fillStyle = "rgba(64,214,236,.75)"; g2.fillRect(x1 - 3, top, 3, 92);
        text(name, x1 - 20, top + 34, `600 19px ${lk.display}`, dim);
        text(value, x1 - 20, top + 72, `800 ${value.length > 13 ? 23 : 28}px ${lk.display}`, white, "right", /[\u0600-\u06ff]/.test(value) ? "rtl" : "ltr");
      });
      y = top + 92;
    }
    if (o.steps && lk.days) { const top = Math.max(y + 62, 736); steps(g2, lk, j, R, top, H - 126 - top, "column"); }
    if (o.brand) filmBrand(g2, lk, R, H - 64, 24, px);
    if (lk.duration) { g2.fillStyle = "rgba(255,255,255,.1)"; g2.fillRect(P.x + 3, H - 5, P.w - 3, 5); g2.fillStyle = cyan; const pw = (P.w - 3) * Math.min(1, t / lk.duration); g2.fillRect(P.x + P.w - pw, H - 5, pw, 5); }
  }
  // the film's steps: the high-detail picture and each date, the one on now lit, those before it white
  function steps(g2, lk, j, x, y, room, way) {
    const days = lk.days, n = days.length;
    if (way === "column") {
      const gap = Math.min(54, room / Math.max(1, n - 1 || 1));
      g2.fillStyle = "rgba(255,255,255,.14)"; g2.fillRect(x - 9, y, 2, gap * (n - 1));
      g2.fillStyle = "rgba(64,214,236,.8)"; g2.fillRect(x - 9, y, 2, gap * Math.max(0, j + 1));      // the way so far
      days.forEach((d, m) => {
        const yy = y + m * gap, now = m === j + 1, done = m < j + 1;
        g2.fillStyle = now ? cyan : done ? "rgba(240,244,250,.7)" : "rgba(138,151,170,.45)";
        g2.beginPath(); g2.arc(x - 8, yy, now ? 9 : 6, 0, 6.2832); g2.fill();
        const label = d.ref ? "صورة عالية الدقة" : d.big;
        text(label, x - 30, yy + 9, `${now ? 800 : 600} ${now ? 28 : 24}px ${lk.display}`, now ? white : done ? "rgba(240,244,250,.75)" : "rgba(138,151,170,.6)",
          "right", d.ref ? "rtl" : "ltr");
      });
    } else {
      const gap = n > 1 ? room / (n - 1) : 0;
      g2.fillStyle = "rgba(255,255,255,.18)"; g2.fillRect(x, y - 1, gap * (n - 1), 2);
      days.forEach((d, m) => {
        const xx = x + m * gap, now = m === j + 1, done = m < j + 1;
        g2.fillStyle = now ? cyan : done ? "rgba(240,244,250,.8)" : "rgba(138,151,170,.5)";
        g2.beginPath(); g2.arc(xx, y, now ? 8 : 5, 0, 6.2832); g2.fill();
        if (now) text(d.ref ? "مرجعية" : d.big, xx, y - 18, `700 18px ${lk.display}`, white, "center", d.ref ? "rtl" : "ltr");
      });
    }
  }
}
// The close-up of the marked place in its corner (the owner's films of 13 Dec 2026): framed white with the
// film's line of colour under it, growing in as it comes (`share`), and a thin line from its corner nearest
// the marks to their nearest corner, drawn out (`link`) and ending in a dot. It shows `view` (the satellite
// picture of a date, or two of them as they change: «الحديثة», the owner's choice of 14 Dec 2026) or else
// the high-detail picture, the closer one over it; a small tag in it says which. Never marks inside it.
function insetOf(g, look, fr, push, cam, share, link, px, view = null, o = FILM_LOOK, R = push.inset) {
  if (share <= 0 || !R) return;
  const v = V, c = cam || v, {S, sx, sy} = fr, m = R.box || push.box, a = 1 - (1 - share) ** 3;
  const w = R.s * (0.92 + 0.08 * a), cx = R.x + R.s / 2, cy = R.y + R.s / 2, x0 = cx - w / 2, y0 = cy - w / 2;
  const at = (x, y) => [sx + S * (0.5 + (x - c.cx) * c.zoom), sy + S * (0.5 + (y - c.cy) * c.zoom)];
  const [bx0, by0] = at(m.x0, m.y0), [bx1, by1] = at(m.x1, m.y1);
  if (link > 0) {
    let ex = cx < bx0 ? bx0 : cx > bx1 ? bx1 : (bx0 + bx1) / 2, ey = cy < by0 ? by0 : cy > by1 ? by1 : (by0 + by1) / 2;
    if (m.round) {                                                // to the circle itself, not the corner of the box around it
      const mx = (bx0 + bx1) / 2, my = (by0 + by1) / 2, far = Math.hypot(cx - mx, cy - my) || 1;
      ex = mx + (cx - mx) / far * (bx1 - bx0) / 2; ey = my + (cy - my) / far * (by1 - by0) / 2;
    }
    const fx = Math.min(Math.max(ex, x0), x0 + w), fy = Math.min(Math.max(ey, y0), y0 + w);
    g.save(); g.globalAlpha = a; g.strokeStyle = "rgba(255,255,255,.92)"; g.lineWidth = 1.6; g.shadowColor = "rgba(0,0,0,.8)"; g.shadowBlur = 5 * px;
    g.beginPath(); g.moveTo(fx, fy); g.lineTo(fx + (ex - fx) * link, fy + (ey - fy) * link); g.stroke();
    if (link >= 1) { g.fillStyle = "#fff"; g.beginPath(); g.arc(ex, ey, 3.2, 0, 6.2832); g.fill(); }
    g.restore();
  }
  g.save(); g.globalAlpha = a;
  g.shadowColor = "rgba(0,0,0,.7)"; g.shadowBlur = 14 * px; g.fillStyle = "#05080d";
  g.fillRect(x0 - 3, y0 - 3, w + 6, w + 6); g.shadowBlur = 0;
  if (view) {
    const pic = p => insetPicture(look, p, R, m, px);
    g.save(); g.beginPath(); g.rect(x0, y0, w, w); g.clip(); g.imageSmoothingEnabled = true; g.imageSmoothingQuality = "high";
    if (view.under) g.drawImage(pic(view.under), x0, y0, w, w);
    if (view.under && view.f != null) {                        // the newer date comes over the one before, as in the film
      g.save(); g.beginPath(); g.rect(x0, y0, w * view.f, w); g.clip(); g.drawImage(pic(view.on), x0, y0, w, w); g.restore();
      if (view.f > 0 && view.f < 1) { g.fillStyle = "rgba(255,255,255,.92)"; g.fillRect(Math.round(x0 + w * view.f) - 1, y0, 2, w); }
    } else { g.globalAlpha = a * (view.alpha == null ? 1 : view.alpha); g.drawImage(pic(view.on), x0, y0, w, w); }
    g.restore();
  } else {
    const near = {zoom: 1 / R.span, cx: m.cx, cy: m.cy};
    for (const b of [look.ref, look.refClose]) if (b) drawPanes(g, [{x: 0, y: 0, w, h: w, side: ""}], 0, 1,
      {a: null, b, W: w, H: w, ox0: x0, oy0: y0, smooth: true, refB: true, plain: true, cam: near});
  }
  g.strokeStyle = "rgba(255,255,255,.95)"; g.lineWidth = 2; g.strokeRect(x0, y0, w, w);
  g.fillStyle = "#40d6ec"; g.fillRect(x0, y0 + w - 4, w, 4);
  // which picture it is: the date of the satellite picture, or the high-detail one
  const d = look.days && look.days[view ? view.day : 0];
  if (o.date && d) {
    const word = d.ref ? "مرجعية" : d.big;
    g.font = `700 15px ${look.display}`; const tw = g.measureText(word).width + 16;
    g.fillStyle = "rgba(6,9,14,.72)"; g.beginPath(); if (g.roundRect) g.roundRect(x0 + 8, y0 + 8, tw, 26, 6); else g.rect(x0 + 8, y0 + 8, tw, 26); g.fill();
    g.direction = d.ref ? "rtl" : "ltr"; g.textAlign = "center"; g.fillStyle = "#f0f4fa"; g.fillText(word, x0 + 8 + tw / 2, y0 + 26);
  }
  g.restore();
}
// The satellite picture of the close-up, drawn once at its size in the film and lightly sharpened there
// (an unsharp mask as wide as half a satellite pixel at that size): crisper edges, and no detail the 10 m
// pixels do not hold. Kept for the film (`look.insetCache`).
function insetPicture(look, pic, R, m, px) {
  const caches = look.insetCaches || (look.insetCaches = []);
  const cache = !R.index ? look.insetCache || (look.insetCache = new Map()) : caches[R.index] || (caches[R.index] = new Map());
  if (cache.has(pic)) return cache.get(pic);
  const size = Math.max(16, Math.round(R.s * px)), c = document.createElement("canvas");
  c.width = size; c.height = size;
  drawPanes(c.getContext("2d"), [{x: 0, y: 0, w: size, h: size, side: ""}], 1, 1,
    {a: pic, b: null, W: size, H: size, smooth: true, plain: true, cam: {zoom: 1 / R.span, cx: m.cx, cy: m.cy}});
  unsharp(c, Math.max(1, Math.round(size / (V.grid.size * R.span) * 0.5)), 0.6);
  cache.set(pic, c);
  return c;
}
// an unsharp mask of radius r (two box blurs, near a Gaussian) on a canvas, in place
function unsharp(c, r, amount) {
  try {
    const g = c.getContext("2d"), img = g.getImageData(0, 0, c.width, c.height);
    if (!img || !img.data) return;
    const {width: w, height: h, data: d} = img, blur = new Float32Array(w * h), tmp = new Float32Array(w * h);
    const box = (src, dst, len, step, count, stride) => {        // a running mean along each line
      for (let k = 0; k < count; k++) {
        const base = k * stride;
        let sum = 0;
        for (let j = -r; j <= r; j++) sum += src[base + Math.min(len - 1, Math.max(0, j)) * step];
        for (let j = 0; j < len; j++) {
          dst[base + j * step] = sum / (2 * r + 1);
          sum += src[base + Math.min(len - 1, j + r + 1) * step] - src[base + Math.max(0, j - r) * step];
        }
      }
    };
    for (let ch = 0; ch < 3; ch++) {
      for (let q = 0; q < w * h; q++) blur[q] = d[q * 4 + ch];
      for (let pass = 0; pass < 2; pass++) { box(blur, tmp, w, 1, h, w); box(tmp, blur, h, w, w, 1); }
      for (let q = 0; q < w * h; q++) d[q * 4 + ch] = d[q * 4 + ch] + amount * (d[q * 4 + ch] - blur[q]);
    }
    g.putImageData(img, 0, 0);
  } catch (e) { /* a picture the browser will not read back: as it is */ }
}
// The closer high-detail picture with soft edges, so it lies on the usual one without a seam during the
// move in (the map's zooms can differ a little in colour)
function feathered(src, share = 0.1) {
  if (!src || !(src.width > 0) || typeof document === "undefined") return src;
  const c = document.createElement("canvas");
  c.width = src.width; c.height = src.height;
  const g = c.getContext("2d"), f = Math.max(1, Math.round(Math.min(c.width, c.height) * share));
  g.drawImage(src, 0, 0);
  g.globalCompositeOperation = "destination-out";
  const edge = (gx0, gy0, gx1, gy1, x, y, ew, eh) => {
    const gr = g.createLinearGradient(gx0, gy0, gx1, gy1);
    gr.addColorStop(0, "rgba(0,0,0,1)"); gr.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = gr; g.fillRect(x, y, ew, eh);
  };
  edge(0, 0, f, 0, 0, 0, f, c.height); edge(c.width, 0, c.width - f, 0, c.width - f, 0, f, c.height);
  edge(0, 0, 0, f, 0, 0, c.width, f); edge(0, c.height, 0, c.height - f, 0, c.height - f, c.width, f);
  g.globalCompositeOperation = "source-over";
  c.win = src.win; c.srcW = src.srcW;
  return c;
}
// The channel's name as the owner chose it for these films (13 Dec 2026): «ALFAQAAR313 | GEOINT», in the
// app's Latin letters, ending at R on the line y
function filmBrand(g, look, R, y, size, px) {
  const lat = `"Chakra Petch", ${look.ui}`, u = size / 24;
  g.save(); g.direction = "ltr"; g.textAlign = "left"; g.textBaseline = "alphabetic";
  g.shadowColor = "rgba(0,0,0,.75)"; g.shadowBlur = 6 * px;
  if ("letterSpacing" in g) g.letterSpacing = `${3 * u}px`;
  g.font = `500 ${size}px ${lat}`; const w2 = g.measureText("GEOINT").width;
  g.font = `700 ${size}px ${lat}`; const w1 = g.measureText("ALFAQAAR313").width;
  const gap = 16 * u, x2 = R - w2, bar = x2 - gap, x1 = bar - gap - w1;
  g.fillStyle = "#ffffff"; g.fillText("ALFAQAAR313", x1, y);
  g.fillStyle = "rgba(64,214,236,.85)"; g.fillRect(bar - 1, y - 20 * u, 2, 24 * u);
  g.font = `500 ${size}px ${lat}`; g.fillStyle = "#40d6ec"; g.fillText("GEOINT", x2, y);
  g.restore();
}
// the Latin letters of the channel's name, asked for before the first picture (a canvas does not wait)
async function latinFont() {
  try {
    if (document.fonts && document.fonts.load) await Promise.race([Promise.all(['700 24px "Chakra Petch"', '500 24px "Chakra Petch"'].map(f => document.fonts.load(f))),
      new Promise(r => setTimeout(r, 2500))]);
  } catch (e) { /* the app's own letters */ }
}
// what the film's steps need to know of its move in
function pushSteps(p) { return {zoomIn: !!(p && !p.still), bare: !!(p && p.bare), wide: !!(p && p.open), stay: !!(p && p.stay && !p.insets.length)}; }
async function recordRefFilm(canvas, type, film, onProgress, cancelled) {
  const g = canvas.getContext("2d");
  await fontsReady();
  const o = film.o || filmLook(), look = {...refLook(film.ref, film.pics, film.passes, o, film.refClose, film.refWide), logo: await logoImage()};
  if (o.brand) await latinFont();
  const plan = filmPlan("ref", film.pics.length, {...o, ...pushSteps(look.push)});
  look.duration = plan.duration;                               // the thin line of the film's own time at its foot
  const timed = {duration: plan.duration, at: t => Object.assign(plan.at(t), {t})};      // the logo drifts with the film's own clock
  return recordPlan(canvas, type, timed, state => drawRefFilm(g, look, state), onProgress, cancelled, filmBitrate(canvas.width, canvas.height));
}
async function takeFilm() {
  const v = V, box = el("#shot"), type = filmType();
  const close = () => { box.hidden = true; box.innerHTML = ""; };
  const btn = (id, text, primary) => `<button class="btn ba-btn${primary ? " primary" : ""}" type="button" id="${id}">${text}</button>`;
  const both = !!(picture("before", v.combo) && picture("after", v.combo));
  if (!both && !picture("after", v.combo) && !picture("before", v.combo)) { toast("الفيديو يحتاج صورة واحدة على الأقل"); return; }
  if (!type || !document.createElement("canvas").captureStream) {
    box.innerHTML = `<p>هذا المتصفح لا يسجّل الفيديو. استخدم «صورة» أو «تقرير» بدلاً منه.</p><div class="actions">${btn("shotClose", "إغلاق")}</div>`;
    box.hidden = false; el("#shotClose").onclick = close;
    return;
  }
  // the template: «قبل وبعد» as on the screen, or the high-detail picture first and the chosen dates over it
  let kind = both ? (v.filmKind === "ref" ? "ref" : "compare") : "ref";
  // the dates the reference film may show: the clear and the partly clear ones, newest first; those on
  // the screen are chosen at first, and the owner adds or drops any (they play oldest first)
  const chips = stripOf(v.passes, {}).filter(c => c.grade === 0 || c.grade === 1 || c.pass === v.before || c.pass === v.after).slice(0, 30);
  const chosen = new Set((v.filmKeys || [v.before, v.after].filter(Boolean).map(p => p.key)).filter(key => chips.some(c => c.key === key)));
  if (!chosen.size) for (const p of [v.after, v.before]) if (p) { chosen.add(p.key); break; }
  const dayChip = c => `<button type="button" class="ba-fday g${c.grade}" data-key="${esc(c.key)}" aria-pressed="${chosen.has(c.key)}" title="${esc(c.title)}"><i class="dot"></i><b>${c.day}</b><span>${c.month}</span><small dir="ltr">${c.sat}</small></button>`;
  // the reference film's settings (the owner's «إعدادات احترافية»), kept for the next film
  const o = filmLook();
  const seg = (name, opts) => `<span class="ba-seg ba-fset" data-set="${name}">${opts.map(([val, txt]) => `<button type="button" data-val="${val}" aria-pressed="${o[name] === val}">${txt}</button>`).join("")}</span>`;
  const tog = (name, txt) => `<button type="button" class="ba-ftog" data-tog="${name}" aria-pressed="${!!o[name]}">${txt}</button>`;
  const named = await new Promise(res => {             // the name at the top of the film, as the owner writes it
    box.innerHTML = `<form class="ba-filmname" id="filmName">
      <label>قالب الفيديو</label>
      <span class="ba-seg ba-filmkind"><button type="button" id="filmKindCompare" aria-pressed="${kind === "compare"}"${both ? "" : " disabled"}>قبل وبعد</button><button type="button" id="filmKindRef" aria-pressed="${kind === "ref"}">صورة عالية الدقة ثم صورة القمر</button></span>
      <div id="filmTitleBox"><label for="filmTitle">اسم الموقع في الفيديو</label>
      <input id="filmTitle" type="text" maxlength="80" autocomplete="off" value="${esc(v.filmTitle || titleOf())}"></div>
      <div class="ba-filmref" id="filmRef"${kind === "ref" ? "" : " hidden"}>
        <label>الصور بعد الصورة عالية الدقة</label>
        <div class="ba-fdays" id="filmDays" role="group" aria-label="تواريخ الصور في الفيديو">${chips.map(dayChip).join("")}</div>
        <div class="ba-fsets" id="filmSets">
          <b>إعدادات احترافية</b>
          <label>الشكل</label>${seg("layout", [["panel", "لوحة جانبية"], ["wide", "صورة كاملة عريضة"], ["square", "مربع"]])}
          <label>الانتقال بين الصور</label>${seg("wipe", [["wipe", "فاصل متحرك"], ["fade", "تلاشٍ"]])}
          <label>السرعة</label>${seg("speed", [["calm", "هادئة"], ["normal", "عادية"], ["fast", "سريعة"]])}
          <label>العلامة</label>${seg("mark", [["rect", "خط كامل رفيع"], ["corners", "زوايا"]])}
          <button class="btn ba-btn" type="button" id="filmMark">⌖ حدّد المكان على الصورة المرجعية (مربع أو دائرة)</button>
          <label>الصورة المكبّرة في الزاوية</label>${seg("insetPic", [["sat", "الحديثة (صور القمر)"], ["ref", "المرجعية (عالية الدقة)"]])}
          <label>ما يظهر في الفيديو</label>
          <div class="ba-ftogs">${tog("push", "تقريب على العلامة")}${tog("inset", "صورة مقرّبة في الزاوية")}${tog("spot", "تعتيم ما حول العلامة")}${tog("dims", "أبعاد العلامة بالمتر")}${tog("frame", "إطار الزوايا")}${tog("date", "التاريخ")}${tog("title", "اسم الموقع")}${tog("coords", "الإحداثيات")}${tog("steps", "شريط التواريخ")}${tog("north", "سهم الشمال")}${tog("scale", "مقياس المسافة")}${tog("blink", "وميض قبل وبعد")}${tog("logo", "شعار القناة")}${tog("brand", "اسم القناة ALFAQAAR313")}</div>
        </div>
        <p class="ba-ro-note">تظهر الصورة عالية الدقة كاملة، وإن كنت قد كبّرت المكان يبدأ الفيديو من المحيط ويقترب إليه، وإن رسمت علامة تقترب الكاميرا منها وتُرسم عليها (الأدق أن ترسمها على الصورة المرجعية)، ثم تعود وتبقى صورة مكبّرة لها في الزاوية: «الحديثة» تعرض صورة القمر بكل تاريخ تختاره، و«المرجعية» تعرض الصورة عالية الدقة. بعدها الصور التي تختارها من الأقدم إلى الأحدث، والعلامة على الأحدث، ثم وميض بين آخر تاريخين إن اخترته واخترت تاريخين أو أكثر. صور القمر دقتها 10 أمتار: تكبيرها لا يُظهر تفاصيل أكثر مما التقطه القمر.</p>
      </div>
      <div class="actions">${btn("filmGo", "سجّل الفيديو", true)}${btn("shotClose", "إلغاء")}</div></form>`;
    box.hidden = false;
    const pick = k => {
      kind = k;
      el("#filmKindCompare").setAttribute("aria-pressed", String(k === "compare"));
      el("#filmKindRef").setAttribute("aria-pressed", String(k === "ref"));
      el("#filmRef").hidden = k !== "ref";
    };
    el("#filmSets").addEventListener("click", e => {             // a choice of a setting, or a switch
      const b = e.target && e.target.closest ? e.target.closest("[data-val],[data-tog]") : null;
      if (!b) return;
      if (b.dataset.tog) { o[b.dataset.tog] = !o[b.dataset.tog]; b.setAttribute("aria-pressed", String(o[b.dataset.tog])); return; }
      const group = b.closest ? b.closest("[data-set]") : null;
      if (!group) return;
      o[group.dataset.set] = b.dataset.val;
      for (const x of group.querySelectorAll ? group.querySelectorAll("[data-val]") : []) x.setAttribute("aria-pressed", String(x === b));
    });
    const mk = el("#filmMark");
    if (mk) mk.onclick = () => {                                 // to the high-detail picture to mark the place, then back here
      const words = String((el("#filmTitle") || {}).value || "").trim();
      if (words) v.filmTitle = words;
      v.filmKind = "ref"; v.filmKeys = [...chosen]; store.set(KEYS.film, o);
      res("mark");
    };
    el("#filmKindCompare").onclick = () => { if (both) pick("compare"); };
    el("#filmKindRef").onclick = () => pick("ref");
    el("#filmDays").addEventListener("click", e => {
      const b = e.target && e.target.closest ? e.target.closest("[data-key]") : null;
      if (!b) return;
      const key = b.dataset.key;
      if (chosen.has(key)) chosen.delete(key);
      else if (chosen.size >= 6) { toast("ستّ صور على الأكثر في الفيديو"); return; }
      else chosen.add(key);
      b.setAttribute("aria-pressed", String(chosen.has(key)));
    });
    const input = el("#filmTitle");
    if (input && input.focus) { input.focus(); if (input.select) input.select(); }
    const go = () => { if (kind === "ref" && !chosen.size) { toast("اختر صورة واحدة على الأقل"); return; } res(true); };
    el("#filmGo").onclick = go;
    el("#filmName").addEventListener("submit", e => { e.preventDefault(); go(); });
    el("#shotClose").onclick = () => res(false);
  });
  if (!named || V !== v) { close(); return; }
  if (named === "mark") {
    close();
    const back = {zoom: v.zoom, cx: v.cx, cy: v.cy};             // the film keeps the framing he had before marking
    if (v.mark.kind === "arrow") v.mark.kind = "rect";
    if (v.tool !== "mark") setTool("mark");
    refShow(true); v.refFilm = back; renderMeasure();
    return;
  }
  const typed = String((el("#filmTitle") || {}).value || "").trim();
  v.filmTitle = typed || titleOf();
  rememberName(v, typed);
  if (both) v.filmKind = kind;
  let film = null;
  if (kind === "ref") {
    v.filmKeys = [...chosen];
    store.set(KEYS.film, o);
    const passes = v.passes.filter(p => chosen.has(p.key)).sort((a, b) => a.time - b.time);
    box.innerHTML = `<p id="filmStatus" role="status">جارٍ تحميل الصورة عالية الدقة…</p><div class="actions">${btn("shotClose", "إلغاء")}</div>`;
    let stop = false;
    const ctl = typeof AbortController === "function" ? new AbortController() : null;
    el("#shotClose").onclick = () => { stop = true; if (ctl) ctl.abort(); close(); };
    const failed = text => { box.innerHTML = `<p>${text}</p><div class="actions">${btn("shotClose", "إغلاق")}</div>`; el("#shotClose").onclick = close; };
    const ref = await refImage(v, 25000, filmNeed(o.layout));
    if (stop || box.hidden || V !== v) return;
    if (!ref) { failed("تعذّر تحميل الصورة عالية الدقة لهذا المكان. تأكد من الاتصال وحاول مرة أخرى."); return; }
    // the marks' place closer, for the move in to them (without it the film goes in less close, or not at all)
    let refClose = null;
    const part = o.push ? closeWindow(v) : null;
    if (part) {
      const st = el("#filmStatus");
      if (st) st.textContent = "جارٍ تحميل الصورة المقرّبة للعلامة…";
      refClose = await refImage(v, 20000, 2 * filmNeed(o.layout), part);
      if (stop || box.hidden || V !== v) return;
    }
    // a view already zoomed in: its surroundings, for the way in (without them the film opens on the view)
    let refWide = null;
    const around = o.push ? openWindow(v) : null;
    if (around) {
      const st = el("#filmStatus");
      if (st) st.textContent = "جارٍ تحميل صورة المحيط…";
      refWide = await refImage(v, 15000, 0, around);
      if (stop || box.hidden || V !== v) return;
    }
    let scenes = null;
    try {
      scenes = await filmScenes(v, passes, ctl && ctl.signal, (i, n) => { const st = el("#filmStatus"); if (st) st.textContent = `جارٍ تحميل صورة القمر ${i + 1} من ${n}…`; });
    } catch (e) { scenes = null; }
    if (stop || box.hidden || V !== v) return;
    if (!scenes) { failed("تعذّر تحميل صور القمر المختارة. تأكد من الاتصال وحاول مرة أخرى."); return; }
    film = {ref, refClose, refWide, pics: filmPictures(v, scenes), passes, o};
  }
  const fz = kind === "ref" ? filmCanvas(filmFrame(o.layout)) : filmSize();
  box.innerHTML = `<canvas id="filmCanvas" width="${fz.CW}" height="${fz.CH}" aria-label="الفيديو أثناء التسجيل"></canvas>
    <p id="filmStatus" role="status">جارٍ تسجيل الفيديو…</p><div class="actions">${btn("shotClose", "إلغاء")}</div>`;
  box.hidden = false;
  let cancel = false;
  el("#shotClose").onclick = () => { cancel = true; close(); };
  let blob = null;
  const progress = share => { const s = el("#filmStatus"); if (s) s.textContent = `جارٍ تسجيل الفيديو… ${Math.round(share * 100)}%`; };
  try { blob = await (kind === "ref" ? recordRefFilm(el("#filmCanvas"), type, film, progress, () => cancel || box.hidden) : recordFilm(el("#filmCanvas"), type, progress, () => cancel || box.hidden)); }
  catch (e) { blob = null; }
  if (cancel || box.hidden) return;
  if (!blob) {
    box.innerHTML = `<p>تعذّر تسجيل الفيديو. حاول مرة أخرى.</p><div class="actions">${btn("shotClose", "إغلاق")}</div>`;
    el("#shotClose").onclick = close;
    return;
  }
  const ext = blob.type.includes("mp4") ? "mp4" : "webm", name = `ALFAQAAR-${kind === "ref" ? "reference" : "before-after"}-${v.lat.toFixed(3)}_${v.lon.toFixed(3)}.${ext}`;
  const file = new File([blob], name, {type: blob.type}), url = URL.createObjectURL(blob);
  const canShare = !!(navigator.canShare && navigator.canShare({files: [file]}));
  box.innerHTML = `<video src="${url}" controls playsinline muted loop autoplay></video>
    <div class="actions">${btn("shotSave", canShare ? "حفظ أو إرسال الفيديو" : "تنزيل الفيديو", true)}${btn("shotClose", "إغلاق")}</div>
    <p>${canShare ? "ستفتح نافذة المشاركة: اختر «حفظ الفيديو» أو أرسله مباشرة." : "يُحفظ الملف في التنزيلات."}${ext === "webm" ? " الصيغة WebM: تعمل في تلغرام وأندرويد والحاسوب." : ""}</p>`;
  el("#shotClose").onclick = () => { close(); URL.revokeObjectURL(url); };
  el("#shotSave").onclick = async () => {
    if (canShare) { try { await navigator.share({files: [file], title: titleOf()}); return; } catch (e) { if (e.name === "AbortError") return; } }
    const link = document.createElement("a"); link.href = url; link.download = name;
    document.body.appendChild(link); link.click(); link.remove(); toast("حُفظ الفيديو");
  };
}
async function share() {
  const v = V;
  const hash = routeOf({lat: v.lat, lon: v.lon, half: v.half, before: v.before && v.before.date, after: v.after && v.after.date, name: titleOf(),
    show: v.show, combo: v.combo, layer: v.layer});
  const url = location.origin + location.pathname + "#" + encodeURIComponent(hash);
  const p = v.pair, c = p && pairOn(v) ? p.change : null, u = p && pairOn(v) ? p.burn : null;
  const text = [titleOf(), v.before ? "قبل: " + dateAr(v.before.time) : "", v.after ? (v.before ? "بعد: " : "الصورة: ") + dateAr(v.after.time) : "",
    c && !quietChange(c) ? "تغيّر مرصود: نحو " + areaText(c.areaHa) : "", u && !quietBurn(u) ? "أثر احتراق محتمل: نحو " + areaText(u.areaHa) : "",
    `${v.lat.toFixed(4)}, ${v.lon.toFixed(4)}`].filter(Boolean).join("\n");
  if (navigator.share) { try { await navigator.share({title: titleOf(), text, url}); return; } catch (e) { if (e.name === "AbortError") return; } }
  copy(text + "\n" + url);
}
function star() {
  const v = V, list = places(), at = list.findIndex(p => samePlace(p, v));
  if (at >= 0) { list.splice(at, 1); store.set(KEYS.places, list); toast("حُذف من المواقع المحفوظة"); renderHead(); return; }
  const name = (root.prompt("اسم الموقع", titleOf()) || "").trim();
  if (!name) return;
  list.unshift({name: name.slice(0, 80), lat: +v.lat.toFixed(5), lon: +v.lon.toFixed(5), half: v.half, seen: Date.now()});
  store.set(KEYS.places, list.slice(0, 60));
  if (!v.title) { v.title = name; syncRoute(); }
  toast("حُفظ الموقع"); renderHead();
}

/* ------------------------------------------------------------------ taps */
function onClick(e) {
  const t = e.target.closest("[data-act]");
  if (!t || t.disabled) return;
  const act = t.dataset.act, v = V;
  if (act === "back") return BA.back();
  if (act === "pick") return BA.startPick();
  if (act === "draw") return BA.startPick("area");
  if (act === "here") return BA.here();
  if (act === "open") return setRoute(routeOf({lat: +t.dataset.lat, lon: +t.dataset.lon, half: +t.dataset.half || 2, name: t.dataset.name}));
  if (act === "show") return BA.show(+t.dataset.lat, +t.dataset.lon, t.dataset.name);
  if (act === "forget") { const list = places(); list.splice(+t.dataset.i, 1); store.set(KEYS.places, list); return showChooser(); }
  if (!v) return;
  if (act === "look") setShow(t.dataset.look);
  else if (act === "blink") setShow(v.show === "blink" ? "split" : "blink");
  else if (act === "mode") setMode(t.dataset.mode);
  else if (act === "marks") { v.marks = !marksOn(v); renderModes(); renderLegend(); paint(); }
  else if (act === "enhance") { v.enhance = !v.enhance; store.set(KEYS.enhance, v.enhance); renderModes(); renderFind(); showBusy(); paint(); }
  else if (act === "side") { if (v.active !== t.dataset.side) { v.active = t.dataset.side; if (v[v.active]) v.focus = v.active; renderDates(); renderStrip(); paint(); } }
  else if (act === "step") step(t.dataset.side, +t.dataset.dir);
  else if (act === "take") {
    const p = v.passes.find(x => x.key === t.dataset.key), side = t.dataset.side || v.active;
    // a date tapped in the strip goes to the side in hand; in the old list a second tap let it go
    if (p && (v[side] !== p || t.dataset.side)) setSide(side, v[side] === p ? null : p);
  }
  else if (act === "quick") quick(t.dataset.q);
  else if (act === "expand") { v.expand = !v.expand; renderStrip(); }
  else if (act === "size") {
    const h = +t.dataset.half;
    if (h !== v.half && SIZES.includes(h)) {
      v.half = h; v.want = {before: v.before && v.before.date, after: v.after && v.after.date};
      if (!v.auto && !v.want.before && !v.want.after) v.auto = true;
      syncRoute(); renderChrome(); start();
    }
  }
  else if (act === "older" || act === "newer") extend(act === "older" ? -1 : 1);
  else if (act === "noday") setDay("");
  else if (act === "tool") setTool(t.dataset.tool);
  else if (act === "ticks") { v.ticks = !v.ticks; store.set(KEYS.ticks, v.ticks); renderTools(); paint(); }
  else if (act === "mshape" || act === "mcolor") {
    if (act === "mshape") v.mark.kind = ["arrow", "circle"].includes(t.dataset.kind) ? t.dataset.kind : "rect";
    else if (MARK_COLORS.includes(t.dataset.color)) v.mark.color = t.dataset.color;
    store.set(KEYS.mark, v.mark); renderMeasure();
  }
  else if (act === "mbase") refShow(t.dataset.ref === "1");
  else if (act === "filmback") { const was = v.refFilm; refShow(false); if (was) Object.assign(v, was); setTool(""); takeFilm(); }
  else if (act === "mundo") { v.notes.pop(); renderMeasure(); paint(); }
  else if (act === "mclear") { v.notes = []; renderMeasure(); paint(); }
  else if (act === "hires") BA.hires(v);
  else if (act === "shift") { v.cx += 0.5 * +t.dataset.dx; v.cy += 0.5 * +t.dataset.dy; moveArea(); }
  else if (act === "measure") setTool("measure");
  else if (act === "undo") { if (v.area && v.area.pts.length) { v.area.pts.pop(); renderMeasure(); paint(); } }
  else if (act === "wipe") { v.area = {pts: []}; renderMeasure(); paint(); }
  else if (act === "fit") { v.zoom = 1; v.cx = v.cy = 0.5; renderTools(); paint(); }
  else if (act === "zoom") { const r = el("#baStage").getBoundingClientRect(); zoomAt(v.zoom * (+t.dataset.dir > 0 ? 1.6 : 0.625), r.left + r.width / 2, r.top + r.height / 2); }
  else if (act === "copy") copy(t.dataset.text);
  else if (act === "retry") { v.error = null; if (t.dataset.what === "load") loadPair(); else start(); }
  else if (act === "lite") {
    v.lite = !v.lite; store.set(KEYS.lite, v.lite);
    renderChrome();
    if (pixelOf(v.half, true) !== pixelOf(v.half, false)) regrid(); else loadPair();
  }
  else if (act === "share") share();
  else if (act === "star") star();
  else if (act === "film") takeFilm();
  else if (act === "shot") presentPicture(renderShot, `ALFAQAAR-before-after-${v.lat.toFixed(3)}_${v.lon.toFixed(3)}.png`, titleOf(), "جارٍ تجهيز صورة المقارنة…");
  else if (act === "report") presentPicture(renderReport, `ALFAQAAR-report-${v.lat.toFixed(3)}_${v.lon.toFixed(3)}.png`, titleOf(), "جارٍ تجهيز التقرير…");
  else if (act === "print") printReport();
}
// «توفير البيانات» on a wide box changes the size of a point: the same dates are read again on the new grid
function regrid() {
  const v = V, sky = v.grid.sky;
  if (v.load) v.load.abort();
  v.grid = I.makeGrid(v.lat, v.lon, v.half, pointsOf(v.half, v.lite));
  v.grid.sky = sky;                                  // the sky was judged over the same box: nothing to check again
  Object.assign(v, {shown: {}, img: {before: new Map(), after: new Map()}, pair: null, job: null, working: "", hot: {before: [], after: []}, hotKey: {before: "", after: ""},
    zoom: 1, cx: 0.5, cy: 0.5, measure: null, area: null, probe: null, refOn: false, refPic: null, refAsked: null, refFilm: null});
  renderMeasure(); renderPixel();
  loadPair();
}
// From the search at the top of the app (index.html): a place's pictures at once…
BA.open = function (p) {
  if (!p || !isFinite(+p.lat) || !isFinite(+p.lon)) return;
  BA.go(routeOf({lat: +p.lat, lon: +p.lon, half: +p.half || 2, name: p.name || ""}));
};
// …or the map goes there, in this section: no pin and no arrow on the map (the owner, 11 Dec 2026), the
// workspace offers the place first, and a tap on the map still opens any point's pictures.
BA.show = function (lat, lon, name, zoom) {
  if (!isFinite(+lat) || !isFinite(+lon)) return;
  here = {lat: +lat, lon: +lon, name: name || ""};
  const cur = decodeURIComponent(location.hash.slice(1));
  if (cur !== "ba") BA.go("ba"); else showChooser();
  if (S.map && S.map.setView) {
    if (typeof centreOn === "function") centreOn(here.lat, here.lon, zoom || 14, false);
    else S.map.setView([here.lat, here.lon], zoom || 14, {animate: false});
  }
  if (typeof flashPoint === "function") flashPoint(here.lat, here.lon, 150);
};
// Sentinel-2 sees 10 m per point at best. For the finer detail of a place (buildings, tanks,
// vehicles) the app's map has Esri's high-detail picture (about 0.5 m in most of the region, a mosaic
// of older dates, its date not given): the place opens there, pinned, as near as the picture goes.
BA.hires = function (v) {
  const n = v.grid ? v.grid.size : 0, [lat, lon] = n ? I.gridPoint(v.grid, v.cx * n, v.cy * n) : [v.lat, v.lon];
  if (typeof pickBase === "function") pickBase("sat");
  BA.show(lat, lon, v.title || "", 18);
  toast("صورة عالية التفاصيل (نحو نصف متر) من خريطة Esri، تاريخها غير محدد وقد تكون أقدم من صور القمر الأوروبي");
};
BA.init = function () {
  const s = sheet();
  if (!s || BA.ready) return;
  BA.ready = true;
  if (document.head && document.head.appendChild && !(document.getElementById && document.getElementById("ba-style"))) {
    const style = document.createElement("style");
    style.id = "ba-style";
    style.textContent = STYLE;
    document.head.appendChild(style);
  }
  const finder = el("#finder");
  if (finder) finder.hidden = false;           // the app's search answers in this section too (index.html → renderSuggest)
  s.addEventListener("click", onClick);
  s.addEventListener("keydown", e => {                // the date cards are buttons for the keyboard too
    if ((e.key === "Enter" || e.key === " ") && e.target && e.target.dataset && e.target.dataset.act === "side") { e.preventDefault(); onClick(e); }
  });
  el("#baBtn").hidden = false;
  el("#baBtn").addEventListener("click", () => BA.go("ba"));
  const nav = el('#secNav a[data-sec="imagery"]');
  if (nav) nav.hidden = false;
  const home = el("#baHome");
  if (home && home.addEventListener) home.addEventListener("click", onClick);
  el("#pickCancel").addEventListener("click", BA.cancelPick);
  addEventListener("resize", BA.resize);
};

/* ------------------------------------------------------------------ the looks */
// Everything this screen needs, in the page's own colours (its CSS variables, dark and light), so
// it does not depend on rules in index.html. The picture's surroundings are always dark.
const STYLE = `
.ba-app,.ba-picktools,.ba-filmname{--b:var(--bg,#0a101c);--s:var(--surface,#111a2b);--s2:var(--surface-2,#18233a);--l:var(--line,#24314c);--f:var(--fg,#e8edf6);--m:var(--muted,#93a0b8);--a:var(--accent,#ff7a1a);--g0:var(--ok,#3ddc97);--g1:var(--check,#f2c94c);--g2:var(--sure,#ff4d4f);--w:var(--likely,#ff9f1c);--ui:var(--font-ui,system-ui,-apple-system,"Segoe UI",Tahoma,sans-serif);--dp:var(--font-display,var(--font-ui,system-ui,sans-serif))}
#baSheet{padding-bottom:0;overflow:hidden}
.ba-filmname{display:flex;flex-direction:column;gap:10px;width:min(520px,92vw);margin:0 auto;text-align:start;direction:rtl;font:15px/1.6 var(--font-ui,system-ui)}
.ba-filmname label{font-weight:700}
.ba-filmname input{font:16px var(--font-ui,system-ui);padding:10px 12px;border-radius:10px;border:1px solid var(--line,#24314c);background:var(--surface,#111a2b);color:var(--fg,#e8edf6)}
.ba-colors{display:inline-flex;gap:6px;align-items:center}
.ba-filmname textarea{font:16px/1.6 var(--font-ui,system-ui);padding:10px 12px;border-radius:10px;border:1px solid var(--line,#24314c);background:var(--surface,#111a2b);color:var(--fg,#e8edf6);resize:vertical;min-height:96px}
.ba-filmref{display:flex;flex-direction:column;gap:10px}
.ba-filmref[hidden],#filmTitleBox[hidden]{display:none}
#filmTitleBox{display:flex;flex-direction:column;gap:10px}
.ba-fdays{display:flex;flex-wrap:wrap;gap:6px;max-height:220px;overflow:auto;padding:2px}
.ba-fday{position:relative;width:62px;min-height:62px;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:6px 2px 5px;border:1.5px solid var(--l);border-radius:12px;background:var(--s);color:var(--f);line-height:1.25;cursor:pointer;font:inherit}
.ba-fday b{font:700 17px/1.2 var(--dp)}
.ba-fday span{font-size:11px;color:var(--m)}
.ba-fday small{font-size:10px;color:var(--m)}
.ba-fday .dot{position:absolute;top:6px;inset-inline-start:6px;width:8px;height:8px;border-radius:50%;background:var(--l)}
.ba-fday.g0 .dot{background:var(--g0)}
.ba-fday.g1 .dot{background:var(--g1)}
.ba-fday[aria-pressed="true"]{border-color:var(--a);box-shadow:0 0 0 1px var(--a) inset;background:color-mix(in srgb,var(--a) 14%,var(--s))}
.ba-fsets{display:flex;flex-direction:column;gap:8px;padding:12px;border:1px solid var(--l);border-radius:14px;background:color-mix(in srgb,var(--s) 70%,transparent)}
.ba-fsets>b{font:800 15px/1.4 var(--dp)}
.ba-fsets>label{font:700 13px/1.4 var(--ui);color:var(--m)}
.ba-fset{display:flex;flex-wrap:wrap}
.ba-fset button{font:600 13px/1.4 var(--ui)}
.ba-ftogs{display:flex;flex-wrap:wrap;gap:6px}
.ba-ftog{font:600 13px/1.4 var(--ui);padding:6px 11px;border-radius:999px;border:1px solid var(--l);background:var(--s);color:var(--m);cursor:pointer}
.ba-ftog[aria-pressed="true"]{color:var(--f);border-color:var(--a);background:color-mix(in srgb,var(--a) 16%,var(--s))}
.ba-filmkind button{font:600 14px/1.4 var(--font-ui,system-ui)}
.ba-filmkind button:disabled{opacity:.45}
.ba-marktext{flex:1 1 220px;min-width:0;font:15px var(--font-ui,system-ui);padding:7px 10px;border-radius:9px;border:1px solid var(--line,#24314c);background:var(--surface,#111a2b);color:var(--fg,#e8edf6)}
.ba-color{width:24px;height:24px;border-radius:50%;border:2px solid rgba(255,255,255,.35);background:var(--c);padding:0;cursor:pointer}
.ba-color[aria-pressed="true"]{border-color:#fff;box-shadow:0 0 0 2px var(--c)}
.ba-edges{position:absolute;inset:0;pointer-events:none}
.ba-edge{position:absolute;pointer-events:auto;border:0;background:rgba(5,8,13,.55);color:#fff;opacity:.55;transition:opacity .15s;cursor:pointer;padding:0}
.ba-edge:hover,.ba-edge:focus-visible{opacity:1}
.ba-edge::after{content:"";position:absolute;inset:0;margin:auto;width:10px;height:10px;border:solid #fff;border-width:0 2.5px 2.5px 0}
.ba-edge.n,.ba-edge.s{left:50%;width:54px;height:22px;margin-left:-27px}
.ba-edge.e,.ba-edge.w{top:50%;width:22px;height:54px;margin-top:-27px}
.ba-edge.n{top:0;border-radius:0 0 10px 10px}.ba-edge.n::after{transform:rotate(-135deg) translate(-2px,-2px)}
.ba-edge.s{bottom:0;border-radius:10px 10px 0 0}.ba-edge.s::after{transform:rotate(45deg) translate(-2px,-2px)}
.ba-edge.e{right:0;border-radius:10px 0 0 10px}.ba-edge.e::after{transform:rotate(-45deg) translate(-2px,-2px)}
.ba-edge.w{left:0;border-radius:0 10px 10px 0}.ba-edge.w::after{transform:rotate(135deg) translate(-2px,-2px)}
#baHome{padding:0;background:var(--panel,#0b111c)}
.ba-docked{height:auto;min-height:100%;background:transparent}
.ba-docked .ba-main{padding:0 16px 28px}
.ba-docked .ba-pick{max-width:none;padding-top:0}
.ba-docked .ba-ways{grid-template-columns:1fr;gap:8px}
.ba-docked .ba-way{grid-template-columns:auto minmax(0,1fr);grid-template-areas:"i b" "i s";align-content:center;row-gap:0;padding:12px 14px;
  transition:border-color .15s,background .15s}
.ba-docked .ba-way:hover{border-color:color-mix(in srgb,var(--a) 55%,var(--l));background:color-mix(in srgb,var(--a) 6%,var(--s))}
.ba-docked .ba-pick>.ba-note:first-child,.ba-docked .ba-here+.ba-note{display:none}
.ba-hero{position:relative;padding:20px 16px 16px;margin-bottom:14px;border-bottom:1px solid var(--l);
  background:radial-gradient(120% 140% at 100% 0%,color-mix(in srgb,var(--a) 16%,transparent),transparent 60%),linear-gradient(180deg,var(--s),transparent)}
.ba-kicker{display:inline-flex;align-items:center;gap:6px;color:var(--a);font-size:12px;font-weight:700;letter-spacing:.4px}
.ba-kicker svg{width:15px;height:15px}
.ba-hero .ba-title{display:block;font:800 21px/1.4 var(--dp);margin:4px 0 6px}
.ba-srcs{display:flex;flex-wrap:wrap;gap:6px}
.ba-srcs bdi{font:600 11.5px/1 var(--ui);color:var(--m);border:1px solid var(--l);border-radius:999px;padding:5px 9px;background:var(--s)}
.ba-tap{display:flex;gap:8px;align-items:flex-start;margin-top:12px;padding:10px 12px;border-radius:10px;font-size:13px;line-height:1.6;
  color:var(--f);background:color-mix(in srgb,var(--a) 10%,var(--s));border:1px solid color-mix(in srgb,var(--a) 35%,var(--l))}
.ba-tap svg{flex:none;width:18px;height:18px;color:var(--a);margin-top:1px}
body.ba-home .leaflet-container{cursor:crosshair}
.ba-app{display:flex;flex-direction:column;height:100%;min-height:0;background:var(--b);color:var(--f);font:15px/1.6 var(--ui);direction:rtl;-webkit-font-smoothing:antialiased;font-variant-numeric:tabular-nums}
.ba-app *,.ba-picktools *{box-sizing:border-box}
:where(.ba-app,.ba-picktools) button{font:inherit;color:inherit;cursor:pointer;-webkit-tap-highlight-color:transparent}
.ba-app [hidden],.ba-picktools[hidden]{display:none!important}
.ba-app :focus-visible,.ba-picktools :focus-visible{outline:2px solid var(--a);outline-offset:2px}
.ba-app svg,.ba-picktools svg{flex:none}
.ba-top{flex:none;display:flex;align-items:center;gap:10px;padding:8px max(12px,env(safe-area-inset-right,0px)) 8px max(12px,env(safe-area-inset-left,0px));border-bottom:1px solid var(--l);background:var(--b)}
.ba-head{flex:1;min-width:0;display:flex;flex-direction:column;line-height:1.35}
.ba-app .ba-title{flex:none;font:700 16px/1.4 var(--dp);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ba-head small{color:var(--m);font-size:12.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ba-main{flex:1;min-height:0;overflow-y:auto;-webkit-overflow-scrolling:touch;overscroll-behavior:contain}
.ba-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:40px;padding:6px 12px;border:1px solid var(--l);border-radius:10px;background:var(--s);color:var(--f);font:inherit;font-size:14px;line-height:1.35;text-decoration:none;cursor:pointer}
.ba-btn svg{width:18px;height:18px}
.ba-btn.primary{background:var(--a);border-color:var(--a);color:#fff;font-weight:600}
.ba-btn[aria-pressed="true"]{background:var(--f);color:var(--b);border-color:var(--f)}
.ba-btn:disabled,.ba-pill:disabled{opacity:.45;cursor:default}
.ba-btn small{font-size:12px;opacity:.75}
.ba-full{width:100%}
.ba-seg{display:flex;border:1px solid var(--l);border-radius:10px;overflow:hidden;background:var(--s)}
.ba-seg button{flex:1;min-width:0;min-height:40px;display:inline-flex;align-items:center;justify-content:center;gap:6px;border:0;background:transparent;color:var(--m);padding:6px 6px;font-size:13.5px;line-height:1.3}
.ba-seg button+button{border-inline-start:1px solid var(--l)}
.ba-seg button[aria-pressed="true"]{background:var(--f);color:var(--b);font-weight:600}
.ba-seg svg{width:18px;height:18px}
.ba-markseg{flex:1 1 230px;min-width:0}
.ba-markseg button{flex:1 1 auto;white-space:nowrap;padding:6px 10px}
.ba-pills{display:flex;gap:8px;overflow-x:auto;scrollbar-width:none;margin-inline:-14px;padding:1px 14px}
.ba-pills::-webkit-scrollbar{display:none}
.ba-pill{flex:none;display:inline-flex;align-items:center;gap:6px;min-height:38px;padding:5px 12px;border:1px solid var(--l);border-radius:999px;background:var(--s);color:var(--f);font-size:13.5px;line-height:1.3;white-space:nowrap}
.ba-pill svg{width:15px;height:15px}
.ba-pill[aria-pressed="true"]{border-color:var(--a);background:color-mix(in srgb,var(--a) 20%,var(--s));font-weight:600}
.ba-sw{width:14px;height:14px;border-radius:4px;flex:none;border:1px solid rgba(128,128,128,.35)}
.ba-sw-color{background:linear-gradient(135deg,#6f8552,#cdb68c 55%,#4f83ad)}
.ba-sw-swir{background:linear-gradient(135deg,#3fa85a,#b0503a 55%,#ff9a3c)}
.ba-sw-veg{background:linear-gradient(135deg,#d2362f 50%,#8fa7b8 50%)}
.ba-sw-fire{background:linear-gradient(135deg,#ffcc33,#c0401f 55%,#5a1f18)}
.ba-sw-nbr{background:linear-gradient(to right,#a3221a,#e2dfd8,#1c8275)}
.ba-sw-ndvi{background:linear-gradient(to right,#7d8597,#ddd8cc,#2f9140)}
/* the picture */
.ba-stagecol{background:#05080d}
.ba-stagefit{display:flex;flex-direction:column;align-items:center}
.ba-app .ba-stage{position:relative;direction:ltr;width:min(100%,calc(100vh - 190px));width:min(100%,calc(100dvh - 190px));max-width:none;aspect-ratio:1;margin:0 auto;background:#05080d;overflow:hidden;touch-action:none;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none}
.ba-app .ba-stage.side{aspect-ratio:5/7;width:min(100%,calc((100vh - 190px)*5/7));width:min(100%,calc((100dvh - 190px)*5/7))}
.ba-app .ba-stage canvas{position:absolute;inset:0;width:100%;height:100%;display:block}
.ba-app .ba-tag{position:absolute;top:8px;z-index:2;direction:rtl;background:rgba(5,8,13,.8);color:#fff;border-radius:8px;padding:2px 9px;font-size:13px;font-weight:600;pointer-events:none;white-space:nowrap;border:1px solid rgba(255,255,255,.3)}
.ba-app .ba-tag.b{right:8px}
.ba-app .ba-tag.a{left:8px;border-color:#ff7a1a}
.ba-app .ba-handle{position:absolute;top:0;bottom:0;width:44px;margin-left:-22px;z-index:3;cursor:ew-resize;touch-action:none;outline:none}
.ba-app .ba-handle::before{content:"";position:absolute;top:0;bottom:0;left:21px;width:2px;background:#fff;box-shadow:0 0 0 1px rgba(0,0,0,.45)}
.ba-app .ba-handle i{position:absolute;top:50%;left:50%;width:38px;height:38px;margin:-19px;border-radius:50%;background:#fff;box-shadow:0 2px 10px rgba(0,0,0,.55);display:grid;place-items:center;color:#111;font:700 15px/1 system-ui,sans-serif;font-style:normal}
.ba-app .ba-handle i::before{content:"‹ ›"}
.ba-app .ba-handle:focus-visible i{box-shadow:0 0 0 3px #ff7a1a}
.ba-app .ba-scale{position:absolute;left:10px;bottom:10px;z-index:2;direction:rtl;color:#fff;font-size:12px;font-weight:600;text-shadow:0 1px 3px #000;pointer-events:none;text-align:center}
.ba-app .ba-scale i{display:block;height:6px;margin-top:2px;border:2px solid #fff;border-top:0;box-shadow:0 1px 2px rgba(0,0,0,.6)}
.ba-app .ba-q{position:absolute;right:10px;bottom:10px;z-index:2;direction:rtl;background:rgba(5,8,13,.8);color:#c9d3e3;border-radius:8px;padding:2px 8px;font-size:12px;pointer-events:none}
.ba-app .ba-veil{position:absolute;inset:0;z-index:4;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;direction:rtl;text-align:center;padding:20px;color:#e8edf6;background:rgba(5,8,13,.78);font-size:14px;line-height:1.7}
.ba-app .ba-veil p{margin:0;max-width:420px}
.ba-app .ba-veil.soft{inset:auto 0 36px 0;flex-direction:row;gap:8px;background:none;pointer-events:none;padding:0 12px}
.ba-app .ba-veil.soft p{background:rgba(5,8,13,.84);border-radius:999px;padding:3px 12px;font-size:12.5px}
.ba-spin{width:34px;height:34px;flex:none;border-radius:50%;border:3px solid rgba(255,255,255,.18);border-top-color:#ff7a1a;animation:ba-spin 1s linear infinite}
.ba-veil.soft .ba-spin{width:20px;height:20px;border-width:2px}
@keyframes ba-spin{to{transform:rotate(360deg)}}
@keyframes ba-pulse{50%{opacity:.25}}
@media (prefers-reduced-motion:reduce){.ba-spin,.ba-day .dot{animation:none!important}}
.ba-tools{position:absolute;left:30px;top:50%;transform:translateY(-50%);z-index:3;display:flex;flex-direction:column;gap:6px}
.ba-app .ba-tool{width:40px;height:40px;display:grid;place-items:center;padding:0;border-radius:10px;border:1px solid rgba(255,255,255,.28);background:rgba(5,8,13,.72);color:#fff}
.ba-tool[aria-pressed="true"]{background:#fff;color:#10151f;border-color:#fff}
.ba-zoom{display:none}
@media (hover:hover) and (pointer:fine){.ba-zoom{display:grid}}
.ba-app .ba-legend{width:100%;display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:4px 14px;min-height:34px;padding:6px 12px;background:#0b111c;color:#c9d3e3;border-top:1px solid rgba(255,255,255,.08);font-size:12.5px;line-height:1.5;direction:rtl}
.ba-legend span{display:inline-flex;align-items:center;gap:5px;white-space:nowrap}
.ba-legend i{display:inline-block;width:11px;height:11px;border-radius:3px;flex:none}
.ba-legend i.ring{background:none;border:2px solid #ffd60a;border-radius:50%}
.ba-legend i.hatch{background:repeating-linear-gradient(45deg,#cdd4e0 0 2px,transparent 2px 5px)}
.ba-legend .ba-lgk{color:#fff;font-weight:600}
.ba-ramp{display:flex;align-items:center;gap:8px;direction:ltr}
.ba-ramp .bar{position:relative;width:150px;height:25px;flex:none}
.ba-ramp .bar i{position:absolute;left:0;right:0;top:0;width:auto;height:10px;border-radius:3px}
.ba-ramp .bar u{position:absolute;top:11px;transform:translateX(-50%);text-decoration:none;font-size:10.5px;color:#93a0b8}
/* beside or under the picture */
.ba-panel{display:flex;flex-direction:column;gap:12px;padding:12px max(14px,env(safe-area-inset-right,0px)) calc(28px + env(safe-area-inset-bottom,0px)) max(14px,env(safe-area-inset-left,0px))}
.ba-panel>*{flex:none}
.ba-views button{flex-direction:column;gap:2px;padding:6px 2px;font-size:12.5px}
.ba-layers{display:flex;flex-direction:column;gap:8px}
.ba-modenote{margin:0;color:var(--m);font-size:12.5px;line-height:1.6}
.ba-readout{display:flex;flex-wrap:wrap;align-items:center;gap:8px;background:var(--s);border:1px solid var(--a);border-radius:12px;padding:8px 10px;font-size:14px;color:var(--m)}
.ba-readout b{color:var(--f);font-size:15px}
.ba-readout .ba-ro-k{font:700 13px/1.4 var(--dp);color:var(--a)}
.ba-ro-note{width:100%;color:var(--m);font-size:12px}
.ba-probe{width:100%;border-collapse:collapse;font-size:13px}
.ba-probe th{text-align:start;font-weight:500;color:var(--m);padding:3px 0}
.ba-probe td{text-align:end;padding:3px 0 3px 2px;color:var(--f);min-width:64px}
.ba-probe thead th,.ba-probe thead td{font-weight:600;color:var(--m);border-bottom:1px solid var(--l)}
.ba-slots{display:flex;gap:8px}
.ba-slot{flex:1;min-width:0;display:grid;grid-template-columns:minmax(0,1fr) auto;grid-template-areas:"k st" "d d";gap:2px 6px;align-items:center;background:var(--s);border:1.5px solid var(--l);border-radius:12px;padding:8px 10px;cursor:pointer}
.ba-slot.on{border-color:var(--f)}
.ba-slot.after.on{border-color:var(--a)}
.ba-slot .k{grid-area:k;font:700 15px/1.3 var(--dp)}
.ba-slot.after .k{color:var(--a)}
.ba-slot .d{grid-area:d;min-width:0}
.ba-slot .d b{display:block;font-size:14.5px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ba-slot .d small{display:block;color:var(--m);font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ba-slot .st{grid-area:st;display:flex;gap:4px}
.ba-mini{width:36px;height:36px;display:grid;place-items:center;padding:0;border:1px solid var(--l);border-radius:9px;background:var(--b)}
.ba-mini svg{width:16px;height:16px}
.ba-quick{margin-top:8px}
.ba-striphead{display:flex;align-items:center;flex-wrap:wrap;gap:4px 8px;margin-bottom:2px;color:var(--m);font-size:13px}
.ba-striphead b{color:var(--f);font:700 14px/1.4 var(--dp)}
.ba-keys{display:inline-flex;align-items:center;margin-inline-start:auto;font-size:11.5px}
.ba-keys i{display:inline-block;width:8px;height:8px;border-radius:50%;margin-inline:8px 4px}
.ba-keys .g0,.ba-day.g0 .dot{background:var(--g0)}
.ba-keys .g1,.ba-day.g1 .dot{background:var(--g1)}
.ba-keys .g2,.ba-day.g2 .dot{background:var(--g2)}
.ba-link{border:0;background:none;color:var(--a)!important;font-size:13px;padding:6px 2px;text-decoration:underline}
.ba-days{display:flex;gap:6px;overflow-x:auto;padding:11px 1px 8px;scrollbar-width:thin}
.ba-days.open{flex-wrap:wrap;overflow:visible}
.ba-day{position:relative;flex:none;width:62px;min-height:66px;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:6px 2px 5px;border:1.5px solid var(--l);border-radius:12px;background:var(--s);line-height:1.25}
.ba-day b{font:700 17px/1.2 var(--dp)}
.ba-day span{font-size:10.5px;color:var(--m);white-space:nowrap}
.ba-day small{font-size:10.5px;color:var(--m)}
.ba-day .dot{position:absolute;top:6px;inset-inline-start:6px;width:8px;height:8px;border-radius:50%;background:var(--l)}
.ba-day.g3 .dot{background:var(--m);animation:ba-pulse 1.2s infinite}
.ba-day.g4 .dot{background:none;border:1.5px solid var(--m)}
.ba-day.dim{opacity:.5}
.ba-day.before{opacity:1;border-color:var(--f)}
.ba-day.after{opacity:1;border-color:var(--a);background:color-mix(in srgb,var(--a) 16%,var(--s))}
.ba-day em{position:absolute;top:-10px;inset-inline-end:5px;font-style:normal;font-size:10.5px;font-weight:700;line-height:1.5;padding:0 6px;border-radius:999px;background:var(--f);color:var(--b)}
.ba-day.after em{background:var(--a);color:#fff}
.ba-year{flex:none;display:grid;place-items:center;padding:0 2px;font:700 12px/1 var(--dp);color:var(--m)}
.ba-days.open .ba-year{flex-basis:100%;place-items:start;padding:2px 0}
.ba-more{flex:none;min-width:62px;min-height:66px;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:4px 8px;border:1.5px dashed var(--l);border-radius:12px;background:none;font-size:13px;line-height:1.3}
.ba-more small{font-size:10.5px;color:var(--m)}
.ba-app .ba-find{display:flex;flex-direction:column;align-items:flex-start;gap:8px;background:var(--s);border:1px solid var(--l);border-radius:14px;padding:12px}
.ba-h{margin:0;font:700 13px/1.4 var(--dp);color:var(--m)}
.ba-app .ba-find .big{font:800 19px/1.5 var(--dp)}
.ba-app .ba-find p{margin:0;color:var(--m);font-size:14px}
.ba-app .ba-find p b{color:var(--f)}
.ba-find p b svg{width:16px;height:16px;vertical-align:-3px;color:var(--w)}
.ba-app .ba-find .warn{color:var(--w)}
.ba-app .ba-find .lg{display:flex;flex-wrap:wrap;gap:6px 14px;font-size:13.5px;color:var(--m)}
.ba-app .ba-find .lg i{display:inline-block;width:10px;height:10px;border-radius:3px;margin-inline-end:5px}
.ba-burn{width:100%;border-top:1px solid var(--l);padding-top:8px;font-size:14px}
.ba-burn .lg{margin-top:4px}
.ba-burn small{display:block;margin-top:4px;color:var(--m);font-size:12.5px}
.ba-facts{display:grid;grid-template-columns:auto minmax(0,1fr);gap:3px 10px;width:100%;margin:0;border-top:1px solid var(--l);padding-top:8px;font-size:13.5px}
.ba-facts dt{color:var(--m)}
.ba-facts dd{margin:0;min-width:0}
.ba-caveats{margin:0;padding-inline-start:18px;color:var(--m);font-size:12.5px;line-height:1.7}
.ba-acts,.ba-actions{display:flex;flex-wrap:wrap;gap:8px}
.ba-boxrow{display:flex;flex-direction:column;gap:8px}
.ba-app .ba-row{display:flex;align-items:center;flex-wrap:wrap;gap:8px 10px;font-size:14px;color:var(--m)}
.ba-app .ba-row:empty{display:none}
.ba-app .ba-row b{color:var(--f);font-size:14px}
.ba-row .ba-seg{flex:1;min-width:230px}
.ba-app .ba-row input[type=date]{font:inherit;font-size:15px;color:var(--f);background:var(--s);border:1px solid var(--l);border-radius:10px;padding:6px 8px;min-height:40px;color-scheme:inherit}
.ba-help{color:var(--m);font-size:13px;line-height:1.8;border-top:1px solid var(--l);padding-top:12px}
.ba-help b{color:var(--f)}
/* choosing a place */
.ba-app .ba-pick{max-width:680px;margin:0 auto;padding:14px max(14px,env(safe-area-inset-right,0px)) calc(28px + env(safe-area-inset-bottom,0px)) max(14px,env(safe-area-inset-left,0px))}
.ba-note{margin:0;padding:12px 14px;border-radius:14px;background:var(--s2);color:var(--m);font-size:14px;line-height:1.7}
.ba-ways{display:grid;grid-template-columns:1fr;gap:8px;margin:12px 0}
.ba-way{display:grid;grid-template-columns:auto minmax(0,1fr);grid-template-areas:"i b" "i s";column-gap:12px;align-items:center;min-height:64px;padding:10px 14px;border:1px solid var(--l);border-radius:14px;background:var(--s);text-align:start}
.ba-way svg{grid-area:i;width:26px;height:26px;color:var(--a)}
.ba-way b{grid-area:b;font:700 15.5px/1.4 var(--dp)}
.ba-way small{grid-area:s;color:var(--m);font-size:12.5px;line-height:1.5}
.ba-app .ba-pick h3{font:700 16px/1.5 var(--dp);margin:18px 0 8px}
.ba-here{display:flex;flex-direction:column;gap:4px;margin:12px 0;padding:12px 14px;border:1px solid color-mix(in srgb,var(--a) 50%,var(--l));border-radius:14px;
  background:color-mix(in srgb,var(--a) 7%,var(--s))}
.ba-here b{font:700 16px/1.45 var(--dp);overflow-wrap:anywhere}
.ba-here small{color:var(--m);font-size:12.5px;unicode-bidi:isolate;text-align:start}
.ba-hereacts{display:flex;gap:8px;flex-wrap:wrap;margin-top:6px}
.ba-app .ba-place{display:flex;align-items:center;gap:8px;background:var(--s);border:1px solid var(--l);border-radius:12px;padding:4px 10px 4px 4px;margin-bottom:8px}
.ba-app .ba-place .t{flex:1;min-width:0;border:0;background:none;text-align:start;padding:6px 4px}
.ba-app .ba-place b{display:block;font-size:15px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ba-app .ba-place small{color:var(--m);font-size:12.5px;direction:ltr;unicode-bidi:isolate}
.ba-app .ba-place .new{display:block;color:var(--m);font-size:12.5px}
.ba-app .ba-place .new.fresh{color:var(--g0);font-weight:600}
.ba-place .ba-btn{min-height:36px;padding:4px 9px;font-size:12.5px}
/* on the map while choosing */
.ba-picktools{position:fixed;z-index:1600;left:0;right:0;bottom:0;display:flex;flex-direction:column;gap:8px;direction:rtl;padding:12px max(14px,env(safe-area-inset-right,0px)) calc(12px + env(safe-area-inset-bottom,0px)) max(14px,env(safe-area-inset-left,0px));background:var(--b);color:var(--f);border-top:1px solid var(--l);border-radius:18px 18px 0 0;box-shadow:0 -10px 30px rgba(0,0,0,.35);font:15px/1.5 var(--ui)}
.ba-pt-row{display:flex;align-items:center;gap:8px}
.ba-pt-row .ba-seg{flex:1}
.ba-pt-size{margin:0;min-height:1.5em;color:var(--m);font-size:13.5px}
.ba-corner{width:34px;height:34px;border-radius:50%;background:#fff;border:4px solid #ff7a1a;box-shadow:0 2px 8px rgba(0,0,0,.5);cursor:grab;touch-action:none}
.leaflet-container.ba-drawing,.leaflet-container.ba-drawing .leaflet-interactive{cursor:crosshair!important}
body.picking .leaflet-bottom{bottom:var(--ba-pick-h,0px)}
body.locked .ba-picktools{display:none!important}
#baPrint{display:none}
@media (min-width:640px){
  .ba-ways{grid-template-columns:repeat(3,1fr)}
  .ba-way{grid-template-columns:1fr;grid-template-areas:"i" "b" "s";row-gap:4px;align-content:start;padding:14px}
}
@media (min-width:900px){
  .ba-app .ba-main:not(.ba-plain){display:grid;grid-template-columns:440px minmax(0,1fr);grid-template-rows:minmax(0,1fr);overflow:hidden}
  .ba-app .ba-panel{order:1;min-height:0;overflow-y:auto;border-inline-end:1px solid var(--l);padding:14px 16px 28px}
  .ba-app .ba-stagecol{order:2;min-width:0;min-height:0;display:flex;align-items:center;justify-content:center;container-type:size}
  .ba-app .ba-stagefit{width:100%;max-height:100%;justify-content:center}
  .ba-app .ba-stage{width:min(100%,calc(100vh - 112px))}
  .ba-app .ba-stage.side{aspect-ratio:2;width:min(100%,calc((100vh - 112px)*2))}
  @supports (width:1cqw){
    .ba-app .ba-stage{width:min(100cqw,100cqh - 36px)}
    .ba-app .ba-stage.side{width:min(100cqw,(100cqh - 36px)*2)}
  }
  .ba-pills{flex-wrap:wrap;overflow:visible;margin-inline:0;padding-inline:1px}
  .ba-picktools{left:auto;right:16px;bottom:16px;width:400px;border:1px solid var(--l);border-radius:16px;box-shadow:0 10px 30px rgba(0,0,0,.35)}
  body.picking .leaflet-bottom{bottom:0}
}
@media print{
  body.ba-printing>*:not(#baPrint){display:none!important}
  body.ba-printing,html:has(body.ba-printing){background:#fff!important;height:auto!important;overflow:visible!important}
  body.ba-printing #baPrint{display:block}
  @page{size:A4 portrait;margin:11mm}
  .bp{direction:rtl;color:#141b2b;font:10.5pt/1.55 var(--font-ui,sans-serif);-webkit-print-color-adjust:exact;print-color-adjust:exact}
  .bp *{box-sizing:border-box}
  .bp header{display:flex;align-items:center;justify-content:space-between;background:#0a101c;color:#fff;padding:9px 14px;border-bottom:3px solid #e5600a}
  .bp-latin{display:flex;align-items:center;gap:8px;font:700 17pt "Chakra Petch",ui-monospace,sans-serif;letter-spacing:1px}
  .bp-latin img{width:32px;height:32px}
  .bp-latin span{color:#40d6ec;font-weight:500}
  .bp-name{text-align:start;line-height:1.3}
  .bp-name b{display:block;font:800 17pt var(--font-display,sans-serif)}
  .bp-name small{color:#c9d3e3;font-size:9pt}
  .bp h1{font:800 18pt/1.4 var(--font-display,sans-serif);margin:10px 0 2px}
  .bp h2{font:800 12.5pt/1.4 var(--font-display,sans-serif);margin:10px 0 6px;border-top:1px solid #d9dfea;padding-top:7px}
  .bp-sub{margin:0 0 8px;color:#5b6780;font-size:9.5pt}
  .bp-pics{display:grid;gap:9px;justify-content:center}
  .bp-pics.n2{grid-template-columns:37% 37%}
  .bp-pics.n1{grid-template-columns:52%}
  .bp figure{margin:0;break-inside:avoid}
  .bp-pic{position:relative;aspect-ratio:1;background:#05080d}
  .bp-pic img{display:block;width:100%;height:100%}
  .bp-pic span{position:absolute;top:5px;inset-inline-start:5px;background:rgba(5,8,13,.82);color:#fff;font-weight:700;font-size:9.5pt;padding:0 8px}
  .bp figcaption{display:flex;flex-direction:column;margin-top:3px;font-size:9pt;line-height:1.5}
  .bp figcaption b{font:700 10.5pt var(--font-display,sans-serif)}
  .bp figcaption span{color:#3c475c}
  .bp figcaption i{display:inline-block;width:9px;height:9px;margin-inline-end:5px}
  .bp figcaption strong{color:#c94f00;font:800 11pt var(--font-display,sans-serif)}
  .bp figcaption small{color:#5b6780}
  .bp-layers{display:grid;grid-template-columns:1fr 1fr;gap:9px}
  .bp-layers figure{display:grid;grid-template-columns:40% 1fr;gap:9px;align-items:start}
  .bp-layers figcaption{margin-top:0}
  .bp-list{margin:0;padding-inline-start:18px;font-size:9.5pt}
  .bp-notes{background:#f3f5f9;border-inline-start:3px solid #e5600a;padding:7px 12px;margin-top:9px;font-size:9pt;break-inside:avoid}
  .bp-notes ul{margin:3px 0 0;padding-inline-start:18px}
  .bp footer{display:flex;flex-direction:column;margin-top:9px;border-top:1px solid #d9dfea;padding-top:5px;color:#5b6780;font-size:8pt}
}`;
})(typeof self !== "undefined" ? self : globalThis);
