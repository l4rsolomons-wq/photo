/* Prism Photo Editor — Fine-Art, Boudoir and Skin collections (v2.0).
   Each is a recipe for js/looks.js (grading, tone, light, gentle skin work and
   texture), kept apart from the original library in presets.js. Skin smoothing
   stays low and moves only broad tones, so pores and lashes survive. */
(function (global) {
  'use strict';
  var PP = global.PhotoPresets;

  var CATEGORIES = [
    { id: 'col-fineart', name: 'Fine-Art Collection', collection: true },
    { id: 'col-boudoir', name: 'Boudoir Collection', collection: true },
    { id: 'col-skin', name: 'Skin Collection', collection: true }
  ];

  function L(id, name, category, desc, look) {
    return { id: id, name: name, category: category, desc: desc, params: {}, fx: { look: look } };
  }

  var PRESETS = [
    /* ---------------- Fine-Art ---------------- */
    L('art-portrait', 'Fine-Art Portrait', 'col-fineart',
      'Gallery-print tones: deep warm shadows, soft highlights and a quiet vignette.', {
        skin: { smooth: 0.3, even: 0.05 },
        local: { clarity: 0.18, highlights: 0.12, shadows: 0.06 },
        grade: { curve: [[0,8],[60,48],[140,142],[210,216],[255,246]], sat: 0.9,
          bands: [[110,70,-15,0.7,-4],[220,80,0,0.7,-4]],
          shadows: [6,0,-4], mids: [3,1,-2], highlights: [6,3,-5] },
        vignette: 0.3, grain: { amount: 4 } }),
    L('art-painterly', 'Painterly Portrait', 'col-fineart',
      'A soft brush layer over the photograph, with canvas tooth. Features stay readable.', {
        skin: { smooth: 0.3 },
        paint: { type: 'oil', radius: 0.004, relief: 0.35 }, paintMix: 0.55,
        grade: { curve: [[0,6],[64,60],[160,170],[255,250]], sat: 1.04, shadows: [4,0,4], highlights: [8,4,-6] },
        surface: { canvas: 0.3 }, vignette: 0.18 }),
    L('art-soft', 'Soft Fine-Art', 'col-fineart',
      'Lifted, airy tones with a gentle glow and muted colour.', {
        skin: { smooth: 0.35, lift: 0.15 },
        grade: { curve: [[0,24],[64,82],[160,176],[255,247]], sat: 0.84, shadows: [2,2,6], highlights: [6,3,-3] },
        glow: { orton: 0.22, bloom: 0.12, threshold: 0.76 } }),
    L('art-dramatic', 'Dramatic Fine-Art', 'col-fineart',
      'Chiaroscuro: a single soft key, rich darks and restrained colour.', {
        local: { clarity: 0.4, highlights: 0.1 },
        grade: { curve: [[0,0],[56,34],[128,122],[196,208],[255,250]], sat: 0.88,
          shadows: [-3,0,5], mids: [5,1,-3], highlights: [6,3,-4] },
        light: { x: 0.36, y: 0.3, radius: 0.55, key: 0.2, fill: 0.55, color: [255,232,208] },
        vignette: 0.42, grain: { amount: 5 } }),
    L('art-matte', 'Matte Fine-Art', 'col-fineart',
      'Faded matte blacks, soft contrast and an earthy palette.', {
        skin: { smooth: 0.2 },
        local: { clarity: 0.12 },
        grade: { curve: [[0,38],[56,66],[140,144],[220,210],[255,232]], sat: 0.78,
          bands: [[100,70,-20,0.7,0]], shadows: [0,3,6], highlights: [8,4,-6] },
        grain: { amount: 7 } }),
    L('art-mono', 'Black-and-White Fine-Art', 'col-fineart',
      'Silver-print monochrome with luminous skin, deep blacks and fine grain.', {
        skin: { smooth: 0.3, lift: 0.1 },
        local: { clarity: 0.28, highlights: 0.1 },
        grade: { mix: [0.42,0.46,0.12], curve: [[0,3],[56,40],[132,138],[200,212],[255,250]],
          shadows: [1,0,-1], highlights: [3,2,0] },
        vignette: 0.28, grain: { amount: 9 } }),

    /* ---------------- Boudoir ---------------- */
    L('boudoir-soft', 'Soft Boudoir', 'col-boudoir',
      'Pale, creamy and diffused, with gentle skin and open shadows.', {
        skin: { smooth: 0.45, even: 0.1, lift: 0.28 },
        grade: { curve: [[0,22],[64,84],[160,184],[255,249]], sat: 0.9, shadows: [8,2,6], mids: [5,1,0], highlights: [6,3,-2] },
        glow: { orton: 0.24, bloom: 0.2, threshold: 0.72, tint: [1,0.92,0.88] } }),
    L('boudoir-warm', 'Warm Boudoir', 'col-boudoir',
      'Candle-warm light, honeyed midtones and soft warm shadow.', {
        skin: { smooth: 0.35, even: 0.08, lift: 0.15 },
        grade: { curve: [[0,10],[64,62],[150,160],[255,248]], shadows: [10,2,-6], mids: [10,3,-8], highlights: [8,3,-10] },
        light: { x: 0.68, y: 0.34, radius: 0.6, key: 0.22, fill: 0.28, color: [255,190,120] },
        glow: { bloom: 0.22, threshold: 0.66, tint: [1,0.8,0.6] },
        vignette: 0.24 }),
    L('boudoir-cine', 'Cinematic Boudoir', 'col-boudoir',
      'Film-style split tone: teal-leaning shadows, warm skin and halation.', {
        skin: { smooth: 0.3 },
        local: { clarity: 0.2, highlights: 0.14 },
        grade: { curve: [[0,6],[60,48],[140,140],[210,212],[255,244]], sat: 0.92,
          shadows: [-10,4,12], mids: [6,1,-5], highlights: [12,4,-12] },
        glow: { bloom: 0.2, threshold: 0.7, halation: 0.18 },
        vignette: 0.3, grain: { amount: 8 } }),
    L('boudoir-romantic', 'Romantic Soft Focus', 'col-boudoir',
      'Dreamy diffusion that softens the edges of the frame and keeps the centre clear.', {
        skin: { smooth: 0.3, lift: 0.15 },
        grade: { curve: [[0,16],[64,74],[160,176],[255,250]], sat: 0.93, shadows: [8,0,8], highlights: [8,2,2] },
        softFocus: { x: 0.5, y: 0.42, inner: 0.24, outer: 0.66, radius: 0.016 },
        glow: { orton: 0.3, bloom: 0.3, threshold: 0.68, tint: [1,0.86,0.86] } }),
    L('boudoir-moody', 'Moody Portrait', 'col-boudoir',
      'Low-key and intimate: cool deep shadows around a warm soft light.', {
        skin: { smooth: 0.25 },
        local: { clarity: 0.18 },
        grade: { curve: [[0,2],[64,42],[150,138],[255,236]], sat: 0.84, shadows: [-5,0,9], highlights: [10,3,-8] },
        light: { x: 0.3, y: 0.32, radius: 0.55, key: 0.18, fill: 0.5, color: [255,218,186] },
        vignette: 0.36, grain: { amount: 8 } }),
    L('boudoir-studio', 'Elegant Studio Portrait', 'col-boudoir',
      'Clean studio key, refined contrast and neutral, polished colour.', {
        skin: { smooth: 0.35, even: 0.08, lift: 0.2 },
        local: { shadows: 0.14, highlights: 0.1, clarity: 0.22 },
        grade: { curve: [[0,3],[60,54],[180,190],[255,252]], sat: 0.96, highlights: [1,1,3] },
        light: { x: 0.48, y: 0.34, radius: 0.55, key: 0.18, fill: 0.26, color: [255,249,242] },
        vignette: 0.16 }),

    /* ---------------- Skin ---------------- */
    L('skin-natural', 'Natural Skin', 'col-skin',
      'A barely-there polish: slight evening of tone, true colour, full texture.', {
        skin: { smooth: 0.22, even: 0.05, lift: 0.08 },
        grade: { curve: [[0,2],[64,66],[180,186],[255,253]] } }),
    L('skin-glow', 'Soft Skin Glow', 'col-skin',
      'Soft luminous highlights with gentle smoothing.', {
        skin: { smooth: 0.42, even: 0.08, lift: 0.25 },
        grade: { curve: [[0,6],[64,72],[160,178],[255,252]], mids: [3,1,0] },
        glow: { orton: 0.18, bloom: 0.22, threshold: 0.7, tint: [1,0.92,0.86] } }),
    L('skin-warm', 'Warm Skin Tone', 'col-skin',
      'Adds healthy warmth to midtones and keeps whites clean.', {
        skin: { smooth: 0.25, even: 0.12, lift: 0.08 },
        grade: { curve: [[0,3],[64,66],[170,178],[255,253]], sat: 1.03, shadows: [4,1,-4], mids: [9,3,-7], highlights: [2,1,-2] } }),
    L('skin-editorial', 'Clean Editorial Skin', 'col-skin',
      'Bright, crisp magazine finish with even tone and defined detail.', {
        skin: { smooth: 0.45, even: 0.12, lift: 0.22 },
        local: { clarity: 0.3, highlights: 0.16, shadows: 0.1 },
        grade: { curve: [[0,4],[64,66],[128,136],[192,204],[255,252]], sat: 0.94, shadows: [-2,0,4] } }),
    L('skin-subtle', 'Subtle Beauty', 'col-skin',
      'Light smoothing, a little lift and a hint of rose.', {
        skin: { smooth: 0.35, even: 0.06, lift: 0.15 },
        grade: { curve: [[0,8],[64,70],[160,170],[255,251]], sat: 0.98, mids: [4,0,1] },
        glow: { orton: 0.1 } }),
    L('skin-cine', 'Cinematic Skin', 'col-skin',
      'Protects skin warmth while cooling the shadows for a film look.', {
        skin: { smooth: 0.25, even: 0.06 },
        local: { clarity: 0.16, highlights: 0.1 },
        grade: { curve: [[0,5],[60,52],[140,142],[210,214],[255,246]], sat: 0.95,
          bands: [[100,70,30,0.8,0],[220,80,-25,0.9,0]],
          shadows: [-8,3,10], mids: [5,1,-4], highlights: [8,3,-8] },
        vignette: 0.18, grain: { amount: 5 } })
  ];

  // add to the shared library; the original presets keep their order
  if (!PP.PRESETS.some(function (p) { return p.id === PRESETS[0].id; })) {
    CATEGORIES.forEach(function (c) { PP.CATEGORIES.push(c); });
    var byId = {};
    PRESETS.forEach(function (p) { PP.PRESETS.push(p); byId[p.id] = p; });
    var get = PP.get;
    PP.get = function (id) { return byId[id] || get(id); };
  }
  global.PhotoCollections = { CATEGORIES: CATEGORIES, PRESETS: PRESETS };
})(typeof window !== 'undefined' ? window : globalThis);
