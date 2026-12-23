/* Prism Photo Editor — retouching and selective editing (v1.4).
   Conventional, deterministic pixel processing. No AI, no network, DOM-free.

   All positions and sizes are stored in ORIGINAL PHOTO pixels, so edits stay
   attached to the picture through crop, rotate, flip and resize.

     original -> heal/clone -> crop/rotate -> enhance -> preset -> adjustments
              -> skin retouching -> selections & gradients -> dodge & burn -> focus blur
              -> output framing */
(function (global) {
  'use strict';

  var ADJUSTMENTS = [
    ['exposure', 'Exposure', -100, 100],
    ['brightness', 'Brightness', -100, 100],
    ['contrast', 'Contrast', -100, 100],
    ['saturation', 'Saturation', -100, 100],
    ['temperature', 'Temperature', -100, 100],
    ['tint', 'Tint', -100, 100],
    ['highlights', 'Highlights', -100, 100],
    ['shadows', 'Shadows', -100, 100],
    ['clarity', 'Clarity', -100, 100],
    ['sharpness', 'Sharpness', 0, 100],
    ['blur', 'Blur', 0, 100]
  ];
  var COLOUR_KEYS = ['exposure', 'brightness', 'contrast', 'saturation', 'temperature', 'tint', 'highlights', 'shadows'];
  var GRADIENT_KEYS = ['exposure', 'brightness', 'contrast', 'saturation', 'temperature', 'highlights', 'shadows', 'clarity'];

  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
  function smooth(t) { t = t < 0 ? 0 : t > 1 ? 1 : t; return t * t * (3 - 2 * t); }

  function empty() { return { ops: [], layers: [], focus: null, db: [], skin: global.PhotoSkin.settings() }; }

  /* Strokes and operations are never changed once committed, so history
     snapshots share them and copy only the containers. */
  function copy(r) {
    return {
      ops: r.ops.slice(),
      db: (r.db || []).slice(),       // dodge & burn strokes
      skin: global.PhotoSkin.copy(r.skin),
      layers: r.layers.map(function (l) {
        var out = {};
        for (var k in l) out[k] = l[k];
        if (l.strokes) out.strokes = l.strokes.slice();
        out.adj = {};
        for (var a in l.adj) out.adj[a] = l.adj[a];
        return out;
      }),
      focus: r.focus ? (function () {
        var f = {};
        for (var k in r.focus) f[k] = r.focus[k];
        f.strokes = r.focus.strokes.slice();
        return f;
      })() : null
    };
  }

  function hasAdjust(layer) {
    for (var k in layer.adj) if (layer.adj[k]) return true;
    return false;
  }
  function layerActive(l) {
    if (!(l.amount > 0) || !hasAdjust(l)) return false;
    return l.type !== 'brush' || l.invert || l.strokes.some(function (s) { return !s.erase; });
  }
  function focusActive(f) {
    if (!f || !(f.strength > 0)) return false;
    // background blur needs to know what the subject is before it blurs anything
    return f.type !== 'background' || f.strokes.some(function (s) { return !s.erase; });
  }
  function isActive(r) {
    return !!r && (r.ops.length > 0 || hasSkin(r) || hasDodgeBurn(r) || r.layers.some(layerActive) || focusActive(r.focus));
  }
  function hasDodgeBurn(r) { return !!(r.db && r.db.length); }
  function hasSkin(r) { return !!global.PhotoSkin && global.PhotoSkin.isActive(r.skin); }
  function hasLocal(r) { return !!r && (hasSkin(r) || hasDodgeBurn(r) || r.layers.some(layerActive) || focusActive(r.focus)); }

  /* ---------------- coordinates ---------------- */
  /* Maps original-photo pixels <-> pixels of the image being processed.
     region = the part of the rotated+cropped photo that the content shows. */
  function transform(srcW, srcH, geometry, ignoreCrop, region, cw, ch) {
    var rot = ((geometry.rotation % 360) + 360) % 360;
    var cos = rot === 0 ? 1 : rot === 180 ? -1 : 0;
    var sin = rot === 90 ? 1 : rot === 270 ? -1 : 0;
    var rw = (rot === 90 || rot === 270) ? srcH : srcW;
    var rh = (rot === 90 || rot === 270) ? srcW : srcH;
    var fx = geometry.flipH ? -1 : 1, fy = geometry.flipV ? -1 : 1;
    var crop = ignoreCrop ? null : geometry.crop;
    var cropX = crop ? Math.round(rw * crop.x) : 0, cropY = crop ? Math.round(rh * crop.y) : 0;
    var cropW = crop ? Math.max(1, Math.round(rw * crop.w)) : rw;
    var cropH = crop ? Math.max(1, Math.round(rh * crop.h)) : rh;
    var rg = region || { sx: 0, sy: 0, sw: cropW, sh: cropH };
    var kx = cw / rg.sw, ky = ch / rg.sh;
    // content = K * (R * F * (src - centre) + rotatedCentre - crop - region)
    var a = cos * fx * kx, c = -sin * fy * kx, b = sin * fx * ky, d = cos * fy * ky;
    var e = (rw / 2 - cropX - rg.sx) * kx - a * srcW / 2 - c * srcH / 2;
    var f = (rh / 2 - cropY - rg.sy) * ky - b * srcW / 2 - d * srcH / 2;
    var det = a * d - b * c;
    return {
      a: a, b: b, c: c, d: d, e: e, f: f, w: cw, h: ch,
      long: Math.max(srcW, srcH), srcW: srcW, srcH: srcH,
      scale: Math.sqrt(Math.abs(det)),
      toContent: function (x, y) { return [a * x + c * y + e, b * x + d * y + f]; },
      toSource: function (x, y) {
        x -= e; y -= f;
        return [(d * x - c * y) / det, (-b * x + a * y) / det];
      }
    };
  }

  /* ---------------- brush coverage ---------------- */
  /* Coverage 0..1 of a round brush dragged along pts, inside its bounding box.
     rx/ry differ only when the output is stretched. */
  function strokeCoverage(pts, rx, ry, hardness, w, h) {
    var i, x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (i = 0; i < pts.length; i++) {
      x0 = Math.min(x0, pts[i][0]); y0 = Math.min(y0, pts[i][1]);
      x1 = Math.max(x1, pts[i][0]); y1 = Math.max(y1, pts[i][1]);
    }
    x0 = Math.max(0, Math.floor(x0 - rx - 1)); y0 = Math.max(0, Math.floor(y0 - ry - 1));
    x1 = Math.min(w, Math.ceil(x1 + rx + 1)); y1 = Math.min(h, Math.ceil(y1 + ry + 1));
    var bw = Math.max(0, x1 - x0), bh = Math.max(0, y1 - y0);
    var data = new Float32Array(bw * bh);
    var k = rx / ry, R = rx;                       // work in an isotropic space
    var hard = clamp(hardness, 0, 1) * R;
    var soft = Math.max(1, R - hard);              // at least 1px of anti-aliasing
    var segs = pts.length > 1 ? pts.length - 1 : 1;
    for (i = 0; i < segs; i++) {
      var ax = pts[i][0], ay = pts[i][1] * k;
      var q = pts[Math.min(i + 1, pts.length - 1)];
      var dx = q[0] - ax, dy = q[1] * k - ay, len2 = dx * dx + dy * dy;
      var sx0 = Math.max(x0, Math.floor(Math.min(ax, q[0]) - rx - 1)), sx1 = Math.min(x1, Math.ceil(Math.max(ax, q[0]) + rx + 1));
      var sy0 = Math.max(y0, Math.floor(Math.min(pts[i][1], q[1]) - ry - 1)), sy1 = Math.min(y1, Math.ceil(Math.max(pts[i][1], q[1]) + ry + 1));
      for (var y = sy0; y < sy1; y++) {
        var py = (y + 0.5) * k - ay;
        for (var x = sx0; x < sx1; x++) {
          var px = x + 0.5 - ax;
          var t = len2 ? clamp((px * dx + py * dy) / len2, 0, 1) : 0;
          var ex = px - t * dx, ey = py - t * dy;
          var dist = Math.sqrt(ex * ex + ey * ey);
          if (dist >= R) continue;
          var v = dist <= R - soft ? 1 : smooth((R - dist) / soft);
          var at = (y - y0) * bw + (x - x0);
          if (v > data[at]) data[at] = v;
        }
      }
    }
    return { x: x0, y: y0, w: bw, h: bh, data: data };
  }

  /* Paint (or erase) one stroke into a full-size mask. */
  function addStroke(mask, stroke, T) {
    var pts = stroke.pts.map(function (p) { return T.toContent(p[0], p[1]); });
    var rx = stroke.r * Math.sqrt(T.a * T.a + T.c * T.c), ry = stroke.r * Math.sqrt(T.b * T.b + T.d * T.d);
    var cov = strokeCoverage(pts, rx, ry, stroke.h, T.w, T.h), s = stroke.s;
    for (var y = 0; y < cov.h; y++) {
      var row = (y + cov.y) * T.w + cov.x;
      for (var x = 0; x < cov.w; x++) {
        var v = cov.data[y * cov.w + x] * s;
        if (!v) continue;
        var i = row + x;
        mask[i] = stroke.erase ? mask[i] * (1 - v) : mask[i] + v * (1 - mask[i]);
      }
    }
    return mask;
  }

  /* 0..1 strength of a shaped area at a point in original-photo pixels.
     linear: 1 on one side of the line fading to 0 on the other;
     radial: 1 inside the ellipse; tilt: 1 inside a band. */
  function shapeValue(s, x, y) {
    var dx = x - s.cx, dy = y - s.cy;
    var cos = Math.cos(s.angle * Math.PI / 180), sin = Math.sin(s.angle * Math.PI / 180);
    var u = dx * cos + dy * sin, v = -dx * sin + dy * cos;
    var soft = clamp(s.feather / 100, 0.02, 1) * s.size;
    var dist;
    if (s.type === 'linear') return 1 - smooth((v + soft / 2) / soft);
    if (s.type === 'tilt') dist = Math.abs(v);
    else dist = Math.sqrt(u * u + (v * v) / Math.pow(s.aspect || 1, 2));
    return 1 - smooth((dist - (s.size - soft)) / soft);
  }

  function shapeMask(mask, shape, T) {
    for (var y = 0; y < T.h; y++) {
      var p = T.toSource(0.5, y + 0.5), q = T.toSource(1.5, y + 0.5);
      var stepX = q[0] - p[0], stepY = q[1] - p[1], sx = p[0], sy = p[1];
      for (var x = 0; x < T.w; x++, sx += stepX, sy += stepY) mask[y * T.w + x] = shapeValue(shape, sx, sy);
    }
    return mask;
  }

  /* Selection mask of a layer (brush, linear or radial), before strength. */
  function layerMask(layer, T) {
    var mask = new Float32Array(T.w * T.h), i;
    if (layer.type === 'brush') layer.strokes.forEach(function (s) { addStroke(mask, s, T); });
    else shapeMask(mask, layer, T);
    if (layer.invert) for (i = 0; i < mask.length; i++) mask[i] = 1 - mask[i];
    return mask;
  }

  /* How strongly each pixel should be blurred by a focus effect. */
  function focusMask(focus, T) {
    var mask = new Float32Array(T.w * T.h), i;
    if (focus.type === 'gaussian' || focus.type === 'background') {
      focus.strokes.forEach(function (s) { addStroke(mask, s, T); });
      if (focus.type === 'background') {
        for (i = 0; i < mask.length; i++) mask[i] = 1 - mask[i];        // paint = keep sharp
      } else if (!focus.strokes.length) {
        for (i = 0; i < mask.length; i++) mask[i] = 1;                  // nothing painted = whole photo
      }
      return mask;
    }
    shapeMask(mask, {
      type: focus.type, cx: focus.cx, cy: focus.cy, size: focus.size, aspect: focus.aspect,
      angle: focus.angle, feather: focus.feather
    }, T);
    for (i = 0; i < mask.length; i++) mask[i] = 1 - mask[i];
    return mask;
  }

  /* ---------------- blur ---------------- */
  function box1(src, dst, w, h, r, stepX, stepY) {
    var lines = stepX === 1 ? h : w, len = stepX === 1 ? w : h;
    var next = stepX === 1 ? w : 1, step = stepX === 1 ? 1 : w;
    var n = 2 * r + 1;
    for (var l = 0; l < lines; l++) {
      var base = l * next, acc = 0, i;
      for (i = -r; i <= r; i++) acc += src[base + clamp(i, 0, len - 1) * step];
      for (i = 0; i < len; i++) {
        dst[base + i * step] = acc / n;
        acc += src[base + Math.min(len - 1, i + r + 1) * step] - src[base + Math.max(0, i - r) * step];
      }
    }
  }
  function blurPlane(plane, w, h, r) {
    var a = new Float32Array(plane), b = new Float32Array(plane.length);
    for (var p = 0; p < 3; p++) { box1(a, b, w, h, r, 1, 0); box1(b, a, w, h, r, 0, 1); }
    return a;
  }

  /* Smooth blur of an RGB image, ignoring pixels in proportion to (1-weight) so
     that a sharp subject does not bleed a halo into its blurred surroundings.
     Large radii work on a reduced copy: far less memory, same look. */
  function blurImage(img, sigma, weight) {
    var w = img.width, h = img.height, d = img.data;
    var k = Math.max(1, Math.floor(sigma / 3));
    var sw = Math.ceil(w / k), sh = Math.ceil(h / k), n = sw * sh;
    var planes = [new Float32Array(n), new Float32Array(n), new Float32Array(n), new Float32Array(n)];
    var x, y, c, i;
    for (y = 0; y < h; y++) {
      var row = ((y / k) | 0) * sw;
      for (x = 0; x < w; x++) {
        i = y * w + x;
        var wt = (weight ? weight[i] + 0.001 : 1) * (d[i * 4 + 3] / 255 + 0.001);
        var j = row + ((x / k) | 0);
        planes[0][j] += d[i * 4] * wt; planes[1][j] += d[i * 4 + 1] * wt; planes[2][j] += d[i * 4 + 2] * wt;
        planes[3][j] += wt;
      }
    }
    var r = Math.max(1, Math.round(sigma / k));
    for (c = 0; c < 4; c++) planes[c] = blurPlane(planes[c], sw, sh, r);
    var out = new Uint8ClampedArray(d.length);
    for (y = 0; y < h; y++) {
      var fy = clamp((y + 0.5) / k - 0.5, 0, sh - 1), y0 = fy | 0, y1 = Math.min(sh - 1, y0 + 1), ty = fy - y0;
      for (x = 0; x < w; x++) {
        var fx = clamp((x + 0.5) / k - 0.5, 0, sw - 1), x0 = fx | 0, x1 = Math.min(sw - 1, x0 + 1), tx = fx - x0;
        var i00 = y0 * sw + x0, i01 = y0 * sw + x1, i10 = y1 * sw + x0, i11 = y1 * sw + x1;
        var w00 = (1 - tx) * (1 - ty), w01 = tx * (1 - ty), w10 = (1 - tx) * ty, w11 = tx * ty;
        var den = planes[3][i00] * w00 + planes[3][i01] * w01 + planes[3][i10] * w10 + planes[3][i11] * w11;
        var o = (y * w + x) * 4;
        for (c = 0; c < 3; c++) {
          var p = planes[c];
          out[o + c] = den > 1e-6 ? (p[i00] * w00 + p[i01] * w01 + p[i10] * w10 + p[i11] * w11) / den : d[o + c];
        }
        out[o + 3] = d[o + 3];
      }
    }
    return { data: out, width: w, height: h };
  }

  /* ---------------- local adjustments ---------------- */
  function bounds(mask, w, h) {
    var x0 = w, y0 = h, x1 = 0, y1 = 0;
    for (var y = 0; y < h; y++) for (var x = 0; x < w; x++) {
      if (mask[y * w + x] > 0.001) {
        if (x < x0) x0 = x; if (x >= x1) x1 = x + 1;
        if (y < y0) y0 = y; if (y >= y1) y1 = y + 1;
      }
    }
    return x1 > x0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
  }
  function crop(img, b) {
    var out = new Uint8ClampedArray(b.w * b.h * 4);
    for (var y = 0; y < b.h; y++) {
      var at = ((y + b.y) * img.width + b.x) * 4;
      out.set(img.data.subarray(at, at + b.w * 4), y * b.w * 4);
    }
    return { data: out, width: b.w, height: b.h };
  }
  function unsharp(img, sigma, amount) {
    var soft = blurImage(img, sigma, null).data, d = img.data;
    for (var i = 0; i < d.length; i += 4) {
      for (var c = 0; c < 3; c++) d[i + c] = d[i + c] + (d[i + c] - soft[i + c]) * amount;
    }
  }

  /* Apply one selection/gradient layer to img in place. */
  function applyLayer(img, layer, mask, T, engine) {
    var b = bounds(mask, img.width, img.height);
    if (!b) return;
    var adj = layer.adj;
    var clarityR = Math.max(1, T.long * 0.012 * T.scale);
    var blurR = (adj.blur || 0) / 100 * T.long * 0.012 * T.scale;
    var margin = Math.ceil(Math.max(adj.clarity ? clarityR * 4 : 0, adj.blur ? blurR * 4 : 0, adj.sharpness ? 4 : 0));
    var x0 = Math.max(0, b.x - margin), y0 = Math.max(0, b.y - margin);
    var box = { x: x0, y: y0, w: Math.min(img.width, b.x + b.w + margin) - x0, h: Math.min(img.height, b.y + b.h + margin) - y0 };
    var part = crop(img, box);
    var params = {};
    COLOUR_KEYS.forEach(function (k) { if (adj[k]) params[k] = adj[k]; });
    var edited = engine.stageAdjust(part, params);
    if (adj.sharpness) unsharp(edited, Math.max(1, T.long * 0.0007 * T.scale), adj.sharpness / 100 * 1.5);
    if (adj.clarity) unsharp(edited, clarityR, adj.clarity / 100 * 0.85);
    if (blurR >= 0.5) edited = blurImage(edited, blurR, null);
    var d = img.data, e = edited.data, amount = layer.amount / 100;
    for (var y = 0; y < box.h; y++) {
      var row = (y + box.y) * img.width + box.x;
      for (var x = 0; x < box.w; x++) {
        var m = mask[row + x] * amount;
        if (m <= 0) continue;
        var o = (row + x) * 4, s = (y * box.w + x) * 4;
        d[o] += (e[s] - d[o]) * m; d[o + 1] += (e[s + 1] - d[o + 1]) * m; d[o + 2] += (e[s + 2] - d[o + 2]) * m;
      }
    }
  }

  /* Progressive blur: sharp -> half strength -> full strength, which looks far
     more natural than cross-fading a sharp and a heavily blurred image. */
  function applyFocus(img, focus, T) {
    var mask = focusMask(focus, T);
    var sigma = focus.strength / 100 * T.long * 0.016 * T.scale;
    if (sigma < 0.4) return;
    var weight = (focus.type === 'gaussian') ? null : mask;
    var half = blurImage(img, sigma * 0.4, weight).data, full = blurImage(img, sigma, weight).data;
    var d = img.data;
    for (var i = 0, o = 0; i < mask.length; i++, o += 4) {
      var m = mask[i];
      if (m <= 0.002) continue;
      for (var c = 0; c < 3; c++) {
        d[o + c] = m < 0.5 ? d[o + c] + (half[o + c] - d[o + c]) * m * 2
          : half[o + c] + (full[o + c] - half[o + c]) * (m - 0.5) * 2;
      }
    }
  }

  /* All selections, gradients and the focus effect. Returns img itself when
     there is nothing to do, otherwise a new buffer (img is left untouched).
     cache (optional object) keeps masks between preview renders. */
  /* source: { guide, key } describe the pixels for skin retouching (optional) */
  function applyLocal(img, retouch, T, engine, cache, source) {
    if (!hasLocal(retouch)) return img;
    var out = { data: new Uint8ClampedArray(img.data), width: img.width, height: img.height };
    var tkey = [T.a, T.b, T.c, T.d, T.e, T.f, T.w, T.h].join(',');
    var used = {};
    if (hasSkin(retouch)) {
      global.PhotoSkin.apply(out, retouch.skin, T,
        { long: T.long * T.scale, guide: source && source.guide, key: source && source.key }, cache, used);
    }
    retouch.layers.forEach(function (layer) {
      if (!layerActive(layer)) return;
      var key = tkey + JSON.stringify([layer.type, layer.invert, layer.strokes, layer.cx, layer.cy, layer.size, layer.angle, layer.feather, layer.aspect]);
      var mask = (cache && cache[key]) || layerMask(layer, T);
      used[key] = mask;
      applyLayer(out, layer, mask, T, engine);
    });
    if (hasDodgeBurn(retouch)) global.PhotoDodgeBurn.apply(out, retouch.db, T, cache, used);
    if (focusActive(retouch.focus)) applyFocus(out, retouch.focus, T);
    if (cache) {
      Object.keys(cache).forEach(function (k) { delete cache[k]; });
      Object.keys(used).forEach(function (k) { cache[k] = used[k]; });
    }
    return out;
  }

  /* ---------------- healing & clone stamp ---------------- */
  /* Long strokes are healed piece by piece so each piece finds its own
     nearby source. */
  function pieces(pts, maxLen) {
    var out = [], cur = [pts[0]], len = 0;
    for (var i = 1; i < pts.length; i++) {
      var a = cur[cur.length - 1], b = pts[i];
      var d = Math.hypot(b[0] - a[0], b[1] - a[1]);
      while (len + d > maxLen && d > 0) {
        var t = (maxLen - len) / d;
        var m = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
        cur.push(m); out.push(cur);
        cur = [m]; a = m; d = Math.hypot(b[0] - a[0], b[1] - a[1]); len = 0;
      }
      cur.push(b); len += d;
    }
    if (cur.length > 1 || !out.length) out.push(cur);
    return out;
  }

  /* The photo rectangle an operation reads and writes. */
  function opBounds(op, W, H) {
    var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    op.pts.forEach(function (p) {
      x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]);
    });
    function rect(ax, ay, bx, by) {
      ax = clamp(Math.floor(ax), 0, W); ay = clamp(Math.floor(ay), 0, H);
      bx = clamp(Math.ceil(bx), 0, W); by = clamp(Math.ceil(by), 0, H);
      return { x: ax, y: ay, w: bx - ax, h: by - ay };
    }
    var r = op.r + 2;
    var write = rect(x0 - r, y0 - r, x1 + r, y1 + r);
    var read;
    if (op.t === 'clone') {
      read = rect(Math.min(x0 - r, x0 - r + op.dx), Math.min(y0 - r, y0 - r + op.dy),
        Math.max(x1 + r, x1 + r + op.dx), Math.max(y1 + r, y1 + r + op.dy));
    } else {
      var reach = Math.ceil(op.r * 5.5) + 8;
      read = rect(x0 - reach, y0 - reach, x1 + reach, y1 + reach);
    }
    return { read: read, write: write };
  }

  function cloneStamp(img, op, ox, oy) {
    var w = img.width, h = img.height, d = img.data;
    var src = new Uint8ClampedArray(d);                 // never sample what we just painted
    var pts = op.pts.map(function (p) { return [p[0] - ox, p[1] - oy]; });
    var cov = strokeCoverage(pts, op.r, op.r, op.h, w, h);
    var dx = Math.round(op.dx), dy = Math.round(op.dy);
    for (var y = 0; y < cov.h; y++) {
      for (var x = 0; x < cov.w; x++) {
        var m = cov.data[y * cov.w + x] * op.s;
        if (!m) continue;
        var px = x + cov.x, py = y + cov.y, qx = px + dx, qy = py + dy;
        if (qx < 0 || qy < 0 || qx >= w || qy >= h) continue;
        var o = (py * w + px) * 4, s = (qy * w + qx) * 4;
        for (var c = 0; c < 4; c++) d[o + c] += (src[s + c] - d[o + c]) * m;
      }
    }
  }

  /* Smoothly continue the known values of a plane into the unknown pixels
     (push-pull pyramid), used to match the patch to its surroundings. */
  function fill(vals, known, w, h) {
    var n = w * h, i, c, holes = false;
    for (i = 0; i < n; i++) if (!known[i]) { holes = true; break; }
    if (!holes || (w <= 1 && h <= 1)) return;
    var sw = (w + 1) >> 1, sh = (h + 1) >> 1;
    var sv = new Float32Array(sw * sh * 3), sk = new Float32Array(sw * sh);
    for (var y = 0; y < h; y++) for (var x = 0; x < w; x++) {
      i = y * w + x;
      if (!known[i]) continue;
      var j = (y >> 1) * sw + (x >> 1);
      sk[j] += known[i];
      for (c = 0; c < 3; c++) sv[j * 3 + c] += vals[i * 3 + c] * known[i];
    }
    for (i = 0; i < sw * sh; i++) if (sk[i]) { for (c = 0; c < 3; c++) sv[i * 3 + c] /= sk[i]; sk[i] = 1; }
    fill(sv, sk, sw, sh);
    for (y = 0; y < h; y++) for (x = 0; x < w; x++) {
      i = y * w + x;
      if (known[i]) continue;
      var fx = clamp(x / 2 - 0.25, 0, sw - 1), fy = clamp(y / 2 - 0.25, 0, sh - 1);
      var x0 = fx | 0, y0 = fy | 0, x1 = Math.min(sw - 1, x0 + 1), y1 = Math.min(sh - 1, y0 + 1), tx = fx - x0, ty = fy - y0;
      for (c = 0; c < 3; c++) {
        vals[i * 3 + c] = (sv[(y0 * sw + x0) * 3 + c] * (1 - tx) + sv[(y0 * sw + x1) * 3 + c] * tx) * (1 - ty) +
          (sv[(y1 * sw + x0) * 3 + c] * (1 - tx) + sv[(y1 * sw + x1) * 3 + c] * tx) * ty;
      }
    }
  }

  /* Heal: borrow texture from the nearby patch whose surroundings match best,
     then shift its colour so the edge meets the destination seamlessly. */
  function healPiece(img, pts, r, hardness, strength) {
    var w = img.width, h = img.height, d = img.data;
    var cov = strokeCoverage(pts, r, r, 1, w, h);
    var ring = strokeCoverage(pts, r + Math.max(3, r * 0.45), r + Math.max(3, r * 0.45), 1, w, h);
    var area = [], edge = [], x, y, i, j;
    for (y = 0; y < ring.h; y++) for (x = 0; x < ring.w; x++) {
      if (!ring.data[y * ring.w + x]) continue;
      var px = x + ring.x, py = y + ring.y;
      var cx = px - cov.x, cy = py - cov.y;
      var inside = cx >= 0 && cy >= 0 && cx < cov.w && cy < cov.h && cov.data[cy * cov.w + cx] > 0;
      (inside ? area : edge).push(py * w + px);
    }
    if (!area.length || !edge.length) return false;
    var inMask = new Uint8Array(w * h);
    for (i = 0; i < area.length; i++) inMask[area[i]] = 1;
    var stepE = Math.max(1, Math.floor(edge.length / 240)), stepA = Math.max(1, Math.floor(area.length / 240));
    var best = null, bestScore = Infinity;
    function luma(q) { return 0.299 * d[q] + 0.587 * d[q + 1] + 0.114 * d[q + 2]; }
    function spread(list, step, ox, oy) {
      var vals = [];
      for (var i = 0; i < list.length; i += step) {
        var x = list[i] % w + ox, y = (list[i] / w | 0) + oy;
        if (x >= 0 && y >= 0 && x < w && y < h) vals.push(luma((y * w + x) * 4));
      }
      vals.sort(function (a, b) { return a - b; });
      var trim = Math.floor(vals.length * 0.06), n = 0, sum = 0, sq = 0;
      for (i = trim; i < vals.length - trim; i++) { n++; sum += vals[i]; sq += vals[i] * vals[i]; }
      return n ? Math.max(0, sq / n - (sum / n) * (sum / n)) : 0;
    }
    var around = spread(edge, stepE, 0, 0);
    function consider(ox, oy) {
      var i, j, count = 0, score = 0, mean = [0, 0, 0], diffs = [];
      var dist = Math.sqrt(ox * ox + oy * oy);
      if (dist < r * 1.2 || dist > r * 4) return;
      for (i = 0; i < area.length; i += stepA) {
        var ax = area[i] % w + ox, ay = (area[i] / w | 0) + oy;
        if (ax < 0 || ay < 0 || ax >= w || ay >= h || inMask[ay * w + ax]) return;
      }
      for (i = 0; i < edge.length; i += stepE) {
        var ex = edge[i] % w + ox, ey = (edge[i] / w | 0) + oy;
        if (ex < 0 || ey < 0 || ex >= w || ey >= h || inMask[ey * w + ex]) continue;
        var a = edge[i] * 4, b = (ey * w + ex) * 4;
        var diff = [d[a] - d[b], d[a + 1] - d[b + 1], d[a + 2] - d[b + 2]];
        diffs.push(diff);
        for (j = 0; j < 3; j++) mean[j] += diff[j];
        count++;
      }
      if (count < 4) return;
      // texture and edge mismatch matter most; a constant colour offset is mostly
      // corrected later. Capped so a few stray details on the rim cannot decide it.
      for (i = 0; i < diffs.length; i++) for (j = 0; j < 3; j++) { var v = diffs[i][j] - mean[j] / count; score += Math.min(v * v, 3600); }
      score /= count;
      for (j = 0; j < 3; j++) score += Math.pow(mean[j] / count, 2) * 0.5;
      score *= 1 + dist / r * 0.04;                 // prefer nearby when equal
      if (score >= bestScore) return;
      // the inside of the patch must be as calm as the surroundings being healed
      score += Math.max(0, spread(area, stepA, ox, oy) - around) * 2;
      if (score < bestScore) { bestScore = score; best = [ox, oy]; }
    }
    var grid = Math.max(1, Math.round(r / 5)), reach = Math.floor(r * 4 / grid) * grid;
    for (var gy = -reach; gy <= reach; gy += grid) for (var gx = -reach; gx <= reach; gx += grid) consider(gx, gy);
    if (best) {                                     // line edges up to the pixel
      var c0 = best.slice(), half = Math.ceil(grid / 2);
      for (gy = -half; gy <= half; gy++) for (gx = -half; gx <= half; gx++) consider(c0[0] + gx, c0[1] + gy);
    }
    /* A copy is only trustworthy when the source matches the surroundings closely.
       Otherwise (busy or one-of-a-kind surroundings) copying would drag foreign
       objects into the patch: blend the surrounding colours instead and borrow
       nothing but fine grain from the source. */
    var off = best || [0, 0], copy = false, grain = 0, pairs = 0;
    for (i = 0; i < edge.length; i++) {
      var g = edge[i];
      if (g % w < w - 1 && !inMask[g + 1]) { grain += Math.abs(luma(g * 4) - luma(g * 4 + 4)); pairs++; }
    }
    grain = pairs ? grain / pairs : 0;
    if (best) {
      var res = [], k2;
      for (i = 0; i < edge.length; i += stepE) {
        var rx = edge[i] % w + off[0], ry = (edge[i] / w | 0) + off[1];
        if (rx >= 0 && ry >= 0 && rx < w && ry < h && !inMask[ry * w + rx]) res.push(luma(edge[i] * 4) - luma((ry * w + rx) * 4));
      }
      res.sort(function (a, b) { return a - b; });
      var centre = res[res.length >> 1], miss = 0, keep = Math.ceil(res.length * 0.95);
      res = res.map(function (v) { return (v - centre) * (v - centre); }).sort(function (a, b) { return a - b; });
      for (k2 = 0; k2 < keep; k2++) miss += res[k2];
      copy = Math.sqrt(miss / keep) < Math.max(5, grain * 1.8) && spread(area, stepA, off[0], off[1]) <= around * 1.5 + 60;
    }
    // the colour correction spans the area plus its ring
    var vals = new Float32Array(ring.w * ring.h * 3), known = new Float32Array(ring.w * ring.h);
    // rim pixels that differ wildly (a nearby edge or object) must not tint the fill
    var limit = [], mid = [];
    for (j = 0; j < 3; j++) {
      var list = [];
      for (i = 0; i < edge.length; i++) {
        var ux = clamp(edge[i] % w + off[0], 0, w - 1), uy = clamp((edge[i] / w | 0) + off[1], 0, h - 1);
        list.push(copy ? d[edge[i] * 4 + j] - d[(uy * w + ux) * 4 + j] : d[edge[i] * 4 + j]);
      }
      var sorted = list.slice().sort(function (a, b) { return a - b; });
      mid[j] = sorted[sorted.length >> 1];
      var dev = list.map(function (v) { return Math.abs(v - mid[j]); }).sort(function (a, b) { return a - b; });
      limit[j] = Math.max(14, dev[dev.length >> 1] * 3);
    }
    for (i = 0; i < edge.length; i++) {
      var lx = edge[i] % w - ring.x, ly = (edge[i] / w | 0) - ring.y, li = ly * ring.w + lx;
      var qx = clamp(edge[i] % w + off[0], 0, w - 1), qy = clamp((edge[i] / w | 0) + off[1], 0, h - 1);
      var p = edge[i] * 4, q = (qy * w + qx) * 4;
      var odd = false;
      for (j = 0; j < 3; j++) {
        vals[li * 3 + j] = copy ? d[p + j] - d[q + j] : d[p + j];
        if (Math.abs(vals[li * 3 + j] - mid[j]) > limit[j]) odd = true;
      }
      if (!odd) known[li] = 1;
    }
    fill(vals, known, ring.w, ring.h);
    var low = null, box = null;
    if (!copy) {
      // relax the interpolated colours so that no blocks remain
      for (var pass = 0; pass < 40; pass++) {
        for (i = 0; i < area.length; i++) {
          var rl = ((area[i] / w | 0) - ring.y) * ring.w + area[i] % w - ring.x;
          var cxl = rl % ring.w, cyl = rl / ring.w | 0;
          if (cxl < 1 || cyl < 1 || cxl >= ring.w - 1 || cyl >= ring.h - 1) continue;
          for (j = 0; j < 3; j++) {
            var vk = rl * 3 + j;
            vals[vk] = (vals[vk - 3] + vals[vk + 3] + vals[vk - ring.w * 3] + vals[vk + ring.w * 3]) / 4;
          }
        }
      }
      if (best) {
        var bx = clamp(ring.x + off[0], 0, w - 1), by = clamp(ring.y + off[1], 0, h - 1);
        box = { x: bx, y: by, w: Math.min(w - bx, ring.w), h: Math.min(h - by, ring.h) };
        low = blurImage(crop(img, box), clamp(r * 0.05, 1, 2.5), null).data;
      }
    }
    var limitGrain = Math.min(6, grain * 1.2 + 1);
    var weight = strokeCoverage(pts, r, r, hardness, w, h), result = [];
    for (i = 0; i < area.length; i++) {
      var X = area[i] % w, Y = area[i] / w | 0;
      var wx = X - weight.x, wy = Y - weight.y;
      var m = (wx >= 0 && wy >= 0 && wx < weight.w && wy < weight.h ? weight.data[wy * weight.w + wx] : 0) * strength;
      if (!m) continue;
      var vi = ((Y - ring.y) * ring.w + (X - ring.x)) * 3;
      var sx = X + off[0], sy = Y + off[1];
      var sp = best && sx >= 0 && sy >= 0 && sx < w && sy < h ? (sy * w + sx) * 4 : -1;
      var lp = !copy && sp >= 0 && sx >= box.x && sy >= box.y && sx < box.x + box.w && sy < box.y + box.h ? ((sy - box.y) * box.w + sx - box.x) * 4 : -1;
      var rgb = [area[i] * 4, m];
      for (j = 0; j < 3; j++) {
        var from = copy && sp >= 0 ? d[sp + j] : lp >= 0 ? clamp(d[sp + j] - low[lp + j], -limitGrain, limitGrain) : 0;
        rgb.push(clamp(from + vals[vi + j], 0, 255));
      }
      result.push(rgb);
    }
    for (i = 0; i < result.length; i++) {
      var e = result[i];
      for (j = 0; j < 3; j++) d[e[0] + j] += (e[2 + j] - d[e[0] + j]) * e[1];
    }
    return true;
  }

  /* Run one operation on img, which shows the photo from (ox, oy). */
  function applyOp(img, op, ox, oy) {
    if (op.t === 'clone') { cloneStamp(img, op, ox, oy); return; }
    var pts = op.pts.map(function (p) { return [p[0] - ox, p[1] - oy]; });
    pieces(pts, Math.max(4, op.r * 3)).forEach(function (piece) {
      healPiece(img, piece, op.r, op.h, op.s);
    });
  }

  global.PhotoRetouch = {
    ADJUSTMENTS: ADJUSTMENTS, GRADIENT_KEYS: GRADIENT_KEYS,
    empty: empty, copy: copy, isActive: isActive, hasLocal: hasLocal,
    layerActive: layerActive, focusActive: focusActive,
    transform: transform, strokeCoverage: strokeCoverage, addStroke: addStroke,
    shapeValue: shapeValue, layerMask: layerMask, focusMask: focusMask,
    blurImage: blurImage, applyLocal: applyLocal, opBounds: opBounds, applyOp: applyOp
  };
})(typeof window !== 'undefined' ? window : globalThis);
