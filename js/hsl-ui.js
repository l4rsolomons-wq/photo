/* Prism Photo Editor — HSL colour mixer view in the Adjust panel (v1.9).
   UI only: the colour maths lives in hsl.js. */
(function (global) {
  'use strict';

  var LABELS = { h: 'Hue', s: 'Saturation', l: 'Luminance' };

  function init(app) {
    var H = global.PhotoHSL, $ = app.$, state = app.state;
    var band = 'red', before = false;

    /* the mix is replaced, never edited in place: history keeps old ones */
    function set(id, key, v) {
      var next = H.copy(state.hsl);
      next[id][key] = Math.max(-100, Math.min(100, Math.round(v) || 0));
      state.hsl = next;
    }
    function changed() {
      app.syncSliders();
      app.requestRender();
      app.updateStatus();
    }
    /* one action, one undo step */
    function edit(fn) {
      if (!state.image) { app.toast('Open a photo first — or load the sample.'); return; }
      var was = app.snapshot();
      fn();
      app.commitIfChanged(was);
      changed();
    }
    function hsl(h, s, l) { return 'hsl(' + ((h + 360) % 360) + ',' + s + '%,' + l + '%)'; }
    function current() { return H.BANDS.filter(function (b) { return b.id === band; })[0]; }

    function sync() {
      var b = current();
      document.querySelectorAll('[data-hsl]').forEach(function (chip) {
        var id = chip.dataset.hsl, on = id === band, mod = H.bandActive(state.hsl, id);
        chip.classList.toggle('active', on);
        chip.classList.toggle('modified', mod);
        chip.setAttribute('aria-pressed', String(on));
        chip.setAttribute('aria-label', chip.textContent + (mod ? ', adjusted' : ''));
      });
      $('hslName').textContent = b.name;
      $('btnHslResetColour').textContent = 'Reset ' + b.name;
      $('btnHslResetColour').disabled = !H.bandActive(state.hsl, band);
      $('btnHslResetAll').disabled = !H.isActive(state.hsl);
      var btn = $('btnHslBefore');
      btn.classList.toggle('toggle-on', before);
      btn.setAttribute('aria-pressed', String(before));
      btn.textContent = before ? 'Showing before' : 'Show before';
      // the slider tracks show what each slider does to the chosen colour
      var style = $('hslSliders').style, d = H.HUE_DEGREES;
      style.setProperty('--hsl-h', 'linear-gradient(90deg,' + [hsl(b.hue - d, 75, 55), hsl(b.hue, 75, 55), hsl(b.hue + d, 75, 55)].join() + ')');
      style.setProperty('--hsl-s', 'linear-gradient(90deg,' + hsl(b.hue, 0, 55) + ',' + hsl(b.hue, 95, 55) + ')');
      style.setProperty('--hsl-l', 'linear-gradient(90deg,' + hsl(b.hue, 70, 22) + ',' + hsl(b.hue, 80, 78) + ')');
    }

    function showBefore(on) {
      if (before === on) return;
      before = on;
      sync();
      app.requestRender();
    }

    H.BANDS.forEach(function (b) {
      var chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'ghost-btn hsl-chip';
      chip.dataset.hsl = b.id;
      chip.style.setProperty('--chip', hsl(b.hue, 85, 55));
      chip.innerHTML = '<span class="hsl-dot" aria-hidden="true"></span>' + b.name;
      chip.addEventListener('click', function () { band = b.id; app.syncSliders(); });
      $('hslChips').appendChild(chip);
    });
    H.KEYS.forEach(function (key) {
      var row = app.makeSliderRow({
        label: LABELS[key], min: -100, max: 100, def: 0,
        get: function () { return state.hsl[band][key]; },
        set: function (v) { set(band, key, v); showBefore(false); sync(); }
      });
      row.classList.add('hsl-' + key);
      $('hslSliders').appendChild(row);
    });
    $('btnHslBefore').addEventListener('click', function () {
      if (!state.image) { app.toast('Open a photo first — or load the sample.'); return; }
      showBefore(!before);
    });
    $('btnHslResetColour').addEventListener('click', function () {
      showBefore(false);
      edit(function () { H.KEYS.forEach(function (k) { set(band, k, 0); }); });
    });
    $('btnHslResetAll').addEventListener('click', function () {
      showBefore(false);
      edit(function () { state.hsl = H.identity(); });
      app.toast('HSL mixer reset (Undo brings it back)');
    });

    // shown only once it works (an older cached app.js never gets this far)
    $('tabHsl').hidden = false;
    sync();

    return {
      sync: sync,
      before: function () { return before; },
      showAfter: function () { showBefore(false); }
    };
  }

  global.PrismHslUI = { init: init };
})(window);
