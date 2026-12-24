/* v1.6 tests for the RGB curves model: node tests/curves.test.js */
'use strict';
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const root = path.join(__dirname, '..');
['js/presets.js', 'js/looks.js', 'js/engine.js', 'js/curves.js'].forEach(f => {
  vm.runInThisContext(fs.readFileSync(path.join(root, f), 'utf8'), { filename: f });
});
const C = globalThis.PhotoCurves, E = globalThis.PhotoEngine;

let failures = 0, count = 0;
function check(name, cond, extra) {
  count++;
  if (!cond) { failures++; console.log('FAIL:', name, extra === undefined ? '' : extra); }
  else console.log('ok:', name);
}
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const ramp = () => {
  const data = new Uint8ClampedArray(256 * 4);
  for (let v = 0; v < 256; v++) data.set([v, v, v, v], v * 4);
  return { data, width: 256, height: 1 };
};
const channel = (img, c) => Array.from({ length: 256 }, (_, v) => img.data[v * 4 + c]);
const levels = Array.from({ length: 256 }, (_, v) => v);
const withCurve = (c, pts) => { const s = C.identity(); s[c] = pts; return s; };

/* identity */
check('identity has the four channels', eq(Object.keys(C.identity()), ['rgb', 'r', 'g', 'b']));
check('identity is inactive', !C.isActive(C.identity()));
check('identity returns the very same image', (() => { const i = ramp(); return C.apply(i, C.identity()) === i; })());
check('identity tables are exact', C.tables(C.identity()).every(t => eq(Array.from(t), levels)));
check('extra points on the diagonal change nothing',
  !C.isActive(withCurve('r', [[0, 0], [60, 60], [200, 200], [255, 255]])) &&
  C.tables(withCurve('r', [[0, 0], [60, 60], [200, 200], [255, 255]])).every(t => eq(Array.from(t), levels)));
check('pulling an end point inwards along the diagonal does clip',
  C.isActive(withCurve('rgb', [[30, 30], [255, 255]])) &&
  C.apply(ramp(), withCurve('rgb', [[30, 30], [255, 255]])).data[0] === 30);

/* channels */
const lift = [[0, 0], [128, 180], [255, 255]];
for (const [name, idx] of [['r', 0], ['g', 1], ['b', 2]]) {
  const out = C.apply(ramp(), withCurve(name, lift));
  check(name + ' curve passes through its point', out.data[128 * 4 + idx] === 180);
  check(name + ' curve leaves the other channels alone',
    [0, 1, 2].filter(c => c !== idx).every(c => eq(channel(out, c), levels)));
  check(name + ' curve keeps alpha', eq(channel(out, 3), levels));
}
{
  const out = C.apply(ramp(), withCurve('rgb', lift));
  check('RGB curve moves all three channels alike', [0, 1, 2].every(c => out.data[128 * 4 + c] === 180));
}
{
  const s = C.identity();
  s.rgb = [[0, 0], [100, 150], [255, 255]];
  s.r = [[0, 0], [150, 90], [255, 255]];
  const out = C.apply(ramp(), s);
  check('the combined curve runs before the channel curve', out.data[100 * 4] === 90 && out.data[100 * 4 + 1] === 150);
}
{
  const inverted = C.apply(ramp(), withCurve('rgb', [[0, 255], [255, 0]]));
  check('a curve can invert', eq(channel(inverted, 0), levels.map(v => 255 - v)));
  const clip = C.apply(ramp(), withCurve('rgb', [[50, 0], [200, 255]]));
  check('black and white points clip', clip.data[0] === 0 && clip.data[50 * 4] === 0 && clip.data[200 * 4] === 255 && clip.data[255 * 4] === 255);
}
{
  const f = C.evaluator([[0, 0], [40, 200], [60, 210], [255, 255]]);
  let mono = true;
  for (let v = 1; v < 256; v++) if (f(v) < f(v - 1) - 1e-9) mono = false;
  check('rising points give a curve that never overshoots downwards', mono);
  const g = C.evaluator([[0, 0], [64, 255], [128, 0], [255, 255]]);
  check('sharp zig-zags stay inside 0..255', levels.every(v => g(v) >= 0 && g(v) <= 255));
}
{
  const src = ramp(), before = src.data.slice();
  const out = C.apply(src, withCurve('rgb', lift));
  check('apply never writes to its input', eq(Array.from(src.data), Array.from(before)) && out !== src && out.data !== src.data);
}

/* editing */
const line = () => C.identity().rgb;
{
  const a = C.addPoint(line(), 100, 120);
  check('add inserts in input order', eq(a.points, [[0, 0], [100, 120], [255, 255]]) && a.index === 1);
  const near = C.addPoint(a.points, 101, 10);
  check('adding next to a point picks that point', near.index === 1 && near.points === a.points);
  check('add rounds and clamps', eq(C.addPoint(line(), 99.6, 400).points[1], [100, 255]));
  let pts = line();
  for (let x = 10; x < 250; x += 10) pts = C.addPoint(pts, x, x).points;
  check('a curve holds at most MAX_POINTS', pts.length === C.MAX_POINTS && C.addPoint(pts, 248, 0).index === -1);
  check('move cannot pass a neighbour',
    eq(C.movePoint([[0, 0], [100, 100], [150, 150], [255, 255]], 1, 200, 30)[1], [149, 30]) &&
    eq(C.movePoint([[0, 0], [100, 100], [150, 150], [255, 255]], 2, -9, 30)[2], [101, 30]));
  check('end points can move inwards', eq(C.movePoint(line(), 0, 20, 5)[0], [20, 5]) && eq(C.movePoint(line(), 1, 230, 250)[1], [230, 250]));
  check('remove takes out a middle point', eq(C.removePoint(a.points, 1), line()));
  check('end points cannot be removed', C.removePoint(a.points, 0) === a.points && C.removePoint(a.points, 2) === a.points);
  const orig = line();
  C.movePoint(orig, 0, 9, 9); C.addPoint(orig, 50, 50); C.removePoint(orig, 1);
  check('editing never changes the list it was given', eq(orig, [[0, 0], [255, 255]]));
}
{
  const s = withCurve('g', lift), c = C.copy(s);
  c.g[1][1] = 1;
  check('copy is independent', s.g[1][1] === 180);
}

/* saved data */
check('looks without curves load as identity', [undefined, null, {}, 'x', 5].every(v => eq(C.normalize(v), C.identity())));
check('damaged channels fall back to straight', eq(C.normalize({ rgb: 'no', r: [[1, 1]], g: [[null, 2], ['3', 4]], b: [[NaN, 0], [Infinity, 1]] }), C.identity()));
check('saved points are sorted, clamped, rounded and de-duplicated',
  eq(C.normalize({ r: [[300, 400], [-5, -5], [10.4, 20.6], [10, 99]] }).r, [[0, 0], [10, 21], [255, 255]]));
{
  const many = levels.map(v => [v, v]);
  const n = C.normalize({ b: many }).b;
  check('too many saved points are cut, keeping the last', n.length === C.MAX_POINTS && n[n.length - 1][0] === 255);
  const s = withCurve('rgb', lift);
  check('a valid set survives a JSON round trip', eq(C.normalize(JSON.parse(JSON.stringify(s))), s));
}

/* pipeline position */
{
  const src = ramp();
  const adjusted = E.stageAdjust(src, Object.assign(E.defaultParams(), { exposure: 30, contrast: 20 }));
  const s = withCurve('rgb', [[0, 20], [255, 235]]);
  const t = C.tables(s);
  const out = C.apply(adjusted, s);
  check('curves apply to the adjusted pixels', out.data.every((v, i) => v === (i % 4 === 3 ? adjusted.data[i] : t[i % 4][adjusted.data[i]])));
}

/* offline + wiring */
{
  const read = f => fs.readFileSync(path.join(root, f), 'utf8');
  const sw = read('sw.js'), html = read('index.html'), app = read('js/app.js');
  check('both curve files are precached', sw.includes("'./js/curves.js'") && sw.includes("'./js/curves-ui.js'"));
  check('curve files load before app.js', html.indexOf('js/curves.js') < html.indexOf('js/curves-ui.js') && html.indexOf('js/curves-ui.js') < html.indexOf('js/app.js'));
  const pipe = read('js/pipeline.js');
  check('preview, export and thumbnails call the same function', (app.match(/C\.apply\(/g) || []).length === 2 &&
    /PhotoCurves\.apply\(/.test(pipe) && app.includes('PhotoPipeline.render('));
}

console.log(failures ? failures + ' FAILURES' : count + '/' + count + ' curve checks passed');
process.exit(failures ? 1 : 0);
