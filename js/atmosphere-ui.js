/* Prism Photo Editor — Atmosphere Studio panel (v2.3). UI only; see atmosphere.js.
   Soft Focus / Halation / Bloom honour the scope mask (subject, background or
   painted); the vignette is framing and always applies. Includes the painted
   mask brush (Add / Erase strokes in original-photo pixels). */
(function (global) {
  'use strict';

  var SLIDERS = {
    soft: [['amount', 'Strength'], ['radius', 'Radius'], ['diffusion', 'Diffusion'],
      ['detail', 'Detail preservation'], ['hiSoft', 'Highlight softness'], ['shSoft', 'Shadow softness'],
      ['opacity', 'Opacity']],
    halation: [['amount', 'Intensity'], ['threshold', 'Threshold'], ['radius', 'Radius'], ['spread', 'Spread'],
      ['hue', 'Colour'], ['warmth', 'Warmth'], ['opacity', 'Opacity'], ['protect', 'Highlight protection']],
    bloom: [['amount', 'Intensity'], ['threshold', 'Threshold'], ['radius', 'Radius'], ['spread', 'Spread'],
      ['softness', 'Softness'], ['hue', 'Colour'], ['tint', 'Tint'], ['protect', 'Highlight protection']],
    vignette: [['amount', 'Strength'], ['radius', 'Radius'], ['feather', 'Feathering'],
      ['roundness', 'Roundness'], ['cx', 'Centre across'], ['cy', 'Centre down'],
      ['inner', 'Inner brightness'], ['outer', 'Outer darkness'], ['warmth', 'Warmth / cool tint']]
  };
  var TITLES = { soft: 'soft focus', halation: 'halation', bloom: 'bloom', vignette: 'vignette' };
  var ON_IDS = { soft: 'atmoSoftOn', halation: 'atmoHalOn', bloom: 'atmoBloOn', vignette: 'atmoVigOn' };

  function init(app) {
    var $ = app.$, state = app.state, AT = global.PhotoAtmosphere;
    var before = false, open = false;
    var maskTool = null, drag = null, hover = null, pointers = {}, uid = 0;
    var brushSize = 30, brushSoft = 45;
    var overlay = $('atmoOverlay'), octx = overlay ? overlay.getContext('2d') : null;
    var showMask = false, tint = null, queued = false;

    function atm() { return state.atmosphere; }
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

    AT.PRESETS.forEach(function (p) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'ghost-btn'; b.dataset.atmoPreset = p.id;
      b.textContent = p.name; b.title = p.desc;
      b.addEventListener('click', function () {
        edit(function () {
          var keep = { scope: atm().scope, strokes: atm().strokes, invert: atm().invert };
          state.atmosphere = AT.preset(p.id);
          state.atmosphere.scope = keep.scope; state.atmosphere.strokes = keep.strokes; state.atmosphere.invert = keep.invert;
        });
      });
      $('atmoPresets').appendChild(b);
    });

    function slider(host, label, aria, min, max, def, get, set) {
      var row = app.makeSliderRow({ label: label, min: min, max: max, def: def, get: get, set: set });
      row.querySelector('input[type=range]').setAttribute('aria-label', aria);
      row.querySelector('input[type=number]').setAttribute('aria-label', aria + ' value');
      row.querySelector('.adj-reset').setAttribute('aria-label', 'Reset ' + aria);
      $(host).appendChild(row);
    }
    function secChanged(sec) {
      var onEl = $(ON_IDS[sec]);
      if (onEl) onEl.checked = true;
      atm()[sec].on = true;
      atm().on = true;
      $('atmoOn').checked = true;
      before = false;
      marks();
    }
    slider('atmoMaster', 'Strength', 'Atmosphere strength', 0, 100, 100,
      function () { return atm().amount; }, function (v) {
        atm().amount = v;
        atm().on = true;
        $('atmoOn').checked = true;
        before = false;
        marks();
      });
    Object.keys(SLIDERS).forEach(function (sec) {
      SLIDERS[sec].forEach(function (s) {
        var key = s[0];
        var signed = key === 'warmth';
        slider('atmo-' + sec, s[1], TITLES[sec] + ' ' + s[1].toLowerCase(), signed ? -100 : 0,
          key === 'hue' ? 360 : 100, AT.SECTIONS[sec][key],
          function () { return atm()[sec][key]; },
          function (v) { atm()[sec][key] = v; secChanged(sec); });
      });
    });
    Object.keys(ON_IDS).forEach(function (sec) {
      $(ON_IDS[sec]).addEventListener('change', function () {
        var on = this.checked;
        edit(function () {
          atm()[sec].on = on;
          if (on && !atm()[sec].amount) atm()[sec].amount = AT.SECTIONS[sec].amount || 40;
        });
      });
    });
    $('atmoBloomBlend').addEventListener('change', function () {
      var v = +this.value;
      edit(function () { atm().bloom.blend = v; atm().bloom.on = true; atm().on = true; });
    });
    $('atmoVigShape').addEventListener('change', function () {
      var v = +this.value;
      edit(function () { atm().vignette.shape = v; atm().vignette.on = true; atm().on = true; });
    });

    $('atmoOn').addEventListener('change', function () {
      var on = this.checked;
      if (!need()) { this.checked = true; return; }
      edit(function () { atm().on = on; });
    });
    $('atmoBefore').addEventListener('click', function () {
      if (!need()) return;
      before = !before;
      marks();
      app.requestRender();
    });
    $('atmoReset').addEventListener('click', function () {
      edit(function () { state.atmosphere = AT.defaults(); maskTool = null; tint = null; });
      draw();
    });
    document.querySelectorAll('[data-atmo-reset]').forEach(function (b) {
      b.addEventListener('click', function () {
        var sec = b.dataset.atmoReset;
        edit(function () { atm()[sec] = AT.section(sec); });
      });
    });

    /* ---------------- scope + painted mask ---------------- */
    $('atmoScope').addEventListener('change', function () {
      var v = this.value;
      edit(function () { atm().scope = v; });
      sync();
    });
    $('atmoInvert').addEventListener('change', function () {
      var on = this.checked;
      edit(function () { atm().invert = on; });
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
      return { id: 'A' + Date.now().toString(36) + (uid++), pts: pts.map(round), r: brushR(),
        h: Math.round((1 - brushSoft / 100) * 100) / 100, s: 1, erase: !!erase };
    }
    function setMaskTool(t) {
      maskTool = maskTool === t ? null : t;
      if (maskTool) {
        if (!need()) { maskTool = null; return; }
        app.prepare();
        if (atm().scope !== 'paint') { app.pushHistory(); atm().scope = 'paint'; $('atmoScope').value = 'paint'; }
      }
      drag = null; hover = null;
      sync(); draw();
    }
    document.querySelectorAll('[data-atmo-mask]').forEach(function (b) {
      b.addEventListener('click', function () { setMaskTool(b.dataset.atmoMask); });
    });
    slider('atmoBrush', 'Mask brush size', 'Atmosphere mask brush size', 2, 150, 30,
      function () { return brushSize; }, function (v) { brushSize = v; drawSoon(); });
    $('atmoBrush').querySelector('.adj-reset').hidden = true;
    slider('atmoBrushSoft', 'Mask brush softness', 'Atmosphere mask brush softness', 0, 100, 45,
      function () { return brushSoft; }, function (v) { brushSoft = v; });
    $('atmoBrushSoft').querySelector('.adj-reset').hidden = true;
    $('atmoClearMask').addEventListener('click', function () {
      edit(function () { atm().strokes = []; });
      tint = null; draw();
    });
    $('atmoShowMask').addEventListener('click', function () {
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
        drag._pid = e.pointerId;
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
        edit(function () { atm().strokes = atm().strokes.concat([d]); });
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
      var s = AT.copy(atm());
      if (drag) s.strokes = s.strokes.concat([drag]);
      return s;
    }
    function drawTint() {
      if (!showMask || state.holdOriginal) return;
      var a = app.alphaNow(liveSettings());
      if (!a) return;
      var f = app.frame(), T = f.T;
      var key = a.length + ':' + (drag ? drag.id + drag.pts.length : 'x') + ':' + atm().strokes.length;
      if (!tint || tint.key !== key) {
        var k = Math.min(1, 600 / Math.max(T.w, T.h));
        var w = Math.max(1, Math.round(T.w * k)), h = Math.max(1, Math.round(T.h * k));
        var cv = document.createElement('canvas'); cv.width = w; cv.height = h;
        var g = cv.getContext('2d'), img = g.createImageData(w, h), dd = img.data;
        for (var y = 0; y < h; y++) {
          var row = Math.min(T.h - 1, ((y + 0.5) * T.h / h) | 0) * T.w;
          for (var x = 0; x < w; x++) {
            var v = a[row + Math.min(T.w - 1, ((x + 0.5) * T.w / w) | 0)], o = (y * w + x) * 4;
            dd[o] = 120; dd[o + 1] = 190; dd[o + 2] = 255; dd[o + 3] = v * 110;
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
        var list = drag ? atm().strokes.concat([drag]) : atm().strokes;
        var vs = viewScale();
        list.forEach(function (t) {
          var live = drag && t === drag;
          octx.strokeStyle = t.erase ? 'rgba(255,170,60,' + (live ? 0.6 : 0.8) + ')' : 'rgba(140,200,255,' + (live ? 0.6 : 0.8) + ')';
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
      var s = atm();
      document.querySelectorAll('[data-atmo-preset]').forEach(function (b) {
        var on2 = b.dataset.atmoPreset === s.preset;
        b.classList.toggle('active', on2);
        b.setAttribute('aria-pressed', String(on2));
      });
      $('atmoBefore').setAttribute('aria-pressed', String(before));
      $('atmoBefore').classList.toggle('active', before);
      Object.keys(AT.SECTIONS).forEach(function (sec) {
        var el = $('atmoBox-' + sec);
        if (el) el.classList.toggle('modified', AT.sectionActive(s, sec));
      });
      $('atmoHint').textContent = before ? 'Showing the photo without the Atmosphere Studio.'
        : !s.on ? 'Atmosphere is switched off. Your settings are kept.'
          : !AT.active(s) ? 'Switch an effect on, or pick a preset.'
            : s.scope === 'paint' && !s.strokes.length ? 'Painted mask: choose Add, then brush where the glow should apply.'
              : s.preset ? 'Preset applied — every slider below stays adjustable.'
                : 'Adjust each effect; the vignette frames the whole photo.';
    }
    function sync() {
      var s = atm();
      $('atmoOn').checked = s.on;
      $('atmoScope').value = s.scope;
      $('atmoInvert').checked = s.invert;
      $('atmoBloomBlend').value = String(s.bloom.blend | 0);
      $('atmoVigShape').value = String(s.vignette.shape | 0);
      Object.keys(ON_IDS).forEach(function (sec) { $(ON_IDS[sec]).checked = !!s[sec].on; });
      document.querySelectorAll('[data-atmo-mask]').forEach(function (b) {
        var on2 = b.dataset.atmoMask === maskTool;
        b.classList.toggle('active', on2);
        b.setAttribute('aria-pressed', String(on2));
      });
      $('atmoMaskTools').hidden = s.scope !== 'paint';
      $('atmoInvertRow').hidden = s.scope !== 'paint';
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

  global.PrismAtmosphereUI = { init: init };
})(typeof window !== 'undefined' ? window : globalThis);
