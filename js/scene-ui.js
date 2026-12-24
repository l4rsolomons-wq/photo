/* Prism Photo Editor — Background Studio and Silhouette Creator panels, the
   subject brush and its on-photo overlay (v2.0). UI only: pixels are handled
   by matte.js, background.js, silhouette.js and scene.js. */
(function (global) {
  'use strict';

  var TOOLS = {
    keep: { label: 'Keep', color: '80,220,140', hint: 'Draw a few lines over the subject. Colour and edges do the rest.' },
    remove: { label: 'Remove', color: '255,90,90', hint: 'Draw a few lines over background that was wrongly selected, or that looks like the subject.' },
    add: { label: 'Add', color: '90,160,255', hint: 'Paints exactly this area into the subject. For small corrections.' },
    erase: { label: 'Erase', color: '255,170,60', hint: 'Paints exactly this area out of the subject. For small corrections.' }
  };
  var SIZE = { keep: 14, remove: 14, add: 30, erase: 30 };

  function init(app) {
    var $ = app.$, state = app.state;
    var PSc = global.PhotoScene, BG = global.PhotoBackground, SL = global.PhotoSilhouette;
    var overlay = $('sceneOverlay'), ctx = overlay.getContext('2d');
    var panel = null;                  // 'backdrop' | 'silhouette' while one is open
    var tool = null, view = 'result', drag = null, hover = null, pointers = {}, uid = 0;
    var brush = { keep: SIZE.keep, remove: SIZE.remove, add: SIZE.add, erase: SIZE.erase };
    var tint = null, queued = false;

    function scene() { return state.scene; }
    function need() {
      if (state.image) return true;
      app.toast('Open a photo first — or load the sample.');
      return false;
    }
    /* one change = one undo step */
    function edit(fn) {
      if (!need()) return;
      app.pushHistory();
      fn(scene());
      app.afterEdit();
    }

    /* ---------------- coordinates (same mapping as the retouch tools) ---------------- */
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
    function radius(mode) { return Math.max(1, Math.round(sourceLong() * brush[mode] / 1000 * 10) / 10); }
    function round(p) { return [Math.round(p[0] * 10) / 10, Math.round(p[1] * 10) / 10]; }
    function stroke(m, r, pts) { return { id: 'S' + Date.now().toString(36) + (uid++), m: m, r: r, pts: pts.map(round) }; }

    /* ---------------- selection actions ---------------- */
    /* A rough start from the usual portrait framing: subject in the middle,
       background at the top and sides. These are ordinary brush strokes. */
    function quickSelect() {
      if (!need() || !app.frame()) return;
      var T = app.frame().T, long = sourceLong();
      function at(x, y) { return T.toSource(x * T.w, y * T.h); }
      var short = Math.min(T.w, T.h) / T.scale;
      var list = [
        stroke('remove', long * 0.012, [at(0.02, 0.8), at(0.02, 0.02), at(0.98, 0.02), at(0.98, 0.8)]),
        stroke('keep', short * 0.06, [at(0.5, 0.42), at(0.5, 0.94)]),
        stroke('keep', short * 0.03, [at(0.42, 0.68), at(0.58, 0.68)])
      ];
      busy(function () { edit(function (s) { s.strokes = list; }); app.toast('Rough selection made from the centre of the picture — check it and correct it.'); });
    }
    /* let the "working" label appear before the (synchronous) selection runs */
    function busy(fn) {
      $('toolChip').hidden = false;
      $('toolChip').textContent = 'Finding edges…';
      setTimeout(function () { fn(); sync(); draw(); }, 30);
    }

    function setTool(name) {
      tool = tool === name || !TOOLS[name] ? null : name;
      if (tool) { if (!need()) { tool = null; return; } app.prepare(); if (view === 'cutout') view = 'result'; }
      drag = null; hover = null;
      sync(); draw();
    }

    overlay.addEventListener('pointerdown', function (e) {
      if (!tool || !app.frame() || (e.pointerType === 'mouse' && e.button !== 0)) return;
      pointers[e.pointerId] = true;
      // a second finger means "pinch": drop the unfinished stroke
      if (Object.keys(pointers).length > 1) { drag = null; drawSoon(); return; }
      e.preventDefault();
      app.prepare();
      var p = toPhoto(e.clientX, e.clientY);
      drag = { id: e.pointerId, stroke: stroke(tool, radius(tool), [p]) };
      hover = p;
      try { overlay.setPointerCapture(e.pointerId); } catch (err) { /* synthetic events */ }
      draw();
    });
    overlay.addEventListener('pointermove', function (e) {
      if (!tool || !app.frame()) return;
      var p = toPhoto(e.clientX, e.clientY);
      if (e.pointerType !== 'touch') hover = p;
      if (drag && drag.id === e.pointerId) {
        hover = p;
        var pts = drag.stroke.pts, last = pts[pts.length - 1];
        if (Math.hypot(p[0] - last[0], p[1] - last[1]) >= Math.max(0.5, drag.stroke.r * 0.25)) pts.push(round(p));
      }
      drawSoon();
    });
    function release(e) {
      delete pointers[e.pointerId];
      if (!drag || drag.id !== e.pointerId) return;
      var d = drag;
      drag = null;
      if (e.pointerType === 'touch') hover = null;
      if (e.type === 'pointercancel') { draw(); return; }
      // removing where nothing is selected yet still counts: it guides the next "keep"
      busy(function () { edit(function (s) { s.strokes = s.strokes.concat([d.stroke]); }); });
    }
    window.addEventListener('pointerup', release);
    window.addEventListener('pointercancel', release);
    overlay.addEventListener('pointerleave', function (e) {
      if (!drag && e.pointerType !== 'touch') { hover = null; drawSoon(); }
    });

    /* ---------------- overlay ---------------- */
    function place() {
      var c = app.editCanvas, chip = $('toolChip');
      var on = !!panel && !!state.image && !!app.frame() && !state.cropMode && (!!tool || view !== 'result');
      overlay.hidden = !on;
      if (panel) {
        chip.hidden = !tool;
        if (tool) chip.textContent = 'Subject brush: ' + TOOLS[tool].label;
      }
      if (!on) return false;
      var w = c.clientWidth || c.width, h = c.clientHeight || c.height;
      overlay.style.left = c.offsetLeft + 'px'; overlay.style.top = c.offsetTop + 'px';
      overlay.style.width = w + 'px'; overlay.style.height = h + 'px';
      var k = Math.min(window.devicePixelRatio || 1, 2, 2048 / Math.max(w, h));
      var bw = Math.max(1, Math.round(w * k)), bh = Math.max(1, Math.round(h * k));
      if (overlay.width !== bw || overlay.height !== bh) { overlay.width = bw; overlay.height = bh; }
      return true;
    }
    /* red tint over the background, or a checkerboard cut-out */
    function drawSelection() {
      if (state.holdOriginal) return;
      var a = app.alpha();
      if (!a) return;
      var cut = view === 'cutout';
      var k = Math.min(1, (cut ? 1100 : 600) / Math.max(a.w, a.h));
      var w = Math.max(1, Math.round(a.w * k)), h = Math.max(1, Math.round(a.h * k));
      if (!tint || tint.data !== a.data || tint.cut !== cut) {
        var cv = document.createElement('canvas');
        cv.width = w; cv.height = h;
        var g = cv.getContext('2d'), img = g.createImageData(w, h), d = img.data;
        var cell = Math.max(4, Math.round(Math.max(w, h) / 60));
        for (var y = 0; y < h; y++) {
          var row = Math.min(a.h - 1, ((y + 0.5) * a.h / h) | 0) * a.w;
          for (var x = 0; x < w; x++) {
            var v = a.data[row + Math.min(a.w - 1, ((x + 0.5) * a.w / w) | 0)], o = (y * w + x) * 4;
            if (cut) {
              var c = (((x / cell) | 0) + ((y / cell) | 0)) & 1 ? 205 : 245;
              d[o] = d[o + 1] = d[o + 2] = c; d[o + 3] = 255 - v;
            } else { d[o] = 255; d[o + 1] = 45; d[o + 2] = 70; d[o + 3] = (255 - v) * 0.45; }
          }
        }
        g.putImageData(img, 0, 0);
        tint = { data: a.data, cut: cut, canvas: cv };
      }
      var f = app.frame(), L = f.layout, s = cssScale(), P = app.placement();
      ctx.drawImage(tint.canvas, ((L.dx - P.sx) * P.k + P.x) * s, ((L.dy - P.sy) * P.k + P.y) * s, L.dw * P.k * s, L.dh * P.k * s);
    }
    /* the hints painted so far, as thin lines */
    function drawStrokes() {
      if (!tool || state.holdOriginal) return;
      var list = drag ? scene().strokes.concat([drag.stroke]) : scene().strokes;
      var vs = viewScale();
      list.forEach(function (t) {
        var live = drag && t === drag.stroke;
        ctx.strokeStyle = 'rgba(' + TOOLS[t.m].color + ',' + (live ? 0.6 : 0.8) + ')';
        ctx.lineWidth = live ? Math.max(2, t.r * vs * 2) : 2.5;
        ctx.lineCap = 'round'; ctx.lineJoin = 'round';
        ctx.beginPath();
        t.pts.forEach(function (p, i) {
          var q = toView(p[0], p[1]);
          if (i) ctx.lineTo(q[0], q[1]); else ctx.moveTo(q[0], q[1]);
        });
        if (t.pts.length === 1) { var z = toView(t.pts[0][0], t.pts[0][1]); ctx.lineTo(z[0] + 0.1, z[1]); }
        ctx.stroke();
      });
      if (hover) {
        var h = toView(hover[0], hover[1]);
        ctx.strokeStyle = 'rgba(255,255,255,.9)'; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.arc(h[0], h[1], Math.max(2, radius(tool) * vs), 0, Math.PI * 2); ctx.stroke();
      }
    }
    function draw() {
      if (!place()) return;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, overlay.width, overlay.height);
      ctx.fillStyle = 'rgba(0,0,0,0.004)';       // an all-clear canvas is not always repainted
      ctx.fillRect(0, 0, 1, 1);
      ctx.setTransform(overlay.width / (overlay.clientWidth || overlay.width), 0, 0, overlay.height / (overlay.clientHeight || overlay.height), 0, 0);
      drawSelection();
      drawStrokes();
    }
    function drawSoon() {
      if (queued) return;
      queued = true;
      requestAnimationFrame(function () { queued = false; draw(); });
    }

    /* ---------------- panel controls ---------------- */
    function slider(host, label, min, max, def, get, set) {
      $(host).appendChild(app.makeSliderRow({ label: label, min: min, max: max, def: def, get: get, set: set }));
    }
    function group(key) { return function (name) { return function () { return scene()[key][name]; }; }; }
    var edgeGet = group('edge'), bgGet = group('bg'), silGet = group('sil');
    function setter(key, name) { return function (v) { scene()[key][name] = v; }; }
    var ed = PSc.edgeDefaults(), bd = BG.defaults(), sd = SL.defaults();

    Object.keys(TOOLS).forEach(function (k) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'ghost-btn scene-tool'; b.dataset.sceneTool = k;
      b.textContent = TOOLS[k].label;
      b.addEventListener('click', function () { setTool(k); });
      $('sceneTools').appendChild(b);
    });
    slider('sceneBrush', 'Brush size', 2, 150, SIZE.keep,
      function () { return brush[tool || 'keep']; }, function (v) { brush[tool || 'keep'] = v; drawSoon(); });
    $('sceneBrush').querySelector('.adj-reset').hidden = true;
    slider('sceneEdge', 'Snap to edges', 0, 100, ed.refine, edgeGet('refine'), setter('edge', 'refine'));
    slider('sceneEdge', 'Shrink / grow', -50, 50, ed.shift, edgeGet('shift'), setter('edge', 'shift'));
    slider('sceneEdge', 'Feather', 0, 100, ed.feather, edgeGet('feather'), setter('edge', 'feather'));
    slider('sceneEdge', 'Edge softness', 0, 100, ed.soft, edgeGet('soft'), setter('edge', 'soft'));
    $('sceneFill').addEventListener('change', function () {
      var on = this.checked;
      busy(function () { edit(function (s) { s.edge.fill = on; }); });
    });
    $('sceneQuick').addEventListener('click', quickSelect);
    $('sceneClear').addEventListener('click', function () { edit(function (s) { s.strokes = []; s.edge = PSc.edgeDefaults(); }); });
    $('sceneUndo').addEventListener('click', app.undo);
    $('sceneRedo').addEventListener('click', app.redo);
    $('sceneBefore').addEventListener('click', function () {
      if (!need()) return;
      var on = !state.holdOriginal;
      app.hold(on);
      this.setAttribute('aria-pressed', String(on));
      this.classList.toggle('toggle-on', on);
    });
    document.querySelectorAll('[data-scene-view]').forEach(function (b) {
      b.addEventListener('click', function () {
        if (!need()) return;
        view = b.dataset.sceneView;
        if (view !== 'result' && !PSc.selected(scene())) app.toast('Nothing is selected yet.');
        if (view === 'cutout') tool = null;
        if (view !== 'result') app.prepare();
        sync(); draw();
      });
    });

    /* colour pickers: live while picking, one undo step when done */
    function colour(id, key, name) {
      var before = null;
      $(id).addEventListener('input', function () {
        if (!state.image) return;
        before = before || app.snapshot();
        scene()[key][name] = this.value;
        app.requestRender();
      });
      $(id).addEventListener('change', function () {
        if (!state.image) return;
        before = before || app.snapshot();
        scene()[key][name] = this.value;
        app.commitIfChanged(before);
        before = null;
        app.afterEdit();
      });
    }

    /* Background Studio */
    document.querySelectorAll('[data-bg-mode]').forEach(function (b) {
      b.addEventListener('click', function () {
        var mode = b.dataset.bgMode;
        if (mode === 'image' && !scene().bg.image) { if (need()) $('bgFile').click(); return; }
        edit(function (s) { s.bg.mode = mode; });
      });
    });
    colour('bgColor', 'bg', 'color');
    colour('bgColor2', 'bg', 'color2');
    $('bgPick').addEventListener('click', function () { if (need()) $('bgFile').click(); });
    $('bgFile').addEventListener('change', function () {
      var file = this.files && this.files[0];
      this.value = '';
      if (!file) return;
      app.loadBackdrop(file).then(function (id) {
        edit(function (s) { s.bg.image = id; s.bg.mode = 'image'; });
      }).catch(function () { app.toast('Could not read that image. Try a JPEG, PNG, WebP or BMP file.'); });
    });
    slider('bgAngleRow', 'Angle', 0, 360, bd.angle, bgGet('angle'), setter('bg', 'angle'));
    slider('bgSliders', 'Blur', 0, 100, 0, bgGet('blur'), setter('bg', 'blur'));
    slider('bgSliders', 'Brightness', -100, 100, 0, bgGet('brightness'), setter('bg', 'brightness'));
    slider('bgSliders', 'Contrast', -100, 100, 0, bgGet('contrast'), setter('bg', 'contrast'));
    slider('bgSliders', 'Saturation', -100, 100, 0, bgGet('saturation'), setter('bg', 'saturation'));
    slider('bgSliders', 'Opacity', 0, 100, 100, bgGet('opacity'), setter('bg', 'opacity'));
    slider('bgSliders', 'Spill control', 0, 100, bd.spill, bgGet('spill'), setter('bg', 'spill'));
    $('bgReset').addEventListener('click', function () { edit(function (s) { s.bg = BG.defaults(); }); });

    /* Silhouette Creator */
    Object.keys(SL.STYLES).forEach(function (id) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'ghost-btn sil-style'; b.dataset.silStyle = id;
      b.textContent = SL.STYLES[id].name;
      b.addEventListener('click', function () {
        edit(function (s) { s.sil = SL.choose(s.sil, id); });
        if (!PSc.selected(scene())) app.toast('Select the subject first — tap Quick select or draw with Keep.');
      });
      $('silStyles').appendChild(b);
    });
    slider('silSliders', 'Strength', 0, 100, 100, silGet('strength'), setter('sil', 'strength'));
    slider('silSliders', 'Darkness', 0, 100, 100, silGet('darkness'), setter('sil', 'darkness'));
    slider('silSliders', 'Intensity', 0, 100, 100, silGet('intensity'), setter('sil', 'intensity'));
    slider('silRim', 'Rim light', 0, 100, 0, silGet('rim'), setter('sil', 'rim'));
    slider('silRim', 'Rim width', 0, 100, sd.rimWidth, silGet('rimWidth'), setter('sil', 'rimWidth'));
    colour('silRimColor', 'sil', 'rimColor');
    document.querySelectorAll('[data-sil-bg]').forEach(function (b) {
      b.addEventListener('click', function () { edit(function (s) { s.sil.bg = b.dataset.silBg; }); });
    });
    colour('silColor', 'sil', 'color');
    colour('silColor2', 'sil', 'color2');
    slider('silAngleRow', 'Angle', 0, 360, sd.angle, silGet('angle'), setter('sil', 'angle'));
    slider('silBgSliders', 'Brightness', -100, 100, 0, silGet('bgBright'), setter('sil', 'bgBright'));
    slider('silBgSliders', 'Contrast', -100, 100, 0, silGet('bgContrast'), setter('sil', 'bgContrast'));
    $('silOff').addEventListener('click', function () { edit(function (s) { s.sil = SL.defaults(); }); });

    /* ---------------- sync ---------------- */
    function press(sel, value, attr) {
      document.querySelectorAll(sel).forEach(function (b) {
        var on = b.dataset[attr] === value;
        b.classList.toggle('active', on);
        b.setAttribute('aria-pressed', String(on));
      });
    }
    function sync() {
      var s = scene(), has = PSc.selected(s);
      press('[data-scene-tool]', tool, 'sceneTool');
      press('[data-scene-view]', view, 'sceneView');
      press('[data-bg-mode]', s.bg.mode, 'bgMode');
      press('[data-sil-style]', s.sil.style, 'silStyle');
      press('[data-sil-bg]', s.sil.bg, 'silBg');
      $('sceneHint').textContent = tool ? TOOLS[tool].hint : has
        ? 'Subject selected. Check it with “Selection” or “Cut-out” and correct it with the brushes.'
        : 'Nothing selected yet, so nothing changes. Tap Quick select, or draw over the subject with Keep.';
      $('sceneBrush').hidden = !tool;
      $('sceneFill').checked = s.edge.fill;
      if (!state.holdOriginal) {
        $('sceneBefore').setAttribute('aria-pressed', 'false');
        $('sceneBefore').classList.remove('toggle-on');
      }
      $('bgColor').value = s.bg.color; $('bgColor2').value = s.bg.color2;
      $('bgColours').hidden = s.bg.mode !== 'color' && s.bg.mode !== 'gradient';
      $('bgColor2Wrap').hidden = s.bg.mode !== 'gradient';
      $('bgAngleRow').hidden = s.bg.mode !== 'gradient';
      $('bgPick').hidden = s.bg.mode !== 'image';
      $('silColor').value = s.sil.color; $('silColor2').value = s.sil.color2; $('silRimColor').value = s.sil.rimColor;
      $('silColours').hidden = s.sil.bg !== 'color' && s.sil.bg !== 'gradient';
      $('silColor2Wrap').hidden = s.sil.bg !== 'gradient';
      $('silAngleRow').hidden = s.sil.bg !== 'gradient';
      $('silControls').hidden = !s.sil.style;
    }

    return {
      /* open one of the two panels: the shared subject controls move into it */
      enter: function (name) {
        panel = name;
        $(name === 'backdrop' ? 'bgSelectSlot' : 'silSelectSlot').appendChild($('sceneSelect'));
        sync(); draw();
      },
      leave: function () {
        if (!panel) return;
        panel = null; tool = null; view = 'result'; drag = null; hover = null;
        overlay.hidden = true;
        $('toolChip').hidden = true;
        if (state.holdOriginal) app.hold(false);
        sync();
      },
      tool: function () { return panel && tool; },
      cancelDrag: function () { if (!drag) return false; drag = null; draw(); return true; },
      done: function () { tool = null; sync(); draw(); },
      reset: function () { tool = null; view = 'result'; drag = null; tint = null; sync(); draw(); },
      sync: sync,
      draw: draw
    };
  }

  global.PrismSceneUI = { init: init };
})(typeof window !== 'undefined' ? window : globalThis);
