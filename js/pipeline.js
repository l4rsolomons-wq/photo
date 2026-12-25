/* Prism Photo Editor — the full-resolution photo pipeline (v2.3). DOM-free.
   Export and Accurate Preview (in its worker) both run exactly this, so what
   Accurate Preview shows is the export, scaled down for the screen.

   full  the cropped / rotated / healed source pixels
   job   plain data describing the edit (see photoJob in app.js) */
(function (global) {
  'use strict';

  /* The 0..1 per-pixel mask a studio applies through: the whole picture
     (null), the subject or background (from the Backdrop selection), or a
     painted mask (Add/Erase brush strokes in original-photo pixels).
     A subject scope with no selection masks everything out — the effect
     simply does not show until a subject is selected. */
  function scopeAlpha(s, T, guide, subject) {
    if (!s) return null;
    var scope = s.scope || 'all';
    if (scope === 'all') return null;
    var n = T.w * T.h, i, a;
    if (scope === 'subject' || scope === 'background') {
      if (!subject || !subject.mask) return new Float32Array(n);
      var u8 = global.PhotoMatte.alphaFor(T.w, T.h, T, guide, subject.mask, subject.edge);
      a = new Float32Array(n);
      if (scope === 'subject') {
        for (i = 0; i < n; i++) a[i] = u8[i] / 255;
      } else {
        for (i = 0; i < n; i++) a[i] = 1 - u8[i] / 255;
      }
      return a;
    }
    if (scope === 'paint') {
      a = new Float32Array(n);
      (s.strokes || []).forEach(function (st) { global.PhotoRetouch.addStroke(a, st, T); });
      if (s.invert) for (i = 0; i < n; i++) a[i] = 1 - a[i];
      return a;
    }
    return null;
  }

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
    // Body Contouring: a local warp, before the tonal studios so their
    // masks and detail follow the reshaped picture
    if (job.contour && global.PhotoContour.active(job.contour.s)) {
      var cAlpha = job.contour.s.protectBg ? scopeAlpha({ scope: 'subject' }, T, content.data, job.subject) : null;
      local = global.PhotoContour.apply(local, job.contour.s, T, { alpha: cAlpha, guide: content.data }, true);
    }
    // Lighting Studio: in place, the pipeline owns these pixels
    if (job.lighting) local = global.PhotoLighting.apply(local, job.lighting, true);
    // Fabric & Veil, then Atmosphere (the photographic finish)
    if (job.fabric && global.PhotoFabric.active(job.fabric.s)) {
      local = global.PhotoFabric.apply(local, job.fabric.s, scopeAlpha(job.fabric.s, T, content.data, job.fabric.subject), true);
    }
    if (job.atmosphere && global.PhotoAtmosphere.active(job.atmosphere.s)) {
      local = global.PhotoAtmosphere.apply(local, job.atmosphere.s, scopeAlpha(job.atmosphere.s, T, content.data, job.atmosphere.subject), true);
    }
    return R.compose(local, lay, job.bg, job.resample);
  }

  global.PhotoPipeline = { render: render, scopeAlpha: scopeAlpha };
})(typeof window !== 'undefined' ? window : globalThis);
