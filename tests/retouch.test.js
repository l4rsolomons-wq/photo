/* v1.4 tests for the retouching engine: node tests/retouch.test.js */
'use strict';
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const root = path.join(__dirname, '..');
['js/presets.js', 'js/looks.js', 'js/engine.js', 'js/dodgeburn.js', 'js/skin.js', 'js/retouch.js'].forEach(f => {
  vm.runInThisContext(fs.readFileSync(path.join(root, f), 'utf8'), { filename: f });
});
const RT = globalThis.PhotoRetouch, E = globalThis.PhotoEngine;

let failures = 0, count = 0;
function check(name, cond, extra) {
  count++;
  if (!cond) { failures++; console.log('FAIL:', name, extra === undefined ? '' : extra); }
  else console.log('ok:', name);
}
function img(w, h, fn) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const c = fn(x, y), i = (y * w + x) * 4;
    data[i] = c[0]; data[i + 1] = c[1]; data[i + 2] = c[2]; data[i + 3] = 255;
  }
  return { data, width: w, height: h };
}
const clone = m => ({ data: new Uint8ClampedArray(m.data), width: m.width, height: m.height });
const same = (a, b) => a.data.every((v, i) => v === b.data[i]);
const px = (m, x, y, c = 0) => m.data[(y * m.width + x) * 4 + c];
const noGeo = { rotation: 0, flipH: false, flipV: false, crop: null };
const T = (w, h) => RT.transform(w, h, noGeo, false, null, w, h);
const stroke = (pts, r, o) => Object.assign({ pts, r, h: 0.8, s: 1, erase: false }, o);
const textured = (x, y) => { const v = 100 + ((x * 7 + y * 13) % 11) + x * 0.2; return [v, v + 10, v + 20]; };

/* coordinates */
[0, 90, 180, 270].forEach(rotation => [false, true].forEach(flipH => {
  const t = RT.transform(400, 200, { rotation, flipH, flipV: false, crop: { x: .1, y: .2, w: .5, h: .5 } }, false, null, 100, 60);
  const p = t.toSource(...t.toContent(123, 45));
  check(`transform round trip rot ${rotation} flip ${flipH}`, Math.abs(p[0] - 123) < 1e-6 && Math.abs(p[1] - 45) < 1e-6, p);
}));

/* clone stamp */
const base = img(120, 80, (x, y) => x < 40 ? [200, 40, 40] : [40, 40, 200]);
let a = clone(base);
RT.applyOp(a, { t: 'clone', pts: [[80, 40]], r: 10, h: 1, s: 1, dx: -60, dy: 0 }, 0, 0);
check('clone copies the source pixels', px(a, 80, 40) === 200 && px(a, 80, 40, 2) === 40);
check('clone leaves the rest alone', px(a, 100, 40) === 40 && px(a, 80, 65) === 40);
let half = clone(base);
RT.applyOp(half, { t: 'clone', pts: [[80, 40]], r: 10, h: 1, s: .5, dx: -60, dy: 0 }, 0, 0);
check('clone opacity', Math.abs(px(half, 80, 40) - 120) <= 1, px(half, 80, 40));
let outside = clone(base);
RT.applyOp(outside, { t: 'clone', pts: [[80, 40]], r: 10, h: 1, s: 1, dx: 500, dy: 0 }, 0, 0);
check('clone with a source outside the photo changes nothing', same(outside, base));

/* healing */
const clean = img(200, 140, textured), spotted = clone(clean);
for (let y = 64; y < 76; y++) for (let x = 94; x < 106; x++) spotted.data.set([10, 10, 10, 255], (y * 200 + x) * 4);
const healed = clone(spotted);
RT.applyOp(healed, { t: 'heal', pts: [[100, 70]], r: 11, h: .7, s: 1 }, 0, 0);
const err = m => { let s = 0; for (let y = 64; y < 76; y++) for (let x = 94; x < 106; x++) s += Math.abs(px(m, x, y) - px(clean, x, y)); return s / 144; };
check('heal removes a blemish', err(healed) < err(spotted) * .15, [err(spotted), err(healed)]);
check('heal stays local', px(healed, 40, 40) === px(clean, 40, 40) && px(healed, 130, 70) === px(clean, 130, 70));
const weak = clone(spotted);
RT.applyOp(weak, { t: 'heal', pts: [[100, 70]], r: 11, h: .7, s: .3 }, 0, 0);
check('heal strength is respected', err(weak) > err(healed) && err(weak) < err(spotted));
const long = clone(clean);
RT.applyOp(long, { t: 'heal', pts: [[30, 30], [170, 110]], r: 6, h: .5, s: 1 }, 0, 0);
check('healing clean texture along a long stroke keeps it close', long.data.reduce((s, v, i) => s + Math.abs(v - clean.data[i]), 0) / long.data.length < 1);
const b = RT.opBounds({ t: 'heal', pts: [[100, 70]], r: 11 }, 200, 140);
check('op bounds are local and inside the photo', b.write.w < 40 && b.read.x >= 0 && b.read.x + b.read.w <= 200);

/* busy, one-of-a-kind surroundings: blend them, never copy an object in */
const busy = img(240, 200, (x, y) => (Math.abs(x - 162) < 9 && Math.abs(y - 100) < 9) ? [0, 255, 0] : [120 + ((x * 3 + y * 5) % 7), 110, 100]);
for (let y = 0; y < 200; y++) for (let x = 0; x < 120; x++) if ((x * 13 + y * y) % 29 < 6) busy.data.set([230, 40 + (x % 80), y, 255], (y * 240 + x) * 4);
for (let y = 94; y < 106; y++) for (let x = 126; x < 138; x++) busy.data.set([0, 0, 0, 255], (y * 240 + x) * 4);
const fixed = clone(busy);
RT.applyOp(fixed, { t: 'heal', pts: [[132, 100]], r: 12, h: .9, s: 1 }, 0, 0);
let foreign = 0, dark = 0;
for (let y = 94; y < 106; y++) for (let x = 126; x < 138; x++) { if (px(fixed, x, y, 1) > 180 && px(fixed, x, y) < 60) foreign++; if (px(fixed, x, y, 1) < 40) dark++; }
check('heal removes the mark in busy surroundings without copying objects in', foreign === 0 && dark === 0, [foreign, dark]);

/* masks */
const t = T(100, 60);
const paint = stroke([[20, 30], [60, 30]], 8);
let mask = RT.layerMask({ type: 'brush', strokes: [paint] }, t);
check('brush mask covers the stroke only', mask[30 * 100 + 40] === 1 && mask[5 * 100 + 40] === 0);
mask = RT.layerMask({ type: 'brush', strokes: [paint, stroke([[40, 30]], 8, { erase: true })] }, t);
check('erase removes from the mask', mask[30 * 100 + 40] === 0 && mask[30 * 100 + 22] === 1);
mask = RT.layerMask({ type: 'brush', invert: true, strokes: [paint] }, t);
check('invert', mask[30 * 100 + 40] === 0 && mask[5 * 100 + 40] === 1);
const lin = RT.layerMask({ type: 'linear', cx: 50, cy: 30, angle: 0, size: 30, feather: 100 }, t);
check('linear gradient fades smoothly', lin[50] === 1 && lin[59 * 100 + 50] === 0 && Math.abs(lin[30 * 100 + 50] - .5) < .05);
let step = 0; for (let y = 1; y < 60; y++) step = Math.max(step, Math.abs(lin[y * 100 + 50] - lin[(y - 1) * 100 + 50]));
check('gradient has no hard edge', step < .08, step);
const rot = RT.layerMask({ type: 'linear', cx: 50, cy: 30, angle: 90, size: 30, feather: 50 }, t);
check('gradient rotation', rot[30 * 100 + 2] !== rot[30 * 100 + 97]);
const rad = RT.layerMask({ type: 'radial', cx: 50, cy: 30, angle: 0, size: 20, aspect: 1, feather: 50 }, t);
check('radial gradient', rad[30 * 100 + 50] === 1 && rad[0] === 0);

/* local adjustments */
const grey = img(100, 60, textured), original = clone(grey);
const layer = adj => ({ type: 'brush', invert: false, amount: 100, adj, strokes: [stroke([[50, 30]], 15)] });
RT.ADJUSTMENTS.forEach(([key]) => {
  const src = img(100, 60, (x, y) => (x + y) % 6 < 3 ? [60, 90, 110] : [180, 150, 130]);
  const out = RT.applyLocal(src, { ops: [], focus: null, layers: [layer({ [key]: 70 })] }, t, E);
  let changed = 0; for (let y = 20; y < 40; y++) for (let x = 40; x < 60; x++) for (let c = 0; c < 3; c++) changed += px(out, x, y, c) !== px(src, x, y, c);
  check('local ' + key + ' changes only the selection', changed > 0 && px(out, 5, 5) === px(src, 5, 5) && px(out, 95, 55) === px(src, 95, 55));
});
const out = RT.applyLocal(grey, { ops: [], focus: null, layers: [layer({ exposure: 50 })] }, t, E);
check('local edits never modify their input', same(grey, original) && out !== grey);
check('nothing active returns the image itself', RT.applyLocal(grey, RT.empty(), t, E) === grey);
check('an unadjusted selection is inactive', !RT.isActive({ ops: [], focus: null, layers: [layer({})] }));

/* focus and blur */
const stripes = img(160, 100, x => (x % 8 < 4 ? [30, 30, 30] : [220, 220, 220]));
const st = T(160, 100);
const contrast = (m, x, y) => { let lo = 255, hi = 0; for (let i = x; i < x + 8; i++) { lo = Math.min(lo, px(m, i, y)); hi = Math.max(hi, px(m, i, y)); } return hi - lo; };
const focus = o => ({ ops: [], layers: [], focus: Object.assign({ strength: 100, cx: 80, cy: 50, size: 25, aspect: 1, angle: 0, feather: 60, strokes: [] }, o) });
let f = RT.applyLocal(stripes, focus({ type: 'gaussian' }), st, E);
check('gaussian blurs the whole photo', contrast(f, 76, 50) < 100 && contrast(f, 4, 5) < 100);
['radial', 'tilt'].forEach(type => {
  f = RT.applyLocal(stripes, focus({ type }), st, E);
  check(type + ' focus keeps the centre sharp and blurs far away', contrast(f, 76, 50) === 190 && contrast(f, 8, 3) < 100);
});
f = RT.applyLocal(stripes, focus({ type: 'linear' }), st, E);
check('linear focus is sharp on one side only', Math.abs(contrast(f, 76, 3) - contrast(f, 76, 96)) > 60);
check('background blur does nothing before a subject is painted', RT.applyLocal(stripes, focus({ type: 'background' }), st, E) === stripes);
f = RT.applyLocal(stripes, focus({ type: 'background', strokes: [stroke([[80, 50]], 25)] }), st, E);
check('background blur keeps the painted subject sharp', contrast(f, 76, 50) === 190 && contrast(f, 8, 8) < 100);

/* history copies */
const state = { ops: [{ t: 'heal' }], layers: [layer({ exposure: 1 })], focus: focus({ type: 'gaussian' }).focus };
const snap = RT.copy(state), before = JSON.stringify(snap);
state.ops.push({ t: 'clone' }); state.layers[0].adj.exposure = 9; state.layers[0].strokes.push(paint); state.focus.strength = 1; state.focus.strokes.push(paint);
check('history snapshots are independent', JSON.stringify(snap) === before);

console.log(`\n${count - failures}/${count} retouch checks passed`);
process.exit(failures ? 1 : 0);
