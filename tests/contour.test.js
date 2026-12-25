/* v2.3 headless tests: Body Contouring Studio. Run with `node tests/contour.test.js`. */
'use strict';
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const root = path.join(__dirname, '..');
['looks', 'retouch', 'contour'].forEach(n => {
  vm.runInThisContext(fs.readFileSync(path.join(root, 'js', n + '.js'), 'utf8'), { filename: n + '.js' });
});
const C = PhotoContour, RT = PhotoRetouch;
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
const W = 200, H = 160;
const blob = image(W, H, (x, y) => (Math.hypot(x - 100, y - 80) < 16 ? [240, 240, 240] : [30, 30, 30]));
const identGeo = { rotation: 0, flipH: false, flipV: false, crop: null };
const T = RT.transform(W, H, identGeo, false, null, W, H);
function centroid(img) {
  let sx = 0, sy = 0, sw = 0;
  for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) {
    const p = (y * img.width + x) * 4, v = img.data[p] - 30;
    if (v > 0) { sx += x * v; sy += y * v; sw += v; }
  }
  return [sx / sw, sy / sw];
}
function widthOf(img) {
  const c = centroid(img);
  let s = 0, sw = 0;
  for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) {
    const p = (y * img.width + x) * 4, v = img.data[p] - 30;
    if (v > 0) { s += (x - c[0]) * (x - c[0]) * v; sw += v; }
  }
  return Math.sqrt(s / sw);
}
const diff = (a, b) => { let s = 0; for (let i = 0; i < a.data.length; i++) s += Math.abs(a.data[i] - b.data[i]); return s / a.data.length; };
const stroke = (mode, pts, r = 34, s = 1, h = 0.35, f = 50) => ({ id: 's' + Math.random(), mode, pts, r, s, h, f });
const set = (strokes, extra) => C.normalize(Object.assign({ on: true, strength: 100, strokes }, extra || {}));
const run = (img, s, t, opts) => C.apply(img, set(s), t || T, opts || { guide: img.data });

/* ---- settings ---- */
check('defaults inactive, modes listed', !C.active(C.defaults()) && C.MODES.join(',') === 'push,pull,expand,contract,restore');
check('clamps strength/edge', (() => { const s = C.normalize({ strength: 999, edge: -4 }); return s.strength === 100 && s.edge === 0; })());
check('copy shares strokes but not the array', (() => {
  const orig = set([stroke('push', [[10, 10], [60, 10]])]);
  const cp = C.copy(orig); cp.strokes.push(stroke('pull', [[0, 0], [5, 5]]));
  return orig.strokes.length === 1 && cp.strokes.length === 2 && cp.strokes[0] === orig.strokes[0];
})());
check('no strokes returns the input itself', (() => { const im = image(20, 20, () => [9, 9, 9]); return C.apply(im, C.defaults(), T, {}) === im; })());

/* ---- falloff ---- */
check('falloff: centre 1, rim 0, monotone', C.falloff(0, 30, 0.3, 50) === 1 && C.falloff(30, 30, 0.3, 50) === 0 &&
  C.falloff(8, 30, 0.3, 50) > C.falloff(18, 30, 0.3, 50) && C.falloff(18, 30, 0.3, 50) > 0);
check('falloff: hard brush keeps full strength near rim', C.falloff(27, 30, 1, 50) > C.falloff(27, 30, 0, 50));
check('falloff: higher falloff value narrows the ramp', C.falloff(22, 30, 0.2, 90) < C.falloff(22, 30, 0.2, 10));

/* ---- push / pull ---- */
const c0 = centroid(blob);
const pushed = run(blob, [stroke('push', [[70, 80], [130, 80]])]);
check('push moves the bright blob along the drag (+x)', centroid(pushed)[0] > c0[0] + 1.2, centroid(pushed)[0] + ' vs ' + c0[0]);
const pulled = run(blob, [stroke('pull', [[70, 80], [130, 80]])]);
check('pull moves it the other way', centroid(pulled)[0] < c0[0] - 1.2, centroid(pulled)[0]);
const pushedDownSrc = run(blob, [stroke('push', [[100, 50], [100, 110]])]);
check('push follows the drag direction (+y)', centroid(pushedDownSrc)[1] > c0[1] + 1.2, centroid(pushedDownSrc)[1]);

/* ---- expand / contract ---- */
const expanded = run(blob, [stroke('expand', [[100, 80]])]);
check('expand widens the blob', widthOf(expanded) > widthOf(blob) * 1.06, widthOf(expanded) + ' vs ' + widthOf(blob));
check('expand keeps the centre', Math.abs(centroid(expanded)[0] - c0[0]) < 1.5 && Math.abs(centroid(expanded)[1] - c0[1]) < 1.5);
const contracted = run(blob, [stroke('contract', [[100, 80]])]);
check('contract narrows the blob', widthOf(contracted) < widthOf(blob) * 0.94, widthOf(contracted) + ' vs ' + widthOf(blob));

/* ---- locality & limits ---- */
const local = run(blob, [stroke('push', [[70, 80], [130, 80]], 20)]);
check('outside the brush nothing moves', (() => {
  const a = (8 * W + 8) * 4, b = (150 * W + 190) * 4;
  return local.data[a] === blob.data[a] && local.data[(150 * W + 190) * 4 + 1] === blob.data[b + 1];
})());
check('zero-strength stroke changes nothing', diff(run(blob, [stroke('push', [[70, 80], [130, 80]], 34, 0)]), blob) === 0);
const smallBrush = run(blob, [stroke('push', [[70, 80], [130, 80]], 14)]);
const bigBrush = run(blob, [stroke('push', [[70, 80], [130, 80]], 52)]);
const midA = (80 * W + 100) * 4;
check('bigger brush reaches further', Math.abs(bigBrush.data[midA] - blob.data[midA]) >= Math.abs(smallBrush.data[midA] - blob.data[midA]));
const rampX = image(W, H, (x) => { const v = x / W * 255; return [v, v, v]; });
const pushRamp = run(rampX, [stroke('push', [[60, 80], [140, 80]], 30, 1)]);
const shiftAt = (100 - (pushRamp.data[midA] / 255) * W);
check('displacement is capped (shift <= 45% of radius + slack)', shiftAt <= 30 * 0.45 + 2.5, 'shift ' + shiftAt);
const f1 = C.field(set([stroke('push', [[70, 80], [130, 80]], 34, 1)]), T);
let fmax = 0;
for (let i = 0; i < f1.dx.length; i++) fmax = Math.max(fmax, Math.hypot(f1.dx[i], f1.dy[i]));
check('field magnitude never exceeds its cap', fmax <= f1.maxDisp + 1e-6, fmax + ' vs ' + f1.maxDisp);

/* ---- restore ---- */
const pushOnly = run(blob, [stroke('push', [[70, 80], [130, 80]])]);
const restored = run(blob, [stroke('push', [[70, 80], [130, 80]]), stroke('restore', [[70, 80], [130, 80]], 40, 1)]);
check('restore brush brings the original shape back', diff(restored, blob) < diff(pushOnly, blob) * 0.35,
  diff(restored, blob) + ' vs push-only ' + diff(pushOnly, blob));
check('restore alone changes nothing', diff(run(blob, [stroke('restore', [[70, 80], [130, 80]])]), blob) === 0);

/* ---- protections ---- */
const zeroAlpha = new Float32Array(W * H);
check('protect background with empty subject blocks the field',
  diff(C.apply(blob, set([stroke('push', [[70, 80], [130, 80]])], { protectBg: true }), T, { alpha: zeroAlpha, guide: blob.data }), blob) === 0);
const oneAlpha = new Float32Array(W * H).fill(1);
const protSet = set([stroke('push', [[70, 80], [130, 80]])], { protectBg: true });
check('protect background with full subject lets it through',
  diff(C.apply(blob, protSet, T, { alpha: oneAlpha, guide: blob.data }), blob) > 0.05);
const stepGuide = image(W, H, x => { const v = x < 100 ? 0 : 255; return [v, v, v]; });
const e0 = C.apply(rampX, set([stroke('push', [[60, 80], [140, 80]])], { edge: 0 }), T, { guide: stepGuide.data });
const e100 = C.apply(rampX, set([stroke('push', [[60, 80], [140, 80]])], { edge: 100 }), T, { guide: stepGuide.data });
check('edge protection reduces the shift at a strong edge',
  Math.abs(e100.data[midA] - rampX.data[midA]) < Math.abs(e0.data[midA] - rampX.data[midA]),
  e100.data[midA] + ' vs ' + e0.data[midA] + ' (orig ' + rampX.data[midA] + ')');

/* ---- geometry: rotation + crop ride along ---- */
const rotGeo = { rotation: 90, flipH: false, flipV: false, crop: null };
const Tr = RT.transform(W, H, rotGeo, false, null, H, W); // content is 160x200
const blobR = image(H, W, (x, y) => (Math.hypot(x - 80, y - 100) < 16 ? [240, 240, 240] : [30, 30, 30]));
const srcC = Tr.toSource(80, 100);
const srcC2 = Tr.toSource(80 + 30, 100);
const rotPush = C.apply(blobR, set([stroke('push', [srcC, srcC2])]), Tr, { guide: blobR.data });
const rc0 = centroid(blobR), rc1 = centroid(rotPush);
/* the stroke was built from content points (80,100)->(110,100) mapped back
   to original pixels, so in content space the push runs along +x */
check('push in original space moves correctly through rotation',
  rc1[0] - rc0[0] > 1.2 && Math.abs(rc1[1] - rc0[1]) < 1.2,
  [rc0, rc1].join(' '));
const cropGeo = { rotation: 0, flipH: false, flipV: false, crop: { x: 0.25, y: 0.2, w: 0.5, h: 0.6 } };
const Tc = RT.transform(W, H, cropGeo, false, null, 100, 96);
const blobC = image(100, 96, (x, y) => (Math.hypot(x - 50, y - 48) < 14 ? [240, 240, 240] : [30, 30, 30]));
const sc = Tc.toSource(50, 48), sc2 = Tc.toSource(62, 48);
const cropPush = C.apply(blobC, set([stroke('push', [sc, sc2])]), Tc, { guide: blobC.data });
check('push works inside a crop', centroid(cropPush)[0] > centroid(blobC)[0] + 0.8, centroid(cropPush)[0]);

/* ---- combinations & boundaries ---- */
const twoPush = run(blob, [stroke('push', [[70, 80], [130, 80]]), stroke('push', [[70, 80], [130, 80]])]);
check('repeated strokes move at least as far (capped)', centroid(twoPush)[0] >= centroid(pushed)[0] - 0.01,
  centroid(twoPush)[0] + ' vs ' + centroid(pushed)[0]);
check('stroke hanging off the edge does not throw', (() => {
  try { run(blob, [stroke('push', [[-30, 80], [250, 80]], 40)]); return true; } catch (e) { return false; }
})());
check('single-point push (no drag) is a no-op in place', diff(run(blob, [stroke('push', [[100, 80]])]), blob) === 0);
const im2 = image(60, 50, (x, y) => [80 + x, 90, 100]);
const t2 = RT.transform(60, 50, identGeo, false, null, 60, 50);
const snap2 = new Uint8ClampedArray(im2.data);
C.apply(im2, set([stroke('expand', [[30, 25]], 20)]), t2, { guide: im2.data });
check('non-in-place leaves the input alone', diff({ data: im2.data }, { data: snap2 }) === 0);
check('alpha channel preserved', (() => {
  const o = run(blob, [stroke('expand', [[100, 80]])]);
  for (let i = 3; i < o.data.length; i += 4) if (o.data[i] !== 255) return false;
  return true;
})());

console.log(failures ? failures + ' FAILURES' : 'all ' + count + ' contour checks passed');
process.exit(failures ? 1 : 0);
