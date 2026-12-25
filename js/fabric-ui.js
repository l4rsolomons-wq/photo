/* Prism Photo Editor — Fabric & Veil Studio panel (v2.3). UI only; see fabric.js.
   Includes the painted-mask brush (Add / Erase strokes in original-photo
   pixels, shared with the pipeline through scopeAlpha). */
(function (global) {
  'use strict';

  var SLIDERS = {
    tex: [['amount', 'Intensity'], ['fine', 'Fine detail'], ['micro', 'Micro-contrast'],
      ['softness', 'Texture softness'], ['preserve', 'Preservation'], ['edge', 'Edge protection']],
    sheen: [['amount', 'Intensity'], ['width', 'Highlight width'], ['softness', 'Highlight softness'],
      ['angle', 'Direction'], ['warmth', 'Warmth'], ['rolloff', 'Roll-off'], ['preserve', 'Texture preservation']],
    velvet: [['amount', 'Intensity'], ['depth', 'Shadow richness'], ['softness', 'Highlight softness'],
      ['texture', 'Texture'], ['colour', 'Colour preservation']],
    lace: [['amount', 'Detail intensity'], ['contrast', 'Fine contrast'], ['clarity', 'Edge clarity'],
      ['softness', 'Softness'], ['brightness', 'Brightness']],
    fold: [['amount', 'Strength'], ['contrast', 'Fold contrast'], ['depth', 'Shadow depth'],
      ['highlight', 'Highlight emphasis'], ['softness', 'Softness']],
    'veil-soft': [['amount', 'Soft veil'], ['opacity', 'Opacity'], ['softness', 'Softness'],
      ['diffusion', 'Diffusion'], ['brightness', 'Brightness'], ['warmth', 'Warmth'],
      ['spread', 'Highlight spread'], ['preserve', 'Texture preservation']],
    'veil-glow': [['glow', 'Glow intensity'], ['glowSoftness', 'Glow softness'], ['glowBrightness', 'Brightness'],
      ['glowWarmth', 'Warmth'], ['protect', 'Highlight protection']],
    'veil-detail': [['detail', 'Detail intensity'], ['detailClarity', 'Texture clarity'],
      ['detailContrast', 'Fine contrast'], ['detailSoftness', 'Softness']]
  };
  var SIGNED = { warmth: true, glowWarmth: true };
  var TITLES = { tex: 'texture', sheen: 'sheen', velvet: 'velvet', lace: 'lace', fold: 'fold',
    'veil-soft': 'soft veil', 'veil-glow': 'veil glow', 'veil-detail': 'veil detail' };

  function init(app) {
    var $ = app.$, state = app.state, FB = global.PhotoFabric;
    var before = false, open = false;
    var maskTool = null, drag = null, hover = null, pointers = {}, uid = 0;
    var brushSize = 30, brushSoft = 45;
    var overlay = $('fabricOverlay'), octx = overlay ? overlay.getContext('2d') : null;
    var showMask = false, tint = null, queued = false;

    function fab() { return state.fabric; }
    function need() {
      if (state.image) return true;
      app.toast('Open a photo first — or load the sample.');
      return false;
    }
    function edit(fn) {
      if (!need()) return;
      app.pushHistory();
      before = false;
      fn();
      app.afterEdit();
    }

    FB.PRESETS.forEach(function (p) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'ghost-btn'; b.dataset.fabricPreset = p.id;
      b.textContent = p.name; b.title = p.desc;
      b.addEventListener('click', function () {
        edit(function () {
          var keep = { scope: fab().scope, strokes: fab().strokes, invert: fab().invert };
          state.fabric = FB.preset(p.id);
          state.fabric.scope = keep.scope; state.fabric.strokes = keep.strokes; state.fabric.invert = keep.invert;
        });
      });
      $('fabricPresets').appendChild(b);
    });

    function slider(host, label, aria, min, max, def, get, set) {
      var row = app.makeSliderRow({ label: label, min: min, max: max, def: def, get: get, set: set });
      row.querySelector('input[type=range]').setAttribute('aria-label', aria);
      row.querySelector('input[type=number]').setAttribute('aria-label', aria + ' value');
      row.querySelector('.adj-reset').setAttribute('aria-label', 'Reset ' + aria);
      $(host).appendChild(row);
    }
    function changed() {
      fab().on = true;
      $('fabricOn').checked = true;
      before = false;
      marks();
    }
    slider('fabricMaster', 'Strength', 'Fabric & Veil strength', 0, 100, 100,
      function () { return fab().amount; }, function (v) { fab().amount = v; changed(); });
    Object.keys(SLIDERS).forEach(function (group) {
      var sec = group.indexOf('veil-') === 0 ? 'veil' : group;
      SLIDERS[group].forEach(function (s) {
        var key = s[0], signed = !!SIGNED[key];
        slider('fabric-' + group, s[1], TITLES[group] + ' ' + s[1].toLowerCase(), signed ? -100 : 0,
          key === 'angle' ? 360 : 100, FB.SECTIONS[sec][key],
          function () { return fab()[sec][key]; },
          function (v) { fab()[sec][key] = v; changed(); });
      });
    });

    $('fabricOn').addEventListener('change', function () {
      var on = this.checked;
      if (!need()) { this.checked = true; return; }
      edit(function () { fab().on = on; });
    });
    $('fabricBefore').addEventListener('click', function () {
      if (!need()) return;
      before = !before;
      marks();
      app.requestRender();
    });
    $('fabricReset').addEventListener('click', function () {
      edit(function () { state.fabric = FB.defaults(); maskTool = null; tint = null; });
      draw();
    });
    document.querySelectorAll('[data-fabric-reset]').forEach(function (b) {
      b.addEventListener('click', function () {
        var sec = b.dataset.fabricReset;
        edit(function () { fab()[sec] = FB.section(sec); });
      });
    });

    /* ---------------- scope + painted mask ---------------- */
    $('fabricScope').addEventListener('change', function () {
      var v = this.value;
      edit(function () { fab().scope = v; });
      sync();
    });
    $('fabricInvert').addEventListener('change', function () {
      var on = this.checked;
      edit(function () { fab().invert = on; });
    });
    function cssScale() { return overlay.clientWidth / app.placement().W; }
    function toPhoto(clientX, clientY) {
      var f = app.frame(), L = f.layout, r = overlay.getBoundingClientRect();
      var P = app.placement(), k = P.W / (r.width || 1);
      var x = ((clientX - r.left) * k - P.x) / P.k + P.sx, y = ((clientY - r.top) * k - P.y) / P.k + P.sy;
      return f.T.toSource((x - L.dx) * f.T.w / L.dw, (y - L.dy) * f.T.h / L.dh);
    }
    function toView(x, y) {
      var f = app.frame(), L = f.layout, p = f.T.toContent(x, y), k = cssScale(), P = app.placement();
      return [((L.dx + p[0] * L.dw / f.T.w - P.sx) * P.k + P.x) * k, ((L.dy + p[1] * L.dh / f.T.h - P.sy) * P.k + P.y) * k];
    }
    function viewScale() {
      var f = app.frame();
      return f.T.scale * (f.layout.dw / f.T.w) * app.placement().k * cssScale();
    }
    function sourceLong() { var d = app.sourceSize(); return Math.max(d.w, d.h); }
    function brushR() { return Math.max(1, Math.round(sourceLong() * brushSize / 1000 * 10) / 10); }
    function round(p) { return [Math.round(p[0] * 10) / 10, Math.round(p[1] * 10) / 10]; }
    function mkStroke(erase, pts) {
      return { id: 'F' + Date.now().toString(36) + (uid++), pts: pts.map(round), r: brushR(),
        h: Math.round((1 - brushSoft / 100) * 100) / 100, s: 1, erase: !!erase };
    }
    function setMaskTool(t) {
      maskTool = maskTool === t ? null : t;
      if (maskTool) {
        if (!need()) { maskTool = null; return; }
        app.prepare();
        if (fab().scope !== 'paint') { app.pushHistory(); fab().scope = 'paint'; $('fabricScope').value = 'paint'; }
      }
      drag = null; hover = null;
      sync(); draw();
    }
    document.querySelectorAll('[data-fabric-mask]').forEach(function (b) {
      b.addEventListener('click', function () { setMaskTool(b.dataset.fabricMask); });
    });
    slider('fabricBrush', 'Mask brush size', 'Fabric mask brush size', 2, 150, 30,
      function () { return brushSize; }, function (v) { brushSize = v; drawSoon(); });
    $('fabricBrush').querySelector('.adj-reset').hidden = true;
    slider('fabricBrushSoft', 'Mask brush softness', 'Fabric mask brush softness', 0, 100, 45,
      function () { return brushSoft; }, function (v) { brushSoft = v; });
    $('fabricBrushSoft').querySelector('.adj-reset').hidden = true;
    $('fabricClearMask').addEventListener('click', function () {
      edit(function () { fab().strokes = []; });
      tint = null; draw();
    });
    $('fabricShowMask').addEventListener('click', function () {
      if (!need()) return;
      showMask = !showMask;
      tint = null;
      this.setAttribute('aria-pressed', String(showMask));
      this.classList.toggle('active', showMask);
      draw();
    });

    if (overlay) {
      overlay.addEventListener('pointerdown', function (e) {
        if (!maskTool || !app.frame() || (e.pointerType === 'mouse' && e.button !== 0)) return;
        pointers[e.pointerId] = true;
        if (Object.keys(pointers).length > 1) { drag = null; drawSoon(); return; }
        e.preventDefault();
        app.prepare();
        var p = toPhoto(e.clientX, e.clientY);
        drag = mkStroke(maskTool === 'erase', [p]);
        hover = p;
        try { overlay.setPointerCapture(e.pointerId); } catch (err) { /* synthetic events */ }
        draw();
        app.requestRender();
      });
      overlay.addEventListener('pointermove', function (e) {
        if (!maskTool || !app.frame()) return;
        var p = toPhoto(e.clientX, e.clientY);
        if (e.pointerType !== 'touch') hover = p;
        if (drag) {
          var pts = drag.pts, last = pts[pts.length - 1];
          if (Math.hypot(p[0] - last[0], p[1] - last[1]) >= Math.max(0.5, drag.r * 0.25)) pts.push(round(p));
          app.requestRender();
        }
        drawSoon();
      });
      function release(e) {
        delete pointers[e.pointerId];
        if (!drag) return;
        if (drag._pid !== undefined && e.pointerId !== undefined && e.pointerId !== drag._pid) return;
        var d = drag;
        drag = null;
        if (e.pointerType === 'touch') hover = null;
        if (e.type === 'pointercancel') { draw(); app.requestRender(); return; }
        delete d._pid;
        edit(function () { fab().strokes = fab().strokes.concat([d]); });
        tint = null;
        draw();
      }
      window.addEventListener('pointerup', release);
      window.addEventListener('pointercancel', release);
      overlay.addEventListener('pointerleave', function (e) {
        if (!drag && e.pointerType !== 'touch') { hover = null; drawSoon(); }
      });
    }

    /* ---------------- overlay drawing ---------------- */
    function place() {
      if (!overlay) return false;
      var c = app.editCanvas;
      var on = open && !!state.image && !!app.frame() && !state.cropMode && (!!maskTool || showMask);
      overlay.hidden = !on;
      if (!on) return false;
      var w = c.clientWidth || c.width, h = c.clientHeight || c.height;
      overlay.style.left = c.offsetLeft + 'px'; overlay.style.top = c.offsetTop + 'px';
      overlay.style.width = w + 'px'; overlay.style.height = h + 'px';
      var k = Math.min(window.devicePixelRatio || 1, 2, 2048 / Math.max(w, h));
      var bw = Math.max(1, Math.round(w * k)), bh = Math.max(1, Math.round(h * k));
      if (overlay.width !== bw || overlay.height !== bh) { overlay.width = bw; overlay.height = bh; }
      return true;
    }
    function liveSettings() {
      var s = FB.copy(fab());
      if (drag) s.strokes = s.strokes.concat([drag]);
      return s;
    }
    function drawTint() {
      if (!showMask || state.holdOriginal) return;
      var a = app.alphaNow(liveSettings());
      if (!a) return;
      var f = app.frame(), T = f.T;
      var key = a.length + ':' + (drag ? drag.id + drag.pts.length : 'x') + ':' + fab().strokes.length;
      if (!tint || tint.key !== key) {
        var k = Math.min(1, 600 / Math.max(T.w, T.h));
        var w = Math.max(1, Math.round(T.w * k)), h = Math.max(1, Math.round(T.h * k));
        var cv = document.createElement('canvas'); cv.width = w; cv.height = h;
        var g = cv.getContext('2d'), img = g.createImageData(w, h), dd = img.data;
        for (var y = 0; y < h; y++) {
          var row = Math.min(T.h - 1, ((y + 0.5) * T.h / h) | 0) * T.w;
          for (var x = 0; x < w; x++) {
            var v = a[row + Math.min(T.w - 1, ((x + 0.5) * T.w / w) | 0)], o = (y * w + x) * 4;
            dd[o] = 255; dd[o + 1] = 190; dd[o + 2] = 70; dd[o + 3] = v * 110;
          }
        }
        g.putImageData(img, 0, 0);
        tint = { key: key, canvas: cv };
      }
      var L = f.layout, s2 = cssScale(), P = app.placement();
      octx.drawImage(tint.canvas, ((L.dx - P.sx) * P.k + P.x) * s2, ((L.dy - P.sy) * P.k + P.y) * s2, L.dw * P.k * s2, L.dh * P.k * s2);
    }
    function draw() {
      if (!overlay || !place()) return;
      octx.setTransform(1, 0, 0, 1, 0, 0);
      octx.clearRect(0, 0, overlay.width, overlay.height);
      octx.fillStyle = 'rgba(0,0,0,0.004)';
      octx.fillRect(0, 0, 1, 1);
      octx.setTransform(overlay.width / (overlay.clientWidth || overlay.width), 0, 0, overlay.height / (overlay.clientHeight || overlay.height), 0, 0);
      drawTint();
      if (maskTool && !state.holdOriginal) {
        var list = drag ? fab().strokes.concat([drag]) : fab().strokes;
        var vs = viewScale();
        list.forEach(function (t) {
          var live = drag && t === drag;
          octx.strokeStyle = t.erase ? 'rgba(255,170,60,' + (live ? 0.6 : 0.8) + ')' : 'rgba(255,210,90,' + (live ? 0.6 : 0.8) + ')';
          octx.lineWidth = live ? Math.max(2, t.r * vs * 2) : 2.5;
          octx.lineCap = 'round'; octx.lineJoin = 'round';
          octx.beginPath();
          t.pts.forEach(function (p, i) {
            var q = toView(p[0], p[1]);
            if (i) octx.lineTo(q[0], q[1]); else octx.moveTo(q[0], q[1]);
          });
          if (t.pts.length === 1) { var z = toView(t.pts[0][0], t.pts[0][1]); octx.lineTo(z[0] + 0.1, z[1]); }
          octx.stroke();
        });
        if (hover) {
          var hh = toView(hover[0], hover[1]);
          octx.strokeStyle = 'rgba(255,255,255,.9)'; octx.lineWidth = 1.5;
          octx.beginPath();
          octx.arc(hh[0], hh[1], Math.max(2, brushR() * vs), 0, Math.PI * 2); octx.stroke();
        }
      }
    }
    function drawSoon() {
      if (queued) return;
      queued = true;
      requestAnimationFrame(function () { queued = false; draw(); });
    }

    function marks() {
      var s = fab();
      document.querySelectorAll('[data-fabric-preset]').forEach(function (b) {
        var on2 = b.dataset.fabricPreset === s.preset;
        b.classList.toggle('active', on2);
        b.setAttribute('aria-pressed', String(on2));
      });
      $('fabricBefore').setAttribute('aria-pressed', String(before));
      $('fabricBefore').classList.toggle('active', before);
      Object.keys(FB.SECTIONS).forEach(function (sec) {
        var el = $('fabricBox-' + sec);
        if (el) el.classList.toggle('modified', FB.sectionActive(s, sec));
      });
      $('fabricHint').textContent = before ? 'Showing the photo without Fabric & Veil.'
        : !s.on ? 'Fabric & Veil is switched off. Your settings are kept.'
          : s.scope === 'paint' && !s.strokes.length ? 'Painted mask: choose Add, then brush over the fabric to treat.'
            : s.scope !== 'all' ? 'The effect is restricted to ' + (s.scope === 'subject' ? 'the selected subject' : s.scope === 'background' ? 'the background' : 'your painted mask') + '.'
              : s.preset ? 'Preset applied — every slider below stays adjustable.'
                : 'Pick a preset, or raise an Intensity slider.';
    }
    function sync() {
      var s = fab();
      $('fabricOn').checked = s.on;
      $('fabricScope').value = s.scope;
      $('fabricInvert').checked = s.invert;
      document.querySelectorAll('[data-fabric-mask]').forEach(function (b) {
        var on2 = b.dataset.fabricMask === maskTool;
        b.classList.toggle('active', on2);
        b.setAttribute('aria-pressed', String(on2));
      });
      $('fabricMaskTools').hidden = s.scope !== 'paint';
      $('fabricInvertRow').hidden = s.scope !== 'paint';
      marks();
    }

    return {
      enter: function () { open = true; sync(); draw(); },
      leave: function () {
        open = false; maskTool = null; drag = null; hover = null;
        if (overlay) overlay.hidden = true;
        if (before) { before = false; marks(); app.requestRender(); }
        sync();
      },
      tool: function () { return open && maskTool; },
      liveStroke: function () { return drag; },
      cancelDrag: function () { if (!drag) return false; drag = null; tint = null; draw(); app.requestRender(); return true; },
      done: function () { maskTool = null; drag = null; sync(); draw(); },
      showAfter: function () {
        if (!before) return;
        before = false;
        marks();
        app.requestRender();
      },
      before: function () { return before; },
      sync: sync,
      draw: draw
    };
  }

  global.PrismFabricUI = { init: init };
})(typeof window !== 'undefined' ? window : globalThis);
