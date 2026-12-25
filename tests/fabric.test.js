/* v2.3 headless tests: Fabric & Veil Studio. Run with `node tests/fabric.test.js`. */
'use strict';
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const root = path.join(__dirname, '..');
['looks', 'fabric'].forEach(n => {
  vm.runInThisContext(fs.readFileSync(path.join(root, 'js', n + '.js'), 'utf8'), { filename: n + '.js' });
});
const F = PhotoFabric;
let failures = 0, count = 0;
function check(name, cond, extra) {
  count++;
  if (!cond) { failures++; console.log('FAIL:', name, extra === undefined ? '' : extra); }
}
function image(w, h, fn) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const c = fn(x, y, w, h), i = (y * w + x) * 4;
    data[i] = c[0]; data[i + 1] = c[1]; data[i + 2] = c[2]; data[i + 3] = c[3] === undefined ? 255 : c[3];
  }
  return { data, width: w, height: h };
}
const flat = (v, w = 64, h = 64) => image(w, h, () => [v, v, v]);
const luma = (img, x, y) => { const p = (y * img.width + x) * 4; return 0.299 * img.data[p] + 0.587 * img.data[p + 1] + 0.114 * img.data[p + 2]; };
const set = (o) => F.normalize(Object.assign({ on: true }, o));
const run = (img, o, alpha) => F.apply(img, set(o), alpha || null);
const diff = (a, b) => { let s = 0; for (let i = 0; i < a.data.length; i++) s += Math.abs(a.data[i] - b.data[i]); return s / a.data.length; };
function std(img, x0, x1, y0, y1) {
  let s = 0, sq = 0, n = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const v = luma(img, x, y); s += v; sq += v * v; n++; }
  const m = s / n; return Math.sqrt(sq / n - m * m);
}
const weave = image(160, 120, (x, y) => {
  const v = 130 + ((x + y) % 2 ? 30 : -30) + (x % 16 < 8 ? 12 : -12);
  return [v, v * 0.92, v * 0.85];
});

/* ---- presets, defaults, limits ---- */
check('10 presets with the brief\u2019s names', F.PRESETS.map(p => p.name).join('|') ===
  ['Soft Bridal Veil', 'Classic Tulle', 'Silk Veil', 'Romantic Diffusion', 'Elegant Satin', 'Velvet Luxury',
   'Fine Lace', 'Embroidery Detail', 'Soft Fabric Depth', 'Editorial Textile'].join('|'), F.PRESETS.map(p => p.name).join('|'));
F.PRESETS.forEach(p => {
  const s = F.preset(p.id);
  check('preset ' + p.id + ' is active and adjustable', F.active(s) && s.preset === p.id);
});
check('unknown preset is null', F.preset('nope') === null);
check('defaults are inactive', !F.active(F.defaults()));
check('amount 0 is inactive even with sections up', !F.active(set({ amount: 0, tex: { amount: 80 } })));
const clamped = set({ amount: 999, tex: { amount: 999, fine: -5 }, sheen: { angle: 999, warmth: -999 }, scope: 'bogus', strokes: 7 });
check('normalise clamps ranges', clamped.amount === 100 && clamped.tex.amount === 100 && clamped.tex.fine === 0 &&
  clamped.sheen.angle === 360 && clamped.sheen.warmth === -100);
check('normalise guards scope and strokes', clamped.scope === 'all' && Array.isArray(clamped.strokes) && clamped.strokes.length === 0);
const srcS = set({ tex: { amount: 50 } });
const cp = F.copy(srcS); cp.tex.amount = 5;
check('copy is independent', srcS.tex.amount === 50 && cp.tex.amount === 5);
const stored = F.forStorage(set({ scope: 'paint', invert: true, strokes: [{ id: 'x' }], tex: { amount: 40 } }));
check('forStorage drops the painted mask', stored.strokes.length === 0 && stored.scope === 'all' && !stored.invert && stored.tex.amount === 40);

/* ---- nothing is invented on a flat field ---- */
check('tex and fold leave a flat field flat', diff(run(flat(140), { tex: { amount: 100 } }), flat(140)) === 0 &&
  diff(run(flat(140), { fold: { amount: 100 } }), flat(140)) === 0);
check('lace without brightness leaves a flat field flat', diff(run(flat(140), { lace: { amount: 100, brightness: 0 } }), flat(140)) === 0);
check('sheen leaves a dark flat field alone', diff(run(flat(60), { sheen: { amount: 100, width: 80 } }), flat(60)) === 0);
check('inactive settings return the input itself', (() => { const im = flat(90); return F.apply(im, F.defaults(), null) === im; })());

/* ---- texture & lace ---- */
const noTex = run(weave, { tex: { amount: 0 } });
const texFull = run(weave, { tex: { amount: 100, fine: 100, micro: 0, edge: 0 } });
check('texture raises weave contrast', std(texFull, 20, 140, 20, 100) > std(noTex, 20, 140, 20, 100) * 1.15,
  std(texFull, 20, 140, 20, 100) + ' vs ' + std(noTex, 20, 140, 20, 100));
const microFull = run(weave, { tex: { amount: 100, fine: 0, micro: 100, edge: 0 } });
check('micro-contrast also raises contrast', std(microFull, 20, 140, 20, 100) > std(noTex, 20, 140, 20, 100));
const stepImg = image(160, 80, x => { const v = x < 80 ? 110 : 170; return [v, v, v]; });
const haloLo = run(stepImg, { tex: { amount: 100, fine: 100, micro: 0, edge: 0 } });
const haloHi = run(stepImg, { tex: { amount: 100, fine: 100, micro: 0, edge: 100 } });
check('edge protection suppresses the halo beside a step', Math.abs(luma(haloHi, 79, 40) - 110) < Math.abs(luma(haloLo, 79, 40) - 110),
  luma(haloHi, 79, 40) + ' vs ' + luma(haloLo, 79, 40) + ' (flat 110)');
const laceFull = run(weave, { lace: { amount: 100, contrast: 100, clarity: 20, brightness: 0 } });
check('lace detail raises fine contrast', std(laceFull, 20, 140, 20, 100) > std(noTex, 20, 140, 20, 100));
const laceBright = run(flat(200), { lace: { amount: 100, brightness: 100 } });
check('lace brightness lifts lights', luma(laceBright, 32, 32) > 202, luma(laceBright, 32, 32));

/* ---- sheen ---- */
const grad = image(160, 80, (x, y, w) => { const v = 40 + x / w * 200; return [v, v, v]; });
const sheen = run(grad, { sheen: { amount: 100, width: 45, softness: 70, preserve: 0, warmth: 0 } });
check('sheen brightens highlights', luma(sheen, 140, 40) > luma(grad, 140, 40) + 3, luma(sheen, 140, 40));
check('sheen leaves deep shadows alone', Math.abs(luma(sheen, 4, 40) - luma(grad, 4, 40)) < 2, luma(sheen, 4, 40));
check('sheen never exceeds white', luma(sheen, 159, 40) <= 255);

/* ---- velvet ---- */
const rampImg = image(200, 40, (x, y, w) => { const v = x / w * 255; return [v, v, v]; });
const vel = run(rampImg, { velvet: { amount: 100, depth: 90, texture: 0, colour: 100 } });
check('velvet deepens mid-shadows', luma(vel, 60, 20) < luma(rampImg, 60, 20) - 2, luma(vel, 60, 20) + ' vs ' + luma(rampImg, 60, 20));
check('velvet does not crush blacks', luma(vel, 2, 20) >= 1 && luma(vel, 2, 20) < luma(rampImg, 2, 20) + 1, luma(vel, 2, 20));
const velBlack = run(flat(6), { velvet: { amount: 100, depth: 100, texture: 0 } });
check('near-black stays above zero under velvet', luma(velBlack, 32, 32) > 3, luma(velBlack, 32, 32));
const velHi = run(flat(245), { velvet: { amount: 100, depth: 0, softness: 100, texture: 0 } });
check('velvet softens highlights down', luma(velHi, 32, 32) < 245, luma(velHi, 32, 32));

/* ---- folds ---- */
const folds = image(200, 100, x => { const v = 140 + Math.sin(x / 200 * Math.PI * 6) * 45; return [v, v, v]; });
const foldFull = run(folds, { fold: { amount: 100, contrast: 90, depth: 20, highlight: 20, softness: 55 } });
check('fold contrast deepens the fold shading', std(foldFull, 20, 180, 20, 80) > std(folds, 20, 180, 20, 80) * 1.08,
  std(foldFull, 20, 180, 20, 80) + ' vs ' + std(folds, 20, 180, 20, 80));

/* ---- veil ---- */
const noisy = image(140, 100, (x, y) => { const v = 120 + (((x * 37 + y * 91) % 13) - 6) * 7; return [v, v, v]; });
const veiled = run(noisy, { veil: { amount: 100, opacity: 100, softness: 70, diffusion: 70, brightness: 0, warmth: 0, preserve: 0 } });
check('soft veil diffusion calms noise', std(veiled, 20, 120, 20, 80) < std(noisy, 20, 120, 20, 80) * 0.8,
  std(veiled, 20, 120, 20, 80) + ' vs ' + std(noisy, 20, 120, 20, 80));
const veiledB = run(noisy, { veil: { amount: 100, opacity: 100, brightness: 80, warmth: 0, preserve: 0 } });
check('veil brightness lifts the picture', luma(veiledB, 70, 50) > luma(noisy, 70, 50) + 4, luma(veiledB, 70, 50));
const dotImg = image(120, 90, (x, y) => (Math.hypot(x - 60, y - 45) < 5 ? [255, 255, 255] : [70, 70, 70]));
const glowed = run(dotImg, { veil: { glow: 100, glowSoftness: 70, glowBrightness: 40, protect: 0 } });
check('bridal glow spreads light around a bright dot', luma(glowed, 68, 45) > luma(dotImg, 68, 45) + 3, luma(glowed, 68, 45));
check('bridal glow leaves far dark areas alone', Math.abs(luma(glowed, 6, 6) - 70) < 2, luma(glowed, 6, 6));
const vdet = run(weave, { veil: { detail: 100, detailClarity: 80, detailContrast: 80 } });
check('veil detail brings fine contrast back', std(vdet, 20, 140, 20, 100) > std(noTex, 20, 140, 20, 100));

/* ---- masking & blending ---- */
const full = run(weave, { tex: { amount: 100, fine: 100, edge: 0 } });
const zeroA = new Float32Array(weave.width * weave.height);
check('zero mask is pixel-identical', diff(run(weave, { tex: { amount: 100, fine: 100 } }, zeroA), weave) === 0);
const halfA = new Float32Array(weave.width * weave.height).fill(0.5);
const half = run(weave, { tex: { amount: 100, fine: 100, edge: 0 } }, halfA);
const dFull = diff(full, weave), dHalf = diff(half, weave);
check('half mask blends about halfway', dHalf > dFull * 0.32 && dHalf < dFull * 0.68, dHalf + ' of ' + dFull);
check('alpha channel preserved', (() => { let ok = true; for (let i = 3; i < full.data.length; i += 4) if (full.data[i] !== weave.data[i]) ok = false; return ok; })());

/* ---- in-place & combined ---- */
const im2 = image(80, 60, (x, y) => [100 + x, 120, 140]);
const snap2 = new Uint8ClampedArray(im2.data);
const copied = F.apply(im2, set({ tex: { amount: 60 } }), null);
check('non-in-place leaves the input alone', diff({ data: im2.data }, { data: snap2 }) === 0 && copied.data !== im2.data);
const inplace = F.apply(im2, set({ tex: { amount: 60 } }), null, true);
check('in-place returns and writes the same image', inplace.data === im2.data);
const combo = run(weave, { tex: { amount: 40 }, sheen: { amount: 40 }, velvet: { amount: 30 }, veil: { amount: 30, glow: 20, detail: 20 } });
check('combined sections run and change the picture', diff(combo, weave) > 0.5);

console.log(failures ? failures + ' FAILURES' : 'all ' + count + ' fabric checks passed');
process.exit(failures ? 1 : 0);
