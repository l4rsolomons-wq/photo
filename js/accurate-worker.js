/* Prism Accurate Preview worker (v1.9.2): renders the photo at full resolution
   with the export pipeline and returns a screen-sized copy. One job per worker;
   the page terminates it to cancel. */
(function () {
  'use strict';

  if (typeof importScripts === 'function') {
    importScripts('presets.js', 'collections.js', 'looks.js', 'engine.js', 'enhance.js', 'resize.js',
      'dodgeburn.js', 'skin.js', 'retouch.js', 'curves.js', 'hsl.js',
      'matte.js', 'background.js', 'silhouette.js', 'scene.js', 'lighting.js',
      'fabric.js', 'atmosphere.js', 'contour.js', 'pipeline.js');
  }

  globalThis.onmessage = function (e) {
    try {
      var msg = e.data;
      var full = { data: new Uint8ClampedArray(msg.data), width: msg.width, height: msg.height };
      var out = globalThis.PhotoPipeline.render(full, msg.job);
      full = msg.data = null;
      var w = msg.target && msg.target.w, h = msg.target && msg.target.h;
      if (!msg.raw && w && (out.width !== w || out.height !== h)) {
        // gamma-space filtering, like the viewers that will scale the exported file
        out = globalThis.PhotoResize.resample(out, { sx: 0, sy: 0, sw: out.width, sh: out.height }, w, h, 'balanced');
      }
      globalThis.postMessage({ width: out.width, height: out.height, data: out.data.buffer }, [out.data.buffer]);
    } catch (err) {
      globalThis.postMessage({ error: String((err && err.message) || err) });
    }
  };
})();
