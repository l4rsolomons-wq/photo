/* Prism Photo Editor — application controller.
   Non-destructive architecture: the original pixels live in `srcCanvas`;
   everything else (preset, strength, sliders, crop, rotation) is stored
   as parameters and re-rendered through js/engine.js on demand.
   Preview renders run at ≤1600px; export re-renders at full resolution. */
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  var E = window.PhotoEngine;
  var PP = window.PhotoPresets;
  var En = window.PhotoEnhance;
  var R = window.PhotoResize;
  var RT = window.PhotoRetouch;
  var PC = window.PhotoCreative;
  var PREVIEW_MAX = 1600;
  // Adaptive preview resolution: phones render at a smaller working size so
  // sliders stay fluid; export always renders at full resolution.
  /* While the user is actively dragging a slider or brushing on a touch
     device, previews render at a reduced size so feedback stays fluid;
     on release the full preview resolution renders. Export/Accurate are
     never affected. */
  var interacting = false;
  var coarsePointer = false;
  try { coarsePointer = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches); } catch (e) {}
  /* Adaptive drag resolution. The resting preview cap is a fixed heuristic
     (a stable size matters: Accurate Preview derives its display size from
     the resting preview, and toggle comparisons must be identical). While
     dragging on a touch device, frames render at a smaller cap that a
     governor adapts from measured drag-frame durations on this device:
     slow frames step it down (floor 380px), fast frames restore it toward
     600px. Export and Accurate Preview never use either cap. */
  var dragCapVal = 600, dragEmaMs = 0, dragSamples = 0, renderEmaMs = 0, syncSlow = false, syncEmaMs = 0, syncSamples = 0;
  function previewBaseCap() {
    var base = PREVIEW_MAX;
    try {
      var small = window.matchMedia('(max-width: 760px)').matches;
      var coarse = window.matchMedia('(pointer: coarse)').matches;
      if (lowMemDevice()) base = 950;
      else if (small || (coarse && window.innerWidth < 1024)) base = 1100;
      else if (navigator.deviceMemory && navigator.deviceMemory <= 4) base = 1280;
    } catch (e) { /* older engines: fall through */ }
    return base;
  }
  function previewMax() {
    var base = previewBaseCap();
    if (interacting && coarsePointer) base = Math.min(base, dragCapVal);
    return base;
  }
  function noteRenderMs(ms, wasSync) {
    if (!(ms >= 0) || ms > 4000) return;
    renderEmaMs = renderEmaMs ? renderEmaMs * 0.65 + ms * 0.35 : ms;
    if (wasSync) {
      // Latch to the worker only on sustained slowness: cold first frames
      // (bilateral cache misses) are slow once, then steady-state frames
      // may be cheap enough to keep on the main thread. Devices where
      // steady frames genuinely block (>120ms EMA over 3+ renders) route
      // to the worker so the UI thread never freezes.
      syncEmaMs = syncEmaMs ? syncEmaMs * 0.65 + ms * 0.35 : ms;
      syncSamples++;
      if (syncSamples >= 3 && syncEmaMs > 120) syncSlow = true;
    }
    if (!interacting) return;
    dragEmaMs = dragEmaMs ? dragEmaMs * 0.65 + ms * 0.35 : ms;
    dragSamples++;
  }
  /* Re-size the drag cap only at the end of a drag. Changing it mid-drag
     would change previewMax() between frames, busting the geometry,
     enhance and bilateral caches on every tick — measured slower than
     staying put. Between drags the caches rebuild once at the new size. */
  function settleDragCap() {
    if (dragSamples >= 2) {
      if (dragEmaMs > 110 && dragCapVal > 380) dragCapVal = Math.max(380, Math.round(dragCapVal * 0.85 / 10) * 10);
      else if (dragEmaMs < 35 && dragCapVal < 600) dragCapVal = Math.min(600, Math.round(dragCapVal * 1.12 / 10) * 10);
    }
    dragEmaMs = 0; dragSamples = 0;
  }
  document.addEventListener('pointerdown', function (e) {
    var t = e.target;
    try {
      if (t && t.matches && (t.matches('input[type="range"]') || (t.closest && t.closest('canvas')))) interacting = true;
    } catch (err) {}
  }, true);
  ['pointerup', 'pointercancel'].forEach(function (ev) {
    document.addEventListener(ev, function () {
      if (interacting) { interacting = false; settleDragCap(); requestRender(); }
    }, true);
  });
  /* Phones with ≤4 GB RAM get a capped working copy for very large
     photos, so a 24 MP+ image cannot exhaust memory while editing.
     deviceMemory is NOT reported by several Android engines (older
     WebView, vendor browsers): unknown on a touch phone must be treated
     as low-memory — measured: hidden, a 24 MP photo stayed at full
     6000px (96MB working canvas + pipeline copies) and OOM-killed the
     renderer after minutes of editing on 4GB devices. */
  function lowMemDevice() {
    try {
      if (!window.matchMedia('(pointer: coarse)').matches) return false;
      return !(navigator.deviceMemory && navigator.deviceMemory > 4);
    } catch (e) { return false; }
  }
  function workingSize(w, h) {
    if (!lowMemDevice()) return [w, h];
    var k = Math.min(1, 4000 / Math.max(w, h));
    if (k < 1) {
      toast('Very large photo: working copy limited to 4000 px to protect memory on this device. Export uses the same size.');
      return [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))];
    }
    return [w, h];
  }
  var LS_KEY = 'prism.customPresets.v1';
  var C = window.PhotoCurves;
  var H = window.PhotoHSL;
  var PARAM_LABEL = {};
  E.PARAM_DEFS.forEach(function (d) { PARAM_LABEL[d[0]] = d[1]; });
  var GROUP_TITLES = { basic: 'Basic Adjustments', detail: 'Detail', colour: 'Colour' };

  /* ---------------- state ---------------- */
  function blankFx() { return { glow: 0, posterize: 0, edge: 0, sketch: 0, halftone: 0, mono: 0, sepia: 0 }; }
  function blankGeometry() { return { rotation: 0, flipH: false, flipV: false, crop: null }; }

  var state = {
    image: null,               // {name,size,w,h,id,isSample}
    presetId: 'none',
    strength: 100,
    manual: E.defaultParams(),
    fx: blankFx(),
    geometry: blankGeometry(),
    enhance: En.defaults(),     // photo corrections, applied before the preset
    curves: C.identity(),       // RGB curves, applied after the sliders
    hsl: H.identity(),          // HSL colour mixer, applied after the curves
    resize: null,              // null = keep size, else {preset,width,height,mode,px,py,bg,lock}
    resample: 'high',          // fast | balanced | high (preference, not history)
    retouch: RT.empty(),
    scene: window.PhotoScene.empty(),   // subject selection, background, silhouette
    lighting: window.PhotoLighting.defaults(),   // Lighting Studio
    fabric: window.PhotoFabric.defaults(),       // Fabric & Veil Studio (v2.3)
    atmosphere: window.PhotoAtmosphere.defaults(), // Atmosphere Studio (v2.3)
    contour: window.PhotoContour.defaults(),     // Body Contouring Studio (v2.3)
    creative: { layers: [], collage: null },       // heal/clone strokes, selections, gradients, focus blur
    compareMode: 'off',        // off | split | side
    splitPos: 50,
    holdOriginal: false,
    zoomFactor: null,          // null = fit
    cropMode: false,
    cropAspect: 'free',
    uiCategory: 'all'
  };
  var cropTemp = null;
  var srcCanvas = null;        // full-resolution original pixels (never mutated)
  var lastRender = null;       // {w,h} of preview canvas
  var past = [], future = [];
  var customs = loadCustoms();
  var fxCache = { key: null, data: null };
  var baseCache = { key: null }, enhCache = { key: null }, analysisCache = { key: null };
  var studio = null;          // Enhance / Resize / Export panels (js/studio.js)
  var retouchUI = null;       // Retouch panel and overlay (js/retouch-ui.js)
  var creativeUI = null;      // Creative Studio panel and overlay (js/creative-ui.js)
  var curvesUI = null;        // curve editor in the Adjust panel (js/curves-ui.js)
  var hslUI = null;           // colour mixer in the Adjust panel (js/hsl-ui.js)
  var sceneUI = null;         // Background Studio + Silhouette Creator (js/scene-ui.js)
  var lightUI = null;         // Lighting Studio (js/lighting-ui.js)
  var fabricUI = null;        // Fabric & Veil Studio (js/fabric-ui.js)
  var atmoUI = null;          // Atmosphere Studio (js/atmosphere-ui.js)
  var contourUI = null;       // Body Contouring Studio (js/contour-ui.js)
  var LS = window.PhotoLighting;
  var FB = window.PhotoFabric;
  var ATM = window.PhotoAtmosphere;
  var CT = window.PhotoContour;
  var PSc = window.PhotoScene;
  var maskStore = [];         // the last few subject masks, by strokes
  var alphaStore = { key: null, data: null };
  var backdrops = {}, backdropSized = {};       // chosen background pictures
  var basePhoto = null;       // finished photo pixels, before frame / text / stickers
  var basePlain = null;       // the same framing without edits (compare "before")
  var placement = null;       // where the photo sits inside the finished picture
  var lastBaseKey = null, pendingBaseKey = null;
  var photoDoc = null;        // the photo behind an active collage
  var collageSig = null, collageSeq = 0;
  var healed = null;          // full-size copy with heal/clone applied (only when used)
  var lastFrame = null;       // how the preview maps back to the photo
  var globalCache = { key: null, data: null };  // render before local edits
  var maskCache = {};
  var smoothCache = {}; // bilateral results keyed by image+geometry+dims (strength-independent)
  var approxCache = {}; // quarter-scale instant previews (see paintApproxPreview)
  var preEdit = null;
  var thumbCache = {};
  var thumbSourceCanvas = null;   // 320px source for thumbnails
  var thumbBaseCanvas = null;     // 240px-wide base for thumb rendering
  var thumbQueue = [], thumbDone = 0, thumbTotal = 0, thumbTimer = null, thumbIdleId = null;

  var editCanvas = $('editCanvas');
  var origCanvas = $('originalCanvas');
  var stageEl = $('stage');
  var stageScroll = $('stageScroll');

  /* ---------------- small helpers ---------------- */
  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
  function fmtBytes(n) {
    if (n == null) return 'Generated sample';
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
    return (n / 1048576).toFixed(2) + ' MB';
  }
  function sanitiseName(name) {
    var base = (name || 'edited-photo').replace(/\.[^.]+$/, '');
    base = base.replace(/[\\/:*?"<>|]/g, '-').trim();
    return base || 'edited-photo';
  }
  var toastTimer = null;
  function toast(msg) {
    var t = $('toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove('show'); }, 3200);
  }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  /* ---------------- custom presets (localStorage) ---------------- */
  function loadCustoms() {
    try {
      var raw = localStorage.getItem(LS_KEY);
      var arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr : [];
    } catch (e) { return []; }
  }
  function persistCustoms() {
    try { localStorage.setItem(LS_KEY, JSON.stringify(customs)); }
    catch (e) { toast('Could not save preset — browser storage is full or blocked.'); }
  }
  function findCustom(id) {
    for (var i = 0; i < customs.length; i++) if (customs[i].id === id) return customs[i];
    return null;
  }

  /* ---------------- history ---------------- */
  function snapshot() {
    return {
      presetId: state.presetId, strength: state.strength,
      manual: clone(state.manual), fx: clone(state.fx),
      geometry: clone(state.geometry),
      enhance: clone(state.enhance), resize: clone(state.resize),
      curves: C.copy(state.curves),
      hsl: H.copy(state.hsl),
      retouch: RT.copy(state.retouch),
      scene: PSc.copy(state.scene),
      lighting: LS.copy(state.lighting),
      fabric: FB.copy(state.fabric),
      atmosphere: ATM.copy(state.atmosphere),
      contour: CT.copy(state.contour),
      creative: copyCreative(state.creative)
    };
  }
  function copyObject(o) { var out = {}; for (var k in o) out[k] = o[k]; return out; }
  function copyCreative(c) {
    var col = null;
    if (c.collage) {
      col = copyObject(c.collage);           // .ret (the earlier photo state) is never changed
      col.cells = c.collage.cells.map(copyObject);
    }
    return {
      layers: c.layers.map(function (l) {
        var out = copyObject(l);
        if (l.frame) out.frame = copyObject(l.frame);
        return out;
      }),
      collage: col
    };
  }
  function emptyCreative() { return { layers: [], collage: null }; }
  /* one undo step, only if something really changed */
  function commitIfChanged(before) {
    if (before && !sameSnap(before, snapshot())) recordHistory(before);
  }
  function sameSnap(a, b) { return JSON.stringify(a) === JSON.stringify(b); }
  function pushHistory() {
    recordHistory(snapshot());
  }
  function recordHistory(before) {
    past.push(before);
    if (past.length > 60) past.shift();
    future = [];
    updateUndoBtns();
  }
  function updateUndoBtns() {
    $('btnUndo').disabled = !state.image || past.length === 0;
    $('btnRedo').disabled = !state.image || future.length === 0;
  }
  function applySnapshot(s) {
    state.presetId = s.presetId;
    state.strength = s.strength;
    state.manual = clone(s.manual);
    state.fx = clone(s.fx);
    state.geometry = clone(s.geometry);
    state.enhance = clone(s.enhance);
    state.resize = clone(s.resize);
    if (curvesUI) curvesUI.cancel();
    state.curves = C.copy(s.curves);
    state.hsl = H.copy(s.hsl);
    state.retouch = RT.copy(s.retouch);
    state.scene = PSc.copy(s.scene);
    state.lighting = LS.copy(s.lighting);
    state.fabric = FB.copy(s.fabric);
    state.atmosphere = ATM.copy(s.atmosphere);
    state.contour = CT.copy(s.contour);
    state.creative = copyCreative(s.creative);
    if (retouchUI) retouchUI.cancelDrag();
    if (fabricUI) fabricUI.cancelDrag();
    if (atmoUI) atmoUI.cancelDrag();
    if (contourUI) contourUI.cancelDrag();
    syncSource();
    if (state.cropMode) exitCropMode(false);
    else updateCropInfo();
    afterEdit();
    preEdit = snapshot(); // a still-focused slider starts from the restored state
  }
  function undo() {
    if (curvesUI) curvesUI.flush();
    if (creativeUI) creativeUI.flush();
    if (!past.length) return;
    future.push(snapshot());
    applySnapshot(past.pop());
    updateUndoBtns();
    toast('Undone');
  }
  function redo() {
    if (curvesUI) curvesUI.flush();
    if (creativeUI) creativeUI.flush();
    if (!future.length) return;
    past.push(snapshot());
    applySnapshot(future.pop());
    updateUndoBtns();
    toast('Redone');
  }
  // Capture the pre-edit state when a slider drag / number edit begins;
  // commit it to history when the edit ends (change event).
  // A mouse press focuses a slider after it has already jumped to the pointer,
  // so the focus must not replace the state captured at pointerdown.
  var pressedRange = null;
  document.addEventListener('pointerdown', function (e) {
    if (e.target.matches && e.target.matches('input[type="range"]')) { preEdit = snapshot(); pressedRange = e.target; }
  }, true);
  ['pointerup', 'pointercancel'].forEach(function (ev) {
    document.addEventListener(ev, function () { pressedRange = null; }, true);
  });
  document.addEventListener('focusin', function (e) {
    if (e.target !== pressedRange && e.target.matches && e.target.matches('input[type="number"],input[type="range"]')) preEdit = snapshot();
  }, true);
  document.addEventListener('change', function (e) {
    // the resize size boxes record their own undo steps
    if (e.target.matches && e.target.matches('input[type="range"],input[type="number"]:not([data-own-history])')) {
      if (preEdit && !sameSnap(preEdit, snapshot())) {
        past.push(preEdit);
        if (past.length > 60) past.shift();
        future = [];
        updateUndoBtns();
      }
      // keyboard users can keep stepping the same control
      preEdit = document.activeElement === e.target ? snapshot() : null;
    }
  }, true);

  /* ---------------- active preset resolution ---------------- */
  function activeInfo() {
    if (state.presetId === 'none') {
      return { engine: PP.NONE, name: 'Original', cat: 'No effect applied', desc: 'Your untouched photograph. Pick a preset to transform it.', id: 'none' };
    }
    if (state.presetId.indexOf('custom:') === 0) {
      var c = findCustom(state.presetId.slice(7));
      if (c) {
        return {
          engine: PP.get(c.basePresetId), name: c.name,
          cat: PP.categoryName(c.category), id: c.id,
          desc: 'Your saved look (base preset: ' + PP.get(c.basePresetId).name + ').'
        };
      }
      return { engine: PP.NONE, name: 'Original', cat: 'No effect applied', desc: '', id: 'none' };
    }
    var p = PP.get(state.presetId);
    return { engine: p, name: p.name, cat: PP.categoryName(p.category), desc: p.desc, id: p.id };
  }
  function isEdited() {
    return !!state.image && (state.creative.layers.length > 0 || isPhotoEdited());
  }
  function isPhotoEdited() {
    if (!state.image) return false;
    if (state.presetId !== 'none') return true;
    var k;
    if (En.isActive(state.enhance) || state.resize || PSc.isActive(state.scene) || LS.active(state.lighting) || FB.active(state.fabric) || ATM.active(state.atmosphere) || CT.active(state.contour) || RT.isActive(state.retouch) || C.isActive(state.curves) || H.isActive(state.hsl)) return true;
    for (k in state.manual) { if (k !== 'glow' && state.manual[k]) return true; }
    for (k in state.fx) { if (state.fx[k]) return true; }
    var g = state.geometry;
    return g.rotation !== 0 || g.flipH || g.flipV || !!g.crop;
  }

  /* ---------------- geometry / source canvas ---------------- */
  function rotatedDims() {
    var rot = state.geometry.rotation;
    return (rot === 90 || rot === 270)
      ? { w: srcCanvas.height, h: srcCanvas.width }
      : { w: srcCanvas.width, h: srcCanvas.height };
  }
  function fullCropDims() {
    var rd = rotatedDims();
    var c = state.geometry.crop;
    if (!c) return rd;
    return { w: Math.max(1, Math.round(rd.w * c.w)), h: Math.max(1, Math.round(rd.h * c.h)) };
  }
  /* The photo with heal/clone strokes applied. The original canvas is never
     written to. Each stroke keeps the pixels it replaced, so undo is instant. */
  var PATCH_LIMIT = 48 * 1024 * 1024;
  function retouchedSource() {
    var ops = state.retouch.ops;
    if (!ops.length) { healed = null; return srcCanvas; }
    if (!healed || healed.source !== srcCanvas) healed = freshCopy();
    var keep = 0;
    while (keep < healed.done.length && keep < ops.length && healed.done[keep].op === ops[keep]) keep++;
    // strokes to take back whose pixels were not kept: start again from the original
    if (healed.done.slice(keep).some(function (d) { return !d.before; })) { healed = freshCopy(); keep = 0; }
    var g = healed.canvas.getContext('2d');
    while (healed.done.length > keep) {
      var last = healed.done.pop();
      g.putImageData(last.before, last.x, last.y);
      healed.bytes -= last.before.data.length;
    }
    for (var i = keep; i < ops.length; i++) {
      var op = ops[i], b = RT.opBounds(op, srcCanvas.width, srcCanvas.height);
      var entry = { op: op, before: null, x: b.write.x, y: b.write.y };
      if (b.write.w > 0 && b.write.h > 0) {
        entry.before = g.getImageData(b.write.x, b.write.y, b.write.w, b.write.h);
        var region = g.getImageData(b.read.x, b.read.y, b.read.w, b.read.h);
        RT.applyOp(region, op, b.read.x, b.read.y);
        g.putImageData(region, b.read.x, b.read.y);
        healed.bytes += entry.before.data.length;
      }
      healed.done.push(entry);
      for (var j = 0; healed.bytes > PATCH_LIMIT && j < healed.done.length - 1; j++) {
        if (healed.done[j].before) { healed.bytes -= healed.done[j].before.data.length; healed.done[j].before = null; }
      }
    }
    return healed.canvas;
  }
  function freshCopy() {
    var c = document.createElement('canvas');
    c.width = srcCanvas.width; c.height = srcCanvas.height;
    c.getContext('2d', { willReadFrequently: true }).drawImage(srcCanvas, 0, 0);
    return { source: srcCanvas, canvas: c, done: [], bytes: 0 };
  }
  function opsKey() { return state.retouch.ops.map(function (o) { return o.id; }).join(); }
  function buildGeometryCanvas(opts) {
    opts = opts || {};
    var rot = state.geometry.rotation;
    var rd = rotatedDims();
    /* One-pass scaled build for previews: draw the source straight into the
       capped output size. The general path below first rasterises at full
       image size (two ~100 MB canvases at 24 MP) and only then downscales —
       on a 4 GB phone that allocation churn alone freezes the UI. Full-size
       paths (export / Accurate / resize) keep the original code verbatim. */
    if (opts.maxDim) {
      var src0 = opts.original ? srcCanvas : retouchedSource();
      var crop0 = (!opts.ignoreCrop && state.geometry.crop) ? state.geometry.crop : null;
      var cW0 = crop0 ? Math.max(1, Math.round(rd.w * crop0.w)) : rd.w;
      var cH0 = crop0 ? Math.max(1, Math.round(rd.h * crop0.h)) : rd.h;
      var m0 = Math.max(cW0, cH0);
      if (m0 > opts.maxDim) {
        var s0 = opts.maxDim / m0;
        var out0 = document.createElement('canvas');
        out0.width = Math.round(cW0 * s0); out0.height = Math.round(cH0 * s0);
        var o0 = out0.getContext('2d');
        o0.imageSmoothingEnabled = true;
        o0.imageSmoothingQuality = 'high';
        o0.scale(out0.width / cW0, out0.height / cH0);
        if (crop0) o0.translate(-Math.round(rd.w * crop0.x), -Math.round(rd.h * crop0.y));
        o0.translate(rd.w / 2, rd.h / 2);
        o0.rotate(rot * Math.PI / 180);
        o0.scale(state.geometry.flipH ? -1 : 1, state.geometry.flipV ? -1 : 1);
        o0.drawImage(src0, -src0.width / 2, -src0.height / 2);
        return out0;
      }
    }
    var tmp = document.createElement('canvas');
    tmp.width = rd.w; tmp.height = rd.h;
    var tctx = tmp.getContext('2d');
    tctx.save();
    tctx.translate(rd.w / 2, rd.h / 2);
    tctx.rotate(rot * Math.PI / 180);
    tctx.scale(state.geometry.flipH ? -1 : 1, state.geometry.flipV ? -1 : 1);
    var source = opts.original ? srcCanvas : retouchedSource();
    tctx.drawImage(source, -source.width / 2, -source.height / 2);
    tctx.restore();

    var crop = (!opts.ignoreCrop && state.geometry.crop) ? state.geometry.crop : null;
    var cropped = tmp;
    if (crop) {
      cropped = document.createElement('canvas');
      cropped.width = Math.max(1, Math.round(rd.w * crop.w));
      cropped.height = Math.max(1, Math.round(rd.h * crop.h));
      cropped.getContext('2d').drawImage(tmp,
        Math.round(rd.w * crop.x), Math.round(rd.h * crop.y), cropped.width, cropped.height,
        0, 0, cropped.width, cropped.height);
    }
    // output sizing
    var outW = cropped.width, outH = cropped.height;
    if (opts.maxDim) {
      var m = Math.max(cropped.width, cropped.height);
      if (m > opts.maxDim) {
        var s = opts.maxDim / m;
        outW = Math.round(cropped.width * s);
        outH = Math.round(cropped.height * s);
      }
    }
    if (outW === cropped.width && outH === cropped.height) return cropped;
    var out = document.createElement('canvas');
    out.width = outW; out.height = outH;
    var octx = out.getContext('2d');
    octx.imageSmoothingEnabled = true;
    octx.imageSmoothingQuality = 'high';
    octx.drawImage(cropped, 0, 0, outW, outH);
    return out;
  }

  /* ---------------- rendering ---------------- */
  var renderQueued = false, lastRenderAt = 0, renderDefer = null;
  function requestRender() {
    if (!state.image || renderQueued || renderDefer) return;
    var now = performance.now();
    // During a touch drag, coalesce renders to ~14fps: the deferred frame
    // always renders the latest state, and the release render is immediate.
    if (interacting && coarsePointer && now - lastRenderAt < 70) {
      renderDefer = setTimeout(function () {
        renderDefer = null;
        renderQueued = true;
        requestAnimationFrame(function () { renderQueued = false; lastRenderAt = performance.now(); renderNow(); });
      }, 70 - (now - lastRenderAt));
      return;
    }
    renderQueued = true;
    requestAnimationFrame(function () { renderQueued = false; lastRenderAt = performance.now(); renderNow(); });
  }
  /* off-thread rendering for heavy effects (progressive enhancement) */
  var renderWorker = null, workerDisabled = false, workerBusy = false;
  var workerToken = 0, workerPending = null, workerPendingGeo = null, workerInflightSnap = null, workerInflightT0 = 0;
  /* Geometry snapshot taken when a worker request is created, so a finished
     frame can be painted honestly even if a newer request has since
     overwritten the live frame fields. */
  function snapFrame(f) {
    if (!f) return null;
    return { photoKey: f.photoKey, renderKey: f.renderKey, region: f.region, layout: f.layout,
      bg: f.bg, geo: f.geo, guide: f.guide, guideKey: f.guideKey, original: f.original };
  }
  function getRenderWorker() {
    if (workerDisabled) return null;
    if (renderWorker) return renderWorker;
    if (typeof Worker === 'undefined' || !/^https?:$/.test(location.protocol)) return null;
    try {
      renderWorker = new Worker('js/worker.js');
      renderWorker.onmessage = onWorkerResult;
      renderWorker.onerror = function () {
        workerDisabled = true;
        try { renderWorker.terminate(); } catch (e) {}
        renderWorker = null;
        workerBusy = false;
        $('renderingChip').hidden = true;
        requestRender();
      };
      return renderWorker;
    } catch (e) {
      workerDisabled = true;
      return null;
    }
  }
  function dispatchWorker(req) {
    workerBusy = true;
    workerInflightSnap = req.frameSnap || null;
    workerInflightT0 = req.t0 || performance.now();
    $('renderingChip').hidden = false;
    var copy = new Uint8ClampedArray(req.data);
    try {
      renderWorker.postMessage({
        token: req.token, data: copy, width: req.width, height: req.height,
        strength: state.strength, manual: state.manual,
        preset: req.preset, fxOverrides: state.fx, smoothKey: req.smoothKey
      }, [copy.buffer]);
    } catch (e) {
      workerBusy = false;
      workerDisabled = true;
      $('renderingChip').hidden = true;
      requestRender();
    }
  }
  function onWorkerResult(e) {
    var msg = e.data || {};
    workerBusy = false;
    if (msg.error || !msg.data) {
      workerDisabled = true;
      $('renderingChip').hidden = true;
      workerPending = null;
      requestRender();
      return;
    }
    if (workerPending) {
      var next = workerPending;
      workerPending = null;
      // Paint the frame that just finished before starting the next one:
      // while a touch drag is streaming new requests this keeps the photo
      // moving instead of freezing until release. The queued frame paints
      // right after, so the final on-screen result is unchanged. Desktop
      // and Accurate Preview keep the previous paint-latest-only behavior.
      if (interacting && coarsePointer && !accurate.isOn() && workerInflightSnap && msg.data) {
        var midResult = { data: new Uint8ClampedArray(msg.data), width: msg.width, height: msg.height };
        var midGeo = workerInflightSnap;
        globalCache = { key: midGeo.renderKey, data: midResult };
        drawRenderResult(midResult, midGeo);
        noteRenderMs(performance.now() - workerInflightT0, false);
      }
      dispatchWorker(next);
      return;
    }
    $('renderingChip').hidden = true;
    if (msg.token !== workerToken || !workerPendingGeo) return;
    var result = {
      data: new Uint8ClampedArray(msg.data),
      width: msg.width, height: msg.height
    };
    var geo = workerPendingGeo;
    workerPendingGeo = null;
    globalCache = { key: geo.renderKey, data: result };
    noteRenderMs(performance.now() - workerInflightT0, false);
    drawRenderResult(result, geo);
  }

  function transformFor(region, w, h) {
    return RT.transform(srcCanvas.width, srcCanvas.height, state.geometry, state.cropMode, region, w, h);
  }
  /* "Show before" in the mixer is a view only: never exported */
  function shownMix() { return hslUI && hslUI.before() ? null : state.hsl; }
  /* the lighting to show: none while its "Before" is on; export uses the state */
  function shownLighting() {
    return LS.active(state.lighting) && !(lightUI && lightUI.before()) ? state.lighting : null;
  }
  /* the Fabric & Veil / Atmosphere / Contouring settings to show: a brush
     stroke still being painted is included; "Before" is a view only */
  function shownFabric() {
    if (fabricUI && fabricUI.before()) return null;
    var live = fabricUI && fabricUI.liveStroke();
    if (!live) return state.fabric;
    var s2 = FB.copy(state.fabric);
    s2.strokes = s2.strokes.concat([live]);
    return s2;
  }
  function shownAtmosphere() {
    if (atmoUI && atmoUI.before()) return null;
    var live = atmoUI && atmoUI.liveStroke();
    if (!live) return state.atmosphere;
    var s2 = ATM.copy(state.atmosphere);
    s2.strokes = s2.strokes.concat([live]);
    return s2;
  }
  function shownContour() {
    if (contourUI && contourUI.before()) return null;
    var live = contourUI && contourUI.liveStroke();
    if (!live) return state.contour;
    var s2 = CT.copy(state.contour);
    s2.strokes = s2.strokes.concat([live]);
    return s2;
  }
  function subjectJobPart() {
    return PSc.selected(state.scene) ? { mask: sceneMask(), edge: state.scene.edge } : null;
  }
  /* the scope mask of a studio at preview size (pipeline.js scopeAlpha) */
  function alphaNow(settings) {
    if (!lastFrame || !settings) return null;
    return window.PhotoPipeline.scopeAlpha(settings, lastFrame.T, lastFrame.guide, subjectJobPart());
  }
  /* the retouching to show: includes a brush stroke still being painted */
  function localEdits() {
    var live = retouchUI && retouchUI.liveStroke();
    var before = retouchUI && retouchUI.skinBefore();      // view only: never exported
    if (!live && !before) return state.retouch;
    var r = {}, k;
    for (k in state.retouch) r[k] = state.retouch[k];
    if (live && live.tool === 'skin') {
      r.skin = RT.copy(state.retouch).skin;
      r.skin.strokes.push(live);
    } else if (live) r.db = r.db.concat([live]);
    if (before) { r.skin = RT.copy(r).skin; r.skin.strokes = []; }
    return r;
  }
  /* ---------------- portrait scene (subject selection) ---------------- */
  /* The mask is worked out once from a small copy of the original photo, then
     shared by the preview, Accurate Preview and export. */
  function sceneMask() {
    if (!srcCanvas || !PSc.selected(state.scene)) return null;
    var key = state.image.id + '|' + PSc.maskKey(state.scene);
    for (var i = 0; i < maskStore.length; i++) if (maskStore[i].key === key) return maskStore[i].mask;
    var k = Math.min(1, window.PhotoMatte.ANALYSIS / Math.max(srcCanvas.width, srcCanvas.height));
    var small = document.createElement('canvas');
    small.width = Math.max(1, Math.round(srcCanvas.width * k));
    small.height = Math.max(1, Math.round(srcCanvas.height * k));
    var g = small.getContext('2d', { willReadFrequently: true });
    g.imageSmoothingQuality = 'high';
    g.drawImage(srcCanvas, 0, 0, small.width, small.height);
    var mask = window.PhotoMatte.segment(g.getImageData(0, 0, small.width, small.height), state.scene.strokes,
      small.width / srcCanvas.width, state.scene.edge.fill);
    maskStore.unshift({ key: key, mask: mask });
    maskStore.length = Math.min(maskStore.length, 6);
    return mask;
  }
  /* the matte over the preview picture now on screen */
  function sceneAlpha() {
    var f = lastFrame;
    if (!f || !f.guide || !PSc.selected(state.scene)) return null;
    var key = [state.image.id, f.guideKey, PSc.maskKey(state.scene), JSON.stringify(state.scene.edge)].join('|');
    if (alphaStore.key !== key) {
      alphaStore = { key: key, data: { w: f.T.w, h: f.T.h,
        data: window.PhotoMatte.alphaFor(f.T.w, f.T.h, f.T, f.guide, sceneMask(), state.scene.edge) } };
    }
    return alphaStore.data;
  }
  /* a chosen background picture as pixels (kept at most 4096 px) */
  function backdropPixels() {
    var s = state.scene.bg;
    return s.mode === 'image' && backdrops[s.image] ? backdrops[s.image] : null;
  }
  var backdropSeq = 0;
  async function loadBackdrop(file) {
    var c = await loadImage(file, 4096), id = 'bg' + (++backdropSeq);
    backdrops[id] = c.getContext('2d').getImageData(0, 0, c.width, c.height);
    return id;
  }
  function sceneJob() {
    if (!PSc.isActive(state.scene)) return null;
    var pic = backdropPixels();
    return { settings: state.scene, mask: sceneMask(), backdrop: pic ? { data: pic.data, width: pic.width, height: pic.height } : null };
  }

  function drawRenderResult(result, frame) {
    var T = transformFor(frame.region, result.width, result.height);
    lastFrame = { T: T, layout: frame.layout, region: frame.region, guide: frame.guide, guideKey: frame.guideKey };
    // curves and the colour mixer come after the (possibly cached) render, so dragging them is cheap
    var mix = shownMix();
    var local = RT.applyLocal(H.apply(C.apply(result, state.curves), mix), localEdits(), T, E, maskCache,
      { guide: frame.guide, key: globalCache.key + JSON.stringify([state.curves, mix]) });
    if (PSc.isActive(state.scene)) {
      var alpha = sceneAlpha();
      local = PSc.render(local, T, frame.guide, state.scene, sceneMask(), backdropPixels(), alpha && alpha.data);
    }
    var contour = shownContour();
    if (contour && CT.active(contour)) {
      var cAlpha = contour.protectBg ? alphaNow({ scope: 'subject' }) : null;
      local = CT.apply(local, contour, T, { alpha: cAlpha, guide: frame.guide });
    }
    var lighting = shownLighting();
    if (lighting) local = LS.apply(local, lighting);
    var fabric = shownFabric();
    if (fabric && FB.active(fabric)) local = FB.apply(local, fabric, alphaNow(fabric));
    var atmos = shownAtmosphere();
    if (atmos && ATM.active(atmos)) local = ATM.apply(local, atmos, alphaNow(atmos));
    var composed = R.compose(local, frame.layout, frame.bg, state.resample);
    basePhoto = putCanvas(basePhoto, composed);
    if (frame.geo) {
      if (!basePlain) basePlain = document.createElement('canvas');
      if (basePlain.width !== composed.width || basePlain.height !== composed.height) {
        basePlain.width = composed.width; basePlain.height = composed.height;
      }
      basePlain.getContext('2d').drawImage(frame.geo, 0, 0);
    } else basePlain = putCanvas(basePlain, frame.original);
    lastBaseKey = frame.photoKey;
    pendingBaseKey = null;
    drawHistogram(composed);
    paint();
    accurate.redrawn();
    accurate.settled(frame.photoKey);
  }
  function putCanvas(canvas, img) {
    if (!canvas) canvas = document.createElement('canvas');
    if (canvas.width !== img.width || canvas.height !== img.height) { canvas.width = img.width; canvas.height = img.height; }
    canvas.getContext('2d').putImageData(new ImageData(img.data, img.width, img.height), 0, 0);
    return canvas;
  }
  /* Put the finished picture on screen: photo, then frame, text and stickers.
     Cheap: editing those never re-runs the photo pipeline. */
  function paint() {
    if (!basePhoto) return;
    var pw = basePhoto.width, ph = basePhoto.height;
    var creative = state.creative;
    var visible = !state.cropMode && creative.layers.some(function (l) { return l.visible; });
    var frameLayer = visible ? PC.visibleFrame(creative) : null;
    var frame = frameLayer && frameLayer.frame;
    var G = layoutFrame(pw, ph, frame);
    var W = Math.round(G.W), H = Math.round(G.H);
    var resized = editCanvas.width !== W || editCanvas.height !== H || !lastRender;
    if (resized) { editCanvas.width = W; editCanvas.height = H; origCanvas.width = W; origCanvas.height = H; }
    if (origCanvas.width !== W || origCanvas.height !== H) { origCanvas.width = W; origCanvas.height = H; }
    var g = editCanvas.getContext('2d'), o = origCanvas.getContext('2d');
    var dragging = !resized && !!creativeUI && creativeUI.dragging();
    g.clearRect(0, 0, W, H);
    if (visible) PC.compose(g, G, creative, basePhoto, pw, ph, creativeUI && creativeUI.cache);
    else g.drawImage(basePhoto, 0, 0);       // nothing added: the pipeline output untouched
    var cover = frame ? PC.coverRect(pw, ph, G.w, G.h) : { sx: 0, sy: 0, k: 1 };
    placement = { W: W, H: H, x: G.x, y: G.y, k: cover.k, sx: cover.sx, sy: cover.sy };
    lastRender = { w: W, h: H };
    if (dragging) return;          // the rest cannot change mid-drag; redrawn on release
    o.clearRect(0, 0, W, H);
    if (frame) {                             // "before" view: same frame space, plain photo
      o.fillStyle = frame.bg; o.fillRect(0, 0, W, H);
      drawPhotoIn(o, G, basePlain);
    } else o.drawImage(basePlain, 0, 0);
    if (resized) layoutStage(); else updateCompareUI();
    updateStatusUI();
    if (state.cropMode) positionCropBox();
    if (studio) studio.afterRender();
    if (creativeUI) creativeUI.draw();
    if (sceneUI) sceneUI.draw();
    if (fabricUI) fabricUI.draw();
    if (atmoUI) atmoUI.draw();
    if (contourUI) contourUI.draw();
  }
  /* A chosen resize size is exact, so the frame then fits inside it. */
  function layoutFrame(pw, ph, frame) {
    return PC.frameLayout(pw, ph, frame && state.resize ? Object.assign({}, frame, { keepSize: true }) : frame);
  }
  function drawPhotoIn(ctx, G, photo) {
    var c = PC.coverRect(photo.width, photo.height, G.w, G.h);
    ctx.drawImage(photo, c.sx, c.sy, c.sw, c.sh, G.x, G.y, G.w, G.h);
  }
  /* composition pixels <-> photo pixels (before crop / rotate) */
  function toSource(x, y) {
    if (!lastFrame || !placement) return null;
    var L = lastFrame.layout, T = lastFrame.T;
    var px = (x - placement.x) / placement.k + placement.sx, py = (y - placement.y) / placement.k + placement.sy;
    return T.toSource((px - L.dx) * T.w / L.dw, (py - L.dy) * T.h / L.dh);
  }
  function fromSource(x, y) {
    if (!lastFrame || !placement) return null;
    var L = lastFrame.layout, T = lastFrame.T, p = T.toContent(x, y);
    return [(L.dx + p[0] * L.dw / T.w - placement.sx) * placement.k + placement.x,
      (L.dy + p[1] * L.dh / T.h - placement.sy) * placement.k + placement.y];
  }

  /* ---------------- collage as the photo ---------------- */
  /* A collage is drawn into the source canvas, so presets, adjustments,
     retouching and export all work on it exactly as on a photo. */
  function syncSource() {
    var col = state.creative.collage;
    if (col) {
      var sig = JSON.stringify(col, function (k, v) { return k === 'ret' ? undefined : v; });
      if (sig === collageSig && state.image && state.image.isCollage) return;
      var size = PC.collageSize(col);
      var c = document.createElement('canvas');
      c.width = size.w; c.height = size.h;
      PC.drawCollage(c.getContext('2d'), col, size.w, size.h, creativeUI.getImage);
      srcCanvas = c;
      collageSig = sig;
      maskCache = {};
      state.image = { name: 'Collage', size: null, w: size.w, h: size.h, id: 'collage' + (++collageSeq), isSample: false, isCollage: true };
      showImageInfo(state.image);
    } else if (state.image && state.image.isCollage && photoDoc) {
      srcCanvas = photoDoc.canvas;
      state.image = photoDoc.meta;
      collageSig = null;
      showImageInfo(state.image);
    }
  }
  /* quick redraw while a collage photo is being dragged */
  function collagePreview() {
    var plain = !isPhotoEdited() && !state.geometry.crop && !state.geometry.rotation && !state.geometry.flipH && !state.geometry.flipV && !state.resize;
    if (!plain || !basePhoto) { requestRender(); return; }
    accurate.suspend();
    accurate.redrawn();
    var g = basePhoto.getContext('2d');
    var size = PC.collageSize(state.creative.collage);
    g.save();
    g.scale(basePhoto.width / size.w, basePhoto.height / size.h);
    PC.drawCollage(g, state.creative.collage, size.w, size.h, creativeUI.getImage);
    g.restore();
    lastBaseKey = null;          // the full render replaces this preview on release
    paint();
  }
  function enterCollage(collage) {
    var before = state.image ? snapshot() : null;
    if (retouchUI) retouchUI.done();
    if (state.cropMode) exitCropMode(false);
    if (state.image && !state.image.isCollage) photoDoc = { canvas: srcCanvas, meta: state.image };
    if (!before) photoDoc = null;
    collage.ret = before;
    state.presetId = 'none'; state.strength = 100;
    state.manual = E.defaultParams(); state.fx = blankFx();
    state.geometry = blankGeometry(); state.enhance = En.defaults(); state.resize = null;
    state.curves = C.identity();
    state.hsl = H.identity();
    if (hslUI) hslUI.showAfter();
    state.retouch = RT.empty();
    state.scene = PSc.empty();
    state.lighting = LS.defaults();
    if (lightUI) lightUI.showAfter();
    state.fabric = FB.defaults();
    if (fabricUI) fabricUI.showAfter();
    state.atmosphere = ATM.defaults();
    if (atmoUI) atmoUI.showAfter();
    state.contour = CT.defaults();
    if (contourUI) contourUI.showAfter();
    state.creative = { layers: [], collage: collage };
    collageSig = null;
    healed = null; maskCache = {}; state.zoomFactor = null;
    syncSource();
    showStage();
    if (before) recordHistory(before); else { past = []; future = []; updateUndoBtns(); }
    buildFilterList();
    afterEdit();
    updateCropInfo();
    generateThumbs();
    renderNow();
  }
  function closeCollage() {
    var col = state.creative.collage;
    if (!col || !col.ret) return false;
    var before = snapshot();
    applySnapshot(col.ret);
    recordHistory(before);
    generateThumbs();
    return true;
  }
  /* The photo with its edits (no frame, text or stickers), at most max px. */
  function renderPhoto(max) {
    var lay = outputLayout();
    var k = Math.min(1, max / Math.max(lay.outW, lay.outH));
    return renderPhotoCanvas({ w: Math.round(lay.outW * k), h: Math.round(lay.outH * k) });
  }

  /* ---------------- resize framing + enhancement stage ---------------- */
  function geoKey() { return state.image.id + '|' + JSON.stringify(state.geometry); }
  function identityLayout(w, h) {
    return { outW: w, outH: h, sx: 0, sy: 0, sw: w, sh: h, dx: 0, dy: 0, dw: w, dh: h };
  }
  /* framing of the cropped photo at its final size */
  function outputLayout() {
    var c = fullCropDims();
    return state.resize ? R.layout(c.w, c.h, state.resize) : identityLayout(c.w, c.h);
  }
  function canvasPixels(c) { return c.getContext('2d').getImageData(0, 0, c.width, c.height); }
  function getAnalysis() {
    var key = geoKey();
    if (analysisCache.key !== key) {
      // fixed analysis size, so preview and export get identical corrections
      // measured on the unretouched photo, so healing a spot never shifts the colours
      analysisCache = { key: key, data: En.analyze(canvasPixels(buildGeometryCanvas({ maxDim: 640, original: true }))) };
    }
    return analysisCache.data;
  }
  function enhancePixels(content) {
    if (!En.isActive(state.enhance)) return content;
    return En.apply(content, En.resolve(getAnalysis(), state.enhance));
  }
  /* The unedited preview pixels and how they sit in the output frame. */
  function previewFrame() {
    var resizing = !!state.resize && !state.cropMode;
    var key = [geoKey(), opsKey(), state.cropMode, previewMax(),
      resizing ? JSON.stringify(state.resize) + state.resample : ''].join('|');
    if (baseCache.key === key) return baseCache;
    var frame = { key: key, bg: resizing ? state.resize.bg : null, geo: null, original: null };
    if (!resizing) {
      frame.geo = buildGeometryCanvas({ maxDim: previewMax(), ignoreCrop: state.cropMode });
      frame.content = canvasPixels(frame.geo);
      frame.layout = identityLayout(frame.geo.width, frame.geo.height);
      frame.region = null;
      if (state.retouch.ops.length) frame.geo = buildGeometryCanvas({ maxDim: previewMax(), ignoreCrop: state.cropMode, original: true });
    } else {
      var lay = outputLayout();
      var k = Math.min(1, previewMax() / Math.max(lay.outW, lay.outH));
      var view = R.scaleLayout(lay, Math.max(1, Math.round(lay.outW * k)), Math.max(1, Math.round(lay.outH * k)));
      var size = R.contentSize(view);
      frame.content = R.resample(canvasPixels(buildGeometryCanvas({})), view, size.w, size.h, state.resample);
      frame.layout = view;
      frame.region = { sx: view.sx, sy: view.sy, sw: view.sw, sh: view.sh };
      var plain = state.retouch.ops.length
        ? R.resample(canvasPixels(buildGeometryCanvas({ original: true })), view, size.w, size.h, state.resample)
        : frame.content;
      frame.original = R.compose(plain, view, frame.bg, state.resample);
    }
    baseCache = frame;
    return frame;
  }

  /* Instant feedback for worker-bound renders: run the same engine at
     quarter scale on the spot (≈1/16 the pixels), upscale, and paint.
     The worker result replaces it moments later. Without this, tapping
     a heavy preset shows literally no change for ~1s+ on slow phones
     (measured 1.2s at 4x CPU throttle) — users tap again, queue work,
     and conclude the app is frozen. Skipped mid-drag (the worker snap
     frame already paints the previous result there). */
  function paintApproxPreview(frame, srcData, info, strength01, smoothKey) {
    try {
      var w = srcData.width, h = srcData.height;
      if (w < 320 || h < 240) return;
      var qw = Math.max(2, Math.round(w / 4)), qh = Math.max(2, Math.round(h / 4));
      var srcC = document.createElement('canvas'); srcC.width = w; srcC.height = h;
      srcC.getContext('2d').putImageData(new ImageData(srcData.data, w, h), 0, 0);
      var qc = document.createElement('canvas'); qc.width = qw; qc.height = qh;
      var qg = qc.getContext('2d');
      qg.imageSmoothingEnabled = true; qg.imageSmoothingQuality = 'high';
      qg.drawImage(srcC, 0, 0, qw, qh);
      var small = { data: qg.getImageData(0, 0, qw, qh).data, width: qw, height: qh };
      var fxSmall = E.stageFx(small, info.engine.fx, strength01, state.fx, {
        smoothCache: approxCache, smoothKey: smoothKey + '|approx'
      });
      var resSmall = E.stageAdjust(fxSmall, E.buildParams(info.engine, strength01, state.manual, state.fx));
      var rc = document.createElement('canvas'); rc.width = qw; rc.height = qh;
      rc.getContext('2d').putImageData(new ImageData(resSmall.data, qw, qh), 0, 0);
      var oc = document.createElement('canvas'); oc.width = w; oc.height = h;
      var og = oc.getContext('2d');
      og.imageSmoothingEnabled = true; og.imageSmoothingQuality = 'high';
      og.drawImage(rc, 0, 0, w, h);
      drawRenderResult({ data: og.getImageData(0, 0, w, h).data, width: w, height: h }, frame);
    } catch (e) { /* approximation only: the worker result still lands */ }
  }
  function renderNow() {
    if (!state.image) return;
    syncSource();
    var info = activeInfo();
    var strength01 = state.strength / 100;
    var frame = previewFrame();
    var enhKey = frame.key + (En.isActive(state.enhance) ? JSON.stringify(state.enhance) : '');
    if (enhCache.key !== enhKey && Object.keys(smoothCache).length > 8) smoothCache = {};
    if (enhCache.key !== enhKey) enhCache = { key: enhKey, data: enhancePixels(frame.content) };
    var srcData = enhCache.data;
    frame.guide = srcData.data;      // colours before any look: how skin is recognised
    frame.guideKey = enhKey;
    var width = srcData.width, height = srcData.height;
    var smoothKey = enhKey;
    // local edits are applied on top, so dragging their sliders reuses this render
    var renderKey = [smoothKey, info.id, JSON.stringify(info.engine), state.strength,
      JSON.stringify(state.manual), JSON.stringify(state.fx)].join('|');
    var local = localEdits();
    var photoKey = renderKey + JSON.stringify([state.curves, shownMix(), local.layers, local.focus,
      local.db.map(function (s) { return s.id + ':' + s.pts.length; }),
      [local.skin.tone, local.skin.texture, local.skin.blemish, local.skin.preserve, local.skin.strength, local.skin.protect],
      local.skin.strokes.map(function (s) { return s.id + ':' + s.pts.length; })]) + state.resample +
      (PSc.isActive(state.scene) ? JSON.stringify([PSc.maskKey(state.scene), state.scene.edge, state.scene.bg, state.scene.sil]) : '') +
      (shownLighting() ? JSON.stringify(shownLighting()) : '') +
      (shownFabric() && FB.active(shownFabric()) ? JSON.stringify(shownFabric()) : '') +
      (shownAtmosphere() && ATM.active(shownAtmosphere()) ? JSON.stringify(shownAtmosphere()) : '') +
      (shownContour() ? JSON.stringify([shownContour().strength, shownContour().edge, shownContour().protectBg,
        shownContour().strokes.map(function (st) { return st.id + ':' + st.pts.length; })]) : '');
    accurate.pending(photoKey);
    if (photoKey === lastBaseKey) {
      // only text, stickers or the frame changed
      workerToken++;
      workerPending = null;
      pendingBaseKey = null;
      $('renderingChip').hidden = true;
      paint();
      if (sceneUI) sceneUI.draw();     // the selection may have changed with no effect on the photo
      accurate.settled(photoKey);
      return;
    }
    if (photoKey === pendingBaseKey) return;     // already being rendered off-thread
    // the worker is already making this render: only what is applied after it
    // (curves, local edits) has changed, so keep waiting for it
    if (pendingBaseKey && !workerDisabled && workerPendingGeo && workerPendingGeo.renderKey === renderKey) {
      workerPendingGeo.photoKey = pendingBaseKey = photoKey;
      return;
    }
    frame.photoKey = photoKey;
    pendingBaseKey = null;
    if (globalCache.key === renderKey) {
      workerToken++;
      workerPending = null;
      $('renderingChip').hidden = true;
      drawRenderResult(globalCache.data, frame);
      return;
    }

    // Heavy effects go to the worker when available (UI stays responsive);
    // anything else — and any failure — renders synchronously on the spot.
    // On slow devices the governor also routes ordinary renders to the
    // worker once measured main-thread renders are sustainedly slow, so slider
    // drags never block the UI thread on pixel work.
    var fxEff = info.engine.fx || {};
    var heavy = (fxEff.look || ((fxEff.bilateral > 0 || fxEff.halftone > 0) && width * height > 350000));
    var wkr = (heavy || syncSlow) ? getRenderWorker() : null;
    if (wkr) {
      var token = ++workerToken;
      var req = {
        token: token, data: srcData.data, width: width, height: height,
        preset: info.engine, smoothKey: smoothKey, t0: performance.now()
      };
      frame.renderKey = renderKey;
      req.frameSnap = snapFrame(frame);
      workerPendingGeo = frame;
      pendingBaseKey = photoKey;
      if (workerBusy) workerPending = req;
      else dispatchWorker(req);
      if (!interacting) {
        paintApproxPreview(frame, srcData, info, strength01, smoothKey);
        // the paint cleared pendingBaseKey; restore it while a job is owed
        if (workerBusy || workerPending) pendingBaseKey = photoKey;
      }
      return;
    }
    // Synchronous path: invalidate any in-flight worker result / queued request
    // so a stale off-thread render can never overwrite this fresher frame.
    workerToken++;
    workerPending = null;

    var tSync0 = performance.now();
    var fxKey = [
      smoothKey, info.id,
      state.presetId === 'none' ? '' : (info.engine.fx ? JSON.stringify(info.engine.fx) : ''),
      state.strength, JSON.stringify(state.fx)
    ].join('|');
    if (fxCache.key !== fxKey) {
      fxCache.data = E.stageFx(srcData, info.engine.fx, strength01, state.fx, {
        smoothCache: smoothCache,
        smoothKey: smoothKey
      });
      fxCache.key = fxKey;
    }
    var params = E.buildParams(info.engine, strength01, state.manual, state.fx);
    var result = E.stageAdjust(fxCache.data, params);
    globalCache = { key: renderKey, data: result };
    drawRenderResult(result, frame);
    noteRenderMs(performance.now() - tSync0, true);
  }

  /* ---------------- Accurate Preview (optional, off by default) ---------------- */
  var accurate = window.PrismAccurate.controller({
    available: function () { return typeof Worker !== 'undefined' && /^https?:$/.test(location.protocol); },
    createWorker: function () { return new Worker('js/accurate-worker.js'); },
    env: function () {
      var phone = false;
      try { phone = window.matchMedia('(max-width: 760px)').matches || (window.matchMedia('(pointer: coarse)').matches && window.innerWidth < 1024); }
      catch (e) { /* older engines: treat as desktop */ }
      return { memory: navigator.deviceMemory, phone: phone };
    },
    /* the normal preview now on screen, or null while it is still changing */
    describe: function () {
      if (!state.image || !basePhoto || !lastBaseKey || state.cropMode || (retouchUI && retouchUI.liveStroke()) || (fabricUI && fabricUI.liveStroke()) || (atmoUI && atmoUI.liveStroke()) || (contourUI && contourUI.liveStroke())) return null;
      var lay = outputLayout();
      return { key: lastBaseKey, outW: lay.outW, outH: lay.outH, srcW: srcCanvas.width, srcH: srcCanvas.height,
        target: { w: basePhoto.width, h: basePhoto.height } };
    },
    input: function () {
      var geo = buildGeometryCanvas({}), pixels = canvasPixels(geo), lay = outputLayout();
      geo.width = geo.height = 0;            // release the full-size canvas now
      return { pixels: pixels, job: photoJob({ w: lay.outW, h: lay.outH }, localEdits(), shownMix(), shownLighting()) };
    },
    show: function (img) {
      basePhoto = putCanvas(basePhoto, img);
      drawHistogram(img);
      paint();
    },
    restore: function () { lastBaseKey = null; requestRender(); },
    status: function (kind, text) {
      var chip = $('accurateChip');
      if (!chip) return;
      chip.hidden = kind === 'off';
      chip.dataset.state = kind;
      $('accurateText').textContent = text;
    }
  });
  if ($('btnAccurate')) {
    $('btnAccurate').hidden = false;         // shown only once it works
    $('btnAccurate').addEventListener('click', function () {
      var on = !accurate.isOn();
      accurate.set(on);
      this.classList.toggle('active', on);
      this.setAttribute('aria-pressed', String(on));
      if (on) toast('Accurate Preview renders at full resolution. Large photos can take several seconds.');
      requestRender();
    });
  }

  /* ---------------- layout / zoom / compare ---------------- */
  function computeFitW(single) {
    var cs = window.getComputedStyle(stageScroll);
    var padX = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
    var padY = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
    var aw = stageScroll.clientWidth - padX - 4;
    var ah = stageScroll.clientHeight - padY - 4;
    if (!lastRender || aw < 40 || ah < 40) return 320;
    var aspect = lastRender.w / lastRender.h;
    if (single) return Math.max(60, Math.min(aw, ah * aspect));
    return Math.max(60, Math.min((aw - 14) / 2, ah * aspect));
  }
  function layoutStage() {
    if (!state.image || !lastRender) return;
    var side = state.compareMode === 'side';
    var baseFit = computeFitW(!side);
    var factor = state.zoomFactor == null ? 1 : state.zoomFactor;
    if (side && state.zoomFactor != null) baseFit = computeFitW(false);
    var cssW = Math.round(baseFit * factor);
    cssW = clamp(cssW, 50, 9000);
    editCanvas.style.width = cssW + 'px';
    editCanvas.style.height = 'auto';
    if (side) {
      origCanvas.style.width = cssW + 'px';
      origCanvas.style.height = 'auto';
    }
    $('zoomPct').textContent = Math.round(cssW / lastRender.w * 100) + '%';
    updateCompareUI();
  }
  function updateCompareUI() {
    var mode = state.compareMode;
    var showOrig = mode !== 'off' || state.holdOriginal;
    origCanvas.hidden = !showOrig;
    stageEl.classList.toggle('compare-split', mode === 'split' && !state.holdOriginal);
    stageEl.classList.toggle('compare-hold', state.holdOriginal && mode !== 'side');
    stageEl.classList.toggle('side-by-side', mode === 'side');
    $('splitHandle').hidden = !(mode === 'split' && !state.cropMode);
    if (mode === 'split' && !state.holdOriginal) {
      stageEl.style.setProperty('--split', state.splitPos + '%');
      $('splitHandle').style.left = state.splitPos + '%';
      origCanvas.style.clipPath = 'inset(0 ' + (100 - state.splitPos) + '% 0 0)';
    } else {
      origCanvas.style.clipPath = '';
    }
    if (mode === 'split') $('splitHandle').style.left = state.splitPos + '%';
    var showLabels = (mode !== 'off' || state.holdOriginal) && !state.cropMode;
    $('labelBefore').hidden = !showLabels;
    $('labelAfter').hidden = !(showLabels && (mode === 'side' || mode === 'split'));
    if (mode === 'side') { $('labelBefore').style.left = '10px'; $('labelAfter').style.right = '10px'; }
    if (retouchUI) retouchUI.draw();
    if (creativeUI) creativeUI.draw();
    if (sceneUI) sceneUI.draw();
  }
  function setCompareMode(mode) {
    state.compareMode = mode;
    document.querySelectorAll('.seg-btn[data-compare]').forEach(function (b) {
      b.classList.toggle('active', b.dataset.compare === mode);
    });
    updateCompareUI();
    layoutStage();
  }
  var splitDragging = false;
  stageEl.addEventListener('pointerdown', function (e) {
    if (e.pointerType === 'touch' && !e.isPrimary) return; // second finger belongs to pinch
    if (state.compareMode !== 'split' || state.cropMode) return;
    if (e.target === $('splitHandle') || e.target.closest('#splitHandle') || e.target === editCanvas || e.target === origCanvas) {
      splitDragging = true;
      moveSplit(e);
    }
  });
  window.addEventListener('pointermove', function (e) { if (splitDragging) moveSplit(e); });
  window.addEventListener('pointerup', function () { splitDragging = false; });
  function moveSplit(e) {
    var rect = editCanvas.getBoundingClientRect();
    if (!rect.width) return;
    state.splitPos = clamp((e.clientX - rect.left) / rect.width * 100, 2, 98);
    updateCompareUI();
  }

  /* touch: pinch-to-zoom + drag-to-pan when zoomed in, double-tap/click fit↔100% */
  var stagePointers = new Map();
  var pinchState = null;
  function pointerDist() {
    var pts = Array.from(stagePointers.values());
    if (pts.length < 2) return 0;
    var dx = pts[0].x - pts[1].x, dy = pts[0].y - pts[1].y;
    return Math.sqrt(dx * dx + dy * dy);
  }
  function toolOn() {
    return !!(retouchUI && retouchUI.tool()) || !!(sceneUI && sceneUI.tool()) ||
      !!(fabricUI && fabricUI.tool()) || !!(atmoUI && atmoUI.tool()) || !!(contourUI && contourUI.tool());
  }
  function pointerMid() {
    var pts = Array.from(stagePointers.values());
    return { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
  }
  stageScroll.addEventListener('pointerdown', function (e) {
    if (state.cropMode || !state.image) return;
    stagePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (stagePointers.size === 2) {
      if (creativeUI) creativeUI.cancelDrag();
      pinchState = { dist: pointerDist(), factor: currentFactor(), mid: pointerMid() };
      splitDragging = false;
      e.preventDefault();
    }
  });
  window.addEventListener('pointermove', function (e) {
    if (!stagePointers.has(e.pointerId)) return;
    var prev = stagePointers.get(e.pointerId);
    var dx = e.clientX - prev.x, dy = e.clientY - prev.y;
    stagePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinchState && stagePointers.size >= 2) {
      var d = pointerDist();
      if (d > 0 && pinchState.dist > 0) {
        state.zoomFactor = clamp(pinchState.factor * d / pinchState.dist, 0.1, 14);
        layoutStage();
      }
      // two fingers also move the photo (one finger is busy while a tool is on)
      var mid = pointerMid();
      stageScroll.scrollLeft -= mid.x - pinchState.mid.x;
      stageScroll.scrollTop -= mid.y - pinchState.mid.y;
      pinchState.mid = mid;
      return;
    }
    // one-finger/mouse pan when zoomed beyond fit (and not split-dragging or in crop)
    if (stagePointers.size === 1 && !state.cropMode && !toolOn() && !(creativeUI && creativeUI.dragging()) && state.compareMode === 'off' && state.zoomFactor && state.zoomFactor > 1.02) {
      stageScroll.scrollLeft -= dx;
      stageScroll.scrollTop -= dy;
    }
  });
  function endStagePointer(e) {
    stagePointers.delete(e.pointerId);
    if (stagePointers.size < 2) pinchState = null;
  }
  window.addEventListener('pointerup', endStagePointer);
  window.addEventListener('pointercancel', endStagePointer);
  editCanvas.addEventListener('dblclick', function () {
    if (!state.image || document.body.classList.contains('fs-preview')) return;
    if (state.zoomFactor == null) $('btnZoom100').click();
    else $('btnZoomFit').click();
  });

  /* zoom controls */
  function currentFactor() { return state.zoomFactor == null ? 1 : state.zoomFactor; }
  $('btnZoomIn').addEventListener('click', function () {
    state.zoomFactor = clamp(currentFactor() * 1.3, 0.1, 14); layoutStage();
  });
  $('btnZoomOut').addEventListener('click', function () {
    state.zoomFactor = clamp(currentFactor() / 1.3, 0.1, 14); layoutStage();
  });
  $('btnZoomFit').addEventListener('click', function () {
    state.zoomFactor = null; layoutStage();
    toast('Fitted to screen');
  });
  $('btnZoom100').addEventListener('click', function () {
    if (!lastRender) return;
    var base = computeFitW(state.compareMode !== 'side');
    state.zoomFactor = clamp(lastRender.w / Math.max(1, base), 0.1, 20);
    layoutStage();
  });
  document.querySelectorAll('.seg-btn[data-compare]').forEach(function (b) {
    b.addEventListener('click', function () {
      if (b.dataset.compare !== 'off') leaveCrop();
      setCompareMode(b.dataset.compare);
    });
  });
  document.querySelectorAll('.view-extra').forEach(function (b) {
    b.addEventListener('click', function () { $(b.dataset.view).click(); });
  });
  var rzTimer = null;
  if (window.ResizeObserver) {
    new ResizeObserver(function () {
      clearTimeout(rzTimer);
      rzTimer = setTimeout(layoutStage, 60);
    }).observe(stageScroll);
  }

  /* ---------------- histogram ---------------- */
  function drawHistogram(result) {
    var cv = $('histogram');
    var ctx = cv.getContext('2d');
    var W = cv.width, H = cv.height;
    ctx.clearRect(0, 0, W, H);
    var binsR = new Float32Array(256), binsG = new Float32Array(256), binsB = new Float32Array(256);
    var total = result.width * result.height;
    var step = Math.max(1, Math.floor(total / 70000));
    var d = result.data;
    for (var i = 0; i < d.length; i += 4 * step) {
      binsR[d[i]]++; binsG[d[i + 1]]++; binsB[d[i + 2]]++;
    }
    function plot(bins, stroke, fill) {
      var max = 0, j;
      for (j = 0; j < 256; j++) if (bins[j] > max) max = bins[j];
      if (!max) return;
      ctx.beginPath();
      for (j = 0; j < 256; j++) {
        var x = j / 255 * W;
        var y = H - Math.sqrt(bins[j] / max) * (H - 4);
        if (j === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.lineTo(W, H); ctx.lineTo(0, H); ctx.closePath();
      ctx.fillStyle = fill; ctx.fill();
      ctx.strokeStyle = stroke; ctx.lineWidth = 1; ctx.stroke();
    }
    plot(binsR, 'rgba(255,110,110,.9)', 'rgba(255,80,80,.20)');
    plot(binsG, 'rgba(120,230,130,.9)', 'rgba(90,220,110,.16)');
    plot(binsB, 'rgba(110,160,255,.95)', 'rgba(90,140,255,.20)');
  }

  /* ---------------- status / inspector ---------------- */
  function updateStatusUI() {
    var edited = isEdited();
    var dot = $('statusDot');
    dot.className = 'status-dot' + (state.image ? (edited ? ' edited' : ' clean') : '');
    $('statusText').textContent = !state.image ? 'No image' : (edited ? 'Modified — original preserved' : 'Original');
    if (lastRender) $('dimsText').textContent = lastRender.w + ' × ' + lastRender.h + (Math.max(lastRender.w, lastRender.h) >= previewMax() ? ' preview' : '');
    $('infoWorkDims').textContent = lastRender ? lastRender.w + ' × ' + lastRender.h : '—';
    if (state.image && (state.resize || PC.visibleFrame(state.creative))) {
      var out = computeExportDimsUncapped();
      $('dimsText').textContent = 'Output ' + out.w + ' × ' + out.h;
    }
    $('infoEdits').textContent = edited ? 'Applied (undo available)' : 'None';
  }
  function updateInspector() {
    var info = activeInfo();
    $('inspPresetName').textContent = info.name;
    $('inspPresetCat').textContent = info.cat;
    $('inspPresetDesc').textContent = info.desc;
    $('infoPreset').textContent = info.name;
    var thumb = $('inspThumb');
    var src = thumbCache['custom:' + info.id] && info.id !== 'none' && state.presetId.indexOf('custom:') === 0
      ? thumbCache[state.presetId]
      : thumbCache[info.id];
    if (src) thumb.src = src; else if (thumb.getAttribute('src')) thumb.removeAttribute('src');
    // chips: dominant preset parameters + fx
    var chips = [];
    var prm = info.engine.params || {};
    Object.keys(prm).forEach(function (k) {
      if (prm[k]) chips.push('<span class="p-chip">' + (PARAM_LABEL[k] || k) + ' <b>' + (prm[k] > 0 ? '+' : '') + prm[k] + '</b></span>');
    });
    var fx = info.engine.fx || {};
    if (fx.look) {
      var LOOK_LABEL = { skin: 'Skin smoothing', paint: 'Painterly render', local: 'Local lighting', grade: 'Selective colour',
        light: 'Key light', haze: 'Atmosphere', softFocus: 'Soft focus', glow: 'Bloom', aberration: 'Lens fringe',
        leaks: 'Light leaks', surface: 'Surface texture', grain: 'Film grain', dust: 'Dust & scratches', frame: 'Film frame' };
      Object.keys(LOOK_LABEL).forEach(function (k) {
        if (fx.look[k]) chips.push('<span class="p-chip">' + LOOK_LABEL[k] + '</span>');
      });
    }
    if (fx.posterize) chips.push('<span class="p-chip">Posterize <b>' + fx.posterize + '</b></span>');
    if (fx.bilateral) chips.push('<span class="p-chip">Bilateral smoothing <b>' + Math.round(fx.bilateral * 100) + '%</b></span>');
    if (fx.edge) chips.push('<span class="p-chip">Edge lines <b>' + Math.round(fx.edge * 100) + '%</b></span>');
    if (fx.mono) chips.push('<span class="p-chip">Monochrome <b>' + Math.round(fx.mono * 100) + '%</b></span>');
    if (fx.sepia) chips.push('<span class="p-chip">Sepia <b>' + Math.round(fx.sepia * 100) + '%</b></span>');
    if (fx.halftone) chips.push('<span class="p-chip">Halftone</span>');
    if (fx.sketch) chips.push('<span class="p-chip">Sketch <b>' + Math.round(fx.sketch * 100) + '%</b></span>');
    if (fx.tealOrange) chips.push('<span class="p-chip">Teal &amp; orange grade</span>');
    if (state.presetId.indexOf('custom:') === 0) chips.push('<span class="p-chip">★ saved look</span>');
    $('inspChips').innerHTML = chips.join('');
    // strength
    $('strengthSlider').value = state.strength;
    $('strengthOut').textContent = state.strength + '%';
  }
  function updateRailStatus() {
    var el = $('railThumbStatus');
    if (thumbTotal && thumbDone < thumbTotal) el.textContent = 'Previews ' + thumbDone + '/' + thumbTotal;
    else el.textContent = state.image ? '✓ previews' : '';
  }

  /* ---------------- slider factory ---------------- */
  var sliderRegistry = [];
  function makeSliderRow(o) {
    var row = document.createElement('div');
    row.className = 'adj-row' + (o.compact ? ' fx-row' : '');
    row.innerHTML =
      '<label title="' + o.label + ' reset (double-click label)">' + o.label + '</label>' +
      '<input type="range" min="' + o.min + '" max="' + o.max + '" step="' + (o.step || 1) + '" aria-label="' + o.label + '">' +
      '<input type="number" class="val-input" min="' + o.min + '" max="' + o.max + '" step="' + (o.step || 1) + '" aria-label="' + o.label + ' value">' +
      '<button class="adj-reset" title="Reset ' + o.label + ' to ' + o.def + '" aria-label="Reset ' + o.label + '">⟲</button>';
    var range = row.querySelector('input[type=range]');
    var num = row.querySelector('.val-input');
    var resetBtn = row.querySelector('.adj-reset');
    var entry = { range: range, num: num, row: row, get: o.get, set: o.set, def: o.def, min: o.min, max: o.max };
    sliderRegistry.push(entry);

    function refreshRow() {
      var v = o.get();
      row.classList.toggle('is-default', v === o.def);
      row.classList.toggle('active-param', v !== o.def);
    }
    entry.refreshRow = refreshRow;
    range.addEventListener('input', function () {
      var v = parseFloat(range.value);
      o.set(v);
      num.value = v;
      refreshRow();
      requestRender();
    });
    range.addEventListener('change', function () { refreshRow(); afterSliderCommit(); });
    num.addEventListener('change', function () {
      var v = clamp(parseFloat(num.value) || 0, o.min, o.max);
      o.set(v);
      syncSliders();
      requestRender();
    });
    num.addEventListener('input', function () {
      var v = parseFloat(num.value);
      if (!isNaN(v)) { o.set(clamp(v, o.min, o.max)); requestRender(); }
    });
    resetBtn.addEventListener('click', function () {
      pushHistory();
      o.set(o.def);
      syncSliders();
      requestRender();
    });
    row.querySelector('label').addEventListener('dblclick', function () { resetBtn.click(); });
    refreshRow();
    return row;
  }
  function afterSliderCommit() { updateStatusUI(); }
  function syncSliders() {
    sliderRegistry.forEach(function (e) {
      var v = e.get();
      e.range.value = v;
      e.num.value = v;
      if (e.refreshRow) e.refreshRow();
    });
    $('strengthSlider').value = state.strength;
    $('strengthOut').textContent = state.strength + '%';
    updateUndoBtns();
    if (studio) studio.sync();
    if (retouchUI) retouchUI.sync();
    if (creativeUI) creativeUI.sync();
    if (curvesUI) curvesUI.sync();
    if (hslUI) hslUI.sync();
    if (sceneUI) sceneUI.sync();
    if (lightUI) lightUI.sync();
    if (fabricUI) fabricUI.sync();
    if (atmoUI) atmoUI.sync();
    if (contourUI) contourUI.sync();
  }

  function buildAdjustmentPanels() {
    var groups = { basic: [], detail: [], colour: [] };
    E.PARAM_DEFS.forEach(function (d) { groups[d[4]].push(d); });
    var wrap = $('adjustGroups');
    ['basic', 'detail', 'colour'].forEach(function (g) {
      var gh = document.createElement('h3');
      gh.className = 'group-title adj-group-head';
      gh.innerHTML = '<span class="chev">▾</span>' + GROUP_TITLES[g];
      gh.title = 'Collapse / expand this group';
      wrap.appendChild(gh);
      var gbody = document.createElement('div');
      gbody.className = 'adj-group-body';
      gbody.dataset.group = g;
      wrap.appendChild(gbody);
      gh.addEventListener('click', function () {
        var collapsed = gbody.classList.toggle('collapsed');
        gh.classList.toggle('collapsed', collapsed);
      });
      groups[g].forEach(function (d) {
        var key = d[0];
        gbody.appendChild(makeSliderRow({
          label: d[1], min: d[2], max: d[3], def: 0,
          get: function () { return state.manual[key] || 0; },
          set: function (v) { state.manual[key] = v; }
        }));
      });
    });

    var qwrap = $('quickSliders');
    ['brightness', 'contrast', 'saturation', 'temperature', 'vignette'].forEach(function (key) {
      var def = null;
      E.PARAM_DEFS.forEach(function (d) { if (d[0] === key) def = d; });
      qwrap.appendChild(makeSliderRow({
        label: def[1], min: def[2], max: def[3], def: 0, compact: true,
        get: function () { return state.manual[key] || 0; },
        set: function (v) { state.manual[key] = v; }
      }));
    });

    var fxwrap = $('fxSliders');
    var fxDefs = [
      ['posterize', 'Posterize levels', 0, 12],
      ['edge', 'Edge lines', 0, 100],
      ['sketch', 'Sketch / pencil', 0, 100],
      ['halftone', 'Halftone dots', 0, 100],
      ['mono', 'Monochrome', 0, 100],
      ['sepia', 'Sepia', 0, 100],
      ['glow', 'Glow', -100, 100]
    ];
    fxDefs.forEach(function (d) {
      var key = d[0];
      fxwrap.appendChild(makeSliderRow({
        label: d[1], min: d[2], max: d[3], def: 0, compact: true,
        get: function () { return state.fx[key] || 0; },
        set: function (v) { state.fx[key] = v; }
      }));
    });
  }

  /* ---------------- preset grid ---------------- */
  var ASPECTS = [
    ['free', 'Free', null], ['1:1', 'Square', 1], ['4:3', '4 : 3', 4 / 3],
    ['3:2', '3 : 2', 3 / 2], ['16:9', 'Wide', 16 / 9], ['3:4', 'Portrait', 3 / 4]
  ];
  function aspectRatio() {
    for (var i = 0; i < ASPECTS.length; i++) if (ASPECTS[i][0] === state.cropAspect) return ASPECTS[i][2];
    return null;
  }
  function customPseudo(c) {
    return { id: 'custom:' + c.id, name: c.name, category: 'custom', desc: 'Your saved preset', customId: c.id };
  }
  function presetGridItems() {
    var cat = state.uiCategory;
    var q = ($('presetSearch').value || '').trim().toLowerCase();
    var items = [];
    if (cat === 'all') {
      items.push(PP.NONE);
      PP.PRESETS.forEach(function (p) { items.push(p); });
      customs.forEach(function (c) { items.push(customPseudo(c)); });
    } else if (cat === 'custom') {
      customs.forEach(function (c) { items.push(customPseudo(c)); });
    } else {
      PP.PRESETS.forEach(function (p) { if (p.category === cat) items.push(p); });
      if (cat === 'all') items.unshift(PP.NONE);
    }
    if (q) {
      items = items.filter(function (p) {
        return p.name.toLowerCase().indexOf(q) !== -1 ||
          PP.categoryName(p.category).toLowerCase().indexOf(q) !== -1;
      });
    }
    return items;
  }
  function renderPresetGrid() {
    var grid = $('presetGrid');
    grid.innerHTML = '';
    var items = presetGridItems();
    $('presetCount').textContent = items.length + (items.length === 1 ? ' preset' : ' presets');
    if (!items.length) {
      grid.innerHTML = '<p class="panel-hint" style="grid-column:1/-1">' +
        (state.uiCategory === 'custom' ? 'No saved presets yet — use the “Mine” panel to save your current look.' : 'No presets match your search.') + '</p>';
      return;
    }
    items.forEach(function (p) {
      var btn = document.createElement('button');
      btn.className = 'preset-card' + (state.presetId === p.id ? ' active' : '');
      btn.dataset.presetId = p.id;
      btn.title = p.name + (p.desc ? ' — ' + p.desc : '');
      var src = thumbCache[p.id] || '';
      btn.innerHTML = '<img data-thumb="' + p.id + '" alt=""' + (src ? ' src="' + src + '"' : ' class="thumb-loading"') + '>' +
        '<span class="pc-name">' + p.name + '</span>' +
        '<span class="pc-cat">' + PP.categoryName(p.category) + '</span>';
      btn.addEventListener('click', function () { applyPresetById(p.id); });
      grid.appendChild(btn);
    });
  }
  function markActivePresetCards() {
    document.querySelectorAll('.preset-card').forEach(function (c) {
      c.classList.toggle('active', c.dataset.presetId === state.presetId);
    });
  }
  function buildCatChips() {
    var wrap = $('catChips');
    var collections = PP.CATEGORIES.filter(function (c) { return c.collection; });
    var others = PP.CATEGORIES.filter(function (c) { return !c.collection; });
    var cats = [{ id: 'all', name: 'All' }].concat(collections, others, [{ id: 'custom', name: '★ Mine' }]);
    cats.forEach(function (c) {
      var b = document.createElement('button');
      b.className = 'cat-chip' + (state.uiCategory === c.id ? ' active' : '');
      b.textContent = c.name;
      b.dataset.cat = c.id;
      b.addEventListener('click', function () {
        state.uiCategory = c.id;
        wrap.querySelectorAll('.cat-chip').forEach(function (x) { x.classList.toggle('active', x === b); });
        renderPresetGrid();
      });
      wrap.appendChild(b);
    });
    $('presetCount').textContent = (PP.PRESETS.length + 1) + ' presets';
  }
  function applyPresetById(id) {
    if (!state.image) { toast('Open a photo first — or load the sample.'); return; }
    pushHistory();
    if (id.indexOf('custom:') === 0) {
      var c = findCustom(id.slice(7));
      if (!c) { toast('Saved preset not found.'); return; }
      state.presetId = id;
      state.strength = c.strength;
      state.manual = Object.assign(E.defaultParams(), clone(c.manual));
      state.fx = Object.assign(blankFx(), clone(c.fxOverrides || c.fx || {}));
      // looks saved before v1.3 carry no enhancement: keep the current one
      if (c.enhance) state.enhance = clone(c.enhance);
      // a look saved before v1.6 was made without curves
      state.curves = C.normalize(c.curves);
      state.hsl = H.normalize(c.hsl);       // likewise before v1.9
      state.lighting = LS.normalize(c.lighting);   // and before v2.1
      state.fabric = FB.normalize(c.fabric);       // and before v2.3
      state.atmosphere = ATM.normalize(c.atmosphere);
      if (c.scene) {                        // keeps this photo's subject selection
        state.scene = PSc.copy({ strokes: state.scene.strokes, edge: state.scene.edge, bg: c.scene.bg, sil: c.scene.sil });
        if (!PSc.selected(state.scene)) toast('This look styles the background: select the subject in Backdrop to see it.');
      }
      toast('Applied “' + c.name + '”');
    } else {
      state.presetId = id;
      state.strength = 100;
      var p = PP.get(id);
      toast(id === 'none' ? 'Original restored (manual sliders kept)' : 'Applied “' + p.name + '”');
    }
    afterEdit();
  }

  /* ---------------- thumbnails ---------------- */
  function makeThumbBases() {
    thumbSourceCanvas = document.createElement('canvas');
    var sw = 320;
    var src = state.image ? srcCanvas : window.PhotoSample.makeSampleCanvas(800, 533);
    var sh = Math.max(1, Math.round(sw * src.height / src.width));
    thumbSourceCanvas.width = sw; thumbSourceCanvas.height = sh;
    thumbSourceCanvas.getContext('2d').drawImage(src, 0, 0, sw, sh);
    thumbBaseCanvas = document.createElement('canvas');
    var bw = 240;
    var bh = Math.max(1, Math.round(bw * src.height / src.width));
    thumbBaseCanvas.width = bw; thumbBaseCanvas.height = bh;
    thumbBaseCanvas.getContext('2d').drawImage(src, 0, 0, bw, bh);
  }
  function thumbDataURL(settings) {
    var w = thumbBaseCanvas.width, h = thumbBaseCanvas.height;
    var srcData = thumbBaseCanvas.getContext('2d').getImageData(0, 0, w, h);
    if (settings.enhance && En.isActive(settings.enhance)) {
      srcData = En.apply(srcData, En.resolve(En.analyze(srcData), settings.enhance));
    }
    var fxRes = E.stageFx(srcData, settings.preset.fx, settings.strength / 100, settings.fxOverrides || blankFx());
    var params = E.buildParams(settings.preset, settings.strength / 100, settings.manual || E.defaultParams(), settings.fxOverrides || blankFx());
    var out = E.stageAdjust(fxRes, params);
    if (settings.curves) out = C.apply(out, C.normalize(settings.curves));
    if (settings.hsl) out = H.apply(out, H.normalize(settings.hsl));
    if (settings.lighting) out = LS.apply(out, LS.normalize(settings.lighting));
    /* mask-scoped studios cannot be judged on a thumbnail without the
       subject selection, so their thumbnails show the whole-photo scope */
    if (settings.fabric && settings.fabric.scope === 'all') out = FB.apply(out, settings.fabric, null);
    if (settings.atmosphere && settings.atmosphere.scope === 'all') out = ATM.apply(out, settings.atmosphere, null);
    var c = document.createElement('canvas');
    c.width = w; c.height = h;
    c.getContext('2d').putImageData(new ImageData(out.data, w, h), 0, 0);
    return c.toDataURL('image/jpeg', 0.78);
  }
  function setThumb(id, url) {
    thumbCache[id] = url;
    document.querySelectorAll('img[data-thumb="' + id + '"]').forEach(function (img) {
      img.src = url;
      img.classList.remove('thumb-loading');
    });
    var info = activeInfo();
    var activeKey = state.presetId.indexOf('custom:') === 0 ? state.presetId : info.id;
    if (id === activeKey) $('inspThumb').src = url;
  }
  function thumbSettingsFor(id) {
    if (id === 'none') return null;
    if (id.indexOf('custom:') === 0) {
      var c = findCustom(id.slice(7));
      if (!c) return null;
      return {
        preset: PP.get(c.basePresetId), strength: c.strength, enhance: c.enhance, curves: c.curves, hsl: c.hsl, lighting: c.lighting, fabric: c.fabric, atmosphere: c.atmosphere,
        manual: Object.assign(E.defaultParams(), clone(c.manual || {})),
        fxOverrides: Object.assign(blankFx(), clone(c.fxOverrides || c.fx || {}))
      };
    }
    return { preset: PP.get(id), strength: 100, manual: E.defaultParams(), fxOverrides: blankFx() };
  }
  function generateThumbs() {
    makeThumbBases();
    thumbCache = {};
    var ids = ['none'];
    PP.PRESETS.forEach(function (p) { ids.push(p.id); });
    customs.forEach(function (c) { ids.push('custom:' + c.id); });
    thumbQueue = ids.slice();
    thumbTotal = ids.length; thumbDone = 0;
    updateRailStatus();
    if (thumbTimer) { clearTimeout(thumbTimer); thumbTimer = null; }
    if (thumbIdleId != null && window.cancelIdleCallback) { cancelIdleCallback(thumbIdleId); thumbIdleId = null; }
    var scheduleStep = function (delay) {
      if (window.requestIdleCallback) {
        thumbIdleId = requestIdleCallback(function () { thumbIdleId = null; step(); }, { timeout: 300 });
      } else thumbTimer = setTimeout(step, delay || 40);
    };
    var step = function () {
      if (interacting || workerBusy) { thumbTimer = setTimeout(step, 200); return; }
      var slice0 = performance.now();
      while (thumbQueue.length && performance.now() - slice0 < 8) {
        var id = thumbQueue.shift();
        try {
          if (id === 'none') {
            setThumb('none', thumbBaseCanvas.toDataURL('image/jpeg', 0.82));
          } else {
            var s = thumbSettingsFor(id);
            if (s) setThumb(id, thumbDataURL(s));
          }
        } catch (e) { /* keep placeholder */ }
        thumbDone++;
      }
      updateRailStatus();
      if (thumbQueue.length) scheduleStep(40);
    };
    thumbTimer = setTimeout(step, 10);
  }

  /* ---------------- filters panel ---------------- */
  var FILTERS = [
    { name: 'None', desc: 'Clear all quick-filter overlays', fx: {}, clear: true },
    { name: 'Mono', desc: 'Instant black & white', fx: { mono: 100 }, thumb: 'classic-bw' },
    { name: 'Warm Sepia', desc: 'Aged brown monochrome', fx: { sepia: 80 }, thumb: 'sepia-classic' },
    { name: 'Soft Mono', desc: 'Gentle grey with a warm tint', fx: { mono: 85, sepia: 18 }, thumb: 'soft-monochrome' },
    { name: 'Posterize', desc: '4-level screen-print colour', fx: { posterize: 4, edge: 20 }, thumb: 'posterize-effect' },
    { name: 'Sketch', desc: 'Pencil lines on paper', fx: { sketch: 95, mono: 85 }, thumb: 'sketch-effect' },
    { name: 'Halftone', desc: 'Print-dot comic screening', fx: { halftone: 100 }, thumb: 'halftone-effect' },
    { name: 'Neon Glow', desc: 'Posterised glow', fx: { posterize: 6, glow: 70 }, thumb: 'neon-glow' },
    { name: 'Edge Ink', desc: 'Bold contour drawing', fx: { edge: 80 }, thumb: 'edge-art' },
    { name: 'Dream Glow', desc: 'Soft luminous bloom', fx: { glow: 55 }, thumb: 'dreamy-colours' }
  ];
  function fxEquals(a, b) {
    var keys = ['glow', 'posterize', 'edge', 'sketch', 'halftone', 'mono', 'sepia'];
    return keys.every(function (k) { return (a[k] || 0) === (b[k] || 0); });
  }
  function buildFilterList() {
    var wrap = $('filterList');
    wrap.innerHTML = '';
    FILTERS.forEach(function (f, idx) {
      var target = Object.assign(blankFx(), f.fx);
      var btn = document.createElement('button');
      btn.className = 'filter-btn' + (fxEquals(state.fx, target) ? ' active' : '');
      btn.dataset.filterIdx = idx;
      var img = f.thumb ? '<img data-thumb="' + f.thumb + '" alt=""' + (thumbCache[f.thumb] ? ' src="' + thumbCache[f.thumb] + '"' : '') + '>' : '';
      btn.innerHTML = img + '<span><span class="fb-name">' + f.name + '</span><span class="fb-desc">' + f.desc + '</span></span>' +
        (fxEquals(state.fx, target) ? '<span class="fb-state">ON</span>' : '');
      btn.addEventListener('click', function () {
        if (!state.image) { toast('Open a photo first.'); return; }
        pushHistory();
        state.fx = Object.assign(blankFx(), f.fx);
        syncSliders();
        buildFilterList();
        requestRender();
        updateStatusUI();
        if (!f.clear) toast('Filter: ' + f.name);
      });
      wrap.appendChild(btn);
    });
  }

  /* ---------------- after-edit sync ---------------- */
  function afterEdit() {
    syncSliders();
    markActivePresetCards();
    updateInspector();
    updateStatusUI();
    requestRender();
  }

  /* ---------------- crop ---------------- */
  function buildAspectGrid() {
    var wrap = $('aspectGrid');
    ASPECTS.forEach(function (a) {
      var b = document.createElement('button');
      b.className = 'aspect-btn' + (state.cropAspect === a[0] ? ' active' : '');
      b.dataset.aspect = a[0];
      var ratio = a[2];
      var bw = 26, bh = ratio ? Math.round(26 / ratio) : 20;
      if (bh > 26) { bh = 26; bw = Math.round(26 * ratio); }
      b.innerHTML = '<span class="asp-box" style="width:' + bw + 'px;height:' + bh + 'px"></span>' + a[1];
      b.addEventListener('click', function () {
        state.cropAspect = a[0];
        wrap.querySelectorAll('.aspect-btn').forEach(function (x) { x.classList.toggle('active', x === b); });
        if (state.image) {
          if (!state.cropMode) enterCropMode(true);
          else { fitCropTempToAspect(); positionCropBox(); }
        }
      });
      wrap.appendChild(b);
    });
  }
  function fitCropTempToAspect() {
    var ar = aspectRatio();
    var rd = rotatedDims();
    if (!ar) { cropTemp = { x: 0.05, y: 0.05, w: 0.9, h: 0.9 }; return; }
    var frameAr = rd.w / rd.h;
    var w, h;
    if (ar > frameAr) { w = 0.92; h = w * frameAr / ar; }
    else { h = 0.92; w = h * ar / frameAr; }
    cropTemp = { x: (1 - w) / 2, y: (1 - h) / 2, w: w, h: h };
  }
  function enterCropMode(freshAspect) {
    if (!state.image) { toast('Open a photo first.'); return; }
    if (state.compareMode !== 'off') setCompareMode('off');
    if (retouchUI) retouchUI.done();
    state.cropMode = true;
    if (state.geometry.crop && !freshAspect) cropTemp = clone(state.geometry.crop);
    else fitCropTempToAspect();
    $('cropOverlay').hidden = false;
    $('btnCropMode').textContent = 'Cropping… (drag on the photo)';
    $('btnCropMode').classList.add('toggle-on');
    $('cropModeActions').hidden = false;
    $('cropHint').textContent = 'Drag on the photo to draw a crop. Pull a corner to resize; drag inside the box to move it. Choose an aspect ratio above, or use Free.';
    requestRender();
  }
  function exitCropMode(rerender) {
    state.cropMode = false;
    cropTemp = null;
    cropDrag = null;
    $('cropOverlay').hidden = true;
    $('btnCropMode').textContent = 'Start cropping';
    $('btnCropMode').classList.remove('toggle-on');
    $('cropModeActions').hidden = true;
    updateCropInfo();
    if (rerender !== false) requestRender();
  }
  /* going to another tool drops the unapplied box; an applied crop is kept */
  function leaveCrop() {
    if (state.cropMode) exitCropMode(true);
  }
  function updateCropInfo() {
    var el = $('cropInfo');
    if (!state.image) { el.innerHTML = ''; return; }
    var rd = rotatedDims();
    var c = state.cropMode ? cropTemp : state.geometry.crop;
    if (!c) { el.innerHTML = 'No crop applied. Full frame: <strong>' + rd.w + ' × ' + rd.h + '</strong>'; return; }
    el.innerHTML = 'Crop: <strong>' + Math.round(rd.w * c.w) + ' × ' + Math.round(rd.h * c.h) + '</strong> px ' +
      'starting at ' + Math.round(rd.w * c.x) + ', ' + Math.round(rd.h * c.y);
  }
  function positionCropBox() {
    if (!state.cropMode || !cropTemp) return;
    var box = $('cropBox');
    var ov = $('cropOverlay');
    box.style.left = (cropTemp.x * 100) + '%';
    box.style.top = (cropTemp.y * 100) + '%';
    box.style.width = (cropTemp.w * 100) + '%';
    box.style.height = (cropTemp.h * 100) + '%';
    var t = ov.querySelector('.crop-dim-t'), b = ov.querySelector('.crop-dim-b');
    var l = ov.querySelector('.crop-dim-l'), r = ov.querySelector('.crop-dim-r');
    var x2 = cropTemp.x + cropTemp.w, y2 = cropTemp.y + cropTemp.h;
    t.style.cssText = 'left:0;right:0;top:0;height:' + (cropTemp.y * 100) + '%';
    b.style.cssText = 'left:0;right:0;bottom:0;height:' + ((1 - y2) * 100) + '%';
    l.style.cssText = 'left:0;top:' + (cropTemp.y * 100) + '%;height:' + (cropTemp.h * 100) + '%;width:' + (cropTemp.x * 100) + '%';
    r.style.cssText = 'right:0;top:' + (cropTemp.y * 100) + '%;height:' + (cropTemp.h * 100) + '%;width:' + ((1 - x2) * 100) + '%';
    updateCropInfo();
  }
  function overlayFraction(e) {
    var rect = $('cropOverlay').getBoundingClientRect();
    return {
      x: clamp((e.clientX - rect.left) / rect.width, 0, 1),
      y: clamp((e.clientY - rect.top) / rect.height, 0, 1)
    };
  }
  function clampCrop() {
    var ar = aspectRatio();
    cropTemp.w = clamp(cropTemp.w, 0.03, 1);
    cropTemp.h = clamp(cropTemp.h, 0.03, 1);
    cropTemp.x = clamp(cropTemp.x, 0, 1 - cropTemp.w);
    cropTemp.y = clamp(cropTemp.y, 0, 1 - cropTemp.h);
    if (ar) {
      // enforce aspect by trimming the smaller dimension
      var rd = rotatedDims();
      var frameAr = rd.w / rd.h;
      var curAr = (cropTemp.w * rd.w) / (cropTemp.h * rd.h);
      if (Math.abs(curAr - ar) > 0.01) {
        if (curAr > ar) cropTemp.w = cropTemp.h * rd.h * ar / rd.w;
        else cropTemp.h = cropTemp.w * rd.w / (rd.h * ar);
        cropTemp.w = clamp(cropTemp.w, 0.03, 1 - cropTemp.x);
        cropTemp.h = clamp(cropTemp.h, 0.03, 1 - cropTemp.y);
      }
    }
  }
  var cropDrag = null;
  $('cropOverlay').addEventListener('pointerdown', function (e) {
    if (!state.cropMode) return;
    var p = overlayFraction(e);
    if (e.target.closest('#cropBox') && !e.target.closest('.crop-handle')) {
      cropDrag = { mode: 'move', dx: p.x - cropTemp.x, dy: p.y - cropTemp.y };
    } else if (e.target.closest('.crop-handle')) {
      cropDrag = { mode: 'resize', handle: e.target.closest('.crop-handle').dataset.h };
    } else {
      cropDrag = { mode: 'draw', sx: p.x, sy: p.y };
      cropTemp = { x: p.x, y: p.y, w: 0.001, h: 0.001 };
    }
    e.preventDefault();
  });
  window.addEventListener('pointermove', function (e) {
    if (!cropDrag || !state.cropMode) return;
    var p = overlayFraction(e);
    if (cropDrag.mode === 'move') {
      cropTemp.x = p.x - cropDrag.dx;
      cropTemp.y = p.y - cropDrag.dy;
    } else if (cropDrag.mode === 'draw') {
      cropTemp.x = Math.min(cropDrag.sx, p.x);
      cropTemp.y = Math.min(cropDrag.sy, p.y);
      cropTemp.w = Math.abs(p.x - cropDrag.sx);
      cropTemp.h = Math.abs(p.y - cropDrag.sy);
    } else if (cropDrag.mode === 'resize') {
      var hnd = cropDrag.handle;
      var x2 = cropTemp.x + cropTemp.w, y2 = cropTemp.y + cropTemp.h;
      if (hnd.indexOf('w') !== -1) { cropTemp.x = Math.min(p.x, x2 - 0.02); cropTemp.w = x2 - cropTemp.x; }
      if (hnd.indexOf('e') !== -1) { cropTemp.w = Math.max(0.02, p.x - cropTemp.x); }
      if (hnd.indexOf('n') !== -1) { cropTemp.y = Math.min(p.y, y2 - 0.02); cropTemp.h = y2 - cropTemp.y; }
      if (hnd.indexOf('s') !== -1) { cropTemp.h = Math.max(0.02, p.y - cropTemp.y); }
    }
    clampCrop();
    positionCropBox();
  });
  window.addEventListener('pointerup', function () { cropDrag = null; });
  window.addEventListener('pointercancel', function () { cropDrag = null; });
  $('btnCropMode').addEventListener('click', function () {
    if (state.cropMode) exitCropMode(true);
    else enterCropMode(false);
  });
  $('btnCropApply').addEventListener('click', function () {
    if (!cropTemp) return;
    pushHistory();
    state.geometry.crop = clone(cropTemp);
    exitCropMode(false);
    fxCache.key = null;
    updateStatusUI();
    requestRender();
    toast('Crop applied');
  });
  $('btnCropCancel').addEventListener('click', function () { exitCropMode(true); });
  $('btnResetCrop').addEventListener('click', function () {
    leaveCrop();
    if (!state.geometry.crop) { toast('No crop to remove.'); return; }
    pushHistory();
    state.geometry.crop = null;
    fxCache.key = null;
    updateCropInfo(); updateStatusUI();
    requestRender();
    toast('Crop removed');
  });

  /* rotate / flip */
  function rotateBy(deg) {
    if (!state.image) return;
    if (state.cropMode) exitCropMode(false);
    pushHistory();
    state.geometry.rotation = ((state.geometry.rotation + deg) % 360 + 360) % 360;
    state.geometry.crop = null;
    fxCache.key = null;
    updateCropInfo(); updateStatusUI();
    requestRender();
  }
  $('btnRotL').addEventListener('click', function () { rotateBy(-90); });
  $('btnRotR').addEventListener('click', function () { rotateBy(90); });
  $('btnFlipH').addEventListener('click', function () {
    if (!state.image) return;
    if (state.cropMode) exitCropMode(false);
    pushHistory();
    state.geometry.flipH = !state.geometry.flipH;
    state.geometry.crop = null;
    fxCache.key = null; updateCropInfo(); updateStatusUI(); requestRender();
  });
  $('btnFlipV').addEventListener('click', function () {
    if (!state.image) return;
    if (state.cropMode) exitCropMode(false);
    pushHistory();
    state.geometry.flipV = !state.geometry.flipV;
    state.geometry.crop = null;
    fxCache.key = null; updateCropInfo(); updateStatusUI(); requestRender();
  });

  /* ---------------- custom presets UI ---------------- */
  function buildCustomPanel() {
    var sel = $('customCategory');
    sel.innerHTML = '';
    PP.CATEGORIES.forEach(function (c) {
      var o = document.createElement('option');
      o.value = c.id; o.textContent = c.name;
      sel.appendChild(o);
    });
    renderCustomList();
  }
  function renderCustomList() {
    var wrap = $('customList');
    wrap.innerHTML = '';
    $('customEmpty').hidden = customs.length > 0;
    customs.forEach(function (c) {
      var div = document.createElement('div');
      div.className = 'custom-item';
      var src = thumbCache['custom:' + c.id] || '';
      var date = c.createdAt ? new Date(c.createdAt).toLocaleDateString() : '';
      div.innerHTML =
        '<img data-thumb="custom:' + c.id + '"' + (src ? ' src="' + src + '"' : '') + ' alt="">' +
        '<span class="ci-text"><span class="ci-name">' + escapeHtml(c.name) + '</span>' +
        '<span class="ci-sub">' + PP.categoryName(c.category) + ' · ' + date + '</span></span>' +
        '<button class="ci-apply">Apply</button>' +
        '<button class="ci-del" title="Delete preset" aria-label="Delete preset"><svg viewBox="0 0 24 24"><path d="M4 7h16M9 7V4h6v3m-8 0l1 13h8l1-13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></button>';
      div.querySelector('.ci-apply').addEventListener('click', function () { applyPresetById('custom:' + c.id); });
      div.querySelector('.ci-del').addEventListener('click', function () {
        customs = customs.filter(function (x) { return x.id !== c.id; });
        persistCustoms();
        if (state.presetId === 'custom:' + c.id) { state.presetId = 'none'; afterEdit(); }
        renderCustomList();
        renderPresetGrid();
        toast('Deleted “' + c.name + '”');
      });
      wrap.appendChild(div);
    });
  }
  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }
  $('btnSavePreset').addEventListener('click', function () {
    var name = $('customName').value.trim() || ('My Look ' + (customs.length + 1));
    var info = activeInfo();
    var baseId = state.presetId.indexOf('custom:') === 0
      ? (findCustom(state.presetId.slice(7)) || {}).basePresetId || 'none'
      : state.presetId;
    var entry = {
      id: 'c' + Date.now().toString(36) + Math.floor(Math.random() * 999),
      name: name,
      category: $('customCategory').value,
      basePresetId: baseId,
      strength: state.strength,
      manual: clone(state.manual),
      fxOverrides: clone(state.fx),
      enhance: clone(state.enhance),
      curves: C.copy(state.curves),
      hsl: H.copy(state.hsl),
      lighting: LS.copy(state.lighting),
      fabric: FB.forStorage(state.fabric),           // settings travel; painted masks belong to one photo
      atmosphere: ATM.forStorage(state.atmosphere),
      createdAt: Date.now()
    };
    // background and silhouette styling travels with the look; the brush strokes
    // belong to one photo, and a chosen background picture to one session
    if (PSc.isActive(state.scene)) {
      var sc = PSc.copy(state.scene);
      if (sc.bg.mode === 'image') { sc.bg.mode = 'keep'; sc.bg.image = null; }
      entry.scene = { bg: sc.bg, sil: sc.sil };
    }
    customs.unshift(entry);
    persistCustoms();
    $('customName').value = '';
    // generate its thumbnail from the current photo (or sample)
    try { setThumb('custom:' + entry.id, thumbDataURL(thumbSettingsFor('custom:' + entry.id))); } catch (e) {}
    renderCustomList();
    renderPresetGrid();
    toast('Saved preset “' + name + '” (stored on this device)');
    void info;
  });

  /* ---------------- reset buttons ---------------- */
  function resetEdits(clearGeometry, label) {
    if (!state.image) return;
    pushHistory();
    state.presetId = 'none';
    state.strength = 100;
    state.manual = E.defaultParams();
    state.fx = blankFx();
    state.enhance = En.defaults();
    state.resize = null;
    if (curvesUI) curvesUI.cancel();
    state.curves = C.identity();
    state.hsl = H.identity();
    if (hslUI) hslUI.showAfter();
    if (retouchUI) retouchUI.done();
    state.retouch = RT.empty();
    state.scene = PSc.empty();
    if (sceneUI) sceneUI.reset();
    if (lightUI) lightUI.showAfter();
    state.lighting = LS.defaults();
    state.fabric = FB.defaults();
    if (fabricUI) fabricUI.showAfter();
    state.atmosphere = ATM.defaults();
    if (atmoUI) atmoUI.showAfter();
    state.contour = CT.defaults();
    if (contourUI) { contourUI.showAfter(); contourUI.reset(); }
    state.creative.layers = [];
    if (creativeUI) creativeUI.select(null);
    if (clearGeometry) {
      if (state.cropMode) exitCropMode(false);
      state.geometry = blankGeometry();
    }
    fxCache.key = null;
    buildFilterList();
    afterEdit();
    updateCropInfo();
    toast(label || 'All edits reset (Ctrl+Z to undo)');
  }
  $('btnReset').addEventListener('click', function () { resetEdits(true, 'Image reset to original'); });
  $('btnResetAllEdits').addEventListener('click', function () { resetEdits(true); });
  $('btnResetPreset').addEventListener('click', function () {
    if (!state.image) return;
    pushHistory();
    state.presetId = 'none';
    state.strength = 100;
    afterEdit();
    toast('Preset removed (manual adjustments kept)');
  });
  $('btnResetAdjust').addEventListener('click', function () {
    if (!state.image) return;
    pushHistory();
    state.manual = E.defaultParams();
    afterEdit();
    toast('Adjustments reset');
  });
  $('btnResetFx').addEventListener('click', function () {
    if (!state.image) return;
    pushHistory();
    state.fx = blankFx();
    syncSliders();
    buildFilterList();
    requestRender(); updateStatusUI();
    toast('Effect overlays cleared');
  });
  $('btnClearFilters').addEventListener('click', function () { $('btnResetFx').click(); });

  /* strength slider */
  $('strengthSlider').addEventListener('input', function (e) {
    state.strength = parseInt(e.target.value, 10);
    $('strengthOut').textContent = state.strength + '%';
    requestRender();
  });
  $('strengthSlider').addEventListener('change', function () { updateStatusUI(); });

  /* hold-to-compare */
  function setHold(v) {
    if (!state.image) return;
    state.holdOriginal = v;
    $('btnHoldCompare').classList.toggle('holding', v);
    updateCompareUI();
    if (sceneUI) sceneUI.draw();
  }
  var holdBtn = $('btnHoldCompare');
  holdBtn.addEventListener('pointerdown', function (e) { e.preventDefault(); setHold(true); });
  ['pointerup', 'pointerleave', 'pointercancel'].forEach(function (ev) {
    holdBtn.addEventListener(ev, function () { setHold(false); });
  });

  /* ---------------- image loading ---------------- */
  function showImageInfo(meta) {
    $('infoFile').textContent = meta.name;
    $('infoOrigDims').textContent = meta.w + ' × ' + meta.h;
    $('infoFileSize').textContent = meta.size ? fmtBytes(meta.size) : (meta.isCollage ? 'Collage' : fmtBytes(meta.size));
    var short = meta.name.length > 26 ? meta.name.slice(0, 24) + '…' : meta.name;
    $('fileText').textContent = short;
  }
  function showStage() {
    $('emptyState').hidden = true;
    $('stageWrap').hidden = false;
    $('btnExport').disabled = false;
    $('btnReset').disabled = false;
    $('btnHoldCompare').disabled = false;
  }
  function finalizeLoad(meta) {
    dismissWelcome(true);
    /* Recycle the render worker per photo: its heap (cached bilateral
       buffers, job copies) otherwise lives for the entire session. */
    if (renderWorker) { try { renderWorker.terminate(); } catch (e) {} renderWorker = null; }
    workerBusy = false; workerPending = null; workerPendingGeo = null; workerToken++;
    state.image = meta;
    // fresh edit session for the new photo
    state.presetId = 'none';
    state.strength = 100;
    state.manual = E.defaultParams();
    state.fx = blankFx();
    state.geometry = blankGeometry();
    state.enhance = En.defaults();
    state.resize = null;
    if (curvesUI) curvesUI.cancel();
    state.curves = C.identity();
    state.hsl = H.identity();
    if (hslUI) hslUI.showAfter();
    baseCache = { key: null }; enhCache = { key: null }; analysisCache = { key: null };
    state.retouch = RT.empty();
    state.scene = PSc.empty();
    maskStore = []; alphaStore = { key: null, data: null }; backdrops = {};
    state.lighting = LS.defaults();
    if (lightUI) lightUI.showAfter();
    state.fabric = FB.defaults();
    if (fabricUI) fabricUI.showAfter();
    state.atmosphere = ATM.defaults();
    if (atmoUI) atmoUI.showAfter();
    state.contour = CT.defaults();
    if (contourUI) { contourUI.showAfter(); contourUI.reset(); }
    if (sceneUI) sceneUI.reset();
    state.creative = emptyCreative();
    photoDoc = null; collageSig = null; lastBaseKey = null; pendingBaseKey = null;
    if (creativeUI) creativeUI.reset();
    healed = null; lastFrame = null; maskCache = {}; globalCache = { key: null, data: null };
    if (retouchUI) retouchUI.reset();
    state.zoomFactor = null;
    state.compareMode = 'off';
    state.splitPos = 50;
    if (state.cropMode) exitCropMode(false);
    past = []; future = [];
    fxCache = { key: null, data: null };
    smoothCache = {}; approxCache = {};
    document.querySelectorAll('.seg-btn[data-compare]').forEach(function (b) { b.classList.toggle('active', b.dataset.compare === 'off'); });

    showStage();
    showImageInfo(meta);

    syncSliders();
    buildFilterList();
    updateInspector();
    updateCropInfo();
    updateUndoBtns();
    generateThumbs();
    renderNow();
    toast('Loaded ' + meta.name + ' (' + meta.w + '×' + meta.h + ')');
  }

  function canvasFromBitmapSource(source, w, h) {
    var c = document.createElement('canvas');
    c.width = w; c.height = h;
    c.getContext('2d').drawImage(source, 0, 0, w, h);
    return c;
  }
  function isImageFile(file) {
    return (file.type && file.type.indexOf('image/') === 0) || /\.(jpe?g|png|webp|bmp)$/i.test(file.name);
  }
  /* A file as a canvas no larger than max px (used for collage cells). */
  async function loadImage(file, max) {
    if (!isImageFile(file)) throw new Error('not an image');
    var source, url = null;
    try {
      source = await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch (e) {
      url = URL.createObjectURL(file);
      source = new Image();
      source.src = url;
      await source.decode();
    }
    var w = source.width || source.naturalWidth, h = source.height || source.naturalHeight;
    var k = Math.min(1, max / Math.max(w, h));
    var c = canvasFromBitmapSource(source, Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k)));
    if (source.close) source.close();
    if (url) URL.revokeObjectURL(url);
    return c;
  }
  /* opening another photo replaces the session: ask if creative work would go */
  function mayReplace() {
    if (!state.creative.layers.length && !state.creative.collage) return true;
    return window.confirm('Open a new photo?\n\nThe current text, stickers, frame and collage will be discarded.');
  }
  async function loadFromFile(file) {
    if (!file) return;
    if (!isImageFile(file)) { toast('Please choose an image file (JPEG, PNG, WebP or BMP).'); return; }
    if (!mayReplace()) return;
    showBusy('Loading image…');
    try {
      var bmp = null;
      if (window.createImageBitmap) {
        try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
        catch (e) { try { bmp = await createImageBitmap(file); } catch (e2) { bmp = null; } }
      }
      if (bmp) {
        var bsz = workingSize(bmp.width, bmp.height);
        srcCanvas = canvasFromBitmapSource(bmp, bsz[0], bsz[1]);
        if (bmp.close) bmp.close(); // closing zeroes bmp.width/height
        hideBusy();
        finalizeLoad({ name: file.name, size: file.size, w: srcCanvas.width, h: srcCanvas.height, id: Date.now(), isSample: false });
      } else {
        var url = URL.createObjectURL(file);
        var img = new Image();
        img.onload = function () {
          var isz = workingSize(img.naturalWidth, img.naturalHeight);
          srcCanvas = canvasFromBitmapSource(img, isz[0], isz[1]);
          URL.revokeObjectURL(url);
          hideBusy();
          finalizeLoad({ name: file.name, size: file.size, w: img.naturalWidth, h: img.naturalHeight, id: Date.now(), isSample: false });
        };
        img.onerror = function () {
          URL.revokeObjectURL(url);
          hideBusy();
          toast('Could not read that image. Try a JPEG, PNG, WebP or BMP file.');
        };
        img.src = url;
      }
    } catch (err) {
      hideBusy();
      toast('Could not load that image.');
    }
  }
  function loadSample() {
    if (!mayReplace()) return;
    srcCanvas = window.PhotoSample.makeSampleCanvas(1600, 1067);
    finalizeLoad({
      name: 'Sample — Mountain Lake.jpg', size: null,
      w: srcCanvas.width, h: srcCanvas.height, id: Date.now(), isSample: true
    });
  }
  $('btnOpen').addEventListener('click', function () { $('fileInput').click(); });
  $('btnOpen2').addEventListener('click', function () { $('fileInput').click(); });
  $('btnSample').addEventListener('click', loadSample);
  $('btnSample2').addEventListener('click', loadSample);
  $('fileInput').addEventListener('change', function (e) {
    if (e.target.files && e.target.files[0]) loadFromFile(e.target.files[0]);
    e.target.value = '';
  });

  /* drag & drop + paste */
  var dragDepth = 0;
  window.addEventListener('dragenter', function (e) {
    if (e.dataTransfer && Array.prototype.some.call(e.dataTransfer.types || [], function (t) { return t === 'Files'; })) {
      dragDepth++; document.body.classList.add('dragging');
      var card = $('dropCard'); if (card) card.classList.add('dragging');
    }
  });
  window.addEventListener('dragover', function (e) { e.preventDefault(); });
  window.addEventListener('dragleave', function (e) {
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) {
      document.body.classList.remove('dragging');
      var card = $('dropCard'); if (card) card.classList.remove('dragging');
    }
  });
  window.addEventListener('drop', function (e) {
    e.preventDefault();
    dragDepth = 0;
    document.body.classList.remove('dragging');
    var card = $('dropCard'); if (card) card.classList.remove('dragging');
    var files = e.dataTransfer && e.dataTransfer.files;
    if (files && files[0]) {
      if (state.creative.collage) creativeUI.addFiles(files);
      else loadFromFile(files[0]);
    }
  });
  window.addEventListener('paste', function (e) {
    var items = e.clipboardData && e.clipboardData.items;
    if (!items) return;
    for (var i = 0; i < items.length; i++) {
      if (items[i].type.indexOf('image/') === 0) {
        var f = items[i].getAsFile();
        if (f) {
          if (state.creative.collage) creativeUI.addFiles([f]);
          else loadFromFile(f);
          break;
        }
      }
    }
  });

  /* ---------------- export ---------------- */
  var exportFormat = 'image/jpeg';
  function exportBaseName() {
    if (!state.image) return 'edited-photo';
    if (state.image.isCollage) return 'collage';
    var n = state.image.isSample ? 'sample-mountain-lake' : sanitiseName(state.image.name);
    return n;
  }
  var exportCap = 0; // longest-side limit set by an export preset (0 = none)
  function computeExportDimsUncapped() {
    var lay = outputLayout();
    var framed = PC.visibleFrame(state.creative);
    var G = layoutFrame(lay.outW, lay.outH, framed && framed.frame);
    return { w: Math.round(G.W), h: Math.round(G.H) };
  }
  function computeExportDims() {
    var base = computeExportDimsUncapped();
    var sel = document.querySelector('input[name="outsize"]:checked');
    var mode = sel ? sel.value : 'orig';
    var out = base;
    if (mode === 'custom') {
      var cw = clamp(parseInt($('customWidth').value, 10) || base.w, 16, 20000);
      out = { w: cw, h: Math.max(1, Math.round(base.h * cw / base.w)) };
    } else if (mode !== 'orig') {
      var f = parseInt(mode, 10) / 100;
      out = { w: Math.max(1, Math.round(base.w * f)), h: Math.max(1, Math.round(base.h * f)) };
    }
    var long = Math.max(out.w, out.h);
    if (exportCap && long > exportCap) {
      out = { w: Math.max(1, Math.round(out.w * exportCap / long)), h: Math.max(1, Math.round(out.h * exportCap / long)) };
    }
    return out;
  }
  function formatExt(mime) { return mime === 'image/png' ? 'png' : (mime === 'image/webp' ? 'webp' : 'jpg'); }
  function updateExportDims() {
    var d = computeExportDims();
    var ext = exportFormat === 'image/png' ? 'PNG' : (exportFormat === 'image/webp' ? 'WebP' : 'JPEG');
    $('exportDims').textContent = 'Output: ' + d.w + ' × ' + d.h + ' px · ' + ext +
      (exportFormat !== 'image/png' ? ' · quality ' + $('qualityRange').value + '%' : ' · lossless') +
      ' — rendered from your full-resolution original.';
    if (studio) studio.exportChanged();
  }
  /* Full-resolution render of the current edit at w×h, as a canvas. */
  function exportPhotoPlan(dims) {
    var creative = state.creative;
    var framed = PC.visibleFrame(creative), frame = framed && framed.frame;
    var lay0 = outputLayout();
    var full = layoutFrame(lay0.outW, lay0.outH, frame);
    var k = dims.w / Math.round(full.W);
    var composed = creative.layers.some(function (l) { return l.visible; });
    return {
      dims: composed && frame && full.W > lay0.outW
        ? { w: Math.max(1, Math.round(lay0.outW * k)), h: Math.max(1, Math.round(lay0.outH * k)) }
        : dims,
      composed: composed, frame: frame
    };
  }
  function renderExportCanvas(dims, format) {
    var pd = exportPhotoPlan(dims);
    return composeExportCanvas(renderPhotoCanvas(pd.dims), dims, format, pd.composed, pd.frame);
  }
  function composeExportCanvas(photo, dims, format, composed, frame) {
    var creative = state.creative;
    var out = photo;
    if (composed) {
      out = document.createElement('canvas');
      out.width = dims.w; out.height = dims.h;
      var G = layoutFrame(photo.width, photo.height, frame);
      var g = out.getContext('2d');
      g.save();
      g.scale(dims.w / G.W, dims.h / G.H);
      PC.compose(g, G, creative, photo, photo.width, photo.height);
      g.restore();
    }
    if (format === 'image/jpeg') {            // JPEG has no alpha
      var j = out.getContext('2d');
      j.globalCompositeOperation = 'destination-over';
      j.fillStyle = '#ffffff';
      j.fillRect(0, 0, out.width, out.height);
      j.globalCompositeOperation = 'source-over';
    }
    return out;
  }
  /* The photo part of export, off the main thread when possible: the
     one-shot Accurate worker runs the identical pipeline code and
     returns raw pixels (raw:true skips its preview resample), so the
     result is pixel-identical to the synchronous render — but a
     multi-second full-resolution render no longer freezes the UI
     behind the busy overlay (measured 39.8s frozen at 4x throttle).
     Any failure falls back to the synchronous render. */
  function renderPhotoCanvasAsync(photoDims, cb) {
    var finished = false;
    var finish = function (px) {
      if (finished) return;
      finished = true;
      try { cb(px ? putCanvas(null, px) : renderPhotoCanvas(photoDims)); }
      catch (e) { cb(null); }
    };
    if (typeof Worker === 'undefined' || !/^https?:$/.test(location.protocol)) { finish(null); return; }
    var w;
    try { w = new Worker('js/accurate-worker.js'); }
    catch (e) { finish(null); return; }
    w.onmessage = function (e) {
      var msg = e.data || {};
      try { w.terminate(); } catch (err) {}
      if (msg.error || !msg.data) { finish(null); return; }
      finish({ data: new Uint8ClampedArray(msg.data), width: msg.width, height: msg.height });
    };
    w.onerror = function () { try { w.terminate(); } catch (e) {} finish(null); };
    var full;
    try { full = canvasPixels(buildGeometryCanvas({})); }
    catch (e) { try { w.terminate(); } catch (err) {} finish(null); return; }
    try {
      w.postMessage({
        data: full.data.buffer, width: full.width, height: full.height,
        job: photoJob(photoDims, state.retouch, state.hsl, state.lighting), raw: true
      }, [full.data.buffer]);
    } catch (e) { try { w.terminate(); } catch (err) {} finish(null); }
  }
  function renderExportCanvasAsync(dims, format, cb) {
    var pd = exportPhotoPlan(dims);
    renderPhotoCanvasAsync(pd.dims, function (photo) {
      if (!photo) { cb(null); return; }
      try { cb(composeExportCanvas(photo, dims, format, pd.composed, pd.frame)); }
      catch (e) { cb(null); }
    });
  }
  /* Everything the pipeline needs to know about the edit, as plain data: the
     Accurate Preview worker receives this same object. */
  function photoJob(dims, retouch, mix, lighting) {
    var info = activeInfo();
    return {
      lay: R.scaleLayout(outputLayout(), dims.w, dims.h),
      resized: !!state.resize, bg: state.resize && state.resize.bg, resample: state.resample,
      enhance: En.isActive(state.enhance) ? En.resolve(getAnalysis(), state.enhance) : null,
      preset: info.engine, strength: state.strength, fx: state.fx, manual: state.manual,
      curves: state.curves, hsl: mix, retouch: retouch, scene: sceneJob(),
      lighting: lighting && LS.active(lighting) ? lighting : null,
      contour: CT.active(state.contour) ? { s: state.contour, subject: subjectJobPart() } : null,
      fabric: FB.active(state.fabric) ? { s: state.fabric, subject: subjectJobPart() } : null,
      atmosphere: ATM.active(state.atmosphere) ? { s: state.atmosphere, subject: subjectJobPart() } : null,
      source: { w: srcCanvas.width, h: srcCanvas.height }, geometry: state.geometry
    };
  }
  function renderPhotoCanvas(dims) {
    var full = canvasPixels(buildGeometryCanvas({}));
    return putCanvas(null, window.PhotoPipeline.render(full, photoJob(dims, state.retouch, state.hsl, state.lighting)));
  }
  function openExport() {
    leaveCrop();
    if (!state.image) { toast('Open a photo first.'); return; }
    if (retouchUI) retouchUI.showAfter();      // size estimates read the preview
    if (hslUI) hslUI.showAfter();
    if (lightUI) lightUI.showAfter();
    if (fabricUI) fabricUI.showAfter();
    if (atmoUI) atmoUI.showAfter();
    if (contourUI) contourUI.showAfter();
    $('exportName').value = exportBaseName() + '-edited';
    $('exportModal').hidden = false;
    updateExportDims(); // after unhiding, so the size estimate runs
    if (!isCompact()) setTimeout(function () { $('exportName').focus(); $('exportName').select(); }, 30);
  }
  function closeExport() { $('exportModal').hidden = true; }
  $('btnExport').addEventListener('click', openExport);
  $('btnExportClose').addEventListener('click', closeExport);
  $('btnExportCancel').addEventListener('click', closeExport);
  $('formatRow').addEventListener('click', function (e) {
    var b = e.target.closest('.format-btn');
    if (!b) return;
    exportFormat = b.dataset.format;
    document.querySelectorAll('.format-btn').forEach(function (x) { x.classList.toggle('active', x === b); });
    $('qualityRow').hidden = exportFormat === 'image/png';
    updateExportDims();
  });
  $('qualityRange').addEventListener('input', function (e) {
    $('qualityOut').textContent = e.target.value + '%';
    updateExportDims();
  });
  document.querySelectorAll('input[name="outsize"]').forEach(function (r) {
    r.addEventListener('change', function () {
      exportCap = 0;
      $('customWidth').disabled = r.value !== 'custom' || !r.checked;
      if (r.checked) updateExportDims();
    });
  });
  $('customWidth').addEventListener('input', updateExportDims);
  $('exportName').addEventListener('input', function () { /* name used at export time */ });

  $('btnDoExport').addEventListener('click', function () {
    var filename = sanitiseName($('exportName').value.trim() || 'edited-photo');
    var dims = computeExportDims();
    var format = exportFormat;
    var quality = parseInt($('qualityRange').value, 10) / 100;
    closeExport();
    showBusy('Rendering at full resolution (' + dims.w + ' × ' + dims.h + ')…');
    setTimeout(function () {
      accurate.suspend();                 // do not hold two full renders in memory
      renderExportCanvasAsync(dims, format, function (out) {
        if (!out) { hideBusy(); toast('Export failed — rendering ran out of memory. Please close other tabs/apps and try again.'); return; }
        requestRender();                    // Accurate Preview picks up again
        var done = function (blob, url, ext, mimeNote) {
          hideBusy();
          if (mimeNote) toast(mimeNote);
          var finishDownload = function () {
            var a = document.createElement('a');
            a.href = url;
            a.download = filename + '.' + ext;
            document.body.appendChild(a);
            a.click();
            a.remove();
            if (url.indexOf('blob:') === 0) setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
            toast('Exported ' + filename + '.' + ext + ' · ' + out.width + ' × ' + out.height + (blob ? ' (' + fmtBytes(blob.size) + ')' : ''));
            if (studio && blob) studio.exported(filename + '.' + ext, out.width, out.height, blob.size);
          };
          // Mobile: prefer the native share sheet (Save Image / Save to Files…)
          // when the browser supports file sharing; fall back to download.
          var isTouchSmall = false;
          try {
            isTouchSmall = window.matchMedia('(pointer: coarse)').matches || window.innerWidth <= 760;
          } catch (e) { isTouchSmall = false; }
          if (blob && isTouchSmall && navigator.share && navigator.canShare) {
            var file = null;
            try { file = new File([blob], filename + '.' + ext, { type: blob.type || format }); } catch (e) { file = null; }
            var canShareFiles = false;
            try { canShareFiles = !!(file && navigator.canShare({ files: [file] })); } catch (e) { canShareFiles = false; }
            if (file && canShareFiles) {
              navigator.share({ files: [file], title: filename }).then(function () {
                if (url.indexOf('blob:') === 0) setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
                toast('Shared ' + filename + '.' + ext + ' — save it to your device from the share sheet.');
              }).catch(function (err) {
                // User dismissed the sheet (AbortError) -> trust the choice, don't force a download.
                if (err && err.name === 'AbortError') {
                  if (url.indexOf('blob:') === 0) setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
                  toast('Share cancelled — tap Export again to try the download instead.');
                } else {
                  finishDownload();
                }
              });
              return;
            }
          }
          finishDownload();
        };
        if (out.toBlob) {
          out.toBlob(function (blob) {
            if (!blob) { hideBusy(); toast('Export failed — your browser could not encode that format.'); return; }
            var mime = blob.type || format;
            var ext = mime === 'image/png' ? 'png' : (mime === 'image/webp' ? 'webp' : 'jpg');
            var note = mime !== format ? 'Browser encoded as ' + ext.toUpperCase() + ' instead of the requested format.' : '';
            var url;
            try { url = URL.createObjectURL(blob); }
            catch (e) { url = out.toDataURL(format, quality); }
            done(blob, url, ext, note);
          }, format, quality);
        } else {
          var ext2 = format === 'image/png' ? 'png' : (format === 'image/webp' ? 'webp' : 'jpg');
          done(null, out.toDataURL(format, quality), ext2, '');
        }
      });
    }, 60);
  });

  /* busy overlay */
  function showBusy(text) {
    $('busyText').textContent = text || 'Working…';
    $('busyOverlay').hidden = false;
  }
  function hideBusy() { $('busyOverlay').hidden = true; }

  /* ---------------- panels / responsive ---------------- */
  function isCompact() {
    try { return window.matchMedia('(max-width: 1024px)').matches; }
    catch (e) { return window.innerWidth <= 1024; }
  }
  /* ---------------- mobile grouped navigation ----------------
     Seven top-level groups own the existing panels; the sheet shows a
     sub-tab chip row for the active group. Nothing is removed: the
     desktop rail still opens every panel directly, and every mobile
     panel is reachable within two taps (group, then sub-tab). */
  var MOBILE_GROUPS = {
    looks:    [['presets', 'Presets'], ['filters', 'Filters'], ['mypresets', 'Mine']],
    adjust:   [['adjustments', 'Adjustments'], ['enhance', 'Enhance'], ['lighting', 'Lighting']],
    effects:  [['effects', 'Effects'], ['atmosphere', 'Atmosphere'], ['fabric', 'Fabric & Veil']],
    portrait: [['retouch', 'Retouch'], ['contour', 'Contour'], ['backdrop', 'Backdrop'], ['silhouette', 'Silhouette']],
    create:   [['studio', 'Create']],
    crop:     [['crop', 'Crop'], ['resize', 'Resize']]
  };
  var groupOfPanel = {};
  Object.keys(MOBILE_GROUPS).forEach(function (g) {
    MOBILE_GROUPS[g].forEach(function (m) { groupOfPanel[m[0]] = g; });
  });
  var lastInGroup = {}, currentGroup = null, subtabsFor = null;
  function syncMobileNav(activePanel) {
    var g = activePanel ? groupOfPanel[activePanel] : null;
    document.querySelectorAll('.mnav-btn[data-group]').forEach(function (b) {
      b.classList.toggle('active', b.dataset.group === g);
    });
  }
  function renderSubtabs(panelName) {
    var bar = $('sheetSubtabs');
    if (!bar) return;
    var g = groupOfPanel[panelName] || currentGroup;
    if (!isCompact() || !g) { bar.hidden = true; return; }
    bar.hidden = false;
    if (subtabsFor !== g) {
      subtabsFor = g;
      var row = $('subtabRow');
      row.innerHTML = '';
      MOBILE_GROUPS[g].forEach(function (m) {
        var chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'subtab-chip';
        chip.dataset.subtab = m[0];
        chip.setAttribute('role', 'tab');
        chip.textContent = m[1];
        row.appendChild(chip);
      });
    }
    document.querySelectorAll('#subtabRow .subtab-chip').forEach(function (c) {
      var on = c.dataset.subtab === panelName;
      c.classList.toggle('active', on);
      if (on) c.setAttribute('aria-selected', 'true'); else c.removeAttribute('aria-selected');
    });
  }
  function closeSheets() {
    leaveCrop();
    if (retouchUI) retouchUI.done();
    if (creativeUI) creativeUI.setActive(false);
    if (sceneUI) sceneUI.leave();
    if (fabricUI) fabricUI.leave();
    if (atmoUI) atmoUI.leave();
    if (contourUI) contourUI.leave();
    $('leftPanel').classList.remove('open');
    $('inspector').classList.remove('open');
    document.body.classList.remove('sheet-tall');
    syncMobileNav(null);
    $('btnSheetTune').classList.remove('active');
  }
  function switchPanel(name) {
    if (name !== 'retouch' && retouchUI) retouchUI.done();
    var sceneName = name === 'backdrop' || name === 'silhouette';
    if (!sceneName && sceneUI) sceneUI.leave();
    if (name !== 'studio' && creativeUI) creativeUI.setActive(false);
    if (name !== 'crop') leaveCrop();
    if (curvesUI) curvesUI.flush();
    if (hslUI) hslUI.showAfter();
    if (name !== 'lighting' && lightUI) lightUI.showAfter();
    if (name !== 'fabric' && fabricUI) fabricUI.leave();
    if (name !== 'atmosphere' && atmoUI) atmoUI.leave();
    if (name !== 'contour' && contourUI) contourUI.leave();
    document.querySelectorAll('.rail-btn').forEach(function (b) {
      b.classList.toggle('active', b.dataset.panel === name);
    });
    document.querySelectorAll('.panel-view').forEach(function (p) {
      p.classList.toggle('active', p.id === 'panel-' + name);
    });
    syncMobileNav(name);
    var grp = groupOfPanel[name];
    if (grp) { currentGroup = grp; lastInGroup[grp] = name; }
    renderSubtabs(name);
    if (isCompact()) {
      $('leftPanel').classList.add('open');
      $('inspector').classList.remove('open');
      $('btnSheetTune').classList.remove('active');
    }
    if (name === 'studio' && creativeUI) creativeUI.setActive(true);
    if (sceneName && sceneUI) sceneUI.enter(name);
    if (name === 'fabric' && fabricUI) fabricUI.enter();
    if (name === 'atmosphere' && atmoUI) atmoUI.enter();
    if (name === 'contour' && contourUI) contourUI.enter();
    // choosing Crop starts cropping; choosing it again keeps the box in progress
    if (name === 'crop' && state.image && !state.cropMode) enterCropMode(false);
  }
  document.querySelectorAll('.rail-btn[data-panel]').forEach(function (b) {
    b.addEventListener('click', function () { switchPanel(b.dataset.panel); });
  });
  /* mobile bottom navigation: grouped buttons + sub-tab chips */
  $('subtabRow').addEventListener('click', function (e) {
    var chip = e.target.closest ? e.target.closest('[data-subtab]') : null;
    if (chip) switchPanel(chip.dataset.subtab);
  });
  document.querySelectorAll('.mnav-btn[data-group]').forEach(function (b) {
    b.addEventListener('click', function () {
      var g = b.dataset.group;
      var left = $('leftPanel');
      if (left.classList.contains('open') && currentGroup === g) {
        if (document.body.classList.contains('sheet-collapsed')) {
          document.body.classList.remove('sheet-collapsed');
          document.body.style.removeProperty('--sheet-h');
        } else closeSheets();
        return;
      }
      currentGroup = g;
      switchPanel(lastInGroup[g] || MOBILE_GROUPS[g][0][0]);
    });
  });
  var tuneBtn = $('btnSheetTune');
  tuneBtn.addEventListener('click', function () {
    var right = $('inspector');
    if (right.classList.contains('open')) { closeSheets(); return; }
    if (retouchUI) retouchUI.done();
    closeSheets();
    right.classList.add('open');
    tuneBtn.classList.add('active');
  });
  document.querySelectorAll('.sheet-close').forEach(function (b) {
    b.addEventListener('click', closeSheets);
  });
  document.querySelectorAll('.sheet-expand').forEach(function (b) {
    b.addEventListener('click', function () {
      document.body.style.removeProperty('--sheet-h');
      document.body.classList.remove('sheet-collapsed');
      var tall = document.body.classList.toggle('sheet-tall');
      document.querySelectorAll('.sheet-expand').forEach(function (x) { x.setAttribute('aria-pressed', String(tall)); });
    });
  });
  /* Draggable sheet handle: drag to resize, tap to collapse/expand.
     The panel is in normal flow, so the photo area grows/shrinks with it
     and the image is never covered. */
  document.querySelectorAll('.sheet-handle').forEach(function (sheetHandle) {
    var dragStartY = null, dragStartH = 0, dragMoved = 0, dragH = 0, wasCollapsed = false;
    function sheetPx() {
      var panels = [document.getElementById('leftPanel'), document.getElementById('inspector')];
      for (var i = 0; i < panels.length; i++) {
        if (panels[i] && panels[i].classList.contains('open')) return panels[i].getBoundingClientRect().height;
      }
      return Math.round(Math.min(300, Math.max(168, window.innerHeight * 0.30)));
    }
    sheetHandle.addEventListener('pointerdown', function (e) {
      e.preventDefault();
      dragStartY = e.clientY; dragMoved = 0;
      wasCollapsed = document.body.classList.contains('sheet-collapsed');
      dragStartH = sheetPx(); dragH = dragStartH;
      document.body.classList.add('sheet-dragging');
      try { sheetHandle.setPointerCapture(e.pointerId); } catch (err) {}
    });
    sheetHandle.addEventListener('pointermove', function (e) {
      if (dragStartY == null) return;
      var dy = e.clientY - dragStartY;
      dragMoved = Math.max(dragMoved, Math.abs(dy));
      if (dragMoved > 6) {
        document.body.classList.remove('sheet-collapsed', 'sheet-tall');
        document.querySelectorAll('.sheet-expand').forEach(function (x) { x.setAttribute('aria-pressed', 'false'); });
      }
      var maxH = Math.max(200, Math.min(Math.round(window.innerHeight * 0.46), window.innerHeight - 300));
      dragH = Math.min(maxH, Math.max(120, Math.round(dragStartH - dy)));
      document.body.style.setProperty('--sheet-h', dragH + 'px');
    });
    function sheetEnd() {
      if (dragStartY == null) return;
      dragStartY = null;
      document.body.classList.remove('sheet-dragging');
      if (dragMoved < 6) {
        /* tap: expand if it was collapsed, collapse otherwise */
        document.body.style.removeProperty('--sheet-h');
        if (wasCollapsed) document.body.classList.remove('sheet-collapsed');
        else {
          document.body.classList.add('sheet-collapsed');
          document.body.classList.remove('sheet-tall');
          document.querySelectorAll('.sheet-expand').forEach(function (x) { x.setAttribute('aria-pressed', 'false'); });
        }
      } else if (dragH < 132) {
        document.body.style.removeProperty('--sheet-h');
        document.body.classList.add('sheet-collapsed');
      }
    }
    sheetHandle.addEventListener('pointerup', sheetEnd);
    sheetHandle.addEventListener('pointercancel', sheetEnd);
  });

  /* A swipe that starts on a slider scrolls the panel: the browser cancels
     the pointer, and the slider goes back to where it was. */
  var sliderStart = null;
  document.addEventListener('pointerdown', function (e) {
    if (e.pointerType === 'touch' && e.target.matches && e.target.matches('input[type="range"]')) {
      sliderStart = { el: e.target, value: e.target.value };
    }
  }, true);
  document.addEventListener('pointercancel', function (e) {
    if (!sliderStart || e.target !== sliderStart.el) return;
    var s = sliderStart;
    sliderStart = null;
    s.el.value = s.value;
    s.el.dispatchEvent(new Event('input', { bubbles: true }));
    s.el.dispatchEvent(new Event('change', { bubbles: true }));
  }, true);

  /* full-screen preview mode */
  function setFullscreen(v) {
    document.body.classList.toggle('fs-preview', v);
    $('btnExitFs').hidden = !v;
    requestAnimationFrame(function () {
      layoutStage();
      if (v) toast('Full-screen preview — double-click photo or ✕ to exit');
    });
  }
  $('btnFullscreen').addEventListener('click', function () { leaveCrop(); setFullscreen(true); });
  $('btnExitFs').addEventListener('click', function () { setFullscreen(false); });
  editCanvas.addEventListener('dblclick', function () {
    if (document.body.classList.contains('fs-preview')) setFullscreen(false);
  });
  /* ---------------- modals (help/export shared) ---------------- */
  function wireModal(modalId, closeIds) {
    var m = $(modalId);
    closeIds.forEach(function (id) {
      var el = $(id);
      if (el) el.addEventListener('click', function () { m.hidden = true; });
    });
    m.addEventListener('click', function (e) { if (e.target === m) m.hidden = true; });
  }
  wireModal('exportModal', ['btnExportClose', 'btnExportCancel']);
  wireModal('helpModal', ['btnHelpClose', 'btnHelpOk']);
  wireModal('installModal', ['btnInstallClose', 'btnInstallOk']);
  wireModal('privacyModal', ['btnPrivacyClose', 'btnPrivacyOk']);
  function openModal(id, focusId) {
    var m = $(id); if (!m) return;
    m.hidden = false;
    var f = focusId && $(focusId);
    if (f && f.focus) setTimeout(function () { try { f.focus(); } catch (e) {} }, 30);
  }
  $('btnHelp').addEventListener('click', function () { openModal('helpModal', 'btnHelpClose'); });
  var btnInstall = $('btnInstall');
  if (btnInstall) btnInstall.addEventListener('click', function () { openModal('installModal', 'btnInstallClose'); });

  /* ---------------- Privacy & local data ---------------- */
  function fmtBytes(n) {
    if (!isFinite(n) || n < 0) return 'unknown size';
    if (n < 1024) return Math.round(n) + ' bytes';
    if (n < 1048576) return Math.round(n / 1024) + ' KB';
    return (Math.round(n / 104857.6) / 10) + ' MB';
  }
  function renderPrivacy() {
    try {
      var n = 0, bytes = 0;
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k && k.indexOf('prism.') === 0) { n++; var v = localStorage.getItem(k); bytes += (v ? v.length : 0) + k.length; }
      }
      var looksEl = $('pvLooks'), cacheEl = $('pvCache'), prefsEl = $('pvPrefs');
      if (looksEl) looksEl.textContent = customs.length
        ? 'You have ' + customs.length + ' saved look' + (customs.length === 1 ? '' : 's') + ' stored in this browser/app on this device only (about ' + fmtBytes(bytes) + ').'
        : 'No saved looks yet. Looks you save with “Save my look” will be stored here, on this device only.';
      if (prefsEl) prefsEl.textContent = n
        ? n + ' small Prism preference item' + (n === 1 ? '' : 's') + ' in local storage on this device.'
        : 'No saved preferences.';
      if (cacheEl && window.caches && caches.keys && navigator.storage && navigator.storage.estimate) {
        caches.keys().then(function (ks) {
          return navigator.storage.estimate().then(function (e) { return { ks: ks, usage: e.usage }; });
        }).then(function (r) {
          cacheEl.textContent = 'The editor’s own files, cached by the service worker so Prism works offline. It contains no photos and no settings. On this device: ' +
            r.ks.length + ' cache(s) using about ' + fmtBytes(r.usage || 0) + '.';
        }).catch(function () {});
      }
    } catch (e) { /* storage unavailable: static text stays */ }
  }
  function openPrivacy() {
    var h = $('helpModal'), im = $('installModal');
    if (h) h.hidden = true;
    if (im) im.hidden = true;
    renderPrivacy(); openModal('privacyModal', 'btnPrivacyClose');
  }
  function clearPrismCache() {
    if (!window.caches || !caches.keys) return Promise.resolve(false);
    return caches.keys().then(function (ks) {
      return Promise.all(ks.filter(function (k) { return k.indexOf('prism-') === 0; }).map(function (k) { return caches.delete(k); }));
    }).then(function () { return true; }).catch(function () { return false; });
  }
  function reloadSoon() { setTimeout(function () { try { location.reload(); } catch (e) {} }, 450); }
  var btnPvCache = $('btnPvClearCache');
  if (btnPvCache) btnPvCache.addEventListener('click', function () {
    if (!window.confirm('Clear the app cache?\n\nThis removes only the editor’s offline files. Your photos, saved looks and exports are not touched. Prism will reload and download its files again (needs a connection once).')) return;
    clearPrismCache().then(function (ok) {
      if (ok) { toast('App cache cleared — reloading…'); reloadSoon(); }
      else toast('Could not clear the app cache in this browser.');
    });
  });
  var btnPvLooks = $('btnPvClearLooks');
  if (btnPvLooks) btnPvLooks.addEventListener('click', function () {
    if (!customs.length) { toast('No saved looks to delete.'); return; }
    if (!window.confirm('Delete all ' + customs.length + ' saved looks?\n\nThis removes your My Presets looks from this device. It cannot be undone. Exported photos are not affected.')) return;
    customs = [];
    try { localStorage.removeItem(LS_KEY); } catch (e) {}
    renderCustomList(); renderPrivacy();
    toast('Saved looks deleted.');
  });
  var btnPvAll = $('btnPvClearAll');
  if (btnPvAll) btnPvAll.addEventListener('click', function () {
    if (!window.confirm('Delete ALL Prism data on this device?\n\nRemoves saved looks, preferences and the app cache, then reloads. Exported files elsewhere on your device are not touched. This cannot be undone.')) return;
    try {
      var keys = [];
      for (var i = 0; i < localStorage.length; i++) { var k = localStorage.key(i); if (k && k.indexOf('prism.') === 0) keys.push(k); }
      keys.forEach(function (k) { localStorage.removeItem(k); });
    } catch (e) {}
    customs = [];
    clearPrismCache().then(function () { toast('All Prism data deleted — reloading…'); reloadSoon(); });
  });
  ['btnHelpPrivacy', 'btnInstallPrivacy', 'btnWelcomePrivacy'].forEach(function (id) {
    var b = $(id);
    if (b) b.addEventListener('click', openPrivacy);
  });

  /* ---------------- Welcome card (first run) ---------------- */
  var WELCOME_KEY = 'prism.welcome.v1';
  function welcomeDone() { try { return !!localStorage.getItem(WELCOME_KEY); } catch (e) { return true; } }
  function showWelcome(force) {
    var c = $('welcomeCard');
    if (!c) return;
    if (!force && welcomeDone()) return;
    c.hidden = false;
  }
  function dismissWelcome(mark) {
    var c = $('welcomeCard');
    if (c) c.hidden = true;
    if (mark) { try { localStorage.setItem(WELCOME_KEY, '1'); } catch (e) {} }
  }
  var btnWSkip = $('btnWelcomeSkip'), btnWStart = $('btnWelcomeStart'), btnWSample = $('btnWelcomeSample');
  if (btnWSkip) btnWSkip.addEventListener('click', function () { dismissWelcome(true); });
  if (btnWStart) btnWStart.addEventListener('click', function () { dismissWelcome(true); });
  if (btnWSample) btnWSample.addEventListener('click', function () {
    dismissWelcome(true);
    var sb = $('btnSample');
    if (sb) sb.click();
  });
  var btnReplay = $('btnReplayTour');
  if (btnReplay) btnReplay.addEventListener('click', function () {
    $('helpModal').hidden = true;
    showWelcome(true);
  });
  setTimeout(function () { showWelcome(false); }, 500);
  $('btnUndo').addEventListener('click', undo);
  $('btnRedo').addEventListener('click', redo);
  $('presetSearch').addEventListener('input', renderPresetGrid);

  /* ---------------- keyboard ---------------- */
  var spaceHeld = false;
  document.addEventListener('keydown', function (e) {
    var tag = (e.target && e.target.tagName) || '';
    var typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
    var mod = e.metaKey || e.ctrlKey;
    if (e.key === 'Escape') {
      if (!$('exportModal').hidden) { $('exportModal').hidden = true; return; }
      if ($('privacyModal') && !$('privacyModal').hidden) { $('privacyModal').hidden = true; return; }
      if ($('installModal') && !$('installModal').hidden) { $('installModal').hidden = true; return; }
      if (!$('helpModal').hidden) { $('helpModal').hidden = true; return; }
      if (document.body.classList.contains('fs-preview')) { setFullscreen(false); return; }
      if (state.cropMode) { exitCropMode(true); return; }
      if (creativeUI && creativeUI.key(e)) return;
      if (sceneUI && sceneUI.tool()) {
        if (!sceneUI.cancelDrag()) sceneUI.done();
        return;
      }
      if (fabricUI && fabricUI.tool()) {
        if (!fabricUI.cancelDrag()) fabricUI.done();
        return;
      }
      if (atmoUI && atmoUI.tool()) {
        if (!atmoUI.cancelDrag()) atmoUI.done();
        return;
      }
      if (contourUI && contourUI.tool()) {
        if (!contourUI.cancelDrag()) contourUI.done();
        return;
      }
      if (toolOn()) {
        // Escape drops the stroke in progress first, then leaves the tool
        if (!retouchUI.cancelDrag()) retouchUI.done();
        return;
      }
      closeSheets();
    }
    if (mod && (e.key === 'o' || e.key === 'O')) { e.preventDefault(); $('fileInput').click(); return; }
    if (mod && (e.key === 's' || e.key === 'S')) { e.preventDefault(); openExport(); return; }
    // text fields keep the browser's own undo
    var textField = tag === 'TEXTAREA' || (tag === 'INPUT' && e.target.type === 'text');
    if (mod && textField && /^[zy]$/i.test(e.key)) return;
    if (mod && (e.key === 'z' || e.key === 'Z')) {
      e.preventDefault();
      if (e.shiftKey) redo(); else undo();
      return;
    }
    if (mod && (e.key === 'y' || e.key === 'Y')) { e.preventDefault(); redo(); return; }
    if (typing) return;
    if (e.key !== 'Escape' && creativeUI && creativeUI.key(e)) return;
    if (e.code === 'Space' && tag !== 'BUTTON') {
      e.preventDefault();
      if (!spaceHeld) { spaceHeld = true; setHold(true); }
    } else if (e.key === '+' || e.key === '=') { $('btnZoomIn').click(); }
    else if (e.key === '-' || e.key === '_') { $('btnZoomOut').click(); }
    else if (e.key === '0') { $('btnZoomFit').click(); }
    else if (e.key === '1') { $('btnZoom100').click(); }
  });
  document.addEventListener('keyup', function (e) {
    if (e.code === 'Space' && spaceHeld) { spaceHeld = false; setHold(false); }
  });

  /* ---------------- Enhance / Resize / Export panels ---------------- */
  studio = window.PrismStudio.init({
    state: state, $: $, fmtBytes: fmtBytes, toast: toast, clone: clone,
    makeSliderRow: makeSliderRow, pushHistory: pushHistory,
    afterEdit: afterEdit, requestRender: requestRender, updateStatus: updateStatusUI,
    editCanvas: editCanvas, outputLayout: outputLayout, cropDims: fullCropDims,
    analysis: getAnalysis, openExport: openExport, dims: computeExportDims,
    renderExport: renderExportCanvas, formatExt: formatExt,
    format: function () { return exportFormat; },
    quality: function () { return parseInt($('qualityRange').value, 10) / 100; },
    updateExport: updateExportDims,
    setExportCap: function (n) { exportCap = n; }
  });

  /* ---------------- Retouch panel ---------------- */
  retouchUI = window.PrismRetouchUI.init({
    state: state, $: $, toast: toast, editCanvas: editCanvas,
    makeSliderRow: makeSliderRow, syncSliders: syncSliders,
    pushHistory: pushHistory, recordHistory: recordHistory, snapshot: snapshot,
    afterEdit: afterEdit, requestRender: requestRender,
    frame: function () { return state.image && lastFrame; },
    placement: function () { return placement; },
    transformAt: function (w, h) { return transformFor(lastFrame.region, w, h); },
    sourceSize: function () { return srcCanvas ? { w: srcCanvas.width, h: srcCanvas.height } : { w: 1, h: 1 }; },
    compareOff: function () { if (state.compareMode !== 'off') setCompareMode('off'); },
    prepareTool: function () {
      if (state.cropMode) exitCropMode(true);
      if (state.compareMode !== 'off') setCompareMode('off');
    }
  });

  /* ---------------- Creative Studio ---------------- */
  creativeUI = window.PrismCreativeUI.init({
    state: state, $: $, toast: toast, editCanvas: editCanvas,
    makeSliderRow: makeSliderRow, syncSliders: syncSliders, snapshot: snapshot,
    commitIfChanged: commitIfChanged, requestRender: requestRender,
    restore: function (s) { applySnapshot(s); },
    allSnapshots: function () { return past.concat(future); },
    toSource: toSource, fromSource: fromSource,
    sourceSize: function () { return srcCanvas ? { w: srcCanvas.width, h: srcCanvas.height } : { w: 1, h: 1 }; },
    renderPhoto: renderPhoto, loadImage: loadImage, enterCollage: enterCollage, closeCollage: closeCollage,
    collagePreview: collagePreview, showBusy: showBusy, hideBusy: hideBusy,
    prepare: function () {
      if (state.cropMode) exitCropMode(true);
      if (state.compareMode !== 'off') setCompareMode('off');
    }
  });

  /* ---------------- RGB curves ---------------- */
  curvesUI = window.PrismCurvesUI.init({
    state: state, $: $, toast: toast, snapshot: snapshot, commitIfChanged: commitIfChanged,
    requestRender: requestRender, updateStatus: updateStatusUI,
    viewChanged: function () { if (hslUI) hslUI.showAfter(); }
  });

  /* ---------------- HSL colour mixer ---------------- */
  // absent only while an older cached page is still being served
  if ($('hslView')) hslUI = window.PrismHslUI.init({
    state: state, $: $, toast: toast, snapshot: snapshot, commitIfChanged: commitIfChanged,
    requestRender: requestRender, updateStatus: updateStatusUI, syncSliders: syncSliders,
    makeSliderRow: makeSliderRow
  });

  /* ---------------- Background Studio + Silhouette Creator ---------------- */
  sceneUI = window.PrismSceneUI.init({
    state: state, $: $, toast: toast, editCanvas: editCanvas,
    makeSliderRow: makeSliderRow, snapshot: snapshot, commitIfChanged: commitIfChanged,
    pushHistory: pushHistory, afterEdit: afterEdit, requestRender: requestRender,
    undo: undo, redo: redo, hold: setHold,
    frame: function () { return state.image && lastFrame; },
    placement: function () { return placement; },
    sourceSize: function () { return srcCanvas ? { w: srcCanvas.width, h: srcCanvas.height } : { w: 1, h: 1 }; },
    alpha: sceneAlpha, loadBackdrop: loadBackdrop,
    prepare: function () {
      if (state.cropMode) exitCropMode(true);
      if (state.compareMode !== 'off') setCompareMode('off');
    }
  });

  /* ---------------- Lighting Studio ---------------- */
  if ($('panel-lighting')) lightUI = window.PrismLightingUI.init({
    state: state, $: $, toast: toast, makeSliderRow: makeSliderRow,
    pushHistory: pushHistory, afterEdit: afterEdit, requestRender: requestRender
  });

  /* ---------------- Fabric & Veil / Atmosphere / Body Contouring ---------------- */
  function brushApp() {
    return {
      state: state, $: $, toast: toast, editCanvas: editCanvas,
      makeSliderRow: makeSliderRow, snapshot: snapshot, pushHistory: pushHistory,
      afterEdit: afterEdit, requestRender: requestRender,
      frame: function () { return state.image && lastFrame; },
      placement: function () { return placement; },
      sourceSize: function () { return srcCanvas ? { w: srcCanvas.width, h: srcCanvas.height } : { w: 1, h: 1 }; },
      alphaNow: alphaNow,
      hasSubject: function () { return PSc.selected(state.scene); },
      prepare: function () {
        if (state.cropMode) exitCropMode(true);
        if (state.compareMode !== 'off') setCompareMode('off');
      }
    };
  }
  if ($('panel-fabric') && window.PrismFabricUI) fabricUI = window.PrismFabricUI.init(brushApp());
  if ($('panel-atmosphere') && window.PrismAtmosphereUI) atmoUI = window.PrismAtmosphereUI.init(brushApp());
  if ($('panel-contour') && window.PrismContourUI) contourUI = window.PrismContourUI.init(brushApp());

  /* ---------------- init ---------------- */
  buildCatChips();
  buildAdjustmentPanels();
  buildFilterList();
  buildAspectGrid();
  buildCustomPanel();
  renderPresetGrid();
  syncSliders();
  updateInspector();
  updateStatusUI();
  updateUndoBtns();
  generateThumbs(); // previews from the built-in sample, before any photo is loaded
  if (isCompact()) closeSheets();

  /* ---------------- network status + offline-ready ---------------- */
  function updateNetStatus() {
    var online = navigator.onLine;
    var dot = $('netDot');
    var txt = $('netStatusText');
    if (dot) dot.className = 'net-dot ' + (online ? 'online' : 'offline');
    if (txt) {
      txt.textContent = online ? 'Online' : 'Offline — editing works';
      txt.classList.toggle('offline', !online);
    }
  }
  window.addEventListener('online', function () { updateNetStatus(); toast('Back online'); });
  window.addEventListener('offline', function () { updateNetStatus(); toast('You are offline — Prism keeps working, everything is local.'); });
  updateNetStatus();

  function markOfflineReady(how) {
    var chip = $('offlineReady');
    if (chip) chip.hidden = false;
    if (how === 'installed') toast('Prism is offline-ready ✓ — the whole app is cached on this device.');
  }

  /* ---------------- service worker (safe, session-preserving updates) ---------------- */
  /* PWA install: capture the prompt so the Install dialog can offer a
     one-tap "Install on this phone" when the browser supports it. */
  var deferredInstall = null;
  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    deferredInstall = e;
    var b = $('btnPwaInstall'), h = $('pwaInstallHint');
    if (b) b.disabled = false;
    if (h) h.textContent = 'Tap to add Prism to your home screen.';
  });
  window.addEventListener('appinstalled', function () {
    deferredInstall = null;
    var b = $('btnPwaInstall'), h = $('pwaInstallHint');
    if (b) { b.disabled = true; b.textContent = 'Installed \u2713'; }
    if (h) h.textContent = 'Prism is installed on this device.';
  });
  var btnPwa = $('btnPwaInstall');
  if (btnPwa) btnPwa.addEventListener('click', function () {
    if (!deferredInstall) return;
    deferredInstall.prompt();
    var clear = function () { deferredInstall = null; btnPwa.disabled = true; };
    if (deferredInstall.userChoice) deferredInstall.userChoice.then(clear, clear);
    else clear();
  });
  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
    var userRequestedReload = false;
    navigator.serviceWorker.register('sw.js').then(function (reg) {
      var showUpdateBanner = function (waitingWorker) {
        if (!waitingWorker) return;
        $('updateBanner').hidden = false;
        $('btnUpdateReload').onclick = function () {
          userRequestedReload = true;
          waitingWorker.postMessage({ type: 'SKIP_WAITING' });
        };
        $('btnUpdateLater').onclick = function () {
          $('updateBanner').hidden = true;
          toast('Update deferred — it will apply on your next visit. Your edits are untouched.');
        };
      };
      if (reg.waiting) showUpdateBanner(reg.waiting);
      reg.addEventListener('updatefound', function () {
        var nw = reg.installing;
        if (!nw) return;
        nw.addEventListener('statechange', function () {
          if (nw.state === 'installed') {
            if (navigator.serviceWorker.controller) showUpdateBanner(nw);
            else markOfflineReady('installed');
          }
        });
      });
      if (navigator.serviceWorker.controller) markOfflineReady('ready');
      // Only reload when the user explicitly asked for the update.
      navigator.serviceWorker.addEventListener('controllerchange', function () {
        if (userRequestedReload) window.location.reload();
      });
    }).catch(function () { /* offline cache is progressive enhancement; app still works online */ });
  }
})();
