/* Prism Photo Editor — Retouch panel, on-photo overlay and pointer handling
   (v1.4). UI only: the pixel work lives in retouch.js and app.js. */
(function (global) {
  'use strict';

  var TOOLS = {
    heal: { name: 'Healing brush', hint: 'Paint over a blemish, dust spot or small mark. It is rebuilt from similar pixels nearby. Use a brush just larger than the flaw. Not for large or complex objects.' },
    clone: { name: 'Clone stamp', hint: 'Tap “Set source” (or Alt-click) on the pixels to copy, then paint where they should go.' },
    select: { name: 'Selective brush', hint: 'Paint the area to change (shown in red), then move the sliders. Only the painted area changes, and you can keep refining it.' },
    gradient: { name: 'Gradients', hint: 'Add a linear or radial gradient. Drag the photo to move it; drag the round handles to resize or rotate.' },
    focus: { name: 'Focus & blur', hint: 'Pick an effect. It previews straight away; press Done to keep it or Cancel to go back.' },
    dodge: { name: 'Dodge', hint: 'Paint to lighten. Range chooses which tones respond most. Lower the flow to build the effect up gradually.' },
    burn: { name: 'Burn', hint: 'Paint to darken. Range chooses which tones respond most. Lower the flow to build the effect up gradually.' },
    skin: { name: 'Skin retouch', hint: 'Paint over skin to even its tone and soften blemishes while keeping texture. Use Erase to keep eyes, brows, lips and hair untouched.' }
  };
  var FOCUS = {
    gaussian: { name: 'Gaussian', hint: 'Blurs the whole photo. Paint on the photo to blur only those areas.' },
    background: { name: 'Background', hint: 'Paint over your subject to keep it sharp. Everything you have not painted is blurred. (There is no automatic subject detection.)' },
    radial: { name: 'Radial focus', hint: 'Sharp inside the ellipse, blurred outside. Drag to move; use the handles to resize and rotate.' },
    linear: { name: 'Linear focus', hint: 'Sharp on one side of the line, increasingly blurred on the other.' },
    tilt: { name: 'Tilt-shift', hint: 'A sharp band with blur above and below, for a miniature look.' }
  };
  var PAINT_DEFAULTS = { heal: [15, 50, 100], clone: [30, 50, 100], select: [50, 40, 100], focus: [60, 30, 100] };
  var SIZE_MAX = { heal: 60, clone: 100, select: 150, focus: 150 };

  function init(app) {
    var RT = global.PhotoRetouch;
    var $ = app.$, state = app.state;
    var overlay = $('toolOverlay'), chip = $('toolChip');
    var ctx = overlay.getContext('2d');

    var tool = null, session = null, sel = { brush: null, linear: null, radial: null };
    var brushes = {};
    var RANGE_NAMES = { shadows: 'Shadows', midtones: 'Midtones', highlights: 'Highlights' };
    function isTone(name) { return name === 'dodge' || name === 'burn'; }
    var picked = null, sizing = false, sizingTimer = 0;   // listed stroke being shown; brush size preview
    Object.keys(PAINT_DEFAULTS).forEach(function (k) {
      brushes[k] = { size: PAINT_DEFAULTS[k][0], hardness: PAINT_DEFAULTS[k][1], strength: PAINT_DEFAULTS[k][2] };
    });
    // hardness is the inverse of the Softness slider
    ['dodge', 'burn'].forEach(function (k) {
      brushes[k] = { size: 60, hardness: 20, exposure: 50, flow: 50, range: 'midtones' };
    });
    brushes.skin = { size: 60, hardness: 30, intensity: 100 };
    var penPressure = true, before = false;
    var SKIN_SLIDERS = [['tone', 'Tone smoothing'], ['texture', 'Texture refinement'], ['blemish', 'Blemish reduction'],
      ['preserve', 'Texture preservation'], ['strength', 'Strength']];
    var paintMode = 'add', adjusting = false;
    // the tint would hide the very effect being tuned, so only selections start with it
    var showMask = { select: true, gradient: false, focus: false };
    var cloneSource = null, cloneOffset = null, picking = false, aligned = true;
    var hover = null, drag = null, maskImage = null, uid = 0;

    function newId(p) { return p + Date.now().toString(36) + (uid++); }
    function retouch() { return state.retouch; }
    function long() { var d = app.sourceSize(); return Math.max(d.w, d.h); }

    /* Run a change as one undo step. */
    function edit(fn) {
      app.pushHistory();
      fn();
      app.afterEdit();
    }

    function layers(type) { return retouch().layers.filter(function (l) { return l.type === type; }); }
    function currentLayer(type) {
      var list = layers(type);
      for (var i = 0; i < list.length; i++) if (list[i].id === sel[type]) return list[i];
      return list.length ? list[list.length - 1] : null;
    }
    function gradientLayer() {
      var list = retouch().layers.filter(function (l) { return l.type !== 'brush'; });
      for (var i = 0; i < list.length; i++) if (list[i].id === sel.gradient) return list[i];
      return list.length ? list[list.length - 1] : null;
    }
    function activeLayer() { return tool === 'gradient' ? gradientLayer() : (tool === 'select' ? currentLayer('brush') : null); }
    function makeLayer(type, extra) {
      var l = { id: newId('L'), type: type, invert: false, amount: 100, strokes: [], adj: {} };
      for (var k in extra) l[k] = extra[k];
      return l;
    }

    /* ---------------- coordinates ---------------- */
    function frame() { return app.frame(); }
    /* where the photo sits in the picture (a frame may surround it) */
    function photoBox() { return app.placement(); }
    function cssScale() { return overlay.clientWidth / photoBox().W; }
    /* original-photo point -> CSS pixels inside the overlay */
    function toView(x, y) {
      var f = frame(), L = f.layout, p = f.T.toContent(x, y);
      var k = cssScale(), P = photoBox();
      return [((L.dx + p[0] * L.dw / f.T.w - P.sx) * P.k + P.x) * k, ((L.dy + p[1] * L.dh / f.T.h - P.sy) * P.k + P.y) * k];
    }
    /* screen (client) point -> original-photo point */
    function toPhoto(clientX, clientY) {
      var f = frame(), L = f.layout, r = overlay.getBoundingClientRect();
      var P = photoBox(), k = P.W / (r.width || 1);
      var x = ((clientX - r.left) * k - P.x) / P.k + P.sx, y = ((clientY - r.top) * k - P.y) / P.k + P.sy;
      return f.T.toSource((x - L.dx) * f.T.w / L.dw, (y - L.dy) * f.T.h / L.dh);
    }
    function viewScale() {
      var f = frame();
      return f.T.scale * (f.layout.dw / f.T.w) * photoBox().k * cssScale();
    }
    function round(p) { return [Math.round(p[0] * 10) / 10, Math.round(p[1] * 10) / 10]; }
    /* angle as seen on screen <-> angle in the photo (rotation / flips) */
    function screenAngle(a) {
      var T = frame().T, c = Math.cos(a * Math.PI / 180), s = Math.sin(a * Math.PI / 180);
      var d = Math.atan2(T.b * c + T.d * s, T.a * c + T.c * s) * 180 / Math.PI;
      return Math.round(d);
    }
    function photoAngle(a) {
      var T = frame().T, c = Math.cos(a * Math.PI / 180), s = Math.sin(a * Math.PI / 180);
      var det = T.a * T.d - T.b * T.c;
      return Math.atan2((-T.b * c + T.a * s) / det, (T.d * c - T.c * s) / det) * 180 / Math.PI;
    }

    /* ---------------- shapes (gradients + focus) ---------------- */
    function shape() {
      if (tool === 'gradient') return gradientLayer();
      var f = retouch().focus;
      if (tool === 'focus' && f && (f.type === 'radial' || f.type === 'linear' || f.type === 'tilt')) return f;
      return null;
    }
    function defaultShape(extra) {
      var T = frame().T;
      var c = T.toSource(T.w / 2, T.h / 2);
      var s = { cx: c[0], cy: c[1], angle: photoAngle(0), aspect: 1, size: Math.min(T.w, T.h) / T.scale * 0.35, feather: 60 };
      for (var k in extra) s[k] = extra[k];
      return s;
    }
    /* Changing a focus effect replaces the object, so history copies stay intact. */
    function focusType(type) {
      if (!need()) return;
      var old = retouch().focus;
      edit(function () {
        if (!type) { retouch().focus = null; return; }
        var extra = { type: type, strength: old ? old.strength : 50, strokes: [] };
        if (type === 'tilt') extra.size = Math.min(frame().T.w, frame().T.h) / frame().T.scale * 0.18;
        if (type === 'linear') extra.size = Math.min(frame().T.w, frame().T.h) / frame().T.scale * 0.5;
        retouch().focus = defaultShape(extra);
      });
      paintMode = 'add';
    }

    /* ---------------- tool activation ---------------- */
    function need() {
      if (state.image) return true;
      app.toast('Open a photo first — or load the sample.');
      return false;
    }
    function activate(name) {
      if (!need()) return;
      cancelDrag();
      if (name === tool) return;
      app.prepareTool();
      tool = name;
      picked = null;
      setBefore(false);
      picking = name === 'clone' && !cloneSource;
      session = { retouch: RT.copy(retouch()) };
      paintMode = 'add';
      sync();
    }
    function done() {
      cancelDrag();
      tool = null; session = null; picking = false; hover = null; picked = null; sizing = false;
      setBefore(false);
      sync();
    }
    function cancel() {
      cancelDrag();
      if (session && JSON.stringify(session.retouch) !== JSON.stringify(retouch())) {
        var back = session.retouch;
        edit(function () { state.retouch = RT.copy(back); });
        app.toast('Changes from this tool cancelled (Undo brings them back)');
      }
      done();
    }

    /* ---------------- pointer handling ---------------- */
    var pointers = {};
    function paintBrush() {
      if (tool === 'heal' || tool === 'clone' || tool === 'select' || tool === 'skin' || isTone(tool)) return brushes[tool];
      var f = retouch().focus;
      if (tool === 'focus' && f && (f.type === 'gaussian' || f.type === 'background')) return brushes.focus;
      return null;
    }
    function brushRadius(b) { return Math.max(1, Math.round(long() * b.size / 1000 * 10) / 10); }

    function handles() {
      var s = shape();
      if (!s) return [];
      var c = Math.cos(s.angle * Math.PI / 180), n = Math.sin(s.angle * Math.PI / 180);
      var vs = viewScale(), rot = 64 / vs;
      var list = [{ kind: 'move', p: [s.cx, s.cy] }];
      if (s.type === 'radial') {
        list.push({ kind: 'width', p: [s.cx + c * s.size, s.cy + n * s.size] });
        list.push({ kind: 'height', p: [s.cx - n * s.size * s.aspect, s.cy + c * s.size * s.aspect] });
        list.push({ kind: 'rotate', p: [s.cx - c * (s.size + rot * 0.6), s.cy - n * (s.size + rot * 0.6)] });
      } else {
        var reach = s.type === 'linear' ? s.size / 2 : s.size;
        list.push({ kind: 'size', p: [s.cx - n * reach, s.cy + c * reach] });
        list.push({ kind: 'rotate', p: [s.cx + c * rot, s.cy + n * rot] });
      }
      // keep every handle reachable, even when the shape extends past the photo
      var W = overlay.clientWidth, H = overlay.clientHeight;
      return list.map(function (h) {
        var v = toView(h.p[0], h.p[1]);
        h.view = [Math.max(14, Math.min(W - 14, v[0])), Math.max(14, Math.min(H - 14, v[1]))];
        return h;
      });
    }

    overlay.addEventListener('pointerdown', function (e) {
      if (!tool || !frame() || (e.pointerType === 'mouse' && e.button !== 0)) return;
      pointers[e.pointerId] = true;
      // a second finger means "pinch", so the unfinished stroke is thrown away
      if (Object.keys(pointers).length > 1) { cancelDrag(); return; }
      e.preventDefault();
      app.compareOff();
      sizing = false; picked = null;
      setBefore(false);
      var p = toPhoto(e.clientX, e.clientY), b = paintBrush();
      hover = p;
      if (tool === 'clone' && (picking || e.altKey || !cloneSource)) {
        cloneSource = round(p); cloneOffset = null; picking = false;
        syncPanel(); draw();
        app.toast('Source set — now paint where the copy should go');
        return;
      }
      if (tool === 'skin') {
        drag = { kind: 'skin', id: e.pointerId, stroke: { id: newId('K'), tool: 'skin', pts: [point(p, e)], r: brushRadius(b),
          h: b.hardness / 100, s: b.intensity / 100, erase: paintMode === 'erase' } };
        app.requestRender();
      } else if (isTone(tool)) {
        var live = { id: newId('D'), tool: tool, range: b.range, pts: [point(p, e)], r: brushRadius(b),
          h: b.hardness / 100, e: b.exposure / 100, f: b.flow / 100 };
        drag = { kind: 'tone', id: e.pointerId, stroke: live };
        app.requestRender();
      } else if (b) {
        var stroke = { pts: [round(p)], r: brushRadius(b), h: b.hardness / 100, s: b.strength / 100 };
        if (tool === 'clone') {
          var off = (aligned && cloneOffset) ? cloneOffset : [cloneSource[0] - stroke.pts[0][0], cloneSource[1] - stroke.pts[0][1]];
          stroke.dx = Math.round(off[0]); stroke.dy = Math.round(off[1]);
        }
        if (tool === 'select' || tool === 'focus') stroke.erase = paintMode === 'erase';
        drag = { kind: 'stroke', id: e.pointerId, stroke: stroke };
      } else {
        var s = shape();
        if (!s) return;
        var r = overlay.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
        var hit = 'move', best = 24;
        handles().forEach(function (h) {
          var d = Math.hypot(h.view[0] - x, h.view[1] - y);
          if (d < best) { best = d; hit = h.kind; }
        });
        var start = {};
        for (var k in s) start[k] = s[k];
        drag = { kind: 'shape', id: e.pointerId, handle: hit, start: start, from: p, before: app.snapshot(), moved: false };
      }
      try { overlay.setPointerCapture(e.pointerId); } catch (err) { /* synthetic events */ }
      draw();
    });

    overlay.addEventListener('pointermove', function (e) {
      if (!tool || !frame()) return;
      if (e.pointerType !== 'touch') hover = toPhoto(e.clientX, e.clientY);
      if (drag && drag.id === e.pointerId) {
        var p = toPhoto(e.clientX, e.clientY);
        hover = p;
        if (drag.kind === 'stroke') {
          var pts = drag.stroke.pts, last = pts[pts.length - 1];
          if (Math.hypot(p[0] - last[0], p[1] - last[1]) >= Math.max(0.5, drag.stroke.r * 0.18)) pts.push(round(p));
        } else if (drag.kind === 'tone' || drag.kind === 'skin') {
          var line = drag.stroke.pts, end = line[line.length - 1];
          if (Math.hypot(p[0] - end[0], p[1] - end[1]) >= Math.max(0.5, drag.stroke.r * 0.18)) {
            line.push(point(p, e));
            app.requestRender();                 // the effect shows while painting
          }
        } else moveShape(p);
      }
      drawSoon();
    });

    /* Only a pen reports pressure worth using: a mouse is always 0.5 and finger
       values differ wildly between devices. Everything else paints at full flow. */
    function point(p, e) {
      var q = round(p);
      if (penPressure && e.pointerType === 'pen' && e.pressure > 0) q.push(Math.round(Math.max(0.05, Math.min(1, e.pressure)) * 100) / 100);
      return q;
    }

    function moveShape(p) {
      var s = shape(), a = drag.start;
      if (!s) return;
      var dx = p[0] - a.cx, dy = p[1] - a.cy;
      var c = Math.cos(a.angle * Math.PI / 180), n = Math.sin(a.angle * Math.PI / 180);
      var u = dx * c + dy * n, v = -dx * n + dy * c;
      var min = long() * 0.01, max = long() * 1.5;
      function lim(x) { return Math.max(min, Math.min(max, x)); }
      if (drag.handle === 'move') {
        s.cx = a.cx + p[0] - drag.from[0]; s.cy = a.cy + p[1] - drag.from[1];
      } else if (drag.handle === 'size') {
        s.size = lim(Math.abs(v) * (a.type === 'linear' ? 2 : 1));
      } else if (drag.handle === 'width') {
        s.size = lim(Math.abs(u)); s.aspect = Math.max(0.1, Math.min(10, a.size * a.aspect / s.size));
      } else if (drag.handle === 'height') {
        s.aspect = Math.max(0.1, Math.min(10, Math.abs(v) / a.size));
      } else if (drag.handle === 'rotate') {
        s.angle = Math.atan2(dy, dx) * 180 / Math.PI + (a.type === 'radial' ? 180 : 0);
      }
      drag.moved = true;
      app.syncSliders();
      app.requestRender();
    }

    function commitStroke(stroke) {
      var r = retouch();
      if (tool === 'heal' || tool === 'clone') {
        stroke.id = newId('S'); stroke.t = tool;
        if (tool === 'clone' && aligned) cloneOffset = [stroke.dx, stroke.dy];
        edit(function () { r.ops.push(stroke); });
      } else if (tool === 'select') {
        if (stroke.erase && !currentLayer('brush')) return;
        edit(function () {
          var l = currentLayer('brush');
          if (!l) { l = makeLayer('brush'); r.layers.push(l); }
          sel.brush = l.id;
          l.strokes = l.strokes.concat([stroke]);
        });
      } else if (tool === 'focus' && r.focus) {
        edit(function () { r.focus.strokes = r.focus.strokes.concat([stroke]); });
      }
    }

    function release(e) {
      delete pointers[e.pointerId];
      if (!drag || drag.id !== e.pointerId) return;
      var d = drag;
      drag = null;
      if (e.type === 'pointercancel') { restore(d); return; }
      if (d.kind === 'stroke') commitStroke(d.stroke);
      else if (d.kind === 'tone') edit(function () { retouch().db = retouch().db.concat([d.stroke]); });
      else if (d.kind === 'skin') {
        // erasing where nothing is painted changes nothing
        if (!d.stroke.erase || retouch().skin.strokes.length) edit(function () { retouch().skin.strokes = retouch().skin.strokes.concat([d.stroke]); });
        else app.requestRender();
      }
      else if (d.moved) { app.recordHistory(d.before); app.afterEdit(); }
      if (e.pointerType === 'touch') hover = null;
      draw();
    }
    function restore(d) {
      if (d.kind === 'tone' || d.kind === 'skin') app.requestRender();    // take the unfinished stroke off the photo
      if (d.kind === 'shape' && d.moved) {
        var s = shape();
        if (s) for (var k in d.start) s[k] = d.start[k];
        app.afterEdit();
      }
      draw();
    }
    function cancelDrag() {
      if (!drag) return false;
      var d = drag;
      drag = null;
      restore(d);
      return true;
    }
    window.addEventListener('pointerup', release);
    window.addEventListener('pointercancel', release);
    overlay.addEventListener('pointerleave', function (e) {
      if (!drag && e.pointerType !== 'touch') { hover = null; draw(); }
    });

    /* ---------------- overlay drawing ---------------- */
    function place() {
      var c = app.editCanvas;
      var on = !!tool && !!state.image && !!frame();
      overlay.hidden = !on;
      chip.hidden = !on;
      if (!on) return false;
      var w = c.clientWidth || c.width, h = c.clientHeight || c.height;
      overlay.style.left = c.offsetLeft + 'px'; overlay.style.top = c.offsetTop + 'px';
      overlay.style.width = w + 'px'; overlay.style.height = h + 'px';
      var k = Math.min(window.devicePixelRatio || 1, 2, 2048 / Math.max(w, h));
      var bw = Math.max(1, Math.round(w * k)), bh = Math.max(1, Math.round(h * k));
      if (overlay.width !== bw || overlay.height !== bh) { overlay.width = bw; overlay.height = bh; }
      return true;
    }

    /* A small red (selection) or blue (blur) picture of the current mask. */
    function drawMask() {
      var layer = activeLayer(), focus = tool === 'focus' ? retouch().focus : null;
      var skin = tool === 'skin' ? retouch().skin : null;
      var stroke = drag && ((drag.kind === 'stroke' && (tool === 'select' || tool === 'focus')) || drag.kind === 'skin') ? drag.stroke : null;
      if (state.holdOriginal || !(tool === 'select' || tool === 'gradient' || tool === 'focus' || skin)) return;
      // a stroke in progress is always visible
      if (!stroke && (!showMask[tool] || adjusting)) return;
      if (!layer && !focus && !stroke && !(skin && skin.strokes.length)) return;
      var f = frame(), k = Math.min(1, 360 / Math.max(f.T.w, f.T.h));
      var mw = Math.max(1, Math.round(f.T.w * k)), mh = Math.max(1, Math.round(f.T.h * k));
      var T = app.transformAt(mw, mh);
      var key = JSON.stringify([tool, layer, focus, skin && skin.strokes.map(function (s) { return s.id; }), mw, mh, T.a, T.b, T.c, T.d, T.e, T.f]);
      if (!maskImage || maskImage.key !== key) {
        var m = skin ? global.PhotoSkin.mask(skin.strokes, T) : focus ? RT.focusMask(focus, T) : (layer ? RT.layerMask(layer, T) : new Float32Array(mw * mh));
        maskImage = { key: key, mask: m, canvas: document.createElement('canvas') };
        maskImage.canvas.width = mw; maskImage.canvas.height = mh;
        maskImage.shown = null;
      }
      var mask = maskImage.mask;
      if (stroke) {
        // show the stroke being painted exactly as it will be applied
        mask = new Float32Array(mask);
        var inverted = (focus && focus.type === 'background') || (layer && layer.invert);
        var add = { pts: stroke.pts, r: stroke.r, h: stroke.h, s: stroke.s, erase: inverted ? !stroke.erase : stroke.erase };
        if (focus && focus.type === 'gaussian' && !focus.strokes.length) mask.fill(0);
        RT.addStroke(mask, add, T);
      }
      if (stroke || maskImage.shown !== key) {
        var g = maskImage.canvas.getContext('2d'), img = g.createImageData(mw, mh);
        for (var i = 0, o = 0; i < mask.length; i++, o += 4) {
          img.data[o] = focus ? 70 : 255; img.data[o + 1] = focus ? 140 : 45; img.data[o + 2] = focus ? 255 : 70;
          img.data[o + 3] = mask[i] * 120;
        }
        g.putImageData(img, 0, 0);
        maskImage.shown = stroke ? null : key;
      }
      var L = f.layout, s = cssScale(), P = photoBox();
      ctx.drawImage(maskImage.canvas, ((L.dx - P.sx) * P.k + P.x) * s, ((L.dy - P.sy) * P.k + P.y) * s, L.dw * P.k * s, L.dh * P.k * s);
    }

    function ring(x, y, r) { ctx.beginPath(); ctx.arc(x, y, Math.max(1, r), 0, Math.PI * 2); }
    function outlined(width) {
      ctx.lineWidth = (width || 1.5) + 2; ctx.strokeStyle = 'rgba(0,0,0,.55)'; ctx.stroke();
      ctx.lineWidth = width || 1.5; ctx.strokeStyle = '#fff'; ctx.stroke();
    }
    function path(points) {
      ctx.beginPath();
      points.forEach(function (p, i) {
        var v = toView(p[0], p[1]);
        if (i) ctx.lineTo(v[0], v[1]); else ctx.moveTo(v[0], v[1]);
      });
    }

    function drawShape() {
      var s = shape();
      if (!s) return;
      var c = Math.cos(s.angle * Math.PI / 180), n = Math.sin(s.angle * Math.PI / 180);
      function at(u, v) { return [s.cx + u * c - v * n, s.cy + u * n + v * c]; }
      var soft = Math.max(0.02, Math.min(1, s.feather / 100)) * s.size;
      var far = long() * 3;
      var lines = s.type === 'linear' ? [-soft / 2, soft / 2] : s.type === 'tilt' ? [-s.size, -(s.size - soft), s.size - soft, s.size] : [];
      lines.forEach(function (v) { path([at(-far, v), at(far, v)]); outlined(1); });
      if (s.type === 'radial') {
        [s.size, s.size - soft].forEach(function (rad, i) {
          if (rad <= 0) return;
          var pts = [];
          for (var k = 0; k <= 64; k++) {
            var t = k / 64 * Math.PI * 2;
            pts.push(at(Math.cos(t) * rad, Math.sin(t) * rad * s.aspect));
          }
          path(pts);
          ctx.setLineDash(i ? [5, 5] : []);
          outlined(1.2);
          ctx.setLineDash([]);
        });
      }
      handles().forEach(function (h) {
        ring(h.view[0], h.view[1], h.kind === 'move' ? 9 : 8);
        ctx.fillStyle = h.kind === 'rotate' ? '#f2b264' : h.kind === 'move' ? '#5b9dff' : '#fff';
        ctx.fill();
        outlined(1.5);
      });
    }

    function drawStroke() {
      if (!drag || drag.kind !== 'stroke' || tool === 'select' || tool === 'focus') return;
      var st = drag.stroke, r = st.r * viewScale();
      if (tool === 'heal') {
        path(st.pts.length > 1 ? st.pts : [st.pts[0], [st.pts[0][0] + 0.01, st.pts[0][1]]]);
        ctx.lineCap = ctx.lineJoin = 'round';
        ctx.lineWidth = r * 2; ctx.strokeStyle = 'rgba(91,157,255,.45)'; ctx.stroke();
        return;
      }
      // live clone preview: stamp the source pixels along the stroke
      var c = app.editCanvas, k = c.width / overlay.clientWidth;
      var o = toView(st.pts[0][0], st.pts[0][1]), q = toView(st.pts[0][0] + st.dx, st.pts[0][1] + st.dy);
      var ox = q[0] - o[0], oy = q[1] - o[1];
      ctx.save();
      ctx.beginPath();
      st.pts.forEach(function (p) {
        var v = toView(p[0], p[1]);
        ctx.moveTo(v[0] + r, v[1]);
        ctx.arc(v[0], v[1], Math.max(1, r), 0, Math.PI * 2);
      });
      ctx.clip();
      ctx.globalAlpha = st.s;
      ctx.drawImage(c, ox * k, oy * k, c.width, c.height, 0, 0, overlay.clientWidth, overlay.clientHeight);
      ctx.restore();
    }

    /* the listed stroke under the pointer or focus, traced on the photo */
    function drawPicked() {
      if (!isTone(tool) || !picked) return;
      var s = retouch().db.filter(function (x) { return x.id === picked; })[0];
      if (!s) return;
      path(s.pts.length > 1 ? s.pts : [s.pts[0], [s.pts[0][0] + 0.01, s.pts[0][1]]]);
      ctx.lineCap = ctx.lineJoin = 'round';
      ctx.lineWidth = s.r * 2 * viewScale(); ctx.strokeStyle = 'rgba(242,178,100,.5)'; ctx.stroke();
    }

    function drawCursor() {
      var b = paintBrush();
      var T = frame().T;
      var at = sizing && b ? T.toSource(T.w / 2, T.h / 2) : hover;   // sliders on touch screens: show the brush mid-photo
      if (b && at) {
        var v = toView(at[0], at[1]), r = brushRadius(b) * viewScale();
        ring(v[0], v[1], r); outlined(1.2);
        var inner = r * b.hardness / 100;
        if (inner > 3 && inner < r - 2) { ctx.setLineDash([3, 4]); ring(v[0], v[1], inner); outlined(0.8); ctx.setLineDash([]); }
      }
      if (tool === 'clone' && cloneSource) {
        var st = drag && drag.kind === 'stroke' ? drag.stroke : null;
        var src = cloneSource;
        if (st) {
          var last = st.pts[st.pts.length - 1];
          src = [last[0] + st.dx, last[1] + st.dy];
        } else if (aligned && cloneOffset && hover) src = [hover[0] + cloneOffset[0], hover[1] + cloneOffset[1]];
        var s = toView(src[0], src[1]);
        ring(s[0], s[1], 9);
        ctx.moveTo(s[0] - 15, s[1]); ctx.lineTo(s[0] + 15, s[1]);
        ctx.moveTo(s[0], s[1] - 15); ctx.lineTo(s[0], s[1] + 15);
        ctx.lineWidth = 3.5; ctx.strokeStyle = 'rgba(0,0,0,.6)'; ctx.stroke();
        ctx.lineWidth = 1.5; ctx.strokeStyle = '#f2b264'; ctx.stroke();
      }
    }

    var drawQueued = false;
    function drawSoon() {
      // at most one overlay repaint per frame, however fast the pointer reports
      if (drawQueued) return;
      drawQueued = true;
      requestAnimationFrame(function () { drawQueued = false; draw(); });
    }
    function draw() {
      if (!place()) return;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, overlay.width, overlay.height);
      // A clear followed by no drawing is not always presented (seen in Chromium), leaving
      // old handles on screen, so always paint one practically invisible pixel.
      ctx.fillStyle = 'rgba(0,0,0,0.004)';
      ctx.fillRect(0, 0, 1, 1);
      ctx.setTransform(overlay.width / (overlay.clientWidth || overlay.width), 0, 0, overlay.height / (overlay.clientHeight || overlay.height), 0, 0);
      drawMask();
      drawStroke();
      drawShape();
      drawPicked();
      drawCursor();
    }

    /* ---------------- panel ---------------- */
    function slider(host, o) {
      var row = app.makeSliderRow(o);
      $(host).appendChild(row);
      return row;
    }
    function brushSlider(label, key, min, max) {
      var idx = { size: 0, hardness: 1, strength: 2 }[key];
      return slider('rtBrushSliders', {
        label: label, min: min, max: max, def: PAINT_DEFAULTS.select[idx],
        get: function () { return (brushes[tool] || brushes.select)[key]; },
        set: function (v) { (brushes[tool] || brushes.select)[key] = v; draw(); }
      });
    }
    var sizeRow = brushSlider('Size', 'size', 2, 150);
    brushSlider('Hardness', 'hardness', 0, 100);
    brushSlider('Strength', 'strength', 1, 100);
    // brush settings are preferences, not edits: their reset buttons stay out of history
    $('rtBrushSliders').querySelectorAll('.adj-reset').forEach(function (b) { b.hidden = true; });

    function previewBrush() {
      sizing = true;
      clearTimeout(sizingTimer);
      sizingTimer = setTimeout(function () { sizing = false; draw(); }, 1200);
      draw();
    }
    function toneSlider(label, min, max, def, get, set) {
      slider('rtToneSliders', {
        label: label, min: min, max: max, def: def,
        get: function () { return get(brushes[isTone(tool) ? tool : 'dodge']); },
        set: function (v) { if (isTone(tool)) { set(brushes[tool], v); previewBrush(); } }
      });
    }
    toneSlider('Brush size', 2, 250, 60, function (b) { return b.size; }, function (b, v) { b.size = v; });
    toneSlider('Softness', 0, 100, 80, function (b) { return 100 - b.hardness; }, function (b, v) { b.hardness = 100 - v; });
    toneSlider('Exposure', 1, 100, 50, function (b) { return b.exposure; }, function (b, v) { b.exposure = v; });
    toneSlider('Flow', 1, 100, 50, function (b) { return b.flow; }, function (b, v) { b.flow = v; });
    $('rtToneSliders').querySelectorAll('.adj-reset').forEach(function (b) { b.hidden = true; });
    document.querySelectorAll('[data-range]').forEach(function (b) {
      b.addEventListener('click', function () { if (isTone(tool)) { brushes[tool].range = b.dataset.range; syncPanel(); } });
    });
    $('rtPressure').addEventListener('change', function () { penPressure = this.checked; $('rtSkinPressure').checked = penPressure; });
    /* settings are edits (undoable, saved in history); brush values are preferences */
    SKIN_SLIDERS.forEach(function (d) {
      var key = d[0];
      slider('rtSkinSliders', {
        label: d[1], min: 0, max: 100, def: global.PhotoSkin.DEFAULTS[key],
        get: function () { return retouch().skin[key]; },
        set: function (v) { retouch().skin[key] = v; setBefore(false); }
      });
    });
    function skinBrush(label, min, max, def, get, set) {
      var row = slider('rtSkinBrush', {
        label: label, min: min, max: max, def: def,
        get: function () { return get(brushes.skin); },
        set: function (v) { set(brushes.skin, v); if (tool === 'skin') previewBrush(); }
      });
      row.querySelector('.adj-reset').hidden = true;
    }
    skinBrush('Size', 2, 250, 60, function (b) { return b.size; }, function (b, v) { b.size = v; });
    skinBrush('Feather', 0, 100, 70, function (b) { return 100 - b.hardness; }, function (b, v) { b.hardness = 100 - v; });
    skinBrush('Intensity', 1, 100, 100, function (b) { return b.intensity; }, function (b, v) { b.intensity = v; });
    function setBefore(on) {
      if (before === on) return;
      before = on;
      app.requestRender();
      if (tool === 'skin') syncPanel();
    }
    $('rtSkinBefore').addEventListener('click', function () { setBefore(!before); });
    $('rtSkinProtect').addEventListener('change', function () {
      var on = this.checked;
      setBefore(false);
      edit(function () { retouch().skin.protect = on; });
    });
    $('rtSkinDefaults').addEventListener('click', function () {
      var strokes = retouch().skin.strokes;
      setBefore(false);
      edit(function () { retouch().skin = global.PhotoSkin.settings(); retouch().skin.strokes = strokes; });
      app.toast('Skin settings reset');
    });
    $('rtSkinClear').addEventListener('click', function () {
      if (!retouch().skin.strokes.length) return;
      cancelDrag(); setBefore(false);
      edit(function () { retouch().skin.strokes = []; });
      app.toast('Skin strokes cleared (Undo brings them back)');
    });
    $('rtSkinPressure').addEventListener('change', function () { penPressure = this.checked; $('rtPressure').checked = penPressure; });
    function removeStrokes(keep, message) {
      cancelDrag();
      picked = null;
      edit(function () { retouch().db = keep; });
      app.toast(message);
    }
    $('rtToneClear').addEventListener('click', function () {
      if (retouch().db.length) removeStrokes([], 'Dodge & Burn cleared (Undo brings it back)');
    });
    function strokeList() {
      var list = $('rtStrokes'), db = retouch().db;
      var key = db.map(function (s) { return s.id; }).join();
      $('rtToneCount').textContent = db.length ? 'Strokes (' + db.length + ')' : 'No Dodge or Burn strokes yet.';
      $('rtToneClear').disabled = !db.length;
      if (list.dataset.key === key) return;
      list.dataset.key = key;
      list.textContent = '';
      db.slice().reverse().forEach(function (s, i) {
        var n = db.length - i;
        var text = n + '. ' + TOOLS[s.tool].name + ' · ' + RANGE_NAMES[s.range] + ' · ' + Math.round(s.e * 100) + '%';
        var li = document.createElement('li'), name = document.createElement('span'), del = document.createElement('button');
        name.textContent = text;
        del.type = 'button'; del.className = 'ghost-btn danger-hover'; del.textContent = '✕';
        del.title = 'Remove this stroke'; del.setAttribute('aria-label', 'Remove stroke ' + text);
        del.addEventListener('click', function () {
          removeStrokes(retouch().db.filter(function (x) { return x.id !== s.id; }), 'Stroke removed (Undo brings it back)');
        });
        function show() { picked = s.id; draw(); }
        function hide() { if (picked === s.id) { picked = null; draw(); } }
        li.addEventListener('pointerenter', show); li.addEventListener('pointerleave', hide);
        del.addEventListener('focus', show); del.addEventListener('blur', hide);
        li.appendChild(name); li.appendChild(del);
        list.appendChild(li);
      });
    }

    var adjRows = {};
    RT.ADJUSTMENTS.forEach(function (d) {
      var key = d[0];
      adjRows[key] = slider('rtAdjSliders', {
        label: d[1], min: d[2], max: d[3], def: 0,
        get: function () { var l = activeLayer(); return (l && l.adj[key]) || 0; },
        set: function (v) { var l = activeLayer(); if (l) l.adj[key] = v; }
      });
    });
    slider('rtAdjSliders', {
      label: 'Amount', min: 0, max: 100, def: 100,
      get: function () { var l = activeLayer(); return l ? l.amount : 100; },
      set: function (v) { var l = activeLayer(); if (l) l.amount = v; }
    });

    var shapeRows = {};
    function shapeSlider(key, label, min, max, def, get, set) {
      shapeRows[key] = slider('rtShapeSliders', {
        label: label, min: min, max: max, def: def,
        get: function () { var s = shape(); return s && frame() ? get(s, frame().T) : def; },
        set: function (v) { var s = shape(); if (s && frame()) { set(s, v, frame().T); draw(); } }
      });
    }
    function position(axis) {
      return [function (s, T) { var p = T.toContent(s.cx, s.cy); return Math.round(p[axis] / (axis ? T.h : T.w) * 100); },
        function (s, v, T) {
          var p = T.toContent(s.cx, s.cy);
          p[axis] = v / 100 * (axis ? T.h : T.w);
          var q = T.toSource(p[0], p[1]);
          s.cx = q[0]; s.cy = q[1];
        }];
    }
    shapeSlider('x', 'Position X', -20, 120, 50, position(0)[0], position(0)[1]);
    shapeSlider('y', 'Position Y', -20, 120, 50, position(1)[0], position(1)[1]);
    shapeSlider('size', 'Size', 1, 100, 25,
      function (s) { return Math.round(s.size / long() * 100); },
      function (s, v) { s.size = v / 100 * long(); });
    shapeSlider('aspect', 'Shape', 10, 300, 100,
      function (s) { return Math.round((s.aspect || 1) * 100); },
      function (s, v) { s.aspect = v / 100; });
    shapeSlider('angle', 'Rotation', -180, 180, 0,
      function (s) { return screenAngle(s.angle); },
      function (s, v) { s.angle = photoAngle(v); });
    shapeSlider('feather', 'Feather', 0, 100, 60,
      function (s) { return s.feather; },
      function (s, v) { s.feather = v; });

    slider('rtBlurSlider', {
      label: 'Blur', min: 0, max: 100, def: 50,
      get: function () { var f = retouch().focus; return f ? f.strength : 50; },
      set: function (v) { var f = retouch().focus; if (f) f.strength = v; }
    });

    function button(host, label, cls, data, fn) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = cls; b.textContent = label;
      if (data) b.dataset[data[0]] = data[1];
      b.addEventListener('click', fn);
      $(host).appendChild(b);
      return b;
    }
    Object.keys(FOCUS).forEach(function (k) {
      button('rtFocusTypes', FOCUS[k].name, 'rt-focus', ['focus', k], function () {
        var f = retouch().focus;
        if (!f || f.type !== k) focusType(k);
      });
    });
    button('rtFocusTypes', 'No blur', 'rt-focus', ['focus', 'off'], function () { if (retouch().focus) focusType(null); });

    document.querySelectorAll('[data-tool]').forEach(function (b) {
      b.addEventListener('click', function () { activate(b.dataset.tool); });
      b.hidden = false;   // dodge and burn start hidden: an older cached script cannot run them
      b.style.display = '';   // skin is also hidden this way: the v1.7 script clears "hidden" itself
    });
    document.querySelectorAll('[data-paint]').forEach(function (b) {
      b.addEventListener('click', function () { paintMode = b.dataset.paint; syncPanel(); });
    });
    $('rtDone').addEventListener('click', done);
    $('rtCancel').addEventListener('click', cancel);
    $('rtUndo').addEventListener('click', function () { $('btnUndo').click(); });
    $('rtRedo').addEventListener('click', function () { $('btnRedo').click(); });
    $('rtRemoveAll').addEventListener('click', function () {
      if (!state.image || JSON.stringify(retouch()) === JSON.stringify(RT.empty())) { app.toast('No retouching to remove.'); return; }
      cancelDrag();
      edit(function () { state.retouch = RT.empty(); });
      app.toast('All retouching removed (Undo brings it back)');
    });
    $('rtSetSource').addEventListener('click', function () { picking = !picking; syncPanel(); });
    $('rtAligned').addEventListener('change', function () { aligned = this.checked; cloneOffset = null; draw(); });
    $('rtShowMask').addEventListener('change', function () { showMask[tool] = this.checked; draw(); });
    $('rtNewSelection').addEventListener('click', function () {
      if (!need()) return;
      var l = currentLayer('brush');
      if (l && !l.strokes.length) { app.toast('Paint in this selection first.'); return; }
      edit(function () { l = makeLayer('brush'); retouch().layers.push(l); sel.brush = l.id; });
      paintMode = 'add'; syncPanel();
    });
    $('rtClearSelection').addEventListener('click', function () {
      var l = currentLayer('brush');
      if (!l || (!l.strokes.length && !l.invert)) return;
      edit(function () { l.strokes = []; l.invert = false; });
    });
    function addGradient(type) {
      if (!need()) return;
      edit(function () {
        var s = defaultShape({ feather: type === 'linear' ? 100 : 60 });
        if (type === 'linear') s.size *= 1.4;
        var l = makeLayer(type, s);
        retouch().layers.push(l);
        sel.gradient = l.id;
      });
    }
    $('rtAddLinear').addEventListener('click', function () { addGradient('linear'); });
    $('rtAddRadial').addEventListener('click', function () { addGradient('radial'); });
    $('rtInvert').addEventListener('change', function () {
      var l = activeLayer(), on = this.checked;
      if (l) edit(function () { l.invert = on; });
    });
    $('rtDelete').addEventListener('click', function () {
      var l = activeLayer();
      if (l) edit(function () { retouch().layers = retouch().layers.filter(function (x) { return x.id !== l.id; }); });
    });
    $('rtLayer').addEventListener('change', function () {
      if (tool === 'select') sel.brush = this.value; else sel.gradient = this.value;
      app.syncSliders();
    });
    // while a local slider is dragged, hide the red overlay so the result shows
    $('panel-retouch').addEventListener('pointerdown', function (e) {
      if (e.target.matches('#rtAdjSliders input[type=range], #rtBlurSlider input[type=range]')) { adjusting = true; draw(); }
    });
    ['pointerup', 'pointercancel'].forEach(function (ev) {
      window.addEventListener(ev, function () { if (adjusting) { adjusting = false; draw(); } });
    });

    function show(id, on) { $(id).hidden = !on; }
    function syncPanel() {
      var r = retouch(), f = r.focus, layer = activeLayer();
      var painting = !!paintBrush();
      document.querySelectorAll('[data-tool]').forEach(function (b) {
        var on = b.dataset.tool === tool;
        b.classList.toggle('active', on);
        b.setAttribute('aria-pressed', String(on));
      });
      $('rtHint').textContent = !tool ? 'Choose a tool. Your original photo is never changed.'
        : (tool === 'focus' && f ? FOCUS[f.type].hint : TOOLS[tool].hint);
      chip.textContent = tool ? (picking ? 'Clone stamp: tap the source' : TOOLS[tool].name + (isTone(tool) ? ' · ' + RANGE_NAMES[brushes[tool].range] : '')) : '';
      show('rtActions', !!tool);
      show('rtCloneBox', tool === 'clone');
      show('rtSelectBox', tool === 'select');
      show('rtGradientBox', tool === 'gradient');
      show('rtFocusBox', tool === 'focus');
      show('rtBrushBox', painting && !isTone(tool) && tool !== 'skin');
      show('rtToneBox', isTone(tool));
      document.querySelectorAll('[data-range]').forEach(function (b) {
        var on = isTone(tool) && b.dataset.range === brushes[tool].range;
        b.classList.toggle('toggle-on', on);
        b.setAttribute('aria-pressed', String(on));
      });
      strokeList();
      show('rtPaintBox', tool === 'select' || tool === 'skin' || (tool === 'focus' && painting));
      show('rtSkinBox', tool === 'skin');
      $('rtSkinProtect').checked = !!retouch().skin.protect;
      $('rtSkinClear').disabled = !retouch().skin.strokes.length;
      $('rtSkinBefore').classList.toggle('toggle-on', before);
      $('rtSkinBefore').setAttribute('aria-pressed', String(before));
      $('rtSkinBefore').textContent = before ? 'Showing before' : 'Show before';
      $('rtSkinCount').textContent = retouch().skin.strokes.length ? 'Skin strokes: ' + retouch().skin.strokes.length : 'Paint on the skin to begin.';
      show('rtLayerBox', (tool === 'select' || tool === 'gradient') && !!layer);
      show('rtShapeBox', !!shape());
      show('rtAdjBox', !!layer);
      show('rtMaskRow', tool === 'select' || tool === 'gradient' || tool === 'focus' || tool === 'skin');
      show('rtBlurSlider', !!f);
      $('rtShowMask').checked = !!showMask[tool];
      $('rtSetSource').textContent = picking ? 'Tap the photo to set the source…' : (cloneSource ? 'Change source' : 'Set source');
      $('rtSetSource').classList.toggle('toggle-on', picking);
      $('rtSourceState').textContent = cloneSource
        ? 'Source set at ' + Math.round(cloneSource[0]) + ', ' + Math.round(cloneSource[1]) + ' (orange crosshair).'
        : 'No source yet.';
      document.querySelectorAll('[data-paint]').forEach(function (b) {
        var on = b.dataset.paint === paintMode;
        b.classList.toggle('toggle-on', on);
        b.setAttribute('aria-pressed', String(on));
      });
      document.querySelectorAll('[data-focus]').forEach(function (b) {
        b.classList.toggle('toggle-on', f ? b.dataset.focus === f.type : b.dataset.focus === 'off');
      });
      // only offer what each mask type supports
      RT.ADJUSTMENTS.forEach(function (d) {
        adjRows[d[0]].hidden = tool === 'gradient' && RT.GRADIENT_KEYS.indexOf(d[0]) < 0;
      });
      var s = shape();
      if (s) shapeRows.aspect.hidden = s.type !== 'radial';
      if (s) shapeRows.angle.hidden = false;
      if (sizeRow) {
        var b = brushes[tool] || brushes.select;
        var max = SIZE_MAX[tool] || 150;
        sizeRow.querySelectorAll('input').forEach(function (i) { i.max = max; });
        if (b.size > max) b.size = max;
      }
      $('rtBrushPx').textContent = painting && state.image ? 'Brush width: ' + Math.round(brushRadius(brushes[tool]) * 2) + ' px of the original photo' : '';
      var list = tool === 'select' ? layers('brush') : r.layers.filter(function (l) { return l.type !== 'brush'; });
      var sl = $('rtLayer');
      sl.textContent = '';
      list.forEach(function (l, i) {
        var o = document.createElement('option');
        o.value = l.id;
        o.textContent = (l.type === 'brush' ? 'Selection ' : l.type === 'linear' ? 'Linear gradient ' : 'Radial gradient ') + (i + 1);
        sl.appendChild(o);
      });
      if (layer) sl.value = layer.id;
      $('rtInvert').checked = !!(layer && layer.invert);
      $('rtDelete').textContent = tool === 'select' ? 'Delete selection' : 'Delete gradient';
      $('rtUndo').disabled = $('btnUndo').disabled;
      $('rtRedo').disabled = $('btnRedo').disabled;
    }
    /* After history changes: refresh controls (sliders are synced by app.js). */
    var syncing = false;
    function sync() {
      if (syncing) return;
      syncing = true;
      syncPanel();
      app.syncSliders();
      syncing = false;
      draw();
    }
    function refresh() { syncPanel(); draw(); }

    /* A new photo: forget everything tied to the old one. */
    function reset() {
      drag = null; cloneSource = null; cloneOffset = null; maskImage = null;
      tool = null; session = null; picking = false; hover = null; picked = null; sizing = false; before = false;
      sel = { brush: null, linear: null, radial: null };
      refresh();
    }
    syncPanel();

    return {
      activate: activate, done: done, cancel: cancel, reset: reset,
      sync: refresh, draw: draw, cancelDrag: cancelDrag,
      tool: function () { return tool; },
      liveStroke: function () { return drag && (drag.kind === 'tone' || drag.kind === 'skin') ? drag.stroke : null; },
      skinBefore: function () { return before && tool === 'skin'; },
      showAfter: function () { setBefore(false); }
    };
  }

  global.PrismRetouchUI = { init: init };
})(typeof window !== 'undefined' ? window : globalThis);
