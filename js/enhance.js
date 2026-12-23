/* Prism Photo Editor — image enhancement (v1.3).
   Conventional, deterministic processing: histogram analysis, tone curves,
   edge-preserving noise reduction, local contrast and unsharp masking.
   No AI, no network, DOM-free.

   Enhancement corrects the photograph BEFORE presets and effects run:
     crop/rotate -> enhance -> preset (stageFx) -> adjustments (stageAdjust) */
(function (global) {
  'use strict';

  /* key, label, min, max, group */
  var DEFS = [
    ['exposure', 'Exposure', -100, 100, 'light'],
    ['brightness', 'Brightness', -100, 100, 'light'],
    ['contrast', 'Contrast', -100, 100, 'light'],
    ['highlights', 'Highlights', -100, 100, 'light'],
    ['shadows', 'Shadows', -100, 100, 'light'],
    ['whites', 'Whites', -100, 100, 'light'],
    ['blacks', 'Blacks', -100, 100, 'light'],
    ['whiteBalance', 'White Balance', 0, 100, 'color'],
    ['temperature', 'Temperature', -100, 100, 'color'],
    ['tint', 'Tint', -100, 100, 'color'],
    ['vibrance', 'Vibrance', -100, 100, 'color'],
    ['saturation', 'Saturation', -100, 100, 'color'],
    ['clarity', 'Clarity', -100, 100, 'detail'],
    ['sharpness', 'Sharpness', 0, 100, 'detail'],
    ['noiseReduction', 'Noise Reduction', 0, 100, 'detail']
  ];
  var KEYS = DEFS.map(function (d) { return d[0]; });

  /* One-click profiles: slider values plus the amount of image-aware auto
     correction. Everything a profile does is visible on the sliders. */
  var PROFILES = [
    { id: 'auto', name: 'Auto Enhance', auto: 100, values: {} },
    { id: 'natural', name: 'Natural', auto: 55, values: { vibrance: 8, clarity: 6, sharpness: 10 } },
    { id: 'bright', name: 'Bright & Clear', auto: 40, values: { exposure: 14, shadows: 18, whites: 10, blacks: -8, clarity: 16, vibrance: 14, sharpness: 16 } },
    { id: 'hdr', name: 'HDR Style', auto: 30, values: { highlights: -55, shadows: 58, clarity: 55, contrast: 8, vibrance: 22, sharpness: 18, blacks: -10 } },
    { id: 'portrait', name: 'Portrait Enhancement', auto: 40, values: { shadows: 16, highlights: -12, noiseReduction: 24, clarity: -6, sharpness: 14, temperature: 4, vibrance: 8 } },
    { id: 'landscape', name: 'Landscape Enhancement', auto: 40, values: { highlights: -24, shadows: 18, contrast: 12, blacks: -14, clarity: 32, vibrance: 32, sharpness: 26 } },
    { id: 'lowlight', name: 'Low-Light Recovery', auto: 60, values: { exposure: 26, shadows: 52, highlights: -28, noiseReduction: 45, vibrance: 10, clarity: 8 } },
    { id: 'detail', name: 'Sharpen Details', auto: 0, values: { sharpness: 58, clarity: 26, noiseReduction: 6 } }
  ];

  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
  function smooth(a, b, x) {
    var t = clamp((x - a) / (b - a), 0, 1);
    return t * t * (3 - 2 * t);
  }
  function defaults() {
    var values = {};
    KEYS.forEach(function (k) { values[k] = 0; });
    return { profile: 'none', strength: 100, auto: 0, values: values };
  }
  function fromProfile(id) {
    var out = defaults();
    PROFILES.forEach(function (p) {
      if (p.id !== id) return;
      out.profile = id;
      out.auto = p.auto;
      Object.keys(p.values).forEach(function (k) { out.values[k] = p.values[k]; });
    });
    return out;
  }
  function isActive(state) {
    return !!state && state.strength !== 0 && (state.auto > 0 || KEYS.some(function (k) { return !!state.values[k]; }));
  }

  /* ---------------- tone curve (monotone in input and in each control) ---------------- */
  function tone(x, p) {
    var e = p.exposure || 0;
    if (e) {
      var k = Math.pow(2, e * 0.015);
      // brightening uses a rational shoulder so highlights never clip
      x = k > 1 ? x * k / (1 + (k - 1) * x) : x * k;
    }
    if (p.blacks) {
      var bl = p.blacks / 100;
      if (bl < 0) x = Math.max(0, (x + bl * 0.12) / (1 + bl * 0.12));
      else x += bl * 0.12 * (1 - x) * (1 - x);
    }
    if (p.whites) x = Math.min(1, x * (1 + p.whites * 0.002));
    if (p.brightness) x = Math.pow(x, Math.pow(2, -p.brightness / 110));
    if (p.contrast) {
      var c = p.contrast / 100;
      var target = c > 0 ? x * x * (3 - 2 * x) : 0.5 + (x - 0.5) * 0.45;
      x += (target - x) * Math.abs(c);
    }
    return clamp(x, 0, 1);
  }
  /* shadows / highlights act on the local base so texture keeps its contrast */
  function regional(x, p) {
    return clamp(x + (p.shadows || 0) / 100 * 0.9 * x * (1 - x) * (1 - x) +
      (p.highlights || 0) / 100 * 0.9 * x * x * (1 - x), 0, 1);
  }

  /* ---------------- analysis ---------------- */
  /* Histogram, colour cast and skin statistics of the (cropped) source. */
  function analyze(img) {
    var d = img.data, n = img.width * img.height, step = Math.max(1, Math.floor(n / 120000));
    var hist = new Float64Array(256), total = 0, sum = 0, sumSq = 0, chromaSum = 0, skin = 0;
    var nr = 0, ng = 0, nb = 0, neutral = 0, ar = 0, ag = 0, ab = 0;
    var skinTest = global.PhotoLooks && global.PhotoLooks.skinLikelihood;
    for (var i = 0; i < n; i += step) {
      var o = i * 4;
      if (d[o + 3] < 8) continue;
      var r = d[o], g = d[o + 1], b = d[o + 2];
      var y = 0.299 * r + 0.587 * g + 0.114 * b, mx = Math.max(r, g, b), mn = Math.min(r, g, b);
      hist[Math.round(y)]++; total++; sum += y; sumSq += y * y; chromaSum += (mx - mn) / 255;
      ar += r; ag += g; ab += b;
      if (skinTest && skinTest(r, g, b) > 0.5) skin++;
      // near-neutral, mid-bright pixels are the best witnesses of the illuminant
      if (y > 50 && y < 235 && (mx - mn) / (mx || 1) < 0.22) { nr += r; ng += g; nb += b; neutral++; }
    }
    total = total || 1;
    function percentile(q) {
      var acc = 0;
      for (var k = 0; k < 256; k++) { acc += hist[k]; if (acc >= total * q) return k / 255; }
      return 1;
    }
    var dark = 0, light = 0, k;
    for (k = 0; k < 31; k++) dark += hist[k];
    for (k = 235; k < 256; k++) light += hist[k];
    var mean = sum / total;
    var gains = [1, 1, 1], damp = 1;
    if (neutral > total * 0.03) { gains = [nr, ng, nb].map(function (v) { return v / neutral; }); }
    else { gains = [ar, ag, ab].map(function (v) { return v / total; }); damp = 0.3; }
    var grey = (gains[0] + gains[1] + gains[2]) / 3;
    if (skin / total > 0.15) damp *= 0.55; // protect skin tones
    gains = gains.map(function (v) { return clamp(1 + (grey / Math.max(1, v) - 1) * damp, 0.86, 1.16); });
    return {
      p1: percentile(0.01), p50: percentile(0.5), p99: percentile(0.99),
      mean: mean / 255, std: Math.sqrt(Math.max(0, sumSq / total - mean * mean)) / 255,
      shadowFrac: dark / total, highlightFrac: light / total,
      chroma: chromaSum / total, skinFrac: skin / total, gains: gains
    };
  }

  /* Full-strength corrections, expressed in the same units as the sliders. */
  function autoValues(a) {
    var v = {};
    KEYS.forEach(function (k) { v[k] = 0; });
    var med = clamp(a.p50, 0.02, 0.98);
    if (med < 0.4 || med > 0.64) {
      var goal = med < 0.4 ? med + (0.45 - med) * 0.65 : med + (0.56 - med) * 0.5;
      var k = goal * (1 - med) / (med * (1 - goal));
      if (goal < med) k = goal / med;
      // bright scenes with real highlights (snow, high key) are left mostly alone
      v.exposure = clamp(Math.log(k) / Math.LN2 / 0.015, -22, 72);
    }
    var p1 = tone(a.p1, v), p50 = tone(a.p50, v), p99 = tone(a.p99, v);
    if (p99 < 0.93 && p99 > 0.2) v.whites = clamp((0.96 / p99 - 1) * 500, 0, 70);
    // deepening blacks or adding an S-curve would undo the lift on a dark photo
    var dim = smooth(0.25, 0.4, a.p50);
    if (p1 > 0.035) v.blacks = -clamp((p1 - 0.02) / 0.0012, 0, 70) * dim;
    if (p50 >= 0.4 && p50 < 0.46) v.brightness = clamp((0.46 - p50) * 90, 0, 8);
    v.shadows = clamp((a.shadowFrac - 0.07) * 130, 0, 42);
    v.highlights = -clamp((a.highlightFrac - 0.03) * 220, 0, 40);
    v.contrast = a.std < 0.21 ? clamp((0.21 - a.std) * 180, 0, 22) * dim : 0;
    v.whiteBalance = 80;
    if (a.chroma > 0.02) v.vibrance = clamp((0.3 - a.chroma) * 80, 0, 18);
    if (a.chroma > 0.55) v.saturation = -6;
    v.clarity = a.skinFrac > 0.2 ? 4 : (a.std < 0.24 ? 14 : 8);
    v.sharpness = 16;
    return v;
  }

  /* Effective parameters = (auto corrections x profile amount + sliders) x
     enhance strength, so 0% strength is always exactly the original. */
  function resolve(analysis, state) {
    var p = {}, amount = clamp((state.auto || 0) / 100, 0, 1);
    var k = clamp((state.strength == null ? 100 : state.strength) / 100, 0, 1);
    var auto = amount > 0 && analysis ? autoValues(analysis) : null;
    DEFS.forEach(function (d) {
      p[d[0]] = clamp((auto ? auto[d[0]] * amount : 0) + (state.values[d[0]] || 0), d[2], d[3]) * k;
    });
    p.gains = analysis ? analysis.gains : [1, 1, 1];
    return p;
  }

  /* ---------------- pixel processing ---------------- */
  function blurPlane(src, w, h, r, passes) { return global.PhotoLooks.blur(src, w, h, r, r, passes); }
  function lumaOf(d, n) {
    var y = new Float32Array(n);
    for (var i = 0; i < n; i++) y[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
    return y;
  }
  function addLuma(d, i, delta) { d[i * 4] += delta; d[i * 4 + 1] += delta; d[i * 4 + 2] += delta; }

  function denoise(d, w, h, amount) {
    var n = w * h, long = Math.max(w, h), radius = Math.max(1, Math.round(long / 800));
    var y = lumaOf(d, n), sigma = 4 + amount * 22;
    var base = global.PhotoLooks.guided(y, w, h, radius, sigma * sigma);
    var u = new Float32Array(n), v = new Float32Array(n), i;
    for (i = 0; i < n; i++) { u[i] = d[i * 4 + 2] - y[i]; v[i] = d[i * 4] - y[i]; }
    var su = blurPlane(u, w, h, radius * 2, 2), sv = blurPlane(v, w, h, radius * 2, 2);
    var mix = Math.min(1, amount * 1.25);
    for (i = 0; i < n; i++) {
      var ny = y[i] + (base[i] - y[i]) * mix;
      // chroma is smoothed only where luminance has no edge
      var keep = mix * (1 - smooth(6, 30, Math.abs(y[i] - base[i])));
      var cu = u[i] + (su[i] - u[i]) * keep, cv = v[i] + (sv[i] - v[i]) * keep;
      d[i * 4] = ny + cv;
      d[i * 4 + 2] = ny + cu;
      d[i * 4 + 1] = (ny - 0.299 * (ny + cv) - 0.114 * (ny + cu)) / 0.587;
    }
  }

  /* returns a new {data,width,height}; identity (a copy) when nothing is set */
  function apply(img, p) {
    var w = img.width, h = img.height, n = w * h, d = new Uint8ClampedArray(img.data), i;
    var out = { data: d, width: w, height: h };
    if (!p || !KEYS.some(function (k) { return !!p[k]; })) return out;
    var long = Math.max(w, h);

    if (p.noiseReduction > 0) denoise(d, w, h, p.noiseReduction / 100);

    var wb = (p.whiteBalance || 0) / 100, temp = (p.temperature || 0) / 100, tint = (p.tint || 0) / 100;
    var g = p.gains || [1, 1, 1];
    var gr = (1 + (g[0] - 1) * wb) * (1 + temp * 0.16) * (1 + tint * 0.05);
    var gg = (1 + (g[1] - 1) * wb) * (1 - tint * 0.12);
    var gb = (1 + (g[2] - 1) * wb) * (1 - temp * 0.16) * (1 + tint * 0.05);
    var norm = 1 / (0.299 * gr + 0.587 * gg + 0.114 * gb);
    if (wb || temp || tint) {
      gr *= norm; gg *= norm; gb *= norm;
      for (i = 0; i < n; i++) {
        var o = i * 4, mx = Math.max(d[o] * gr, d[o + 1] * gg, d[o + 2] * gb);
        var lim = mx > 255 ? 255 / mx : 1; // scale, don't clip: keeps highlight hue
        d[o] = d[o] * gr * lim; d[o + 1] = d[o + 1] * gg * lim; d[o + 2] = d[o + 2] * gb * lim;
      }
    }

    var toneOn = p.exposure || p.brightness || p.contrast || p.whites || p.blacks;
    var regionOn = p.shadows || p.highlights;
    if (toneOn || regionOn) {
      var lut = new Float32Array(256), reg = new Float32Array(256);
      for (i = 0; i < 256; i++) { lut[i] = tone(i / 255, p); reg[i] = regional(i / 255, p) - i / 255; }
      var base = null;
      if (regionOn) {
        var y0 = lumaOf(d, n);
        for (i = 0; i < n; i++) y0[i] = lut[Math.round(y0[i])] * 255;
        base = global.PhotoLooks.guided(y0, w, h, Math.max(2, Math.round(long * 0.02)), 900);
      }
      for (i = 0; i < n; i++) {
        var q = i * 4, r = d[q], gn = d[q + 1], b = d[q + 2];
        var y = 0.299 * r + 0.587 * gn + 0.114 * b;
        var yi = y | 0, yf = y - yi;
        var ny = lut[yi] + (lut[Math.min(255, yi + 1)] - lut[yi]) * yf;
        if (base) {
          var bv = clamp(base[i], 0, 255), bi0 = bv | 0;
          ny = clamp(ny + reg[bi0] + (reg[Math.min(255, bi0 + 1)] - reg[bi0]) * (bv - bi0), 0, 1);
        }
        ny *= 255;
        // chroma follows luminance gently, and is compressed instead of clipped
        var cs = Math.pow(clamp((ny + 4) / (y + 4), 0.4, 1.7), 0.75);
        var cr = (r - y) * cs, cg = (gn - y) * cs, cb = (b - y) * cs;
        var hi = Math.max(cr, cg, cb), lo = Math.min(cr, cg, cb), fit = 1;
        if (ny + hi > 255) fit = (255 - ny) / hi;
        if (ny + lo < 0) fit = Math.min(fit, ny / -lo);
        d[q] = ny + cr * fit; d[q + 1] = ny + cg * fit; d[q + 2] = ny + cb * fit;
      }
    }

    if (p.clarity) {
      var yc = lumaOf(d, n);
      var wide = blurPlane(yc, w, h, Math.max(2, Math.round(long * 0.022)), 2);
      var ca = p.clarity / 100 * 0.7;
      for (i = 0; i < n; i++) {
        var mid = 1 - Math.pow(yc[i] / 127.5 - 1, 2) * 0.8;
        addLuma(d, i, clamp(yc[i] - wide[i], -48, 48) * ca * mid);
      }
    }
    if (p.sharpness > 0) {
      var ys = lumaOf(d, n);
      var soft = blurPlane(ys, w, h, Math.max(1, Math.round(long / 1800)), 2);
      var sa = p.sharpness / 100 * 1.5;
      for (i = 0; i < n; i++) {
        var det = ys[i] - soft[i];
        // coring leaves faint noise alone; the clamp limits halos
        addLuma(d, i, clamp(det * sa * smooth(0.6, 4, Math.abs(det)), -28, 28));
      }
    }

    var vib = (p.vibrance || 0) / 100, sat = (p.saturation || 0) / 100;
    if (vib || sat) {
      var skinTest = global.PhotoLooks.skinLikelihood;
      for (i = 0; i < n; i++) {
        var s = i * 4, R = d[s], G = d[s + 1], B = d[s + 2];
        var Y = 0.299 * R + 0.587 * G + 0.114 * B;
        var M = Math.max(R, G, B), have = M > 0 ? (M - Math.min(R, G, B)) / M : 0;
        var boost = sat + vib * (1 - have);
        if (boost > 0) boost *= 1 - 0.55 * skinTest(R, G, B);
        var f = Math.max(0, 1 + boost);
        d[s] = Y + (R - Y) * f; d[s + 1] = Y + (G - Y) * f; d[s + 2] = Y + (B - Y) * f;
      }
    }
    return out;
  }

  /* short plain-language summary of what Auto Enhance found */
  function describe(a) {
    if (!a) return '';
    var out = [];
    if (a.p50 < 0.32) out.push('dark exposure'); else if (a.p50 > 0.68) out.push('bright exposure');
    else out.push('balanced exposure');
    if (a.std < 0.19) out.push('flat contrast');
    var g = a.gains;
    if (g[2] - g[0] > 0.05) out.push('warm cast'); else if (g[0] - g[2] > 0.05) out.push('cool cast');
    if (a.skinFrac > 0.15) out.push('skin tones protected');
    return out.join(' · ');
  }

  global.PhotoEnhance = {
    DEFS: DEFS, KEYS: KEYS, PROFILES: PROFILES,
    defaults: defaults, fromProfile: fromProfile, isActive: isActive,
    analyze: analyze, autoValues: autoValues, resolve: resolve, apply: apply, describe: describe
  };
})(typeof window !== 'undefined' ? window : globalThis);
