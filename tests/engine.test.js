/* Headless engine tests: run with `node tests/engine.test.js`.
   Verifies every preset produces a real, distinct transformation,
   adjustments behave monotonically, and strength 0% = original. */
'use strict';
const fs = require('fs');
const vm = require('vm');
const path = require('path');

const root = path.join(__dirname, '..');
// Evaluate the browser scripts in this realm: a vm sandbox slows global lookups
// (Math, typed arrays) by ~20x, which matters for the Pro Look renderers.
['js/presets.js', 'js/looks.js', 'js/engine.js'].forEach(f => {
  vm.runInThisContext(fs.readFileSync(path.join(root, f), 'utf8'), { filename: f });
});
const ctx = globalThis;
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
check('preset count = 145 (115 from v1.1 + 30 Pro Looks)', PP.PRESETS.length === 145, 'got ' + PP.PRESETS.length);
check('categories = 15', PP.CATEGORIES.length === 15, PP.CATEGORIES.map(c => c.id).join(','));
['watercolor', 'artistic', 'painting', 'illustration'].forEach(id => {
  check('category exists: ' + id, PP.CATEGORIES.some(c => c.id === id));
});
check('watercolor has 10 presets', PP.PRESETS.filter(p => p.category === 'watercolor').length === 10);
check('artistic has 15 presets', PP.PRESETS.filter(p => p.category === 'artistic').length === 15);
const idSet = new Set(PP.PRESETS.map(p => p.id));
check('no duplicate preset ids', idSet.size === PP.PRESETS.length);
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

/* ---- v1.1 artistic fx ---- */
{
  // palette gradient-mapping: mid-luminance maps to the middle stop colour
  const pal = E.stageFx(cloneImg(src), { palette: [[0, 0, 0], [255, 0, 0], [255, 255, 255]], paletteAmt: 1 }, 1, {});
  const mi = (36 * 96 + 48) * 4;
  check('palette maps midtone to red stop', pal.data[mi] > 200 && pal.data[mi + 1] < 90 && pal.data[mi + 2] < 90,
    [pal.data[mi], pal.data[mi + 1], pal.data[mi + 2]].join(','));
  const pop = outputs.get('pop-art');
  check('pop-art preset uses palette (saturated)', meanAbsDiff(src, pop) > 12);
}
{
  // crosshatch: darkens shadow areas with a woven line pattern (high local variance)
  const hatch = E.stageFx(cloneImg(src), { mono: 1, hatch: 1 }, 1, {});
  let darkPx = 0, tot = 0;
  for (let i = 0; i < hatch.data.length; i += 4) { if (hatch.data[i] < 70) darkPx++; tot++; }
  check('crosshatch lays ink in shadows', darkPx / tot > 0.08, (darkPx / tot).toFixed(2));
  const plain = E.stageFx(cloneImg(src), { mono: 1 }, 1, {});
  check('crosshatch darker than plain mono', mean(hatch.data) < mean(plain.data) - 3);
}
{
  // watercolor blotch: uneven pooling changes local brightness non-uniformly
  const bl = E.stageFx(cloneImg(src), { blotch: 1 }, 1, {});
  check('blotch alters pixels', meanAbsDiff(src, bl) > 2);
  const wc = outputs.get('classic-watercolor');
  check('classic watercolor active', meanAbsDiff(src, wc) > 2);
}
{
  // light leak warms the leak corner much more than the opposite corner
  const lk = E.stageFx(cloneImg(src), { lightLeak: 1, leakColor: [255, 170, 90], leakPos: [0.12, 0.08] }, 1, {});
  const near = (2 * 96 + 2) * 4, far = (69 * 96 + 93) * 4;
  const nearGain = (lk.data[near] - src.data[near]) + (lk.data[near + 1] - src.data[near + 1]);
  const farGain = Math.abs(lk.data[far] - src.data[far]) + Math.abs(lk.data[far + 1] - src.data[far + 1]);
  check('light leak brightens its corner', nearGain > 40 && nearGain > farGain * 2, nearGain + '/' + farGain);
}
{
  // charcoal paper is darker than pencil paper; ink lines are crisp (less soft)
  const charcoal = outputs.get('charcoal-drawing');
  const pencil = outputs.get('pencil-sketch-art');
  check('charcoal paper darker than pencil paper', mean(charcoal.data) < mean(pencil.data),
    mean(charcoal.data).toFixed(1) + ' vs ' + mean(pencil.data).toFixed(1));
  const ink = outputs.get('ink-drawing');
  check('ink drawing high contrast bright paper', mean(ink.data) > 130);
}
{
  // new presets are mutually distinct (spot pairs)
  check('vibrant vs pastel watercolor distinct', meanAbsDiff(outputs.get('vibrant-watercolor'), outputs.get('pastel-watercolor')) > 4);
  check('cel shading vs clean vector distinct', meanAbsDiff(outputs.get('cel-shading'), outputs.get('clean-vector-illustration')) > 2);
  check('dream art vs soft fantasy distinct', meanAbsDiff(outputs.get('dream-art'), outputs.get('soft-fantasy')) > 2);
  check('duotone-art differs from navy duotone', meanAbsDiff(outputs.get('duotone-art'), outputs.get('duotone')) > 6);
}

/* ---- v1.2 Pro Looks ---- */
{
  const pro = PP.PRESETS.filter(p => p.category.startsWith('pro-'));
  ['cinematic', 'portrait', 'film', 'aesthetic', 'artistic'].forEach(c => {
    check('pro-' + c + ' has 6 looks', pro.filter(p => p.category === 'pro-' + c).length === 6);
  });
  check('every pro preset is a look recipe', pro.every(p => p.fx.look && Object.keys(p.params).length === 0));
  check('pro ids do not shadow v1.1 ids', pro.every(p => p.id.startsWith('pro-')) && PP.PRESETS.slice(0, 115).every(p => !p.id.startsWith('pro-')));

  const photo = makeImage(240, 160);
  const before = new Uint8ClampedArray(photo.data);
  const full = new Map();
  pro.forEach(p => {
    const a = E.render(photo, p, 100, E.defaultParams(), {});
    full.set(p.id, a);
    check('pro deterministic: ' + p.id, meanAbsDiff(a, E.render(photo, p, 100, E.defaultParams(), {})) === 0);
    check('pro strength 0% = original: ' + p.id, meanAbsDiff(photo, E.render(photo, p, 0, E.defaultParams(), {})) === 0);
  });
  check('looks never mutate the source pixels', before.every((v, i) => v === photo.data[i]));
  let closest = Infinity, pair = '';
  for (let i = 0; i < pro.length; i++) for (let j = i + 1; j < pro.length; j++) {
    const d = meanAbsDiff(full.get(pro[i].id), full.get(pro[j].id));
    if (d < closest) { closest = d; pair = pro[i].id + ' / ' + pro[j].id; }
  }
  check('all 30 looks mutually distinct', closest > 3, closest.toFixed(2) + ' ' + pair);

  // strength is a true blend, and the cached full-strength render is reused safely
  const p = PP.get('pro-neon-nights');
  const cache = {};
  const half = E.stageFx(photo, p.fx, 0.5, {}, { smoothCache: cache, smoothKey: 'k' });
  const cached = E.stageFx(photo, p.fx, 1, {}, { smoothCache: cache, smoothKey: 'k' });
  check('look cache matches uncached render', meanAbsDiff(cached, E.stageFx(photo, p.fx, 1, {})) === 0);
  check('50% strength sits midway', Math.abs(meanAbsDiff(photo, half) - meanAbsDiff(photo, cached) / 2) < 0.6);
  const other = E.stageFx(photo, PP.get('pro-golden-epic').fx, 1, {}, { smoothCache: cache, smoothKey: 'k' });
  check('look cache keyed by recipe', meanAbsDiff(cached, other) > 3);

  // preview and export must look alike: compare tonal blocks of the same
  // picture rendered at two sizes (grain and single strokes average out)
  function blocks(img, n) {
    const sum = new Float64Array(n * n * 3), count = new Float64Array(n * n);
    for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) {
      const k = Math.floor(y * n / img.height) * n + Math.floor(x * n / img.width);
      for (let c = 0; c < 3; c++) sum[k * 3 + c] += img.data[(y * img.width + x) * 4 + c];
      count[k]++;
    }
    return sum.map((v, i) => v / count[Math.floor(i / 3)]);
  }
  // same scene at any size (makeImage above is defined in pixels, not proportions)
  function scene(w, h) {
    const data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4, u = x / w, v = y / h;
      data[i] = 255 * u; data[i + 1] = 255 * v; data[i + 2] = 128 + 100 * Math.sin(u * 9) * Math.cos(v * 6);
      if ((u - 0.3) ** 2 + (v - 0.4) ** 2 < 0.02) data[i] = data[i + 1] = data[i + 2] = 30;
      data[i + 3] = 255;
    }
    return { data, width: w, height: h };
  }
  const preview = scene(900, 600), exported = scene(1800, 1200);
  pro.forEach(q => {
    const A = blocks(E.render(preview, q, 100, E.defaultParams(), {}), 48);
    const B = blocks(E.render(exported, q, 100, E.defaultParams(), {}), 48);
    const d = A.reduce((t, v, i) => t + Math.abs(v - B[i]), 0) / A.length;
    check('pro preview matches export: ' + q.id, d < 3, d.toFixed(2));
  });

  // tiny and extreme-aspect images must not produce holes or crashes
  [[1, 1], [3, 2], [400, 8], [8, 400]].forEach(([w, h]) => {
    const tiny = makeImage(Math.max(w, 70), Math.max(h, 60));
    const img = { data: tiny.data.slice(0, w * h * 4), width: w, height: h };
    let ok = true;
    pro.forEach(q => {
      try {
        const o = E.render(img, q, 100, E.defaultParams(), {});
        for (let i = 3; i < o.data.length; i += 4) if (o.data[i] !== 255) ok = false;
      } catch (e) { ok = false; console.log(q.id, e.message); }
    });
    check('pro looks handle ' + w + 'x' + h, ok);
  });

  // fine ramps stay monotone through the grading curve helper
  const curve = ctx.PhotoLooks.curveTable([[0, 0], [64, 40], [128, 124], [255, 252]]);
  let mono = true;
  for (let v = 1; v < 256; v++) if (curve(v) < curve(v - 1)) mono = false;
  check('tone curve is monotone', mono);
  check('skin test: skin tones yes, sky/foliage no',
    [[224, 172, 140], [141, 85, 60], [255, 205, 180]].every(c => ctx.PhotoLooks.skinLikelihood(...c) > 0.5) &&
    [[90, 150, 230], [60, 130, 60], [128, 128, 128]].every(c => ctx.PhotoLooks.skinLikelihood(...c) < 0.1));
}

/* ---- render worker ---- */
{
  const wctx = { console, Math, JSON, Float32Array, Uint8ClampedArray, Uint8Array };
  wctx.window = wctx; wctx.globalThis = wctx;
  vm.createContext(wctx);
  ['js/presets.js', 'js/looks.js', 'js/engine.js', 'js/worker.js'].forEach(f => {
    vm.runInContext(fs.readFileSync(path.join(root, f), 'utf8'), wctx, { filename: f });
  });
  let reply = null;
  wctx.postMessage = m => { reply = m; };
  // worker.js assigned globalThis.onmessage at load — but our postMessage stub was
  // installed after load; handle() reads globalThis.postMessage at call time, so fine.
  wctx.onmessage({ data: {
    token: 7, data: new Uint8ClampedArray(src.data), width: src.width, height: src.height,
    strength: 100, manual: wctx.PhotoEngine.defaultParams(),
    preset: wctx.PhotoPresets.get('oil-painting'), fxOverrides: {}, smoothKey: 'test'
  }});
  check('worker replies with token', !!reply && reply.token === 7);
  check('worker result dims', !!reply && reply.width === src.width && reply.height === src.height);
  check('worker result is transformed', !!reply && meanAbsDiff(src, { data: new Uint8ClampedArray(reply.data) }) > 1.5);
}

/* ---- service worker static audit ---- */
{
  const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
  check('sw cache version v23', /prism-v23/.test(sw));
  check('sw precaches app shell', ['./', './index.html', './css/styles.css', './js/engine.js', './js/looks.js', './js/enhance.js', './js/resize.js', './js/studio.js', './js/presets.js', './js/worker.js', './manifest.webmanifest'].every(a => sw.includes("'" + a + "'")));
  check('sw handles SKIP_WAITING', sw.includes('SKIP_WAITING'));
  const installBlock = sw.split('message')[0];
  check('sw does not auto-skip waiting on install (session-safe)', !/install[\s\S]*skipWaiting\(\)/.test(installBlock.split("addEventListener('install'")[1] || ''));
  check('sw never proxies cross-origin', sw.includes('url.origin !== self.location.origin'));
}

// large-ish image smoke (performance sanity, 800x533 like the sample)
{
  const big = makeImage(800, 533);
  const t0 = Date.now();
  E.render(big, PP.get('oil-painting'), 100, E.defaultParams(), {});
  const dt = Date.now() - t0;
  check('oil painting 800x533 renders (' + dt + 'ms)', dt < 8000);
}

// no-op fast paths: untouched input comes straight back (identity), work still copies
{
  const img = makeImage(24, 16);
  check('stageFx empty fx returns input untouched', E.stageFx(img, {}, 1, {}) === img);
  check('stageAdjust zero params returns input untouched', E.stageAdjust(img, E.defaultParams()) === img);
  check('stageAdjust with work still copies', E.stageAdjust(img, Object.assign(E.defaultParams(), { exposure: 20 })) !== img);
  check('stageFx with work still copies', E.stageFx(img, { mono: 50 }, 1, {}) !== img);
  // light-leak-only fx (a stage some presets use alone) must not be skipped
  check('stageFx lightLeak-only still runs', E.stageFx(img, { lightLeak: 80 }, 1, {}) !== img);
}

console.log(failures === 0 ? '\nALL TESTS PASSED' : '\n' + failures + ' FAILURES');
process.exit(failures ? 1 : 0);
