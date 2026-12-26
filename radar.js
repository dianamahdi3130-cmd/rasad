// Rasad «رادار هرمز»: the app's fourth section (route #rd), the owner's of 13 Dec 2026 («رادار هرمز يجب ان
// يكون بقسم جديد مع ميزة تصدير الصورة»). Sentinel-1's radar pictures of the strait, one every day or two
// (rasad/radar.py), its ships, and a picture to save in the look of published radar pictures: a title,
// the date, a frame on each chosen ship and its 10 m close-up beside it, joined by a line.
// The pictures come grey from the server, the published look; «ملونة» colours them here with one ramp,
// so both looks are the same at every zoom: the whole strait at 40 m, its 20 m pieces from zoom 11 (the
// newest passes), the ships' 10 m close-ups from zoom 13 and in their cards.
// The radar sees ships through clouds and at night. It sees no fire, no smoke and no name: a ship's card
// opens the heat pictures and the satellite pictures of the place, where fire and smoke are seen.
// It uses the app's own helpers from index.html when they are there (S, setRoute, toast, presentPicture,
// access, mapPad, popPad, fitPad, pickBase) and brings its own styles (<style id="rd-style">, by RD.init).
//
// Routes:  #rd  the newest pass  ·  #rd:<pass id>
(function (root) {
"use strict";
const RD = {available: true};
root.RD = RD;
if (typeof module === "object" && module.exports) module.exports = RD;

/* ------------------------------------------------------------------ constants */
const HOUR = 3600e3, OFFSET = 3 * HOUR;                       // times are Baghdad times
const R_MERC = 6378137;
const MONTHS_AR = ["كانون الثاني", "شباط", "آذار", "نيسان", "أيار", "حزيران", "تموز", "آب", "أيلول", "تشرين الأول",
  "تشرين الثاني", "كانون الأول"];
const MONTHS_EN = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
const DAYS_AR = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
const PIECE_ZOOM = 11;            // the 20 m pieces from this zoom
const CHIP_ZOOM = 13;             // the 10 m close-ups laid on the map from this zoom
const MAX_PIECES = 12;            // painted pieces kept at once (a phone's memory)
const MAX_INSETS = 4;
const SIZES = {wide: [1920, 1080], square: [1920, 1920]};
const MARKS = {green: "#33d17a", gold: "#ffcf3f", red: "#ff4f4f", white: "#f5f7fa"};
const MARK_WORDS = {green: "أخضر", gold: "ذهبي", red: "أحمر", white: "أبيض"};
// «ملونة»: the grey (black sea to white ship) as a navy sea, steel and sand land, gold and white ships
const RAMP = [[0.0, [3, 8, 20]], [0.18, [10, 30, 60]], [0.38, [40, 90, 120]], [0.6, [150, 170, 160]],
  [0.8, [235, 215, 160]], [0.93, [255, 205, 80]], [1.0, [255, 250, 230]]];
const DEFAULT_EXPORT = {title: "مضيق هرمز", size: "wide", mark: "green", date: true, map: true, length: false, logo: true};

/* ------------------------------------------------------------------ plain helpers (tested in Node) */
const pad = n => String(n).padStart(2, "0");
function parseRoute(h) {
  h = String(h || "");
  if (h === "rd") return {view: "pass", id: null};
  if (h.startsWith("rd:")) return {view: "pass", id: h.slice(3) || null};
  return null;
}
function merc(lat, lon) {
  return {x: R_MERC * lon * Math.PI / 180, y: R_MERC * Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360))};
}
function unmerc(x, y) {
  return {lat: (2 * Math.atan(Math.exp(y / R_MERC)) - Math.PI / 2) * 180 / Math.PI, lon: x / R_MERC * 180 / Math.PI};
}
// bounds as the server writes them, [[south, west], [north, east]], as a rectangle of web-map metres
function rectOf(b) {
  if (!Array.isArray(b) || b.length !== 2) return null;
  const a = merc(+b[0][0], +b[0][1]), c = merc(+b[1][0], +b[1][1]);
  if (![a.x, a.y, c.x, c.y].every(Number.isFinite) || c.x <= a.x || c.y <= a.y) return null;
  return {x0: a.x, y0: a.y, x1: c.x, y1: c.y};
}
function rampAt(t) {
  t = Math.min(1, Math.max(0, t));
  for (let k = 1; k < RAMP.length; k++) {
    const [t0, c0] = RAMP[k - 1], [t1, c1] = RAMP[k];
    if (t <= t1) { const f = (t - t0) / (t1 - t0); return c0.map((v, i) => Math.round(v + (c1[i] - v) * f)); }
  }
  return RAMP[RAMP.length - 1][1].slice();
}
// 256 colours (RGBA) for the grey values: 0 and 1 are no data and clear; 2 is black, 255 white
function lutOf(look) {
  const out = new Uint8ClampedArray(256 * 4);
  for (let v = 2; v < 256; v++) {
    const c = look === "color" ? rampAt((v - 2) / 253) : [v, v, v], i = v * 4;
    out[i] = c[0]; out[i + 1] = c[1]; out[i + 2] = c[2]; out[i + 3] = 255;
  }
  return out;
}
function paintLut(data, lut) {           // RGBA pixels of a grey picture, in place
  for (let i = 0; i < data.length; i += 4) {
    const j = data[i] * 4;
    data[i] = lut[j]; data[i + 1] = lut[j + 1]; data[i + 2] = lut[j + 2]; data[i + 3] = lut[j + 3];
  }
  return data;
}
function localDate(iso) { return new Date(Date.parse(iso) + OFFSET); }
function whenAr(iso) {                   // «السبت 12 كانون الأول · 17:16 بتوقيت بغداد»
  const d = localDate(iso);
  if (!Number.isFinite(d.getTime())) return "";
  return `${DAYS_AR[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS_AR[d.getUTCMonth()]} · ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} بتوقيت بغداد`;
}
function clockAr(iso) { const d = localDate(iso); return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`; }
function dateEn(iso) {                   // "12 DEC 2026 · 17:16 UTC+3"
  const d = localDate(iso);
  if (!Number.isFinite(d.getTime())) return "";
  return `${d.getUTCDate()} ${MONTHS_EN[d.getUTCMonth()]} ${d.getUTCFullYear()} · ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} UTC+3`;
}
function satName(p) {
  return String((p && p.platform) || "Sentinel-1").replace(/sentinel-(\w+)/i, (m, x) => "Sentinel-" + x.toUpperCase());
}
// The exported picture's area: the map's view, widened to the picture's shape around its middle (nothing
// seen is cut), as web-map metres; `limit` (the pass's frame) keeps it from growing past the picture.
function areaFor(view, aspect, limit) {
  let {x0, y0, x1, y1} = view;
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  let w = x1 - x0, h = y1 - y0;
  if (w / h < aspect) w = h * aspect; else h = w / aspect;
  if (limit) {
    const lw = limit.x1 - limit.x0, lh = limit.y1 - limit.y0;
    if (w > lw || h > lh) { const k = Math.min(lw / w, lh / h); w *= k; h *= k; }
  }
  return {x0: cx - w / 2, y0: cy - h / 2, x1: cx + w / 2, y1: cy + h / 2};
}
// where a picture with frame `img` (web-map metres) and size iw x ih goes on a canvas W x H showing `area`
function placeOf(img, iw, ih, area, W, H) {
  const x0 = Math.max(img.x0, area.x0), x1 = Math.min(img.x1, area.x1);
  const y0 = Math.max(img.y0, area.y0), y1 = Math.min(img.y1, area.y1);
  if (x1 <= x0 || y1 <= y0) return null;
  const u = x => (x - img.x0) / (img.x1 - img.x0) * iw, v = y => (img.y1 - y) / (img.y1 - img.y0) * ih;
  const X = x => (x - area.x0) / (area.x1 - area.x0) * W, Y = y => (area.y1 - y) / (area.y1 - area.y0) * H;
  return {sx: u(x0), sy: v(y1), sw: u(x1) - u(x0), sh: v(y0) - v(y1), dx: X(x0), dy: Y(y1), dw: X(x1) - X(x0), dh: Y(y0) - Y(y1)};
}
function pointOn(area, W, H, lat, lon) {
  const m = merc(lat, lon);
  return {x: (m.x - area.x0) / (area.x1 - area.x0) * W, y: (area.y1 - m.y) / (area.y1 - area.y0) * H};
}
// ground metres per canvas pixel in the middle of the area
function metresPerPx(area, W) {
  const lat = unmerc(0, (area.y0 + area.y1) / 2).lat;
  return (area.x1 - area.x0) / W * Math.cos(lat * Math.PI / 180);
}
// a distance bar: the longest 1, 2 or 5 x 10^k metres not longer than `maxPx`
function scaleBar(mpp, maxPx) {
  let best = null;
  for (let k = 1; k <= 6; k++) for (const f of [1, 2, 5]) {
    const m = f * 10 ** k, px = m / mpp;
    if (px <= maxPx && (!best || m > best.metres)) best = {metres: m, px};
  }
  if (!best) best = {metres: 10, px: 10 / mpp};
  best.label = best.metres >= 1000 ? `${best.metres / 1000} km` : `${best.metres} m`;
  return best;
}
// the ground width of a ship's close-up in the picture: its length about two and a half times
function insetSpan(lenM) { return Math.min(1200, Math.max(450, (+lenM || 0) * 2.6)); }
// the ships to show close up: those chosen, in their order; else the two longest new ones in the area
function pickShips(ships, area, chosen, n = 2) {
  const inside = s => { const m = merc(+s.lat, +s.lon); return m.x > area.x0 && m.x < area.x1 && m.y > area.y0 && m.y < area.y1; };
  const usable = s => s && s.chip && Array.isArray(s.chip_bounds) && Number.isFinite(+s.lat) && Number.isFinite(+s.lon) && inside(s);
  if (chosen && chosen.length) return chosen.map(k => ships[k]).filter(usable).slice(0, MAX_INSETS);
  return ships.filter(s => usable(s) && !(+s.seen_before > 0)).sort((a, b) => (+b.len_m || 0) - (+a.len_m || 0)).slice(0, n);
}
const overlap = (a, b, gap = 0) => a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;
// Where the close-ups go: beside each ship's frame, inside the picture with a margin, clear of the title,
// of each other and of the frames, as near the ship as can be; null where none fits.
function placeInsets(targets, W, H, o) {
  const placed = [], m = o.margin, gap = o.gap;
  for (const t of targets) {
    let best = null;
    for (let tries = 0; tries < 3 && !best; tries++) {
      const k = [1, 0.85, 0.7][tries], w = o.w * k, h = o.h * k;
      for (const fy of [-1.25, -0.8, -0.35, 0, 0.35, 0.8, 1.25]) for (const fx of [-1.3, -0.75, 0, 0.75, 1.3]) {
        if (Math.abs(fx) < 0.5 && Math.abs(fy) < 0.5) continue;
        const cx = t.x + fx * (w + gap) * 1.1, cy = t.y + fy * (h + gap);
        const r = {x: cx - w / 2, y: cy - h / 2, w, h};
        if (r.x < m || r.y < m || r.x + w > W - m || r.y + h > H - m) continue;
        if (o.avoid.some(a => overlap(r, a, gap)) || placed.some(p => p && overlap(r, p, gap))) continue;
        if (targets.some(u => overlap(r, {x: u.x - u.s / 2, y: u.y - u.s / 2, w: u.s, h: u.s}, gap))) continue;
        const d = Math.hypot(cx - t.x, cy - t.y) + (fy > 0 ? 8 : 0);     // a little above rather than below
        if (!best || d < best.d) best = {d, r};
      }
    }
    placed.push(best ? best.r : null);
  }
  return placed;
}
// the line between a frame and its close-up: from the edge of one to the edge of the other
function edgeTowards(r, px, py) {
  const cx = r.x + r.w / 2, cy = r.y + r.h / 2, dx = px - cx, dy = py - cy;
  if (!dx && !dy) return {x: cx, y: cy};
  const k = Math.min(dx ? (r.w / 2) / Math.abs(dx) : Infinity, dy ? (r.h / 2) / Math.abs(dy) : Infinity);
  return {x: cx + dx * k, y: cy + dy * k};
}
function linkBetween(a, b) {
  const ac = {x: a.x + a.w / 2, y: a.y + a.h / 2}, bc = {x: b.x + b.w / 2, y: b.y + b.h / 2};
  return [edgeTowards(a, bc.x, bc.y), edgeTowards(b, ac.x, ac.y)];
}
const hasArabic = s => /[؀-ۿ]/.test(String(s || ""));
function exportName(p) {
  const d = localDate(p.time);
  return `rasad-radar-${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}-${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}.jpg`;
}
RD._ = {parseRoute, merc, unmerc, rectOf, rampAt, lutOf, paintLut, whenAr, dateEn, satName, areaFor, placeOf, pointOn,
  metresPerPx, scaleBar, insetSpan, pickShips, placeInsets, linkBetween, edgeTowards, exportName, hasArabic,
  RAMP, SIZES, MARKS, DEFAULT_EXPORT, PIECE_ZOOM, CHIP_ZOOM, MAX_INSETS};
if (typeof document === "undefined") return;       // Node: only the helpers above

/* ------------------------------------------------------------------ the page's own helpers */
const el = s => document.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"}[c]));
const say = m => { if (typeof toast === "function") toast(m); };
const goRoute = h => { if (typeof setRoute === "function") setRoute(h); else location.hash = h; };
const back = to => { if (typeof leave === "function") leave(to); else goRoute(to); };
const mapOf = () => (typeof S === "object" && S && S.map) ? S.map : null;
const privateApp = () => typeof S === "object" && S && S.mode === "private" && typeof access === "function";
const getFile = (name, opts = {}) => privateApp() ? access().fetch(name, opts) : fetch(name, opts);
const lsGet = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
const LAT_FONT = '"Chakra Petch","IBM Plex Sans Arabic",ui-monospace,sans-serif';
const AR_FONT = '"Noto Kufi Arabic","IBM Plex Sans Arabic",system-ui,sans-serif';
const svg = d => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICON = {
  radar: svg('<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><path d="M12 12l6.4-6.4"/>'),
  save: svg('<path d="M12 3v12M7 10l5 5 5-5"/><path d="M4 17v3h16v-3"/>'),
  heat: svg('<path d="M12 3c1 3.5 5 5.5 5 10a5 5 0 01-10 0c0-2 1-3.2 2-4.2.3 1.6 1 2.4 2 2.7C10.6 9 11 6 12 3z"/>'),
  sat: svg('<path d="M4 20l4-4M13 7l4 4M9 11l4-4 4 4-4 4z"/><path d="M15 3l6 6"/>'),
  fit: svg('<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>'),
};

/* ------------------------------------------------------------------ state */
const R = {
  index: null, at: 0, passes: [], pick: 0, want: null, ships: [], shipsOf: null,
  look: lsGet("firms-radar-look", "color") === "gray" ? "gray" : "color",
  chosen: [],                         // indexes of the ships chosen for the picture, in order
  focus: null,                        // the ship whose card is open in the panel
  open: false, home: null, layers: null, fitted: null, hidFires: false, busyPass: null,
  base: null, pieces: new Map(), chips: new Map(), luts: {}, seq: 0,
};
const lut = look => R.luts[look] || (R.luts[look] = lutOf(look));
const grey = p => p && p.look === "grey";

/* ------------------------------------------------------------------ routes */
RD.route = function (h) {
  const r = parseRoute(h);
  if (!r) return false;
  R.want = r.id;
  openSection();
  return true;
};
RD.isOpen = () => R.open;
RD.busy = () => R.open;
RD.leave = function () {
  if (!R.open) return;
  R.open = false;
  closePasses();
  if (R.home) { R.home.hidden = true; R.home.innerHTML = ""; }
  const m = mapOf();
  if (m) {
    if (R.layers) for (const k of Object.keys(R.layers)) m.removeLayer(R.layers[k]);
    m.off("zoomend moveend", onMapMove);
    if (R.hidFires && typeof S === "object" && S.layer && !m.hasLayer(S.layer)) S.layer.addTo(m);
    m.getContainer().classList.remove("rd-on");
  }
  R.hidFires = false;
};
RD.escape = function () {
  const shot = el("#shot");
  if (shot && !shot.hidden && shot.dataset.rd) { shot.hidden = true; delete shot.dataset.rd; return; }
  if (R.focus != null) { R.focus = null; if (current()) drawShips(current(), R.ships); renderHome(); return; }
  back("");
};
RD.go = function (hash) { goRoute(hash || "rd"); };
RD.show = function (lat, lon) {         // from the search at the top: the map goes there, nothing is put on it
  if (!Number.isFinite(+lat) || !Number.isFinite(+lon)) return;
  if (decodeURIComponent(location.hash.slice(1)) !== "rd") RD.go("rd");
  const m = mapOf();
  if (m) { if (typeof centreOn === "function") centreOn(+lat, +lon, 12, false); else m.setView([+lat, +lon], 12, {animate: false}); }
  if (typeof flashPoint === "function") flashPoint(+lat, +lon, 150);
};
RD.open = p => p && RD.show(p.lat, p.lon);

/* ------------------------------------------------------------------ the section */
function ensureLayers() {
  const m = mapOf(), L = root.L;
  if (!m || !L) return false;
  if (!R.layers) {
    for (const [name, z] of [["rdBase", 380], ["rdPieces", 385], ["rdChips", 390]]) {
      if (!m.getPane(name)) { const pane = m.createPane(name); pane.style.zIndex = z; pane.style.pointerEvents = "none"; }
    }
    R.layers = {base: L.layerGroup(), pieces: L.layerGroup(), chips: L.layerGroup(), ships: L.layerGroup()};
  }
  for (const k of Object.keys(R.layers)) if (!m.hasLayer(R.layers[k])) R.layers[k].addTo(m);
  return true;
}
function openSection() {
  if (!ensureLayers()) return;
  const m = mapOf();
  if (!R.open) {
    R.open = true;
    if (typeof S === "object" && S.layer && m.hasLayer(S.layer)) { m.removeLayer(S.layer); R.hidFires = true; }
    m.on("zoomend moveend", onMapMove);
    m.getContainer().classList.add("rd-on");
  }
  showHome();
  loadIndex().then(() => {
    if (!R.open) return;
    const at = R.want ? R.passes.findIndex(p => p.id === R.want) : 0;
    choose(at >= 0 ? at : 0);
  });
}
async function loadIndex(force) {
  if (R.index && !force && Date.now() - R.at < 10 * 60e3) return R.index;
  try {
    const r = await getFile("radar/index.json?t=" + Date.now(), {cache: "no-store"});
    R.index = r.ok ? await r.json() : {passes: []};
  } catch (e) { R.index = R.index || {passes: []}; }
  R.at = Date.now();
  R.passes = (Array.isArray(R.index.passes) ? R.index.passes : []).filter(p => p && p.image && rectOf(p.bounds));
  return R.index;
}
async function shipsOf(p) {
  if (R.shipsOf === p.id) return R.ships;
  let ships = [];
  try { const r = await getFile("radar/" + p.data); ships = r.ok ? ((await r.json()).ships || []) : []; } catch (e) {}
  R.shipsOf = p.id; R.ships = ships;
  return ships;
}
function choose(k) {
  const p = R.passes[k];
  R.pick = Math.max(0, Math.min(k, R.passes.length - 1));
  if (!p) { renderHome(); return; }
  if (R.busyPass !== p.id) { R.chosen = []; R.focus = null; closePasses(); }
  R.busyPass = p.id;
  renderHome();
  drawPass(p);
}
const current = () => R.passes[R.pick] || null;

/* ------------------------------------------------------------------ pictures: grey from the server, painted here */
async function loadImage(name) {
  const r = await getFile("radar/" + name);
  if (!r.ok) throw new Error("HTTP " + r.status);
  const url = URL.createObjectURL(await r.blob());
  try {
    const img = new Image();
    img.decoding = "async";
    await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error("picture")); img.src = url; });
    return img;
  } finally { setTimeout(() => URL.revokeObjectURL(url), 30e3); }
}
function paint(img, look) {              // the grey picture in a look, on a canvas of its own size; 0 and 1 clear
  const c = document.createElement("canvas");
  c.width = img.naturalWidth || img.width; c.height = img.naturalHeight || img.height;
  const g = c.getContext("2d", {willReadFrequently: true});
  g.drawImage(img, 0, 0);
  try {
    const d = g.getImageData(0, 0, c.width, c.height);
    paintLut(d.data, lut(look));
    g.putImageData(d, 0, 0);
  } catch (e) { /* no pixel access (an old browser): the grey as it is */ }
  return c;
}
const free = c => { if (c && c.width) { c.width = 0; c.height = 0; } };
let CanvasOverlay = null;
function overlayOf(canvas, bounds, opts) {      // a canvas laid on the map like a picture (as Leaflet's svgOverlay)
  const L = root.L;
  if (!CanvasOverlay) CanvasOverlay = L.ImageOverlay.extend({
    _initImage: function () {
      const e = this._image = this._url;
      L.DomUtil.addClass(e, "leaflet-image-layer");
      if (this._zoomAnimated) L.DomUtil.addClass(e, "leaflet-zoom-animated");
      if (this.options.className) L.DomUtil.addClass(e, this.options.className);
      e.onselectstart = L.Util.falseFn; e.onmousemove = L.Util.falseFn;
    },
  });
  return new CanvasOverlay(canvas, bounds, opts);
}
function closePasses() {
  if (R.layers) for (const k of ["base", "pieces", "chips", "ships"]) R.layers[k].clearLayers();
  if (R.base) free(R.base.canvas);
  R.base = null;
  for (const v of R.pieces.values()) free(v.canvas);
  R.pieces.clear();
  R.chips.clear();
}
async function drawPass(p) {
  const seq = ++R.seq, L = root.L, m = mapOf();
  if (!R.layers || !m) return;
  const bounds = p.bounds;
  if (R.fitted !== p.id) {                        // the strait in view the first time a pass is shown
    R.fitted = p.id;
    const b = L.latLngBounds(bounds);
    if (!m.getBounds().intersects(b) || m.getZoom() < 8) {
      let pad = {};
      try { pad = typeof fitPad === "function" ? fitPad(10) : {}; } catch (e) {}
      m.fitBounds(b, {...pad, animate: false});
    }
  }
  try {
    if (grey(p)) {
      const img = await loadImage(p.image);
      if (seq !== R.seq) return;
      const canvas = paint(img, R.look);
      R.base = {name: p.image, canvas, rect: rectOf(bounds), look: R.look};
      R.layers.base.clearLayers();
      overlayOf(canvas, bounds, {pane: "rdBase", interactive: false, className: "rd-img"}).addTo(R.layers.base);
    } else {                                      // a pass made before the grey pictures (colour): shown as it is
      R.base = {name: p.image, legacy: true, rect: rectOf(bounds)};
      R.layers.base.clearLayers();
      L.imageOverlay("radar/" + p.image, bounds, {pane: "rdBase", interactive: false, className: "rd-img rd-legacy"}).addTo(R.layers.base);
    }
  } catch (e) { say("تعذّر تحميل صورة الرادار"); }
  const ships = await shipsOf(p);
  if (seq !== R.seq) return;
  drawShips(p, ships);
  renderHome();
  onMapMove();
}
function shipColor(s, k) {
  if (R.focus === k) return "#ffffff";
  if (R.chosen.includes(k)) return MARKS[exportSettings().mark] || MARKS.green;
  return (+s.seen_before || 0) > 0 ? "#9fb0c8" : "#ffd60a";
}
function drawShips(p, ships) {
  const L = root.L;
  R.layers.ships.clearLayers();
  ships.forEach((s, k) => {
    if (!Number.isFinite(+s.lat) || !Number.isFinite(+s.lon)) return;
    const on = R.chosen.includes(k) || R.focus === k;
    // a ring a finger can find: a clear disc around the drawn one takes the tap
    L.circleMarker([+s.lat, +s.lon], {radius: 16, weight: 0, opacity: 0, fillOpacity: 0, fill: true})
      .on("click", () => focusShip(k)).addTo(R.layers.ships);
    L.circleMarker([+s.lat, +s.lon], {radius: on ? 11 : 7, weight: on ? 3 : 2, fill: false, color: shipColor(s, k), interactive: false,
      dashArray: (+s.seen_before || 0) > 0 && !on ? "3 3" : null}).addTo(R.layers.ships);
  });
}
function focusShip(k) {
  R.focus = k;
  const p = current();
  if (p) drawShips(p, R.ships);
  renderHome();
  if (R.home) R.home.scrollTop = 0;
  if (typeof sheetTo === "function" && typeof S === "object" && S.sheet === "peek") sheetTo("half");
}
// the pieces in view (from zoom 11) and the close-ups (from zoom 13), painted in the look
function onMapMove() {
  const p = current(), m = mapOf();
  if (!R.open || !p || !m || !R.layers) return;
  const z = m.getZoom(), view = m.getBounds().pad(0.15);
  if (grey(p) && z >= PIECE_ZOOM && Array.isArray(p.pieces)) {
    for (const t of p.pieces) {
      if (!Array.isArray(t.bounds) || !view.intersects(root.L.latLngBounds(t.bounds))) continue;
      if (!R.pieces.has(t.name)) loadPiece(p, t);
    }
  } else if (R.layers.pieces.getLayers().length) {
    R.layers.pieces.clearLayers();
    for (const v of R.pieces.values()) free(v.canvas);
    R.pieces.clear();
  }
  const chipsOn = z >= CHIP_ZOOM;
  if (chipsOn && !R.layers.chips.getLayers().length) {
    R.ships.forEach((s, k) => {
      if (!s.chip || !Array.isArray(s.chip_bounds)) return;
      chipCanvas(p, s).then(c => {
        if (c && R.open && current() === p && mapOf().getZoom() >= CHIP_ZOOM)
          overlayOf(c, s.chip_bounds, {pane: "rdChips", interactive: false, className: "rd-chip"}).addTo(R.layers.chips);
      });
    });
  } else if (!chipsOn && R.layers.chips.getLayers().length) R.layers.chips.clearLayers();
}
async function loadPiece(p, t) {
  const entry = {name: t.name, rect: rectOf(t.bounds), canvas: null, look: R.look, at: Date.now()};
  R.pieces.set(t.name, entry);
  try {
    const img = await loadImage(t.name);
    if (!R.open || current() !== p || R.pieces.get(t.name) !== entry) return;
    entry.canvas = paint(img, R.look);
    entry.layer = overlayOf(entry.canvas, t.bounds, {pane: "rdPieces", interactive: false, className: "rd-img"}).addTo(R.layers.pieces);
    // a phone's memory: the pieces furthest from the view go first
    if (R.pieces.size > MAX_PIECES) {
      const c = mapOf().getCenter(), mc = merc(c.lat, c.lng);
      const far = [...R.pieces.values()].filter(v => v.canvas && v !== entry)
        .sort((a, b) => dist(b.rect, mc) - dist(a.rect, mc))[0];
      if (far) { if (far.layer) R.layers.pieces.removeLayer(far.layer); free(far.canvas); R.pieces.delete(far.name); }
    }
  } catch (e) { R.pieces.delete(t.name); }
}
const dist = (r, c) => Math.hypot((r.x0 + r.x1) / 2 - c.x, (r.y0 + r.y1) / 2 - c.y);
// a ship's close-up in the look (its canvas, kept), or null
async function chipCanvas(p, s) {
  if (!s.chip) return null;
  const key = s.chip + "|" + R.look, have = R.chips.get(key);
  if (have) return have;
  const job = (async () => {
    try {
      const img = await loadImage(s.chip);
      if (grey(p)) return paint(img, R.look);
      const c = document.createElement("canvas");             // colour close-ups of an older pass: as they are
      c.width = img.naturalWidth; c.height = img.naturalHeight; c.getContext("2d").drawImage(img, 0, 0);
      return c;
    } catch (e) { return null; }
  })();
  R.chips.set(key, job);
  return job;
}
function setLook(look) {
  if (look === R.look) return;
  R.look = look;
  lsSet("firms-radar-look", look);
  const p = current();
  R.layers.pieces.clearLayers(); R.layers.chips.clearLayers();
  for (const v of R.pieces.values()) free(v.canvas);
  R.pieces.clear(); R.chips.clear();
  mapOf().getContainer().classList.toggle("rd-gray", look === "gray");
  if (p) drawPass(p);
}

/* ------------------------------------------------------------------ a ship's card, at the top of the panel */
function shipCardHTML(p, s, k) {
  const before = +s.seen_before || 0, on = R.chosen.includes(k);
  const chip = s.chip ? `<div class="rd-chipbox"><div class="rd-chipimg" data-chip="${k}"></div><span class="rd-n" dir="ltr">N ↑</span><span class="rd-s" dir="ltr"><i></i>500 m</span></div>` : "";
  return `<div class="rd-focus"><div class="rd-fhead"><b>هدف في صورة الرادار</b>
      <button type="button" class="rd-x" data-act="unfocus" aria-label="إغلاق">✕</button></div>${chip}
    <div>طوله التقريبي ${esc(s.len_m)} م</div>
    ${before ? `<div class="rd-dim">ظهر في الموضع نفسه في ${before === 1 ? "مرور سابق" : before === 2 ? "مرورين سابقين" : before + " مرورات سابقة"}: قد يكون منصة أو صخرة أو سفينة راسية</div>` : ""}
    <div class="rd-dim"><bdi dir="ltr">${(+s.lat).toFixed(4)}, ${(+s.lon).toFixed(4)}</bdi> · <bdi dir="ltr">${esc(satName(p))}</bdi> · ${esc(clockAr(p.time))}</div>
    <div class="rd-acts">
      ${s.chip ? `<button type="button" class="rd-btn${on ? " on" : ""}" data-act="ship-pick">${on ? "✓ في الصورة المصدّرة · إزالة" : "＋ أضف إلى الصورة المصدّرة"}</button>` : `<span class="rd-dim">لا صورة مقرّبة لهذا الهدف، فلا يُكبَّر في الصورة المصدّرة</span>`}
      <button type="button" class="rd-btn" data-act="ship-heat">${ICON.heat} الصور الحرارية هنا</button>
      <button type="button" class="rd-btn" data-act="ship-sat">${ICON.sat} صور الأقمار هنا</button>
    </div>
    <div class="rd-dim rd-small">الرادار يرى السفينة ولا يرى النار أو الدخان: الصور الحرارية تُظهر الحرارة، والدخان يُرى نهاراً.</div></div>`;
}
function shipAction(act, k) {
  const p = current(), s = R.ships[k];
  if (!p || !s) return;
  if (act === "pick") {
    const at = R.chosen.indexOf(k);
    if (at >= 0) R.chosen.splice(at, 1);
    else if (R.chosen.length >= MAX_INSETS) { say("أربع سفن على الأكثر في الصورة"); return; }
    else R.chosen.push(k);
    drawShips(p, R.ships);
    renderHome();
  } else if (act === "heat") {
    if (!(root.TH && TH.available && TH.ready && TH._)) { say("الصور الحرارية غير متاحة الآن"); return; }
    const t = Date.parse(p.time), now = Date.now();
    TH.go(TH._.routeOf({lat: +s.lat, lon: +s.lon, from: TH._.floorStep(t - 2 * HOUR), to: TH._.floorStep(Math.min(now - 20 * 60e3, t + HOUR)),
      name: "هدف رادار " + clockAr(p.time)}));
  } else if (act === "sat") {
    if (!(root.BA && BA.available && BA.open)) { say("صور الأقمار غير متاحة الآن"); return; }
    BA.open({lat: +s.lat, lon: +s.lon, name: "هدف رادار", half: 1});
  } else if (act === "fly") {
    const m = mapOf();
    if (typeof centreOn === "function") centreOn(+s.lat, +s.lon, 14, true); else m.setView([+s.lat, +s.lon], 14);
    focusShip(k);
  }
}

/* ------------------------------------------------------------------ the workspace in the panel */
function showHome() {
  if (!R.home) {
    R.home = document.createElement("section");
    R.home.id = "rdHome";
    R.home.className = "rd-home dview";
    R.home.setAttribute("aria-label", "رادار هرمز");
    R.home.addEventListener("click", onHomeClick);
    const panel = el("#panel");
    if (panel && panel.insertBefore) panel.insertBefore(R.home, panel.firstChild); else document.body.appendChild(R.home);
  }
  R.home.hidden = false;
  renderHome();
}
function renderHome() {
  if (!R.home || !R.open) return;
  const p = current(), n = R.passes.length;
  const lookBtn = (k, t) => `<button class="btn" type="button" data-act="look" data-look="${k}" aria-pressed="${R.look === k}">${t}</button>`;
  const head = `<div class="rd-hero"><span class="rd-kicker">${ICON.radar} رادار هرمز</span>
      <b>صور رادار Sentinel-1 للمضيق</b>
      <p>ترى السفن ليلاً ونهاراً ومن خلال الغيوم. لا ترى النار أو الدخان أو اسم السفينة.</p></div>`;
  if (!R.index) { R.home.innerHTML = `<div class="rd-card0">${head}<p class="rd-dim">جارٍ تحميل صور الرادار…</p></div>`; return; }
  if (!p) { R.home.innerHTML = `<div class="rd-card0">${head}<p class="rd-dim">لا توجد صورة رادار بعد. تظهر هنا بعد ساعات من مرور القمر فوق المضيق.</p></div>`; return; }
  const ships = R.shipsOf === p.id ? R.ships : [];
  const listed = ships.map((s, k) => ({s, k})).filter(o => o.s.chip && !(+o.s.seen_before > 0))
    .sort((a, b) => (+b.s.len_m || 0) - (+a.s.len_m || 0)).slice(0, 12);
  const row = o => `<button type="button" class="rd-ship${R.chosen.includes(o.k) ? " on" : ""}" data-act="fly" data-ship="${o.k}">
      <span class="rd-thumb" data-thumb="${o.k}"></span><b>≈ ${esc(o.s.len_m)} م</b>
      <small><bdi dir="ltr">${(+o.s.lat).toFixed(3)}, ${(+o.s.lon).toFixed(3)}</bdi></small></button>`;
  const others = R.passes.slice(0, 10).map((q, k) => `<button type="button" class="rd-pass${k === R.pick ? " on" : ""}" data-act="pass" data-pass="${k}">
      <b>${esc(whenAr(q.time).replace(" بتوقيت بغداد", ""))}</b><small>${+q.ships || 0} هدفاً · <bdi dir="ltr">${esc(satName(q))}</bdi></small></button>`).join("");
  const chosen = R.chosen.length, focus = R.focus != null && ships[R.focus] ? shipCardHTML(p, ships[R.focus], R.focus) : "";
  R.home.innerHTML = `<div class="rd-card0">${focus}${head}
    <div class="rd-now"><b>${esc(whenAr(p.time))}</b>
      <span><bdi dir="ltr">${esc(satName(p))}</bdi> · ${+p.ships || 0} هدفاً${p.facts && p.facts.data_share < 0.9 ? ` · تغطي ${Math.round(p.facts.data_share * 100)}% من المضيق` : ""}</span>
      <span class="rd-nav"><button class="btn" type="button" data-act="older" ${R.pick >= n - 1 ? "disabled" : ""}>‹ أقدم</button>
        <button class="btn" type="button" data-act="newer" ${R.pick <= 0 ? "disabled" : ""}>أحدث ›</button>
        <button class="btn" type="button" data-act="fit" title="المضيق كله">${ICON.fit}</button></span></div>
    <div class="rd-row" role="group" aria-label="ألوان الصورة">${lookBtn("color", "ملونة")}${lookBtn("gray", "أبيض وأسود")}</div>
    <button class="btn primary rd-export" type="button" data-act="export">${ICON.save} تصدير الصورة</button>
    <p class="rd-dim rd-small">${chosen ? `${chosen === 1 ? "سفينة واحدة مختارة" : chosen === 2 ? "سفينتان مختارتان" : chosen + " سفن مختارة"} للصورة · <button type="button" class="rd-link" data-act="clear">إلغاء الاختيار</button>`
      : "الصورة تُصدَّر كما تظهر الخريطة الآن. المس سفينة ثم «أضف إلى الصورة» لتظهر مكبّرة بجانبها، أو تُختار أطول سفينتين تلقائياً."}</p>
    ${listed.length ? `<p class="rd-label">أطول الأهداف الجديدة</p><div class="rd-ships">${listed.map(row).join("")}</div>` : ""}
    <details class="rd-help"><summary>كيف أعرف إن كانت السفينة تحترق؟</summary>
      <p>الرادار يرى السفن من خلال الغيوم والدخان، فلا يرى النار ولا الدخان. افتح بطاقة السفينة ثم «الصور الحرارية هنا»: النار تظهر حرارة في الصور كل 10 دقائق، والدخان الكبير خطاً رمادياً يمتد نهاراً. و«صور الأقمار هنا» تُظهر الدخان بدقة 10 أمتار يوم مرور القمر.</p>
      <p>الخط الباهت قرب سفينة في صورة الرادار يكون غالباً أثر حركة على الماء، لا دخاناً.</p></details>
    ${n > 1 ? `<p class="rd-label">الصور السابقة</p><div class="rd-passes">${others}</div>` : ""}
  </div>`;
  for (const o of listed) chipCanvas(p, o.s).then(c => {
    const box = R.home && R.home.querySelector(`[data-thumb="${o.k}"]`);
    if (c && box && !box.firstChild) { const i = document.createElement("img"); i.src = c.toDataURL("image/png"); i.alt = ""; box.appendChild(i); }
  });
  if (focus && ships[R.focus].chip) chipCanvas(p, ships[R.focus]).then(c => {
    const box = R.home && R.home.querySelector(`[data-chip="${R.focus}"]`);
    if (c && box && !box.firstChild) { const i = document.createElement("img"); i.src = c.toDataURL("image/png"); i.alt = "صورة رادار مقرّبة للهدف"; box.appendChild(i); }
  });
}
function onHomeClick(e) {
  const b = e.target.closest("[data-act]");
  if (!b || b.disabled) return;
  const act = b.dataset.act;
  if (act === "older") choose(R.pick + 1);
  else if (act === "newer") choose(R.pick - 1);
  else if (act === "pass") choose(+b.dataset.pass);
  else if (act === "look") { setLook(b.dataset.look); renderHome(); }
  else if (act === "fly") shipAction("fly", +b.dataset.ship);
  else if (act === "unfocus") { R.focus = null; if (current()) drawShips(current(), R.ships); renderHome(); }
  else if (act.startsWith("ship-") && R.focus != null) shipAction(act.slice(5), R.focus);
  else if (act === "clear") { R.chosen = []; if (current()) drawShips(current(), R.ships); renderHome(); }
  else if (act === "export") openExport();
  else if (act === "fit") {
    const p = current(), m = mapOf();
    if (p && m) { let pad = {}; try { pad = typeof fitPad === "function" ? fitPad(10) : {}; } catch (er) {} m.fitBounds(root.L.latLngBounds(p.bounds), {...pad, animate: true}); }
  }
}

/* ------------------------------------------------------------------ the picture to save */
function exportSettings() { return {...DEFAULT_EXPORT, ...lsGet("firms-radar-export", {})}; }
function openExport() {
  const p = current(), box = el("#shot");
  if (!p || !box) return;
  const o = exportSettings();
  const opt = (name, k, t, on) => `<label class="rd-opt"><input type="radio" name="${name}" value="${k}"${on ? " checked" : ""}> ${t}</label>`;
  const chk = (name, t, on) => `<label class="rd-opt"><input type="checkbox" name="${name}"${on ? " checked" : ""}> ${t}</label>`;
  const n = R.chosen.length;
  box.dataset.rd = "1";
  box.innerHTML = `<form class="rd-form" id="rdForm">
    <b class="rd-ftitle">تصدير صورة الرادار</b>
    <p class="rd-dim">${esc(whenAr(p.time))} · المنطقة الظاهرة في الخريطة الآن</p>
    <label class="rd-field">العنوان<input name="title" maxlength="60" value="${esc(o.title)}" autocomplete="off"></label>
    <div class="rd-group"><span>الشكل</span>${opt("size", "wide", 'عريضة <bdi dir="ltr">1920×1080</bdi>', o.size !== "square")}${opt("size", "square", 'مربعة <bdi dir="ltr">1920×1920</bdi>', o.size === "square")}</div>
    <div class="rd-group"><span>الألوان</span>${opt("look", "color", "ملونة", R.look === "color")}${opt("look", "gray", "أبيض وأسود", R.look === "gray")}</div>
    <div class="rd-group"><span>لون الإطارات</span>${Object.keys(MARKS).map(k => opt("mark", k, `<i class="rd-sw" style="background:${MARKS[k]}"></i>${MARK_WORDS[k]}`, o.mark === k)).join("")}</div>
    <div class="rd-group">${chk("date", "التاريخ والوقت", o.date)}${chk("map", "الشمال ومقياس المسافة", o.map)}${chk("length", "الطول التقريبي للسفن", o.length)}${chk("logo", "الشعار", o.logo)}</div>
    <p class="rd-dim">${n ? `السفن المكبّرة: ${n === 1 ? "سفينة واحدة اخترتها" : n === 2 ? "سفينتان اخترتهما" : n + " سفن اخترتها"}.` : "السفن المكبّرة: أطول سفينتين جديدتين في المنطقة الظاهرة. لتختار بنفسك: المس سفينة ثم «أضف إلى الصورة»."}</p>
    <div class="rd-fbtns"><button class="btn primary" type="submit">${ICON.save} اصنع الصورة</button><button class="btn" type="button" data-x>إلغاء</button></div>
  </form>`;
  box.hidden = false;
  const form = el("#rdForm");
  form.querySelector("[data-x]").onclick = () => { box.hidden = true; delete box.dataset.rd; };
  form.onsubmit = ev => {
    ev.preventDefault();
    const f = form.elements, val = name => (form.querySelector(`input[name="${name}"]:checked`) || {}).value;
    const next = {title: f.title.value.trim(), size: val("size") || "wide", mark: val("mark") || "green",
      date: f.date.checked, map: f.map.checked, length: f.length.checked, logo: f.logo.checked};
    lsSet("firms-radar-export", next);
    const look = val("look") || R.look;
    const view = viewArea();
    delete box.dataset.rd;
    if (look !== R.look) { setLook(look); renderHome(); }
    if (typeof presentPicture === "function")
      presentPicture(() => makePicture(p, next, view), exportName(p), "صورة رادار هرمز", "جارٍ تجهيز صورة الرادار…");
  };
}
// the part of the map in view (not under the panel, the bars or the sheet), as web-map metres
function viewArea() {
  const m = mapOf(), size = m.getSize();
  let pd = {top: 0, left: 0, right: 0, bottom: 0};
  try { if (typeof mapPad === "function") pd = mapPad(); } catch (e) {}
  const x0 = Math.max(0, pd.left), y0 = Math.max(0, pd.top);
  const x1 = Math.max(x0 + 60, size.x - Math.max(0, pd.right)), y1 = Math.max(y0 + 60, size.y - Math.max(0, pd.bottom));
  const nw = m.containerPointToLatLng([x0, y0]), se = m.containerPointToLatLng([x1, y1]);
  const a = merc(nw.lat, nw.lng), b = merc(se.lat, se.lng);
  return {x0: a.x, y0: b.y, x1: b.x, y1: a.y};
}
async function makePicture(p, o, view) {
  if (document.fonts && document.fonts.ready) await Promise.race([document.fonts.ready, new Promise(r => setTimeout(r, 3000))]);
  const [W, H] = SIZES[o.size] || SIZES.wide;
  const frame = rectOf(p.bounds), area = areaFor(view, W / H, frame);
  const c = document.createElement("canvas");
  c.width = W; c.height = H;
  const g = c.getContext("2d", {willReadFrequently: true});
  const sea = lut(R.look);
  g.fillStyle = `rgb(${sea[8]},${sea[9]},${sea[10]})`;          // where there is no picture: the sea's own darkest
  g.fillRect(0, 0, W, H);
  g.imageSmoothingEnabled = true; g.imageSmoothingQuality = "high";
  // the whole strait, then its 20 m pieces where they are and the view is close enough to need them
  if (R.base && R.base.canvas) drawOn(g, R.base.canvas, R.base.rect, area, W, H);
  else if (R.base && R.base.legacy) { try { const img = await loadImage(p.image); drawOn(g, img, R.base.rect, area, W, H); } catch (e) {} }
  const mpp = metresPerPx(area, W);
  if (grey(p) && Array.isArray(p.pieces) && mpp < 30) {
    for (const t of p.pieces) {
      const r = rectOf(t.bounds);
      if (!r || !placeOf(r, 1, 1, area, W, H)) continue;
      let have = R.pieces.get(t.name), canvas = have && have.canvas && have.look === R.look ? have.canvas : null, mine = false;
      if (!canvas) { try { canvas = paint(await loadImage(t.name), R.look); mine = true; } catch (e) { continue; } }
      drawOn(g, canvas, r, area, W, H);
      if (mine) free(canvas);
    }
  }
  const unit = Math.min(W, H) / 1080, margin = Math.round(44 * unit);
  // soft dark bands at the head and the foot: the title, the logo, the bar and the credit read on any ground
  const shade = (y0, y1, a0, a1) => { const gr = g.createLinearGradient(0, y0, 0, y1); gr.addColorStop(0, `rgba(0,0,0,${a0})`); gr.addColorStop(1, `rgba(0,0,0,${a1})`); g.fillStyle = gr; g.fillRect(0, Math.min(y0, y1), W, Math.abs(y1 - y0)); };
  shade(0, 230 * unit, 0.42, 0);
  shade(H - 200 * unit, H, 0, 0.55);
  const ships = await shipsOf(p);
  const chosen = pickShips(ships, area, R.chosen.filter(k => ships[k]).length ? R.chosen : [], 2);
  const markColor = MARKS[o.mark] || MARKS.green;
  // the title block, top left (top right for an Arabic title)
  const title = o.title || "", date = o.date ? dateEn(p.time) : "";
  const rtl = hasArabic(title);
  const tSize = Math.round(62 * unit), dSize = Math.round(44 * unit);
  let titleBox = {x: 0, y: 0, w: 0, h: 0};
  if (title || date) {
    g.save();
    g.textBaseline = "top"; g.direction = rtl ? "rtl" : "ltr"; g.textAlign = rtl ? "right" : "left";
    g.shadowColor = "rgba(0,0,0,.65)"; g.shadowBlur = 12 * unit; g.fillStyle = "#ffd24a";
    const x = rtl ? W - margin : margin;
    let y = margin, wMax = 0;
    if (title) { g.font = `800 ${tSize}px ${rtl ? AR_FONT : LAT_FONT}`; fitText(g, title, W * 0.62); g.fillText(title, x, y); wMax = g.measureText(title).width; y += tSize * (rtl ? 1.45 : 1.18); }
    if (date) { g.font = `700 ${dSize}px ${LAT_FONT}`; g.direction = "ltr"; g.fillText(date, x, y); wMax = Math.max(wMax, g.measureText(date).width); y += dSize * 1.2; }
    g.restore();
    titleBox = {x: rtl ? W - margin - wMax - 12 : margin - 12, y: margin - 12, w: wMax + 24, h: y - margin + 24};
  }
  // the ships' frames and their close-ups
  const insetW = Math.round((o.size === "square" ? 380 : 330) * unit * (o.size === "square" ? 0.75 : 1)) || 330;
  const targets = chosen.map(s => {
    const at = pointOn(area, W, H, +s.lat, +s.lon), len = (+s.len_m || 100) / mpp;
    return {x: at.x, y: at.y, s: Math.max(30 * unit, Math.min(90 * unit, len * 1.7)), ship: s};
  });
  const bottomBand = {x: 0, y: H - margin - 70 * unit, w: W, h: 70 * unit + margin};
  const spots = placeInsets(targets, W, H, {w: insetW, h: Math.round(insetW * 4 / 3), margin, gap: Math.round(18 * unit),
    avoid: [titleBox, bottomBand]});
  const lineW = Math.max(3, Math.round(3.2 * unit));
  const taken = [titleBox];                       // what the logo must not cover
  for (const [i, t] of targets.entries()) {
    taken.push({x: t.x - t.s / 2 - 10, y: t.y - t.s / 2 - 10, w: t.s + 20, h: t.s + 20});
    if (spots[i]) taken.push(spots[i]);
  }
  for (const [i, t] of targets.entries()) {
    const fr = {x: t.x - t.s / 2, y: t.y - t.s / 2, w: t.s, h: t.s}, spot = spots[i];
    g.save();
    g.strokeStyle = markColor; g.lineWidth = lineW; g.shadowColor = "rgba(0,0,0,.6)"; g.shadowBlur = 6 * unit;
    g.strokeRect(fr.x, fr.y, fr.w, fr.h);
    if (spot) {
      const canvas = await chipCanvas(p, t.ship);
      g.shadowBlur = 0;
      g.fillStyle = `rgb(${sea[8]},${sea[9]},${sea[10]})`; g.fillRect(spot.x, spot.y, spot.w, spot.h);
      if (canvas) {
        const s = t.ship, span = insetSpan(s.len_m), k = 1 / Math.cos(+s.lat * Math.PI / 180);
        const m = merc(+s.lat, +s.lon), sw = span * k, sh = span * k * spot.h / spot.w;
        const inset = {x0: m.x - sw / 2, x1: m.x + sw / 2, y0: m.y - sh / 2, y1: m.y + sh / 2};
        const at = placeOf(rectOf(s.chip_bounds), canvas.width, canvas.height, inset, spot.w, spot.h);
        if (at) {
          g.save(); g.beginPath(); g.rect(spot.x, spot.y, spot.w, spot.h); g.clip();
          g.drawImage(canvas, at.sx, at.sy, at.sw, at.sh, spot.x + at.dx, spot.y + at.dy, at.dw, at.dh);
          g.restore();
          sharpen(g, spot);
        }
      }
      g.shadowColor = "rgba(0,0,0,.6)"; g.shadowBlur = 6 * unit;
      g.strokeRect(spot.x, spot.y, spot.w, spot.h);
      const [a, b] = linkBetween(fr, spot);
      g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.stroke();
      if (o.length && t.ship.len_m) {
        g.shadowBlur = 8 * unit; g.fillStyle = "#fff"; g.font = `700 ${Math.round(24 * unit)}px ${LAT_FONT}`;
        g.textAlign = "center"; g.textBaseline = "top"; g.direction = "ltr";
        g.fillText(`≈ ${t.ship.len_m} m`, spot.x + spot.w / 2, spot.y + spot.h + 8 * unit);
      }
    }
    g.restore();
  }
  // the channel's logo, the north and a distance bar, and the credit the licence asks for
  if (o.logo) await drawLogo(g, W, H, unit, margin, taken, rtl);
  if (o.map) drawNorthAndBar(g, W, H, unit, margin, mpp);
  g.save();
  g.font = `500 ${Math.round(17 * unit)}px ${LAT_FONT}`; g.fillStyle = "rgba(255,255,255,.78)"; g.textBaseline = "bottom";
  g.textAlign = "left"; g.direction = "ltr"; g.shadowColor = "rgba(0,0,0,.7)"; g.shadowBlur = 5 * unit;
  g.fillText(`${satName(p).toUpperCase()} RADAR · Contains modified Copernicus Sentinel data ${localDate(p.time).getUTCFullYear()}`, margin, H - margin * 0.55);
  g.restore();
  return await new Promise(res => c.toBlob(b => { free(c); res(b); }, "image/jpeg", 0.92));
}
function drawOn(g, src, rect, area, W, H) {
  if (!rect) return;
  const iw = src.width || src.naturalWidth, ih = src.height || src.naturalHeight;
  const at = placeOf(rect, iw, ih, area, W, H);
  if (at && at.sw > 0 && at.sh > 0) g.drawImage(src, at.sx, at.sy, at.sw, at.sh, at.dx, at.dy, at.dw, at.dh);
}
function fitText(g, text, room) {
  let size = parseFloat(g.font.match(/(\d+(?:\.\d+)?)px/)[1]);
  while (g.measureText(text).width > room && size > 18) { size *= 0.92; g.font = g.font.replace(/\d+(?:\.\d+)?px/, Math.round(size) + "px"); }
}
function sharpen(g, r) {                 // a light unsharp mask on a close-up enlarged several times
  try {
    const x = Math.round(r.x), y = Math.round(r.y), w = Math.round(r.w), h = Math.round(r.h);
    const img = g.getImageData(x, y, w, h), d = img.data, o = new Uint8ClampedArray(d);
    for (let j = 1; j < h - 1; j++) for (let i = 1; i < w - 1; i++) {
      const p = (j * w + i) * 4;
      for (let k = 0; k < 3; k++) {
        const blur = (o[p + k - 4] + o[p + k + 4] + o[p + k - 4 * w] + o[p + k + 4 * w] + 4 * o[p + k]) / 8;
        d[p + k] = o[p + k] + 0.55 * (o[p + k] - blur);
      }
    }
    g.putImageData(img, x, y);
  } catch (e) {}
}
let logoWait = null;
function logoImage() {
  if (!logoWait) logoWait = new Promise(res => {
    const img = new Image(), timer = setTimeout(() => res(null), 6000);
    img.onload = () => { clearTimeout(timer); res(img); };
    img.onerror = () => { clearTimeout(timer); res(null); };
    img.src = "logo-tile.png";
  }).then(img => { if (!img) logoWait = null; return img; });
  return logoWait;
}
// the channel's logo at the foot in the middle, or where it covers no ship, no close-up and not the title
async function drawLogo(g, W, H, unit, margin, taken, rtl) {
  const logo = await logoImage();
  if (!logo || !logo.width) return;
  const w = Math.round(230 * unit), h = w * logo.height / logo.width, foot = H - h - 40 * unit;
  const spots = [{x: (W - w) / 2, y: foot}, {x: margin, y: foot - 40 * unit}, {x: W - w - margin, y: foot - 90 * unit},
    {x: rtl ? margin : W - w - margin, y: margin}, {x: (W - w) / 2, y: margin}];
  const at = spots.find(s => !taken.some(r => overlap({x: s.x, y: s.y, w, h}, r, 8 * unit))) || spots[0];
  g.save();
  g.globalAlpha = 0.82; g.shadowColor = "rgba(0,0,0,.7)"; g.shadowBlur = 10 * unit;
  g.drawImage(logo, at.x, at.y, w, h);
  g.restore();
}
function drawNorthAndBar(g, W, H, unit, margin, mpp) {
  const bar = scaleBar(mpp, 260 * unit), x1 = W - margin, y = H - margin * 0.9;
  g.save();
  g.strokeStyle = "#fff"; g.fillStyle = "#fff"; g.lineWidth = Math.max(2, 3 * unit);
  g.shadowColor = "rgba(0,0,0,.7)"; g.shadowBlur = 6 * unit;
  g.beginPath(); g.moveTo(x1 - bar.px, y - 10 * unit); g.lineTo(x1 - bar.px, y); g.lineTo(x1, y); g.lineTo(x1, y - 10 * unit); g.stroke();
  g.font = `700 ${Math.round(22 * unit)}px ${LAT_FONT}`; g.textAlign = "center"; g.textBaseline = "bottom"; g.direction = "ltr";
  g.fillText(bar.label, x1 - bar.px / 2, y - 14 * unit);
  // the north: an arrow above the bar
  const nx = x1 - 18 * unit, ny = y - 70 * unit;
  g.beginPath(); g.moveTo(nx, ny - 26 * unit); g.lineTo(nx - 11 * unit, ny + 6 * unit); g.lineTo(nx, ny - 2 * unit); g.lineTo(nx + 11 * unit, ny + 6 * unit); g.closePath(); g.fill();
  g.font = `700 ${Math.round(22 * unit)}px ${LAT_FONT}`; g.textBaseline = "bottom";
  g.fillText("N", nx, ny - 30 * unit);
  g.restore();
}

/* ------------------------------------------------------------------ start */
RD.init = function () {
  if (RD.ready) return;
  RD.ready = true;
  if (!document.getElementById("rd-style")) {
    const style = document.createElement("style");
    style.id = "rd-style";
    style.textContent = STYLE;
    document.head.appendChild(style);
  }
  const nav = el('#secNav a[data-sec="radar"]');
  if (nav) nav.hidden = false;
};

/* ------------------------------------------------------------------ the looks */
const STYLE = `
.rd-home{position:fixed;z-index:1500;top:calc(var(--top,58px) + 10px);left:12px;width:min(400px,calc(100vw - 24px));
  max-height:min(62vh,560px);overflow-y:auto;border-radius:16px;border:1px solid var(--line,#24314c);background:color-mix(in srgb,var(--surface,#111a2b) 94%,transparent);
  box-shadow:0 18px 50px rgba(0,0,0,.45);color:var(--fg,#e8edf6);font:14px/1.6 var(--font-ui,system-ui)}
.rd-card0{padding:14px 14px 18px}
.rd-hero b{display:block;font:800 18px/1.4 var(--font-display,var(--font-ui,system-ui));margin:2px 0}
.rd-hero p{margin:0;color:var(--muted,#93a0b8);font-size:13px}
.rd-kicker{display:inline-flex;align-items:center;gap:6px;color:var(--accent,#ff7a1a);font-size:12px;font-weight:700}
.rd-now{display:flex;flex-direction:column;gap:2px;margin:12px 0 8px;padding:10px 12px;border:1px solid var(--line,#24314c);border-radius:12px;background:var(--bg,#0a101c)}
.rd-now b{font-size:14.5px}.rd-now span{color:var(--muted,#93a0b8);font-size:12.5px}
.rd-nav{display:flex!important;gap:6px;margin-top:6px}
.rd-nav .btn{padding:4px 12px;min-height:0}
.rd-nav .btn svg{width:16px;height:16px}
.rd-row{display:flex;gap:6px;flex-wrap:wrap;margin:8px 0}
.rd-row .btn[aria-pressed="true"],.rd-ship.on,.rd-pass.on{border-color:var(--accent,#ff7a1a);background:color-mix(in srgb,var(--accent,#ff7a1a) 16%,var(--surface,#111a2b))}
.rd-export{display:flex;align-items:center;justify-content:center;gap:8px;width:100%;margin:6px 0 4px}
.rd-dim{color:var(--muted,#93a0b8)}
.rd-small{font-size:12px;margin:4px 0}
.rd-link{font:inherit;color:var(--accent,#ff7a1a);background:none;border:0;padding:0;cursor:pointer;text-decoration:underline}
.rd-label{margin:12px 0 6px;color:var(--muted,#93a0b8);font-size:12px;font-weight:700}
.rd-ships{display:grid;grid-template-columns:repeat(auto-fill,minmax(104px,1fr));gap:6px}
.rd-ship{display:flex;flex-direction:column;align-items:center;gap:2px;padding:6px;border-radius:10px;border:1px solid var(--line,#24314c);background:var(--bg,#0a101c);color:inherit;font:inherit;cursor:pointer}
.rd-ship b{font-size:12.5px}.rd-ship small{color:var(--muted,#93a0b8);font-size:10.5px}
.rd-thumb{display:block;width:80px;height:80px;border-radius:6px;overflow:hidden;background:#05080f}
.rd-thumb img{width:100%;height:100%;object-fit:cover;image-rendering:auto}
.rd-passes{display:flex;flex-direction:column;gap:6px}
.rd-pass{display:flex;flex-direction:column;align-items:flex-start;text-align:start;padding:7px 10px;border-radius:10px;border:1px solid var(--line,#24314c);background:var(--bg,#0a101c);color:inherit;font:inherit;cursor:pointer}
.rd-pass small{color:var(--muted,#93a0b8);font-size:11.5px}
.rd-help{margin-top:12px;padding:8px 10px;border-radius:10px;border:1px solid var(--line,#24314c);background:var(--bg,#0a101c)}
.rd-help summary{cursor:pointer;font-weight:700}
.rd-help p{margin:6px 0 0;color:var(--muted,#93a0b8);font-size:12.5px}
.rd-focus{display:flex;flex-direction:column;gap:3px;margin:0 0 14px;padding:10px 12px 12px;border-radius:12px;
  border:1px solid color-mix(in srgb,#fff 35%,var(--line,#24314c));background:var(--bg,#0a101c);font:13.5px/1.5 var(--font-ui,system-ui)}
.rd-fhead{display:flex;align-items:center;justify-content:space-between;gap:8px}
.rd-x{font:700 15px/1 var(--font-ui,system-ui);width:32px;height:32px;border-radius:9px;border:1px solid var(--line,#24314c);background:transparent;color:inherit;cursor:pointer}
.rd-chipbox{position:relative;width:min(260px,100%);aspect-ratio:1;margin:6px auto;border-radius:8px;overflow:hidden;background:#05080f}
.rd-chipimg,.rd-chipimg img{width:100%;height:100%;display:block}
.rd-n,.rd-s{position:absolute;color:#fff;font:700 11px/1 var(--font-lat,monospace);text-shadow:0 0 3px #000}
.rd-n{top:6px;right:8px}.rd-s{bottom:6px;left:8px;display:flex;flex-direction:column;gap:3px}
.rd-s i{display:block;width:69px;height:3px;background:#fff;box-shadow:0 0 3px #000}
.rd-acts{display:flex;flex-direction:column;gap:5px;margin-top:6px}
.rd-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;font:600 12.5px var(--font-ui,system-ui);padding:6px 10px;border-radius:9px;
  border:1px solid var(--line,#2a3550);background:var(--surface,#111a2b);color:var(--fg,#e8edf6);cursor:pointer}
.rd-btn.on{border-color:#33d17a;color:#33d17a}
.rd-btn svg{width:15px;height:15px}
.rd-form{display:flex;flex-direction:column;gap:10px;width:min(520px,92vw);margin:0 auto;text-align:start;direction:rtl;font:14.5px/1.6 var(--font-ui,system-ui);color:var(--fg,#e8edf6)}
.rd-ftitle{font:800 17px/1.4 var(--font-display,var(--font-ui,system-ui))}
.rd-field{display:flex;flex-direction:column;gap:4px;font-weight:700}
.rd-field input{font:16px var(--font-ui,system-ui);padding:9px 12px;border-radius:10px;border:1px solid var(--line,#24314c);background:var(--surface,#111a2b);color:var(--fg,#e8edf6)}
.rd-group{display:flex;flex-wrap:wrap;align-items:center;gap:6px 14px}
.rd-group>span{font-weight:700;min-width:84px}
.rd-opt{display:inline-flex;align-items:center;gap:6px;cursor:pointer}
.rd-sw{display:inline-block;width:14px;height:14px;border-radius:3px;border:1px solid rgba(255,255,255,.4)}
.rd-fbtns{display:flex;gap:8px;margin-top:4px}
.rd-fbtns .btn{display:inline-flex;align-items:center;gap:8px}
.rd-gray .rd-legacy{filter:grayscale(1) brightness(1.4) contrast(1.2)}
@media (max-width:640px){.rd-home{max-height:46vh}.rd-ships{grid-template-columns:repeat(3,1fr)}.rd-thumb{width:72px;height:72px}}
`;
})(typeof window !== "undefined" ? window : globalThis);
