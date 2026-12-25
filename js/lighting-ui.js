/* Prism Photo Editor — Lighting Studio panel (v2.1). UI only; see lighting.js. */
(function (global) {
  'use strict';

  var SLIDERS = {
    hi: [['amount', 'Intensity'], ['threshold', 'Threshold'], ['softness', 'Softness'], ['spread', 'Spread'],
      ['warmth', 'Warmth'], ['tint', 'Tint'], ['rolloff', 'Roll-off'], ['protect', 'Protection']],
    sh: [['amount', 'Intensity'], ['depth', 'Depth'], ['threshold', 'Threshold'], ['softness', 'Softness'],
      ['warmth', 'Warm / cool'], ['tint', 'Tint'], ['falloff', 'Fall-off'], ['protect', 'Black point']],
    dir: [['amount', 'Intensity'], ['angle', 'Direction'], ['x', 'Across'], ['y', 'Down'],
      ['spread', 'Spread'], ['falloff', 'Fall-off'], ['softness', 'Softness']]
  };
  var TITLES = { hi: 'highlight', sh: 'shadow', dir: 'light' };

  function init(app) {
    var $ = app.$, state = app.state, LS = global.PhotoLighting;
    var before = false;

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

    LS.PRESETS.forEach(function (p) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'ghost-btn'; b.dataset.lightPreset = p.id;
      b.textContent = p.name; b.title = p.desc;
      b.addEventListener('click', function () {
        edit(function () { state.lighting = LS.preset(p.id); });
      });
      $('lightPresets').appendChild(b);
    });

    function slider(host, label, aria, min, max, def, get, set) {
      var row = app.makeSliderRow({ label: label, min: min, max: max, def: def, get: get, set: set });
      // section-specific names for screen readers: several sliders share a label
      row.querySelector('input[type=range]').setAttribute('aria-label', aria);
      row.querySelector('input[type=number]').setAttribute('aria-label', aria + ' value');
      row.querySelector('.adj-reset').setAttribute('aria-label', 'Reset ' + aria);
      $(host).appendChild(row);
    }
    function changed() {
      state.lighting.on = true;               // moving a control shows its effect
      $('lightOn').checked = true;
      before = false;
      marks();
    }
    slider('lightMaster', 'Strength', 'Lighting strength', 0, 100, 100,
      function () { return state.lighting.amount; }, function (v) { state.lighting.amount = v; changed(); });
    Object.keys(SLIDERS).forEach(function (sec) {
      SLIDERS[sec].forEach(function (s) {
        var key = s[0], signed = key === 'warmth' || key === 'tint';
        slider('light-' + sec, s[1], TITLES[sec] + ' ' + s[1].toLowerCase(), signed ? -100 : 0, key === 'angle' ? 360 : 100,
          LS.SECTIONS[sec][key],
          function () { return state.lighting[sec][key]; },
          function (v) { state.lighting[sec][key] = v; changed(); });
      });
    });

    $('lightOn').addEventListener('change', function () {
      var on = this.checked;
      if (!need()) { this.checked = true; return; }
      edit(function () { state.lighting.on = on; });
    });
    $('lightBefore').addEventListener('click', function () {
      if (!need()) return;
      before = !before;
      marks();
      app.requestRender();
    });
    $('lightReset').addEventListener('click', function () { edit(function () { state.lighting = LS.defaults(); }); });
    document.querySelectorAll('[data-light-reset]').forEach(function (b) {
      b.addEventListener('click', function () {
        var sec = b.dataset.lightReset;
        edit(function () { state.lighting[sec] = LS.section(sec); });
      });
    });

    function marks() {
      var s = state.lighting;
      document.querySelectorAll('[data-light-preset]').forEach(function (b) {
        var on = b.dataset.lightPreset === s.preset;
        b.classList.toggle('active', on);
        b.setAttribute('aria-pressed', String(on));
      });
      $('lightBefore').setAttribute('aria-pressed', String(before));
      $('lightBefore').classList.toggle('active', before);
      ['hi', 'sh', 'dir'].forEach(function (sec) {
        $('lightBox-' + sec).classList.toggle('modified', LS.sectionActive(s, sec));
      });
      $('lightHint').textContent = before ? 'Showing the photo without the Lighting Studio.'
        : !s.on ? 'Lighting is switched off. Your settings are kept.'
          : s.preset ? 'Preset applied — every slider below stays adjustable.'
            : 'Pick a preset, or raise an Intensity slider.';
    }
    function sync() { $('lightOn').checked = state.lighting.on; marks(); }

    return {
      sync: sync,
      before: function () { return before; },
      showAfter: function () {
        if (!before) return;
        before = false;
        marks();
        app.requestRender();
      }
    };
  }

  global.PrismLightingUI = { init: init };
})(typeof window !== 'undefined' ? window : globalThis);
