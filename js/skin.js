/* Prism Photo Editor — skin retouching by frequency separation (v1.8).
   Conventional filtering only: no AI, no face detection, DOM-free.

   Inside the painted area the picture is split into
     high  = picture - G1        pores and fine texture
     mid   = G1 - G2             spots and small blotches
     low   = G2                  colour and shading
   (G1, G2 are small and medium blurs). Tone smoothing evens the low band
   with an edge-preserving filter, blemish reduction lowers the mid band and
   unusually strong detail, texture refinement lowers the high band by no more
   than texture preservation allows.

   Features are protected two ways: strong local contrast (eyes, brows, hair,
   outlines) is left alone, and by default only skin-like colours change. */
(function (global) {
  'use strict';

  var DEFAULTS = { tone: 40, texture: 30, blemish: 50, preserve: 70, strength: 70, protect: true };
  // radii as a share of the photo's long side
  var FINE = 0.0015, MID = 0.006, WIDE = 0.025;
  var SNAP = 128;              // region grid; every reduction factor divides it

  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
  function smooth(t) { t = t < 0 ? 0 : t > 1 ? 1 : t; return t * t * (3 - 2 * t); }

  function settings() {
    var s = { strokes: [] };
    for (var k in DEFAULTS) s[k] = DEFAULTS[k];
    return s;
  }
  function copy(s) {
    var out = settings();
    for (var k in s) out[k] = s[k];
    out.strokes = (s && s.strokes ? s.strokes : []).slice();
    return out;
  }
  function isActive(s) {
    return !!s && s.strength > 0 && (s.tone > 0 || s.texture > 0 || s.blemish > 0) &&
      s.strokes.some(function (k) { return !k.erase; });
  }

  /* 0..1 painted area: each stroke adds (or erases) its feathered coverage,
     scaled by its intensity; pen pressure lowers how far one pass gets. */
  function mask(strokes, T, cache, used) {
    var out = new Float32Array(T.w * T.h);
    var tkey = 'sk:' + [T.a, T.b, T.c, T.d, T.e, T.f, T.w, T.h].join(',');
    strokes.forEach(function (s) {
      var key = tkey + ':' + s.id + ':' + s.pts.length;
      var cov = (cache && cache[key]) || global.PhotoDodgeBurn.coverage({ pts: s.pts, r: s.r, h: s.h, f: 1 }, T);
      if (used) used[key] = cov;
      for (var y = 0; y < cov.h; y++) {
        var row = (y + cov.y) * T.w + cov.x;
        for (var x = 0; x < cov.w; x++) {
          var v = cov.data[y * cov.w + x] * s.s;
          if (!v) continue;
          var i = row + x;
          out[i] = s.erase ? out[i] * (1 - v) : out[i] + v * (1 - out[i]);
        }
      }
    });
    return out;
  }

  /* ---------------- blurred layers, kept at reduced size ---------------- */
  function factor(radius) {
    var k = 1;
    while (k * 2 <= radius / 3 && k < SNAP) k *= 2;
    return k;
  }
  function box(src, dst, w, h, r, across) {
    var lines = across ? h : w, len = across ? w : h, next = across ? w : 1, step = across ? 1 : w;
    for (var l = 0; l < lines; l++) {
      var base = l * next, acc = 0, i;
      for (i = -r; i <= r; i++) acc += src[base + clamp(i, 0, len - 1) * step];
      for (i = 0; i < len; i++) {
        dst[base + i * step] = acc / (2 * r + 1);
        acc += src[base + Math.min(len - 1, i + r + 1) * step] - src[base + Math.max(0, i - r) * step];
      }
    }
  }
  function blur3(p, w, h, r) {
    if (r < 1) {                           // under a pixel: one gentle [r, 1, r] pass
      if (r <= 0) return p;
      var q = new Float32Array(p.length), o = new Float32Array(p.length), x, y, n = 1 + 2 * r;
      for (y = 0; y < h; y++) for (x = 0; x < w; x++) q[y * w + x] = (p[y * w + x] + r * (p[y * w + Math.max(0, x - 1)] + p[y * w + Math.min(w - 1, x + 1)])) / n;
      for (y = 0; y < h; y++) for (x = 0; x < w; x++) o[y * w + x] = (q[y * w + x] + r * (q[Math.max(0, y - 1) * w + x] + q[Math.min(h - 1, y + 1) * w + x])) / n;
      return o;
    }
    var a = new Float32Array(p), b = new Float32Array(p.length), ri = Math.round(r);
    for (var pass = 0; pass < 3; pass++) { box(a, b, w, h, ri, true); box(b, a, w, h, ri, false); }
    return a;
  }
  /* averages of get(x, y) over k*k cells of the region */
  function reduce(get, w, h, k) {
    var sw = Math.ceil(w / k), sh = Math.ceil(h / k), p = new Float32Array(sw * sh), n = new Float32Array(sw * sh);
    for (var y = 0; y < h; y++) {
      var row = ((y / k) | 0) * sw;
      for (var x = 0; x < w; x++) { var j = row + ((x / k) | 0); p[j] += get(x, y); n[j]++; }
    }
    for (var i = 0; i < p.length; i++) p[i] /= n[i];
    return { d: p, w: sw, h: sh, k: k };
  }
  function blurred(get, w, h, radius, k) {
    var s = reduce(get, w, h, k);
    s.d = blur3(s.d, s.w, s.h, radius / k);
    return s;
  }
  function sample(s, x, y) {
    var fx = clamp((x + 0.5) / s.k - 0.5, 0, s.w - 1), fy = clamp((y + 0.5) / s.k - 0.5, 0, s.h - 1);
    var x0 = fx | 0, y0 = fy | 0, x1 = x0 < s.w - 1 ? x0 + 1 : x0, y1 = y0 < s.h - 1 ? y0 + 1 : y0, tx = fx - x0, ty = fy - y0;
    var d = s.d, a = y0 * s.w, b = y1 * s.w;
    return (d[a + x0] * (1 - tx) + d[a + x1] * tx) * (1 - ty) + (d[b + x0] * (1 - tx) + d[b + x1] * tx) * ty;
  }
  /* edge-preserving smoothing (self-guided filter) of a small plane */
  function guided(p, r, eps) {
    var w = p.w, h = p.h, n = p.d.length, i;
    var sq = new Float32Array(n);
    for (i = 0; i < n; i++) sq[i] = p.d[i] * p.d[i];
    var mean = blur3(p.d, w, h, r), corr = blur3(sq, w, h, r);
    var a = new Float32Array(n), b = new Float32Array(n);
    for (i = 0; i < n; i++) {
      var v = Math.max(0, corr[i] - mean[i] * mean[i]);
      a[i] = v / (v + eps); b[i] = mean[i] * (1 - a[i]);
    }
    a = blur3(a, w, h, r); b = blur3(b, w, h, r);
    var out = new Float32Array(n);
    for (i = 0; i < n; i++) out[i] = a[i] * p.d[i] + b[i];
    return { d: out, w: w, h: h, k: p.k };
  }

  /* 0..1: how skin-like a colour is (broad chroma range, any lightness) */
  function skinColour(r, g, b) {
    var y = 0.299 * r + 0.587 * g + 0.114 * b;
    var cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
    var cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
    return smooth((cr - 130) / 8) * (1 - smooth((cr - 168) / 12)) *     // strong reds (lips) fade out
      smooth((cb - 72) / 10) * (1 - smooth((cb - 126) / 10)) * smooth((y - 20) / 25);
  }

  /* For one region: how each pixel would change at full strength (in 1/16
     levels) and how much of that it may receive (0..255). */
  function analyse(img, guide, region, long, s) {
    var W = img.width, d = img.data, gd = guide && guide.length === d.length ? guide : d;
    var w = region.w, h = region.h, x, y, c;
    function at(x, y) { return ((y + region.y) * W + x + region.x) * 4; }
    var fine = Math.max(0.35, long * FINE), mid = Math.max(1.2, long * MID), wide = Math.max(4, long * WIDE);
    var kf = factor(fine), km = factor(mid), kw = factor(wide);
    var tone = s.tone / 100, keep = s.preserve / 100;
    var midCut = Math.min(1, s.blemish / 100 * 0.85 + tone * 0.25);
    var highCut = s.texture / 100 * (1 - keep) * 0.9;
    var spikeCut = s.blemish / 100 * (1 - keep * 0.7);
    var delta = new Int16Array(w * h * 3), allow = new Uint8Array(w * h);
    for (c = 0; c < 3; c++) {
      var get = (function (c) { return function (x, y) { return d[at(x, y) + c]; }; })(c);
      var g1 = blurred(get, w, h, fine, kf), g2 = blurred(get, w, h, mid, km);
      var base = blurred(get, w, h, mid, kw), even = guided(base, wide / kw, 22 * 22);
      for (y = 0; y < h; y++) for (x = 0; x < w; x++) {
        var v = d[at(x, y) + c], a = sample(g1, x, y), m = a - sample(g2, x, y), hi = v - a;
        var spike = hi > 10 ? hi - 10 : hi < -10 ? hi + 10 : 0;
        // blotches are a few levels; anything much larger is a real edge, so leave it
        var wash = sample(even, x, y) - sample(base, x, y);
        wash *= 1 - smooth((Math.abs(wash) - 12) / 14);
        var change = tone * wash - midCut * m - highCut * hi - spikeCut * spike * (1 - highCut);
        delta[(y * w + x) * 3 + c] = Math.round(change * 16);
      }
    }
    function luma(x, y) { var i = at(x, y); return 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]; }
    var m1 = blurred(luma, w, h, mid, km);
    var m2 = blurred(function (x, y) { var v = luma(x, y); return v * v; }, w, h, mid, km);
    var gp = [0, 1, 2].map(function (c) { return blurred(function (x, y) { return gd[at(x, y) + c]; }, w, h, fine, kf); });
    for (y = 0; y < h; y++) for (x = 0; x < w; x++) {
      var mean = sample(m1, x, y), spread = Math.sqrt(Math.max(0, sample(m2, x, y) - mean * mean));
      var ok = 1 - smooth((spread - 22) / 22);
      if (s.protect && ok) ok *= skinColour(sample(gp[0], x, y), sample(gp[1], x, y), sample(gp[2], x, y));
      allow[y * w + x] = Math.round(ok * 255);
    }
    return { delta: delta, allow: allow, margin: Math.ceil(mid * 4) };
  }

  /* Retouch img in place where the strokes are.
     opts.guide: the unstyled pixels (same size) used to recognise skin colour;
     opts.long: the photo's long side in img pixels;
     opts.key: identifies img's pixels, so the analysis can be reused. */
  function apply(img, skin, T, opts, cache, used) {
    var W = img.width, H = img.height;
    var m = mask(skin.strokes, T, cache, used);
    var x0 = W, y0 = H, x1 = 0, y1 = 0, x, y;
    for (y = 0; y < H; y++) for (x = 0; x < W; x++) {
      if (m[y * W + x] > 0.002) {
        if (x < x0) x0 = x; if (x >= x1) x1 = x + 1;
        if (y < y0) y0 = y; if (y >= y1) y1 = y + 1;
      }
    }
    if (x1 <= x0) return img;
    var long = (opts && opts.long) || Math.max(W, H);
    // room around the paint for the widest filter, on a fixed grid
    var pad = Math.ceil(Math.max(long * MID * 4, long * WIDE * 4));
    var rx = Math.floor(Math.max(0, x0 - pad) / SNAP) * SNAP, ry = Math.floor(Math.max(0, y0 - pad) / SNAP) * SNAP;
    var region = {
      x: rx, y: ry,
      w: Math.min(W, Math.ceil((x1 + pad) / SNAP) * SNAP) - rx,
      h: Math.min(H, Math.ceil((y1 + pad) / SNAP) * SNAP) - ry
    };
    var key = opts && opts.key && ['skan', opts.key, T.a, T.b, T.c, T.d, T.e, T.f, W, H, region.x, region.y, region.w, region.h,
      skin.tone, skin.texture, skin.blemish, skin.preserve, skin.protect].join('|');
    var an = (key && cache && cache[key]) || analyse(img, opts && opts.guide, region, long, skin);
    if (key && used) used[key] = an;
    var d = img.data, strength = skin.strength / 100;
    for (y = y0; y < y1; y++) {
      for (x = x0; x < x1; x++) {
        var v = m[y * W + x];
        if (!v) continue;
        var j = (y - region.y) * region.w + x - region.x;
        var k = v * strength * an.allow[j] / 255;
        if (!k) continue;
        var o = (y * W + x) * 4, p = j * 3;
        d[o] += k * an.delta[p] / 16; d[o + 1] += k * an.delta[p + 1] / 16; d[o + 2] += k * an.delta[p + 2] / 16;
      }
    }
    return img;
  }

  global.PhotoSkin = {
    DEFAULTS: DEFAULTS, settings: settings, copy: copy, isActive: isActive,
    mask: mask, skinColour: skinColour, analyse: analyse, apply: apply
  };
})(typeof window !== 'undefined' ? window : globalThis);
