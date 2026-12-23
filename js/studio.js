/* Prism Photo Editor — Enhance, Resize and Export panel controllers (v1.3).
   Pure UI wiring: pixel work lives in enhance.js / resize.js and app.js. */
(function (global) {
  'use strict';

  var EXPORT_PRESETS = {
    max: { format: 'image/png', quality: 100, cap: 0 },
    high: { format: 'image/jpeg', quality: 92, cap: 0 },
    balanced: { format: 'image/jpeg', quality: 82, cap: 0 },
    small: { format: 'image/jpeg', quality: 65, cap: 1280 },
    whatsapp: { format: 'image/jpeg', quality: 85, cap: 1920 }
  };

  function init(app) {
    var En = global.PhotoEnhance, R = global.PhotoResize;
    var $ = app.$, state = app.state;
    var estimateTimer = null, estimateToken = 0, lastPreviewKind = null;

    function needImage() {
      if (state.image) return true;
      app.toast('Open a photo first — or load the sample.');
      return false;
    }

    /* ---------------- enhance ---------------- */
    function profileMatches(id) {
      var p = En.fromProfile(id), e = state.enhance;
      return e.profile === id && e.auto === p.auto && En.KEYS.every(function (k) { return e.values[k] === p.values[k]; });
    }
    En.PROFILES.forEach(function (p) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'profile-btn';
      b.dataset.profile = p.id;
      b.textContent = p.name;
      b.addEventListener('click', function () {
        if (!needImage()) return;
        app.pushHistory();
        var strength = state.enhance.strength;
        state.enhance = En.fromProfile(p.id);
        if (strength > 0) state.enhance.strength = strength;
        app.afterEdit();
        app.toast('Enhancement: ' + p.name);
      });
      $('profileGrid').appendChild(b);
    });
    $('enhanceStrength').appendChild(app.makeSliderRow({
      label: 'Strength', min: 0, max: 100, def: 100,
      get: function () { return state.enhance.strength; },
      set: function (v) { state.enhance.strength = v; }
    }));
    var GROUPS = { light: 'Light', color: 'Colour & white balance', detail: 'Detail' };
    var lastGroup = null;
    En.DEFS.forEach(function (d) {
      if (d[4] !== lastGroup) {
        lastGroup = d[4];
        var h = document.createElement('h3');
        h.className = 'group-title';
        h.textContent = GROUPS[lastGroup];
        $('enhanceSliders').appendChild(h);
      }
      var key = d[0];
      var row = app.makeSliderRow({
        label: d[1], min: d[2], max: d[3], def: 0,
        get: function () { return state.enhance.values[key]; },
        set: function (v) { state.enhance.values[key] = v; }
      });
      row.dataset.enhance = key;
      $('enhanceSliders').appendChild(row);
    });
    $('enhanceSliders').addEventListener('change', describeEnhance);
    $('enhanceStrength').addEventListener('change', describeEnhance);
    $('btnResetEnhance').addEventListener('click', function () {
      if (!needImage()) return;
      app.pushHistory();
      state.enhance = En.defaults();
      app.afterEdit();
      app.toast('Enhancement removed');
    });
    function describeEnhance() {
      var el = $('enhanceInfo');
      var e = state.enhance;
      document.querySelectorAll('.profile-btn').forEach(function (b) {
        b.classList.toggle('active', profileMatches(b.dataset.profile));
      });
      if (!state.image || !En.isActive(e)) { el.textContent = ''; return; }
      if (!e.auto) { el.textContent = 'Manual enhancement at ' + e.strength + '% strength.'; return; }
      var a = app.analysis();
      var auto = En.autoValues(a);
      var parts = [];
      En.DEFS.forEach(function (d) {
        var v = Math.round(auto[d[0]] * e.auto / 100 * e.strength / 100);
        if (v) parts.push(d[1].toLowerCase() + ' ' + (v > 0 ? '+' : '') + v);
      });
      el.textContent = 'Detected: ' + En.describe(a) + '. Auto correction: ' + (parts.join(', ') || 'none needed') + '.';
    }

    /* ---------------- resize ---------------- */
    var sel = $('resizePreset');
    function option(value, text, parent) {
      var o = document.createElement('option');
      o.value = value; o.textContent = text;
      parent.appendChild(o);
      return o;
    }
    option('none', 'Original size (no resize)', sel);
    var groups = {};
    R.PRESETS.forEach(function (p) {
      if (!groups[p.group]) {
        groups[p.group] = document.createElement('optgroup');
        groups[p.group].label = p.group;
        sel.appendChild(groups[p.group]);
      }
      option(p.id, p.name + ' — ' + p.w + ' × ' + p.h, groups[p.group]);
    });
    option('custom', 'Custom size', sel);

    function ensureResize() {
      if (!state.resize) {
        var c = app.cropDims();
        var size = R.limitSize(c.w, c.h);
        state.resize = { preset: 'custom', width: size.w, height: size.h, mode: 'contain', px: 50, py: 50,
          bg: $('resizeBg').value, lock: $('resizeLock').checked, noUpscale: false };
      }
      return state.resize;
    }
    /* apply a change to the resize settings as one undo step */
    function edit(fn) {
      if (!needImage()) { syncResize(); return; }
      app.pushHistory();
      fn(ensureResize());
      app.afterEdit();
    }
    sel.addEventListener('change', function () {
      var id = sel.value;
      if (!needImage()) { syncResize(); return; }
      app.pushHistory();
      if (id === 'none') state.resize = null;
      else {
        var r = ensureResize();
        var p = R.preset(id);
        r.preset = id;
        if (p) {
          r.width = p.w; r.height = p.h; r.mode = p.mode; r.noUpscale = p.noUpscale;
          r.px = 50; r.py = 50;
        }
      }
      app.afterEdit();
    });
    function dimension(key, other) {
      return function (ev) {
        var v = parseInt(ev.target.value, 10);
        if (!(v > 0)) { syncResize(); return; }
        edit(function (r) {
          var ratio = r.width / r.height;
          r[key] = Math.min(R.MAX_SIDE, v);
          if (r.lock) {
            r[other] = Math.max(1, Math.round(key === 'width' ? r[key] / ratio : r[key] * ratio));
          }
          var size = R.limitSize(r.width, r.height);
          r.width = size.w; r.height = size.h;
          r.preset = 'custom'; r.noUpscale = false;
        });
      };
    }
    $('resizeW').addEventListener('change', dimension('width', 'height'));
    $('resizeH').addEventListener('change', dimension('height', 'width'));
    $('resizePct').addEventListener('change', function (ev) {
      var v = parseFloat(ev.target.value);
      if (!(v > 0)) { syncResize(); return; }
      edit(function (r) {
        var c = app.cropDims();
        var size = R.limitSize(c.w * Math.min(800, v) / 100, c.h * Math.min(800, v) / 100);
        r.width = size.w; r.height = size.h; r.mode = 'contain'; r.preset = 'custom'; r.noUpscale = false;
      });
    });
    $('resizeLock').addEventListener('change', function () {
      if (state.resize) state.resize.lock = $('resizeLock').checked;
    });
    $('resizeMode').addEventListener('change', function () {
      edit(function (r) { r.mode = $('resizeMode').value; });
    });
    $('resizeBg').addEventListener('change', function () {
      edit(function (r) { r.bg = $('resizeBg').value; });
    });
    document.querySelectorAll('#resizeBgRow .swatch').forEach(function (b) {
      b.addEventListener('click', function () { edit(function (r) { r.bg = b.dataset.bg; }); });
    });
    [['px', 'Pan ↔'], ['py', 'Pan ↕']].forEach(function (d) {
      var row = app.makeSliderRow({
        label: d[1], min: 0, max: 100, def: 50,
        get: function () { return state.resize ? state.resize[d[0]] : 50; },
        set: function (v) { if (state.resize) state.resize[d[0]] = v; }
      });
      row.dataset.position = d[0];
      $('resizePosition').appendChild(row);
    });
    $('resampleQuality').addEventListener('change', function () {
      state.resample = $('resampleQuality').value;
      app.requestRender();
    });
    $('btnResetResize').addEventListener('click', function () {
      if (!needImage() || !state.resize) return;
      app.pushHistory();
      state.resize = null;
      app.afterEdit();
      app.toast('Original size restored');
    });
    $('btnResizeExport').addEventListener('click', app.openExport);

    function syncResize() {
      var r = state.resize;
      var summary = $('resizeSummary');
      sel.value = r ? r.preset : 'none';
      $('resizeMode').value = r ? r.mode : 'contain';
      $('resampleQuality').value = state.resample;
      if (r) { $('resizeBg').value = r.bg; $('resizeLock').checked = r.lock; }
      $('resizePosition').hidden = !(r && (r.mode === 'cover' || r.mode === 'crop'));
      $('resizeBgRow').hidden = !(r && r.mode === 'pad');
      if (!state.image) {
        summary.textContent = 'Open a photo to resize it.';
        $('resizeWarn').hidden = true;
        return;
      }
      var c = app.cropDims(), lay = app.outputLayout();
      var orig = state.image.w + ' × ' + state.image.h;
      summary.innerHTML = 'Original: <strong>' + orig + '</strong>' +
        (c.w !== state.image.w || c.h !== state.image.h ? '<br>After crop / rotate: <strong>' + c.w + ' × ' + c.h + '</strong>' : '') +
        '<br>Output: <strong>' + lay.outW + ' × ' + lay.outH + '</strong>';
      $('resizeW').value = r ? r.width : c.w;
      $('resizeH').value = r ? r.height : c.h;
      $('resizePct').value = Math.round(lay.dw / lay.sw * 100);
      var warn = '';
      if (r && r.mode === 'stretch' && Math.abs((lay.outW / lay.outH) / (c.w / c.h) - 1) > 0.01) {
        warn = 'Stretch changes the proportions: people and objects will look distorted.';
      } else if (lay.dw > lay.sw * 1.02 || lay.dh > lay.sh * 1.02) {
        warn = 'This enlarges the photo. Interpolation smooths the result but cannot add real detail.';
      }
      $('resizeWarn').textContent = warn;
      $('resizeWarn').hidden = !warn;
    }

    /* circular profile crop and device-style wallpaper / status previews */
    function drawPreview() {
      var r = state.resize;
      var p = r ? R.preset(r.preset) : null;
      var kind = p && p.view;
      var box = $('resizePreview');
      box.hidden = !(kind && state.image && !state.cropMode);
      if (box.hidden) { lastPreviewKind = null; return; }
      var frame = $('pvFrame'), cv = $('pvCanvas'), src = app.editCanvas;
      if (kind !== lastPreviewKind) {
        frame.className = 'pv-frame ' + kind;
        lastPreviewKind = kind;
      }
      // device screens are taller than 9:16; like a phone, fill and trim
      var vw = 300, vh = kind === 'circle' ? 300 : 600;
      cv.width = vw; cv.height = vh;
      var k = Math.max(vw / src.width, vh / src.height);
      cv.getContext('2d').drawImage(src, (vw - src.width * k) / 2, (vh - src.height * k) / 2, src.width * k, src.height * k);
      $('pvCaption').textContent = kind === 'circle' ? 'Circular crop preview — corners will be hidden.'
        : (kind === 'chat' ? 'Chat wallpaper preview (illustrative).' : 'Full-screen story / status preview (illustrative).');
    }

    /* ---------------- export presets + size report ---------------- */
    $('exportPresets').addEventListener('click', function (ev) {
      var b = ev.target.closest('.xp-btn');
      if (!b) return;
      var p = EXPORT_PRESETS[b.dataset.xp];
      var orig = document.querySelector('input[name="outsize"][value="orig"]');
      orig.checked = true;
      $('customWidth').disabled = true;
      $('formatRow').querySelector('[data-format="' + p.format + '"]').click();
      $('qualityRange').value = p.quality;
      $('qualityOut').textContent = p.quality + '%';
      app.setExportCap(p.cap);
      document.querySelectorAll('.xp-btn').forEach(function (x) { x.classList.toggle('active', x === b); });
      app.updateExport();
    });
    // a manual change means no export preset is selected any more
    function manualExport(ev) {
      if (!ev.isTrusted) return; // preset buttons click the format buttons themselves
      document.querySelectorAll('.xp-btn').forEach(function (x) { x.classList.remove('active'); });
    }
    $('formatRow').addEventListener('click', manualExport);
    $('sizeOptions').addEventListener('change', manualExport);
    $('qualityRange').addEventListener('input', manualExport);

    function encode(canvas, done) {
      if (!canvas.toBlob) { done(null); return; }
      canvas.toBlob(done, app.format(), app.quality());
    }
    function exportChanged() {
      $('actualText').textContent = 'Actual size: not measured yet';
      if ($('exportModal').hidden || !state.image) return;
      var token = ++estimateToken;
      $('estimateText').textContent = 'Estimated size: calculating…';
      clearTimeout(estimateTimer);
      estimateTimer = setTimeout(function () {
        var d = app.dims(), cv = app.editCanvas;
        encode(cv, function (blob) {
          if (token !== estimateToken) return;
          if (!blob) { $('estimateText').textContent = 'Estimated size: unavailable in this browser'; return; }
          var est = blob.size * (d.w * d.h) / Math.max(1, cv.width * cv.height);
          $('estimateText').textContent = 'Estimated size: ≈ ' + app.fmtBytes(Math.round(est)) + ' (from the preview)';
        });
      }, 150);
    }
    $('btnMeasure').addEventListener('click', function () {
      if (!needImage()) return;
      var token = estimateToken;
      $('actualText').textContent = 'Actual size: rendering…';
      setTimeout(function () {
        try {
          var out = app.renderExport(app.dims(), app.format());
          encode(out, function (blob) {
            if (token !== estimateToken) return;
            $('actualText').textContent = blob
              ? 'Actual size: ' + app.fmtBytes(blob.size) + ' · ' + out.width + ' × ' + out.height + ' ' + app.formatExt(blob.type || app.format()).toUpperCase()
              : 'Actual size: could not encode this format';
          });
        } catch (err) {
          $('actualText').textContent = 'Actual size: rendering failed (image too large?)';
        }
      }, 40);
    });
    function exported(name, w, h, size) {
      var el = $('lastExport');
      el.hidden = false;
      el.textContent = 'Last export: ' + name + ' · ' + w + ' × ' + h + ' · ' + app.fmtBytes(size) + ' (actual)';
    }

    document.querySelectorAll('[data-export]').forEach(function (b) {
      b.addEventListener('click', app.openExport);
    });

    function sync() {
      describeEnhance();
      syncResize();
      drawPreview();
    }
    function afterRender() {
      syncResize();
      drawPreview();
    }
    sync();
    return { sync: sync, afterRender: afterRender, exportChanged: exportChanged, exported: exported };
  }

  global.PrismStudio = { init: init, EXPORT_PRESETS: EXPORT_PRESETS };
})(typeof window !== 'undefined' ? window : globalThis);
