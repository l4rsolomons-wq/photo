/* Prism Photo Editor — subject selection (v2.0). DOM-free, classical, no AI.

   The selection is made from brush strokes in ORIGINAL PHOTO pixels:
     keep / remove   hints: "this is subject" / "this is background"
     add / erase     exact corrections, applied last
   segment() grows the hints over a small copy of the photo, following colour
   and edges (seeded region growing). It guesses from colour only, so it can be
   wrong where subject and background look alike; add / erase fix that.
   alphaFor() lays that mask over the picture being rendered and snaps its
   edge to the picture's own edges (guided filter). */
(function (global) {
  'use strict';

  var ANALYSIS = 768;               // longest side the mask is worked out at
  var BUCKETS = 1024;

  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
  function blur(p, w, h, r, passes) { return global.PhotoLooks.blur(p, w, h, r, r, passes || 1); }

  /* Paint a round brush stroke into a label grid. pts are in grid pixels. */
  function stamp(out, w, h, pts, r, value) {
    r = Math.max(0.75, r);
    var segs = Math.max(1, pts.length - 1);
    for (var s = 0; s < segs; s++) {
      var a = pts[s], b = pts[Math.min(s + 1, pts.length - 1)];
      var dx = b[0] - a[0], dy = b[1] - a[1], len2 = dx * dx + dy * dy;
      var x0 = Math.max(0, Math.floor(Math.min(a[0], b[0]) - r)), x1 = Math.min(w - 1, Math.ceil(Math.max(a[0], b[0]) + r));
      var y0 = Math.max(0, Math.floor(Math.min(a[1], b[1]) - r)), y1 = Math.min(h - 1, Math.ceil(Math.max(a[1], b[1]) + r));
      for (var y = y0; y <= y1; y++) {
        for (var x = x0; x <= x1; x++) {
          var t = len2 ? clamp(((x + 0.5 - a[0]) * dx + (y + 0.5 - a[1]) * dy) / len2, 0, 1) : 0;
          var ex = x + 0.5 - a[0] - t * dx, ey = y + 0.5 - a[1] - t * dy;
          if (ex * ex + ey * ey <= r * r) out[y * w + x] = value;
        }
      }
    }
  }

  function stampAll(out, w, h, strokes, k, mode, value) {
    strokes.forEach(function (s) {
      if (s.m !== mode) return;
      stamp(out, w, h, s.pts.map(function (p) { return [p[0] * k, p[1] * k]; }), s.r * k, value);
    });
  }

  function hasSeeds(strokes) {
    return !!strokes && strokes.some(function (s) { return s.m === 'keep' || s.m === 'add'; });
  }

  /* 3x3 box blur of one channel, so sensor noise does not look like edges */
  function soften(data, w, h, c) {
    var out = new Float32Array(w * h), x, y;
    for (y = 0; y < h; y++) for (x = 0; x < w; x++) {
      var sum = 0;
      for (var j = -1; j <= 1; j++) {
        var row = clamp(y + j, 0, h - 1) * w;
        for (var i = -1; i <= 1; i++) sum += data[(row + clamp(x + i, 0, w - 1)) * 4 + c];
      }
      out[y * w + x] = sum / 9;
    }
    return out;
  }

  /* img: RGBA copy of the original photo (longest side ≤ ANALYSIS).
     scale: analysis pixels per original pixel. Returns {data: 0|255, w, h}. */
  function segment(img, strokes, scale, fillHoles) {
    var w = img.width, h = img.height, n = w * h, i, x, y;
    var seed = new Uint8Array(n);                 // 1 subject, 2 background
    var label = new Uint8Array(n);
    var keeps = strokes.some(function (s) { return s.m === 'keep'; });
    if (keeps) {
      // With no "remove" hint, the top and sides of the photo are taken as
      // background (portraits usually stand on the bottom edge).
      if (!strokes.some(function (s) { return s.m === 'remove'; })) {
        var rim = Math.max(2, Math.round(Math.max(w, h) * 0.012));
        for (y = 0; y < h; y++) for (x = 0; x < w; x++) if (y < rim || x < rim || x >= w - rim) seed[y * w + x] = 2;
      }
      stampAll(seed, w, h, strokes, scale, 'remove', 2);
      stampAll(seed, w, h, strokes, scale, 'keep', 1);
      grow(img, seed, label);
    }
    var mask = new Uint8Array(n);
    for (i = 0; i < n; i++) mask[i] = label[i] === 1 ? 1 : 0;
    if (keeps) {
      mask = open_(majority(mask, w, h), w, h, Math.max(1, Math.round(Math.max(w, h) / 300)));
      // what was painted as "keep" stays, however thin
      for (i = 0; i < n; i++) if (seed[i] === 1) mask[i] = 1;
    }
    if (keeps && fillHoles !== false) fill(mask, seed, w, h);
    // exact corrections, in the order they were painted
    strokes.forEach(function (s) {
      if (s.m !== 'add' && s.m !== 'erase') return;
      stamp(mask, w, h, s.pts.map(function (p) { return [p[0] * scale, p[1] * scale]; }), s.r * scale, s.m === 'add' ? 1 : 0);
    });
    for (i = 0; i < n; i++) mask[i] = mask[i] ? 255 : 0;
    return { data: mask, w: w, h: h };
  }

  /* Seeded region growing: the cheapest step goes first. A step is cheap when
     the colour changes little and looks like that side's painted colours. */
  function grow(img, seed, label) {
    var w = img.width, h = img.height, n = w * h, d = img.data, i, k;
    var R = soften(d, w, h, 0), G = soften(d, w, h, 1), B = soften(d, w, h, 2);
    var Y = new Float32Array(n), U = new Float32Array(n), V = new Float32Array(n), bin = new Int32Array(n);
    for (i = 0; i < n; i++) {
      var y = 0.299 * R[i] + 0.587 * G[i] + 0.114 * B[i];
      Y[i] = y; U[i] = (B[i] - y) * 0.564; V[i] = (R[i] - y) * 0.713;
      // 12 brightness x 16 x 16 colour bins
      bin[i] = (Math.min(11, y * 12 / 256) | 0) * 256 +
        clamp(Math.floor((U[i] + 80) / 10), 0, 15) * 16 + clamp(Math.floor((V[i] + 80) / 10), 0, 15);
    }
    var hist = [new Float32Array(3072), new Float32Array(3072)], count = [0, 0];
    for (i = 0; i < n; i++) if (seed[i]) { hist[seed[i] - 1][bin[i]]++; count[seed[i] - 1]++; }
    var like = [0, 1].map(function (s) { return soft3(hist[s], count[s]); });
    // cost of giving a colour to the subject (0) or the background (1)
    var odd = [new Float32Array(3072), new Float32Array(3072)];
    for (k = 0; k < 3072; k++) {
      var f = like[0][k], b = like[1][k];
      var pf = f + b > 1e-9 ? f / (f + b) : 0.5;
      odd[0][k] = (1 - pf) * 90; odd[1][k] = pf * 90;
    }
    var buckets = [];
    for (k = 0; k < BUCKETS; k++) buckets.push([]);
    var low = BUCKETS;
    function push(from, to, l) {
      var c = Math.abs(Y[from] - Y[to]) * 2.2 + (Math.abs(U[from] - U[to]) + Math.abs(V[from] - V[to])) * 5 + odd[l - 1][bin[to]];
      var p = c >= BUCKETS - 1 ? BUCKETS - 1 : c | 0;
      buckets[p].push(to * 2 + l - 1);
      if (p < low) low = p;
    }
    function spread(at, l) {
      var x = at % w;
      if (x > 0 && !label[at - 1]) push(at, at - 1, l);
      if (x < w - 1 && !label[at + 1]) push(at, at + 1, l);
      if (at >= w && !label[at - w]) push(at, at - w, l);
      if (at < n - w && !label[at + w]) push(at, at + w, l);
    }
    for (i = 0; i < n; i++) if (seed[i]) label[i] = seed[i];
    for (i = 0; i < n; i++) if (label[i]) spread(i, label[i]);
    while (low < BUCKETS) {
      var q = buckets[low];
      if (!q.length) { low++; continue; }
      var v = q.pop(), at = v >> 1, l = (v & 1) + 1;
      if (label[at]) continue;
      label[at] = l;
      spread(at, l);
    }
  }
  /* smooth a colour histogram over neighbouring bins and normalise it */
  function soft3(h, count) {
    var out = new Float32Array(3072);
    if (!count) return out;
    for (var a = 0; a < 12; a++) for (var b = 0; b < 16; b++) for (var c = 0; c < 16; c++) {
      var v = h[a * 256 + b * 16 + c];
      if (!v) continue;
      for (var i = -1; i <= 1; i++) for (var j = -1; j <= 1; j++) for (var k = -1; k <= 1; k++) {
        var x = a + i, y = b + j, z = c + k;
        if (x < 0 || x > 11 || y < 0 || y > 15 || z < 0 || z > 15) continue;
        out[x * 256 + y * 16 + z] += v / count / (1 + 2 * (Math.abs(i) + Math.abs(j) + Math.abs(k)));
      }
    }
    return out;
  }
  /* one pass of a 3x3 majority vote: removes single-pixel jaggies */
  function majority(m, w, h) {
    var out = new Uint8Array(m.length), x, y;
    for (y = 0; y < h; y++) for (x = 0; x < w; x++) {
      var sum = 0;
      for (var j = -1; j <= 1; j++) {
        var row = clamp(y + j, 0, h - 1) * w;
        for (var i = -1; i <= 1; i++) sum += m[row + clamp(x + i, 0, w - 1)];
      }
      out[y * w + x] = sum >= 5 ? 1 : 0;
    }
    return out;
  }
  /* morphological opening: drops thin spurs that run along background edges */
  function open_(m, w, h, r) {
    function pass(src, grow, dx, dy) {
      var out = new Uint8Array(src.length);
      for (var y = 0; y < h; y++) for (var x = 0; x < w; x++) {
        var v = grow ? 0 : 1;
        for (var k = -r; k <= r; k++) {
          // outside the photo counts as more of the same, so borders are not eaten
          var s = src[clamp(y + k * dy, 0, h - 1) * w + clamp(x + k * dx, 0, w - 1)];
          if (grow ? s : !s) { v = grow ? 1 : 0; break; }
        }
        out[y * w + x] = v;
      }
      return out;
    }
    return pass(pass(pass(pass(m, false, 1, 0), false, 0, 1), true, 1, 0), true, 0, 1);
  }
  /* background enclosed by the subject (and not hinted as background) is a hole */
  function fill(mask, seed, w, h) {
    var n = w * h, seen = new Uint8Array(n), stack = new Int32Array(n), i;
    for (i = 0; i < n; i++) {
      if (mask[i] || seen[i]) continue;
      var top = 0, members = [], open = false;
      stack[top++] = i; seen[i] = 1;
      while (top) {
        var at = stack[--top], x = at % w, y = (at / w) | 0;
        members.push(at);
        if (x === 0 || y === 0 || x === w - 1 || y === h - 1 || seed[at] === 2) open = true;
        var next = [x > 0 ? at - 1 : -1, x < w - 1 ? at + 1 : -1, y > 0 ? at - w : -1, y < h - 1 ? at + w : -1];
        for (var k = 0; k < 4; k++) {
          var t = next[k];
          if (t >= 0 && !mask[t] && !seen[t]) { seen[t] = 1; stack[top++] = t; }
        }
      }
      if (!open) for (var m = 0; m < members.length; m++) mask[members[m]] = 1;
    }
  }

  /* ---------------- the mask over the picture being rendered ---------------- */
  function sample(p, w, h, x, y) {                 // bilinear, clamped
    x = clamp(x, 0, w - 1); y = clamp(y, 0, h - 1);
    var x0 = x | 0, y0 = y | 0, x1 = x0 < w - 1 ? x0 + 1 : x0, y1 = y0 < h - 1 ? y0 + 1 : y0;
    var fx = x - x0, fy = y - y0, a = y0 * w, b = y1 * w;
    var t = p[a + x0] + (p[a + x1] - p[a + x0]) * fx, u = p[b + x0] + (p[b + x1] - p[b + x0]) * fx;
    return t + (u - t) * fy;
  }

  /* T maps original pixels <-> pixels of the w×h picture; guide holds that
     picture's RGBA before any look. edge: {refine, shift, feather, soft}.
     Returns Uint8Array w×h: 255 = subject. */
  function alphaFor(w, h, T, guide, mask, edge) {
    var k = Math.min(1, ANALYSIS / Math.max(w, h));
    var lw = Math.max(1, Math.round(w * k)), lh = Math.max(1, Math.round(h * k)), n = lw * lh, x, y, i;
    var long = Math.max(lw, lh);
    var M = new Float32Array(n);
    var mx = mask.w / T.srcW, my = mask.h / T.srcH;
    for (y = 0; y < lh; y++) for (x = 0; x < lw; x++) {
      var s = T.toSource((x + 0.5) * w / lw, (y + 0.5) * h / lh);
      var u = s[0] * mx - 0.5, v = s[1] * my - 0.5;
      M[y * lw + x] = sample(mask.data, mask.w, mask.h, u, v) / 255;
    }
    // grow or shrink the selection
    if (edge.shift) {
      var rs = Math.max(1, Math.round(Math.abs(edge.shift) / 50 * long * 0.012));
      var bm = blur(M, lw, lh, rs);
      var c = 0.5 - edge.shift / 50 * 0.46;
      for (i = 0; i < n; i++) M[i] = clamp((bm[i] - c) * (rs + 1) + 0.5, 0, 1);
    }
    // guided filter of the mask by the picture's brightness
    var weight = Math.min(1, edge.refine / 40), A = null, B = null;
    if (weight > 0) {
      var I = new Float32Array(n), cnt = new Float32Array(n);
      for (y = 0; y < h; y++) {
        var row = Math.min(lh - 1, (y * lh / h) | 0) * lw;
        for (x = 0; x < w; x++) {
          var q = (y * w + x) * 4, j = row + Math.min(lw - 1, (x * lw / w) | 0);
          I[j] += 0.299 * guide[q] + 0.587 * guide[q + 1] + 0.114 * guide[q + 2]; cnt[j]++;
        }
      }
      var IM = new Float32Array(n), II = new Float32Array(n);
      for (i = 0; i < n; i++) { I[i] /= cnt[i] * 255; IM[i] = I[i] * M[i]; II[i] = I[i] * I[i]; }
      var r = Math.max(1, Math.round(long * (0.003 + edge.refine * 0.00012)));
      var mI = blur(I, lw, lh, r), mM = blur(M, lw, lh, r), mIM = blur(IM, lw, lh, r), mII = blur(II, lw, lh, r);
      A = new Float32Array(n); B = new Float32Array(n);
      for (i = 0; i < n; i++) {
        var a = (mIM[i] - mI[i] * mM[i]) / (Math.max(0, mII[i] - mI[i] * mI[i]) + 0.0009);
        A[i] = a; B[i] = mM[i] - a * mI[i];
      }
      A = blur(A, lw, lh, r); B = blur(B, lw, lh, r);
    }
    var hard = 1 + (100 - edge.soft) / 100 * 2.5;
    function tone(v) { v = (v - 0.5) * hard + 0.5; return v <= 0 ? 0 : v >= 1 ? 1 : v; }
    var out = new Uint8Array(w * h);
    var fr = Math.round(edge.feather / 100 * long * 0.02);
    var low = null;
    if (fr >= 1) {                                  // a soft edge needs no full-size detail
      low = new Float32Array(n);
      for (i = 0; i < n; i++) {
        var gv = A ? A[i] * I[i] + B[i] : M[i];
        low[i] = tone(M[i] + (gv - M[i]) * weight);
      }
      low = blur(low, lw, lh, fr, 2);
    }
    var sx = lw / w, sy = lh / h;
    for (y = 0; y < h; y++) {
      var ly = (y + 0.5) * sy - 0.5;
      for (x = 0; x < w; x++) {
        var lx = (x + 0.5) * sx - 0.5, p = y * w + x, val;
        if (low) val = sample(low, lw, lh, lx, ly);
        else {
          val = sample(M, lw, lh, lx, ly);
          if (A) {
            var z = p * 4, L = (0.299 * guide[z] + 0.587 * guide[z + 1] + 0.114 * guide[z + 2]) / 255;
            val += (sample(A, lw, lh, lx, ly) * L + sample(B, lw, lh, lx, ly) - val) * weight;
          }
          val = tone(val);
        }
        out[p] = val * 255 + 0.5;
      }
    }
    return out;
  }

  global.PhotoMatte = { ANALYSIS: ANALYSIS, segment: segment, alphaFor: alphaFor, hasSeeds: hasSeeds, stamp: stamp };
})(typeof window !== 'undefined' ? window : globalThis);
