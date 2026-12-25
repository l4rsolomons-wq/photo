/* Prism Photo Editor — the full-resolution photo pipeline (v1.9.2). DOM-free.
   Export and Accurate Preview (in its worker) both run exactly this, so what
   Accurate Preview shows is the export, scaled down for the screen.

   full  the cropped / rotated / healed source pixels
   job   plain data describing the edit (see photoJob in app.js) */
(function (global) {
  'use strict';

  function render(full, job) {
    var R = global.PhotoResize, E = global.PhotoEngine, RT = global.PhotoRetouch;
    var lay = job.lay, size = R.contentSize(lay), strength = job.strength / 100;
    var content = (size.w === full.width && size.h === full.height && !job.resized)
      ? full : R.resample(full, lay, size.w, size.h, job.resample);
    if (job.enhance) content = global.PhotoEnhance.apply(content, job.enhance);
    var fx = E.stageFx(content, job.preset.fx, strength, job.fx);
    var params = E.buildParams(job.preset, strength, job.manual, job.fx);
    var adjusted = global.PhotoHSL.apply(global.PhotoCurves.apply(E.stageAdjust(fx, params), job.curves), job.hsl);
    var T = RT.transform(job.source.w, job.source.h, job.geometry, false,
      { sx: lay.sx, sy: lay.sy, sw: lay.sw, sh: lay.sh }, adjusted.width, adjusted.height);
    var local = RT.applyLocal(adjusted, job.retouch, T, E, null, { guide: content.data });
    // Background Studio / Silhouette Creator, when in use
    if (job.scene) local = global.PhotoScene.render(local, T, content.data, job.scene.settings, job.scene.mask, job.scene.backdrop);
    // Lighting Studio: in place, the pipeline owns these pixels
    if (job.lighting) local = global.PhotoLighting.apply(local, job.lighting, true);
    return R.compose(local, lay, job.bg, job.resample);
  }

  global.PhotoPipeline = { render: render };
})(typeof window !== 'undefined' ? window : globalThis);
