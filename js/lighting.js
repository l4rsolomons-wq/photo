/* Prism Photo Editor — Lighting Studio (v2.1): Highlight Sheen, Shadow Depth
   and directional light. DOM-free, classical, no AI.

   Everything works on luminance and keeps hue:
   - tonal masks come from an edge-aware base (a fast guided filter), so whole
     areas move together while pores, hair and fabric texture stay put and no
     outlines glow;
   - brightening moves colours towards white and darkening scales them, with a
     soft shoulder and a protected black point, so nothing new is clipped;
   - the smooth parts are worked out on a grid of at most 512 px taken from the
     picture itself, so a small preview and a 24 MP export look the same.
   Settings are plain numbers; the photo is never changed. */
(function (global) {
  'use strict';

  var GRID = 512;
  var SECTIONS = {
    hi: { amount: 0, threshold: 65, softness: 50, spread: 20, warmth: 0, tint: 0, rolloff: 50, protect: 60 },
    sh: { amount: 0, threshold: 40, softness: 50, depth: 0, warmth: 0, tint: 0, falloff: 30, protect: 60 },
    dir: { amount: 0, angle: 315, x: 50, y: 40, spread: 50, falloff: 40, softness: 60 }
  };
  var SIGNED = { warmth: true, tint: true };

  /* each preset is only a list of numbers that differ from the defaults */
  var PRESETS = [
    { id: 'soft-studio', name: 'Soft Studio Light', desc: 'Gentle frontal key with open, even shadows.',
      hi: { amount: 30, threshold: 58, softness: 75, spread: 35, warmth: 8 }, sh: { amount: 8, depth: 12, protect: 80 },
      dir: { amount: 30, angle: 330, x: 45, y: 35, spread: 70, softness: 85 } },
    { id: 'beauty-glow', name: 'Beauty Glow', desc: 'Luminous, forgiving highlights and soft contrast.',
      hi: { amount: 48, threshold: 52, softness: 85, spread: 55, warmth: 14, tint: 6, rolloff: 65, protect: 75 },
      sh: { amount: 0, depth: 6 }, dir: { amount: 22, angle: 0, x: 50, y: 34, spread: 55, softness: 90 } },
    { id: 'cinematic-sculpt', name: 'Cinematic Sculpt', desc: 'Side key, warm highlights, cool deep shadows.',
      hi: { amount: 32, threshold: 62, warmth: 26 }, sh: { amount: 38, threshold: 45, depth: 45, warmth: -24 },
      dir: { amount: 55, angle: 290, x: 48, y: 40, spread: 55, falloff: 45, softness: 50 } },
    { id: 'golden-sheen', name: 'Golden Sheen', desc: 'Warm, polished shine on skin, hair and fabric.',
      hi: { amount: 55, threshold: 55, softness: 60, spread: 30, warmth: 55, tint: 4, protect: 70 },
      sh: { amount: 14, depth: 18, warmth: 16 }, dir: { amount: 25, angle: 55, x: 58, y: 35, spread: 65 } },
    { id: 'cool-editorial', name: 'Cool Editorial', desc: 'Crisp, clean sheen with cool shadows.',
      hi: { amount: 36, threshold: 66, softness: 35, spread: 12, warmth: -22, rolloff: 40 },
      sh: { amount: 24, threshold: 42, depth: 36, warmth: -34, tint: -4 } },
    { id: 'dramatic-portrait', name: 'Dramatic Portrait', desc: 'Hard-edged mood: strong key and rich shadow.',
      hi: { amount: 34, threshold: 64, softness: 40 }, sh: { amount: 55, threshold: 50, depth: 55, falloff: 25, protect: 55 },
      dir: { amount: 72, angle: 300, x: 46, y: 36, spread: 42, falloff: 55, softness: 35 } },
    { id: 'natural-dimension', name: 'Natural Dimension', desc: 'A little shape and depth without a visible effect.',
      hi: { amount: 20, threshold: 64, softness: 65 }, sh: { amount: 14, depth: 30, protect: 70 },
      dir: { amount: 18, angle: 320, spread: 70, softness: 80 } },
    { id: 'high-key', name: 'High-Key Polish', desc: 'Bright and airy, with whites held back from clipping.',
      hi: { amount: 58, threshold: 45, softness: 90, spread: 45, rolloff: 75, protect: 90 },
      sh: { amount: 0, protect: 100 }, dir: { amount: 30, angle: 0, x: 50, y: 30, spread: 90, falloff: 20, softness: 100 } },
    { id: 'low-key', name: 'Low-Key Depth', desc: 'Darker surroundings around a soft pool of light.',
      hi: { amount: 26, threshold: 60, warmth: 12 }, sh: { amount: 62, threshold: 55, softness: 70, depth: 35, falloff: 15, protect: 65 },
      dir: { amount: 60, angle: 340, x: 50, y: 36, spread: 30, falloff: 45, softness: 75 } },
    { id: 'subtle-contour', name: 'Subtle Contour', desc: 'Fine modelling of cheeks, jaw and folds.',
      hi: { amount: 22, threshold: 68, softness: 45, spread: 10 }, sh: { amount: 20, threshold: 48, depth: 48, falloff: 20, protect: 75 } }
  ];

  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
  function smooth(t) { t = t <= 0 ? 0 : (t >= 1 ? 1 : t); return t * t * (3 - 2 * t); }
  function shallow(o) { var out = {}; for (var k in o) out[k] = o[k]; return out; }

  function section(name) { return shallow(SECTIONS[name]); }
  function defaults() {
    return { on: true, preset: null, amount: 100, hi: section('hi'), sh: section('sh'), dir: section('dir') };
  }
  function limit(sec, key, v) {
    v = +v;
    if (!isFinite(v)) return SECTIONS[sec][key];
    return clamp(v, SIGNED[key] ? -100 : 0, key === 'angle' ? 360 : 100);
  }
  /* any saved or partial object -> complete, in-range settings */
  function normalize(s) {
    var out = defaults();
    if (!s) return out;
    out.on = s.on !== false;
    out.preset = typeof s.preset === 'string' ? s.preset : null;
    if (s.amount != null) out.amount = clamp(+s.amount || 0, 0, 100);
    ['hi', 'sh', 'dir'].forEach(function (sec) {
      for (var k in SECTIONS[sec]) if (s[sec] && s[sec][k] != null) out[sec][k] = limit(sec, k, s[sec][k]);
    });
    return out;
  }
  var copy = normalize;
  function presetSettings(id) {
    for (var i = 0; i < PRESETS.length; i++) {
      if (PRESETS[i].id === id) {
        var out = normalize(PRESETS[i]);
        out.preset = id;
        return out;
      }
    }
    return null;
  }
  function sectionActive(s, name) {
    var v = s[name];
    if (name === 'dir') return v.amount > 0;
    return v.amount > 0 || !!v.warmth || !!v.tint || v.depth > 0;
  }
  function active(s) {
    return !!s && s.on && s.amount > 0 && (sectionActive(s, 'hi') || sectionActive(s, 'sh') || sectionActive(s, 'dir'));
  }

  /* ---------------- masks and light, all on 0..1 ---------------- */
  function highlightMask(y, threshold, softness) {
    var t = threshold / 100, w = 0.03 + softness / 100 * 0.3;
    return smooth((y - (t - w)) / (2 * w));
  }
  function shadowMask(y, threshold, softness, falloff) {
    var t = threshold / 100, w = 0.03 + softness / 100 * 0.3;
    var m = 1 - smooth((y - (t - w)) / (2 * w));
    if (m > 0 && falloff > 0) m *= Math.pow(clamp(1 - y / (t + w), 0, 1), falloff / 100 * 1.5);
    return m;
  }
  /* Exposure from the light at (u,v) of a picture of width/height `aspect`.
     Positive = lit, negative = shaded; 0 when the intensity is 0.
     angle: where the light comes from, clockwise from the top. */
  function lightAt(u, v, aspect, d) {
    var ax = aspect >= 1 ? 1 : aspect, ay = aspect >= 1 ? 1 / aspect : 1;
    var px = (u - d.x / 100) * ax, py = (v - d.y / 100) * ay;
    var a = d.angle * Math.PI / 180, sx = Math.sin(a), sy = -Math.cos(a);
    var w = 0.04 + d.softness / 100 * 0.6;
    var side = smooth((px * sx + py * sy) / (2 * w) + 0.5) * 2 - 1;     // -1 away .. +1 towards
    var r = Math.sqrt(px * px + py * py) / (0.12 + d.spread / 100);
    var env = 1 / (1 + Math.pow(r, 2 + d.falloff / 100 * 4));
    return d.amount / 100 * (env * (0.5 + 0.5 * side) - 0.7 * (0.5 - 0.5 * side));
  }
  /* black stays black and white is never exceeded */
  function relight(y, e) {
    if (e === 0) return y;
    var g = 1 + e * (e > 0 ? 0.9 : 0.65);
    var curve = g * y / (1 + (g - 1) * y);
    return e > 0 ? curve : (curve + g * y) / 2;
  }

  /* ---------------- the grid ---------------- */
  function lumaGrid(img) {
    var w = img.width, h = img.height, d = img.data;
    var k = Math.min(1, GRID / Math.max(w, h));
    var gw = Math.max(1, Math.round(w * k)), gh = Math.max(1, Math.round(h * k)), n = gw * gh;
    var sum = new Float64Array(n), count = new Float64Array(n), col = new Int32Array(w), x, y;
    for (x = 0; x < w; x++) col[x] = Math.min(gw - 1, ((x + 0.5) * gw / w) | 0);
    for (y = 0; y < h; y++) {
      var row = Math.min(gh - 1, ((y + 0.5) * gh / h) | 0) * gw;
      for (x = 0; x < w; x++) {
        var q = (y * w + x) * 4, j = row + col[x];
        sum[j] += 0.299 * d[q] + 0.587 * d[q + 1] + 0.114 * d[q + 2];
        count[j]++;
      }
    }
    var p = new Float32Array(n);
    for (x = 0; x < n; x++) p[x] = sum[x] / count[x] / 255;
    return { w: gw, h: gh, y: p };
  }
  /* guided filter kept as its coefficients: base = a*y + b at any resolution */
  function guide(g, radius, eps, blur) {
    var p = g.y, n = p.length, sq = new Float32Array(n), i;
    for (i = 0; i < n; i++) sq[i] = p[i] * p[i];
    var mean = blur(p, g.w, g.h, radius, radius, 1), msq = blur(sq, g.w, g.h, radius, radius, 1);
    var a = new Float32Array(n), b = new Float32Array(n);
    for (i = 0; i < n; i++) {
      var v = Math.max(0, msq[i] - mean[i] * mean[i]);
      a[i] = v / (v + eps);
      b[i] = mean[i] * (1 - a[i]);
    }
    return { a: blur(a, g.w, g.h, radius, radius, 1), b: blur(b, g.w, g.h, radius, radius, 1) };
  }

  /* img {data,width,height}; s settings. Returns img itself when nothing is on.
     inPlace: overwrite img (the export pipeline, to spare memory). */
  function apply(img, s, inPlace) {
    if (!active(s)) return img;
    var blur = global.PhotoLooks.blur;
    var w = img.width, h = img.height, d = img.data;
    var out = inPlace ? d : new Uint8ClampedArray(d);
    var master = s.amount / 100, hi = s.hi, sh = s.sh, dir = s.dir;
    var g = lumaGrid(img), n = g.w * g.h, long = Math.max(g.w, g.h), i, x, y;
    var c = guide(g, Math.max(1, Math.round(long * 0.015)), 0.004, blur);
    var base = new Float32Array(n);
    for (i = 0; i < n; i++) base[i] = c.a[i] * g.y[i] + c.b[i];

    var light = null;
    if (dir.amount > 0) {
      light = new Float32Array(n);
      for (y = 0; y < g.h; y++) for (x = 0; x < g.w; x++) {
        light[y * g.w + x] = lightAt((x + 0.5) / g.w, (y + 0.5) / g.h, w / h, dir) * master;
      }
      for (i = 0; i < n; i++) base[i] = relight(base[i], light[i]);
    }
    /* spread: the sheen reaches a little way into neighbouring lighter tones */
    var spread = null;
    if (sectionActive(s, 'hi') && hi.spread > 0) {
      var m = new Float32Array(n);
      for (i = 0; i < n; i++) m[i] = highlightMask(base[i], hi.threshold, hi.softness);
      var r = Math.max(1, Math.round(long * hi.spread / 100 * 0.045));
      var wide = blur(m, g.w, g.h, r, r, 2);
      spread = new Float32Array(n);
      for (i = 0; i < n; i++) {
        spread[i] = clamp(wide[i] * 1.8 - m[i], 0, 1) * smooth((base[i] - hi.threshold / 100 + 0.2) / 0.2);
      }
    }
    var big = sh.depth > 0 ? blur(base, g.w, g.h, Math.max(1, Math.round(long * 0.04)), null, 2) : null;

    var hiOn = sectionActive(s, 'hi'), shOn = sectionActive(s, 'sh');
    var hiK = hi.amount / 100 * master * 0.75, shK = sh.amount / 100 * master, depth = sh.depth / 100 * master;
    // the shoulder always ends below pure white; Protection starts it earlier and ends it lower
    var roll = hi.rolloff / 100 * 0.85;
    var hiKnee = 1 - (0.08 + hi.protect / 100 * 0.17), hiTop = 1 - (0.004 + hi.protect / 100 * 0.031);
    var black = sh.protect / 100 * 0.95;
    var hiW = hi.warmth / 100 * master * 0.11, hiT = hi.tint / 100 * master * 0.08;
    var shW = sh.warmth / 100 * master * 0.11, shT = sh.tint / 100 * master * 0.08;

    /* masks as tables: the per-pixel loop stays cheap */
    var STEPS = 1023, hiLut = new Float32Array(STEPS + 1), shLut = new Float32Array(STEPS + 1);
    for (i = 0; i <= STEPS; i++) {
      hiLut[i] = hiOn ? highlightMask(i / STEPS, hi.threshold, hi.softness) : 0;
      shLut[i] = shOn ? shadowMask(i / STEPS, sh.threshold, sh.softness, sh.falloff) : 0;
    }
    /* bilinear positions of each column on the grid */
    var x0 = new Int32Array(w), x1 = new Int32Array(w), fx = new Float32Array(w);
    for (x = 0; x < w; x++) {
      var gx = clamp((x + 0.5) * g.w / w - 0.5, 0, g.w - 1);
      x0[x] = gx | 0; x1[x] = Math.min(g.w - 1, x0[x] + 1); fx[x] = gx - x0[x];
    }
    function rows(p, y0, y1, fy, into) {      // one grid row, blended vertically
      for (var k = 0; k < g.w; k++) into[k] = p[y0 + k] + (p[y1 + k] - p[y0 + k]) * fy;
      return into;
    }
    var rA = new Float32Array(g.w), rB = new Float32Array(g.w), rL = new Float32Array(g.w),
      rS = new Float32Array(g.w), rG = new Float32Array(g.w);

    for (y = 0; y < h; y++) {
      var gy = clamp((y + 0.5) * g.h / h - 0.5, 0, g.h - 1), top = gy | 0;
      var fy = gy - top, a0 = top * g.w, a1 = Math.min(g.h - 1, top + 1) * g.w;
      rows(c.a, a0, a1, fy, rA); rows(c.b, a0, a1, fy, rB);
      if (light) rows(light, a0, a1, fy, rL);
      if (spread) rows(spread, a0, a1, fy, rS);
      if (big) rows(big, a0, a1, fy, rG);
      for (x = 0; x < w; x++) {
        var q = (y * w + x) * 4, red = d[q], green = d[q + 1], blue = d[q + 2];
        var i0 = x0[x], i1 = x1[x], f = fx[x];
        var y0 = (0.299 * red + 0.587 * green + 0.114 * blue) / 255;
        var B = (rA[i0] + (rA[i1] - rA[i0]) * f) * y0 + rB[i0] + (rB[i1] - rB[i0]) * f;
        B = B < 0 ? 0 : (B > 1 ? 1 : B);
        var Y = y0;
        if (light) {
          var e = rL[i0] + (rL[i1] - rL[i0]) * f;
          Y = relight(Y, e); B = relight(B, e);
        }
        var at = (B * STEPS + 0.5) | 0, mh = hiLut[at], ms = shLut[at];
        if (spread) mh += (rS[i0] + (rS[i1] - rS[i0]) * f) * (1 - mh);
        var Y2 = Y;

        if (mh > 0 && hiK > 0) {
          var fine = Y - B;
          fine = fine > 0.15 ? 0.15 : (fine < -0.15 ? -0.15 : fine);
          var lift = hiK * mh * ((1 - B) * Math.sqrt(B) + 0.5 * fine);
          if (roll > 0 && Y > 0.65) lift *= 1 - roll * smooth((Y - 0.65) / 0.35);
          if (lift > 0) {
            var v = Y + lift;
            if (v > hiKnee) {                       // soft shoulder below the protected white
              var start = Y > hiKnee ? Y : hiKnee, room = hiTop - start, over = v - start;
              v = room > 0 ? start + room * over / (room + over) : Y;
            }
            Y2 = v > 1 ? 1 : v;
          } else Y2 = Y + lift;
        }
        var drop = 0;
        if (ms > 0 && shK > 0) drop = shK * ms * Y2 * 0.55;
        if (depth > 0) {
          // local modelling: push each tone away from its surroundings, in shadows and mid-tones
          var local = B - (rG[i0] + (rG[i1] - rG[i0]) * f);
          local = local > 0.08 ? 0.08 : (local < -0.08 ? -0.08 : local);
          var mid = B < 0.45 ? 1 : 1 - smooth((B - 0.45) / 0.35);
          drop += depth * mid * (-0.9 * local * Math.min(1, Y2 * 4) + 0.07 * Y2 * ms);
        }
        if (drop !== 0) {
          if (drop > 0 && black > 0 && Y2 < 0.3) drop *= 1 - black * (1 - smooth(Y2 / 0.3));
          Y2 -= drop;
          Y2 = Y2 < 0 ? 0 : (Y2 > 1 ? 1 : Y2);
        }

        if (Y2 > y0) {
          var up = (Y2 - y0) / (1 - y0);
          red += (255 - red) * up; green += (255 - green) * up; blue += (255 - blue) * up;
        } else if (Y2 < y0) {
          var down = Y2 / y0;
          red *= down; green *= down; blue *= down;
        }
        var warm = hiW * mh + shW * ms, tint = hiT * mh + shT * ms;
        if (warm !== 0 || tint !== 0) {
          var reach = 4 * Y2 * (1 - Y2) + 0.25;
          reach = (reach > 1 ? 1 : reach) * 255 * (Y2 < 0.1 ? Y2 * 10 : 1);
          // warmth: red against blue; tint: magenta (+) against green; brightness unchanged
          var dr = (warm + tint * 0.5) * reach, dg = -tint * reach, db = (tint * 0.5 - warm) * reach;
          var lum = 0.299 * dr + 0.587 * dg + 0.114 * db;
          dr -= lum; dg -= lum; db -= lum;
          red += dr > 0 ? Math.min(dr, (255 - red) * 0.8) : Math.max(dr, -red * 0.8);
          green += dg > 0 ? Math.min(dg, (255 - green) * 0.8) : Math.max(dg, -green * 0.8);
          blue += db > 0 ? Math.min(db, (255 - blue) * 0.8) : Math.max(db, -blue * 0.8);
        }
        out[q] = red; out[q + 1] = green; out[q + 2] = blue;
      }
    }
    return inPlace ? img : { data: out, width: w, height: h };
  }

  global.PhotoLighting = {
    SECTIONS: SECTIONS, PRESETS: PRESETS, defaults: defaults, section: section, normalize: normalize, copy: copy,
    preset: presetSettings, active: active, sectionActive: sectionActive,
    highlightMask: highlightMask, shadowMask: shadowMask, lightAt: lightAt, relight: relight, apply: apply
  };
})(typeof window !== 'undefined' ? window : globalThis);
