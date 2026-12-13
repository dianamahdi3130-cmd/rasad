// «رادار هرمز» (web/radar.js): the section's plain helpers, run in Node without a page.
// node tests/test_radar_ui.js
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const RD = require("../web/radar.js");
const H = RD._;
const SRC = fs.readFileSync(path.join(__dirname, "../web/radar.js"), "utf8");

test("its routes: #rd is the newest pass, #rd:<id> one pass; anything else is not the radar's", () => {
  assert.deepEqual(H.parseRoute("rd"), {view: "pass", id: null});
  assert.deepEqual(H.parseRoute("rd:20261212T1416"), {view: "pass", id: "20261212T1416"});
  for (const h of ["", "th", "ba:i:x", "rdx", "tab:archive"]) assert.equal(H.parseRoute(h), null, h);
});

test("web-map metres there and back, and the server's bounds as a rectangle", () => {
  const m = H.merc(26.4, 56.4), back = H.unmerc(m.x, m.y);
  assert.ok(Math.abs(back.lat - 26.4) < 1e-9 && Math.abs(back.lon - 56.4) < 1e-9);
  const r = H.rectOf([[25.9, 55.8], [26.95, 57.0]]);
  assert.ok(r.x1 > r.x0 && r.y1 > r.y0);
  assert.equal(H.rectOf([[26, 57], [25, 56]]), null, "a turned frame is no frame");
  assert.equal(H.rectOf(null), null);
});

test("the two looks: grey as it is, colour from navy sea to white ships; no data clear in both", () => {
  for (const look of ["gray", "color"]) {
    const lut = H.lutOf(look);
    assert.equal(lut[0 * 4 + 3], 0); assert.equal(lut[1 * 4 + 3], 0, "0 and 1 are no data");
    assert.equal(lut[2 * 4 + 3], 255);
  }
  const g = H.lutOf("gray");
  assert.deepEqual([...g.slice(200 * 4, 200 * 4 + 3)], [200, 200, 200]);
  const c = H.lutOf("color"), at = v => [...c.slice(v * 4, v * 4 + 3)];
  const sea = at(20), ship = at(255), land = at(150);
  assert.ok(sea[2] > sea[0] && sea[0] < 30, "the sea a dark navy: " + sea);
  assert.ok(ship.every(v => v > 225), "a ship white: " + ship);
  assert.ok(land[0] > 100 && land[1] > 100, "land in steel and sand: " + land);
  const px = new Uint8ClampedArray([20, 20, 20, 255, 0, 0, 0, 255]);
  H.paintLut(px, c);
  assert.deepEqual([...px.slice(0, 3)], sea); assert.equal(px[7], 0, "a pixel with no data becomes clear");
});

test("times: Baghdad's in Arabic in the app, and the picture's date line in English", () => {
  assert.equal(H.whenAr("2026-12-12T14:16:02Z"), "السبت 12 كانون الأول · 17:16 بتوقيت بغداد");
  assert.equal(H.dateEn("2026-12-12T14:16:02Z"), "12 DEC 2026 · 17:16 UTC+3");
  assert.equal(H.dateEn("2026-12-31T22:30:00Z"), "1 JAN 2027 · 01:30 UTC+3", "past midnight in Baghdad, the next day");
  assert.equal(H.exportName({time: "2026-12-12T14:16:02Z"}), "rasad-radar-20261212-1716.jpg");
  assert.equal(H.satName({platform: "sentinel-1d"}), "Sentinel-1D");
});

test("the picture's area: the view widened to the picture's shape, never wider than the pass", () => {
  const view = {x0: 0, y0: 0, x1: 1000, y1: 1000};
  const a = H.areaFor(view, 16 / 9);
  assert.ok(Math.abs((a.x1 - a.x0) / (a.y1 - a.y0) - 16 / 9) < 1e-9);
  assert.ok(a.x0 <= 0 && a.x1 >= 1000 && a.y0 <= 0 && a.y1 >= 1000, "nothing that was seen is cut");
  const small = H.areaFor({x0: 0, y0: 0, x1: 4000, y1: 1000}, 1, {x0: -500, y0: -500, x1: 1500, y1: 1500});
  assert.ok(small.x1 - small.x0 <= 2000 + 1e-6, "kept within the pass's frame");
});

test("where a picture goes on the canvas: the part inside the area, in the right place", () => {
  const img = {x0: 0, y0: 0, x1: 100, y1: 100}, area = {x0: 50, y0: 50, x1: 150, y1: 150};
  const at = H.placeOf(img, 1000, 1000, area, 200, 200);
  assert.deepEqual([at.sx, at.sy, at.sw, at.sh], [500, 0, 500, 500], "the north-east quarter of the picture");
  assert.deepEqual([at.dx, at.dy, at.dw, at.dh], [0, 100, 100, 100], "drawn in the canvas's south-west quarter");
  assert.equal(H.placeOf(img, 10, 10, {x0: 200, y0: 200, x1: 300, y1: 300}, 10, 10), null);
  const p = H.pointOn({x0: 0, y0: 0, x1: 100, y1: 100}, 1000, 500, H.unmerc(25, 75).lat, H.unmerc(25, 75).lon);
  assert.ok(Math.abs(p.x - 250) < 1e-6 && Math.abs(p.y - 125) < 1e-6);
});

test("the distance bar: a round length that fits", () => {
  const b = H.scaleBar(20, 260);
  assert.deepEqual([b.metres, b.label], [5000, "5 km"]);
  assert.ok(b.px <= 260 && b.px === 250);
  assert.equal(H.scaleBar(1, 260).label, "200 m");
  const m = H.metresPerPx(H.areaFor({x0: 0, y0: H.merc(26.4, 0).y - 5000, x1: 19200, y1: H.merc(26.4, 0).y + 5000}, 16 / 9), 1920);
  assert.ok(Math.abs(m - 10 * Math.cos(26.4 * Math.PI / 180)) < 0.05, "web-map metres are longer than the ground's here: " + m);
});

test("the ships shown close up: the chosen ones in their order, else the two longest new ones in the area", () => {
  const area = H.areaFor({...((a, b) => ({x0: a.x, y0: a.y, x1: b.x, y1: b.y}))(H.merc(26.2, 56.2), H.merc(26.6, 56.6))}, 1);
  const chip = (lat, lon) => ({chip: "c.jpg", chip_bounds: [[lat - 0.007, lon - 0.008], [lat + 0.007, lon + 0.008]]});
  const ships = [
    {lat: 26.40, lon: 56.40, len_m: 120, seen_before: 0, ...chip(26.40, 56.40)},
    {lat: 26.30, lon: 56.30, len_m: 300, seen_before: 2, ...chip(26.30, 56.30)},    // seen before: a platform maybe
    {lat: 26.50, lon: 56.50, len_m: 260, seen_before: 0, ...chip(26.50, 56.50)},
    {lat: 26.45, lon: 56.45, len_m: 400, seen_before: 0},                           // no close-up
    {lat: 25.00, lon: 55.00, len_m: 500, seen_before: 0, ...chip(25, 55)},           // outside
    {lat: 26.35, lon: 56.35, len_m: 200, seen_before: 0, ...chip(26.35, 56.35)}];
  assert.deepEqual(H.pickShips(ships, area, []).map(s => s.len_m), [260, 200]);
  assert.deepEqual(H.pickShips(ships, area, [1, 0]).map(s => s.len_m), [300, 120], "what was chosen, even seen before");
  assert.deepEqual(H.pickShips(ships, area, [3, 4]).map(s => s.len_m), [], "nothing without a close-up or outside the picture");
});

test("the close-ups are placed inside the picture, clear of the title and of each other, near their ships", () => {
  const W = 1920, Hh = 1080, title = {x: 20, y: 20, w: 760, h: 170};
  const targets = [{x: 600, y: 600, s: 40}, {x: 700, y: 640, s: 40}, {x: 1700, y: 300, s: 40}];
  const spots = H.placeInsets(targets, W, Hh, {w: 300, h: 400, margin: 44, gap: 18, avoid: [title]});
  assert.equal(spots.length, 3);
  const ov = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  for (const [i, r] of spots.entries()) {
    assert.ok(r, "each finds a place");
    assert.ok(r.x >= 44 && r.y >= 44 && r.x + r.w <= W - 44 && r.y + r.h <= Hh - 44, "inside, with a margin");
    assert.ok(!ov(r, title), "clear of the title");
    for (const t of targets) assert.ok(!ov(r, {x: t.x - 20, y: t.y - 20, w: 40, h: 40}), "it covers no chosen ship");
    for (const [j, q] of spots.entries()) if (j !== i) assert.ok(!ov(r, q), "clear of the others");
    assert.ok(Math.hypot(r.x + r.w / 2 - targets[i].x, r.y + r.h / 2 - targets[i].y) < 900, "near its ship");
  }
  const [a, b] = H.linkBetween({x: 100, y: 100, w: 40, h: 40}, {x: 400, y: 100, w: 100, h: 140});
  assert.deepEqual([a.x, b.x], [140, 400], "the line runs from the frame's edge to the close-up's edge");
});

test("what the section says, and what it never says", () => {
  assert.match(SRC, /لا ترى النار أو الدخان أو اسم السفينة/);
  assert.match(SRC, /الصور الحرارية هنا/); assert.match(SRC, /صور الأقمار هنا/);
  assert.match(SRC, /Contains modified Copernicus Sentinel data/, "the credit the licence asks for, on every picture");
  for (const bad of ["هجوم", "استهداف", "ضربة", "أُصيبت", "إصابة"]) assert.ok(!SRC.includes(bad), bad);
  assert.doesNotMatch(SRC, /data-id=/, "the page opens any data-id as an incident");
  assert.equal(H.SIZES.wide.join("x"), "1920x1080"); assert.equal(H.SIZES.square.join("x"), "1920x1920");
});
