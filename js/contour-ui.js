/* Prism Photo Editor — Body Contouring Studio panel (v2.3). UI only; see contour.js.
   Brush modes Push / Pull / Expand / Contract / Restore, painted with mouse
   or touch in original-photo pixels. The live stroke previews through the
   normal render (app.shownContour), and commits as one undo step on release.
   Protection: "Protect background" keeps the field inside the Background
   Studio subject selection; Edge protection softens it at picture edges.
   There is no automatic body detection — you choose the area, Restore and
   Undo keep the original recoverable. */
(function (global) {
  'use strict';

  var MODES = {
    push: { label: 'Push', hint: 'Brush in the direction you want the picture to move.' },
    pull: { label: 'Pull', hint: 'Brush in the direction you want the picture to move away from.' },
    expand: { label: 'Expand', hint: 'Brush over an area to swell it gently outward.' },
    contract: { label: 'Contract', hint: 'Brush over an area to draw it gently inward.' },
    restore: { label: 'Restore', hint: 'Brush where you want the original shape back.' }
  };

  function init(app) {
    var $ = app.$, state = app.state, CT = global.PhotoContour;
    var before = false, open = false;
    var mode = null, drag = null, hover = null, pointers = {}, uid = 0;
    var brush = { size: 42, strength: 62, softness: 55, falloff: 50 };
    var overlay = $('contourOverlay'), octx = overlay ? overlay.getContext('2d') : null;
    var queued = false;

    function con() { return state.contour; }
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
    function brushR() { return Math.max(1, Math.round(sourceLong() * brush.size / 1000 * 10) / 10); }
    function round(p) { return [Math.round(p[0] * 10) / 10, Math.round(p[1] * 10) / 10]; }
    function mkStroke(pts) {
      return {
        id: 'C' + Date.now().toString(36) + (uid++), mode: mode, pts: pts.map(round), r: brushR(),
        s: Math.round(brush.strength) / 100, h: Math.round((1 - brush.softness / 100) * 100) / 100,
        f: Math.round(brush.falloff)
      };
    }
    function setMode(m) {
      mode = mode === m || !MODES[m] ? null : m;
      if (mode) {
        if (!need()) { mode = null; return; }
        app.prepare();
      }
      drag = null; hover = null;
      sync(); draw();
    }
    Object.keys(MODES).forEach(function (m) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'ghost-btn contour-mode'; b.dataset.contourMode = m;
      b.textContent = MODES[m].label;
      b.addEventListener('click', function () { setMode(m); });
      $('contourModes').appendChild(b);
    });

    function slider(host, label, aria, min, max, def, get, set) {
      var row = app.makeSliderRow({ label: label, min: min, max: max, def: def, get: get, set: set });
      row.querySelector('input[type=range]').setAttribute('aria-label', aria);
      row.querySelector('input[type=number]').setAttribute('aria-label', aria + ' value');
      row.querySelector('.adj-reset').setAttribute('aria-label', 'Reset ' + aria);
      $(host).appendChild(row);
      return row;
    }
    slider('contourBrush', 'Brush size', 'Contour brush size', 2, 150, brush.size,
      function () { return brush.size; }, function (v) { brush.size = v; drawSoon(); });
    $('contourBrush').querySelector('.adj-reset').hidden = true;
    slider('contourBrushStrength', 'Brush strength', 'Contour brush strength', 0, 100, brush.strength,
      function () { return brush.strength; }, function (v) { brush.strength = v; });
    $('contourBrushStrength').querySelector('.adj-reset').hidden = true;
    slider('contourBrushSoft', 'Brush softness', 'Contour brush softness', 0, 100, brush.softness,
      function () { return brush.softness; }, function (v) { brush.softness = v; drawSoon(); });
    $('contourBrushSoft').querySelector('.adj-reset').hidden = true;
    slider('contourBrushFall', 'Brush falloff', 'Contour brush falloff', 0, 100, brush.falloff,
      function () { return brush.falloff; }, function (v) { brush.falloff = v; });
    $('contourBrushFall').querySelector('.adj-reset').hidden = true;

    function changed() {
      con().on = true;
      $('contourOn').checked = true;
      before = false;
      marks();
    }
    slider('contourStrength', 'Strength', 'Contouring strength', 0, 100, 100,
      function () { return con().strength; }, function (v) { con().strength = v; changed(); });
    slider('contourEdge', 'Edge protection', 'Contour edge protection', 0, 100, 50,
      function () { return con().edge; }, function (v) { con().edge = v; changed(); });
    $('contourProtect').addEventListener('change', function () {
      var on = this.checked;
      edit(function () { con().protectBg = on; });
      if (on && state.scene && !app.hasSubject()) app.toast('No subject selected yet — use the Backdrop panel’s Quick select, then this protection will keep the background still.');
    });

    $('contourOn').addEventListener('change', function () {
      var on = this.checked;
      if (!need()) { this.checked = true; return; }
      edit(function () { con().on = on; });
    });
    $('contourBefore').addEventListener('click', function () {
      if (!need()) return;
      before = !before;
      marks();
      app.requestRender();
    });
    $('contourUndoStroke').addEventListener('click', function () {
      if (!con().strokes.length) { app.toast('No contour strokes to undo.'); return; }
      edit(function () { con().strokes = con().strokes.slice(0, -1); });
    });
    $('contourClear').addEventListener('click', function () {
      edit(function () { con().strokes = []; });
      draw();
    });
    $('contourReset').addEventListener('click', function () {
      edit(function () { state.contour = CT.defaults(); });
      mode = null; drag = null;
      sync(); draw();
    });

    if (overlay) {
      overlay.addEventListener('pointerdown', function (e) {
        if (!mode || !app.frame() || (e.pointerType === 'mouse' && e.button !== 0)) return;
        pointers[e.pointerId] = true;
        if (Object.keys(pointers).length > 1) { drag = null; drawSoon(); return; }
        e.preventDefault();
        app.prepare();
        var p = toPhoto(e.clientX, e.clientY);
        drag = mkStroke([p]);
        drag._pid = e.pointerId;
        hover = p;
        try { overlay.setPointerCapture(e.pointerId); } catch (err) { /* synthetic events */ }
        draw();
        app.requestRender();
      });
      overlay.addEventListener('pointermove', function (e) {
        if (!mode || !app.frame()) return;
        var p = toPhoto(e.clientX, e.clientY);
        if (e.pointerType !== 'touch') hover = p;
        if (drag) {
          var pts = drag.pts, last = pts[pts.length - 1];
          if (Math.hypot(p[0] - last[0], p[1] - last[1]) >= Math.max(0.5, drag.r * 0.22)) pts.push(round(p));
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
        edit(function () { con().strokes = con().strokes.concat([d]); });
        draw();
      }
      window.addEventListener('pointerup', release);
      window.addEventListener('pointercancel', release);
      overlay.addEventListener('pointerleave', function (e) {
        if (!drag && e.pointerType !== 'touch') { hover = null; drawSoon(); }
      });
    }

    function place() {
      if (!overlay) return false;
      var c = app.editCanvas;
      var on = open && !!state.image && !!app.frame() && !state.cropMode && (!!mode || drag);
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
    function drawStroke(t, live) {
      var vs = viewScale();
      var col = t.mode === 'restore' ? '255,170,60' : t.mode === 'contract' ? '140,200,255' : '255,120,200';
      octx.strokeStyle = 'rgba(' + col + ',' + (live ? 0.65 : 0.75) + ')';
      octx.lineWidth = live ? Math.max(2, t.r * vs * 2) : 2.5;
      octx.lineCap = 'round'; octx.lineJoin = 'round';
      octx.beginPath();
      t.pts.forEach(function (p, i) {
        var q = toView(p[0], p[1]);
        if (i) octx.lineTo(q[0], q[1]); else octx.moveTo(q[0], q[1]);
      });
      if (t.pts.length === 1) { var z = toView(t.pts[0][0], t.pts[0][1]); octx.lineTo(z[0] + 0.1, z[1]); }
      octx.stroke();
      /* direction arrow for push/pull */
      if ((t.mode === 'push' || t.mode === 'pull') && t.pts.length > 1) {
        var a = toView(t.pts[0][0], t.pts[0][1]), b = toView(t.pts[t.pts.length - 1][0], t.pts[t.pts.length - 1][1]);
        var ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
        if (t.mode === 'pull') ang += Math.PI;
        octx.strokeStyle = 'rgba(' + col + ',0.9)';
        octx.lineWidth = 2;
        octx.beginPath();
        octx.moveTo(b[0], b[1]);
        octx.lineTo(b[0] - Math.cos(ang - 0.45) * 12, b[1] - Math.sin(ang - 0.45) * 12);
        octx.moveTo(b[0], b[1]);
        octx.lineTo(b[0] - Math.cos(ang + 0.45) * 12, b[1] - Math.sin(ang + 0.45) * 12);
        octx.stroke();
      }
    }
    function draw() {
      if (!overlay || !place()) return;
      octx.setTransform(1, 0, 0, 1, 0, 0);
      octx.clearRect(0, 0, overlay.width, overlay.height);
      octx.fillStyle = 'rgba(0,0,0,0.004)';
      octx.fillRect(0, 0, 1, 1);
      octx.setTransform(overlay.width / (overlay.clientWidth || overlay.width), 0, 0, overlay.height / (overlay.clientHeight || overlay.height), 0, 0);
      if (!state.holdOriginal) {
        con().strokes.forEach(function (t) { drawStroke(t, false); });
        if (drag) drawStroke(drag, true);
        if (hover && mode) {
          var hh = toView(hover[0], hover[1]), vs = viewScale();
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
      var s = con();
      $('contourBefore').setAttribute('aria-pressed', String(before));
      $('contourBefore').classList.toggle('active', before);
      $('contourBox').classList.toggle('modified', CT.hasStrokes(s));
      $('contourHint').textContent = before ? 'Showing the original shape, without contouring.'
        : mode ? MODES[mode].hint
          : !s.on ? 'Contouring is switched off. Your strokes are kept.'
            : !CT.hasStrokes(s) ? 'Pick Push, Pull, Expand or Contract, then brush over the area to shape.'
              : s.strokes.length + ' stroke' + (s.strokes.length === 1 ? '' : 's') + ' applied. Restore brushes the original shape back.';
    }
    function sync() {
      var s = con();
      $('contourOn').checked = s.on;
      $('contourProtect').checked = s.protectBg;
      document.querySelectorAll('[data-contour-mode]').forEach(function (b) {
        var on2 = b.dataset.contourMode === mode;
        b.classList.toggle('active', on2);
        b.setAttribute('aria-pressed', String(on2));
      });
      marks();
    }

    return {
      enter: function () { open = true; sync(); draw(); },
      leave: function () {
        open = false; mode = null; drag = null; hover = null;
        if (overlay) overlay.hidden = true;
        if (before) { before = false; marks(); app.requestRender(); }
        sync();
      },
      tool: function () { return open && mode; },
      liveStroke: function () { return drag; },
      cancelDrag: function () { if (!drag) return false; drag = null; draw(); app.requestRender(); return true; },
      done: function () { mode = null; drag = null; sync(); draw(); },
      reset: function () { mode = null; drag = null; sync(); draw(); },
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

  global.PrismContourUI = { init: init };
})(typeof window !== 'undefined' ? window : globalThis);
