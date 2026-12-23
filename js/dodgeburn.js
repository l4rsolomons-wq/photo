/* Prism Photo Editor — Dodge & Burn (v1.7). Conventional pixel processing,
   DOM-free. A stroke is
     { id, tool:'dodge'|'burn', range:'shadows'|'midtones'|'highlights',
       pts:[[x,y] or [x,y,pressure]], r, h, e, f }
   in ORIGINAL PHOTO pixels; h = hardness, e = exposure, f = flow (all 0..1).

   Each range is a smooth tone curve on brightness. Every curve keeps black at
   black and white at white and never reverses, so painting cannot clip or
   flatten detail. Preview and export both come through apply(). */
(function (global) {
  'use strict';

  var TOOLS = ['dodge', 'burn'];
  var RANGES = ['shadows', 'midtones', 'highlights'];
  var CURVES = {
    dodge: {
      shadows: [[0, 0], [56, 100], [128, 140], [192, 195], [255, 255]],
      midtones: [[0, 0], [48, 58], [128, 174], [208, 222], [255, 255]],
      highlights: [[0, 0], [64, 68], [128, 142], [192, 230], [255, 255]]
    },
    burn: {
      shadows: [[0, 0], [64, 32], [128, 116], [192, 189], [255, 255]],
      midtones: [[0, 0], [48, 40], [128, 80], [208, 198], [255, 255]],
      highlights: [[0, 0], [64, 61], [128, 114], [192, 150], [255, 255]]
    }
  };
  var DABS_ACROSS = 8;           // dabs that cover a point in one pass
  var tables = {};

  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
  function smooth(t) { t = t < 0 ? 0 : t > 1 ? 1 : t; return t * t * (3 - 2 * t); }

  function table(tool, range) {
    var key = tool + '-' + range, t = tables[key];
    if (t) return t;
    var f = global.PhotoLooks.curveTable(CURVES[tool][range]);
    t = tables[key] = new Float32Array(256);
    for (var v = 0; v < 256; v++) t[v] = clamp(f(v), 0, 255);
    return t;
  }

  /* Evenly spaced brush dabs along the stroke, as [x, y, pressure]. */
  function dabs(stroke) {
    var pts = stroke.pts, gap = Math.max(0.25, stroke.r * 2 / DABS_ACROSS);
    function pressure(p) { return p.length > 2 ? p[2] : 1; }
    var out = [[pts[0][0], pts[0][1], pressure(pts[0])]], left = gap;
    for (var i = 1; i < pts.length; i++) {
      var a = pts[i - 1], b = pts[i], len = Math.hypot(b[0] - a[0], b[1] - a[1]), at = left;
      for (; at <= len; at += gap) {
        var t = at / len;
        out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, pressure(a) + (pressure(b) - pressure(a)) * t]);
      }
      left = at - len;
    }
    return out;
  }

  /* How much of the stroke's exposure each pixel has received, 0..1, inside the
     stroke's bounding box. Each dab moves a pixel part of the way towards the
     brush's own (feathered) value there, so flow sets how fast paint builds up
     without ever hardening the feathered edge. */
  function coverage(stroke, T) {
    var list = dabs(stroke), single = list.length === 1;
    var rx = stroke.r * Math.sqrt(T.a * T.a + T.c * T.c), ry = stroke.r * Math.sqrt(T.b * T.b + T.d * T.d);
    var pos = list.map(function (p) { return T.toContent(p[0], p[1]); });
    var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, i;
    for (i = 0; i < pos.length; i++) {
      x0 = Math.min(x0, pos[i][0]); y0 = Math.min(y0, pos[i][1]);
      x1 = Math.max(x1, pos[i][0]); y1 = Math.max(y1, pos[i][1]);
    }
    x0 = Math.max(0, Math.floor(x0 - rx - 1)); y0 = Math.max(0, Math.floor(y0 - ry - 1));
    x1 = Math.min(T.w, Math.ceil(x1 + rx + 1)); y1 = Math.min(T.h, Math.ceil(y1 + ry + 1));
    var w = Math.max(0, x1 - x0), h = Math.max(0, y1 - y0), data = new Float32Array(w * h);
    var soft = Math.max(1 - clamp(stroke.h, 0, 1), Math.min(1, 1 / Math.max(0.01, Math.min(rx, ry))));
    for (i = 0; i < pos.length; i++) {
      var cx = pos[i][0], cy = pos[i][1];
      var flow = clamp(stroke.f * list[i][2], 0, 1);
      // a single tap counts as one pass; along a stroke the dabs share it
      var alpha = single ? flow : 1 - Math.pow(1 - flow, 1 / DABS_ACROSS);
      var ax = Math.max(x0, Math.floor(cx - rx - 1)), bx = Math.min(x1, Math.ceil(cx + rx + 1));
      var ay = Math.max(y0, Math.floor(cy - ry - 1)), by = Math.min(y1, Math.ceil(cy + ry + 1));
      for (var y = ay; y < by; y++) {
        var dy = (y + 0.5 - cy) / ry, row = (y - y0) * w - x0;
        for (var x = ax; x < bx; x++) {
          var dx = (x + 0.5 - cx) / rx, d = dx * dx + dy * dy;
          if (d >= 1) continue;
          d = Math.sqrt(d);
          var v = d <= 1 - soft ? 1 : smooth((1 - d) / soft);
          if (v > data[row + x]) data[row + x] += (v - data[row + x]) * alpha;
        }
      }
    }
    return { x: x0, y: y0, w: w, h: h, data: data };
  }

  /* Paint strokes onto img in place. cache/used keep each stroke's coverage
     between renders (keys start with the view transform). */
  function apply(img, strokes, T, cache, used) {
    var W = img.width, H = img.height;
    var masks = {}, x0 = W, y0 = H, x1 = 0, y1 = 0;
    var tkey = 'db:' + [T.a, T.b, T.c, T.d, T.e, T.f, T.w, T.h].join(',');
    strokes.forEach(function (s) {
      var key = tkey + ':' + s.id + ':' + s.pts.length;
      var cov = (cache && cache[key]) || coverage(s, T);
      if (used) used[key] = cov;
      if (!cov.w || !cov.h || !(s.e > 0)) return;
      var group = s.tool + '-' + s.range;
      var m = masks[group] || (masks[group] = new Float32Array(W * H));
      for (var y = 0; y < cov.h; y++) {
        var row = (y + cov.y) * W + cov.x;
        for (var x = 0; x < cov.w; x++) {
          var v = cov.data[y * cov.w + x] * s.e;
          if (v) m[row + x] += v * (1 - m[row + x]);
        }
      }
      x0 = Math.min(x0, cov.x); y0 = Math.min(y0, cov.y);
      x1 = Math.max(x1, cov.x + cov.w); y1 = Math.max(y1, cov.y + cov.h);
    });
    // fixed order, so the result does not depend on the order strokes were painted
    var list = [];
    TOOLS.forEach(function (tool) {
      RANGES.forEach(function (range) {
        var m = masks[tool + '-' + range];
        if (m) list.push({ mask: m, table: table(tool, range) });
      });
    });
    var d = img.data;
    for (var y = y0; y < y1; y++) {
      for (var x = x0; x < x1; x++) {
        var i = y * W + x, o = i * 4, L = -1, to = 0;
        for (var g = 0; g < list.length; g++) {
          var a = list[g].mask[i];
          if (!a) continue;
          if (L < 0) L = to = 0.299 * d[o] + 0.587 * d[o + 1] + 0.114 * d[o + 2];
          var t = list[g].table, lo = to | 0, hi = lo < 255 ? lo + 1 : 255;
          to += a * (t[lo] + (t[hi] - t[lo]) * (to - lo) - to);
        }
        if (L < 0 || to === L) continue;
        // lighten towards white / darken towards black: hue is kept, nothing overflows
        var k;
        if (to > L) {
          k = (to - L) / (255 - L);
          d[o] += (255 - d[o]) * k; d[o + 1] += (255 - d[o + 1]) * k; d[o + 2] += (255 - d[o + 2]) * k;
        } else {
          k = to / L;
          d[o] *= k; d[o + 1] *= k; d[o + 2] *= k;
        }
      }
    }
    return img;
  }

  global.PhotoDodgeBurn = {
    TOOLS: TOOLS, RANGES: RANGES, CURVES: CURVES,
    table: table, dabs: dabs, coverage: coverage, apply: apply
  };
})(typeof window !== 'undefined' ? window : globalThis);
