/* v1.9 tests for the HSL colour mixer model: node tests/hsl.test.js */
'use strict';
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const root = path.join(__dirname, '..');
vm.runInThisContext(fs.readFileSync(path.join(root, 'js/hsl.js'), 'utf8'), { filename: 'js/hsl.js' });
const H = globalThis.PhotoHSL;
const read = f => fs.readFileSync(path.join(root, f), 'utf8');

let failures = 0, count = 0;
function check(name, cond, extra) {
  count++;
  if (!cond) { failures++; console.log('FAIL:', name, extra === undefined ? '' : JSON.stringify(extra)); }
  else console.log('ok:', name);
}
const img = list => {
  const data = new Uint8ClampedArray(list.length * 4);
  list.forEach((c, i) => data.set([c[0], c[1], c[2], c.length > 3 ? c[3] : 255], i * 4));
  return { data, width: list.length, height: 1 };
};
const px = (im, i = 0) => Array.from(im.data.slice(i * 4, i * 4 + 4));
const mix = o => { const m = H.identity(); for (const k in o) Object.assign(m[k], o[k]); return m; };
const one = (c, m) => px(H.apply(img([c]), m)).slice(0, 3);
const hue = ([r, g, b]) => {
  const max = Math.max(r, g, b), c = max - Math.min(r, g, b);
  if (!c) return 0;
  const h = max === r ? (g - b) / c : max === g ? (b - r) / c + 2 : (r - g) / c + 4;
  return (h * 60 + 360) % 360;
};
const sat = c => { const max = Math.max(...c.slice(0, 3)); return max ? (max - Math.min(...c.slice(0, 3))) / max : 0; };
const luma = c => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
const chroma = c => Math.max(...c.slice(0, 3)) - Math.min(...c.slice(0, 3));
const dist = (a, b) => Math.max(...[0, 1, 2].map(i => Math.abs(a[i] - b[i])));
/* a mid-strength colour at each range's own hue */
function colour(h, max = 200, min = 60) {
  const c = max - min, x = min + c * (1 - Math.abs((h / 60) % 2 - 1));
  return [[max, x, min], [x, max, min], [min, max, x], [min, x, max], [x, min, max], [max, min, x]][Math.floor(h / 60) % 6].map(Math.round);
}

/* model */
check('eight ranges in order', H.BANDS.map(b => b.name).join() === 'Red,Orange,Yellow,Green,Aqua,Blue,Purple,Magenta');
check('identity is inactive', !H.isActive(H.identity()) && Object.keys(H.identity()).length === 8);
check('identity returns the very same image', (() => { const i = img([[9, 99, 199]]); return H.apply(i, H.identity()) === i && H.apply(i, null) === i; })());
check('normalize repairs bad data', (() => {
  const m = H.normalize({ red: { h: 500, s: -500, l: 'x' }, blue: null, nope: 1 });
  return m.red.h === 100 && m.red.s === -100 && m.red.l === 0 && m.blue.s === 0 && !m.nope;
})());
check('copy is independent', (() => { const a = mix({ red: { s: 5 } }), b = H.copy(a); b.red.s = 9; return a.red.s === 5; })());
let sum = true, smooth = true, prev = null;
for (let h = 0; h <= 360; h += 0.25) {
  const w = H.weights(h), full = H.BANDS.map(b => w.filter(x => x.id === b.id).reduce((a, x) => a + x.w, 0));
  if (Math.abs(full.reduce((a, b) => a + b, 0) - 1) > 1e-9 || full.some(v => v < 0)) sum = false;
  if (prev && full.some((v, i) => Math.abs(v - prev[i]) > 0.02)) smooth = false;
  prev = full;
}
check('weights always add up to 1', sum);
check('weights change gradually all round the wheel', smooth);

/* each range, each control */
H.BANDS.forEach((band, i) => {
  const own = colour(band.hue), far = colour(H.BANDS[(i + 4) % 8].hue);
  const id = band.id;
  const d = one(own, mix({ [id]: { s: -100 } }));
  check(band.name + ': saturation -100 greys it at the same brightness', chroma(d) <= 1 && Math.abs(luma(d) - luma(own)) < 1.5, [own, d]);
  const up = one(own, mix({ [id]: { s: 60 } }));
  check(band.name + ': saturation up', chroma(up) > chroma(own) + 8 && Math.abs(hue(up) - hue(own)) < 1.5 && Math.abs(luma(up) - luma(own)) < 1.5, [own, up]);
  const lo = one(own, mix({ [id]: { l: -60 } })), hi = one(own, mix({ [id]: { l: 60 } }));
  check(band.name + ': luminance keeps hue and saturation', luma(lo) < luma(own) - 10 && luma(hi) > luma(own) + 5 &&
    [lo, hi].every(c => Math.abs(sat(c) - sat(own)) < 0.012 && Math.abs(hue(c) - hue(own)) < 1.5), [own, lo, hi]);
  const t = one(own, mix({ [id]: { h: 100 } })), back = one(own, mix({ [id]: { h: -100 } }));
  const turn = c => ((hue(c) - hue(own) + 540) % 360) - 180;
  check(band.name + ': hue turns both ways', turn(t) > 24 && turn(t) < 36 && turn(back) < -24 && turn(back) > -36, [turn(t), turn(back)]);
  check(band.name + ': the opposite side of the wheel is untouched', dist(one(far, mix({ [id]: { h: 100, s: 100, l: 100 } })), far) === 0);
});

/* representative photo colours */
const sky = [110, 165, 225], orange = [200, 130, 70], leaf = [80, 140, 50], skin = [205, 160, 135], grey = [128, 128, 128];
{
  const s = one(sky, mix({ blue: { h: -100 } }));
  check('blue sky hue moves towards aqua', hue(s) < hue(sky) - 10 && Math.abs(luma(s) - luma(sky)) < 4, [hue(sky), hue(s), luma(s) - luma(sky)]);
  const o = one(orange, mix({ orange: { s: 50 } }));
  check('orange gets warmer without changing brightness', chroma(o) > chroma(orange) + 15 && Math.abs(luma(o) - luma(orange)) < 1.5, o);
  const g = one(leaf, mix({ green: { s: -60 } }));
  check('foliage green is calmed', chroma(g) < chroma(leaf) * 0.6, g);
  check('greys, black and white never change', (() => {
    const all = {}; H.BANDS.forEach(b => { all[b.id] = { h: 100, s: 100, l: 100 }; });
    return [grey, [0, 0, 0], [255, 255, 255], [129, 128, 127]].every(c => dist(one(c, mix(all)), c) === 0);
  })());
  const m = mix({ blue: { s: -100 }, orange: { s: 50 }, green: { l: -50 } });
  const out = H.apply(img([sky, orange, leaf]), m);
  check('several ranges act together, each on its own colour',
    chroma(px(out, 0)) < chroma(sky) * 0.25 && chroma(px(out, 1)) > chroma(orange) && luma(px(out, 2)) < luma(leaf) - 8, [px(out, 0), px(out, 1), px(out, 2)]);
  check('a neighbouring hue gets part of the effect', (() => {
    const between = colour(15), r = one(between, mix({ red: { s: -100 } }));
    return chroma(r) > chroma(between) * 0.3 && chroma(r) < chroma(between) * 0.7;
  })());
  check('skin sits mostly in red and orange', H.weights(hue(skin)).every(w => w.id === 'red' || w.id === 'orange'));
}
/* banding: a smooth colour wheel must stay smooth */
{
  const wheel = img(Array.from({ length: 1440 }, (_, i) => colour(i / 4, 200, 90)));
  const step = out => { let m = 0; for (let i = 1; i < 1440; i++) m = Math.max(m, dist(px(out, i), px(out, i - 1))); return m; };
  const tough = mix({ red: { s: 100 }, orange: { s: -100 }, yellow: { l: 100 }, green: { l: -100 }, aqua: { s: 100 }, blue: { h: 100 }, magenta: { h: -60 } });
  check('no harsh steps between ranges', step(wheel) <= 2 && step(H.apply(wheel, tough)) <= 7, [step(wheel), step(H.apply(wheel, tough))]);
  const ramp = img(Array.from({ length: 200 }, (_, i) => [128 + (i >> 1), 128, 128]));
  const r = H.apply(ramp, mix({ red: { l: -100 } }));
  let jump = 0; for (let i = 1; i < 200; i++) jump = Math.max(jump, dist(px(r, i), px(r, i - 1)));
  check('from grey to red there is no edge', jump <= 4, jump);
}
/* luminance on a blocky pale sky next to a roof of the same brightness */
{
  const W = 640, Hh = 120, data = new Uint8ClampedArray(W * Hh * 4);
  for (let y = 0; y < Hh; y++) for (let x = 0; x < W; x++) {
    const d = ((x >> 3) * 7 + (y >> 3) * 13) % 9 - 4;          // compression blocks: colour strength wanders
    data.set(x < 500 ? [190 - d, 200, 220 + d, 255] : [235, 190, 140, 255], (y * W + x) * 4);
  }
  const src = { data, width: W, height: Hh };
  const out = H.apply(src, mix({ blue: { l: -100 } }));
  const L = (im, x) => luma(px(im, 60 * W + x));
  const worst = im => { let m = 0; for (let x = 1; x < 470; x++) m = Math.max(m, Math.abs(L(im, x) - L(im, x - 1))); return m; };
  check('darkening a pale sky does not bring out compression blocks', worst(out) <= worst(src) + 0.5 && L(src, 20) - L(out, 20) > 30, [worst(src), worst(out), L(src, 20) - L(out, 20)]);
  const band = (a, b) => { let t = 0; for (let x = a; x < b; x++) t += L(out, x); return t / (b - a); };
  check('no pale halo beside the roof', Math.abs(band(492, 500) - band(300, 460)) < 5, [band(492, 500), band(300, 460)]);
  check('the roof itself is untouched', dist(px(out, 60 * W + 502), px(src, 60 * W + 502)) === 0);
}
/* safety */
{
  const src = img([[10, 200, 90, 77], sky]), before = Array.from(src.data);
  const out = H.apply(src, mix({ green: { s: 100 }, blue: { l: 100 } }));
  check('input is left alone and alpha kept', out !== src && Array.from(src.data).join() === before.join() && out.data[3] === 77);
  let clip = true;
  for (let h = 0; h < 360; h += 7) for (const c of [colour(h, 250, 20), colour(h, 60, 10), colour(h, 255, 0)]) {
    const all = {}; H.BANDS.forEach(b => { all[b.id] = { s: 100 }; });
    const o = one(c, mix(all));
    if (Math.abs(luma(o) - luma(c)) > 2) clip = false;
  }
  check('saturation +100 never shifts brightness by clipping', clip);
}
check('hsl files are precached and loaded before app.js', ['js/hsl.js', 'js/hsl-ui.js'].every(f =>
  read('sw.js').includes("'./" + f + "'") && read('index.html').indexOf(f) < read('index.html').indexOf('js/app.js')));
check('the tab starts hidden for older cached scripts', /id="tabHsl"[^>]*hidden/.test(read('index.html')));

console.log(`\n${count - failures}/${count} hsl checks passed`);
process.exit(failures ? 1 : 0);
