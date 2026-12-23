/* v1.7 tests for Dodge & Burn: node tests/dodgeburn.test.js */
'use strict';
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const root = path.join(__dirname, '..');
['js/presets.js', 'js/looks.js', 'js/engine.js', 'js/dodgeburn.js', 'js/skin.js', 'js/retouch.js'].forEach(f => {
  vm.runInThisContext(fs.readFileSync(path.join(root, f), 'utf8'), { filename: f });
});
const D = globalThis.PhotoDodgeBurn, R = globalThis.PhotoRetouch, E = globalThis.PhotoEngine;

let failures = 0, count = 0;
function check(name, cond, extra) {
  count++;
  if (!cond) { failures++; console.log('FAIL:', name, extra === undefined ? '' : extra); }
  else console.log('ok:', name);
}
const geo = (o) => Object.assign({ rotation: 0, flipH: false, flipV: false, crop: null }, o);
const view = (w, h, k = 1, g = geo()) => R.transform(w, h, g, false, null, Math.round(w * k), Math.round(h * k));
const flat = (w, h, rgb) => {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) data.set([...rgb, 255], i * 4);
  return { data, width: w, height: h };
};
const stroke = (o) => Object.assign({ id: 'd' + Math.random(), tool: 'dodge', range: 'midtones', pts: [[50, 50]], r: 20, h: 1, e: 1, f: 1 }, o);
const paint = (rgb, strokes, T = view(100, 100)) => D.apply(flat(T.w, T.h, rgb), strokes, T);
const px = (img, x, y) => Array.from(img.data.slice((y * img.width + x) * 4, (y * img.width + x) * 4 + 4));
const centre = (rgb, o) => px(paint(rgb, [stroke(o)]), 50, 50);
const delta = (tool, range, v, o) => centre([v, v, v], Object.assign({ tool, range }, o))[0] - v;

/* tone curves */
for (const tool of D.TOOLS) for (const range of D.RANGES) {
  const t = D.table(tool, range), sign = tool === 'dodge' ? 1 : -1;
  let rising = true, side = true;
  for (let v = 1; v < 256; v++) if (t[v] < t[v - 1]) rising = false;
  for (let v = 0; v < 256; v++) if ((t[v] - v) * sign < -0.01) side = false;
  check(`${tool} ${range}: keeps black and white, never reverses, only ${tool === 'dodge' ? 'lightens' : 'darkens'}`,
    t[0] === 0 && t[255] === 255 && rising && side);
  let peak = 0; for (let v = 0; v < 256; v++) if (Math.abs(t[v] - v) > Math.abs(t[peak] - peak)) peak = v;
  const want = { shadows: [30, 90], midtones: [100, 160], highlights: [165, 225] }[range];
  check(`${tool} ${range}: strongest in the ${range}`, peak >= want[0] && peak <= want[1], peak);
}

/* targeting */
for (const tool of D.TOOLS) {
  const s = [50, 128, 200].map(v => D.RANGES.map(r => Math.abs(delta(tool, r, v))));
  check(`${tool}: a dark pixel responds most to Shadows`, s[0][0] > s[0][1] && s[0][0] > s[0][2], s[0]);
  check(`${tool}: a middle grey responds most to Midtones`, s[1][1] > s[1][0] && s[1][1] > s[1][2], s[1]);
  check(`${tool}: a light pixel responds most to Highlights`, s[2][2] > s[2][0] && s[2][2] > s[2][1], s[2]);
}
check('dodge lightens and burn darkens', delta('dodge', 'midtones', 128) > 35 && delta('burn', 'midtones', 128) < -35);

/* intensity */
{
  const at = e => delta('dodge', 'midtones', 128, { e });
  check('exposure scales the effect', at(0) === 0 && at(0.25) < at(0.5) && at(0.5) < at(1) && Math.abs(at(0.5) * 2 - at(1)) <= 1, [at(0.25), at(0.5), at(1)]);
  const f = v => delta('dodge', 'midtones', 128, { f: v });
  check('flow scales a single tap', f(0.1) < f(0.5) && f(0.5) < f(1), [f(0.1), f(0.5), f(1)]);
}

/* flow and build-up */
{
  const T = view(200, 60);
  const amount = (o) => { const c = D.coverage(stroke(Object.assign({ pts: [[20, 30], [180, 30]], r: 16 }, o)), T); return c.data[(30 - c.y) * c.w + 100 - c.x]; };
  check('one pass deposits about the flow', Math.abs(amount({ f: 0.3 }) - 0.3) < 0.1 && Math.abs(amount({ f: 0.6 }) - 0.6) < 0.1, [amount({ f: 0.3 }), amount({ f: 0.6 })]);
  check('full flow reaches full strength in one pass', amount({ f: 1 }) > 0.999);
  const twice = amount({ f: 0.3, pts: [[20, 30], [180, 30], [20, 30]] });
  check('going over again within a stroke builds up', twice > amount({ f: 0.3 }) + 0.12 && twice < 1, twice);
  const one = stroke({ f: 1, e: 0.4 });
  const a = px(paint([128, 128, 128], [one]), 50, 50)[0];
  const b = px(paint([128, 128, 128], [one, stroke({ f: 1, e: 0.4 })]), 50, 50)[0];
  const many = px(paint([128, 128, 128], Array.from({ length: 30 }, () => stroke({ f: 1, e: 0.4 }))), 50, 50)[0];
  check('separate strokes build up', b > a, [a, b]);
  check('build-up never passes the full-strength curve', many === Math.round(D.table('dodge', 'midtones')[128]), many);
  check('low pressure paints more lightly',
    amount({ f: 1, pts: [[20, 30, 0.2], [180, 30, 0.2]] }) < 0.35 && amount({ f: 1, pts: [[20, 30, 1], [180, 30, 1]] }) > 0.999);
  check('pressure varies along the stroke', (() => {
    const c = D.coverage(stroke({ pts: [[20, 30, 0.1], [180, 30, 0.9]], r: 10, f: 0.8 }), T), v = x => c.data[(30 - c.y) * c.w + x - c.x];
    return v(40) < v(100) && v(100) < v(160);
  })());
}

/* feathering */
{
  const T = view(100, 100);
  const profile = h => { const c = D.coverage(stroke({ h, r: 30 }), T); return [0, 10, 20, 27, 31].map(d => { const x = 50 + d - c.x, y = 50 - c.y; return x < c.w ? c.data[y * c.w + x] : 0; }); };
  const hard = profile(1), soft = profile(0);
  check('a hard brush is full almost to its edge', hard[0] === 1 && hard[3] === 1 && hard[4] === 0, hard);
  check('a soft brush fades smoothly from the middle', soft[0] > 0.99 && soft[1] < soft[0] && soft[2] < soft[1] && soft[3] < soft[2] && soft[3] < 0.1 && soft[4] === 0, soft);
  const c = D.coverage(stroke({ h: 0, r: 16, f: 1, pts: [[20, 50], [80, 50]] }), T);
  check('full flow along a stroke keeps the soft edge', Math.abs(c.data[(58 - c.y) * c.w + 50 - c.x] - 0.45) < 0.12, c.data[(58 - c.y) * c.w + 50 - c.x]);
  check('dabs leave no gaps', (() => { for (let x = 20; x <= 80; x++) if (c.data[(50 - c.y) * c.w + x - c.x] < 0.94) return false; return true; })());
}

/* rendering */
{
  const img = paint([180, 90, 60], [stroke({})]);
  const [r, g, b] = px(img, 50, 50);
  check('colour keeps its order under dodge', r > g && g > b && r > 180);
  const [r2, g2, b2] = px(paint([180, 90, 60], [stroke({ tool: 'burn' })]), 50, 50);
  check('burn keeps the colour ratios', Math.abs(g2 / r2 - 0.5) < 0.02 && Math.abs(b2 / r2 - 1 / 3) < 0.02, [r2, g2, b2]);
  check('outside the brush nothing changes, alpha is kept', px(img, 5, 5).join() === '180,90,60,255' && px(img, 50, 50)[3] === 255);
  for (const tool of D.TOOLS) for (const range of D.RANGES) {
    const w = 256, data = new Uint8ClampedArray(w * 4 * 4);
    for (let y = 0; y < 4; y++) for (let x = 0; x < w; x++) data.set([x, x, x, 255], (y * w + x) * 4);
    const out = D.apply({ data, width: w, height: 4 }, Array.from({ length: 3 }, () => stroke({ tool, range, pts: [[0, 2], [256, 2]], r: 8 })), view(256, 4));
    let lost = 0, levels = new Set();
    for (let x = 1; x < w; x++) { const d = out.data[x * 4] - out.data[(x - 1) * 4]; if (d < 0) lost++; }
    for (let x = 0; x < w; x++) levels.add(out.data[x * 4]);
    check(`${tool} ${range}: a full ramp keeps its detail without clipping`, lost === 0 && levels.size > 170 &&
      out.data[8 * 4] > 0 && out.data[247 * 4] < 255, [lost, levels.size, out.data[32], out.data[988]]);
  }
  const a = stroke({ id: 'a', tool: 'dodge', range: 'shadows', e: 0.7 }), b3 = stroke({ id: 'b', tool: 'burn', range: 'highlights' });
  check('stroke order does not matter', paint([90, 90, 90], [a, b3]).data.join() === paint([90, 90, 90], [b3, a]).data.join());
  check('black stays black and white stays white', centre([0, 0, 0], {}).join() === '0,0,0,255' && centre([255, 255, 255], { tool: 'burn' }).join() === '255,255,255,255');
}

/* resolution, geometry, caching */
{
  const s = stroke({ pts: [[60, 40], [140, 90]], r: 30, h: 0.3, f: 0.4 });
  const small = paint([120, 120, 120], [s], view(200, 160, 0.5)), big = paint([120, 120, 120], [s], view(200, 160, 2));
  let worst = 0;
  for (const [x, y] of [[60, 40], [100, 65], [140, 90], [100, 85], [30, 40]]) worst = Math.max(worst, Math.abs(px(small, x / 2 | 0, y / 2 | 0)[0] - px(big, x * 2, y * 2)[0]));
  check('preview and full size agree', worst <= 4, worst);
  const dot = stroke({ pts: [[30, 20]], r: 10 });
  const turned = paint([128, 128, 128], [dot], view(100, 60, 1, geo({ rotation: 90 })));
  const T = R.transform(100, 60, geo({ rotation: 90 }), false, null, 60, 100), p = T.toContent(30, 20).map(Math.floor);
  const t2 = D.apply(flat(60, 100, [128, 128, 128]), [dot], T);
  check('strokes stay on the picture through rotation', px(t2, p[0], p[1])[0] > 160 && turned !== null);
  const cache = {}, used = {}, V = view(100, 100), one = stroke({ id: 'k' });
  const first = D.apply(flat(100, 100, [128, 128, 128]), [one], V, cache, used);
  Object.assign(cache, used);
  check('cached coverage gives the same pixels', D.apply(flat(100, 100, [128, 128, 128]), [one], V, cache, {}).data.join() === first.data.join() && Object.keys(cache).length === 1);
}

/* inside the retouch pipeline */
{
  const r = R.empty();
  check('empty retouch has no strokes and is inactive', Array.isArray(r.db) && !R.isActive(r) && !R.hasLocal(r));
  r.db = [stroke({})];
  const c = R.copy(r); c.db.push(stroke({}));
  check('strokes make retouch active and copies are separate', R.isActive(r) && R.hasLocal(r) && r.db.length === 1 && c.db.length === 2);
  check('older retouch objects without strokes still copy', R.copy({ ops: [], layers: [], focus: null }).db.length === 0);
  const src = flat(100, 100, [128, 128, 128]), out = R.applyLocal(src, r, view(100, 100), E, {});
  check('applyLocal paints a copy and leaves its input alone', out !== src && src.data[(50 * 100 + 50) * 4] === 128 && out.data[(50 * 100 + 50) * 4] > 160);
}

/* offline */
{
  const read = f => fs.readFileSync(path.join(root, f), 'utf8');
  check('dodgeburn.js is precached and loads before retouch.js', read('sw.js').includes("'./js/dodgeburn.js'") &&
    read('index.html').indexOf('js/dodgeburn.js') < read('index.html').indexOf('js/retouch.js'));
}

console.log(failures ? failures + ' FAILURES' : count + '/' + count + ' dodge & burn checks passed');
process.exit(failures ? 1 : 0);
