/* Headless engine tests: run with `node tests/engine.test.js`.
   Verifies every preset produces a real, distinct transformation,
   adjustments behave monotonically, and strength 0% = original. */
'use strict';
const fs = require('fs');
const vm = require('vm');
const path = require('path');

const root = path.join(__dirname, '..');
const ctx = { console, Math, JSON, Float32Array, Uint8ClampedArray, Uint8Array };
ctx.window = ctx; ctx.globalThis = ctx;
vm.createContext(ctx);
['js/presets.js', 'js/engine.js'].forEach(f => {
  vm.runInContext(fs.readFileSync(path.join(root, f), 'utf8'), ctx, { filename: f });
});
const E = ctx.PhotoEngine;
const PP = ctx.PhotoPresets;

let failures = 0;
function check(name, cond, extra) {
  if (!cond) { failures++; console.log('FAIL:', name, extra || ''); }
  else console.log('ok:', name);
}

// synthetic test image: colourful gradient + shapes
function makeImage(w, h) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    data[i] = Math.round(255 * x / w);
    data[i + 1] = Math.round(255 * y / h);
    data[i + 2] = 128 + Math.round(100 * Math.sin(x * 0.08) * Math.cos(y * 0.06));
    data[i + 3] = 255;
  }
  // dark square + white square for edges
  for (let y = 10; y < 30; y++) for (let x = 10; x < 30; x++) {
    const i = (y * w + x) * 4; data[i] = data[i + 1] = data[i + 2] = 20;
  }
  for (let y = 40; y < 58; y++) for (let x = 50; x < 68; x++) {
    const i = (y * w + x) * 4; data[i] = data[i + 1] = data[i + 2] = 240;
  }
  return { data, width: w, height: h };
}
function cloneImg(img) { return { data: new Uint8ClampedArray(img.data), width: img.width, height: img.height }; }
function meanAbsDiff(a, b) {
  let s = 0, n = 0;
  for (let i = 0; i < a.data.length; i += 4) { s += Math.abs(a.data[i] - b.data[i]) + Math.abs(a.data[i + 1] - b.data[i + 1]) + Math.abs(a.data[i + 2] - b.data[i + 2]); n += 3; }
  return s / n;
}
function mean(data) { let s = 0, n = 0; for (let i = 0; i < data.length; i += 4) { s += data[i] + data[i + 1] + data[i + 2]; n += 3; } return s / n; }

const src = makeImage(96, 72);
check('preset count >= 77', PP.PRESETS.length >= 77, 'got ' + PP.PRESETS.length);
check('categories = 8', PP.CATEGORIES.length === 8);
const catIds = new Set(PP.CATEGORIES.map(c => c.id));
PP.PRESETS.forEach(p => check('valid category: ' + p.id, catIds.has(p.category)));

// identity at strength 0 and with None preset
const id0 = E.render(src, PP.get('modern-illustration'), 0, E.defaultParams(), {});
check('strength 0% = original', meanAbsDiff(src, id0) < 0.01, 'diff=' + meanAbsDiff(src, id0));
const idN = E.render(src, PP.NONE, 100, E.defaultParams(), {});
check('None preset = original', meanAbsDiff(src, idN) < 0.01);

// every preset transforms the image meaningfully
const outputs = new Map();
for (const p of PP.PRESETS) {
  const out = E.render(src, p, 100, E.defaultParams(), {});
  const diff = meanAbsDiff(src, out);
  check('preset active: ' + p.id, diff > 1.5, 'diff=' + diff.toFixed(2));
  check('preset size kept: ' + p.id, out.width === src.width && out.height === src.height);
  let alphaOk = true;
  for (let i = 3; i < out.data.length; i += 4) if (out.data[i] !== 255) { alphaOk = false; break; }
  check('alpha preserved: ' + p.id, alphaOk);
  outputs.set(p.id, out);
}

// presets are visually distinct from one another (sample a few pairs)
const ids = PP.PRESETS.map(p => p.id);
let distinct = 0, pairs = 0;
for (let i = 0; i < ids.length - 1; i += 7) {
  pairs++;
  if (meanAbsDiff(outputs.get(ids[i]), outputs.get(ids[i + 1])) > 2) distinct++;
}
check('presets mutually distinct', distinct >= pairs - 1, distinct + '/' + pairs);

// mono presets really are greyscale
for (const id of ['classic-bw', 'high-contrast-bw', 'film-noir-bw']) {
  const out = outputs.get(id);
  let maxDiff = 0;
  for (let i = 0; i < out.data.length; i += 4) {
    maxDiff = Math.max(maxDiff, Math.abs(out.data[i] - out.data[i + 1]), Math.abs(out.data[i + 1] - out.data[i + 2]));
  }
  check('mono greyscale: ' + id, maxDiff <= 1, 'maxDiff=' + maxDiff);
}

// posterize limits distinct channel values (checked at the fx stage,
// before the preset's own saturation/contrast/edge finishing is applied)
{
  const out = E.stageFx(cloneImg(src), { posterize: 4 }, 1, {});
  const vals = new Set();
  for (let i = 0; i < out.data.length; i += 4) { vals.add(out.data[i]); vals.add(out.data[i + 1]); vals.add(out.data[i + 2]); }
  check('posterize quantises', vals.size <= 12, 'distinct=' + vals.size);
}

// halftone creates paper-white + dark dots (bimodal)
{
  const out = outputs.get('halftone-effect');
  let dark = 0, light = 0, n = 0;
  for (let i = 0; i < out.data.length; i += 4) { const l = (out.data[i] + out.data[i + 1] + out.data[i + 2]) / 3; if (l < 80) dark++; if (l > 200) light++; n++; }
  check('halftone has dark dots + paper', dark / n > 0.05 && light / n > 0.05, (dark / n).toFixed(2) + '/' + (light / n).toFixed(2));
}

// adjustments direction checks
const base = mean(src.data);
function withManual(m) { return E.stageAdjust(cloneImg(src), Object.assign(E.defaultParams(), m)); }
check('brightness +50 brightens', mean(withManual({ brightness: 50 }).data) > base + 10);
check('brightness -50 darkens', mean(withManual({ brightness: -50 }).data) < base - 10);
check('exposure +60 brightens', mean(withManual({ exposure: 60 }).data) > base + 10);
check('temperature + warms (R up, B down)', (() => { const o = withManual({ temperature: 60 }); let rd = 0, bd = 0; for (let i = 0; i < o.data.length; i += 4) { rd += o.data[i] - src.data[i]; bd += o.data[i + 2] - src.data[i + 2]; } return rd > 0 && bd < 0; })());
check('saturation -100 desaturates', (() => { const o = withManual({ saturation: -100 }); let d = 0; for (let i = 0; i < o.data.length; i += 4) d = Math.max(d, Math.abs(o.data[i] - o.data[i + 1])); return d <= 1; })());
check('contrast +40 increases spread', (() => {
  function spread(d) { let m = mean(d), s = 0, n = 0; for (let i = 0; i < d.length; i += 4) { s += (d[i] - m) ** 2; n++; } return Math.sqrt(s / n); }
  return spread(withManual({ contrast: 40 }).data) > spread(withManual({}).data);
})());
check('blur smooths (hard edge softens)', (() => {
  // measure the step at the black square's left border (x=9 -> x=10, y=15)
  function step(d) { const a = (15 * 96 + 9) * 4, b = (15 * 96 + 10) * 4; return Math.abs(d[b] - d[a]); }
  const blurred = withManual({ blur: 80 }).data;
  return step(src.data) > 0 && step(blurred) < step(src.data) * 0.6;
})());
check('vignette darkens corners', (() => {
  const o = withManual({ vignette: 90 });
  const cIdx = (2 * 96 + 2) * 4, mIdx = (36 * 96 + 48) * 4;
  const corner = (o.data[cIdx] + o.data[cIdx + 1] + o.data[cIdx + 2]) / 3;
  const cornerSrc = (src.data[cIdx] + src.data[cIdx + 1] + src.data[cIdx + 2]) / 3;
  const mid = (o.data[mIdx] + o.data[mIdx + 1] + o.data[mIdx + 2]) / 3;
  return corner < cornerSrc * 0.7 && Math.abs(mid - (src.data[mIdx] + src.data[mIdx + 1] + src.data[mIdx + 2]) / 3) < 4;
})());
check('sharpness amplifies edges', (() => {
  function edgeScore(d) { let s = 0; for (let i = 0; i < d.length - 4; i += 4) s += Math.abs(d[i] - d[i + 4]); return s / (d.length / 4); }
  return edgeScore(withManual({ sharpness: 80 }).data) > edgeScore(withManual({}).data);
})());
check('grain adds variance', (() => {
  const o = withManual({ grain: 90 });
  let d = 0; for (let i = 0; i < o.data.length; i += 4) d += Math.abs(o.data[i] - src.data[i]);
  return d / (o.data.length / 4) > 3;
})());
check('hue shift rotates colour', meanAbsDiff(src, withManual({ hue: 50 })) > 8);
check('grain is deterministic', meanAbsDiff(withManual({ grain: 70 }), withManual({ grain: 70 })) === 0);

// fx overrides work through render()
const ov = E.render(src, PP.NONE, 100, E.defaultParams(), { mono: 100 });
let ovMax = 0; for (let i = 0; i < ov.data.length; i += 4) ovMax = Math.max(ovMax, Math.abs(ov.data[i] - ov.data[i + 1]));
check('fx override mono', ovMax <= 1);
const sk = E.render(src, PP.NONE, 100, E.defaultParams(), { sketch: 100 });
check('fx override sketch lightens', mean(sk.data) > base);

// buildParams merging
const bp = E.buildParams(PP.get('vibrant-colours'), 0.5, { contrast: 10 }, { glow: 40 });
check('buildParams strength blend', bp.saturation === 22.5 && bp.contrast === 16 && bp.glow === 40, JSON.stringify([bp.saturation, bp.contrast, bp.glow]));

// duotone maps into gradient range
{
  const out = outputs.get('duotone');
  let ok = true;
  for (let i = 0; i < out.data.length; i += 4) {
    // navy dark -> cream light: R never exceeds ~242, B >= R-ish ordering generally high at bright end; just check channel ranges sane
    if (out.data[i] > 250 || out.data[i + 2] < 10) { ok = false; break; }
  }
  check('duotone range sane', ok);
}

// sketch output is mostly bright paper
check('sketch is bright paper', mean(outputs.get('sketch-effect').data) > 150, 'mean=' + mean(outputs.get('sketch-effect').data).toFixed(1));

// large-ish image smoke (performance sanity, 800x533 like the sample)
{
  const big = makeImage(800, 533);
  const t0 = Date.now();
  E.render(big, PP.get('oil-painting'), 100, E.defaultParams(), {});
  const dt = Date.now() - t0;
  check('oil painting 800x533 renders (' + dt + 'ms)', dt < 8000);
}

console.log(failures === 0 ? '\nALL TESTS PASSED' : '\n' + failures + ' FAILURES');
process.exit(failures ? 1 : 0);
