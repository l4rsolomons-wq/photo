/* Prism Photo Editor — Silhouette Creator processing (v2.0). DOM-free, no AI.
   Turns the selected subject into a silhouette, with an optional rim light and
   a new backdrop. The outline comes from the matte, so the shape is kept. */
(function (global) {
  'use strict';

  /* tone: silhouette colour; detail: how much of the photo's light stays in it.
     The other fields are the starting settings for the sliders. */
  var STYLES = {
    classic: { name: 'Classic', tone: [8, 8, 10], detail: 0, back: { c1: '#f4f1ea', c2: '#f4f1ea', angle: 90 },
      set: { darkness: 100, bgBright: 0, bgContrast: 0, rim: 0, rimColor: '#ffffff', rimWidth: 30 } },
    dramatic: { name: 'Dramatic', tone: [3, 3, 6], detail: 0.05, back: { c1: '#9a9ca6', c2: '#101116', radial: true },
      set: { darkness: 100, bgBright: 0, bgContrast: 20, rim: 25, rimColor: '#dfe6ff', rimWidth: 25 } },
    rimlit: { name: 'Rim-lit', tone: [6, 6, 10], detail: 0.12, back: { c1: '#2a2e3a', c2: '#06070a', radial: true },
      set: { darkness: 95, bgBright: 0, bgContrast: 0, rim: 85, rimColor: '#ffe2b0', rimWidth: 35 } },
    sunset: { name: 'Sunset', tone: [22, 8, 18], detail: 0.04, back: { c1: '#3b1d5e', c2: '#ffb347', angle: 90, sun: true },
      set: { darkness: 100, bgBright: 0, bgContrast: 0, rim: 45, rimColor: '#ffab5e', rimWidth: 30 } },
    contrast: { name: 'High contrast', tone: [0, 0, 0], detail: 0, back: { photo: true },
      set: { darkness: 100, bgBright: 30, bgContrast: 75, rim: 0, rimColor: '#ffffff', rimWidth: 20 } },
    artistic: { name: 'Artistic', tone: [30, 24, 72], detail: 0.45, back: { c1: '#f6d5a7', c2: '#2b6f77', angle: 115, wash: true },
      set: { darkness: 90, bgBright: 0, bgContrast: 0, rim: 55, rimColor: '#7ff3e1', rimWidth: 45 } }
  };

  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
  function defaults() {
    return { style: null, strength: 100, darkness: 100, bgBright: 0, bgContrast: 0, rim: 0, rimColor: '#ffffff', rimWidth: 30,
      bg: 'style', color: '#f4f1ea', color2: '#1b2030', angle: 90, intensity: 100 };
  }
  /* choosing a style sets its sliders; strength, intensity and colours stay */
  function choose(s, id) {
    var out = {}, k, st = STYLES[id];
    for (k in s) out[k] = s[k];
    out.style = st ? id : null;
    if (st) { for (k in st.set) out[k] = st.set[k]; out.bg = 'style'; }
    return out;
  }
  function active(s) { return !!s && !!STYLES[s.style] && s.intensity > 0; }

  /* smooth value noise on normalised coordinates: the same at every size */
  function hash(x, y) {
    var n = (Math.imul(x, 374761393) + Math.imul(y, 668265263)) | 0;
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  }
  function noise(x, y) {
    var x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
    fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
    var a = hash(x0, y0) + (hash(x0 + 1, y0) - hash(x0, y0)) * fx;
    var b = hash(x0, y0 + 1) + (hash(x0 + 1, y0 + 1) - hash(x0, y0 + 1)) * fx;
    return a + (b - a) * fy;
  }

  function backdrop(s, st, w, h, img) {
    var BG = global.PhotoBackground, mode = s.bg, c1, c2, at;
    var long = Math.max(w, h), d = img.data;
    function photo(x, y, out) { var q = (y * w + x) * 4; out[0] = d[q]; out[1] = d[q + 1]; out[2] = d[q + 2]; }
    if (mode === 'photo') return photo;
    if (mode === 'color') { c1 = BG.rgb(s.color); return function (x, y, out) { out[0] = c1[0]; out[1] = c1[1]; out[2] = c1[2]; }; }
    var spec = mode === 'gradient' ? { angle: s.angle } : st.back;
    if (spec.photo) {                                  // high-contrast: the photo in black and white
      return function (x, y, out) { var q = (y * w + x) * 4; out[0] = out[1] = out[2] = 0.299 * d[q] + 0.587 * d[q + 1] + 0.114 * d[q + 2]; };
    }
    c1 = BG.rgb(mode === 'gradient' ? s.color : spec.c1); c2 = BG.rgb(mode === 'gradient' ? s.color2 : spec.c2);
    at = BG.ramp(w, h, spec.angle == null ? 90 : spec.angle);
    return function (x, y, out) {
      var t, c;
      if (spec.radial) {                               // a soft spotlight behind the subject
        var dx = (x - w * 0.5) / long, dy = (y - h * 0.4) / long;
        t = clamp(Math.sqrt(dx * dx + dy * dy) / 0.62, 0, 1);
      } else t = at(x, y);
      if (spec.wash) t = clamp(t + (noise(x / long * 6, y / long * 6) - 0.5) * 0.55 + (noise(x / long * 19, y / long * 19) - 0.5) * 0.18, 0, 1);
      for (c = 0; c < 3; c++) out[c] = c1[c] + (c2[c] - c1[c]) * t;
      if (spec.sun) {                                  // setting sun and its glow
        var sx = (x - w * 0.5) / long, sy = (y - h * 0.58) / long, r = Math.sqrt(sx * sx + sy * sy);
        var glow = Math.exp(-r * r / 0.045) * 0.75 + clamp((0.17 - r) * long / 2, 0, 1) * 0.6;
        var sun = [255, 236, 170];
        for (c = 0; c < 3; c++) out[c] += (sun[c] - out[c]) * clamp(glow, 0, 1);
      }
    };
  }

  /* light just inside the outline: the matte minus its own blur */
  function rimLight(alpha, w, h, width) {
    var k = Math.min(1, 1024 / Math.max(w, h));
    var lw = Math.max(1, Math.round(w * k)), lh = Math.max(1, Math.round(h * k)), n = lw * lh, x, y, i;
    var P = new Float32Array(n), N = new Float32Array(n);
    for (y = 0; y < h; y++) {
      var row = Math.min(lh - 1, (y * lh / h) | 0) * lw;
      for (x = 0; x < w; x++) { var j = row + Math.min(lw - 1, (x * lw / w) | 0); P[j] += alpha[y * w + x] / 255; N[j]++; }
    }
    for (i = 0; i < n; i++) P[i] /= N[i];
    var r = Math.max(1, Math.round(Math.max(lw, lh) * (0.002 + width / 100 * 0.018)));
    var B = global.PhotoLooks.blur(P, lw, lh, r, r, 2);
    return function (x, y) {
      var u = clamp((x + 0.5) * lw / w - 0.5, 0, lw - 1), v = clamp((y + 0.5) * lh / h - 0.5, 0, lh - 1);
      var x0 = u | 0, y0 = v | 0, x1 = x0 < lw - 1 ? x0 + 1 : x0, y1 = y0 < lh - 1 ? y0 + 1 : y0;
      var fx = u - x0, fy = v - y0;
      var t = B[y0 * lw + x0] + (B[y0 * lw + x1] - B[y0 * lw + x0]) * fx;
      var b = B[y1 * lw + x0] + (B[y1 * lw + x1] - B[y1 * lw + x0]) * fx;
      return clamp((1 - (t + (b - t) * fy)) * 2.4 - 0.1, 0, 1);
    };
  }

  function apply(img, alpha, s) {
    var st = STYLES[s.style], w = img.width, h = img.height, d = img.data, x, y, c;
    var out = new Uint8ClampedArray(d);
    var back = backdrop(s, st, w, h, img);
    var rimAmt = s.rim / 100, rim = rimAmt > 0 ? rimLight(alpha, w, h, s.rimWidth) : null;
    var rimC = global.PhotoBackground.rgb(s.rimColor);
    var strength = s.strength / 100, dark = s.darkness / 100, mix = s.intensity / 100;
    var lift = s.bgBright * 1.1, con = s.bgContrast >= 0 ? 1 + s.bgContrast / 50 : 1 + s.bgContrast / 130;
    var flat = [0, 0, 0], B = [0, 0, 0];
    for (c = 0; c < 3; c++) flat[c] = 118 + (st.tone[c] - 118) * dark;
    var detail = st.detail * (1 - dark * 0.5) + (1 - dark) * 0.25;
    for (y = 0; y < h; y++) {
      for (x = 0; x < w; x++) {
        var p = y * w + x, q = p * 4, a = alpha[p] / 255;
        var L = 0.299 * d[q] + 0.587 * d[q + 1] + 0.114 * d[q + 2];
        if (a < 1) {
          back(x, y, B);
          for (c = 0; c < 3; c++) B[c] = clamp((B[c] - 128) * con + 128 + lift, 0, 255);
        }
        var e = rim && a > 0 ? rim(x, y) * rimAmt : 0;
        for (c = 0; c < 3; c++) {
          var sub = 0;
          if (a > 0) {
            sub = d[q + c] + (clamp(flat[c] + (L - 90) * detail, 0, 255) - d[q + c]) * strength;
            if (e) sub = 255 - (255 - sub) * (1 - e * rimC[c] / 255);
          }
          var v = a >= 1 ? sub : a <= 0 ? B[c] : sub * a + B[c] * (1 - a);
          out[q + c] = d[q + c] + (v - d[q + c]) * mix;
        }
      }
    }
    return { data: out, width: w, height: h };
  }

  global.PhotoSilhouette = { STYLES: STYLES, defaults: defaults, choose: choose, active: active, apply: apply };
})(typeof window !== 'undefined' ? window : globalThis);
