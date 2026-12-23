/* Prism Photo Editor — HSL colour mixer model (v1.9). Conventional maths only,
   DOM-free. A mix is { red: {h, s, l}, orange: {...}, ... }, each -100..100.

   A pixel's hue decides how much it belongs to the two nearest colour ranges;
   the weights ease into each other and always add up to 1, so there are no
   edges between ranges. Near-greys, whose hue is mostly noise, are left alone.

     hue         turns the colour, keeping its brightness
     saturation  moves towards or away from grey of the same brightness
     luminance   scales the colour, keeping hue and saturation

   The luminance amount is evened out over neighbouring pixels of similar
   brightness: in a pale sky the colour strength wanders from one compression
   block to the next, and darkening would otherwise make the blocks visible.

   Preview, export and thumbnails all go through apply(), so they match. */
(function (global) {
  'use strict';

  var BANDS = [
    { id: 'red', name: 'Red', hue: 0 },
    { id: 'orange', name: 'Orange', hue: 30 },
    { id: 'yellow', name: 'Yellow', hue: 60 },
    { id: 'green', name: 'Green', hue: 120 },
    { id: 'aqua', name: 'Aqua', hue: 180 },
    { id: 'blue', name: 'Blue', hue: 225 },
    { id: 'purple', name: 'Purple', hue: 270 },
    { id: 'magenta', name: 'Magenta', hue: 315 }
  ];
  var KEYS = ['h', 's', 'l'];
  var HUE_DEGREES = 30;          // hue slider at 100
  var STEPS = 4;                 // table entries per degree
  var GREY = 4, COLOUR = 36;     // chroma where the effect starts / is complete
  var SPREAD = 0.012;            // smoothing radius, share of the photo's long side
  var EDGE = 14 * 14;            // brightness variance treated as flat

  function clamp(v) { return v < -100 ? -100 : (v > 100 ? 100 : v); }
  function value(v) { return typeof v === 'number' && isFinite(v) ? clamp(Math.round(v)) : 0; }

  /* Accepts anything (saved looks come from browser storage). */
  function normalize(mix) {
    var out = {};
    BANDS.forEach(function (b) {
      var from = (mix && mix[b.id]) || {};
      out[b.id] = { h: value(from.h), s: value(from.s), l: value(from.l) };
    });
    return out;
  }
  function identity() { return normalize(null); }
  function copy(mix) { return normalize(mix); }
  function bandActive(mix, id) { var b = mix[id]; return !!(b.h || b.s || b.l); }
  function isActive(mix) {
    return !!mix && BANDS.some(function (b) { return bandActive(mix, b.id); });
  }

  /* How much each range owns a hue: [{ id, w }, ...] adding up to 1. */
  function weights(hue) {
    hue = ((hue % 360) + 360) % 360;
    var n = BANDS.length, i = n - 1;
    while (i > 0 && BANDS[i].hue > hue) i--;
    var a = BANDS[i], b = BANDS[(i + 1) % n];
    var span = (b.hue - a.hue + 360) % 360, t = (hue - a.hue) / span;
    t = t * t * (3 - 2 * t);
    return [{ id: a.id, w: 1 - t }, { id: b.id, w: t }];
  }

  /* hue -> [shift in degrees, saturation -1..1, luminance -1..1] */
  function table(mix) {
    var n = 360 * STEPS, t = new Float32Array((n + 1) * 3);
    for (var i = 0; i <= n; i++) {
      var w = weights(i / STEPS);
      KEYS.forEach(function (k, c) {
        var v = (mix[w[0].id][k] * w[0].w + mix[w[1].id][k] * w[1].w) / 100;
        t[i * 3 + c] = c ? v : v * HUE_DEGREES;
      });
    }
    return t;
  }

  /* running-sum mean over a (2r+1) square, edges repeated */
  function box(src, w, h, r) {
    var tmp = new Float32Array(src.length), out = new Float32Array(src.length), n = 2 * r + 1, x, y, i, acc;
    for (y = 0; y < h; y++) {
      var row = y * w;
      for (acc = 0, i = -r; i <= r; i++) acc += src[row + Math.min(w - 1, Math.max(0, i))];
      for (x = 0; x < w; x++) {
        tmp[row + x] = acc / n;
        acc += src[row + Math.min(w - 1, x + r + 1)] - src[row + Math.max(0, x - r)];
      }
    }
    var sum = new Float64Array(w);
    for (i = -r; i <= r; i++) { var a = Math.min(h - 1, Math.max(0, i)) * w; for (x = 0; x < w; x++) sum[x] += tmp[a + x]; }
    for (y = 0; y < h; y++) {
      var at = y * w, add = Math.min(h - 1, y + r + 1) * w, drop = Math.max(0, y - r) * w;
      for (x = 0; x < w; x++) { out[at + x] = sum[x] / n; sum[x] += tmp[add + x] - tmp[drop + x]; }
    }
    return out;
  }

  /* Scale d by the luminance amounts in raw (-127..127), smoothed along the
     brightness of the source (a guided filter, worked at reduced size). Pixels
     the mix does not select stay exactly as they are. */
  function lighten(d, src, raw, w, h) {
    var r = Math.round(Math.max(w, h) * SPREAD), k = Math.max(1, Math.floor(r / 4));
    var sw = Math.ceil(w / k), sh = Math.ceil(h / k), n = sw * sh, x, y, i;
    // sums weighted by how strongly each pixel is selected, so that unselected
    // neighbours (a roof against the sky) do not water the amount down
    var W = new Float32Array(n), I = new Float32Array(n), P = new Float32Array(n), II = new Float32Array(n), IP = new Float32Array(n);
    for (y = 0; y < h; y++) for (x = 0; x < w; x++) {
      i = y * w + x;
      if (!raw[i]) continue;
      var j = ((y / k) | 0) * sw + ((x / k) | 0), o = i * 4;
      var l = 0.299 * src[o] + 0.587 * src[o + 1] + 0.114 * src[o + 2], v = raw[i] / 127, q = Math.abs(v);
      W[j] += q; I[j] += q * l; P[j] += q * v; II[j] += q * l * l; IP[j] += q * l * v;
    }
    var sr = Math.round(r / k);
    W = box(W, sw, sh, sr); I = box(I, sw, sh, sr); P = box(P, sw, sh, sr); II = box(II, sw, sh, sr); IP = box(IP, sw, sh, sr);
    var A = new Float32Array(n), B = new Float32Array(n), V = new Float32Array(n);
    for (i = 0; i < n; i++) {
      if (W[i] < 1e-6) continue;
      var mi = I[i] / W[i], mp = P[i] / W[i];
      A[i] = W[i] * (IP[i] / W[i] - mi * mp) / (Math.max(0, II[i] / W[i] - mi * mi) + EDGE);
      B[i] = W[i] * mp - A[i] * mi;
      V[i] = W[i];
    }
    A = box(A, sw, sh, sr); B = box(B, sw, sh, sr); V = box(V, sw, sh, sr);
    for (i = 0; i < n; i++) { if (V[i] > 1e-6) { A[i] /= V[i]; B[i] /= V[i]; } }
    for (y = 0; y < h; y++) {
      var fy = Math.max(0, Math.min(sh - 1, (y + 0.5) / k - 0.5)), y0 = fy | 0, ty = fy - y0;
      var a0 = y0 * sw, a1 = Math.min(sh - 1, y0 + 1) * sw;
      for (x = 0; x < w; x++) {
        i = y * w + x;
        if (!raw[i]) continue;
        var fx = Math.max(0, Math.min(sw - 1, (x + 0.5) / k - 0.5)), x0 = fx | 0, tx = fx - x0, x1 = Math.min(sw - 1, x0 + 1);
        var a = (A[a0 + x0] * (1 - tx) + A[a0 + x1] * tx) * (1 - ty) + (A[a1 + x0] * (1 - tx) + A[a1 + x1] * tx) * ty;
        var b = (B[a0 + x0] * (1 - tx) + B[a0 + x1] * tx) * (1 - ty) + (B[a1 + x0] * (1 - tx) + B[a1 + x1] * tx) * ty;
        var p = i * 4;
        var lum = a * (0.299 * src[p] + 0.587 * src[p + 1] + 0.114 * src[p + 2]) + b;
        // never far from what the pixel's own colour asked for
        var own = raw[i] / 127, limit = Math.min(1, 2.5 * Math.abs(own));
        lum = lum < -limit ? -limit : (lum > limit ? limit : lum);
        // one factor for all three channels: hue and saturation stay put
        var top = Math.max(d[p], d[p + 1], d[p + 2]);
        var f = lum < 0 ? 1 + 0.5 * lum : 1 + 0.7 * lum * (1 - top / 255);
        d[p] *= f; d[p + 1] *= f; d[p + 2] *= f;
      }
    }
  }

  /* Returns img itself when the mix changes nothing, otherwise a copy
     (the input may be a cached render and must stay as it is). */
  function apply(img, mix) {
    if (!isActive(mix)) return img;
    var t = table(mix);
    var src = img.data, d = new Uint8ClampedArray(src);
    var raw = BANDS.some(function (band) { return mix[band.id].l; }) ? new Int8Array(src.length / 4) : null;
    for (var i = 0; i < src.length; i += 4) {
      var r = src[i], g = src[i + 1], b = src[i + 2];
      var max = r > g ? (r > b ? r : b) : (g > b ? g : b);
      var min = r < g ? (r < b ? r : b) : (g < b ? g : b);
      var chroma = max - min;
      if (chroma <= GREY) continue;
      var hue = max === r ? (g - b) / chroma : max === g ? (b - r) / chroma + 2 : (r - g) / chroma + 4;
      hue *= 60;
      if (hue < 0) hue += 360;
      var j = ((hue * STEPS + 0.5) | 0) * 3;
      var shift = t[j], sat = t[j + 1], lum = t[j + 2];
      if (!shift && !sat && !lum) continue;
      var gate = (chroma - GREY) / (COLOUR - GREY);
      if (gate < 1) { gate = gate * gate * (3 - 2 * gate); shift *= gate; sat *= gate; lum *= gate; }
      var y = 0.299 * r + 0.587 * g + 0.114 * b, k;

      if (shift) {
        var h = (hue + shift + 360) % 360 / 60, x = min + chroma * (1 - Math.abs(h % 2 - 1));
        if (h < 1) { r = max; g = x; b = min; }
        else if (h < 2) { r = x; g = max; b = min; }
        else if (h < 3) { r = min; g = max; b = x; }
        else if (h < 4) { r = min; g = x; b = max; }
        else if (h < 5) { r = x; g = min; b = max; }
        else { r = max; g = min; b = x; }
        // a blue turned towards aqua would look far brighter: keep the old brightness
        k = y / (0.299 * r + 0.587 * g + 0.114 * b);
        if (k * max > 255) k = 255 / max;
        r *= k; g *= k; b *= k;
        y = 0.299 * r + 0.587 * g + 0.114 * b;
      }
      if (sat) {
        if (sat < 0) k = 1 + sat;
        else {
          // as far as the colour can go without any channel clipping, at most double
          var hi = Math.max(r, g, b), lo = Math.min(r, g, b);
          var room = 2;
          if (hi > y) room = Math.min(room, (255 - y) / (hi - y));
          if (lo < y) room = Math.min(room, y / (y - lo));
          k = 1 + sat * Math.max(0, room - 1);
        }
        r = y + (r - y) * k; g = y + (g - y) * k; b = y + (b - y) * k;
      }
      if (lum) raw[i >> 2] = Math.round(lum * 127);
      d[i] = r; d[i + 1] = g; d[i + 2] = b;
    }
    if (raw) lighten(d, src, raw, img.width, img.height);
    return { data: d, width: img.width, height: img.height };
  }

  global.PhotoHSL = {
    BANDS: BANDS, KEYS: KEYS, HUE_DEGREES: HUE_DEGREES, identity: identity, normalize: normalize,
    copy: copy, isActive: isActive, bandActive: bandActive, weights: weights, apply: apply
  };
})(typeof window !== 'undefined' ? window : globalThis);
