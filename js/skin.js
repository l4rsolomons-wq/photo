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
  var PREPARE_WHOLE = 4500000; // pixels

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
    var n = 2 * r + 1, x, y, i;
    if (across) {
      for (y = 0; y < h; y++) {
        var base = y * w, acc = 0;
        for (i = -r; i <= r; i++) acc += src[base + clamp(i, 0, w - 1)];
        for (x = 0; x < w; x++) {
          dst[base + x] = acc / n;
          acc += src[base + (x + r + 1 < w ? x + r + 1 : w - 1)] - src[base + (x > r ? x - r : 0)];
        }
      }
      return;
    }
    // down the columns a whole row at a time, which is far kinder to the memory cache
    var sum = new Float64Array(w);
    for (i = -r; i <= r; i++) {
      var row = clamp(i, 0, h - 1) * w;
      for (x = 0; x < w; x++) sum[x] += src[row + x];
    }
    for (y = 0; y < h; y++) {
      var out = y * w, add = (y + r + 1 < h ? y + r + 1 : h - 1) * w, drop = (y > r ? y - r : 0) * w;
      for (x = 0; x < w; x++) { dst[out + x] = sum[x] / n; sum[x] += src[add + x] - src[drop + x]; }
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

  /* the three colour planes of the region, averaged over k*k cells */
  function reduceRGB(d, W, region, k) {
    var w = region.w, h = region.h, sw = Math.ceil(w / k), sh = Math.ceil(h / k), n = sw * sh;
    var p = [new Float32Array(n), new Float32Array(n), new Float32Array(n)], c = new Float32Array(n);
    var p0 = p[0], p1 = p[1], p2 = p[2];
    for (var y = 0; y < h; y++) {
      var row = ((y / k) | 0) * sw, i = ((y + region.y) * W + region.x) * 4;
      for (var x = 0; x < w; x++, i += 4) {
        var j = row + ((x / k) | 0);
        p0[j] += d[i]; p1[j] += d[i + 1]; p2[j] += d[i + 2]; c[j]++;
      }
    }
    for (var m = 0; m < n; m++) { p0[m] /= c[m]; p1[m] /= c[m]; p2[m] /= c[m]; }
    return p.map(function (q) { return { d: q, w: sw, h: sh, k: k }; });
  }
  function soften(s, radius) { return { d: blur3(s.d, s.w, s.h, radius / s.k), w: s.w, h: s.h, k: s.k }; }

  /* The blurred layers of one region. They depend only on the pixels, so one
     set serves every slider position and every stroke. */
  function layers(img, guide, region, long) {
    var W = img.width, d = img.data, gd = guide && guide.length === d.length ? guide : d;
    var w = region.w, h = region.h;
    var fine = Math.max(0.35, long * FINE), mid = Math.max(1.2, long * MID), wide = Math.max(4, long * WIDE);
    var kf = factor(fine), km = factor(mid), kw = factor(wide);
    var full = reduceRGB(d, W, region, kf), wider = reduceRGB(d, W, region, kw);
    var out = {
      g1: full.map(function (s) { return soften(s, fine); }),
      g2: reduceRGB(d, W, region, km).map(function (s) { return soften(s, mid); }),
      // blotches: what edge-preserving smoothing would change in the colour layer
      wash: wider.map(function (s) {
        var base = soften(s, mid), even = guided(base, wide / kw, 22 * 22);
        for (var i = 0; i < even.d.length; i++) even.d[i] -= base.d[i];
        return even;
      }),
      guide: (gd === d ? full : reduceRGB(gd, W, region, kf)).map(function (s) { return soften(s, fine); })
    };
    function luma(x, y) { var i = ((y + region.y) * W + x + region.x) * 4; return 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]; }
    out.m1 = blurred(luma, w, h, mid, km);
    out.m2 = blurred(function (x, y) { var v = luma(x, y); return v * v; }, w, h, mid, km);
    return out;
  }

  /* Reads planes along one image row at a time (bilinear). */
  function reader(planes, width) {
    var tables = {};
    var list = planes.map(function (s) {
      var t = tables[s.k];
      if (!t) {
        t = tables[s.k] = { x0: new Int32Array(width), x1: new Int32Array(width), tx: new Float32Array(width) };
        for (var x = 0; x < width; x++) {
          var fx = clamp((x + 0.5) / s.k - 0.5, 0, s.w - 1), x0 = fx | 0;
          t.x0[x] = x0; t.x1[x] = x0 < s.w - 1 ? x0 + 1 : x0; t.tx[x] = fx - x0;
        }
      }
      return { s: s, t: t, row: new Float32Array(s.w) };
    });
    var values = new Float64Array(planes.length);
    return {
      values: values,
      row: function (y) {
        for (var i = 0; i < list.length; i++) {
          var s = list[i].s, out = list[i].row;
          var fy = clamp((y + 0.5) / s.k - 0.5, 0, s.h - 1), y0 = fy | 0, ty = fy - y0;
          var a = y0 * s.w, b = (y0 < s.h - 1 ? y0 + 1 : y0) * s.w;
          for (var x = 0; x < s.w; x++) out[x] = s.d[a + x] * (1 - ty) + s.d[b + x] * ty;
        }
      },
      at: function (x) {
        for (var i = 0; i < list.length; i++) {
          var t = list[i].t, row = list[i].row, a = row[t.x0[x]];
          values[i] = a + (row[t.x1[x]] - a) * t.tx[x];
        }
      }
    };
  }

  /* Retouch img in place where the strokes are.
     opts.guide: the unstyled pixels (same size) used to recognise skin colour;
     opts.long: the photo's long side in img pixels;
     opts.key: identifies img's pixels, so the work can be reused. */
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
    var key = opts && opts.key && cache ? [opts.key, T.a, T.b, T.c, T.d, T.e, T.f, W, H].join('|') : null;
    // room around the paint for the widest filter, on a fixed grid
    var pad = Math.ceil(Math.max(long * MID * 4, long * WIDE * 4));
    var rx = Math.floor(Math.max(0, x0 - pad) / SNAP) * SNAP, ry = Math.floor(Math.max(0, y0 - pad) / SNAP) * SNAP;
    var region = {
      x: rx, y: ry,
      w: Math.min(W, Math.ceil((x1 + pad) / SNAP) * SNAP) - rx,
      h: Math.min(H, Math.ceil((y1 + pad) / SNAP) * SNAP) - ry
    };
    // Previews and ordinary photos are prepared whole: a growing stroke reuses the
    // work, and preview and export of the same size give identical pixels.
    if (W * H <= PREPARE_WHOLE) region = { x: 0, y: 0, w: W, h: H };
    else if (key) key += '|' + [region.x, region.y, region.w, region.h].join(',');

    var L = key && cache['sklay|' + key];
    if (!L) L = layers(img, opts && opts.guide, region, long);
    if (key && used) used['sklay|' + key] = L;
    // per pixel changes, kept between renders while the sliders stay put
    var dkey = key && 'skan|' + [key, skin.tone, skin.texture, skin.blemish, skin.preserve, skin.protect].join('|');
    var an = dkey && cache[dkey];
    if (!an && dkey) {
      var size = region.w * region.h;
      an = { delta: new Int16Array(size * 3), allow: new Uint8Array(size), done: new Uint8Array(size) };
    }
    if (an && used) used[dkey] = an;

    var tone = skin.tone / 100, keep = skin.preserve / 100, protect = !!skin.protect;
    // capped so that even the strongest settings leave some shape and pores
    var midCut = Math.min(0.75, skin.blemish / 100 * 0.65 + tone * 0.2);
    var highCut = skin.texture / 100 * (1 - keep) * 0.65;
    var spikeCut = skin.blemish / 100 * (0.95 - keep * 0.55);
    var d = img.data, strength = skin.strength / 100;
    var R = reader(L.g1.concat(L.g2, L.wash, L.guide, [L.m1, L.m2]), region.w), v = R.values;
    var change = [0, 0, 0];
    for (y = y0; y < y1; y++) {
      var ly = y - region.y;
      R.row(ly);
      for (x = x0; x < x1; x++) {
        var cover = m[y * W + x];
        if (!cover) continue;
        var lx = x - region.x, j = ly * region.w + lx, o = (y * W + x) * 4, p = j * 3, c, allow;
        if (an && an.done[j]) {
          allow = an.allow[j] / 255;
          change[0] = an.delta[p] / 16; change[1] = an.delta[p + 1] / 16; change[2] = an.delta[p + 2] / 16;
        } else {
          R.at(lx);
          var mean = v[12], spread = Math.sqrt(Math.max(0, v[13] - mean * mean));
          var ok = 1 - smooth((spread - 22) / 22);          // eyes, brows, hair, outlines
          if (protect && ok) ok *= skinColour(v[9], v[10], v[11]);
          allow = Math.round(ok * 255) / 255;
          // the source pixel is still untouched: each pixel is visited once per render
          for (c = 0; c < 3; c++) {
            var a = v[c], band = a - v[3 + c], hi = d[o + c] - a;
            band *= 1 - smooth((Math.abs(band) - 24) / 30);     // strong edges are features, not blemishes
            var spike = hi > 10 ? hi - 10 : hi < -10 ? hi + 10 : 0;
            // blotches are a few levels; anything much larger is a real edge, so leave it
            var wash = v[6 + c];
            wash *= 1 - smooth((Math.abs(wash) - 12) / 14);
            change[c] = Math.round((tone * wash - midCut * band - highCut * hi - spikeCut * spike * (1 - highCut)) * 16) / 16;
          }
          if (an) {
            an.done[j] = 1; an.allow[j] = Math.round(ok * 255);
            an.delta[p] = change[0] * 16; an.delta[p + 1] = change[1] * 16; an.delta[p + 2] = change[2] * 16;
          }
        }
        var k = cover * strength * allow;
        if (!k) continue;
        d[o] += k * change[0]; d[o + 1] += k * change[1]; d[o + 2] += k * change[2];
      }
    }
    return img;
  }

  global.PhotoSkin = {
    DEFAULTS: DEFAULTS, settings: settings, copy: copy, isActive: isActive,
    mask: mask, skinColour: skinColour, apply: apply
  };
})(typeof window !== 'undefined' ? window : globalThis);
