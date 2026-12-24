/* Prism Photo Editor — Background Studio processing (v2.0). DOM-free, no AI.
   Works on the finished (edited) picture and a subject matte from matte.js.
   Subject pixels (matte 255) are returned exactly as they came in. */
(function (global) {
  'use strict';

  var DEFAULTS = {
    mode: 'keep',                      // keep | color | gradient | image
    color: '#e8e4de', color2: '#4a5568', angle: 90,
    image: null,                       // id of a chosen backdrop picture
    blur: 0, brightness: 0, contrast: 0, saturation: 0, opacity: 100, spill: 50
  };

  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
  function defaults() { var o = {}; for (var k in DEFAULTS) o[k] = DEFAULTS[k]; return o; }
  function active(s) {
    return !!s && (s.mode !== 'keep' || s.blur > 0 || !!s.brightness || !!s.contrast || !!s.saturation);
  }
  function rgb(hex) {
    var v = parseInt(String(hex || '#000000').slice(1), 16) || 0;
    return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
  }
  /* gradient position 0..1 across a w×h picture at `angle` degrees (90 = top to bottom) */
  function ramp(w, h, angle) {
    var c = Math.cos(angle * Math.PI / 180), s = Math.sin(angle * Math.PI / 180);
    var half = (Math.abs(c) * w + Math.abs(s) * h) / 2 || 1;
    return function (x, y) { return clamp(((x + 0.5 - w / 2) * c + (y + 0.5 - h / 2) * s) / (2 * half) + 0.5, 0, 1); };
  }

  /* Weighted, downscaled blur: pixels with weight 0 (the subject) do not bleed
     into the result, so a blurred background gets no halo of the subject. */
  function weightedBlur(img, weight, lowLong, radius) {
    var w = img.width, h = img.height, d = img.data;
    var k = Math.min(1, lowLong / Math.max(w, h));
    var lw = Math.max(1, Math.round(w * k)), lh = Math.max(1, Math.round(h * k)), n = lw * lh, x, y, i, c;
    var P = [new Float32Array(n), new Float32Array(n), new Float32Array(n)], W = new Float32Array(n), N = new Float32Array(n);
    for (y = 0; y < h; y++) {
      var row = Math.min(lh - 1, (y * lh / h) | 0) * lw;
      for (x = 0; x < w; x++) {
        var p = y * w + x, q = p * 4, j = row + Math.min(lw - 1, (x * lw / w) | 0), a = weight(p);
        P[0][j] += d[q] * a; P[1][j] += d[q + 1] * a; P[2][j] += d[q + 2] * a; W[j] += a; N[j]++;
      }
    }
    for (i = 0; i < n; i++) { W[i] /= N[i]; for (c = 0; c < 3; c++) P[c][i] /= N[i]; }
    var B = global.PhotoLooks.blur;
    var bw = B(W, lw, lh, radius, radius, 3);
    var out = P.map(function (plane) { return B(plane, lw, lh, radius, radius, 3); });
    // where the radius found no background at all, look further
    var wide = null, wideW = null;
    for (i = 0; i < n; i++) {
      if (bw[i] > 0.02) { for (c = 0; c < 3; c++) out[c][i] /= bw[i]; continue; }
      if (!wide) {
        var far = Math.max(4, Math.round(Math.max(lw, lh) / 4));
        wideW = B(W, lw, lh, far, far, 2);
        wide = P.map(function (plane) { return B(plane, lw, lh, far, far, 2); });
      }
      for (c = 0; c < 3; c++) out[c][i] = wideW[i] > 1e-6 ? wide[c][i] / wideW[i] : 0;
    }
    var sx = lw / w, sy = lh / h;
    return function (x, y, c) {
      var u = clamp((x + 0.5) * sx - 0.5, 0, lw - 1), v = clamp((y + 0.5) * sy - 0.5, 0, lh - 1);
      var x0 = u | 0, y0 = v | 0, x1 = x0 < lw - 1 ? x0 + 1 : x0, y1 = y0 < lh - 1 ? y0 + 1 : y0;
      var fx = u - x0, fy = v - y0, P0 = out[c];
      var t = P0[y0 * lw + x0] + (P0[y0 * lw + x1] - P0[y0 * lw + x0]) * fx;
      var b = P0[y1 * lw + x0] + (P0[y1 * lw + x1] - P0[y1 * lw + x0]) * fx;
      return t + (b - t) * fy;
    };
  }

  /* fill the frame with the backdrop picture, keeping its shape */
  function cover(img, w, h) {
    var k = Math.max(w / img.width, h / img.height), sw = w / k, sh = h / k;
    return global.PhotoResize.resample(img, { sx: (img.width - sw) / 2, sy: (img.height - sh) / 2, sw: sw, sh: sh }, w, h, 'balanced');
  }

  /* img {data,width,height}; alpha Uint8 (255 = subject); backdrop optional. */
  function apply(img, alpha, s, backdrop) {
    var w = img.width, h = img.height, d = img.data, x, y, c;
    var out = new Uint8ClampedArray(d);
    var mode = s.mode === 'image' && !backdrop ? 'keep' : s.mode;
    var long = Math.max(w, h);
    // the blur radius is a share of the picture, so preview and export match
    var share = s.blur / 100 * 0.04, soft = null, pic = null, softPic = null;
    var lowLong = share > 0 ? Math.min(1600, long, Math.max(48, Math.round(4 / share))) : 0;
    var radius = share > 0 ? Math.max(1, Math.round(share * lowLong)) : 0;
    var replaced = mode !== 'keep';
    if (share > 0 && (mode === 'keep' || s.opacity < 100)) {
      soft = weightedBlur(img, function (p) { return alpha[p] > 127 ? 0 : 1; }, lowLong, radius);
    }
    if (mode === 'image') {
      pic = cover(backdrop, w, h);
      if (share > 0) softPic = weightedBlur(pic, function () { return 1; }, lowLong, radius);
    }
    // colour of the subject just inside its edge, to replace old-background spill
    var inner = null;
    if (replaced && s.spill > 0) {
      inner = weightedBlur(img, function (p) { return alpha[p] > 242 ? 1 : 0; }, Math.min(640, long),
        Math.max(1, Math.round(Math.min(640, long) * 0.008)));
    }
    var c1 = rgb(s.color), c2 = rgb(s.color2), at = mode === 'gradient' ? ramp(w, h, s.angle) : null;
    var opacity = replaced ? s.opacity / 100 : 1, spill = s.spill / 100;
    var lift = s.brightness * 1.1, con = s.contrast >= 0 ? 1 + s.contrast / 100 : 1 + s.contrast / 140, sat = 1 + s.saturation / 100;
    var bg = [0, 0, 0];
    for (y = 0; y < h; y++) {
      for (x = 0; x < w; x++) {
        var p = y * w + x, q = p * 4, a = alpha[p];
        if (a === 255) continue;                               // the subject is untouched
        a /= 255;
        var old0 = soft ? soft(x, y, 0) : d[q], old1 = soft ? soft(x, y, 1) : d[q + 1], old2 = soft ? soft(x, y, 2) : d[q + 2];
        if (mode === 'color') { bg[0] = c1[0]; bg[1] = c1[1]; bg[2] = c1[2]; }
        else if (mode === 'gradient') { var t = at(x, y); for (c = 0; c < 3; c++) bg[c] = c1[c] + (c2[c] - c1[c]) * t; }
        else if (mode === 'image') for (c = 0; c < 3; c++) bg[c] = softPic ? softPic(x, y, c) : pic.data[q + c];
        else { bg[0] = old0; bg[1] = old1; bg[2] = old2; }
        if (opacity < 1) {
          bg[0] = old0 + (bg[0] - old0) * opacity; bg[1] = old1 + (bg[1] - old1) * opacity; bg[2] = old2 + (bg[2] - old2) * opacity;
        }
        var L = 0.299 * bg[0] + 0.587 * bg[1] + 0.114 * bg[2];
        for (c = 0; c < 3; c++) bg[c] = clamp((L + (bg[c] - L) * sat - 128) * con + 128 + lift, 0, 255);
        for (c = 0; c < 3; c++) {
          var fg = d[q + c];
          if (inner && a > 0.02) fg += (inner(x, y, c) - fg) * spill * (1 - a) * opacity;
          out[q + c] = fg * a + bg[c] * (1 - a);
        }
      }
    }
    return { data: out, width: w, height: h };
  }

  global.PhotoBackground = { defaults: defaults, active: active, apply: apply, rgb: rgb, ramp: ramp };
})(typeof window !== 'undefined' ? window : globalThis);
