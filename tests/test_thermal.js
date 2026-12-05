// «الصور الحرارية» (web/thermal.js): the plain helpers, in Node, and the page's wiring.
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const TH = require("../web/thermal.js");
const H = TH._;
const web = name => fs.readFileSync(path.join(__dirname, "../web", name), "utf8");
const T = s => Date.parse(s);

test("links: a place with its window and name, an event, the chooser", () => {
  const v = {lat: 26.5273, lon: 56.5103, from: T("2026-12-03T17:30:00Z"), to: T("2026-12-03T19:00:00Z"), name: "ديدامر; المضيق"};
  const h = H.routeOf(v);
  assert.equal(h, "th:26.52730,56.51030,202612031730,202612031900;ديدامر; المضيق");
  assert.deepEqual(H.parseRoute(h), {view: "point", lat: 26.5273, lon: 56.5103, from: v.from, to: v.to, name: "ديدامر; المضيق", shape: null});
  assert.deepEqual(H.parseRoute("th:26.5,56.5"), {view: "point", lat: 26.5, lon: 56.5, from: null, to: null, name: "", shape: null});
  assert.deepEqual(H.parseRoute("th:i:20261203-1800_26.527_56.510"), {view: "incident", id: "20261203-1800_26.527_56.510"});
  assert.equal(H.routeOf({id: "20261203-1800_26.527_56.510"}), "th:i:20261203-1800_26.527_56.510");
  assert.deepEqual(H.parseRoute("th"), {view: "chooser"});
  assert.deepEqual(H.parseRoute("th:hello"), {view: "chooser"});
  assert.deepEqual(H.parseRoute("th:95,50"), {view: "chooser"}, "no place beyond the poles' reach");
  assert.deepEqual(H.parseRoute("th:26.5,56.5,202612031900,202612031730").from, null, "a window that ends before it begins is dropped");
  assert.equal(H.parseRoute("thermal"), null, "another route is left to the app");
  assert.equal(H.parseRoute("ba:26.2,50.8,2"), null);
  assert.equal(H.parseRoute("20261203-1800_26.527_56.510"), null);
});

test("a typed place: coordinates in the usual forms, Arabic digits too", () => {
  assert.deepEqual(H.parsePlace("26.5273, 56.5103"), {lat: 26.5273, lon: 56.5103});
  assert.deepEqual(H.parsePlace("٢٦٫٥، ٥٦٫٥"), {lat: 26.5, lon: 56.5});
  assert.equal(H.parsePlace("ديدامر"), null);
  assert.equal(H.parsePlace("95, 50"), null);
});

test("times: a picture every 10 minutes, Baghdad clocks, the newest the server has", () => {
  assert.equal(H.floorStep(T("2026-12-03T18:07:30Z")), T("2026-12-03T18:00:00Z"));
  assert.equal(H.latestTime(T("2026-12-03T19:25:00Z")), T("2026-12-03T19:00:00Z"), "about 20 minutes behind");
  const ts = H.timesBetween(T("2026-12-03T17:30:00Z"), T("2026-12-03T19:00:00Z"));
  assert.equal(ts.length, 10);
  assert.equal(ts[0], T("2026-12-03T17:30:00Z"));
  assert.equal(ts[9] - ts[8], 600000);
  assert.equal(H.timesBetween(T("2026-12-01T00:00:00Z"), T("2026-12-03T00:00:00Z")).length, H.MAX_PICS, "12 hours at most");
  assert.equal(H.timesBetween(T("2026-12-01T00:00:00Z"), T("2026-12-03T00:00:00Z")).at(-1), T("2026-12-03T00:00:00Z"), "the latest kept");
  assert.equal(H.clockOf(T("2026-12-03T18:00:00Z")), "21:00");
  assert.equal(H.dayOf(T("2026-12-03T22:30:00Z")), "4 كانون الأول", "a Baghdad date");
  assert.equal(H.stampOf(T("2026-12-03T18:00:00Z")), "202612031800");
  assert.equal(H.timeOfStamp("202612031800"), T("2026-12-03T18:00:00Z"));
  assert.equal(H.timeOfStamp("2026-12-03"), null);
  assert.equal(H.timeOfLocal("2026-12-03T21:00"), T("2026-12-03T18:00:00Z"), "a time typed in Baghdad time");
  assert.equal(H.localOf(T("2026-12-03T18:00:00Z")), "2026-12-03T21:00");
});

test("the window first shown: an event's hour before and after, a place's last three hours", () => {
  const now = T("2026-12-03T19:25:00Z");
  const ev = {first: "2026-12-03T18:00:00Z", last: "2026-12-03T18:10:00Z"};
  assert.deepEqual(H.windowFor(ev, now), {from: T("2026-12-03T17:00:00Z"), to: T("2026-12-03T19:00:00Z")}, "never past the newest picture");
  const long = {first: "2026-12-01T01:00:00Z", last: "2026-12-02T23:00:00Z"};
  const w = H.windowFor(long, now);
  assert.equal(w.from, T("2026-12-01T00:00:00Z"));
  assert.equal(w.to - w.from, 6 * 3600e3, "six hours at most at first");
  assert.deepEqual(H.windowFor(null, now), {from: T("2026-12-03T16:00:00Z"), to: T("2026-12-03T19:00:00Z")});
  const fresh = {first: "2026-12-03T19:20:00Z", last: "2026-12-03T19:20:00Z"};
  const wf = H.windowFor(fresh, now);
  assert.ok(wf.to <= H.latestTime(now) && wf.from < wf.to, "a sighting newer than the newest picture still has a window");
});

test("the box read is the alert video's own: 40 km high at 0.25 km, the panels' shape", () => {
  const b = H.boxOf(26.5273, 56.5103);
  assert.equal(b.nx, 191); assert.equal(b.ny, 160);
  assert.ok(Math.abs((b.n - b.s) * 111.32 - 40) < 1e-6);
  assert.ok(Math.abs((b.w + b.e) / 2 - 56.5103) < 1e-9 && Math.abs((b.s + b.n) / 2 - 26.5273) < 1e-9);
  const u = new URL(H.wmsUrl(H.HEAT, b, T("2026-12-03T18:00:00Z")));
  assert.equal(u.origin + u.pathname, "https://view.eumetsat.int/geoserver/wms");
  const q = Object.fromEntries(u.searchParams);
  assert.equal(q.VERSION, "1.1.1"); assert.equal(q.SRS, "EPSG:4326"); assert.equal(q.LAYERS, "mtg_fd:rgb_firetemperature");
  assert.equal(q.BBOX, [b.w, b.s, b.e, b.n].map(v => v.toFixed(5)).join(","), "west, south, east, north, as the monitor asks");
  assert.equal(q.WIDTH, "191"); assert.equal(q.HEIGHT, "160");
  assert.equal(q.TIME, "2026-12-03T18:00:00.000Z");
  assert.equal(q.FORMAT, "image/png");
  assert.equal(H.LOOK, "mtg_fd:rgb_geocolour");
});

test("colours: the channel's range makes the speck its brightest colour, «القوة الحقيقية» keeps a faint one faint", () => {
  const L = H.lut();
  assert.deepEqual([...L.slice(0, 3)], [3, 2, 6]);
  assert.deepEqual([...L.slice(255 * 3)], [255, 252, 218]);
  const sea = new Uint8Array(1000).fill(1);
  const channel = H.scaleOf(sea, 12, "channel"), honest = H.scaleOf(sea, 12, "true");
  // Didamar, 3 Dec 2026: a red of 10-12 over a sea of 1
  assert.equal(H.shade(12, channel), 255, "the channel's look: the speck is the top colour, white-hot");
  assert.ok(H.shade(10, channel) >= 210, "and a little less is still a blaze (orange-yellow)");
  assert.ok(H.shade(10, honest) < 160 && H.shade(12, honest) < 170, "the true strength: a dull red");
  assert.ok(H.shade(1, channel) < 10 && H.shade(1, honest) < 10, "the sea stays dark either way");
  assert.equal(H.scaleOf(sea, 200, "true").top, 200, "a strong fire still reaches the top colour");
});

// pictures of a 191 x 160 box: a sea of 5, with a speck of `v` at (r, c) from picture `from` on
function pictures(n, speck) {
  const b = H.boxOf(26.5273, 56.5103), N = b.nx * b.ny, t0 = T("2026-12-03T17:30:00Z");
  const out = [];
  for (let i = 0; i < n; i++) {
    const red = new Uint8Array(N).fill(5);
    if (speck && i >= speck.from) for (const [dr, dc] of [[0, 0], [0, 1], [1, 0], [1, 1]]) red[(speck.r + dr) * b.nx + speck.c + dc] = speck.v;
    out.push({t: t0 + i * 600000, red});
  }
  return {b, pics: out, t0};
}
test("the circle by itself: the speck that rose after the first sighting, the alert video's rule", () => {
  // 12 km west and 4 km north of the place is too far; 2 km east is where it is
  const {b, pics, t0} = pictures(9, {r: 78, c: 103, v: 60, from: 3});
  const sp = H.findSpeck(pics, b, {first: t0 + 3 * 600000, place: "sea"});
  assert.equal(sp.found, true);
  assert.ok(Math.abs(sp.gx - 103.5) < 0.6 && Math.abs(sp.gy - 78.5) < 0.6, `centre ${sp.gx},${sp.gy}`);
  assert.equal(sp.fireIdx, 3, "the picture it appears in opens the circle");
  assert.equal(sp.speckMax, 60);
  assert.deepEqual(sp.strength.slice(0, 3), [0, 0, 0]);
  const far = pictures(9, {r: 64, c: 47, v: 60, from: 3});
  assert.equal(H.findSpeck(far.pics, far.b, {first: far.t0 + 3 * 600000}).found, false, "a speck 12 km away is not this place's");
});
test("the circle by itself: a spot hot in every picture; nothing at all; a wide warm patch", () => {
  const still = pictures(6, {r: 80, c: 96, v: 120, from: 0});
  const sp = H.findSpeck(still.pics, still.b, {first: null});
  assert.equal(sp.found, true); assert.equal(sp.fireIdx, null, "burning all along: no opening");
  assert.ok(Math.abs(sp.gx - 96.5) < 0.6 && Math.abs(sp.gy - 80.5) < 0.6);
  const none = pictures(6, null);
  const sp2 = H.findSpeck(none.pics, none.b, {first: none.t0 + 3 * 600000});
  assert.equal(sp2.found, false);
  assert.ok(Math.abs(sp2.gx - (none.b.nx / 2 - 0.5)) < 1 && Math.abs(sp2.gy - (none.b.ny / 2 - 0.5)) < 1, "the place itself");
  // a warm area of 30 x 30 km is weather or the picture, never a fire's speck (Didamar, 3 Dec 2026, 21:50-22:00)
  const wide = pictures(6, null);
  for (const p of wide.pics.slice(3)) for (let r = 20; r < 140; r++) for (let c = 35; c < 155; c++) p.red[r * wide.b.nx + c] = 14;
  assert.equal(H.findSpeck(wide.pics, wide.b, {first: wide.t0 + 3 * 600000}).found, false);
});

test("the view is centred on the circle, and a tap finds the grid pixel under it", () => {
  const b = H.boxOf(26.5273, 56.5103);
  const crop = H.cropOf(103.5, 78.5, b, 2);
  assert.equal(crop.cw, 96); assert.equal(crop.ch, 80);
  assert.ok(Math.abs(crop.tx - H.PW / 2) < H.PW / crop.cw && Math.abs(crop.ty - H.PH / 2) < H.PH / crop.ch, "the circle in the middle");
  const back = H.gridOfTap(crop.tx, crop.ty, crop);
  assert.ok(Math.abs(back.gx - 103.5) < 1e-9 && Math.abs(back.gy - 78.5) < 1e-9);
  const edge = H.cropOf(2, 2, b, 2);
  assert.equal(edge.c0, 0); assert.equal(edge.r0, 0, "at the edge the view stops, the circle moves off the middle");
  const p = H.placeOfGrid(b.nx / 2 - 0.5, b.ny / 2 - 0.5, b);
  assert.ok(Math.abs(p.lat - 26.5273) < 1e-9 && Math.abs(p.lon - 56.5103) < 1e-9);
});

test("measured strengths are matched to the pictures and held, as on the alert's video", () => {
  const times = [0, 1, 2, 3, 4].map(i => T("2026-12-03T18:00:00Z") + i * 600000);
  const series = [["2026-12-03T18:13:00Z", 6.8, "viirs"], ["2026-12-03T18:40:00Z", 13.5, "viirs"], ["bad", 3], ["2026-12-03T18:40:00Z", -1]];
  const r = H.readingsAt(times, series);
  assert.deepEqual(r.measured, [null, 6.8, null, null, 13.5]);
  assert.deepEqual(r.shown, [null, 6.8, 6.8, 6.8, 13.5]);
  assert.deepEqual(H.readingsAt(times, series, 3).shown, [null, null, null, 6.8, 13.5].map((v, i) => i < 3 ? null : i === 3 ? null : 13.5));
  assert.equal(H.mwText(6.81), "6.8 MW"); assert.equal(H.mwText(13.54), "14 MW");
  assert.deepEqual(H.readingsAt(times, null).shown, [null, null, null, null, null]);
});

test("the video's frames: two pictures a second, the opening circle, the last picture held", () => {
  const plain = H.filmFrames(9, null);
  assert.equal(plain.length, (9 + 4) * 12);
  assert.equal(plain[0].pic, 0); assert.equal(plain.at(-1).pic, 8); assert.equal(plain.at(-1).hold, true);
  const opened = H.filmFrames(9, 3);
  assert.equal(opened.length, (9 + 4) * 12 + Math.round(24 * 1.6));
  const first = opened.findIndex(f => f.reveal != null);
  assert.equal(first, 3 * 12);
  assert.equal(opened[first].pic, 3); assert.equal(opened[first].prev, 2);
  assert.equal(H.filmFrames(0, null).length, 0);
});

test("the title: the largest size that fits, else shortened", () => {
  const measure = (t, size) => t.length * size * 0.5;
  assert.deepEqual(H.fitTitle("في البحر قرب ديدامر", measure, 1000), {text: "في البحر قرب ديدامر", size: 46});
  const long = "في البحر، على بعد 5.8 كم شمال غرب ديدامر (عُمان) قرب مضيق هرمز وممر السفن";
  const fit = H.fitTitle(long, measure, 600);
  assert.ok(measure(fit.text, fit.size) <= 600 || fit.text.endsWith("…"));
});

test("the sun: day at noon in the Gulf, night at midnight", () => {
  assert.ok(H.sunElevation(26.5, 56.5, T("2026-12-03T08:30:00Z")) > 30);
  assert.ok(H.sunElevation(26.5, 56.5, T("2026-12-03T20:00:00Z")) < -30);
});

test("the page: a third section, its screen, its route, its key and the incident's button", () => {
  const html = web("index.html");
  assert.match(html, /<a href="#th" data-sec="thermal" hidden>/, "the section's link, shown once the script is there");
  assert.ok(html.includes('id="thSheet"'));
  assert.match(html, /const hasTH = \(\) =>/);
  assert.match(html, /TH\.route\(h\)/);
  assert.match(html, /"3": "thermal"/);
  assert.match(html, /id="dTH">🎞 فيديو حراري/);
  assert.match(html, /TH\.go\("th:i:" \+ id\)/);
  assert.match(html, /body\.locked #thSheet,body\.locked #thHome/, "nothing of it shows behind the door");
  const js = web("thermal.js");
  assert.doesNotMatch(js, /الخليج العربي/);
  assert.doesNotMatch(js, /هجوم|استهداف|ضربة/, "never a cause word");
  assert.match(js, /view\.eumetsat\.int/);
});

test("the held last picture says the highest reading of the video's time, its missing pictures' too", () => {
  // the Jafurah video of 25 Nov 2026: 13, 64, 9, 45 MW; a 64 MW reading next to a repeated picture
  const t0 = T("2026-12-03T18:00:00Z"), series = [["2026-12-03T18:00:00Z", 13], ["2026-12-03T18:21:00Z", 64], ["2026-12-03T18:40:00Z", 9]];
  const times = [t0, t0 + 1200000, t0 + 2400000];            // the 18:20 picture was a repeat, left out
  const r = H.readingsAt(times, series);
  assert.deepEqual(r.measured, [13, 64, 9], "18:21 is within half a picture of 18:20");
  const kept = [t0, t0 + 2400000];
  const rk = H.readingsAt(kept, series);
  assert.deepEqual(rk.measured, [13, 9]);
  assert.equal(H.holdPeak(rk.measured, rk.shown), 13, "its pictures alone would end on 13");
  assert.deepEqual(H.readingsWithin(series, kept[0], kept[1]), [13, 64, 9]);
  assert.equal(H.holdPeak(rk.measured, rk.shown, H.readingsWithin(series, kept[0], kept[1])), 64, "the video's whole time: 64");
  assert.equal(H.holdPeak([5, 9], [5, 9]), null, "the last reading is the highest: nothing to add");
  assert.equal(H.holdPeak([], []), null);
});

test("the colour range's top is the speck's own brightest in the video's pictures", () => {
  const {b, pics, t0} = pictures(9, {r: 78, c: 103, v: 60, from: 3});
  const sp = H.findSpeck(pics, b, {first: t0 + 3 * 600000, place: "sea"});
  assert.ok(sp.mask && sp.mask.length === b.nx * b.ny, "the speck's pixels come back with it");
  assert.equal(H.speckTop(sp.mask, pics.map(p => p.red)), 60);
  assert.equal(H.speckTop(sp.mask, pics.slice(0, 3).map(p => p.red)), 5, "a video of the pictures before it: the sea's");
});

test("the page lets go of the heat section where it lets go of «قبل وبعد»", () => {
  const html = web("index.html");
  const lock = /function lock\(reason\)\{[\s\S]*?\n\}/.exec(html)[0];
  assert.match(lock, /if \(hasTH\(\)\) TH\.leave\(\);/, "a closed door leaves nothing of it behind");
  const route = /function route\(\)\{[\s\S]*?\n\}/.exec(html)[0];
  assert.ok(route.indexOf("if (thermal && hasBA()) BA.leave();") < route.indexOf("if (TH.route(h)) return;"),
    "«قبل وبعد» lets go before the heat section takes the fires off the map");
});

test("a square or a circle drawn on the map: its link, its box and the view that shows it whole", () => {
  const sq = {lat: 25.1946, lon: 49.3594, shape: {kind: "square", halfH: 1.5, halfW: 2}};
  const h = H.routeOf(sq);
  assert.equal(h, "th:25.19460,49.35940,q=1.50x2.00");
  assert.deepEqual(H.parseRoute(h).shape, {kind: "square", halfH: 1.5, halfW: 2});
  const ci = H.parseRoute("th:26.5,56.5,202612031730,202612031930,r=2.50;ديدامر");
  assert.deepEqual(ci.shape, {kind: "circle", r: 2.5});
  assert.equal(ci.from, T("2026-12-03T17:30:00Z")); assert.equal(ci.name, "ديدامر");
  assert.equal(H.parseRoute("th:26.5,56.5").shape, null, "a plain place has no shape");
  assert.equal(H.parseRoute("th:26.5,56.5,r=0").shape, null);
  assert.equal(H.parseRoute("th:26.5,56.5,r=500").shape, null, "150 km at most");
  // a small circle is shown near, a big square from further away; the box read always holds it
  const small = H.fitShape({kind: "circle", r: 2.5}), big = H.fitShape({kind: "square", halfH: 30, halfW: 40});
  assert.equal(small.half, 20); assert.ok(small.zoom > 3);
  assert.ok(big.half > 40 && big.zoom >= 1);
  assert.deepEqual(H.fitShape(null), {half: 20, zoom: 2}, "no shape: the alert video's own view");
  const b = H.boxOf(26.5, 56.5, big.half);
  assert.ok((b.n - b.s) * 111.32 >= 2 * 30 && b.ny > 160, "a wider box for a big shape");
});

test("the drawn shape lands on the panels where it is, at its size", () => {
  const b = H.boxOf(25.1946, 49.3594), crop = H.cropOf(b.nx / 2 - 0.5, b.ny / 2 - 0.5, b, 4);
  const sq = H.shapeOnPanel({kind: "square", halfH: 2, halfW: 2}, b, crop);
  const half = H.PW / crop.cw / 2 + 1;                       // the view starts on a whole pixel of the picture
  assert.ok(Math.abs(sq.cx - H.PW / 2) < half && Math.abs(sq.cy - H.PH / 2) < half, "centred, as the view is");
  const kmPerPanel = crop.ch * 0.25;                        // the view's height in km
  assert.ok(Math.abs(sq.hh - 2 / kmPerPanel * H.PH) < 1, "2 km of a " + kmPerPanel + " km view");
  const ci = H.shapeOnPanel({kind: "circle", r: 1}, b, crop);
  assert.ok(Math.abs(ci.r - 1 / kmPerPanel * H.PH) < 2);
  // two corners -> the square between them; a centre and an edge -> the circle
  const s2 = H.squareOfCorners({lat: 25.18, lon: 49.34}, {lat: 25.21, lon: 49.38});
  assert.ok(Math.abs(s2.lat - 25.195) < 1e-9 && Math.abs(s2.shape.halfH - 0.015 * 110.9) < 1e-6);
  const c2 = H.circleOfPoints({lat: 25.19, lon: 49.36}, {lat: 25.19, lon: 49.38});
  assert.ok(Math.abs(c2.shape.r - 0.02 * 111.32 * Math.cos(25.19 * Math.PI / 180)) < 1e-6);
  assert.equal(H.shapeText({kind: "square", halfH: 1.5, halfW: 2}), "مربع 4 × 3 كم");
  assert.equal(H.shapeText({kind: "circle", r: 2.5}), "دائرة نصف قطرها 2.5 كم");
});
