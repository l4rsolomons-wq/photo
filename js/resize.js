/* Prism Photo Editor — resizing: size presets, layout maths and resampling
   (v1.3). DOM-free, local, deterministic. The source is never modified. */
(function (global) {
  'use strict';

  var MAX_SIDE = 8192;
  var MAX_PIXELS = 40e6;

  /* w/h are practical export sizes, not official platform specifications.
     mode: cover = crop to fill, contain = keep proportions.
     view: which preview card the Resize panel shows. */
  function S(id, name, group, w, h, extra) {
    var o = { id: id, name: name, group: group, w: w, h: h, mode: 'cover', view: null, noUpscale: false };
    for (var k in extra) o[k] = extra[k];
    return o;
  }
  var PRESETS = [
    S('wa-profile', 'Profile Picture (1:1)', 'WhatsApp', 640, 640, { view: 'circle' }),
    S('wa-profile-hd', 'Profile Picture HD', 'WhatsApp', 1080, 1080, { view: 'circle' }),
    S('wa-group', 'Group Icon (1:1)', 'WhatsApp', 640, 640, { view: 'circle' }),
    S('wa-wallpaper', 'Chat Wallpaper (9:16)', 'WhatsApp', 720, 1280, { view: 'chat' }),
    S('wa-wallpaper-hd', 'Chat Wallpaper HD', 'WhatsApp', 1080, 1920, { view: 'chat' }),
    S('wa-status', 'Status', 'WhatsApp', 1080, 1920, { view: 'status' }),
    S('wa-share', 'Sharing Image (keeps ratio)', 'WhatsApp', 1600, 1600, { mode: 'contain', noUpscale: true }),
    S('ig-square', 'Instagram Square', 'Social Media', 1080, 1080),
    S('ig-portrait', 'Instagram Portrait', 'Social Media', 1080, 1350),
    S('ig-story', 'Instagram Story', 'Social Media', 1080, 1920, { view: 'status' }),
    S('fb-cover', 'Facebook Cover', 'Social Media', 851, 315),
    S('wall-hd', 'HD', 'Desktop Wallpapers', 1280, 720),
    S('wall-fhd', 'Full HD', 'Desktop Wallpapers', 1920, 1080),
    S('wall-qhd', 'QHD', 'Desktop Wallpapers', 2560, 1440),
    S('wall-4k', '4K UHD', 'Desktop Wallpapers', 3840, 2160),
    S('gen-640', '640 × 480', 'General', 640, 480),
    S('gen-800', '800 × 600', 'General', 800, 600),
    S('gen-1024', '1024 × 768', 'General', 1024, 768),
    S('gen-1280', '1280 × 720', 'General', 1280, 720),
    S('gen-1920', '1920 × 1080', 'General', 1920, 1080)
  ];
  function preset(id) {
    for (var i = 0; i < PRESETS.length; i++) if (PRESETS[i].id === id) return PRESETS[i];
    return null;
  }

  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }

  /* limit requests to sizes a browser tab can actually hold */
  function limitSize(w, h) {
    w = clamp(Math.round(w) || 1, 1, MAX_SIDE); h = clamp(Math.round(h) || 1, 1, MAX_SIDE);
    if (w * h > MAX_PIXELS) {
      var s = Math.sqrt(MAX_PIXELS / (w * h));
      w = Math.floor(w * s); h = Math.floor(h * s);
    }
    return { w: w, h: h };
  }

  /* Where the sw×sh source lands for a target box.
     Returns the output size, the source crop (sx,sy,sw,sh) and the destination
     rectangle (dx,dy,dw,dh) inside the output. Only 'stretch' distorts. */
  function layout(sw, sh, cfg) {
    var t = limitSize(cfg.width, cfg.height), W = t.w, H = t.h;
    var mode = cfg.mode || 'cover';
    var r = { outW: W, outH: H, sx: 0, sy: 0, sw: sw, sh: sh, dx: 0, dy: 0, dw: W, dh: H };
    if (mode === 'crop') {
      // trim to the target shape; shrink if needed but never enlarge
      var cs = Math.max(W / sw, H / sh);
      r.sw = Math.min(sw, W / cs); r.sh = Math.min(sh, H / cs);
      r.sx = (sw - r.sw) * clamp(cfg.px == null ? 50 : cfg.px, 0, 100) / 100;
      r.sy = (sh - r.sh) * clamp(cfg.py == null ? 50 : cfg.py, 0, 100) / 100;
      if (cs > 1) {
        r.outW = r.dw = Math.max(1, Math.round(r.sw));
        r.outH = r.dh = Math.max(1, Math.round(r.sh));
      }
    } else if (mode === 'cover') {
      var s = Math.max(W / sw, H / sh);
      r.sw = Math.min(sw, W / s); r.sh = Math.min(sh, H / s);
      r.sx = (sw - r.sw) * clamp(cfg.px == null ? 50 : cfg.px, 0, 100) / 100;
      r.sy = (sh - r.sh) * clamp(cfg.py == null ? 50 : cfg.py, 0, 100) / 100;
    } else if (mode === 'contain' || mode === 'pad') {
      var k = Math.min(W / sw, H / sh);
      if (cfg.noUpscale) k = Math.min(k, 1);
      var dw = Math.max(1, Math.round(sw * k)), dh = Math.max(1, Math.round(sh * k));
      // a box that already matches the proportions is honoured exactly
      if (!(cfg.noUpscale && k === 1)) {
        if (Math.round(W * sh / sw) === H) { dw = W; dh = H; }
        else if (Math.round(H * sw / sh) === W) { dw = W; dh = H; }
      }
      dw = Math.min(dw, W); dh = Math.min(dh, H);
      r.dw = dw; r.dh = dh;
      if (mode === 'contain') { r.outW = dw; r.outH = dh; }
      else { r.dx = Math.floor((W - dw) / 2); r.dy = Math.floor((H - dh) / 2); }
    }
    return r;
  }

  /* ---------------- resampling ---------------- */
  function sinc(x) { if (x === 0) return 1; var p = Math.PI * x; return Math.sin(p) / p; }
  var FILTERS = {
    fast: { support: 1, fn: function (x) { x = Math.abs(x); return x < 1 ? 1 - x : 0; } },
    balanced: { support: 2, fn: function (x) { // Catmull-Rom
      x = Math.abs(x);
      return x < 1 ? (1.5 * x - 2.5) * x * x + 1 : x < 2 ? ((-0.5 * x + 2.5) * x - 4) * x + 2 : 0;
    } },
    high: { support: 3, fn: function (x) { return Math.abs(x) < 3 ? sinc(x) * sinc(x / 3) : 0; } } // Lanczos-3
  };

  /* per-destination-pixel source indices and normalised weights */
  function weights(srcStart, srcLen, dstLen, srcMax, filter) {
    var scale = srcLen / dstLen, blurF = Math.max(1, scale), support = filter.support * blurF;
    var taps = Math.ceil(support * 2) + 1;
    var idx = new Int32Array(dstLen * taps), w = new Float32Array(dstLen * taps);
    for (var i = 0; i < dstLen; i++) {
      var c = srcStart + (i + 0.5) * scale - 0.5;
      var first = Math.ceil(c - support), sum = 0, t, o = i * taps;
      for (t = 0; t < taps; t++) {
        var j = first + t, v = filter.fn((j - c) / blurF);
        idx[o + t] = j < 0 ? 0 : (j > srcMax - 1 ? srcMax - 1 : j);
        w[o + t] = v; sum += v;
      }
      for (t = 0; t < taps; t++) w[o + t] /= sum || 1;
    }
    return { idx: idx, w: w, taps: taps };
  }

  var toLinear = null, toSrgb = null;
  function tables() {
    if (toLinear) return;
    toLinear = new Float32Array(256); toSrgb = new Uint8ClampedArray(4097);
    var i, c;
    for (i = 0; i < 256; i++) {
      c = i / 255;
      toLinear[i] = 255 * (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
    }
    for (i = 0; i <= 4096; i++) {
      c = i / 4096;
      toSrgb[i] = Math.round(255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055));
    }
  }

  /* Separable resample of rect {sx,sy,sw,sh} of img to dw×dh.
     Alpha is premultiplied; 'high' filters in linear light. */
  function resample(img, rect, dw, dh, quality) {
    var w = img.width, h = img.height, src = img.data;
    var sx = rect.sx, sy = rect.sy, sw = rect.sw, sh = rect.sh;
    var out = new Uint8ClampedArray(dw * dh * 4), x, y, t, c;
    // same size on whole pixels: an exact copy, no filtering at all
    if (sw === dw && sh === dh && sx === Math.floor(sx) && sy === Math.floor(sy)) {
      for (y = 0; y < dh; y++) {
        var from = ((sy + y) * w + sx) * 4;
        out.set(src.subarray(from, from + dw * 4), y * dw * 4);
      }
      return { data: out, width: dw, height: dh };
    }
    var filter = FILTERS[quality] || FILTERS.high, linear = quality !== 'fast' && quality !== 'balanced';
    if (linear) tables();
    var hz = weights(sx, sw, dw, w, filter), vt = weights(sy, sh, dh, h, filter);
    // only the source rows under the vertical filter are kept (ring buffer)
    var ring = vt.taps, stride = dw * 4, tmp = new Float32Array(ring * stride), have = new Int32Array(ring).fill(-1);
    function filterRow(sy0, at) {
      var row = sy0 * w * 4;
      for (var x0 = 0; x0 < dw; x0++) {
        var base = x0 * hz.taps, r = 0, g = 0, b = 0, a = 0;
        for (var k = 0; k < hz.taps; k++) {
          var wt = hz.w[base + k];
          if (wt === 0) continue;
          var p = row + hz.idx[base + k] * 4, al = src[p + 3] * wt, pm = al / 255;
          if (linear) { r += toLinear[src[p]] * pm; g += toLinear[src[p + 1]] * pm; b += toLinear[src[p + 2]] * pm; }
          else { r += src[p] * pm; g += src[p + 1] * pm; b += src[p + 2] * pm; }
          a += al;
        }
        var q = at + x0 * 4;
        tmp[q] = r; tmp[q + 1] = g; tmp[q + 2] = b; tmp[q + 3] = a;
      }
    }
    var acc = new Float32Array(stride);
    for (y = 0; y < dh; y++) {
      var vb = y * vt.taps;
      acc.fill(0);
      for (t = 0; t < vt.taps; t++) {
        var vw = vt.w[vb + t];
        if (vw === 0) continue;
        var srow = vt.idx[vb + t], slot = srow % ring, at = slot * stride;
        if (have[slot] !== srow) { filterRow(srow, at); have[slot] = srow; }
        for (x = 0; x < stride; x++) acc[x] += tmp[at + x] * vw;
      }
      for (x = 0; x < dw; x++) {
        var o = (y * dw + x) * 4, alpha = acc[x * 4 + 3];
        var un = alpha > 0.5 ? 255 / alpha : 0;
        for (c = 0; c < 3; c++) {
          var v = acc[x * 4 + c] * un;
          out[o + c] = linear ? toSrgb[v <= 0 ? 0 : v >= 255 ? 4096 : (v * 4096 / 255 + 0.5) | 0] : v;
        }
        out[o + 3] = alpha;
      }
    }
    return { data: out, width: dw, height: dh };
  }

  function parseColor(hex) {
    var m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
    var n = m ? parseInt(m[1], 16) : 0;
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  /* Put the processed content into its output frame: scale it to the
     destination rectangle if needed and fill unused space with the colour. */
  function compose(content, lay, bg, quality) {
    var c = content;
    if (c.width !== lay.dw || c.height !== lay.dh) {
      c = resample(c, { sx: 0, sy: 0, sw: c.width, sh: c.height }, lay.dw, lay.dh, quality);
    }
    if (lay.dx === 0 && lay.dy === 0 && lay.dw === lay.outW && lay.dh === lay.outH) return c;
    var out = new Uint8ClampedArray(lay.outW * lay.outH * 4), rgb = parseColor(bg), i, x, y;
    for (i = 0; i < out.length; i += 4) { out[i] = rgb[0]; out[i + 1] = rgb[1]; out[i + 2] = rgb[2]; out[i + 3] = 255; }
    for (y = 0; y < lay.dh; y++) {
      for (x = 0; x < lay.dw; x++) {
        var s = (y * lay.dw + x) * 4, d = ((y + lay.dy) * lay.outW + x + lay.dx) * 4, a = c.data[s + 3] / 255;
        for (var k = 0; k < 3; k++) out[d + k] = c.data[s + k] * a + out[d + k] * (1 - a);
      }
    }
    return { data: out, width: lay.outW, height: lay.outH };
  }

  /* The same framing at another output size (preview, export scaling). */
  function scaleLayout(lay, outW, outH) {
    var fx = outW / lay.outW, fy = outH / lay.outH;
    var r = { outW: outW, outH: outH, sx: lay.sx, sy: lay.sy, sw: lay.sw, sh: lay.sh,
      dx: Math.round(lay.dx * fx), dy: Math.round(lay.dy * fy) };
    r.dw = Math.max(1, Math.min(outW - r.dx, Math.round(lay.dw * fx)));
    r.dh = Math.max(1, Math.min(outH - r.dy, Math.round(lay.dh * fy)));
    return r;
  }

  /* Size at which to edit: shrinking happens BEFORE editing (effects stay
     crisp at the output size), enlarging AFTER it (never process more pixels
     than exist). */
  function contentSize(lay) {
    if (lay.dw <= lay.sw + 0.5 && lay.dh <= lay.sh + 0.5) return { w: lay.dw, h: lay.dh };
    return { w: Math.max(1, Math.round(lay.sw)), h: Math.max(1, Math.round(lay.sh)) };
  }

  global.PhotoResize = {
    PRESETS: PRESETS, MAX_SIDE: MAX_SIDE, MAX_PIXELS: MAX_PIXELS,
    preset: preset, limitSize: limitSize, layout: layout,
    scaleLayout: scaleLayout, contentSize: contentSize,
    resample: resample, compose: compose
  };
})(typeof window !== 'undefined' ? window : globalThis);
