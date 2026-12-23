/* Prism Photo Editor — RGB curves model (v1.6). DOM-free.
   A curve set is { rgb, r, g, b }, each a list of [input, output] points in
   0..255, sorted by input. The combined curve runs first, then the channel's
   own curve. Interpolation is the monotone cubic already used by the Pro
   Looks (looks.js), so a curve never overshoots between two points.

   Preview, export and thumbnails all go through apply(), so they match. */
(function (global) {
  'use strict';

  var CHANNELS = ['rgb', 'r', 'g', 'b'];
  var MAX_POINTS = 16;

  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
  function level(v) { return clamp(Math.round(v), 0, 255); }
  function straight() { return [[0, 0], [255, 255]]; }
  function identity() { return { rgb: straight(), r: straight(), g: straight(), b: straight() }; }

  /* Accepts anything (saved looks come from browser storage) and returns a
     valid, independent curve set. */
  function normalizeChannel(pts) {
    if (!Array.isArray(pts)) return straight();
    var list = pts.filter(function (p) {
      return Array.isArray(p) && typeof p[0] === 'number' && typeof p[1] === 'number' &&
        isFinite(p[0]) && isFinite(p[1]);
    }).map(function (p) { return [level(p[0]), level(p[1])]; });
    list.sort(function (a, b) { return a[0] - b[0]; });
    list = list.filter(function (p, i) { return !i || p[0] !== list[i - 1][0]; });
    if (list.length > MAX_POINTS) list = list.slice(0, MAX_POINTS - 1).concat([list[list.length - 1]]);
    return list.length < 2 ? straight() : list;
  }
  function normalize(curves) {
    var out = {};
    CHANNELS.forEach(function (c) { out[c] = normalizeChannel(curves && curves[c]); });
    return out;
  }
  function copy(curves) {
    var out = {};
    CHANNELS.forEach(function (c) { out[c] = curves[c].map(function (p) { return [p[0], p[1]]; }); });
    return out;
  }

  /* A curve changes nothing only if it spans the full range along the diagonal
     (moving an end point inwards clips, even though it stays on the diagonal). */
  function isStraight(pts) {
    return pts[0][0] === 0 && pts[pts.length - 1][0] === 255 &&
      pts.every(function (p) { return p[0] === p[1]; });
  }
  function isActive(curves) {
    return !!curves && CHANNELS.some(function (c) { return !isStraight(curves[c]); });
  }

  /* ---------------- editing (each returns a new list) ---------------- */
  /* Adds a point, or picks the one already (almost) at that input.
     index is -1 when the curve is full. */
  function addPoint(pts, x, y) {
    x = level(x); y = level(y);
    var i;
    for (i = 0; i < pts.length; i++) if (Math.abs(pts[i][0] - x) <= 2) return { points: pts, index: i };
    if (pts.length >= MAX_POINTS) return { points: pts, index: -1 };
    for (i = 0; i < pts.length && pts[i][0] < x; i++);
    var out = pts.slice();
    out.splice(i, 0, [x, y]);
    return { points: out, index: i };
  }
  /* A point cannot pass its neighbours. */
  function movePoint(pts, i, x, y) {
    if (!pts[i]) return pts;
    var lo = i ? pts[i - 1][0] + 1 : 0;
    var hi = i < pts.length - 1 ? pts[i + 1][0] - 1 : 255;
    var out = pts.slice();
    out[i] = [clamp(level(x), lo, hi), level(y)];
    return out;
  }
  /* The two end points stay. */
  function removePoint(pts, i) {
    if (i <= 0 || i >= pts.length - 1) return pts;
    var out = pts.slice();
    out.splice(i, 1);
    return out;
  }

  /* ---------------- rendering ---------------- */
  function evaluator(pts) {
    var f = global.PhotoLooks.curveTable(pts);
    return function (v) { return clamp(f(v), 0, 255); };
  }
  function tables(curves) {
    var all = evaluator(curves.rgb);
    return ['r', 'g', 'b'].map(function (c) {
      var own = evaluator(curves[c]), t = new Uint8ClampedArray(256);
      for (var v = 0; v < 256; v++) t[v] = own(all(v));
      return t;
    });
  }
  /* Returns img itself when the curves change nothing, otherwise a copy
     (the input may be a cached render and must stay as it is). */
  function apply(img, curves) {
    if (!isActive(curves)) return img;
    var t = tables(curves), R = t[0], G = t[1], B = t[2];
    var s = img.data, d = new Uint8ClampedArray(s.length);
    for (var i = 0; i < s.length; i += 4) {
      d[i] = R[s[i]]; d[i + 1] = G[s[i + 1]]; d[i + 2] = B[s[i + 2]]; d[i + 3] = s[i + 3];
    }
    return { data: d, width: img.width, height: img.height };
  }

  global.PhotoCurves = {
    CHANNELS: CHANNELS, MAX_POINTS: MAX_POINTS, identity: identity, normalize: normalize, copy: copy,
    isStraight: isStraight, isActive: isActive, addPoint: addPoint, movePoint: movePoint,
    removePoint: removePoint, evaluator: evaluator, tables: tables, apply: apply
  };
})(typeof window !== 'undefined' ? window : globalThis);
