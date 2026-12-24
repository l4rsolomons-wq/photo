/* Prism Photo Editor — "Pro Looks" renderer (v1.2).
   Classical, deterministic image processing only: LUT colour grading,
   local tone mapping, optical bloom/halation, film grain, skin-aware
   smoothing and painterly rendering. No AI, no network, DOM-free.

   Every radius and texture size is a fraction of the image's long side, so a
   thumbnail, the preview and a full-resolution export show the same look.
   A recipe is rendered at full strength; engine.js blends it with the input. */
(function (global) {
  'use strict';

  /* ---------------- maths / noise ---------------- */
  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function smooth(a, b, x) {
    var t = clamp((x - a) / (b - a), 0, 1);
    return t * t * (3 - 2 * t);
  }
  function luma(r, g, b) { return 0.299 * r + 0.587 * g + 0.114 * b; }
  /* integer lattice hash -> 0..1 (stable across engines, unlike sin hashing) */
  function rnd(x, y, s) {
    var n = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(s | 0, 1442695041)) | 0;
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  }
  function noise(x, y, s) {
    var x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
    fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
    return lerp(lerp(rnd(x0, y0, s), rnd(x0 + 1, y0, s), fx),
      lerp(rnd(x0, y0 + 1, s), rnd(x0 + 1, y0 + 1, s), fx), fy);
  }

  /* ---------------- planes: resample + blur ---------------- */
  /* area-averaged planar copy {w,h,r,g,b} no larger than maxSide */
  function shrink(d, w, h, maxSide) {
    var s = Math.min(1, maxSide / Math.max(w, h));
    var sw = Math.max(1, Math.round(w * s)), sh = Math.max(1, Math.round(h * s));
    var n = sw * sh, r = new Float32Array(n), g = new Float32Array(n), b = new Float32Array(n), c = new Float32Array(n);
    var xmap = new Int32Array(w), x, y;
    for (x = 0; x < w; x++) xmap[x] = Math.min(sw - 1, (x * sw / w) | 0);
    for (y = 0; y < h; y++) {
      var row = Math.min(sh - 1, (y * sh / h) | 0) * sw;
      for (x = 0; x < w; x++) {
        var i = (y * w + x) * 4, j = row + xmap[x];
        r[j] += d[i]; g[j] += d[i + 1]; b[j] += d[i + 2]; c[j]++;
      }
    }
    for (var k = 0; k < n; k++) { r[k] /= c[k]; g[k] /= c[k]; b[k] /= c[k]; }
    return { w: sw, h: sh, r: r, g: g, b: b };
  }

  /* calls fn(pixelOffset, lowIndex00, 10, 01, 11, fx, fy) for bilinear upsampling */
  function upsample(w, h, sw, sh, fn) {
    var x0 = new Int32Array(w), x1 = new Int32Array(w), tx = new Float32Array(w), x, y;
    for (x = 0; x < w; x++) {
      var u = clamp((x + 0.5) * sw / w - 0.5, 0, sw - 1);
      x0[x] = u | 0; x1[x] = Math.min(sw - 1, x0[x] + 1); tx[x] = u - x0[x];
    }
    for (y = 0; y < h; y++) {
      var v = clamp((y + 0.5) * sh / h - 0.5, 0, sh - 1);
      var a = v | 0, bRow = Math.min(sh - 1, a + 1), ty = v - a;
      a *= sw; bRow *= sw;
      for (x = 0; x < w; x++) fn((y * w + x) * 4, a + x0[x], a + x1[x], bRow + x0[x], bRow + x1[x], tx[x], ty, x, y);
    }
  }
  function bi(p, i00, i10, i01, i11, fx, fy) {
    var t = p[i00] + (p[i10] - p[i00]) * fx;
    var u = p[i01] + (p[i11] - p[i01]) * fx;
    return t + (u - t) * fy;
  }

  /* running-sum box blur of a float plane; rx/ry may differ (streaks) */
  function blur(src, w, h, rx, ry, passes) {
    rx = Math.max(0, Math.round(rx)); ry = Math.max(0, Math.round(ry == null ? rx : ry));
    var cur = new Float32Array(src), tmp = new Float32Array(src.length);
    for (var p = 0; p < (passes || 2); p++) {
      var x, y, sum, i;
      for (y = 0; y < h; y++) {
        var row = y * w;
        sum = 0;
        for (i = -rx; i <= rx; i++) sum += cur[row + clamp(i, 0, w - 1)];
        for (x = 0; x < w; x++) {
          tmp[row + x] = sum / (2 * rx + 1);
          sum += cur[row + Math.min(w - 1, x + rx + 1)] - cur[row + Math.max(0, x - rx)];
        }
      }
      for (x = 0; x < w; x++) {
        sum = 0;
        for (i = -ry; i <= ry; i++) sum += tmp[clamp(i, 0, h - 1) * w + x];
        for (y = 0; y < h; y++) {
          cur[y * w + x] = sum / (2 * ry + 1);
          sum += tmp[Math.min(h - 1, y + ry + 1) * w + x] - tmp[Math.max(0, y - ry) * w + x];
        }
      }
    }
    return cur;
  }
  function lumaPlane(p) {
    var o = new Float32Array(p.w * p.h);
    for (var i = 0; i < o.length; i++) o[i] = luma(p.r[i], p.g[i], p.b[i]);
    return o;
  }

  /* ---------------- colour grade via 3D LUT ---------------- */
  function curveTable(pts) {
    // monotone cubic (Fritsch–Carlson) through [in,out] points, 0..255
    var n = pts.length, m = [], dk = [], i;
    for (i = 0; i < n - 1; i++) dk.push((pts[i + 1][1] - pts[i][1]) / (pts[i + 1][0] - pts[i][0]));
    m.push(dk[0]);
    for (i = 1; i < n - 1; i++) m.push(dk[i - 1] * dk[i] <= 0 ? 0 : 2 / (1 / dk[i - 1] + 1 / dk[i]));
    m.push(dk[n - 2]);
    return function (v) {
      if (v <= pts[0][0]) return pts[0][1];
      if (v >= pts[n - 1][0]) return pts[n - 1][1];
      var k = 0;
      while (v > pts[k + 1][0]) k++;
      var H = pts[k + 1][0] - pts[k][0], t = (v - pts[k][0]) / H, t2 = t * t, t3 = t2 * t;
      return (2 * t3 - 3 * t2 + 1) * pts[k][1] + (t3 - 2 * t2 + t) * H * m[k] +
        (-2 * t3 + 3 * t2) * pts[k + 1][1] + (t3 - t2) * H * m[k + 1];
    };
  }
  function hueOf(r, g, b, mx, mn) {
    if (mx === mn) return 0;
    var d = mx - mn, h = mx === r ? (g - b) / d : (mx === g ? (b - r) / d + 2 : (r - g) / d + 4);
    return (h * 60 + 360) % 360;
  }
  /* grade: { mix:[r,g,b] mono mixer, curve, rgb:[curveR,curveG,curveB], bypass,
       bands:[[hue,width,hueShift,satMul,lumAdd]], sat, shadows, mids, highlights } */
  function gradePixel(g, curves, r, gg, b, out) {
    if (g.mix) r = gg = b = r * g.mix[0] + gg * g.mix[1] + b * g.mix[2];
    if (g.bands) {
      var mx = Math.max(r, gg, b), mn = Math.min(r, gg, b), chroma = mx - mn;
      if (chroma > 1) {
        var hue = hueOf(r, gg, b, mx, mn), shift = 0, satMul = 1, lumAdd = 0;
        var gate = smooth(4, 40, chroma);
        for (var k = 0; k < g.bands.length; k++) {
          var bd = g.bands[k], dist = Math.abs(((hue - bd[0] + 540) % 360) - 180);
          if (dist >= bd[1]) continue;
          var wt = (1 - smooth(0, bd[1], dist)) * gate;
          shift += bd[2] * wt; satMul *= 1 + (bd[3] - 1) * wt; lumAdd += bd[4] * wt;
        }
        var l = (mx + mn) / 2, nc = Math.min(chroma * satMul, 255);
        var h2 = ((hue + shift + 360) % 360) / 60, xx = nc * (1 - Math.abs(h2 % 2 - 1));
        var rr = h2 < 1 ? nc : h2 < 2 ? xx : h2 < 4 ? 0 : h2 < 5 ? xx : nc;
        var g2 = h2 < 1 ? xx : h2 < 3 ? nc : h2 < 4 ? xx : 0;
        var bb = h2 < 2 ? 0 : h2 < 3 ? xx : h2 < 5 ? nc : xx;
        var base = l - nc / 2 + lumAdd;
        r = rr + base; gg = g2 + base; b = bb + base;
      }
    }
    var L = clamp(luma(r, gg, b), 0, 255);
    if (g.sat != null) { r = L + (r - L) * g.sat; gg = L + (gg - L) * g.sat; b = L + (b - L) * g.sat; }
    if (g.bypass) { // bleach bypass: overlay the silver (luma) layer on colour
      var ov = function (c) { return L < 128 ? 2 * c * L / 255 : 255 - 2 * (255 - c) * (255 - L) / 255; };
      r = lerp(r, ov(r), g.bypass); gg = lerp(gg, ov(gg), g.bypass); b = lerp(b, ov(b), g.bypass);
    }
    r = clamp(r, 0, 255); gg = clamp(gg, 0, 255); b = clamp(b, 0, 255);
    if (curves.all) { r = curves.all(r); gg = curves.all(gg); b = curves.all(b); }
    if (curves.r) r = curves.r(r);
    if (curves.g) gg = curves.g(gg);
    if (curves.b) b = curves.b(b);
    var ln = clamp(luma(r, gg, b) / 255, 0, 1);
    var sw = (1 - ln) * (1 - ln), hw = ln * ln, mw = 4 * ln * (1 - ln);
    var s = g.shadows, m = g.mids, h = g.highlights;
    if (s) { r += s[0] * sw; gg += s[1] * sw; b += s[2] * sw; }
    if (m) { r += m[0] * mw; gg += m[1] * mw; b += m[2] * mw; }
    if (h) { r += h[0] * hw; gg += h[1] * hw; b += h[2] * hw; }
    out[0] = clamp(r, 0, 255); out[1] = clamp(gg, 0, 255); out[2] = clamp(b, 0, 255);
  }
  var N = 33;
  function applyGrade(d, g) {
    var curves = {
      all: g.curve ? curveTable(g.curve) : null,
      r: g.rgb && g.rgb[0] ? curveTable(g.rgb[0]) : null,
      g: g.rgb && g.rgb[1] ? curveTable(g.rgb[1]) : null,
      b: g.rgb && g.rgb[2] ? curveTable(g.rgb[2]) : null
    };
    var lut = new Float32Array(N * N * N * 3), px = [0, 0, 0], i = 0, ri, gi, bI;
    var k = 255 / (N - 1);
    for (ri = 0; ri < N; ri++) for (gi = 0; gi < N; gi++) for (bI = 0; bI < N; bI++) {
      gradePixel(g, curves, ri * k, gi * k, bI * k, px);
      lut[i++] = px[0]; lut[i++] = px[1]; lut[i++] = px[2];
    }
    var sR = N * N * 3, sG = N * 3, sB = 3, q = (N - 1) / 255;
    for (var p = 0; p < d.length; p += 4) {
      // tetrahedral interpolation
      var fr = d[p] * q, fg = d[p + 1] * q, fb = d[p + 2] * q;
      var r0 = Math.min(N - 2, fr | 0), g0 = Math.min(N - 2, fg | 0), b0 = Math.min(N - 2, fb | 0);
      fr -= r0; fg -= g0; fb -= b0;
      var o = r0 * sR + g0 * sG + b0 * sB, a, bb, f1, f2, f3;
      if (fr > fg) {
        if (fg > fb) { a = sR; bb = sR + sG; f1 = fr; f2 = fg; f3 = fb; }
        else if (fr > fb) { a = sR; bb = sR + sB; f1 = fr; f2 = fb; f3 = fg; }
        else { a = sB; bb = sB + sR; f1 = fb; f2 = fr; f3 = fg; }
      } else {
        if (fb > fg) { a = sB; bb = sB + sG; f1 = fb; f2 = fg; f3 = fr; }
        else if (fb > fr) { a = sG; bb = sG + sB; f1 = fg; f2 = fb; f3 = fr; }
        else { a = sG; bb = sG + sR; f1 = fg; f2 = fr; f3 = fb; }
      }
      var far = o + sR + sG + sB;
      for (var c = 0; c < 3; c++) {
        d[p + c] = lut[o + c] + f1 * (lut[o + a + c] - lut[o + c]) +
          f2 * (lut[o + bb + c] - lut[o + a + c]) + f3 * (lut[far + c] - lut[o + bb + c]);
      }
    }
  }

  /* ---------------- portrait: skin-aware frequency smoothing ---------------- */
  /* Chroma-range skin likelihood (YCbCr). Classical colour test, not face
     detection: similarly coloured surfaces are smoothed gently too. */
  function skinLikelihood(r, g, b) {
    var y = luma(r, g, b), cb = 128 + (b - y) * 0.564, cr = 128 + (r - y) * 0.713;
    var dcb = (cb - 108) / 22, dcr = (cr - 153) / 19;
    return (1 - smooth(0.7, 1.5, Math.sqrt(dcb * dcb + dcr * dcr))) * smooth(30, 70, y);
  }
  /* self-guided filter: edge-preserving base layer in O(1) per pixel */
  function guided(p, w, h, radius, eps) {
    var n = p.length, sq = new Float32Array(n), i;
    for (i = 0; i < n; i++) sq[i] = p[i] * p[i];
    var mean = blur(p, w, h, radius, radius, 1), msq = blur(sq, w, h, radius, radius, 1);
    var a = new Float32Array(n), b = new Float32Array(n);
    for (i = 0; i < n; i++) {
      var v = Math.max(0, msq[i] - mean[i] * mean[i]);
      a[i] = v / (v + eps); b[i] = mean[i] * (1 - a[i]);
    }
    a = blur(a, w, h, radius, radius, 1); b = blur(b, w, h, radius, radius, 1);
    for (i = 0; i < n; i++) b[i] += a[i] * p[i];
    return b;
  }
  /* skin: { smooth, even, lift } */
  function applySkin(d, w, h, o) {
    var p = shrink(d, w, h, 900), n = p.w * p.h, i;
    var rad = Math.max(1, Math.round(Math.max(p.w, p.h) * 0.009));
    var br = guided(p.r, p.w, p.h, rad, 260), bg = guided(p.g, p.w, p.h, rad, 260), bbb = guided(p.b, p.w, p.h, rad, 260);
    var mask = new Float32Array(n), dr = new Float32Array(n), dg = new Float32Array(n), db = new Float32Array(n);
    for (i = 0; i < n; i++) {
      mask[i] = skinLikelihood(br[i], bg[i], bbb[i]);
      dr[i] = br[i] - p.r[i]; dg[i] = bg[i] - p.g[i]; db[i] = bbb[i] - p.b[i];
    }
    mask = blur(mask, p.w, p.h, rad, rad, 1);
    upsample(w, h, p.w, p.h, function (q, a, b, c, e, fx, fy) {
      var m = bi(mask, a, b, c, e, fx, fy);
      if (m < 0.01) return;
      var s = m * o.smooth; // only the low/mid delta moves, so pores and lashes survive
      var r = d[q] + bi(dr, a, b, c, e, fx, fy) * s;
      var g = d[q + 1] + bi(dg, a, b, c, e, fx, fy) * s;
      var bl = d[q + 2] + bi(db, a, b, c, e, fx, fy) * s;
      var L = luma(r, g, bl), ev = m * (o.even || 0);
      if (ev) { // pull chroma toward a flattering warm skin vector
        r = lerp(r, L + 30, ev); g = lerp(g, L - 8, ev); bl = lerp(bl, L - 30, ev);
      }
      var lift = m * (o.lift || 0) * (1 - clamp(L / 255, 0, 1));
      d[q] = r + lift * 40; d[q + 1] = g + lift * 34; d[q + 2] = bl + lift * 30;
    });
  }

  /* ---------------- local tone / lighting ---------------- */
  /* local: { shadows, highlights, clarity, dehaze-like depth } */
  function applyLocal(d, w, h, o) {
    var p = shrink(d, w, h, 480), L = lumaPlane(p), long = Math.max(p.w, p.h);
    var wide = blur(L, p.w, p.h, long * 0.06);
    var mid = blur(L, p.w, p.h, long * 0.018);
    upsample(w, h, p.w, p.h, function (q, a, b, c, e, fx, fy) {
      var base = bi(wide, a, b, c, e, fx, fy) / 255;
      var y = luma(d[q], d[q + 1], d[q + 2]);
      var gain = 1 + (o.shadows || 0) * (1 - base) * (1 - base) - (o.highlights || 0) * base * base;
      var det = (o.clarity || 0) * (y - bi(mid, a, b, c, e, fx, fy)) * (1 - Math.abs(y / 127.5 - 1) * 0.6);
      d[q] = d[q] * gain + det; d[q + 1] = d[q + 1] * gain + det; d[q + 2] = d[q + 2] * gain + det;
    });
  }
  /* light: { x, y, radius, key, fill, color } — a soft radial key light */
  function applyLight(d, w, h, o) {
    var long = Math.max(w, h), cx = o.x * w, cy = o.y * h, rr = o.radius * long, x, y;
    var col = o.color || [255, 255, 255];
    for (y = 0; y < h; y++) {
      for (x = 0; x < w; x++) {
        var i = (y * w + x) * 4, dx = (x - cx) / rr, dy = (y - cy) / rr;
        var fall = 1 / (1 + Math.pow(dx * dx + dy * dy, 1.6));
        var amb = 1 - (o.fill || 0) * (1 - fall), k = (o.key || 0) * fall;
        for (var c = 0; c < 3; c++) {
          var v = d[i + c] * amb;
          d[i + c] = v + (col[c] - v) * k * (v / 255 * 0.7 + 0.15);
        }
      }
    }
  }
  /* atmosphere: { color, amount, y } — aerial haze that pools around a height */
  function applyHaze(d, w, h, o) {
    var p = shrink(d, w, h, 320), L = blur(lumaPlane(p), p.w, p.h, Math.max(p.w, p.h) * 0.02);
    upsample(w, h, p.w, p.h, function (q, a, b, c, e, fx, fy, x, y) {
      var dy = (y / h - o.y) / 0.45;
      var wisp = 0.65 + 0.7 * noise(x / w * 3.1, y / h * 5.3, 91);
      var t = o.amount * Math.exp(-dy * dy) * wisp * (0.45 + 0.55 * bi(L, a, b, c, e, fx, fy) / 255);
      for (var k = 0; k < 3; k++) d[q + k] += (o.color[k] - d[q + k]) * t;
    });
  }

  /* ---------------- optics ---------------- */
  /* softFocus: { x, y, inner, outer, radius, shape:'band'|'oval' } */
  function applySoftFocus(d, w, h, o) {
    var p = shrink(d, w, h, 640), long = Math.max(p.w, p.h), rad = long * o.radius;
    var r = blur(p.r, p.w, p.h, rad), g = blur(p.g, p.w, p.h, rad), b = blur(p.b, p.w, p.h, rad);
    upsample(w, h, p.w, p.h, function (q, a, bb, c, e, fx, fy, x, y) {
      var dx = o.shape === 'band' ? 0 : (x / w - o.x) * 1.15, dy = y / h - o.y;
      var t = smooth(o.inner, o.outer, Math.sqrt(dx * dx + dy * dy));
      if (t <= 0) return;
      d[q] += (bi(r, a, bb, c, e, fx, fy) - d[q]) * t;
      d[q + 1] += (bi(g, a, bb, c, e, fx, fy) - d[q + 1]) * t;
      d[q + 2] += (bi(b, a, bb, c, e, fx, fy) - d[q + 2]) * t;
    });
  }
  /* glow: { bloom, threshold, tint, halation, streak, streakTint, orton } */
  function applyGlow(d, w, h, o) {
    var p = shrink(d, w, h, 480), n = p.w * p.h, long = Math.max(p.w, p.h), i;
    var th = (o.threshold == null ? 0.68 : o.threshold) * 255;
    var mr = new Float32Array(n), mg = new Float32Array(n), mb = new Float32Array(n), m = new Float32Array(n);
    for (i = 0; i < n; i++) {
      var k = smooth(th - 30, th + 40, Math.max(luma(p.r[i], p.g[i], p.b[i]), 0.8 * Math.max(p.r[i], p.g[i], p.b[i])));
      m[i] = k * 255;
    }
    var area = blur(m, p.w, p.h, long * 0.07);
    for (i = 0; i < n; i++) {
      m[i] *= 1 - 0.82 * smooth(0.08, 0.6, area[i] / 255);
      var mk = m[i] / 255;
      mr[i] = p.r[i] * mk; mg[i] = p.g[i] * mk; mb[i] = p.b[i] * mk;
    }
    var layers = [], tint = o.tint || [1, 1, 1];
    if (o.bloom) {
      [[mr, tint[0]], [mg, tint[1]], [mb, tint[2]]].forEach(function (c) {
        var near = blur(c[0], p.w, p.h, long * 0.012, null, 3), far = blur(c[0], p.w, p.h, long * 0.05, null, 3);
        for (var j = 0; j < n; j++) near[j] = (near[j] * 0.85 + far[j] * 1.5) * o.bloom * c[1];
        layers.push(near);
      });
    }
    var halo = null, streak = null;
    if (o.halation) {
      halo = blur(m, p.w, p.h, long * 0.012, null, 3);
      for (i = 0; i < n; i++) halo[i] = Math.max(0, halo[i] - m[i] * 0.45) * o.halation;
    }
    if (o.streak) {
      var core = new Float32Array(n);
      // flares come from small, very bright sources: not faces, rims or walls
      var around = blur(m, p.w, p.h, long * 0.02);
      for (i = 0; i < n; i++) core[i] = Math.max(0, m[i] - around[i] * 1.25) * smooth(th + 15, 255, luma(p.r[i], p.g[i], p.b[i]) + 20);
      // a tight bright flare plus a long faint tail; point sources carry little
      // energy once spread along a line, hence the high gain
      streak = blur(core, p.w, p.h, long * 0.035, 1, 2);
      var tail = blur(core, p.w, p.h, long * 0.11, 1, 3);
      for (i = 0; i < n; i++) streak[i] = 130 * (1 - Math.exp(-(streak[i] * 6 + tail[i] * 11) * o.streak / 130));
    }
    var soft = null;
    if (o.orton) {
      var rad = long * 0.014;
      soft = [blur(p.r, p.w, p.h, rad), blur(p.g, p.w, p.h, rad), blur(p.b, p.w, p.h, rad)];
    }
    var st = o.streakTint || [0.35, 0.6, 1];
    var hc = [1, 0.34, 0.1];
    upsample(w, h, p.w, p.h, function (q, a, b, c, e, fx, fy) {
      var hv = halo ? bi(halo, a, b, c, e, fx, fy) : 0, sv = streak ? bi(streak, a, b, c, e, fx, fy) : 0;
      for (var ch = 0; ch < 3; ch++) {
        var v = d[q + ch];
        if (soft) { // Orton: screen + multiply mix of a defocused copy
          var s = bi(soft[ch], a, b, c, e, fx, fy);
          var sc = 255 - (255 - v) * (255 - s) / 255;
          v = lerp(v, (sc + v * s / 255) / 2, o.orton);
        }
        var add = (layers.length ? bi(layers[ch], a, b, c, e, fx, fy) : 0) + hv * hc[ch] + sv * st[ch];
        d[q + ch] = add > 0 ? 255 - (255 - v) * (1 - Math.min(1, add / 255)) : v;
      }
    });
  }
  /* lens: red/blue fringing that grows toward the corners */
  function applyAberration(d, w, h, amount) {
    var src = new Uint8ClampedArray(d), cx = (w - 1) / 2, cy = (h - 1) / 2, x, y;
    var inv = 1 / (cx * cx + cy * cy || 1);
    function sample(u, v, c) {
      u = clamp(u, 0, w - 1); v = clamp(v, 0, h - 1);
      var x0 = u | 0, y0 = v | 0, x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1);
      return lerp(lerp(src[(y0 * w + x0) * 4 + c], src[(y0 * w + x1) * 4 + c], u - x0),
        lerp(src[(y1 * w + x0) * 4 + c], src[(y1 * w + x1) * 4 + c], u - x0), v - y0);
    }
    for (y = 0; y < h; y++) for (x = 0; x < w; x++) {
      var dx = x - cx, dy = y - cy, k = amount * (dx * dx + dy * dy) * inv, i = (y * w + x) * 4;
      d[i] = sample(x - dx * k, y - dy * k, 0);
      d[i + 2] = sample(x + dx * k, y + dy * k, 2);
    }
  }

  /* ---------------- film finishing ---------------- */
  /* leaks: [[x, y, radius, r, g, b, strength]] screened over the frame */
  function applyLeaks(d, w, h, list) {
    var long = Math.max(w, h);
    list.forEach(function (L, li) {
      var cx = L[0] * w, cy = L[1] * h, rr = L[2] * long, x, y;
      for (y = 0; y < h; y++) for (x = 0; x < w; x++) {
        var dx = (x - cx) / rr, dy = (y - cy) / (rr * 1.5), dd = dx * dx + dy * dy;
        if (dd >= 1) continue;
        var t = (1 - dd) * (1 - dd) * L[6] * (0.55 + 0.9 * noise(x / long * 4, y / long * 9, 40 + li));
        t = Math.min(1, t);
        var i = (y * w + x) * 4;
        d[i] += (255 - d[i]) * t * L[3] / 255;
        d[i + 1] += (255 - d[i + 1]) * t * L[4] / 255;
        d[i + 2] += (255 - d[i + 2]) * t * L[5] / 255;
      }
    });
  }
  function applyVignette(d, w, h, amount, color) {
    var x, y, col = color || [0, 0, 0];
    for (y = 0; y < h; y++) for (x = 0; x < w; x++) {
      var dx = (x + 0.5) / w * 2 - 1, dy = (y + 0.5) / h * 2 - 1;
      var t = amount * smooth(0.25, 1.85, dx * dx + dy * dy), i = (y * w + x) * 4;
      d[i] += (col[0] - d[i]) * t; d[i + 1] += (col[1] - d[i + 1]) * t; d[i + 2] += (col[2] - d[i + 2]) * t;
    }
  }
  /* grain: { amount, size, color } — clumped two-octave silver grain,
     strongest in the mid-shadows like real negative stock */
  function applyGrain(d, w, h, o) {
    var cell = Math.max(1, Math.max(w, h) / 1500 * (o.size || 1)), x, y;
    for (y = 0; y < h; y++) for (x = 0; x < w; x++) {
      var i = (y * w + x) * 4, u = x / cell, v = y / cell;
      var L = luma(d[i], d[i + 1], d[i + 2]) / 255;
      var wt = o.amount * (0.35 + 2.6 * L * (1 - L) * (1.25 - L * 0.5));
      var mono = (noise(u, v, 7) - 0.5) * 1.5 + (noise(u / 2.3, v / 2.3, 8) - 0.5) * 0.8;
      var n = mono * wt;
      if (o.color) {
        d[i] += n + (noise(u, v, 17) - 0.5) * wt * o.color;
        d[i + 1] += n + (noise(u, v, 18) - 0.5) * wt * o.color;
        d[i + 2] += n + (noise(u, v, 19) - 0.5) * wt * o.color;
      } else {
        d[i] += n; d[i + 1] += n; d[i + 2] += n;
      }
    }
  }
  /* anti-aliased capsule stamp used by dust, scratches and brush strokes */
  function capsule(d, w, h, x0, y0, x1, y1, rad, col, alpha, opts) {
    var minX = Math.max(0, Math.floor(Math.min(x0, x1) - rad - 1)), maxX = Math.min(w - 1, Math.ceil(Math.max(x0, x1) + rad + 1));
    var minY = Math.max(0, Math.floor(Math.min(y0, y1) - rad - 1)), maxY = Math.min(h - 1, Math.ceil(Math.max(y0, y1) + rad + 1));
    var vx = x1 - x0, vy = y1 - y0, len2 = vx * vx + vy * vy || 1, len = Math.sqrt(len2);
    for (var y = minY; y <= maxY; y++) for (var x = minX; x <= maxX; x++) {
      var t = clamp(((x - x0) * vx + (y - y0) * vy) / len2, 0, 1);
      var px = x - x0 - vx * t, py = y - y0 - vy * t, dist = Math.sqrt(px * px + py * py);
      var cov = clamp(rad - dist + 0.5, 0, 1);
      if (cov <= 0) continue;
      var a = alpha * cov, shade = 0;
      if (opts) {
        var side = (px * -vy + py * vx) / len / rad; // -1..1 across the stroke
        if (opts.bristle) {
          var br = noise(side * 3.5 + opts.seed, t * 1.6, 23);
          shade = (br - 0.5) * opts.bristle - side * opts.bristle * 0.35;
          a *= 0.78 + 0.22 * br;
        }
        if (opts.tooth) a *= 0.42 + 0.58 * smooth(0.35, 0.65, noise(x / opts.cell, y / opts.cell, 31) * 0.8 + noise(x / opts.cell * 2.3, y / opts.cell * 2.3, 32) * 0.2);
      }
      var i = (y * w + x) * 4;
      d[i] += (col[0] + shade - d[i]) * a;
      d[i + 1] += (col[1] + shade - d[i + 1]) * a;
      d[i + 2] += (col[2] + shade - d[i + 2]) * a;
    }
  }
  function applyDust(d, w, h, amount) {
    var long = Math.max(w, h), i;
    for (i = 0; i < 90 * amount; i++) {
      var x = rnd(i, 1, 50) * w, y = rnd(i, 2, 50) * h, r = long * (0.0006 + Math.pow(rnd(i, 3, 50), 3) * 0.0028);
      var light = rnd(i, 4, 50) > 0.35;
      capsule(d, w, h, x, y, x + (rnd(i, 5, 50) - 0.5) * r * 5, y + (rnd(i, 6, 50) - 0.5) * r * 5, r,
        light ? [245, 238, 220] : [25, 20, 16], 0.35 + rnd(i, 7, 50) * 0.45);
    }
    for (i = 0; i < 5 * amount; i++) {
      var sx = rnd(i, 8, 51) * w, sy = rnd(i, 9, 51) * h * 0.5, len = h * (0.2 + rnd(i, 10, 51) * 0.6);
      capsule(d, w, h, sx, sy, sx + (rnd(i, 11, 51) - 0.5) * long * 0.02, sy + len, Math.max(0.35, long * 0.0004), [240, 232, 214], 0.3);
    }
  }
  /* frame: instant-film border drawn inside the picture (size unchanged) */
  function applyFrame(d, w, h) {
    var s = Math.min(w, h), side = Math.round(s * 0.045), bottom = Math.round(s * 0.16), x, y;
    for (y = 0; y < h; y++) for (x = 0; x < w; x++) {
      if (x >= side && x < w - side && y >= side && y < h - bottom) continue;
      var i = (y * w + x) * 4, t = (rnd(x, y, 60) - 0.5) * 5;
      d[i] = 243 + t; d[i + 1] = 238 + t; d[i + 2] = 226 + t;
    }
  }
  /* surface: { paper, canvas } — a lit height field multiplied into the image */
  function applySurface(d, w, h, o) {
    var long = Math.max(w, h), cell = Math.max(1, long / 700), x, y;
    var weaveK = Math.PI * 2 / Math.max(3, long / 260);
    function height(x, y) {
      var v = 0;
      if (o.paper) v += o.paper * (noise(x / cell, y / cell, 70) * 0.7 + noise(x / cell / 3.5, y / cell / 3.5, 71));
      if (o.canvas) v += o.canvas * (Math.sin(x * weaveK) * Math.sin(y * weaveK) * 0.55 + noise(x / cell, y / cell, 72) * 0.5);
      return v;
    }
    var off = Math.max(1, Math.round(cell));
    for (y = 0; y < h; y++) for (x = 0; x < w; x++) {
      var f = 1 + (height(x, y) - height(x - off, y - off)) * 0.11, i = (y * w + x) * 4;
      d[i] *= f; d[i + 1] *= f; d[i + 2] *= f;
    }
  }

  /* ---------------- painterly ---------------- */
  /* soft generalised Kuwahara: flattens into paint patches, keeps edges */
  function kuwahara(p, r) {
    var w = p.w, h = p.h, W = w + 1, n = W * (h + 1);
    var SR = new Float64Array(n), SG = new Float64Array(n), SB = new Float64Array(n), SL = new Float64Array(n), SQ = new Float64Array(n);
    var x, y;
    for (y = 0; y < h; y++) {
      var a = 0, b = 0, c = 0, l = 0, q = 0;
      for (x = 0; x < w; x++) {
        var i = y * w + x, L = luma(p.r[i], p.g[i], p.b[i]), j = (y + 1) * W + x + 1;
        a += p.r[i]; b += p.g[i]; c += p.b[i]; l += L; q += L * L;
        SR[j] = SR[j - W] + a; SG[j] = SG[j - W] + b; SB[j] = SB[j - W] + c; SL[j] = SL[j - W] + l; SQ[j] = SQ[j - W] + q;
      }
    }
    var out = { w: w, h: h, r: new Float32Array(w * h), g: new Float32Array(w * h), b: new Float32Array(w * h) };
    var quad = [[-r, -r], [0, -r], [-r, 0], [0, 0], [-r / 2 | 0, -r / 2 | 0]];
    for (y = 0; y < h; y++) for (x = 0; x < w; x++) {
      var tw = 0, rr = 0, gg = 0, bb = 0;
      for (var k = 0; k < 5; k++) {
        var x0 = clamp(x + quad[k][0], 0, w - 1), y0 = clamp(y + quad[k][1], 0, h - 1);
        var x1 = clamp(x + quad[k][0] + r + 1, x0 + 1, w), y1 = clamp(y + quad[k][1] + r + 1, y0 + 1, h);
        var A = y0 * W + x0, B = y0 * W + x1, C = y1 * W + x0, D = y1 * W + x1, cnt = (x1 - x0) * (y1 - y0);
        var m = (SL[D] - SL[B] - SL[C] + SL[A]) / cnt;
        var v = Math.max(0, (SQ[D] - SQ[B] - SQ[C] + SQ[A]) / cnt - m * m);
        var s = 1 / (1 + v * v * 0.004);
        s += 1e-9;
        tw += s;
        rr += s * (SR[D] - SR[B] - SR[C] + SR[A]) / cnt;
        gg += s * (SG[D] - SG[B] - SG[C] + SG[A]) / cnt;
        bb += s * (SB[D] - SB[B] - SB[C] + SB[A]) / cnt;
      }
      var o = y * w + x;
      out.r[o] = rr / tw; out.g[o] = gg / tw; out.b[o] = bb / tw;
    }
    return out;
  }
  /* smoothed edge-tangent field from the structure tensor */
  function flowField(p, radius) {
    var w = p.w, h = p.h, L = lumaPlane(p), n = w * h;
    var xx = new Float32Array(n), yy = new Float32Array(n), xy = new Float32Array(n), x, y;
    for (y = 0; y < h; y++) for (x = 0; x < w; x++) {
      var i = y * w + x;
      var gx = L[y * w + Math.min(w - 1, x + 1)] - L[y * w + Math.max(0, x - 1)];
      var gy = L[Math.min(h - 1, y + 1) * w + x] - L[Math.max(0, y - 1) * w + x];
      xx[i] = gx * gx; yy[i] = gy * gy; xy[i] = gx * gy;
    }
    xx = blur(xx, w, h, radius); yy = blur(yy, w, h, radius); xy = blur(xy, w, h, radius);
    var ang = new Float32Array(n), mag = new Float32Array(n);
    for (var k = 0; k < n; k++) {
      var trace = xx[k] + yy[k];
      var coh = trace > 1e-3 ? Math.sqrt((xx[k] - yy[k]) * (xx[k] - yy[k]) + 4 * xy[k] * xy[k]) / trace : 0;
      var a = 0.5 * Math.atan2(2 * xy[k], xx[k] - yy[k]) + Math.PI / 2;
      // flat areas get a gentle sweeping direction instead of noise
      if (trace < 60 || coh < 0.25) a = -0.5 + (noise((k % w) / w * 4, (k / w | 0) / h * 4, 80) - 0.5) * 1.8;
      ang[k] = a; mag[k] = Math.sqrt(trace);
    }
    return { angle: ang, mag: mag };
  }
  /* line-integral convolution of noise along the flow = bristle height map */
  function bristleMap(p, flow, len) {
    var w = p.w, h = p.h, out = new Float32Array(w * h), cell = Math.max(1, Math.max(w, h) / 650), x, y;
    for (y = 0; y < h; y++) for (x = 0; x < w; x++) {
      var i = y * w + x, cx = Math.cos(flow.angle[i]), cy = Math.sin(flow.angle[i]), s = 0;
      for (var t = -len; t <= len; t++) {
        s += rnd((x + cx * t * cell) / cell + 0.5, (y + cy * t * cell) / cell + 0.5, 81);
      }
      out[i] = s / (2 * len + 1) - 0.5;
    }
    return out;
  }
  function writePlanes(d, w, h, p) {
    upsample(w, h, p.w, p.h, function (q, a, b, c, e, fx, fy) {
      d[q] = bi(p.r, a, b, c, e, fx, fy);
      d[q + 1] = bi(p.g, a, b, c, e, fx, fy);
      d[q + 2] = bi(p.b, a, b, c, e, fx, fy);
    });
  }
  /* extended difference-of-Gaussians: pen lines that follow real contours */
  function xdog(p, sigma, k) {
    var L = lumaPlane(p), a = blur(L, p.w, p.h, sigma, sigma, 2), b = blur(L, p.w, p.h, sigma * 2.4, sigma * 2.4, 2);
    var out = new Float32Array(L.length);
    for (var i = 0; i < L.length; i++) out[i] = clamp((b[i] - a[i] - 2) / k, 0, 1);
    return out; // 0 = blank, 1 = solid line
  }

  function paintOil(d, w, h, o) {
    var p = shrink(d, w, h, 1100), long = Math.max(p.w, p.h);
    var flat = kuwahara(p, Math.max(1, Math.round(long * (o.radius || 0.007))));
    var flow = flowField(flat, long * 0.012);
    var bristle = blur(bristleMap(flat, flow, 9), p.w, p.h, long > 700 ? 1 : 0, null, 1);
    writePlanes(d, w, h, flat);
    var height = new Float32Array(p.w * p.h), L = lumaPlane(flat), i;
    for (i = 0; i < height.length; i++) height[i] = bristle[i] * 3.2 + L[i] / 255 * 0.5;
    var relief = new Float32Array(p.w * p.h), x, y;
    for (y = 0; y < p.h; y++) for (x = 0; x < p.w; x++) {
      relief[y * p.w + x] = height[y * p.w + x] - height[Math.max(0, y - 2) * p.w + Math.max(0, x - 2)];
    }
    upsample(w, h, p.w, p.h, function (q, a, b, c, e, fx, fy) {
      var lit = bi(relief, a, b, c, e, fx, fy) * 48 * (o.relief || 1) + bi(bristle, a, b, c, e, fx, fy) * 34;
      d[q] += lit; d[q + 1] += lit; d[q + 2] += lit;
    });
  }

  /* layered oriented brush strokes; positions live in normalised space */
  function paintStrokes(d, w, h, o) {
    var p = shrink(d, w, h, 700), long = Math.max(p.w, p.h), out = Math.max(w, h);
    var flow = flowField(p, long * 0.015), scale = w / p.w;
    var soft = { w: p.w, h: p.h, r: blur(p.r, p.w, p.h, long * 0.004), g: blur(p.g, p.w, p.h, long * 0.004), b: blur(p.b, p.w, p.h, long * 0.004) };
    var chalk = !!o.chalk, x, y;
    if (chalk) {
      for (var q = 0; q < d.length; q += 4) { d[q] = o.ground[0] + d[q] * 0.1; d[q + 1] = o.ground[1] + d[q + 1] * 0.1; d[q + 2] = o.ground[2] + d[q + 2] * 0.1; }
    } else {
      writePlanes(d, w, h, soft); // underpainting
    }
    var layers = chalk ? [[0.0075, 0.85, 0], [0.0042, 0.8, 8], [0.0028, 0.9, 18]] : [[0.012, 0.95, 0], [0.0065, 0.92, 4], [0.0032, 0.95, 16]];
    layers.forEach(function (layer, li) {
      var rad = layer[0] * long, gap = Math.max(1, rad * (chalk ? 1.75 : 1.45));
      var cols = Math.ceil(p.w / gap), rows = Math.ceil(p.h / gap), count = cols * rows, k;
      var order = new Int32Array(count);
      for (k = 0; k < count; k++) order[k] = k;
      for (k = count - 1; k > 0; k--) { var j = (rnd(k, li, 90) * (k + 1)) | 0, t = order[k]; order[k] = order[j]; order[j] = t; }
      for (var n = 0; n < count; n++) {
        var c = order[n], cx = c % cols, cy = (c / cols) | 0;
        var sx = (cx + rnd(cx, cy, 91 + li)) * gap, sy = (cy + rnd(cx, cy, 95 + li)) * gap;
        var ix = Math.min(p.w - 1, sx | 0), iy = Math.min(p.h - 1, sy | 0), i = iy * p.w + ix;
        if (flow.mag[i] < layer[2]) continue; // fine layers only where there is detail
        var ang = flow.angle[i] + (rnd(cx, cy, 99 + li) - 0.5) * 0.45;
        var len = rad * (1.6 + rnd(cx, cy, 103 + li) * 2.2);
        var jit = (rnd(cx, cy, 107 + li) - 0.5) * 30;
        var src = li === 2 ? p : soft, L = luma(src.r[i], src.g[i], src.b[i]), sat = o.saturation || 1.18;
        var col = [
          clamp(L + (src.r[i] - L) * sat + jit + (rnd(cx, cy, 111) - 0.5) * 18, 0, 255),
          clamp(L + (src.g[i] - L) * sat + jit, 0, 255),
          clamp(L + (src.b[i] - L) * sat + jit + (rnd(cx, cy, 115) - 0.5) * 18, 0, 255)];
        if (chalk) { col[0] = col[0] * 0.88 + 34; col[1] = col[1] * 0.88 + 30; col[2] = col[2] * 0.88 + 34; }
        var dx = Math.cos(ang) * len / 2, dy = Math.sin(ang) * len / 2;
        capsule(d, w, h, (sx - dx) * scale, (sy - dy) * scale, (sx + dx) * scale, (sy + dy) * scale,
          Math.max(0.7, rad * scale * (chalk ? 0.72 : 0.8)), col, layer[1],
          chalk ? { tooth: true, cell: Math.max(1.5, out / 300) } : { bristle: 34, seed: (c % 97) * 1.7 });
      }
    });
  }

  function paintWash(d, w, h, o) {
    var p = shrink(d, w, h, 1000), long = Math.max(p.w, p.h), n = p.w * p.h, x, y, i;
    var warped = { w: p.w, h: p.h, r: new Float32Array(n), g: new Float32Array(n), b: new Float32Array(n) };
    var amp = long * 0.006, f = 38 / long;
    for (y = 0; y < p.h; y++) for (x = 0; x < p.w; x++) {
      var u = clamp(Math.round(x + (noise(x * f, y * f, 120) - 0.5) * amp * 2), 0, p.w - 1);
      var v = clamp(Math.round(y + (noise(x * f, y * f, 121) - 0.5) * amp * 2), 0, p.h - 1);
      var j = v * p.w + u; i = y * p.w + x;
      warped.r[i] = p.r[j]; warped.g[i] = p.g[j]; warped.b[i] = p.b[j];
    }
    var flat = kuwahara(warped, Math.max(1, Math.round(long * 0.0055)));
    var L = lumaPlane(flat);
    var wide = blur(L, p.w, p.h, long * 0.006);
    var ink = o.ink ? xdog(flat, Math.max(1, long * 0.0018), 12) : null;
    var paper = o.paperRGB || [247, 242, 230];
    for (y = 0; y < p.h; y++) for (x = 0; x < p.w; x++) {
      i = y * p.w + x;
      var r = flat.r[i], g = flat.g[i], b = flat.b[i], l = L[i];
      var pool = clamp((Math.abs(l - wide[i]) - 4) / 52, 0, 1);              // pigment gathers at wash edges
      var bloom = noise(x / long * 9, y / long * 9, 122) - 0.5;         // back-runs
      var grain = noise(x / long * 420, y / long * 420, 123) - 0.5;     // granulation
      if (o.ink) {
        // tonal washes of black ink; only strong reds/oranges keep colour
        var q = Math.pow(l / 255, 0.75) * 4.2, step = Math.floor(q);
        var tone = clamp((step + smooth(0.2, 0.8, q - step)) / 4.2 + bloom * 0.22, 0, 1.05);
        var mx = Math.max(r, g, b), mn = Math.min(r, g, b), hue = hueOf(r, g, b, mx, mn);
        var accent = smooth(70, 120, mx - mn) * (1 - smooth(22, 42, Math.min(hue, 360 - hue)));
        var dens = clamp((1 - tone) * 0.92 + pool * 0.25 + grain * (1 - tone) * 0.16, 0, 1);
        r = lerp(paper[0], 24, dens); g = lerp(paper[1], 27, dens); b = lerp(paper[2], 33, dens);
        r = lerp(r, 196, accent * 0.85); g = lerp(g, 62, accent * 0.85); b = lerp(b, 40, accent * 0.85);
        var line = 1 - ink[i] * 0.78;
        r *= line; g *= line; b *= line;
      } else {
        var sat = o.saturation || 1.3;
        r = l + (r - l) * sat; g = l + (g - l) * sat; b = l + (b - l) * sat;
        // thin the paint: transparent pigment over white paper
        var thin = clamp(0.12 + smooth(150, 250, l) * 0.6 + bloom * 0.55 - pool * 0.3, 0, 0.85);
        var dark = 1 - pool * 0.2 + grain * 0.12;
        r = lerp(r, paper[0], thin) * dark; g = lerp(g, paper[1], thin) * dark; b = lerp(b, paper[2], thin) * dark;
      }
      // ragged unpainted margin
      var edge = Math.min(x / p.w, 1 - x / p.w, y / p.h, 1 - y / p.h);
      var ragged = 1 - smooth(0.008, 0.05, edge + (noise(x / long * 22, y / long * 22, 124) - 0.5) * 0.055);
      flat.r[i] = lerp(r, paper[0], ragged); flat.g[i] = lerp(g, paper[1], ragged); flat.b[i] = lerp(b, paper[2], ragged);
    }
    writePlanes(d, w, h, flat);
  }

  function paintGouache(d, w, h, o) {
    var p = shrink(d, w, h, 1100), long = Math.max(p.w, p.h);
    var flat = kuwahara(p, Math.max(1, Math.round(long * 0.006)));
    var L = lumaPlane(flat), lines = xdog(flat, Math.max(1, long * 0.0014), 13);
    for (var i = 0; i < L.length; i++) {
      var q = L[i] / 255 * 6, step = Math.floor(q);
      var target = (step + smooth(0.2, 0.8, q - step)) / 6 * 255;
      // shift luminance onto the step but keep chroma, so pale skies don't band
      var sat = (o.saturation || 1.3) * (1 - smooth(190, 245, L[i]) * 0.25);
      var y = target + 4, a = lines[i] * 0.8;
      flat.r[i] = lerp(y + (flat.r[i] - L[i]) * sat, 62, a);
      flat.g[i] = lerp(y + (flat.g[i] - L[i]) * sat, 36, a);
      flat.b[i] = lerp(y + (flat.b[i] - L[i]) * sat, 40, a);
    }
    writePlanes(d, w, h, flat);
  }

  var PAINTERS = { oil: paintOil, strokes: paintStrokes, wash: paintWash, gouache: paintGouache };

  /* ---------------- recipe runner ---------------- */
  function apply(data, w, h, look) {
    var d = new Uint8ClampedArray(data);
    if (look.skin) applySkin(d, w, h, look.skin);
    if (look.paint && look.paintMix == null) PAINTERS[look.paint.type](d, w, h, look.paint);
    else if (look.paint) {                     // a partial paint layer keeps photographic detail
      var painted = new Uint8ClampedArray(d);
      PAINTERS[look.paint.type](painted, w, h, look.paint);
      for (var i = 0; i < d.length; i += 4) {
        for (var c = 0; c < 3; c++) d[i + c] += (painted[i + c] - d[i + c]) * look.paintMix;
      }
    }
    if (look.local) applyLocal(d, w, h, look.local);
    if (look.grade) applyGrade(d, look.grade);
    if (look.light) applyLight(d, w, h, look.light);
    if (look.haze) applyHaze(d, w, h, look.haze);
    if (look.softFocus) applySoftFocus(d, w, h, look.softFocus);
    if (look.glow) applyGlow(d, w, h, look.glow);
    if (look.aberration) applyAberration(d, w, h, look.aberration);
    if (look.leaks) applyLeaks(d, w, h, look.leaks);
    if (look.vignette) applyVignette(d, w, h, look.vignette, look.vignetteColor);
    if (look.surface) applySurface(d, w, h, look.surface);
    if (look.grain) applyGrain(d, w, h, look.grain);
    if (look.dust) applyDust(d, w, h, look.dust);
    if (look.frame) applyFrame(d, w, h);
    return d;
  }

  global.PhotoLooks = { apply: apply, skinLikelihood: skinLikelihood, curveTable: curveTable, blur: blur, guided: guided };
})(typeof window !== 'undefined' ? window : globalThis);
