/* Prism Photo Editor — Atmosphere Studio (v2.3): Soft Focus, Halation, Bloom
   and Vignette. DOM-free, classical, no AI. Genuine image operations, not
   colour overlays:
   - Soft Focus blends towards a blurred copy of the picture itself, weakened
     near strong detail (Detail preservation) and in highlights/shadows as set,
     so features stay recognisable instead of melting.
   - Halation takes only the light above a threshold, blurs it and screens a
     film-coloured copy back — a colour-sensitive scatter around bright areas.
   - Bloom does the same job with a luminous, tintable glow and a choice of
     blend (screen / add / soft-light). It stays distinct from halation:
     bloom is near-white light, halation is coloured film scatter.
   - Vignette is an analytic fall-off around a movable centre, with a
     superellipse shape (roundness), feather, inner lift and outer darkening.
   Smooth work runs on a grid of at most 640 px from the picture itself, so a
   preview and a 24 MP export match. Soft Focus / Halation / Bloom honour the
   `alpha` mask (subject, background or painted, from pipeline scopeAlpha);
   the vignette is framing and applies to the whole frame.
   Settings are plain numbers; the photo is never changed. */
(function (global) {
  'use strict';

  var GRID = 640;
  var SECTIONS = {
    soft:    { on: false, amount: 40, radius: 45, diffusion: 50, detail: 45, hiSoft: 30, shSoft: 30, opacity: 85 },
    halation:{ on: false, amount: 45, threshold: 68, radius: 35, spread: 40, hue: 14, warmth: 55, opacity: 85, protect: 55 },
    bloom:   { on: false, amount: 40, threshold: 62, radius: 45, spread: 45, softness: 60, hue: 45, tint: 35, protect: 45, blend: 0 },
    vignette:{ on: false, amount: 55, radius: 62, feather: 55, roundness: 70, shape: 0, cx: 50, cy: 50, inner: 12, outer: 85, warmth: 10 }
  };
  var BLOOM_BLENDS = ['screen', 'add', 'soft'];
  var VIGNETTE_SHAPES = ['ellipse', 'rounded', 'oval'];

  var PRESETS = [
    { id: 'dreamy-portrait', name: 'Dreamy Portrait', desc: 'Soft focus with a whisper of bloom; features stay clear.',
      soft: { on: true, amount: 42, radius: 42, diffusion: 55, detail: 55, hiSoft: 40, shSoft: 25, opacity: 85 },
      bloom: { on: true, amount: 28, threshold: 66, tint: 22, protect: 60 } },
    { id: 'romantic-soft-focus', name: 'Romantic Soft Focus', desc: 'A stronger diffusion with warm glow in the highlights.',
      soft: { on: true, amount: 68, radius: 58, diffusion: 72, detail: 38, hiSoft: 55, shSoft: 40, opacity: 92 },
      bloom: { on: true, amount: 38, threshold: 60, hue: 38, tint: 45, warm: 0 }, },
    { id: 'film-halation', name: 'Film Halation', desc: 'Red-orange film scatter around every bright highlight.',
      halation: { on: true, amount: 62, threshold: 64, radius: 40, spread: 50, hue: 12, warmth: 65, opacity: 90, protect: 45 } },
    { id: 'warm-bloom', name: 'Warm Bloom', desc: 'A warm luminous halo around bright areas.',
      bloom: { on: true, amount: 58, threshold: 58, radius: 52, spread: 55, softness: 65, hue: 40, tint: 55, protect: 40, blend: 0 } },
    { id: 'cinematic-glow', name: 'Cinematic Glow', desc: 'Soft focus, halation and bloom together, plus a gentle vignette.',
      soft: { on: true, amount: 35, radius: 40, detail: 50, opacity: 80 },
      halation: { on: true, amount: 38, threshold: 70, warmth: 50 },
      bloom: { on: true, amount: 32, threshold: 64, tint: 30 },
      vignette: { on: true, amount: 40, radius: 70, feather: 60, outer: 70, inner: 6 } },
    { id: 'vintage-lens', name: 'Vintage Lens', desc: 'Old-glass softness, halation and a darkened frame edge.',
      soft: { on: true, amount: 52, radius: 55, diffusion: 60, detail: 30, hiSoft: 45, opacity: 88 },
      halation: { on: true, amount: 34, threshold: 72, hue: 18, warmth: 70 },
      vignette: { on: true, amount: 58, radius: 55, feather: 45, roundness: 45, shape: 1, outer: 88, inner: 4, warmth: 22 } },
    { id: 'subtle-vignette', name: 'Subtle Vignette', desc: 'Just a breath of darkening at the corners.',
      vignette: { on: true, amount: 32, radius: 72, feather: 62, roundness: 75, outer: 62, inner: 8 } },
    { id: 'dramatic-vignette', name: 'Dramatic Vignette', desc: 'Deep cinematic fall-off that pulls the eye to the centre.',
      vignette: { on: true, amount: 82, radius: 48, feather: 42, roundness: 65, outer: 96, inner: 4, warmth: 6 } },
    { id: 'editorial-atmosphere', name: 'Editorial Atmosphere', desc: 'Balanced softness, glow and framing for editorial portraits.',
      soft: { on: true, amount: 30, radius: 34, detail: 62, opacity: 78 },
      bloom: { on: true, amount: 30, threshold: 66, tint: 18, protect: 65 },
      vignette: { on: true, amount: 36, radius: 68, feather: 58, outer: 66, inner: 10 } },
    { id: 'ethereal-light', name: 'Ethereal Light', desc: 'Bright, airy bloom and halation, kept fine by protection.',
      bloom: { on: true, amount: 55, threshold: 55, radius: 60, spread: 60, softness: 80, hue: 48, tint: 28, protect: 70 },
      halation: { on: true, amount: 28, threshold: 74, hue: 30, warmth: 35, protect: 70 },
      soft: { on: true, amount: 26, radius: 48, diffusion: 70, detail: 45, hiSoft: 60, opacity: 75 },
      vignette: { on: true, amount: 18, radius: 80, feather: 70, outer: 45, inner: 22 } }
  ];

  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
  function smooth01(t) { t = t <= 0 ? 0 : (t >= 1 ? 1 : t); return t * t * (3 - 2 * t); }
  function shallow(o) { var out = {}; for (var k in o) out[k] = o[k]; return out; }

  function section(name) { return shallow(SECTIONS[name]); }
  function defaults() {
    var out = { on: true, preset: null, amount: 100, scope: 'all', invert: false, strokes: [] };
    Object.keys(SECTIONS).forEach(function (n) { out[n] = section(n); });
    return out;
  }
  function limit(key, def, v) {
    v = +v;
    if (!isFinite(v)) return def;
    if (key === 'hue') return clamp(v, 0, 360);
    if (key === 'warmth' || key === 'cx' || key === 'cy') return clamp(v, key === 'warmth' ? -100 : 0, 100);
    return clamp(v, 0, 100);
  }
  function normalize(s) {
    var out = defaults();
    if (!s) return out;
    out.on = s.on !== false;
    out.preset = typeof s.preset === 'string' ? s.preset : null;
    if (s.amount != null) out.amount = clamp(+s.amount || 0, 0, 100);
    out.scope = ['all', 'subject', 'background', 'paint'].indexOf(s.scope) >= 0 ? s.scope : 'all';
    out.invert = !!s.invert;
    out.strokes = Array.isArray(s.strokes) ? s.strokes.slice() : [];
    Object.keys(SECTIONS).forEach(function (sec) {
      for (var k in SECTIONS[sec]) {
        if (!s[sec] || s[sec][k] == null) continue;
        if (k === 'on') out[sec].on = !!s[sec].on;
        else if (k === 'blend') out[sec].blend = BLOOM_BLENDS.indexOf(s[sec].blend) >= 0 ? BLOOM_BLENDS.indexOf(s[sec].blend) : (s[sec].blend | 0);
        else if (k === 'shape') out[sec].shape = clamp(s[sec].shape | 0, 0, VIGNETTE_SHAPES.length - 1);
        else out[sec][k] = limit(k, SECTIONS[sec][k], s[sec][k]);
      }
      /* a section with its amount raised by a preset is on, even if the
         saved copy lost the flag */
      if (s[sec] && s[sec].on === undefined && out[sec].amount > 0 && out[sec].amount !== SECTIONS[sec].amount) out[sec].on = true;
    });
    out.bloom.blend = clamp(out.bloom.blend | 0, 0, 2);
    return out;
  }
  var copy = normalize;
  function forStorage(s) {
    var out = normalize(s);
    out.strokes = [];
    if (out.scope === 'paint') out.scope = 'all';
    out.invert = false;
    return out;
  }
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
    return !!s && !!s[name] && s[name].on && s[name].amount > 0;
  }
  function active(s) {
    if (!s || !s.on || !(s.amount > 0)) return false;
    return Object.keys(SECTIONS).some(function (n) { return sectionActive(s, n); });
  }
  function maskKey(s) {
    return (s && s.strokes ? s.strokes.map(function (t) { return t.id; }).join() : '') + '|' +
      (s ? s.scope + '|' + !!s.invert : '');
  }

  /* hue 0..360, sat 0..1, light 0..1 -> [r,g,b] 0..1 */
  function hsl(h, sat, li) {
    h = ((h % 360) + 360) % 360;
    var c = (1 - Math.abs(2 * li - 1)) * sat, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m = li - c / 2;
    var r = 0, g = 0, b = 0;
    if (h < 60) { r = c; g = x; } else if (h < 120) { r = x; g = c; }
    else if (h < 180) { g = c; b = x; } else if (h < 240) { g = x; b = c; }
    else if (h < 300) { r = x; b = c; } else { r = c; b = x; }
    return [r + m, g + m, b + m];
  }
  /* halation colour: the chosen hue kept film-saturated; warmth swings it
     towards red (+) or blue (-) and deepens it */
  function halationColour(hue, warmth) {
    var h = hue + warmth * -0.12;
    var sat = 0.55 + Math.abs(warmth) / 100 * 0.4;
    var li = 0.52 - Math.abs(warmth) / 100 * 0.06;
    return hsl(h, sat, li);
  }
  /* bloom colour: mostly light, tinted a little towards the hue */
  function bloomColour(hue, tint) {
    var c = hsl(hue, 0.75, 0.62);
    var t = tint / 100 * 0.7;
    return [1 - t + c[0] * t, 1 - t + c[1] * t, 1 - t + c[2] * t];
  }
  /* vignette fall-off 0 (centre) .. 1 (outside) at normalised (u,v) in -1..1
     space relative to the centre, already aspect-corrected by the caller.
     shape: 0 ellipse, 1 rounded rectangle, 2 tall oval. roundness/feather
     shape the superellipse exponent and the ramp width. */
  function vignetteFall(u, v, vg) {
    var shape = vg.shape | 0, round = vg.roundness / 100, radius = vg.radius / 100;
    var x = u, y = v;
    if (shape === 2) x *= 1.35;                       // tall oval: narrower across
    var e = 2 + (shape === 1 ? (1 - round) * 2.6 : (1 - round) * 0.7);
    var r = Math.pow(Math.pow(Math.abs(x), e) + Math.pow(Math.abs(y), e), 1 / e);
    var start = 0.25 + radius * 0.85;
    var span = 0.18 + vg.feather / 100 * 0.85;
    return smooth01((r - start) / span);
  }

  /* area-averaged RGB grid, at most GRID on the long side */
  function rgbGrid(img) {
    var w = img.width, h = img.height, d = img.data;
    var k = Math.min(1, GRID / Math.max(w, h));
    var gw = Math.max(1, Math.round(w * k)), gh = Math.max(1, Math.round(h * k)), n = gw * gh;
    var sr = new Float64Array(n), sg = new Float64Array(n), sb = new Float64Array(n), cnt = new Float64Array(n);
    var col = new Int32Array(w), x, y;
    for (x = 0; x < w; x++) col[x] = Math.min(gw - 1, ((x + 0.5) * gw / w) | 0);
    for (y = 0; y < h; y++) {
      var row = Math.min(gh - 1, ((y + 0.5) * gh / h) | 0) * gw;
      for (x = 0; x < w; x++) {
        var q = (y * w + x) * 4, j = row + col[x];
        sr[j] += d[q]; sg[j] += d[q + 1]; sb[j] += d[q + 2]; cnt[j]++;
      }
    }
    var r = new Float32Array(n), g = new Float32Array(n), b = new Float32Array(n);
    for (x = 0; x < n; x++) { r[x] = sr[x] / cnt[x]; g[x] = sg[x] / cnt[x]; b[x] = sb[x] / cnt[x]; }
    return { w: gw, h: gh, r: r, g: g, b: b };
  }

  /* Blurred highlight excess above `threshold` (0..100), with a near core and
     a wide skirt mixed by spread. Returns a 0..1 plane. */
  function glowPlane(grid, threshold, radius, spread, softness, blur) {
    var gw = grid.w, gh = grid.h, n = gw * gh, i;
    var thr = threshold / 100;
    var plane = new Float32Array(n);
    for (i = 0; i < n; i++) {
      var y = (0.299 * grid.r[i] + 0.587 * grid.g[i] + 0.114 * grid.b[i]) / 255;
      var mx = Math.max(grid.r[i], grid.g[i], grid.b[i]) / 255;
      var lum = Math.max(y, mx * 0.85);
      var soft = 0.05 + softness / 100 * 0.18;
      plane[i] = smooth01((lum - (thr - soft)) / (2 * soft)) * clamp((lum - thr + 0.25) / 0.45, 0, 1);
    }
    var longG = Math.max(gw, gh);
    var rNear = Math.max(1, Math.round(longG * (0.004 + radius / 100 * 0.03)));
    var near = blur(plane, gw, gh, rNear, rNear, 3);
    var skirtAmt = spread / 100;
    if (skirtAmt > 0.02) {
      var rFar = Math.max(rNear + 1, Math.round(longG * (0.02 + radius / 100 * 0.09)));
      var far = blur(plane, gw, gh, rFar, rFar, 3);
      for (i = 0; i < n; i++) near[i] = near[i] * (1 - skirtAmt * 0.7) + far[i] * skirtAmt * 0.7;
    }
    return near;
  }

  /* img {data,width,height}; s settings; alpha Float32Array 0..1 or null
     (mask for soft focus / halation / bloom; vignette ignores it).
     Returns img itself when nothing is on. inPlace overwrites img. */
  function apply(img, s, alpha, inPlace) {
    s = normalize(s);
    if (!active(s)) return img;
    var BL = global.PhotoLooks.blur;
    var w = img.width, h = img.height, d = img.data;
    var out = inPlace ? d : new Uint8ClampedArray(d);
    var master = s.amount / 100;
    var softOn = sectionActive(s, 'soft'), halOn = sectionActive(s, 'halation'),
      bloOn = sectionActive(s, 'bloom'), vigOn = sectionActive(s, 'vignette');
    var needGrid = softOn || halOn || bloOn;

    var gw = 0, gh = 0, blurR = null, blurG = null, blurB = null, halPlane = null, bloPlane = null;
    var halCol = null, bloCol = null;
    if (needGrid) {
      var grid = rgbGrid(img);
      gw = grid.w; gh = grid.h;
      var longG = Math.max(gw, gh);
      if (softOn) {
        var sf = s.soft;
        var sRad = Math.max(1, Math.round(longG * (0.004 + sf.radius / 100 * 0.045 + sf.diffusion / 100 * 0.02)));
        blurR = BL(grid.r, gw, gh, sRad, sRad, 3);
        blurG = BL(grid.g, gw, gh, sRad, sRad, 3);
        blurB = BL(grid.b, gw, gh, sRad, sRad, 3);
      }
      if (halOn) {
        halPlane = glowPlane(grid, s.halation.threshold, s.halation.radius, s.halation.spread, 40, BL);
        halCol = halationColour(s.halation.hue, s.halation.warmth);
      }
      if (bloOn) {
        bloPlane = glowPlane(grid, s.bloom.threshold, s.bloom.radius, s.bloom.spread, s.bloom.softness, BL);
        bloCol = bloomColour(s.bloom.hue, s.bloom.tint);
      }
    }

    var x0a = null, x1a = null, fxA = null;
    if (needGrid) {
      x0a = new Int32Array(w); x1a = new Int32Array(w); fxA = new Float32Array(w);
      for (var x = 0; x < w; x++) {
        var ug = clamp((x + 0.5) * gw / w - 0.5, 0, gw - 1);
        x0a[x] = ug | 0; x1a[x] = Math.min(gw - 1, x0a[x] + 1); fxA[x] = ug - x0a[x];
      }
    }
    function rowInto(p, a0, a1, fy, into) {
      if (!p) return into;
      for (var k = 0; k < gw; k++) into[k] = p[a0 + k] + (p[a1 + k] - p[a0 + k]) * fy;
      return into;
    }
    var rR = new Float32Array(Math.max(gw, 1)), rG = new Float32Array(Math.max(gw, 1)), rB = new Float32Array(Math.max(gw, 1));
    var rH = new Float32Array(Math.max(gw, 1)), rBl = new Float32Array(Math.max(gw, 1));
    var aspect = w / h;

    var softK = softOn ? s.soft.amount / 100 * master * (s.soft.opacity / 100) : 0;
    var halK = halOn ? s.halation.amount / 100 * master * (s.halation.opacity / 100) : 0;
    var bloK = bloOn ? s.bloom.amount / 100 * master : 0;
    var vig = s.vignette;

    for (var y = 0; y < h; y++) {
      if (needGrid) {
        var vg = clamp((y + 0.5) * gh / h - 0.5, 0, gh - 1), top = vg | 0;
        var fy = vg - top, a0 = top * gw, a1 = Math.min(gh - 1, top + 1) * gw;
        if (blurR) { rowInto(blurR, a0, a1, fy, rR); rowInto(blurG, a0, a1, fy, rG); rowInto(blurB, a0, a1, fy, rB); }
        if (halPlane) rowInto(halPlane, a0, a1, fy, rH);
        if (bloPlane) rowInto(bloPlane, a0, a1, fy, rBl);
      }
      var vNorm = vigOn ? ((y + 0.5) / h * 2 - 1) * (h / Math.max(w, h)) : 0;
      for (var x = 0; x < w; x++) {
        var idx = y * w + x, q = idx * 4;
        var red = d[q], green = d[q + 1], blue = d[q + 2];
        var am = alpha ? alpha[idx] : 1;
        var pr = red, pg = green, pb = blue;

        if (needGrid && am > 0.0005) {
          var i0 = x0a[x], i1 = x1a[x], fx = fxA[x];
          var Y = (0.299 * pr + 0.587 * pg + 0.114 * pb) / 255;
          if (softOn && softK > 0) {
            var br = rR[i0] + (rR[i1] - rR[i0]) * fx;
            var bg2 = rG[i0] + (rG[i1] - rG[i0]) * fx;
            var bb = rB[i0] + (rB[i1] - rB[i0]) * fx;
            /* detail preservation: keep a share of the original detail,
               most where the blurred copy differs most (edges, features) */
            var diff = Math.min(1, (Math.abs(pr - br) + Math.abs(pg - bg2) + Math.abs(pb - bb)) / 170);
            var keep = s.soft.detail / 100 * diff;
            var toneKeep = 0;
            if (s.soft.hiSoft > 0) toneKeep += s.soft.hiSoft / 100 * smooth01((Y - 0.55) / 0.45) * 0.55;
            if (s.soft.shSoft > 0) toneKeep += s.soft.shSoft / 100 * smooth01((0.45 - Y) / 0.45) * 0.55;
            var mMix = clamp(softK * am * (1 - Math.max(keep, toneKeep) * 0.85), 0, 1);
            pr += (br - pr) * mMix; pg += (bg2 - pg) * mMix; pb += (bb - pb) * mMix;
            Y = (0.299 * pr + 0.587 * pg + 0.114 * pb) / 255;
          }
          if (halOn && halK > 0) {
            var hv = rH[i0] + (rH[i1] - rH[i0]) * fx;
            if (hv > 0.002) {
              var prot = 1 - s.halation.protect / 100 * smooth01((Y - 0.9) / 0.1) * 0.85;
              var ha = clamp(halK * hv * am * prot * 1.6, 0, 0.92);
              pr = 255 - (255 - pr) * (1 - ha * halCol[0]);
              pg = 255 - (255 - pg) * (1 - ha * halCol[1]);
              pb = 255 - (255 - pb) * (1 - ha * halCol[2]);
              Y = (0.299 * pr + 0.587 * pg + 0.114 * pb) / 255;
            }
          }
          if (bloOn && bloK > 0) {
            var bv = rBl[i0] + (rBl[i1] - rBl[i0]) * fx;
            if (bv > 0.002) {
              var prot2 = 1 - s.bloom.protect / 100 * smooth01((Y - 0.9) / 0.1) * 0.85;
              var ba = clamp(bloK * bv * am * prot2 * 1.7, 0, 0.95);
              var mode = s.bloom.blend | 0;
              if (mode === 1) {            /* add */
                pr += 255 * ba * bloCol[0]; pg += 255 * ba * bloCol[1]; pb += 255 * ba * bloCol[2];
              } else if (mode === 2) {     /* soft-light against the glow colour */
                var blendCh = function (base, glow) {
                  var b0 = base / 255;
                  return 255 * clamp(b0 - (1 - 2 * glow) * b0 * (1 - b0), 0, 1);
                };
                var mixAmt = clamp(ba * 1.6, 0, 1);
                pr += (blendCh(pr, clamp(ba * bloCol[0] * 1.5, 0, 1)) - pr) * mixAmt;
                pg += (blendCh(pg, clamp(ba * bloCol[1] * 1.5, 0, 1)) - pg) * mixAmt;
                pb += (blendCh(pb, clamp(ba * bloCol[2] * 1.5, 0, 1)) - pb) * mixAmt;
              } else {                     /* screen */
                pr = 255 - (255 - pr) * (1 - ba * bloCol[0]);
                pg = 255 - (255 - pg) * (1 - ba * bloCol[1]);
                pb = 255 - (255 - pb) * (1 - ba * bloCol[2]);
              }
            }
          }
        }

        if (vigOn) {
          var u = ((x + 0.5) / w * 2 - 1) * (w / Math.max(w, h)) + (0.5 - vig.cx / 100) * 2 * (w / Math.max(w, h));
          var v2 = vNorm + (0.5 - vig.cy / 100) * 2 * (h / Math.max(w, h));
          var fallRaw = vignetteFall(u, v2, vig);
          var fall = fallRaw * (vig.amount / 100) * master;
          /* inner lift is strongest at the centre (where fallRaw is 0) and
             fades as the fall-off takes over */
          var li = (vig.inner / 100) * (1 - fallRaw) * (vig.amount / 100) * master * 0.5;
          if (fall > 0.001 || li > 0.002) {
            var dark = vig.outer / 100;
            var warm = vig.warmth / 100;
            var tr = pr, tg = pg, tb = pb;
            /* outer: darken towards a faintly warm/cool black */
            var oc = [10 + warm * 14, 9 + warm * 2, 11 - warm * 10];
            tr = pr + (oc[0] - pr) * fall * dark;
            tg = pg + (oc[1] - pg) * fall * dark;
            tb = pb + (oc[2] - pb) * fall * dark;
            if (li > 0.002) {
              tr += (248 - tr) * li; tg += (242 - tg) * li; tb += (232 - tb) * li;
            }
            pr = tr; pg = tg; pb = tb;
          }
        }

        out[q] = pr; out[q + 1] = pg; out[q + 2] = pb;
      }
    }
    return inPlace ? img : { data: out, width: w, height: h };
  }

  global.PhotoAtmosphere = {
    SECTIONS: SECTIONS, PRESETS: PRESETS, BLOOM_BLENDS: BLOOM_BLENDS, VIGNETTE_SHAPES: VIGNETTE_SHAPES,
    defaults: defaults, section: section, normalize: normalize, copy: copy, forStorage: forStorage,
    preset: presetSettings, active: active, sectionActive: sectionActive, maskKey: maskKey,
    halationColour: halationColour, bloomColour: bloomColour, vignetteFall: vignetteFall, apply: apply
  };
})(typeof window !== 'undefined' ? window : globalThis);
