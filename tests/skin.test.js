/* v1.8 tests for skin retouching (frequency separation): node tests/skin.test.js */
'use strict';
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const root = path.join(__dirname, '..');
['js/presets.js', 'js/looks.js', 'js/engine.js', 'js/dodgeburn.js', 'js/skin.js', 'js/retouch.js'].forEach(f => {
  vm.runInThisContext(fs.readFileSync(path.join(root, f), 'utf8'), { filename: f });
});
const S = globalThis.PhotoSkin, R = globalThis.PhotoRetouch, E = globalThis.PhotoEngine;

let failures = 0, count = 0;
function check(name, cond, extra) {
  count++;
  if (!cond) { failures++; console.log('FAIL:', name, extra === undefined ? '' : extra); }
  else console.log('ok:', name);
}
const geo = (o) => Object.assign({ rotation: 0, flipH: false, flipV: false, crop: null }, o);
const view = (w, h, k = 1, g = geo()) => R.transform(w, h, g, false, null, Math.round(w * k), Math.round(h * k));
const SKIN = [198, 150, 126];
/* deterministic skin: flat tone + pore noise, then features painted over */
function photo(w, h, k = 1, extra) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const sx = x / k, sy = y / k;
    const n = ((Math.imul((sx | 0) * 73856093 ^ (sy | 0) * 19349663, 83492791) >>> 7) % 13) - 6;
    let c = SKIN.map(v => v + n);
    if (extra) c = extra(sx, sy, c) || c;
    data.set([...c, 255], (y * w + x) * 4);
  }
  return { data, width: w, height: h };
}
const spot = (cx, cy, r, d) => (x, y, c) => Math.hypot(x - cx, y - cy) < r ? c.map(v => v - d) : null;
const stroke = (o) => Object.assign({ id: 'k' + Math.random(), pts: [[200, 200]], r: 150, h: 0.8, s: 1 }, o);
const skin = (o) => Object.assign(S.settings(), { strokes: [stroke()] }, o);
const run = (img, s, T = view(img.width, img.height), opts) => S.apply({ data: img.data.slice(), width: img.width, height: img.height }, s, T, Object.assign({ long: Math.max(T.srcW, T.srcH) * T.scale }, opts));
const lum = (img, x, y) => { const o = (y * img.width + x) * 4; return 0.299 * img.data[o] + 0.587 * img.data[o + 1] + 0.114 * img.data[o + 2]; };
const area = (img, x, y, r) => { let s = 0, q = 0, n = 0; for (let j = y - r; j <= y + r; j++) for (let i = x - r; i <= x + r; i++) { const v = lum(img, i, j); s += v; q += v * v; n++; } return { mean: s / n, sd: Math.sqrt(Math.max(0, q / n - (s / n) ** 2)) }; };
const diff = (a, b, x, y, r) => { let s = 0, n = 0; for (let j = y - r; j <= y + r; j++) for (let i = x - r; i <= x + r; i++) { s += Math.abs(lum(a, i, j) - lum(b, i, j)); n++; } return s / n; };

/* settings */
check('defaults keep most texture', S.settings().preserve >= 60 && S.settings().strength < 100 && S.settings().protect === true);
check('no strokes, no strength or no amounts means inactive', !S.isActive(S.settings()) && !S.isActive(skin({ strength: 0 })) &&
  !S.isActive(skin({ tone: 0, texture: 0, blemish: 0 })) && !S.isActive(skin({ strokes: [stroke({ erase: true })] })) && S.isActive(skin()));
{ const a = skin(), b = S.copy(a); b.strokes.push(stroke()); b.tone = 1; check('copies are separate', a.strokes.length === 1 && a.tone === 40); }

/* blemishes, texture, tone */
const face = photo(400, 400, 1, spot(200, 200, 3, 40));
{
  const before = area(face, 200, 200, 1).mean, around = area(face, 160, 200, 8).mean;
  const out = run(face, skin({ blemish: 100, strength: 100 }));
  const after = area(out, 200, 200, 1).mean;
  check('a small blemish is largely removed', around - before > 30 && around - after < (around - before) * 0.45, [around - before, around - after]);
  const half = area(run(face, skin({ blemish: 50, strength: 100 })), 200, 200, 1).mean;
  check('blemish reduction is gradual', half > before && half < after, [before, half, after]);
  const quarter = area(run(face, skin({ blemish: 100, strength: 25 })), 200, 200, 1).mean;
  check('strength scales the result', quarter > before && quarter < half + 3 && quarter < after, [before, quarter, after]);
  check('zero strength changes nothing', run(face, skin({ strength: 0 })).data.join() === face.data.join());
}
{
  const sd = o => area(run(face, skin(Object.assign({ blemish: 0, tone: 0, texture: 100, strength: 100 }, o))), 130, 200, 20).sd;
  const orig = area(face, 130, 200, 20).sd;
  check('texture refinement softens fine texture', sd({ preserve: 0 }) < orig * 0.6, [orig, sd({ preserve: 0 })]);
  check('texture preservation keeps it', sd({ preserve: 100 }) > orig * 0.99 && sd({ preserve: 50 }) > sd({ preserve: 0 }) && sd({ preserve: 50 }) < sd({ preserve: 100 }), [sd({ preserve: 50 }), sd({ preserve: 100 })]);
  const natural = area(run(face, skin()), 130, 200, 20).sd;
  check('default settings keep skin from looking plastic', natural > orig * 0.7, [orig, natural]);
  const max = area(run(face, skin({ tone: 100, texture: 100, blemish: 100, strength: 100, preserve: 70 })), 130, 200, 20).sd;
  check('even at full amounts the default preservation leaves texture', max > orig * 0.5, [orig, max]);
}
{
  const blotchy = photo(400, 400, 1, (x, y, c) => c.map(v => v + 14 * Math.exp(-((x - 170) ** 2 + (y - 200) ** 2) / 300) - 14 * Math.exp(-((x - 230) ** 2 + (y - 200) ** 2) / 300)));
  const gap = img => area(img, 170, 200, 4).mean - area(img, 230, 200, 4).mean;
  const out = run(blotchy, skin({ tone: 100, blemish: 0, texture: 0, strength: 100 }));
  check('tone smoothing evens broad blotches', gap(out) < gap(blotchy) * 0.8, [gap(blotchy), gap(out)]);
}

/* protection of features */
{
  const eye = photo(400, 400, 1, (x, y) => Math.hypot(x - 200, y - 200) < 14 ? [45, 35, 30] : null);
  const out = run(eye, skin({ tone: 100, texture: 100, blemish: 100, preserve: 0, strength: 100 }));
  check('a strong dark feature (eye, brow) keeps its detail', diff(eye, out, 200, 200, 8) < 4 && diff(eye, out, 214, 200, 2) < 12, [diff(eye, out, 200, 200, 8), diff(eye, out, 214, 200, 2)]);
  const shirt = photo(400, 400, 1, (x, y, c) => x > 200 ? [60 + c[0] - 198, 90 + c[1] - 150, 170 + c[2] - 126] : null);
  const s = skin({ texture: 100, preserve: 0, strength: 100 });
  check('non-skin colours are untouched', diff(shirt, run(shirt, s), 260, 200, 20) === 0 && diff(shirt, run(shirt, s), 140, 200, 20) > 1);
  check('turning the colour limit off changes them', diff(shirt, run(shirt, skin({ texture: 100, preserve: 0, protect: false })), 260, 200, 20) > 1);
  check('skin colour test covers light to deep skin, not hair-black, lips-red, grass or sky',
    [[244, 208, 188], [198, 150, 126], [141, 92, 68], [92, 58, 42]].every(c => S.skinColour(...c) > 0.7) &&
    [[10, 8, 8], [190, 40, 70], [80, 140, 60], [90, 140, 210], [128, 128, 128]].every(c => S.skinColour(...c) < 0.15),
    [[244, 208, 188], [141, 92, 68], [92, 58, 42], [190, 40, 70]].map(c => S.skinColour(...c)));
  const grey = photo(400, 400, 1, (x, y, c) => { const v = Math.round(0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]); return [v, v, v]; });
  check('the guide decides skin colour, so a black-and-white look can still be retouched', diff(grey, run(grey, skin({ texture: 100, preserve: 0 }), undefined, { guide: face.data }), 140, 200, 20) > 1 &&
    diff(grey, run(grey, skin({ texture: 100, preserve: 0 })), 140, 200, 20) === 0);
}

/* brush */
{
  const T = view(400, 400);
  const at = (m, x, y) => m[y * 400 + x];
  const hard = S.mask([stroke({ r: 50, h: 1 })], T), soft = S.mask([stroke({ r: 50, h: 0 })], T);
  check('size limits the painted area', at(hard, 200, 200) === 1 && at(hard, 245, 200) === 1 && at(hard, 253, 200) === 0);
  check('feather fades the edge', at(soft, 220, 200) > at(soft, 240, 200) && at(soft, 240, 200) > 0 && at(soft, 240, 200) < 0.3);
  check('intensity scales the mask', Math.abs(at(S.mask([stroke({ r: 50, h: 1, s: 0.4 })], T), 200, 200) - 0.4) < 1e-6);
  check('erase removes paint', at(S.mask([stroke(), stroke({ r: 40, erase: true })], T), 200, 200) === 0 && at(S.mask([stroke(), stroke({ r: 40, erase: true })], T), 300, 200) > 0.9);
  check('low pen pressure paints less', at(S.mask([stroke({ pts: [[200, 200, 0.25]], r: 50 })], T), 200, 200) === 0.25);
  const out = run(face, skin({ strokes: [stroke({ r: 40, h: 1 })] }));
  check('pixels outside the paint are byte-identical', diff(face, out, 60, 60, 20) === 0 && diff(face, out, 260, 200, 10) === 0 && diff(face, out, 200, 200, 10) > 0);
}

/* resolution, geometry, caching, large images */
{
  const small = photo(400, 400, 1, spot(200, 200, 4, 40)), big = photo(1600, 1600, 4, spot(200, 200, 4, 40));
  const s = skin({ blemish: 100, strength: 100 });
  const a = run(small, s), b = run(big, s, view(400, 400, 4));
  const lift = (o, i, x, r) => area(o, x, x, r).mean - area(i, x, x, r).mean;
  check('preview and full size remove the same blemish', Math.abs(lift(a, small, 200, 1) - lift(b, big, 800, 4)) < 5, [lift(a, small, 200, 1), lift(b, big, 800, 4)]);
}
{
  const turned = photo(400, 300, 1, spot(100, 80, 3, 40));
  const T = R.transform(400, 300, geo({ rotation: 90 }), false, null, 300, 400);
  const p = T.toContent(100, 80).map(Math.floor);
  const rot = photo(300, 400, 1, spot(p[0], p[1], 3, 40));
  const out = run(rot, skin({ blemish: 100, strength: 100, strokes: [stroke({ pts: [[100, 80]], r: 30 })] }), T);
  check('strokes follow rotation', turned && area(out, p[0], p[1], 1).mean - area(rot, p[0], p[1], 1).mean > 12);
  const cache = {}, used = {}, s = skin();
  const first = run(face, s, view(400, 400), {});
  const once = { data: face.data.slice(), width: 400, height: 400 };
  S.apply(once, s, view(400, 400), { long: 400, key: 'x' }, cache, used);
  Object.assign(cache, used);
  const again = { data: face.data.slice(), width: 400, height: 400 };
  S.apply(again, Object.assign(S.copy(s), { strength: 70 }), view(400, 400), { long: 400, key: 'x' }, cache, {});
  check('the cached analysis gives the same pixels', first && again.data.join() === once.data.join() && once.data.join() === first.data.join() && Object.keys(cache).some(k => k.startsWith('skan')));
  const huge = photo(3000, 2000);
  const small = skin({ strokes: [stroke({ pts: [[2500, 1500]], r: 60 })] });
  const u = {}, c2 = {};
  S.apply(huge, small, view(3000, 2000), { long: 3000, key: 'y' }, c2, u);
  const an = u[Object.keys(u).find(k => k.startsWith('skan'))];
  check('only the area around the paint is analysed', an.allow.length < 3000 * 2000 * 0.2, an.allow.length);
}

/* inside the retouch pipeline */
{
  const r = R.empty();
  check('empty retouch carries default skin settings and is inactive', r.skin.strokes.length === 0 && !R.isActive(r));
  r.skin.strokes = [stroke()];
  const c = R.copy(r); c.skin.tone = 3; c.skin.strokes.push(stroke());
  check('retouch copies skin separately', R.isActive(r) && R.hasLocal(r) && r.skin.tone === 40 && r.skin.strokes.length === 1);
  check('retouch objects without skin still copy', R.copy({ ops: [], layers: [], focus: null }).skin.strokes.length === 0);
  const src = face.data.slice();
  const out = R.applyLocal(face, r, view(400, 400), E, {});
  check('applyLocal retouches a copy', out !== face && face.data.join() === src.join() && out.data.join() !== src.join());
}

/* offline */
{
  const read = f => fs.readFileSync(path.join(root, f), 'utf8');
  check('skin.js is precached and loads before retouch.js', read('sw.js').includes("'./js/skin.js'") && read('index.html').indexOf('js/skin.js') < read('index.html').indexOf('js/retouch.js'));
  check('preview and export both go through applyLocal', (read('js/app.js').match(/RT\.applyLocal\(/g) || []).length === 1 &&
    /RT\.applyLocal\(/.test(read('js/pipeline.js')) && read('js/app.js').includes('PhotoPipeline.render('));
}

console.log(failures ? failures + ' FAILURES' : count + '/' + count + ' skin checks passed');
process.exit(failures ? 1 : 0);
