/* v2.3 headless tests: Atmosphere Studio. Run with `node tests/atmosphere.test.js`. */
'use strict';
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const root = path.join(__dirname, '..');
['looks', 'atmosphere'].forEach(n => {
  vm.runInThisContext(fs.readFileSync(path.join(root, 'js', n + '.js'), 'utf8'), { filename: n + '.js' });
});
const A = PhotoAtmosphere;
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
const flat = (v, w = 120, h = 90) => image(w, h, () => [v, v, v]);
const px = (img, x, y) => { const p = (y * img.width + x) * 4; return [img.data[p], img.data[p + 1], img.data[p + 2]]; };
const luma = (img, x, y) => { const c = px(img, x, y); return 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]; };
const set = (o) => A.normalize(Object.assign({ on: true }, o));
const run = (img, o, alpha) => A.apply(img, set(o), alpha || null);
const diff = (a, b) => { let s = 0; for (let i = 0; i < a.data.length; i++) s += Math.abs(a.data[i] - b.data[i]); return s / a.data.length; };
function std(img, x0, x1, y0, y1) {
  let s = 0, sq = 0, n = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const v = luma(img, x, y); s += v; sq += v * v; n++; }
  const m = s / n; return Math.sqrt(sq / n - m * m);
}
const checker = image(160, 120, (x, y) => ((x >> 3) + (y >> 3)) % 2 ? [200, 200, 200] : [80, 80, 80]);
const stepImg = image(160, 80, x => { const v = x < 80 ? 90 : 190; return [v, v, v]; });
const dotImg = image(140, 100, (x, y) => (Math.hypot(x - 70, y - 50) < 4 ? [255, 255, 250] : [60, 58, 55]));

/* ---- presets, defaults, limits ---- */
check('10 presets with the brief\u2019s names', A.PRESETS.map(p => p.name).join('|') ===
  ['Dreamy Portrait', 'Romantic Soft Focus', 'Film Halation', 'Warm Bloom', 'Cinematic Glow', 'Vintage Lens',
   'Subtle Vignette', 'Dramatic Vignette', 'Editorial Atmosphere', 'Ethereal Light'].join('|'), A.PRESETS.map(p => p.name).join('|'));
A.PRESETS.forEach(p => {
  const s = A.preset(p.id);
  check('preset ' + p.id + ' is active and adjustable', A.active(s) && s.preset === p.id);
});
check('unknown preset is null', A.preset('nope') === null);
check('defaults inactive (every effect off)', !A.active(A.defaults()));
check('section off stays off even with amount up', !A.sectionActive(set({ soft: { on: false, amount: 90 } }), 'soft'));
check('preset sections switch on', A.sectionActive(A.preset('film-halation'), 'halation'));
const clamped = set({ halation: { hue: 999, warmth: -999 }, bloom: { blend: 9 }, vignette: { shape: 9, cx: 999 } });
check('normalise clamps hue/warmth', clamped.halation.hue === 360 && clamped.halation.warmth === -100);
check('normalise clamps blend and shape', clamped.bloom.blend === 2 && clamped.vignette.shape === 2 && clamped.vignette.cx === 100);
const stored = A.forStorage(set({ scope: 'paint', strokes: [{ id: 'x' }], soft: { on: true, amount: 50 } }));
check('forStorage drops painted mask, keeps sections', stored.strokes.length === 0 && stored.scope === 'all' && stored.soft.on && stored.soft.amount === 50);

/* ---- soft focus ---- */
const softLo = run(checker, { soft: { on: true, amount: 100, radius: 15, diffusion: 30, detail: 0, opacity: 100 } });
const softHi = run(checker, { soft: { on: true, amount: 100, radius: 85, diffusion: 70, detail: 0, opacity: 100 } });
check('soft focus reduces checker contrast', std(softHi, 20, 140, 20, 100) < std(checker, 20, 140, 20, 100) * 0.8,
  std(softHi, 20, 140, 20, 100) + ' vs ' + std(checker, 20, 140, 20, 100));
check('larger radius softens more', std(softHi, 20, 140, 20, 100) <= std(softLo, 20, 140, 20, 100) + 0.001);
const det0 = run(stepImg, { soft: { on: true, amount: 100, radius: 70, diffusion: 40, detail: 0, opacity: 100 } });
const det100 = run(stepImg, { soft: { on: true, amount: 100, radius: 70, diffusion: 40, detail: 100, opacity: 100 } });
check('detail preservation keeps the step edge crisper',
  Math.abs(luma(det100, 79, 40) - luma(det100, 81, 40)) > Math.abs(luma(det0, 79, 40) - luma(det0, 81, 40)),
  Math.abs(luma(det100, 79, 40) - luma(det100, 81, 40)) + ' vs ' + Math.abs(luma(det0, 79, 40) - luma(det0, 81, 40)));
check('opacity 0 leaves the picture alone', diff(run(checker, { soft: { on: true, amount: 100, opacity: 0 } }), checker) === 0);
check('soft focus leaves a flat field flat', diff(run(flat(130), { soft: { on: true, amount: 100 } }), flat(130)) === 0);
const hiDet = run(checker, { soft: { on: true, amount: 100, radius: 80, detail: 0, hiSoft: 100, opacity: 100 } });
const hiNo = run(checker, { soft: { on: true, amount: 100, radius: 80, detail: 0, hiSoft: 0, opacity: 100 } });
check('highlight softness retains bright detail', std(hiDet, 20, 140, 20, 100) >= std(hiNo, 20, 140, 20, 100) - 0.001);

/* ---- halation ---- */
const hal = run(dotImg, { halation: { on: true, amount: 100, threshold: 55, radius: 45, spread: 40, hue: 14, warmth: 80, opacity: 100, protect: 0 } });
const haloPx = px(hal, 76, 50);
check('halation glows warm-red around a bright dot', haloPx[0] > haloPx[2] + 4 && haloPx[0] > 62, haloPx.join(','));
const haloBlue = run(dotImg, { halation: { on: true, amount: 100, threshold: 55, radius: 45, hue: 235, warmth: 0, opacity: 100, protect: 0 } });
const hb = px(haloBlue, 76, 50);
check('halation hue 235 glows blue', hb[2] > hb[0] + 3, hb.join(','));
check('halation threshold gates dim areas', diff(run(flat(120), { halation: { on: true, amount: 100, threshold: 92, protect: 0 } }), flat(120)) === 0);
const nearWhite = image(140, 100, (x, y) => (Math.hypot(x - 70, y - 50) < 4 ? [255, 255, 255] : [238, 238, 238]));
const prot0 = px(run(nearWhite, { halation: { on: true, amount: 100, threshold: 50, protect: 0 } }), 76, 50);
const prot100 = px(run(nearWhite, { halation: { on: true, amount: 100, threshold: 50, protect: 100 } }), 76, 50);
check('halation highlight protection holds whites back', luma({ data: new Uint8ClampedArray([...prot100, 255]), width: 1 }, 0, 0) <= luma({ data: new Uint8ClampedArray([...prot0, 255]), width: 1 }, 0, 0) + 0.001,
  prot100.join(',') + ' vs ' + prot0.join(','));
check('halation far field unchanged', Math.abs(luma(hal, 4, 4) - luma(dotImg, 4, 4)) < 2);

/* ---- bloom ---- */
const bloScreen = run(dotImg, { bloom: { on: true, amount: 100, threshold: 55, radius: 50, spread: 50, tint: 0, protect: 0, blend: 0 } });
const bloAdd = run(dotImg, { bloom: { on: true, amount: 100, threshold: 55, radius: 50, spread: 50, tint: 0, protect: 0, blend: 1 } });
const bloSoft = run(dotImg, { bloom: { on: true, amount: 100, threshold: 55, radius: 50, spread: 50, tint: 0, protect: 0, blend: 2 } });
check('bloom screen brightens the halo', luma(bloScreen, 76, 50) > luma(dotImg, 84, 50) + 4, luma(bloScreen, 76, 50));
check('bloom blend modes differ', diff(bloScreen, bloAdd) > 0.05 && diff(bloScreen, bloSoft) > 0.05 && diff(bloAdd, bloSoft) > 0.05,
  [diff(bloScreen, bloAdd), diff(bloScreen, bloSoft), diff(bloAdd, bloSoft)].join(','));
const bloTint = run(dotImg, { bloom: { on: true, amount: 100, threshold: 55, radius: 50, hue: 0, tint: 100, protect: 0, blend: 0 } });
const bt = px(bloTint, 76, 50);
check('bloom tint 100 at hue 0 pushes red', bt[0] > bt[1] + 2, bt.join(','));
check('bloom threshold gate leaves mid-grey alone', diff(run(flat(130), { bloom: { on: true, amount: 100, threshold: 88 } }), flat(130)) === 0);
check('bloom colour is luminous (near-white at tint 0)', Math.abs(px(bloScreen, 76, 50)[0] - px(bloScreen, 76, 50)[2]) < 12, px(bloScreen, 76, 50).join(','));

/* ---- vignette ---- */
const vg = { amount: 80, radius: 55, feather: 55, roundness: 70, shape: 0, cx: 50, cy: 50, inner: 0, outer: 90, warmth: 0 };
check('vignette fall: centre 0, corner 1', A.vignetteFall(0, 0, vg) === 0 && A.vignetteFall(1, 1, vg) > 0.95,
  A.vignetteFall(1, 1, vg));
check('vignette fall grows with distance', A.vignetteFall(0.8, 0, vg) < A.vignetteFall(1.2, 0, vg) && A.vignetteFall(0.8, 0, vg) > 0);
check('vignette feather widens the ramp', A.vignetteFall(0.75, 0, Object.assign({}, vg, { feather: 95 })) < A.vignetteFall(0.75, 0, Object.assign({}, vg, { feather: 5 })));
const vigImg = image(160, 120, () => [180, 180, 180]);
const vig = run(vigImg, { vignette: Object.assign({ on: true }, vg) });
check('vignette leaves the centre alone', Math.abs(luma(vig, 80, 60) - 180) < 1, luma(vig, 80, 60));
check('vignette darkens corners', luma(vig, 3, 3) < 130 && luma(vig, 156, 116) < 130, luma(vig, 3, 3) + '/' + luma(vig, 156, 116));
const vigR = run(vigImg, { vignette: Object.assign({ on: true }, vg, { cx: 100 }) });
check('vignette centre moves right with cx', luma(vigR, 156, 60) > luma(vigR, 3, 60) + 15, luma(vigR, 156, 60) + ' vs ' + luma(vigR, 3, 60));
const vigIn = run(vigImg, { vignette: Object.assign({ on: true }, vg, { inner: 90, amount: 20 }) });
check('inner brightness lifts the centre', luma(vigIn, 80, 60) > 182, luma(vigIn, 80, 60));
const vigOut0 = run(vigImg, { vignette: Object.assign({ on: true }, vg, { outer: 0 }) });
check('outer darkness 0 keeps corners', Math.abs(luma(vigOut0, 3, 3) - 180) < 2, luma(vigOut0, 3, 3));
const vigRect = run(vigImg, { vignette: Object.assign({ on: true }, vg, { shape: 1 }) });
check('vignette shapes differ at the corners', Math.abs(luma(vigRect, 3, 3) - luma(vig, 3, 3)) > 2,
  luma(vigRect, 3, 3) + ' vs ' + luma(vig, 3, 3));

/* ---- masking, in-place, combined ---- */
const zeroA = new Float32Array(dotImg.width * dotImg.height);
check('zero mask blocks soft/halation/bloom but not vignette', (() => {
  const o = { soft: { on: true, amount: 100 }, halation: { on: true, amount: 100 }, bloom: { on: true, amount: 100 } };
  const blocked = A.apply(dotImg, set(o), zeroA);
  const vigged = A.apply(dotImg, set(Object.assign({}, o, { vignette: Object.assign({ on: true }, vg) })), zeroA);
  return diff(blocked, dotImg) === 0 && diff(vigged, dotImg) > 0.2;
})());
const im2 = image(80, 60, (x, y) => [100 + x, 120, 140]);
const snap2 = new Uint8ClampedArray(im2.data);
A.apply(im2, set({ soft: { on: true, amount: 50 } }), null);
check('non-in-place leaves input alone', diff({ data: im2.data }, { data: snap2 }) === 0);
check('in-place writes the same buffer', A.apply(im2, set({ soft: { on: true, amount: 50 } }), null, true).data === im2.data);
/* regression: non-in-place result must carry width/height (compose keys off them) */
const copyOut = A.apply(im2, set({ soft: { on: true, amount: 50 } }), null);
check('copy-out result has correct width and height', copyOut.width === im2.width && copyOut.height === im2.height, copyOut.width + 'x' + copyOut.height);
check('copy-out leaves the input buffer untouched', copyOut.data !== im2.data);
check('alpha preserved', (() => { const o2 = run(dotImg, { soft: { on: true, amount: 60 } }); let ok = true; for (let i = 3; i < o2.data.length; i += 4) if (o2.data[i] !== 255) ok = false; return ok; })());
const combo = run(checker, { soft: { on: true, amount: 40 }, halation: { on: true, amount: 30 }, bloom: { on: true, amount: 30 }, vignette: Object.assign({ on: true }, vg) });
check('combined atmosphere runs and changes the picture', diff(combo, checker) > 1);

console.log(failures ? failures + ' FAILURES' : 'all ' + count + ' atmosphere checks passed');
process.exit(failures ? 1 : 0);
