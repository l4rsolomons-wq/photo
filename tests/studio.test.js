/* v1.3 tests for the enhancement and resize modules: node tests/studio.test.js */
'use strict';
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const root = path.join(__dirname, '..');
['js/presets.js', 'js/looks.js', 'js/engine.js', 'js/enhance.js', 'js/resize.js'].forEach(f => {
  vm.runInThisContext(fs.readFileSync(path.join(root, f), 'utf8'), { filename: f });
});
const En = globalThis.PhotoEnhance, R = globalThis.PhotoResize, E = globalThis.PhotoEngine, PP = globalThis.PhotoPresets;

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
    data[i] = c[0]; data[i + 1] = c[1]; data[i + 2] = c[2]; data[i + 3] = c[3] === undefined ? 255 : c[3];
  }
  return { data, width: w, height: h };
}
let seed = 7;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const same = (a, b) => a.width === b.width && a.height === b.height && a.data.every((v, i) => v === b.data[i]);
const luma = (d, i) => 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
const meanLuma = m => { let s = 0; for (let i = 0; i < m.data.length; i += 4) s += luma(m.data, i); return s / (m.width * m.height); };
const meanChroma = m => { let s = 0; for (let i = 0; i < m.data.length; i += 4) s += Math.max(m.data[i], m.data[i + 1], m.data[i + 2]) - Math.min(m.data[i], m.data[i + 1], m.data[i + 2]); return s / (m.width * m.height); };
const gradientEnergy = m => { let s = 0; for (let y = 0; y < m.height; y++) for (let x = 1; x < m.width; x++) { const i = (y * m.width + x) * 4; s += Math.abs(luma(m.data, i) - luma(m.data, i - 4)); } return s; };
const clipped = m => { let n = 0; for (let i = 0; i < m.data.length; i += 4) for (let c = 0; c < 3; c++) if (m.data[i + c] === 0 || m.data[i + c] === 255) n++; return n / (m.width * m.height * 3); };
const run = (src, values, extra) => {
  const state = En.defaults();
  Object.assign(state.values, values);
  Object.assign(state, extra);
  return En.apply(src, En.resolve(En.analyze(src), state));
};

const scene = img(96, 64, (x, y) => [40 + x * 1.8 + (y % 8), 50 + y * 2.5, 90 + ((x >> 3) % 2) * 60]);
const dark = img(96, 64, (x, y) => { const v = 12 + x * 0.6 + y * 0.3; return [v * 1.1, v, v * 0.85]; });
const copy = new Uint8ClampedArray(scene.data);

/* ---- enhancement ---- */
check('no settings = exact copy', same(run(scene, {}), scene));
check('returns a new buffer', run(scene, {}).data !== scene.data);
for (const p of En.PROFILES) {
  const state = En.fromProfile(p.id);
  const out = En.apply(scene, En.resolve(En.analyze(scene), state));
  check('profile ' + p.id + ' transforms the image', !same(out, scene));
  state.strength = 0;
  check('profile ' + p.id + ' at 0% = original', same(En.apply(scene, En.resolve(En.analyze(scene), state)), scene));
}
for (const key of En.KEYS) {
  check('slider ' + key + ' at 0% strength = original', same(run(scene, { [key]: 80 }, { strength: 0 }), scene));
}
for (const [key, , lo, hi] of En.DEFS) {
  for (const v of [lo, hi]) {
    if (!v) continue;
    const p = Object.assign(En.resolve(En.analyze(scene), En.defaults()), { [key]: v });
    const out = En.apply(scene, p);
    check(key + ' ' + v + ' changes pixels, keeps alpha', (!same(out, scene) || key === 'noiseReduction') && out.data.every((a, i) => i % 4 !== 3 || a === 255));
  }
}
for (const key of ['exposure', 'brightness']) {
  const means = [-100, -50, -20, 0, 20, 50, 100].map(v => meanLuma(run(scene, { [key]: v })));
  check(key + ' is monotonic', means.every((m, i) => !i || m > means[i - 1]), means.map(m => m.toFixed(1)).join());
}
for (const key of ['shadows', 'highlights', 'whites', 'blacks']) {
  const means = [-100, -40, 0, 40, 100].map(v => meanLuma(run(scene, { [key]: v })));
  check(key + ' is non-decreasing', means.every((m, i) => !i || m >= means[i - 1] - 0.05), means.map(m => m.toFixed(1)).join());
}
check('contrast widens tones', (() => { const sd = m => { const mu = meanLuma(m); let s = 0; for (let i = 0; i < m.data.length; i += 4) s += (luma(m.data, i) - mu) ** 2; return s; }; return sd(run(scene, { contrast: 60 })) > sd(scene) && sd(run(scene, { contrast: -60 })) < sd(scene); })());
check('sharpness increases edge energy', gradientEnergy(run(scene, { sharpness: 70 })) > gradientEnergy(scene) * 1.03);
check('clarity increases local contrast', gradientEnergy(run(scene, { clarity: 70 })) > gradientEnergy(scene) * 1.02);
check('saturation up / down', meanChroma(run(scene, { saturation: 40 })) > meanChroma(scene) && meanChroma(run(scene, { saturation: -100 })) < 3);
check('vibrance raises muted colour', meanChroma(run(dark, { vibrance: 70 })) > meanChroma(dark));
check('temperature warms and cools', (() => { const rb = m => { let s = 0; for (let i = 0; i < m.data.length; i += 4) s += m.data[i] - m.data[i + 2]; return s; }; return rb(run(scene, { temperature: 50 })) > rb(scene) && rb(run(scene, { temperature: -50 })) < rb(scene); })());
const cast = img(64, 64, x => [100 + x, 90 + x, 76 + x]);
check('white balance reduces a colour cast', meanChroma(run(cast, { whiteBalance: 100 })) < meanChroma(cast) * 0.6, meanChroma(run(cast, { whiteBalance: 100 })));

const noisy = img(96, 96, x => { const b = x < 48 ? 70 : 180, n = (rnd() - 0.5) * 36; return [b + n + (rnd() - 0.5) * 20, b + n, b + n + (rnd() - 0.5) * 20]; });
const noiseOf = m => { let s = 0, n = 0; for (let y = 0; y < 96; y++) for (let x = 4; x < 40; x++) { const d = luma(m.data, (y * 96 + x) * 4) - 70; s += d * d; n++; } return Math.sqrt(s / n); };
const nr = run(noisy, { noiseReduction: 70 });
check('noise reduction lowers measured noise', noiseOf(nr) < noiseOf(noisy) * 0.6, noiseOf(noisy).toFixed(1) + ' -> ' + noiseOf(nr).toFixed(1));
const edge = m => { let s = 0; for (let y = 0; y < 96; y++) s += luma(m.data, (y * 96 + 51) * 4) - luma(m.data, (y * 96 + 44) * 4); return s / 96; };
check('noise reduction keeps the strong edge', edge(nr) > edge(noisy) * 0.85, edge(nr).toFixed(1));

/* auto enhance behaviour */
const autoDark = En.apply(dark, En.resolve(En.analyze(dark), En.fromProfile('auto')));
check('auto brightens an underexposed photo', meanLuma(autoDark) > meanLuma(dark) * 1.3, meanLuma(dark).toFixed(0) + ' -> ' + meanLuma(autoDark).toFixed(0));
check('auto does not clip it', clipped(autoDark) < 0.01, clipped(autoDark));
const good = img(96, 64, (x, y) => [20 + x * 2.3, 30 + x * 2.1 + y * 0.4, 40 + x * 1.9]);
const autoGood = En.apply(good, En.resolve(En.analyze(good), En.fromProfile('auto')));
check('auto leaves a well exposed photo close', Math.abs(meanLuma(autoGood) - meanLuma(good)) < 18, (meanLuma(autoGood) - meanLuma(good)).toFixed(1));
const vivid = img(64, 64, x => [230, 40 + x, 30]);
check('auto does not oversaturate vivid colour', meanChroma(En.apply(vivid, En.resolve(En.analyze(vivid), En.fromProfile('auto')))) <= meanChroma(vivid) * 1.06);
const skin = img(64, 64, x => [185 + x * 0.3, 135 + x * 0.3, 110 + x * 0.3]);
const skinOut = En.apply(skin, En.resolve(En.analyze(skin), En.fromProfile('auto')));
const hueRG = m => m.data[0] / m.data[1];
check('auto keeps skin natural', Math.abs(hueRG(skinOut) - hueRG(skin)) < 0.12, hueRG(skin).toFixed(2) + ' -> ' + hueRG(skinOut).toFixed(2));
let finite = true;
for (const probe of [img(5, 4, () => [0, 0, 0]), img(5, 4, () => [255, 255, 255]), img(1, 1, () => [128, 0, 255]), img(8, 8, () => [0, 0, 0, 0])]) {
  const a = En.analyze(probe);
  for (const p of En.PROFILES) {
    const params = En.resolve(a, En.fromProfile(p.id));
    if (!En.KEYS.every(k => Number.isFinite(params[k])) || !params.gains.every(Number.isFinite)) finite = false;
    En.apply(probe, params);
  }
  if (!Object.values(a).flat().every(Number.isFinite)) finite = false;
}
check('no NaN from degenerate images', finite);
const nanProbe = img(6, 6, () => [0, 0, 0]);
check('black stays black under tone sliders', meanLuma(run(nanProbe, { exposure: 100, contrast: 50, sharpness: 100, clarity: 100 })) === 0);

/* stacking */
const enhanced = En.apply(scene, En.resolve(En.analyze(scene), En.fromProfile('bright')));
const preset = PP.get('sepia-classic');
const a = E.render(scene, preset, 100, E.defaultParams(), {});
const b = E.render(enhanced, preset, 100, E.defaultParams(), {});
check('enhancement stacks with a preset', !same(a, b) && !same(b, enhanced));
check('enhancement is deterministic', same(enhanced, En.apply(scene, En.resolve(En.analyze(scene), En.fromProfile('bright')))));
check('source pixels untouched', scene.data.every((v, i) => v === copy[i]));

/* ---- resize ---- */
const expected = {
  'wa-profile': [640, 640], 'wa-profile-hd': [1080, 1080], 'wa-group': [640, 640], 'wa-wallpaper': [720, 1280],
  'wa-wallpaper-hd': [1080, 1920], 'wa-status': [1080, 1920], 'wa-share': [1600, 1600], 'ig-square': [1080, 1080],
  'ig-portrait': [1080, 1350], 'ig-story': [1080, 1920], 'fb-cover': [851, 315], 'wall-hd': [1280, 720],
  'wall-fhd': [1920, 1080], 'wall-qhd': [2560, 1440], 'wall-4k': [3840, 2160], 'gen-640': [640, 480],
  'gen-800': [800, 600], 'gen-1024': [1024, 768], 'gen-1280': [1280, 720], 'gen-1920': [1920, 1080]
};
check('all size presets present', R.PRESETS.length === Object.keys(expected).length);
for (const [id, [w, h]] of Object.entries(expected)) {
  const p = R.preset(id);
  const lay = R.layout(4000, 3000, { width: p.w, height: p.h, mode: p.mode, noUpscale: p.noUpscale });
  if (p.mode === 'cover') {
    check(id + ' output ' + w + '×' + h, lay.outW === w && lay.outH === h, lay.outW + 'x' + lay.outH);
    check(id + ' no distortion', Math.abs((lay.dw / lay.sw) / (lay.dh / lay.sh) - 1) < 0.002);
  } else {
    check(id + ' fits in ' + w + '×' + h + ' keeping ratio', lay.outW === 1600 && lay.outH === 1200);
  }
}
check('sharing image never enlarges', (() => { const l = R.layout(500, 300, { width: 1600, height: 1600, mode: 'contain', noUpscale: true }); return l.outW === 500 && l.outH === 300; })());
let l = R.layout(4000, 3000, { width: 1080, height: 1080, mode: 'cover', px: 0 });
check('crop-to-fill left edge', l.sx === 0 && l.sw === 3000 && l.sh === 3000);
l = R.layout(4000, 3000, { width: 1080, height: 1080, mode: 'cover', px: 100 });
check('crop-to-fill right edge', l.sx === 1000);
l = R.layout(800, 600, { width: 1080, height: 1080, mode: 'crop' });
check('crop-to-fit never enlarges', l.outW === 600 && l.outH === 600 && l.dw === l.sw);
l = R.layout(4000, 3000, { width: 1000, height: 1000, mode: 'pad' });
check('fit without cropping keeps all', l.sw === 4000 && l.sh === 3000 && l.dw === 1000 && l.dh === 750 && l.dy === 125 && l.outH === 1000);
l = R.layout(4000, 3000, { width: 1000, height: 1000, mode: 'stretch' });
check('stretch is exact (and only stretch distorts)', l.dw === 1000 && l.dh === 1000 && l.sw === 4000);
check('default mode never stretches', (() => { const d = R.layout(400, 300, { width: 100, height: 100 }); return d.sw === 300 && d.sh === 300; })());
check('size limits applied', (() => { const s = R.limitSize(99999, 99999); return s.w * s.h <= R.MAX_PIXELS && s.w <= R.MAX_SIDE; })());
check('scaled layout keeps framing', (() => { const p = R.scaleLayout(R.layout(4000, 3000, { width: 1000, height: 1000, mode: 'pad' }), 500, 500); return p.dw === 500 && p.dh === 375 && p.dy === 63 && p.sw === 4000; })());

const pattern = img(120, 80, (x, y) => [x * 2, y * 3, (x ^ y) & 255]);
const keep = new Uint8ClampedArray(pattern.data);
const full = { sx: 0, sy: 0, sw: 120, sh: 80 };
for (const q of ['fast', 'balanced', 'high']) {
  const down = R.resample(pattern, full, 45, 30, q), up = R.resample(pattern, full, 360, 240, q);
  check(q + ' downscale dimensions', down.width === 45 && down.height === 30 && down.data.length === 45 * 30 * 4);
  check(q + ' upscale dimensions', up.width === 360 && up.height === 240);
  const flat = R.resample(img(50, 40, () => [200, 100, 50]), { sx: 0, sy: 0, sw: 50, sh: 40 }, 17, 90, q);
  check(q + ' preserves a flat colour', flat.data.every((v, i) => Math.abs(v - [200, 100, 50, 255][i % 4]) <= 1));
  check(q + ' preserves average brightness', Math.abs(meanLuma(down) - meanLuma(pattern)) < 6, meanLuma(down) - meanLuma(pattern));
}
check('same size is an exact copy', same(R.resample(pattern, full, 120, 80, 'high'), pattern));
const checker = img(64, 64, (x, y) => ((x + y) & 1 ? [255, 255, 255] : [0, 0, 0]));
const lin = R.resample(checker, { sx: 0, sy: 0, sw: 64, sh: 64 }, 16, 16, 'high');
check('high quality averages in linear light', Math.abs(lin.data[(8 * 16 + 8) * 4] - 188) < 4, lin.data[(8 * 16 + 8) * 4]);
check('qualities differ', !same(R.resample(pattern, full, 45, 30, 'fast'), R.resample(pattern, full, 45, 30, 'high')));
const half = R.resample(img(40, 40, x => (x < 20 ? [255, 0, 0, 255] : [0, 255, 0, 0])), { sx: 0, sy: 0, sw: 40, sh: 40 }, 10, 10, 'balanced');
check('transparent pixels do not bleed colour', half.data[(5 * 10 + 4) * 4 + 1] < 3);
const boxed = R.compose(R.resample(pattern, full, 90, 60, 'high'), { outW: 90, outH: 90, dx: 0, dy: 15, dw: 90, dh: 60 }, '#ff0000', 'high');
check('compose pads with background', boxed.height === 90 && boxed.data[0] === 255 && boxed.data[1] === 0 && boxed.data[(45 * 90 + 45) * 4 + 3] === 255);
check('resize leaves source untouched', pattern.data.every((v, i) => v === keep[i]));

console.log(failures ? '\n' + failures + ' of ' + count + ' FAILED' : '\nALL ' + count + ' STUDIO TESTS PASSED');
process.exit(failures ? 1 : 0);
