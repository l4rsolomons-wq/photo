/* Prism Photo Editor — Body Contouring Studio (v2.3). DOM-free, classical.
   Brush-based localized shape adjustment: a smooth displacement field is
   accumulated from brush strokes (in original-photo pixels, like every other
   brush in Prism) and the finished picture is resampled backwards through it.
   - Push / Pull move pixels along the direction the brush travelled.
   - Expand / Contract move pixels away from / towards the brushed path.
   - Restore un-does the field where it is painted (the original-shape brush).
   Influence is limited to each stroke's bounding box, falls off smoothly,
   and the displacement is capped as a share of the brush radius, so straight
   lines cannot kink and backgrounds stay straight outside the brush.
   Protection: an optional subject matte suppresses the field in the
   background, and Edge protection reduces the field where the picture itself
   has a strong edge. There is no face/body detection (no AI): the user
   chooses the area with the brush, and Restore fixes mistakes.
   Settings: { on, strength (global 0..100), protectBg, edge (0..100),
               strokes: [{id, mode, pts, r, s, h, f}] } — strokes are never
   changed once committed, so history snapshots share them. */
(function (global) {
  'use strict';

  var MODES = ['push', 'pull', 'expand', 'contract', 'restore'];

  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
  function smooth01(t) { t = t <= 0 ? 0 : (t >= 1 ? 1 : t); return t * t * (3 - 2 * t); }

  function defaults() {
    return { on: true, strength: 100, protectBg: false, edge: 50, strokes: [] };
  }
  function normalize(s) {
    var out = defaults();
    if (!s) return out;
    out.on = s.on !== false;
    if (s.strength != null) out.strength = clamp(+s.strength || 0, 0, 100);
    if (s.edge != null) out.edge = clamp(+s.edge || 0, 0, 100);
    out.protectBg = !!s.protectBg;
    out.strokes = Array.isArray(s.strokes) ? s.strokes.slice() : [];
    return out;
  }
  var copy = normalize;
  function active(s) { return !!s && s.on && s.strokes && s.strokes.length > 0 && s.strength > 0; }
  function hasStrokes(s) { return !!s && s.strokes && s.strokes.length > 0; }

  /* Brush fall-off 0..1 at distance d from the path, radius R (content px).
     hardness h: 1 = hard edge, 0 = fully soft. falloff f (0..100) reshapes
     the ramp (gamma). */
  function falloff(d, R, hardness, fall) {
    if (d >= R) return 0;
    var hard = clamp(hardness, 0, 1) * R;
    var soft = Math.max(0.75, R - hard);
    var v = d <= hard ? 1 : smooth01((R - d) / soft);
    if (fall != null) {
      var gamma = 0.55 + clamp(fall, 0, 100) / 100 * 1.7;
      v = Math.pow(v, gamma);
    }
    return v;
  }

  /* Resample a polyline (content px) to samples about `step` apart, each with
     a unit tangent. A single-point stroke gets a zero tangent (push/pull then
     do nothing unless dragged; expand/contract still work). */
  function resample(pts, step) {
    if (pts.length === 1) return [{ x: pts[0][0], y: pts[0][1], tx: 0, ty: 0 }];
    var out = [], i;
    for (i = 0; i < pts.length - 1; i++) {
      var a = pts[i], b = pts[i + 1];
      var dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy);
      var n = Math.max(1, Math.ceil(len / step));
      for (var k = 0; k < n; k++) {
        var t = k / n;
        out.push({ x: a[0] + dx * t, y: a[1] + dy * t, tx: len ? dx / len : 0, ty: len ? dy / len : 0 });
      }
    }
    out.push({ x: pts[pts.length - 1][0], y: pts[pts.length - 1][1], tx: out[out.length - 1].tx, ty: out[out.length - 1].ty });
    return out;
  }

  /* The stroke's field contribution bounds in content px, plus its samples. */
  function strokeGeom(stroke, T) {
    var pts = stroke.pts.map(function (p) { return T.toContent(p[0], p[1]); });
    var rx = stroke.r * Math.sqrt(T.a * T.a + T.c * T.c);
    var ry = stroke.r * Math.sqrt(T.b * T.b + T.d * T.d);
    var R = Math.max(rx, ry, 1);
    var samples = resample(pts, Math.max(1.5, R * 0.45));
    var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, i;
    for (i = 0; i < pts.length; i++) {
      x0 = Math.min(x0, pts[i][0]); x1 = Math.max(x1, pts[i][0]);
      y0 = Math.min(y0, pts[i][1]); y1 = Math.max(y1, pts[i][1]);
    }
    var maxDisp = R * 0.45;
    return {
      stroke: stroke, samples: samples, R: R, maxDisp: maxDisp,
      box: {
        x: Math.max(0, Math.floor(x0 - R - maxDisp - 2)), y: Math.max(0, Math.floor(y0 - R - maxDisp - 2)),
        x1: Math.min(T.w, Math.ceil(x1 + R + maxDisp + 2)), y1: Math.min(T.h, Math.ceil(y1 + R + maxDisp + 2))
      }
    };
  }

  /* The displacement field over the union box of all strokes.
     Returns {x, y, x0, y0, w, h, maxDisp} in content px, or null. */
  function field(s, T) {
    s = normalize(s);
    var geoms = [];
    var ux0 = Infinity, uy0 = Infinity, ux1 = -Infinity, uy1 = -Infinity;
    s.strokes.forEach(function (st) {
      if (MODES.indexOf(st.mode) < 0 || !st.pts || !st.pts.length) return;
      var g = strokeGeom(st, T);
      geoms.push(g);
      ux0 = Math.min(ux0, g.box.x); uy0 = Math.min(uy0, g.box.y);
      ux1 = Math.max(ux1, g.box.x1); uy1 = Math.max(uy1, g.box.y1);
    });
    if (!geoms.length || ux1 <= ux0 || uy1 <= uy0) return null;
    var bw = ux1 - ux0, bh = uy1 - uy0;
    var dx = new Float32Array(bw * bh), dy = new Float32Array(bw * bh);
    var wsum = new Float32Array(bw * bh);
    var rst = new Float32Array(bw * bh);
    var globalK = s.strength / 100;
    var maxDisp = 0;

    geoms.forEach(function (g) {
      var st = g.stroke;
      var mag = g.maxDisp * clamp(+st.s || 0, 0, 1) * globalK;
      maxDisp = Math.max(maxDisp, mag);
      var sign = st.mode === 'pull' ? -1 : 1;
      var samples = g.samples, R = g.R;
      for (var y = g.box.y; y < g.box.y1; y++) {
        var row = (y - uy0) * bw;
        for (var x = g.box.x; x < g.box.x1; x++) {
          var px = x + 0.5, py = y + 0.5;
          var wAcc = 0, vx = 0, vy = 0;
          for (var si = 0; si < samples.length; si++) {
            var sm = samples[si];
            var ddx = px - sm.x, ddy = py - sm.y;
            if (Math.abs(ddx) > R || Math.abs(ddy) > R) continue;
            var dist = Math.hypot(ddx, ddy);
            var fw = falloff(dist, R, st.h, st.f);
            if (fw <= 0) continue;
            if (st.mode === 'restore') {
              var rv = fw * clamp(+st.s || 1, 0, 1);
              var ri = row + (x - ux0);
              if (rv > rst[ri]) rst[ri] = rv;
              continue;
            }
            if (st.mode === 'push' || st.mode === 'pull') {
              vx += sm.tx * sign * mag * fw; vy += sm.ty * sign * mag * fw;
            } else { /* expand / contract: radially from the nearest path */
              if (dist < 0.75) continue;
              var dirx = ddx / dist, diry = ddy / dist;
              var sgn = st.mode === 'expand' ? 1 : -1;
              vx += dirx * sgn * mag * fw; vy += diry * sgn * mag * fw;
            }
            wAcc += fw;
          }
          if (st.mode === 'restore') continue;
          if (wAcc <= 0) continue;
          var li = row + (x - ux0);
          /* weighted average of the sample vectors: magnitude never exceeds
             the cap, and overlapping samples blend instead of stacking */
          var den = Math.max(wAcc, 1e-6);
          var ax = vx / den, ay = vy / den;
          var am = Math.hypot(ax, ay);
          if (am > mag && am > 0) { ax *= mag / am; ay *= mag / am; }
          dx[li] += ax; dy[li] += ay; wsum[li] += wAcc;
        }
      }
    });

    /* overlapping strokes: pull the sum back inside the cap */
    var cap = maxDisp || 1;
    for (var i = 0; i < dx.length; i++) {
      var keep = 1 - rst[i];
      if (keep < 1) { dx[i] *= keep; dy[i] *= keep; }
      var m = Math.hypot(dx[i], dy[i]);
      if (m > cap && m > 0) { dx[i] *= cap / m; dy[i] *= cap / m; }
    }
    return { dx: dx, dy: dy, x0: ux0, y0: uy0, w: bw, h: bh, maxDisp: cap };
  }

  /* img {data,width,height} at content size; T maps original <-> content px;
     opts: { alpha (Float32Array 0..1 subject matte, for protectBg),
             guide (RGBA at content size, for edge protection) }.
     inPlace overwrites img (export pipeline). */
  function apply(img, s, T, opts, inPlace) {
    s = normalize(s);
    if (!active(s)) return img;
    opts = opts || {};
    var f = field(s, T);
    if (!f) return img;
    var w = img.width, h = img.height, d = img.data;
    var src = inPlace ? new Uint8ClampedArray(d) : d;
    var out = inPlace ? d : new Uint8ClampedArray(d);
    var edgeK = clamp(s.edge, 0, 100) / 100;
    var guide = (edgeK > 0 && opts.guide) ? opts.guide : null;
    var alpha = (s.protectBg && opts.alpha) ? opts.alpha : null;
    var longC = Math.max(w, h);
    var hardCap = longC * 0.06;
    var cap = Math.min(f.maxDisp, hardCap);

    function lumaAt(x, y) {
      x = clamp(x, 0, w - 1); y = clamp(y, 0, h - 1);
      var q = (y * w + x) * 4;
      return 0.299 * guide[q] + 0.587 * guide[q + 1] + 0.114 * guide[q + 2];
    }
    function sample(x, y, c) {
      x = clamp(x, 0, w - 1); y = clamp(y, 0, h - 1);
      var x0 = x | 0, y0 = y | 0, x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1);
      var fx = x - x0, fy = y - y0;
      var a = src[(y0 * w + x0) * 4 + c], b = src[(y0 * w + x1) * 4 + c];
      var e = src[(y1 * w + x0) * 4 + c], g2 = src[(y1 * w + x1) * 4 + c];
      return (a + (b - a) * fx) * (1 - fy) + (e + (g2 - e) * fx) * fy;
    }

    var x0 = f.x0, y0 = f.y0;
    for (var y = y0; y < y0 + f.h; y++) {
      var row = (y - y0) * f.w;
      for (var x = x0; x < x0 + f.w; x++) {
        var li = row + (x - x0);
        var dvx = f.dx[li], dvy = f.dy[li];
        if (dvx === 0 && dvy === 0) continue;
        var m = Math.hypot(dvx, dvy);
        if (m > cap && m > 0) { dvx *= cap / m; dvy *= cap / m; }
        if (alpha) {
          var av = alpha[y * w + x];
          var keep2 = clamp(av * 1.5, 0, 1);
          dvx *= keep2; dvy *= keep2;
          if (dvx === 0 && dvy === 0) continue;
        }
        if (guide) {
          var gx = (lumaAt(x + 1, y) - lumaAt(x - 1, y)) / 255;
          var gy = (lumaAt(x, y + 1) - lumaAt(x, y - 1)) / 255;
          var grad = Math.sqrt(gx * gx + gy * gy);
          var ef = 1 - edgeK * smooth01(grad / 0.35) * 0.9;
          dvx *= ef; dvy *= ef;
          if (dvx === 0 && dvy === 0) continue;
        }
        var sx = x + 0.5 - dvx, sy = y + 0.5 - dvy;
        var q = (y * w + x) * 4;
        out[q] = sample(sx, sy, 0);
        out[q + 1] = sample(sx, sy, 1);
        out[q + 2] = sample(sx, sy, 2);
        out[q + 3] = src[q + 3];
      }
    }
    return inPlace ? img : { data: out, width: w, height: h };
  }

  global.PhotoContour = {
    MODES: MODES, defaults: defaults, normalize: normalize, copy: copy,
    active: active, hasStrokes: hasStrokes, falloff: falloff, field: field, apply: apply
  };
})(typeof window !== 'undefined' ? window : globalThis);
