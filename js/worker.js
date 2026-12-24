/* Prism render worker — off-thread preview rendering for heavy effects.
   Loads the same classical engine + preset definitions as the page.
   The page falls back to main-thread rendering whenever workers are
   unavailable (e.g. file://), so this is purely progressive enhancement. */
(function () {
  'use strict';

  if (typeof importScripts === 'function') {
    try {
      importScripts('presets.js');
      importScripts('collections.js');
      importScripts('looks.js');
      importScripts('engine.js');
    } catch (e) { /* globals may already exist in test harnesses */ }
  }

  var smoothCache = {};

  function handle(msg) {
    var E = globalThis.PhotoEngine;
    var src = {
      data: new Uint8ClampedArray(msg.data),
      width: msg.width,
      height: msg.height
    };
    var strength01 = msg.strength / 100;
    var preset = msg.preset || { params: {}, fx: {} };
    var fxRes = E.stageFx(src, preset.fx, strength01, msg.fxOverrides, {
      smoothCache: smoothCache,
      smoothKey: msg.smoothKey || ''
    });
    var params = E.buildParams(preset, strength01, msg.manual, msg.fxOverrides);
    var out = E.stageAdjust(fxRes, params);
    globalThis.postMessage(
      { token: msg.token, width: out.width, height: out.height, data: out.data.buffer },
      [out.data.buffer]
    );
  }

  globalThis.onmessage = function (e) {
    try {
      handle(e.data || {});
    } catch (err) {
      globalThis.postMessage({ token: e.data && e.data.token, error: String(err && err.message || err) });
    }
  };
})();
