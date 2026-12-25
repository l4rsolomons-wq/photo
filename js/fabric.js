/* Prism Photo Editor — Fabric & Veil Studio (v2.3). DOM-free, classical, no AI.
   Enhances the fabric that is already in the photograph: weave and stitching
   detail, a satin/silk sheen, velvet depth, lace and embroidery clarity, fold
   modelling, and a veil diffusion/glow/detail group for bridal work.
   The tool invents no pattern: every effect is derived from the picture's own
   pixels (detail layers, tonal masks and blurred copies of itself).
   - Texture/lace work on full-resolution luminance detail layers, tamed near
     strong edges, so no sharpening halos appear.
   - Smooth work (sheen, velvet, folds, veil) is computed on a grid of at most
     640 px taken from the picture, so preview and export agree at any size.
   - Brightening moves colours towards white and darkening scales them, with a
     protected black point, so nothing new is clipped or crushed.
   Selective application: `alpha` (0..1 per pixel, or null for the whole
   picture) comes from pipeline.js scopeAlpha() — subject, background or a
   painted mask. Settings are plain numbers; the photo is never changed. */
(function (global) {
  'use strict';

  var GRID = 640;
  var SECTIONS = {
    tex:    { amount: 0, fine: 60, micro: 45, softness: 50, preserve: 60, edge: 70 },
    sheen:  { amount: 0, width: 55, softness: 60, angle: 45, warmth: 35, rolloff: 60, preserve: 65 },
    velvet: { amount: 0, depth: 60, softness: 50, texture: 50, colour: 60 },
    lace:   { amount: 0, contrast: 60, clarity: 60, softness: 50, brightness: 20 },
    fold:   { amount: 0, contrast: 55, depth: 45, highlight: 40, softness: 55 },
    veil:   { amount: 0, opacity: 45, softness: 55, diffusion: 50, brightness: 25, warmth: 20, spread: 40, preserve: 55,
              glow: 0, glowSoftness: 60, glowBrightness: 20, glowWarmth: 25, protect: 70,
              detail: 0, detailClarity: 55, detailContrast: 50, detailSoftness: 50 }
  };
  var SIGNED = { warmth: true, glowWarmth: true };
  var SCOPES = ['all', 'subject', 'background', 'paint'];

  var PRESETS = [
    { id: 'soft-bridal-veil', name: 'Soft Bridal Veil', desc: 'A gentle diffusion over the whole portrait, detail kept underneath.',
      veil: { amount: 55, opacity: 55, softness: 65, diffusion: 55, brightness: 30, warmth: 18, spread: 45, preserve: 60, glow: 25, glowBrightness: 25 },
      tex: { amount: 12, preserve: 75 } },
    { id: 'classic-tulle', name: 'Classic Tulle', desc: 'Fine even diffusion with the weave just showing through.',
      veil: { amount: 45, opacity: 50, softness: 45, diffusion: 35, brightness: 18, spread: 60, preserve: 70, detail: 28, detailClarity: 60 },
      lace: { amount: 15, brightness: 12 } },
    { id: 'silk-veil', name: 'Silk Veil', desc: 'A silky sheen under a light veil haze.',
      sheen: { amount: 45, width: 62, softness: 70, angle: 60, warmth: 22, preserve: 70 },
      veil: { amount: 30, opacity: 38, softness: 70, diffusion: 60, brightness: 14, preserve: 65 } },
    { id: 'romantic-diffusion', name: 'Romantic Diffusion', desc: 'Soft, warm and glowing, like a diffusion filter on the lens.',
      veil: { amount: 65, opacity: 60, softness: 80, diffusion: 70, brightness: 35, warmth: 30, spread: 55, preserve: 45, glow: 45, glowSoftness: 75, glowBrightness: 35, glowWarmth: 35 },
      lace: { amount: 12, brightness: 15 } },
    { id: 'elegant-satin', name: 'Elegant Satin', desc: 'Polished satin highlights with weave detail intact.',
      sheen: { amount: 60, width: 58, softness: 65, angle: 50, warmth: 28, rolloff: 65, preserve: 60 },
      tex: { amount: 25, fine: 55, micro: 35, preserve: 65, edge: 75 } },
    { id: 'velvet-luxury', name: 'Velvet Luxury', desc: 'Rich, deep fabric tones with soft highlight fall-off.',
      velvet: { amount: 62, depth: 68, softness: 60, texture: 45, colour: 55 },
      fold: { amount: 22, contrast: 45, depth: 50, softness: 65 } },
    { id: 'fine-lace', name: 'Fine Lace', desc: 'Crisp lace and embroidery without invented pattern.',
      lace: { amount: 62, contrast: 68, clarity: 55, softness: 40, brightness: 28 },
      tex: { amount: 20, fine: 70, micro: 25, edge: 80 } },
    { id: 'embroidery-detail', name: 'Embroidery Detail', desc: 'Stitch-by-stitch clarity for needlework close-ups.',
      tex: { amount: 55, fine: 65, micro: 75, softness: 35, preserve: 70, edge: 85 },
      lace: { amount: 35, contrast: 40, clarity: 75, softness: 45, brightness: 10 } },
    { id: 'soft-fabric-depth', name: 'Soft Fabric Depth', desc: 'Natural fold modelling and gentle tonal depth.',
      fold: { amount: 50, contrast: 52, depth: 45, highlight: 38, softness: 60 },
      velvet: { amount: 18, depth: 30, texture: 40 },
      tex: { amount: 18, fine: 45, micro: 35, preserve: 70 } },
    { id: 'editorial-textile', name: 'Editorial Textile', desc: 'Bold texture and sheen for fashion editorial work.',
      tex: { amount: 60, fine: 70, micro: 65, softness: 40, preserve: 55, edge: 65 },
      sheen: { amount: 35, width: 50, softness: 45, angle: 35, warmth: 18, preserve: 55 },
      fold: { amount: 30, contrast: 55, depth: 40, highlight: 45, softness: 50 } }
  ];

  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
  function smooth01(t) { t = t <= 0 ? 0 : (t >= 1 ? 1 : t); return t * t * (3 - 2 * t); }
  function shallow(o) { var out = {}; for (var k in o) out[k] = o[k]; return out; }

  function section(name) { return shallow(SECTIONS[name]); }
  function defaults() {
    var out = { on: true, preset: null, amount: 100, scope: 'all', invert: false, strokes: [] };
    Object.keys(SECTIONS).forEach(function (n) { out[n] = section(n); });
    return out;
  }
  function limit(sec, key, v) {
    v = +v;
    if (!isFinite(v)) return SECTIONS[sec][key];
    return clamp(v, SIGNED[key] ? -100 : 0, key === 'angle' ? 360 : 100);
  }
  function normalize(s) {
    var out = defaults();
    if (!s) return out;
    out.on = s.on !== false;
    out.preset = typeof s.preset === 'string' ? s.preset : null;
    if (s.amount != null) out.amount = clamp(+s.amount || 0, 0, 100);
    out.scope = SCOPES.indexOf(s.scope) >= 0 ? s.scope : 'all';
    out.invert = !!s.invert;
    out.strokes = Array.isArray(s.strokes) ? s.strokes.slice() : [];
    Object.keys(SECTIONS).forEach(function (sec) {
      for (var k in SECTIONS[sec]) if (s[sec] && s[sec][k] != null) out[sec][k] = limit(sec, k, s[sec][k]);
    });
    return out;
  }
  var copy = normalize;
  /* a saved look carries the settings but not this photo's painted mask */
  function forStorage(s) {
    var out = normalize(s);
    out.strokes = [];
    if (out.scope === 'paint') out.scope = 'all';
    out.invert = false;
    return out;
  }
  function presetSettings(id) {
    for (var i = 0; i < PRESETS.length; i++) {
      if (PRESETS[i].id === id) {
        var out = normalize(PRESETS[i]);
        out.preset = id;
        return out;
      }
    }
    return null;
  }
  function sectionActive(s, name) {
    if (!s || !s[name]) return false;
    if (name === 'veil') return s.veil.amount > 0 || s.veil.glow > 0 || s.veil.detail > 0;
    return s[name].amount > 0;
  }
  function active(s) {
    if (!s || !s.on || !(s.amount > 0)) return false;
    return Object.keys(SECTIONS).some(function (n) { return sectionActive(s, n); });
  }
  function maskKey(s) {
    return (s && s.strokes ? s.strokes.map(function (t) { return t.id; }).join() : '') + '|' +
      (s ? s.scope + '|' + !!s.invert : '');
  }

  /* ---------------- shared helpers ---------------- */
  /* highlight mask on 0..1 luminance */
  function highlightMask(y, threshold, softness) {
    var t = threshold / 100, w = 0.03 + softness / 100 * 0.3;
    return smooth01((y - (t - w)) / (2 * w));
  }
  /* hue 0..360, sat 0..1, light 0..1 -> [r,g,b] 0..1 (for sheen/veil tints) */
  function hsl(h, sat, li) {
    var c = (1 - Math.abs(2 * li - 1)) * sat, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m = li - c / 2;
    var r = h < 60 ? c : h < 180 ? x : h < 240 ? 0 : x;
    var g = h < 60 ? x : h < 180 ? c : h < 240 ? x : 0;
    var b = h < 120 ? 0 : h < 240 ? c : c;
    if (h >= 240 && h < 300) { r = x; g = 0; b = c; }
    if (h >= 300) { r = c; g = 0; b = x; }
    return [r + m, g + m, b + m];
  }

  /* area-averaged RGB grid, at most GRID on the long side: {w,h,r,g,b} 0..255 */
  function rgbGrid(img) {
    var w = img.width, h = img.height, d = img.data;
    var k = Math.min(1, GRID / Math.max(w, h));
    var gw = Math.max(1, Math.round(w * k)), gh = Math.max(1, Math.round(h * k)), n = gw * gh;
    var sr = new Float64Array(n), sg = new Float64Array(n), sb = new Float64Array(n), cnt = new Float64Array(n);
    var col = new Int32Array(w), x, y;
    for (x = 0; x < w; x++) col[x] = Math.min(gw - 1, ((x + 0.5) * gw / w) | 0);
    for (y = 0; y < h; y++) {
      var row = Math.min(gh - 1, ((y + 0.5) * gh / h) | 0) * gw;
      for (x = 0; x < w; x++) {
        var q = (y * w + x) * 4, j = row + col[x];
        sr[j] += d[q]; sg[j] += d[q + 1]; sb[j] += d[q + 2]; cnt[j]++;
      }
    }
    var r = new Float32Array(n), g = new Float32Array(n), b = new Float32Array(n);
    for (x = 0; x < n; x++) { r[x] = sr[x] / cnt[x]; g[x] = sg[x] / cnt[x]; b[x] = sb[x] / cnt[x]; }
    return { w: gw, h: gh, r: r, g: g, b: b };
  }

  /* img {data,width,height}; s settings (normalised or raw); alpha Float32Array
     0..1 at image size, or null for everywhere. Returns img itself when nothing
     is on. inPlace overwrites img (the export pipeline, to spare memory). */
  function apply(img, s, alpha, inPlace) {
    s = normalize(s);
    if (!active(s)) return img;
    var blur = global.PhotoLooks.blur;
    var w = img.width, h = img.height, d = img.data;
    var out = inPlace ? d : new Uint8ClampedArray(d);
    var master = s.amount / 100;
    var long = Math.max(w, h);
    var texOn = sectionActive(s, 'tex'), sheenOn = sectionActive(s, 'sheen'),
      velOn = sectionActive(s, 'velvet'), laceOn = sectionActive(s, 'lace'),
      foldOn = sectionActive(s, 'fold'), veilOn = sectionActive(s, 'veil');
    var veilSoft = veilOn && s.veil.amount > 0;
    var veilGlow = veilOn && s.veil.glow > 0;
    var veilDetail = veilOn && s.veil.detail > 0;

    /* ---- full-resolution luminance detail layers (weave, stitching) ---- */
    var needDetail = texOn || laceOn || veilDetail || velOn;
    var detF = null, detM = null, Yplane = null;
    if (needDetail) {
      var softOf = texOn ? s.tex.softness : laceOn ? s.lace.softness : veilDetail ? s.veil.detailSoftness : s.velvet.softness;
      var radScale = 0.55 + softOf / 100 * 1.1;
      var rFine = clamp(Math.round(long * 0.0011 * radScale), 1, 24);
      var rMicro = clamp(Math.round(long * 0.0045 * radScale), rFine + 1, 90);
      Yplane = new Float32Array(w * h);
      for (var p = 0; p < w * h; p++) {
        var q0 = p * 4;
        Yplane[p] = 0.299 * d[q0] + 0.587 * d[q0 + 1] + 0.114 * d[q0 + 2];
      }
      var fineBlur = blur(Yplane, w, h, rFine, rFine, 2);
      var microBlur = blur(Yplane, w, h, rMicro, rMicro, 2);
      detF = new Float32Array(w * h); detM = new Float32Array(w * h);
      for (p = 0; p < w * h; p++) {
        detF[p] = Yplane[p] - fineBlur[p];
        detM[p] = fineBlur[p] - microBlur[p];
      }
      fineBlur = microBlur = null;
    }

    /* ---- grid fields (sheen, folds, veil, edges) ---- */
    var grid = rgbGrid(img), gw = grid.w, gh = grid.h, gn = gw * gh, gi, gx, gy;
    var baseY = new Float32Array(gn);
    for (gi = 0; gi < gn; gi++) baseY[gi] = (0.299 * grid.r[gi] + 0.587 * grid.g[gi] + 0.114 * grid.b[gi]) / 255;
    /* guided base from the grid luma (edge-aware, like Lighting Studio) */
    var sq = new Float32Array(gn);
    for (gi = 0; gi < gn; gi++) sq[gi] = baseY[gi] * baseY[gi];
    var gRad = Math.max(1, Math.round(Math.max(gw, gh) * 0.015));
    var mean = blur(baseY, gw, gh, gRad, gRad, 1), msq = blur(sq, gw, gh, gRad, gRad, 1);
    var coefA = new Float32Array(gn), coefB = new Float32Array(gn);
    for (gi = 0; gi < gn; gi++) {
      var vari = Math.max(0, msq[gi] - mean[gi] * mean[gi]);
      coefA[gi] = vari / (vari + 0.004);
      coefB[gi] = mean[gi] * (1 - coefA[gi]);
    }
    coefA = blur(coefA, gw, gh, gRad, gRad, 1); coefB = blur(coefB, gw, gh, gRad, gRad, 1);
    sq = mean = msq = null;
    var guided = new Float32Array(gn);
    for (gi = 0; gi < gn; gi++) guided[gi] = clamp(coefA[gi] * baseY[gi] + coefB[gi], 0, 1);

    /* edge-protection factor from the guided base gradient (1 = flat) */
    var edgeF = null;
    if (texOn || laceOn) {
      edgeF = new Float32Array(gn);
      var eK = (texOn ? s.tex.edge : s.lace.clarity) / 100;
      for (gy = 0; gy < gh; gy++) for (gx = 0; gx < gw; gx++) {
        var ii = gy * gw + gx;
        var gx0 = gx > 0 ? guided[ii - 1] : guided[ii], gx1 = gx < gw - 1 ? guided[ii + 1] : guided[ii];
        var gy0 = gy > 0 ? guided[ii - gw] : guided[ii], gy1 = gy < gh - 1 ? guided[ii + gw] : guided[ii];
        var grad = Math.sqrt((gx1 - gx0) * (gx1 - gx0) + (gy1 - gy0) * (gy1 - gy0));
        edgeF[ii] = 1 - eK * smooth01(grad / 0.16);
      }
    }
    /* fold surroundings: a wide blur of the guided base */
    var wideY = null;
    if (foldOn || velOn) {
      var fSoft = foldOn ? s.fold.softness : s.velvet.softness;
      var fRad = Math.max(1, Math.round(Math.max(gw, gh) * (0.02 + fSoft / 100 * 0.07)));
      wideY = blur(guided, gw, gh, fRad, fRad, 2);
    }
    /* satin sheen field: highlights, banded along the sheen direction */
    var sheenField = null;
    if (sheenOn) {
      var sh = s.sheen, sa = sh.angle * Math.PI / 180;
      var sx = Math.sin(sa), sy = -Math.cos(sa);
      var freq = 2.2 + sh.width / 100 * 4.5;
      sheenField = new Float32Array(gn);
      for (gy = 0; gy < gh; gy++) for (gx = 0; gx < gw; gx++) {
        var ii2 = gy * gw + gx;
        var hm = highlightMask(guided[ii2], sh.width, sh.softness);
        var band = 0.62 + 0.38 * Math.sin(((gx / gw) * sx + (gy / gh) * sy) * Math.PI * 2 * freq);
        sheenField[ii2] = hm * band;
      }
      var sRad = Math.max(1, Math.round(Math.max(gw, gh) * (0.008 + sh.softness / 100 * 0.02)));
      sheenField = blur(sheenField, gw, gh, sRad, sRad, 2);
    }
    /* veil diffusion target: blurred grid RGB, plus a highlight-glow field */
    var veilR = null, veilG = null, veilB = null, glowField = null;
    if (veilSoft || veilGlow) {
      var vRad, vSoft = veilSoft ? s.veil.softness : s.veil.glowSoftness;
      var vDiff = veilSoft ? s.veil.diffusion : s.veil.glowSoftness;
      vRad = Math.max(1, Math.round(Math.max(gw, gh) * (0.006 + vSoft / 100 * 0.02 + vDiff / 100 * 0.03)));
      veilR = blur(grid.r, gw, gh, vRad, vRad, 2);
      veilG = blur(grid.g, gw, gh, vRad, vRad, 2);
      veilB = blur(grid.b, gw, gh, vRad, vRad, 2);
      if (veilGlow) {
        glowField = new Float32Array(gn);
        for (gi = 0; gi < gn; gi++) {
          var ex = clamp(guided[gi] - 0.55, 0, 1);
          glowField[gi] = ex * ex * 2.2;
        }
        var gRad2 = Math.max(1, Math.round(Math.max(gw, gh) * (0.01 + s.veil.glowSoftness / 100 * 0.045)));
        glowField = blur(glowField, gw, gh, gRad2, gRad2, 2);
      }
    }

    /* bilinear column/row helpers over the grid */
    var x0a = new Int32Array(w), x1a = new Int32Array(w), fxA = new Float32Array(w);
    for (gx = 0; gx < w; gx++) {
      var ug = clamp((gx + 0.5) * gw / w - 0.5, 0, gw - 1);
      x0a[gx] = ug | 0; x1a[gx] = Math.min(gw - 1, x0a[gx] + 1); fxA[gx] = ug - x0a[gx];
    }
    function rowInto(p, a0, a1, fy, into) {
      for (var k = 0; k < gw; k++) into[k] = p[a0 + k] + (p[a1 + k] - p[a0 + k]) * fy;
      return into;
    }
    var rGuide = new Float32Array(gw), rEdge = new Float32Array(gw), rWide = new Float32Array(gw),
      rSheen = new Float32Array(gw), rVR = new Float32Array(gw), rVG = new Float32Array(gw),
      rVB = new Float32Array(gw), rGlow = new Float32Array(gw), rB0 = new Float32Array(gw), rB1 = new Float32Array(gw);

    /* per-section gains */
    var texK = texOn ? s.tex.amount / 100 * master : 0;
    var texFineK = texK * (0.25 + s.tex.fine / 100 * 1.5), texMicroK = texK * (0.2 + s.tex.micro / 100 * 1.3);
    var texPres = texOn ? s.tex.preserve / 100 : 0;
    var laceK = laceOn ? s.lace.amount / 100 * master : 0;
    var laceFineK = laceK * (0.3 + s.lace.contrast / 100 * 1.7);
    var laceMicroK = laceK * (0.25 + s.lace.clarity / 100 * 1.3);
    var sheenK = sheenOn ? s.sheen.amount / 100 * master : 0;
    var sheenRoll = sheenOn ? s.sheen.rolloff / 100 * 0.8 : 0;
    var sheenPres = sheenOn ? s.sheen.preserve / 100 : 0;
    var sheenWarm = sheenOn ? s.sheen.warmth / 100 * master * 0.12 : 0;
    var velK = velOn ? s.velvet.amount / 100 * master : 0;
    var velDepth = velOn ? s.velvet.depth / 100 : 0;
    var velSoft = velOn ? s.velvet.softness / 100 : 0;
    var velTex = velOn ? s.velvet.texture / 100 : 0;
    var velColourLoss = velOn ? (1 - s.velvet.colour / 100) : 0;
    var foldK = foldOn ? s.fold.amount / 100 * master : 0;
    var foldCon = foldOn ? s.fold.contrast / 100 : 0;
    var foldDep = foldOn ? s.fold.depth / 100 : 0;
    var foldHi = foldOn ? s.fold.highlight / 100 : 0;
    var veilK = veilSoft ? s.veil.amount / 100 * master : 0;
    var veilOp = veilSoft ? s.veil.opacity / 100 : 0;
    var veilBright = veilSoft ? s.veil.brightness / 100 : 0;
    var veilWarm = veilSoft ? s.veil.warmth / 100 * master : 0;
    var veilSpread = veilSoft ? s.veil.spread / 100 : 0;
    var veilPres = veilSoft ? s.veil.preserve / 100 : 0;
    var glowK = veilGlow ? s.veil.glow / 100 * master : 0;
    var glowBright = veilGlow ? s.veil.glowBrightness / 100 : 0;
    var glowWarm = veilGlow ? s.veil.glowWarmth / 100 * master : 0;
    var glowProt = veilGlow ? s.veil.protect / 100 : 0;
    var vdetK = veilDetail ? s.veil.detail / 100 * master : 0;
    var vdetF = vdetK * (0.3 + s.veil.detailContrast / 100 * 1.4);
    var vdetM = vdetK * (0.25 + s.veil.detailClarity / 100 * 1.2);

    for (var y = 0; y < h; y++) {
      var vg = clamp((y + 0.5) * gh / h - 0.5, 0, gh - 1), top = vg | 0;
      var fy = vg - top, a0 = top * gw, a1 = Math.min(gh - 1, top + 1) * gw;
      rowInto(guided, a0, a1, fy, rGuide);
      if (edgeF) rowInto(edgeF, a0, a1, fy, rEdge);
      if (wideY) rowInto(wideY, a0, a1, fy, rWide);
      if (sheenField) rowInto(sheenField, a0, a1, fy, rSheen);
      if (veilR) { rowInto(veilR, a0, a1, fy, rVR); rowInto(veilG, a0, a1, fy, rVG); rowInto(veilB, a0, a1, fy, rVB); }
      if (glowField) rowInto(glowField, a0, a1, fy, rGlow);
      var brow = y * w;
      for (var x = 0; x < w; x++) {
        var idx = brow + x, q = idx * 4;
        var am = alpha ? alpha[idx] * master : master;
        if (am <= 0.0005) { if (out !== d) { out[q] = d[q]; out[q + 1] = d[q + 1]; out[q + 2] = d[q + 2]; } continue; }
        var red = d[q], green = d[q + 1], blue = d[q + 2];
        var Y0 = (0.299 * red + 0.587 * green + 0.114 * blue) / 255;
        var i0 = x0a[x], i1 = x1a[x], fxx = fxA[x];
        var B = rGuide[i0] + (rGuide[i1] - rGuide[i0]) * fxx;
        var eF = edgeF ? (rEdge[i0] + (rEdge[i1] - rEdge[i0]) * fxx) : 1;
        var Y = Y0;

        /* texture + lace + veil-detail luminance gains */
        var enh = 0;
        if (detF) {
          var df = detF[idx] / 255, dm = detM[idx] / 255;
          if (texOn) {
            var ends = 1 - texPres * 0.75 * (clamp((0.12 - Y) / 0.12, 0, 1) + clamp((Y - 0.88) / 0.12, 0, 1));
            enh += (texFineK * df + texMicroK * dm) * eF * ends;
          }
          if (laceOn) enh += (laceFineK * df + laceMicroK * dm) * eF;
          if (veilDetail) enh += (vdetF * df + vdetM * dm) * eF;
          if (velOn && velTex > 0) enh += velK * velTex * df * (1 - smooth01((Y - 0.08) / 0.3)) * 0.8;
        }
        if (laceOn) Y += laceK * (s.lace.brightness / 100) * 0.16 * highlightMask(Y, 55, 55);
        Y += enh;
        /* soft shoulder: brightening never piles past white */
        if (Y > 1) Y = 1 - 0.02 / (1 + (Y - 1) * 40);
        if (Y < 0) Y = 0;

        var warmAdd = 0, satBoost = 0;

        /* satin/silk sheen on highlights, texture preserved */
        if (sheenOn) {
          var sf = rSheen[i0] + (rSheen[i1] - rSheen[i0]) * fxx;
          if (sf > 0.003) {
            var fineAmt = detF ? clamp(Math.abs(detF[idx]) / 255, 0, 1) : 0;
            var lift = sheenK * sf * 0.34 * (1 - sheenPres * fineAmt * 0.8);
            if (Y > 0.7) lift *= 1 - sheenRoll * smooth01((Y - 0.7) / 0.3) * 0.75;
            var v2 = Y + lift;
            if (v2 > 0.94) { var st = Math.max(Y, 0.94); v2 = st + (0.985 - st) * (v2 - st) / ((0.985 - st) + (v2 - st)); }
            Y = clamp(v2, 0, 1);
            warmAdd += sheenWarm * sf;
          }
        }

        /* fold modelling: push tones away from their wide surroundings */
        if (foldOn) {
          var wv = rWide[i0] + (rWide[i1] - rWide[i0]) * fxx;
          var dl = clamp(B - wv, -0.25, 0.25);
          var midW = 1 - Math.abs(B - 0.5) * 1.2; if (midW < 0) midW = 0;
          var term = foldK * (foldCon * dl * 1.7 * (0.35 + 0.65 * midW)
            - foldDep * smooth01((-dl - 0.01) / 0.12) * (0.25 + 0.75 * (1 - Y)) * 0.14
            + foldHi * smooth01((dl - 0.01) / 0.12) * Y * 0.12);
          Y = clamp(Y + term, 0, 1);
        }

        /* velvet: rich shadows, protected blacks, soft highlights */
        if (velOn) {
          if (Y < 0.5) {
            var shW = 1 - Y / 0.5;
            var drop = velK * velDepth * shW * Y * 0.5;
            drop *= 0.2 + 0.8 * smooth01(Y / 0.22);       // never crush the black point
            Y = clamp(Y - drop, 0, 1);
          } else {
            var hiW2 = (Y - 0.5) / 0.5;
            Y = clamp(Y - velK * velSoft * hiW2 * hiW2 * (Y - 0.5) * 0.5, 0, 1);
          }
          satBoost += velColourLoss * (1 - smooth01((Y - 0.1) / 0.4)) * 0.4;
        }

        /* luminance -> colour for the tonal work so far */
        var pr = red, pg = green, pb = blue;
        if (Y > Y0) {
          var up2 = Y0 < 1 ? (Y - Y0) / (1 - Y0) : 0;
          pr += (255 - pr) * up2; pg += (255 - pg) * up2; pb += (255 - pb) * up2;
        } else if (Y < Y0 && Y0 > 0) {
          var dn = Y / Y0; pr *= dn; pg *= dn; pb *= dn;
        }

        /* veil diffusion: towards a blurred, lifted copy of the picture */
        if (veilSoft || veilGlow) {
          var vr = rVR[i0] + (rVR[i1] - rVR[i0]) * fxx;
          var vg2 = rVG[i0] + (rVG[i1] - rVG[i0]) * fxx;
          var vb = rVB[i0] + (rVB[i1] - rVB[i0]) * fxx;
          if (veilSoft) {
            var spreadW = 0.55 + veilSpread * highlightMask(Y, 58, 60) * 0.9;
            var vm = clamp(veilK * veilOp * spreadW, 0, 0.92);
            if (vm > 0) {
              var liftW = veilBright * 0.35 * (1 - Y);
              var tr = vr + (255 - vr) * liftW, tg = vg2 + (255 - vg2) * liftW, tb = vb + (255 - vb) * liftW;
              var keep = veilPres * (detF ? clamp(Math.abs(detF[idx]) / 14, 0, 1) : 0);
              var m2 = vm * (1 - keep * 0.75);
              pr += (tr - pr) * m2; pg += (tg - pg) * m2; pb += (tb - pb) * m2;
              warmAdd += veilWarm * vm * 0.7;
            }
          }
          if (veilGlow) {
            var gf = rGlow[i0] + (rGlow[i1] - rGlow[i0]) * fxx;
            if (gf > 0.003) {
              var protF = 1 - glowProt * smooth01((Y - 0.93) / 0.07) * 0.85;
              var ga = clamp(glowK * gf * (0.5 + glowBright) * protF, 0, 0.9);
              var gc = hsl(42 + glowWarm * 160, 0.55, 0.72);
              pr = 255 - (255 - pr) * (1 - ga * gc[0]);
              pg = 255 - (255 - pg) * (1 - ga * gc[1]);
              pb = 255 - (255 - pb) * (1 - ga * gc[2]);
            }
          }
        }

        /* warmth + shadow-saturation finishing tints (luminance held) */
        if (satBoost > 0) {
          var lum2 = 0.299 * pr + 0.587 * pg + 0.114 * pb;
          var sb2 = 1 + satBoost;
          pr = lum2 + (pr - lum2) * sb2; pg = lum2 + (pg - lum2) * sb2; pb = lum2 + (pb - lum2) * sb2;
        }
        if (warmAdd !== 0) {
          var Yf = clamp((0.299 * pr + 0.587 * pg + 0.114 * pb) / 255, 0, 1);
          var reach = (4 * Yf * (1 - Yf) + 0.25) * 255 * (Yf < 0.1 ? Yf * 10 : 1);
          var dr2 = warmAdd * reach, db2 = -warmAdd * reach;
          var lum3 = 0.299 * dr2 + 0.114 * db2;
          dr2 -= lum3; db2 -= lum3;
          pr += dr2 > 0 ? Math.min(dr2, (255 - pr) * 0.8) : Math.max(dr2, -pr * 0.8);
          pb += db2 > 0 ? Math.min(db2, (255 - pb) * 0.8) : Math.max(db2, -pb * 0.8);
        }

        out[q] = red + (pr - red) * am;
        out[q + 1] = green + (pg - green) * am;
        out[q + 2] = blue + (pb - blue) * am;
      }
    }
    detF = detM = Yplane = null;
    return inPlace ? img : { data: out, width: w, height: h };
  }

  global.PhotoFabric = {
    SECTIONS: SECTIONS, PRESETS: PRESETS, SCOPES: SCOPES,
    defaults: defaults, section: section, normalize: normalize, copy: copy, forStorage: forStorage,
    preset: presetSettings, active: active, sectionActive: sectionActive, maskKey: maskKey,
    highlightMask: highlightMask, apply: apply
  };
})(typeof window !== 'undefined' ? window : globalThis);
