// Rasad «الصور الحرارية»: the heat pictures of Meteosat-12, one every 10 minutes, for any place on the
// map or any event, read in the phone itself from EUMETSAT's open picture server (EUMETView answers a
// page with Access-Control-Allow-Origin *, so the pictures can be read and drawn without a server of
// ours). A time bar under the pictures, or a time typed in; the circle put by itself on the speck that
// rose (the alert video's own rule) or by a tap; and a video in the channel's own look, the same as
// rasad/twopanel.py draws for an alert: 1920 x 1080, the heat picture and the natural one side by side.
// It uses the app's own helpers from index.html when they are there (S, setRoute, toast, incidentById)
// and brings its own styles (a <style id="th-style"> added once by TH.init).
//
// Routes:  #th  choose a place or an event on the map · #th:i:<incident id>
//          #th:<lat>,<lon>[,<from>,<to>][;name]      from/to: UTC as YYYYMMDDHHMM
(function (root) {
"use strict";
const TH = {available: true};
root.TH = TH;
if (typeof module === "object" && module.exports) module.exports = TH;

/* ------------------------------------------------------------------ what is read, and the look */
const WMS_URL = "https://view.eumetsat.int/geoserver/wms";
const HEAT = "mtg_fd:rgb_firetemperature";      // its red is the 3.8 micron heat (the alert video's channel 0)
const LOOK = "mtg_fd:rgb_geocolour";            // the natural picture beside it
const MIN = 60e3, HOUR = 60 * MIN;
const STEP = 10 * MIN;                          // a Meteosat-12 picture every 10 minutes
const LAG = 20 * MIN;                           // the server has a picture about 20 minutes after its time
const OFFSET = 3 * HOUR, ZONE = "بغداد";        // times are Baghdad times
const HALF_KM = 20, PX_KM = 0.25;               // read over 40 km at 0.25 km: a coarser picture is a blurred copy one picture late
const MAX_PICS = 72;                            // 12 hours at most in one window
const TIMEOUT = 25000;
// the channel's video (rasad/twopanel.py)
const FW = 1920, FH = 1080, TOP_H = 128, FOOT_H = 140, MARGIN = 12, GAP = 12;
const PW = (FW - 2 * MARGIN - GAP) / 2, PH = FH - TOP_H - FOOT_H - 2 * MARGIN;
const LX = MARGIN, RX = MARGIN + PW + GAP, PY = TOP_H + MARGIN;
const FPS = 24, PER_PIC = 12, HOLD = 4, REVEAL = Math.round(FPS * 1.6);   // two pictures a second, the last held
const FIRE = [[0.00, [3, 2, 6]], [0.35, [18, 4, 8]], [0.50, [42, 6, 10]], [0.62, [150, 22, 6]],
  [0.74, [236, 92, 0]], [0.86, [255, 178, 34]], [1.00, [255, 252, 218]]];
const BG = [6, 9, 14], CYAN = [64, 214, 236], WHITE = [240, 244, 250], DIM = [128, 142, 160];
const SURE = [232, 62, 62], HOT = [255, 150, 50];
// the colour range: the channel's video gives its brightest colour to the speck itself, whatever its
// strength; «القوة الحقيقية» keeps a wide range, so a faint speck stays faint (Didamar, 3 Dec 2026)
const SPAN = {channel: 6, true: 30};
const MONTHS = ["كانون الثاني", "شباط", "آذار", "نيسان", "أيار", "حزيران", "تموز", "آب", "أيلول", "تشرين الأول",
  "تشرين الثاني", "كانون الأول"];

/* ------------------------------------------------------------------ plain helpers (tested in Node) */
const pad = n => String(n).padStart(2, "0");
const floorStep = t => Math.floor(t / STEP) * STEP;
const latestTime = now => floorStep(now - LAG);
function clockOf(t) { const d = new Date(t + OFFSET); return pad(d.getUTCHours()) + ":" + pad(d.getUTCMinutes()); }
function dayOf(t) { const d = new Date(t + OFFSET); return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`; }
function stampOf(t) {
  const d = new Date(t);
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}`;
}
function timeOfStamp(s) {
  const m = /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)$/.exec(String(s || ""));
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) : null;
}
// "2026-12-03T22:00" typed in Baghdad time -> UTC milliseconds
function timeOfLocal(s) {
  const m = /^(\d{4})-(\d\d)-(\d\d)[T ](\d\d):(\d\d)/.exec(String(s || ""));
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) - OFFSET : null;
}
function localOf(t) { const d = new Date(t + OFFSET); return d.toISOString().slice(0, 16); }
// every picture time from `from` to `to`, at most MAX_PICS of them (the latest kept)
function timesBetween(from, to) {
  const out = [];
  for (let t = floorStep(to); t >= floorStep(from) && out.length < MAX_PICS; t -= STEP) out.unshift(t);
  return out;
}
// the window first shown: an event from an hour before its first sighting to an hour after its last
// (at most six hours, never past the newest picture); a place, its last three hours
function windowFor(it, now) {
  const end = latestTime(now);
  const first = it && Date.parse(it.first), last = it && Date.parse(it.last || it.first);
  if (Number.isFinite(first)) {
    const from = Math.min(floorStep(first) - HOUR, end - HOUR);
    const to = Math.max(Math.min(floorStep(Number.isFinite(last) ? last : first) + HOUR, end, from + 6 * HOUR), from + STEP);
    return {from, to: Math.min(to, end)};
  }
  return {from: end - 3 * HOUR, to: end};
}
// the box read around the place: 40 km high, as wide as the panels' shape (rasad/twopanel.py); wider
// when a shape drawn on the map needs it
function boxOf(lat, lon, halfKm = HALF_KM) {
  const halfH = Math.max(HALF_KM, +halfKm || HALF_KM), halfW = halfH * PW / PH;
  const nx = Math.max(64, Math.round(2 * halfW / PX_KM)), ny = Math.max(64, Math.round(2 * halfH / PX_KM));
  const dlat = halfH / 111.32, dlon = halfW / (111.32 * Math.max(Math.cos(lat * Math.PI / 180), 0.05));
  return {lat, lon, nx, ny, w: lon - dlon, s: lat - dlat, e: lon + dlon, n: lat + dlat};
}
// the same request as the monitor's own client (rasad/wms.py): WMS 1.1.1, west,south,east,north
function wmsUrl(layer, b, t) {
  const q = [["SERVICE", "WMS"], ["VERSION", "1.1.1"], ["REQUEST", "GetMap"], ["SRS", "EPSG:4326"], ["LAYERS", layer],
    ["STYLES", ""], ["BBOX", [b.w, b.s, b.e, b.n].map(v => v.toFixed(5)).join(",")], ["WIDTH", String(b.nx)],
    ["HEIGHT", String(b.ny)], ["FORMAT", "image/png"], ["TRANSPARENT", "TRUE"],
    ["TIME", new Date(t).toISOString().slice(0, 19) + ".000Z"], ["EXCEPTIONS", "application/vnd.ogc.se_xml"]];
  return WMS_URL + "?" + q.map(([k, v]) => k + "=" + encodeURIComponent(v)).join("&");
}
// a shape drawn on the map: a square (half height and half width, km) or a circle (radius, km)
const MAX_SHAPE_KM = 150;
function shapeOf(token) {
  let m = /^q=(\d+(?:\.\d+)?)x(\d+(?:\.\d+)?)$/.exec(token || "");
  if (m && +m[1] > 0 && +m[2] > 0 && +m[1] <= MAX_SHAPE_KM && +m[2] <= MAX_SHAPE_KM) return {kind: "square", halfH: +m[1], halfW: +m[2]};
  m = /^r=(\d+(?:\.\d+)?)$/.exec(token || "");
  if (m && +m[1] > 0 && +m[1] <= MAX_SHAPE_KM) return {kind: "circle", r: +m[1]};
  return null;
}
function shapeToken(sh) {
  if (!sh) return "";
  return sh.kind === "square" ? `q=${(+sh.halfH).toFixed(2)}x${(+sh.halfW).toFixed(2)}` : `r=${(+sh.r).toFixed(2)}`;
}
function parseRoute(h) {
  h = String(h || "");
  if (h !== "th" && !h.startsWith("th:")) return null;
  if (h === "th") return {view: "chooser"};
  const rest = h.slice(3);
  if (rest.startsWith("i:")) return rest.length > 2 ? {view: "incident", id: rest.slice(2)} : {view: "chooser"};
  const semi = rest.indexOf(";");
  const head = semi < 0 ? rest : rest.slice(0, semi), name = semi < 0 ? "" : rest.slice(semi + 1);
  const p = head.split(",");
  const lat = +p[0], lon = +p[1];
  if (p.length < 2 || !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 75 || Math.abs(lon) > 180)
    return {view: "chooser"};
  const stamps = p.slice(2).map(timeOfStamp).filter(t => t != null);
  const shape = p.slice(2).map(shapeOf).find(Boolean) || null;
  const from = stamps[0], to = stamps[1];
  const ok = from != null && to != null && to >= from;
  return {view: "point", lat, lon, from: ok ? from : null, to: ok ? to : null, name, shape};
}
function routeOf(v) {
  if (v.id) return "th:i:" + v.id;
  let h = `th:${(+v.lat).toFixed(5)},${(+v.lon).toFixed(5)}`;
  if (v.from != null && v.to != null) h += "," + stampOf(v.from) + "," + stampOf(v.to);
  if (v.shape) h += "," + shapeToken(v.shape);
  if (v.name) h += ";" + v.name;
  return h;
}
// the read box and the zoom that show a drawn shape whole, with room around it
function fitShape(sh) {
  if (!sh) return {half: HALF_KM, zoom: 2};
  const needH = sh.kind === "square" ? Math.max(sh.halfH, sh.halfW * PH / PW) : sh.r;    // the shape's half height in the panels' shape
  const viewH = Math.max(needH * 1.6, 3);                                                     // the view's half height, km
  const half = Math.max(HALF_KM, viewH * 1.25);
  return {half, zoom: Math.max(1, Math.min(8, half / viewH))};
}
// a shape on the panels: its centre and size in panel points, for the view `crop` of the box `b`
function shapeOnPanel(sh, b, crop) {
  const kmX = PW / (crop.cw * PX_KM), kmY = PH / (crop.ch * PX_KM);    // panel points per km
  const cx = ((b.lon - b.w) / (b.e - b.w) * b.nx - crop.c0) / crop.cw * PW;
  const cy = ((b.n - b.lat) / (b.n - b.s) * b.ny - crop.r0) / crop.ch * PH;
  return sh.kind === "square" ? {kind: "square", cx, cy, hw: sh.halfW * kmX, hh: sh.halfH * kmY}
    : {kind: "circle", cx, cy, r: sh.r * (kmX + kmY) / 2};
}
// the square of a drawn rectangle (south-west and north-east corners) and the circle of a centre and an edge
function squareOfCorners(a, c) {
  const lat = (a.lat + c.lat) / 2, lon = (a.lon + c.lon) / 2;
  const halfH = Math.abs(a.lat - c.lat) / 2 * 110.9, halfW = Math.abs(a.lon - c.lon) / 2 * 111.32 * Math.cos(lat * Math.PI / 180);
  return {lat, lon, shape: {kind: "square", halfH: Math.max(0.2, halfH), halfW: Math.max(0.2, halfW)}};
}
function circleOfPoints(center, edge) {
  const r = Math.hypot((edge.lat - center.lat) * 110.9, (edge.lon - center.lon) * 111.32 * Math.cos(center.lat * Math.PI / 180));
  return {lat: center.lat, lon: center.lon, shape: {kind: "circle", r: Math.max(0.2, r)}};
}
const kmWords = v => (v < 10 ? v.toFixed(1) : String(Math.round(v))).replace(/\.0$/, "");
function shapeText(sh) {
  if (!sh) return "";
  return sh.kind === "square" ? `مربع ${kmWords(2 * sh.halfW)} × ${kmWords(2 * sh.halfH)} كم` : `دائرة نصف قطرها ${kmWords(sh.r)} كم`;
}
// "26.23, 50.83", Arabic digits too
function parsePlace(text) {
  const s = String(text || "").replace(/[٠-٩]/g, d => "٠١٢٣٤٥٦٧٨٩".indexOf(d)).replace(/[،؛]/g, ",").replace(/٫/g, ".").trim();
  const m = /^(-?\d{1,3}(?:\.\d+)?)\s*°?\s*[,\s]\s*(-?\d{1,3}(?:\.\d+)?)\s*°?$/.exec(s);
  if (!m) return null;
  const lat = +m[1], lon = +m[2];
  return Math.abs(lat) <= 75 && Math.abs(lon) <= 180 ? {lat, lon} : null;
}
function lut() {
  const out = new Uint8Array(256 * 3);
  for (let i = 0; i < 256; i++) {
    const x = i / 255;
    let k = 0;
    while (k < FIRE.length - 2 && x > FIRE[k + 1][0]) k++;
    const [x0, c0] = FIRE[k], [x1, c1] = FIRE[k + 1], f = x1 > x0 ? Math.min(1, Math.max(0, (x - x0) / (x1 - x0))) : 0;
    for (let c = 0; c < 3; c++) out[i * 3 + c] = Math.round(c0[c] + (c1[c] - c0[c]) * f);
  }
  return out;
}
function quantile(values, q) {
  const a = Float32Array.from(values).sort();
  if (!a.length) return 0;
  const pos = (a.length - 1) * q, lo = Math.floor(pos), hi = Math.ceil(pos);
  return a[lo] + (a[hi] - a[lo]) * (pos - lo);
}
// the colour range of the heat picture (rasad/twopanel.py): dark up to the first picture's usual
// brightness, then up to the speck's own strongest, or wider in «القوة الحقيقية»
function scaleOf(first, speckMax, look) {
  const lo = quantile(first, 0.01), hi = Math.max(quantile(first, 0.995), lo + 4);
  return {lo, hi, top: Math.max(hi + (SPAN[look] || SPAN.channel), speckMax || 0)};
}
function shade(v, s) {
  const x = v <= s.hi ? 0.5 * (v - s.lo) / (s.hi - s.lo) : 0.5 + 0.5 * (v - s.hi) / (s.top - s.hi);
  return Math.max(0, Math.min(255, Math.round(x * 255)));
}
// the sun's height in degrees (NOAA's short formula): night is below -6
function sunElevation(lat, lon, t) {
  const d = (t - Date.UTC(2000, 0, 1, 12)) / 864e5;
  const g = (357.529 + 0.98560028 * d) * Math.PI / 180;
  const q = 280.459 + 0.98564736 * d;
  const L = (q + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)) * Math.PI / 180;
  const e = (23.439 - 0.00000036 * d) * Math.PI / 180;
  const dec = Math.asin(Math.sin(e) * Math.sin(L));
  const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L)) * 180 / Math.PI;
  const gmst = (18.697374558 + 24.06570982441908 * d) % 24;
  const ha = ((gmst * 15 + lon - ra) % 360 + 540) % 360 - 180;
  const la = lat * Math.PI / 180, h = ha * Math.PI / 180;
  return Math.asin(Math.sin(la) * Math.sin(dec) + Math.cos(la) * Math.cos(dec) * Math.cos(h)) * 180 / Math.PI;
}
// the touching pixels of `mask` around (r0, c0)
function blobOf(mask, nx, ny, r0, c0, limit = 4000) {
  const out = new Uint8Array(nx * ny);
  const start = r0 * nx + c0;
  if (!mask[start]) return out;
  const q = [start];
  out[start] = 1;
  for (let n = 1, i = 0; i < q.length && n < limit; i++) {
    const p = q[i], r = Math.floor(p / nx), c = p - r * nx;
    for (const [rr, cc] of [[r + 1, c], [r - 1, c], [r, c + 1], [r, c - 1]]) {
      if (rr < 0 || cc < 0 || rr >= ny || cc >= nx) continue;
      const k = rr * nx + cc;
      if (mask[k] && !out[k]) { out[k] = 1; n++; q.push(k); }
    }
  }
  return out;
}
// Where the fire shows, the alert video's own rule (rasad/twopanel.py): the speck that rose after the
// first sighting, near the place; else a spot clearly hotter than its surroundings in every picture;
// else the place itself. `pics`: [{t, red}] in time order. Returns the centre in grid pixels, whether a
// speck was found, the speck's strength in each picture and its highest brightness.
function findSpeck(pics, box, opts = {}) {
  const {nx, ny} = box, N = nx * ny, first = opts.first, place = opts.place;
  const empty = {gx: nx / 2 - 0.5, gy: ny / 2 - 0.5, found: false, strength: pics.map(() => 0), speckMax: 0, fireIdx: null};
  if (!pics.length) return empty;
  const night = sunElevation(box.lat, box.lon, first != null ? first : pics[pics.length - 1].t) < -6;
  const dist = new Float32Array(N);
  for (let r = 0; r < ny; r++) for (let c = 0; c < nx; c++)
    dist[r * nx + c] = Math.hypot(r + 0.5 - ny / 2, c + 0.5 - nx / 2) * PX_KM;
  const before = first != null ? pics.map((p, i) => i).filter(i => pics[i].t < first - STEP / 2) : [];
  const after = pics.map((p, i) => i).filter(i => !before.includes(i));
  const maxPx = 40 / (PX_KM * PX_KM), maxExt = 8, vis = 4;
  const extentKm = blob => {
    let r0 = ny, r1 = -1, c0 = nx, c1 = -1;
    for (let k = 0; k < N; k++) if (blob[k]) { const r = Math.floor(k / nx), c = k - r * nx; r0 = Math.min(r0, r); r1 = Math.max(r1, r); c0 = Math.min(c0, c); c1 = Math.max(c1, c); }
    return (Math.max(r1 - r0, c1 - c0) + 1) * PX_KM;
  };
  const count = blob => blob.reduce((s, v) => s + v, 0);
  const median = idx => {
    const out = new Float32Array(N), col = new Float32Array(idx.length);
    for (let k = 0; k < N; k++) {
      for (let j = 0; j < idx.length; j++) col[j] = pics[idx[j]].red[k];
      col.sort();
      const m = col.length >> 1;
      out[k] = col.length % 2 ? col[m] : (col[m - 1] + col[m]) / 2;
    }
    return out;
  };
  let speck = null, ref = null;
  if (before.length && after.length) {          // it appeared during the window: what rose where it is?
    ref = median(before);
    const now = new Float32Array(N), rise = new Float32Array(N);
    for (let k = 0; k < N; k++) {
      let m = 0;
      for (const i of after) m = Math.max(m, pics[i].red[k]);
      now[k] = m; rise[k] = m - ref[k];
    }
    const reach = night ? 6 : 4;
    let best = -1;
    for (let k = 0; k < N; k++) if (dist[k] <= reach && (best < 0 || rise[k] > rise[best])) best = k;
    if (best >= 0 && rise[best] >= (night ? vis : 2 * vis)) {
      const bar = 0.5 * rise[best], mask = rise.map(v => v >= bar ? 1 : 0);
      const blob = blobOf(mask, nx, ny, Math.floor(best / nx), best % nx);
      let ok = count(blob) <= maxPx && extentKm(blob) <= maxExt;
      if (ok && night && place === "sea") {   // at sea at night a fire is hotter than the clear sea around it
        const ring = [];
        for (let k = 0; k < N; k++) if (dist[k] >= 3 && dist[k] <= 15) ring.push(now[k]);
        let top = 0;
        for (let k = 0; k < N; k++) if (blob[k]) top = Math.max(top, now[k]);
        ok = top - quantile(ring, 0.9) >= 8;
      }
      if (ok) speck = blob;
    }
  }
  if (!speck) {                                 // burning in every picture: a spot clearly hotter than around it
    const topImg = new Float32Array(N);
    for (let k = 0; k < N; k++) { let m = 0; for (const p of pics) m = Math.max(m, p.red[k]); topImg[k] = m; }
    const ring = [];
    for (let k = 0; k < N; k++) if (dist[k] >= 5 && dist[k] <= 12) ring.push(topImg[k]);
    const bg = quantile(ring, 0.5);
    let best = -1;
    for (let k = 0; k < N; k++) if (dist[k] <= (night ? 3 : 2) && (best < 0 || topImg[k] > topImg[best])) best = k;
    if (best >= 0 && topImg[best] - bg >= 25 * (night ? 1 : 1.4)) {
      const bar = bg + 0.5 * (topImg[best] - bg), mask = topImg.map(v => v >= bar ? 1 : 0);
      const blob = blobOf(mask, nx, ny, Math.floor(best / nx), best % nx);
      if (count(blob) <= maxPx && extentKm(blob) <= maxExt) { speck = blob; ref = new Float32Array(N).fill(bg); before.length = 0; }
    }
  }
  const found = !!speck;
  if (!speck) {                                 // nothing clear: the place itself
    speck = dist.map(v => v <= 1.5 ? 1 : 0);
    if (before.length) ref = median(before);
    else { ref = new Float32Array(N).fill(255); for (const p of pics) for (let k = 0; k < N; k++) ref[k] = Math.min(ref[k], p.red[k]); }
  }
  let sw = 0, sr = 0, sc = 0, speckMax = 0;
  const strength = pics.map(() => 0);
  for (let k = 0; k < N; k++) {
    if (!speck[k]) continue;
    let w = 0;
    pics.forEach((p, i) => {
      const ex = Math.max(p.red[k] - ref[k], 0);
      w = Math.max(w, ex);
      strength[i] = Math.max(strength[i], ex);
      speckMax = Math.max(speckMax, p.red[k]);
    });
    w += 1e-3;
    const r = Math.floor(k / nx), c = k - r * nx;
    sw += w; sr += r * w; sc += c * w;
  }
  // the picture the fire appears in (for the opening circle and the pulse), when it rose in the window
  let fireIdx = null;
  if (found && before.length) {
    const peak = Math.max(0, ...after.map(i => strength[i]));
    const at = after.find(i => strength[i] >= Math.max(vis, 0.5 * peak));
    fireIdx = at == null ? null : at;
  }
  return {gx: sc / sw, gy: sr / sw, found, strength, speckMax, fireIdx, night, mask: speck};
}
// the speck's brightest pixel over some pictures (the top of the colour range of a video of them)
function speckTop(mask, reds) {
  let top = 0;
  for (const red of reds) for (let k = 0; k < mask.length; k++) if (mask[k] && red[k] > top) top = red[k];
  return top;
}
// the part of the picture shown: `zoom` times nearer than the 40 km read, centred on the circle
function cropOf(gx, gy, box, zoom) {
  const cw = Math.max(16, Math.min(box.nx, Math.round(box.nx / zoom)));
  const ch = Math.max(16, Math.min(box.ny, Math.round(box.ny / zoom)));
  const c0 = Math.round(Math.min(Math.max(gx + 0.5 - cw / 2, 0), box.nx - cw));
  const r0 = Math.round(Math.min(Math.max(gy + 0.5 - ch / 2, 0), box.ny - ch));
  return {c0, r0, cw, ch, tx: (gx + 0.5 - c0) / cw * PW, ty: (gy + 0.5 - r0) / ch * PH};
}
// a tap on a panel (its own pixels) -> the grid pixel under it
function gridOfTap(px, py, crop) {
  return {gx: crop.c0 + px / PW * crop.cw - 0.5, gy: crop.r0 + py / PH * crop.ch - 0.5};
}
// the grid pixel -> latitude and longitude
function placeOfGrid(gx, gy, box) {
  return {lat: box.n - (gy + 0.5) / box.ny * (box.n - box.s), lon: box.w + (gx + 0.5) / box.nx * (box.e - box.w)};
}
// the event's measured strengths matched to the pictures (rasad/twopanel.py: _power_timeline):
// a reading within half a picture of it; the last reading is kept until another arrives
function readingsAt(times, series, from = 0) {
  const rows = (Array.isArray(series) ? series : []).map(r => Array.isArray(r) ? [Date.parse(r[0]), +r[1]] : null)
    .filter(r => r && Number.isFinite(r[0]) && Number.isFinite(r[1]) && r[1] >= 0);
  const slot = STEP / 2 + MIN;
  const measured = times.map(t => {
    const near = rows.filter(([w]) => Math.abs(w - t) <= slot).map(r => r[1]);
    return near.length ? Math.max(...near) : null;
  });
  let last = null;
  const shown = measured.map((v, i) => { if (i >= from && v != null) last = v; return i >= from ? last : null; });
  return {measured, shown};
}
const mwText = v => (v < 10 ? v.toFixed(1) : String(Math.round(v))) + " MW";
// the readings of the video's time, its pictures' own and those whose picture is missing or a repeat
function readingsWithin(series, t0, t1) {
  const slot = STEP / 2 + MIN;
  return (Array.isArray(series) ? series : []).map(r => Array.isArray(r) ? [Date.parse(r[0]), +r[1]] : null)
    .filter(r => r && Number.isFinite(r[0]) && Number.isFinite(r[1]) && r[1] >= 0 && r[0] >= t0 - slot && r[0] <= t1 + slot)
    .map(r => r[1]);
}
// the highest reading of the video's time for its held last picture, when higher than the one it shows
// (rasad/twopanel.py _hold_peak: the Jafurah video of 25 Nov 2026 ended on 9.4 MW for a 64 MW event)
function holdPeak(measured, shown, others = []) {
  const values = [...measured, ...others].filter(x => x != null);
  if (!values.length) return null;
  const top = Math.max(...values), last = shown.length ? shown[shown.length - 1] : null;
  return last == null || top > last + 0.05 ? top : null;
}
// the frames of the video: two pictures a second, the opening circle where the fire appears, the
// last picture held. Returns [{pic, hold, reveal}] (reveal: 0..1 while the circle opens)
function filmFrames(n, fireAt) {
  const out = [];
  const seq = [...Array(n).keys(), ...Array(n ? HOLD : 0).fill(n - 1)];
  seq.forEach((pic, i) => {
    if (fireAt != null && fireAt > 0 && i === fireAt)
      for (let w = 0; w < REVEAL; w++) out.push({pic, prev: pic - 1, reveal: (w + 1) / REVEAL, hold: false});
    for (let k = 0; k < PER_PIC; k++) out.push({pic, hold: i >= n, reveal: null});
  });
  return out;
}
function fitTitle(text, measure, room) {      // the largest size that fits, else the text shortened
  let t = String(text || "");
  if (measure(t, 38) > room && t.includes("(")) t = t.slice(0, t.lastIndexOf("(")).trim();
  for (const size of [46, 42, 38, 34, 31, 28]) if (measure(t, size) <= room) return {text: t, size};
  while (t.length > 10 && measure(t + "…", 28) > room) t = t.slice(0, -1);
  return {text: t.replace(/[،\s]+$/, "") + "…", size: 28};
}
const smooth = x => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); };

/* ---------- «فيديو المسار» (the owner's template of 14 Dec 2026: the burning tanker off Musandam) ---------- */
// The heat followed picture by picture: the hottest pixel near where it was last, weighed by its
// distance (a stronger flare further away does not take the path over), then the centre of the warm
// pixels around it. In ten minutes a ship at 30 knots goes 9 km: the heat is looked for within 12 km,
// and further after pictures without it (36 km at most). Followed forwards until it has been missing
// for an hour, backwards until it has been missing for half an hour (it had not begun).
const PATH = {near: 12, most: 36, rise: 12, least: 8, winR: 12, winC: 16, lostAfter: 6, startAfter: 3};
function medianOf(red) {                       // the picture's usual brightness, from every 7th pixel
  const s = [];
  for (let k = 0; k < red.length; k += 7) s.push(red[k]);
  return quantile(s, 0.5);
}
function heatNear(red, box, near, radiusKm, bg) {
  const nx = box.nx, ny = box.ny, R = radiusKm / PX_KM;
  const r0 = Math.max(0, Math.floor(near.gy - R)), r1 = Math.min(ny - 1, Math.ceil(near.gy + R));
  const c0 = Math.max(0, Math.floor(near.gx - R)), c1 = Math.min(nx - 1, Math.ceil(near.gx + R));
  let n = 0, best = -1, br = -1, bc = -1;
  for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
    const d2 = (r - near.gy) ** 2 + (c - near.gx) ** 2;
    if (d2 > R * R) continue;
    const ex = red[r * nx + c] - bg;
    if (ex <= PATH.rise) continue;
    n++;
    const km = Math.sqrt(d2) * PX_KM, score = ex / (1 + (km / 6) ** 2);
    if (score > best) { best = score; br = r; bc = c; }
  }
  if (n < PATH.least) return null;
  let sw = 0, sr = 0, sc = 0, top = 0;
  for (let r = Math.max(0, br - PATH.winR); r <= Math.min(ny - 1, br + PATH.winR); r++)
    for (let c = Math.max(0, bc - PATH.winC); c <= Math.min(nx - 1, bc + PATH.winC); c++) {
      const val = red[r * nx + c], ex = val - bg;
      if (ex <= PATH.rise) continue;
      sw += ex; sr += r * ex; sc += c * ex;
      if (val > top) top = val;
    }
  return {gx: sc / sw, gy: sr / sw, top};
}
// pics: [{t, red}] in time order. From the picture `anchor`, where the circle sits on the heat (`start`,
// grid pixels), forwards to the end and backwards to where the heat began: one place a picture, or null
function trackPath(pics, box, anchor, start) {
  const out = pics.map(() => null);
  if (!pics.length || !start || anchor < 0 || anchor >= pics.length) return out;
  const bgs = pics.map(p => medianOf(p.red));
  const first = heatNear(pics[anchor].red, box, start, PATH.near, bgs[anchor]);
  if (!first) return out;
  out[anchor] = {t: pics[anchor].t, gx: first.gx, gy: first.gy, top: first.top};
  for (const dir of [1, -1]) {
    let last = out[anchor], misses = 0;
    for (let i = anchor + dir; i >= 0 && i < pics.length; i += dir) {
      const minutes = Math.abs(pics[i].t - last.t) / MIN;
      const reach = Math.min(PATH.most, PATH.near * Math.max(1, minutes / 10));
      const h = heatNear(pics[i].red, box, last, reach, bgs[i]);
      if (h) { out[i] = last = {t: pics[i].t, gx: h.gx, gy: h.gy, top: h.top}; misses = 0; }
      else if (++misses >= (dir > 0 ? PATH.lostAfter : PATH.startAfter)) break;
    }
  }
  return out;
}
// The strongest heat of all the pictures (within `area`, grid pixels, when given): where a path begins
// when no circle is on the heat (a square drawn around the whole path). {k: picture, gx, gy} or null
function strongestHeat(pics, box, area) {
  const r0 = area ? Math.max(0, Math.floor(area.r0)) : 0, r1 = area ? Math.min(box.ny - 1, Math.ceil(area.r1)) : box.ny - 1;
  const c0 = area ? Math.max(0, Math.floor(area.c0)) : 0, c1 = area ? Math.min(box.nx - 1, Math.ceil(area.c1)) : box.nx - 1;
  let best = null;
  pics.forEach((p, k) => {
    const bg = medianOf(p.red);
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
      const ex = p.red[r * box.nx + c] - bg;
      if (ex > PATH.rise + 8 && (!best || ex > best.ex)) best = {k, gx: c, gy: r, ex};
    }
  });
  return best ? {k: best.k, gx: best.gx, gy: best.gy} : null;
}
// The coastline over the heat, from Esri's grey map, whose sea is one dark grey and land a lighter one
// (`sea`: 1 sea, 0 land; `known`: 0 where a tile did not come). The names written on the sea (light
// letters: «Gulf of Oman», the test film of 14 Dec 2026 drew their outlines) are closed over, the borders
// drawn on the land (dark lines) opened away, pieces of land in the sea and of sea in the land under
// `least` points dropped; the line is where sea meets land, two points wide.
function grow(mask, W, H, r, up) {             // up: the 1s grow by r (a square); else they shrink by r
  const pass = (src, horizontal) => {
    const out = new Uint8Array(src.length);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      let v = up ? 0 : 1;
      for (let d = -r; d <= r; d++) {
        const xx = horizontal ? x + d : x, yy = horizontal ? y : y + d;
        if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
        const s = src[yy * W + xx];
        if (up ? s > v : s < v) v = s;
      }
      out[y * W + x] = v;
    }
    return out;
  };
  return pass(pass(mask, true), false);
}
function dropSpecks(sea, W, H, least) {         // land pieces smaller than `least` points become sea
  const out = Uint8Array.from(sea), seen = new Uint8Array(sea.length), stack = new Int32Array(sea.length), piece = [];
  for (let k0 = 0; k0 < sea.length; k0++) {
    if (out[k0] || seen[k0]) continue;
    let top = 0;
    stack[top++] = k0; seen[k0] = 1; piece.length = 0;
    while (top) {
      const k = stack[--top], x = k % W, y = (k - x) / W;
      piece.push(k);
      for (const [n, ok] of [[k - 1, x > 0], [k + 1, x < W - 1], [k - W, y > 0], [k + W, y < H - 1]])
        if (ok && !out[n] && !seen[n]) { seen[n] = 1; stack[top++] = n; }
    }
    if (piece.length < least) for (const k of piece) out[k] = 1;
  }
  return out;
}
function coastLine(sea, known, W, H, least = 400) {
  let s = grow(grow(sea, W, H, 3, true), W, H, 3, false);    // closed: thin light marks on the sea go
  s = grow(grow(s, W, H, 2, false), W, H, 2, true);           // opened: thin dark lines on the land go
  s = dropSpecks(s, W, H, least);                              // small pieces of land in the sea
  const flip = a => a.map(x => 1 - x);
  s = flip(dropSpecks(flip(s), W, H, least));                  // small pieces of sea in the land (a lake, a mark)
  const line = new Uint8Array(sea.length);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const k = y * W + x;
    if (!known[k]) continue;
    if (x + 1 < W && known[k + 1] && s[k] !== s[k + 1]) line[k] = line[k + 1] = 1;
    if (y + 1 < H && known[k + W] && s[k] !== s[k + W]) line[k] = line[k + W] = 1;
  }
  return line;
}
// The area both panels show, the same for both (the owner: «يجب ان تتساوى القياسات في الحراري والخريطة»):
// the path with room around it, in the panels' own shape, kept on the pictures read (no part of the heat
// panel without a picture). Plain latitude and longitude, as the heat pictures are.
function pathExtent(points, box, aspect, minKm = 24) {
  const lats = points.map(p => p.lat), lons = points.map(p => p.lon);
  const s0 = Math.min(...lats), n0 = Math.max(...lats), w0 = Math.min(...lons), e0 = Math.max(...lons);
  const lat0 = (s0 + n0) / 2, ky = 111.32, kx = 111.32 * Math.max(Math.cos(lat0 * Math.PI / 180), 0.05);
  let wKm = (e0 - w0) * kx, hKm = (n0 - s0) * ky;
  const pad = Math.max(8, 0.3 * Math.max(wKm, hKm));
  hKm = Math.max(hKm + 2 * pad, minKm, (wKm + 2 * pad) / aspect);
  if (box) {                                    // no bigger than the pictures
    hKm = Math.min(hKm, (box.n - box.s) * ky, (box.e - box.w) * kx / aspect);
  }
  wKm = hKm * aspect;
  const hd = hKm / ky / 2, wd = wKm / kx / 2;
  let cLat = (s0 + n0) / 2, cLon = (w0 + e0) / 2;
  if (box) {
    cLat = Math.min(Math.max(cLat, box.s + hd), box.n - hd);
    cLon = Math.min(Math.max(cLon, box.w + wd), box.e - wd);
  }
  return {w: cLon - wd, e: cLon + wd, s: cLat - hd, n: cLat + hd, wKm, hKm};
}
// a distance bar about a fifth of the panel's width, in whole kilometres
function niceKm(widthKm) {
  const want = Math.max(1, widthKm / 5);
  return [1, 2, 5, 10, 20, 50, 100].filter(k => k <= want).pop();
}
// the ship's photo: the part of it in the card's own shape (the MarineTraffic photo of the tanker of
// 14 Dec 2026, 294 x 180), the middle kept
const SHIP_ASPECT = 294 / 180;
function photoCrop(w, h, aspect = SHIP_ASPECT) {
  if (w / h > aspect) { const sw = h * aspect; return {sx: (w - sw) / 2, sy: 0, sw, sh: h}; }
  const sh = w / aspect;
  return {sx: 0, sy: (h - sh) / 2, sw: w, sh};
}
// the frames: a second a picture, the path growing to each new place in its first third, the last held
const PATH_FPS = 24, PATH_PER = 24, PATH_FADE = 8, PATH_HOLD = 60;
function pathFrames(n) {
  const out = [];
  for (let i = 0; i < n; i++) for (let k = 0; k < PATH_PER; k++) out.push({pic: i, grow: i ? smooth(k / PATH_FADE) : 1, hold: false});
  for (let k = 0; k < (n ? PATH_HOLD : 0); k++) out.push({pic: n - 1, grow: 1, hold: true});
  return out;
}
// the two shapes of the film: «مربع» 1920 x 1920 (the film of 14 Dec 2026) and «عريض» 1920 x 1080; the two
// panels the same size and the same area, the heat on the left, the map on the right
const PATH_LAYOUTS = {
  square: {W: 1920, H: 1920, head: 176, foot: 172, L: {x: 40, y: 196, w: 900, h: 1530}, R: {x: 980, y: 196, w: 900, h: 1530}},
  wide: {W: 1920, H: 1080, head: 150, foot: 150, L: {x: 40, y: 166, w: 900, h: 748}, R: {x: 980, y: 166, w: 900, h: 748}},
};

TH._ = {parseRoute, routeOf, shapeOf, shapeToken, fitShape, shapeOnPanel, squareOfCorners, circleOfPoints, shapeText,
  parsePlace, timesBetween, windowFor, latestTime, floorStep, boxOf, wmsUrl, clockOf, dayOf,
  stampOf, timeOfStamp, timeOfLocal, localOf, lut, quantile, scaleOf, shade, sunElevation, findSpeck, cropOf,
  gridOfTap, placeOfGrid, readingsAt, readingsWithin, holdPeak, speckTop, mwText, filmFrames, fitTitle, blobOf,
  medianOf, heatNear, trackPath, strongestHeat, pathExtent, niceKm, photoCrop, pathFrames, grow, dropSpecks, coastLine,
  STEP, MAX_PICS, FW, FH, PW, PH, LX, RX, PY, HEAT, LOOK, SPAN, PATH, PATH_LAYOUTS, PATH_PER, PATH_HOLD, SHIP_ASPECT};
if (typeof document === "undefined") return;       // Node: only the helpers above

/* ------------------------------------------------------------------ the page's own helpers */
const el = s => document.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"}[c]));
const say = m => { if (typeof toast === "function") toast(m); };
const goRoute = h => { if (typeof setRoute === "function") setRoute(h); else location.hash = h; };
const items = () => (typeof S === "object" && S && Array.isArray(S.items)) ? S.items : [];
const findItem = id => typeof incidentById === "function" ? incidentById(id) : items().find(x => x.id === id);
const rgba = (c, a = 1) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
const AR = '"IBM Plex Sans Arabic","Noto Kufi Arabic",Tahoma,sans-serif', KUFI = '"Noto Kufi Arabic",' + AR;
const LAT = '"Chakra Petch",ui-monospace,Menlo,sans-serif';
const MONO = 'ui-monospace,"SF Mono",Menlo,Consolas,"DejaVu Sans Mono",monospace';
const svg = d => `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICON = {
  back: svg('<path d="M9 6l6 6-6 6"/>'),
  heat: svg('<path d="M12 3c1 3.5 5 5.5 5 10a5 5 0 01-10 0c0-2 1-3.2 2-4.2.3 1.6 1 2.4 2 2.7C10.6 9 11 6 12 3z"/>'),
  prev: svg('<path d="M15 6l-6 6 6 6"/>'), next: svg('<path d="M9 6l6 6-6 6"/>'),
  play: svg('<path d="M8 5v14l11-7z"/>'), pause: svg('<path d="M8 5v14M16 5v14"/>'),
  film: svg('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M10 9.5v5l4.5-2.5z"/>'),
  pin: svg('<path d="M12 21s7-6.2 7-11a7 7 0 10-14 0c0 4.8 7 11 7 11z"/><circle cx="12" cy="10" r="2.4"/>'),
  path: svg('<circle cx="6" cy="5" r="2"/><path d="M6 7v3a3 3 0 003 3h6a3 3 0 013 3v1"/><circle cx="18" cy="19" r="2"/>'),
};

/* ------------------------------------------------------------------ state */
let V = null;            // the open viewer
let home = null;         // the chooser's card over the map
let picking = false, pickLayer = null, from = "";
const COLORS = lut();
const sheet = () => el("#thSheet");

/* ------------------------------------------------------------------ routes */
TH.route = function (h) {
  const r = parseRoute(h);
  if (!r) return false;
  if (r.view === "incident") {
    const it = findItem(r.id);
    if (!it) { say("هذا الحدث لم يعد في القائمة"); openChooser(); return true; }
    stopPick(); closeChooser();
    const w = windowFor(it, Date.now());
    openViewer({lat: it.lat, lon: it.lon, title: it.where || it.headline || "", sub: it.country || "",
      headline: it.headline || "", first: Date.parse(it.first), verdict: it.verdict || "", place: it.place,
      series: it.frp_series, from: w.from, to: w.to, id: it.id});
  } else if (r.view === "point") {
    stopPick(); closeChooser();
    const w = r.from != null ? {from: r.from, to: Math.min(r.to, latestTime(Date.now()))} : windowFor(null, Date.now());
    openViewer({lat: r.lat, lon: r.lon, title: r.name || `${r.lat.toFixed(4)}, ${r.lon.toFixed(4)}`, sub: "",
      headline: r.name || (r.shape ? shapeText(r.shape) : "موقع مختار"), first: null, verdict: "", place: null, series: null,
      from: w.from, to: w.to, shape: r.shape});
  } else openChooser();
  return true;
};
TH.isOpen = () => !!(V || (home && !home.hidden));
TH.busy = () => picking || TH.isOpen();
TH.leave = function () {                       // the app moved to another screen
  stopPick(); closeViewer(); closeChooser();
  // the detailed map this section switched on goes back to the map that was there
  if (draw.base && typeof pickBase === "function" && typeof baseName === "function" && baseName() === "sat") pickBase(draw.base);
  draw.base = null;
};
const back = to => { if (typeof leave === "function") leave(to); else goRoute(to); };   // the page's own «رجوع»
TH.escape = function () {
  const shot = el("#shot");
  if (shot && !shot.hidden && shot.dataset.th) { closeShot(); return; }
  if (V) TH.back(); else back(from || "");
};
TH.back = function () { back("th"); };          // from the pictures to the choice of a place
TH.go = function (hash) {
  const cur = decodeURIComponent(location.hash.slice(1));
  if (!cur.startsWith("th")) from = cur;
  goRoute(hash);
};
// From the search at the top of the app (index.html): a place's heat pictures at once…
TH.open = function (p) {
  if (!p || !Number.isFinite(+p.lat) || !Number.isFinite(+p.lon)) return;
  TH.go(routeOf({lat: +p.lat, lon: +p.lon, name: p.name || ""}));
};
// …or the map goes there and a tap chooses: nothing is put on the map for it (the owner, 11 Dec 2026)
TH.show = function (lat, lon, name) {
  if (!Number.isFinite(+lat) || !Number.isFinite(+lon)) return;
  if (decodeURIComponent(location.hash.slice(1)) !== "th") TH.go("th");
  if (typeof S === "object" && S && S.map && S.map.setView) {
    if (typeof centreOn === "function") centreOn(+lat, +lon, 12, false); else S.map.setView([+lat, +lon], 12, {animate: false});
  }
  if (typeof flashPoint === "function") flashPoint(+lat, +lon, 150);
};

/* ------------------------------------------------------------------ choosing a place or an event */
function openChooser() {
  closeViewer();
  if (!home) {
    // the section's workspace takes the panel's place beside the map (a bottom sheet on phones), as
    // the satellite pictures' does; without the panel it floats over the map
    home = document.createElement("section");
    home.id = "thHome";
    home.className = "th-home dview";
    home.setAttribute("aria-label", "الصور الحرارية: اختيار موقع أو حدث");
    home.addEventListener("click", onHomeClick);
    const panel = el("#panel");
    if (panel && panel.insertBefore) panel.insertBefore(home, panel.firstChild); else document.body.appendChild(home);
  }
  home.innerHTML = chooserHTML();
  home.classList.toggle("th-compact", draw.mode !== "point");
  home.hidden = false;
  startPick();
}
function closeChooser() { if (home) { home.hidden = true; home.innerHTML = ""; } stopPick(); }
function chooserHTML() {
  const recent = items().slice().sort((a, b) => String(b.last || b.first).localeCompare(String(a.last || a.first))).slice(0, 12);
  const row = it => {
    const t = Date.parse(it.last || it.first);
    return `<button type="button" class="th-ev" data-ev="${esc(it.id)}"><b>${esc(it.headline || "")}</b>
      <span>${esc(it.where || "")}</span><small>${Number.isFinite(t) ? esc(clockOf(t) + " · " + dayOf(t)) : ""}</small></button>`;
  };
  const mode = draw.mode, sat = typeof baseName === "function" && baseName() === "sat";
  const modeBtn = (m, t) => `<button class="btn" type="button" data-act="mode" data-mode="${m}" aria-pressed="${mode === m}">${t}</button>`;
  return `<div class="th-card">
    <div class="th-hero"><span class="th-kicker">${ICON.heat} الصور الحرارية</span>
      <b>صور القمر الأوروبي كل 10 دقائق</b></div>
    <div class="th-modes" role="group" aria-label="ما تختاره على الخريطة">${modeBtn("point", "نقطة")}${modeBtn("square", "مربع")}${modeBtn("circle", "دائرة")}
      <button class="btn" type="button" data-act="detail" aria-pressed="${sat}">خريطة تفصيلية</button></div>
    <p class="th-pickhint" id="thPickHint">${esc(pickHint())}</p>
    <div class="th-drawn" id="thDrawn" ${draw.result ? "" : "hidden"}><b id="thShapeText">${esc(draw.result ? shapeText(draw.result.shape) : "")}</b>
      <button class="btn primary" type="button" data-act="showshape">اعرض الصور الحرارية</button>
      <button class="btn" type="button" data-act="clearshape">امسح</button></div>
    ${recent.length ? `<p class="th-label">آخر الأحداث</p><div class="th-list">${recent.map(row).join("")}</div>` : ""}
  </div>`;
}
// (an event's button says data-ev, never data-id: the page opens anything with data-id as an incident)
function onHomeClick(e) {
  const b = e.target.closest("[data-act],[data-ev]");
  if (!b) return;
  if (b.dataset.ev) { goRoute("th:i:" + b.dataset.ev); return; }
  const act = b.dataset.act;
  if (act === "close") back(from || "");
  else if (act === "mode") setDrawMode(b.dataset.mode);
  else if (act === "detail") {               // the app's own high-detail satellite map, or back to the plain map
    if (typeof pickBase === "function") pickBase(typeof baseName === "function" && baseName() === "sat" ? (draw.base || "map") : (draw.base = baseName(), "sat"));
    b.setAttribute("aria-pressed", String(typeof baseName === "function" && baseName() === "sat"));
  } else if (act === "showshape" && draw.result) goRoute(routeOf({lat: draw.result.lat, lon: draw.result.lon, shape: draw.result.shape}));
  else if (act === "clearshape") { clearShape(); renderDrawn(); }
}
function pickHint() {
  if (draw.mode === "square") return draw.first ? "اضغط الزاوية المقابلة" : "اسحب على الخريطة لرسم المربع، أو اضغط زاويتين متقابلتين. حرّك الخريطة بإصبعين.";
  if (draw.mode === "circle") return draw.first ? "اضغط على حافة الدائرة" : "اسحب من المركز إلى الحافة، أو اضغط المركز ثم الحافة. حرّك الخريطة بإصبعين.";
  return "اضغط على الخريطة لاختيار موقع، أو على نقطة حدث. أو ابحث عن مدينة أو إحداثية في الأعلى.";
}
function renderDrawn() {
  const hint = el("#thPickHint"), box = el("#thDrawn"), t = el("#thShapeText");
  if (hint) hint.textContent = pickHint();
  if (box) box.hidden = !draw.result;
  if (t) t.textContent = draw.result ? shapeText(draw.result.shape) : "";
}

/* ---------- a square or a circle drawn on the map: a drag, or two taps ---------- */
const draw = {mode: "point", down: null, first: null, firstMark: null, layer: null, result: null, base: null, touch: ""};
const DRAW_EVENTS = [["pointerdown", onDrawDown], ["pointermove", onDrawMove], ["pointerup", onDrawUp], ["pointercancel", () => { draw.down = null; }]];
function setDrawMode(mode) {
  if (!picking || typeof S !== "object" || !S || !S.map) return;
  const map = S.map, box = map.getContainer(), was = draw.mode !== "point";
  draw.mode = mode;
  draw.first = null;
  if (draw.firstMark && draw.layer) { draw.layer.removeLayer(draw.firstMark); draw.firstMark = null; }
  const on = mode !== "point";
  if (on && !was) {                       // one finger draws; two fingers still move and zoom the map
    map.dragging.disable();
    if (map.doubleClickZoom) map.doubleClickZoom.disable();
    if (map.boxZoom) map.boxZoom.disable();
    draw.touch = box.style.touchAction;
    box.style.touchAction = "none";
    for (const [type, fn] of DRAW_EVENTS) box.addEventListener(type, fn);
  } else if (!on && was) {
    for (const [type, fn] of DRAW_EVENTS) box.removeEventListener(type, fn);
    box.style.touchAction = draw.touch || "";
    map.dragging.enable();
    if (map.doubleClickZoom) map.doubleClickZoom.enable();
    if (map.boxZoom) map.boxZoom.enable();
    draw.down = null;
  }
  if (home) {
    for (const x of home.querySelectorAll('[data-act="mode"]')) x.setAttribute("aria-pressed", String(x.dataset.mode === mode));
    home.classList.toggle("th-compact", on);       // while drawing the card keeps only what drawing needs
  }
  renderDrawn();
}
function onDrawDown(e) {
  if (!e.isPrimary || (e.pointerType === "mouse" && e.button !== 0)) { draw.down = null; return; }   // a second finger zooms
  if (e.target.closest && e.target.closest(".leaflet-control")) return;
  const pt = S.map.mouseEventToContainerPoint(e);
  draw.down = {id: e.pointerId, x: pt.x, y: pt.y, moved: false, at: S.map.containerPointToLatLng(pt)};
  try { S.map.getContainer().setPointerCapture(e.pointerId); } catch (err) { /* the moves still arrive */ }
}
function onDrawMove(e) {
  const d = draw.down;
  if (!d || e.pointerId !== d.id) return;
  const pt = S.map.mouseEventToContainerPoint(e);
  if (!d.moved && Math.hypot(pt.x - d.x, pt.y - d.y) < 8) return;
  d.moved = true;
  setShape(d.at, S.map.containerPointToLatLng(pt));
  e.preventDefault();
}
function onDrawUp(e) {
  const d = draw.down;
  if (!d || e.pointerId !== d.id) return;
  draw.down = null;
  if (d.moved) { renderDrawn(); return; }
  if (!draw.first) {                         // a tap: the first sets a corner (or the centre), the second the other
    clearShape();
    draw.first = d.at;
    draw.firstMark = root.L.circleMarker(d.at, {radius: 6, color: "#fff", weight: 2, fillColor: "#e83e3e", fillOpacity: 1, interactive: false}).addTo(drawLayer());
  } else {
    const a = draw.first;
    draw.first = null;
    setShape(a, d.at);
  }
  renderDrawn();
}
function drawLayer() { if (!draw.layer) draw.layer = root.L.layerGroup().addTo(S.map); return draw.layer; }
function clearShape() {
  if (draw.layer) draw.layer.clearLayers();
  draw.firstMark = null; draw.first = null; draw.result = null; draw.shapeLayer = null;
}
// the shape as it is drawn, red as it will be on the pictures
function setShape(a, b) {
  const L = root.L, lay = drawLayer(), A = {lat: a.lat, lon: a.lng}, B = {lat: b.lat, lon: b.lng};
  if (draw.firstMark) { lay.removeLayer(draw.firstMark); draw.firstMark = null; }
  if (draw.shapeLayer) { lay.removeLayer(draw.shapeLayer); draw.shapeLayer = null; }
  const style = {color: "#e83e3e", weight: 3, fillColor: "#e83e3e", fillOpacity: 0.12, interactive: false};
  if (draw.mode === "square") {
    draw.result = squareOfCorners(A, B);
    draw.shapeLayer = L.rectangle(L.latLngBounds(a, b), style).addTo(lay);
  } else {
    draw.result = circleOfPoints(A, B);
    draw.shapeLayer = L.circle(a, {...style, radius: draw.result.shape.r * 1000}).addTo(lay);
  }
}
// a tap on the map: the event under the finger when there is one, else the place
function startPick() {
  if (picking || typeof S !== "object" || !S || !S.map || !root.L) return;
  picking = true;
  if (S.layer) S.map.removeLayer(S.layer);          // the fires are not opened by a tap while choosing
  pickLayer = root.L.layerGroup().addTo(S.map);
  for (const it of items()) {
    if (!Number.isFinite(+it.lat) || !Number.isFinite(+it.lon)) continue;
    root.L.circleMarker([it.lat, it.lon], {radius: 7, color: "#fff", weight: 1.5, fillColor: "#ff7a1a", fillOpacity: 0.9,
      interactive: false}).addTo(pickLayer);
  }
  S.map.on("click", onPick);
  document.body.classList.add("th-picking");
}
function stopPick() {
  if (!picking) return;
  setDrawMode("point");
  clearShape();
  if (draw.layer && typeof S === "object" && S && S.map) S.map.removeLayer(draw.layer);
  draw.layer = null;
  picking = false;
  if (typeof S === "object" && S && S.map) {
    S.map.off("click", onPick);
    if (pickLayer) S.map.removeLayer(pickLayer);
    if (S.layer) S.layer.addTo(S.map);
  }
  pickLayer = null;
  document.body.classList.remove("th-picking");
}
function onPick(e) {
  if (draw.mode !== "point") return;               // a square or a circle is drawn by the pointer, not chosen by a click
  const at = e.containerPoint;
  let best = null, bestD = 24;
  for (const it of items()) {
    if (!Number.isFinite(+it.lat) || !Number.isFinite(+it.lon)) continue;
    const p = S.map.latLngToContainerPoint([it.lat, it.lon]), d = Math.hypot(p.x - at.x, p.y - at.y);
    if (d < bestD) { best = it; bestD = d; }
  }
  if (best) goRoute("th:i:" + best.id);
  else goRoute(routeOf({lat: e.latlng.lat, lon: e.latlng.lng}));
}

/* ------------------------------------------------------------------ the viewer */
function openViewer(o) {
  closeViewer();
  const fit = fitShape(o.shape), box = boxOf(o.lat, o.lon, fit.half);
  V = {...o, shape: o.shape || null, fit, box, times: [], pics: new Map(), idx: 0, a: 0, b: 0, zoom: fit.zoom, look: "channel",
    circle: {mode: o.shape ? "shape" : "auto", gx: null, gy: null},
    speck: null, scale: null, playing: null, ctl: new AbortController(), loading: 0, failed: 0, panelCache: new Map(), poster: null};
  const s = sheet();
  s.innerHTML = viewerHTML();
  s.hidden = false;
  s.dataset.open = "1";
  setWindow(o.from, o.to, o.first != null && Number.isFinite(o.first) ? o.first : o.to);
  const stage = el("#thStage");
  stage.addEventListener("click", onStageTap);
  el("#thRange").addEventListener("input", e => { stopPlay(); V.idx = +e.target.value; paint(); });
}
function closeViewer() {
  if (!V) return;
  stopPlay();
  V.ctl.abort();
  V = null;
  const s = sheet();
  if (s) { s.hidden = true; s.innerHTML = ""; delete s.dataset.open; }
}
function viewerHTML() {
  const v = V;
  return `<div class="th-app">
  <header class="th-head">
    <button class="th-iconbtn" type="button" data-act="back" aria-label="رجوع">${ICON.back}</button>
    <div class="th-titles"><b>${esc(v.headline || v.title)}</b><span>${esc(v.headline && v.title !== v.headline ? v.title : "")}${v.sub && !String(v.title).includes(v.sub) ? " · " + esc(v.sub) : ""}</span></div>
  </header>
  <div class="th-stagebox"><canvas id="thStage" width="${FW}" height="${FH}" aria-label="الصورة الحرارية والصورة المرئية"></canvas>
    <p class="th-veil" id="thVeil" hidden></p></div>
  <p class="th-status" id="thStatus" role="status"></p>
  <div class="th-time">
    <div class="th-now"><b id="thClock" dir="ltr">--:--</b><span id="thDay"></span><span class="th-miss" id="thMiss" hidden>لا صورة لهذا الوقت</span></div>
    <input type="range" id="thRange" dir="ltr" min="0" max="0" step="1" value="0" aria-label="وقت الصورة">
    <div class="th-keys" dir="ltr">
      <button class="btn" type="button" data-act="earlier">ساعة أبكر</button>
      <button class="th-iconbtn" type="button" data-act="prev" aria-label="الصورة السابقة">${ICON.prev}</button>
      <button class="th-iconbtn th-play" type="button" data-act="play" aria-label="تشغيل">${ICON.play}</button>
      <button class="th-iconbtn" type="button" data-act="next" aria-label="الصورة التالية">${ICON.next}</button>
      <button class="btn" type="button" data-act="later">ساعة أحدث</button>
    </div>
  </div>
  <div class="th-tools">
    <div class="th-row"><span class="th-k">الفيديو</span>
      <button class="btn" type="button" data-act="from">يبدأ من هذه الصورة</button>
      <button class="btn" type="button" data-act="to">ينتهي عند هذه الصورة</button>
      <span class="th-span" id="thSpan"></span></div>
    <div class="th-row"><span class="th-k">العلامة</span>
      ${v.shape ? `<button class="btn" type="button" data-act="shape" aria-pressed="true">${v.shape.kind === "square" ? "المربع المرسوم" : "الدائرة المرسومة"}</button>` : ""}
      <button class="btn" type="button" data-act="auto" aria-pressed="${!v.shape}">دائرة تلقائية</button>
      <button class="btn" type="button" data-act="manual" aria-pressed="false">دائرة يدوية</button>
      <small class="th-hint" id="thHint">${v.shape ? esc(shapeText(v.shape)) + "، بالأحمر في الصورتين والفيديو" : "توضع على البقعة التي ارتفعت حرارتها قرب الموقع"}</small></div>
    <div class="th-row"><span class="th-k">التكبير</span>
      ${v.shape ? `<button class="btn" type="button" data-act="zoom" data-z="fit" aria-pressed="true">ملاءمة الشكل</button>` : ""}
      ${[1, 2, 3].map(z => `<button class="btn" type="button" data-act="zoom" data-z="${z}" aria-pressed="${!v.shape && z === 2}">×${z}</button>`).join("")}
      <span class="th-k">الألوان</span>
      <button class="btn" type="button" data-act="look" data-look="channel" aria-pressed="true">مثل القناة</button>
      <button class="btn" type="button" data-act="look" data-look="true" aria-pressed="false">القوة الحقيقية</button></div>
    <form class="th-row" id="thAtForm"><label class="th-k" for="thAt">وقت محدد (بغداد)</label>
      <input type="datetime-local" id="thAt" step="600"><button class="btn" type="submit">اذهب</button></form>
  </div>
  <div class="th-actions"><button class="btn primary" type="button" data-act="film">${ICON.film} تصدير الفيديو</button>
    <button class="btn" type="button" data-act="path">${ICON.path} فيديو المسار</button></div>
  <p class="th-note">صور Meteosat-12 الأوروبية كل 10 دقائق. «مثل القناة» يعطي أقوى لون لأقوى بقعة في الفيديو مهما كانت ضعيفة؛ «القوة الحقيقية» يُبقي البقعة الخافتة خافتة.</p>
</div>`;
}
function setStatus(text) { const s = el("#thStatus"); if (s) s.textContent = text || ""; }

/* ---------- the window of times and its pictures ---------- */
function setWindow(fromT, toT, focus) {
  const v = V;
  const end = latestTime(Date.now());
  const times = timesBetween(Math.min(fromT, end), Math.min(toT, end));
  v.times = times;
  v.a = 0; v.b = times.length - 1;
  let idx = times.findIndex(t => t >= floorStep(focus));
  v.idx = idx < 0 ? times.length - 1 : idx;
  v.speck = null; v.scale = null; v.still = null; v.panelCache.clear();
  v.gen = (v.gen || 0) + 1;                       // the pictures of an earlier window are no longer asked for
  const r = el("#thRange");
  if (r) { r.max = String(Math.max(0, times.length - 1)); r.value = String(v.idx); }
  const at = el("#thAt");
  if (at && times.length) at.value = localOf(times[v.idx]);
  paint();
  loadAll();
}
// one picture (its red as numbers, or the natural picture as it is), with a time budget
async function fetchPicture(layer, t, signal) {
  const ctl = new AbortController(), stop = () => ctl.abort();
  if (signal) signal.addEventListener("abort", stop);
  const timer = setTimeout(stop, TIMEOUT);
  try {
    const r = await fetch(wmsUrl(layer, V.box, t), {signal: ctl.signal, mode: "cors", credentials: "omit"});
    const type = r.headers.get("content-type") || "";
    if (!r.ok || !type.startsWith("image/")) throw new Error("source");
    const blob = await r.blob();
    return root.createImageBitmap ? await root.createImageBitmap(blob) : await new Promise((res, rej) => {
      const img = new Image();
      img.onload = () => res(img); img.onerror = rej;
      img.src = URL.createObjectURL(blob);
    });
  } finally { clearTimeout(timer); if (signal) signal.removeEventListener("abort", stop); }
}
function pixelsOf(bitmap, nx, ny) {
  const c = document.createElement("canvas");
  c.width = nx; c.height = ny;
  const g = c.getContext("2d", {willReadFrequently: true});
  g.drawImage(bitmap, 0, 0, nx, ny);
  return g.getImageData(0, 0, nx, ny).data;
}
// one time's two pictures; a time already asked for is waited for, never asked twice
function loadOne(v, t) {
  const have = v.pics.get(t);
  if (have) return have.wait || Promise.resolve(have);
  const rec = {t, state: "loading"};
  v.pics.set(t, rec);
  rec.wait = (async () => {
    try {
      const [heat, look] = await Promise.all([fetchPicture(HEAT, t, v.ctl.signal),
        fetchPicture(LOOK, t, v.ctl.signal).catch(() => null)]);
      if (V !== v) return rec;
      const data = pixelsOf(heat, v.box.nx, v.box.ny), N = v.box.nx * v.box.ny, red = new Uint8Array(N);
      let seen = 0;
      for (let k = 0; k < N; k++) { red[k] = data[k * 4]; if (data[k * 4 + 3] > 0) seen++; }
      if (seen < 0.5 * N) { rec.state = "missing"; return rec; }       // the server has no picture there
      rec.red = red; rec.look = look; rec.state = "ok";
    } catch (e) {
      rec.state = v.ctl.signal.aborted ? "aborted" : "failed";
      if (rec.state === "failed") v.failed++;
    }
    return rec;
  })();
  return rec.wait;
}
async function loadAll() {
  const v = V, gen = v && v.gen;
  if (!v || !v.times.length) { setStatus("لا صور في هذه المدة."); return; }
  const live = () => V === v && v.gen === gen;
  // the picture on screen first, then outwards from it
  const order = v.times.map((t, i) => [Math.abs(i - v.idx), t]).sort((a, b) => a[0] - b[0]).map(x => x[1]).filter(t => !v.pics.has(t));
  let done = 0;
  const total = order.length;
  const run = async () => {
    while (order.length && live()) {
      const t = order.shift();
      await loadOne(v, t);
      done++;
      if (!live()) return;
      if (total) setStatus(`تُحمّل الصور… ${done} من ${total}`);
      if (t === v.times[v.idx] || done % 4 === 0) { refreshSpeck(); paint(); }
    }
  };
  await Promise.all([run(), run(), run(), run()]);
  if (!live()) return;
  markRepeats(v);
  refreshSpeck(true);
  paint();
  const ok = v.times.filter(t => (v.pics.get(t) || {}).state === "ok").length;
  setStatus(ok ? `${ok} صورة من ${v.times.length} في هذه المدة.` + (v.failed ? " بعض الصور لم تصل؛ اضغط «اذهب» لإعادة المحاولة." : "")
    : "خادم الصور الأوروبي لا يستجيب الآن، أو لا صور لهذا الوقت. اضغط «اذهب» بعد قليل.");
}
// a picture the same as the one before it is another moment's copy, never a picture of its own
function markRepeats(v) {
  let prev = null;
  for (const t of v.times) {
    const p = v.pics.get(t);
    if (!p || p.state !== "ok") continue;
    if (prev && prev.red.length === p.red.length && prev.red.every((x, k) => x === p.red[k])) { p.state = "repeat"; continue; }
    prev = p;
  }
}
const usable = v => v.times.map((t, i) => ({t, i, p: v.pics.get(t)})).filter(x => x.p && x.p.state === "ok");
function refreshSpeck(force) {
  const v = V;
  const ok = usable(v);
  if (!ok.length) return;
  if (!force && v.speck && v.speck.n === ok.length) return;
  const sp = findSpeck(ok.map(x => ({t: x.t, red: x.p.red})), v.box, {first: v.first, place: v.place});
  sp.n = ok.length;
  sp.idx = ok.map(x => x.i);
  v.speck = sp;
  v.scale = rangeScale(v);
  v.still = null;
}
// as on the alert's video: dark up to the first picture's usual brightness, the speck's own top at the
// top, both read from the pictures of the video as chosen (from «يبدأ» to «ينتهي»)
function rangeScale(v) {
  const ok = usable(v).filter(x => x.i >= v.a && x.i <= v.b);
  const pics = ok.length ? ok : usable(v);
  if (!pics.length) return null;
  const top = v.speck ? speckTop(v.speck.mask, pics.map(x => x.p.red)) : 0;
  return scaleOf(pics[0].p.red, top, v.look);
}
function circleOf(v) {
  if (v.circle.mode === "shape") return {gx: v.box.nx / 2 - 0.5, gy: v.box.ny / 2 - 0.5};     // the drawn shape's centre
  if (v.circle.mode === "manual" && v.circle.gx != null) return {gx: v.circle.gx, gy: v.circle.gy, crop: v.circle.crop};
  if (v.speck) return {gx: v.speck.gx, gy: v.speck.gy};
  return {gx: v.box.nx / 2 - 0.5, gy: v.box.ny / 2 - 0.5};
}

/* ---------- drawing the channel's frame ---------- */
const assets = {mark: null, logo: null, overlay: null, cell: null, fonts: null};
const patterns = new WeakMap();
function loadImage(src) {
  return new Promise(res => { const img = new Image(); img.onload = () => res(img); img.onerror = () => res(null); img.src = src; });
}
async function ready() {
  if (!assets.fonts) {
    assets.fonts = Promise.all([document.fonts && Promise.all(['700 34px "Chakra Petch"', '500 34px "Chakra Petch"',
      '700 46px "Noto Kufi Arabic"', '600 27px "IBM Plex Sans Arabic"'].map(f => document.fonts.load(f).catch(() => null))),
      loadImage("brand-mark.svg").then(i => { assets.mark = i; }), loadImage("brand-logo.png").then(i => { assets.logo = i; })]);
  }
  await assets.fonts;
}
function overlay() {          // fine scan lines and a soft dark edge, the look of a monitor (very light)
  if (assets.overlay) return assets.overlay;
  const c = document.createElement("canvas");
  c.width = PW; c.height = PH;
  const g = c.getContext("2d");
  g.fillStyle = "rgba(0,0,0,0.07)";
  for (let y = 0; y < PH; y += 4) g.fillRect(0, y, PW, 1);
  g.save();
  g.translate(PW / 2, PH / 2); g.scale(PW / 2, PH / 2);
  const grad = g.createRadialGradient(0, 0, 0, 0, 0, Math.SQRT2);
  [[0, 0], [0.525, 0], [0.636, 0.12], [0.707, 0.21], [0.778, 0.31], [0.849, 0.42], [0.874, 0.47], [1, 0.47]]
    .forEach(([o, a]) => grad.addColorStop(o, `rgba(0,0,0,${a})`));
  g.fillStyle = grad; g.fillRect(-1, -1, 2, 2);
  g.restore();
  return (assets.overlay = c);
}
function logoPattern(g) {     // the channel's logo in staggered rows (drawn faint, on a slant, drifting)
  if (!assets.logo) return null;
  if (!assets.cell) {
    const w = 150, h = Math.max(1, Math.round(assets.logo.height * w / assets.logo.width)), sx = w + 130, sy = h + 120;
    const c = document.createElement("canvas");
    c.width = sx; c.height = 2 * sy;
    const cg = c.getContext("2d");
    cg.drawImage(assets.logo, 0, 0, w, h);
    cg.drawImage(assets.logo, sx / 2, sy, w, h);
    cg.drawImage(assets.logo, sx / 2 - sx, sy, w, h);
    assets.cell = {c, period: sx};
  }
  if (!patterns.has(g)) patterns.set(g, {pattern: g.createPattern(assets.cell.c, "repeat"), period: assets.cell.period});
  return patterns.get(g);
}
// the heat panel of one picture at the current crop and colours (kept: the video draws it 12 times)
function heatPanel(v, i, crop) {
  const s = v.scale || {lo: 0, hi: 4, top: 10};
  const t = v.times[i], key = `${t}|${crop.c0},${crop.r0},${crop.cw},${crop.ch}|${s.lo},${s.hi},${s.top}`;
  if (v.panelCache.has(key)) return v.panelCache.get(key);
  const p = v.pics.get(t);
  const small = document.createElement("canvas");
  small.width = crop.cw; small.height = crop.ch;
  const sg = small.getContext("2d"), img = sg.createImageData(crop.cw, crop.ch);
  for (let r = 0; r < crop.ch; r++) for (let c = 0; c < crop.cw; c++) {
    const val = p && p.red ? p.red[(crop.r0 + r) * v.box.nx + crop.c0 + c] : 0, k = shade(val, s) * 3, o = (r * crop.cw + c) * 4;
    img.data[o] = COLORS[k]; img.data[o + 1] = COLORS[k + 1]; img.data[o + 2] = COLORS[k + 2]; img.data[o + 3] = 255;
  }
  sg.putImageData(img, 0, 0);
  if (v.panelCache.size > 160) v.panelCache.clear();
  v.panelCache.set(key, small);
  return small;
}
function drawPanels(g, v, i, crop) {
  const p = v.pics.get(v.times[i]);
  g.imageSmoothingEnabled = false;                   // the satellite's own pixels, not smeared
  g.fillStyle = rgba(BG); g.fillRect(LX, PY, PW, PH); g.fillRect(RX, PY, PW, PH);
  if (p && p.state === "ok") g.drawImage(heatPanel(v, i, crop), LX, PY, PW, PH);
  if (p && p.look) g.drawImage(p.look, crop.c0, crop.r0, crop.cw, crop.ch, RX, PY, PW, PH);
  else { g.fillStyle = "rgb(12,16,28)"; g.fillRect(RX, PY, PW, PH); }
  g.imageSmoothingEnabled = true;
}
function spaced(g, x, y, text, font, color, track) {
  g.font = font; g.fillStyle = color; g.textAlign = "left"; g.textBaseline = "alphabetic"; g.direction = "ltr";
  for (const ch of text) { g.fillText(ch, x, y); x += g.measureText(ch).width + track; }
  return x - track;
}
function arText(g, text, x, y, font, color, align = "center", base = "middle") {
  g.font = font; g.fillStyle = color; g.textAlign = align; g.textBaseline = base; g.direction = "rtl";
  g.fillText(text, x, y);
  g.direction = "ltr";
}
function arWidth(g, text, font) { g.font = font; g.direction = "rtl"; const w = g.measureText(text).width; g.direction = "ltr"; return w; }
function bracket(g, x0, y0, x1, y1) {
  g.strokeStyle = rgba(CYAN, 0.9); g.lineWidth = 3; g.lineCap = "butt";
  for (const [x, y, sx, sy] of [[x0, y0, 1, 1], [x1, y0, -1, 1], [x0, y1, 1, -1], [x1, y1, -1, -1]]) {
    g.beginPath(); g.moveTo(x + sx * 44, y); g.lineTo(x, y); g.lineTo(x, y + sy * 44); g.stroke();
  }
}
function roundRect(g, x, y, w, h, r) {
  g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
}
// everything around the pictures that does not move: drawn once for a video
function staticLayer(v, title) {
  const c = document.createElement("canvas");
  c.width = FW; c.height = FH;
  const g = c.getContext("2d");
  g.fillStyle = rgba(BG); g.fillRect(0, 0, FW, TOP_H);
  g.fillStyle = rgba(CYAN, 70 / 255); g.fillRect(0, TOP_H - 2, FW, 2);
  // the brand: the mark (drawn by the frame, with its light), then the name in two tones
  const emX = 34, emS = 64, base = TOP_H / 2 + 12;
  let x = spaced(g, emX + emS + 20, base, "ALFAQAAR", `700 34px ${LAT}`, rgba(WHITE), 3);
  g.strokeStyle = rgba(CYAN, 170 / 255); g.lineWidth = 2;
  g.beginPath(); g.moveTo(x + 14, TOP_H / 2 - 15); g.lineTo(x + 14, TOP_H / 2 + 15); g.stroke();
  x = spaced(g, x + 28, base, "FIRMS", `500 34px ${LAT}`, rgba(CYAN), 3);
  const brandEnd = x;
  g.font = `700 56px ${MONO}`;
  const clockW = g.measureText("00:00").width;
  const rightStart = FW - 40 - clockW - 16 - arWidth(g, ZONE, `500 27px ${AR}`);
  const room = 2 * Math.min(FW / 2 - brandEnd - 40, rightStart - FW / 2 - 40);
  const fit = fitTitle(title, (t, size) => arWidth(g, t, `700 ${size}px ${KUFI}`), room);
  if (/^[\d\s.,°+-]+$/.test(fit.text)) {          // a place without a name: its coordinates, read left to right
    g.font = `700 ${fit.size}px ${MONO}`; g.fillStyle = rgba(WHITE); g.textAlign = "center"; g.textBaseline = "middle"; g.direction = "ltr";
    g.fillText(fit.text, FW / 2, 50);
  } else arText(g, fit.text, FW / 2, 50, `700 ${fit.size}px ${KUFI}`, rgba(WHITE));
  const sub = String(v.sub || "").trim();
  if (sub && !fit.text.includes(sub)) arText(g, sub, FW / 2, 100, `500 27px ${AR}`, rgba(DIM));
  const ov = overlay();
  for (const [x0, label] of [[LX, "حراري"], [RX, "مرئي"]]) {
    g.drawImage(ov, x0, PY);
    bracket(g, x0 + 8, PY + 8, x0 + PW - 8, PY + PH - 8);
    const lw = arWidth(g, label, `500 26px ${AR}`);
    g.fillStyle = "rgba(0,0,0,0.63)"; roundRect(g, x0 + 26, PY + 26, lw + 32, 44, 8); g.fill();
    arText(g, label, x0 + 42 + lw / 2, PY + 48, `500 26px ${AR}`, rgba(WHITE));
  }
  const fy = FH - FOOT_H;
  g.fillStyle = rgba(BG); g.fillRect(0, fy, FW, FOOT_H);
  g.fillStyle = rgba(CYAN, 70 / 255); g.fillRect(0, fy, FW, 2);
  g.font = `700 30px ${MONO}`; g.fillStyle = rgba(WHITE); g.textAlign = "left"; g.textBaseline = "middle"; g.direction = "ltr";
  g.fillText(`${v.lat.toFixed(4)}°N  ${v.lon.toFixed(4)}°E`, 40, fy + 58);
  g.font = `400 18px ${MONO}`; g.fillStyle = "rgb(92,104,120)";
  g.fillText("© EUMETSAT", 40, fy + 104);
  if (v.verdict === "مؤكد") {            // only a confirmed fire carries a verdict, as on the alert's video
    const vw = arWidth(g, v.verdict, `700 32px ${KUFI}`) + 56;
    g.fillStyle = rgba(SURE, 245 / 255); roundRect(g, FW - 40 - vw, fy + 40, vw, 60, 12); g.fill();
    arText(g, v.verdict, FW - 40 - vw / 2, fy + 70, `700 32px ${KUFI}`, "rgb(12,12,14)");
  }
  return c;
}
function reticle(g, cx, cy, r) {
  g.lineWidth = 6; g.strokeStyle = "rgba(0,0,0,0.59)";
  g.beginPath(); g.arc(cx, cy, r + 2, 0, 2 * Math.PI); g.stroke();
  g.lineWidth = 3; g.strokeStyle = rgba(CYAN);
  g.beginPath(); g.arc(cx, cy, r, 0, 2 * Math.PI); g.stroke();
  for (let a = 0; a < 360; a += 90) {
    const c = Math.cos(a * Math.PI / 180), s = Math.sin(a * Math.PI / 180);
    g.beginPath(); g.moveTo(cx + c * (r + 6), cy + s * (r + 6)); g.lineTo(cx + c * (r + 18), cy + s * (r + 18)); g.stroke();
  }
}
function dashedRing(g, cx, cy, r, angle) {
  g.lineWidth = 2; g.strokeStyle = rgba(CYAN, 150 / 255);
  for (let i = 0; i < 24; i++) {
    const a0 = (angle + i * 15) * Math.PI / 180;
    g.beginPath(); g.arc(cx, cy, r, a0, a0 + 15 * 0.55 * Math.PI / 180); g.stroke();
  }
}
// one frame of the video (and the still on screen): picture i, frame number k
function drawFrame(g, v, look, f, k) {
  const i = f.pic, crop = look.crop, t = v.times[i];
  g.fillStyle = rgba(BG); g.fillRect(0, 0, FW, FH);
  if (f.reveal != null && f.prev != null && f.prev >= 0) {        // the fire appears: a circle opens on the new picture
    drawPanels(g, v, f.prev, crop);
    const rr = Math.hypot(PW, PH) * smooth(f.reveal);
    g.save();
    g.beginPath();
    for (const x0 of [LX, RX]) { g.moveTo(x0 + crop.tx + rr, PY + crop.ty); g.arc(x0 + crop.tx, PY + crop.ty, rr, 0, 2 * Math.PI); }
    g.clip();
    drawPanels(g, v, i, crop);
    g.restore();
  } else drawPanels(g, v, i, crop);
  g.save();                                                      // only the two pictures carry the logo and the rings
  g.beginPath(); g.rect(LX, PY, PW, PH); g.rect(RX, PY, PW, PH); g.clip();
  const pat = logoPattern(g);
  if (pat && pat.pattern) {
    const s = ((k * 2) % pat.period) - pat.period / 2, a = 22 * Math.PI / 180;
    g.globalAlpha = 0.05;
    g.translate(FW / 2 + s * Math.cos(a), FH / 2 + s * Math.sin(a));
    g.rotate(a);
    g.fillStyle = pat.pattern; g.fillRect(-FW * 1.5, -FH * 1.5, FW * 3, FH * 3);
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalAlpha = 1;
  }
  g.restore();
  g.drawImage(look.layer, 0, 0);
  // the brand's light breathes behind its mark
  const live = 0.5 + 0.5 * Math.sin(2 * Math.PI * k / (FPS * 1.6));
  const gl = g.createRadialGradient(66, 64, 0, 66, 64, 40);
  gl.addColorStop(0, `rgba(255,110,30,${0.18 + 0.42 * live})`); gl.addColorStop(1, "rgba(255,110,30,0)");
  g.fillStyle = gl; g.fillRect(20, 18, 92, 92);
  if (assets.mark) g.drawImage(assets.mark, 34, 32, 64, 64);
  // the rings: on both pictures, at the circle
  let r = Math.round(50 * Math.pow(Math.min(v.zoom, 3), 0.7));
  const vcol = v.verdict === "مؤكد" ? SURE : HOT;
  const fireOn = look.fireFrom == null || i >= look.fireFrom;
  g.save();
  g.beginPath(); g.rect(LX, PY, PW, PH); g.rect(RX, PY, PW, PH); g.clip();
  const drawn = v.circle.mode === "shape" && v.shape ? shapeOnPanel(v.shape, v.box, crop) : null;
  if (drawn) {                                                   // the shape drawn on the map, in red, on both pictures
    for (const x0 of [LX, RX]) {
      const cx = x0 + drawn.cx, cy = PY + drawn.cy;
      for (const [w, col] of [[8, "rgba(0,0,0,0.55)"], [4, rgba(SURE)]]) {
        g.lineWidth = w; g.strokeStyle = col; g.beginPath();
        if (drawn.kind === "square") g.rect(cx - drawn.hw, cy - drawn.hh, 2 * drawn.hw, 2 * drawn.hh);
        else g.arc(cx, cy, drawn.r, 0, 2 * Math.PI);
        g.stroke();
      }
    }
    r = drawn.kind === "square" ? Math.hypot(drawn.hw, drawn.hh) * 0.75 : drawn.r;
    callout(g, v, look, f, k, r);
    g.restore();
  }
  for (const x0 of drawn ? [] : [LX, RX]) {
    const cx = x0 + crop.tx, cy = PY + crop.ty;
    reticle(g, cx, cy, r);
    dashedRing(g, cx, cy, r + 26, (k * 1.5) % 360);
    if (fireOn && f.reveal == null && !f.still) {               // a radar ping from the fire, about every 1.6 s
      const ph = (k % Math.round(FPS * 1.6)) / (FPS * 1.6), rr = r + 10 + ph * 120;
      g.lineWidth = 3; g.strokeStyle = rgba(vcol, 0.78 * (1 - ph));
      g.beginPath(); g.arc(cx, cy, rr, 0, 2 * Math.PI); g.stroke();
    }
    if (f.reveal != null) {                                      // the edge of the opening circle
      const rr = Math.hypot(PW, PH) * smooth(f.reveal), fade = Math.pow(1 - smooth(f.reveal), 0.5);
      g.lineWidth = 12; g.strokeStyle = rgba(CYAN, Math.max(30, fade * 85) / 255);
      g.beginPath(); g.arc(cx, cy, rr, 0, 2 * Math.PI); g.stroke();
      g.lineWidth = 3; g.strokeStyle = rgba(WHITE, Math.max(40, fade * 255) / 255);
      g.beginPath(); g.arc(cx, cy, rr, 0, 2 * Math.PI); g.stroke();
    }
  }
  if (!drawn) { callout(g, v, look, f, k, r); g.restore(); }
  // the clock and the time line
  g.font = `700 56px ${MONO}`; g.fillStyle = rgba(WHITE); g.textAlign = "right"; g.textBaseline = "middle"; g.direction = "ltr";
  const clock = clockOf(t);
  g.fillText(clock, FW - 40, TOP_H / 2 + 2);
  const cw = g.measureText(clock).width;
  arText(g, ZONE, FW - 40 - cw - 16, TOP_H / 2 + 6, `500 27px ${AR}`, rgba(DIM), "right");
  const fy = FH - FOOT_H, x0 = 720, x1 = FW - 720, y = fy + 84;
  const t0 = look.t0, span = Math.max(1, look.t1 - look.t0);
  const X = tt => x0 + (x1 - x0) * Math.min(1, Math.max(0, (tt - t0) / span));
  g.fillStyle = rgba(DIM, 100 / 255); roundRect(g, x0, y - 4, x1 - x0, 8, 4); g.fill();
  const px = X(t);
  g.fillStyle = rgba(CYAN); roundRect(g, x0, y - 4, Math.max(8, px - x0), 8, 4); g.fill();
  g.beginPath(); g.arc(px, y, 11, 0, 2 * Math.PI); g.fillStyle = rgba(CYAN); g.fill();
  g.lineWidth = 3; g.strokeStyle = rgba(BG); g.stroke();
  if (v.first != null && Number.isFinite(v.first) && v.first >= t0 && v.first <= look.t1) {
    const fx = X(v.first);
    g.fillStyle = rgba(vcol); g.fillRect(fx - 2, y - 20, 4, 34);
    arText(g, `أول رصد ${clockOf(v.first)}`, fx, y - 26, `700 30px ${KUFI}`, rgba(vcol), "center", "bottom");
  }
}
// a short line from the circle to the fire's measured strength (heat picture only), as on the alert's video
function callout(g, v, look, f, k, r) {
  if (!look.mw) return;
  let val = look.mw.shown[f.pic], caption = null;
  if (f.hold && look.peak != null) { val = look.peak; caption = "أعلى شدة"; }
  if (val == null) { look.since = null; return; }
  if (look.since == null || k < look.since) look.since = k;
  const grow = f.still ? 1 : smooth((k - look.since + 1) / (FPS * 0.45));     // it draws itself in on the video
  const cx = LX + look.crop.tx, cy = PY + look.crop.ty;
  const sx = look.crop.tx > PW * 0.62 ? -1 : 1, sy = look.crop.ty < PH * 0.30 ? 1 : -1;
  const text = mwText(val);
  g.font = `700 32px ${LAT}`;
  const tw = Math.max(g.measureText(text).width, caption ? arWidth(g, caption, `500 26px ${AR}`) : 0);
  const rr = r + 12, p0 = [cx + sx * rr * 0.7071, cy + sy * rr * 0.7071], p1 = [p0[0] + sx * 46, p0[1] + sy * 46], p2 = [p1[0] + sx * (tw + 30), p1[1]];
  const seg1 = Math.min(1, grow * 2), seg2 = Math.max(0, grow * 2 - 1);
  const line = (a, b) => {
    for (const [w, col] of [[6, "rgba(0,0,0,0.59)"], [3, rgba(CYAN)]]) { g.lineWidth = w; g.strokeStyle = col; g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke(); }
  };
  line(p0, [p0[0] + (p1[0] - p0[0]) * seg1, p0[1] + (p1[1] - p0[1]) * seg1]);
  if (seg2 > 0) {
    const q2 = [p1[0] + (p2[0] - p1[0]) * seg2, p1[1]];
    line(p1, q2);
    g.beginPath(); g.arc(q2[0], q2[1], 5, 0, 2 * Math.PI); g.fillStyle = rgba(CYAN); g.fill();
  }
  if (grow >= 0.999) {
    const left = (p1[0] + p2[0]) / 2 - tw / 2, ty = sy < 0 ? p1[1] - 24 : p1[1] + 26;
    g.font = `700 32px ${LAT}`; g.textAlign = "left"; g.textBaseline = "middle"; g.direction = "ltr";
    g.fillStyle = "rgba(0,0,0,0.78)"; g.fillText(text, left + 2, ty + 2);
    g.fillStyle = rgba(WHITE); g.fillText(text, left, ty);
    if (caption) arText(g, caption, (p1[0] + p2[0]) / 2, sy < 0 ? p1[1] + 26 : p1[1] - 24, `500 26px ${AR}`, rgba(CYAN));
  }
}
// what a video (or the still) needs: the crop, the drawn surroundings, the times, the strengths
// the view: centred on the circle; a circle put by hand moves over the view kept as it was
function viewOf(v) {
  const c = circleOf(v);
  if (!c.crop) return cropOf(c.gx, c.gy, v.box, v.zoom);
  return {...c.crop, tx: (c.gx + 0.5 - c.crop.c0) / c.crop.cw * PW, ty: (c.gy + 0.5 - c.crop.r0) / c.crop.ch * PH};
}
function lookOf(v, title, a = 0, b = v.times.length - 1) {
  const crop = viewOf(v);
  const t0 = v.times[a], t1 = v.times[b];
  const mw = v.series ? readingsAt(v.times, v.series) : null;
  let peak = null;
  if (mw) {
    const vals = mw.measured.slice(a, b + 1).filter(x => x != null);
    const lastShown = mw.shown[b];
    if (vals.length) { const top = Math.max(...vals); peak = lastShown == null || top > lastShown + 0.05 ? top : null; }
  }
  const fireFrom = v.speck && v.speck.fireIdx != null && v.circle.mode === "auto" ? v.speck.idx[v.speck.fireIdx] : null;
  return {crop, layer: staticLayer(v, title), t0, t1, mw, peak, since: null, fireFrom};
}
async function paint() {
  const v = V;
  if (!v) return;
  const i = v.idx, t = v.times[i];
  const clock = el("#thClock"), day = el("#thDay"), miss = el("#thMiss"), range = el("#thRange");
  if (t != null) { clock.textContent = clockOf(t); day.textContent = dayOf(t); }
  if (range) range.value = String(i);
  const p = t != null ? v.pics.get(t) : null;
  miss.hidden = !(p && (p.state === "missing" || p.state === "failed" || p.state === "repeat"));
  miss.textContent = !p ? "" : p.state === "failed" ? "لم تصل الصورة" : p.state === "repeat" ? "الخادم أعاد الصورة السابقة نفسها" : "لا صورة لهذا الوقت";
  renderSpan();
  await ready();
  if (V !== v) return;
  const g = el("#thStage").getContext("2d");
  if (!v.still || v.still.title !== v.title || v.still.zoom !== v.zoom || v.still.key !== circleKey(v)) {
    v.still = {title: v.title, zoom: v.zoom, key: circleKey(v), look: lookOf(v, v.title)};
  }
  v.still.look.since = null;
  drawFrame(g, v, v.still.look, {pic: i, hold: false, reveal: null, still: true}, 30);
  const veil = el("#thVeil");
  if (veil) {
    veil.hidden = !!(p && p.state === "ok");
    veil.textContent = !p || p.state === "loading" ? "تُحمّل الصورة…" : p.state === "ok" ? "" : p.state === "failed" ? "لم تصل الصورة"
      : p.state === "repeat" ? "لا صورة جديدة لهذا الوقت: الخادم أعاد الصورة السابقة نفسها" : "لا صورة لهذا الوقت";
  }
}
const circleKey = v => { const c = viewOf(v); return `${Math.round(c.tx)},${Math.round(c.ty)},${c.c0},${c.r0},${v.circle.mode}`; };
function renderSpan() {
  const v = V, s = el("#thSpan"), r = el("#thRange");
  if (!v || !s || !v.times.length) return;
  const n = v.times.slice(v.a, v.b + 1).filter(t => (v.pics.get(t) || {}).state === "ok").length;
  s.textContent = `${clockOf(v.times[v.a])} ← ${clockOf(v.times[v.b])} · ${n} صورة`;
  if (r && v.times.length > 1) {
    const L = v.a / (v.times.length - 1) * 100, R = v.b / (v.times.length - 1) * 100;
    r.style.setProperty("--ra", L + "%"); r.style.setProperty("--rb", R + "%");
  }
}

/* ---------- the controls ---------- */
function onSheetClick(e) {
  const b = e.target.closest("[data-act]");
  if (!b || !V) return;
  const v = V, act = b.dataset.act;
  if (act === "back") { TH.back(); return; }
  if (act === "prev") { stopPlay(); v.idx = Math.max(0, v.idx - 1); paint(); }
  else if (act === "next") { stopPlay(); v.idx = Math.min(v.times.length - 1, v.idx + 1); paint(); }
  else if (act === "play") { if (v.playing) stopPlay(); else startPlay(); }
  else if (act === "earlier" || act === "later") {      // an hour more on that side (12 hours at most in hand)
    stopPlay();
    const t0 = v.times[0], t1 = v.times[v.times.length - 1], cur = v.times[v.idx], most = (MAX_PICS - 1) * STEP;
    if (act === "earlier") { const f = t0 - HOUR; setWindow(f, Math.min(t1, f + most), cur); }
    else {
      const end = latestTime(Date.now());
      if (t1 >= end) { say("هذه أحدث صورة متاحة الآن"); return; }
      const to = Math.min(t1 + HOUR, end);
      setWindow(Math.max(t0, to - most), to, cur);
    }
  } else if (act === "from") { v.a = v.idx; if (v.b < v.a) v.b = v.times.length - 1; v.scale = rangeScale(v); paint(); }
  else if (act === "to") { v.b = v.idx; if (v.a > v.b) v.a = 0; v.scale = rangeScale(v); paint(); }
  else if (act === "auto" || act === "manual" || act === "shape") {
    v.circle.mode = act;
    if (act !== "manual") { v.circle.gx = v.circle.gy = null; v.circle.crop = null; }
    for (const x of sheet().querySelectorAll('[data-act="auto"],[data-act="manual"],[data-act="shape"]')) x.setAttribute("aria-pressed", String(x.dataset.act === act));
    el("#thHint").textContent = act === "shape" ? shapeText(v.shape) + "، بالأحمر في الصورتين والفيديو"
      : act === "auto" ? "توضع على البقعة التي ارتفعت حرارتها قرب الموقع" : "اضغط على أي من الصورتين لوضع الدائرة";
    v.panelCache.clear(); paint();
  } else if (act === "zoom") {
    v.zoom = b.dataset.z === "fit" ? v.fit.zoom : +b.dataset.z;
    v.circle.crop = null;                 // a new zoom is centred on the circle again
    for (const x of sheet().querySelectorAll('[data-act="zoom"]')) x.setAttribute("aria-pressed", String(x.dataset.z === b.dataset.z));
    v.panelCache.clear(); paint();
  } else if (act === "look") {
    v.look = b.dataset.look;
    for (const x of sheet().querySelectorAll('[data-act="look"]')) x.setAttribute("aria-pressed", String(x.dataset.look === v.look));
    v.scale = rangeScale(v); paint();
  } else if (act === "film") takeFilm();
  else if (act === "path") takePathFilm();
}
function onSheetSubmit(e) {
  if (!V || !e.target || e.target.id !== "thAtForm") return;
  e.preventDefault();
  const t = timeOfLocal((el("#thAt") || {}).value);
  if (t == null) { say("اختر التاريخ والوقت"); return; }
  const v = V, end = latestTime(Date.now()), at = Math.min(floorStep(t), end);
  if (t > end + STEP) say("أحدث صورة متاحة الآن " + clockOf(end));
  const i = v.times.indexOf(at);
  stopPlay();
  const retry = () => { for (const [tt, p] of v.pics) if (p.state === "failed" || p.state === "aborted") v.pics.delete(tt); v.failed = 0; };
  if (i >= 0) {                      // a time inside the window: go to it, and ask again for the pictures that did not arrive
    v.idx = i;
    if (v.failed) { retry(); v.gen = (v.gen || 0) + 1; loadAll(); }
    paint();
    return;
  }
  retry();                           // else a new window around it
  setWindow(at - 90 * MIN, Math.min(at + 90 * MIN, end), at);
}
function onStageTap(e) {
  const v = V;
  if (!v || v.circle.mode !== "manual") return;
  const rect = e.currentTarget.getBoundingClientRect();
  const fx = (e.clientX - rect.left) / rect.width * FW, fy = (e.clientY - rect.top) / rect.height * FH;
  const x0 = fx >= RX && fx < RX + PW ? RX : fx >= LX && fx < LX + PW ? LX : null;
  if (x0 == null || fy < PY || fy >= PY + PH) return;
  const crop = viewOf(v);
  const at = gridOfTap(fx - x0, fy - PY, crop);
  v.circle.gx = Math.min(v.box.nx - 1, Math.max(0, at.gx));
  v.circle.gy = Math.min(v.box.ny - 1, Math.max(0, at.gy));
  v.circle.crop = {c0: crop.c0, r0: crop.r0, cw: crop.cw, ch: crop.ch};
  paint();
}
function startPlay() {
  const v = V;
  if (!v) return;
  if (v.idx < v.a || v.idx >= v.b) v.idx = v.a;
  v.playing = setInterval(() => {
    if (V !== v) return;
    v.idx = v.idx >= v.b ? v.a : v.idx + 1;
    paint();
  }, 500);
  const b = sheet().querySelector('[data-act="play"]');
  if (b) { b.innerHTML = ICON.pause; b.setAttribute("aria-label", "إيقاف"); }
}
function stopPlay() {
  const v = V;
  if (!v || !v.playing) return;
  clearInterval(v.playing); v.playing = null;
  const b = sheet() && sheet().querySelector('[data-act="play"]');
  if (b) { b.innerHTML = ICON.play; b.setAttribute("aria-label", "تشغيل"); }
}

/* ---------- the video ---------- */
function filmType() {
  if (typeof MediaRecorder !== "function") return null;
  const kinds = ["video/mp4;codecs=avc1.42E01E", "video/mp4", "video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"];
  return kinds.find(k => { try { return MediaRecorder.isTypeSupported(k); } catch (e) { return false; } }) || null;
}
let filmUrl = null;              // the last video's address, let go when another is made or the box closes
function closeShot() {
  const box = el("#shot");
  if (box) { box.hidden = true; box.innerHTML = ""; delete box.dataset.th; }
  if (filmUrl) { URL.revokeObjectURL(filmUrl); filmUrl = null; }
}
const button = (id, text, primary) => `<button class="btn${primary ? " primary" : ""}" type="button" id="${id}">${text}</button>`;
// The box of the video (#shot) is the page's: Escape and the phone's «رجوع» hide it (index.html), and
// whatever this video was doing stops then: the wait, the name form, the recording.
async function takeFilm() {
  const v = V, box = el("#shot"), type = filmType();
  if (!box) return;
  stopPlay();
  if (filmUrl) { URL.revokeObjectURL(filmUrl); filmUrl = null; }
  box.dataset.th = "1";
  const gone = () => V !== v || box.hidden || box.dataset.th !== "1";
  const say2 = html => { box.innerHTML = html; box.hidden = false; };
  if (!type || !document.createElement("canvas").captureStream) {
    say2(`<p>هذا المتصفح لا يسجّل الفيديو.</p><div class="actions">${button("thShotClose", "إغلاق")}</div>`);
    el("#thShotClose").onclick = closeShot;
    return;
  }
  // every picture of the video must be in hand first (a picture being read is waited for)
  const want = v.times.slice(v.a, v.b + 1);
  if (want.some(t => !v.pics.has(t) || v.pics.get(t).state === "loading")) {
    say2(`<p role="status">تنتظر الصور حتى تكتمل…</p><div class="actions">${button("thShotClose", "إلغاء")}</div>`);
    el("#thShotClose").onclick = closeShot;
    await Promise.all(want.map(t => loadOne(v, t)));
    if (gone()) { if (V !== v) closeShot(); return; }
    markRepeats(v); refreshSpeck(true);
  }
  const keep = [];
  for (let i = v.a; i <= v.b; i++) if ((v.pics.get(v.times[i]) || {}).state === "ok") keep.push(i);
  if (keep.length < 2) {
    say2(`<p>الفيديو يحتاج صورتين على الأقل في المدة المختارة.</p><div class="actions">${button("thShotClose", "إغلاق")}</div>`);
    el("#thShotClose").onclick = closeShot;
    return;
  }
  const named = await new Promise(res => {          // the name at the top of the video, as the owner writes it
    say2(`<form class="th-filmname" id="thFilmName"><label for="thFilmTitle">النص أعلى الفيديو</label>
      <input id="thFilmTitle" type="text" maxlength="90" autocomplete="off" value="${esc(v.title)}">
      <label for="thFilmSub">السطر الثاني (البلد)</label>
      <input id="thFilmSub" type="text" maxlength="60" autocomplete="off" value="${esc(v.sub || "")}">
      <div class="actions">${button("thFilmGo", "سجّل الفيديو", true)}${button("thShotClose", "إلغاء")}</div></form>`);
    const input = el("#thFilmTitle");
    if (input && input.focus) input.focus();
    const watch = setInterval(() => { if (gone()) { clearInterval(watch); res(false); } }, 250);
    const done = ok => { clearInterval(watch); res(ok); };
    el("#thFilmGo").onclick = () => done(true);
    el("#thFilmName").addEventListener("submit", e => { e.preventDefault(); done(true); });
    el("#thShotClose").onclick = () => done(false);
  });
  if (!named || gone()) { closeShot(); return; }
  v.title = String(el("#thFilmTitle").value || "").trim() || v.title;
  v.sub = String(el("#thFilmSub").value || "").trim();
  await ready();
  if (gone()) { closeShot(); return; }
  say2(`<canvas id="thFilmCanvas" width="${FW}" height="${FH}" aria-label="الفيديو أثناء التسجيل"></canvas>
    <p id="thFilmStatus" role="status">جارٍ تسجيل الفيديو… أبقِ الشاشة مفتوحة.</p><div class="actions">${button("thShotClose", "إلغاء")}</div>`);
  let cancel = false;
  el("#thShotClose").onclick = () => { cancel = true; closeShot(); };
  let out = {blob: null, away: false};
  try {
    out = await record(v, keep, el("#thFilmCanvas"), type, share => {
      const st = el("#thFilmStatus"); if (st) st.textContent = `جارٍ تسجيل الفيديو… ${Math.round(share * 100)}% · أبقِ الشاشة مفتوحة.`;
    }, () => cancel || gone());
  } catch (e) { out = {blob: null, away: false}; }
  if (cancel || gone()) { closeShot(); return; }
  if (!out.blob) {
    say2(`<p>${out.away ? "توقف التسجيل لأن التطبيق خرج من الشاشة. أعد التسجيل وأبقِ الشاشة مفتوحة حتى ينتهي."
      : "تعذّر تسجيل الفيديو. حاول مرة أخرى."}</p><div class="actions">${button("thShotClose", "إغلاق")}</div>`);
    el("#thShotClose").onclick = closeShot;
    return;
  }
  const blob = out.blob, ext = blob.type.includes("mp4") ? "mp4" : "webm";
  const name = `ALFAQAAR-thermal-${v.lat.toFixed(3)}_${v.lon.toFixed(3)}-${stampOf(v.times[keep[keep.length - 1]])}.${ext}`;
  const file = typeof File === "function" ? new File([blob], name, {type: blob.type}) : null;
  filmUrl = URL.createObjectURL(blob);
  const canShare = !!(file && navigator.canShare && navigator.canShare({files: [file]}));
  say2(`<video src="${filmUrl}" controls playsinline preload="metadata"></video>
    <div class="actions"><a class="btn primary" href="${filmUrl}" download="${esc(name)}">حفظ الفيديو</a>
    ${canShare ? button("thShare", "مشاركة") : ""}${button("thShotClose", "إغلاق")}</div>`);
  el("#thShotClose").onclick = closeShot;
  if (canShare) el("#thShare").onclick = () => navigator.share({files: [file]}).catch(() => {});
}
// The pictures `keep` (indices of v.times) drawn frame by frame and recorded at 24 frames a second, in
// real time. A page that leaves the screen stops its clock (a phone pauses it, a browser slows it to a
// tick a second), so pictures would be skipped: the recording stops then and says so ({away: true}).
async function record(v, keep, canvas, type, onProgress, cancelled) {
  const g = canvas.getContext("2d");
  // the video's own copy of the times: only its pictures, so the time line and the first sighting match
  const sub = {...v, times: keep.map(i => v.times[i])};
  const fire = v.speck && v.speck.fireIdx != null && v.circle.mode === "auto" ? v.speck.idx[v.speck.fireIdx] : null;
  const fireAt = fire == null ? null : keep.indexOf(fire);
  const look = lookOf(sub, v.title, 0, keep.length - 1);
  // the strengths at the video's own pictures, and the highest of its whole time for the held last one
  look.mw = v.series ? readingsAt(sub.times, v.series, fireAt != null && fireAt >= 0 ? fireAt : 0) : null;
  look.peak = look.mw ? holdPeak(look.mw.measured, look.mw.shown, readingsWithin(v.series, sub.times[0], sub.times[sub.times.length - 1])) : null;
  look.fireFrom = fireAt != null && fireAt >= 0 ? fireAt : null;
  const frames = filmFrames(keep.length, fireAt != null && fireAt > 0 ? fireAt : null);
  let away = !!document.hidden;
  const onVis = () => { if (document.hidden) away = true; };
  document.addEventListener("visibilitychange", onVis);
  const stop = () => away || cancelled();
  drawFrame(g, sub, look, frames[0], 0);
  const stream = canvas.captureStream(FPS), chunks = [];
  const recorder = new MediaRecorder(stream, {mimeType: type, videoBitsPerSecond: 12000000});
  recorder.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
  const stopped = new Promise((res, rej) => { recorder.onstop = res; recorder.onerror = () => rej(new Error("recorder")); });
  recorder.start(200);
  const started = performance.now();
  let last = -1;
  try {
    await new Promise(res => {
      const step = () => {
        if (stop()) return res();
        const k = Math.floor((performance.now() - started) / 1000 * FPS);
        if (k >= frames.length) return res();
        if (k !== last) { drawFrame(g, sub, look, frames[k], k); last = k; onProgress(k / frames.length); }
        setTimeout(step, 1000 / FPS / 2);
      };
      step();
    });
  } finally {
    document.removeEventListener("visibilitychange", onVis);
    if (recorder.state !== "inactive") recorder.stop();
    await stopped.catch(() => null);
    stream.getTracks().forEach(track => track.stop());
  }
  return {blob: stop() || !chunks.length ? null : new Blob(chunks, {type: type.split(";")[0]}), away};
}

/* ---------- «فيديو المسار»: a moving heat (a ship on fire) followed, in the owner's template of 14 Dec 2026 ---------- */
// The pictures of the video as chosen («يبدأ» … «ينتهي»); the heat followed from where the circle is on it,
// both ways (trackPath); the area of the path with room around it, the same on both panels: the heat
// with the coastline over it (Esri's grey map, whose sea and land are two flat greys) and the map
// (Esri's satellite picture). The place's name in English and in Arabic in the middle at the top and no
// distance line (the owner's words); the ship's photo, which the owner gives, cut to the card's shape,
// with its name at the head of the path on the map; the channel's mark in the middle, a little
// see-through. Nothing on the server: the pictures and the map are read here, as the rest of this
// section's.
const PATH_KEY = "firms-th-path", SHIP_KEY = "firms-th-ship";
const ESRI = "https://server.arcgisonline.com/ArcGIS/rest/services/";
const ORANGE = "#ff9a1f", PALE = "#ffd27a", FIRST_DOT = "#ff5a2a";
const saved = {
  get(k, d) { try { const x = localStorage.getItem(k); return x == null ? d : JSON.parse(x); } catch (e) { return d; } },
  set(k, x) { try { localStorage.setItem(k, JSON.stringify(x)); } catch (e) { /* kept for this visit only */ } },
};
let shipLook = null;            // {name, credit, photo: canvas | null}: the owner's ship, kept for the next film
// Where the path is taken up, in order of trust: a circle put by hand, on the picture on screen; the
// automatic circle, on the fire where it first rose; else (a square drawn around the whole path, or no
// circle on the heat) the strongest heat of the pictures, within the drawn shape
function pathAnchors(v, keep, pics) {
  const nearest = i => keep.reduce((b, x, k) => Math.abs(x - i) < Math.abs(keep[b] - i) ? k : b, 0);
  const out = [];
  if (v.circle.mode === "manual" && v.circle.gx != null) out.push({k: nearest(v.idx), gx: v.circle.gx, gy: v.circle.gy});
  if (v.circle.mode === "auto" && v.speck && v.speck.fireIdx != null)
    out.push({k: nearest(v.speck.idx[v.speck.fireIdx]), gx: v.speck.gx, gy: v.speck.gy});
  let area = null;
  if (v.shape) {
    const hh = (v.shape.kind === "square" ? v.shape.halfH : v.shape.r) / PX_KM, hw = (v.shape.kind === "square" ? v.shape.halfW : v.shape.r) / PX_KM;
    area = {r0: v.box.ny / 2 - hh, r1: v.box.ny / 2 + hh, c0: v.box.nx / 2 - hw, c1: v.box.nx / 2 + hw};
  }
  const s = strongestHeat(pics, v.box, area);
  if (s) out.push(s);
  const c = circleOf(v);
  out.push({k: nearest(v.idx), gx: c.gx, gy: c.gy});
  return out;
}
async function photoOf(src) {                   // a File or a saved data address -> the card's photo
  const url = typeof src === "string" ? src : URL.createObjectURL(src);
  try {
    const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = url; });
    const w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
    if (!w || !h) return null;
    const c = document.createElement("canvas");
    c.width = 360; c.height = Math.round(360 / SHIP_ASPECT);
    const g = c.getContext("2d"), cr = photoCrop(w, h);
    g.imageSmoothingEnabled = true; g.imageSmoothingQuality = "high";
    g.drawImage(img, cr.sx, cr.sy, cr.sw, cr.sh, 0, 0, c.width, c.height);
    return c;
  } catch (e) { return null; } finally { if (typeof src !== "string") URL.revokeObjectURL(url); }
}
// the map's tiles of an area, laid into a canvas of the panels' plain latitude and longitude (each tile
// in its own place: within a tile the difference from the map's own projection is far below a point)
function tileZoom(ext, W) {
  const lat = (ext.s + ext.n) / 2, mpp = (ext.e - ext.w) * 111320 * Math.cos(lat * Math.PI / 180) / W;
  return Math.max(3, Math.min(17, Math.round(Math.log2(156543.03 * Math.cos(lat * Math.PI / 180) / mpp))));
}
function tilesOf(ext, z) {
  const n = 2 ** z, X = lon => (lon + 180) / 360 * n;
  const Y = lat => { const r = lat * Math.PI / 180; return (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n; };
  const tx0 = Math.floor(X(ext.w)), tx1 = Math.floor(X(ext.e) - 1e-9), ty0 = Math.floor(Y(ext.n)), ty1 = Math.floor(Y(ext.s) - 1e-9);
  return {z, n, tx0, tx1, ty0, ty1, count: (tx1 - tx0 + 1) * (ty1 - ty0 + 1)};
}
async function tileCanvas(service, ext, W, H, z, budgetMs) {
  let t = tilesOf(ext, z);
  while (t.count > 110 && t.z > 3) t = tilesOf(ext, t.z - 1);
  if (typeof Image !== "function") return null;
  const until = Date.now() + budgetMs;
  const one = (x, y) => new Promise(res => {
    const img = new Image(), timer = setTimeout(() => res(null), Math.max(0, until - Date.now()));
    img.crossOrigin = "anonymous";
    img.onload = () => { clearTimeout(timer); res(img); };
    img.onerror = () => { clearTimeout(timer); res(null); };
    img.src = `${ESRI}${service}/MapServer/tile/${t.z}/${y}/${x}`;
  });
  const jobs = [];
  for (let y = t.ty0; y <= t.ty1; y++) for (let x = t.tx0; x <= t.tx1; x++) jobs.push(one(x, y).then(img => ({img, x, y})));
  const got = await Promise.all(jobs);
  if (!got.some(j => j.img)) return null;
  const c = document.createElement("canvas");
  c.width = W; c.height = H;
  const g = c.getContext("2d", {willReadFrequently: true});
  g.imageSmoothingEnabled = true; g.imageSmoothingQuality = "high";
  const lonOf = x => x / t.n * 360 - 180, latOf = y => Math.atan(Math.sinh(Math.PI * (1 - 2 * y / t.n))) * 180 / Math.PI;
  const px = lon => (lon - ext.w) / (ext.e - ext.w) * W, py = lat => (ext.n - lat) / (ext.n - ext.s) * H;
  for (const {img, x, y} of got) {
    if (!img) continue;
    const x0 = px(lonOf(x)), x1 = px(lonOf(x + 1)), y0 = py(latOf(y)), y1 = py(latOf(y + 1));
    g.drawImage(img, x0, y0, x1 - x0 + 0.6, y1 - y0 + 0.6);          // a hair over, no seams
  }
  try { g.getImageData(0, 0, 1, 1); } catch (e) { return null; }      // a picture the recorder may not take
  return c;
}
// the coastline over the heat, from Esri's grey map (coastLine); missing tiles draw no line
async function coastOf(ext, W, H, z, budgetMs) {
  const base = await tileCanvas("Canvas/World_Dark_Gray_Base", ext, W, H, Math.min(z, 13), budgetMs);
  if (!base) return null;
  let d;
  try { d = base.getContext("2d").getImageData(0, 0, W, H).data; } catch (e) { return null; }
  const N = W * H, sea = new Uint8Array(N), known = new Uint8Array(N);
  for (let k = 0; k < N; k++) {
    known[k] = d[k * 4 + 3] > 200 ? 1 : 0;
    sea[k] = known[k] && (d[k * 4] + d[k * 4 + 1] + d[k * 4 + 2]) / 3 < 53 ? 1 : 0;
  }
  const line = coastLine(sea, known, W, H), c = document.createElement("canvas");
  c.width = W; c.height = H;
  const g = c.getContext("2d"), img = g.createImageData(W, H), o = img.data;
  for (let k = 0; k < N; k++) if (line[k]) { o[k * 4] = 235; o[k * 4 + 1] = 242; o[k * 4 + 2] = 250; o[k * 4 + 3] = 225; }
  g.putImageData(img, 0, 0);
  return c;
}
// the channel's mark in the middle of the film: Telegram's plane in a fine glowing ring, the film's cyan
// running into Telegram's blue, and the name with «313» in the same cyan (the owner: «اكثر احترافية وليس
// كلاسيكي»); drawn once whole, laid see-through
const CHANNEL = "Alfaqaar313", BADGE_ALPHA = 0.62;
const TG_PLANE = "M16.906 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.962 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z";
function channelBadge(scale = 1) {
  const d = Math.round(92 * scale), gap = Math.round(26 * scale), m = Math.round(32 * scale), size = Math.round(60 * scale);
  const font = `600 ${size}px "Montserrat",${AR}`;
  const probe = document.createElement("canvas").getContext("2d");
  probe.font = font;
  const head = CHANNEL.replace(/\d+$/, ""), tail = CHANNEL.slice(head.length);
  const tw = Math.ceil(probe.measureText(CHANNEL).width + CHANNEL.length);
  const ic = document.createElement("canvas");
  ic.width = ic.height = d;
  const k = ic.getContext("2d"), cx = d / 2, r = d / 2 - 10 * scale;
  const glass = k.createRadialGradient(cx - r * 0.35, cx - r * 0.45, r * 0.1, cx, cx, r);
  glass.addColorStop(0, "rgba(124,236,255,.32)"); glass.addColorStop(1, "rgba(42,171,238,.08)");
  k.fillStyle = glass; k.beginPath(); k.arc(cx, cx, r, 0, 2 * Math.PI); k.fill();
  const ring = k.createLinearGradient(cx - r, cx - r, cx + r, cx + r);
  ring.addColorStop(0, "#8af0ff"); ring.addColorStop(1, "#2aabee");
  k.save(); k.shadowColor = "rgba(64,214,236,.95)"; k.shadowBlur = 9 * scale; k.strokeStyle = ring; k.lineWidth = 3.5 * scale;
  k.beginPath(); k.arc(cx, cx, r, 0, 2 * Math.PI); k.stroke(); k.restore();
  if (typeof Path2D === "function") {
    const sc = (2 * r * 0.56) / 13.1;                               // the plane is 13.1 wide in Telegram's 24-wide disc
    k.save(); k.translate(cx, cx); k.scale(sc, sc); k.translate(-12, -12);
    const pg = k.createLinearGradient(0, 7.2, 0, 18); pg.addColorStop(0, "#ffffff"); pg.addColorStop(1, "#cdf5fc");
    k.shadowColor = "rgba(64,214,236,.7)"; k.shadowBlur = 6 * scale; k.fillStyle = pg; k.fill(new Path2D(TG_PLANE)); k.restore();
  }
  const c = document.createElement("canvas");
  c.width = d + gap + tw + 2 * m; c.height = d + 2 * m;
  const g = c.getContext("2d"), cy = m + d / 2;
  g.shadowColor = "rgba(0,0,0,.42)"; g.shadowBlur = 14 * scale; g.shadowOffsetY = 3 * scale;
  g.drawImage(ic, m, m);
  g.font = font; g.textAlign = "left"; g.textBaseline = "middle"; g.direction = "ltr";
  const x0 = m + d + gap;
  g.fillStyle = "#ffffff"; g.fillText(head, x0, cy + 3 * scale);
  g.fillStyle = "#8af0ff"; g.fillText(tail, x0 + g.measureText(head).width, cy + 3 * scale);
  return c;
}
// the heat of picture i over the area, cut from the grid (kept: each is drawn many times)
function layHeat(g, plan, i, alpha) {
  let c = plan.heat[i];
  if (!c) {
    const {box} = plan, red = plan.pics[i].red, w = plan.win;
    c = document.createElement("canvas");
    c.width = w.c1 - w.c0; c.height = w.r1 - w.r0;
    const cg = c.getContext("2d"), img = cg.createImageData(c.width, c.height);
    for (let r = 0; r < c.height; r++) for (let q = 0; q < c.width; q++) {
      const k = shade(red[(w.r0 + r) * box.nx + w.c0 + q], plan.scale) * 3, o = (r * c.width + q) * 4;
      img.data[o] = COLORS[k]; img.data[o + 1] = COLORS[k + 1]; img.data[o + 2] = COLORS[k + 2]; img.data[o + 3] = 255;
    }
    cg.putImageData(img, 0, 0);
    plan.heat[i] = c;
  }
  const w = plan.win, L = plan.P.L;
  g.globalAlpha = alpha;
  g.drawImage(c, w.gx0 - w.c0, w.gy0 - w.r0, w.gx1 - w.gx0, w.gy1 - w.gy0, L.x, L.y, L.w, L.h);
  g.globalAlpha = 1;
}
const onPanel = (plan, B, p) => [B.x + (p.lon - plan.ext.w) / (plan.ext.e - plan.ext.w) * B.w, B.y + (plan.ext.n - p.lat) / (plan.ext.n - plan.ext.s) * B.h];
// the path drawn as far as picture i, its head growing to the new place; returns the head
function pathLine(g, plan, B, i, grow, label) {
  const pts = [];
  plan.pos.forEach((p, j) => { if (p && j <= i) pts.push({j, p: onPanel(plan, B, p), t: p.t}); });
  if (!pts.length) return null;
  const last = pts[pts.length - 1], prev = pts.length > 1 ? pts[pts.length - 2] : null, moving = !!prev && last.j === i && grow < 1;
  const head = moving ? [prev.p[0] + (last.p[0] - prev.p[0]) * grow, prev.p[1] + (last.p[1] - prev.p[1]) * grow] : last.p;
  const line = pts.slice(0, moving ? -1 : pts.length).map(q => q.p).concat([head]);
  g.save();
  g.beginPath(); g.rect(B.x, B.y, B.w, B.h); g.clip();
  g.lineJoin = "round"; g.lineCap = "round";
  for (const [w, col] of [[10, "rgba(0,0,0,.6)"], [5, ORANGE]]) {
    g.strokeStyle = col; g.lineWidth = w; g.beginPath();
    line.forEach((q, n) => n ? g.lineTo(q[0], q[1]) : g.moveTo(q[0], q[1]));
    g.stroke();
  }
  pts.forEach((q, n) => {
    if (moving && q === last) return;
    g.fillStyle = n === 0 ? FIRST_DOT : PALE; g.strokeStyle = "rgba(0,0,0,.75)"; g.lineWidth = 2.5;
    g.beginPath(); g.arc(q.p[0], q.p[1], n === 0 ? 10 : 6, 0, 2 * Math.PI); g.fill(); g.stroke();
  });
  if (label) {
    const first = pts[0], ringOn = pts.length === 1;
    g.shadowColor = "rgba(0,0,0,.9)"; g.shadowBlur = 8;
    g.font = `700 32px ${LAT}`; g.fillStyle = rgba(WHITE); g.textAlign = "left"; g.textBaseline = "middle"; g.direction = "ltr";
    g.fillText(clockOf(first.t), first.p[0] + (ringOn ? 76 : 20), first.p[1]);
  }
  g.restore();
  return head;
}
// on the map: a small dot with a thin ring on the head of the path, a fine line to the ship's photo
// beside it over the sea, its name under the photo in small letters (the owner's film of 14 Dec 2026)
function shipCard(g, plan, B, head, sec) {
  const [x, y] = head, photo = plan.ship.photo, pw = 150, ph = Math.round(pw / SHIP_ASPECT);
  const right = x + 46 + pw <= B.x + B.w - 10, px = right ? x + 46 : x - 46 - pw, py = y - ph / 2;
  g.save();
  g.beginPath(); g.rect(B.x, B.y, B.w, B.h); g.clip();
  g.strokeStyle = rgba(CYAN); g.lineWidth = 2;
  const q = (sec % 2.2) / 2.2;                                     // a soft pulse: the head is live
  g.save(); g.globalAlpha = (1 - q) * 0.55; g.beginPath(); g.arc(x, y, 14 + q * 22, 0, 2 * Math.PI); g.stroke(); g.restore();
  g.beginPath(); g.arc(x, y, 14, 0, 2 * Math.PI); g.stroke();
  g.fillStyle = rgba(WHITE); g.strokeStyle = "rgba(0,0,0,.85)"; g.lineWidth = 2.5;
  g.beginPath(); g.arc(x, y, 5.5, 0, 2 * Math.PI); g.fill(); g.stroke();
  g.strokeStyle = "rgba(240,244,250,.92)"; g.lineWidth = 2;
  g.beginPath(); g.moveTo(right ? x + 14 : x - 14, y); g.lineTo(right ? px : px + pw, y); g.stroke();
  g.save(); g.shadowColor = "rgba(0,0,0,.7)"; g.shadowBlur = 12; g.shadowOffsetY = 4;
  g.fillStyle = "#0a0f18"; roundRect(g, px, py, pw, ph, 6); g.fill(); g.restore();
  g.save(); roundRect(g, px, py, pw, ph, 6); g.clip(); g.imageSmoothingEnabled = true; g.imageSmoothingQuality = "high";
  g.drawImage(photo, px, py, pw, ph); g.restore();
  g.strokeStyle = "rgba(240,244,250,.95)"; g.lineWidth = 2; roundRect(g, px, py, pw, ph, 6); g.stroke();
  if (plan.ship.name) {
    g.shadowColor = "rgba(0,0,0,.95)"; g.shadowBlur = 8;
    spaced(g, px, py + ph + 30, plan.ship.name, `600 24px ${LAT}`, rgba(WHITE), 4);
  }
  g.restore();
}
function spacedWidth(g, text, font, track) { g.font = font; let w = 0; for (const ch of text) w += g.measureText(ch).width + track; return Math.max(0, w - track); }
// everything that does not move: the head and the foot, the panels' frames, labels, north and the bars
function pathLayer(plan) {
  const {P, ext} = plan, W = P.W, H = P.H, s = P.head / 176, sf = P.foot / 172, fy = H - P.foot;
  const c = document.createElement("canvas");
  c.width = W; c.height = H;
  const g = c.getContext("2d");
  const grad = g.createLinearGradient(0, 0, 0, P.head); grad.addColorStop(0, "#0a0f18"); grad.addColorStop(1, "#070b12");
  g.fillStyle = grad; g.fillRect(0, 0, W, P.head);
  g.fillStyle = rgba(CYAN, 0.35); g.fillRect(0, P.head, W, 2);
  if (assets.mark) g.drawImage(assets.mark, 40, 26 * s, 68 * s, 68 * s);
  let x = spaced(g, 124 * s + 0, 74 * s, "ALFAQAAR", `700 ${Math.round(40 * s)}px ${LAT}`, rgba(WHITE), 1);
  g.fillStyle = rgba(CYAN, 0.85); g.fillRect(x + 16 * s, 42 * s, 3, 40 * s);
  spaced(g, x + 34 * s, 74 * s, "FIRMS", `500 ${Math.round(40 * s)}px ${LAT}`, rgba(CYAN), 1);
  // the place's name, in the middle: English above, Arabic under it; one of them alone, in the middle
  const en = plan.titleEn, ar = plan.titleAr, room = W - 2 * 560 * (W / 1920);
  let enSize = Math.round(40 * s);
  while (enSize > 22 && spacedWidth(g, en, `700 ${enSize}px ${LAT}`, 3) > room) enSize--;
  const arFit = fitTitle(ar, (t, size) => arWidth(g, t, `800 ${size}px ${KUFI}`), room);
  const arSize = Math.min(Math.round(48 * s), arFit.size + 2);
  const enY = ar ? 76 * s : 104 * s, arY = en ? 152 * s : 112 * s;
  if (en) {
    const ew = spacedWidth(g, en, `700 ${enSize}px ${LAT}`, 3);
    spaced(g, W / 2 - ew / 2, enY, en, `700 ${enSize}px ${LAT}`, rgba(WHITE), 3);
  }
  if (ar) arText(g, arFit.text, W / 2, arY, `800 ${arSize}px ${KUFI}`, rgba(WHITE), "center", "alphabetic");
  // the foot
  g.fillStyle = "#070b12"; g.fillRect(0, fy, W, P.foot);
  g.fillStyle = rgba(CYAN, 0.25); g.fillRect(0, fy, W, 2);
  g.font = `500 ${Math.round(22 * sf)}px ${LAT}`; g.fillStyle = rgba(DIM); g.textAlign = "left"; g.textBaseline = "alphabetic"; g.direction = "ltr";
  g.fillText("© EUMETSAT · Meteosat-12   ·   Imagery © Esri", 40, fy + 118 * sf);
  if (plan.ship && plan.ship.photo && plan.ship.credit) g.fillText(`Ship photo © ${plan.ship.credit}`, 40, fy + 150 * sf);
  const d = new Date(plan.pics[plan.pics.length - 1].t + OFFSET);
  g.font = `500 ${Math.round(36 * sf)}px ${LAT}`; g.fillStyle = rgba(WHITE); g.textAlign = "right";
  g.fillText(`${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`, W - 40, fy + 66 * sf);
  // the panels: frames, labels, north on the map, a distance bar on each
  const km = niceKm(ext.wKm);
  for (const [B, word] of [[P.L, "حراري"], [P.R, "الخريطة"]]) {
    bracket(g, B.x - 10, B.y - 10, B.x + B.w + 10, B.y + B.h + 10);
    const lw = arWidth(g, word, `600 26px ${AR}`) + 28;
    g.fillStyle = "rgba(6,9,14,.78)"; roundRect(g, B.x + 16, B.y + 16, lw, 46, 10); g.fill();
    arText(g, word, B.x + 16 + lw / 2, B.y + 40, `600 26px ${AR}`, rgba(WHITE));
    const bar = km / ext.wKm * B.w, bx = B.x + 34, by = B.y + B.h - 40;
    g.fillStyle = "rgba(6,9,14,.6)"; g.fillRect(bx - 14, by - 44, bar + 28, 62);
    g.fillStyle = rgba(WHITE); g.fillRect(bx, by, bar, 6); g.fillRect(bx, by - 10, 4, 16); g.fillRect(bx + bar - 4, by - 10, 4, 16);
    g.font = `700 30px ${LAT}`; g.textAlign = "center"; g.textBaseline = "alphabetic"; g.direction = "ltr";
    g.fillText(`${km} km`, bx + bar / 2, by - 14);
  }
  const nx = P.R.x + P.R.w - 56, ny = P.R.y + 60;
  g.fillStyle = "rgba(6,9,14,.66)"; g.beginPath(); g.arc(nx, ny, 34, 0, 2 * Math.PI); g.fill();
  g.fillStyle = rgba(WHITE); g.beginPath(); g.moveTo(nx, ny - 22); g.lineTo(nx + 10, ny + 5); g.lineTo(nx, ny - 1); g.lineTo(nx - 10, ny + 5); g.closePath(); g.fill();
  g.font = `700 17px ${LAT}`; g.textAlign = "center"; g.fillText("N", nx, ny + 26);
  return c;
}
// the channel's logo drifting faint over both panels, as on the alert videos
function logoOver(g, panels, k) {
  const pat = logoPattern(g);
  if (!pat || !pat.pattern) return;
  g.save();
  g.beginPath(); for (const B of panels) g.rect(B.x, B.y, B.w, B.h); g.clip();
  const s = ((k * 2) % pat.period) - pat.period / 2, a = 22 * Math.PI / 180;
  g.globalAlpha = 0.05;
  g.translate(g.canvas.width / 2 + s * Math.cos(a), g.canvas.height / 2 + s * Math.sin(a));
  g.rotate(a);
  g.fillStyle = pat.pattern; g.fillRect(-g.canvas.width * 1.5, -g.canvas.height * 1.5, g.canvas.width * 3, g.canvas.height * 3);
  g.restore();
}
function drawPathFrame(g, plan, f, k) {
  const {P} = plan, W = P.W, H = P.H, L = P.L, R = P.R, i = f.pic, sec = k / PATH_FPS;
  const s = P.head / 176, sf = P.foot / 172, fy = H - P.foot;
  g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1;
  g.fillStyle = rgba(BG); g.fillRect(0, 0, W, H);
  // the heat, the picture before it fading out, the coastline over it
  g.save();
  g.beginPath(); g.rect(L.x, L.y, L.w, L.h); g.clip();
  g.imageSmoothingEnabled = true; g.imageSmoothingQuality = "high";
  if (i > 0 && f.grow < 1) layHeat(g, plan, i - 1, 1);
  layHeat(g, plan, i, i > 0 ? f.grow : 1);
  if (plan.coast) { g.globalAlpha = 0.85; g.drawImage(plan.coast, L.x, L.y, L.w, L.h); g.globalAlpha = 1; }
  g.restore();
  // the map
  if (plan.map) g.drawImage(plan.map, R.x, R.y, R.w, R.h); else { g.fillStyle = "rgb(12,16,28)"; g.fillRect(R.x, R.y, R.w, R.h); }
  g.fillStyle = "rgba(5,8,13,.22)"; g.fillRect(R.x, R.y, R.w, R.h);
  logoOver(g, [L, R], k);
  // the path on both, a ring on the heat, the ship (or a ring) on the map
  const hL = pathLine(g, plan, L, i, f.grow, true), hR = pathLine(g, plan, R, i, f.grow, false);
  for (const [B, h] of [[L, hL], [R, plan.ship && plan.ship.photo ? null : hR]]) {
    if (!h) continue;
    g.save(); g.beginPath(); g.rect(B.x, B.y, B.w, B.h); g.clip();
    reticle(g, h[0], h[1], 34); dashedRing(g, h[0], h[1], 58, (k * 1.5) % 360);
    g.restore();
  }
  if (hR && plan.ship && plan.ship.photo) shipCard(g, plan, R, hR, sec);
  g.drawImage(plan.layer, 0, 0);
  if (plan.badge) {
    g.globalAlpha = BADGE_ALPHA;
    g.drawImage(plan.badge, Math.round(W / 2 - plan.badge.width / 2), Math.round(L.y + L.h / 2 - plan.badge.height / 2));
    g.globalAlpha = 1;
  }
  // the clock
  const clock = clockOf(plan.pics[i].t);
  g.font = `700 ${Math.round(92 * s)}px ${LAT}`; g.fillStyle = rgba(WHITE); g.textAlign = "right"; g.textBaseline = "alphabetic"; g.direction = "ltr";
  g.fillText(clock, W - 40, 96 * s);
  const cw = g.measureText(clock).width;
  arText(g, ZONE, W - 40 - cw - 18, 88 * s, `600 ${Math.round(26 * s)}px ${AR}`, rgba(DIM), "right", "alphabetic");
  // where the heat is, and the time line with the first sighting
  const shown = plan.pos.slice(0, i + 1).filter(Boolean).pop() || plan.pos.find(Boolean);
  g.font = `500 ${Math.round(40 * sf)}px ${LAT}`; g.fillStyle = rgba(WHITE); g.textAlign = "left"; g.textBaseline = "alphabetic"; g.direction = "ltr";
  if (shown) g.fillText(`${shown.lat.toFixed(4)}°N   ${shown.lon.toFixed(4)}°E`, 40, fy + 64 * sf);
  const n = plan.pics.length, x0 = 760 * W / 1920, x1 = 1640 * W / 1920, y = fy + 128 * sf, step = (x1 - x0) / Math.max(1, n - 1);
  const at = Math.max(0, i - 1 + f.grow);
  g.fillStyle = "rgba(255,255,255,.18)"; g.fillRect(x0, y - 3, x1 - x0, 6);
  g.fillStyle = rgba(CYAN); g.fillRect(x0, y - 3, step * at, 6);
  for (let j = 0; j < n; j++) { g.fillStyle = j <= i ? "rgba(240,244,250,.85)" : "rgba(138,151,170,.5)"; g.fillRect(x0 + j * step - 1.5, y - 10, 3, 20); }
  if (plan.firstK >= 0) {
    const fx = x0 + plan.firstK * step;
    g.fillStyle = ORANGE; g.beginPath(); g.moveTo(fx, y - 14); g.lineTo(fx - 10, y - 28); g.lineTo(fx + 10, y - 28); g.closePath(); g.fill();
    arText(g, `أول رصد ${clockOf(plan.pics[plan.firstK].t)}`, fx, y - 40, `700 26px ${KUFI}`, ORANGE, "center", "alphabetic");
  }
  g.fillStyle = rgba(CYAN); g.beginPath(); g.arc(x0 + at * step, y, 11, 0, 2 * Math.PI); g.fill();
  g.font = `500 26px ${LAT}`; g.fillStyle = rgba(DIM); g.textBaseline = "middle";
  g.textAlign = "right"; g.fillText(clockOf(plan.pics[0].t), x0 - 18, y);
  g.textAlign = "left"; g.fillText(clockOf(plan.pics[n - 1].t), x1 + 18, y);
}
// what the film needs, made once: the area, the heat's colours, the map and the coastline, the frame
async function pathPlan(v, pics, track, form) {
  const P = PATH_LAYOUTS[form.layout] || PATH_LAYOUTS.square, box = v.box;
  const pos = track.map(p => p ? {...p, ...placeOfGrid(p.gx, p.gy, box)} : null);
  const ext = pathExtent(pos.filter(Boolean), box, P.L.w / P.L.h);
  const gx = lon => (lon - box.w) / (box.e - box.w) * box.nx, gy = lat => (box.n - lat) / (box.n - box.s) * box.ny;
  const win = {gx0: gx(ext.w), gx1: gx(ext.e), gy0: gy(ext.n), gy1: gy(ext.s)};
  win.c0 = Math.max(0, Math.floor(win.gx0)); win.c1 = Math.min(box.nx, Math.max(win.c0 + 1, Math.ceil(win.gx1)));
  win.r0 = Math.max(0, Math.floor(win.gy0)); win.r1 = Math.min(box.ny, Math.max(win.r0 + 1, Math.ceil(win.gy1)));
  // the heat's colours as on the owner's film: dark up to the sea's own brightness, white 48 levels above it
  const bg = medianOf(pics[0].red);
  const scale = {lo: bg - 4, hi: bg + 4, top: bg + 48};
  await Promise.all(['700 40px "Chakra Petch"', '500 40px "Chakra Petch"', '800 48px "Noto Kufi Arabic"', '700 26px "Noto Kufi Arabic"',
    '600 26px "IBM Plex Sans Arabic"', '600 60px "Montserrat"'].map(f => document.fonts && document.fonts.load(f).catch(() => null)));
  const z = tileZoom(ext, P.R.w);
  const [map, coast] = await Promise.all([tileCanvas("World_Imagery", ext, P.R.w, P.R.h, Math.min(17, z + 1), 30000),
    coastOf(ext, P.L.w, P.L.h, z, 20000)]);
  const plan = {P, box, pics, pos, ext, win, scale, map, coast, heat: [], ship: form.ship,
    titleEn: form.en, titleAr: form.ar, firstK: pos.findIndex(Boolean)};
  plan.layer = pathLayer(plan);
  plan.badge = form.mark ? channelBadge(P.H < 1500 ? 0.85 : 1) : null;
  return plan;
}
// The film's settings, in the box of the video: its shape, the place's name in English and in Arabic,
// the ship's name and photo (and who took it), the channel's mark. Kept for the next film in the phone.
async function pathForm(v, info, gone, say2) {
  const look = Object.assign({layout: "square", mark: true}, saved.get(PATH_KEY, {}));
  if (!shipLook) {
    const s = saved.get(SHIP_KEY, null) || {};
    shipLook = {name: s.name || "", credit: s.credit || "", photo: s.photo ? await photoOf(s.photo) : null};
  }
  const t = String(v.title || "").trim(), arabic = /[؀-ۿ]/.test(t), plain = /^[\d\s.,°+-]+$/.test(t);
  const en = look.place && look.place.at === Math.round(v.lat * 100) + "," + Math.round(v.lon * 100) ? look.place : null;
  return new Promise(res => {
    const radio = (val, text) => `<label class="th-opt"><input type="radio" name="thPathLayout" value="${val}"${look.layout === val ? " checked" : ""}> ${text}</label>`;
    say2(`<form class="th-filmname th-pathform" id="thPathForm">
      <p class="th-pathinfo">${info}</p>
      <fieldset class="th-opts"><legend>الشكل</legend>${radio("square", "مربع 1920 × 1920")}${radio("wide", "عريض 1920 × 1080")}</fieldset>
      <label for="thPathEn">اسم الموقع بالإنكليزية</label>
      <input id="thPathEn" type="text" dir="ltr" maxlength="60" autocomplete="off" value="${esc(en ? en.en : arabic || plain ? "" : t)}" placeholder="NORTHEAST OF LIMA, OMAN">
      <label for="thPathAr">اسم الموقع بالعربية</label>
      <input id="thPathAr" type="text" maxlength="60" autocomplete="off" value="${esc(en ? en.ar : arabic ? t : "")}" placeholder="شمال شرق ليما، عُمان">
      <label for="thShipName">اسم السفينة (اختياري)</label>
      <input id="thShipName" type="text" dir="ltr" maxlength="30" autocomplete="off" value="${esc(shipLook.name)}" placeholder="ACERS">
      <label for="thShipFile">صورة السفينة (اختياري)</label>
      <div class="th-shiprow"><canvas id="thShipPrev" width="300" height="${Math.round(300 / SHIP_ASPECT)}" aria-label="صورة السفينة كما تظهر في الفيديو"></canvas>
        <div class="th-shipbtns"><input id="thShipFile" type="file" accept="image/*">
        <button class="btn" type="button" id="thShipDrop"${shipLook.photo ? "" : " hidden"}>إزالة الصورة</button></div></div>
      <label for="thShipCredit">مصدر صورة السفينة (يُكتب صغيراً أسفل الفيديو)</label>
      <input id="thShipCredit" type="text" dir="ltr" maxlength="40" autocomplete="off" value="${esc(shipLook.credit)}" placeholder="MarineTraffic">
      <label class="th-opt"><input type="checkbox" id="thPathMark"${look.mark ? " checked" : ""}> شعار القناة في منتصف الفيديو</label>
      <div class="actions">${button("thPathGo", "سجّل فيديو المسار", true)}${button("thShotClose", "إلغاء")}</div></form>`);
    const prev = () => {
      const c = el("#thShipPrev");
      if (!c) return;
      const g = c.getContext("2d");
      g.fillStyle = "#0a0f18"; g.fillRect(0, 0, c.width, c.height);
      if (shipLook.photo) g.drawImage(shipLook.photo, 0, 0, c.width, c.height);
      else arText(g, "لا صورة", c.width / 2, c.height / 2, `500 22px ${AR}`, rgba(DIM));
      el("#thShipDrop").hidden = !shipLook.photo;
    };
    prev();
    el("#thShipFile").addEventListener("change", async e => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const photo = await photoOf(file);
      if (!photo) { say("تعذّرت قراءة الصورة"); return; }
      shipLook.photo = photo; prev();
    });
    el("#thShipDrop").onclick = () => { shipLook.photo = null; prev(); };
    const watch = setInterval(() => { if (gone()) { clearInterval(watch); res(null); } }, 250);
    const done = ok => {
      clearInterval(watch);
      if (!ok) { res(null); return; }
      const val = id => String((el(id) || {}).value || "").trim();
      const checked = document.querySelector('input[name="thPathLayout"]:checked');
      const out = {layout: checked ? checked.value : "square", en: val("#thPathEn"), ar: val("#thPathAr"), mark: !!(el("#thPathMark") || {}).checked};
      if (!out.en && !out.ar) out.ar = t;                         // the place as the viewer names it
      shipLook.name = val("#thShipName"); shipLook.credit = val("#thShipCredit");
      out.ship = {name: shipLook.name, credit: shipLook.credit, photo: shipLook.photo};
      saved.set(PATH_KEY, {layout: out.layout, mark: out.mark, place: {at: Math.round(v.lat * 100) + "," + Math.round(v.lon * 100), en: out.en, ar: out.ar}});
      let url = null;
      try { url = shipLook.photo ? shipLook.photo.toDataURL("image/jpeg", 0.9) : null; } catch (e) { url = null; }
      saved.set(SHIP_KEY, {name: shipLook.name, credit: shipLook.credit, photo: url});
      res(out);
    };
    el("#thPathGo").onclick = () => done(true);
    el("#thPathForm").addEventListener("submit", e => { e.preventDefault(); done(true); });
    el("#thShotClose").onclick = () => done(false);
  });
}
async function takePathFilm() {
  const v = V, box = el("#shot"), type = filmType();
  if (!box) return;
  stopPlay();
  if (filmUrl) { URL.revokeObjectURL(filmUrl); filmUrl = null; }
  box.dataset.th = "1";
  const gone = () => V !== v || box.hidden || box.dataset.th !== "1";
  const say2 = html => { box.innerHTML = html; box.hidden = false; };
  const fail = text => { say2(`<p>${text}</p><div class="actions">${button("thShotClose", "إغلاق")}</div>`); el("#thShotClose").onclick = closeShot; };
  if (!type || !document.createElement("canvas").captureStream) { fail("هذا المتصفح لا يسجّل الفيديو."); return; }
  const want = v.times.slice(v.a, v.b + 1);
  if (want.some(t => !v.pics.has(t) || v.pics.get(t).state === "loading")) {
    say2(`<p role="status">تنتظر الصور حتى تكتمل…</p><div class="actions">${button("thShotClose", "إلغاء")}</div>`);
    el("#thShotClose").onclick = closeShot;
    await Promise.all(want.map(t => loadOne(v, t)));
    if (gone()) { if (V !== v) closeShot(); return; }
    markRepeats(v); refreshSpeck(true);
  }
  const keep = [];
  for (let i = v.a; i <= v.b; i++) if ((v.pics.get(v.times[i]) || {}).state === "ok") keep.push(i);
  if (keep.length < 2) { fail("الفيديو يحتاج صورتين على الأقل في المدة المختارة."); return; }
  const pics = keep.map(i => ({t: v.times[i], red: v.pics.get(v.times[i]).red}));
  let track = [], found = [];
  for (const a of pathAnchors(v, keep, pics)) {
    track = trackPath(pics, v.box, a.k, a); found = track.filter(Boolean);
    if (found.length >= 2) break;
  }
  if (found.length < 2) {
    fail("لم أجد حرارة أتتبّعها حول الدائرة. اختر «دائرة يدوية» وضعها على الحرارة في الصورة المعروضة، ثم أعد المحاولة.");
    return;
  }
  const edge = found.some(p => p.gx < 8 || p.gy < 8 || p.gx > v.box.nx - 9 || p.gy > v.box.ny - 9);
  const info = `المسار: ${found.length} موضعاً من ${clockOf(found[0].t)} إلى ${clockOf(found[found.length - 1].t)} بتوقيت ${ZONE}.`
    + (edge ? " <b>المسار يصل إلى حافة الصور:</b> لرؤيته كاملاً ارسم على الخريطة مربعاً أكبر حوله." : "");
  const form = await pathForm(v, info, gone, say2);
  if (!form || gone()) { closeShot(); return; }
  await ready();
  say2(`<p id="thFilmStatus" role="status">تُحمّل الخريطة وخط الساحل…</p><div class="actions">${button("thShotClose", "إلغاء")}</div>`);
  el("#thShotClose").onclick = closeShot;
  let plan = null;
  try { plan = await pathPlan(v, pics, track, form); } catch (e) { plan = null; }
  if (gone()) { closeShot(); return; }
  if (!plan) { fail("تعذّر تجهيز الفيديو. حاول مرة أخرى."); return; }
  if (!plan.map) say("لم تصل الخريطة؛ سيُسجّل الفيديو بدونها");
  say2(`<canvas id="thFilmCanvas" width="${plan.P.W}" height="${plan.P.H}" aria-label="الفيديو أثناء التسجيل"></canvas>
    <p id="thFilmStatus" role="status">جارٍ تسجيل الفيديو… أبقِ الشاشة مفتوحة.</p><div class="actions">${button("thShotClose", "إلغاء")}</div>`);
  let cancel = false;
  el("#thShotClose").onclick = () => { cancel = true; closeShot(); };
  let out = {blob: null, away: false};
  try {
    out = await recordPath(plan, el("#thFilmCanvas"), type, share => {
      const st = el("#thFilmStatus"); if (st) st.textContent = `جارٍ تسجيل الفيديو… ${Math.round(share * 100)}% · أبقِ الشاشة مفتوحة.`;
    }, () => cancel || gone());
  } catch (e) { out = {blob: null, away: false}; }
  if (cancel || gone()) { closeShot(); return; }
  if (!out.blob) {
    fail(out.away ? "توقف التسجيل لأن التطبيق خرج من الشاشة. أعد التسجيل وأبقِ الشاشة مفتوحة حتى ينتهي." : "تعذّر تسجيل الفيديو. حاول مرة أخرى.");
    return;
  }
  const blob = out.blob, ext = blob.type.includes("mp4") ? "mp4" : "webm", last = found[found.length - 1];
  const where = placeOfGrid(last.gx, last.gy, v.box);
  const name = `ALFAQAAR-path-${where.lat.toFixed(3)}_${where.lon.toFixed(3)}-${stampOf(pics[pics.length - 1].t)}.${ext}`;
  const file = typeof File === "function" ? new File([blob], name, {type: blob.type}) : null;
  filmUrl = URL.createObjectURL(blob);
  const canShare = !!(file && navigator.canShare && navigator.canShare({files: [file]}));
  say2(`<video src="${filmUrl}" controls playsinline preload="metadata"></video>
    <div class="actions"><a class="btn primary" href="${filmUrl}" download="${esc(name)}">حفظ الفيديو</a>
    ${canShare ? button("thShare", "مشاركة") : ""}${button("thShotClose", "إغلاق")}</div>`);
  el("#thShotClose").onclick = closeShot;
  if (canShare) el("#thShare").onclick = () => navigator.share({files: [file]}).catch(() => {});
}
// recorded as the alert's video is (record): in real time, stopped if the page leaves the screen
async function recordPath(plan, canvas, type, onProgress, cancelled) {
  const g = canvas.getContext("2d"), frames = pathFrames(plan.pics.length);
  let away = !!document.hidden;
  const onVis = () => { if (document.hidden) away = true; };
  document.addEventListener("visibilitychange", onVis);
  const stop = () => away || cancelled();
  drawPathFrame(g, plan, frames[0], 0);
  const stream = canvas.captureStream(PATH_FPS), chunks = [];
  const recorder = new MediaRecorder(stream, {mimeType: type, videoBitsPerSecond: plan.P.H > 1500 ? 16000000 : 12000000});
  recorder.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
  const stopped = new Promise((res, rej) => { recorder.onstop = res; recorder.onerror = () => rej(new Error("recorder")); });
  recorder.start(200);
  const started = performance.now();
  let last = -1;
  try {
    await new Promise(res => {
      const step = () => {
        if (stop()) return res();
        const k = Math.floor((performance.now() - started) / 1000 * PATH_FPS);
        if (k >= frames.length) return res();
        if (k !== last) { drawPathFrame(g, plan, frames[k], k); last = k; onProgress(k / frames.length); }
        setTimeout(step, 1000 / PATH_FPS / 2);
      };
      step();
    });
  } finally {
    document.removeEventListener("visibilitychange", onVis);
    if (recorder.state !== "inactive") recorder.stop();
    await stopped.catch(() => null);
    stream.getTracks().forEach(track => track.stop());
  }
  return {blob: stop() || !chunks.length ? null : new Blob(chunks, {type: type.split(";")[0]}), away};
}
TH._path = {drawPathFrame, pathPlan, pathLayer, channelBadge, coastOf, tileCanvas, pathAnchors};

/* ------------------------------------------------------------------ start */
TH.init = function () {
  const s = sheet();
  if (!s || TH.ready) return;
  TH.ready = true;
  if (!document.getElementById("th-style")) {
    const style = document.createElement("style");
    style.id = "th-style";
    style.textContent = STYLE;
    document.head.appendChild(style);
  }
  s.addEventListener("click", onSheetClick);
  s.addEventListener("submit", onSheetSubmit);
  const nav = el('#secNav a[data-sec="thermal"]');
  if (nav) nav.hidden = false;
};

/* ------------------------------------------------------------------ the looks */
// in the page's own colours (its CSS variables, dark and light); the pictures' surroundings are always dark
const STYLE = `
#thSheet{padding:0;overflow-y:auto;background:var(--bg,#0a101c)}
.th-app{--s:var(--surface,#111a2b);--l:var(--line,#24314c);--f:var(--fg,#e8edf6);--m:var(--muted,#93a0b8);--a:var(--accent,#ff7a1a);
  max-width:1180px;margin:0 auto;padding:0 12px 28px;color:var(--f);font:14px/1.6 var(--font-ui,system-ui)}
.th-head{position:sticky;top:0;z-index:2;display:flex;align-items:center;gap:10px;padding:calc(10px + env(safe-area-inset-top,0px)) 0 10px;background:var(--bg,#0a101c)}
.th-titles{display:flex;flex-direction:column;min-width:0}
.th-titles b{font:800 17px/1.4 var(--font-display,var(--font-ui,system-ui));white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.th-titles span{color:var(--m);font-size:12.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.th-iconbtn{display:inline-grid;place-items:center;width:40px;height:40px;border-radius:12px;border:1px solid var(--l);background:var(--s);color:var(--f);cursor:pointer;flex:none}
.th-iconbtn:hover{border-color:var(--a)}
.th-play{width:52px;background:color-mix(in srgb,var(--a) 22%,var(--s));border-color:color-mix(in srgb,var(--a) 55%,var(--l))}
.th-stagebox{position:relative;border-radius:12px;overflow:hidden;background:#06090e;border:1px solid var(--l)}
#thStage{display:block;width:100%;height:auto;aspect-ratio:16/9;cursor:crosshair;touch-action:manipulation}
.th-veil{position:absolute;inset:auto 0 12% 0;margin:auto;width:max-content;max-width:90%;padding:6px 12px;border-radius:999px;
  background:rgba(5,8,13,.75);color:#fff;font-size:13px;pointer-events:none}
.th-status{min-height:1.6em;margin:6px 2px 0;color:var(--m);font-size:12.5px}
.th-time{display:flex;flex-direction:column;gap:8px;margin-top:6px;padding:10px 12px;border:1px solid var(--l);border-radius:12px;background:var(--s)}
.th-now{display:flex;align-items:baseline;gap:10px;flex-wrap:wrap}
.th-now b{font:700 22px/1 var(--font-lat,ui-monospace,monospace)}
.th-now span{color:var(--m)}
.th-miss{color:var(--a)!important;font-weight:700}
#thRange{width:100%;accent-color:var(--a);
  background:linear-gradient(90deg,transparent var(--ra,0%),color-mix(in srgb,var(--a) 35%,transparent) var(--ra,0%),color-mix(in srgb,var(--a) 35%,transparent) var(--rb,100%),transparent var(--rb,100%));border-radius:999px}
.th-keys{display:flex;align-items:center;justify-content:center;gap:8px;flex-wrap:wrap}
.th-tools{display:flex;flex-direction:column;gap:8px;margin-top:10px}
.th-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:0}
.th-k{color:var(--m);font-weight:700;font-size:12.5px;min-width:52px}
.th-row .btn[aria-pressed="true"]{border-color:var(--a);background:color-mix(in srgb,var(--a) 18%,var(--s));color:var(--f)}
.th-span,.th-hint{color:var(--m);font-size:12.5px}
.th-row input[type=datetime-local]{font:14px var(--font-ui,system-ui);padding:7px 10px;border-radius:10px;border:1px solid var(--l);background:var(--bg,#0a101c);color:var(--f)}
.th-actions{display:flex;gap:8px;margin-top:14px}
.th-actions .btn{display:inline-flex;align-items:center;gap:8px}
.th-note{color:var(--m);font-size:12px;margin-top:10px}
.th-filmname{display:flex;flex-direction:column;gap:10px;width:min(520px,92vw);margin:0 auto;text-align:start;direction:rtl;font:15px/1.6 var(--font-ui,system-ui)}
.th-filmname label{font-weight:700}
.th-filmname input{font:16px var(--font-ui,system-ui);padding:10px 12px;border-radius:10px;border:1px solid var(--line,#24314c);background:var(--surface,#111a2b);color:var(--fg,#e8edf6)}
.th-pathform{max-height:min(78vh,760px);overflow-y:auto;padding:2px 4px 6px}
.th-pathform .th-pathinfo{margin:0;color:var(--muted,#93a0b8);font-size:13.5px}
.th-pathform .th-opts{display:flex;flex-wrap:wrap;gap:8px 16px;border:1px solid var(--line,#24314c);border-radius:12px;padding:8px 12px;margin:0}
.th-pathform .th-opts legend{font-weight:700;padding:0 6px}
.th-pathform .th-opt{display:inline-flex;align-items:center;gap:8px;font-weight:600}
.th-pathform .th-opt input{width:18px;height:18px;padding:0;accent-color:var(--accent,#ff7a1a)}
.th-pathform input[type=file]{font-size:13px;padding:8px}
.th-shiprow{display:flex;gap:12px;align-items:center;flex-wrap:wrap}
.th-shiprow canvas{width:150px;height:auto;border-radius:6px;border:2px solid rgba(240,244,250,.95);background:#0a0f18}
.th-shipbtns{display:flex;flex-direction:column;gap:8px;min-width:0;flex:1}
.th-shipbtns .btn[hidden]{display:none}
#shot video{max-width:min(960px,94vw);width:100%;border-radius:10px;background:#000}
#thFilmCanvas{max-width:min(960px,94vw);width:100%;height:auto;border-radius:10px}
body.th-picking .leaflet-container{cursor:crosshair}
.th-home{position:fixed;z-index:1500;top:calc(var(--top,58px) + 10px);left:12px;width:min(400px,calc(100vw - 24px));
  max-height:min(62vh,560px);overflow-y:auto;border-radius:16px;border:1px solid var(--line,#24314c);background:color-mix(in srgb,var(--surface,#111a2b) 94%,transparent);
  box-shadow:0 18px 50px rgba(0,0,0,.45);backdrop-filter:blur(8px);color:var(--fg,#e8edf6);font:14px/1.6 var(--font-ui,system-ui)}
.th-card{padding:14px 14px 12px}
.th-hero b{display:block;font:800 18px/1.4 var(--font-display,var(--font-ui,system-ui));margin:2px 0}
.th-hero p{margin:0;color:var(--muted,#93a0b8);font-size:13px}
.th-kicker{display:inline-flex;align-items:center;gap:6px;color:var(--accent,#ff7a1a);font-size:12px;font-weight:700}
.th-kicker svg{width:15px;height:15px}
.th-modes{display:flex;gap:6px;flex-wrap:wrap;margin:10px 0 2px}
.th-modes .btn[aria-pressed="true"]{border-color:var(--accent,#ff7a1a);background:color-mix(in srgb,var(--accent,#ff7a1a) 18%,var(--surface,#111a2b));color:var(--fg,#e8edf6)}
.th-pickhint{margin:6px 0 0;color:var(--muted,#93a0b8);font-size:12.5px}
.th-drawn{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:8px;padding:8px 10px;border-radius:10px;
  border:1px solid color-mix(in srgb,#e83e3e 55%,var(--line,#24314c));background:color-mix(in srgb,#e83e3e 10%,var(--surface,#111a2b))}
.th-drawn[hidden]{display:none}
.th-label{margin:10px 0 6px;color:var(--muted,#93a0b8);font-size:12px;font-weight:700}
.th-list{display:flex;flex-direction:column;gap:6px}
.th-ev{display:grid;grid-template-columns:1fr auto;grid-template-areas:"b t" "s t";gap:0 10px;text-align:start;padding:8px 10px;border-radius:10px;
  border:1px solid var(--line,#24314c);background:var(--bg,#0a101c);color:inherit;font:inherit;cursor:pointer}
.th-ev:hover{border-color:var(--accent,#ff7a1a)}
.th-ev b{grid-area:b;font-size:13.5px}.th-ev span{grid-area:s;color:var(--muted,#93a0b8);font-size:12px}
.th-ev small{grid-area:t;align-self:center;color:var(--muted,#93a0b8);direction:ltr}
.th-home.th-compact .th-label,.th-home.th-compact .th-list{display:none}
@media (max-width:640px){.th-app{padding:0 8px 24px}.th-k{min-width:0;width:100%}.th-home{max-height:46vh}}
`;
})(typeof window !== "undefined" ? window : globalThis);
