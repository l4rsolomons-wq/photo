/* Prism Photo Editor — conventional image-processing engine.
   100% local, 100% classical algorithms. No AI, no network.
   Pipeline (non-destructive, parameters stored separately):
     stageFx(src, presetFx, strength, fxOverrides)  -> smoothed/posterised/
        edge/sketch/halftone/graded base (cacheable per preset+strength)
     stageAdjust(img, effectiveParams)              -> brightness..vignette,
        sharpen/clarity/glow/blur (cheap, runs on every slider move)
   Images are plain {data:Uint8ClampedArray, width, height} (ImageData-shaped).
*/
(function (global) {
  'use strict';

  /* ---------------- parameter definitions ---------------- */
  var PARAM_DEFS = [
    // key, label, min, max, group
    ['exposure',   'Exposure',       -100, 100, 'basic'],
    ['brightness', 'Brightness',     -100, 100, 'basic'],
    ['contrast',   'Contrast',       -100, 100, 'basic'],
    ['highlights', 'Highlights',     -100, 100, 'basic'],
    ['shadows',    'Shadows',        -100, 100, 'basic'],
    ['whites',     'Whites',         -100, 100, 'basic'],
    ['blacks',     'Blacks',         -100, 100, 'basic'],
    ['fade',       'Fade / Matte',   -100, 100, 'basic'],
    ['saturation', 'Saturation',     -100, 100, 'basic'],
    ['vibrance',   'Vibrance',       -100, 100, 'basic'],
    ['temperature','Temperature',    -100, 100, 'basic'],
    ['tint',       'Tint',           -100, 100, 'basic'],
    ['sharpness',  'Sharpness',      -100, 100, 'detail'],
    ['clarity',    'Clarity',        -100, 100, 'detail'],
    ['blur',       'Blur',             0, 100, 'detail'],
    ['noise',      'Noise',            0, 100, 'detail'],
    ['grain',      'Grain',            0, 100, 'detail'],
    ['vignette',   'Vignette',       -100, 100, 'detail'],
    ['red',        'Red',            -100, 100, 'colour'],
    ['green',      'Green',          -100, 100, 'colour'],
    ['blue',       'Blue',           -100, 100, 'colour'],
    ['hue',        'Hue Shift',      -100, 100, 'colour'],
    ['hslSat',     'HSL Saturation', -100, 100, 'colour'],
    ['balance',    'Colour Balance', -100, 100, 'colour']
  ];
  var PARAM_KEYS = PARAM_DEFS.map(function (d) { return d[0]; });
  var PARAM_RANGE = {};
  PARAM_DEFS.forEach(function (d) { PARAM_RANGE[d[0]] = [d[2], d[3]]; });

  function defaultParams() {
    var o = {};
    PARAM_KEYS.forEach(function (k) { o[k] = 0; });
    o.glow = 0; // 0..100, derived (preset fx.glow + Effects slider)
    return o;
  }
  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function smoothstep(a, b, x) {
    var t = clamp((x - a) / (b - a), 0, 1);
    return t * t * (3 - 2 * t);
  }
  function hash(n) { var x = Math.sin(n) * 43758.5453123; return x - Math.floor(x); }

  /* Effective params = preset params * strength + manual offsets (clamped). */
  function buildParams(preset, strength, manual, fxOverrides) {
    var out = defaultParams();
    var pp = (preset && preset.params) || {};
    PARAM_KEYS.forEach(function (k) {
      var r = PARAM_RANGE[k];
      var v = (pp[k] || 0) * strength + ((manual && manual[k]) || 0);
      out[k] = clamp(v, r[0], r[1]);
    });
    var presetGlow = (preset && preset.fx && preset.fx.glow) || 0;
    var ovGlow = (fxOverrides && fxOverrides.glow) || 0;
    out.glow = clamp(presetGlow * 100 * strength + Math.max(0, ovGlow), 0, 100);
    return out;
  }

  /* ---------------- low-level filters ---------------- */

  /* Separable box blur with edge clamping (prefix sums). Returns new array. */
  function boxBlur(src, w, h, radius, passes) {
    radius = Math.max(0, Math.round(radius));
    var cur = new Uint8ClampedArray(src);
    if (radius < 1) return cur;
    passes = passes || 1;
    var tmp = new Uint8ClampedArray(src.length);
    var out = new Uint8ClampedArray(src.length);
    var pref = new Float32Array((w + 1) * 3);
    var p;
    for (p = 0; p < passes; p++) {
      var x, y, c, i;
      // horizontal: cur -> tmp
      for (y = 0; y < h; y++) {
        var row = y * w * 4;
        pref[0] = pref[1] = pref[2] = 0;
        for (x = 0; x < w; x++) {
          var si = row + x * 4;
          pref[(x + 1) * 3] = pref[x * 3] + cur[si];
          pref[(x + 1) * 3 + 1] = pref[x * 3 + 1] + cur[si + 1];
          pref[(x + 1) * 3 + 2] = pref[x * 3 + 2] + cur[si + 2];
        }
        for (x = 0; x < w; x++) {
          var x0 = Math.max(0, x - radius), x1 = Math.min(w - 1, x + radius);
          var n = x1 - x0 + 1, di = row + x * 4;
          tmp[di]     = (pref[(x1 + 1) * 3]     - pref[x0 * 3]) / n;
          tmp[di + 1] = (pref[(x1 + 1) * 3 + 1] - pref[x0 * 3 + 1]) / n;
          tmp[di + 2] = (pref[(x1 + 1) * 3 + 2] - pref[x0 * 3 + 2]) / n;
          tmp[di + 3] = cur[di + 3];
        }
      }
      // vertical: tmp -> out (prefix sums per column, channels 0/1/2 = R/G/B)
      var prefc = new Float32Array((h + 1) * 3);
      for (x = 0; x < w; x++) {
        prefc[0] = prefc[1] = prefc[2] = 0;
        for (y = 0; y < h; y++) {
          var bIndex = (y * w + x) * 4;
          prefc[(y + 1) * 3]     = prefc[y * 3]     + tmp[bIndex];
          prefc[(y + 1) * 3 + 1] = prefc[y * 3 + 1] + tmp[bIndex + 1];
          prefc[(y + 1) * 3 + 2] = prefc[y * 3 + 2] + tmp[bIndex + 2];
        }
        for (y = 0; y < h; y++) {
          var y0 = Math.max(0, y - radius), y1 = Math.min(h - 1, y + radius);
          var n2 = y1 - y0 + 1;
          var di2 = (y * w + x) * 4;
          out[di2]     = (prefc[(y1 + 1) * 3]     - prefc[y0 * 3]) / n2;
          out[di2 + 1] = (prefc[(y1 + 1) * 3 + 1] - prefc[y0 * 3 + 1]) / n2;
          out[di2 + 2] = (prefc[(y1 + 1) * 3 + 2] - prefc[y0 * 3 + 2]) / n2;
        }
      }
      // copy alpha from cur
      for (i = 3; i < cur.length; i += 4) out[i] = cur[i];
      if (p < passes - 1) cur.set(out);
    }
    return out;
  }

  /* Edge-preserving bilateral smoothing (range weight approximated with a
     rational falloff — no per-neighbour exp() needed). */
  function bilateral(src, w, h, iterations) {
    var radius = 2;
    var sigmaColorSq2 = 2 * 38 * 38;
    var spatial = [];
    var dx, dy;
    for (dy = -radius; dy <= radius; dy++) {
      spatial.push([]);
      for (dx = -radius; dx <= radius; dx++) {
        spatial[dy + radius].push(Math.exp(-(dx * dx + dy * dy) / (2 * 2 * 2)));
      }
    }
    var cur = new Uint8ClampedArray(src);
    var out = new Uint8ClampedArray(src.length);
    // flattened neighbour offsets + spatial weights for a fast interior path
    var offs = [], wts = [];
    var ddx, ddy;
    for (ddy = -radius; ddy <= radius; ddy++) {
      for (ddx = -radius; ddx <= radius; ddx++) {
        offs.push((ddy * w + ddx) * 4);
        wts.push(spatial[ddy + radius][ddx + radius]);
      }
    }
    var NN = offs.length;
    var it, x, y, k;
    for (it = 0; it < iterations; it++) {
      // interior (no bounds checks needed)
      for (y = radius; y < h - radius; y++) {
        var rowBase = y * w * 4;
        for (x = radius; x < w - radius; x++) {
          var ci = rowBase + x * 4;
          var cr = cur[ci], cg = cur[ci + 1], cb = cur[ci + 2];
          var sr = 0, sg = 0, sb = 0, sw = 0;
          for (k = 0; k < NN; k++) {
            var ni = ci + offs[k];
            var dr = cur[ni] - cr, dg = cur[ni + 1] - cg, db = cur[ni + 2] - cb;
            var wt = wts[k] / (1 + (dr * dr + dg * dg + db * db) / sigmaColorSq2);
            sr += cur[ni] * wt; sg += cur[ni + 1] * wt; sb += cur[ni + 2] * wt; sw += wt;
          }
          out[ci] = sr / sw; out[ci + 1] = sg / sw; out[ci + 2] = sb / sw; out[ci + 3] = cur[ci + 3];
        }
      }
      // borders
      for (y = 0; y < h; y++) {
        for (x = 0; x < w; x++) {
          if (x >= radius && x < w - radius && y >= radius && y < h - radius) continue;
          var ci2 = (y * w + x) * 4;
          var cr2 = cur[ci2], cg2 = cur[ci2 + 1], cb2 = cur[ci2 + 2];
          var sr2 = 0, sg2 = 0, sb2 = 0, sw2 = 0;
          for (dy = -radius; dy <= radius; dy++) {
            var yy = y + dy;
            if (yy < 0 || yy >= h) continue;
            for (dx = -radius; dx <= radius; dx++) {
              var xx = x + dx;
              if (xx < 0 || xx >= w) continue;
              var ni2 = (yy * w + xx) * 4;
              var dr2 = cur[ni2] - cr2, dg2 = cur[ni2 + 1] - cg2, db2 = cur[ni2 + 2] - cb2;
              var wt2 = spatial[dy + radius][dx + radius] / (1 + (dr2 * dr2 + dg2 * dg2 + db2 * db2) / sigmaColorSq2);
              sr2 += cur[ni2] * wt2; sg2 += cur[ni2 + 1] * wt2; sb2 += cur[ni2 + 2] * wt2; sw2 += wt2;
            }
          }
          out[ci2] = sr2 / sw2; out[ci2 + 1] = sg2 / sw2; out[ci2 + 2] = sb2 / sw2; out[ci2 + 3] = cur[ci2 + 3];
        }
      }
      cur.set(out);
    }
    return cur;
  }

  /* Sobel edge magnitude (0..~1+) of the luminance channel. */
  function sobelEdges(data, w, h) {
    var lum = new Float32Array(w * h);
    var i, x, y;
    for (i = 0; i < w * h; i++) {
      var o = i * 4;
      lum[i] = 0.299 * data[o] + 0.587 * data[o + 1] + 0.114 * data[o + 2];
    }
    var mag = new Float32Array(w * h);
    // interior fast path (direct neighbours), borders via clamped indices
    for (y = 1; y < h - 1; y++) {
      var rowO = y * w;
      for (x = 1; x < w - 1; x++) {
        var idx = rowO + x;
        var gx = -lum[idx - w - 1] + lum[idx - w + 1] - 2 * lum[idx - 1] + 2 * lum[idx + 1] - lum[idx + w - 1] + lum[idx + w + 1];
        var gy = -lum[idx - w - 1] - 2 * lum[idx - w] - lum[idx - w + 1] + lum[idx + w - 1] + 2 * lum[idx + w] + lum[idx + w + 1];
        var m = Math.sqrt(gx * gx + gy * gy) / 520;
        mag[idx] = m > 1.4 ? 1.4 : m;
      }
    }
    for (y = 0; y < h; y++) {
      for (x = 0; x < w; x++) {
        if (x > 0 && x < w - 1 && y > 0 && y < h - 1) continue;
        var xm = x > 0 ? x - 1 : 0, xp = x < w - 1 ? x + 1 : w - 1;
        var ym = y > 0 ? y - 1 : 0, yp = y < h - 1 ? y + 1 : h - 1;
        var gx2 = -lum[ym * w + xm] + lum[ym * w + xp] - 2 * lum[y * w + xm] + 2 * lum[y * w + xp] - lum[yp * w + xm] + lum[yp * w + xp];
        var gy2 = -lum[ym * w + xm] - 2 * lum[ym * w + x] - lum[ym * w + xp] + lum[yp * w + xm] + 2 * lum[yp * w + x] + lum[yp * w + xp];
        var m2 = Math.sqrt(gx2 * gx2 + gy2 * gy2) / 520;
        mag[y * w + x] = m2 > 1.4 ? 1.4 : m2;
      }
    }
    return mag;
  }

  function blendInto(dst, src, amt) {
    if (amt >= 1) { dst.set(src); return; }
    if (amt <= 0) return;
    var keep = 1 - amt;
    for (var i = 0; i < dst.length; i += 4) {
      dst[i]     = dst[i] * keep + src[i] * amt;
      dst[i + 1] = dst[i + 1] * keep + src[i + 1] * amt;
      dst[i + 2] = dst[i + 2] * keep + src[i + 2] * amt;
    }
  }

  /* ---------------- fx resolution ---------------- */
  function resolveFx(presetFx, strength, ov) {
    var f = presetFx || {};
    var fx = {
      bilateral: clamp((f.bilateral || 0) * strength, 0, 1),
      bilateralIterations: f.bilateralIterations || 2,
      smooth: clamp((f.smooth || 0) * strength, 0, 1),
      smoothRadius: f.smoothRadius || 2,
      posterizeLevels: 0, posterizeAmt: 0,
      pixelateSize: f.pixelate || 0, pixelateAmt: clamp((f.pixelateAmt == null ? (f.pixelate ? 1 : 0) : f.pixelateAmt) * strength, 0, 1),
      edge: clamp((f.edge || 0) * strength, 0, 1),
      sketch: clamp((f.sketch || 0) * strength, 0, 1),
      sepia: clamp((f.sepia || 0) * strength, 0, 1),
      mono: clamp((f.mono || 0) * strength, 0, 1),
      monoTint: f.monoTint || null,
      tealOrange: clamp((f.tealOrange || 0) * strength, 0, 1),
      cross: clamp((f.cross || 0) * strength, 0, 1),
      hdr: clamp((f.hdr || 0) * strength, 0, 1),
      neon: clamp((f.neon || 0) * strength, 0, 1),
      duotoneAmt: clamp((f.duotone || 0) * strength, 0, 1),
      duotoneDark: f.duotoneDark || [24, 28, 70],
      duotoneLight: f.duotoneLight || [242, 214, 168],
      halftone: clamp((f.halftone || 0) * strength, 0, 1),
      canvas: clamp((f.canvas || 0) * strength, 0, 1),
      paper: clamp((f.paper || 0) * strength, 0, 1),
      colorPop: clamp((f.colorPop || 0) * strength, 0, 1),
      // --- artistic upgrades (v1.1): palette gradient-mapping, watercolor
      // blotch pooling, crosshatch screening, light leak, soft thick lines
      palette: f.palette || null,
      paletteAmt: clamp((f.paletteAmt == null ? (f.palette ? 1 : 0) : f.paletteAmt) * strength, 0, 1),
      blotch: clamp((f.blotch || 0) * strength, 0, 1),
      hatch: clamp((f.hatch || 0) * strength, 0, 1),
      lightLeak: clamp((f.lightLeak || 0) * strength, 0, 1),
      leakColor: f.leakColor || [255, 170, 90],
      leakPos: f.leakPos || [0.12, 0.08],
      lineSoft: clamp((f.lineSoft || 0) * strength, 0, 1),
      paperRGB: f.paperRGB || null,
      // v1.2 Pro Looks (js/looks.js): full recipe, blended by strength
      look: f.look || null,
      lookAmt: f.look ? clamp(strength, 0, 1) : 0
    };
    if (f.posterize) {
      fx.posterizeLevels = f.posterize;
      fx.posterizeAmt = strength * (f.posterizeAmt == null ? 1 : f.posterizeAmt);
    }
    // Effects-panel / quick-filter overrides
    if (ov) {
      if (ov.posterize > 0) { fx.posterizeLevels = ov.posterize; fx.posterizeAmt = 1; }
      if (ov.edge > 0) fx.edge = Math.max(fx.edge, ov.edge / 100);
      if (ov.sketch > 0) fx.sketch = Math.max(fx.sketch, ov.sketch / 100);
      if (ov.halftone > 0) fx.halftone = Math.max(fx.halftone, ov.halftone / 100);
      if (ov.mono > 0) fx.mono = Math.max(fx.mono, ov.mono / 100);
      if (ov.sepia > 0) fx.sepia = Math.max(fx.sepia, ov.sepia / 100);
    }
    return fx;
  }

  /* ---------------- stage 1: special effects / colour grade ---------------- */
  function stageFx(src, presetFx, strength, ov, opts) {
    var w = src.width, h = src.height;
    var fx = resolveFx(presetFx, strength, ov);
    // No stage would run: return the source untouched instead of copying it.
    // (Conditions mirror the stage guards below exactly.)
    var anyFx = (fx.look && fx.lookAmt > 0.001) || fx.bilateral > 0.001 || fx.smooth > 0.001 ||
      (fx.posterizeLevels >= 2 && fx.posterizeAmt > 0.001) || (fx.pixelateSize >= 2 && fx.pixelateAmt > 0.001) ||
      fx.mono > 0.001 || fx.sepia > 0.001 || fx.duotoneAmt > 0.001 || fx.tealOrange > 0.001 || fx.cross > 0.001 ||
      fx.hdr > 0.001 || fx.neon > 0.001 || fx.colorPop > 0.001 || (fx.palette && fx.paletteAmt > 0.001) ||
      fx.canvas > 0.001 || fx.paper > 0.001 || fx.blotch > 0.001 || fx.hatch > 0.001 || fx.lightLeak > 0.001 ||
      fx.halftone > 0.001 || fx.edge > 0.001 || fx.sketch > 0.001;
    if (!anyFx) return src;
    var cur = new Uint8ClampedArray(src.data);
    var i, x, y;

    // 0) Pro Look. The full-strength render does not depend on the slider, so
    // one result is kept (single slot: bounded memory) for strength drags.
    if (fx.look && fx.lookAmt > 0.001) {
      var cache = opts && opts.smoothCache, lookKey = cache && opts.smoothKey
        ? opts.smoothKey + '|' + JSON.stringify(fx.look) : null;
      var hit = lookKey && cache.__look && cache.__look.key === lookKey ? cache.__look.data : null;
      if (!hit) {
        hit = global.PhotoLooks.apply(cur, w, h, fx.look);
        if (lookKey) cache.__look = { key: lookKey, data: hit };
      }
      blendInto(cur, hit, fx.lookAmt);
    }

    // 1) smoothing (edge-preserving or plain). The bilateral result does not
    // depend on the blend amount, so callers may cache it across strength
    // slider moves via opts.smoothCache + opts.smoothKey.
    if (fx.bilateral > 0.001) {
      // Preview and export must run the same passes, whatever the image size,
      // and a cached result is only good for the pass count that made it.
      var sm = null, smKey = opts && opts.smoothCache && opts.smoothKey
        ? opts.smoothKey + '|passes' + fx.bilateralIterations : null;
      if (smKey) sm = opts.smoothCache[smKey] || null;
      if (!sm) {
        sm = bilateral(cur, w, h, fx.bilateralIterations);
        if (smKey) {
          opts.smoothCache[smKey] = sm;
          var ckeys = Object.keys(opts.smoothCache).filter(function (k) { return k !== '__look'; });
          while (ckeys.length > 4) delete opts.smoothCache[ckeys.shift()];
        }
      }
      blendInto(cur, sm, fx.bilateral);
    } else if (fx.smooth > 0.001) {
      var bl = boxBlur(cur, w, h, fx.smoothRadius, 2);
      blendInto(cur, bl, fx.smooth);
    }

    // 2) posterize / quantize (blend by strength)
    if (fx.posterizeLevels >= 2 && fx.posterizeAmt > 0.001) {
      var levels = fx.posterizeLevels;
      var step = 255 / (levels - 1);
      var amt = clamp(fx.posterizeAmt, 0, 1);
      for (i = 0; i < cur.length; i += 4) {
        for (var c = 0; c < 3; c++) {
          var q = Math.round(cur[i + c] / step) * step;
          cur[i + c] = lerp(cur[i + c], q, amt);
        }
      }
    }

    // 3) pixelate (block averaging)
    if (fx.pixelateSize >= 2 && fx.pixelateAmt > 0.001) {
      var cell = Math.max(2, Math.round(fx.pixelateSize * Math.max(1, w / 900)));
      var px = new Uint8ClampedArray(cur);
      for (y = 0; y < h; y += cell) {
        for (x = 0; x < w; x += cell) {
          var sr = 0, sg = 0, sb = 0, n = 0;
          for (var yy = y; yy < Math.min(h, y + cell); yy++) {
            for (var xx = x; xx < Math.min(w, x + cell); xx++) {
              var ii = (yy * w + xx) * 4;
              sr += cur[ii]; sg += cur[ii + 1]; sb += cur[ii + 2]; n++;
            }
          }
          sr /= n; sg /= n; sb /= n;
          for (yy = y; yy < Math.min(h, y + cell); yy++) {
            for (xx = x; xx < Math.min(w, x + cell); xx++) {
              var jj = (yy * w + xx) * 4;
              px[jj] = lerp(px[jj], sr, fx.pixelateAmt);
              px[jj + 1] = lerp(px[jj + 1], sg, fx.pixelateAmt);
              px[jj + 2] = lerp(px[jj + 2], sb, fx.pixelateAmt);
            }
          }
        }
      }
      cur.set(px);
    }

    // 4) per-pixel colour grade fx
    var hasGrade = fx.mono > 0.001 || fx.sepia > 0.001 || fx.duotoneAmt > 0.001 ||
      fx.tealOrange > 0.001 || fx.cross > 0.001 || fx.hdr > 0.001 || fx.neon > 0.001 || fx.colorPop > 0.001 ||
      (fx.palette && fx.paletteAmt > 0.001);
    if (hasGrade) {
      function scurve(v, k) { var n2 = v / 255; var y2 = n2 + k * (n2 - 0.5) * n2 * (1 - n2) * 2.2; return 255 * (y2 < 0 ? 0 : (y2 > 1 ? 1 : y2)); }
      for (i = 0; i < cur.length; i += 4) {
        var r = cur[i], g = cur[i + 1], b = cur[i + 2];
        var lum = 0.299 * r + 0.587 * g + 0.114 * b;
        var ln = lum / 255;

        if (fx.colorPop > 0.001) {
          var mx = Math.max(r, g, b), mn = Math.min(r, g, b);
          var satRatio = (mx - mn) / 255;
          var keep = smoothstep(0.16, 0.48, satRatio);
          var boostedR = lum + (r - lum) * 1.7, boostedG = lum + (g - lum) * 1.7, boostedB = lum + (b - lum) * 1.7;
          var a = fx.colorPop;
          r = lerp(r, lerp(lum, boostedR, keep), a);
          g = lerp(g, lerp(lum, boostedG, keep), a);
          b = lerp(b, lerp(lum, boostedB, keep), a);
          lum = 0.299 * r + 0.587 * g + 0.114 * b; ln = lum / 255;
        }
        if (fx.neon > 0.001) {
          var a2 = fx.neon;
          var pushR = lum + (r - lum) * 1.65, pushG = lum + (g - lum) * 1.65, pushB = lum + (b - lum) * 1.65;
          r = lerp(r, pushR, a2); g = lerp(g, pushG, a2); b = lerp(b, pushB, a2);
          // crush deep shadows for tube-light contrast
          var crush = 0.62 + 0.38 * ln;
          r = lerp(r, r * crush, a2); g = lerp(g, g * crush, a2); b = lerp(b, b * crush, a2);
          lum = 0.299 * r + 0.587 * g + 0.114 * b; ln = lum / 255;
        }
        if (fx.tealOrange > 0.001) {
          var a3 = fx.tealOrange;
          var shW = Math.pow(1 - ln, 2), hiW = ln * ln;
          r += (-15 * shW + 17 * hiW) * a3;
          g += (6 * shW + 4 * hiW) * a3;
          b += (17 * shW - 15 * hiW) * a3;
          lum = 0.299 * r + 0.587 * g + 0.114 * b; ln = lum / 255;
        }
        if (fx.cross > 0.001) {
          var a4 = fx.cross;
          // per-channel S-curves + channel mixing + shadow colour lift
          var nr = scurve(r, 0.55 * a4), ng = scurve(g, 0.85 * a4), nb = scurve(b, 0.4 * a4);
          nr = lerp(nr, g * 0.85 + r * 0.15, 0.18 * a4);
          ng = lerp(ng, r * 0.2 + g * 0.8, 0.12 * a4);
          nb = lerp(nb, b + (1 - b / 255) * 26 * a4, 0.7);
          r = lerp(r, nr, a4); g = lerp(g, ng, a4); b = lerp(b, nb, a4);
          lum = 0.299 * r + 0.587 * g + 0.114 * b; ln = lum / 255;
        }
        if (fx.hdr > 0.001) {
          var a5 = fx.hdr * 0.4;
          r = lerp(r, 255 * Math.pow(clamp(r, 0, 255) / 255, 0.78), a5);
          g = lerp(g, 255 * Math.pow(clamp(g, 0, 255) / 255, 0.78), a5);
          b = lerp(b, 255 * Math.pow(clamp(b, 0, 255) / 255, 0.78), a5);
          lum = 0.299 * r + 0.587 * g + 0.114 * b; ln = lum / 255;
        }
        if (fx.sepia > 0.001) {
          var a6 = fx.sepia;
          var sr2 = 0.393 * r + 0.769 * g + 0.189 * b;
          var sg2 = 0.349 * r + 0.686 * g + 0.168 * b;
          var sb2 = 0.272 * r + 0.534 * g + 0.131 * b;
          r = lerp(r, sr2, a6); g = lerp(g, sg2, a6); b = lerp(b, sb2, a6);
          lum = 0.299 * r + 0.587 * g + 0.114 * b; ln = lum / 255;
        }
        if (fx.palette && fx.palette.length >= 2 && fx.paletteAmt > 0.001) {
          // multi-stop gradient map (pop art / vintage poster / abstract)
          var pal = fx.palette, stops = pal.length - 1;
          var pt = clamp(Math.pow(ln, 0.92) * stops, 0, stops - 0.0001);
          var pi = Math.floor(pt), pf = pt - pi;
          var pr2 = lerp(pal[pi][0], pal[pi + 1][0], pf);
          var pg2 = lerp(pal[pi][1], pal[pi + 1][1], pf);
          var pb2 = lerp(pal[pi][2], pal[pi + 1][2], pf);
          r = lerp(r, pr2, fx.paletteAmt); g = lerp(g, pg2, fx.paletteAmt); b = lerp(b, pb2, fx.paletteAmt);
        } else if (fx.duotoneAmt > 0.001) {
          var a7 = fx.duotoneAmt;
          var t = Math.pow(ln, 0.9);
          var dr2 = lerp(fx.duotoneDark[0], fx.duotoneLight[0], t);
          var dg2 = lerp(fx.duotoneDark[1], fx.duotoneLight[1], t);
          var db2 = lerp(fx.duotoneDark[2], fx.duotoneLight[2], t);
          r = lerp(r, dr2, a7); g = lerp(g, dg2, a7); b = lerp(b, db2, a7);
        } else if (fx.mono > 0.001) {
          var a8 = fx.mono;
          var tr = lum, tg = lum, tb = lum;
          if (fx.monoTint) { tr *= fx.monoTint[0]; tg *= fx.monoTint[1]; tb *= fx.monoTint[2]; }
          r = lerp(r, tr, a8); g = lerp(g, tg, a8); b = lerp(b, tb, a8);
        }
        cur[i] = r; cur[i + 1] = g; cur[i + 2] = b;
      }
    }

    // 5) canvas weave / paper texture (spatial)
    if (fx.canvas > 0.001 || fx.paper > 0.001) {
      for (y = 0; y < h; y++) {
        for (x = 0; x < w; x++) {
          var ii3 = (y * w + x) * 4;
          var weave = Math.sin(x * 1.9) * Math.sin(y * 1.9);
          var hn = hash(ii3 * 0.00013);
          var factor = 1
            - fx.canvas * (weave * 0.055 + hn * 0.07)
            + fx.paper * ((hn - 0.35) * 0.10);
          cur[ii3] *= factor; cur[ii3 + 1] *= factor; cur[ii3 + 2] *= factor;
        }
      }
    }

    // 5b) watercolor blotch pooling, crosshatch screening, light leak (spatial)
    if (fx.blotch > 0.001 || fx.hatch > 0.001 || fx.lightLeak > 0.001) {
      var blotchCell = Math.max(24, Math.min(w, h) / 8);
      var leakX = fx.leakPos[0] * w, leakY = fx.leakPos[1] * h;
      var diag = Math.sqrt(w * w + h * h);
      for (y = 0; y < h; y++) {
        for (x = 0; x < w; x++) {
          var si2 = (y * w + x) * 4;
          if (fx.blotch > 0.001) {
            // low-frequency deterministic pigment pooling (bilinear over a coarse hash grid)
            var gx2 = x / blotchCell, gy2 = y / blotchCell;
            var gx0 = Math.floor(gx2), gy0 = Math.floor(gy2);
            var fxr = gx2 - gx0, fyr = gy2 - gy0;
            var v00 = hash(gx0 * 12.9898 + gy0 * 78.233), v10 = hash((gx0 + 1) * 12.9898 + gy0 * 78.233);
            var v01 = hash(gx0 * 12.9898 + (gy0 + 1) * 78.233), v11 = hash((gx0 + 1) * 12.9898 + (gy0 + 1) * 78.233);
            var bv = lerp(lerp(v00, v10, fxr), lerp(v01, v11, fxr), fyr) - 0.5;
            var bf = 1 + bv * 0.42 * fx.blotch;
            cur[si2] *= bf; cur[si2 + 1] *= bf; cur[si2 + 2] *= bf;
          }
          if (fx.hatch > 0.001) {
            var hlum = 0.299 * cur[si2] + 0.587 * cur[si2 + 1] + 0.114 * cur[si2 + 2];
            var dark = 1 - hlum / 255;
            var inkAmt = 0;
            if (dark > 0.22 && ((x + y) % 7) < 2) inkAmt = Math.max(inkAmt, 0.62);
            if (dark > 0.45 && (((x - y) % 7) + 7) % 7 < 2) inkAmt = Math.max(inkAmt, 0.85);
            if (dark > 0.68 && (x % 7) < 2) inkAmt = Math.max(inkAmt, 1.0);
            if (inkAmt > 0) {
              var ha2 = inkAmt * fx.hatch;
              cur[si2]     = lerp(cur[si2], hlum * 0.18, ha2);
              cur[si2 + 1] = lerp(cur[si2 + 1], hlum * 0.18, ha2);
              cur[si2 + 2] = lerp(cur[si2 + 2], hlum * 0.2, ha2);
            }
          }
          if (fx.lightLeak > 0.001) {
            var ldx = x - leakX, ldy = y - leakY;
            var ld = Math.sqrt(ldx * ldx + ldy * ldy) / diag;
            var fall = Math.pow(Math.max(0, 1 - ld * 1.35), 2);
            if (fall > 0) {
              var la = fall * fx.lightLeak * 0.55;
              cur[si2]     += fx.leakColor[0] * la * (1 - cur[si2] / 255);
              cur[si2 + 1] += fx.leakColor[1] * la * (1 - cur[si2 + 1] / 255);
              cur[si2 + 2] += fx.leakColor[2] * la * (1 - cur[si2 + 2] / 255);
            }
          }
        }
      }
    }

    // 6) halftone screening
    if (fx.halftone > 0.001) {
      var cellSize = clamp(Math.round(w / 85), 4, 16);
      var cols = Math.ceil(w / cellSize), rows = Math.ceil(h / cellSize);
      var cellR = new Float32Array(cols * rows), cellG = new Float32Array(cols * rows);
      var cellB = new Float32Array(cols * rows), cellN = new Float32Array(cols * rows);
      for (i = 0; i < cur.length; i += 4) {
        var pix = i / 4;
        var pxX = pix % w, pxY = Math.floor(pix / w);
        var ci2 = Math.floor(pxY / cellSize) * cols + Math.floor(pxX / cellSize);
        cellR[ci2] += cur[i]; cellG[ci2] += cur[i + 1]; cellB[ci2] += cur[i + 2]; cellN[ci2]++;
      }
      var ha = fx.halftone;
      for (y = 0; y < h; y++) {
        for (x = 0; x < w; x++) {
          var o2 = (y * w + x) * 4;
          var ccx = Math.floor(x / cellSize), ccy = Math.floor(y / cellSize);
          var cidx = ccy * cols + ccx;
          var n3 = cellN[cidx] || 1;
          var ar = cellR[cidx] / n3, ag = cellG[cidx] / n3, ab = cellB[cidx] / n3;
          var alum = 0.299 * ar + 0.587 * ag + 0.114 * ab;
          var cellX = ccx * cellSize + cellSize / 2, cellY = ccy * cellSize + cellSize / 2;
          var dotR = (cellSize / 2) * (1 - alum / 255) * 1.25;
          var distSq = (x - cellX) * (x - cellX) + (y - cellY) * (y - cellY);
          var trr, tgg, tbb;
          if (distSq < dotR * dotR) {
            trr = ar * 0.55; tgg = ag * 0.55; tbb = ab * 0.55;
          } else {
            trr = lerp(252, ar, 0.22); tgg = lerp(250, ag, 0.22); tbb = lerp(244, ab, 0.22);
          }
          cur[o2] = lerp(cur[o2], trr, ha);
          cur[o2 + 1] = lerp(cur[o2 + 1], tgg, ha);
          cur[o2 + 2] = lerp(cur[o2 + 2], tbb, ha);
        }
      }
    }

    // 7) Sobel edge work: sketch + drawn outlines
    if (fx.edge > 0.001 || fx.sketch > 0.001) {
      var mag = sobelEdges(cur, w, h);
      if (fx.lineSoft > 0.001) {
        // thicken/soften lines (charcoal smudge, soft pencil): separable float box blur
        var lr = Math.max(1, Math.round(1 + fx.lineSoft * 2));
        var mtmp = new Float32Array(mag.length);
        var mx2, my2;
        var mpref = new Float32Array(Math.max(w, h) + 1);
        for (my2 = 0; my2 < h; my2++) {
          var mrow = my2 * w;
          mpref[0] = 0;
          for (mx2 = 0; mx2 < w; mx2++) mpref[mx2 + 1] = mpref[mx2] + mag[mrow + mx2];
          for (mx2 = 0; mx2 < w; mx2++) {
            var mx0 = Math.max(0, mx2 - lr), mx1 = Math.min(w - 1, mx2 + lr);
            mtmp[mrow + mx2] = (mpref[mx1 + 1] - mpref[mx0]) / (mx1 - mx0 + 1);
          }
        }
        var mout2 = new Float32Array(mag.length);
        for (mx2 = 0; mx2 < w; mx2++) {
          mpref[0] = 0;
          for (my2 = 0; my2 < h; my2++) mpref[my2 + 1] = mpref[my2] + mtmp[my2 * w + mx2];
          for (my2 = 0; my2 < h; my2++) {
            var my0 = Math.max(0, my2 - lr), my1 = Math.min(h - 1, my2 + lr);
            mout2[my2 * w + mx2] = (mpref[my1 + 1] - mpref[my0]) / (my1 - my0 + 1);
          }
        }
        mag = mout2;
      }
      var paperBase = fx.paperRGB || [250, 245, 235];
      for (i = 0; i < w * h; i++) {
        var o3 = i * 4;
        var m = Math.pow(clamp(mag[i], 0, 1.2), 0.8);
        if (fx.sketch > 0.001) {
          var val = clamp(242 - m * 330, 16, 242);
          var paperScale = val / 242;
          var pr = paperBase[0] * paperScale, pg = paperBase[1] * paperScale, pb = paperBase[2] * paperScale;
          var sa = fx.sketch;
          cur[o3] = lerp(cur[o3], pr, sa);
          cur[o3 + 1] = lerp(cur[o3 + 1], pg, sa);
          cur[o3 + 2] = lerp(cur[o3 + 2], pb, sa);
        }
        if (fx.edge > 0.001) {
          var factor2 = clamp(1 - m * fx.edge * 1.25, 0.05, 1);
          cur[o3] *= factor2; cur[o3 + 1] *= factor2; cur[o3 + 2] *= factor2;
        }
      }
    }

    return { data: cur, width: w, height: h };
  }

  /* ---------------- stage 2: adjustments ---------------- */
  function rgbToHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    var mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    var h = 0, s = 0, l = (mx + mn) / 2;
    if (mx !== mn) {
      var d = mx - mn;
      s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
      if (mx === r) h = ((g - b) / d + (g < b ? 6 : 0));
      else if (mx === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h /= 6;
    }
    return [h, s, l];
  }
  function hslToRgb(h, s, l) {
    h = ((h % 1) + 1) % 1;
    if (s === 0) return [l * 255, l * 255, l * 255];
    var q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    var p = 2 * l - q;
    function hue2(t) {
      if (t < 0) t += 1; if (t > 1) t -= 1;
      if (t < 1 / 6) return p + (q - p) * 6 * t;
      if (t < 1 / 2) return q;
      if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
      return p;
    }
    return [hue2(h + 1 / 3) * 255, hue2(h) * 255, hue2(h - 1 / 3) * 255];
  }

  function stageAdjust(img, p) {
    var w = img.width, h = img.height;
    p = p || {};
    function val(k) { return p[k] || 0; }

    var exposureF = Math.pow(2, val('exposure') * 0.012);
    var brightAdd = val('brightness') * 0.9;
    var contrastF = Math.max(0.02, 1 + val('contrast') / 100);
    var fadeA = val('fade') / 100;
    var satF = 1 + val('saturation') / 100;
    var vibA = val('vibrance') / 100;
    var temp = val('temperature'), tint = val('tint');
    var gainR = 1 + val('red') / 180, gainG = 1 + val('green') / 180, gainB = 1 + val('blue') / 180;
    var balanceA = val('balance');
    var hueShift = val('hue');            // -100..100 -> degrees*1.8
    var hslSat = val('hslSat');
    var useHsl = (hueShift !== 0 || hslSat !== 0);
    var vigA = val('vignette') / 100;
    var noiseA = val('noise') / 100;
    var grainA = val('grain') / 100;
    var hiA = val('highlights') / 100, shA = val('shadows') / 100;
    var whA = val('whites') / 100, blA = val('blacks') / 100;

    var hasColour = exposureF !== 1 || brightAdd !== 0 || contrastF !== 1 ||
      fadeA !== 0 || satF !== 1 || vibA !== 0 || temp !== 0 || tint !== 0 ||
      gainR !== 1 || gainG !== 1 || gainB !== 1 || balanceA !== 0 ||
      hiA !== 0 || shA !== 0 || whA !== 0 || blA !== 0;
    var hasSpatial = vigA !== 0 || noiseA > 0 || grainA > 0;
    // Nothing to do: hand the input straight back (callers never mutate it
    // on their no-op paths, and copy first whenever they do work).
    if (!hasColour && !hasSpatial && !useHsl && val('sharpness') === 0 && val('clarity') === 0 &&
        !(val('blur') > 0) && !(val('glow') > 0)) return img;
    var cur = new Uint8ClampedArray(img.data);
    var tonalOn = hiA !== 0 || shA !== 0 || whA !== 0 || blA !== 0 || fadeA !== 0;

    var x, y;
    if (hasColour || hasSpatial || useHsl) {
      for (y = 0; y < h; y++) {
        var dyN = (y / Math.max(1, h - 1) - 0.5) * 2;
        for (x = 0; x < w; x++) {
          var idx = (y * w + x) * 4;
          var r = cur[idx], g = cur[idx + 1], b = cur[idx + 2];

          // exposure / brightness / contrast
          r = r * exposureF + brightAdd;
          g = g * exposureF + brightAdd;
          b = b * exposureF + brightAdd;
          r = (r - 128) * contrastF + 128;
          g = (g - 128) * contrastF + 128;
          b = (b - 128) * contrastF + 128;

          // tonal regions (Lightroom-style approximations). When every tonal
          // coefficient is zero the term is exactly 0, so skip the pow calls.
          if (tonalOn) {
            var lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
            var ln = clamp(lum / 255, 0, 1);
            var tonal = hiA * Math.pow(ln, 2) * 120 + whA * Math.pow(ln, 4) * 90
                      + shA * Math.pow(1 - ln, 2) * 120 + blA * Math.pow(1 - ln, 4) * 100
                      + fadeA * 42 * Math.pow(1 - ln, 2);
            r += tonal; g += tonal; b += tonal;
          }

          // temperature / tint / channel gains / colour balance
          r += temp * 0.55; b -= temp * 0.55; g += temp * 0.07;
          r += tint * 0.28; g -= tint * 0.32; b += tint * 0.12;
          r *= gainR; g *= gainG; b *= gainB;
          if (balanceA !== 0) {
            var midW = 1 - Math.abs(clamp(0.2126 * r + 0.7152 * g + 0.0722 * b, 0, 255) / 255 - 0.5) * 2;
            r += balanceA * 0.32 * midW; b -= balanceA * 0.32 * midW;
          }

          // saturation + vibrance (vibrance protects already-saturated colours)
          if (satF !== 1 || vibA !== 0) {
            var lum2 = 0.2126 * r + 0.7152 * g + 0.0722 * b;
            var mx = Math.max(r, g, b), mn = Math.min(r, g, b);
            var existing = mx > 0.01 ? (mx - mn) / mx : 0; // 0..1 (approx)
            var vf = 1 + vibA * (1 - clamp(existing, 0, 1)) * 1.35;
            var f2 = satF * vf;
            r = lum2 + (r - lum2) * f2;
            g = lum2 + (g - lum2) * f2;
            b = lum2 + (b - lum2) * f2;
          }

          if (useHsl) {
            var hsl = rgbToHsl(clamp(r, 0, 255), clamp(g, 0, 255), clamp(b, 0, 255));
            var out2 = hslToRgb(hsl[0] + hueShift * 1.8 / 360, clamp(hsl[1] * (1 + hslSat / 100), 0, 1), hsl[2]);
            r = out2[0]; g = out2[1]; b = out2[2];
          }

          // vignette
          if (vigA !== 0) {
            var dxN = (x / Math.max(1, w - 1) - 0.5) * 2;
            var dist = Math.sqrt(dxN * dxN + dyN * dyN) / 1.4142;
            var vf2 = 1 - vigA * Math.pow(dist, 2.1) * 0.9;
            r *= vf2; g *= vf2; b *= vf2;
          }

          // noise + grain (deterministic per-pixel hash: stable while dragging)
          if (noiseA > 0 || grainA > 0) {
            var pix = y * w + x;
            if (grainA > 0) {
              var gv = (hash(pix * 12.9898) - 0.5) * 2 * grainA * 24;
              r += gv; g += gv; b += gv;
            }
            if (noiseA > 0) {
              r += (hash(pix * 78.233 + 1.7) - 0.5) * 2 * noiseA * 26;
              g += (hash(pix * 78.233 + 9.2) - 0.5) * 2 * noiseA * 26;
              b += (hash(pix * 78.233 + 17.9) - 0.5) * 2 * noiseA * 26;
            }
          }

          cur[idx] = r; cur[idx + 1] = g; cur[idx + 2] = b;
        }
      }
    }

    // sharpness (small-radius unsharp)
    var sharp = val('sharpness');
    if (sharp !== 0) {
      var sb = boxBlur(cur, w, h, 1, 1);
      var amt = sharp / 100 * 1.5;
      for (var i1 = 0; i1 < cur.length; i1 += 4) {
        cur[i1]     += (cur[i1] - sb[i1]) * amt;
        cur[i1 + 1] += (cur[i1 + 1] - sb[i1 + 1]) * amt;
        cur[i1 + 2] += (cur[i1 + 2] - sb[i1 + 2]) * amt;
      }
    }
    // clarity (large-radius unsharp = local contrast)
    var clarity = val('clarity');
    if (clarity !== 0) {
      var cr2 = clamp(Math.round(Math.min(w, h) / 42), 3, 26);
      var cb2 = boxBlur(cur, w, h, cr2, 2);
      var amt2 = clarity / 100 * 0.85;
      for (var i2 = 0; i2 < cur.length; i2 += 4) {
        cur[i2]     += (cur[i2] - cb2[i2]) * amt2;
        cur[i2 + 1] += (cur[i2 + 1] - cb2[i2 + 1]) * amt2;
        cur[i2 + 2] += (cur[i2 + 2] - cb2[i2 + 2]) * amt2;
      }
    }
    // glow (screen blend with a soft blurred copy)
    var glow = val('glow');
    if (glow > 0) {
      var gr = clamp(Math.round(Math.min(w, h) / 60), 2, 20);
      var gb = boxBlur(cur, w, h, gr, 2);
      var ga = clamp(glow / 100, 0, 1) * 0.85;
      for (var i3 = 0; i3 < cur.length; i3 += 4) {
        for (var c3 = 0; c3 < 3; c3++) {
          var screen = 255 - (255 - cur[i3 + c3]) * (255 - gb[i3 + c3]) / 255;
          cur[i3 + c3] = lerp(cur[i3 + c3], screen, ga);
        }
      }
    }
    // blur slider
    var blurA = val('blur');
    if (blurA > 0) {
      var br = Math.max(1, Math.round(1 + blurA * 0.12));
      var bb = boxBlur(cur, w, h, br, 2);
      blendInto(cur, bb, clamp(blurA / 40, 0, 1));
    }

    return { data: cur, width: w, height: h };
  }

  /* Convenience full render. */
  function render(src, preset, strength, manual, fxOverrides, opts) {
    var s = (strength == null ? 1 : strength / 100);
    var fxRes = stageFx(src, preset ? preset.fx : null, s, fxOverrides, opts);
    var params = buildParams(preset, s, manual, fxOverrides);
    return stageAdjust(fxRes, params);
  }

  global.PhotoEngine = {
    PARAM_DEFS: PARAM_DEFS,
    PARAM_KEYS: PARAM_KEYS,
    PARAM_RANGE: PARAM_RANGE,
    defaultParams: defaultParams,
    buildParams: buildParams,
    boxBlur: boxBlur,
    bilateral: bilateral,
    sobelEdges: sobelEdges,
    stageFx: stageFx,
    stageAdjust: stageAdjust,
    render: render,
    clamp: clamp,
    lerp: lerp
  };
})(typeof window !== 'undefined' ? window : globalThis);
