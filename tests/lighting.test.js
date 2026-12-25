/* v2.1 headless tests: Lighting Studio. Run with `node tests/lighting.test.js`. */
'use strict';
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const root = path.join(__dirname, '..');
['presets', 'collections', 'looks', 'engine', 'resize', 'lighting'].forEach(n => {
  vm.runInThisContext(fs.readFileSync(path.join(root, 'js', n + '.js'), 'utf8'), { filename: n + '.js' });
});
const L = PhotoLighting;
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
const ramp = image(256, 64, x => [x, x, x]);
const flat = (v, w = 64, h = 64) => image(w, h, () => [v, v, v]);
const luma = (img, p) => 0.299 * img.data[p * 4] + 0.587 * img.data[p * 4 + 1] + 0.114 * img.data[p * 4 + 2];
const at = (img, x, y) => luma(img, y * img.width + x);
const set = (o) => L.normalize(Object.assign({ on: true }, o));
const run = (img, o) => L.apply(img, set(o));
const diff = (a, b) => { let s = 0; for (let i = 0; i < a.data.length; i++) s += Math.abs(a.data[i] - b.data[i]); return s / a.data.length; };
const grey = v => at(run(flat(v), current), 32, 32);
let current;

/* ---- masks ---- */
check('highlight mask: dark 0, bright 1', L.highlightMask(0.1, 65, 50) === 0 && L.highlightMask(0.99, 65, 50) === 1);
check('highlight mask: half at the threshold', Math.abs(L.highlightMask(0.65, 65, 50) - 0.5) < 1e-9);
check('shadow mask: dark 1, bright 0', L.shadowMask(0.02, 40, 50, 0) === 1 && L.shadowMask(0.9, 40, 50, 0) === 0);
check('shadow mask: half at the threshold', Math.abs(L.shadowMask(0.4, 40, 50, 0) - 0.5) < 1e-9);
for (let i = 0, ph = 0, ps = 1; i <= 100; i++) {
  const h = L.highlightMask(i / 100, 60, 40), s = L.shadowMask(i / 100, 40, 40, 30);
  check('masks monotone and bounded ' + i, h >= ph && s <= ps + 1e-9 && h <= 1 && s >= 0);
  ph = h; ps = s;
}
check('threshold moves the highlight mask', L.highlightMask(0.6, 40, 20) > L.highlightMask(0.6, 80, 20));
check('threshold moves the shadow mask', L.shadowMask(0.4, 60, 20, 0) > L.shadowMask(0.4, 20, 20, 0));
check('softness widens the transition', L.highlightMask(0.5, 65, 100) > 0 && L.highlightMask(0.5, 65, 0) === 0);
check('fall-off concentrates shadows', L.shadowMask(0.3, 45, 50, 100) < L.shadowMask(0.3, 45, 50, 0));

/* ---- directional light ---- */
const dir = o => Object.assign(L.section('dir'), { amount: 100, x: 50, y: 50 }, o);
check('no intensity, no light', L.lightAt(0.2, 0.2, 1, dir({ amount: 0 })) === 0);
const sides = { 0: [0.5, 0.2, 0.5, 0.8], 90: [0.8, 0.5, 0.2, 0.5], 180: [0.5, 0.8, 0.5, 0.2], 270: [0.2, 0.5, 0.8, 0.5] };
for (const a of Object.keys(sides)) {
  const [u1, v1, u2, v2] = sides[a], d = dir({ angle: +a });
  check('light comes from ' + a, L.lightAt(u1, v1, 1, d) > 0 && L.lightAt(u2, v2, 1, d) < 0);
}
check('wider spread reaches further', L.lightAt(0.5, 0.05, 1, dir({ angle: 0, spread: 100 })) > L.lightAt(0.5, 0.05, 1, dir({ angle: 0, spread: 10 })));
check('fall-off drops faster outside the spread', L.lightAt(0.5, 0.0, 1, dir({ angle: 0, spread: 20, falloff: 100 })) < L.lightAt(0.5, 0.0, 1, dir({ angle: 0, spread: 20, falloff: 0 })));
check('softness softens the terminator', Math.abs(L.lightAt(0.5, 0.45, 1, dir({ angle: 0, softness: 100 }))) < Math.abs(L.lightAt(0.5, 0.45, 1, dir({ angle: 0, softness: 0 }))) + 0.5);
check('position moves the light', L.lightAt(0.8, 0.8, 1, dir({ x: 80, y: 80, angle: 0 })) > L.lightAt(0.8, 0.8, 1, dir({ x: 20, y: 20, angle: 0 })));
check('intensity scales', Math.abs(L.lightAt(0.5, 0.3, 1.5, dir({ amount: 50 })) * 2 - L.lightAt(0.5, 0.3, 1.5, dir({}))) < 1e-9);
for (let e = -1; e <= 1; e += 0.25) {
  check('relight keeps black ' + e, L.relight(0, e) === 0);
  // lit side: white stays white; shaded side: white is dimmed, never brightened
  check('relight white ' + e, e >= 0 ? Math.abs(L.relight(1, e) - 1) < 1e-9 : L.relight(1, e) < 1);
  let prev = 0, mono = true;
  for (let y = 0; y <= 1.0001; y += 0.01) { const v = L.relight(y, e); mono = mono && v >= prev - 1e-9; prev = v; }
  check('relight monotone ' + e, mono);
}

/* ---- settings ---- */
const d = L.defaults();
check('defaults do nothing', !L.active(d) && L.apply(ramp, d) === ramp);
check('master off', !L.active(set({ on: false, hi: { amount: 80 } })));
check('strength 0', !L.active(set({ amount: 0, hi: { amount: 80 } })));
const wild = L.normalize({ amount: 999, hi: { amount: -5, warmth: -500, threshold: 'x' }, dir: { angle: 720 } });
check('out-of-range values are clamped', wild.amount === 100 && wild.hi.amount === 0 && wild.hi.warmth === -100 && wild.hi.threshold === 65 && wild.dir.angle === 360);
const c1 = L.copy(d); c1.hi.amount = 9; check('copies are independent', d.hi.amount === 0);
check('section reset', JSON.stringify(L.section('sh')) === JSON.stringify(d.sh));

/* ---- highlights ---- */
current = { hi: { amount: 100, protect: 0, rolloff: 0 } };
check('highlights lift bright tones', grey(190) > 200, grey(190));
check('highlights leave dark tones', grey(60) === 60, grey(60));
check('intensity is progressive', (() => { current = { hi: { amount: 30 } }; const a = grey(180); current = { hi: { amount: 90 } }; return grey(180) > a && a > 180; })());
current = { hi: { amount: 100, protect: 100 } };
check('protection: white not newly reached', at(run(ramp, current), 240, 30) < 248, at(run(ramp, current), 240, 30));
for (const o of [{ amount: 100, protect: 0, rolloff: 0, threshold: 20 }, { amount: 100, protect: 100, spread: 100, softness: 100 }]) {
  const out = run(ramp, { hi: o });
  let clipped = 0, order = true;
  for (let x = 1; x < 256; x++) { if (x < 252 && at(out, x, 30) >= 254.5) clipped++; if (at(out, x, 30) < at(out, x - 1, 30) - 1.5) order = false; }
  check('no new clipping ' + o.protect, clipped === 0, clipped);
  check('tones keep their order ' + o.protect, order);
}
current = { hi: { amount: 100, rolloff: 0, protect: 0 } };
const noRoll = grey(225); current = { hi: { amount: 100, rolloff: 100, protect: 0 } };
check('roll-off restrains the brightest tones', grey(225) < noRoll, [grey(225), noRoll].join());
const speck = image(200, 200, (x) => x < 100 ? [215, 215, 215] : [120, 120, 120]);
const sp0 = run(speck, { hi: { amount: 100, spread: 0, threshold: 70, softness: 20 } });
const sp1 = run(speck, { hi: { amount: 100, spread: 100, threshold: 70, softness: 20 } });
check('spread never glows into much darker areas', at(sp1, 102, 100) === 120 && at(sp0, 102, 100) === 120);
const soft = image(200, 200, (x) => x < 100 ? [215, 215, 215] : [150, 150, 150]);
check('spread reaches nearby lighter tones', at(run(soft, { hi: { amount: 100, spread: 100, threshold: 70, softness: 20 } }), 103, 100) >
  at(run(soft, { hi: { amount: 100, spread: 0, threshold: 70, softness: 20 } }), 103, 100));
const warm = run(flat(200), { hi: { warmth: 100 } }).data, coolD = run(flat(200), { hi: { warmth: -100 } }).data, mag = run(flat(200), { hi: { tint: 100 } }).data;
check('highlight warmth', warm[0] > 205 && warm[2] < 195 && coolD[0] < 195 && coolD[2] > 205, warm.slice(0, 3).join());
check('highlight tint', mag[1] < 198 && mag[0] > 200);
check('warmth keeps brightness', Math.abs(0.299 * warm[0] + 0.587 * warm[1] + 0.114 * warm[2] - 200) < 1.5);

/* ---- shadows ---- */
current = { sh: { amount: 100, protect: 0 } };
check('shadows deepen dark tones', grey(60) < 45, grey(60));
check('shadows leave bright tones', grey(200) === 200);
check('black stays black', grey(0) === 0);
const open0 = grey(20); current = { sh: { amount: 100, protect: 100 } };
check('black-point protection', grey(20) > open0 && grey(20) >= 18, [open0, grey(20)].join());
for (const o of [{ amount: 100, protect: 0, threshold: 100 }, { amount: 100, protect: 100, falloff: 100 }]) {
  const out = run(ramp, { sh: o });
  let crushed = 0, order = true;
  for (let x = 6; x < 256; x++) { if (at(out, x, 30) < 1) crushed++; if (at(out, x, 30) < at(out, x - 1, 30) - 1.5) order = false; }
  check('shadows never crush ' + o.protect, crushed === 0, crushed);
  check('shadow order kept ' + o.protect, order);
}
const form = image(200, 200, (x, y) => { const v = 90 + 30 * Math.sin(x / 9) * Math.sin(y / 9); return [v, v, v]; });
const spreadOf = img => { let lo = 255, hi = 0; for (let x = 40; x < 160; x++) { const v = at(img, x, 100); lo = Math.min(lo, v); hi = Math.max(hi, v); } return hi - lo; };
check('depth adds local modelling', spreadOf(run(form, { sh: { depth: 100, protect: 0 } })) > spreadOf(form) + 3,
  [spreadOf(form), spreadOf(run(form, { sh: { depth: 100, protect: 0 } }))].join());
const coolS = run(flat(60), { sh: { warmth: -100 } }).data;
check('shadow coolness', coolS[2] > coolS[0] + 4);
check('shadow warmth on black stays black', run(flat(0), { sh: { warmth: 100 } }).data[0] === 0);

/* ---- texture, hue, edges ---- */
const tex = image(300, 300, (x, y) => { const v = 190 + ((x + y) % 2 ? 6 : -6); return [v, v - 30, v - 60]; });
const texOut = run(tex, { hi: { amount: 80 }, sh: { amount: 50, depth: 50 } });
check('highlight texture kept', Math.abs(at(texOut, 150, 150) - at(texOut, 151, 150)) > 9);
check('hue order kept', texOut.data[0] > texOut.data[1] && texOut.data[1] > texOut.data[2]);
const edge = image(300, 300, x => x < 150 ? [60, 60, 60] : [200, 200, 200]);
const edgeOut = run(edge, { hi: { amount: 100, spread: 0 }, sh: { amount: 80, depth: 0 } });
let halo = 0;
for (let x = 0; x < 300; x++) halo = Math.max(halo, Math.abs(at(edgeOut, x, 150) - at(edgeOut, x < 150 ? 10 : 290, 150)));
check('no halo along a hard edge', halo < 6, halo);

/* ---- directional on pixels ---- */
const lit = run(flat(128, 120, 80), { dir: { amount: 100, angle: 270 } });
check('light from the left', at(lit, 20, 32) > 135 && at(lit, 100, 32) < 121, [at(lit, 20, 32), at(lit, 100, 32)].join());

/* ---- non-destructive, consistent ---- */
const all = { hi: { amount: 60, warmth: 20, spread: 40 }, sh: { amount: 40, depth: 30, warmth: -20 }, dir: { amount: 50 } };
const before = new Uint8ClampedArray(ramp.data);
const out = run(ramp, all);
check('input untouched', out !== ramp && ramp.data.every((v, i) => v === before[i]));
const alpha = image(40, 30, x => [180, 120, 90, x * 6]);
check('alpha untouched', run(alpha, all).data.every((v, i) => i % 4 !== 3 || v === alpha.data[i]));
const own = { data: new Uint8ClampedArray(ramp.data), width: 256, height: 64 };
check('in-place gives the same pixels', diff(L.apply(own, set(all), true), out) === 0);
check('strength scales the whole effect', diff(run(ramp, Object.assign({ amount: 50 }, all)), ramp) < diff(out, ramp) * 0.75);
const scene = (w, h) => image(w, h, (x, y) => { const u = x / w, v = y / h; const t = 40 + 180 * u + 30 * Math.sin(v * 9); return [t, t * 0.85, t * 0.7]; });
const small = run(scene(600, 400), all), big = run(scene(2400, 1600), all);
const down = PhotoResize.resample(big, { sx: 0, sy: 0, sw: 2400, sh: 1600 }, 600, 400, 'balanced');
check('same look at preview and export size', diff(down, small) < 1.2, diff(down, small));
for (const s of [[1, 1], [3, 2], [500, 3], [3, 500]]) {
  const o = run(flat(128, s[0], s[1]), all);
  check('tiny and narrow pictures ' + s.join('x'), o.width === s[0] && o.height === s[1]);
}

/* ---- presets ---- */
check('ten presets', L.PRESETS.length === 10);
const photo = image(240, 300, (x, y) => { const t = 30 + 200 * (0.5 + 0.5 * Math.sin(x / 40) * Math.cos(y / 55)); return [t, t * 0.8, t * 0.66]; });
const outs = [];
for (const p of L.PRESETS) {
  const s = L.preset(p.id);
  check('preset complete: ' + p.id, s.preset === p.id && L.active(s) && Object.keys(s.hi).length === 8 && Object.keys(s.sh).length === 8 && Object.keys(s.dir).length === 7);
  check('preset values in range: ' + p.id, JSON.stringify(L.normalize(s)) === JSON.stringify(s));
  const o = L.apply(photo, s);
  check('preset visible: ' + p.id, diff(o, photo) > 1, diff(o, photo));
  check('preset restrained: ' + p.id, diff(o, photo) < 30, diff(o, photo));
  let clip = 0;
  for (let i = 0; i < 240 * 300; i++) { const v = luma(o, i), was = luma(photo, i); if ((v >= 254.5 && was < 250) || (v < 1 && was > 8)) clip++; }
  check('preset clips nothing: ' + p.id, clip === 0, clip);
  outs.forEach(q => check('presets differ: ' + p.id + '/' + q.id, diff(o, q.o) > 0.6, diff(o, q.o)));
  outs.push({ id: p.id, o });
  s.hi.amount = 1;
}
check('editing a preset leaves the recipe', L.preset(L.PRESETS[0].id).hi.amount === 30);

console.log(failures ? failures + ' FAILURES' : 'all ' + count + ' lighting checks passed');
process.exit(failures ? 1 : 0);
